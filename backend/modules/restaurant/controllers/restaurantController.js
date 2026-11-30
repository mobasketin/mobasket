import Restaurant from '../models/Restaurant.js';
import OutletTimings from '../models/OutletTimings.js';
import GroceryStore from '../../grocery/models/GroceryStore.js';
import Menu from '../models/Menu.js';
import Zone from '../../admin/models/Zone.js';
import { successResponse, errorResponse } from '../../../shared/utils/response.js';
import { uploadToCloudinary, deleteFromCloudinary } from '../../../shared/utils/cloudinaryService.js';
import { initializeCloudinary } from '../../../config/cloudinary.js';
import asyncHandler from '../../../shared/middleware/asyncHandler.js';
import mongoose from 'mongoose';
import Order from '../../order/models/Order.js';
import { isOpenFromOutletTimings } from '../utils/outletTimingStatus.js';

/**
 * Check if a point is within a zone polygon using ray casting algorithm
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @param {Array} zoneCoordinates - Zone coordinates array
 * @returns {boolean}
 */
function isPointInZone(lat, lng, zoneCoordinates) {
  if (!zoneCoordinates || zoneCoordinates.length < 3) return false;

  let inside = false;
  for (let i = 0, j = zoneCoordinates.length - 1; i < zoneCoordinates.length; j = i++) {
    const coordI = zoneCoordinates[i];
    const coordJ = zoneCoordinates[j];

    const xi = typeof coordI === 'object' ? (coordI.latitude || coordI.lat) : null;
    const yi = typeof coordI === 'object' ? (coordI.longitude || coordI.lng) : null;
    const xj = typeof coordJ === 'object' ? (coordJ.latitude || coordJ.lat) : null;
    const yj = typeof coordJ === 'object' ? (coordJ.longitude || coordJ.lng) : null;

    if (xi === null || yi === null || xj === null || yj === null) continue;

    const intersect = ((yi > lng) !== (yj > lng)) &&
      (lat < (xj - xi) * (lng - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Check if a restaurant's location (pin) is within any active zone
 * @param {number} restaurantLat - Restaurant latitude
 * @param {number} restaurantLng - Restaurant longitude
 * @param {Array} activeZones - Array of active zones (cached)
 * @returns {boolean}
 */
function isRestaurantInAnyZone(restaurantLat, restaurantLng, activeZones) {
  if (!restaurantLat || !restaurantLng) return false;

  for (const zone of activeZones) {
    if (!zone.coordinates || zone.coordinates.length < 3) continue;

    let isInZone = false;
    if (typeof zone.containsPoint === 'function') {
      isInZone = zone.containsPoint(restaurantLat, restaurantLng);
    } else {
      isInZone = isPointInZone(restaurantLat, restaurantLng, zone.coordinates);
    }

    if (isInZone) {
      return true;
    }
  }

  return false;
}

/**
 * Get restaurant's zoneId based on location
 * @param {number} restaurantLat - Restaurant latitude
 * @param {number} restaurantLng - Restaurant longitude
 * @param {Array} activeZones - Array of active zones
 * @returns {string|null} Zone ID or null
 */
function getRestaurantZoneIds(restaurantLat, restaurantLng, activeZones) {
  if (!Number.isFinite(restaurantLat) || !Number.isFinite(restaurantLng)) return [];

  const zoneIds = [];

  for (const zone of activeZones) {
    if (!zone.coordinates || zone.coordinates.length < 3) continue;

    let isInZone = false;
    if (typeof zone.containsPoint === 'function') {
      isInZone = zone.containsPoint(restaurantLat, restaurantLng);
    } else {
      isInZone = isPointInZone(restaurantLat, restaurantLng, zone.coordinates);
    }

    if (isInZone && zone?._id) {
      zoneIds.push(zone._id.toString());
    }
  }

  return zoneIds;
}

function getNormalizedEntityZoneIds(restaurant, activeZones = []) {
  const resolvedZoneIds = new Set();
  const explicitZoneId = String(
    restaurant?.zoneId?._id ||
    restaurant?.zoneId?.id ||
    restaurant?.zoneId ||
    ''
  ).trim();

  if (explicitZoneId) {
    const explicitZone = activeZones.find((zone) => String(zone?._id || '') === explicitZoneId);
    if (explicitZone?._id) {
      resolvedZoneIds.add(String(explicitZone._id));
    }
  }

  const entityIdCandidates = new Set([
    String(restaurant?._id || '').trim(),
    String(restaurant?.restaurantId || '').trim()
  ].filter(Boolean));

  activeZones.forEach((zone) => {
    const linkedRestaurantId = String(zone?.restaurantId?._id || zone?.restaurantId || '').trim();
    if (linkedRestaurantId && entityIdCandidates.has(linkedRestaurantId)) {
      resolvedZoneIds.add(String(zone._id));
    }
  });

  const lat = Number(restaurant?.location?.latitude ?? restaurant?.location?.coordinates?.[1]);
  const lng = Number(restaurant?.location?.longitude ?? restaurant?.location?.coordinates?.[0]);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    getRestaurantZoneIds(lat, lng, activeZones).forEach((zoneId) => resolvedZoneIds.add(zoneId));
  }

  return Array.from(resolvedZoneIds);
}

function getRestaurantPlatform(restaurant) {
  return restaurant?.platform === 'mogrocery' ? 'mogrocery' : 'mofood';
}

function normalizePlatformFilter(value) {
  if (value === 'mogrocery') return 'mogrocery';
  if (value === 'mofood') return 'mofood';
  return null;
}

function normalizeCityValue(value = '') {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function matchesRequestedCity(restaurant, requestedCity) {
  const normalizedRequestedCity = normalizeCityValue(requestedCity);
  if (!normalizedRequestedCity) return true;

  const candidates = [
    restaurant?.location?.city,
    restaurant?.location?.area,
    restaurant?.location?.formattedAddress,
    restaurant?.location?.address,
    restaurant?.onboarding?.step1?.location?.city,
    restaurant?.onboarding?.step1?.location?.formattedAddress
  ];

  return candidates.some((candidate) => {
    const normalizedCandidate = normalizeCityValue(candidate);
    return normalizedCandidate.includes(normalizedRequestedCity);
  });
}

function buildRequestedCityMongoCondition(requestedCity) {
  const normalizedRequestedCity = normalizeCityValue(requestedCity);
  if (!normalizedRequestedCity) return null;

  const cityRegex = new RegExp(normalizedRequestedCity, 'i');
  return {
    $or: [
      { 'location.city': cityRegex },
      { 'location.area': cityRegex },
      { 'location.formattedAddress': cityRegex },
      { 'location.address': cityRegex },
      { 'onboarding.step1.location.city': cityRegex },
      { 'onboarding.step1.location.formattedAddress': cityRegex }
    ]
  };
}

const RESTAURANT_LIST_LITE_SELECT = [
  'restaurantId',
  'slug',
  'name',
  'platform',
  'profileImage',
  'coverImages',
  'menuImages',
  'cuisines',
  'location',
  'rating',
  'totalRatings',
  'estimatedDeliveryTime',
  'distance',
  'priceRange',
  'offer',
  'featuredDish',
  'featuredPrice',
  'zoneId',
  'zoneRanks',
  'isActive',
  'isAcceptingOrders',
].join(' ');

const isInlineDataUri = (value = '') =>
  typeof value === 'string' && value.trim().toLowerCase().startsWith('data:');

const sanitizeImageValue = (value) => {
  if (!value) return value;
  if (typeof value === 'string') return isInlineDataUri(value) ? '' : value;
  if (Array.isArray(value)) return value.map(sanitizeImageValue).filter(Boolean);
  if (typeof value === 'object') {
    const next = { ...value };
    ['url', 'image', 'imageUrl', 'secure_url', 'src'].forEach((key) => {
      if (typeof next[key] === 'string' && isInlineDataUri(next[key])) {
        next[key] = '';
      }
    });
    return next;
  }
  return value;
};

const sanitizeRestaurantListEntry = (restaurant = {}) => ({
  ...restaurant,
  profileImage: sanitizeImageValue(restaurant.profileImage),
  coverImages: Array.isArray(restaurant.coverImages)
    ? restaurant.coverImages.map(sanitizeImageValue).filter(Boolean)
    : [],
  menuImages: Array.isArray(restaurant.menuImages)
    ? restaurant.menuImages.map(sanitizeImageValue).filter(Boolean)
    : [],
  logo: sanitizeImageValue(restaurant.logo),
  image: sanitizeImageValue(restaurant.image),
  storeImage: sanitizeImageValue(restaurant.storeImage),
});

const under250Cache = new Map();
const UNDER_250_CACHE_TTL_MS = 2 * 60 * 1000;
const restaurantListCache = new Map();
const RESTAURANT_LIST_CACHE_TTL_MS = 60 * 1000;
const RESTAURANT_LIST_DEFAULT_LIMIT = 30;
const RESTAURANT_LIST_MAX_LIMIT = 50;

function getUnder250Cache(cacheKey) {
  const cached = under250Cache.get(cacheKey);
  if (!cached) return null;
  if (Date.now() - cached.timestamp > UNDER_250_CACHE_TTL_MS) {
    under250Cache.delete(cacheKey);
    return null;
  }
  return cached.payload;
}

function getRestaurantListCache(cacheKey) {
  const cached = restaurantListCache.get(cacheKey);
  if (!cached) return null;
  if (Date.now() - cached.timestamp > RESTAURANT_LIST_CACHE_TTL_MS) {
    restaurantListCache.delete(cacheKey);
    return null;
  }
  return cached.payload;
}

function setRestaurantListCache(cacheKey, payload) {
  restaurantListCache.set(cacheKey, {
    payload,
    timestamp: Date.now(),
  });
}

function normalizeRestaurantListLimit(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return RESTAURANT_LIST_DEFAULT_LIMIT;
  }
  return Math.min(parsed, RESTAURANT_LIST_MAX_LIMIT);
}

function normalizeRestaurantListOffset(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return parsed;
}

function setUnder250Cache(cacheKey, payload) {
  if (under250Cache.size > 80) {
    const firstKey = under250Cache.keys().next().value;
    if (firstKey) under250Cache.delete(firstKey);
  }
  under250Cache.set(cacheKey, {
    timestamp: Date.now(),
    payload,
  });
}

async function getMenuWithSanitizedItemImages(restaurantId) {
  const menuResult = await Menu.aggregate([
    {
      $match: {
        restaurant: restaurantId,
        isActive: true,
      },
    },
    {
      $project: {
        restaurant: 1,
        isActive: 1,
        sections: {
          $map: {
            input: { $ifNull: ['$sections', []] },
            as: 'section',
            in: {
              $mergeObjects: [
                '$$section',
                {
                  items: {
                    $map: {
                      input: { $ifNull: ['$$section.items', []] },
                      as: 'item',
                      in: {
                        $mergeObjects: [
                          '$$item',
                          {
                            image: {
                              $let: {
                                vars: { img: { $ifNull: ['$$item.image', ''] } },
                                in: {
                                  $cond: [
                                    {
                                      $regexMatch: {
                                        input: '$$img',
                                        regex: '^data:',
                                        options: 'i',
                                      },
                                    },
                                    '',
                                    '$$img',
                                  ],
                                },
                              },
                            },
                            images: {
                              $filter: {
                                input: { $ifNull: ['$$item.images', []] },
                                as: 'img',
                                cond: {
                                  $not: [
                                    {
                                      $regexMatch: {
                                        input: { $ifNull: ['$$img', ''] },
                                        regex: '^data:',
                                        options: 'i',
                                      },
                                    },
                                  ],
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  },
                  subsections: {
                    $map: {
                      input: { $ifNull: ['$$section.subsections', []] },
                      as: 'subsection',
                      in: {
                        $mergeObjects: [
                          '$$subsection',
                          {
                            items: {
                              $map: {
                                input: { $ifNull: ['$$subsection.items', []] },
                                as: 'item',
                                in: {
                                  $mergeObjects: [
                                    '$$item',
                                    {
                                      image: {
                                        $let: {
                                          vars: { img: { $ifNull: ['$$item.image', ''] } },
                                          in: {
                                            $cond: [
                                              {
                                                $regexMatch: {
                                                  input: '$$img',
                                                  regex: '^data:',
                                                  options: 'i',
                                                },
                                              },
                                              '',
                                              '$$img',
                                            ],
                                          },
                                        },
                                      },
                                      images: {
                                        $filter: {
                                          input: { $ifNull: ['$$item.images', []] },
                                          as: 'img',
                                          cond: {
                                            $not: [
                                              {
                                                $regexMatch: {
                                                  input: { $ifNull: ['$$img', ''] },
                                                  regex: '^data:',
                                                  options: 'i',
                                                },
                                              },
                                            ],
                                          },
                                        },
                                      },
                                    },
                                  ],
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    },
  ]);

  return menuResult[0] || null;
}

function getActiveZoneQueryByPlatform(platform = 'mofood') {
  return platform === 'mogrocery'
    ? { isActive: true, platform: 'mogrocery' }
    : { isActive: true, $or: [{ platform: 'mofood' }, { platform: { $exists: false } }] };
}

// Get all restaurants (for user module)
export const getRestaurants = async (req, res) => {
  const start = Date.now();
  console.log('🔥 [Home] /restaurant/list hit', {
    at: new Date().toISOString(),
    platform: req.query?.platform || '',
    zoneId: req.query?.zoneId || '',
    onlyZone: req.query?.onlyZone || '',
    city: req.query?.city || '',
    lite: req.query?.lite || '',
    limit: req.query?.limit || '',
  });

  try {
    const {
      limit = 50,
      offset = 0,
      sortBy,
      cuisine,
      minRating,
      maxDeliveryTime,
      maxDistance,
      maxPrice,
      hasOffers,
      platform,
      city,
      zoneId // User's zone ID (optional - used only for validation/metadata)
    } = req.query;
    const normalizedLimit = normalizeRestaurantListLimit(limit);
    const normalizedOffset = normalizeRestaurantListOffset(offset);
    const requestedPlatform = normalizePlatformFilter(platform);
    const liteResponse = String(req.query?.lite || '').toLowerCase() === 'true';
    const restaurantListCacheKey = liteResponse
      ? JSON.stringify({
          limit: normalizedLimit,
          offset: normalizedOffset,
          sortBy: sortBy || '',
          cuisine: cuisine || '',
          minRating: minRating || '',
          maxDeliveryTime: maxDeliveryTime || '',
          maxDistance: maxDistance || '',
          maxPrice: maxPrice || '',
          hasOffers: hasOffers || '',
          platform: requestedPlatform || '',
          city: normalizeCityValue(city),
          zoneId: String(zoneId || '').trim(),
          onlyZone: String(req.query.onlyZone || '').trim(),
          topRated: String(req.query.topRated || '').trim(),
          trusted: String(req.query.trusted || '').trim(),
        })
      : '';
    const projection = liteResponse
      ? RESTAURANT_LIST_LITE_SELECT
      : '-owner -createdAt -updatedAt -password';

    if (restaurantListCacheKey) {
      const cachedPayload = getRestaurantListCache(restaurantListCacheKey);
      if (cachedPayload) {
        return successResponse(res, 200, 'Restaurants retrieved successfully', cachedPayload);
      }
    }

    // Optional: Zone lookup - if zoneId is provided, validate and enforce same-zone listing.
    let userZone = null;
    if (zoneId) {
      const zoneIdString = String(zoneId).trim();
      if (mongoose.Types.ObjectId.isValid(zoneIdString)) {
        userZone = await Zone.findById(zoneIdString).lean();
        if (!userZone || !userZone.isActive) {
          userZone = null;
        } else if (requestedPlatform && userZone.platform && userZone.platform !== requestedPlatform) {
          userZone = null;
        }
      } else {
        userZone = null;
      }
    }

    const requestedZoneFilter = Boolean(zoneId);
    const userZoneIdNormalized = userZone?._id ? userZone._id.toString() : null;
    const strictZoneFilterRequested = req.query.onlyZone === 'true';
    const strictZoneFilterResolved = strictZoneFilterRequested || requestedZoneFilter;

    // When client asks for zone filtering (or provides zoneId), never fall back to all restaurants.
    if (strictZoneFilterResolved && !userZoneIdNormalized) {
      return successResponse(res, 200, 'Restaurants retrieved successfully', {
        restaurants: [],
        total: 0,
        filters: {
          sortBy,
          cuisine,
          minRating,
          maxDeliveryTime,
          maxDistance,
          maxPrice,
          hasOffers
        }
      });
    }
    const activeZones = requestedPlatform
      ? await Zone.find(getActiveZoneQueryByPlatform(requestedPlatform)).lean()
      : await Zone.find({ isActive: true }).lean();
    const mofoodZones = activeZones.filter((zone) => normalizePlatformFilter(zone?.platform || 'mofood') !== 'mogrocery');
    const mogroceryZones = activeZones.filter((zone) => normalizePlatformFilter(zone?.platform) === 'mogrocery');

    // Build query
    const query = { isActive: true };
    if (requestedPlatform) {
      query.platform = requestedPlatform;
    }
    if (city) {
      const cityCondition = buildRequestedCityMongoCondition(city);
      if (cityCondition) {
        query.$and = [...(query.$and || []), cityCondition];
      }
    }

    // Cuisine filter
    if (cuisine) {
      query.cuisines = { $in: [new RegExp(cuisine, 'i')] };
    }

    // Rating filter
    if (minRating) {
      query.rating = { $gte: parseFloat(minRating) };
    }

    // Trust filters (top-rated = 4.5+, trusted = 4.0+ with high totalRatings)
    if (req.query.topRated === 'true') {
      query.rating = { $gte: 4.5 };
    } else if (req.query.trusted === 'true') {
      query.rating = { $gte: 4.0 };
      query.totalRatings = { $gte: 100 }; // At least 100 ratings to be "trusted"
    }

    // Delivery time filter (estimatedDeliveryTime contains time in format "25-30 mins")
    if (maxDeliveryTime) {
      const maxTime = parseInt(maxDeliveryTime);
      query.$or = [
        { estimatedDeliveryTime: { $regex: new RegExp(`(\\d+)-?\\d*\\s*mins?`, 'i') } }
      ];
      // We'll filter this in application logic since it's a string field
    }

    // Distance filter (distance is stored as string like "1.2 km")
    if (maxDistance) {
      const maxDist = parseFloat(maxDistance);
      query.$or = [
        { distance: { $regex: new RegExp(`\\d+\\.?\\d*\\s*km`, 'i') } }
      ];
      // We'll filter this in application logic since it's a string field
    }

    // Price range filter
    if (maxPrice) {
      const priceMap = { 200: ['$'], 500: ['$', '$$'] };
      if (priceMap[maxPrice]) {
        query.priceRange = { $in: priceMap[maxPrice] };
      }
    }

    // Offers filter
    if (hasOffers === 'true') {
      query.$or = [
        { offer: { $exists: true, $ne: null, $ne: '' } },
        { featuredPrice: { $exists: true } }
      ];
    }

    // Build sort object
    let sortObj = { createdAt: -1 }; // Default: Latest first

    if (sortBy) {
      switch (sortBy) {
        case 'price-low':
          sortObj = { priceRange: 1, rating: -1 }; // $ < $$ < $$$, then by rating
          break;
        case 'price-high':
          sortObj = { priceRange: -1, rating: -1 }; // $$$$ > $$$ > $$ > $, then by rating
          break;
        case 'rating-high':
          sortObj = { rating: -1, totalRatings: -1 }; // Highest rating first
          break;
        case 'rating-low':
          sortObj = { rating: 1, totalRatings: -1 }; // Lowest rating first
          break;
        case 'relevance':
        default:
          sortObj = { rating: -1, totalRatings: -1, createdAt: -1 }; // Relevance: high rating + recent
          break;
      }
    }

    const isMogroceryRequest = requestedPlatform === 'mogrocery';

    // Fetch entities
    let restaurants = [];
    if (isMogroceryRequest) {
      const groceryQuery = { isActive: true };

      if (cuisine) {
        groceryQuery.cuisines = { $in: [new RegExp(cuisine, 'i')] };
      }
      if (city) {
        const cityCondition = buildRequestedCityMongoCondition(city);
        if (cityCondition) {
          groceryQuery.$and = [...(groceryQuery.$and || []), cityCondition];
        }
      }

      if (minRating) {
        groceryQuery.rating = { $gte: parseFloat(minRating) };
      }

      if (req.query.topRated === 'true') {
        groceryQuery.rating = { $gte: 4.5 };
      } else if (req.query.trusted === 'true') {
        groceryQuery.rating = { $gte: 4.0 };
        groceryQuery.totalRatings = { $gte: 100 };
      }

      if (maxDeliveryTime) {
        groceryQuery.$or = [
          { estimatedDeliveryTime: { $regex: new RegExp(`(\\d+)-?\\d*\\s*mins?`, 'i') } }
        ];
      }

      if (maxDistance) {
        groceryQuery.$or = [
          { distance: { $regex: new RegExp(`\\d+\\.?\\d*\\s*km`, 'i') } }
        ];
      }

      if (maxPrice) {
        const priceMap = { 200: ['$'], 500: ['$', '$$'] };
        if (priceMap[maxPrice]) {
          groceryQuery.priceRange = { $in: priceMap[maxPrice] };
        }
      }

      if (hasOffers === 'true') {
        groceryQuery.$or = [
          { offer: { $exists: true, $ne: null, $ne: '' } },
          { featuredPrice: { $exists: true } }
        ];
      }

      restaurants = await GroceryStore.find(groceryQuery)
        .select(projection)
        .sort(sortObj)
        .limit(normalizedLimit)
        .skip(normalizedOffset)
        .lean();
    } else {
      restaurants = await Restaurant.find(query)
        .select(projection)
        .sort(sortObj)
        .limit(normalizedLimit)
        .skip(normalizedOffset)
        .lean();
    }

    restaurants = restaurants.filter((restaurant) => {
      if (!matchesRequestedCity(restaurant, city)) return false;

      const restaurantPlatform = getRestaurantPlatform(restaurant);
      if (requestedPlatform && restaurantPlatform !== requestedPlatform) return false;

      const platformZones = restaurantPlatform === 'mogrocery' ? mogroceryZones : mofoodZones;
      const restaurantZoneIds = getNormalizedEntityZoneIds(restaurant, platformZones);
      if (restaurantZoneIds.length === 0) return !strictZoneFilterResolved;

      if (strictZoneFilterResolved && !restaurantZoneIds.includes(userZoneIdNormalized)) {
        return false;
      }

      const preferredZoneId =
        (userZoneIdNormalized && restaurantZoneIds.includes(userZoneIdNormalized) && userZoneIdNormalized) ||
        restaurantZoneIds[0] ||
        null;
      const matchedZoneRank = Array.isArray(restaurant.zoneRanks)
        ? restaurant.zoneRanks.find((entry) => String(entry?.zoneId || '') === String(preferredZoneId || ''))
        : null;
      restaurant.zoneId = preferredZoneId;
      restaurant.zoneIds = restaurantZoneIds;
      restaurant.zoneRank = Number(matchedZoneRank?.rank || 0);

      return true;
    });
    if (!isMogroceryRequest && restaurants.length > 0) {
      const restaurantIds = restaurants
        .map((restaurant) => restaurant?._id)
        .filter(Boolean);

      if (restaurantIds.length > 0) {
        const outletTimingDocs = await OutletTimings.find({
          restaurantId: { $in: restaurantIds },
          isActive: true,
        })
          .select('restaurantId timings')
          .lean();

        const timingByRestaurantId = new Map(
          outletTimingDocs.map((doc) => [String(doc.restaurantId), doc.timings || []])
        );

        restaurants = restaurants.map((restaurant) => {
          const timing = timingByRestaurantId.get(String(restaurant._id));
          const manuallyAcceptingOrders = restaurant.isAcceptingOrders !== false;
          if (!timing) {
            return {
              ...restaurant,
              isAcceptingOrders: manuallyAcceptingOrders,
            };
          }
          return {
            ...restaurant,
            isAcceptingOrders: manuallyAcceptingOrders && isOpenFromOutletTimings(timing),
          };
        });
      }
    }

    // Dynamic rating calculation for the restaurant list
    if (!liteResponse && restaurants.length > 0) {
      try {
        const idStrings = restaurants.map((r) => String(r._id || r.restaurantId || ""));
        const idObjects = idStrings.filter((id) => mongoose.Types.ObjectId.isValid(id)).map((id) => new mongoose.Types.ObjectId(id));
        const combinedIds = Array.from(new Set([...idStrings, ...idObjects]));

        const ratingAggr = await Order.aggregate([
          {
            $match: {
              restaurantId: { $in: combinedIds },
              status: "delivered",
              "review.rating": { $exists: true, $ne: null, $gt: 0 }
            }
          },
          {
            $group: {
              _id: "$restaurantId",
              avgRating: { $avg: "$review.rating" },
              count: { $sum: 1 }
            }
          }
        ]);

        const ratingDataMap = new Map();
        ratingAggr.forEach((item) => {
          ratingDataMap.set(String(item._id), item);
        });

        restaurants = restaurants.map((r) => {
          const stats = ratingDataMap.get(String(r._id)) || ratingDataMap.get(String(r.restaurantId));
          if (stats) {
            return {
              ...r,
              rating: Number(stats.avgRating.toFixed(1)),
              totalRatings: stats.count,
              reviewCount: stats.count
            };
          }
          return r;
        });
      } catch (aggrError) {
        console.error("Rating aggregation error:", aggrError);
      }
    }

    // Apply string-based filters that can't be done in MongoDB query
    if (maxDeliveryTime) {
      const maxTime = parseInt(maxDeliveryTime);
      restaurants = restaurants.filter(r => {
        if (!r.estimatedDeliveryTime) return false;
        const timeMatch = r.estimatedDeliveryTime.match(/(\d+)/);
        return timeMatch && parseInt(timeMatch[1]) <= maxTime;
      });
    }

    if (maxDistance) {
      const maxDist = parseFloat(maxDistance);
      restaurants = restaurants.filter(r => {
        if (!r.distance) return false;
        const distMatch = r.distance.match(/(\d+\.?\d*)/);
        return distMatch && parseFloat(distMatch[1]) <= maxDist;
      });
    }

    if (liteResponse) {
      restaurants = restaurants.map(sanitizeRestaurantListEntry);
    }

    restaurants.sort((a, b) => {
      const aRank = Number(a?.zoneRank || 0);
      const bRank = Number(b?.zoneRank || 0);
      if (aRank !== bRank) {
        if (aRank <= 0) return 1;
        if (bRank <= 0) return -1;
        return aRank - bRank;
      }
      return 0;
    });

    // Get total count (before filtering by string fields)
    const total = restaurants.length;

    const payload = {
      restaurants,
      total,
      filters: {
        sortBy,
        cuisine,
        minRating,
        maxDeliveryTime,
        maxDistance,
        maxPrice,
        hasOffers
      }
    };

    if (restaurantListCacheKey) {
      setRestaurantListCache(restaurantListCacheKey, payload);
    }

    return successResponse(res, 200, 'Restaurants retrieved successfully', payload);
  } catch (error) {
    console.error('Error fetching restaurants:', error);
    return errorResponse(res, 500, 'Failed to fetch restaurants');
  } finally {
    console.log('⏱️ [Home] /restaurant/list took:', Date.now() - start, 'ms');
  }
};

// Get restaurant by ID or slug
export const getRestaurantById = async (req, res) => {
  try {
    const { id } = req.params;

    // Build query conditions - only include _id if it's a valid ObjectId
    const queryConditions = {
      isActive: true,
    };

    const orConditions = [
      { restaurantId: id },
      { slug: id },
    ];

    // Only add _id condition if the id is a valid ObjectId
    if (mongoose.Types.ObjectId.isValid(id) && id.length === 24) {
      orConditions.push({ _id: new mongoose.Types.ObjectId(id) });
    }

    queryConditions.$or = orConditions;

    let restaurant = await Restaurant.findOne(queryConditions)
      .select('-owner -createdAt -updatedAt')
      .lean();

    // Fallback for mogrocery store entities migrated to dedicated GroceryStore collection.
    const isRestaurantEntity = Boolean(restaurant);
    if (!restaurant) {
      const groceryConditions = [{ restaurantId: id }, { slug: id }];
      if (mongoose.Types.ObjectId.isValid(id) && id.length === 24) {
        groceryConditions.push({ _id: new mongoose.Types.ObjectId(id) });
      }

      restaurant = await GroceryStore.findOne({
        isActive: true,
        $or: groceryConditions,
      })
        .select('-owner -createdAt -updatedAt -password')
        .lean();
    }

    if (!restaurant) {
      return errorResponse(res, 404, 'Restaurant not found');
    }

    if (isRestaurantEntity && restaurant?._id) {
      const outletTimings = await OutletTimings.findOne({
        restaurantId: restaurant._id,
        isActive: true,
      })
        .select('timings')
        .lean();

      restaurant.isAcceptingOrders =
        restaurant.isAcceptingOrders !== false &&
        isOpenFromOutletTimings(outletTimings?.timings || []);
    }

    // Calculate rating from reviews in orders
    if (restaurant && (restaurant._id || restaurant.restaurantId)) {
      const targetId = (restaurant._id || restaurant.restaurantId).toString();
      // Search by either ObjectId or legacy String ID
      const query = {
        $or: [
          { restaurantId: targetId },
        ],
        status: 'delivered',
        'review.rating': { $exists: true, $gt: 0 }
      };

      if (mongoose.Types.ObjectId.isValid(targetId)) {
        query.$or.push({ restaurantId: new mongoose.Types.ObjectId(targetId) });
      }

      const ratedOrders = await Order.find(query)
        .select('review.rating')
        .lean();

      if (ratedOrders.length > 0) {
        const totalRatingSum = ratedOrders.reduce((sum, o) => sum + (o.review?.rating || 0), 0);
        restaurant.rating = Number((totalRatingSum / ratedOrders.length).toFixed(1));
        restaurant.totalRatings = ratedOrders.length;
        restaurant.reviewCount = ratedOrders.length;
      } else {
        // Fallback or keep as-is if no new reviews
        restaurant.rating = restaurant.rating || 0;
        restaurant.totalRatings = restaurant.totalRatings || 0;
      }
    }

    return successResponse(res, 200, 'Restaurant retrieved successfully', {
      restaurant,
    });
  } catch (error) {
    console.error('Error fetching restaurant:', error);
    return errorResponse(res, 500, 'Failed to fetch restaurant');
  }
};

// Get restaurant by owner (for restaurant module)
export const getRestaurantByOwner = async (req, res) => {
  try {
    const restaurantId = req.restaurant._id;

    const restaurant = await Restaurant.findById(restaurantId)
      .lean();

    if (!restaurant) {
      return errorResponse(res, 404, 'Restaurant not found');
    }

    const outletTimings = await OutletTimings.findOne({
      restaurantId,
      isActive: true,
    })
      .select('timings')
      .lean();

    restaurant.isAcceptingOrders =
      restaurant.isAcceptingOrders !== false &&
      isOpenFromOutletTimings(outletTimings?.timings || []);

    return successResponse(res, 200, 'Restaurant retrieved successfully', {
      restaurant,
    });
  } catch (error) {
    console.error('Error fetching restaurant:', error);
    return errorResponse(res, 500, 'Failed to fetch restaurant');
  }
};

// Create/Update restaurant from onboarding data
export const createRestaurantFromOnboarding = async (onboardingData, restaurantId) => {
  try {
    const { step1, step2, step4 } = onboardingData;

    if (!step1 || !step2) {
      throw new Error('Incomplete onboarding data: Missing step1 or step2');
    }

    // Validate required fields
    if (!step1.restaurantName) {
      throw new Error('Restaurant name is required');
    }

    // Find existing restaurant
    const existing = await Restaurant.findById(restaurantId);

    if (!existing) {
      throw new Error('Restaurant not found');
    }

    // Generate slug from restaurant name
    let baseSlug = step1.restaurantName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    // Check if slug needs to be unique (if it's different from existing)
    let slug = baseSlug;
    if (existing.slug !== baseSlug) {
      // Check if the new slug already exists for another restaurant
      const existingBySlug = await Restaurant.findOne({ slug: baseSlug, _id: { $ne: existing._id } });
      if (existingBySlug) {
        // Make slug unique by appending a number
        let counter = 1;
        let uniqueSlug = `${baseSlug}-${counter}`;
        while (await Restaurant.findOne({ slug: uniqueSlug, _id: { $ne: existing._id } })) {
          counter++;
          uniqueSlug = `${baseSlug}-${counter}`;
        }
        slug = uniqueSlug;
        console.log(`Slug already exists, using unique slug: ${slug}`);
      }
    } else {
      slug = existing.slug; // Keep existing slug
    }

    // Update existing restaurant with latest onboarding data
    existing.name = step1.restaurantName || existing.name;
    existing.slug = slug;
    existing.ownerName = step1.ownerName || existing.ownerName;
    existing.ownerEmail = step1.ownerEmail || existing.ownerEmail;
    existing.ownerPhone = step1.ownerPhone || existing.ownerPhone;
    existing.primaryContactNumber = step1.primaryContactNumber || existing.primaryContactNumber;
    if (step1.location) existing.location = step1.location;

    // Update step2 data - always update even if empty arrays
    if (step2) {
      if (step2.profileImageUrl) {
        existing.profileImage = step2.profileImageUrl;
      }
      if (step2.menuImageUrls) {
        existing.menuImages = step2.menuImageUrls; // Update even if empty array
      }
      if (step2.cuisines) {
        existing.cuisines = step2.cuisines; // Update even if empty array
      }
      if (step2.deliveryTimings) {
        existing.deliveryTimings = step2.deliveryTimings;
      }
      if (step2.openDays) {
        existing.openDays = step2.openDays; // Update even if empty array
      }
    }

    // Update step4 data if available
    if (step4) {
      if (step4.estimatedDeliveryTime) existing.estimatedDeliveryTime = step4.estimatedDeliveryTime;
      if (step4.distance) existing.distance = step4.distance;
      if (step4.priceRange) existing.priceRange = step4.priceRange;
      if (step4.featuredDish) existing.featuredDish = step4.featuredDish;
      if (step4.featuredPrice !== undefined) existing.featuredPrice = step4.featuredPrice;
      if (step4.offer) existing.offer = step4.offer;
    }

    existing.isActive = true; // Ensure it's active

    try {
      await existing.save();
    } catch (saveError) {
      if (saveError.code === 11000 && saveError.keyPattern && saveError.keyPattern.slug) {
        // Slug conflict - try to make it unique
        let counter = 1;
        let uniqueSlug = `${slug}-${counter}`;
        while (await Restaurant.findOne({ slug: uniqueSlug, _id: { $ne: existing._id } })) {
          counter++;
          uniqueSlug = `${slug}-${counter}`;
        }
        existing.slug = uniqueSlug;
        await existing.save();
        console.log(`Updated slug to unique value: ${uniqueSlug}`);
      } else {
        throw saveError;
      }
    }
    console.log('✅ Restaurant updated successfully:', {
      restaurantId: existing.restaurantId,
      _id: existing._id,
      name: existing.name,
      isActive: existing.isActive,
    });
    return existing;

  } catch (error) {
    console.error('Error creating restaurant from onboarding:', error);
    console.error('Error stack:', error.stack);
    console.error('Onboarding data received:', {
      hasStep1: !!onboardingData?.step1,
      hasStep2: !!onboardingData?.step2,
      step1Keys: onboardingData?.step1 ? Object.keys(onboardingData.step1) : [],
      step2Keys: onboardingData?.step2 ? Object.keys(onboardingData.step2) : [],
    });
    throw error;
  }
};

/**
 * Update restaurant profile
 * PUT /api/restaurant/profile
 */
export const updateRestaurantProfile = asyncHandler(async (req, res) => {
  try {
    const restaurantId = req.restaurant._id;
    const { profileImage, menuImages, name, cuisines, location, ownerName, ownerEmail, ownerPhone } = req.body;

    const restaurant = await Restaurant.findById(restaurantId);

    if (!restaurant) {
      return errorResponse(res, 404, 'Restaurant not found');
    }

    const updateData = {};

    // Update profile image if provided
    if (profileImage) {
      updateData.profileImage = profileImage;
    }

    // Update menu images if provided
    if (menuImages !== undefined) {
      updateData.menuImages = menuImages;
    }

    // Update name if provided
    if (name) {
      updateData.name = name;
      // Regenerate slug if name changed
      if (name !== restaurant.name) {
        let baseSlug = name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '');

        // Check if slug already exists for another restaurant
        let slug = baseSlug;
        const existingBySlug = await Restaurant.findOne({ slug: baseSlug, _id: { $ne: restaurantId } });
        if (existingBySlug) {
          let counter = 1;
          let uniqueSlug = `${baseSlug}-${counter}`;
          while (await Restaurant.findOne({ slug: uniqueSlug, _id: { $ne: restaurantId } })) {
            counter++;
            uniqueSlug = `${baseSlug}-${counter}`;
          }
          slug = uniqueSlug;
        }
        updateData.slug = slug;
      }
    }

    // Update cuisines if provided
    if (cuisines !== undefined) {
      updateData.cuisines = cuisines;
    }

    // Update location if provided
    if (location) {
      // Ensure coordinates array is set if latitude/longitude exist
      if (location.latitude && location.longitude && !location.coordinates) {
        location.coordinates = [location.longitude, location.latitude]; // GeoJSON format: [lng, lat]
      }

      // If coordinates array exists but no lat/lng, extract them
      if (location.coordinates && Array.isArray(location.coordinates) && location.coordinates.length >= 2) {
        if (!location.longitude) location.longitude = location.coordinates[0];
        if (!location.latitude) location.latitude = location.coordinates[1];
      }

      updateData.location = location;
    }

    // Update owner details if provided
    if (ownerName !== undefined) {
      updateData.ownerName = ownerName;
    }
    if (ownerEmail !== undefined) {
      updateData.ownerEmail = ownerEmail;
    }
    if (ownerPhone !== undefined) {
      updateData.ownerPhone = ownerPhone;
    }

    // Update restaurant
    Object.assign(restaurant, updateData);
    await restaurant.save();

    return successResponse(res, 200, 'Restaurant profile updated successfully', {
      restaurant: {
        id: restaurant._id,
        restaurantId: restaurant.restaurantId,
        name: restaurant.name,
        slug: restaurant.slug,
        profileImage: restaurant.profileImage,
        menuImages: restaurant.menuImages,
        cuisines: restaurant.cuisines,
        location: restaurant.location,
        ownerName: restaurant.ownerName,
        ownerEmail: restaurant.ownerEmail,
        ownerPhone: restaurant.ownerPhone,
      }
    });
  } catch (error) {
    console.error('Error updating restaurant profile:', error);
    return errorResponse(res, 500, 'Failed to update restaurant profile');
  }
});

/**
 * Upload restaurant profile image
 * POST /api/restaurant/profile/image
 */
export const uploadProfileImage = asyncHandler(async (req, res) => {
  try {
    if (!req.file) {
      return errorResponse(res, 400, 'No image file provided');
    }

    // Initialize Cloudinary if not already initialized
    await initializeCloudinary();

    const restaurantId = req.restaurant._id;
    const restaurant = await Restaurant.findById(restaurantId);

    if (!restaurant) {
      return errorResponse(res, 404, 'Restaurant not found');
    }

    // Upload to Cloudinary
    const folder = 'mobasket/restaurant/profile';
    const result = await uploadToCloudinary(req.file.buffer, {
      folder,
      resource_type: 'image',
      transformation: [
        { width: 800, height: 800, crop: 'fill', gravity: 'auto' },
        { quality: 'auto' }
      ]
    });

    // Update restaurant profile image
    restaurant.profileImage = {
      url: result.secure_url,
      publicId: result.public_id
    };
    await restaurant.save();

    return successResponse(res, 200, 'Profile image uploaded successfully', {
      profileImage: restaurant.profileImage
    });
  } catch (error) {
    console.error('Error uploading profile image:', error);
    return errorResponse(res, 500, 'Failed to upload profile image');
  }
});

/**
 * Upload restaurant menu image
 * POST /api/restaurant/profile/menu-image
 */
export const uploadMenuImage = asyncHandler(async (req, res) => {
  try {
    if (!req.file) {
      return errorResponse(res, 400, 'No image file provided');
    }

    // Validate file buffer
    if (!req.file.buffer || req.file.buffer.length === 0) {
      return errorResponse(res, 400, 'File buffer is empty or invalid');
    }

    // Validate file size (max 20MB)
    const maxSize = 20 * 1024 * 1024; // 20MB
    if (req.file.size > maxSize) {
      return errorResponse(res, 400, `File size exceeds ${maxSize / (1024 * 1024)}MB limit`);
    }

    // Validate file type
    const allowedMimeTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowedMimeTypes.includes(req.file.mimetype)) {
      return errorResponse(res, 400, `Invalid file type. Allowed types: ${allowedMimeTypes.join(', ')}`);
    }

    // Initialize Cloudinary if not already initialized
    await initializeCloudinary();

    const restaurantId = req.restaurant._id;
    const restaurant = await Restaurant.findById(restaurantId);

    if (!restaurant) {
      return errorResponse(res, 404, 'Restaurant not found');
    }

    console.log('📤 Uploading menu image to Cloudinary:', {
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      bufferSize: req.file.buffer.length,
      restaurantId: restaurantId.toString()
    });

    // Upload to Cloudinary
    const folder = 'mobasket/restaurant/menu';
    const result = await uploadToCloudinary(req.file.buffer, {
      folder,
      resource_type: 'image',
      transformation: [
        { width: 1200, height: 800, crop: 'fill', gravity: 'auto' },
        { quality: 'auto' }
      ]
    });

    // Replace first menu image (main banner) or add if none exists
    if (!restaurant.menuImages) {
      restaurant.menuImages = [];
    }

    // Replace the first menu image (main banner) instead of adding a new one
    const newMenuImage = {
      url: result.secure_url,
      publicId: result.public_id
    };

    if (restaurant.menuImages.length > 0) {
      // Replace the first image (main banner)
      restaurant.menuImages[0] = newMenuImage;
    } else {
      // Add as first image if array is empty
      restaurant.menuImages.push(newMenuImage);
    }

    await restaurant.save();

    return successResponse(res, 200, 'Menu image uploaded successfully', {
      menuImage: {
        url: result.secure_url,
        publicId: result.public_id
      },
      menuImages: restaurant.menuImages
    });
  } catch (error) {
    console.error('❌ Error uploading menu image:', {
      message: error.message,
      stack: error.stack,
      errorType: error.constructor.name,
      hasFile: !!req.file,
      fileName: req.file?.originalname,
      fileSize: req.file?.size,
      bufferSize: req.file?.buffer?.length,
      restaurantId: req.restaurant?._id,
      cloudinaryError: error.http_code || error.name === 'Error' ? error.message : null
    });

    // Provide more specific error message
    let errorMessage = 'Failed to upload menu image';
    if (error.message) {
      errorMessage += `: ${error.message}`;
    } else if (error.http_code) {
      errorMessage += `: Cloudinary error (${error.http_code})`;
    }

    return errorResponse(res, 500, errorMessage);
  }
});

/**
 * Update restaurant delivery status (isAcceptingOrders)
 * PUT /api/restaurant/delivery-status
 */
export const updateDeliveryStatus = asyncHandler(async (req, res) => {
  try {
    const restaurantId = req.restaurant._id;
    const { isAcceptingOrders } = req.body;

    if (typeof isAcceptingOrders !== 'boolean') {
      return errorResponse(res, 400, 'isAcceptingOrders must be a boolean value');
    }

    const restaurant = await Restaurant.findByIdAndUpdate(
      restaurantId,
      { isAcceptingOrders },
      { new: true }
    ).select('-password');

    if (!restaurant) {
      return errorResponse(res, 404, 'Restaurant not found');
    }

    return successResponse(res, 200, 'Delivery status updated successfully', {
      restaurant: {
        id: restaurant._id,
        isAcceptingOrders: restaurant.isAcceptingOrders
      }
    });
  } catch (error) {
    console.error('Error updating delivery status:', error);
    return errorResponse(res, 500, 'Failed to update delivery status');
  }
});

/**
 * Delete restaurant account
 * DELETE /api/restaurant/profile
 */
export const deleteRestaurantAccount = asyncHandler(async (req, res) => {
  try {
    const restaurantId = req.restaurant._id;
    const restaurant = await Restaurant.findById(restaurantId);

    if (!restaurant) {
      return errorResponse(res, 404, 'Restaurant not found');
    }

    // Delete Cloudinary images if they exist
    try {
      // Delete profile image
      if (restaurant.profileImage?.publicId) {
        try {
          await deleteFromCloudinary(restaurant.profileImage.publicId);
        } catch (error) {
          console.error('Error deleting profile image from Cloudinary:', error);
          // Continue with account deletion even if image deletion fails
        }
      }

      // Delete menu images
      if (restaurant.menuImages && Array.isArray(restaurant.menuImages)) {
        for (const menuImage of restaurant.menuImages) {
          if (menuImage?.publicId) {
            try {
              await deleteFromCloudinary(menuImage.publicId);
            } catch (error) {
              console.error('Error deleting menu image from Cloudinary:', error);
              // Continue with account deletion even if image deletion fails
            }
          }
        }
      }
    } catch (error) {
      console.error('Error deleting images from Cloudinary:', error);
      // Continue with account deletion even if image deletion fails
    }

    // Soft delete instead of physical deletion.
    restaurant.isActive = false;
    restaurant.isAcceptingOrders = false;
    restaurant.rejectionReason = restaurant.rejectionReason || 'Account deactivated by owner';
    restaurant.rejectedAt = new Date();
    await restaurant.save();

    console.log(`Restaurant account deactivated: ${restaurantId}`, {
      restaurantId: restaurant.restaurantId,
      name: restaurant.name
    });

    return successResponse(res, 200, 'Restaurant account deactivated successfully');
  } catch (error) {
    console.error('Error deleting restaurant account:', error);
    return errorResponse(res, 500, 'Failed to deactivate restaurant account');
  }
});

// Get restaurants with dishes under ₹250
export const getRestaurantsWithDishesUnder250 = async (req, res) => {
  try {
    const { zoneId } = req.query; // User's zone ID (optional - if provided, filters by zone)
    const maxRestaurants = Math.max(0, Number(req.query?.maxRestaurants) || 0);
    const pageLimit = Math.min(12, Math.max(1, Number(req.query?.limit) || 4));
    const startOffset = Math.max(0, Number(req.query?.offset) || 0);
    const maxScan = Math.min(120, Math.max(pageLimit, Number(req.query?.maxScan) || 80));
    const cacheKey = JSON.stringify({
      zoneId: String(zoneId || ''),
      limit: pageLimit,
      offset: startOffset,
      maxScan,
      price: 250,
    });
    const cachedPayload = getUnder250Cache(cacheKey);
    if (cachedPayload) {
      return successResponse(res, 200, 'Restaurants with dishes under ₹250 retrieved successfully', cachedPayload);
    }

    // Optional: Zone-based filtering - if zoneId is provided, validate and filter by zone
    let userZone = null;
    if (zoneId) {
      // Validate zone exists and is active
      userZone = await Zone.findById(zoneId).lean();
      if (!userZone || !userZone.isActive || (userZone.platform && userZone.platform !== 'mofood')) {
        return errorResponse(res, 400, 'Invalid or inactive zone. Please detect your zone again.');
      }
    }

    const MAX_PRICE = 250;
    const MAX_ITEMS_PER_RESTAURANT = 8;

    // Helper function to calculate final price after discount
    const getFinalPrice = (item) => {
      // price is typically the current/discounted price
      // If discount exists, calculate from originalPrice, otherwise use price directly
      if (item.originalPrice && item.discountAmount && item.discountAmount > 0) {
        // Calculate discounted price from originalPrice
        let discountedPrice = item.originalPrice;
        if (item.discountType === 'Percent') {
          discountedPrice = item.originalPrice - (item.originalPrice * item.discountAmount / 100);
        } else if (item.discountType === 'Fixed') {
          discountedPrice = item.originalPrice - item.discountAmount;
        }
        return Math.max(0, discountedPrice);
      }
      // Otherwise, use price as the final price
      return Math.max(0, item.price || 0);
    };

    // Helper function to filter items under ₹250
    const resolvePublicImage = (...values) => {
      for (const value of values) {
        const sanitized = sanitizeImageValue(value);
        if (typeof sanitized === 'string' && sanitized) return sanitized;
        if (Array.isArray(sanitized) && sanitized.length > 0) {
          const nestedImage = resolvePublicImage(...sanitized);
          if (nestedImage) return nestedImage;
        }
        if (sanitized && typeof sanitized === 'object') {
          const imageUrl = sanitized.url || sanitized.image || sanitized.imageUrl || sanitized.secure_url || sanitized.src;
          if (typeof imageUrl === 'string' && imageUrl) return imageUrl;
        }
      }
      return '';
    };

    const getZoneCoordinateBounds = (zone) => {
      const coords = Array.isArray(zone?.coordinates) ? zone.coordinates : [];
      const points = coords
        .map((coord) => ({
          lat: Number(coord?.latitude ?? coord?.lat),
          lng: Number(coord?.longitude ?? coord?.lng),
        }))
        .filter((coord) => Number.isFinite(coord.lat) && Number.isFinite(coord.lng));

      if (points.length === 0) return null;

      return points.reduce(
        (bounds, coord) => ({
          minLat: Math.min(bounds.minLat, coord.lat),
          maxLat: Math.max(bounds.maxLat, coord.lat),
          minLng: Math.min(bounds.minLng, coord.lng),
          maxLng: Math.max(bounds.maxLng, coord.lng),
        }),
        {
          minLat: points[0].lat,
          maxLat: points[0].lat,
          minLng: points[0].lng,
          maxLng: points[0].lng,
        }
      );
    };

    const matchesRequestedZone = (restaurant, zone) => {
      const requestedZoneId = String(zone?._id || '').trim();
      if (!requestedZoneId) return false;

      const directZoneId = String(
        restaurant?.zoneId?._id ||
        restaurant?.zoneId?.id ||
        restaurant?.zoneId ||
        ''
      ).trim();
      if (directZoneId && directZoneId === requestedZoneId) {
        return true;
      }

      const rankedZoneIds = Array.isArray(restaurant?.zoneRanks)
        ? restaurant.zoneRanks
          .map((entry) => String(entry?.zoneId?._id || entry?.zoneId || '').trim())
          .filter(Boolean)
        : [];
      if (rankedZoneIds.includes(requestedZoneId)) {
        return true;
      }

      const linkedRestaurantId = String(zone?.restaurantId?._id || zone?.restaurantId || '').trim();
      if (linkedRestaurantId) {
        const restaurantIdCandidates = [
          String(restaurant?._id || '').trim(),
          String(restaurant?.restaurantId || '').trim(),
        ].filter(Boolean);
        if (restaurantIdCandidates.includes(linkedRestaurantId)) {
          return true;
        }
      }

      const lat = Number(restaurant?.location?.latitude ?? restaurant?.location?.coordinates?.[1]);
      const lng = Number(restaurant?.location?.longitude ?? restaurant?.location?.coordinates?.[0]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return false;
      }

      return isPointInZone(lat, lng, zone?.coordinates || []);
    };

    // Helper function to process a single restaurant
    const processRestaurant = (restaurant, menu) => {
      try {
        if (!menu || !menu.sections || menu.sections.length === 0) {
          return null; // Skip restaurants without menus
        }

        // Collect all dishes under ₹250 from all sections
        const dishesUnder250 = [];
        const pushEligibleItem = (item, sectionName = '') => {
          if (!item || item.isAvailable === false || dishesUnder250.length >= MAX_ITEMS_PER_RESTAURANT) {
            return;
          }

          const finalPrice = getFinalPrice(item);
          if (finalPrice > MAX_PRICE) return;

          dishesUnder250.push({
            id: String(item.id || item._id || ''),
            name: item.name,
            price: finalPrice,
            originalPrice: item.originalPrice || item.price,
            image: '',
            isVeg: item.foodType === 'Veg',
            bestPrice: item.discountAmount > 0 || (item.originalPrice && item.originalPrice > finalPrice),
            description: item.description || "",
            category: item.category || sectionName || "",
          });
        };

        for (const section of menu.sections) {
          if (!section || section.isEnabled === false) continue;

          for (const item of section.items || []) {
            pushEligibleItem(item, section.name);
            if (dishesUnder250.length >= MAX_ITEMS_PER_RESTAURANT) break;
          }
          if (dishesUnder250.length >= MAX_ITEMS_PER_RESTAURANT) break;

          for (const subsection of section.subsections || []) {
            for (const item of subsection.items || []) {
              pushEligibleItem(item, section.name || subsection.name);
              if (dishesUnder250.length >= MAX_ITEMS_PER_RESTAURANT) break;
            }
            if (dishesUnder250.length >= MAX_ITEMS_PER_RESTAURANT) break;
          }
          if (dishesUnder250.length >= MAX_ITEMS_PER_RESTAURANT) break;
        }

        // Only include restaurant if it has at least one dish under ₹250
        if (dishesUnder250.length > 0) {
          return {
            id: restaurant._id.toString(),
            restaurantId: restaurant.restaurantId,
            name: restaurant.name,
            slug: restaurant.slug,
            rating: restaurant.rating || 0,
            totalRatings: restaurant.totalRatings || 0,
            deliveryTime: restaurant.estimatedDeliveryTime || "25-30 mins",
            distance: restaurant.distance || "1.2 km",
            cuisine: restaurant.cuisines && restaurant.cuisines.length > 0
              ? restaurant.cuisines.join(' • ')
              : "Multi-cuisine",
            price: typeof restaurant.priceRange === 'string'
              ? restaurant.priceRange.replace(/\$/g, '₹')
              : (restaurant.priceRange || "₹₹"),
            image: resolvePublicImage(restaurant.profileImage, restaurant.menuImages?.[0]),
            menuItems: dishesUnder250
          };
        }
        return null;
      } catch (error) {
        console.error(`Error processing restaurant ${restaurant._id}:`, error);
        return null;
      }
    };

    const userZoneIdNormalized = userZone?._id ? userZone._id.toString() : null;
    const activeZones = userZoneIdNormalized
      ? []
      : await Zone.find(getActiveZoneQueryByPlatform('mofood')).lean();

    // Get all active restaurants
    const restaurantFindQuery = {
      isActive: true,
      $or: [{ platform: 'mofood' }, { platform: { $exists: false } }]
    };

    if (userZoneIdNormalized) {
      const zoneObjectId = new mongoose.Types.ObjectId(userZoneIdNormalized);
      const linkedRestaurantId = String(userZone?.restaurantId?._id || userZone?.restaurantId || '').trim();
      const zoneBounds = getZoneCoordinateBounds(userZone);
      const zoneClauses = [
        { zoneId: zoneObjectId },
        { 'zoneRanks.zoneId': zoneObjectId },
      ];

      if (linkedRestaurantId) {
        if (mongoose.Types.ObjectId.isValid(linkedRestaurantId)) {
          zoneClauses.push({ _id: new mongoose.Types.ObjectId(linkedRestaurantId) });
        }
        zoneClauses.push({ restaurantId: linkedRestaurantId });
      }

      if (zoneBounds) {
        zoneClauses.push({
          'location.latitude': { $gte: zoneBounds.minLat, $lte: zoneBounds.maxLat },
          'location.longitude': { $gte: zoneBounds.minLng, $lte: zoneBounds.maxLng },
        });
        zoneClauses.push({
          'location.coordinates.1': { $gte: zoneBounds.minLat, $lte: zoneBounds.maxLat },
          'location.coordinates.0': { $gte: zoneBounds.minLng, $lte: zoneBounds.maxLng },
        });
      }

      restaurantFindQuery.$and = [{ $or: zoneClauses }];
    }

    const candidateRestaurantLimit = Math.max(pageLimit, startOffset + maxScan + pageLimit + 1);

    let restaurantsQuery = Restaurant.find(restaurantFindQuery)
      .select(RESTAURANT_LIST_LITE_SELECT)
      .sort({ rating: -1, name: 1 })
      .limit(maxRestaurants > 0 ? Math.min(maxRestaurants, candidateRestaurantLimit) : candidateRestaurantLimit)
      .lean();

    let restaurants = await restaurantsQuery;

    restaurants = restaurants.filter((restaurant) => {
      if (userZoneIdNormalized) {
        return matchesRequestedZone(restaurant, userZone);
      }

      const restaurantZoneIds = getNormalizedEntityZoneIds(restaurant, activeZones);
      return restaurantZoneIds.length > 0;
    });

    const menuProjection = [
      'restaurant',
      'sections.name',
      'sections.isEnabled',
      'sections.items._id',
      'sections.items.id',
      'sections.items.name',
      'sections.items.price',
      'sections.items.originalPrice',
      'sections.items.discountAmount',
      'sections.items.discountType',
      'sections.items.isAvailable',
      'sections.items.foodType',
      'sections.items.description',
      'sections.items.category',
      'sections.subsections.name',
      'sections.subsections.items._id',
      'sections.subsections.items.id',
      'sections.subsections.items.name',
      'sections.subsections.items.price',
      'sections.subsections.items.originalPrice',
      'sections.subsections.items.discountAmount',
      'sections.subsections.items.discountType',
      'sections.subsections.items.isAvailable',
      'sections.subsections.items.foodType',
      'sections.subsections.items.description',
      'sections.subsections.items.category'
    ].join(' ');

    const restaurantsWithDishes = [];
    let cursor = startOffset;
    let scanned = 0;

    while (
      cursor < restaurants.length &&
      restaurantsWithDishes.length < pageLimit &&
      scanned < maxScan
    ) {
      const remainingScan = maxScan - scanned;
      const batchSize = Math.min(Math.max(pageLimit * 2, 8), remainingScan, restaurants.length - cursor);
      const batchStart = cursor;
      const batch = restaurants.slice(cursor, cursor + batchSize);
      scanned += batch.length;

      const restaurantIds = batch.map((restaurant) => restaurant._id).filter(Boolean);
      const menus = restaurantIds.length > 0
        ? await Menu.find({
          restaurant: { $in: restaurantIds },
          isActive: true
        })
          .select(menuProjection)
          .lean()
        : [];

      const menuByRestaurantId = new Map(
        menus.map((menu) => [String(menu.restaurant || ''), menu])
      );

      let consumedBatchCount = batch.length;
      for (let index = 0; index < batch.length; index += 1) {
        const restaurant = batch[index];
        const processedRestaurant = processRestaurant(
          restaurant,
          menuByRestaurantId.get(String(restaurant._id || ''))
        );
        if (processedRestaurant) {
          restaurantsWithDishes.push(processedRestaurant);
        }
        if (restaurantsWithDishes.length >= pageLimit) {
          consumedBatchCount = index + 1;
          break;
        }
      }
      cursor = batchStart + consumedBatchCount;
    }

    // Sort by rating (highest first) or by number of dishes
    restaurantsWithDishes.sort((a, b) => {
      if (b.rating !== a.rating) {
        return b.rating - a.rating;
      }
      return b.menuItems.length - a.menuItems.length;
    });

    const responsePayload = {
      restaurants: restaurantsWithDishes,
      total: restaurantsWithDishes.length,
      limit: pageLimit,
      offset: startOffset,
      nextOffset: cursor,
      hasMore: cursor < restaurants.length || restaurants.length >= candidateRestaurantLimit,
    };

    setUnder250Cache(cacheKey, responsePayload);

    return successResponse(res, 200, 'Restaurants with dishes under ₹250 retrieved successfully', responsePayload);
  } catch (error) {
    console.error('Error fetching restaurants with dishes under ₹250:', error);
    return errorResponse(res, 500, 'Failed to fetch restaurants with dishes under ₹250');
  }
};

export const getUnder250ItemImages = async (req, res) => {
  try {
    const resolvePublicImage = (...values) => {
      for (const value of values) {
        const sanitized = sanitizeImageValue(value);
        if (typeof sanitized === 'string' && sanitized) return sanitized;
        if (Array.isArray(sanitized) && sanitized.length > 0) {
          const nestedImage = resolvePublicImage(...sanitized);
          if (nestedImage) return nestedImage;
        }
        if (sanitized && typeof sanitized === 'object') {
          const imageUrl = sanitized.url || sanitized.image || sanitized.imageUrl || sanitized.secure_url || sanitized.src;
          if (typeof imageUrl === 'string' && imageUrl) return imageUrl;
        }
      }
      return '';
    };

    const restaurantId = String(req.query?.restaurantId || '').trim();
    const itemIds = String(req.query?.itemIds || '')
      .split(',')
      .map((itemId) => itemId.trim())
      .filter(Boolean)
      .slice(0, 12);

    if (!restaurantId || itemIds.length === 0) {
      return successResponse(res, 200, 'Under ₹250 item images retrieved successfully', {
        images: {},
      });
    }

    const restaurantLookup = mongoose.Types.ObjectId.isValid(restaurantId)
      ? { _id: new mongoose.Types.ObjectId(restaurantId) }
      : { restaurantId };
    const restaurant = await Restaurant.findOne(restaurantLookup)
      .select('_id restaurantId')
      .lean();

    if (!restaurant?._id) {
      return successResponse(res, 200, 'Under ₹250 item images retrieved successfully', {
        images: {},
      });
    }

    const menu = await getMenuWithSanitizedItemImages(restaurant._id);

    const wantedItemIds = new Set(itemIds);
    const images = {};
    const setImageIfPresent = (item) => {
      const itemId = String(item?.id || item?._id || '').trim();
      if (!itemId || !wantedItemIds.has(itemId)) return;
      const image = resolvePublicImage(item.image, item.images?.[0], item.images);
      if (image) {
        images[itemId] = image;
      }
    };

    (menu?.sections || []).forEach((section) => {
      (section.items || []).forEach(setImageIfPresent);
      (section.subsections || []).forEach((subsection) => {
        (subsection.items || []).forEach(setImageIfPresent);
      });
    });

    return successResponse(res, 200, 'Under ₹250 item images retrieved successfully', {
      images,
    });
  } catch (error) {
    console.error('Error fetching under ₹250 item images:', error);
    return errorResponse(res, 500, 'Failed to fetch under ₹250 item images');
  }
};
