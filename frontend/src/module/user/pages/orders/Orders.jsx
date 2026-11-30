import { useState, useEffect } from "react"
import { Link, useNavigate } from "react-router-dom"
import { ArrowLeft, Search, MoreVertical, ChevronRight, Star, RotateCcw, AlertCircle, Loader2, Clock } from "lucide-react"
import { orderAPI, api, API_ENDPOINTS } from "@/lib/api"
import { toast } from "sonner"
import { getCompanyNameAsync } from "@/lib/utils/businessSettings"

const isMoGroceryOrder = (rawOrder = null) => {
  const restaurantPlatform = String(rawOrder?.restaurantId?.platform || rawOrder?.platform || "").toLowerCase()
  const restaurantLabel = String(
    rawOrder?.restaurantName ||
    rawOrder?.restaurant ||
    rawOrder?.storeName ||
    rawOrder?.groceryStoreName ||
    rawOrder?.restaurantId?.name ||
    ""
  ).toLowerCase()
  const orderNote = String(rawOrder?.note || "").toLowerCase()

  return (
    restaurantPlatform === "mogrocery" ||
    restaurantLabel === "mogrocery" ||
    orderNote.includes("[mogrocery]")
  )
}

const resolveOrderDisplayName = (rawOrder = null, isGrocery = false) => {
  const nameCandidates = [
    rawOrder?.restaurantId?.name,
    rawOrder?.restaurantName,
    rawOrder?.storeName,
    rawOrder?.groceryStoreName,
    rawOrder?.restaurant,
  ]

  for (const candidate of nameCandidates) {
    const value = String(candidate || "").trim()
    if (!value) continue
    if (value.toLowerCase() === "mogrocery") continue
    return value
  }

  return isGrocery ? "Store" : "Restaurant"
}

const getOrderTargetPath = (orderLike = {}) => {
  const vendorId = orderLike?.restaurantId || orderLike?.storeId || ""
  if (orderLike?.isGroceryOrder) {
    return `/grocery${vendorId ? `?storeId=${encodeURIComponent(String(vendorId))}` : ""}`
  }
  return vendorId ? `/user/restaurants/${vendorId}` : null
}

export default function Orders() {
  const ORDERS_PER_PAGE = 8
  const navigate = useNavigate()
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState("")
  const [currentPage, setCurrentPage] = useState(1)
  const [ratingModal, setRatingModal] = useState({ open: false, order: null })
  const [ratingTarget, setRatingTarget] = useState("delivery")
  const [activeMenuOrderId, setActiveMenuOrderId] = useState(null)
  const [selectedRating, setSelectedRating] = useState(null)
  const [feedbackText, setFeedbackText] = useState("")
  const [submittingRating, setSubmittingRating] = useState(false)
  const [countdowns, setCountdowns] = useState({})
  // Track orders that have shown rating popup - persist in localStorage
  const [shownRatingForOrders, setShownRatingForOrders] = useState(() => {
    try {
      const stored = localStorage.getItem('shownRatingForOrders')
      return stored ? new Set(JSON.parse(stored)) : new Set()
    } catch {
      return new Set()
    }
  })

  // Save to localStorage whenever shownRatingForOrders changes
  useEffect(() => {
    try {
      localStorage.setItem('shownRatingForOrders', JSON.stringify(Array.from(shownRatingForOrders)))
    } catch (error) {
      console.error('Error saving shownRatingForOrders to localStorage:', error)
    }
  }, [shownRatingForOrders])

  // Calculate countdown for an order
  const calculateCountdown = (order) => {
    if (!order || order.status === 'delivered' || order.status === 'cancelled' || order.status === 'restaurant_cancelled') {
      return null
    }

    const createdAt = new Date(order.createdAt)
    const now = new Date()
    const elapsedMinutes = Math.floor((now - createdAt) / (1000 * 60))

    // Total ETA should include preparation + delivery time.
    const prepMinutes = Math.max(0, Number(order.preparationTime || 0))
    const deliveryMinutes = Math.max(0, Number(order.estimatedDeliveryTime || 0))
    const etaMaxMinutes = Math.max(0, Number(order.eta?.max || 0))
    const maxETA = Math.max(etaMaxMinutes, prepMinutes + deliveryMinutes, deliveryMinutes, 30)
    const remainingMinutes = Math.max(0, maxETA - elapsedMinutes)

    return remainingMinutes > 0 ? remainingMinutes : null
  }

  // Update countdowns for all active orders
  useEffect(() => {
    const updateCountdowns = () => {
      const newCountdowns = {}
      orders.forEach(order => {
        const remaining = calculateCountdown(order)
        if (remaining !== null) {
          newCountdowns[order.id] = remaining
        }
      })
      setCountdowns(newCountdowns)
    }

    updateCountdowns()
    const interval = setInterval(updateCountdowns, 10000) // Update every 10 seconds for better UX

    return () => clearInterval(interval)
  }, [orders])

  // Get order status text
  const getOrderStatus = (order) => {
    const status = order.status
    if (status === 'delivered' || status === 'completed') return 'delivered'
    if (status === 'out_for_delivery' || status === 'outForDelivery') return 'outForDelivery'
    if (status === 'ready') return 'preparing'
    if (status === 'preparing') return 'preparing'
    if (status === 'confirmed') return 'confirmed'
    return status || 'confirmed'
  }

  // Auto-show rating popup when order is delivered (only once per order)
  useEffect(() => {
    if (orders.length === 0 || ratingModal.open) {
      return
    }

    console.log('🔍 Checking for delivered orders to show rating popup...', {
      totalOrders: orders.length,
      shownRatingForOrders: Array.from(shownRatingForOrders)
    })

    // Find delivered orders that haven't been rated and haven't shown popup yet
    const deliveredOrders = orders.filter(order => {
      // Check originalStatus first (from backend), then fallback to transformed status
      const originalStatus = order.originalStatus || order.status || ''
      const transformedStatus = order.status || ''

      // Check if order is delivered - check both original and transformed status
      const isDelivered =
        originalStatus === 'delivered' ||
        originalStatus === 'completed' ||
        originalStatus.toLowerCase() === 'delivered' ||
        originalStatus.toLowerCase() === 'completed' ||
        transformedStatus === 'delivered' ||
        transformedStatus === 'completed' ||
        transformedStatus.toLowerCase() === 'delivered' ||
        transformedStatus.toLowerCase() === 'completed'

      // Check if order has rating - check multiple places where rating might be stored
      const hasRating =
        (order.rating !== null && order.rating !== undefined && order.rating !== '') ||
        (order.review?.rating !== null && order.review?.rating !== undefined) ||
        (order.review !== null && order.review !== undefined)

      const orderId = order.id || order._id || order.mongoId
      const hasShownPopup = shownRatingForOrders.has(orderId)

      // Also check if order has deliveredAt timestamp (indicates it was delivered)
      const hasDeliveredAt = order.deliveredAt !== null && order.deliveredAt !== undefined

      const shouldShow = (isDelivered || hasDeliveredAt) && !hasRating && !hasShownPopup

      console.log(`📦 Order ${orderId}:`, {
        originalStatus,
        transformedStatus,
        isDelivered,
        hasDeliveredAt,
        hasRating,
        rating: order.rating,
        review: order.review,
        hasShownPopup,
        shouldShow
      })

      return shouldShow
    })

    console.log('✅ Found delivered orders needing rating:', deliveredOrders.length)

    // Show popup for the first delivered order that needs rating
    if (deliveredOrders.length > 0) {
      const orderToRate = deliveredOrders[0]
      const orderId = orderToRate.id || orderToRate._id || orderToRate.mongoId

      console.log('🎯 Showing rating popup for order:', {
        orderId,
        restaurant: orderToRate.restaurant,
        status: orderToRate.status
      })

      // Mark as shown to prevent multiple popups (before showing to prevent race conditions)
      setShownRatingForOrders(prev => new Set([...prev, orderId]))

      // Small delay to ensure smooth UX
      setTimeout(() => {
        console.log('✨ Opening rating modal for order:', {
          orderId: orderId,
          restaurant: orderToRate.restaurant,
          status: orderToRate.status,
          originalStatus: orderToRate.originalStatus
        })
        setRatingModal({ open: true, order: orderToRate })
        setSelectedRating(null)
        setFeedbackText("")
      }, 800) // Show after 0.8 seconds
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, shownRatingForOrders, ratingModal.open])

  // Fetch orders from backend API
  useEffect(() => {
    const fetchOrders = async () => {
      try {
        setLoading(true)

        const response = await orderAPI.getOrders({
          limit: 100, // Get all orders
          page: 1
        })

        // Check multiple possible response structures
        let ordersData = []

        if (response?.data?.success && response?.data?.data?.orders) {
          ordersData = response.data.data.orders || []
        } else if (response?.data?.orders) {
          ordersData = response.data.orders || []
        } else if (response?.data?.data && Array.isArray(response.data.data)) {
          ordersData = response.data.data || []
        } else {
          setOrders([])
          return
        }

        if (ordersData.length > 0) {
          console.log('📦 Raw orders from API:', ordersData.slice(0, 3).map(o => ({
            id: o.orderId || o._id,
            status: o.status,
            rating: o.rating || o.review?.rating,
            deliveredAt: o.deliveredAt,
            restaurant: o.restaurantId?.name || o.restaurantName
          })))

          // Transform API orders to match UI structure
          const transformedOrders = ordersData.map(order => {
            const createdAt = order.createdAt ? new Date(order.createdAt) : new Date()
            const groceryOrder = isMoGroceryOrder(order)

            // Check if cancelled by restaurant or user
            const isCancelled = order.status === 'cancelled'
            const cancellationReason = order.cancellationReason || ''
            // Check cancelledBy field first, then fallback to cancellation reason pattern
            const isRestaurantCancelled = isCancelled && (
              order.cancelledBy === 'restaurant' ||
              /rejected by restaurant|restaurant rejected|restaurant cancelled|restaurant is too busy|item not available|outside delivery area|kitchen closing|technical issue|order not accepted within time limit|restaurant did not respond/i.test(cancellationReason)
            )
            const isUserCancelled = isCancelled && order.cancelledBy === 'user'

            // Get original status from backend before transformation
            const originalStatus = order.status

            return {
              id: order.orderId || order._id?.toString() || `ORD-${order._id}`,
              mongoId: order._id,
              orderId: order.orderId || order._id?.toString(), // Keep orderId for display
              status: isRestaurantCancelled ? 'restaurant_cancelled' : getOrderStatus(order),
              originalStatus: originalStatus, // Keep original status for reference
              createdAt: createdAt.toISOString(),
              address: order.address || {},
              items: (order.items || []).map(item => ({
                itemId: item.itemId || item._id || item.id,
                name: item.name || item.foodName || 'Item',
                quantity: item.quantity || 1,
                price: item.price || 0,
                image: item.image || null,
                description: item.description || null,
                isVeg: item.isVeg !== undefined ? item.isVeg : (item.category === 'veg' || item.type === 'veg'),
                _id: item._id || item.id,
                id: item.id || item._id
              })),
              rejectedItems: (order.rejectedItems || []).map(item => ({
                itemId: item.itemId || item._id || item.id,
                name: item.name || 'Item',
                quantity: item.quantity || 1,
                price: item.price || 0,
                rejectionReason: item.rejectionReason || '',
                _id: item._id || item.id,
                id: item.id || item._id
              })),
              total: order.pricing?.total || order.total || 0,
              subtotal: order.pricing?.subtotal || 0,
              deliveryFee: order.pricing?.deliveryFee || 0,
              tax: order.pricing?.tax || 0,
              pricing: order.pricing || {}, // Keep full pricing object for discounts, coupons
              payment: order.payment || {},
              paymentMethod: order.payment?.method || order.paymentMethod,
              isGroceryOrder: groceryOrder,
              platform: order.restaurantId?.platform || order.platform || null,
              restaurant: resolveOrderDisplayName(order, groceryOrder),
              restaurantId: order.restaurantId?._id || order.restaurantId,
              restaurantImage: order.restaurantId?.profileImage?.url || order.restaurantId?.profileImage || null,
              restaurantLocation: order.restaurantId?.location?.area || order.restaurantId?.location?.city || order.address?.city || '',
              rating: order.rating || order.review?.rating || null, // Check both rating and review.rating
              review: order.review || null,
              tracking: order.tracking || {},
              cancellationReason: cancellationReason,
              isRestaurantCancelled: isRestaurantCancelled,
              isUserCancelled: isUserCancelled,
              cancelledBy: order.cancelledBy,
              eta: (() => {
                const prepMinutes = Math.max(0, Number(order.preparationTime || 0))
                const deliveryMinutes = Math.max(0, Number(order.estimatedDeliveryTime || 0))
                const fallbackTotal = prepMinutes + deliveryMinutes
                return order.eta || { min: fallbackTotal || 30, max: fallbackTotal || 30 }
              })(),
              estimatedDeliveryTime: Number(order.estimatedDeliveryTime || 0),
              preparationTime: Number(order.preparationTime || 0),
              deliveredAt: order.deliveredAt || null,
              deliveryPartnerName: order.deliveryPartnerId?.name || order.deliveryPartnerName || null,
              deliveryPartnerId: order.deliveryPartnerId?._id || order.deliveryPartnerId || null,
              deliveryPartnerPhone: order.deliveryPartnerId?.phone || order.deliveryPartnerPhone || null,
              note: order.note || null
            }
          })

          // Sort by date (newest first)
          transformedOrders.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))

          console.log('✅ Orders fetched and transformed:', {
            total: transformedOrders.length,
            delivered: transformedOrders.filter(o => o.status === 'delivered' || o.originalStatus === 'delivered').length,
            withRating: transformedOrders.filter(o => o.rating).length,
            sample: transformedOrders.slice(0, 2).map(o => ({
              id: o.id,
              status: o.status,
              originalStatus: o.originalStatus,
              rating: o.rating,
              deliveredAt: o.deliveredAt
            }))
          })

          setOrders(transformedOrders)
        } else {
          console.log('⚠️ No orders data in response')
          setOrders([])
        }
      } catch (error) {
        console.error('Error fetching user orders:', error)
        let errorMessage = 'Failed to load orders'
        if (error?.response?.status === 401) {
          errorMessage = 'Please login to view your orders'
        } else if (error?.response?.data?.message) {
          errorMessage = error.response.data.message
        }
        toast.error(errorMessage)
        setOrders([])
      } finally {
        setLoading(false)
      }
    }

    fetchOrders()

    // Poll for order updates every 20 seconds to detect delivered orders
    // This ensures rating popup shows quickly when order is delivered
    const pollInterval = setInterval(() => {
      fetchOrders()
    }, 20000) // Poll every 20 seconds

    return () => clearInterval(pollInterval)
  }, [])

  // Format date helper
  const formatDate = (dateString) => {
    const date = new Date(dateString)
    const day = date.getDate().toString().padStart(2, '0')
    const month = date.toLocaleDateString('en-US', { month: 'short' })
    const hours = date.getHours()
    const minutes = date.getMinutes().toString().padStart(2, '0')
    const ampm = hours >= 12 ? 'PM' : 'AM'
    const displayHours = hours % 12 || 12

    return `${day} ${month}, ${displayHours}:${minutes}${ampm}`
  }

  // Filter orders based on search query
  const filteredOrders = orders.filter(order => {
    if (!searchQuery.trim()) return true

    const query = searchQuery.toLowerCase()
    const restaurantMatch = order.restaurant?.toLowerCase().includes(query)
    const itemsMatch = order.items.some(item =>
      (item.name || item.foodName || '').toLowerCase().includes(query)
    )

    return restaurantMatch || itemsMatch
  })

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ORDERS_PER_PAGE))
  const currentPageSafe = Math.min(currentPage, totalPages)
  const startIndex = (currentPageSafe - 1) * ORDERS_PER_PAGE
  const paginatedOrders = filteredOrders.slice(startIndex, startIndex + ORDERS_PER_PAGE)

  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery])

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages)
    }
  }, [currentPage, totalPages])

  // Handle reorder
  const handleReorder = (order) => {
    const targetPath = getOrderTargetPath(order)
    if (targetPath) {
      navigate(targetPath)
    } else {
      toast.info('Restaurant information not available')
    }
  }

  // Three-dots menu handlers
  const toggleMenuForOrder = (orderId) => {
    setActiveMenuOrderId((current) => (current === orderId ? null : orderId))
  }

  const handleShareRestaurant = async (order) => {
    const companyName = await getCompanyNameAsync()
    const location =
      order.restaurantLocation ||
      `${order.address?.city || ""}, ${order.address?.state || ""}`.trim()
    const entityLabel = order.isGroceryOrder ? "store" : "restaurant"

    const shareText = `Check out ${order.restaurant} on ${companyName}.
Location: ${location || "Location not available"}
Order again from this ${entityLabel} in the ${companyName} app.`

    try {
      if (navigator.share) {
        await navigator.share({
          title: order.restaurant,
          text: shareText,
        })
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareText)
        toast.success("Restaurant details copied to clipboard")
      } else {
        toast.info("Sharing is not supported on this device")
      }
    } catch (error) {
      if (error?.name !== "AbortError") {
        console.error("Error sharing restaurant:", error)
        toast.error("Failed to share restaurant")
      }
    } finally {
      setActiveMenuOrderId(null)
    }
  }

  const handleViewOrderDetails = (order) => {
    setActiveMenuOrderId(null)
    navigate(`/user/orders/${order.id}/details`)
  }

  // Open rating modal for an order
  const handleOpenRating = (order, target = "delivery") => {
    setRatingModal({ open: true, order })
    setRatingTarget(target)
    setSelectedRating(order.rating || null)
    setFeedbackText("")
  }

  const handleCloseRating = () => {
    setRatingModal({ open: false, order: null })
    setRatingTarget("delivery")
    setSelectedRating(null)
    setFeedbackText("")
  }

  // Submit rating & feedback to backend
  const handleSubmitRating = async () => {
    if (!ratingModal.order || selectedRating === null) {
      toast.error("Please select a rating first")
      return
    }

    try {
      setSubmittingRating(true)

      const order = ratingModal.order

      await api.post(API_ENDPOINTS.ADMIN.FEEDBACK_EXPERIENCE_CREATE, {
        rating: selectedRating,
        module: ratingTarget === "delivery" ? "delivery" : "user",
        restaurantId: order.restaurantId || null,
        metadata: {
          orderId: order.id,
          orderMongoId: order.mongoId,
          orderTotal: order.total,
          restaurantName: order.restaurant,
          ratingTarget,
          deliveryPartnerId: order.deliveryPartnerId || null,
          deliveryPartnerName: order.deliveryPartnerName || null,
          deliveryPartnerPhone: order.deliveryPartnerPhone || null,
          comment: feedbackText || undefined,
        },
      })

      // Update local state so UI shows "You rated"
      setOrders(prev =>
        prev.map(o =>
          o.id === order.id ? {
            ...o,
            rating: selectedRating,
            review: { rating: selectedRating, comment: feedbackText || undefined }
          } : o
        )
      )

      toast.success("Thanks for rating your order! 🎉")

      // Mark this order as rated so popup doesn't show again (before closing modal)
      const orderId = order.id || order._id || order.mongoId
      setShownRatingForOrders(prev => new Set([...prev, orderId]))

      handleCloseRating()
    } catch (error) {
      console.error("Error submitting order rating:", error)
      toast.error(
        error?.response?.data?.message ||
        "Failed to submit rating. Please try again."
      )
    } finally {
      setSubmittingRating(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 pb-10 dark:bg-[#0b0b0b] dark:text-gray-100">
        <div className="bg-white p-4 flex items-center shadow-sm sticky top-0 z-10 dark:bg-[#111827] dark:border-b dark:border-white/10">
          <Link to="/user">
            <ArrowLeft className="w-6 h-6 text-gray-700 cursor-pointer dark:text-gray-200" />
          </Link>
          <h1 className="ml-4 text-xl font-semibold text-gray-800 dark:text-gray-100">Your Orders</h1>
        </div>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 text-red-500 animate-spin" />
        </div>
      </div>
    )
  }

  if (orders.length === 0) {
    return (
      <div className="min-h-screen bg-gray-50 pb-10 dark:bg-[#0b0b0b] dark:text-gray-100">
        <div className="bg-white p-4 flex items-center shadow-sm sticky top-0 z-10 dark:bg-[#111827] dark:border-b dark:border-white/10">
          <Link to="/user">
            <ArrowLeft className="w-6 h-6 text-gray-700 cursor-pointer dark:text-gray-200" />
          </Link>
          <h1 className="ml-4 text-xl font-semibold text-gray-800 dark:text-gray-100">Your Orders</h1>
        </div>
        <div className="px-4 py-8 text-center">
          <p className="text-gray-600 dark:text-gray-400">You haven't placed any orders yet</p>
          <Link to="/user">
            <button className="mt-4 text-red-500 font-medium">Start Ordering</button>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 pb-10 font-sans dark:bg-[#0b0b0b] dark:text-gray-100">
      <div className="max-w-[1100px] mx-auto">
        {/* Header */}
        <div className="bg-white p-4 flex items-center shadow-sm sticky top-0 z-10 md:pt-20 lg:pt-24 md:pb-6 lg:pb-8 dark:bg-[#111827] dark:border-b dark:border-white/10">
          <Link to="/user">
            <ArrowLeft className="w-6 h-6 text-gray-700 cursor-pointer dark:text-gray-200" />
          </Link>
          <h1 className="ml-4 text-xl font-semibold text-gray-800 dark:text-gray-100">Your Orders</h1>
        </div>

        {/* Search Bar */}
        <div className="p-4 bg-white mt-1 dark:bg-[#111827]">
          <div className="flex items-center bg-white border border-gray-200 rounded-lg px-3 py-2 shadow-sm dark:bg-[#0f172a] dark:border-white/10">
            <Search className="w-5 h-5 text-red-500" />
            <input
              type="text"
              placeholder="Search by restaurant or dish"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="flex-1 ml-3 outline-none text-gray-600 placeholder-gray-400 dark:text-gray-200 dark:placeholder:text-gray-500 dark:bg-transparent"
            />
          </div>
        </div>

        {/* Orders List */}
        <div className="px-4 py-2 space-y-4">
          {filteredOrders.length === 0 ? (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-8 text-center dark:bg-[#151a23] dark:border-white/10">
              <p className="text-gray-600 dark:text-gray-400">No orders found matching your search</p>
            </div>
          ) : (
            paginatedOrders.map((order) => {
              // Normalize payment fields from backend variants (e.g. COD/cash_on_delivery/cash)
              const normalizedPaymentMethod = String(
                order.payment?.method || order.paymentMethod || ''
              ).trim().toLowerCase()
              const normalizedPaymentStatus = String(
                order.payment?.status || ''
              ).trim().toLowerCase()
              const isCodPayment =
                normalizedPaymentMethod === 'cash' ||
                normalizedPaymentMethod === 'cod' ||
                normalizedPaymentMethod === 'cash_on_delivery' ||
                normalizedPaymentMethod === 'cash on delivery' ||
                normalizedPaymentMethod.includes('cash') ||
                normalizedPaymentMethod.includes('cod')
              const isWalletPayment = normalizedPaymentMethod === 'wallet'
              const isOnlinePayment =
                normalizedPaymentMethod === 'razorpay' ||
                normalizedPaymentMethod === 'online' ||
                normalizedPaymentMethod === 'upi' ||
                normalizedPaymentMethod === 'card' ||
                normalizedPaymentMethod === 'netbanking' ||
                normalizedPaymentMethod === 'net banking'

              // Payment failed only for online payments (razorpay) that actually failed
              // Don't show payment failed for COD/wallet or cancelled orders
              const isCancelled = order.status === 'cancelled' || order.status === 'restaurant_cancelled'
              const paymentFailed = isOnlinePayment &&
                !isCancelled &&
                (
                  normalizedPaymentStatus === 'failed' ||
                  normalizedPaymentStatus === 'failure' ||
                  normalizedPaymentStatus === 'payment_failed'
                )
              const paymentStatusForDisplay = isCancelled
                ? 'cancelled'
                : isCodPayment
                  ? (
                    ['delivered', 'completed'].includes(String(order.status || '').toLowerCase()) ||
                    ['paid', 'completed', 'success', 'succeeded', 'captured', 'settled'].includes(normalizedPaymentStatus)
                      ? 'completed'
                      : 'pending'
                  )
                  : normalizedPaymentStatus

              const isDelivered = ['delivered', 'completed'].includes(String(order.status || '').toLowerCase())
              const isRestaurantCancelled = order.isRestaurantCancelled || order.status === 'restaurant_cancelled'
              const isUserCancelled = order.isUserCancelled || (isCancelled && order.cancelledBy === 'user')
              // Prefer food image from first item; fallback to restaurant image, then generic food photo
              const firstItemImage = order.items?.[0]?.image
              const restaurantImage = firstItemImage
                || order.restaurantImage
                || "https://images.unsplash.com/photo-1604908176997-125188eb3c52?auto=format&fit=crop&w=200&q=80"
              const location = order.restaurantLocation || `${order.address?.city || ''}, ${order.address?.state || ''}`.trim() || 'Location not available'

              return (
                <div key={order.id} className="relative bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden dark:bg-[#151a23] dark:border-white/10">
                  {/* Card Header: Restaurant Info */}
                  <div className="flex items-start justify-between p-4 pb-2">
                    <div className="flex gap-3">
                      {/* Restaurant Image */}
                      <div className="w-14 h-14 rounded-lg bg-gray-200 overflow-hidden flex-shrink-0 dark:bg-[#0f172a]">
                        <img
                          src={restaurantImage}
                          alt={order.restaurant}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            e.target.src = "https://images.unsplash.com/photo-1555949258-eb67b1ef0ceb?auto=format&fit=crop&w=100&q=80"
                          }}
                        />
                      </div>

                      <div className="flex-1 min-w-0">
                        <h3 className="font-semibold text-gray-800 text-lg leading-tight dark:text-gray-100">{order.restaurant}</h3>
                        <p className="text-xs text-gray-500 mt-0.5 dark:text-gray-400">{location}</p>
                        {order.orderId && (
                          <p className="text-xs text-gray-400 mt-0.5 font-mono dark:text-gray-500">#{order.orderId}</p>
                        )}
                        {order.deliveryPartnerName && (
                          <p className="text-xs text-gray-600 mt-1 dark:text-gray-300">
                            <span className="font-medium">Delivery:</span> {order.deliveryPartnerName}
                            {order.deliveryPartnerPhone && ` • ${order.deliveryPartnerPhone}`}
                          </p>
                        )}
                        {getOrderTargetPath(order) && (
                          <Link to={getOrderTargetPath(order)}>
                            <button className="text-xs text-red-500 font-medium flex items-center mt-1 hover:text-red-600">
                              {order.isGroceryOrder ? "View store" : "View menu"} <span className="ml-0.5">&gt;</span>
                            </button>
                          </Link>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleMenuForOrder(order.id)}
                      className="p-1 rounded-full hover:bg-gray-100 transition-colors dark:hover:bg-white/10"
                    >
                      <MoreVertical className="w-5 h-5 text-gray-400 dark:text-gray-500" />
                    </button>
                  </div>

                  {/* Three-dots dropdown menu */}
                  {activeMenuOrderId === order.id && (
                    <div className="absolute right-3 top-10 z-20 w-40 rounded-xl bg-white shadow-lg border border-gray-100 py-1 text-xs dark:bg-[#111827] dark:border-white/10">
                      <button
                        type="button"
                        onClick={() => handleShareRestaurant(order)}
                        className="w-full text-left px-3 py-2 hover:bg-gray-50 text-gray-800 dark:text-gray-100 dark:hover:bg-white/10"
                      >{order.isGroceryOrder ? "Share store" : "Share restaurant"}</button>
                      <button
                        type="button"
                        onClick={() => handleViewOrderDetails(order)}
                        className="w-full text-left px-3 py-2 hover:bg-gray-50 text-gray-800 dark:text-gray-100 dark:hover:bg-white/10"
                      >
                        Order details
                      </button>
                    </div>
                  )}

                  {/* Separator */}
                  <div className="border-t border-dashed border-gray-200 mx-4 my-1 dark:border-white/10"></div>

                  {/* Items List */}
                  <div className="px-4 py-2 space-y-2">
                    {order.items && order.items.length > 0 ? (
                      order.items.map((item, idx) => {
                        const isVeg = item.isVeg !== undefined ? item.isVeg : (item.category === 'veg' || item.type === 'veg')
                        const itemName = item.name || item.foodName || 'Item'
                        const itemQuantity = item.quantity || 1
                        const itemPrice = item.price || 0
                        const itemTotal = itemQuantity * itemPrice
                        const itemImage = item.image || null

                        return (
                          <div key={item._id || item.id || item.itemId || idx} className="flex items-start gap-3">
                            {/* Item Image */}
                            {itemImage && (
                              <div className="w-12 h-12 rounded-lg bg-gray-100 overflow-hidden flex-shrink-0 dark:bg-[#0f172a]">
                                <img
                                  src={itemImage}
                                  alt={itemName}
                                  className="w-full h-full object-cover"
                                  onError={(e) => {
                                    e.target.style.display = 'none'
                                  }}
                                />
                              </div>
                            )}

                            <div className="flex-1 min-w-0">
                              <div className="flex items-start gap-2">
                                {/* Veg/Non-Veg Icon */}
                                <div className={`w-4 h-4 border ${isVeg ? 'border-green-600' : 'border-red-600'} flex items-center justify-center p-[2px] flex-shrink-0 mt-0.5`}>
                                  <div className={`w-full h-full rounded-full ${isVeg ? 'bg-green-600' : 'bg-red-600'}`}></div>
                                </div>
                                <div className="flex-1 min-w-0">
                                  <span className="text-sm text-gray-800 font-medium block dark:text-gray-100">
                                    {itemQuantity} x {itemName}
                                  </span>
                                  {item.description && (
                                    <p className="text-xs text-gray-500 mt-0.5 line-clamp-1 dark:text-gray-400">{item.description}</p>
                                  )}
                                </div>
                                <div className="text-right flex-shrink-0">
                                  <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">₹{itemTotal.toFixed(2)}</span>
                                  {itemQuantity > 1 && (
                                    <p className="text-xs text-gray-500 dark:text-gray-400">₹{itemPrice.toFixed(2)} each</p>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        )
                      })
                    ) : (
                      <p className="text-sm text-gray-500 dark:text-gray-400">No items found</p>
                    )}
                    {order.rejectedItems && order.rejectedItems.length > 0 && (
                      <div className="pt-2 border-t border-dashed border-gray-200 dark:border-white/10">
                        <p className="text-xs font-semibold uppercase tracking-wide text-red-500 mb-1">
                          Removed items
                        </p>
                        {order.rejectedItems.map((item, idx) => (
                          <div key={item._id || item.id || idx} className="flex items-center justify-between gap-2 text-xs text-red-600 dark:text-red-300">
                            <span>{item.quantity || 1} x {item.name}</span>
                            <span>-₹{Number((item.price || 0) * (item.quantity || 1)).toFixed(2)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Order Summary */}
                  <div className="px-4 py-3 bg-gray-50 rounded-lg mx-4 mb-2 dark:bg-[#0f172a]">
                    <div className="space-y-1.5">
                      {order.subtotal > 0 && (
                        <div className="flex justify-between text-xs">
                          <span className="text-gray-600 dark:text-gray-400">Subtotal</span>
                          <span className="text-gray-800 font-medium dark:text-gray-100">₹{order.subtotal.toFixed(2)}</span>
                        </div>
                      )}
                      {order.deliveryFee > 0 && (
                        <div className="flex justify-between text-xs">
                          <span className="text-gray-600 dark:text-gray-400">Delivery Fee</span>
                          <span className="text-gray-800 font-medium dark:text-gray-100">₹{order.deliveryFee.toFixed(2)}</span>
                        </div>
                      )}
                      {order.tax > 0 && (
                        <div className="flex justify-between text-xs">
                          <span className="text-gray-600 dark:text-gray-400">Tax</span>
                          <span className="text-gray-800 font-medium dark:text-gray-100">₹{order.tax.toFixed(2)}</span>
                        </div>
                      )}
                      {order.pricing?.discount > 0 && (
                        <div className="flex justify-between text-xs">
                          <span className="text-green-600">Discount</span>
                          <span className="text-green-600 font-medium">-₹{order.pricing.discount.toFixed(2)}</span>
                        </div>
                      )}
                      {order.pricing?.couponCode && (
                        <div className="flex justify-between text-xs">
                          <span className="text-gray-600 dark:text-gray-400">Coupon Applied</span>
                          <span className="text-gray-800 font-medium dark:text-gray-100">{order.pricing.couponCode}</span>
                        </div>
                      )}
                      <div className="border-t border-gray-200 pt-1.5 mt-1.5 dark:border-white/10">
                        <div className="flex justify-between">
                          <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">Total</span>
                          <span className="text-base font-bold text-gray-900 dark:text-gray-100">₹{order.total.toFixed(2)}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Date and Payment Info */}
                  <div className="px-4 py-2 flex items-center justify-between">
                    <div className="flex-1">
                      <p className="text-xs text-gray-400 dark:text-gray-500">Order placed on {formatDate(order.createdAt)}</p>
                      {order.deliveredAt && (
                        <p className="text-xs text-gray-400 mt-0.5 dark:text-gray-500">Delivered on {formatDate(order.deliveredAt)}</p>
                      )}
                      {order.payment && (
                        <p className="text-xs text-gray-500 mt-1 dark:text-gray-400">
                          Payment: <span className="font-medium capitalize">
                            {isCodPayment ? 'Cash on Delivery' :
                              isWalletPayment ? 'Wallet' :
                                normalizedPaymentMethod === 'razorpay' ? 'Online' :
                                  order.payment.method || order.paymentMethod || 'N/A'}
                          </span>
                          {paymentStatusForDisplay && (
                            <span className={`ml-2 px-1.5 py-0.5 rounded text-[10px] font-medium ${paymentStatusForDisplay === 'completed' ? 'bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-300' :
                              paymentStatusForDisplay === 'failed' || paymentStatusForDisplay === 'cancelled' ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300' :
                                paymentStatusForDisplay === 'pending' ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-500/15 dark:text-yellow-200' :
                                  'bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-200'
                              }`}>
                              {paymentStatusForDisplay}
                            </span>
                          )}
                        </p>
                      )}
                      {isDelivered && !paymentFailed && (
                        <p className="text-xs font-medium text-green-600 mt-1">✓ Delivered</p>
                      )}
                      {isRestaurantCancelled && (
                        <p className="text-xs font-medium text-red-500 mt-1">✗ Restaurant Cancelled</p>
                      )}
                      {isUserCancelled && (
                        <p className="text-xs font-medium text-gray-500 mt-1 dark:text-gray-400">✗ Cancelled by you</p>
                      )}
                      {isCancelled && !isRestaurantCancelled && !isUserCancelled && (
                        <p className="text-xs font-medium text-gray-500 mt-1 dark:text-gray-400">✗ Cancelled</p>
                      )}
                    </div>
                    <div className="flex items-center ml-4">
                      <Link to={`/user/orders/${order.id}`}>
                        <button className="text-xs text-red-500 font-medium hover:text-red-600 flex items-center gap-1">
                          View Details
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </Link>
                    </div>
                  </div>

                  {/* Separator */}
                  <div className="border-t border-gray-100 mx-4 dark:border-white/10"></div>

                  {/* Card Footer: Actions */}
                  <div className="px-4 py-3 flex items-center justify-between">
                    {/* Left Side: Rating or Error */}
                    {isRestaurantCancelled ? (
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <div className="bg-red-100 p-1 rounded-full">
                            <AlertCircle className="w-4 h-4 text-red-500" />
                          </div>
                          <span className="text-xs font-semibold text-red-500">Restaurant Cancelled</span>
                        </div>
                        <p className="text-xs text-gray-600 ml-7 dark:text-gray-400">Refund will be processed in 24-48 hours</p>
                      </div>
                    ) : paymentFailed ? (
                      <div className="flex items-center gap-2">
                        <div className="bg-red-100 p-1 rounded-full">
                          <AlertCircle className="w-4 h-4 text-red-500" />
                        </div>
                        <span className="text-xs font-semibold text-red-500">Payment failed</span>
                      </div>
                    ) : isDelivered && order.rating ? (
                      <div>
                        <div className="flex items-center gap-1">
                          <span className="text-sm text-gray-800 dark:text-gray-100">You rated</span>
                          <div className="flex bg-yellow-400 text-white px-1 rounded text-[10px] items-center gap-0.5 h-4">
                            {order.rating}<Star className="w-2 h-2 fill-current" />
                          </div>
                        </div>
                      </div>
                    ) : isDelivered ? (
                      <div>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Order delivered</p>
                        <button
                          type="button"
                          onClick={() => handleOpenRating(order, "delivery")}
                          className="text-xs text-red-500 font-medium mt-0.5 flex items-center"
                        >
                          Rate delivery experience <span className="ml-0.5">▸</span>
                        </button>
                      </div>
                    ) : (
                      <div>
                        <p className="text-xs text-gray-500 dark:text-gray-400">{order.status === 'preparing' ? 'Preparing' : order.status === 'outForDelivery' ? 'Out for delivery' : order.status === 'confirmed' ? 'Order confirmed' : ''}</p>
                        {/* Countdown Timer */}
                        {countdowns[order.id] && countdowns[order.id] > 0 && (
                          <div className="flex items-center gap-1 mt-1 text-xs text-orange-600 font-medium">
                            <Clock size={12} />
                            <span>{countdowns[order.id]} min{countdowns[order.id] !== 1 ? 's' : ''} remaining</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Right Side: Reorder Button */}
                    {isDelivered && !paymentFailed && (
                      <button
                        onClick={() => handleReorder(order)}
                        className="bg-[#E23744] hover:bg-red-600 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-1 shadow-sm transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reorder
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>

        {filteredOrders.length > 0 && totalPages > 1 && (
          <div className="px-4 py-3">
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-3 flex items-center justify-between gap-2 dark:bg-[#151a23] dark:border-white/10">
              <button
                type="button"
                onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                disabled={currentPageSafe === 1}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-gray-200 text-gray-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 dark:border-white/10 dark:text-gray-200 dark:hover:bg-white/10"
              >
                Prev
              </button>

              <div className="flex items-center gap-1.5">
                {Array.from({ length: totalPages }, (_, index) => index + 1)
                  .filter((page) => {
                    if (totalPages <= 5) return true
                    if (page === 1 || page === totalPages) return true
                    return Math.abs(page - currentPageSafe) <= 1
                  })
                  .map((page, index, arr) => {
                    const prevPage = arr[index - 1]
                    const shouldShowDots = prevPage && page - prevPage > 1
                    return (
                      <div key={`page-slot-${page}`} className="flex items-center gap-1.5">
                        {shouldShowDots && <span className="text-xs text-gray-400">...</span>}
                        <button
                          type="button"
                          onClick={() => setCurrentPage(page)}
                          className={`min-w-7 h-7 px-2 text-xs rounded-md border ${page === currentPageSafe
                              ? "bg-[#E23744] border-[#E23744] text-white"
                              : "border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-gray-200 dark:hover:bg-white/10"
                            }`}
                        >
                          {page}
                        </button>
                      </div>
                    )
                  })}
              </div>

              <button
                type="button"
                onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                disabled={currentPageSafe === totalPages}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-gray-200 text-gray-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 dark:border-white/10 dark:text-gray-200 dark:hover:bg-white/10"
              >
                Next
              </button>
            </div>
          </div>
        )}

        {/* Footer Branding */}
        <div className="flex justify-center mt-8 mb-4">
          <h1 className="text-4xl font-black text-gray-200 tracking-tighter italic dark:text-white/20">MOBASKET</h1>
        </div>

        {/* Rating & Feedback Modal */}
        {ratingModal.open && ratingModal.order && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm px-4 animate-in fade-in duration-200">
            <div className="w-full max-w-md rounded-3xl bg-white shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300 dark:bg-[#151a23] dark:border dark:border-white/10">
              {/* Header with gradient */}
              <div className="bg-gradient-to-r from-[#E23744] to-red-600 px-6 py-5">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-xl font-bold text-white flex items-center gap-2">
                    <Star className="w-5 h-5 fill-white" />
                    {ratingTarget === "delivery" ? "Rate Delivery Partner" : "Rate Your Order"}
                  </h2>
                  <button
                    type="button"
                    onClick={handleCloseRating}
                    className="text-white/80 hover:text-white transition-colors p-1 rounded-full hover:bg-white/20"
                  >
                    <span className="text-xl">✕</span>
                  </button>
                </div>
                <p className="text-sm text-white/90">
                  {ratingModal.order.restaurant} • Order #{ratingModal.order.id}
                </p>
                {ratingTarget === "delivery" && ratingModal.order.deliveryPartnerName && (
                  <p className="text-xs text-white/85 mt-1">
                    Partner: {ratingModal.order.deliveryPartnerName}
                  </p>
                )}
              </div>

              <div className="px-6 py-6">
                {/* Star rating (1–5) */}
                <div className="mb-6">
                  <p className="text-sm font-semibold text-gray-900 mb-4 text-center dark:text-gray-100">
                    {ratingTarget === "delivery"
                      ? "How was your delivery experience?"
                      : "How was your overall experience?"}
                  </p>
                  <div className="flex items-center justify-center gap-2 mb-3">
                    {Array.from({ length: 5 }, (_, i) => i + 1).map((num) => {
                      const isActive = (selectedRating || 0) >= num
                      return (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setSelectedRating(num)}
                          className="p-2 transition-transform hover:scale-125 active:scale-95"
                        >
                          <Star
                            className={`w-10 h-10 transition-all ${isActive
                              ? "text-yellow-400 fill-yellow-400 drop-shadow-lg"
                              : "text-gray-300 hover:text-yellow-200"
                              }`}
                          />
                        </button>
                      )
                    })}
                  </div>
                  <div className="flex items-center justify-between mt-2 px-2">
                    <span className="text-xs text-red-500 font-medium">Poor</span>
                    <span className="text-xs text-gray-400 dark:text-gray-500">Average</span>
                    <span className="text-xs text-green-600 font-medium">Excellent</span>
                  </div>
                  {selectedRating && (
                    <p className="text-center mt-3 text-sm font-medium text-gray-700 dark:text-gray-300">
                      {selectedRating === 5 && "⭐⭐⭐⭐⭐ Excellent!"}
                      {selectedRating === 4 && "⭐⭐⭐⭐ Great!"}
                      {selectedRating === 3 && "⭐⭐⭐ Good"}
                      {selectedRating === 2 && "⭐⭐ Fair"}
                      {selectedRating === 1 && "⭐ Poor"}
                    </p>
                  )}
                </div>

                {/* Feedback textarea */}
                <div className="mb-6">
                  <label className="block text-sm font-semibold text-gray-900 mb-2 dark:text-gray-100">
                    Share your feedback <span className="text-gray-400 font-normal dark:text-gray-500">(Optional)</span>
                  </label>
                  <textarea
                    rows={4}
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    className="w-full rounded-xl border-2 border-gray-200 px-4 py-3 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#E23744] focus:border-[#E23744] resize-none transition-all dark:border-white/10 dark:bg-[#0f172a] dark:text-gray-100 dark:placeholder:text-gray-500"
                    placeholder="What did you like or dislike about this order? Share your experience..."
                  />
                  <p className="text-xs text-gray-400 mt-1 dark:text-gray-500">Your feedback helps us improve our service</p>
                </div>

                {/* Submit Button */}
                <button
                  type="button"
                  disabled={submittingRating || selectedRating === null}
                  onClick={handleSubmitRating}
                  className="w-full rounded-xl bg-gradient-to-r from-[#E23744] to-red-600 text-white text-base font-bold py-3.5 hover:from-red-600 hover:to-red-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg shadow-red-500/30 flex items-center justify-center gap-2"
                >
                  {submittingRating ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    <>
                      <Star className="w-5 h-5 fill-white" />
                      Submit Rating
                    </>
                  )}
                </button>

                {selectedRating === null && (
                  <p className="text-xs text-center text-red-500 mt-2">Please select a rating to continue</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}


