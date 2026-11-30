/**
 * JWT Token Utilities
 * Decode and extract information from JWT tokens
 */

const LEGACY_WALLET_CACHE_KEYS = ['restaurant_wallet_state'];
const MODULE_WALLET_CACHE_PREFIXES = {
  'restaurant': ['restaurant_wallet_state::restaurant::'],
  'grocery-store': ['restaurant_wallet_state::grocery-store::'],
};

function clearModuleWalletCache(module) {
  const prefixes = MODULE_WALLET_CACHE_PREFIXES[module] || [];
  if (!prefixes.length) return;

  try {
    const keys = Object.keys(localStorage);
    keys.forEach((key) => {
      if (LEGACY_WALLET_CACHE_KEYS.includes(key) || prefixes.some((prefix) => key.startsWith(prefix))) {
        localStorage.removeItem(key);
      }
    });
  } catch (error) {
    console.error(`Error clearing wallet cache for ${module}:`, error);
  }
}

/**
 * Decode JWT token without verification (client-side only)
 * @param {string} token - JWT token
 * @returns {Object|null} - Decoded token payload or null if invalid
 */
export function decodeToken(token) {
  if (!token) return null;

  try {
    // JWT format: header.payload.signature
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    // Decode base64url encoded payload
    const payload = parts[1];
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padding = "=".repeat((4 - (base64.length % 4)) % 4);
    const decoded = JSON.parse(atob(base64 + padding));

    return decoded;
  } catch (error) {
    console.error('Error decoding token:', error);
    return null;
  }
}

/**
 * Get user role from token
 * @param {string} token - JWT token
 * @returns {string|null} - User role or null if not found
 */
export function getRoleFromToken(token) {
  const decoded = decodeToken(token);
  return decoded?.role || null;
}

/**
 * Check if token is expired
 * @param {string} token - JWT token
 * @returns {boolean} - True if expired or invalid
 */
export function isTokenExpired(token) {
  const decoded = decodeToken(token);
  if (!decoded || !decoded.exp) return true;

  // exp is in seconds, Date.now() is in milliseconds
  return decoded.exp * 1000 < Date.now();
}

/**
 * Get user ID from token
 * @param {string} token - JWT token
 * @returns {string|null} - User ID or null if not found
 */
export function getUserIdFromToken(token) {
  const decoded = decodeToken(token);
  return decoded?.userId || decoded?.id || null;
}

/**
 * Check if user has access to a module based on role
 * @param {string} role - User role
 * @param {string} module - Module name (admin, restaurant, delivery, user)
 * @returns {boolean} - True if user has access
 */
export function hasModuleAccess(role, module) {
  const roleModuleMap = {
    'admin': 'admin',
    'restaurant': 'restaurant',
    'delivery': 'delivery',
    'user': 'user'
  };

  return roleModuleMap[role] === module;
}

/**
 * Get module-specific access token
 * @param {string} module - Module name (admin, restaurant, delivery, user)
 * @returns {string|null} - Access token or null
 */
export function getModuleToken(module) {
  return localStorage.getItem(`${module}_accessToken`);
}

/**
 * Get current user's role from a specific module's token
 * @param {string} module - Module name (admin, restaurant, delivery, user)
 * @returns {string|null} - Current user role or null
 */
export function getCurrentUserRole(module = null) {
  // If module is specified, check that module's token
  if (module) {
    const token = getModuleToken(module);
    if (!token) return null;

    if (isTokenExpired(token)) {
      // Token expired, clear it
      clearModuleAuth(module);
      return null;
    }

    return getRoleFromToken(token);
  }

  // Legacy: check all modules and return the first valid role found
  // This is for backward compatibility but should be avoided
  const modules = ['user', 'restaurant', 'delivery', 'admin', 'grocery-store'];
  for (const mod of modules) {
    const token = getModuleToken(mod);
    if (token && !isTokenExpired(token)) {
      return getRoleFromToken(token);
    }
  }

  return null;
}

/**
 * Check if user is authenticated for a specific module
 * @param {string} module - Module name (admin, restaurant, delivery, user)
 * @returns {boolean} - True if authenticated
 */
export function isModuleAuthenticated(module) {
  const token = getModuleToken(module);
  const hasRefreshToken = !!localStorage.getItem(`${module}_refreshToken`);
  if (!token) {
    // Do not clear module session data here.
    // OTP flows rely on sessionStorage (e.g. restaurantAuthData, groceryStoreAuthData),
    // and clearing it during auth checks causes OTP pages to open and instantly close.
    return false;
  }

  if (isTokenExpired(token)) {
    // Keep session alive if a refresh token exists; axios/route guards can refresh access token lazily.
    return hasRefreshToken;
  }

  return true;
}

/**
 * Clear authentication data for a specific module
 * @param {string} module - Module name (admin, restaurant, delivery, user)
 */
export function clearModuleAuth(module) {
  if (module === "restaurant" || module === "grocery-store") {
    clearModuleWalletCache(module);
  }
  localStorage.removeItem(`${module}_accessToken`);
  localStorage.removeItem(`${module}_refreshToken`);
  localStorage.removeItem(`${module}_authenticated`);
  localStorage.removeItem(`${module}_user`);
  if (module === "delivery") {
    localStorage.removeItem("delivery_needsSignup");
  }
  // Also clear any sessionStorage data
  sessionStorage.removeItem(`${module}AuthData`);
  // Legacy/session key variant for grocery-store module
  if (module === "grocery-store") {
    sessionStorage.removeItem("groceryStoreAuthData");
  }
}

/**
 * Clear all authentication data for all modules
 */
export function clearAuthData() {
  const modules = ['admin', 'restaurant', 'delivery', 'user', 'grocery-store'];
  modules.forEach(module => {
    clearModuleAuth(module);
  });
  // Also clear legacy token if it exists
  localStorage.removeItem('accessToken');
  localStorage.removeItem('user');
}

/**
 * Set authentication data for a specific module
 * @param {string} module - Module name (admin, restaurant, delivery, user)
 * @param {string} token - Access token
 * @param {Object} user - User data
 * @throws {Error} If localStorage is not available or quota exceeded
 */
/**
 * @param {string} module - Module name (admin, restaurant, delivery, user, grocery-store)
 * @param {string} token - Access token
 * @param {Object} user - User/store data
 * @param {string} [refreshToken] - Optional refresh token (used for grocery-store when cookie may not be sent cross-origin)
 */
export function setAuthData(module, token, user, refreshToken) {
  try {
    // Check if localStorage is available
    if (typeof Storage === 'undefined' || !localStorage) {
      throw new Error('localStorage is not available');
    }

    // Validate inputs
    if (!module || !token) {
      throw new Error(`Invalid parameters: module=${module}, token=${!!token}`);
    }

    console.log(`[setAuthData] Storing auth for module: ${module}`, {
      hasToken: !!token,
      tokenLength: token?.length,
      hasUser: !!user,
      hasRefreshToken: !!refreshToken
    });

    // Store module-specific token (don't clear other modules)
    const tokenKey = `${module}_accessToken`;
    const authKey = `${module}_authenticated`;
    const userKey = `${module}_user`;

    if (module === "restaurant" || module === "grocery-store") {
      clearModuleWalletCache(module);
    }

    if (module === "user") {
      const getUserIdentifier = (value) =>
        value?._id || value?.id || value?.phone || value?.email || null;

      let previousUser = null;
      try {
        previousUser = JSON.parse(localStorage.getItem("user_user") || "null");
      } catch {
        previousUser = null;
      }

      const previousId = getUserIdentifier(previousUser);
      const nextId = getUserIdentifier(user);
      if (previousId && nextId && previousId !== nextId) {
        localStorage.removeItem("userProfile");
        localStorage.removeItem("userAddresses");
        localStorage.removeItem("userPaymentMethods");
        localStorage.removeItem("userFavorites");
        localStorage.removeItem("userDishFavorites");
        localStorage.removeItem("mobasket_user_profile");
      }
    }

    localStorage.setItem(tokenKey, token);
    localStorage.setItem(authKey, 'true');

    if (refreshToken) {
      try {
        localStorage.setItem(`${module}_refreshToken`, refreshToken);
      } catch (e) {
        console.warn('Failed to store refresh token:', e);
      }
    }

    if (user) {
      try {
        localStorage.setItem(userKey, JSON.stringify(user));
      } catch (userError) {
        console.warn('Failed to store user data, but token was stored:', userError);
        // Don't throw - token storage is more important
      }
    }

    // Verify the token was stored correctly
    const storedToken = localStorage.getItem(tokenKey);
    const storedAuth = localStorage.getItem(authKey);

    if (storedToken !== token) {
      console.error(`[setAuthData] Token mismatch:`, {
        expected: token?.substring(0, 20) + '...',
        stored: storedToken?.substring(0, 20) + '...'
      });
      throw new Error(`Token storage verification failed for module: ${module}`);
    }

    if (storedAuth !== 'true') {
      console.error(`[setAuthData] Auth flag mismatch:`, {
        expected: 'true',
        stored: storedAuth
      });
      throw new Error(`Authentication flag storage failed for module: ${module}`);
    }

    console.log(`[setAuthData] Successfully stored auth data for ${module}`);
  } catch (error) {
    // If quota exceeded, try to clear some space
    if (error.name === 'QuotaExceededError' || error.code === 22) {
      console.warn('localStorage quota exceeded. Attempting to clear old data...');
      // Clear legacy tokens
      try {
        localStorage.removeItem('accessToken');
        localStorage.removeItem('user');
        // Retry storing
        localStorage.setItem(`${module}_accessToken`, token);
        localStorage.setItem(`${module}_authenticated`, 'true');
        if (user) {
          localStorage.setItem(`${module}_user`, JSON.stringify(user));
        }

        // Verify again after retry
        const storedToken = localStorage.getItem(`${module}_accessToken`);
        if (storedToken !== token) {
          throw new Error('Token storage failed even after clearing space');
        }
      } catch (retryError) {
        console.error('Failed to store auth data after clearing space:', retryError);
        throw new Error('Unable to store authentication data. Please clear browser storage and try again.');
      }
    } else {
      console.error('[setAuthData] Error storing auth data:', error);
      throw error;
    }
  }
}
/**
 * Clear all delivery-related authentication and session data
 */
export function clearDeliverySignupSession() {
  // Clear localStorage auth data
  clearModuleAuth("delivery");

  // Clear all delivery signup drafts from sessionStorage
  try {
    const keys = Object.keys(sessionStorage);
    keys.forEach(key => {
      if (key.startsWith('delivery_signup_step') ||
        key.includes('deliveryAuthData')) {
        sessionStorage.removeItem(key);
      }
    });

    // Also clear module-specific drafts if any
    sessionStorage.removeItem('deliveryAuthData');
  } catch (error) {
    console.error("Error clearing delivery signup session:", error);
  }
}

/**
 * Clear all restaurant-related authentication and session data
 */
export function clearRestaurantSignupSession() {
  // Clear localStorage auth data
  clearModuleAuth("restaurant");

  // Clear all restaurant signup drafts from sessionStorage and localStorage
  try {
    const sKeys = Object.keys(sessionStorage);
    sKeys.forEach(key => {
      if (key.includes('restaurantAuthData') || key.startsWith('restaurant_onboarding')) {
        sessionStorage.removeItem(key);
      }
    });

    const lKeys = Object.keys(localStorage);
    lKeys.forEach(key => {
      if (key.includes('restaurant_onboarding') || key === 'restaurant_user' || key === 'restaurant_authenticated') {
        localStorage.removeItem(key);
      }
    });
  } catch (error) {
    console.error("Error clearing restaurant signup session:", error);
  }
}

/**
 * Clear all grocery-store-related authentication and session data
 */
export function clearStoreSignupSession() {
  // Clear localStorage auth data
  clearModuleAuth("grocery-store");

  // Clear all store signup drafts from sessionStorage and localStorage
  try {
    const sKeys = Object.keys(sessionStorage);
    sKeys.forEach(key => {
      if (key.includes('groceryStoreAuthData') || key.startsWith('grocery-store_onboarding')) {
        sessionStorage.removeItem(key);
      }
    });

    const lKeys = Object.keys(localStorage);
    lKeys.forEach(key => {
      const normalized = String(key || "").toLowerCase();
      const isStoreOnboardingKey =
        normalized.includes("grocery-store_onboarding") ||
        normalized.includes("grocery_store_onboarding") ||
        normalized.includes("store_onboarding");

      if (isStoreOnboardingKey || key === 'grocery-store_user' || key === 'grocery-store_authenticated') {
        localStorage.removeItem(key);
      }
    });
  } catch (error) {
    console.error("Error clearing store signup session:", error);
  }
}
