import HeroBanner from '../models/HeroBanner.js';
import LandingPageCategory from '../models/LandingPageCategory.js';
import LandingPageExploreMore from '../models/LandingPageExploreMore.js';
import LandingPageSettings from '../models/LandingPageSettings.js';
import Under250Banner from '../models/Under250Banner.js';
import DiningBanner from '../models/DiningBanner.js';
import Top10Restaurant from '../models/Top10Restaurant.js';
import GourmetRestaurant from '../models/GourmetRestaurant.js';
import GroceryBestSeller from '../models/GroceryBestSeller.js';
import MofoodProductSectionItem from '../models/MofoodProductSectionItem.js';
import Restaurant from '../../restaurant/models/Restaurant.js';
import Menu from '../../restaurant/models/Menu.js';
import GroceryCategory from '../../grocery/models/GroceryCategory.js';
import GrocerySubcategory from '../../grocery/models/GrocerySubcategory.js';
import GroceryProduct from '../../grocery/models/GroceryProduct.js';
import Zone from '../../admin/models/Zone.js';
import { successResponse, errorResponse } from '../../../shared/utils/response.js';
import { deleteFromCloudinary, uploadToCloudinary } from '../../../shared/utils/cloudinaryService.js';
import mongoose from 'mongoose';

const normalizePlatform = (value) => (value === 'mogrocery' ? 'mogrocery' : 'mofood');
const getPlatformFromRequest = (req) => normalizePlatform(req.query?.platform || req.body?.platform);
const buildPlatformFilter = (platform) =>
  platform === 'mofood'
    ? { $or: [{ platform: 'mofood' }, { platform: { $exists: false } }] }
    : { platform: 'mogrocery' };

const parseBannerZoneIds = (value) => {
  if (Array.isArray(value)) {
    return value
      .map((entry) => String(entry?._id || entry || '').trim())
      .filter(Boolean);
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];

    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((entry) => String(entry?._id || entry || '').trim())
          .filter(Boolean);
      }
    } catch {
      return trimmed
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
    }
  }

  return [];
};

const buildHeroBannerZoneVisibilityFilter = (zoneId) => {
  if (!zoneId || !mongoose.Types.ObjectId.isValid(zoneId)) {
    return {
      $or: [
        { zoneIds: { $exists: false } },
        { zoneIds: { $size: 0 } }
      ]
    };
  }

  return {
    $or: [
      { zoneIds: { $exists: false } },
      { zoneIds: { $size: 0 } },
      { zoneIds: new mongoose.Types.ObjectId(zoneId) }
    ]
  };
};

const buildHeroBannerPublicFilter = (platform, zoneId) => ({
  $and: [
    buildPlatformFilter(platform),
    { isActive: true },
    buildHeroBannerZoneVisibilityFilter(zoneId),
  ],
});

const GROCERY_BEST_SELLER_MODEL_BY_TYPE = {
  category: 'GroceryCategory',
  subcategory: 'GrocerySubcategory',
  product: 'GroceryProduct',
};

const GROCERY_BEST_SELLER_DB_MODEL_BY_TYPE = {
  category: GroceryCategory,
  subcategory: GrocerySubcategory,
  product: GroceryProduct,
};

/**
 * Get all active hero banners (public endpoint)
 */
export const getHeroBanners = async (req, res) => {
  const start = Date.now();
  console.log('🔥 [Home] /hero-banners/public hit', {
    at: new Date().toISOString(),
    platform: req.query?.platform || 'mofood',
    zoneId: req.query?.zoneId || '',
  });

  try {
    const platform = getPlatformFromRequest(req);
    const { zoneId } = req.query;
    const banners = await HeroBanner.find(buildHeroBannerPublicFilter(platform, zoneId))
      .populate('linkedRestaurants', 'name slug restaurantId profileImage')
      .sort({ order: 1, createdAt: -1 })
      .select('imageUrl order linkedRestaurants')
      .lean();

      return successResponse(res, 200, 'Hero banners retrieved successfully', {
        banners: banners.map(b => ({
          imageUrl: b.imageUrl,
          linkedRestaurants: b.linkedRestaurants || []
        }))
      });
    } catch (error) {
      console.error('Error fetching hero banners:', error);
      return errorResponse(res, 500, 'Failed to fetch hero banners');
    } finally {
      console.log('⏱️ [Home] /hero-banners/public took:', Date.now() - start, 'ms');
    }
  };

/**
 * Get all hero banners (admin endpoint)
 */
export const getAllHeroBanners = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const banners = await HeroBanner.find(buildPlatformFilter(platform))
      .populate('linkedRestaurants', 'name slug restaurantId profileImage')
      .populate('zoneIds', 'name zoneName serviceLocation platform')
      .sort({ order: 1, createdAt: -1 })
      .lean();

    return successResponse(res, 200, 'Hero banners retrieved successfully', {
      banners
    });
  } catch (error) {
    console.error('Error fetching hero banners:', error);
    return errorResponse(res, 500, 'Failed to fetch hero banners');
  }
};

/**
 * Upload a new hero banner
 */
export const createHeroBanner = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    if (!req.file) {
      return errorResponse(res, 400, 'No image file provided');
    }

    // Upload to Cloudinary
    const folder = `mobasket/${platform}/hero-banners`;
    const result = await uploadToCloudinary(req.file.buffer, {
      folder,
      resource_type: 'image'
    });

    // Get the highest order number
    const lastBanner = await HeroBanner.findOne(buildPlatformFilter(platform))
      .sort({ order: -1 })
      .select('order')
      .lean();

    const newOrder = lastBanner ? lastBanner.order + 1 : 0;

    // Create banner record
    const banner = new HeroBanner({
      platform,
      imageUrl: result.secure_url,
      cloudinaryPublicId: result.public_id,
      order: newOrder,
      isActive: true
    });

    await banner.save();

    return successResponse(res, 201, 'Hero banner uploaded successfully', {
      banner: {
        _id: banner._id,
        imageUrl: banner.imageUrl,
        order: banner.order,
        isActive: banner.isActive,
        createdAt: banner.createdAt
      }
    });
  } catch (error) {
    console.error('Error creating hero banner:', error);
    return errorResponse(res, 500, 'Failed to upload hero banner');
  }
};

/**
 * Upload multiple hero banners (up to 5)
 */
export const createMultipleHeroBanners = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    if (!req.files || req.files.length === 0) {
      return errorResponse(res, 400, 'No image files provided');
    }

    // Validate number of files (max 5)
    if (req.files.length > 5) {
      return errorResponse(res, 400, 'Maximum 5 images can be uploaded at once');
    }

    // Get the highest order number
    const lastBanner = await HeroBanner.findOne(buildPlatformFilter(platform))
      .sort({ order: -1 })
      .select('order')
      .lean();

    let currentOrder = lastBanner ? lastBanner.order + 1 : 0;

    const folder = `mobasket/${platform}/hero-banners`;
    const uploadedBanners = [];
    const errors = [];

    // Upload all files
    for (let i = 0; i < req.files.length; i++) {
      const file = req.files[i];
      try {
        // Upload to Cloudinary
        const result = await uploadToCloudinary(file.buffer, {
          folder,
          resource_type: 'image'
        });

        // Create banner record
        const banner = new HeroBanner({
          platform,
          imageUrl: result.secure_url,
          cloudinaryPublicId: result.public_id,
          order: currentOrder++,
          isActive: true
        });

        await banner.save();
        uploadedBanners.push({
          _id: banner._id,
          imageUrl: banner.imageUrl,
          order: banner.order,
          isActive: banner.isActive,
          createdAt: banner.createdAt
        });
      } catch (error) {
        console.error(`Error uploading file ${i + 1}:`, error);
        errors.push(`Failed to upload file ${i + 1}: ${error.message}`);
      }
    }

    // If some files failed but others succeeded
    if (errors.length > 0 && uploadedBanners.length > 0) {
      return successResponse(res, 201, `Uploaded ${uploadedBanners.length} banner(s) with some errors`, {
        banners: uploadedBanners,
        errors
      });
    }

    // If all files failed
    if (uploadedBanners.length === 0) {
      return errorResponse(res, 500, 'Failed to upload banners. ' + errors.join(', '));
    }

    // All successful
    return successResponse(res, 201, `${uploadedBanners.length} hero banner(s) uploaded successfully`, {
      banners: uploadedBanners
    });
  } catch (error) {
    console.error('Error creating multiple hero banners:', error);
    return errorResponse(res, 500, 'Failed to upload hero banners');
  }
};

/**
 * Delete a hero banner
 */
export const deleteHeroBanner = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const banner = await HeroBanner.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!banner) {
      return errorResponse(res, 404, 'Hero banner not found');
    }

    // Delete from Cloudinary
    try {
      await deleteFromCloudinary(banner.cloudinaryPublicId);
    } catch (cloudinaryError) {
      console.error('Error deleting from Cloudinary:', cloudinaryError);
      // Continue with database deletion even if Cloudinary deletion fails
    }

    // Delete from database
    await HeroBanner.findByIdAndDelete(id);

    return successResponse(res, 200, 'Hero banner deleted successfully');
  } catch (error) {
    console.error('Error deleting hero banner:', error);
    return errorResponse(res, 500, 'Failed to delete hero banner');
  }
};

/**
 * Update banner order
 */
export const updateBannerOrder = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { order } = req.body;

    if (typeof order !== 'number') {
      return errorResponse(res, 400, 'Order must be a number');
    }

    const banner = await HeroBanner.findOneAndUpdate(
      { _id: id, ...buildPlatformFilter(platform) },
      { order, updatedAt: new Date() },
      { new: true }
    );

    if (!banner) {
      return errorResponse(res, 404, 'Hero banner not found');
    }

    return successResponse(res, 200, 'Banner order updated successfully', {
      banner
    });
  } catch (error) {
    console.error('Error updating banner order:', error);
    return errorResponse(res, 500, 'Failed to update banner order');
  }
};

/**
 * Toggle banner active status
 */
export const toggleBannerStatus = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const banner = await HeroBanner.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!banner) {
      return errorResponse(res, 404, 'Hero banner not found');
    }

    banner.isActive = !banner.isActive;
    banner.updatedAt = new Date();
    await banner.save();

    return successResponse(res, 200, 'Banner status updated successfully', {
      banner
    });
  } catch (error) {
    console.error('Error toggling banner status:', error);
    return errorResponse(res, 500, 'Failed to update banner status');
  }
};

/**
 * Link restaurants to a hero banner
 */
export const linkRestaurantsToBanner = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { restaurantIds } = req.body;

    if (!Array.isArray(restaurantIds)) {
      return errorResponse(res, 400, 'restaurantIds must be an array');
    }

    const banner = await HeroBanner.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!banner) {
      return errorResponse(res, 404, 'Hero banner not found');
    }

    // Validate all restaurant IDs exist
    const validRestaurantIds = [];
    for (const restaurantId of restaurantIds) {
      if (mongoose.Types.ObjectId.isValid(restaurantId)) {
        const restaurant = await Restaurant.findById(restaurantId);
        if (restaurant) {
          validRestaurantIds.push(new mongoose.Types.ObjectId(restaurantId));
        }
      }
    }

    banner.linkedRestaurants = validRestaurantIds;
    banner.updatedAt = new Date();
    await banner.save();

    // Populate linked restaurants for response
    await banner.populate('linkedRestaurants', 'name slug restaurantId profileImage');

    return successResponse(res, 200, 'Restaurants linked to banner successfully', {
      banner
    });
  } catch (error) {
    console.error('Error linking restaurants to banner:', error);
    return errorResponse(res, 500, 'Failed to link restaurants to banner');
  }
};

// ==================== LANDING PAGE CONFIG (PUBLIC) ====================

/**
 * Get full landing page config (public endpoint)
 */
export const getLandingConfig = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const [categories, exploreMore, settings, mofoodProductSectionItems] = await Promise.all([
      LandingPageCategory.find({ ...buildPlatformFilter(platform), isActive: true })
        .sort({ order: 1, createdAt: -1 })
        .select('label slug imageUrl order isActive')
        .lean(),
      LandingPageExploreMore.find({ ...buildPlatformFilter(platform), isActive: true })
        .sort({ order: 1, createdAt: -1 })
        .select('label link imageUrl order isActive')
        .lean(),
      LandingPageSettings.getSettings(platform),
      platform === 'mofood'
        ? MofoodProductSectionItem.find({ ...buildPlatformFilter(platform), isActive: true })
            .populate('restaurantId', 'name slug profileImage estimatedDeliveryTime')
            .sort({ sectionOrder: 1, sectionName: 1, order: 1, createdAt: -1 })
            .lean()
        : Promise.resolve([]),
    ]);

    const rawSectionMap = new Map();
    (Array.isArray(mofoodProductSectionItems) ? mofoodProductSectionItems : []).forEach((entry) => {
      const sectionName = String(entry.sectionName || '').trim();
      if (!sectionName || !entry.restaurantId) return;
      const sectionOrder = Number(entry.sectionOrder || 0);
      const key = `${sectionOrder}::${sectionName}`;
      if (!rawSectionMap.has(key)) {
        rawSectionMap.set(key, {
          name: sectionName,
          order: sectionOrder,
          products: [],
        });
      }
      rawSectionMap.get(key).products.push({
        _id: entry._id,
        order: Number(entry.order || 0),
        restaurant: entry.restaurantId,
        product: {
          menuItemId: String(entry.menuItemId || ''),
          name: String(entry.menuItemName || ''),
          image: String(entry.menuItemImage || ''),
          price: Number(entry.menuItemPrice || 0),
          originalPrice: Number(entry.menuItemOriginalPrice || 0),
        },
      });
    });

    const mofoodProductSections = Array.from(rawSectionMap.values())
      .map((section) => ({
        ...section,
        products: section.products.sort((a, b) => Number(a.order || 0) - Number(b.order || 0)),
      }))
      .sort((a, b) => {
        if (Number(a.order || 0) !== Number(b.order || 0)) {
          return Number(a.order || 0) - Number(b.order || 0);
        }
        return String(a.name || '').localeCompare(String(b.name || ''));
      });

    return successResponse(res, 200, 'Landing config retrieved successfully', {
      categories,
      exploreMore,
      mofoodProductSections,
      settings: {
        exploreMoreHeading: settings.exploreMoreHeading,
      },
    });
  } catch (error) {
    console.error('Error fetching landing config:', error);
    return errorResponse(res, 500, 'Failed to fetch landing config');
  }
};

/**
 * Assign zones to a hero banner
 */
export const assignZonesToBanner = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const zoneIds = parseBannerZoneIds(req.body?.zoneIds);

    const banner = await HeroBanner.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!banner) {
      return errorResponse(res, 404, 'Hero banner not found');
    }

    const validZoneObjectIds = zoneIds
      .filter((zoneId) => mongoose.Types.ObjectId.isValid(zoneId))
      .map((zoneId) => new mongoose.Types.ObjectId(zoneId));

    let matchedZones = [];
    if (validZoneObjectIds.length > 0) {
      matchedZones = await Zone.find({
        _id: { $in: validZoneObjectIds },
        ...buildPlatformFilter(platform)
      })
        .select('_id')
        .lean();
    }

    banner.zoneIds = matchedZones.map((zone) => zone._id);
    banner.updatedAt = new Date();
    await banner.save();
    await banner.populate('zoneIds', 'name zoneName serviceLocation platform');

    return successResponse(res, 200, 'Banner zones updated successfully', {
      banner
    });
  } catch (error) {
    console.error('Error assigning zones to hero banner:', error);
    return errorResponse(res, 500, 'Failed to update banner zones');
  }
};

const flattenMenuItemsForSectionManagement = (menuDoc) => {
  const sections = Array.isArray(menuDoc?.sections) ? menuDoc.sections : [];
  const items = [];

  sections.forEach((section) => {
    const sectionItems = Array.isArray(section?.items) ? section.items : [];
    sectionItems.forEach((item) => items.push(item));

    const subsections = Array.isArray(section?.subsections) ? section.subsections : [];
    subsections.forEach((subsection) => {
      const subsectionItems = Array.isArray(subsection?.items) ? subsection.items : [];
      subsectionItems.forEach((item) => items.push(item));
    });
  });

  return items;
};

// ==================== MOFOOD PRODUCT SECTIONS ====================
/**
 * Validate an optional scheduling window for a section item.
 * Either side may be omitted, meaning unbounded in that direction.
 */
export const parseOfferWindow = (startsAt, endsAt) => {
  const parse = (value) => {
    if (value === undefined || value === null || value === '') return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  };

  const start = parse(startsAt);
  const end = parse(endsAt);

  if (start === undefined) return { error: 'startsAt is not a valid date' };
  if (end === undefined) return { error: 'endsAt is not a valid date' };
  if (start && end && end <= start) {
    return { error: 'endsAt must be after startsAt' };
  }

  return { startsAt: start, endsAt: end };
};

/** Items are live when now falls inside their window; null bounds are open ended. */
const buildActiveWindowFilter = (now = new Date()) => ({
  $and: [
    { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
    { $or: [{ endsAt: null }, { endsAt: { $gte: now } }] },
  ],
});

/**
 * Zone scoping for section reads. A customer in a zone sees entries pinned to
 * that zone plus any pinned to every zone. With no zone supplied only the
 * zone-agnostic entries are returned, so a zone-specific Top 10 never leaks to
 * customers outside it.
 */
const buildZoneFilter = (zoneId) => {
  if (!zoneId || !mongoose.Types.ObjectId.isValid(zoneId)) {
    return { zoneId: null };
  }
  return { $or: [{ zoneId: null }, { zoneId: new mongoose.Types.ObjectId(zoneId) }] };
};

export const getMofoodProductSections = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    // buildPlatformFilter uses $or for mofood and the window filter uses $or too,
    // so they are combined under $and rather than spread into one object where
    // the second $or would replace the first.
    const items = await MofoodProductSectionItem.find({
      isActive: true,
      $and: [
        buildPlatformFilter(platform),
        buildActiveWindowFilter(),
        buildZoneFilter(req.query?.zoneId),
      ],
    })
      .populate('restaurantId', 'name slug profileImage estimatedDeliveryTime')
      .populate('storeId', 'name slug profileImage estimatedDeliveryTime')
      .sort({ sectionOrder: 1, sectionName: 1, order: 1, createdAt: -1 })
      .lean();

    const rawSectionMap = new Map();
    items.forEach((entry) => {
      // A food entry is meaningless without its restaurant, since the item is
      // addressed inside that restaurant's menu. A grocery entry is identified
      // by the product itself and the store is optional metadata: 16% of
      // grocery products carry no storeId, and requiring one would silently
      // drop them from every section.
      const owner = entry.restaurantId || entry.storeId || null;
      if (!entry.productId && !entry.restaurantId) return;
      const sectionName = String(entry.sectionName || '').trim();
      if (!sectionName) return;
      const sectionOrder = Number(entry.sectionOrder || 0);
      const key = `${sectionOrder}::${sectionName}`;
      if (!rawSectionMap.has(key)) {
        rawSectionMap.set(key, {
          name: sectionName,
          order: sectionOrder,
          products: [],
        });
      }
      rawSectionMap.get(key).products.push({
        _id: entry._id,
        order: Number(entry.order || 0),
        isActive: !!entry.isActive,
        // Kept as `restaurant` so existing clients continue to work; for grocery
        // this carries the store.
        restaurant: owner,
        store: entry.storeId || null,
        startsAt: entry.startsAt || null,
        endsAt: entry.endsAt || null,
        product: {
          menuItemId: String(entry.menuItemId || ''),
          productId: entry.productId || null,
          name: String(entry.menuItemName || ''),
          image: String(entry.menuItemImage || ''),
          price: Number(entry.menuItemPrice || 0),
          originalPrice: Number(entry.menuItemOriginalPrice || 0),
        },
      });
    });

    const sections = Array.from(rawSectionMap.values())
      .map((section) => ({
        ...section,
        products: section.products.sort((a, b) => Number(a.order || 0) - Number(b.order || 0)),
      }))
      .sort((a, b) => {
        if (Number(a.order || 0) !== Number(b.order || 0)) {
          return Number(a.order || 0) - Number(b.order || 0);
        }
        return String(a.name || '').localeCompare(String(b.name || ''));
      });

    return successResponse(res, 200, 'Mofood product sections retrieved successfully', {
      sections,
    });
  } catch (error) {
    console.error('Error fetching mofood product sections:', error);
    return errorResponse(res, 500, 'Failed to fetch mofood product sections');
  }
};

export const getAllMofoodProductSections = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { sectionName, restaurantId, zoneId } = req.query || {};

    // Optional narrowing so the admin panel can manage one section, one
    // restaurant or one zone at a time rather than the whole list.
    const filter = { ...buildPlatformFilter(platform) };
    if (sectionName) filter.sectionName = String(sectionName).trim();
    if (restaurantId && mongoose.Types.ObjectId.isValid(restaurantId)) {
      filter.restaurantId = new mongoose.Types.ObjectId(restaurantId);
    }
    if (zoneId === 'null') {
      filter.zoneId = null;
    } else if (zoneId && mongoose.Types.ObjectId.isValid(zoneId)) {
      filter.zoneId = new mongoose.Types.ObjectId(zoneId);
    }

    const items = await MofoodProductSectionItem.find(filter)
      .populate('restaurantId', 'name slug profileImage estimatedDeliveryTime')
      .populate('storeId', 'name slug profileImage')
      .populate('zoneId', 'name zoneName')
      .sort({ sectionOrder: 1, sectionName: 1, order: 1, createdAt: -1 })
      .lean();

    // Grocery entries carry productId rather than restaurantId. Filtering on
    // restaurantId alone hid every grocery item from the admin panel, so admins
    // could not manage the sections they had just created.
    const visible = items.filter((item) => item.restaurantId || item.productId);

    // Grouped by section so the panel can render manageable blocks directly.
    const sections = [];
    const byKey = new Map();
    for (const item of visible) {
      const name = String(item.sectionName || '').trim() || 'Unnamed';
      const zoneKey = item.zoneId?._id ? String(item.zoneId._id) : 'all';
      const key = `${name}::${zoneKey}`;
      if (!byKey.has(key)) {
        const entry = {
          sectionName: name,
          sectionOrder: Number(item.sectionOrder || 0),
          zone: item.zoneId || null,
          items: [],
        };
        byKey.set(key, entry);
        sections.push(entry);
      }
      byKey.get(key).items.push(item);
    }

    return successResponse(res, 200, 'Mofood product sections retrieved successfully', {
      items: visible,
      sections,
    });
  } catch (error) {
    console.error('Error fetching all mofood product sections:', error);
    return errorResponse(res, 500, 'Failed to fetch mofood product sections');
  }
};

export const createMofoodProductSectionItem = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const {
      sectionName,
      sectionOrder,
      restaurantId,
      menuItemId,
      productId,
      startsAt,
      endsAt,
      zoneId,
      maxItems,
    } = req.body;

    if (!sectionName) {
      return errorResponse(res, 400, 'sectionName is required');
    }
    const trimmedSection = String(sectionName).trim();

    // Null zone means the entry shows everywhere; a zone must exist if given.
    let resolvedZoneId = null;
    if (zoneId) {
      if (!mongoose.Types.ObjectId.isValid(zoneId)) {
        return errorResponse(res, 400, 'Invalid zoneId');
      }
      const zoneExists = await Zone.findById(zoneId).select('_id').lean();
      if (!zoneExists) {
        return errorResponse(res, 404, 'Zone not found');
      }
      resolvedZoneId = zoneExists._id;
    }

    // Sections such as Top 10 Best Food cap how many items a zone may pin.
    const cap = Number(maxItems);
    if (Number.isFinite(cap) && cap > 0) {
      const existingCount = await MofoodProductSectionItem.countDocuments({
        ...buildPlatformFilter(platform),
        sectionName: trimmedSection,
        zoneId: resolvedZoneId,
      });
      if (existingCount >= cap) {
        return errorResponse(
          res,
          400,
          `This section already holds its maximum of ${cap} items for the selected zone`,
        );
      }
    }

    const offerWindow = parseOfferWindow(startsAt, endsAt);
    if (offerWindow.error) {
      return errorResponse(res, 400, offerWindow.error);
    }

    // Grocery products live in their own collection under a GroceryStore, so the
    // two platforms resolve their item details separately.
    let details;
    let identity;

    if (platform === 'mogrocery') {
      if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
        return errorResponse(res, 400, 'A valid productId is required for grocery sections');
      }

      const product = await GroceryProduct.findById(productId)
        .select('name images mrp sellingPrice storeId')
        .lean();
      if (!product) {
        return errorResponse(res, 404, 'Grocery product not found');
      }

      identity = { productId: product._id, storeId: product.storeId || null };
      details = {
        menuItemId: '',
        menuItemName: String(product.name || '').trim(),
        menuItemImage: Array.isArray(product.images) ? String(product.images[0] || '').trim() : '',
        menuItemPrice: Number(product.sellingPrice || 0),
        menuItemOriginalPrice: Number(product.mrp || product.sellingPrice || 0),
      };
    } else {
      if (!restaurantId || !menuItemId) {
        return errorResponse(res, 400, 'restaurantId and menuItemId are required');
      }
      if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
        return errorResponse(res, 400, 'Invalid restaurantId');
      }

      const restaurantExists = await Restaurant.findById(restaurantId).select('_id').lean();
      if (!restaurantExists) {
        return errorResponse(res, 404, 'Restaurant not found');
      }

      const menuDoc = await Menu.findOne({ restaurant: restaurantId, isActive: true }).select('sections').lean();
      if (!menuDoc) {
        return errorResponse(res, 404, 'Restaurant menu not found');
      }

      const menuItems = flattenMenuItemsForSectionManagement(menuDoc);
      const matchedMenuItem =
        menuItems.find((item) => String(item?.id || '').trim() === String(menuItemId).trim()) || null;
      if (!matchedMenuItem) {
        return errorResponse(res, 404, 'Selected menu item not found');
      }

      identity = { restaurantId, productId: null };
      details = {
        menuItemId: String(menuItemId).trim(),
        menuItemName: String(matchedMenuItem?.name || '').trim(),
        menuItemImage:
          String(matchedMenuItem?.image || '').trim() ||
          (Array.isArray(matchedMenuItem?.images) ? String(matchedMenuItem.images[0] || '').trim() : ''),
        menuItemPrice: Number(matchedMenuItem?.price || 0),
        menuItemOriginalPrice: Number(matchedMenuItem?.originalPrice || matchedMenuItem?.price || 0),
      };
    }

    // Scoped to the section, so a product can sit in Hot Deals and Today's Offer
    // at once. Previously any second section was rejected outright.
    const duplicate = await MofoodProductSectionItem.findOne({
      ...buildPlatformFilter(platform),
      sectionName: trimmedSection,
      zoneId: resolvedZoneId,
      ...(platform === 'mogrocery'
        ? { productId: identity.productId }
        : { restaurantId: identity.restaurantId, menuItemId: details.menuItemId }),
    }).lean();
    if (duplicate) {
      return errorResponse(res, 400, 'This item is already in that section');
    }

    const last = await MofoodProductSectionItem.findOne({
      ...buildPlatformFilter(platform),
      sectionName: trimmedSection,
      zoneId: resolvedZoneId,
    })
      .sort({ order: -1 })
      .select('order')
      .lean();
    const order = last ? Number(last.order || 0) + 1 : 0;

    const created = await MofoodProductSectionItem.create({
      platform,
      sectionName: trimmedSection,
      sectionOrder: Number.isFinite(Number(sectionOrder)) ? Number(sectionOrder) : 0,
      zoneId: resolvedZoneId,
      ...identity,
      ...details,
      order,
      isActive: true,
      startsAt: offerWindow.startsAt,
      endsAt: offerWindow.endsAt,
      addedByRole: req.restaurant ? 'vendor' : 'admin',
    });

    const populated = await MofoodProductSectionItem.findById(created._id)
      .populate('restaurantId', 'name slug profileImage estimatedDeliveryTime')
      .lean();

    return successResponse(res, 201, 'Mofood section item added successfully', {
      item: populated,
    });
  } catch (error) {
    console.error('Error creating mofood product section item:', error);
    return errorResponse(res, 500, 'Failed to create mofood section item');
  }
};

export const deleteMofoodProductSectionItem = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const existing = await MofoodProductSectionItem.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!existing) {
      return errorResponse(res, 404, 'Mofood section item not found');
    }

    await MofoodProductSectionItem.findByIdAndDelete(id);
    return successResponse(res, 200, 'Mofood section item deleted successfully');
  } catch (error) {
    console.error('Error deleting mofood product section item:', error);
    return errorResponse(res, 500, 'Failed to delete mofood section item');
  }
};

export const updateMofoodProductSectionItemOrder = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { order } = req.body;

    if (typeof order !== 'number') {
      return errorResponse(res, 400, 'Order must be a number');
    }

    const updated = await MofoodProductSectionItem.findOneAndUpdate(
      { _id: id, ...buildPlatformFilter(platform) },
      { order, updatedAt: new Date() },
      { new: true }
    ).populate('restaurantId', 'name slug profileImage estimatedDeliveryTime');

    if (!updated) {
      return errorResponse(res, 404, 'Mofood section item not found');
    }

    return successResponse(res, 200, 'Mofood section item order updated successfully', {
      item: updated,
    });
  } catch (error) {
    console.error('Error updating mofood product section item order:', error);
    return errorResponse(res, 500, 'Failed to update mofood section item order');
  }
};

export const toggleMofoodProductSectionItemStatus = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const item = await MofoodProductSectionItem.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!item) {
      return errorResponse(res, 404, 'Mofood section item not found');
    }

    item.isActive = !item.isActive;
    item.updatedAt = new Date();
    await item.save();
    await item.populate('restaurantId', 'name slug profileImage estimatedDeliveryTime');

    return successResponse(res, 200, 'Mofood section item status updated successfully', {
      item,
    });
  } catch (error) {
    console.error('Error toggling mofood product section item status:', error);
    return errorResponse(res, 500, 'Failed to update mofood section item status');
  }
};

// ==================== LANDING PAGE CATEGORIES (ADMIN) ====================

/**
 * Get all landing page categories (admin endpoint)
 */
export const getLandingCategories = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const categories = await LandingPageCategory.find(buildPlatformFilter(platform))
      .sort({ order: 1, createdAt: -1 })
      .lean();

    return successResponse(res, 200, 'Categories retrieved successfully', {
      categories
    });
  } catch (error) {
    console.error('Error fetching landing categories:', error);
    return errorResponse(res, 500, 'Failed to fetch landing categories');
  }
};

/**
 * Create a landing page category
 */
export const createLandingCategory = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { label } = req.body;
    if (!label) {
      return errorResponse(res, 400, 'Label is required');
    }
    if (!req.file) {
      return errorResponse(res, 400, 'No image file provided');
    }

    // Generate slug from label
    const slug = label.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');

    // Upload to Cloudinary
    const folder = `mobasket/${platform}/landing/categories`;
    const result = await uploadToCloudinary(req.file.buffer, {
      folder,
      resource_type: 'image'
    });

    // Get the highest order number
    const lastCategory = await LandingPageCategory.findOne(buildPlatformFilter(platform))
      .sort({ order: -1 })
      .select('order')
      .lean();

    const newOrder = lastCategory ? lastCategory.order + 1 : 0;

    // Create category record
    const category = new LandingPageCategory({
      platform,
      label,
      slug,
      imageUrl: result.secure_url,
      cloudinaryPublicId: result.public_id,
      order: newOrder,
      isActive: true
    });

    await category.save();

    return successResponse(res, 201, 'Category created successfully', {
      category: {
        _id: category._id,
        label: category.label,
        imageUrl: category.imageUrl,
        order: category.order,
        isActive: category.isActive,
        createdAt: category.createdAt
      }
    });
  } catch (error) {
    console.error('Error creating landing category:', error);
    return errorResponse(res, 500, 'Failed to create category');
  }
};

/**
 * Delete a landing page category
 */
export const deleteLandingCategory = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const category = await LandingPageCategory.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!category) {
      return errorResponse(res, 404, 'Category not found');
    }

    // Delete from Cloudinary
    try {
      await deleteFromCloudinary(category.cloudinaryPublicId);
    } catch (cloudinaryError) {
      console.error('Error deleting from Cloudinary:', cloudinaryError);
    }

    // Delete from database
    await LandingPageCategory.findByIdAndDelete(id);

    return successResponse(res, 200, 'Category deleted successfully');
  } catch (error) {
    console.error('Error deleting landing category:', error);
    return errorResponse(res, 500, 'Failed to delete category');
  }
};

/**
 * Update category order
 */
export const updateLandingCategoryOrder = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { order } = req.body;

    if (typeof order !== 'number') {
      return errorResponse(res, 400, 'Order must be a number');
    }

    const category = await LandingPageCategory.findOneAndUpdate(
      { _id: id, ...buildPlatformFilter(platform) },
      { order, updatedAt: new Date() },
      { new: true }
    );

    if (!category) {
      return errorResponse(res, 404, 'Category not found');
    }

    return successResponse(res, 200, 'Category order updated successfully', {
      category
    });
  } catch (error) {
    console.error('Error updating category order:', error);
    return errorResponse(res, 500, 'Failed to update category order');
  }
};

/**
 * Toggle category active status
 */
export const toggleLandingCategoryStatus = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const category = await LandingPageCategory.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!category) {
      return errorResponse(res, 404, 'Category not found');
    }

    category.isActive = !category.isActive;
    category.updatedAt = new Date();
    await category.save();

    return successResponse(res, 200, 'Category status updated successfully', {
      category
    });
  } catch (error) {
    console.error('Error toggling category status:', error);
    return errorResponse(res, 500, 'Failed to update category status');
  }
};

// ==================== LANDING PAGE EXPLORE MORE (ADMIN) ====================

/**
 * Get all explore more items (admin endpoint)
 */
export const getLandingExploreMore = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const items = await LandingPageExploreMore.find(buildPlatformFilter(platform))
      .sort({ order: 1, createdAt: -1 })
      .lean();

    return successResponse(res, 200, 'Explore more items retrieved successfully', {
      items
    });
  } catch (error) {
    console.error('Error fetching explore more items:', error);
    return errorResponse(res, 500, 'Failed to fetch explore more items');
  }
};

/**
 * Create an explore more item
 */
export const createLandingExploreMore = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { label, link } = req.body;
    if (!label || !link) {
      return errorResponse(res, 400, 'Label and link are required');
    }
    if (!req.file) {
      return errorResponse(res, 400, 'No image file provided');
    }

    // Upload to Cloudinary
    const folder = `mobasket/${platform}/landing/explore-more`;
    const result = await uploadToCloudinary(req.file.buffer, {
      folder,
      resource_type: 'image'
    });

    // Get the highest order number
    const lastItem = await LandingPageExploreMore.findOne(buildPlatformFilter(platform))
      .sort({ order: -1 })
      .select('order')
      .lean();

    const newOrder = lastItem ? lastItem.order + 1 : 0;

    // Create item record
    const item = new LandingPageExploreMore({
      platform,
      label,
      link,
      imageUrl: result.secure_url,
      cloudinaryPublicId: result.public_id,
      order: newOrder,
      isActive: true
    });

    await item.save();

    return successResponse(res, 201, 'Explore more item created successfully', {
      item: {
        _id: item._id,
        label: item.label,
        link: item.link,
        imageUrl: item.imageUrl,
        order: item.order,
        isActive: item.isActive,
        createdAt: item.createdAt
      }
    });
  } catch (error) {
    console.error('Error creating explore more item:', error);
    return errorResponse(res, 500, 'Failed to create explore more item');
  }
};

/**
 * Delete an explore more item
 */
export const deleteLandingExploreMore = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const item = await LandingPageExploreMore.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!item) {
      return errorResponse(res, 404, 'Explore more item not found');
    }

    // Delete from Cloudinary
    try {
      await deleteFromCloudinary(item.cloudinaryPublicId);
    } catch (cloudinaryError) {
      console.error('Error deleting from Cloudinary:', cloudinaryError);
    }

    // Delete from database
    await LandingPageExploreMore.findByIdAndDelete(id);

    return successResponse(res, 200, 'Explore more item deleted successfully');
  } catch (error) {
    console.error('Error deleting explore more item:', error);
    return errorResponse(res, 500, 'Failed to delete explore more item');
  }
};

/**
 * Update explore more item order
 */
export const updateLandingExploreMoreOrder = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { order } = req.body;

    if (typeof order !== 'number') {
      return errorResponse(res, 400, 'Order must be a number');
    }

    const item = await LandingPageExploreMore.findOneAndUpdate(
      { _id: id, ...buildPlatformFilter(platform) },
      { order, updatedAt: new Date() },
      { new: true }
    );

    if (!item) {
      return errorResponse(res, 404, 'Explore more item not found');
    }

    return successResponse(res, 200, 'Explore more order updated successfully', {
      item
    });
  } catch (error) {
    console.error('Error updating explore more order:', error);
    return errorResponse(res, 500, 'Failed to update explore more order');
  }
};

/**
 * Toggle explore more item active status
 */
export const toggleLandingExploreMoreStatus = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const item = await LandingPageExploreMore.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!item) {
      return errorResponse(res, 404, 'Explore more item not found');
    }

    item.isActive = !item.isActive;
    item.updatedAt = new Date();
    await item.save();

    return successResponse(res, 200, 'Explore more status updated successfully', {
      item
    });
  } catch (error) {
    console.error('Error toggling explore more status:', error);
    return errorResponse(res, 500, 'Failed to update explore more status');
  }
};

// ==================== LANDING PAGE SETTINGS (ADMIN) ====================

/**
 * Get landing page settings (admin endpoint)
 */
export const getLandingSettings = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const settings = await LandingPageSettings.getSettings(platform);

    return successResponse(res, 200, 'Landing settings retrieved successfully', {
      settings: {
        exploreMoreHeading: settings.exploreMoreHeading
      }
    });
  } catch (error) {
    console.error('Error fetching landing settings:', error);
    return errorResponse(res, 500, 'Failed to fetch landing settings');
  }
};

/**
 * Update landing page settings
 */
export const updateLandingSettings = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { exploreMoreHeading } = req.body;

    const settings = await LandingPageSettings.getSettings(platform);

    if (typeof exploreMoreHeading === 'string') {
      settings.exploreMoreHeading = exploreMoreHeading;
    }

    await settings.save();

    return successResponse(res, 200, 'Landing settings updated successfully', {
      settings: {
        exploreMoreHeading: settings.exploreMoreHeading
      }
    });
  } catch (error) {
    console.error('Error updating landing settings:', error);
    return errorResponse(res, 500, 'Failed to update landing settings');
  }
};

// ==================== UNDER 250 BANNERS ====================

/**
 * Get all active under 250 banners (public endpoint)
 */
export const getUnder250Banners = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const banners = await Under250Banner.find({ ...buildPlatformFilter(platform), isActive: true })
      .sort({ order: 1, createdAt: -1 })
      .select('imageUrl order')
      .lean();

    return successResponse(res, 200, 'Under 250 banners retrieved successfully', {
      banners: banners.map(b => b.imageUrl)
    });
  } catch (error) {
    console.error('Error fetching under 250 banners:', error);
    return errorResponse(res, 500, 'Failed to fetch under 250 banners');
  }
};

/**
 * Get all under 250 banners (admin endpoint)
 */
export const getAllUnder250Banners = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const banners = await Under250Banner.find(buildPlatformFilter(platform))
      .sort({ order: 1, createdAt: -1 })
      .lean();

    return successResponse(res, 200, 'Under 250 banners retrieved successfully', {
      banners
    });
  } catch (error) {
    console.error('Error fetching under 250 banners:', error);
    return errorResponse(res, 500, 'Failed to fetch under 250 banners');
  }
};

/**
 * Upload a new under 250 banner
 */
export const createUnder250Banner = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    if (!req.file) {
      return errorResponse(res, 400, 'No image file provided');
    }

    // Upload to Cloudinary
    const folder = `mobasket/${platform}/under-250-banners`;
    const result = await uploadToCloudinary(req.file.buffer, {
      folder,
      resource_type: 'image'
    });

    // Get the highest order number
    const lastBanner = await Under250Banner.findOne(buildPlatformFilter(platform))
      .sort({ order: -1 })
      .select('order')
      .lean();

    const newOrder = lastBanner ? lastBanner.order + 1 : 0;

    // Create banner record
    const banner = new Under250Banner({
      platform,
      imageUrl: result.secure_url,
      cloudinaryPublicId: result.public_id,
      order: newOrder,
      isActive: true
    });

    await banner.save();

    return successResponse(res, 201, 'Under 250 banner uploaded successfully', {
      banner: {
        _id: banner._id,
        imageUrl: banner.imageUrl,
        order: banner.order,
        isActive: banner.isActive,
        createdAt: banner.createdAt
      }
    });
  } catch (error) {
    console.error('Error creating under 250 banner:', error);
    return errorResponse(res, 500, 'Failed to upload under 250 banner');
  }
};

/**
 * Upload multiple under 250 banners (up to 5)
 */
export const createMultipleUnder250Banners = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    if (!req.files || req.files.length === 0) {
      return errorResponse(res, 400, 'No image files provided');
    }

    // Validate number of files (max 5)
    if (req.files.length > 5) {
      return errorResponse(res, 400, 'Maximum 5 images can be uploaded at once');
    }

    // Get the highest order number
    const lastBanner = await Under250Banner.findOne(buildPlatformFilter(platform))
      .sort({ order: -1 })
      .select('order')
      .lean();

    let currentOrder = lastBanner ? lastBanner.order + 1 : 0;

    const folder = `mobasket/${platform}/under-250-banners`;
    const uploadedBanners = [];
    const errors = [];

    // Upload all files
    for (let i = 0; i < req.files.length; i++) {
      const file = req.files[i];
      try {
        // Upload to Cloudinary
        const result = await uploadToCloudinary(file.buffer, {
          folder,
          resource_type: 'image'
        });

        // Create banner record
        const banner = new Under250Banner({
          platform,
          imageUrl: result.secure_url,
          cloudinaryPublicId: result.public_id,
          order: currentOrder++,
          isActive: true
        });

        await banner.save();
        uploadedBanners.push({
          _id: banner._id,
          imageUrl: banner.imageUrl,
          order: banner.order,
          isActive: banner.isActive,
          createdAt: banner.createdAt
        });
      } catch (error) {
        console.error(`Error uploading file ${i + 1}:`, error);
        errors.push(`Failed to upload file ${i + 1}: ${error.message}`);
      }
    }

    // If some files failed but others succeeded
    if (errors.length > 0 && uploadedBanners.length > 0) {
      return successResponse(res, 201, `Uploaded ${uploadedBanners.length} banner(s) with some errors`, {
        banners: uploadedBanners,
        errors
      });
    }

    // If all files failed
    if (uploadedBanners.length === 0) {
      return errorResponse(res, 500, 'Failed to upload banners. ' + errors.join(', '));
    }

    // All successful
    return successResponse(res, 201, `${uploadedBanners.length} under 250 banner(s) uploaded successfully`, {
      banners: uploadedBanners
    });
  } catch (error) {
    console.error('Error creating multiple under 250 banners:', error);
    return errorResponse(res, 500, 'Failed to upload under 250 banners');
  }
};

/**
 * Delete an under 250 banner
 */
export const deleteUnder250Banner = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const banner = await Under250Banner.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!banner) {
      return errorResponse(res, 404, 'Under 250 banner not found');
    }

    // Delete from Cloudinary
    try {
      await deleteFromCloudinary(banner.cloudinaryPublicId);
    } catch (cloudinaryError) {
      console.error('Error deleting from Cloudinary:', cloudinaryError);
      // Continue with database deletion even if Cloudinary deletion fails
    }

    // Delete from database
    await Under250Banner.findByIdAndDelete(id);

    return successResponse(res, 200, 'Under 250 banner deleted successfully');
  } catch (error) {
    console.error('Error deleting under 250 banner:', error);
    return errorResponse(res, 500, 'Failed to delete under 250 banner');
  }
};

/**
 * Update under 250 banner order
 */
export const updateUnder250BannerOrder = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { order } = req.body;

    if (typeof order !== 'number') {
      return errorResponse(res, 400, 'Order must be a number');
    }

    const banner = await Under250Banner.findOneAndUpdate(
      { _id: id, ...buildPlatformFilter(platform) },
      { order, updatedAt: new Date() },
      { new: true }
    );

    if (!banner) {
      return errorResponse(res, 404, 'Under 250 banner not found');
    }

    return successResponse(res, 200, 'Banner order updated successfully', {
      banner
    });
  } catch (error) {
    console.error('Error updating under 250 banner order:', error);
    return errorResponse(res, 500, 'Failed to update banner order');
  }
};

/**
 * Toggle under 250 banner active status
 */
export const toggleUnder250BannerStatus = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const banner = await Under250Banner.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!banner) {
      return errorResponse(res, 404, 'Under 250 banner not found');
    }

    banner.isActive = !banner.isActive;
    banner.updatedAt = new Date();
    await banner.save();

    return successResponse(res, 200, 'Banner status updated successfully', {
      banner
    });
  } catch (error) {
    console.error('Error toggling under 250 banner status:', error);
    return errorResponse(res, 500, 'Failed to update banner status');
  }
};


// ==================== DINING BANNERS ====================

/**
 * Get all active dining banners (public endpoint)
 */
export const getDiningBanners = async (req, res) => {
  try {
    const banners = await DiningBanner.find({ isActive: true })
      .sort({ order: 1, createdAt: -1 })
      .select('imageUrl order')
      .lean();

    return successResponse(res, 200, 'Dining banners retrieved successfully', {
      banners: banners.map(b => b.imageUrl)
    });
  } catch (error) {
    console.error('Error fetching dining banners:', error);
    return errorResponse(res, 500, 'Failed to fetch dining banners');
  }
};

/**
 * Get all dining banners (admin endpoint)
 */
export const getAllDiningBanners = async (req, res) => {
  try {
    const banners = await DiningBanner.find()
      .sort({ order: 1, createdAt: -1 })
      .lean();

    return successResponse(res, 200, 'Dining banners retrieved successfully', {
      banners
    });
  } catch (error) {
    console.error('Error fetching dining banners:', error);
    return errorResponse(res, 500, 'Failed to fetch dining banners');
  }
};

/**
 * Upload a new dining banner
 */
export const createDiningBanner = async (req, res) => {
  try {
    if (!req.file) {
      return errorResponse(res, 400, 'No image file provided');
    }

    // Upload to Cloudinary
    const folder = 'mobasket/dining-banners';
    const result = await uploadToCloudinary(req.file.buffer, {
      folder,
      resource_type: 'image'
    });

    // Get the highest order number
    const lastBanner = await DiningBanner.findOne()
      .sort({ order: -1 })
      .select('order')
      .lean();

    const newOrder = lastBanner ? lastBanner.order + 1 : 0;

    // Create banner record
    const banner = new DiningBanner({
      imageUrl: result.secure_url,
      cloudinaryPublicId: result.public_id,
      order: newOrder,
      isActive: true
    });

    await banner.save();

    return successResponse(res, 201, 'Dining banner uploaded successfully', {
      banner: {
        _id: banner._id,
        imageUrl: banner.imageUrl,
        order: banner.order,
        isActive: banner.isActive,
        createdAt: banner.createdAt
      }
    });
  } catch (error) {
    console.error('Error creating dining banner:', error);
    return errorResponse(res, 500, 'Failed to upload dining banner');
  }
};

/**
 * Upload multiple dining banners (up to 5)
 */
export const createMultipleDiningBanners = async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return errorResponse(res, 400, 'No image files provided');
    }

    // Validate number of files (max 5)
    if (req.files.length > 5) {
      return errorResponse(res, 400, 'Maximum 5 images can be uploaded at once');
    }

    // Get the highest order number
    const lastBanner = await DiningBanner.findOne()
      .sort({ order: -1 })
      .select('order')
      .lean();

    let currentOrder = lastBanner ? lastBanner.order + 1 : 0;

    const folder = 'mobasket/dining-banners';
    const uploadedBanners = [];
    const errors = [];

    // Upload all files
    for (let i = 0; i < req.files.length; i++) {
      const file = req.files[i];
      try {
        // Upload to Cloudinary
        const result = await uploadToCloudinary(file.buffer, {
          folder,
          resource_type: 'image'
        });

        // Create banner record
        const banner = new DiningBanner({
          imageUrl: result.secure_url,
          cloudinaryPublicId: result.public_id,
          order: currentOrder++,
          isActive: true
        });

        await banner.save();
        uploadedBanners.push({
          _id: banner._id,
          imageUrl: banner.imageUrl,
          order: banner.order,
          isActive: banner.isActive,
          createdAt: banner.createdAt
        });
      } catch (error) {
        console.error(`Error uploading file ${i + 1}:`, error);
        errors.push(`Failed to upload file ${i + 1}: ${error.message}`);
      }
    }

    // If some files failed but others succeeded
    if (errors.length > 0 && uploadedBanners.length > 0) {
      return successResponse(res, 201, `Uploaded ${uploadedBanners.length} dining banner(s) with some errors`, {
        banners: uploadedBanners,
        errors
      });
    }

    // If all files failed
    if (uploadedBanners.length === 0) {
      return errorResponse(res, 500, 'Failed to upload banners. ' + errors.join(', '));
    }

    // All successful
    return successResponse(res, 201, `${uploadedBanners.length} dining banner(s) uploaded successfully`, {
      banners: uploadedBanners
    });
  } catch (error) {
    console.error('Error creating multiple dining banners:', error);
    return errorResponse(res, 500, 'Failed to upload dining banners');
  }
};

/**
 * Delete a dining banner
 */
export const deleteDiningBanner = async (req, res) => {
  try {
    const { id } = req.params;

    const banner = await DiningBanner.findById(id);
    if (!banner) {
      return errorResponse(res, 404, 'Dining banner not found');
    }

    // Delete from Cloudinary
    try {
      await deleteFromCloudinary(banner.cloudinaryPublicId);
    } catch (cloudinaryError) {
      console.error('Error deleting from Cloudinary:', cloudinaryError);
      // Continue with database deletion even if Cloudinary deletion fails
    }

    // Delete from database
    await DiningBanner.findByIdAndDelete(id);

    return successResponse(res, 200, 'Dining banner deleted successfully');
  } catch (error) {
    console.error('Error deleting dining banner:', error);
    return errorResponse(res, 500, 'Failed to delete dining banner');
  }
};

/**
 * Update dining banner order
 */
export const updateDiningBannerOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const { order } = req.body;

    if (typeof order !== 'number') {
      return errorResponse(res, 400, 'Order must be a number');
    }

    const banner = await DiningBanner.findByIdAndUpdate(
      id,
      { order, updatedAt: new Date() },
      { new: true }
    );

    if (!banner) {
      return errorResponse(res, 404, 'Dining banner not found');
    }

    return successResponse(res, 200, 'Banner order updated successfully', {
      banner
    });
  } catch (error) {
    console.error('Error updating dining banner order:', error);
    return errorResponse(res, 500, 'Failed to update banner order');
  }
};

/**
 * Toggle dining banner active status
 */
export const toggleDiningBannerStatus = async (req, res) => {
  try {
    const { id } = req.params;

    const banner = await DiningBanner.findById(id);
    if (!banner) {
      return errorResponse(res, 404, 'Dining banner not found');
    }

    banner.isActive = !banner.isActive;
    banner.updatedAt = new Date();
    await banner.save();

    return successResponse(res, 200, 'Banner status updated successfully', {
      banner
    });
  } catch (error) {
    console.error('Error toggling dining banner status:', error);
    return errorResponse(res, 500, 'Failed to update banner status');
  }
};

// ==================== TOP 10 RESTAURANTS ====================

/**
 * Get all Top 10 restaurants (admin endpoint)
 */
export const getAllTop10Restaurants = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const restaurants = await Top10Restaurant.find(buildPlatformFilter(platform))
      .populate('restaurant', 'name restaurantId slug profileImage coverImages menuImages rating estimatedDeliveryTime distance offer featuredDish featuredPrice')
      .sort({ rank: 1, order: 1 })
      .lean();

    return successResponse(res, 200, 'Top 10 restaurants retrieved successfully', {
      restaurants
    });
  } catch (error) {
    console.error('Error fetching Top 10 restaurants:', error);
    return errorResponse(res, 500, 'Failed to fetch Top 10 restaurants');
  }
};

/**
 * Get all active Top 10 restaurants (public endpoint)
 */
export const getTop10Restaurants = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const restaurants = await Top10Restaurant.find({ ...buildPlatformFilter(platform), isActive: true })
      .populate('restaurant', 'name restaurantId slug profileImage coverImages menuImages rating estimatedDeliveryTime distance offer featuredDish featuredPrice')
      .sort({ rank: 1, order: 1 })
      .lean();

    return successResponse(res, 200, 'Top 10 restaurants retrieved successfully', {
      restaurants: restaurants.map(r => ({
        ...r.restaurant,
        rank: r.rank,
        _id: r._id
      }))
    });
  } catch (error) {
    console.error('Error fetching Top 10 restaurants:', error);
    return errorResponse(res, 500, 'Failed to fetch Top 10 restaurants');
  }
};

/**
 * Add a restaurant to Top 10
 */
export const createTop10Restaurant = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { restaurantId, rank } = req.body;

    if (!restaurantId) {
      return errorResponse(res, 400, 'Restaurant ID is required');
    }

    if (!rank || rank < 1 || rank > 10) {
      return errorResponse(res, 400, 'Rank must be between 1 and 10');
    }

    // Check if restaurant exists
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) {
      return errorResponse(res, 404, 'Restaurant not found');
    }

    // Check if rank is already taken
    const existingRank = await Top10Restaurant.findOne({ ...buildPlatformFilter(platform), rank, isActive: true });
    if (existingRank) {
      return errorResponse(res, 400, `Rank ${rank} is already taken`);
    }

    // Check if restaurant is already in Top 10
    const existingRestaurant = await Top10Restaurant.findOne({ ...buildPlatformFilter(platform), restaurant: restaurantId });
    if (existingRestaurant) {
      return errorResponse(res, 400, 'Restaurant is already in Top 10');
    }

    // Get the highest order number
    const lastRestaurant = await Top10Restaurant.findOne(buildPlatformFilter(platform))
      .sort({ order: -1 })
      .select('order')
      .lean();

    const newOrder = lastRestaurant ? lastRestaurant.order + 1 : 0;

    // Create Top 10 restaurant record
    const top10Restaurant = new Top10Restaurant({
      platform,
      restaurant: restaurantId,
      rank,
      order: newOrder,
      isActive: true
    });

    await top10Restaurant.save();

    // Populate restaurant data
    await top10Restaurant.populate('restaurant', 'name restaurantId slug profileImage rating estimatedDeliveryTime distance offer featuredDish featuredPrice');

    return successResponse(res, 201, 'Restaurant added to Top 10 successfully', {
      restaurant: top10Restaurant
    });
  } catch (error) {
    console.error('Error creating Top 10 restaurant:', error);
    if (error.message.includes('Maximum 10 restaurants')) {
      return errorResponse(res, 400, error.message);
    }
    return errorResponse(res, 500, 'Failed to add restaurant to Top 10');
  }
};

/**
 * Delete a restaurant from Top 10
 */
export const deleteTop10Restaurant = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const top10Restaurant = await Top10Restaurant.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!top10Restaurant) {
      return errorResponse(res, 404, 'Top 10 restaurant not found');
    }

    await Top10Restaurant.findByIdAndDelete(id);

    return successResponse(res, 200, 'Restaurant removed from Top 10 successfully');
  } catch (error) {
    console.error('Error deleting Top 10 restaurant:', error);
    return errorResponse(res, 500, 'Failed to remove restaurant from Top 10');
  }
};

/**
 * Update Top 10 restaurant rank
 */
export const updateTop10RestaurantRank = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { rank } = req.body;

    if (!rank || rank < 1 || rank > 10) {
      return errorResponse(res, 400, 'Rank must be between 1 and 10');
    }

    const top10Restaurant = await Top10Restaurant.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!top10Restaurant) {
      return errorResponse(res, 404, 'Top 10 restaurant not found');
    }

    // Check if rank is already taken by another restaurant
    const existingRank = await Top10Restaurant.findOne({ ...buildPlatformFilter(platform), rank, isActive: true, _id: { $ne: id } });
    if (existingRank) {
      return errorResponse(res, 400, `Rank ${rank} is already taken`);
    }

    top10Restaurant.rank = rank;
    top10Restaurant.updatedAt = new Date();
    await top10Restaurant.save();

    await top10Restaurant.populate('restaurant', 'name restaurantId slug profileImage rating estimatedDeliveryTime distance offer featuredDish featuredPrice');

    return successResponse(res, 200, 'Top 10 restaurant rank updated successfully', {
      restaurant: top10Restaurant
    });
  } catch (error) {
    console.error('Error updating Top 10 restaurant rank:', error);
    return errorResponse(res, 500, 'Failed to update Top 10 restaurant rank');
  }
};

/**
 * Update Top 10 restaurant order
 */
export const updateTop10RestaurantOrder = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { order } = req.body;

    if (typeof order !== 'number') {
      return errorResponse(res, 400, 'Order must be a number');
    }

    const top10Restaurant = await Top10Restaurant.findOneAndUpdate(
      { _id: id, ...buildPlatformFilter(platform) },
      { order, updatedAt: new Date() },
      { new: true }
    );

    if (!top10Restaurant) {
      return errorResponse(res, 404, 'Top 10 restaurant not found');
    }

    return successResponse(res, 200, 'Top 10 restaurant order updated successfully', {
      restaurant: top10Restaurant
    });
  } catch (error) {
    console.error('Error updating Top 10 restaurant order:', error);
    return errorResponse(res, 500, 'Failed to update Top 10 restaurant order');
  }
};

/**
 * Toggle Top 10 restaurant active status
 */
export const toggleTop10RestaurantStatus = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const top10Restaurant = await Top10Restaurant.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!top10Restaurant) {
      return errorResponse(res, 404, 'Top 10 restaurant not found');
    }

    // Check if activating would exceed 10 active restaurants
    if (!top10Restaurant.isActive) {
      const activeCount = await Top10Restaurant.countDocuments({ ...buildPlatformFilter(platform), isActive: true });
      if (activeCount >= 10) {
        return errorResponse(res, 400, 'Maximum 10 restaurants can be active in Top 10');
      }
    }

    top10Restaurant.isActive = !top10Restaurant.isActive;
    top10Restaurant.updatedAt = new Date();
    await top10Restaurant.save();

    await top10Restaurant.populate('restaurant', 'name restaurantId slug profileImage rating estimatedDeliveryTime distance offer featuredDish featuredPrice');

    return successResponse(res, 200, 'Top 10 restaurant status updated successfully', {
      restaurant: top10Restaurant
    });
  } catch (error) {
    console.error('Error toggling Top 10 restaurant status:', error);
    return errorResponse(res, 500, 'Failed to update Top 10 restaurant status');
  }
};

// ==================== GOURMET RESTAURANTS ====================

/**
 * Get all Gourmet restaurants (admin endpoint)
 */
export const getAllGourmetRestaurants = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const restaurants = await GourmetRestaurant.find(buildPlatformFilter(platform))
      .populate('restaurant', 'name restaurantId slug profileImage coverImages menuImages rating estimatedDeliveryTime distance offer featuredDish featuredPrice')
      .sort({ order: 1, createdAt: -1 })
      .lean();

    return successResponse(res, 200, 'Gourmet restaurants retrieved successfully', {
      restaurants
    });
  } catch (error) {
    console.error('Error fetching Gourmet restaurants:', error);
    return errorResponse(res, 500, 'Failed to fetch Gourmet restaurants');
  }
};

/**
 * Get all active Gourmet restaurants (public endpoint)
 */
export const getGourmetRestaurants = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const restaurants = await GourmetRestaurant.find({ ...buildPlatformFilter(platform), isActive: true })
      .populate('restaurant', 'name restaurantId slug profileImage coverImages menuImages rating estimatedDeliveryTime distance offer featuredDish featuredPrice')
      .sort({ order: 1, createdAt: -1 })
      .lean();

    return successResponse(res, 200, 'Gourmet restaurants retrieved successfully', {
      restaurants: restaurants.map(r => ({
        ...r.restaurant,
        _id: r._id
      }))
    });
  } catch (error) {
    console.error('Error fetching Gourmet restaurants:', error);
    return errorResponse(res, 500, 'Failed to fetch Gourmet restaurants');
  }
};

/**
 * Add a restaurant to Gourmet
 */
export const createGourmetRestaurant = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { restaurantId } = req.body;

    if (!restaurantId) {
      return errorResponse(res, 400, 'Restaurant ID is required');
    }

    // Check if restaurant exists
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) {
      return errorResponse(res, 404, 'Restaurant not found');
    }

    // Check if restaurant is already in Gourmet
    const existingRestaurant = await GourmetRestaurant.findOne({ ...buildPlatformFilter(platform), restaurant: restaurantId });
    if (existingRestaurant) {
      return errorResponse(res, 400, 'Restaurant is already in Gourmet');
    }

    // Get the highest order number
    const lastRestaurant = await GourmetRestaurant.findOne(buildPlatformFilter(platform))
      .sort({ order: -1 })
      .select('order')
      .lean();

    const newOrder = lastRestaurant ? lastRestaurant.order + 1 : 0;

    // Create Gourmet restaurant record
    const gourmetRestaurant = new GourmetRestaurant({
      platform,
      restaurant: restaurantId,
      order: newOrder,
      isActive: true
    });

    await gourmetRestaurant.save();

    // Populate restaurant data
    await gourmetRestaurant.populate('restaurant', 'name restaurantId slug profileImage rating estimatedDeliveryTime distance offer featuredDish featuredPrice');

    return successResponse(res, 201, 'Restaurant added to Gourmet successfully', {
      restaurant: gourmetRestaurant
    });
  } catch (error) {
    console.error('Error creating Gourmet restaurant:', error);
    return errorResponse(res, 500, 'Failed to add restaurant to Gourmet');
  }
};

/**
 * Delete a restaurant from Gourmet
 */
export const deleteGourmetRestaurant = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const gourmetRestaurant = await GourmetRestaurant.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!gourmetRestaurant) {
      return errorResponse(res, 404, 'Gourmet restaurant not found');
    }

    await GourmetRestaurant.findByIdAndDelete(id);

    return successResponse(res, 200, 'Restaurant removed from Gourmet successfully');
  } catch (error) {
    console.error('Error deleting Gourmet restaurant:', error);
    return errorResponse(res, 500, 'Failed to remove restaurant from Gourmet');
  }
};

/**
 * Update Gourmet restaurant order
 */
export const updateGourmetRestaurantOrder = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { order } = req.body;

    if (typeof order !== 'number') {
      return errorResponse(res, 400, 'Order must be a number');
    }

    const gourmetRestaurant = await GourmetRestaurant.findOneAndUpdate(
      { _id: id, ...buildPlatformFilter(platform) },
      { order, updatedAt: new Date() },
      { new: true }
    );

    if (!gourmetRestaurant) {
      return errorResponse(res, 404, 'Gourmet restaurant not found');
    }

    return successResponse(res, 200, 'Gourmet restaurant order updated successfully', {
      restaurant: gourmetRestaurant
    });
  } catch (error) {
    console.error('Error updating Gourmet restaurant order:', error);
    return errorResponse(res, 500, 'Failed to update Gourmet restaurant order');
  }
};

/**
 * Toggle Gourmet restaurant active status
 */
export const toggleGourmetRestaurantStatus = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const gourmetRestaurant = await GourmetRestaurant.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!gourmetRestaurant) {
      return errorResponse(res, 404, 'Gourmet restaurant not found');
    }

    gourmetRestaurant.isActive = !gourmetRestaurant.isActive;
    gourmetRestaurant.updatedAt = new Date();
    await gourmetRestaurant.save();

    await gourmetRestaurant.populate('restaurant', 'name restaurantId slug profileImage rating estimatedDeliveryTime distance offer featuredDish featuredPrice');

    return successResponse(res, 200, 'Gourmet restaurant status updated successfully', {
      restaurant: gourmetRestaurant
    });
  } catch (error) {
    console.error('Error toggling Gourmet restaurant status:', error);
    return errorResponse(res, 500, 'Failed to update Gourmet restaurant status');
  }
};

// ==================== GROCERY BEST SELLERS ====================

/**
 * Get all active grocery best sellers (public endpoint)
 */
export const getGroceryBestSellers = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const items = await GroceryBestSeller.find({
      ...buildPlatformFilter(platform),
      isActive: true,
    })
      .populate('itemId')
      .sort({ order: 1, createdAt: -1 })
      .lean();

    const bestSellers = items
      .filter((item) => item.itemId)
      .map((item) => ({
        _id: item._id,
        itemType: item.itemType,
        itemId: item.itemId?._id || item.itemId,
        name: item.itemId?.name || '',
        image:
          item.itemType === 'product'
            ? (Array.isArray(item.itemId?.images) ? item.itemId.images[0] : '') || ''
            : item.itemId?.image || '',
        order: item.order,
        sectionName: item.sectionName || '',
        sectionOrder: Number.isFinite(Number(item.sectionOrder)) ? Number(item.sectionOrder) : 0,
        isActive: item.isActive,
        subcategories:
          item.itemType === 'product' && Array.isArray(item.itemId?.subcategories)
            ? item.itemId.subcategories
            : [],
      }));

    const rawSectionsMap = new Map();
    bestSellers
      .filter((item) => item.itemType === 'product' && item.sectionName)
      .forEach((item) => {
        const key = `${item.sectionOrder}::${item.sectionName}`;
        if (!rawSectionsMap.has(key)) {
          rawSectionsMap.set(key, {
            name: item.sectionName,
            order: item.sectionOrder,
            products: [],
          });
        }
        rawSectionsMap.get(key).products.push(item);
      });

    const sections = Array.from(rawSectionsMap.values())
      .map((section) => ({
        ...section,
        products: section.products.sort((a, b) => Number(a.order || 0) - Number(b.order || 0)),
      }))
      .sort((a, b) => {
        if (Number(a.order || 0) !== Number(b.order || 0)) {
          return Number(a.order || 0) - Number(b.order || 0);
        }
        return String(a.name || '').localeCompare(String(b.name || ''));
      });

    return successResponse(res, 200, 'Grocery best sellers retrieved successfully', {
      items: bestSellers,
      sections,
    });
  } catch (error) {
    console.error('Error fetching grocery best sellers:', error);
    return errorResponse(res, 500, 'Failed to fetch grocery best sellers');
  }
};

/**
 * Get all grocery best sellers (admin endpoint)
 */
export const getAllGroceryBestSellers = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const items = await GroceryBestSeller.find(buildPlatformFilter(platform))
      .populate('itemId')
      .sort({ order: 1, createdAt: -1 })
      .lean();

    return successResponse(res, 200, 'Grocery best sellers retrieved successfully', {
      items: items.filter((item) => item.itemId),
    });
  } catch (error) {
    console.error('Error fetching all grocery best sellers:', error);
    return errorResponse(res, 500, 'Failed to fetch grocery best sellers');
  }
};

/**
 * Create grocery best seller item
 */
export const createGroceryBestSeller = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { itemType, itemId, sectionName, sectionOrder } = req.body;
    const normalizedSectionName = itemType === 'product' && typeof sectionName === 'string'
      ? sectionName.trim()
      : '';
    const normalizedSectionOrder =
      itemType === 'product' && Number.isFinite(Number(sectionOrder))
        ? Number(sectionOrder)
        : 0;

    if (!itemType || !itemId) {
      return errorResponse(res, 400, 'itemType and itemId are required');
    }

    const itemModel = GROCERY_BEST_SELLER_MODEL_BY_TYPE[itemType];
    const dbModel = GROCERY_BEST_SELLER_DB_MODEL_BY_TYPE[itemType];
    if (!itemModel || !dbModel) {
      return errorResponse(res, 400, 'Invalid itemType. Use category, subcategory or product');
    }

    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return errorResponse(res, 400, 'Invalid itemId');
    }

    const exists = await dbModel.findById(itemId).select('_id').lean();
    if (!exists) {
      return errorResponse(res, 404, 'Selected item not found');
    }

    const duplicate = await GroceryBestSeller.findOne({
      ...buildPlatformFilter(platform),
      itemType,
      itemId,
    });
    if (duplicate) {
      if (itemType === 'product') {
        const shouldMoveToSection =
          normalizedSectionName &&
          (
            String(duplicate.sectionName || '').trim() !== normalizedSectionName ||
            Number(duplicate.sectionOrder || 0) !== normalizedSectionOrder
          );

        if (shouldMoveToSection) {
          duplicate.sectionName = normalizedSectionName;
          duplicate.sectionOrder = normalizedSectionOrder;
          duplicate.isActive = true;
          await duplicate.save();
          await duplicate.populate('itemId');

          return successResponse(res, 200, 'Best seller item moved to section successfully', {
            item: duplicate,
            moved: true,
          });
        }
      }
      return errorResponse(res, 400, 'Item is already added in Best Sellers');
    }

    const last = await GroceryBestSeller.findOne(buildPlatformFilter(platform))
      .sort({ order: -1 })
      .select('order')
      .lean();

    const order = last ? Number(last.order || 0) + 1 : 0;

    const created = await GroceryBestSeller.create({
      platform,
      itemType,
      itemModel,
      itemId,
      order,
      sectionName: normalizedSectionName,
      sectionOrder: normalizedSectionOrder,
      isActive: true,
    });

    const populated = await GroceryBestSeller.findById(created._id).populate('itemId').lean();
    return successResponse(res, 201, 'Best seller item added successfully', {
      item: populated,
    });
  } catch (error) {
    console.error('Error creating grocery best seller:', error);
    return errorResponse(res, 500, 'Failed to add best seller item');
  }
};

/**
 * Delete grocery best seller item
 */
export const deleteGroceryBestSeller = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const existing = await GroceryBestSeller.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!existing) {
      return errorResponse(res, 404, 'Best seller item not found');
    }

    await GroceryBestSeller.findByIdAndDelete(id);
    return successResponse(res, 200, 'Best seller item deleted successfully');
  } catch (error) {
    console.error('Error deleting grocery best seller:', error);
    return errorResponse(res, 500, 'Failed to delete best seller item');
  }
};

/**
 * Update grocery best seller order
 */
export const updateGroceryBestSellerOrder = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;
    const { order } = req.body;

    if (typeof order !== 'number') {
      return errorResponse(res, 400, 'Order must be a number');
    }

    const updated = await GroceryBestSeller.findOneAndUpdate(
      { _id: id, ...buildPlatformFilter(platform) },
      { order, updatedAt: new Date() },
      { new: true }
    ).populate('itemId');

    if (!updated) {
      return errorResponse(res, 404, 'Best seller item not found');
    }

    return successResponse(res, 200, 'Best seller order updated successfully', {
      item: updated,
    });
  } catch (error) {
    console.error('Error updating grocery best seller order:', error);
    return errorResponse(res, 500, 'Failed to update best seller order');
  }
};

/**
 * Toggle grocery best seller status
 */
export const toggleGroceryBestSellerStatus = async (req, res) => {
  try {
    const platform = getPlatformFromRequest(req);
    const { id } = req.params;

    const item = await GroceryBestSeller.findOne({ _id: id, ...buildPlatformFilter(platform) });
    if (!item) {
      return errorResponse(res, 404, 'Best seller item not found');
    }

    item.isActive = !item.isActive;
    item.updatedAt = new Date();
    await item.save();

    await item.populate('itemId');
    return successResponse(res, 200, 'Best seller status updated successfully', {
      item,
    });
  } catch (error) {
    console.error('Error toggling grocery best seller status:', error);
    return errorResponse(res, 500, 'Failed to update best seller status');
  }
};


