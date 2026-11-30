import Order from '../models/Order.js';
import { notifyRestaurantOrderUpdate } from './restaurantNotificationService.js';
import { calculateCancellationRefund } from './cancellationRefundService.js';
import { restoreGroceryStockForOrder } from './groceryStockService.js';

/**
 * Automatically reject orders that haven't been accepted within the accept time limit
 * This runs as a cron job to check all pending/confirmed orders
 * Accept time limit: 240 seconds (4 minutes)
 * @returns {Promise<{processed: number, message: string}>}
 */
export async function processAutoRejectOrders() {
  try {
    const ACCEPT_TIME_LIMIT_SECONDS = 240; // 4 minutes
    const ACCEPT_TIME_LIMIT_MS = ACCEPT_TIME_LIMIT_SECONDS * 1000;

    // Find all orders with status 'pending' or 'confirmed' that haven't been accepted yet
    // These are orders waiting for restaurant to accept.
    // Exclude online orders still awaiting payment — the accept timer must not run
    // while the customer is still on the Razorpay checkout page. Such orders only
    // become eligible once payment is completed and the order is confirmed.
    const validPendingOrders = await Order.find({
      status: { $in: ['pending', 'confirmed'] },
      'adminApproval.status': { $ne: 'approved' },
      $nor: [
        { 'payment.method': { $in: ['razorpay', 'upi', 'card'] }, 'payment.status': { $ne: 'completed' } }
      ]
    }).lean();

    if (validPendingOrders.length === 0) {
      return { processed: 0, message: 'No pending orders to check' };
    }

    const now = new Date();
    let processedCount = 0;
    const rejectedOrders = [];

    for (const order of validPendingOrders) {
      // Anchor the accept window to when the order actually became live for the
      // restaurant (payment confirmed), not when the pending row was inserted.
      // Falls back to createdAt for COD orders that are confirmed on creation.
      const acceptClockStart = new Date(
        order?.tracking?.confirmed?.timestamp || order.createdAt
      );
      const elapsedMs = now - acceptClockStart;

      // Check if accept time has expired
      if (elapsedMs >= ACCEPT_TIME_LIMIT_MS) {
        try {
          // Double-check order hasn't been accepted or cancelled by another process
          const currentOrder = await Order.findById(order._id);
          if (!currentOrder) {
            continue; // Order was deleted
          }

          // Only reject if still in pending/confirmed status
          if (!['pending', 'confirmed'].includes(currentOrder.status)) {
            continue; // Order was already accepted/rejected
          }

          // Admin-approved orders should not be auto-rejected.
          if (currentOrder.adminApproval?.status === 'approved') {
            continue;
          }

          // Update order status to cancelled
          currentOrder.status = 'cancelled';
          currentOrder.cancellationReason = 'Order not accepted within time limit. Restaurant did not respond in time.';
          currentOrder.cancelledBy = 'restaurant';
          currentOrder.cancelledAt = now;

          await currentOrder.save();
          await restoreGroceryStockForOrder(currentOrder);

          rejectedOrders.push({
            orderId: currentOrder.orderId,
            elapsedSeconds: Math.floor(elapsedMs / 1000)
          });
          processedCount++;

          console.log(`✅ Order ${currentOrder.orderId} automatically rejected (elapsed: ${Math.floor(elapsedMs / 1000)}s >= ${ACCEPT_TIME_LIMIT_SECONDS}s)`);

          // Calculate refund amount but don't process automatically
          // Admin will process refund manually via refund button
          const paymentMethod = String(currentOrder?.payment?.method || '').toLowerCase().trim();
          const paymentStatus = String(currentOrder?.payment?.status || '').toLowerCase().trim();
          const isPaidOnline =
            ['razorpay', 'upi', 'card'].includes(paymentMethod) && paymentStatus === 'completed';
          const isPaidWallet =
            paymentMethod === 'wallet' && paymentStatus === 'completed';

          if (isPaidOnline || isPaidWallet) {
            try {
              await calculateCancellationRefund(
                currentOrder._id,
                'Order not accepted within time limit. Restaurant did not respond in time.'
              );
              console.log(`✅ Cancellation refund calculated for order ${currentOrder.orderId} - awaiting admin approval`);
            } catch (refundError) {
              console.error(`❌ Error calculating cancellation refund for order ${currentOrder.orderId}:`, refundError);
              // Don't fail order cancellation if refund calculation fails
            }
          } else {
            console.log(`ℹ️ Skipping refund calculation for order ${currentOrder.orderId} (payment method: ${paymentMethod || 'unknown'}, status: ${paymentStatus || 'unknown'})`);
          }

          // Notify about status update
          try {
            await notifyRestaurantOrderUpdate(currentOrder._id.toString(), 'cancelled');
          } catch (notifError) {
            console.error(`❌ Error sending notification for order ${currentOrder.orderId}:`, notifError);
          }
        } catch (updateError) {
          console.error(`❌ Error auto-rejecting order ${order.orderId}:`, updateError);
        }
      }
    }

    return {
      processed: processedCount,
      message: processedCount > 0
        ? `Auto-rejected ${processedCount} order(s) that were not accepted within ${ACCEPT_TIME_LIMIT_SECONDS} seconds`
        : 'No orders to auto-reject'
    };
  } catch (error) {
    console.error('❌ Error processing auto-reject orders:', error);
    return { processed: 0, message: `Error: ${error.message}` };
  }
}
