import OutletTimings from '../models/OutletTimings.js';
import Restaurant from '../models/Restaurant.js';
import GroceryStore from '../../grocery/models/GroceryStore.js';
import { successResponse, errorResponse } from '../../../shared/utils/response.js';
import asyncHandler from '../../../shared/middleware/asyncHandler.js';
import { parseTimeToMinutes, isOpenFromOutletTimings } from '../utils/outletTimingStatus.js';

const DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const minutesToTime24 = (totalMinutes) => {
  if (!Number.isInteger(totalMinutes) || totalMinutes < 0) return null;
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
};

const parseSlotTimeToMinutes = (timeValue, periodValue) => {
  if (!timeValue || typeof timeValue !== 'string') return null;
  const normalizedTime = timeValue.trim();
  const normalizedPeriod = String(periodValue || '').trim().toUpperCase();
  if (!normalizedPeriod || (normalizedPeriod !== 'AM' && normalizedPeriod !== 'PM')) return null;
  return parseTimeToMinutes(`${normalizedTime} ${normalizedPeriod}`);
};

const deriveBoundsFromSlots = (slots = []) => {
  if (!Array.isArray(slots) || slots.length === 0) return null;
  const starts = slots
    .map((slot) => parseSlotTimeToMinutes(slot?.start, slot?.startPeriod))
    .filter((value) => Number.isFinite(value));
  const ends = slots
    .map((slot) => parseSlotTimeToMinutes(slot?.end, slot?.endPeriod))
    .filter((value) => Number.isFinite(value));

  if (starts.length === 0 || ends.length === 0) return null;
  return {
    openingTime: minutesToTime24(Math.min(...starts)),
    closingTime: minutesToTime24(Math.max(...ends)),
  };
};

const normalizeTimingEntry = (timing = {}) => {
  if (!timing || typeof timing !== 'object') return timing;
  const next = { ...timing };
  const bounds = deriveBoundsFromSlots(next.slots);
  if (bounds) {
    if (!next.openingTime) next.openingTime = bounds.openingTime;
    if (!next.closingTime) next.closingTime = bounds.closingTime;
  }
  return next;
};

const syncRestaurantTimingFields = async (restaurantId, timings) => {
  if (!restaurantId || !Array.isArray(timings) || timings.length === 0) return;

  const openEntries = timings.filter((entry) => entry?.isOpen !== false);
  const openDays = openEntries
    .map((entry) => entry?.day)
    .filter((day) => DAY_ORDER.includes(day));

  const openingMinutes = openEntries
    .map((entry) => parseTimeToMinutes(entry?.openingTime))
    .filter((value) => Number.isFinite(value));
  const closingMinutes = openEntries
    .map((entry) => parseTimeToMinutes(entry?.closingTime))
    .filter((value) => Number.isFinite(value));

  const updateData = {
    openDays,
  };
  if (openingMinutes.length > 0 && closingMinutes.length > 0) {
    updateData.deliveryTimings = {
      openingTime: minutesToTime24(Math.min(...openingMinutes)),
      closingTime: minutesToTime24(Math.max(...closingMinutes)),
    };
  }

  const updatedRestaurant = await Restaurant.findByIdAndUpdate(restaurantId, { $set: updateData });
  if (!updatedRestaurant) {
    await GroceryStore.findByIdAndUpdate(restaurantId, { $set: updateData });
  }
};

/**
 * Get outlet timings for the authenticated restaurant
 * @route GET /api/restaurant/outlet-timings
 */
export const getOutletTimings = asyncHandler(async (req, res) => {
  const restaurantId = req.restaurant._id;

  let outletTimings = await OutletTimings.findOne({ restaurantId });

  // If no timings exist, create default timings
  if (!outletTimings) {
    outletTimings = await OutletTimings.create({
      restaurantId,
      outletType: 'MoBasket delivery',
      timings: [
        { day: 'Monday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Tuesday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Wednesday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Thursday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Friday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Saturday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Sunday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' }
      ]
    });
  }

  return successResponse(res, 200, 'Outlet timings retrieved successfully', {
    outletTimings
  });
});

/**
 * Get outlet timings by restaurant ID (public route)
 * @route GET /api/restaurant/:restaurantId/outlet-timings
 */
export const getOutletTimingsByRestaurantId = asyncHandler(async (req, res) => {
  const { restaurantId } = req.params;

  // Accept either Mongo _id or business restaurantId.
  let restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant) {
    restaurant = await Restaurant.findOne({ restaurantId });
  }
  if (!restaurant || !restaurant.isActive) {
    return errorResponse(res, 404, 'Restaurant not found');
  }

  const outletTimings = await OutletTimings.findOne({ 
    restaurantId: restaurant._id,
    isActive: true 
  });

  if (!outletTimings) {
    // Return default timings if not set
    return successResponse(res, 200, 'Outlet timings retrieved successfully', {
      outletTimings: {
        restaurantId,
        outletType: 'MoBasket delivery',
        timings: [
          { day: 'Monday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
          { day: 'Tuesday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
          { day: 'Wednesday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
          { day: 'Thursday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
          { day: 'Friday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
          { day: 'Saturday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
          { day: 'Sunday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' }
        ],
        isActive: true
      }
    });
  }

  return successResponse(res, 200, 'Outlet timings retrieved successfully', {
    outletTimings
  });
});

/**
 * Create or update outlet timings for the authenticated restaurant
 * @route PUT /api/restaurant/outlet-timings
 */
export const upsertOutletTimings = asyncHandler(async (req, res) => {
  const restaurantId = req.restaurant._id;
  const { outletType, timings } = req.body;

  // Validate timings array
  if (timings && !Array.isArray(timings)) {
    return errorResponse(res, 400, 'Timings must be an array');
  }

  // Validate all 7 days are present
  if (timings && timings.length !== 7) {
    return errorResponse(res, 400, 'All 7 days must be provided');
  }

  if (timings) {
    const presentDays = timings.map(t => t.day);
    const allDaysPresent = DAY_ORDER.every(day => presentDays.includes(day));
    if (!allDaysPresent) {
      return errorResponse(res, 400, 'All 7 days (Monday-Sunday) must be present');
    }

    // Validate each day's timing format
    for (const timing of timings) {
      if (!DAY_ORDER.includes(timing.day)) {
        return errorResponse(res, 400, `Invalid day: ${timing.day}`);
      }

      const normalizedTiming = normalizeTimingEntry(timing);

      // If day is open, validate times
      if (normalizedTiming.isOpen) {
        if (!normalizedTiming.openingTime || !normalizedTiming.closingTime) {
          return errorResponse(res, 400, `Opening and closing times are required for ${timing.day} when open`);
        }
      }
    }
  }

  // Find existing outlet timings
  let outletTimings = await OutletTimings.findOne({ restaurantId });

  if (outletTimings) {
    // Update existing
    if (outletType) outletTimings.outletType = outletType;
    if (timings) {
      // Sort timings by day order
      timings.sort((a, b) => DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day));
      outletTimings.timings = timings.map((timing) => normalizeTimingEntry(timing));
    }
    await outletTimings.save();
  } else {
    // Create new
    const defaultTimings = timings || [
      { day: 'Monday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
      { day: 'Tuesday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
      { day: 'Wednesday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
      { day: 'Thursday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
      { day: 'Friday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
      { day: 'Saturday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
      { day: 'Sunday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' }
    ];

    outletTimings = await OutletTimings.create({
      restaurantId,
      outletType: outletType || 'MoBasket delivery',
      timings: defaultTimings.map((timing) => normalizeTimingEntry(timing))
    });
  }

  await syncRestaurantTimingFields(restaurantId, outletTimings.timings);

  return successResponse(res, 200, 'Outlet timings updated successfully', {
    outletTimings
  });
});

/**
 * Update a specific day's timing
 * @route PATCH /api/restaurant/outlet-timings/day/:day
 */
export const updateDayTiming = asyncHandler(async (req, res) => {
  const restaurantId = req.restaurant._id;
  const { day } = req.params;
  const { isOpen, openingTime, closingTime, slots } = req.body;

  const validDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  if (!validDays.includes(day)) {
    return errorResponse(res, 400, 'Invalid day. Must be one of: Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday');
  }

  let outletTimings = await OutletTimings.findOne({ restaurantId });

  if (!outletTimings) {
    // Create default timings if not exists
    outletTimings = await OutletTimings.create({
      restaurantId,
      outletType: 'MoBasket delivery',
      timings: [
        { day: 'Monday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Tuesday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Wednesday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Thursday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Friday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Saturday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' },
        { day: 'Sunday', isOpen: true, openingTime: '09:00 AM', closingTime: '10:00 PM' }
      ]
    });
  }

  // Find and update the specific day
  const dayIndex = outletTimings.timings.findIndex(t => t.day === day);
  if (dayIndex === -1) {
    return errorResponse(res, 404, `Timing for ${day} not found`);
  }

  // Update the day's timing
  if (isOpen !== undefined) {
    outletTimings.timings[dayIndex].isOpen = isOpen;
  }
  if (openingTime !== undefined) {
    outletTimings.timings[dayIndex].openingTime = openingTime;
  }
  if (closingTime !== undefined) {
    outletTimings.timings[dayIndex].closingTime = closingTime;
  }
  if (slots !== undefined) {
    outletTimings.timings[dayIndex].slots = Array.isArray(slots) ? slots : [];
  }

  outletTimings.timings[dayIndex] = normalizeTimingEntry(outletTimings.timings[dayIndex]);

  // Validate: if opening, times must be provided
  if (outletTimings.timings[dayIndex].isOpen) {
    if (!outletTimings.timings[dayIndex].openingTime || !outletTimings.timings[dayIndex].closingTime) {
      return errorResponse(res, 400, 'Opening and closing times are required when day is open');
    }
  }

  await outletTimings.save();
  await syncRestaurantTimingFields(restaurantId, outletTimings.timings);

  return successResponse(res, 200, `${day} timing updated successfully`, {
    outletTimings
  });
});

/**
 * Toggle outlet timings active status
 * @route PATCH /api/restaurant/outlet-timings/status
 */
export const toggleOutletTimingsStatus = asyncHandler(async (req, res) => {
  const restaurantId = req.restaurant._id;
  const { isActive } = req.body;

  const outletTimings = await OutletTimings.findOne({ restaurantId });

  if (!outletTimings) {
    return errorResponse(res, 404, 'Outlet timings not found');
  }

  outletTimings.isActive = isActive !== undefined ? isActive : !outletTimings.isActive;
  await outletTimings.save();

  return successResponse(res, 200, `Outlet timings ${outletTimings.isActive ? 'activated' : 'deactivated'} successfully`, {
    outletTimings
  });
});

/**
 * Delete outlet timings (soft delete by setting isActive to false)
 * @route DELETE /api/restaurant/outlet-timings
 */
export const deleteOutletTimings = asyncHandler(async (req, res) => {
  const restaurantId = req.restaurant._id;

  const outletTimings = await OutletTimings.findOne({ restaurantId });

  if (!outletTimings) {
    return errorResponse(res, 404, 'Outlet timings not found');
  }

  outletTimings.isActive = false;
  await outletTimings.save();

  return successResponse(res, 200, 'Outlet timings deleted successfully');
});

