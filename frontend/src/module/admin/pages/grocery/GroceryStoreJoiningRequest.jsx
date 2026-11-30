import { useState, useMemo, useEffect } from "react"
import { 
  Search, Filter, Eye, Check, X, Store, Loader2, FileText, Image as ImageIcon, ExternalLink, CreditCard, Calendar, Star, Building2, User, Phone, Mail, MapPin, Clock } from "lucide-react"
import { adminAPI } from "../../../../lib/api"
import { buildImageFallback } from "@/lib/utils/imageFallback"

export default function GroceryStoreJoiningRequest() {
  const [activeTab, setActiveTab] = useState("pending")
  const [searchQuery, setSearchQuery] = useState("")
  const [pendingRequests, setPendingRequests] = useState([])
  const [rejectedRequests, setRejectedRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [processing, setProcessing] = useState(false)
  const [selectedRequest, setSelectedRequest] = useState(null)
  const [showRejectDialog, setShowRejectDialog] = useState(false)
  const [rejectionReason, setRejectionReason] = useState("")
  const [showDetailsModal, setShowDetailsModal] = useState(false)
  const [storeDetails, setStoreDetails] = useState(null)
  const [loadingDetails, setLoadingDetails] = useState(false)

  const getRequestStatus = (request = {}) => {
    return String(
      request?.status ||
      request?.requestStatus ||
      request?.approvalStatus ||
      request?.verificationStatus ||
      "",
    ).trim().toLowerCase()
  }

  const isRejectedRequest = (request = {}) => {
    const status = getRequestStatus(request)
    return status.includes("reject") || status.includes("declin")
  }

  const isPendingRequest = (request = {}) => !isRejectedRequest(request)

  const getStoreIdFromRequest = (request = {}) => {
    const candidates = [
      request?.storeId?._id,
      request?.storeId?.id,
      request?.storeId,
      request?.store?._id,
      request?.store?.id,
      request?.store?._id,
      request?.groceryStoreId,
      request?.restaurantId,
      request?._id,
      request?.id,
    ]
    for (const candidate of candidates) {
      const value = String(candidate || "").trim()
      if (value) return value
    }
    return ""
  }

  useEffect(() => {
    fetchRequests()
  }, [activeTab])

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRequests()
    }, 500)
    return () => clearTimeout(timer)
  }, [searchQuery])

  const fetchRequests = async () => {
    try {
      setLoading(true)
      setError(null)

      const commonParams = {
        search: searchQuery || undefined,
        page: 1,
        limit: 100,
      }
      const [pendingRes, rejectedRes] = await Promise.all([
        adminAPI.getGroceryStoreJoinRequests({ ...commonParams, status: "pending" }),
        adminAPI.getGroceryStoreJoinRequests({ ...commonParams, status: "rejected" }),
      ])

      const pendingFromApi = pendingRes?.data?.success ? (pendingRes?.data?.data?.requests || []) : []
      const rejectedFromApi = rejectedRes?.data?.success ? (rejectedRes?.data?.data?.requests || []) : []

      const mergedMap = new Map()
      ;[...pendingFromApi, ...rejectedFromApi].forEach((request) => {
        const requestId = String(request?._id || request?.id || request?.storeId?._id || request?.storeId || Math.random())
        if (!mergedMap.has(requestId)) {
          mergedMap.set(requestId, request)
        }
      })

      const mergedRequests = Array.from(mergedMap.values())
      const nextPending = mergedRequests.filter(isPendingRequest)
      const nextRejected = mergedRequests.filter(isRejectedRequest)

      setPendingRequests(nextPending)
      setRejectedRequests(nextRejected)
    } catch (err) {
      console.error("Error fetching grocery store requests:", err)
      setError(err.message || "Failed to fetch grocery store requests")
      setPendingRequests([])
      setRejectedRequests([])
    } finally {
      setLoading(false)
    }
  }

  const currentRequests = activeTab === "pending" ? pendingRequests : rejectedRequests

  const filteredRequests = useMemo(() => {
    let filtered = currentRequests

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase().trim()
      filtered = filtered.filter(request =>
        request.storeName?.toLowerCase().includes(query) ||
        request.ownerName?.toLowerCase().includes(query) ||
        request.ownerPhone?.includes(query)
      )
    }

    return filtered
  }, [currentRequests, searchQuery])

  const handleApprove = async (request) => {
    if (window.confirm(`Are you sure you want to approve "${request.storeName}" grocery store request?`)) {
      try {
        setProcessing(true)
        await adminAPI.approveGroceryStore(request._id)
        await fetchRequests()
        alert(`Successfully approved ${request.storeName}'s join request!`)
      } catch (err) {
        console.error("Error approving request:", err)
        alert(err.response?.data?.message || "Failed to approve request. Please try again.")
      } finally {
        setProcessing(false)
      }
    }
  }

  const handleReject = (request) => {
    setSelectedRequest(request)
    setRejectionReason("")
    setShowRejectDialog(true)
  }

  const confirmReject = async () => {
    if (!selectedRequest || !rejectionReason.trim()) {
      alert("Please provide a rejection reason")
      return
    }

    try {
      setProcessing(true)
      await adminAPI.rejectGroceryStore(selectedRequest._id, rejectionReason)
      await fetchRequests()
      setShowRejectDialog(false)
      setSelectedRequest(null)
      setRejectionReason("")
      alert(`Successfully rejected ${selectedRequest.storeName}'s join request!`)
    } catch (err) {
      console.error("Error rejecting request:", err)
      alert(err.response?.data?.message || "Failed to reject request. Please try again.")
    } finally {
      setProcessing(false)
    }
  }

  const handleViewDetails = async (request) => {
    setSelectedRequest(request)
    setShowDetailsModal(true)
    setLoadingDetails(true)
    setStoreDetails(null)
    
    try {
      if (request.fullData) {
        setStoreDetails(request.fullData)
        setLoadingDetails(false)
        return
      }
      
      const storeId = getStoreIdFromRequest(request)
      if (storeId && adminAPI.getGroceryStoreById) {
        const response = await adminAPI.getGroceryStoreById(storeId)
        if (response?.data?.success) {
          setStoreDetails(response.data.data.store || response.data.data)
        } else {
          setStoreDetails(request)
        }
      } else {
        setStoreDetails(request)
      }
    } catch (err) {
      console.error("Error fetching store details:", err)
      setStoreDetails(request)
    } finally {
      setLoadingDetails(false)
    }
  }

  const closeDetailsModal = () => {
    setShowDetailsModal(false)
    setSelectedRequest(null)
    setStoreDetails(null)
  }

  const activeStoreDetails = storeDetails || selectedRequest?.fullData || selectedRequest || null
  const onboardingStep1 = activeStoreDetails?.onboarding?.step1 || {}
  const onboardingStep2 = activeStoreDetails?.onboarding?.step2 || {}
  const onboardingStep3 = activeStoreDetails?.onboarding?.step3 || {}

  const getMediaUrl = (media) => {
    if (!media) return ""
    if (typeof media === "string") return media
    if (Array.isArray(media)) return getMediaUrl(media[0])
    if (typeof media === "object") {
      return media.url || media.secure_url || media.path || ""
    }
    return ""
  }

  const formatDateTime = (value) => {
    if (!value) return "N/A"
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return "N/A"
    return date.toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    })
  }

  const formatListValue = (value) => {
    if (!Array.isArray(value) || value.length === 0) return "N/A"
    return value.filter(Boolean).join(", ")
  }

  const formatStoreAddress = (location) => {
    if (!location) return "N/A"

    const parts = [
      location.formattedAddress,
      location.address,
      location.addressLine1,
      location.addressLine2,
      location.landmark,
      location.area,
      location.city,
      location.state,
      location.zipCode || location.pincode || location.postalCode,
    ].filter(Boolean)

    return parts.length ? [...new Set(parts)].join(", ") : "N/A"
  }

  const getStoreStatusMeta = (details, request) => {
    const normalizedStatus = String(
      request?.status ||
        (details?.rejectedAt || details?.rejectionReason
          ? "Rejected"
          : details?.approvedAt
            ? "Active"
            : "Pending")
    ).toLowerCase()

    if (normalizedStatus.includes("reject")) {
      return {
        label: "Rejected",
        className: "bg-red-100 text-red-700",
      }
    }

    if (normalizedStatus.includes("active") || details?.approvedAt) {
      return {
        label: "Active",
        className: "bg-emerald-100 text-emerald-700",
      }
    }

    return {
      label: "Pending Approval",
      className: "bg-green-100 text-green-700",
    }
  }

  const locationDetails = activeStoreDetails?.location || onboardingStep1?.location || {
    formattedAddress: onboardingStep1?.formattedAddress,
    address: onboardingStep1?.address,
    addressLine1: onboardingStep1?.addressLine1,
    addressLine2: onboardingStep1?.addressLine2,
    landmark: onboardingStep1?.landmark,
    area: onboardingStep1?.area,
    city: onboardingStep1?.city,
    state: onboardingStep1?.state,
    zipCode: onboardingStep1?.zipCode || onboardingStep1?.pincode || onboardingStep1?.postalCode,
    latitude: onboardingStep1?.latitude,
    longitude: onboardingStep1?.longitude,
  }

  const deliveryTimings = activeStoreDetails?.deliveryTimings || onboardingStep2?.deliveryTimings || {
    openingTime: activeStoreDetails?.openingTime || onboardingStep2?.openingTime,
    closingTime: activeStoreDetails?.closingTime || onboardingStep2?.closingTime,
  }

  const storeCategories = activeStoreDetails?.cuisines || onboardingStep2?.cuisines || []
  const storeOpenDays = activeStoreDetails?.openDays || onboardingStep2?.openDays || []
  const statusMeta = getStoreStatusMeta(activeStoreDetails, selectedRequest)
  const primaryImage =
    getMediaUrl(activeStoreDetails?.profileImage) ||
    getMediaUrl(activeStoreDetails?.onboarding?.storeImage) ||
    selectedRequest?.storeImage ||
    buildImageFallback(96, "STR")

  const infoCards = [
    {
      icon: User,
      title: "Owner Information",
      items: [
        {
          label: "Owner Name",
          value: activeStoreDetails?.ownerName || onboardingStep1?.ownerName || selectedRequest?.ownerName || "N/A",
        },
        {
          label: "Owner Phone",
          value: activeStoreDetails?.ownerPhone || onboardingStep1?.ownerPhone || selectedRequest?.ownerPhone || "N/A",
        },
        {
          label: "Owner Email",
          value: activeStoreDetails?.ownerEmail || onboardingStep1?.ownerEmail || activeStoreDetails?.email || "N/A",
        },
      ],
    },
    {
      icon: MapPin,
      title: "Location & Contact",
      items: [
        {
          label: "Address",
          value: formatStoreAddress(locationDetails),
        },
        {
          label: "Primary Contact",
          value: activeStoreDetails?.primaryContactNumber || activeStoreDetails?.phone || onboardingStep1?.primaryContactNumber || "N/A",
        },
        {
          label: "Zone",
          value:
            activeStoreDetails?.zoneId?.name ||
            activeStoreDetails?.zone?.name ||
            activeStoreDetails?.zoneName ||
            selectedRequest?.zone ||
            "N/A",
        },
        {
          label: "Coordinates",
          value:
            locationDetails?.latitude !== undefined && locationDetails?.longitude !== undefined
              ? `${locationDetails.latitude}, ${locationDetails.longitude}`
              : "N/A",
        },
      ],
    },
    {
      icon: Clock,
      title: "Store Operations",
      items: [
        {
          label: "Opening Time",
          value: deliveryTimings?.openingTime || "N/A",
        },
        {
          label: "Closing Time",
          value: deliveryTimings?.closingTime || "N/A",
        },
        {
          label: "Open Days",
          value: formatListValue(storeOpenDays),
        },
        {
          label: "Business Model",
          value: activeStoreDetails?.businessModel || "N/A",
        },
        {
          label: "Accepting Orders",
          value:
            typeof activeStoreDetails?.isAcceptingOrders === "boolean"
              ? activeStoreDetails.isAcceptingOrders
                ? "Yes"
                : "No"
              : "N/A",
        },
      ],
    },
    {
      icon: FileText,
      title: "Registration Information",
      items: [
        {
          label: "Store ID",
          value: activeStoreDetails?.restaurantId || activeStoreDetails?._id || selectedRequest?._id || "N/A",
        },
        {
          label: "Registered On",
          value: formatDateTime(activeStoreDetails?.createdAt || selectedRequest?.createdAt),
        },
        {
          label: "Approved On",
          value: formatDateTime(activeStoreDetails?.approvedAt),
        },
        {
          label: "Rejected On",
          value: formatDateTime(activeStoreDetails?.rejectedAt),
        },
        {
          label: "Signup Method",
          value: activeStoreDetails?.signupMethod || "N/A",
        },
        {
          label: "Phone Verified",
          value:
            typeof activeStoreDetails?.phoneVerified === "boolean"
              ? activeStoreDetails.phoneVerified
                ? "Yes"
                : "No"
              : "N/A",
        },
        {
          label: "Completed Steps",
          value:
            activeStoreDetails?.onboarding?.completedSteps !== undefined
              ? `${activeStoreDetails.onboarding.completedSteps}/4`
              : "N/A",
        },
      ],
    },
  ]

  const documentEntries = [
    {
      label: "PAN Number",
      value: onboardingStep3?.panNumber || onboardingStep3?.pan || onboardingStep3?.panCardNumber,
    },
    {
      label: "GST Number",
      value: onboardingStep3?.gstNumber || onboardingStep3?.gst || onboardingStep3?.gstin,
    },
    {
      label: "Bank Name",
      value: onboardingStep3?.bankName || onboardingStep3?.bank?.bankName,
    },
    {
      label: "Account Holder",
      value: onboardingStep3?.accountHolderName || onboardingStep3?.bank?.accountHolderName,
    },
    {
      label: "Account Number",
      value: onboardingStep3?.accountNumber || onboardingStep3?.bank?.accountNumber,
    },
    {
      label: "IFSC Code",
      value: onboardingStep3?.ifscCode || onboardingStep3?.bank?.ifscCode,
    },
    {
      label: "UPI ID",
      value: onboardingStep3?.upiId || onboardingStep3?.bank?.upiId,
    },
    {
      label: "FSSAI Number",
      value: onboardingStep3?.fssaiNumber || onboardingStep3?.fssai || onboardingStep3?.licenseNumber,
    },
  ].filter((entry) => entry.value)

  const documentLinks = [
    {
      label: "PAN Document",
      value: getMediaUrl(onboardingStep3?.panImage || onboardingStep3?.panDocument || onboardingStep3?.panCardImage),
    },
    {
      label: "GST Document",
      value: getMediaUrl(onboardingStep3?.gstImage || onboardingStep3?.gstDocument),
    },
    {
      label: "Cheque / Bank Proof",
      value: getMediaUrl(onboardingStep3?.cancelledCheque || onboardingStep3?.bankDocument),
    },
    {
      label: "License Document",
      value: getMediaUrl(onboardingStep3?.licenseDocument || onboardingStep3?.fssaiDocument),
    },
  ].filter((entry) => entry.value)

  const storeImages = useMemo(() => {
    const images = [
      getMediaUrl(activeStoreDetails?.profileImage),
      getMediaUrl(activeStoreDetails?.onboarding?.storeImage),
      selectedRequest?.storeImage,
      ...(activeStoreDetails?.onboarding?.additionalImages || []).map((image) => getMediaUrl(image)),
      ...(activeStoreDetails?.menuImages || []).map((image) => getMediaUrl(image)),
    ].filter(Boolean)

    return [...new Set(images)]
  }, [activeStoreDetails, selectedRequest])

  return (
    <div className="p-4 lg:p-6 bg-slate-50 min-h-screen w-full max-w-full overflow-x-hidden">
      <div className="max-w-7xl mx-auto">
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-lg bg-green-600 flex items-center justify-center">
              <Store className="w-5 h-5 text-white" />
            </div>
            <h1 className="text-2xl font-bold text-slate-900">New Grocery Store Join Request</h1>
          </div>

          <div className="flex items-center gap-2 border-b border-slate-200 mb-6">
            <button
              onClick={() => setActiveTab("pending")}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                activeTab === "pending"
                  ? "border-green-600 text-green-600"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              Pending Requests
            </button>
            <button
              onClick={() => setActiveTab("rejected")}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                activeTab === "rejected"
                  ? "border-green-600 text-green-600"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              Rejected Request
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
            <div className="relative flex-1 sm:flex-initial min-w-[250px]">
              <input
                type="text"
                placeholder="Search by store name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10 pr-4 py-2.5 w-full text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
              />
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                    <div className="flex items-center gap-1">
                      <span>SL</span>
                    </div>
                  </th>
                  <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                    Store Info
                  </th>
                  <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                    Owner Info
                  </th>
                  <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-6 py-4 text-center text-[10px] font-bold text-slate-700 uppercase tracking-wider">Action</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-20 text-center">
                      <Loader2 className="w-8 h-8 animate-spin text-green-600 mx-auto mb-3" />
                      <p className="text-lg font-semibold text-slate-700">Loading store requests...</p>
                    </td>
                  </tr>
                ) : error ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-20 text-center">
                      <p className="text-lg font-semibold text-red-600 mb-1">Error: {error}</p>
                      <p className="text-sm text-slate-500">Failed to load store requests. Please try again.</p>
                    </td>
                  </tr>
                ) : filteredRequests.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-20 text-center">
                      <div className="flex flex-col items-center justify-center">
                        <p className="text-lg font-semibold text-slate-700 mb-1">No Data Found</p>
                        <p className="text-sm text-slate-500">No grocery store requests match your search</p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredRequests.map((request, index) => (
                    <tr key={request._id || request.id || request.storeId || index} className="hover:bg-slate-50 transition-colors">
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="text-sm font-medium text-slate-700">{index + 1}</span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-100 flex items-center justify-center flex-shrink-0">
                            <img
                              src={request.storeImage || buildImageFallback(40, "STR")}
                              alt={request.storeName}
                              className="w-full h-full object-cover"
                              onError={(e) => {
                                e.target.src = buildImageFallback(40, "STR")
                              }}
                            />
                          </div>
                          <span className="text-sm font-medium text-slate-900">{request.storeName}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-col">
                          <span className="text-sm font-medium text-slate-900">{request.ownerName}</span>
                          <span className="text-xs text-slate-500">{request.ownerPhone || "N/A"}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                          isPendingRequest(request)
                            ? "bg-green-100 text-green-700"
                            : "bg-red-100 text-red-700"
                        }`}>
                          {isPendingRequest(request) ? "Pending" : "Rejected"}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => handleViewDetails(request)}
                            className="p-1.5 rounded-full bg-green-50 text-green-600 hover:bg-green-100 transition-colors"
                            title="View Details"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {activeTab === "pending" && (
                            <>
                              <button
                                onClick={() => handleApprove(request)}
                                disabled={processing}
                                className="p-1.5 rounded-full bg-green-50 text-green-600 hover:bg-green-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                title="Approve"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleReject(request)}
                                disabled={processing}
                                className="p-1.5 rounded-full bg-red-50 text-red-600 hover:bg-red-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                title="Reject"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Reject Dialog */}
      {showRejectDialog && selectedRequest && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4" onClick={() => setShowRejectDialog(false)}>
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <div className="p-6">
              <div className="flex items-center gap-4 mb-4">
                <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center">
                  <X className="w-6 h-6 text-red-600" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Reject Store Request</h3>
                  <p className="text-sm text-slate-600">{selectedRequest.storeName}</p>
                </div>
              </div>
              
              <p className="text-sm text-slate-700 mb-4">
                Are you sure you want to reject this grocery store request? Please provide a reason for rejection.
              </p>

              <div className="mb-4">
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Rejection Reason <span className="text-red-500">*</span>
                </label>
                <textarea
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="Enter reason for rejection..."
                  className="w-full px-4 py-2.5 text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500 resize-none"
                  rows={4}
                />
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => {
                    setShowRejectDialog(false)
                    setSelectedRequest(null)
                    setRejectionReason("")
                  }}
                  disabled={processing}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmReject}
                  disabled={processing || !rejectionReason.trim()}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {processing ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Rejecting...
                    </span>
                  ) : (
                    "Reject Request"
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Details Modal */}
      {showDetailsModal && selectedRequest && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4" onClick={closeDetailsModal}>
          <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="sticky top-0 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between z-10">
              <h2 className="text-2xl font-bold text-slate-900">
                Store Details - {activeStoreDetails?.name || selectedRequest?.storeName || "N/A"}
              </h2>
              <button
                onClick={closeDetailsModal}
                className="p-2 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <X className="w-5 h-5 text-slate-600" />
              </button>
            </div>

            <div className="p-6">
              {loadingDetails && (
                <div className="flex items-center justify-center py-20">
                  <Loader2 className="w-8 h-8 animate-spin text-green-600" />
                  <span className="ml-3 text-slate-600">Loading details...</span>
                </div>
              )}
              {!loadingDetails && (storeDetails || selectedRequest) && (
                <div className="space-y-6">
                  <div className="flex flex-col md:flex-row items-start gap-6 pb-6 border-b border-slate-200">
                    <div className="w-24 h-24 rounded-lg overflow-hidden bg-slate-100 flex-shrink-0">
                      <img
                        src={primaryImage}
                        alt={activeStoreDetails?.name || selectedRequest?.storeName || "Store"}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          e.target.src = buildImageFallback(96, "STR")
                        }}
                      />
                    </div>
                    <div className="flex-1">
                      <h3 className="text-2xl font-bold text-slate-900 mb-2">
                        {activeStoreDetails?.name || selectedRequest?.storeName || "N/A"}
                      </h3>
                      <div className="flex items-center gap-4 flex-wrap mb-3">
                        <div className={`px-3 py-1 rounded-full text-xs font-medium ${statusMeta.className}`}>
                          {statusMeta.label}
                        </div>
                        {(activeStoreDetails?.rating || activeStoreDetails?.totalRatings) ? (
                          <div className="flex items-center gap-1 text-sm text-slate-600">
                            <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                            <span>{activeStoreDetails?.rating || 0}</span>
                            <span className="text-slate-400">
                              ({activeStoreDetails?.totalRatings || 0} ratings)
                            </span>
                          </div>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                          <p className="text-xs font-medium uppercase tracking-wide text-slate-500 mb-1">Store ID</p>
                          <p className="text-sm font-semibold text-slate-900 break-all">
                            {activeStoreDetails?.restaurantId || activeStoreDetails?._id || selectedRequest?._id || "N/A"}
                          </p>
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                          <p className="text-xs font-medium uppercase tracking-wide text-slate-500 mb-1">Primary Contact</p>
                          <p className="text-sm font-semibold text-slate-900">
                            {activeStoreDetails?.primaryContactNumber || activeStoreDetails?.phone || onboardingStep1?.primaryContactNumber || "N/A"}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {storeCategories.length > 0 && (
                    <div className="rounded-xl border border-slate-200 p-5">
                      <div className="flex items-center gap-2 mb-4">
                        <Building2 className="w-5 h-5 text-green-600" />
                        <h4 className="text-lg font-semibold text-slate-900">Store Categories</h4>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {storeCategories.map((category) => (
                          <span
                            key={category}
                            className="px-3 py-1.5 rounded-full bg-green-50 text-green-700 text-sm font-medium"
                          >
                            {category}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                    {infoCards.map((card) => {
                      const CardIcon = card.icon

                      return (
                        <div key={card.title} className="rounded-xl border border-slate-200 p-5">
                          <div className="flex items-center gap-2 mb-4">
                            <CardIcon className="w-5 h-5 text-green-600" />
                            <h4 className="text-lg font-semibold text-slate-900">{card.title}</h4>
                          </div>
                          <div className="space-y-3">
                            {card.items.map((item) => (
                              <div
                                key={`${card.title}-${item.label}`}
                                className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1 sm:gap-4"
                              >
                                <span className="text-sm font-medium text-slate-500">{item.label}</span>
                                <span className="text-sm text-slate-900 sm:text-right break-words">
                                  {item.value || "N/A"}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {(documentEntries.length > 0 || documentLinks.length > 0) && (
                    <div className="rounded-xl border border-slate-200 p-5">
                      <div className="flex items-center gap-2 mb-4">
                        <CreditCard className="w-5 h-5 text-green-600" />
                        <h4 className="text-lg font-semibold text-slate-900">Registration Documents</h4>
                      </div>

                      {documentEntries.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                          {documentEntries.map((item) => (
                            <div key={item.label} className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-3">
                              <p className="text-xs font-medium uppercase tracking-wide text-slate-500 mb-1">{item.label}</p>
                              <p className="text-sm font-semibold text-slate-900 break-all">{item.value}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      {documentLinks.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {documentLinks.map((item) => (
                            <a
                              key={item.label}
                              href={item.value}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50 transition-colors"
                            >
                              <div className="flex items-center gap-3">
                                <FileText className="w-4 h-4 text-green-600" />
                                <span className="text-sm font-medium text-slate-900">{item.label}</span>
                              </div>
                              <ExternalLink className="w-4 h-4 text-slate-500" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {storeImages.length > 0 && (
                    <div className="rounded-xl border border-slate-200 p-5">
                      <div className="flex items-center gap-2 mb-4">
                        <ImageIcon className="w-5 h-5 text-green-600" />
                        <h4 className="text-lg font-semibold text-slate-900">Store Images</h4>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {storeImages.map((imageUrl, index) => (
                          <div key={`${imageUrl}-${index}`} className="rounded-lg overflow-hidden border border-slate-200">
                            <img
                              src={imageUrl}
                              alt={`Store ${index + 1}`}
                              className="w-full h-40 object-cover"
                              onError={(e) => {
                                e.target.src = buildImageFallback(320, "STR")
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeStoreDetails?.rejectionReason && (
                    <div className="rounded-xl border border-red-200 bg-red-50 p-5">
                      <div className="flex items-center gap-2 mb-2">
                        <Calendar className="w-5 h-5 text-red-600" />
                        <h4 className="text-lg font-semibold text-red-900">Rejection Reason</h4>
                      </div>
                      <p className="text-sm text-red-800 whitespace-pre-wrap">{activeStoreDetails.rejectionReason}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
