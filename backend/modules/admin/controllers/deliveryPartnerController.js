import Delivery from '../../delivery/models/Delivery.js';
import DeliveryWallet from '../../delivery/models/DeliveryWallet.js';
import Zone from '../models/Zone.js';
import BusinessSettings from '../models/BusinessSettings.js';
import { successResponse, errorResponse } from '../../../shared/utils/response.js';
import { asyncHandler } from '../../../shared/middleware/asyncHandler.js';
import mongoose from 'mongoose';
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

/**
 * Get Delivery Partner Join Requests
 * GET /api/admin/delivery-partners/requests
 * Query params: status (pending, denied), page, limit, search, zone, jobType, vehicleType
 */
export const getJoinRequests = asyncHandler(async (req, res) => {
  try {
    const {
      status = 'pending',
      page = 1,
      limit = 50,
      search,
      zone,
      jobType,
      vehicleType
    } = req.query;

    // Build query
    const query = {};

    // Status filter
    if (status === 'pending') {
      query.status = 'pending';
    } else if (status === 'denied') {
      query.status = 'blocked'; // Assuming 'blocked' is used for denied/rejected
    }

    // Search filter
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } }
      ];
    }

    // Zone filter (if zones are stored in availability.zones)
    if (zone) {
      // This might need adjustment based on how zones are stored
      query['availability.zones'] = zone;
    }

    // Vehicle type filter
    if (vehicleType) {
      query['vehicle.type'] = vehicleType.toLowerCase();
    }

    // Job type filter - assuming this might be stored in a field or derived
    // For now, we'll skip this as it's not clear from the Delivery model
    // You might need to add a jobType field to the Delivery model

    // Calculate pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Fetch delivery partners
    const deliveries = await Delivery.find(query)
      .select('-password -refreshToken')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();

    // Get total count
    const total = await Delivery.countDocuments(query);

    // Format response to match frontend expectations
    const formattedRequests = deliveries.map((delivery, index) => {
      // Determine job type (you may need to add this field to Delivery model)
      // For now, using a default or derived value
      const jobType = 'Freelance'; // Default or derive from delivery data

      // Get zone from location (city, state, country)
      let zone = 'All over the World'; // Default

      if (delivery.location) {
        const locationParts = [];

        // Add city if available
        if (delivery.location.city) {
          locationParts.push(delivery.location.city);
        }

        // Add state if available
        if (delivery.location.state) {
          locationParts.push(delivery.location.state);
        }

        // Add country (default to India if not specified)
        const country = delivery.location.country || 'India';
        locationParts.push(country);

        // If we have location parts, join them
        if (locationParts.length > 0) {
          zone = locationParts.join(', ');
        } else if (delivery.availability?.zones?.length > 0) {
          // Fallback to zones if location not available
          zone = 'Multiple Zones';
        }
      } else if (delivery.availability?.zones?.length > 0) {
        zone = 'Multiple Zones';
      }

      // Get vehicle type
      const vehicleType = delivery.vehicle?.type
        ? delivery.vehicle.type.charAt(0).toUpperCase() + delivery.vehicle.type.slice(1)
        : 'N/A';

      return {
        _id: delivery._id.toString(),
        sl: skip + index + 1,
        name: delivery.name || 'N/A',
        email: delivery.email || 'N/A',
        phone: delivery.phone || 'N/A',
        zone: zone,
        jobType: jobType,
        vehicleType: vehicleType,
        status: delivery.status === 'blocked' ? 'Rejected' : delivery.status.charAt(0).toUpperCase() + delivery.status.slice(1),
        rejectionReason: delivery.rejectionReason || null,
        createdAt: delivery.createdAt,
        // Include full data for view/details
        fullData: {
          ...delivery,
          _id: delivery._id.toString()
        }
      };
    });

    return successResponse(res, 200, 'Join requests retrieved successfully', {
      requests: formattedRequests,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    logger.error(`Error fetching join requests: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to fetch join requests');
  }
});

const normalizeAssignedZoneIds = (zones = []) =>
  Array.from(
    new Set(
      (Array.isArray(zones) ? zones : [])
        .map((zone) => String(zone?._id || zone || '').trim())
        .filter((zoneId) => mongoose.Types.ObjectId.isValid(zoneId))
    )
  );

const getZoneNamesById = async (zoneIds = []) => {
  const normalizedZoneIds = normalizeAssignedZoneIds(zoneIds);
  if (normalizedZoneIds.length === 0) {
    return [];
  }

  const zones = await Zone.find({
    _id: {
      $in: normalizedZoneIds.map((zoneId) => new mongoose.Types.ObjectId(zoneId))
    }
  })
    .select('name zoneName')
    .lean();

  const nameMap = new Map(
    zones.map((zone) => [
      String(zone._id),
      zone.name || zone.zoneName || 'Zone'
    ])
  );

  return normalizedZoneIds
    .map((zoneId) => ({
      _id: zoneId,
      name: nameMap.get(zoneId) || 'Zone'
    }))
    .filter((zone) => Boolean(zone.name));
};

const getResolvedCashLimit = (delivery, globalCashLimit) => {
  const override = Number(delivery?.cod?.limitOverride);
  if (Number.isFinite(override) && override > 0) {
    return override;
  }
  return globalCashLimit;
};

/**
 * Get Delivery Partner by ID
 * GET /api/admin/delivery-partners/:id
 */
export const getDeliveryPartnerById = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    const [delivery, settings] = await Promise.all([
      Delivery.findById(id)
        .select('-password -refreshToken')
        .lean(),
      BusinessSettings.getSettings().catch(() => null)
    ]);

    if (!delivery) {
      return errorResponse(res, 404, 'Delivery partner not found');
    }

    const [assignedZones, wallet] = await Promise.all([
      getZoneNamesById(delivery?.availability?.zones || []),
      DeliveryWallet.findOrCreateByDeliveryId(id)
    ]);
    const globalCashLimit = Number(settings?.deliveryCashLimit);
    const fallbackCashLimit = Number.isFinite(globalCashLimit) && globalCashLimit >= 0 ? globalCashLimit : 750;
    const cashLimit = getResolvedCashLimit(delivery, fallbackCashLimit);
    const pocketBalance = Math.max(0, Number(wallet?.totalBalance) || 0);
    const cashCollected = Math.max(0, Number(wallet?.codCashCollected ?? wallet?.cashInHand ?? 0) || 0);
    const availableCashLimit = Math.max(0, Number(cashLimit) - cashCollected);

    return successResponse(res, 200, 'Delivery partner retrieved successfully', {
      delivery: {
        ...delivery,
        assignedZones,
        pocketBalance,
        cashCollected,
        cashLimit,
        cashLimitOverride: Number.isFinite(Number(delivery?.cod?.limitOverride))
          ? Number(delivery.cod.limitOverride)
          : null,
        availableCashLimit
      }
    });
  } catch (error) {
    logger.error(`Error fetching delivery partner: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to fetch delivery partner');
  }
});

/**
 * Approve Delivery Partner Join Request
 * POST /api/admin/delivery-partners/:id/approve
 */
export const approveDeliveryPartner = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const adminId = req.user._id; // Admin who is approving

    const delivery = await Delivery.findById(id);

    if (!delivery) {
      return errorResponse(res, 404, 'Delivery partner not found');
    }

    if (delivery.status === 'approved' || delivery.status === 'active') {
      return errorResponse(res, 400, 'Delivery partner is already approved');
    }

    // Update status to approved
    delivery.status = 'approved';
    delivery.verifiedAt = new Date();
    delivery.verifiedBy = adminId;
    delivery.isActive = true;
    // Eligibility checks require phone verification. Admin approval should make
    // the partner immediately eligible for delivery endpoints.
    delivery.phoneVerified = true;

    // Also mark documents as verified if they have been uploaded
    if (delivery.documents) {
      if (delivery.documents.aadhar?.document) {
        delivery.set('documents.aadhar.verified', true);
      }
      if (delivery.documents.pan?.document) {
        delivery.set('documents.pan.verified', true);
      }
      if (delivery.documents.drivingLicense?.document) {
        delivery.set('documents.drivingLicense.verified', true);
      }
      if (delivery.documents.vehicleRC?.document) {
        delivery.set('documents.vehicleRC.verified', true);
      }
    }

    await delivery.save();

    logger.info(`Delivery partner approved: ${id}`, {
      approvedBy: adminId,
      deliveryId: delivery.deliveryId
    });

    return successResponse(res, 200, 'Delivery partner approved successfully', {
      delivery: {
        _id: delivery._id.toString(),
        name: delivery.name,
        status: delivery.status,
        verifiedAt: delivery.verifiedAt
      }
    });
  } catch (error) {
    logger.error(`Error approving delivery partner: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to approve delivery partner');
  }
});

/**
 * Reject/Deny Delivery Partner Join Request
 * POST /api/admin/delivery-partners/:id/reject
 */
export const rejectDeliveryPartner = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body; // Rejection reason/note (required)
    const adminId = req.user._id; // Admin who is rejecting

    // Validate reason is provided
    if (!reason || !reason.trim()) {
      return errorResponse(res, 400, 'Rejection reason is required');
    }

    const delivery = await Delivery.findById(id);

    if (!delivery) {
      return errorResponse(res, 404, 'Delivery partner not found');
    }

    if (delivery.status === 'blocked') {
      return errorResponse(res, 400, 'Delivery partner is already rejected');
    }

    // Update status to blocked (rejected) and store rejection details
    // Note: isActive is NOT set to false - denied partners can still login to see rejection reason
    delivery.status = 'blocked';
    delivery.rejectionReason = reason.trim();
    delivery.rejectedAt = new Date();
    delivery.rejectedBy = adminId;

    await delivery.save();

    logger.info(`Delivery partner rejected: ${id}`, {
      rejectedBy: adminId,
      reason: reason,
      deliveryId: delivery.deliveryId
    });

    return successResponse(res, 200, 'Delivery partner rejected successfully', {
      delivery: {
        _id: delivery._id.toString(),
        name: delivery.name,
        status: delivery.status,
        rejectionReason: delivery.rejectionReason
      }
    });
  } catch (error) {
    logger.error(`Error rejecting delivery partner: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to reject delivery partner');
  }
});

/**
 * Get All Delivery Partners (for listing)
 * GET /api/admin/delivery-partners
 * Query params: status, page, limit, search
 */
export const getDeliveryPartners = asyncHandler(async (req, res) => {
  try {
    const {
      status,
      page = 1,
      limit = 50,
      search,
      isActive,
      includeAvailability
    } = req.query;

    // Build query - only get approved/active delivery partners for list
    const query = {
      status: { $in: ['approved', 'active'] } // Only show approved/active partners
    };

    // Status filter (if provided, override default)
    if (status) {
      query.status = status;
    }

    // isActive filter (if provided)
    if (isActive !== undefined) {
      query.isActive = isActive === 'true' || isActive === true;
    }

    // Search filter
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } },
        { deliveryId: { $regex: search, $options: 'i' } }
      ];
    }

    // Calculate pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Build select fields - always include availability when requested
    // Note: In Mongoose, if a field is not explicitly excluded, it's included by default
    // So we just need to make sure we're not excluding availability
    let selectFields = '-password -refreshToken';

    // Fetch delivery partners
    const [deliveries, settings] = await Promise.all([
      Delivery.find(query)
        .select(selectFields)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      BusinessSettings.getSettings().catch(() => null)
    ]);

    // Log for debugging
    if (includeAvailability === 'true' || includeAvailability === true) {
      console.log(`📦 Fetching ${deliveries.length} delivery partners with availability data`);
      deliveries.forEach((d, idx) => {
        const hasLocation = d.availability?.currentLocation?.coordinates;
        console.log(`  ${idx + 1}. ${d.name}: online=${d.availability?.isOnline}, hasLocation=${!!hasLocation}`);
      });
    }

    // Import Order model for order counts
    const Order = (await import('../../order/models/Order.js')).default;

    // Get order statistics for each delivery partner
    const deliveryIds = deliveries.map(d => d._id);
    const walletDocs = deliveryIds.length > 0
      ? await DeliveryWallet.find({ deliveryId: { $in: deliveryIds } })
          .select('deliveryId totalBalance cashInHand codCashCollected')
          .lean()
      : [];
    const walletMap = new Map(
      walletDocs.map((wallet) => [String(wallet.deliveryId), wallet])
    );
    const globalCashLimit = Number(settings?.deliveryCashLimit);
    const fallbackCashLimit = Number.isFinite(globalCashLimit) && globalCashLimit >= 0 ? globalCashLimit : 750;

    // Get order counts for each delivery partner
    const orderStats = await Order.aggregate([
      {
        $match: {
          deliveryPartnerId: { $in: deliveryIds }
        }
      },
      {
        $group: {
          _id: '$deliveryPartnerId',
          totalOrders: { $sum: 1 },
          assignedOrders: {
            $sum: {
              $cond: [
                { $in: ['$status', ['out_for_delivery', 'ready', 'preparing']] },
                1,
                0
              ]
            }
          }
        }
      }
    ]);

    // Create a map of deliveryId -> stats
    const statsMap = {};
    orderStats.forEach(stat => {
      statsMap[stat._id.toString()] = {
        totalOrders: stat.totalOrders || 0,
        assignedOrders: stat.assignedOrders || 0
      };
    });

    // Format response with order stats and zone info
    const allZoneIds = normalizeAssignedZoneIds(
      deliveries.flatMap((delivery) => delivery?.availability?.zones || [])
    );
    const zones = allZoneIds.length > 0
      ? await Zone.find({
          _id: { $in: allZoneIds.map((zoneId) => new mongoose.Types.ObjectId(zoneId)) }
        })
          .select('name zoneName')
          .lean()
      : [];
    const zoneNameMap = new Map(
      zones.map((zone) => [String(zone._id), zone.name || zone.zoneName || 'Zone'])
    );

    const formattedPartners = deliveries.map((delivery, index) => {
      const stats = statsMap[delivery._id.toString()] || { totalOrders: 0, assignedOrders: 0 };

      const assignedZoneIds = normalizeAssignedZoneIds(delivery?.availability?.zones || []);
      const assignedZones = assignedZoneIds.map((zoneId) => ({
        _id: zoneId,
        name: zoneNameMap.get(zoneId) || 'Zone'
      }));

      let zone = assignedZones.length > 0
        ? assignedZones.map((assignedZone) => assignedZone.name).join(', ')
        : 'Unassigned';

      // Get availability status
      const isOnline = delivery.availability?.isOnline || false;
      const availabilityStatus = isOnline ? 'Online' : 'Offline';
      const wallet = walletMap.get(String(delivery._id));
      const pocketBalance = Math.max(0, Number(wallet?.totalBalance) || 0);
      const cashCollected = Math.max(0, Number(wallet?.codCashCollected ?? wallet?.cashInHand ?? 0) || 0);
      const cashLimit = getResolvedCashLimit(delivery, fallbackCashLimit);
      const availableCashLimit = Math.max(0, Number(cashLimit) - cashCollected);

      return {
        _id: delivery._id.toString(),
        sl: skip + index + 1,
        name: delivery.name || 'N/A',
        email: delivery.email || 'N/A',
        phone: delivery.phone || 'N/A',
        zone: zone,
        totalOrders: stats.totalOrders,
        assignedOrders: stats.assignedOrders,
        status: availabilityStatus,
        rating: delivery.metrics?.rating || 0,
        deliveryId: delivery.deliveryId || 'N/A',
        isActive: delivery.isActive !== false,
        profileImage: delivery.profileImage?.url || null,
        cashLimit,
        cashLimitOverride: Number.isFinite(Number(delivery?.cod?.limitOverride))
          ? Number(delivery.cod.limitOverride)
          : null,
        availableCashLimit,
        cashCollected,
        pocketBalance,
        assignedZones,
        // Include availability data when requested
        ...(includeAvailability === 'true' || includeAvailability === true ? {
          availability: delivery.availability || null
        } : {}),
        // Include full data
        fullData: {
          ...delivery,
          _id: delivery._id.toString()
        }
      };
    });

    // Get total count
    const total = await Delivery.countDocuments(query);

    return successResponse(res, 200, 'Delivery partners retrieved successfully', {
      deliveryPartners: formattedPartners,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    logger.error(`Error fetching delivery partners: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to fetch delivery partners');
  }
});

/**
 * Delete Delivery Partner
 * DELETE /api/admin/delivery-partners/:id
 * Deletes all related data and logs out the delivery partner
 */
export const deleteDeliveryPartner = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    const delivery = await Delivery.findById(id);

    if (!delivery) {
      return errorResponse(res, 404, 'Delivery partner not found');
    }

    // Import related models
    const DeliveryWallet = (await import('../../delivery/models/DeliveryWallet.js')).default;
    const Order = (await import('../../order/models/Order.js')).default;

    // Start transaction for atomic operations
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      // 1. Delete Delivery Wallet and all transactions
      const walletDeleted = await DeliveryWallet.deleteOne({ deliveryId: id }).session(session);
      logger.info(`Deleted wallet for delivery partner: ${id}`, { walletDeleted });

      // 2. Update Orders - Remove deliveryPartnerId (set to null)
      // This preserves order history but removes the delivery partner assignment
      const ordersUpdated = await Order.updateMany(
        { deliveryPartnerId: id },
        { $unset: { deliveryPartnerId: 1 } },
        { session }
      );
      logger.info(`Updated orders for delivery partner: ${id}`, {
        ordersUpdated: ordersUpdated.modifiedCount
      });

      // 3. Clear refreshToken to force logout
      // This will invalidate all active sessions
      await Delivery.updateOne(
        { _id: id },
        { $unset: { refreshToken: 1 } },
        { session }
      );

      // 4. Delete the Delivery partner record
      await Delivery.deleteOne({ _id: id }).session(session);

      // Commit transaction
      await session.commitTransaction();
      session.endSession();

      logger.info(`Delivery partner deleted successfully: ${id}`, {
        deletedBy: req.user._id,
        deliveryId: delivery.deliveryId,
        walletDeleted: walletDeleted.deletedCount,
        ordersUpdated: ordersUpdated.modifiedCount
      });

      return successResponse(res, 200, 'Delivery partner and all related data deleted successfully. Partner has been logged out.');
    } catch (error) {
      // Rollback transaction on error
      await session.abortTransaction();
      session.endSession();
      throw error;
    }
  } catch (error) {
    logger.error(`Error deleting delivery partner: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to delete delivery partner');
  }
});

/**
 * Reverify Delivery Partner (Resubmit for approval)
 * POST /api/admin/delivery-partners/:id/reverify
 */
export const reverifyDeliveryPartner = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    const delivery = await Delivery.findById(id);

    if (!delivery) {
      return errorResponse(res, 404, 'Delivery partner not found');
    }

    if (delivery.status !== 'blocked') {
      return errorResponse(res, 400, 'Only rejected delivery partners can be reverted');
    }

    // Reset to pending status and clear rejection details
    delivery.status = 'pending';
    delivery.isActive = true; // Allow login to see verification message
    delivery.rejectionReason = undefined;
    delivery.rejectedAt = undefined;
    delivery.rejectedBy = undefined;

    await delivery.save();

    logger.info(`Delivery partner reverted for reverification: ${id}`, {
      deliveryId: delivery.deliveryId
    });

    return successResponse(res, 200, 'Delivery partner request resubmitted for verification', {
      delivery: {
        _id: delivery._id.toString(),
        name: delivery.name,
        status: delivery.status
      }
    });
  } catch (error) {
    logger.error(`Error reverifying delivery partner: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to reverify delivery partner');
  }
});

/**
 * Update Delivery Partner Status
 * PATCH /api/admin/delivery-partners/:id/status
 */
export const updateDeliveryPartnerStatus = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const { status, isActive } = req.body;

    const delivery = await Delivery.findById(id);

    if (!delivery) {
      return errorResponse(res, 404, 'Delivery partner not found');
    }

    // Update status if provided
    if (status) {
      const validStatuses = ['pending', 'approved', 'active', 'suspended', 'blocked'];
      if (!validStatuses.includes(status)) {
        return errorResponse(res, 400, `Invalid status. Must be one of: ${validStatuses.join(', ')}`);
      }
      delivery.status = status;
      if (status === 'approved' || status === 'active') {
        delivery.phoneVerified = true;
      }
    }

    // Update isActive if provided
    if (typeof isActive === 'boolean') {
      delivery.isActive = isActive;
    }

    await delivery.save();

    logger.info(`Delivery partner status updated: ${id}`, {
      status: delivery.status,
      isActive: delivery.isActive,
      updatedBy: req.user._id
    });

    return successResponse(res, 200, 'Delivery partner status updated successfully', {
      delivery: {
        _id: delivery._id.toString(),
        name: delivery.name,
        status: delivery.status,
        isActive: delivery.isActive
      }
    });
  } catch (error) {
    logger.error(`Error updating delivery partner status: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to update delivery partner status');
  }
});

/**
 * Update Delivery Partner profile fields for admin list management
 * PATCH /api/admin/delivery-partners/:id/profile
 */
export const updateDeliveryPartnerProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const { name, cashLimit, availableCashLimit } = req.body || {};

    const delivery = await Delivery.findById(id);

    if (!delivery) {
      return errorResponse(res, 404, 'Delivery partner not found');
    }

    let hasChanges = false;

    if (name !== undefined) {
      const trimmedName = String(name || '').trim();
      if (!trimmedName) {
        return errorResponse(res, 400, 'Name is required');
      }
      delivery.name = trimmedName;
      hasChanges = true;
    }

    let wallet = null;

    if (cashLimit !== undefined || availableCashLimit !== undefined) {
      wallet = await DeliveryWallet.findOrCreateByDeliveryId(delivery._id);
    }

    if (cashLimit !== undefined && availableCashLimit !== undefined) {
      return errorResponse(res, 400, 'Provide either cashLimit or availableCashLimit, not both');
    }

    if (cashLimit !== undefined) {
      const parsedCashLimit = Number(cashLimit);
      if (!Number.isFinite(parsedCashLimit) || parsedCashLimit < 0) {
        return errorResponse(res, 400, 'Cash limit must be a valid non-negative number');
      }

      if (!delivery.cod) {
        delivery.cod = {};
      }

      delivery.cod.limitOverride = parsedCashLimit > 0 ? parsedCashLimit : null;
      hasChanges = true;
    }

    if (availableCashLimit !== undefined) {
      const parsedAvailableCashLimit = Number(availableCashLimit);
      if (!Number.isFinite(parsedAvailableCashLimit) || parsedAvailableCashLimit < 0) {
        return errorResponse(res, 400, 'Available cash limit must be a valid non-negative number');
      }

      if (!delivery.cod) {
        delivery.cod = {};
      }

      const cashCollected = Math.max(0, Number(wallet?.codCashCollected ?? wallet?.cashInHand ?? 0) || 0);
      const resolvedLimit = parsedAvailableCashLimit + cashCollected;
      delivery.cod.limitOverride = resolvedLimit > 0 ? resolvedLimit : null;
      hasChanges = true;
    }

    if (!hasChanges) {
      return errorResponse(res, 400, 'No valid profile changes provided');
    }

    await delivery.save();

    const [settings, latestWallet] = await Promise.all([
      BusinessSettings.getSettings().catch(() => null),
      wallet ? Promise.resolve(wallet) : DeliveryWallet.findOrCreateByDeliveryId(delivery._id)
    ]);
    const globalCashLimit = Number(settings?.deliveryCashLimit);
    const fallbackCashLimit = Number.isFinite(globalCashLimit) && globalCashLimit >= 0 ? globalCashLimit : 750;
    const resolvedCashLimit = getResolvedCashLimit(delivery, fallbackCashLimit);
    const cashCollected = Math.max(0, Number(latestWallet?.codCashCollected ?? latestWallet?.cashInHand ?? 0) || 0);
    const pocketBalance = Math.max(0, Number(latestWallet?.totalBalance) || 0);

    logger.info(`Delivery partner profile updated: ${id}`, {
      updatedBy: req.user?._id,
      name: delivery.name,
      cashLimit: resolvedCashLimit
    });

    return successResponse(res, 200, 'Delivery partner profile updated successfully', {
      delivery: {
        _id: delivery._id.toString(),
        name: delivery.name,
        cashLimit: resolvedCashLimit,
        cashLimitOverride: Number.isFinite(Number(delivery?.cod?.limitOverride))
          ? Number(delivery.cod.limitOverride)
          : null,
        cashCollected,
        availableCashLimit: Math.max(0, Number(resolvedCashLimit) - cashCollected),
        pocketBalance
      }
    });
  } catch (error) {
    logger.error(`Error updating delivery partner profile: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to update delivery partner profile');
  }
});

/**
 * Update Delivery Partner Assigned Zones
 * PATCH /api/admin/delivery-partners/:id/zones
 */
export const updateDeliveryPartnerZones = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const { zoneIds = [] } = req.body;

    const normalizedZoneIds = normalizeAssignedZoneIds(zoneIds);

    const delivery = await Delivery.findById(id);

    if (!delivery) {
      return errorResponse(res, 404, 'Delivery partner not found');
    }

    const zoneQuery = normalizedZoneIds.length > 0
      ? {
          _id: {
            $in: normalizedZoneIds.map((zoneId) => new mongoose.Types.ObjectId(zoneId))
          },
          isActive: true
        }
      : null;

    const matchedZones = zoneQuery
      ? await Zone.find(zoneQuery).select('_id name zoneName').lean()
      : [];

    if (normalizedZoneIds.length !== matchedZones.length) {
      return errorResponse(res, 400, 'One or more selected zones are invalid or inactive');
    }

    if (!delivery.availability) {
      delivery.availability = {};
    }

    delivery.availability.zones = matchedZones.map((zone) => zone._id);
    await delivery.save();

    logger.info(`Delivery partner zones updated: ${id}`, {
      updatedBy: req.user?._id,
      zoneIds: matchedZones.map((zone) => String(zone._id))
    });

    return successResponse(res, 200, 'Delivery partner zones updated successfully', {
      delivery: {
        _id: delivery._id.toString(),
        name: delivery.name,
        assignedZones: matchedZones.map((zone) => ({
          _id: zone._id.toString(),
          name: zone.name || zone.zoneName || 'Zone'
        }))
      }
    });
  } catch (error) {
    logger.error(`Error updating delivery partner zones: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to update delivery partner zones');
  }
});

