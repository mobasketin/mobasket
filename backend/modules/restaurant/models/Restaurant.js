import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { normalizePhoneNumber } from '../../../shared/utils/phoneUtils.js';
import pushTokenSubSchema from '../../../shared/models/pushTokenSubSchema.js';

const locationSchema = new mongoose.Schema({
  latitude: Number,
  longitude: Number,
  // GeoJSON coordinates [longitude, latitude] for spatial queries
  coordinates: {
    type: [Number],
    default: undefined
  },
  // Live address from Google Maps reverse geocoding
  formattedAddress: String,
  // Stored address fields
  address: String, // Full address string
  addressLine1: String,
  addressLine2: String,
  area: String,
  city: String,
  state: String,
  landmark: String,
  zipCode: String,
  pincode: String,
  postalCode: String,
  street: String,
});

const deliveryTimingsSchema = new mongoose.Schema({
  openingTime: String,
  closingTime: String,
});

const zoneRankSchema = new mongoose.Schema(
  {
    zoneId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Zone',
      required: true,
    },
    rank: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { _id: false }
);

const restaurantSchema = new mongoose.Schema(
  {
    restaurantId: {
      type: String,
      unique: true,
    },
    // Authentication fields
    email: {
      type: String,
      required: function () {
        return !this.phone && !this.googleId;
      },
      lowercase: true,
      trim: true,
    },
    phone: {
      type: String,
      required: function () {
        return !this.email && !this.googleId;
      },
      trim: true,
    },
    phoneVerified: {
      type: Boolean,
      default: false,
    },
    password: {
      type: String,
      select: false, // Don't return password by default
    },
    googleId: {
      type: String,
    },
    googleEmail: {
      type: String,
      sparse: true,
    },
    fcmTokenWeb: {
      type: String,
      trim: true,
      default: '',
    },
    fcmTokenMobile: {
      type: String,
      trim: true,
      default: '',
    },
    pushTokens: {
      type: [pushTokenSubSchema],
      default: [],
    },
    signupMethod: {
      type: String,
      enum: ['google', 'phone', 'email'],
      default: null,
    },
    // Owner information (now stored directly in restaurant)
    ownerName: {
      type: String,
      required: true,
    },
    ownerEmail: {
      type: String,
      default: '',
    },
    ownerPhone: {
      type: String,
      required: function () {
        return !!this.phone;
      },
    },
    // Restaurant basic info
    name: {
      type: String,
      required: true,
      trim: true,
    },
    platform: {
      type: String,
      enum: ['mofood', 'mogrocery'],
      default: 'mofood',
      immutable: true,
      index: true
    },
    slug: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
    },
    primaryContactNumber: String,
    location: locationSchema,
    zoneId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Zone',
      default: null,
      index: true,
    },
    zoneRanks: {
      type: [zoneRankSchema],
      default: [],
    },
    profileImage: {
      url: String,
      publicId: String,
    },
    menuImages: [
      {
        url: String,
        publicId: String,
      },
    ],
    cuisines: [String],
    deliveryTimings: deliveryTimingsSchema,
    openDays: [String],
    rating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    totalRatings: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isAcceptingOrders: {
      type: Boolean,
      default: true,
    },
    // Additional display data for user module
    estimatedDeliveryTime: {
      type: String,
      default: "25-30 mins",
    },
    distance: {
      type: String,
      default: "1.2 km",
    },
    priceRange: {
      type: String,
      enum: ["$", "$$", "$$$", "$$$$"],
      default: "$$",
    },
    featuredDish: {
      type: String,
      default: "",
    },
    featuredPrice: {
      type: Number,
      default: 249,
    },
    offer: {
      type: String,
      default: "Flat ₹50 OFF above ₹199",
    },
    // Onboarding fields (merged from RestaurantOnboarding)
    onboarding: {
      step1: {
        restaurantName: String,
        ownerName: String,
        ownerEmail: String,
        ownerPhone: String,
        primaryContactNumber: String,
        location: locationSchema,
      },
      step2: {
        menuImageUrls: [
          {
            url: String,
            publicId: String,
          },
        ],
        profileImageUrl: {
          url: String,
          publicId: String,
        },
        cuisines: [String],
        deliveryTimings: {
          openingTime: String,
          closingTime: String,
        },
        openDays: [String],
      },
      step3: {
        pan: {
          panNumber: String,
          nameOnPan: String,
          image: {
            url: String,
            publicId: String,
          },
        },
        gst: {
          isRegistered: {
            type: Boolean,
            default: false,
          },
          gstNumber: String,
          legalName: String,
          address: String,
          image: {
            url: String,
            publicId: String,
          },
        },
        fssai: {
          registrationNumber: String,
          expiryDate: Date,
          image: {
            url: String,
            publicId: String,
          },
        },
        bank: {
          accountNumber: String,
          ifscCode: String,
          accountHolderName: String,
          accountType: String,
        },
      },
      step4: {
        estimatedDeliveryTime: String,
        distance: String,
        priceRange: String,
        featuredDish: String,
        featuredPrice: Number,
        offer: String,
      },
      completedSteps: {
        type: Number,
        default: 0,
      },
    },
    // Status
    status: {
      type: String,
      enum: ['onboarding', 'pending', 'approved', 'active', 'suspended', 'blocked'],
      default: 'onboarding'
    },
    // Approval/Rejection fields
    rejectionReason: {
      type: String,
      default: null,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
      default: null,
    },
    rejectedAt: {
      type: Date,
      default: null,
    },
    rejectedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
      default: null,
    },
    businessModel: {
      type: String,
      enum: ['Commission Base', 'Subscription Base'],
      default: 'Commission Base',
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for authentication
// Keep identity unique per platform so same phone/email can exist in mofood and mogrocery.
restaurantSchema.index(
  { email: 1, platform: 1 },
  {
    unique: true,
    partialFilterExpression: { email: { $type: 'string' } }
  }
);
restaurantSchema.index(
  { phone: 1, platform: 1 },
  {
    unique: true,
    partialFilterExpression: { phone: { $type: 'string' } }
  }
);
restaurantSchema.index({ googleId: 1 }, { unique: true, sparse: true });
restaurantSchema.index({ zoneId: 1, isActive: 1 });

// Hash password before saving
restaurantSchema.pre('save', async function (next) {
  // Generate restaurantId FIRST (before any validation)
  if (!this.restaurantId) {
    const timestamp = Date.now();
    const random = Math.floor(Math.random() * 10000);
    this.restaurantId = `REST-${timestamp}-${random}`;
  }

  // Normalize phone number if it exists and is modified
  if (this.isModified('phone') && this.phone) {
    const normalized = normalizePhoneNumber(this.phone);
    if (normalized) {
      this.phone = normalized;
    }
  }

  // Normalize ownerPhone if it exists and is modified
  if (this.isModified('ownerPhone') && this.ownerPhone) {
    const normalized = normalizePhoneNumber(this.ownerPhone);
    if (normalized) {
      this.ownerPhone = normalized;
    }
  }

  // Normalize primaryContactNumber if it exists and is modified
  if (this.isModified('primaryContactNumber') && this.primaryContactNumber) {
    const normalized = normalizePhoneNumber(this.primaryContactNumber);
    if (normalized) {
      this.primaryContactNumber = normalized;
    }
  }

  // Generate slug from name (always generate if name exists and slug doesn't)
  if (this.name && !this.slug) {
    let baseSlug = this.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    // Ensure slug is not empty
    if (!baseSlug) {
      baseSlug = `restaurant-${this.restaurantId}`;
    }

    this.slug = baseSlug;
  }

  // CRITICAL: For phone signups, ensure email field is completely unset (not null/undefined)
  // This prevents duplicate key errors on sparse unique index
  if (this.phone && !this.email && (this.signupMethod === 'phone' || !this.signupMethod)) {
    // Explicitly ensure email is undefined (not null) to prevent MongoDB from indexing it
    // Mongoose will omit undefined fields but will include null fields
    if (this.email === null || this.email === undefined) {
      // Remove email from the document to prevent it from being saved
      this.$unset = this.$unset || {};
      this.$unset.email = '';
    }
  }

  // Hash password if it's modified
  if (this.isModified('password') && this.password) {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
  }

  // Set default ownerEmail if not set and phone exists
  if (!this.ownerEmail && this.phone && !this.email) {
    this.ownerEmail = `${this.phone.replace(/\D/g, '')}@restaurant.mobasket.com`;
  }

  // Set ownerEmail from email if email exists and ownerEmail not set
  if (this.email && !this.ownerEmail) {
    this.ownerEmail = this.email;
  }

  next();
});

// Method to compare password
restaurantSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.password) {
    return false;
  }
  return await bcrypt.compare(candidatePassword, this.password);
};

const canHardDeleteBusinessEntities = () => process.env.ALLOW_HARD_DELETE_BUSINESS_ENTITIES === 'true';
const canMutateRestaurantPlatform = () => process.env.ALLOW_RESTAURANT_PLATFORM_MUTATION === 'true';

const blockRestaurantHardDelete = function (next) {
  if (canHardDeleteBusinessEntities()) return next();
  const error = new Error(
    'Hard delete blocked for Restaurant. Use soft delete (isActive=false) or set ALLOW_HARD_DELETE_BUSINESS_ENTITIES=true explicitly.'
  );
  error.code = 'RESTAURANT_HARD_DELETE_BLOCKED';
  return next(error);
};

const hasPlatformInUpdate = (update = {}) => {
  if (!update || typeof update !== 'object') return false;
  if (Object.prototype.hasOwnProperty.call(update, 'platform')) return true;

  const operatorKeys = ['$set', '$setOnInsert', '$unset', '$replaceRoot', '$replaceWith'];
  for (const key of operatorKeys) {
    const payload = update[key];
    if (payload && typeof payload === 'object' && Object.prototype.hasOwnProperty.call(payload, 'platform')) {
      return true;
    }
  }

  return false;
};

const blockRestaurantPlatformMutation = function (next) {
  if (canMutateRestaurantPlatform()) return next();

  // Document save flow
  if (this && this.constructor && this.constructor.modelName === 'Restaurant') {
    if (!this.isNew && this.isModified && this.isModified('platform')) {
      const error = new Error(
        'Restaurant platform mutation is blocked. Create the correct entity type instead of changing platform.'
      );
      error.code = 'RESTAURANT_PLATFORM_MUTATION_BLOCKED';
      return next(error);
    }
    return next();
  }

  // Query update flow
  const update = this?.getUpdate ? this.getUpdate() : null;
  if (hasPlatformInUpdate(update)) {
    const error = new Error(
      'Restaurant platform mutation is blocked. Create the correct entity type instead of changing platform.'
    );
    error.code = 'RESTAURANT_PLATFORM_MUTATION_BLOCKED';
    return next(error);
  }

  return next();
};

restaurantSchema.pre('save', blockRestaurantPlatformMutation);
restaurantSchema.pre('updateOne', blockRestaurantPlatformMutation);
restaurantSchema.pre('updateMany', blockRestaurantPlatformMutation);
restaurantSchema.pre('findOneAndUpdate', blockRestaurantPlatformMutation);

restaurantSchema.pre('deleteOne', { document: true, query: false }, blockRestaurantHardDelete);
restaurantSchema.pre('deleteOne', { document: false, query: true }, blockRestaurantHardDelete);
restaurantSchema.pre('deleteMany', blockRestaurantHardDelete);
restaurantSchema.pre('findOneAndDelete', blockRestaurantHardDelete);
restaurantSchema.pre('findByIdAndDelete', blockRestaurantHardDelete);

export default mongoose.model('Restaurant', restaurantSchema);


