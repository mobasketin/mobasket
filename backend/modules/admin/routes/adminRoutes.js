import express from 'express';
import { getAllWithdrawalRequests, approveWithdrawalRequest, rejectWithdrawalRequest } from '../../restaurant/controllers/withdrawalController.js';
import {
  getDashboardStats,
  getAdmins,
  getAdminById,
  createAdmin,
  updateAdmin,
  deleteAdmin,
  getAdminProfile,
  updateAdminProfile,
  changeAdminPassword,
  getUsers,
  getUserById,
  updateUserStatus,
  getRestaurants,
  getRestaurantFinanceForAdmin,
  getRestaurantById,
  createRestaurant,
  updateRestaurant,
  updateRestaurantStatus,
  getRestaurantJoinRequests,
  approveRestaurant,
  rejectRestaurant,
  reverifyRestaurant,
  deleteRestaurant,
  getGroceryStoreJoinRequests,
  approveGroceryStore,
  rejectGroceryStore,
  getAllOffers,
  createOffer,
  updateOffer,
  getRestaurantAnalytics,
  getCustomerWalletReport,
  deleteRestaurantAddon,
  getRestaurantAddonsForAdmin,
  createRestaurantAddonByAdmin,
  updateRestaurantAddonByAdmin
} from '../controllers/adminController.js';
import {
  getBusinessSettings,
  updateBusinessSettings
} from '../controllers/businessSettingsController.js';
import {
  getCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
  toggleCategoryStatus,
  updateCategoryPriority
} from '../controllers/categoryController.js';
import {
  getJoinRequests,
  getDeliveryPartnerById,
  approveDeliveryPartner,
  rejectDeliveryPartner,
  getDeliveryPartners,
  updateDeliveryPartnerProfile,
  updateDeliveryPartnerStatus,
  updateDeliveryPartnerZones,
  deleteDeliveryPartner,
  reverifyDeliveryPartner
} from '../controllers/deliveryPartnerController.js';
import {
  getDeliveryEarnings
} from '../controllers/deliveryEarningsController.js';
import {
  addBonus,
  getBonusTransactions
} from '../controllers/deliveryBonusController.js';
import {
  createEarningAddon,
  getEarningAddons,
  getEarningAddonById,
  updateEarningAddon,
  deleteEarningAddon,
  toggleEarningAddonStatus,
  checkEarningAddonCompletions
} from '../controllers/earningAddonController.js';
import {
  getEarningAddonHistory,
  getEarningAddonHistoryById,
  creditEarningToWallet,
  cancelEarningAddonHistory,
  getEarningAddonHistoryStatistics
} from '../controllers/earningAddonHistoryController.js';
import {
  getEnvVariables,
  saveEnvVariables
} from '../controllers/envVariablesController.js';
import {
  getCommissionRules,
  getCommissionRuleById,
  createCommissionRule,
  updateCommissionRule,
  deleteCommissionRule,
  toggleCommissionRuleStatus,
  calculateCommission
} from '../controllers/deliveryBoyCommissionController.js';
import {
  getDeliveryCashLimit,
  updateDeliveryCashLimit
} from '../controllers/deliveryCashLimitController.js';
import { getCashLimitSettlements } from '../controllers/cashLimitSettlementController.js';
import {
  getDeliveryWithdrawalRequests,
  approveDeliveryWithdrawal,
  rejectDeliveryWithdrawal
} from '../controllers/deliveryWithdrawalController.js';
import {
  getDeliveryBoyWallets,
  addWalletAdjustment
} from '../controllers/deliveryBoyWalletController.js';
import {
  getEmergencyHelp,
  getEmergencyHelpPublic,
  createOrUpdateEmergencyHelp,
  toggleEmergencyHelpStatus
} from '../controllers/deliveryEmergencyHelpController.js';
import {
  getAllTickets,
  getTicketByIdAdmin,
  updateTicket,
  getTicketStats
} from '../controllers/deliverySupportTicketController.js';
import {
  getRestaurantCommissions,
  getApprovedRestaurants,
  getRestaurantCommissionById,
  getCommissionByRestaurantId,
  createRestaurantCommission,
  updateRestaurantCommission,
  deleteRestaurantCommission,
  toggleRestaurantCommissionStatus,
  calculateCommission as calculateRestaurantCommission
} from '../controllers/restaurantCommissionController.js';
import {
  getPendingFoodApprovals,
  approveFoodItem,
  rejectFoodItem
} from '../controllers/foodApprovalController.js';
import {
  getPendingGroceryApprovals,
  approveGroceryItem,
  rejectGroceryItem,
  updateGroceryAddonCategories
} from '../controllers/groceryApprovalController.js';
import {
  getPendingGroceryProducts,
  getPendingGroceryProductById,
  approveGroceryProduct,
  rejectGroceryProduct,
  bulkApproveGroceryProducts
} from '../controllers/groceryProductApprovalController.js';
import {
  getPendingCategoryRequests,
  getPendingSubcategoryRequests,
  approveCategoryRequest,
  rejectCategoryRequest,
  approveSubcategoryRequest,
  rejectSubcategoryRequest
} from '../controllers/groceryCategoryRequestApprovalController.js';
import {
  getRestaurantMenuForAdmin,
  getRestaurantMenuCategoriesForAdmin,
  addRestaurantMenuItemByAdmin,
  updateRestaurantMenuItemByAdmin,
  deleteRestaurantMenuItemByAdmin
} from '../controllers/menuManagementController.js';
import {
  getAllComplaints,
  getComplaintDetails,
  updateComplaintStatus,
  updateInternalNotes
} from '../controllers/restaurantComplaintController.js';
import {
  getOrderSettlementDetails,
  getRestaurantSettlements,
  getDeliverySettlements,
  getRestaurantSettlementReport,
  getDeliverySettlementReport,
  markSettlementsProcessed,
  getAdminWalletSummary,
  getSettlementStatistics
} from '../controllers/settlementController.js';
import {
  getAuditLogs,
  getAuditLogById,
  getEntityAuditLogs,
  getCommissionChangeLogs
} from '../controllers/auditLogController.js';
import {
  getAbout,
  updateAbout
} from '../controllers/aboutController.js';
import {
  getTerms,
  updateTerms
} from '../controllers/termsAndConditionController.js';
import {
  getPrivacy,
  updatePrivacy
} from '../controllers/privacyPolicyController.js';
import {
  getRefund,
  updateRefund
} from '../controllers/refundPolicyController.js';
import {
  getShipping,
  updateShipping
} from '../controllers/shippingPolicyController.js';
import {
  getCancellation,
  updateCancellation
} from '../controllers/cancellationPolicyController.js';
import {
  getAllFeedbacks,
  getFeedbackById,
  updateFeedbackStatus,
  replyToFeedback,
  deleteFeedback
} from '../controllers/feedbackController.js';
import {
  createFeedbackExperience,
  getFeedbackExperiences,
  getFeedbackExperienceById,
  deleteFeedbackExperience
} from '../controllers/feedbackExperienceController.js';
import {
  getAllSafetyEmergencies,
  getSafetyEmergencyById,
  updateSafetyEmergencyStatus,
  updateSafetyEmergencyPriority,
  respondToSafetyEmergency,
  deleteSafetyEmergency
} from '../controllers/safetyEmergencyController.js';
import {
  getOrders,
  getOrderById,
  deleteOrderPermanently,
  acceptOrderFromAdmin,
  rejectOrderFromAdmin,
  approveOrderRequest,
  rejectOrderRequest,
  resendRiderNotification,
  getRiderAssignmentDetails,
  getSearchingDeliverymanOrders,
  getRefundRequests,
  processRefund,
  getOngoingOrders,
  getTransactionReport,
  getRestaurantReport,
  deliverOrderFromAdmin
} from '../controllers/orderController.js';
import { assignOrder } from '../../order/controllers/orderAssignmentController.js';
import { validateOrderAssignmentPayload } from '../../order/middleware/codAssignmentValidation.js';
import {
  getAllReviews,
  getReviewByOrderId,
  getReviewsByRestaurant,
  getDeliverymanReviews
} from '../controllers/reviewController.js';
import {
  getFeeSettings,
  createOrUpdateFeeSettings,
  updateFeeSettings,
  getFeeSettingsHistory,
  getPublicFeeSettings
} from '../controllers/feeSettingsController.js';
import {
  getPushNotifications,
  createPushNotification,
} from '../controllers/pushNotificationController.js';
import zoneRoutes from './zoneRoutes.js';
import {
  getRestaurantWeeklyPayouts,
  setWeeklyPayoutStatus,
} from '../controllers/weeklyPayoutController.js';
import {
  getContactMessages,
  updateContactMessage,
  deleteContactMessage,
} from '../controllers/contactMessageController.js';
import { authenticateAdmin, authorizeAdmin } from '../middleware/adminAuth.js';
import { uploadMiddleware } from '../../../shared/utils/cloudinaryService.js';

const router = express.Router();

// Debug: Log route file loading
console.log('📦 Loading adminRoutes.js - All routes will be registered');

// All admin routes require admin authentication
router.use(authenticateAdmin);

const isAdminRouteDebugEnabled =
  String(process.env.ENABLE_ADMIN_ROUTE_DEBUG || 'false').toLowerCase() === 'true';

// Debug middleware - opt-in only so admin polling routes do not flood logs.
router.use((req, res, next) => {
  if (isAdminRouteDebugEnabled && (req.path.includes('refund') || req.path.includes('orders'))) {
    console.log('🔍 [DEBUG MIDDLEWARE] Request detected:', {
      method: req.method,
      url: req.url,
      path: req.path,
      originalUrl: req.originalUrl,
      baseUrl: req.baseUrl,
      params: req.params,
      route: req.route?.path
    });
  }
  next();
});

// Dashboard
router.get('/dashboard/stats', getDashboardStats);
router.get('/push-notifications', getPushNotifications);
router.post('/push-notifications', uploadMiddleware.single('image'), createPushNotification);

// Delivery Partner global cash limit (applies to all delivery boys)
router.get('/delivery-cash-limit', getDeliveryCashLimit);
router.put('/delivery-cash-limit', updateDeliveryCashLimit);
router.get('/cash-limit-settlement', getCashLimitSettlements);

// Delivery withdrawal requests (admin)
router.get('/delivery-withdrawal/requests', getDeliveryWithdrawalRequests);
router.post('/delivery-withdrawal/:id/approve', approveDeliveryWithdrawal);
router.post('/delivery-withdrawal/:id/reject', rejectDeliveryWithdrawal);

router.get('/delivery-boy-wallet', getDeliveryBoyWallets);
router.post('/delivery-boy-wallet/adjustment', addWalletAdjustment);

// Admin Management
router.get('/admins', authorizeAdmin('super_admin'), getAdmins);
router.get('/admins/:id', authorizeAdmin('super_admin'), getAdminById);
router.post('/admins', authorizeAdmin('super_admin'), createAdmin);
router.put('/admins/:id', authorizeAdmin('super_admin'), updateAdmin);
router.delete('/admins/:id', authorizeAdmin('super_admin'), deleteAdmin);

// Profile Management
router.get('/profile', getAdminProfile);
router.put('/profile', updateAdminProfile);

// Settings Management
router.put('/settings/change-password', changeAdminPassword);

// User Management
router.get('/users', getUsers);
router.get('/users/:id', getUserById);
router.put('/users/:id/status', updateUserStatus);
router.get('/customer-wallet-report', getCustomerWalletReport);

// Restaurant Management
router.get('/restaurants', getRestaurants);
router.get('/restaurants/requests', getRestaurantJoinRequests);
router.get('/restaurant-analytics/:restaurantId', getRestaurantAnalytics);
router.get('/restaurants/:id/finance', getRestaurantFinanceForAdmin);
// Specific paths stay above /restaurants/:id, matching the convention above.
router.get('/restaurants/:restaurantId/weekly-payouts', getRestaurantWeeklyPayouts);
router.patch('/restaurants/:restaurantId/weekly-payouts', setWeeklyPayoutStatus);

// Contact Us enquiries submitted from the app
router.get('/contact-messages', getContactMessages);
router.patch('/contact-messages/:id', updateContactMessage);
router.delete('/contact-messages/:id', deleteContactMessage);
router.get('/restaurants/:id', getRestaurantById);
router.post('/restaurants', createRestaurant);
router.put('/restaurants/:id', updateRestaurant);
router.post('/restaurants/:id/approve', approveRestaurant);
router.post('/restaurants/:id/reject', rejectRestaurant);
router.post('/restaurants/:id/reverify', reverifyRestaurant);
router.put('/restaurants/:id/status', updateRestaurantStatus);
router.delete('/restaurants/:id', deleteRestaurant);
router.delete('/restaurants/:restaurantId/addons/:addonId', deleteRestaurantAddon);
router.get('/restaurants/:restaurantId/addons', getRestaurantAddonsForAdmin);
router.post('/restaurants/:restaurantId/addons', createRestaurantAddonByAdmin);
router.put('/restaurants/:restaurantId/addons/:addonId', updateRestaurantAddonByAdmin);

// Grocery Store Management
router.get('/grocery-stores/requests', getGroceryStoreJoinRequests);
router.post('/grocery-stores/:id/approve', approveGroceryStore);
router.post('/grocery-stores/:id/reject', rejectGroceryStore);

// Category Management
router.get('/categories', getCategories);
router.get('/categories/:id', getCategoryById);
router.post('/categories', uploadMiddleware.single('image'), createCategory);
router.put('/categories/:id', uploadMiddleware.single('image'), updateCategory);
router.delete('/categories/:id', deleteCategory);
router.patch('/categories/:id/status', toggleCategoryStatus);
router.patch('/categories/:id/priority', updateCategoryPriority);

// Fee Settings Management (Delivery & Platform Fee)
router.get('/fee-settings', getFeeSettings);
router.post('/fee-settings', createOrUpdateFeeSettings);
router.put('/fee-settings/:id', updateFeeSettings);
router.get('/fee-settings/history', getFeeSettingsHistory);

// Delivery Partner Management
router.get('/delivery-partners/requests', getJoinRequests);
router.get('/delivery-partners', getDeliveryPartners);
router.get('/delivery-partners/earnings', getDeliveryEarnings);
router.get('/delivery-partners/reviews', getDeliverymanReviews); // Must be before /:id route
router.get('/delivery-partners/:id', getDeliveryPartnerById);
router.post('/delivery-partners/:id/approve', approveDeliveryPartner);
router.post('/delivery-partners/:id/reject', rejectDeliveryPartner);
router.post('/delivery-partners/:id/reverify', reverifyDeliveryPartner);
router.patch('/delivery-partners/:id/profile', updateDeliveryPartnerProfile);
router.patch('/delivery-partners/:id/status', updateDeliveryPartnerStatus);
router.patch('/delivery-partners/:id/zones', updateDeliveryPartnerZones);
router.delete('/delivery-partners/:id', deleteDeliveryPartner);

// Delivery Partner Bonus Management
router.post('/delivery-partners/bonus', addBonus);
router.get('/delivery-partners/bonus/transactions', getBonusTransactions);

// Earning Addon Management
router.post('/earning-addon', createEarningAddon);
router.get('/earning-addon', getEarningAddons);
router.get('/earning-addon/:id', getEarningAddonById);
router.put('/earning-addon/:id', updateEarningAddon);
router.delete('/earning-addon/:id', deleteEarningAddon);
router.patch('/earning-addon/:id/status', toggleEarningAddonStatus);
router.post('/earning-addon/check-completions', checkEarningAddonCompletions);

// Earning Addon History Management
router.get('/earning-addon-history', getEarningAddonHistory);
router.get('/earning-addon-history/statistics', getEarningAddonHistoryStatistics);
router.get('/earning-addon-history/:id', getEarningAddonHistoryById);
router.post('/earning-addon-history/:id/credit', creditEarningToWallet);
router.patch('/earning-addon-history/:id/cancel', cancelEarningAddonHistory);

// Environment Variables Management
router.get('/env-variables', getEnvVariables);
router.post('/env-variables', saveEnvVariables);

// Delivery Boy Commission Management
router.get('/delivery-boy-commission', getCommissionRules);
router.post('/delivery-boy-commission', createCommissionRule);
router.post('/delivery-boy-commission/calculate', calculateCommission);
router.get('/delivery-boy-commission/:id', getCommissionRuleById);
router.put('/delivery-boy-commission/:id', updateCommissionRule);
router.delete('/delivery-boy-commission/:id', deleteCommissionRule);
router.patch('/delivery-boy-commission/:id/status', toggleCommissionRuleStatus);

// Delivery Emergency Help Management
router.get('/delivery-emergency-help', getEmergencyHelp);
router.post('/delivery-emergency-help', createOrUpdateEmergencyHelp);
router.patch('/delivery-emergency-help/status', toggleEmergencyHelpStatus);

// Delivery Support Tickets Management
router.get('/delivery-support-tickets', getAllTickets);
router.get('/delivery-support-tickets/stats', getTicketStats);
router.get('/delivery-support-tickets/:id', getTicketByIdAdmin);
router.put('/delivery-support-tickets/:id', updateTicket);

// Restaurant Commission Management
router.get('/restaurant-commission', getRestaurantCommissions);
router.get('/restaurant-commission/approved-restaurants', getApprovedRestaurants);
router.get('/restaurant-commission/restaurant/:restaurantId', getCommissionByRestaurantId);
router.post('/restaurant-commission', createRestaurantCommission);
router.post('/restaurant-commission/calculate', calculateRestaurantCommission);
router.get('/restaurant-commission/:id', getRestaurantCommissionById);
router.put('/restaurant-commission/:id', updateRestaurantCommission);
router.delete('/restaurant-commission/:id', deleteRestaurantCommission);
router.patch('/restaurant-commission/:id/status', toggleRestaurantCommissionStatus);

// Restaurant Complaint Management
router.get('/restaurant-complaints', getAllComplaints);
router.get('/restaurant-complaints/:id', getComplaintDetails);
router.put('/restaurant-complaints/:id/status', updateComplaintStatus);
router.put('/restaurant-complaints/:id/notes', updateInternalNotes);

// Food Approval Management
router.get('/food-approvals', getPendingFoodApprovals);
router.post('/food-approvals/:id/approve', approveFoodItem);
router.post('/food-approvals/:id/reject', rejectFoodItem);
router.get('/restaurants/:restaurantId/menu/categories', getRestaurantMenuCategoriesForAdmin);
router.get('/restaurants/:restaurantId/menu', getRestaurantMenuForAdmin);
router.post('/restaurants/:restaurantId/menu/items', addRestaurantMenuItemByAdmin);
router.put('/restaurants/:restaurantId/menu/items/:itemId', updateRestaurantMenuItemByAdmin);
router.delete('/restaurants/:restaurantId/menu/items/:itemId', deleteRestaurantMenuItemByAdmin);

// Grocery Approval Management (Order Approvals)
router.get('/grocery-approvals', getPendingGroceryApprovals);
router.post('/grocery-approvals/:id/approve', approveGroceryItem);
router.post('/grocery-approvals/:id/reject', rejectGroceryItem);
router.patch('/grocery-addons/:restaurantId/:addonId/categories', updateGroceryAddonCategories);

// Grocery Product Approval Management
router.get('/grocery/products/pending', getPendingGroceryProducts);
router.get('/grocery/products/:id', getPendingGroceryProductById);
router.patch('/grocery/products/:id/approve', approveGroceryProduct);
router.patch('/grocery/products/:id/reject', rejectGroceryProduct);
router.post('/grocery/products/bulk-approve', bulkApproveGroceryProducts);

// Grocery Category/Subcategory Request Approval Management
router.get('/grocery/category-requests/pending', getPendingCategoryRequests);
router.patch('/grocery/category-requests/:id/approve', approveCategoryRequest);
router.patch('/grocery/category-requests/:id/reject', rejectCategoryRequest);
router.get('/grocery/subcategory-requests/pending', getPendingSubcategoryRequests);
router.patch('/grocery/subcategory-requests/:id/approve', approveSubcategoryRequest);
router.patch('/grocery/subcategory-requests/:id/reject', rejectSubcategoryRequest);

// Offers Management
router.get('/offers', getAllOffers);
router.post('/offers', createOffer);
router.put('/offers/:id', updateOffer);

// Zone Management
router.use('/zones', zoneRoutes);

// About Page Management
router.get('/about', getAbout);
router.put('/about', updateAbout);

// Terms and Condition Management
router.get('/terms', getTerms);
router.put('/terms', updateTerms);

// Privacy Policy Management
router.get('/privacy', getPrivacy);
router.put('/privacy', updatePrivacy);

// Refund Policy Management
router.get('/refund', getRefund);
router.put('/refund', updateRefund);

// Shipping Policy Management
router.get('/shipping', getShipping);
router.put('/shipping', updateShipping);

// Cancellation Policy Management
router.get('/cancellation', getCancellation);
router.put('/cancellation', updateCancellation);

// Feedback Management
router.get('/feedback', getAllFeedbacks);
router.get('/feedback/:id', getFeedbackById);
router.put('/feedback/:id/status', updateFeedbackStatus);
router.put('/feedback/:id/reply', replyToFeedback);
router.delete('/feedback/:id', deleteFeedback);

// Feedback Experience Management
router.post('/feedback-experience', createFeedbackExperience);
router.get('/feedback-experience', getFeedbackExperiences);
router.get('/feedback-experience/:id', getFeedbackExperienceById);
router.delete('/feedback-experience/:id', deleteFeedbackExperience);

// Safety Emergency Management
router.get('/safety-emergency', getAllSafetyEmergencies);
router.get('/safety-emergency/:id', getSafetyEmergencyById);
router.put('/safety-emergency/:id/status', updateSafetyEmergencyStatus);
router.put('/safety-emergency/:id/priority', updateSafetyEmergencyPriority);
router.put('/safety-emergency/:id/respond', respondToSafetyEmergency);
router.delete('/safety-emergency/:id', deleteSafetyEmergency);

// Order Management
router.get('/orders', getOrders);
router.patch('/orders/:id/accept', acceptOrderFromAdmin);
router.patch('/orders/:id/reject-direct', rejectOrderFromAdmin);
router.patch('/orders/:id/deliver', deliverOrderFromAdmin);
router.post('/orders/:id/approve', approveOrderRequest);
router.post('/orders/:id/reject', rejectOrderRequest);
router.delete('/orders/:id', deleteOrderPermanently);
router.post('/orders/assign', validateOrderAssignmentPayload, assignOrder);
router.post('/orders/:id/resend-rider-notification', resendRiderNotification);
router.get('/orders/:id/rider-assignment', getRiderAssignmentDetails);
router.get('/orders/searching-deliveryman', getSearchingDeliverymanOrders);
router.get('/orders/ongoing', getOngoingOrders);
router.get('/orders/transaction-report', getTransactionReport);
router.get('/orders/restaurant-report', getRestaurantReport);

// Order Refund - MUST be before /orders/:id to avoid route conflicts
// Using explicit pattern /orders/refund/:orderId
console.log('🔧 [ROUTE REGISTRATION] Registering POST /orders/refund/:orderId route...');
router.post('/orders/refund/:orderId', async (req, res, next) => {
  console.log('🎯🎯🎯 REFUND ROUTE HIT! 🎯🎯🎯', {
    method: req.method,
    url: req.url,
    originalUrl: req.originalUrl,
    path: req.path,
    baseUrl: req.baseUrl,
    params: req.params,
    orderId: req.params.orderId
  });
  
  // Call processRefund - it's already wrapped with asyncHandler
  return processRefund(req, res, next);
});
console.log('✅ [ROUTE REGISTRATION] POST /orders/refund/:orderId route registered');

// Refund Requests - MUST be registered before any catch-all routes
// Register POST route FIRST (more specific) before GET route
console.log('🔧 [ROUTE REGISTRATION] Registering /refund-requests routes...');
console.log('🔧 [ROUTE REGISTRATION] Route pattern: POST /refund-requests/:orderId/process');
console.log('🔧 [ROUTE REGISTRATION] Full path will be: /api/admin/refund-requests/:orderId/process');

// Register the refund route handler directly
router.post('/refund-requests/:orderId/process', async (req, res, next) => {
  console.log('🎯🎯🎯 REFUND-REQUESTS ROUTE HIT! 🎯🎯🎯', {
    method: req.method,
    url: req.url,
    originalUrl: req.originalUrl,
    path: req.path,
    baseUrl: req.baseUrl,
    params: req.params,
    orderId: req.params.orderId,
    orderIdType: typeof req.params.orderId,
    orderIdLength: req.params.orderId?.length,
    route: req.route?.path,
    timestamp: new Date().toISOString()
  });
  
  // Ensure orderId is passed correctly
  if (!req.params.orderId) {
    console.error('❌ [ROUTE] orderId parameter is missing!');
    return res.status(400).json({
      success: false,
      message: 'Order ID is required'
    });
  }
  
  // Call processRefund - it's already wrapped with asyncHandler
  return processRefund(req, res, next);
});

router.get('/refund-requests', getRefundRequests);

console.log('✅ [ROUTE REGISTRATION] POST /refund-requests/:orderId/process route registered');
console.log('✅ [ROUTE REGISTRATION] GET /refund-requests route registered');
console.log('✅ [ROUTE REGISTRATION] Full path: /api/admin/refund-requests/:orderId/process');

// Review Management
router.get('/reviews', getAllReviews);
router.get('/reviews/:orderId', getReviewByOrderId);
router.get('/reviews/restaurant/:restaurantId', getReviewsByRestaurant);

// Get order by ID (must be last to avoid matching other routes)
router.get('/orders/:id', getOrderById);

// Business Settings Management
router.get('/business-settings', getBusinessSettings);
router.put('/business-settings', uploadMiddleware.fields([
  { name: 'logo', maxCount: 1 },
  { name: 'favicon', maxCount: 1 }
]), updateBusinessSettings);

// Settlement Routes
router.get('/settlements/order/:orderId', getOrderSettlementDetails);
router.get('/settlements/restaurants', getRestaurantSettlements);
router.get('/settlements/delivery', getDeliverySettlements);
router.get('/settlements/restaurants/:restaurantId/report', getRestaurantSettlementReport);
router.get('/settlements/delivery/:deliveryId/report', getDeliverySettlementReport);
router.post('/settlements/mark-processed', markSettlementsProcessed);
router.get('/settlements/admin-wallet', getAdminWalletSummary);
router.get('/settlements/statistics', getSettlementStatistics);

// Audit Log Routes
router.get('/audit-logs', getAuditLogs);
router.get('/audit-logs/:id', getAuditLogById);
router.get('/audit-logs/entity/:entityType/:entityId', getEntityAuditLogs);
router.get('/audit-logs/commission-changes', getCommissionChangeLogs);

// Withdrawal Request Routes (Admin)
router.get('/withdrawal/requests', getAllWithdrawalRequests);
router.post('/withdrawal/:id/approve', approveWithdrawalRequest);
router.post('/withdrawal/:id/reject', rejectWithdrawalRequest);
// Grocery withdrawal routes (separate admin route for store withdraws)
router.get('/grocery-withdrawal/requests', (req, res, next) => {
  req.query = { ...req.query, platform: 'mogrocery' };
  return getAllWithdrawalRequests(req, res, next);
});
router.post('/grocery-withdrawal/:id/approve', approveWithdrawalRequest);
router.post('/grocery-withdrawal/:id/reject', rejectWithdrawalRequest);

export default router;
