import User from '../models/User.js';
import Admin from '../../admin/models/Admin.js';
import otpService from '../services/otpService.js';
import jwtService, { refreshCookieMaxAgeMs } from '../services/jwtService.js';
import googleAuthService from '../services/googleAuthService.js';
import firebaseAuthService from '../services/firebaseAuthService.js';
import { successResponse, errorResponse } from '../../../shared/utils/response.js';
import { asyncHandler } from '../../../shared/middleware/asyncHandler.js';
import {
  maskPushToken,
  removePushTokenFromModel,
  upsertPushTokenOnModel,
} from '../../../shared/utils/pushTokenRegistry.js';
import winston from 'winston';

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.json(),
  transports: [
    new winston.transports.Console({
      format: winston.format.simple()
    })
  ]
});

const getSafeOtpErrorMessage = (error) => {
  const rawMessage = String(error?.message || "");
  const isProviderOrTlsError =
    /ssl|tls|alert number|routines|socket hang up|econnreset|ehostunreach|etimedout|enotfound/i.test(rawMessage);
  const isGmailBadCredentials =
    /535|BadCredentials|Username and Password not accepted|gsmtp/i.test(rawMessage);

  if (isProviderOrTlsError) {
    return "OTP service is temporarily unavailable. Please try again in a few minutes.";
  }
  if (isGmailBadCredentials) {
    return "Email could not be sent: SMTP login failed. If using Gmail, use an App Password (not your regular password). Update SMTP_USER and SMTP_PASS in Admin > ENV Setup. See: https://support.google.com/accounts/answer/185833";
  }

  return rawMessage || "Failed to send OTP. Please try again.";
};

const setUserRefreshCookies = (res, token) => {
  const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: refreshCookieMaxAgeMs
  };
  // Keep legacy cookie for backward compatibility and add module-specific cookie to avoid collisions.
  res.cookie('refreshToken', token, cookieOptions);
  res.cookie('userRefreshToken', token, cookieOptions);
};

const clearUserRefreshCookies = (res) => {
  const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict'
  };
  res.clearCookie('refreshToken', cookieOptions);
  res.clearCookie('userRefreshToken', cookieOptions);
};

/**
 * Send OTP for phone number or email
 * POST /api/auth/send-otp
 */
export const sendOTP = asyncHandler(async (req, res) => {
  const { phone, email, purpose = 'login' } = req.body;

  // Validate that either phone or email is provided
  if (!phone && !email) {
    return errorResponse(res, 400, 'Either phone number or email is required');
  }

  // Validate phone number format if provided
  if (phone) {
    const phoneRegex = /^[+]?[(]?[0-9]{1,4}[)]?[-\s.]?[(]?[0-9]{1,4}[)]?[-\s.]?[0-9]{1,9}$/;
    if (!phoneRegex.test(phone)) {
      return errorResponse(res, 400, 'Invalid phone number format');
    }
  }

  // Validate email format if provided
  if (email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return errorResponse(res, 400, 'Invalid email format');
    }
  }

  try {
    const result = await otpService.generateAndSendOTP(phone || null, purpose, email || null);
    return successResponse(res, 200, result.message, {
      expiresIn: result.expiresIn,
      identifierType: result.identifierType
    });
  } catch (error) {
    logger.error(`Error sending OTP: ${error.message}`);
    const isRateLimitError =
      error?.statusCode === 429 || /too many otp requests/i.test(String(error.message || ''));

    if (isRateLimitError) {
      const retryAfterSeconds = Number(error?.retryAfterSeconds) > 0
        ? Number(error.retryAfterSeconds)
        : undefined;
      if (retryAfterSeconds) {
        res.set('Retry-After', String(retryAfterSeconds));
      }
      return errorResponse(
        res,
        429,
        error.message || 'Too many OTP requests. Please try again later.',
        retryAfterSeconds ? { retryAfterSeconds } : null
      );
    }
    return errorResponse(res, 500, getSafeOtpErrorMessage(error));
  }
});

/**
 * Verify OTP and login/register
 * POST /api/auth/verify-otp
 */
export const verifyOTP = asyncHandler(async (req, res) => {
  const { phone, email, otp, purpose = 'login', name, role = 'user', password } = req.body;

  // Validate that either phone or email is provided
  if ((!phone && !email) || !otp) {
    return errorResponse(res, 400, 'Either phone number or email, and OTP are required');
  }

  // Validate role - admin can be used for admin signup/reset
  const allowedRoles = ['user', 'restaurant', 'delivery', 'admin'];
  const userRole = role || 'user';
  if (!allowedRoles.includes(userRole)) {
    return errorResponse(res, 400, `Invalid role. Allowed roles: ${allowedRoles.join(', ')}`);
  }

  // For email-based admin registration, password is mandatory
  if (purpose === 'register' && !phone && userRole === 'admin' && !password) {
    return errorResponse(res, 400, 'Password is required for admin email registration');
  }

  try {
    let user;
    const identifier = phone || email;
    const identifierType = phone ? 'phone' : 'email';

    if (purpose === 'register') {
      // Registration flow
      // Check if user already exists with same email/phone AND role
      const findQuery = phone 
        ? { phone, role: userRole } 
        : { email, role: userRole };
      user = await User.findOne(findQuery);

      if (user) {
        return errorResponse(res, 400, `User already exists with this ${identifierType} and role. Please login.`);
      }

      // Name is mandatory for explicit registration
      if (!name) {
        return errorResponse(res, 400, 'Name is required for registration');
      }

      // Verify OTP (phone or email) before creating user
      await otpService.verifyOTP(phone || null, otp, purpose, email || null);

      const userData = {
        name,
        role: userRole,
        signupMethod: phone ? 'phone' : 'email'
      };

      if (phone) {
        userData.phone = phone;
        userData.phoneVerified = true;
      }
      if (email) {
        userData.email = email;
        // Note: We could add emailVerified field if needed
      }

      // If password provided (email/password registration like admin signup), set it
      if (password && !phone) {
        userData.password = password;
      }

      try {
        user = await User.create(userData);
      } catch (createError) {
        // Handle duplicate key error - user might have been created between findOne and create
        if (createError.code === 11000) {
          // Try to find the user again
          const findQuery = phone 
            ? { phone, role: userRole } 
            : { email, role: userRole };
          user = await User.findOne(findQuery);
          if (!user) {
            throw createError; // Re-throw if still not found
          }
          // User exists, return error that they should login instead
          return errorResponse(res, 400, `User already exists with this ${identifierType} and role. Please login.`);
        } else {
          throw createError;
        }
      }

      logger.info(`New user registered: ${user._id}`, { 
        [identifierType]: identifier, 
        userId: user._id, 
        role: userRole 
      });
    } else {
      // Login (with optional auto-registration)
      // Admin is in Admin collection; others are in User
      if (userRole === 'admin' && email) {
        user = await Admin.findOne({ email: email.toLowerCase() });
      } else {
        const findQuery = phone 
          ? { phone, role: userRole } 
          : { email, role: userRole };
        user = await User.findOne(findQuery);
      }

      if (!user && !name) {
        // OTP has NOT been verified yet in this flow.
        // Tell the client that we need user's name to proceed with auto-registration.
        // The client should collect name and call this endpoint again with the same OTP and name.
        return successResponse(res, 200, 'User not found. Please provide name for registration.', {
          needsName: true,
          identifierType,
          identifier
        });
      }

      // Handle reset-password purpose
      if (purpose === 'reset-password') {
        if (!user) {
          return errorResponse(res, 404, `No ${userRole} account found with this email.`);
        }
        // Verify OTP for password reset
        await otpService.verifyOTP(phone || null, otp, purpose, email || null);
        // Return success - frontend will call reset-password endpoint with OTP
        return successResponse(res, 200, 'OTP verified. You can now reset your password.', {
          verified: true,
          email: user.email
        });
      }

      // At this point, either:
      // - user exists (normal login), or
      // - user does not exist but name is provided (auto-registration)
      // In both cases we must verify OTP first.
      await otpService.verifyOTP(phone || null, otp, purpose, email || null);

      if (!user) {
        // Auto-register new user after OTP verification
        const userData = {
          name,
          role: userRole,
          signupMethod: phone ? 'phone' : 'email'
        };

        if (phone) {
          userData.phone = phone;
          userData.phoneVerified = true;
        }
        // Only include email if provided (don't set to null)
        if (email) {
          userData.email = email;
        }

        if (password && !phone) {
          userData.password = password;
        }

        try {
          user = await User.create(userData);
        } catch (createError) {
          // Handle duplicate key error - user might have been created between findOne and create
          if (createError.code === 11000) {
            // Try to find the user again
            const findQuery = phone 
              ? { phone, role: userRole } 
              : { email, role: userRole };
            user = await User.findOne(findQuery);
            if (!user) {
              throw createError; // Re-throw if still not found
            }
            // User exists, continue with login flow
            logger.info(`User found after duplicate key error: ${user._id}`);
          } else {
            throw createError;
          }
        }

        logger.info(`New user auto-registered: ${user._id}`, { 
          [identifierType]: identifier, 
          userId: user._id, 
          role: userRole 
        });
      } else {
        // Existing user login - update verification status if needed
        if (phone && !user.phoneVerified) {
          user.phoneVerified = true;
          await user.save();
        }
        // Could add email verification status update here if needed
      }
    }

    // Generate tokens
    const tokens = jwtService.generateTokens({
      userId: user._id.toString(),
      role: user.role,
      phone: user.phone
    });

    setUserRefreshCookies(res, tokens.refreshToken);

    // Return access token and user info
    return successResponse(res, 200, 'Authentication successful', {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        phoneVerified: user.phoneVerified,
        role: user.role,
        profileImage: user.profileImage,
        signupMethod: user.signupMethod
      }
    });
  } catch (error) {
    logger.error(`Error verifying OTP: ${error.message}`);
    return errorResponse(res, 400, error.message);
  }
});

/**
 * Refresh Access Token
 * POST /api/auth/refresh-token
 */
export const refreshToken = asyncHandler(async (req, res) => {
  // Get refresh token from module-specific cookie first, then legacy cookie/body/header fallback.
  const refreshToken =
    req.cookies?.userRefreshToken ||
    req.cookies?.refreshToken ||
    req.body?.refreshToken ||
    req.headers['x-refresh-token'];

  if (!refreshToken) {
    return errorResponse(res, 401, 'Refresh token not found');
  }

  try {
    // Verify refresh token
    const decoded = jwtService.verifyRefreshToken(refreshToken);

    // Get user
    const user = await User.findById(decoded.userId).select('-password');

    if (!user || !user.isActive) {
      return errorResponse(res, 401, 'User not found or inactive');
    }

    // Generate new access token
    const accessToken = jwtService.generateAccessToken({
      userId: user._id.toString(),
      role: user.role,
      phone: user.phone
    });

    setUserRefreshCookies(res, refreshToken);

    return successResponse(res, 200, 'Token refreshed successfully', {
      accessToken,
      refreshToken
    });
  } catch (error) {
    return errorResponse(res, 401, error.message || 'Invalid refresh token');
  }
});

/**
 * Logout
 * POST /api/auth/logout
 */
export const logout = asyncHandler(async (req, res) => {
  clearUserRefreshCookies(res);

  return successResponse(res, 200, 'Logged out successfully');
});

/**
 * Register with email and password
 * POST /api/auth/register
 */
export const register = asyncHandler(async (req, res) => {
  const { name, email, password, phone, role = 'user' } = req.body;

  if (!name || !email || !password) {
    return errorResponse(res, 400, 'Name, email, and password are required');
  }

  // Validate role - admin can be registered via email OTP
  const allowedRoles = ['user', 'restaurant', 'delivery', 'admin'];
  const userRole = role || 'user';
  if (!allowedRoles.includes(userRole)) {
    return errorResponse(res, 400, `Invalid role. Allowed roles: ${allowedRoles.join(', ')}`);
  }

  // Check if user already exists with same email/phone AND role
  // Allow same email/phone for different roles
  const findQuery = {};
  if (email) findQuery.email = email;
  if (phone) findQuery.phone = phone;
  findQuery.role = userRole;
  
  const existingUser = await User.findOne(findQuery);

  if (existingUser) {
    if (existingUser.email === email) {
      return errorResponse(res, 400, `User with this email and role (${userRole}) already exists. Please login.`);
    }
    if (existingUser.phone === phone) {
      return errorResponse(res, 400, `User with this phone number and role (${userRole}) already exists. Please login.`);
    }
  }

  // Create new user
  const user = await User.create({
    name,
    email,
    password, // Will be hashed by pre-save hook
    phone: phone || null,
    role: userRole,
    signupMethod: 'email' // Email/password registration
  });

  // Generate tokens
  const tokens = jwtService.generateTokens({
    userId: user._id.toString(),
    role: user.role,
    email: user.email
  });

  setUserRefreshCookies(res, tokens.refreshToken);

  logger.info(`New user registered via email: ${user._id}`, { email, userId: user._id, role: userRole });

  return successResponse(res, 201, 'Registration successful', {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      phoneVerified: user.phoneVerified,
      role: user.role,
      profileImage: user.profileImage,
      signupMethod: user.signupMethod
    }
  });
});

/**
 * Login with email and password
 * POST /api/auth/login
 */
export const login = asyncHandler(async (req, res) => {
  const { email, password, role } = req.body;

  if (!email || !password) {
    return errorResponse(res, 400, 'Email and password are required');
  }

  // Find user by email and role (if role provided) to ensure correct module access
  // If role not provided, find by email only (backward compatibility)
  const findQuery = { email };
  if (role) {
    findQuery.role = role;
  }
  
  const user = await User.findOne(findQuery).select('+password');

  if (!user) {
    return errorResponse(res, 401, 'Invalid email or password');
  }
  
  // If role was provided but doesn't match, return error
  if (role && user.role !== role) {
    return errorResponse(res, 401, `No ${role} account found with this email. Please check your credentials.`);
  }

  if (!user.isActive) {
    return errorResponse(res, 401, 'Account is inactive. Please contact support.');
  }

  // Check if user has a password set
  if (!user.password) {
    return errorResponse(res, 400, 'Account was created with phone. Please use OTP login.');
  }

  // Verify password
  const isPasswordValid = await user.comparePassword(password);

  if (!isPasswordValid) {
    return errorResponse(res, 401, 'Invalid email or password');
  }

  // Generate tokens
  const tokens = jwtService.generateTokens({
    userId: user._id.toString(),
    role: user.role,
    email: user.email
  });

  setUserRefreshCookies(res, tokens.refreshToken);

  logger.info(`User logged in via email: ${user._id}`, { email, userId: user._id });

  return successResponse(res, 200, 'Login successful', {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      phoneVerified: user.phoneVerified,
      role: user.role,
      profileImage: user.profileImage,
      signupMethod: user.signupMethod
    }
  });
});

/**
 * Reset Password with OTP verification
 * POST /api/auth/reset-password
 */
export const resetPassword = asyncHandler(async (req, res) => {
  const { email, otp, newPassword, role } = req.body;

  if (!email || !otp || !newPassword) {
    return errorResponse(res, 400, 'Email, OTP, and new password are required');
  }

  if (newPassword.length < 6) {
    return errorResponse(res, 400, 'Password must be at least 6 characters long');
  }

  // Admin is in separate Admin collection; others (user, restaurant, delivery) are in User
  let user;
  if (role === 'admin') {
    user = await Admin.findOne({ email: email.toLowerCase() }).select('+password');
  } else {
    const findQuery = { email };
    if (role) findQuery.role = role;
    user = await User.findOne(findQuery).select('+password');
  }

  if (!user) {
    return errorResponse(res, 404, role 
      ? `No ${role} account found with this email.` 
      : 'User not found');
  }
  
  if (role && role !== 'admin' && user.role !== role) {
    return errorResponse(res, 404, `No ${role} account found with this email.`);
  }

  // Verify OTP for reset-password purpose
  try {
    await otpService.verifyOTP(null, otp, 'reset-password', email);
  } catch (error) {
    logger.error(`OTP verification failed for password reset: ${error.message}`);
    return errorResponse(res, 400, 'Invalid or expired OTP. Please request a new one.');
  }

  // Update password (both Admin and User have pre-save hooks for hashing)
  user.password = newPassword;
  await user.save();

  logger.info(`Password reset successful for ${role === 'admin' ? 'admin' : 'user'}: ${user._id}`, { email, userId: user._id });

  return successResponse(res, 200, 'Password reset successfully. Please login with your new password.');
});

/**
 * Get current user
 * GET /api/auth/me
 */
export const getCurrentUser = asyncHandler(async (req, res) => {
  // User is attached by authenticate middleware
  return successResponse(res, 200, 'User retrieved successfully', {
    user: {
      id: req.user._id,
      name: req.user.name,
      email: req.user.email,
      phone: req.user.phone,
      phoneVerified: req.user.phoneVerified,
      role: req.user.role,
      profileImage: req.user.profileImage,
      signupMethod: req.user.signupMethod,
      preferences: req.user.preferences,
      wallet: req.user.wallet,
      // Include additional profile fields
      dateOfBirth: req.user.dateOfBirth,
      anniversary: req.user.anniversary,
      gender: req.user.gender
    }
  });
});

/**
 * Update FCM token for user app notifications
 * POST /api/auth/fcm-token
 */
export const updateFcmToken = asyncHandler(async (req, res) => {
  const { token, platform, deviceId, deviceType, appContext, userAgent, source, isWebView, clear } = req.body;
  const normalizedPlatform = String(platform || '').toLowerCase();
  const normalizedToken = typeof token === 'string' ? token.trim() : '';
  const shouldClear = clear === true || clear === 'true' || (!normalizedToken && normalizedPlatform === 'web' && isWebView === true);

  if (!['web', 'mobile'].includes(normalizedPlatform)) {
    return errorResponse(res, 400, "Platform must be 'web' or 'mobile'");
  }

  if (!shouldClear && !normalizedToken) {
    return errorResponse(res, 400, 'FCM token is required');
  }

  if (shouldClear) {
    const updatedUser = await removePushTokenFromModel(User, req.user._id, {
      token: normalizedToken,
      platform: normalizedPlatform,
      deviceId,
      removeAllForPlatform: normalizedPlatform === 'web' && isWebView === true,
    });

    logger.info('User FCM token cleared', {
      userId: req.user?._id?.toString?.() || '',
      platform: normalizedPlatform,
      deviceId: String(deviceId || ''),
      isWebView: Boolean(isWebView),
    });

    return successResponse(res, 200, 'FCM token cleared successfully', {
      fcmTokenWeb: updatedUser?.fcmTokenWeb || '',
      fcmTokenMobile: updatedUser?.fcmTokenMobile || '',
      pushTokens: updatedUser?.pushTokens || [],
    });
  }

  const updatedUser = await upsertPushTokenOnModel(User, req.user._id, {
    token: normalizedToken,
    platform: normalizedPlatform,
    deviceId,
    deviceType,
    appContext,
    userAgent,
    source,
    isWebView,
  });

  logger.info('User FCM token updated successfully', {
    userId: req.user?._id?.toString?.() || '',
    platform: normalizedPlatform,
    deviceId: String(deviceId || ''),
    deviceType: String(deviceType || ''),
    appContext: String(appContext || ''),
    tokenPreview: maskPushToken(normalizedToken),
    hasWebToken: Boolean(updatedUser?.fcmTokenWeb),
    hasMobileToken: Boolean(updatedUser?.fcmTokenMobile),
    pushTokenCount: Array.isArray(updatedUser?.pushTokens) ? updatedUser.pushTokens.length : 0,
  });

  return successResponse(res, 200, 'FCM token updated successfully', {
    fcmTokenWeb: updatedUser?.fcmTokenWeb || '',
    fcmTokenMobile: updatedUser?.fcmTokenMobile || '',
    pushTokens: updatedUser?.pushTokens || [],
  });
});

/**
 * Login / register using Firebase Google ID token
 * POST /api/auth/firebase/google-login
 */
export const firebaseGoogleLogin = asyncHandler(async (req, res) => {
  const { idToken, role = 'user' } = req.body;

  if (!idToken) {
    return errorResponse(res, 400, 'Firebase ID token is required');
  }

  // Validate role - admin cannot be authenticated through this endpoint
  const allowedRoles = ['user', 'restaurant', 'delivery'];
  const userRole = role || 'user';
  if (!allowedRoles.includes(userRole)) {
    return errorResponse(res, 400, `Invalid role. Allowed roles: ${allowedRoles.join(', ')}`);
  }

  // Ensure Firebase Admin is configured
  if (!(await firebaseAuthService.isEnabled())) {
    return errorResponse(
      res,
      500,
      'Firebase Auth is not configured. Please set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY in Admin > ENV Setup'
    );
  }

  try {
    // Verify Firebase ID token
    const decoded = await firebaseAuthService.verifyIdToken(idToken);

    const firebaseUid = decoded.uid;
    const email = decoded.email || null;
    const name = decoded.name || decoded.display_name || 'Google User';
    const picture = decoded.picture || decoded.photo_url || null;
    const emailVerified = !!decoded.email_verified;

    // Validate email is present
    if (!email) {
      logger.error('Firebase Google login failed: Email not found in token', { uid: firebaseUid });
      return errorResponse(res, 400, 'Email not found in Firebase user. Please ensure email is available in your Google account.');
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      logger.error('Firebase Google login failed: Invalid email format', { email });
      return errorResponse(res, 400, 'Invalid email format received from Google.');
    }

    // Find existing user by firebase UID (stored in googleId) or email with same role
    let user = await User.findOne({
      $or: [
        { googleId: firebaseUid },
        { email, role: userRole }
      ]
    });

    if (user) {
      // If user exists but googleId not linked yet, link it
      let profileUpdated = false;
      if (!user.googleId) {
        user.googleId = firebaseUid;
        user.googleEmail = email;
        if (!user.profileImage && picture) {
          user.profileImage = picture;
        }
        // Update signupMethod if not already set
        if (!user.signupMethod) {
          user.signupMethod = 'google';
        }
        profileUpdated = true;
        logger.info('Linked Google account to existing user', { userId: user._id, email });
      }

      // Keep key profile details in sync from Google token
      if (!user.name && name) {
        user.name = name.trim();
        profileUpdated = true;
      }
      if (!user.googleEmail && email) {
        user.googleEmail = email.toLowerCase().trim();
        profileUpdated = true;
      }
      if (!user.profileImage && picture) {
        user.profileImage = picture;
        profileUpdated = true;
      }
      if (!user.signupMethod) {
        user.signupMethod = 'google';
        profileUpdated = true;
      }
      if (profileUpdated) {
        await user.save();
      }

      // If this is a restaurant login, make sure role matches
      if (userRole === 'restaurant' && user.role !== 'restaurant') {
        return errorResponse(res, 403, 'This account is not registered as a restaurant partner');
      }

      // If user role doesn't match requested role, return error
      if (user.role !== userRole) {
        return errorResponse(res, 403, `This account is registered as ${user.role}, not ${userRole}`);
      }

      logger.info('Existing user logged in via Firebase Google', {
        userId: user._id,
        email,
        role: user.role
      });
    } else {
      // Auto-register new user based on Firebase data
      const userData = {
        name: name.trim(),
        email: email.toLowerCase().trim(),
        googleId: firebaseUid,
        googleEmail: email.toLowerCase().trim(),
        role: userRole,
        signupMethod: 'google',
        profileImage: picture || null,
        isActive: true
      };

      try {
        user = await User.create(userData);

        logger.info('New user registered via Firebase Google login', {
          firebaseUid,
          email,
          userId: user._id,
          role: userRole,
          name: user.name
        });
      } catch (createError) {
        // Handle duplicate key error - user might have been created between findOne and create
        if (createError.code === 11000) {
          logger.warn('Duplicate key error during user creation, retrying find', { email, role: userRole });
          user = await User.findOne({ email, role: userRole });
          if (!user) {
            logger.error('User not found after duplicate key error', { email, role: userRole });
            throw createError;
          }
          // Link Google ID if not already linked
          if (!user.googleId) {
            user.googleId = firebaseUid;
            user.googleEmail = email;
            if (!user.profileImage && picture) {
              user.profileImage = picture;
            }
            if (!user.signupMethod) {
              user.signupMethod = 'google';
            }
            await user.save();
          }
        } else {
          logger.error('Error creating user via Firebase Google login', { error: createError.message, email, role: userRole });
          throw createError;
        }
      }
    }

    // Ensure user is active
    if (!user.isActive) {
      logger.warn('Inactive user attempted login', { userId: user._id, email });
      return errorResponse(res, 403, 'Your account has been deactivated. Please contact support.');
    }

    // Generate JWT tokens for our app
    const tokens = jwtService.generateTokens({
      userId: user._id.toString(),
      role: user.role,
      email: user.email
    });

    setUserRefreshCookies(res, tokens.refreshToken);

    return successResponse(res, 200, 'Firebase Google authentication successful', {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        phoneVerified: user.phoneVerified,
        role: user.role,
        profileImage: user.profileImage,
        signupMethod: user.signupMethod
      }
    });
  } catch (error) {
    logger.error(`Error in Firebase Google login: ${error.message}`);
    return errorResponse(res, 400, error.message || 'Firebase Google authentication failed');
  }
});

/**
 * Initiate Google OAuth flow
 * GET /api/auth/google/:role
 */
export const googleAuth = asyncHandler(async (req, res) => {
  const { role } = req.params;
  
  // Validate role
  const allowedRoles = ['user', 'restaurant', 'delivery'];
  const userRole = role || 'restaurant';
  
  if (!allowedRoles.includes(userRole)) {
    return errorResponse(res, 400, `Invalid role. Allowed roles: ${allowedRoles.join(', ')}`);
  }

  // Check if Google OAuth is configured
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return errorResponse(res, 500, 'Google OAuth is not configured. Please set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env');
  }

  try {
    const { authUrl, state } = googleAuthService.getAuthUrl(userRole);
    
    // Store state in session/cookie for verification (optional, for extra security)
    res.cookie('oauth_state', state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 10 * 60 * 1000 // 10 minutes
    });

    // Redirect to Google OAuth
    return res.redirect(authUrl);
  } catch (error) {
    logger.error(`Error initiating Google OAuth: ${error.message}`);
    return errorResponse(res, 500, 'Failed to initiate Google OAuth');
  }
});

/**
 * Handle Google OAuth callback
 * GET /api/auth/google/:role/callback
 */
export const googleCallback = asyncHandler(async (req, res) => {
  const { role } = req.params;
  const { code, state, error } = req.query;

  // Validate role
  const allowedRoles = ['user', 'restaurant', 'delivery'];
  const userRole = role || 'restaurant';
  
  if (!allowedRoles.includes(userRole)) {
    return errorResponse(res, 400, `Invalid role. Allowed roles: ${allowedRoles.join(', ')}`);
  }

  // Check for OAuth errors
  if (error) {
    logger.error(`Google OAuth error: ${error}`);
    return res.redirect(`${process.env.FRONTEND_URL || 'http://localhost:5173'}/restaurant/login?error=oauth_failed`);
  }

  if (!code) {
    return res.redirect(`${process.env.FRONTEND_URL || 'http://localhost:5173'}/restaurant/login?error=no_code`);
  }

  // Verify state (optional but recommended)
  const storedState = req.cookies?.oauth_state;
  if (storedState && state !== storedState) {
    logger.warn('OAuth state mismatch - possible CSRF attack');
    return res.redirect(`${process.env.FRONTEND_URL || 'http://localhost:5173'}/restaurant/login?error=invalid_state`);
  }

  try {
    // Exchange code for tokens
    const tokens = await googleAuthService.getTokens(code);
    
    // Get user info from Google
    const googleUser = await googleAuthService.getUserInfoFromToken(tokens);

    if (!googleUser.email) {
      return res.redirect(`${process.env.FRONTEND_URL || 'http://localhost:5173'}/restaurant/login?error=no_email`);
    }

    // Find or create user
    let user = await User.findOne({
      $or: [
        { googleId: googleUser.googleId },
        { email: googleUser.email }
      ]
    });

    if (user) {
      // Update Google info if not set
      if (!user.googleId) {
        user.googleId = googleUser.googleId;
        user.googleEmail = googleUser.email;
        if (!user.profileImage && googleUser.picture) {
          user.profileImage = googleUser.picture;
        }
        // Update signupMethod if not already set
        if (!user.signupMethod) {
          user.signupMethod = 'google';
        }
        await user.save();
      }

      // Ensure role matches (for restaurant login, user should be restaurant)
      if (userRole === 'restaurant' && user.role !== 'restaurant') {
        return res.redirect(`${process.env.FRONTEND_URL || 'http://localhost:5173'}/restaurant/login?error=wrong_role`);
      }
    } else {
      // Create new user
      const userData = {
        name: googleUser.name || 'Google User',
        email: googleUser.email,
        googleId: googleUser.googleId,
        googleEmail: googleUser.email,
        role: userRole,
        signupMethod: 'google',
        profileImage: googleUser.picture || null
      };

      user = await User.create(userData);
      logger.info(`New user registered via Google: ${user._id}`, { 
        email: googleUser.email, 
        userId: user._id, 
        role: userRole 
      });
    }

    // Generate JWT tokens
    const jwtTokens = jwtService.generateTokens({
      userId: user._id.toString(),
      role: user.role,
      email: user.email
    });

    setUserRefreshCookies(res, jwtTokens.refreshToken);

    // Clear OAuth state cookie
    res.clearCookie('oauth_state');

    // Redirect to frontend with access token as query param
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const redirectPath = userRole === 'restaurant' ? '/restaurant/auth/google-callback' : 
                        userRole === 'delivery' ? '/delivery/auth/google-callback' : 
                        '/user/auth/google-callback';
    
    const userData = {
      id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      phoneVerified: user.phoneVerified,
      role: user.role,
      profileImage: user.profileImage,
      signupMethod: user.signupMethod
    };
    
    const redirectUrl = `${frontendUrl}${redirectPath}?token=${jwtTokens.accessToken}&user=${encodeURIComponent(JSON.stringify(userData))}`;

    return res.redirect(redirectUrl);
  } catch (error) {
    logger.error(`Error in Google OAuth callback: ${error.message}`);
    return res.redirect(`${process.env.FRONTEND_URL || 'http://localhost:5173'}/restaurant/login?error=auth_failed`);
  }
});


