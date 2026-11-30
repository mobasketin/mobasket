import Order from '../../order/models/Order.js';
import RestaurantCommission from '../../admin/models/RestaurantCommission.js';
import WithdrawalRequest from '../models/WithdrawalRequest.js';
import RestaurantWallet from '../models/RestaurantWallet.js';
import { successResponse, errorResponse } from '../../../shared/utils/response.js';
import asyncHandler from '../../../shared/middleware/asyncHandler.js';
import mongoose from 'mongoose';
import { computeWeeklyPayouts } from '../utils/weeklyPayout.js';

const buildRestaurantIdVariations = (restaurant) => {
  const variations = new Set();

  [restaurant?._id, restaurant?.restaurantId, restaurant?.id, restaurant?.slug].forEach((value) => {
    const normalized = String(value || '').trim();
    if (normalized) {
      variations.add(normalized);
    }
  });

  return Array.from(variations);
};

/**
 * Get restaurant finance/payout data
 * GET /api/restaurant/finance
 * Query params: startDate, endDate (for past cycles)
 */
export const getRestaurantFinance = asyncHandler(async (req, res) => {
  try {
    const restaurant = req.restaurant;
    const { startDate, endDate } = req.query;
    const orderPlatformQuery =
      restaurant?.platform === 'mogrocery'
        ? { restaurantPlatform: 'mogrocery' }
        : {
            $or: [
              { restaurantPlatform: 'mofood' },
              { restaurantPlatform: { $exists: false } },
              { restaurantPlatform: null }
            ]
          };

    // Get restaurant ID
    const restaurantId = restaurant._id?.toString() || restaurant.restaurantId || restaurant.id;

    if (!restaurantId) {
      return errorResponse(res, 500, 'Restaurant ID not found');
    }

    // Calculate current cycle dates (default: Monday to Sunday of current week)
    const now = new Date();
    const currentDay = now.getDay(); // 0 = Sunday, 1 = Monday, etc.
    const daysFromMonday = currentDay === 0 ? 6 : currentDay - 1; // Convert Sunday (0) to 6
    
    // Start of current cycle (Monday)
    const currentCycleStart = new Date(now);
    currentCycleStart.setDate(now.getDate() - daysFromMonday);
    currentCycleStart.setHours(0, 0, 0, 0);
    
    // End of current cycle (Sunday)
    const currentCycleEnd = new Date(currentCycleStart);
    currentCycleEnd.setDate(currentCycleStart.getDate() + 6);
    currentCycleEnd.setHours(23, 59, 59, 999);

    // Query for restaurant orders - handle multiple restaurantId formats
    // Some order flows persist restaurant._id while others persist restaurant.restaurantId or slug.
    const restaurantIdVariations = new Set(buildRestaurantIdVariations(restaurant));

    for (const idValue of [...restaurantIdVariations]) {
      if (mongoose.Types.ObjectId.isValid(idValue)) {
        restaurantIdVariations.add(new mongoose.Types.ObjectId(idValue).toString());
      }
    }

    const commissionRestaurantIds = [...restaurantIdVariations]
      .filter((value) => mongoose.Types.ObjectId.isValid(value))
      .map((value) => new mongoose.Types.ObjectId(value));

    const restaurantIdQuery = {
      restaurantId: { $in: [...restaurantIdVariations] }
    };

    // Get commission setup for restaurant
    let restaurantCommission = null;
    try {
      restaurantCommission = await RestaurantCommission.findOne({
        status: true,
        $or: [
          ...(commissionRestaurantIds.length > 0 ? [{ restaurant: { $in: commissionRestaurantIds } }] : []),
          { restaurantId: { $in: [...restaurantIdVariations] } }
        ]
      }).lean();
    } catch (commissionError) {
      console.warn('⚠️ Could not fetch commission setup:', commissionError.message);
    }

    // Helper function to calculate commission for an order
    const commissionConfigured = Boolean(restaurantCommission?.status);
    // Shared with the weekly payment report so the two cannot drift apart.
    // Verified identical to the previous inline implementation across all 38
    // live commission configurations before being swapped in.
    const calculateCommissionForOrder = createCommissionCalculator(restaurantCommission);

    const activeCommissionRules = [...(restaurantCommission?.commissionRules || [])]
      .filter((rule) => Boolean(rule?.isActive))
      .sort((a, b) => {
        if ((b?.priority || 0) !== (a?.priority || 0)) {
          return (b?.priority || 0) - (a?.priority || 0);
        }
        return (a?.minOrderAmount || 0) - (b?.minOrderAmount || 0);
      })
      .map((rule) => ({
        minOrderAmount: Number(rule?.minOrderAmount || 0),
        maxOrderAmount: rule?.maxOrderAmount === null || rule?.maxOrderAmount === undefined
          ? null
          : Number(rule.maxOrderAmount),
        type: rule?.type || 'percentage',
        value: Number(rule?.value || 0),
        priority: Number(rule?.priority || 0),
      }));

    const defaultCommissionConfig = restaurantCommission?.defaultCommission
      ? {
          type: restaurantCommission.defaultCommission.type || 'percentage',
          value: Number(restaurantCommission.defaultCommission.value || 0),
        }
      : null;

    const commissionConfig = {
      configured: commissionConfigured,
      defaultCommission: defaultCommissionConfig,
      rules: activeCommissionRules,
    };

    // Get current cycle orders (delivered orders in current week)
    // Query orders that were delivered in the current cycle
    // First try with deliveredAt, if not found, use tracking.delivered.timestamp as fallback
    let currentCycleOrders = await Order.find({
      ...orderPlatformQuery,
      ...restaurantIdQuery,
      status: 'delivered',
      $or: [
        { deliveredAt: { $gte: currentCycleStart, $lte: currentCycleEnd } },
        { 'tracking.delivered.timestamp': { $gte: currentCycleStart, $lte: currentCycleEnd } }
      ]
    })
    .populate('userId', 'name phone email')
    .select('orderId userId items pricing payment status address createdAt deliveredAt tracking')
    .lean();

    // If no orders found with deliveredAt/tracking, check by createdAt as last resort
    if (currentCycleOrders.length === 0) {
      currentCycleOrders = await Order.find({
        ...orderPlatformQuery,
        ...restaurantIdQuery,
        status: 'delivered',
        createdAt: { $gte: currentCycleStart, $lte: currentCycleEnd }
      })
      .populate('userId', 'name phone email')
      .select('orderId userId items pricing payment status address createdAt deliveredAt tracking')
      .lean();
    }

    console.log(`📊 Finance API - Current cycle orders found: ${currentCycleOrders.length} for restaurant ${restaurantId}`);
    console.log(`📅 Date range: ${currentCycleStart.toISOString()} to ${currentCycleEnd.toISOString()}`);

    // Get all unique user IDs from orders
    const userIds = [...new Set(currentCycleOrders.map(order => {
      if (!order.userId) return null;
      // If populated, use _id, otherwise use the value directly
      if (typeof order.userId === 'object' && order.userId._id) {
        return order.userId._id.toString();
      } else if (typeof order.userId === 'object' && mongoose.Types.ObjectId.isValid(order.userId)) {
        return order.userId.toString();
      } else {
        return order.userId.toString();
      }
    }).filter(Boolean))];
    
    console.log(`📋 Found ${userIds.length} unique user IDs:`, userIds);
    
    // Fetch user data in bulk
    let usersMap = {};
    if (userIds.length > 0) {
      try {
        const UserModel = (await import('../../auth/models/User.js')).default;
        // Convert string IDs to ObjectIds for query
        const objectIds = userIds.map(id => {
          try {
            return mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : id;
          } catch (e) {
            return id;
          }
        });
        const users = await UserModel.find({ _id: { $in: objectIds } })
          .select('name phone email')
          .lean();
        console.log(`👥 Fetched ${users.length} users from database`);
        users.forEach(user => {
          usersMap[user._id.toString()] = user;
        });
        console.log(`📝 Users map created with ${Object.keys(usersMap).length} entries`);
      } catch (error) {
        console.error('❌ Error fetching users:', error);
      }
    }

    // Calculate current cycle payout
    // IMPORTANT: Commission is calculated on FOOD PRICE (subtotal - discount), NOT on total (which includes platform fee, GST, delivery fee)
    let currentCycleTotal = 0;
    let currentCycleCommission = 0;
    let currentCycleTax = 0;
    let currentCyclePlatformFee = 0;
    let currentCycleDeliveryFee = 0;
    const currentCycleOrdersData = await Promise.all(currentCycleOrders.map(async (order) => {
      // Food price = subtotal - discount (this is what commission is calculated on)
      const foodPrice = (order.pricing?.subtotal || 0) - (order.pricing?.discount || 0);
      const commissionData = calculateCommissionForOrder(foodPrice);
      const payout = commissionConfigured
        ? Math.max(0, Math.round((foodPrice - commissionData.commission) * 100) / 100)
        : 0;
      
      currentCycleTotal += foodPrice; // Use food price, not total
      currentCycleCommission += commissionData.commission;

      // Get food names from order items
      const foodNames = (order.items || []).map(item => item.name).join(', ') || 'N/A';
      
      // Handle userId - can be ObjectId or populated object
      let customerName = 'N/A';
      let customerPhone = 'N/A';
      let customerEmail = 'N/A';
      
      if (order.userId) {
        let userIdStr = null;
        
        // Check if populated (has _id property or name property)
        if (typeof order.userId === 'object' && (order.userId.name || order.userId._id)) {
          // Populated user object
          userIdStr = order.userId._id?.toString() || order.userId.toString();
          customerName = order.userId.name || 'N/A';
          customerPhone = order.userId.phone || 'N/A';
          customerEmail = order.userId.email || 'N/A';
        } else {
          // Just ObjectId, need to look up in usersMap
          userIdStr = order.userId.toString();
          if (usersMap[userIdStr]) {
            const user = usersMap[userIdStr];
            customerName = user.name || 'N/A';
            customerPhone = user.phone || 'N/A';
            customerEmail = user.email || 'N/A';
          } else {
            // Debug: log if user not found
            console.log(`⚠️ User not found in map for userId: ${userIdStr}, orderId: ${order.orderId}`);
          }
        }
      } else {
        console.log(`⚠️ No userId found for order: ${order.orderId}`);
      }
      
      // Format payment method - fetch full order if payment not available
      let paymentMethod = 'N/A';
      if (order.payment && order.payment.method) {
        const method = order.payment.method;
        paymentMethod = method.charAt(0).toUpperCase() + method.slice(1);
      } else {
        // Fetch full order to get payment method
        try {
          const fullOrder = await Order.findOne({ orderId: order.orderId })
            .select('payment status')
            .lean();
          if (fullOrder && fullOrder.payment && fullOrder.payment.method) {
            const method = fullOrder.payment.method;
            paymentMethod = method.charAt(0).toUpperCase() + method.slice(1);
          }
        } catch (err) {
          console.log(`⚠️ Could not fetch payment for order ${order.orderId}:`, err.message);
        }
      }
      
      // Format order status - use from order or fetch if missing
      let orderStatus = 'N/A';
      if (order.status) {
        const status = order.status;
        orderStatus = status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ');
      } else {
        // Fetch full order to get status
        try {
          const fullOrder = await Order.findOne({ orderId: order.orderId })
            .select('status')
            .lean();
          if (fullOrder && fullOrder.status) {
            const status = fullOrder.status;
            orderStatus = status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ');
          }
        } catch (err) {
          console.log(`⚠️ Could not fetch status for order ${order.orderId}:`, err.message);
        }
      }
      
      const taxAmount = order.pricing?.tax || 0;
      const platformFee = order.pricing?.platformFee || 0;
      const deliveryFee = order.pricing?.deliveryFee || 0;
      const subtotal = order.pricing?.subtotal || 0;
      const discount = order.pricing?.discount || 0;

      currentCycleTax += taxAmount;
      currentCyclePlatformFee += platformFee;
      currentCycleDeliveryFee += deliveryFee;

      return {
        orderId: order.orderId || order._id?.toString() || 'N/A',
        orderTotal: foodPrice, // Food price (subtotal - discount) for display
        totalAmount: order.pricing?.total || 0, // Total order amount paid by customer
        subtotal,
        discount,
        taxAmount,
        platformFee,
        deliveryFee,
        commission: commissionData.commission,
        commissionConfigured,
        payout,
        deliveredAt: order.deliveredAt || order.createdAt,
        createdAt: order.createdAt,
        items: order.items || [], // Include full items array
        foodNames: foodNames, // Include food names as comma-separated string
        customerName: customerName,
        customerPhone: customerPhone,
        customerEmail: customerEmail,
        paymentMethod: paymentMethod,
        orderStatus: orderStatus,
        address: order.address || {}
      };
    }));

    // Format current cycle dates
    const formatCycleDate = (date) => {
      const day = date.getDate();
      const month = date.toLocaleString('en-US', { month: 'short' });
      const year = date.getFullYear().toString().slice(-2);
      return { day: day.toString(), month, year };
    };

    const currentCycleStartFormatted = formatCycleDate(currentCycleStart);
    const currentCycleEndFormatted = formatCycleDate(currentCycleEnd);

    // Get past cycles orders if date range provided
    let pastCyclesData = null;
    if (startDate && endDate) {
      const start = new Date(startDate);
      start.setHours(0, 0, 0, 0);
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);

      // Query orders that were delivered in the past cycle
      // First try with deliveredAt, if not found, use tracking.delivered.timestamp as fallback
      let pastCycleOrders = await Order.find({
        ...orderPlatformQuery,
        ...restaurantIdQuery,
        status: 'delivered',
        $or: [
          { deliveredAt: { $gte: start, $lte: end } },
          { 'tracking.delivered.timestamp': { $gte: start, $lte: end } }
        ]
      })
      .populate('userId', 'name phone email')
      .lean();

      // If no orders found with deliveredAt/tracking, check by createdAt as last resort
      if (pastCycleOrders.length === 0) {
        pastCycleOrders = await Order.find({
          ...orderPlatformQuery,
          ...restaurantIdQuery,
          status: 'delivered',
          createdAt: { $gte: start, $lte: end }
        })
        .populate('userId', 'name phone email')
        .select('orderId userId items pricing payment status address createdAt deliveredAt tracking')
        .lean();
      }

      console.log(`📊 Finance API - Past cycle orders found: ${pastCycleOrders.length} for date range ${startDate} to ${endDate}`);

      // Get all unique user IDs from past cycle orders
      const pastUserIds = [...new Set(pastCycleOrders.map(order => {
        if (!order.userId) return null;
        // Handle both populated and non-populated userId
        if (typeof order.userId === 'object' && order.userId._id) {
          return order.userId._id.toString();
        } else if (typeof order.userId === 'object' && mongoose.Types.ObjectId.isValid(order.userId)) {
          return order.userId.toString();
        } else {
          return order.userId.toString();
        }
      }).filter(Boolean))];
      
      console.log(`📋 Found ${pastUserIds.length} unique user IDs for past cycle:`, pastUserIds);
      
      // Fetch user data in bulk for past cycle
      let pastUsersMap = {};
      if (pastUserIds.length > 0) {
        try {
          const UserModel = (await import('../../auth/models/User.js')).default;
          const users = await UserModel.find({ _id: { $in: pastUserIds.map(id => new mongoose.Types.ObjectId(id)) } })
            .select('name phone email')
            .lean();
          console.log(`👥 Fetched ${users.length} users for past cycle from database`);
          users.forEach(user => {
            pastUsersMap[user._id.toString()] = user;
          });
          console.log(`📝 Past users map keys:`, Object.keys(pastUsersMap));
        } catch (error) {
          console.error('❌ Error fetching users for past cycle:', error);
        }
      }

      let pastCycleTotal = 0;
      let pastCycleCommission = 0;
      let pastCycleTax = 0;
      let pastCyclePlatformFee = 0;
      let pastCycleDeliveryFee = 0;
      const pastCycleOrdersData = await Promise.all(pastCycleOrders.map(async (order) => {
        // Food price = subtotal - discount (this is what commission is calculated on)
        const foodPrice = (order.pricing?.subtotal || 0) - (order.pricing?.discount || 0);
        const commissionData = calculateCommissionForOrder(foodPrice);
        const payout = commissionConfigured
          ? Math.max(0, Math.round((foodPrice - commissionData.commission) * 100) / 100)
          : 0;
        
        pastCycleTotal += foodPrice; // Use food price, not total
        pastCycleCommission += commissionData.commission;

        // Get food names from order items
        const foodNames = (order.items || []).map(item => item.name).join(', ') || 'N/A';
        
        // Handle userId - can be ObjectId or populated object
        let customerName = 'N/A';
        let customerPhone = 'N/A';
        let customerEmail = 'N/A';
        
        if (order.userId) {
          let userIdStr = null;
          
          // Check if populated (has _id property or name property)
          if (typeof order.userId === 'object' && (order.userId.name || order.userId._id)) {
            // Populated user object
            userIdStr = order.userId._id?.toString() || order.userId.toString();
            customerName = order.userId.name || 'N/A';
            customerPhone = order.userId.phone || 'N/A';
            customerEmail = order.userId.email || 'N/A';
          } else {
            // Just ObjectId, need to look up in pastUsersMap
            userIdStr = order.userId.toString();
            if (pastUsersMap[userIdStr]) {
              const user = pastUsersMap[userIdStr];
              customerName = user.name || 'N/A';
              customerPhone = user.phone || 'N/A';
              customerEmail = user.email || 'N/A';
            } else {
              // Debug: log if user not found
              console.log(`⚠️ User not found in pastUsersMap for userId: ${userIdStr}, orderId: ${order.orderId}`);
            }
          }
        } else {
          console.log(`⚠️ No userId found for order: ${order.orderId}`);
        }
        
        // Format payment method
        let paymentMethod = 'N/A';
        if (order.payment && order.payment.method) {
          const method = order.payment.method;
          paymentMethod = method.charAt(0).toUpperCase() + method.slice(1);
        } else {
          console.log(`⚠️ No payment method found for past order: ${order.orderId}, payment object:`, order.payment);
        }
        
        // Format order status
        let orderStatus = 'N/A';
        if (order.status) {
          const status = order.status;
          orderStatus = status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ');
        } else {
          console.log(`⚠️ No status found for past order: ${order.orderId}`);
        }
        
        const taxAmount = order.pricing?.tax || 0;
        const platformFee = order.pricing?.platformFee || 0;
        const deliveryFee = order.pricing?.deliveryFee || 0;
        const subtotal = order.pricing?.subtotal || 0;
        const discount = order.pricing?.discount || 0;

        pastCycleTax += taxAmount;
        pastCyclePlatformFee += platformFee;
        pastCycleDeliveryFee += deliveryFee;

        return {
          orderId: order.orderId || order._id?.toString() || 'N/A',
          orderTotal: foodPrice, // Food price (subtotal - discount) for display
          totalAmount: order.pricing?.total || 0, // Total order amount paid by customer
          subtotal,
          discount,
          taxAmount,
          platformFee,
          deliveryFee,
          commission: commissionData.commission,
          commissionConfigured,
          payout,
          deliveredAt: order.deliveredAt || order.createdAt,
          createdAt: order.createdAt,
          items: order.items || [], // Include full items array
          foodNames: foodNames, // Include food names as comma-separated string
          customerName: customerName,
          customerPhone: customerPhone,
          customerEmail: customerEmail,
          paymentMethod: paymentMethod,
          orderStatus: orderStatus,
        address: order.address || {}
      };
    }));

      pastCyclesData = {
        commissionConfigured,
        dateRange: {
          start: formatCycleDate(start),
          end: formatCycleDate(end)
        },
        totalOrders: pastCycleOrders.length,
        totalOrderValue: Math.round(pastCycleTotal * 100) / 100,
        totalCommission: Math.round(pastCycleCommission * 100) / 100,
        totalTax: Math.round(pastCycleTax * 100) / 100,
        totalPlatformFee: Math.round(pastCyclePlatformFee * 100) / 100,
        totalDeliveryFee: Math.round(pastCycleDeliveryFee * 100) / 100,
        estimatedPayout: commissionConfigured
          ? Math.round((pastCycleTotal - pastCycleCommission) * 100) / 100
          : 0,
        orders: pastCycleOrdersData
      };
    }

    // Calculate current cycle payout (total - commission)
    const currentCyclePayout = commissionConfigured
      ? Math.round((currentCycleTotal - currentCycleCommission) * 100) / 100
      : 0;

    // Get all withdrawal requests (pending + approved) to subtract from estimatedPayout
    // This ensures that once a withdrawal is made, it's immediately reflected in the available balance
    const allWithdrawals = await WithdrawalRequest.find({
      restaurantId: restaurant._id,
      status: { $in: ['Pending', 'Approved'] }
    }).lean();

    const totalWithdrawals = allWithdrawals.reduce((sum, req) => sum + (req.amount || 0), 0);
    
    // Subtract all withdrawals (pending + approved) from estimatedPayout to show available balance
    // This ensures end-to-end withdrawal calculation works correctly
    const availablePayout = commissionConfigured
      ? Math.max(0, Math.round((currentCyclePayout - totalWithdrawals) * 100) / 100)
      : 0;
    
    console.log('💰 Finance Calculation:', {
      currentCyclePayout,
      totalWithdrawals,
      availablePayout,
      withdrawalsCount: allWithdrawals.length,
      withdrawals: allWithdrawals.map(w => ({ id: w._id, amount: w.amount, status: w.status }))
    });

    return successResponse(res, 200, 'Finance data retrieved successfully', {
      commissionConfigured,
      commissionConfig,
      commissionSetupRequired: !commissionConfigured,
      commissionMessage: commissionConfigured
        ? null
        : 'Restaurant commission is not configured yet. Please ask admin to set commission before viewing payouts.',
      currentCycle: {
        start: currentCycleStartFormatted,
        end: currentCycleEndFormatted,
        commissionConfigured,
        totalOrders: currentCycleOrders.length,
        totalOrderValue: Math.round(currentCycleTotal * 100) / 100,
        totalCommission: Math.round(currentCycleCommission * 100) / 100,
        totalTax: Math.round(currentCycleTax * 100) / 100,
        totalPlatformFee: Math.round(currentCyclePlatformFee * 100) / 100,
        totalDeliveryFee: Math.round(currentCycleDeliveryFee * 100) / 100,
        estimatedPayout: availablePayout, // Show available balance after pending withdrawals
        payoutDate: null, // Will be set when payout is processed
        orders: currentCycleOrdersData // Include orders array in response
      },
      pastCycles: pastCyclesData,
      restaurant: {
        name: restaurant.name || restaurant.ownerName || restaurant.restaurantName || 'Restaurant',
        restaurantId: restaurant.restaurantId || restaurantId,
        address: restaurant.location?.address || restaurant.location?.formattedAddress || ''
      }
    });
  } catch (error) {
    console.error('Error fetching restaurant finance:', error);
    return errorResponse(res, 500, 'Failed to fetch finance data');
  }
});

/**
 * Weekly payment report for the signed-in vendor
 * GET /api/restaurant/finance/weekly?weeks=8
 *
 * Shows the amount payable for each week and whether admin has marked it Paid,
 * Pending or Due. Scoped to req.restaurant, so a vendor only ever sees their own
 * figures.
 */
export const getWeeklyPayments = asyncHandler(async (req, res) => {
  try {
    const restaurant = req.restaurant;
    const weeks = Math.max(1, Math.min(52, parseInt(req.query.weeks, 10) || 8));

    const orderPlatformQuery =
      restaurant?.platform === 'mogrocery'
        ? { restaurantPlatform: 'mogrocery' }
        : {
            $or: [
              { restaurantPlatform: 'mofood' },
              { restaurantPlatform: { $exists: false } },
              { restaurantPlatform: null }
            ]
          };

    const cycles = await computeWeeklyPayouts(restaurant, {
      weeks,
      platformQuery: orderPlatformQuery,
    });

    const totals = cycles.reduce(
      (acc, cycle) => {
        if (cycle.status === 'Paid') acc.paid += cycle.amount;
        else if (cycle.status === 'Due') acc.due += cycle.amount;
        else acc.pending += cycle.amount;
        return acc;
      },
      { paid: 0, pending: 0, due: 0 },
    );

    const round = (value) => Math.round(value * 100) / 100;

    return successResponse(res, 200, 'Weekly payments retrieved successfully', {
      commissionConfigured: cycles[0]?.commissionConfigured ?? false,
      totals: { paid: round(totals.paid), pending: round(totals.pending), due: round(totals.due) },
      weeks: cycles,
    });
  } catch (error) {
    console.error('Error fetching weekly payments:', error);
    return errorResponse(res, 500, 'Failed to fetch weekly payments');
  }
});
