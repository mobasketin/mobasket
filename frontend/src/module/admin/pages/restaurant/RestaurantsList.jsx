import { useState, useMemo, useEffect, useRef } from "react"
import { useNavigate } from "react-router-dom"
import { Search, Download, ChevronDown, Eye, Settings, Loader2, X, MapPin, Phone, Mail, Clock, Star, Building2, User, FileText, CreditCard, Calendar, Image as ImageIcon, ExternalLink, ShieldX, AlertTriangle, Trash2, Plus } from "lucide-react"
import { adminAPI, restaurantAPI, uploadAPI } from "../../../../lib/api"
import { getGoogleMapsApiKey } from "@/lib/utils/googleMapsApiKey"
import { buildImageFallback } from "@/lib/utils/imageFallback"
import { Loader as GoogleMapsLoader } from "@googlemaps/js-api-loader"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { exportRestaurantsToPDF } from "../../components/restaurants/restaurantsExportUtils"
import { usePlatform } from "../../context/PlatformContext"

// Import icons from Dashboard-icons
import locationIcon from "../../assets/Dashboard-icons/image1.png"
import restaurantIcon from "../../assets/Dashboard-icons/image2.png"
import inactiveIcon from "../../assets/Dashboard-icons/image3.png"

const DAY_ORDER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

const formatCurrency = (amount) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0)

const to24HourTime = (slotTime, slotPeriod) => {
  if (!slotTime || typeof slotTime !== "string") return ""
  const [rawHour, rawMinute] = slotTime.split(":").map(Number)
  if (!Number.isFinite(rawHour) || !Number.isFinite(rawMinute)) return ""
  let hour = rawHour
  const period = String(slotPeriod || "").toLowerCase()
  if (period === "pm" && hour !== 12) hour += 12
  if (period === "am" && hour === 12) hour = 0
  if (!Number.isFinite(hour)) return ""
  return `${String(Math.max(0, Math.min(23, hour))).padStart(2, "0")}:${String(
    Math.max(0, Math.min(59, rawMinute)),
  ).padStart(2, "0")}`
}

const toSlotFormat = (time24) => {
  if (!time24 || typeof time24 !== "string" || !time24.includes(":")) return null
  const [rawHour, rawMinute] = time24.split(":").map(Number)
  if (!Number.isFinite(rawHour) || !Number.isFinite(rawMinute)) return null
  const period = rawHour >= 12 ? "pm" : "am"
  const hour12 = rawHour % 12 || 12
  return {
    time: `${hour12}:${String(rawMinute).padStart(2, "0")}`,
    period,
  }
}

const normalizeOutletTimingsForEditor = (outletTimings = [], fallback = {}) => {
  const byDay = new Map()
  if (Array.isArray(outletTimings)) {
    outletTimings.forEach((entry) => {
      const day = String(entry?.day || "").trim()
      if (DAY_ORDER.includes(day)) byDay.set(day, entry)
    })
  }

  return DAY_ORDER.map((day) => {
    const entry = byDay.get(day) || {}
    const openDays = Array.isArray(fallback?.openDays) ? fallback.openDays : []
    const fallbackOpen = openDays.length > 0
      ? openDays.some((d) => String(d || "").slice(0, 3).toLowerCase() === day.slice(0, 3).toLowerCase())
      : true
    const fallbackOpenTime = String(fallback?.deliveryTimings?.openingTime || "09:00")
    const fallbackCloseTime = String(fallback?.deliveryTimings?.closingTime || "22:00")

    const rawSlots = Array.isArray(entry?.slots) ? entry.slots : []
    const slots = rawSlots
      .map((slot, index) => {
        const start = to24HourTime(slot?.start, slot?.startPeriod)
        const end = to24HourTime(slot?.end, slot?.endPeriod)
        if (!start || !end) return null
        return {
          id: `${day}-${index}-${Date.now()}`,
          start,
          end,
        }
      })
      .filter(Boolean)

    if (slots.length === 0) {
      slots.push({
        id: `${day}-default`,
        start: String(entry?.openingTime || fallbackOpenTime || "09:00"),
        end: String(entry?.closingTime || fallbackCloseTime || "22:00"),
      })
    }

    return {
      day,
      isOpen: entry?.isOpen !== undefined ? entry.isOpen !== false : fallbackOpen,
      slots: slots.slice(0, 3),
    }
  })
}

const buildOutletTimingsPayloadFromEditor = (timings = []) =>
  DAY_ORDER.map((day) => {
    const dayEntry = (Array.isArray(timings) ? timings : []).find((entry) => entry?.day === day) || {
      day,
      isOpen: true,
      slots: [],
    }
    const normalizedSlots = (Array.isArray(dayEntry.slots) ? dayEntry.slots : [])
      .map((slot) => {
        const start = toSlotFormat(slot?.start)
        const end = toSlotFormat(slot?.end)
        if (!start || !end) return null
        return {
          start: start.time,
          startPeriod: start.period,
          end: end.time,
          endPeriod: end.period,
        }
      })
      .filter(Boolean)
      .slice(0, 3)

    const firstStart = normalizedSlots[0]
    const lastEnd = normalizedSlots[normalizedSlots.length - 1]
    return {
      day,
      isOpen: dayEntry?.isOpen !== false,
      openingTime: firstStart ? to24HourTime(firstStart.start, firstStart.startPeriod) : "09:00",
      closingTime: lastEnd ? to24HourTime(lastEnd.end, lastEnd.endPeriod) : "22:00",
      slots: normalizedSlots,
    }
  })

export default function RestaurantsList() {
  const navigate = useNavigate()
  const { platform } = usePlatform()
  const isGrocery = platform === "mogrocery"
  const entityLabel = isGrocery ? "Store" : "Restaurant"
  const entityLabelPlural = isGrocery ? "Stores" : "Restaurants"
  const [searchQuery, setSearchQuery] = useState("")
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [restaurants, setRestaurants] = useState([])
  const [zones, setZones] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [selectedRestaurant, setSelectedRestaurant] = useState(null)
  const [restaurantDetails, setRestaurantDetails] = useState(null)
  const [loadingDetails, setLoadingDetails] = useState(false)
  const [banConfirmDialog, setBanConfirmDialog] = useState(null) // { restaurant, action: 'ban' | 'unban' }
  const [banning, setBanning] = useState(false)
  const [deleteConfirmDialog, setDeleteConfirmDialog] = useState(null) // { restaurant }
  const [deleting, setDeleting] = useState(false)
  const [editRestaurantDialog, setEditRestaurantDialog] = useState(false)
  const [editingRestaurant, setEditingRestaurant] = useState(null)
  const [savingEditRestaurant, setSavingEditRestaurant] = useState(false)
  const [updatingZoneFor, setUpdatingZoneFor] = useState("")
  const [updatingZoneRankFor, setUpdatingZoneRankFor] = useState("")
  const [zoneRankDrafts, setZoneRankDrafts] = useState({})
  const [uploadingRestaurantImage, setUploadingRestaurantImage] = useState(false)
  const [editMapLoading, setEditMapLoading] = useState(false)
  const [editMapError, setEditMapError] = useState("")
  const [editRestaurantImageFile, setEditRestaurantImageFile] = useState(null)
  const [editRestaurantImagePreview, setEditRestaurantImagePreview] = useState("")
  const [editForm, setEditForm] = useState({
    name: "",
    ownerName: "",
    ownerPhone: "",
    ownerEmail: "",
    zoneId: "",
    addressLine1: "",
    addressLine2: "",
    area: "",
    city: "",
    state: "",
    pincode: "",
    latitude: "",
    longitude: "",
    address: "",
    outletTimings: normalizeOutletTimingsForEditor([]),
  })
  const [mapInstances, setMapInstances] = useState({
    map: null,
    marker: null,
    geocoder: null,
  })
  const editMapRef = useRef(null)

  const resolveRestaurantLocation = (restaurant = {}) => {
    const currentLocation =
      restaurant?.location && typeof restaurant.location === "object"
        ? restaurant.location
        : {}
    const onboardingLocation =
      restaurant?.onboarding?.step1?.location &&
      typeof restaurant.onboarding.step1.location === "object"
        ? restaurant.onboarding.step1.location
        : {}

    const mergedLocation = {
      ...onboardingLocation,
      ...currentLocation,
    }

    const hasUsefulLocation = [
      mergedLocation.addressLine1,
      mergedLocation.addressLine2,
      mergedLocation.area,
      mergedLocation.city,
      mergedLocation.state,
      mergedLocation.pincode,
      mergedLocation.zipCode,
      mergedLocation.postalCode,
      mergedLocation.address,
      mergedLocation.formattedAddress,
    ].some((value) => String(value || "").trim())

    return hasUsefulLocation ? mergedLocation : {}
  }

  const formatRestaurantAddress = (restaurant = {}) => {
    const location = resolveRestaurantLocation(restaurant)
    if (!location || Object.keys(location).length === 0) return "N/A"

    if (String(location.formattedAddress || "").trim()) return String(location.formattedAddress).trim()
    if (String(location.address || "").trim()) return String(location.address).trim()

    const parts = [
      location.addressLine1,
      location.addressLine2,
      location.area,
      location.city,
      location.state,
      location.pincode || location.zipCode || location.postalCode,
    ]
      .map((part) => String(part || "").trim())
      .filter(Boolean)

    return parts.join(", ") || "N/A"
  }

  const normalizeRestaurantRecord = (restaurant = {}) => ({
    ...restaurant,
    location: resolveRestaurantLocation(restaurant),
  })

  const getRestaurantPocketBalance = (restaurant = {}) =>
    Number(
      restaurant?.originalData?.wallet?.totalBalance ??
        restaurant?.originalData?.wallet?.pocketBalance ??
        restaurant?.wallet?.totalBalance ??
        restaurant?.wallet?.pocketBalance ??
        0,
    ) || 0

  const getRestaurantFinanceBalance = (restaurant = {}) =>
    Number(
      restaurant?.originalData?.finance?.estimatedPayout ??
        restaurant?.finance?.estimatedPayout ??
        0,
    ) || 0

  const isPointInPolygon = (latitude, longitude, coordinates = []) => {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Array.isArray(coordinates) || coordinates.length < 3) {
      return false
    }

    let inside = false
    for (let i = 0, j = coordinates.length - 1; i < coordinates.length; j = i++) {
      const xi = Number(coordinates[i]?.latitude)
      const yi = Number(coordinates[i]?.longitude)
      const xj = Number(coordinates[j]?.latitude)
      const yj = Number(coordinates[j]?.longitude)
      if (![xi, yi, xj, yj].every(Number.isFinite)) continue

      const intersect =
        yi > longitude !== yj > longitude &&
        latitude < ((xj - xi) * (longitude - yi)) / (yj - yi) + xi
      if (intersect) inside = !inside
    }
    return inside
  }

  // Format Restaurant ID to REST format (e.g., REST422829)
  const formatRestaurantId = (id) => {
    if (!id) return "REST000000"
    
    const idString = String(id)
    // Extract last 6 digits from the ID
    // Handle formats like "REST-1768045396242-2829" or "1768045396242-2829"
    const parts = idString.split(/[-.]/)
    let lastDigits = ""
    
    // Get the last part and extract digits
    if (parts.length > 0) {
      const lastPart = parts[parts.length - 1]
      // Extract only digits from the last part
      const digits = lastPart.match(/\d+/g)
      if (digits && digits.length > 0) {
        // Get last 6 digits from all digits found
        const allDigits = digits.join("")
        lastDigits = allDigits.slice(-6).padStart(6, "0")
      } else {
        // If no digits in last part, look for digits in all parts
        const allParts = parts.join("")
        const allDigits = allParts.match(/\d+/g)
        if (allDigits && allDigits.length > 0) {
          const combinedDigits = allDigits.join("")
          lastDigits = combinedDigits.slice(-6).padStart(6, "0")
        }
      }
    }
    
    // If no digits found, use a hash of the ID
    if (!lastDigits) {
      const hash = idString.split("").reduce((acc, char) => {
        return ((acc << 5) - acc) + char.charCodeAt(0) | 0
      }, 0)
      lastDigits = Math.abs(hash).toString().slice(-6).padStart(6, "0")
    }
    
    return `REST${lastDigits}`
  }

  const buildSlugFromName = (name) => {
    if (!name) return ""
    return String(name)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
  }

  const getDisplaySlug = (restaurant) => {
    const derivedFromName = buildSlugFromName(
      restaurant?.name || restaurant?.onboarding?.step1?.restaurantName || ""
    )
    return derivedFromName || restaurant?.slug || ""
  }

  // Fetch restaurants from backend API
  useEffect(() => {
    const fetchRestaurants = async () => {
      try {
        setLoading(true)
        setError(null)
        
        let response
        try {
          // Load every backend page so the admin list can paginate locally
          const firstResponse = await adminAPI.getRestaurants({ page: 1, limit: 100 })
          const firstPayload = firstResponse?.data?.data || {}
          const firstRestaurants = firstPayload.restaurants || firstPayload || []
          const pagination = firstPayload.pagination || {}
          const totalPages = Number(pagination.pages) || 1

          if (totalPages > 1) {
            const remainingResponses = await Promise.all(
              Array.from({ length: totalPages - 1 }, (_, index) =>
                adminAPI.getRestaurants({ page: index + 2, limit: 100 }),
              ),
            )

            const allRestaurants = [
              ...firstRestaurants,
              ...remainingResponses.flatMap(
                (pageResponse) => pageResponse?.data?.data?.restaurants || [],
              ),
            ]

            response = {
              ...firstResponse,
              data: {
                ...firstResponse.data,
                data: {
                  ...firstPayload,
                  restaurants: allRestaurants,
                },
              },
            }
          } else {
            response = firstResponse
          }
        } catch {
          // Fallback to regular restaurant API if admin endpoint doesn't exist
          console.log("Admin restaurants endpoint not available, using fallback")
          response = await restaurantAPI.getRestaurants()
        }
        
        if (response.data && response.data.success && response.data.data) {
          // Map backend data to frontend format
          const restaurantsData = response.data.data.restaurants || response.data.data || []
          
          const mappedRestaurants = restaurantsData.map((restaurant, index) => {
            const resolvedLocation = resolveRestaurantLocation(restaurant)
            return {
            id: restaurant._id || restaurant.id || index + 1,
            _id: restaurant._id, // Preserve original _id for API calls
            name: restaurant.name || "N/A",
            ownerName: restaurant.ownerName || "N/A",
            ownerPhone: restaurant.ownerPhone || restaurant.phone || "N/A",
            zone: resolvedLocation?.area || resolvedLocation?.city || restaurant.zone || "N/A",
            cuisine: Array.isArray(restaurant.cuisines) && restaurant.cuisines.length > 0 
              ? restaurant.cuisines[0] 
              : (restaurant.cuisine || "N/A"),
            status: restaurant.isActive !== false, // Default to true if not set (matches backend behavior)
            isAcceptingOrders: Boolean(restaurant.isAcceptingOrders),
            isWithinOutletSlot: Boolean(restaurant.isWithinOutletSlot),
            manualIsAcceptingOrders:
              typeof restaurant.manualIsAcceptingOrders === "boolean"
                ? restaurant.manualIsAcceptingOrders
                : Boolean(restaurant.isAcceptingOrders),
            rating: restaurant.ratings?.average || restaurant.rating || 0,
            logo: restaurant.profileImage?.url || restaurant.logo || buildImageFallback(40, "RES"),
            address: formatRestaurantAddress(restaurant),
            pocketBalance: Number(restaurant?.wallet?.totalBalance) || 0,
            zoneRank:
              Number(
                (Array.isArray(restaurant?.zoneRanks) ? restaurant.zoneRanks : []).find(
                  (entry) =>
                    String(entry?.zoneId || "") ===
                    String(
                      restaurant?.zoneId?._id ||
                        restaurant?.zoneId?.id ||
                        restaurant?.zoneId ||
                        "",
                    ),
                )?.rank,
              ) || 0,
            // Preserve original restaurant data for details modal
            originalData: normalizeRestaurantRecord(restaurant),
          }
        })
          
          setRestaurants(mappedRestaurants)

          const financeResults = await Promise.allSettled(
            mappedRestaurants.map(async (restaurant) => {
              const restaurantId = String(restaurant?._id || restaurant?.id || "").trim()
              if (!restaurantId) return null
              const financeResponse = await adminAPI.getRestaurantFinance(restaurantId)
              const finance =
                financeResponse?.data?.data?.finance ||
                financeResponse?.data?.finance ||
                null

              return finance
                ? {
                    restaurantId,
                    finance,
                  }
                : null
            }),
          )

          const financeByRestaurantId = new Map(
            financeResults
              .filter((result) => result.status === "fulfilled" && result.value?.restaurantId)
              .map((result) => [result.value.restaurantId, result.value.finance]),
          )

          if (financeByRestaurantId.size > 0) {
            setRestaurants((prev) =>
              prev.map((restaurant) => {
                const restaurantId = String(restaurant?._id || restaurant?.id || "").trim()
                const finance = financeByRestaurantId.get(restaurantId)
                if (!finance) return restaurant

                return {
                  ...restaurant,
                  originalData: {
                    ...(restaurant.originalData || {}),
                    finance,
                  },
                }
              }),
            )
          }
        } else {
          setRestaurants([])
        }
      } catch (err) {
        console.error("Error fetching restaurants:", err)
        setError(err.message || "Failed to fetch restaurants")
        setRestaurants([])
      } finally {
        setLoading(false)
      }
    }
    
    fetchRestaurants()
  }, [])

  useEffect(() => {
    const fetchZones = async () => {
      try {
        const response = await adminAPI.getZones({ platform, limit: 1000 })
        const zoneList = response?.data?.data?.zones || response?.data?.zones || []
        setZones(Array.isArray(zoneList) ? zoneList : [])
      } catch (zoneError) {
        console.error("Error fetching zones for restaurant filter:", zoneError)
        setZones([])
      }
    }

    fetchZones()
  }, [platform])

  useEffect(() => {
    if (!editRestaurantDialog || !editingRestaurant?._id) return
    const timer = setTimeout(() => {
      initializeEditMap(editingRestaurant)
    }, 80)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRestaurantDialog, editingRestaurant?._id])

  const [filters, setFilters] = useState({
    all: "All",
    businessModel: "",
    cuisine: "",
    zone: "",
  })

  const filteredRestaurants = useMemo(() => {
    let result = [...restaurants]
    
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase().trim()
      result = result.filter(restaurant =>
        restaurant.name.toLowerCase().includes(query) ||
        restaurant.ownerName.toLowerCase().includes(query) ||
        restaurant.ownerPhone.includes(query) ||
        String(restaurant?.originalData?.restaurantId || "").toLowerCase().includes(query) ||
        String(restaurant?.originalData?._id || "").toLowerCase().includes(query) ||
        formatRestaurantId(restaurant?.originalData?.restaurantId || restaurant?.originalData?._id || restaurant?._id || restaurant?.id).toLowerCase().includes(query)
      )
    }

    if (filters.all !== "All") {
      if (filters.all === "Active") {
        result = result.filter(restaurant => restaurant.status === true)
      } else if (filters.all === "Inactive") {
        result = result.filter(restaurant => restaurant.status === false)
      }
    }

    if (filters.cuisine) {
      result = result.filter(restaurant => 
        restaurant.cuisine.toLowerCase().includes(filters.cuisine.toLowerCase())
      )
    }

    if (filters.zone) {
      const selectedZone = zones.find((zone) => String(zone?._id || zone?.id || "") === filters.zone)
      const hasValidPolygon = Array.isArray(selectedZone?.coordinates) && selectedZone.coordinates.length >= 3
      if (!selectedZone || !hasValidPolygon) {
        return []
      }

      result = result.filter((restaurant) => {
        const restaurantLat = Number(
          restaurant?.originalData?.location?.latitude ??
            restaurant?.originalData?.location?.coordinates?.[1],
        )
        const restaurantLng = Number(
          restaurant?.originalData?.location?.longitude ??
            restaurant?.originalData?.location?.coordinates?.[0],
        )
        if (
          Number.isFinite(restaurantLat) &&
          Number.isFinite(restaurantLng) &&
          isPointInPolygon(restaurantLat, restaurantLng, selectedZone.coordinates)
        ) {
          return true
        }
        return false
      })
    }

    return result
  }, [restaurants, searchQuery, filters, zones])

  // Reset page when search or filters change
  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery, filters])

  const totalPages = useMemo(() => {
    return Math.ceil(filteredRestaurants.length / pageSize) || 1
  }, [filteredRestaurants.length, pageSize])

  const paginatedRestaurants = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize
    return filteredRestaurants.slice(startIndex, startIndex + pageSize)
  }, [filteredRestaurants, currentPage, pageSize])

  const parseAddressComponents = (components = []) => {
    const byType = (type) => components.find((c) => c.types?.includes(type))
    const streetNumber = byType("street_number")?.long_name || ""
    const route = byType("route")?.long_name || ""
    const sublocality =
      byType("sublocality_level_1")?.long_name ||
      byType("sublocality")?.long_name ||
      byType("neighborhood")?.long_name ||
      ""
    const city =
      byType("locality")?.long_name ||
      byType("administrative_area_level_2")?.long_name ||
      byType("administrative_area_level_3")?.long_name ||
      ""
    const state = byType("administrative_area_level_1")?.long_name || ""
    const pincode = byType("postal_code")?.long_name || ""

    return {
      addressLine1: [streetNumber, route].filter(Boolean).join(" ").trim(),
      area: sublocality || city,
      city,
      state,
      pincode,
    }
  }

  const reverseGeocodeAndFillAddress = (lat, lng, geocoderInstance = null) => {
    const geocoder = geocoderInstance || mapInstances.geocoder
    if (!geocoder || !window.google?.maps) return

    geocoder.geocode({ location: { lat, lng } }, (results, status) => {
      if (status !== "OK" || !Array.isArray(results) || results.length === 0) return
      const best = results[0]
      const parsed = parseAddressComponents(best.address_components || [])
      setEditForm((prev) => ({
        ...prev,
        addressLine1: parsed.addressLine1 || prev.addressLine1 || "",
        area: parsed.area || prev.area || "",
        city: parsed.city || prev.city || "",
        state: parsed.state || prev.state || "",
        pincode: parsed.pincode || prev.pincode || "",
        address: best.formatted_address || prev.address || "",
      }))
    })
  }

  const setEditCoordinates = (lat, lng, shouldReverseGeocode = false, geocoderInstance = null) => {
    const normalizedLat = Number(lat)
    const normalizedLng = Number(lng)
    if (!Number.isFinite(normalizedLat) || !Number.isFinite(normalizedLng)) return

    setEditForm((prev) => ({
      ...prev,
      latitude: normalizedLat.toFixed(6),
      longitude: normalizedLng.toFixed(6),
    }))

    if (mapInstances.marker) {
      mapInstances.marker.setPosition({ lat: normalizedLat, lng: normalizedLng })
    }
    if (mapInstances.map) {
      mapInstances.map.panTo({ lat: normalizedLat, lng: normalizedLng })
    }

    if (shouldReverseGeocode) {
      reverseGeocodeAndFillAddress(normalizedLat, normalizedLng, geocoderInstance)
    }
  }

  const initializeEditMap = async (restaurantData) => {
    if (!editMapRef.current) return

    try {
      setEditMapLoading(true)
      setEditMapError("")

      let googleLib = window.google
      if (!googleLib?.maps) {
        const apiKey = await getGoogleMapsApiKey()
        if (!apiKey) {
          setEditMapError("Google Maps API key is missing")
          return
        }
        const loader = new GoogleMapsLoader({
          apiKey,
          version: "weekly",
          libraries: ["places"],
        })
        googleLib = await loader.load()
      }

      const lat = Number(restaurantData?.location?.latitude)
      const lng = Number(restaurantData?.location?.longitude)
      const hasCoordinates = Number.isFinite(lat) && Number.isFinite(lng)
      const center = hasCoordinates ? { lat, lng } : { lat: 22.7196, lng: 75.8577 }

      const map = new googleLib.maps.Map(editMapRef.current, {
        center,
        zoom: hasCoordinates ? 16 : 12,
        mapTypeControl: false,
        streetViewControl: false,
      })

      const geocoder = new googleLib.maps.Geocoder()
      const marker = new googleLib.maps.Marker({
        map,
        position: center,
        draggable: true,
      })

      map.addListener("click", (event) => {
        const clickedLat = event?.latLng?.lat?.()
        const clickedLng = event?.latLng?.lng?.()
        setEditCoordinates(clickedLat, clickedLng, true, geocoder)
      })

      marker.addListener("dragend", (event) => {
        const draggedLat = event?.latLng?.lat?.()
        const draggedLng = event?.latLng?.lng?.()
        setEditCoordinates(draggedLat, draggedLng, true, geocoder)
      })

      setMapInstances({ map, marker, geocoder })
      setEditCoordinates(center.lat, center.lng, !hasCoordinates, geocoder)
    } catch (mapError) {
      console.error("Failed to initialize edit map:", mapError)
      setEditMapError("Failed to load map")
    } finally {
      setEditMapLoading(false)
    }
  }

  const handleToggleStatus = async (id) => {
    // Find the restaurant to get its current status and _id
    const restaurant = restaurants.find(r => r.id === id || r._id === id)
    if (!restaurant) {
      console.error("Restaurant not found for status toggle")
      return
    }

    const restaurantId = restaurant._id || restaurant.id
    const currentStatus = restaurant.status
    const newStatus = !currentStatus

    try {
      // Optimistically update UI
      const updatedRestaurants = restaurants.map(r =>
        (r.id === id || r._id === id) ? { ...r, status: newStatus } : r
      )
      setRestaurants(updatedRestaurants)
      
      // Call API to update restaurant status in backend
      await adminAPI.updateRestaurantStatus(restaurantId, newStatus)
      
      // Success - UI already updated optimistically
      console.log(`Restaurant status updated to ${newStatus ? 'active' : 'inactive'}`)
    } catch (err) {
      console.error("Error updating restaurant status:", err)
      
      // Revert on error - restore original status
      setRestaurants(prevRestaurants =>
        prevRestaurants.map(r =>
          (r.id === id || r._id === id) ? { ...r, status: currentStatus } : r
        )
      )
      
      // Show error message
      alert(err?.response?.data?.message || "Failed to update restaurant status. Please try again.")
    }
  }

  const totalRestaurants = restaurants.length
  const activeRestaurants = restaurants.filter(r => r.status).length
  const inactiveRestaurants = restaurants.filter(r => !r.status).length
  const totalPocketBalance = filteredRestaurants.reduce(
    (sum, restaurant) => sum + getRestaurantPocketBalance(restaurant),
    0,
  )

  const zoneOptions = useMemo(() => {
    const seen = new Set()
    return (Array.isArray(zones) ? zones : [])
      .map((zone) => {
        const id = String(zone?._id || zone?.id || "").trim()
        const name = String(zone?.name || zone?.zoneName || zone?.serviceLocation || "Unnamed Zone").trim()
        if (!id || !name || seen.has(id)) return null
        seen.add(id)
        return { id, name }
      })
      .filter(Boolean)
  }, [zones])

  const getRestaurantAssignedZoneId = (restaurant) => {
    const original = restaurant?.originalData || {}
    const explicitZoneValue = String(
      original?.zoneId?._id ||
        original?.zoneId?.id ||
        original?.zoneId ||
        original?.zone?._id ||
        original?.zone?.id ||
        original?.zone ||
        "",
    ).trim()

    if (explicitZoneValue) {
      const directMatch = zoneOptions.find((zone) => zone.id === explicitZoneValue)
      if (directMatch) return directMatch.id

      const byNameMatch = zoneOptions.find(
        (zone) => zone.name.toLowerCase() === explicitZoneValue.toLowerCase(),
      )
      if (byNameMatch) return byNameMatch.id
    }

    const restaurantLat = Number(
      original?.location?.latitude ?? original?.location?.coordinates?.[1],
    )
    const restaurantLng = Number(
      original?.location?.longitude ?? original?.location?.coordinates?.[0],
    )

    if (!Number.isFinite(restaurantLat) || !Number.isFinite(restaurantLng)) return ""

    const inferredZone = (Array.isArray(zones) ? zones : []).find(
      (zone) =>
        Array.isArray(zone?.coordinates) &&
        zone.coordinates.length >= 3 &&
        isPointInPolygon(restaurantLat, restaurantLng, zone.coordinates),
    )

    return String(inferredZone?._id || inferredZone?.id || "").trim()
  }

  const handleInlineZoneAssign = async (restaurant, zoneId) => {
    const restaurantId = restaurant?._id || restaurant?.id
    if (!restaurantId) return

    const nextZoneId = String(zoneId || "").trim()
    const selectedZoneOption = zoneOptions.find((zone) => zone.id === nextZoneId)
    const previousRestaurants = restaurants

    setUpdatingZoneFor(String(restaurantId))
    setRestaurants((prev) =>
      prev.map((item) => {
        if ((item?._id || item?.id) !== restaurantId) return item
        return {
          ...item,
          zone: selectedZoneOption?.name || "N/A",
          zoneRank:
            Number(
              (Array.isArray(item?.originalData?.zoneRanks) ? item.originalData.zoneRanks : []).find(
                (entry) => String(entry?.zoneId || "") === nextZoneId,
              )?.rank,
            ) || 0,
          originalData: {
            ...(item.originalData || {}),
            zoneId: nextZoneId || null,
            zone: selectedZoneOption?.name || item?.originalData?.zone || "",
          },
        }
      }),
    )

    try {
      const payload = { zoneId: nextZoneId || undefined }
      if (selectedZoneOption?.name) payload.zone = selectedZoneOption.name

      const response = await adminAPI.updateRestaurant(restaurantId, payload)
      const updatedRestaurant = response?.data?.data?.restaurant || response?.data?.data

      setRestaurants((prev) =>
        prev.map((item) => {
          if ((item?._id || item?.id) !== restaurantId) return item
          return {
            ...item,
            zone:
              selectedZoneOption?.name ||
              updatedRestaurant?.zone?.name ||
              updatedRestaurant?.zoneName ||
              item.zone,
            zoneRank:
              Number(
                (Array.isArray(updatedRestaurant?.zoneRanks) ? updatedRestaurant.zoneRanks : []).find(
                  (entry) =>
                    String(entry?.zoneId || "") ===
                    String(
                      updatedRestaurant?.zoneId?._id ||
                        updatedRestaurant?.zoneId?.id ||
                        updatedRestaurant?.zoneId ||
                        nextZoneId,
                    ),
                )?.rank,
              ) || item.zoneRank || 0,
            originalData: updatedRestaurant || item.originalData,
          }
        }),
      )
    } catch (err) {
      console.error("Error updating restaurant zone:", err)
      setRestaurants(previousRestaurants)
      alert(err?.response?.data?.message || "Failed to update zone. Please try again.")
    } finally {
      setUpdatingZoneFor("")
    }
  }

  // Show full phone number without masking
  const formatPhone = (phone) => {
    const raw = String(phone || "").trim()
    if (!raw) return ""
    if (raw.toUpperCase() === "N/A") return "N/A"

    const digits = raw.replace(/\D/g, "")
    if (!digits) return raw

    // Keep a consistent India display in admin list while preserving non-India numbers as entered.
    if (digits.length === 10) return `+91 ${digits}`
    if (digits.length === 11 && digits.startsWith("0")) return `+91 ${digits.slice(1)}`
    if (digits.length === 12 && digits.startsWith("91")) return `+91 ${digits.slice(2)}`
    if (raw.startsWith("+")) return `+${digits}`

    return raw
  }

  const handleToggleAcceptingOrders = async (restaurantId) => {
    const restaurant = restaurants.find((item) => item._id === restaurantId || item.id === restaurantId)
    if (!restaurant) {
      console.error("Restaurant not found for accepting-orders toggle")
      return
    }

    const currentValue =
      typeof restaurant.manualIsAcceptingOrders === "boolean"
        ? restaurant.manualIsAcceptingOrders
        : Boolean(restaurant.isAcceptingOrders)
    const nextValue = !currentValue

    setRestaurants((prev) =>
      prev.map((item) =>
        item._id === restaurantId || item.id === restaurantId
          ? {
              ...item,
              manualIsAcceptingOrders: nextValue,
              isAcceptingOrders: nextValue && Boolean(item.isWithinOutletSlot),
              originalData: {
                ...(item.originalData || {}),
                isWithinOutletSlot: item.isWithinOutletSlot,
                manualIsAcceptingOrders: nextValue,
                isAcceptingOrders: nextValue,
              },
            }
          : item,
      ),
    )

    try {
      await adminAPI.updateRestaurant(restaurant._id || restaurant.id, {
        isAcceptingOrders: nextValue,
      })
    } catch (err) {
      console.error("Error updating accepting orders:", err)
      setRestaurants((prev) =>
        prev.map((item) =>
          item._id === restaurantId || item.id === restaurantId
            ? {
                ...item,
                manualIsAcceptingOrders: currentValue,
                isAcceptingOrders: currentValue && Boolean(item.isWithinOutletSlot),
                originalData: {
                  ...(item.originalData || {}),
                  isWithinOutletSlot: item.isWithinOutletSlot,
                  manualIsAcceptingOrders: currentValue,
                  isAcceptingOrders: currentValue,
                },
              }
            : item,
        ),
      )
      alert(err?.response?.data?.message || "Failed to update accepting orders. Please try again.")
    }
  }

  const getRestaurantZoneRank = (restaurant) => {
    const assignedZoneId = getRestaurantAssignedZoneId(restaurant)
    if (!assignedZoneId) return 0

    const zoneRanks = Array.isArray(restaurant?.originalData?.zoneRanks)
      ? restaurant.originalData.zoneRanks
      : []

    return Number(
      zoneRanks.find((entry) => String(entry?.zoneId || "") === assignedZoneId)?.rank,
    ) || Number(restaurant?.zoneRank || 0) || 0
  }

  const getZoneRankDraftValue = (restaurant) => {
    const restaurantId = String(restaurant?._id || restaurant?.id || "")
    if (Object.prototype.hasOwnProperty.call(zoneRankDrafts, restaurantId)) {
      return zoneRankDrafts[restaurantId]
    }
    const currentRank = getRestaurantZoneRank(restaurant)
    return currentRank > 0 ? String(currentRank) : ""
  }

  const handleInlineZoneRankSave = async (restaurant) => {
    const restaurantId = String(restaurant?._id || restaurant?.id || "")
    const assignedZoneId = getRestaurantAssignedZoneId(restaurant)
    const rawDraft = String(zoneRankDrafts[restaurantId] ?? getRestaurantZoneRank(restaurant) ?? "").trim()
    const nextRank = rawDraft === "" ? 0 : Number(rawDraft)
    const previousRank = getRestaurantZoneRank(restaurant)

    if (!assignedZoneId || !Number.isFinite(nextRank) || nextRank < 0 || nextRank === previousRank) {
      return
    }

    setUpdatingZoneRankFor(restaurantId)
    setRestaurants((prev) =>
      prev.map((item) =>
        String(item?._id || item?.id || "") === restaurantId
          ? {
              ...item,
              zoneRank: nextRank,
              originalData: {
                ...(item.originalData || {}),
                zoneRanks: [
                  ...((Array.isArray(item?.originalData?.zoneRanks) ? item.originalData.zoneRanks : []).filter(
                    (entry) => String(entry?.zoneId || "") !== assignedZoneId,
                  )),
                  { zoneId: assignedZoneId, rank: nextRank },
                ],
              },
            }
          : item,
      ),
    )

    try {
      const response = await adminAPI.updateRestaurant(restaurantId, {
        zoneId: assignedZoneId,
        zoneRank: nextRank,
      })
      const updatedRestaurant = response?.data?.data?.restaurant || response?.data?.data

      setRestaurants((prev) =>
        prev.map((item) =>
          String(item?._id || item?.id || "") === restaurantId
            ? {
                ...item,
                zoneRank:
                  Number(
                    (Array.isArray(updatedRestaurant?.zoneRanks) ? updatedRestaurant.zoneRanks : []).find(
                      (entry) => String(entry?.zoneId || "") === assignedZoneId,
                    )?.rank,
                  ) || nextRank,
                originalData: updatedRestaurant || item.originalData,
              }
            : item,
        ),
      )
    } catch (err) {
      console.error("Error updating restaurant zone rank:", err)
      setRestaurants((prev) =>
        prev.map((item) =>
          String(item?._id || item?.id || "") === restaurantId
            ? {
                ...item,
                zoneRank: previousRank,
              }
            : item,
        ),
      )
      setZoneRankDrafts((prev) => ({ ...prev, [restaurantId]: previousRank > 0 ? String(previousRank) : "" }))
      alert(err?.response?.data?.message || "Failed to update zone rank. Please try again.")
    } finally {
      setUpdatingZoneRankFor("")
    }
  }

  const renderStars = (rating) => {
    return "★".repeat(rating) + "☆".repeat(5 - rating)
  }

  // Handle view restaurant details
  const handleViewDetails = async (restaurant) => {
    setSelectedRestaurant(restaurant)
    setLoadingDetails(true)
    setRestaurantDetails(null)
    
    try {
      // First, use original data if available (has all details)
      if (restaurant.originalData) {
        console.log("Using original restaurant data:", restaurant.originalData)
        setRestaurantDetails(normalizeRestaurantRecord(restaurant.originalData))
        setLoadingDetails(false)
        return
      }
      
      // Try to fetch full restaurant details from API
      // Use _id if available, otherwise use id or restaurantId
      const restaurantId = restaurant._id || restaurant.id || restaurant.restaurantId
      let response = null
      
      if (restaurantId) {
        try {
          // Try admin API first if it exists
          if (adminAPI.getRestaurantById) {
            response = await adminAPI.getRestaurantById(restaurantId)
          }
        } catch (err) {
          console.log("Admin API failed, trying restaurant API:", err)
        }
        
        // Fallback to regular restaurant API
        if (!response || !response?.data?.success) {
          try {
            response = await restaurantAPI.getRestaurantById(restaurantId)
          } catch (err) {
            console.log("Restaurant API also failed:", err)
          }
        }
      }
      
      // Check response structure
      if (response?.data?.success) {
        const data = response.data.data
        // Handle different response structures
        if (data?.restaurant) {
          setRestaurantDetails(normalizeRestaurantRecord(data.restaurant))
        } else if (data) {
          setRestaurantDetails(normalizeRestaurantRecord(data))
        } else {
          // Fallback to restaurant data from list
          setRestaurantDetails(restaurant)
        }
      } else {
        // Use the restaurant data we already have
        console.log("Using restaurant data from list:", restaurant)
        setRestaurantDetails(normalizeRestaurantRecord(restaurant))
      }
    } catch (err) {
      console.error("Error fetching restaurant details:", err)
      // Use the restaurant data we already have
      setRestaurantDetails(normalizeRestaurantRecord(restaurant))
    } finally {
      setLoadingDetails(false)
    }
  }

  const closeDetailsModal = () => {
    setSelectedRestaurant(null)
    setRestaurantDetails(null)
  }

  const handleEditRestaurant = async (restaurant) => {
    try {
      let restaurantData = restaurant?.originalData
      const hasFullOutletTimings =
        Array.isArray(restaurantData?.outletTimings) &&
        restaurantData.outletTimings.length > 0

      if (!restaurantData?._id || !hasFullOutletTimings) {
        const response = await adminAPI.getRestaurantById(restaurant._id || restaurant.id)
        restaurantData = response?.data?.data?.restaurant || response?.data?.data || restaurant
      }

      restaurantData = normalizeRestaurantRecord(restaurantData)
      const resolvedLocation = resolveRestaurantLocation(restaurantData)
      const explicitZoneId = String(
        restaurantData?.zoneId?._id ||
        restaurantData?.zoneId?.id ||
        restaurantData?.zoneId ||
        restaurantData?.zone?._id ||
        restaurantData?.zone?.id ||
        restaurantData?.zone ||
        "",
      ).trim()
      const lat = Number(resolvedLocation?.latitude)
      const lng = Number(resolvedLocation?.longitude)
      const inferredZoneId =
        explicitZoneId ||
        (Number.isFinite(lat) && Number.isFinite(lng)
          ? String(
              (
                (Array.isArray(zones) ? zones : []).find(
                  (zone) =>
                    Array.isArray(zone?.coordinates) &&
                    zone.coordinates.length >= 3 &&
                    isPointInPolygon(lat, lng, zone.coordinates),
                )?._id ||
                (Array.isArray(zones) ? zones : []).find(
                  (zone) =>
                    Array.isArray(zone?.coordinates) &&
                    zone.coordinates.length >= 3 &&
                    isPointInPolygon(lat, lng, zone.coordinates),
                )?.id ||
                ""
              ),
            ).trim()
          : "")
      setEditingRestaurant(restaurantData)
      setEditRestaurantImageFile(null)
      setEditRestaurantImagePreview(restaurantData?.profileImage?.url || restaurantData?.logo || "")
      setEditForm({
        name: restaurantData?.name || "",
        ownerName: restaurantData?.ownerName || "",
        ownerPhone: restaurantData?.ownerPhone || restaurantData?.phone || "",
        ownerEmail: restaurantData?.ownerEmail || restaurantData?.email || "",
        zoneId: inferredZoneId,
        addressLine1: resolvedLocation?.addressLine1 || "",
        addressLine2: resolvedLocation?.addressLine2 || "",
        area: resolvedLocation?.area || "",
        city: resolvedLocation?.city || "",
        state: resolvedLocation?.state || "",
        pincode: resolvedLocation?.pincode || resolvedLocation?.zipCode || "",
        latitude: Number.isFinite(Number(resolvedLocation?.latitude))
          ? Number(resolvedLocation.latitude).toFixed(6)
          : "",
        longitude: Number.isFinite(Number(resolvedLocation?.longitude))
          ? Number(resolvedLocation.longitude).toFixed(6)
          : "",
        address: formatRestaurantAddress(restaurantData),
        outletTimings: normalizeOutletTimingsForEditor(restaurantData?.outletTimings || [], restaurantData),
      })
      setEditRestaurantDialog(true)
    } catch (err) {
      console.error("Error loading restaurant for edit:", err)
      alert("Failed to load restaurant details for editing")
    }
  }

  const handleRestaurantImageSelection = (event) => {
    const file = event.target.files?.[0]
    if (!file) return

    if (!file.type?.startsWith("image/")) {
      alert("Please select an image file")
      return
    }

    if (file.size > 10 * 1024 * 1024) {
      alert("Please select an image smaller than 10MB")
      return
    }

    const previewUrl = URL.createObjectURL(file)
    setEditRestaurantImageFile(file)
    setEditRestaurantImagePreview(previewUrl)
  }

  const handleSaveRestaurantEdit = async () => {
    if (!editingRestaurant?._id) return

    const lat = Number(editForm.latitude)
    const lng = Number(editForm.longitude)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      alert("Please select a valid map location")
      return
    }

    try {
      setSavingEditRestaurant(true)
      let uploadedProfileImage = null
      const outletTimingsPayload = buildOutletTimingsPayloadFromEditor(editForm.outletTimings)

      if (editRestaurantImageFile) {
        setUploadingRestaurantImage(true)
        const uploadResponse = await uploadAPI.uploadMedia(editRestaurantImageFile, {
          folder: "mobasket/restaurants",
        })
        uploadedProfileImage = uploadResponse?.data?.data || null
      }

      const payload = {
        name: editForm.name,
        ownerName: editForm.ownerName,
        ownerPhone: editForm.ownerPhone,
        ownerEmail: editForm.ownerEmail,
        zoneId: editForm.zoneId || undefined,
        location: {
          addressLine1: editForm.addressLine1,
          addressLine2: editForm.addressLine2,
          area: editForm.area,
          city: editForm.city,
          state: editForm.state,
          pincode: editForm.pincode,
          zipCode: editForm.pincode,
          postalCode: editForm.pincode,
          address:
            editForm.address ||
            [editForm.addressLine1, editForm.area, editForm.city, editForm.state, editForm.pincode]
              .filter(Boolean)
              .join(", "),
          formattedAddress:
            editForm.address ||
            [editForm.addressLine1, editForm.area, editForm.city, editForm.state, editForm.pincode]
              .filter(Boolean)
              .join(", "),
          latitude: lat,
          longitude: lng,
          coordinates: [lng, lat],
        },
      }
      const selectedZoneOption = zoneOptions.find((zone) => zone.id === String(editForm.zoneId || "").trim())
      if (selectedZoneOption?.name) {
        payload.zone = selectedZoneOption.name
      }

      if (uploadedProfileImage?.url) {
        payload.profileImage = {
          url: uploadedProfileImage.url,
          publicId: uploadedProfileImage.publicId || "",
        }
      }

      await adminAPI.updateRestaurant(editingRestaurant._id, payload)
      await adminAPI.updateRestaurant(editingRestaurant._id, {
        outletTimings: outletTimingsPayload,
      })
      const response = await adminAPI.getRestaurantById(editingRestaurant._id)
      const updatedRestaurant = response?.data?.data?.restaurant || response?.data?.data

      setRestaurants((prev) =>
        prev.map((restaurant) =>
          restaurant._id === editingRestaurant._id
            ? {
                ...restaurant,
                name: updatedRestaurant?.name || restaurant.name,
                ownerName: updatedRestaurant?.ownerName || restaurant.ownerName,
                ownerPhone: updatedRestaurant?.ownerPhone || updatedRestaurant?.phone || restaurant.ownerPhone,
                zone:
                  selectedZoneOption?.name ||
                  updatedRestaurant?.zone?.name ||
                  updatedRestaurant?.zoneName ||
                  updatedRestaurant?.location?.area ||
                  updatedRestaurant?.location?.city ||
                  restaurant.zone,
                cuisine:
                  Array.isArray(updatedRestaurant?.cuisines) && updatedRestaurant.cuisines.length > 0
                    ? updatedRestaurant.cuisines[0]
                    : (updatedRestaurant?.cuisine || restaurant.cuisine),
                logo: updatedRestaurant?.profileImage?.url || updatedRestaurant?.logo || restaurant.logo,
                address: formatRestaurantAddress(updatedRestaurant || restaurant.originalData),
                originalData: updatedRestaurant || restaurant.originalData,
              }
            : restaurant
        )
      )

      if (selectedRestaurant?._id === editingRestaurant._id) {
        const normalizedUpdated = normalizeRestaurantRecord(updatedRestaurant || restaurantDetails || {})
        setRestaurantDetails(normalizedUpdated)
        setSelectedRestaurant((prevSelected) => ({
          ...(prevSelected || {}),
          ...normalizedUpdated,
        }))
      }

      setEditRestaurantDialog(false)
      setEditingRestaurant(null)
      setEditRestaurantImageFile(null)
      setEditRestaurantImagePreview("")
      alert("Restaurant updated successfully")
    } catch (err) {
      console.error("Error updating restaurant:", err)
      alert(err?.response?.data?.message || "Failed to update restaurant")
    } finally {
      setSavingEditRestaurant(false)
      setUploadingRestaurantImage(false)
    }
  }

  // Handle ban/unban restaurant
  const handleBanRestaurant = (restaurant) => {
    const isBanned = !restaurant.status
    setBanConfirmDialog({
      restaurant,
      action: isBanned ? 'unban' : 'ban'
    })
  }

  const confirmBanRestaurant = async () => {
    if (!banConfirmDialog) return
    
    const { restaurant, action } = banConfirmDialog
    const isBanning = action === 'ban'
    const newStatus = !isBanning // false for ban, true for unban
    
    try {
      setBanning(true)
      const restaurantId = restaurant._id || restaurant.id
      
      // Update restaurant status via API
      try {
        await adminAPI.updateRestaurantStatus(restaurantId, newStatus)
        
        // Update local state on success
        setRestaurants(prevRestaurants => 
          prevRestaurants.map(r => 
            r.id === restaurant.id || r._id === restaurant._id
              ? { ...r, status: newStatus }
              : r
          )
        )
        
        // Close dialog
        setBanConfirmDialog(null)
        
        // Show success message
        console.log(`Restaurant ${isBanning ? 'banned' : 'unbanned'} successfully`)
      } catch (apiErr) {
        console.error("API Error:", apiErr)
        // If API fails, still update locally for better UX
        setRestaurants(prevRestaurants => 
          prevRestaurants.map(r => 
            r.id === restaurant.id || r._id === restaurant._id
              ? { ...r, status: newStatus }
              : r
          )
        )
        setBanConfirmDialog(null)
        alert(`Restaurant ${isBanning ? 'banned' : 'unbanned'} locally. Please check backend connection.`)
      }
      
    } catch (err) {
      console.error("Error banning/unbanning restaurant:", err)
      alert(`Failed to ${action} restaurant. Please try again.`)
    } finally {
      setBanning(false)
    }
  }

  const cancelBanRestaurant = () => {
    setBanConfirmDialog(null)
  }

  // Handle delete restaurant
  const handleDeleteRestaurant = (restaurant) => {
    setDeleteConfirmDialog({ restaurant })
  }

  const confirmDeleteRestaurant = async () => {
    if (!deleteConfirmDialog) return
    
    const { restaurant } = deleteConfirmDialog
    
    try {
      setDeleting(true)
      const restaurantId = restaurant._id || restaurant.id
      
      // Delete restaurant via API
      try {
        await adminAPI.deleteRestaurant(restaurantId)
        
        // Remove from local state on success.
        setRestaurants(prevRestaurants => 
          prevRestaurants.filter(r => 
            r.id !== restaurant.id && r._id !== restaurant._id
          )
        )
        
        // Close dialog
        setDeleteConfirmDialog(null)
        
        // Show success message
        alert(`Restaurant "${restaurant.name}" deleted successfully!`)
      } catch (apiErr) {
        console.error("API Error:", apiErr)
        alert(apiErr.response?.data?.message || "Failed to delete restaurant. Please try again.")
      }
      
    } catch (err) {
      console.error("Error deleting restaurant:", err)
      alert("Failed to delete restaurant. Please try again.")
    } finally {
      setDeleting(false)
    }
  }

  const cancelDeleteRestaurant = () => {
    setDeleteConfirmDialog(null)
  }

  // Handle export functionality
  const handleExport = () => {
    const dataToExport = filteredRestaurants.length > 0 ? filteredRestaurants : restaurants
    const filename = "restaurants_list"
    exportRestaurantsToPDF(dataToExport, filename)
  }

  return (
    <div className="p-4 lg:p-6 bg-slate-50 min-h-screen">
      <div className="max-w-7xl mx-auto">
        {/* Page Header */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-slate-900">
                {entityLabelPlural} List
              </h1>
            </div>

          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          {/* Total Restaurants */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-600 mb-1">
                  Total {entityLabelPlural.toLowerCase()}
                </p>
                <p className="text-2xl font-bold text-slate-900">{totalRestaurants}</p>
              </div>
              <div className="w-12 h-12 rounded-lg bg-blue-100 flex items-center justify-center">
                <img src={locationIcon} alt="Location" className="w-8 h-8" />
              </div>
            </div>
          </div>

          {/* Active Restaurants */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-600 mb-1">
                  Active {entityLabelPlural.toLowerCase()}
                </p>
                <p className="text-2xl font-bold text-slate-900">{activeRestaurants}</p>
              </div>
              <div className="w-12 h-12 rounded-lg bg-green-100 flex items-center justify-center">
                <img src={restaurantIcon} alt="Restaurant" className="w-8 h-8" />
              </div>
            </div>
          </div>

          {/* Inactive Restaurants */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-600 mb-1">
                  Inactive {entityLabelPlural.toLowerCase()}
                </p>
                <p className="text-2xl font-bold text-slate-900">{inactiveRestaurants}</p>
              </div>
              <div className="w-12 h-12 rounded-lg bg-red-100 flex items-center justify-center">
                <img src={inactiveIcon} alt="Inactive" className="w-8 h-8" />
              </div>
            </div>
          </div>
        </div>

        {/* Restaurants List Section */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
            <h2 className="text-xl font-bold text-slate-900">{entityLabelPlural} List</h2>

            <div className="flex items-center gap-3">
              <button
                onClick={() => navigate("/admin/restaurants/add")}
                className="px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-2 transition-all"
              >
                <Plus className="w-4 h-4" />
                <span>Add {entityLabel}</span>
              </button>
              <select
                value={filters.all}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, all: e.target.value }))
                }
                className="px-3 py-2.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="All">All Status</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
              <select
                value={filters.zone}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, zone: e.target.value }))
                }
                className="px-3 py-2.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="">All Zones</option>
                {zoneOptions.map((zone) => (
                  <option key={zone.id} value={zone.id}>
                    {zone.name}
                  </option>
                ))}
              </select>
              <div className="relative flex-1 sm:flex-initial min-w-[250px]">
                <input
                  type="text"
                  placeholder={`Search by ${entityLabel} name`}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10 pr-4 py-2.5 w-full text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              </div>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-2 transition-all">
                    <Download className="w-4 h-4" />
                    <span>Export</span>
                    <ChevronDown className="w-3 h-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 bg-white border border-slate-200 rounded-lg shadow-lg z-50 animate-in fade-in-0 zoom-in-95 duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
                  <DropdownMenuLabel>Export Format</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleExport} className="cursor-pointer flex items-center gap-2">
                    <FileText className="w-4 h-4" />
                    PDF
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <div className="mb-6 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">
              Pocket Balance
            </p>
            <p className="mt-1 text-2xl font-bold text-emerald-900">{formatCurrency(totalPocketBalance)}</p>
            <p className="mt-1 text-sm text-emerald-800">
              Total available balance for the {filteredRestaurants.length} visible {entityLabelPlural.toLowerCase()}.
            </p>
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            {loading ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
                <span className="ml-3 text-slate-600">Loading restaurants...</span>
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center py-20">
                <p className="text-lg font-semibold text-red-600 mb-1">Error Loading Data</p>
                <p className="text-sm text-slate-500">{error}</p>
              </div>
            ) : (
              <table className="w-full min-w-[1500px] table-fixed">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="w-16 px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <div className="flex items-center gap-1">
                        <span>SL</span>
                      </div>
                    </th>
                    <th className="w-[280px] px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <div className="flex items-center gap-1">
                        <span>Restaurant Info</span>
                      </div>
                    </th>
                    <th className="w-[220px] px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <div className="flex items-center gap-1">
                        <span>Owner Info</span>
                      </div>
                    </th>
                    <th className="w-[360px] px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <div className="flex items-center gap-1">
                        <span>Zone</span>
                      </div>
                    </th>
                    <th className="w-[180px] px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <div className="flex items-center gap-1">
                        <span>Cuisine</span>
                      </div>
                    </th>
                    <th className="w-[220px] px-6 py-4 text-right text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <div className="flex items-center justify-end gap-1">
                        <span>Pocket Balance</span>
                      </div>
                    </th>
                    <th className="w-[170px] px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <div className="flex items-center gap-1">
                        <span>Accepting Orders</span>
                      </div>
                    </th>
                    <th className="w-[120px] px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <div className="flex items-center gap-1">
                        <span>Status</span>
                      </div>
                    </th>
                    <th className="w-[140px] px-6 py-4 text-center text-[10px] font-bold text-slate-700 uppercase tracking-wider">Action</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-slate-100">
                  {filteredRestaurants.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-6 py-20 text-center">
                        <div className="flex flex-col items-center justify-center">
                          <p className="text-lg font-semibold text-slate-700 mb-1">No Data Found</p>
                          <p className="text-sm text-slate-500">No restaurants match your search</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    paginatedRestaurants.map((restaurant, index) => (
                      <tr
                        key={restaurant.id}
                        className="hover:bg-slate-50 transition-colors"
                      >
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className="text-sm font-medium text-slate-700">{(currentPage - 1) * pageSize + index + 1}</span>
                        </td>
                        <td className="px-6 py-4 align-top">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-100 flex items-center justify-center flex-shrink-0">
                              <img
                                src={restaurant.logo}
                                alt={restaurant.name}
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  e.target.src = buildImageFallback(40, "RES")
                                }}
                              />
                            </div>
                            <div className="flex flex-col">
                              <span className="text-sm font-medium text-slate-900">{restaurant.name}</span>
                              <span className="text-xs text-slate-500">ID #{formatRestaurantId(restaurant.originalData?.restaurantId || restaurant.originalData?._id || restaurant._id || restaurant.id)}</span>
                              <span className="text-xs text-slate-500">{renderStars(restaurant.rating)}</span>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4 align-top">
                          <div className="flex flex-col">
                            <span className="text-sm font-medium text-slate-900">{restaurant.ownerName}</span>
                            <span className="text-xs text-slate-500">{formatPhone(restaurant.ownerPhone)}</span>
                          </div>
                        </td>
                        <td className="px-6 py-4 align-top">
                          <div className="w-full max-w-[320px] space-y-2">
                            <select
                              value={getRestaurantAssignedZoneId(restaurant)}
                              onChange={(e) => handleInlineZoneAssign(restaurant, e.target.value)}
                              disabled={updatingZoneFor === String(restaurant._id || restaurant.id)}
                              className="w-full px-2.5 py-1.5 text-sm rounded-md border border-slate-300 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
                            >
                              <option value="">Unassigned</option>
                              {zoneOptions.map((zone) => (
                                <option key={zone.id} value={zone.id}>
                                  {zone.name}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              min="0"
                              placeholder="Zone rank"
                              value={getZoneRankDraftValue(restaurant)}
                              onChange={(e) =>
                                setZoneRankDrafts((prev) => ({
                                  ...prev,
                                  [String(restaurant._id || restaurant.id)]: e.target.value,
                                }))
                              }
                              onBlur={() => handleInlineZoneRankSave(restaurant)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault()
                                  e.currentTarget.blur()
                                }
                              }}
                              disabled={
                                !getRestaurantAssignedZoneId(restaurant) ||
                                updatingZoneRankFor === String(restaurant._id || restaurant.id)
                              }
                              className="w-full px-2.5 py-1.5 text-sm rounded-md border border-slate-300 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
                            />
                            {updatingZoneFor === String(restaurant._id || restaurant.id) ? (
                              <p className="mt-1 text-[11px] text-blue-600">Saving...</p>
                            ) : updatingZoneRankFor === String(restaurant._id || restaurant.id) ? (
                              <p className="mt-1 text-[11px] text-blue-600">Saving rank...</p>
                            ) : getRestaurantAssignedZoneId(restaurant) ? (
                              <p className="mt-1 text-[11px] text-slate-500">Lower rank shows earlier on the home page for this zone.</p>
                            ) : (
                              <p className="mt-1 text-[11px] text-slate-500">Assign a zone first, then set its rank.</p>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4 align-top">
                          <span className="block max-w-[150px] text-sm leading-5 text-slate-700 break-words">
                            {restaurant.cuisine}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right align-top">
                          <div className="flex flex-col items-end gap-2">
                            <span className="inline-flex items-center rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-700">
                              Pocket: {formatCurrency(getRestaurantPocketBalance(restaurant))}
                            </span>
                            <span className="inline-flex items-center rounded-full bg-blue-50 px-3 py-1 text-sm font-semibold text-blue-700">
                              Finance: {formatCurrency(getRestaurantFinanceBalance(restaurant))}
                            </span>
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap align-top">
                          <div className="flex items-center gap-3">
                            <span
                              className={`inline-flex min-w-[64px] items-center justify-center rounded-full px-3 py-1 text-xs font-semibold ${
                                restaurant.isAcceptingOrders
                                  ? "bg-emerald-50 text-emerald-700"
                                  : "bg-rose-50 text-rose-700"
                              }`}
                            >
                              {restaurant.isAcceptingOrders ? "Online" : "Offline"}
                            </span>
                            <button
                              onClick={() => handleToggleAcceptingOrders(restaurant._id || restaurant.id)}
                              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 ${
                                restaurant.manualIsAcceptingOrders ? "bg-emerald-600" : "bg-slate-300"
                              }`}
                              title={restaurant.manualIsAcceptingOrders ? "Turn accepting orders off" : "Turn accepting orders on"}
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                  restaurant.manualIsAcceptingOrders ? "translate-x-6" : "translate-x-1"
                                }`}
                              />
                            </button>
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap align-top">
                          <button
                            onClick={() => handleToggleStatus(restaurant.id)}
                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 ${
                              restaurant.status ? "bg-blue-600" : "bg-slate-300"
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                restaurant.status ? "translate-x-6" : "translate-x-1"
                              }`}
                            />
                          </button>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => handleViewDetails(restaurant)}
                              className="p-1.5 rounded text-blue-600 hover:bg-blue-50 transition-colors"
                              title="View Details"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleEditRestaurant(restaurant)}
                              className="p-1.5 rounded text-amber-600 hover:bg-amber-50 transition-colors"
                              title="Edit Restaurant"
                            >
                              <Settings className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleBanRestaurant(restaurant)}
                              className={`p-1.5 rounded transition-colors ${
                                !restaurant.status
                                  ? "text-green-600 hover:bg-green-50"
                                  : "text-red-600 hover:bg-red-50"
                              }`}
                              title={!restaurant.status ? "Unban Restaurant" : "Ban Restaurant"}
                            >
                              <ShieldX className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteRestaurant(restaurant)}
                              className="p-1.5 rounded text-red-600 hover:bg-red-50 transition-colors"
                              title="Delete Restaurant"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
          {/* Pagination */}
          {filteredRestaurants.length > 0 && (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-t border-slate-200 bg-white px-4 py-4 sm:px-6 mt-4 rounded-lg shadow-sm">
              <div className="flex items-center gap-2">
                <span className="text-sm text-slate-500">Show</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value))
                    setCurrentPage(1)
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm font-medium text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 cursor-pointer"
                >
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
                <span className="text-sm text-slate-500">per page</span>
              </div>
              
              <div className="flex flex-1 justify-between sm:hidden">
                <button
                  onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                  disabled={currentPage === 1}
                  className="relative inline-flex items-center rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Previous
                </button>
                <button
                  onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="relative ml-3 inline-flex items-center rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Next
                </button>
              </div>
              
              <div className="hidden sm:flex sm:flex-1 sm:items-center sm:justify-between sm:ml-4">
                <div>
                  <p className="text-sm text-slate-700">
                    Showing <span className="font-medium">{(currentPage - 1) * pageSize + 1}</span> to{" "}
                    <span className="font-medium">
                      {Math.min(currentPage * pageSize, filteredRestaurants.length)}
                    </span>{" "}
                    of <span className="font-medium">{filteredRestaurants.length}</span>{" "}
                    {entityLabelPlural.toLowerCase()}
                  </p>
                </div>
                {totalPages > 1 && (
                  <div>
                    <nav className="isolate inline-flex -space-x-px rounded-md shadow-sm" aria-label="Pagination">
                      <button
                        onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                        disabled={currentPage === 1}
                        className="relative inline-flex items-center rounded-l-md px-3 py-2 text-slate-500 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Previous
                      </button>
                      {/* Page Numbers */}
                      {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
                        <button
                          key={page}
                          onClick={() => setCurrentPage(page)}
                          className={`relative inline-flex items-center px-4 py-2 text-sm font-semibold focus:z-20 ${
                            currentPage === page
                              ? "z-10 bg-blue-600 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                              : "text-slate-900 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus:outline-offset-0"
                          }`}
                        >
                          {page}
                        </button>
                      ))}
                      <button
                        onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                        disabled={currentPage === totalPages}
                        className="relative inline-flex items-center rounded-r-md px-3 py-2 text-slate-500 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Next
                      </button>
                    </nav>
                  </div>
                )}
              </div>
            </div>
          )}

      </div>

      {/* Restaurant Details Modal */}
      {selectedRestaurant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm p-4" onClick={closeDetailsModal}>
          <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="sticky top-0 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
              <h2 className="text-2xl font-bold text-slate-900">Restaurant Details</h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleEditRestaurant(selectedRestaurant)}
                  className="px-3 py-1.5 text-sm font-medium text-slate-900 bg-white rounded-lg border border-slate-300 hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <Settings className="w-4 h-4 text-slate-700" />
                  Edit
                </button>
                <button
                  onClick={closeDetailsModal}
                  className="p-2 rounded-lg hover:bg-slate-100 transition-colors"
                >
                  <X className="w-5 h-5 text-slate-600" />
                </button>
              </div>
            </div>

            {/* Modal Content */}
            <div className="p-6">
              {loadingDetails && (
                <div className="flex items-center justify-center py-20">
                  <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
                  <span className="ml-3 text-slate-600">Loading details...</span>
                </div>
              )}
              {!loadingDetails && (restaurantDetails || selectedRestaurant) && (
                <div className="space-y-6">
                  {/* Restaurant Basic Info */}
                  <div className="flex items-start gap-6 pb-6 border-b border-slate-200">
                    <div className="w-24 h-24 rounded-lg overflow-hidden bg-slate-100 flex-shrink-0">
                      <img
                        src={restaurantDetails?.profileImage?.url || restaurantDetails?.logo || selectedRestaurant?.logo || selectedRestaurant?.originalData?.profileImage?.url || buildImageFallback(96, "RES")}
                        alt={restaurantDetails?.name || selectedRestaurant?.name || "Restaurant"}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          e.target.src = buildImageFallback(96, "RES")
                        }}
                      />
                    </div>
                    <div className="flex-1">
                      <h3 className="text-2xl font-bold text-slate-900 mb-2">
                        {restaurantDetails?.name || selectedRestaurant?.name || "N/A"}
                      </h3>
                      <div className="flex items-center gap-4 flex-wrap">
                        {(restaurantDetails?.ratings?.average || selectedRestaurant?.originalData?.ratings?.average) && (
                          <div className="flex items-center gap-1">
                            <Star className="w-4 h-4 fill-yellow-400 text-yellow-400" />
                            <span className="text-sm font-medium text-slate-700">
                              {(restaurantDetails?.ratings?.average || selectedRestaurant?.originalData?.ratings?.average || 0).toFixed(1)} ({(restaurantDetails?.ratings?.count || selectedRestaurant?.originalData?.ratings?.count || 0)} reviews)
                            </span>
                          </div>
                        )}
                        <div className="flex items-center gap-1 text-slate-600">
                          <Building2 className="w-4 h-4" />
                          <span className="text-sm">{formatRestaurantId(restaurantDetails?.restaurantId || restaurantDetails?._id || selectedRestaurant?.id || selectedRestaurant?._id)}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Owner Information */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Owner Information</h4>
                      <div className="space-y-3">
                        <div className="flex items-center gap-3">
                          <User className="w-5 h-5 text-slate-400" />
                          <div>
                            <p className="text-xs text-slate-500">Owner Name</p>
                            <p className="text-sm font-medium text-slate-900">
                              {restaurantDetails?.ownerName || selectedRestaurant?.ownerName || selectedRestaurant?.originalData?.ownerName || "N/A"}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <Phone className="w-5 h-5 text-slate-400" />
                          <div>
                            <p className="text-xs text-slate-500">Phone</p>
                            <p className="text-sm font-medium text-slate-900">
                              {formatPhone(
                                restaurantDetails?.ownerPhone ||
                                  restaurantDetails?.phone ||
                                  selectedRestaurant?.ownerPhone ||
                                  selectedRestaurant?.originalData?.ownerPhone ||
                                  selectedRestaurant?.originalData?.phone ||
                                  "N/A",
                              )}
                            </p>
                          </div>
                        </div>
                        {restaurantDetails?.ownerEmail && (
                          <div className="flex items-center gap-3">
                            <Mail className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Email</p>
                              <p className="text-sm font-medium text-slate-900">{restaurantDetails.ownerEmail}</p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Location & Contact */}
                    <div>
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Location & Contact</h4>
                      <div className="space-y-3">
                        {restaurantDetails?.location && (
                          <div className="flex items-start gap-3">
                            <MapPin className="w-5 h-5 text-slate-400 mt-0.5" />
                            <div>
                              <p className="text-xs text-slate-500">Address</p>
                              <p className="text-sm font-medium text-slate-900">
                                {restaurantDetails.location.addressLine1 || ""}
                                {restaurantDetails.location.addressLine2 && `, ${restaurantDetails.location.addressLine2}`}
                                {restaurantDetails.location.area && `, ${restaurantDetails.location.area}`}
                                {restaurantDetails.location.city && `, ${restaurantDetails.location.city}`}
                                {!restaurantDetails.location.addressLine1 && !restaurantDetails.location.area && !restaurantDetails.location.city && selectedRestaurant.zone}
                              </p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails?.primaryContactNumber && (
                          <div className="flex items-center gap-3">
                            <Phone className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Primary Contact</p>
                              <p className="text-sm font-medium text-slate-900">{formatPhone(restaurantDetails.primaryContactNumber)}</p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails?.email && (
                          <div className="flex items-center gap-3">
                            <Mail className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Restaurant Email</p>
                              <p className="text-sm font-medium text-slate-900">{restaurantDetails.email}</p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Cuisine & Timings */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Cuisine & Details</h4>
                      <div className="space-y-3">
                        <div>
                          <p className="text-xs text-slate-500 mb-1">Cuisines</p>
                          <div className="flex flex-wrap gap-2">
                            {restaurantDetails?.cuisines && Array.isArray(restaurantDetails.cuisines) && restaurantDetails.cuisines.length > 0 ? (
                              restaurantDetails.cuisines.map((cuisine, idx) => (
                                <span key={idx} className="px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-sm font-medium">
                                  {cuisine}
                                </span>
                              ))
                            ) : (
                              <span className="px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-sm font-medium">
                                {restaurantDetails?.cuisine || selectedRestaurant.cuisine || "N/A"}
                              </span>
                            )}
                          </div>
                        </div>
                        {restaurantDetails?.offer && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Current Offer</p>
                            <p className="text-sm font-medium text-green-600">{restaurantDetails.offer}</p>
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Timings & Status</h4>
                      <div className="space-y-3">
                        {restaurantDetails?.deliveryTimings && (
                          <div className="flex items-center gap-3">
                            <Clock className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Delivery Timings</p>
                              <p className="text-sm font-medium text-slate-900">
                                {restaurantDetails.deliveryTimings.openingTime || "N/A"} - {restaurantDetails.deliveryTimings.closingTime || "N/A"}
                              </p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails?.estimatedDeliveryTime && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Estimated Delivery Time</p>
                            <p className="text-sm font-medium text-slate-900">{restaurantDetails.estimatedDeliveryTime}</p>
                          </div>
                        )}
                        <div>
                          <p className="text-xs text-slate-500 mb-1">Status</p>
                          <span className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium ${
                            (restaurantDetails?.isActive !== false) ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                          }`}>
                            {(restaurantDetails?.isActive !== false) ? "Active" : "Inactive"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Registration Information */}
                  {(restaurantDetails?.createdAt || restaurantDetails?.updatedAt) && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Information</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                        {restaurantDetails.createdAt && (
                          <div className="flex items-center gap-3">
                            <Calendar className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500 mb-1">Registration Date & Time</p>
                              <p className="font-medium text-slate-900">
                                {new Date(restaurantDetails.createdAt).toLocaleString('en-IN', {
                                  year: 'numeric',
                                  month: 'long',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })}
                              </p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails.updatedAt && (
                          <div className="flex items-center gap-3">
                            <Calendar className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500 mb-1">Last Updated</p>
                              <p className="font-medium text-slate-900">
                                {new Date(restaurantDetails.updatedAt).toLocaleString('en-IN', {
                                  year: 'numeric',
                                  month: 'long',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })}
                              </p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails.restaurantId && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Restaurant ID</p>
                            <p className="font-medium text-slate-900">{formatRestaurantId(restaurantDetails.restaurantId)}</p>
                          </div>
                        )}
                        {getDisplaySlug(restaurantDetails) && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Slug</p>
                            <p className="font-medium text-slate-900">{getDisplaySlug(restaurantDetails)}</p>
                          </div>
                        )}
                        {restaurantDetails.phoneVerified !== undefined && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Phone Verified</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.phoneVerified ? "Yes" : "No"}</p>
                          </div>
                        )}
                        {restaurantDetails.signupMethod && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Signup Method</p>
                            <p className="font-medium text-slate-900 capitalize">{restaurantDetails.signupMethod}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Onboarding Step 1 Details */}
                  {restaurantDetails?.onboarding?.step1 && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Step 1 Details</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                        {restaurantDetails.onboarding.step1.restaurantName && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Restaurant Name (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step1.restaurantName}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.ownerName && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Owner Name (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step1.ownerName}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.ownerEmail && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Owner Email (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step1.ownerEmail}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.ownerPhone && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Owner Phone (at registration)</p>
                            <p className="font-medium text-slate-900">{formatPhone(restaurantDetails.onboarding.step1.ownerPhone)}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.primaryContactNumber && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Primary Contact (at registration)</p>
                            <p className="font-medium text-slate-900">{formatPhone(restaurantDetails.onboarding.step1.primaryContactNumber)}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.location && (
                          <div className="md:col-span-2">
                            <p className="text-xs text-slate-500 mb-1">Location (at registration)</p>
                            <p className="font-medium text-slate-900">
                              {restaurantDetails.onboarding.step1.location.addressLine1 || ""}
                              {restaurantDetails.onboarding.step1.location.addressLine2 && `, ${restaurantDetails.onboarding.step1.location.addressLine2}`}
                              {restaurantDetails.onboarding.step1.location.area && `, ${restaurantDetails.onboarding.step1.location.area}`}
                              {restaurantDetails.onboarding.step1.location.city && `, ${restaurantDetails.onboarding.step1.location.city}`}
                              {restaurantDetails.onboarding.step1.location.landmark && `, ${restaurantDetails.onboarding.step1.location.landmark}`}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Onboarding Step 2 Details */}
                  {restaurantDetails?.onboarding?.step2 && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Step 2 Details</h4>
                      <div className="space-y-4">
                        {restaurantDetails.onboarding.step2.cuisines && Array.isArray(restaurantDetails.onboarding.step2.cuisines) && restaurantDetails.onboarding.step2.cuisines.length > 0 && (
                          <div>
                            <p className="text-xs text-slate-500 mb-2">Cuisines (at registration)</p>
                            <div className="flex flex-wrap gap-2">
                              {restaurantDetails.onboarding.step2.cuisines.map((cuisine, idx) => (
                                <span key={idx} className="px-3 py-1 bg-purple-100 text-purple-700 rounded-full text-sm font-medium">
                                  {cuisine}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step2.deliveryTimings && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                            <div>
                              <p className="text-xs text-slate-500 mb-1">Opening Time (at registration)</p>
                              <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step2.deliveryTimings.openingTime || "N/A"}</p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500 mb-1">Closing Time (at registration)</p>
                              <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step2.deliveryTimings.closingTime || "N/A"}</p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step2.openDays && Array.isArray(restaurantDetails.onboarding.step2.openDays) && restaurantDetails.onboarding.step2.openDays.length > 0 && (
                          <div>
                            <p className="text-xs text-slate-500 mb-2">Open Days (at registration)</p>
                            <div className="flex flex-wrap gap-2">
                              {restaurantDetails.onboarding.step2.openDays.map((day, idx) => (
                                <span key={idx} className="px-3 py-1 bg-indigo-100 text-indigo-700 rounded-full text-sm font-medium capitalize">
                                  {day}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step2.profileImageUrl?.url && (
                          <div>
                            <p className="text-xs text-slate-500 mb-2">Profile Image (at registration)</p>
                            <a
                              href={restaurantDetails.onboarding.step2.profileImageUrl.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-block"
                            >
                              <img
                                src={restaurantDetails.onboarding.step2.profileImageUrl.url}
                                alt="Profile"
                                className="w-32 h-32 rounded-lg object-cover border border-slate-200 hover:border-blue-500 transition-colors"
                                onError={(e) => {
                                  e.target.src = buildImageFallback(128, "RES")
                                }}
                              />
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Onboarding Step 3 Details */}
                  {restaurantDetails?.onboarding?.step3 && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Step 3 Details</h4>
                      <div className="space-y-6">
                        {/* PAN Details */}
                        {restaurantDetails.onboarding.step3.pan && (
                          <div className="bg-slate-50 rounded-lg p-4">
                            <h5 className="font-semibold text-slate-900 mb-3 flex items-center gap-2">
                              <FileText className="w-4 h-4" />
                              PAN Details
                            </h5>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                              {restaurantDetails.onboarding.step3.pan.panNumber && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">PAN Number</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.pan.panNumber}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.pan.nameOnPan && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Name on PAN</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.pan.nameOnPan}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.pan.image?.url && (
                                <div className="md:col-span-2">
                                  <p className="text-xs text-slate-500 mb-2">PAN Document</p>
                                  <a
                                    href={restaurantDetails.onboarding.step3.pan.image.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700"
                                  >
                                    <ImageIcon className="w-4 h-4" />
                                    <span>View PAN Document</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* GST Details */}
                        {restaurantDetails.onboarding.step3.gst && (
                          <div className="bg-slate-50 rounded-lg p-4">
                            <h5 className="font-semibold text-slate-900 mb-3 flex items-center gap-2">
                              <FileText className="w-4 h-4" />
                              GST Details
                            </h5>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                              <div>
                                <p className="text-xs text-slate-500 mb-1">GST Registered</p>
                                <p className="font-medium text-slate-900">
                                  {restaurantDetails.onboarding.step3.gst.isRegistered ? "Yes" : "No"}
                                </p>
                              </div>
                              {restaurantDetails.onboarding.step3.gst.gstNumber && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">GST Number</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.gst.gstNumber}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.gst.legalName && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Legal Name</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.gst.legalName}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.gst.address && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">GST Address</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.gst.address}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.gst.image?.url && (
                                <div className="md:col-span-2">
                                  <p className="text-xs text-slate-500 mb-2">GST Document</p>
                                  <a
                                    href={restaurantDetails.onboarding.step3.gst.image.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700"
                                  >
                                    <ImageIcon className="w-4 h-4" />
                                    <span>View GST Document</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* FSSAI Details */}
                        {restaurantDetails.onboarding.step3.fssai && (
                          <div className="bg-slate-50 rounded-lg p-4">
                            <h5 className="font-semibold text-slate-900 mb-3 flex items-center gap-2">
                              <FileText className="w-4 h-4" />
                              FSSAI Details
                            </h5>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                              {restaurantDetails.onboarding.step3.fssai.registrationNumber && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">FSSAI Registration Number</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.fssai.registrationNumber}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.fssai.expiryDate && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">FSSAI Expiry Date</p>
                                  <p className="font-medium text-slate-900">
                                    {new Date(restaurantDetails.onboarding.step3.fssai.expiryDate).toLocaleDateString('en-IN', {
                                      year: 'numeric',
                                      month: 'long',
                                      day: 'numeric'
                                    })}
                                  </p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.fssai.image?.url && (
                                <div className="md:col-span-2">
                                  <p className="text-xs text-slate-500 mb-2">FSSAI Document</p>
                                  <a
                                    href={restaurantDetails.onboarding.step3.fssai.image.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700"
                                  >
                                    <ImageIcon className="w-4 h-4" />
                                    <span>View FSSAI Document</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Bank Details */}
                        {restaurantDetails.onboarding.step3.bank && (
                          <div className="bg-slate-50 rounded-lg p-4">
                            <h5 className="font-semibold text-slate-900 mb-3 flex items-center gap-2">
                              <CreditCard className="w-4 h-4" />
                              Bank Details
                            </h5>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                              {restaurantDetails.onboarding.step3.bank.accountNumber && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Account Number</p>
                                  <p className="font-medium text-slate-900">
                                    {restaurantDetails.onboarding.step3.bank.accountNumber}
                                  </p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.bank.ifscCode && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">IFSC Code</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.bank.ifscCode}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.bank.accountHolderName && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Account Holder Name</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.bank.accountHolderName}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.bank.accountType && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Account Type</p>
                                  <p className="font-medium text-slate-900 capitalize">{restaurantDetails.onboarding.step3.bank.accountType}</p>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Onboarding Step 4 Details */}
                  {restaurantDetails?.onboarding?.step4 && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Step 4 Details</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                        {restaurantDetails.onboarding.step4.estimatedDeliveryTime && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Estimated Delivery Time (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step4.estimatedDeliveryTime}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step4.distance && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Distance (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step4.distance}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step4.featuredDish && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Featured Dish (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step4.featuredDish}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step4.offer && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Offer (at registration)</p>
                            <p className="font-medium text-green-600">{restaurantDetails.onboarding.step4.offer}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Additional Information */}
                  {(getDisplaySlug(restaurantDetails) || restaurantDetails?.restaurantId || restaurantDetails?.phoneVerified !== undefined || restaurantDetails?.signupMethod) && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Additional Information</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                        {getDisplaySlug(restaurantDetails) && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Slug</p>
                            <p className="font-medium text-slate-900">{getDisplaySlug(restaurantDetails)}</p>
                          </div>
                        )}
                        {restaurantDetails?.restaurantId && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Restaurant ID</p>
                            <p className="font-medium text-slate-900">{formatRestaurantId(restaurantDetails.restaurantId)}</p>
                          </div>
                        )}
                        {restaurantDetails?.phoneVerified !== undefined && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Phone Verified</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.phoneVerified ? "Yes" : "No"}</p>
                          </div>
                        )}
                        {restaurantDetails?.signupMethod && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Signup Method</p>
                            <p className="font-medium text-slate-900 capitalize">{restaurantDetails.signupMethod}</p>
                          </div>
                        )}
                        {restaurantDetails?.onboarding?.completedSteps !== undefined && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Onboarding Steps Completed</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.completedSteps} / 4</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {!loadingDetails && !restaurantDetails && !selectedRestaurant && (
                <div className="flex flex-col items-center justify-center py-20">
                  <p className="text-lg font-semibold text-slate-700 mb-2">No Details Available</p>
                  <p className="text-sm text-slate-500">Unable to load restaurant details</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Restaurant Modal */}
      {editRestaurantDialog && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4"
          onClick={() => {
            if (!savingEditRestaurant) {
              setEditRestaurantDialog(false)
              setEditingRestaurant(null)
            }
          }}
        >
          <div
            className="bg-white rounded-xl shadow-2xl max-w-5xl w-full max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-white border-b px-6 py-4 flex items-center justify-between">
              <h2 className="text-xl font-bold text-slate-900">Edit Restaurant</h2>
              <button
                onClick={() => {
                  if (!savingEditRestaurant) {
                    setEditRestaurantDialog(false)
                    setEditingRestaurant(null)
                  }
                }}
                className="p-2 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              <div className="border border-slate-200 rounded-xl p-4">
                <h3 className="text-sm font-bold text-slate-900 mb-3">Restaurant Image</h3>
                <div className="flex items-center gap-4">
                  <img
                    src={editRestaurantImagePreview || editingRestaurant?.profileImage?.url || editingRestaurant?.logo || ""}
                    alt={editingRestaurant?.name || "Restaurant"}
                    className="w-20 h-20 rounded-lg object-cover bg-slate-100 border border-slate-200"
                  />
                  <div>
                    <label className="inline-flex items-center px-3 py-2 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 cursor-pointer">
                      Change Image
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleRestaurantImageSelection}
                        className="hidden"
                      />
                    </label>
                    <p className="mt-1.5 text-xs text-slate-500">PNG/JPG/WEBP, up to 10MB.</p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-600">Restaurant Name</label>
                  <input
                    type="text"
                    value={editForm.name}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, name: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">Owner Name</label>
                  <input
                    type="text"
                    value={editForm.ownerName}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, ownerName: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">Owner Phone</label>
                  <input
                    type="text"
                    value={editForm.ownerPhone}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, ownerPhone: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">Owner Email</label>
                  <input
                    type="email"
                    value={editForm.ownerEmail}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, ownerEmail: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">Assigned Zone</label>
                  <select
                    value={editForm.zoneId}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, zoneId: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="">Select zone</option>
                    {zoneOptions.map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zone.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="border-t pt-5">
                <h3 className="text-sm font-bold text-slate-900 mb-3">Address</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Address Line 1</label>
                    <input
                      type="text"
                      value={editForm.addressLine1}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, addressLine1: e.target.value }))}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Address Line 2</label>
                    <input
                      type="text"
                      value={editForm.addressLine2}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, addressLine2: e.target.value }))}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Area</label>
                    <input
                      type="text"
                      value={editForm.area}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, area: e.target.value }))}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">City</label>
                    <input
                      type="text"
                      value={editForm.city}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, city: e.target.value }))}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">State</label>
                    <input
                      type="text"
                      value={editForm.state}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, state: e.target.value }))}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Pincode</label>
                    <input
                      type="text"
                      value={editForm.pincode}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, pincode: e.target.value }))}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Latitude</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={editForm.latitude}
                      onChange={(e) => setEditCoordinates(e.target.value, editForm.longitude)}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Longitude</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={editForm.longitude}
                      onChange={(e) => setEditCoordinates(editForm.latitude, e.target.value)}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                </div>
              </div>

              <div className="border-t pt-5">
                <h3 className="text-sm font-bold text-slate-900 mb-3">Outlet Timings (Source of Truth)</h3>
                <div className="space-y-3">
                  {(Array.isArray(editForm.outletTimings) ? editForm.outletTimings : []).map((dayTiming) => (
                    <div key={dayTiming.day} className="rounded-lg border border-slate-200 p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <p className="text-sm font-semibold text-slate-800">{dayTiming.day}</p>
                        <label className="flex items-center gap-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={dayTiming.isOpen !== false}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                outletTimings: prev.outletTimings.map((entry) =>
                                  entry.day === dayTiming.day ? { ...entry, isOpen: e.target.checked } : entry,
                                ),
                              }))
                            }
                          />
                          Open
                        </label>
                      </div>

                      {dayTiming.isOpen !== false && (
                        <div className="space-y-2">
                          {dayTiming.slots.map((slot) => (
                            <div key={slot.id} className="flex items-center gap-2">
                              <input
                                type="time"
                                value={slot.start}
                                onChange={(e) =>
                                  setEditForm((prev) => ({
                                    ...prev,
                                    outletTimings: prev.outletTimings.map((entry) =>
                                      entry.day === dayTiming.day
                                        ? {
                                            ...entry,
                                            slots: entry.slots.map((s) =>
                                              s.id === slot.id ? { ...s, start: e.target.value } : s,
                                            ),
                                          }
                                        : entry,
                                    ),
                                  }))
                                }
                                className="rounded border border-slate-300 px-2 py-1 text-xs"
                              />
                              <span className="text-xs text-slate-500">to</span>
                              <input
                                type="time"
                                value={slot.end}
                                onChange={(e) =>
                                  setEditForm((prev) => ({
                                    ...prev,
                                    outletTimings: prev.outletTimings.map((entry) =>
                                      entry.day === dayTiming.day
                                        ? {
                                            ...entry,
                                            slots: entry.slots.map((s) =>
                                              s.id === slot.id ? { ...s, end: e.target.value } : s,
                                            ),
                                          }
                                        : entry,
                                    ),
                                  }))
                                }
                                className="rounded border border-slate-300 px-2 py-1 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setEditForm((prev) => ({
                                    ...prev,
                                    outletTimings: prev.outletTimings.map((entry) => {
                                      if (entry.day !== dayTiming.day) return entry
                                      if (entry.slots.length <= 1) return entry
                                      return {
                                        ...entry,
                                        slots: entry.slots.filter((s) => s.id !== slot.id),
                                      }
                                    }),
                                  }))
                                }
                                className="rounded border border-slate-300 px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                              >
                                Remove
                              </button>
                            </div>
                          ))}
                          {dayTiming.slots.length < 3 && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditForm((prev) => ({
                                  ...prev,
                                  outletTimings: prev.outletTimings.map((entry) =>
                                    entry.day === dayTiming.day
                                      ? {
                                          ...entry,
                                          slots: [
                                            ...entry.slots,
                                            {
                                              id: `${dayTiming.day}-${Date.now()}-${Math.random()}`,
                                              start: "09:00",
                                              end: "22:00",
                                            },
                                          ],
                                        }
                                      : entry,
                                  ),
                                }))
                              }
                              className="rounded border border-blue-300 px-2 py-1 text-xs text-blue-600 hover:bg-blue-50"
                            >
                              + Add Slot
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="border-t pt-5">
                <h3 className="text-sm font-bold text-slate-900 mb-2">Pin Location On Map</h3>
                <p className="text-xs text-slate-500 mb-3">
                  Click on map or drag marker to change pinpoint location. Address fields auto-update from map.
                </p>
                <div className="w-full h-80 rounded-lg border border-slate-300 overflow-hidden bg-slate-100">
                  <div ref={editMapRef} className="w-full h-full" />
                </div>
                {editMapLoading && (
                  <p className="mt-2 text-xs text-slate-500 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Loading map...
                  </p>
                )}
                {editMapError && <p className="mt-2 text-xs text-red-600">{editMapError}</p>}
              </div>
            </div>

            <div className="sticky bottom-0 bg-white border-t px-6 py-4 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={savingEditRestaurant}
                onClick={() => {
                  setEditRestaurantDialog(false)
                  setEditingRestaurant(null)
                }}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingEditRestaurant}
                onClick={handleSaveRestaurantEdit}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
              >
                {savingEditRestaurant ? (uploadingRestaurantImage ? "Uploading image..." : "Saving...") : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ban/Unban Confirmation Dialog */}
      {banConfirmDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4" onClick={cancelBanRestaurant}>
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <div className="p-6">
              <div className="flex items-center gap-4 mb-4">
                <div className={`w-12 h-12 rounded-full flex items-center justify-center ${
                  banConfirmDialog.action === 'ban' ? 'bg-red-100' : 'bg-green-100'
                }`}>
                  <AlertTriangle className={`w-6 h-6 ${
                    banConfirmDialog.action === 'ban' ? 'text-red-600' : 'text-green-600'
                  }`} />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    {banConfirmDialog.action === 'ban' ? 'Ban Restaurant' : 'Unban Restaurant'}
                  </h3>
                  <p className="text-sm text-slate-600">
                    {banConfirmDialog.restaurant.name}
                  </p>
                </div>
              </div>
              
              <p className="text-sm text-slate-700 mb-6">
                {banConfirmDialog.action === 'ban' 
                  ? 'Are you sure you want to ban this restaurant? They will not be able to receive orders or access their account.'
                  : 'Are you sure you want to unban this restaurant? They will be able to receive orders and access their account again.'
                }
              </p>

              <div className="flex items-center gap-3">
                <button
                  onClick={cancelBanRestaurant}
                  disabled={banning}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmBanRestaurant}
                  disabled={banning}
                  className={`flex-1 px-4 py-2.5 text-sm font-medium rounded-lg text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                    banConfirmDialog.action === 'ban'
                      ? 'bg-red-600 hover:bg-red-700'
                      : 'bg-green-600 hover:bg-green-700'
                  }`}
                >
                  {banning ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {banConfirmDialog.action === 'ban' ? 'Banning...' : 'Unbanning...'}
                    </span>
                  ) : (
                    banConfirmDialog.action === 'ban' ? 'Ban Restaurant' : 'Unban Restaurant'
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {deleteConfirmDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4" onClick={cancelDeleteRestaurant}>
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <div className="p-6">
              <div className="flex items-center gap-4 mb-4">
                <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center">
                  <Trash2 className="w-6 h-6 text-red-600" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Delete Restaurant</h3>
                  <p className="text-sm text-slate-600">
                    {deleteConfirmDialog.restaurant.name}
                  </p>
                </div>
              </div>
              
              <p className="text-sm text-slate-700 mb-6">
                Are you sure you want to delete this restaurant? This action cannot be undone and will permanently remove all restaurant data, including orders, menu items, and settings.
              </p>

              <div className="flex items-center gap-3">
                <button
                  onClick={cancelDeleteRestaurant}
                  disabled={deleting}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmDeleteRestaurant}
                  disabled={deleting}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {deleting ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Deleting...
                    </span>
                  ) : (
                    "Delete Restaurant"
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}


