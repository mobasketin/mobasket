import { useState, useEffect, useRef } from "react"
import { locationAPI, userAPI } from "@/lib/api"

function calculateDistanceMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180
  const R = 6371000
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

function normalizeAddressText(value) {
  return String(value || "").trim()
}

function isCoordinateAddressText(value) {
  return /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(normalizeAddressText(value))
}

function isIncompleteAddressData(locationLike = {}) {
  const formatted = normalizeAddressText(
    locationLike?.formattedAddress || locationLike?.address || ""
  )
  if (!formatted) return true
  if (formatted === "Select location" || formatted === "Current Location") return true
  if (isCoordinateAddressText(formatted)) return true

  const parts = formatted.split(",").map((part) => part.trim()).filter(Boolean)
  const hasPostalCode =
    /\b\d{6}\b/.test(formatted) ||
    Boolean(
      normalizeAddressText(
        locationLike?.postalCode || locationLike?.zipCode || locationLike?.pincode
      )
    )
  const hasStreetLevel =
    Boolean(normalizeAddressText(locationLike?.street)) ||
    Boolean(normalizeAddressText(locationLike?.streetNumber)) ||
    Boolean(normalizeAddressText(locationLike?.area)) ||
    Boolean(normalizeAddressText(locationLike?.additionalDetails)) ||
    /\broad\b|\bstreet\b|\blane\b|\bcolony\b|\bnagar\b|\bsector\b|\bphase\b|\bbuilding\b|\bfloor\b/i.test(formatted)
  const hasDistrictOnly = /\bdistrict\b/i.test(formatted) && !hasPostalCode && !hasStreetLevel

  if (hasDistrictOnly) return true
  if (parts.length < 4 && !hasPostalCode && !hasStreetLevel) return true
  return false
}

function mergeAddressFromPreferred(baseLocation = {}, preferredLocation = {}) {
  if (!preferredLocation || typeof preferredLocation !== "object") return baseLocation
  return {
    ...baseLocation,
    address: normalizeAddressText(preferredLocation?.address) || baseLocation?.address || "",
    formattedAddress:
      normalizeAddressText(preferredLocation?.formattedAddress) ||
      normalizeAddressText(preferredLocation?.address) ||
      baseLocation?.formattedAddress ||
      baseLocation?.address ||
      "",
    area: normalizeAddressText(preferredLocation?.area) || baseLocation?.area || "",
    city: normalizeAddressText(preferredLocation?.city) || baseLocation?.city || "",
    state: normalizeAddressText(preferredLocation?.state) || baseLocation?.state || "",
    postalCode:
      normalizeAddressText(preferredLocation?.postalCode || preferredLocation?.zipCode || preferredLocation?.pincode) ||
      baseLocation?.postalCode ||
      baseLocation?.zipCode ||
      "",
    zipCode:
      normalizeAddressText(preferredLocation?.zipCode || preferredLocation?.postalCode || preferredLocation?.pincode) ||
      baseLocation?.zipCode ||
      baseLocation?.postalCode ||
      "",
    street: normalizeAddressText(preferredLocation?.street) || baseLocation?.street || "",
    streetNumber:
      normalizeAddressText(preferredLocation?.streetNumber) || baseLocation?.streetNumber || "",
  }
}

function getSavedAddressLocation() {
  try {
    const rawAddresses = localStorage.getItem("userAddresses")
    if (!rawAddresses) return null

    const parsedAddresses = JSON.parse(rawAddresses)
    if (!Array.isArray(parsedAddresses) || parsedAddresses.length === 0) {
      return null
    }

    const selectedAddressId = String(localStorage.getItem("userSelectedAddressId") || "").trim()
    const fromSelectedId = selectedAddressId
      ? parsedAddresses.find((address) => {
        const addressId = String(address?.id || address?._id || "").trim()
        return Boolean(addressId) && addressId === selectedAddressId
      })
      : null

    const selectedAddress =
      fromSelectedId ||
      parsedAddresses.find((address) => address?.isDefault) || parsedAddresses[0]

    if (!selectedAddress || typeof selectedAddress !== "object") {
      return null
    }

    const coordinates = Array.isArray(selectedAddress?.location?.coordinates)
      ? selectedAddress.location.coordinates
      : Array.isArray(selectedAddress?.coordinates)
        ? selectedAddress.coordinates
        : null

    const latitude = Number(
      selectedAddress?.latitude ??
      selectedAddress?.lat ??
      selectedAddress?.location?.latitude ??
      selectedAddress?.location?.lat ??
      (coordinates ? coordinates[1] : undefined)
    )

    const longitude = Number(
      selectedAddress?.longitude ??
      selectedAddress?.lng ??
      selectedAddress?.location?.longitude ??
      selectedAddress?.location?.lng ??
      (coordinates ? coordinates[0] : undefined)
    )

    const formattedAddress = String(
      selectedAddress?.formattedAddress ||
      [
        selectedAddress?.addressLine1,
        selectedAddress?.street,
        selectedAddress?.area || selectedAddress?.location?.area,
        selectedAddress?.city || selectedAddress?.location?.city,
        selectedAddress?.state || selectedAddress?.location?.state,
        selectedAddress?.zipCode || selectedAddress?.postalCode || selectedAddress?.pincode,
      ].filter(Boolean).join(", ")
    ).trim()

    const address = String(
      selectedAddress?.address ||
      selectedAddress?.street ||
      selectedAddress?.addressLine1 ||
      formattedAddress
    ).trim()

    if (!formattedAddress) return null

    return {
      ...selectedAddress,
      latitude: Number.isFinite(latitude) ? latitude : undefined,
      longitude: Number.isFinite(longitude) ? longitude : undefined,
      city: selectedAddress?.city || selectedAddress?.location?.city || "",
      state: selectedAddress?.state || selectedAddress?.location?.state || "",
      area:
        selectedAddress?.area ||
        selectedAddress?.location?.area ||
        selectedAddress?.additionalDetails ||
        selectedAddress?.label ||
        "",
      address,
      formattedAddress,
      zipCode:
        selectedAddress?.zipCode ||
        selectedAddress?.postalCode ||
        selectedAddress?.pincode ||
        "",
      lastUpdated: Date.now(),
    }
  } catch {
    return null
  }
}

function getUserLocationSource() {
  try {
    return String(localStorage.getItem("userLocationSource") || "").trim().toLowerCase()
  } catch {
    return ""
  }
}

function setUserLocationSource(source) {
  try {
    localStorage.setItem("userLocationSource", String(source || "").trim().toLowerCase())
  } catch {
    // Ignore storage failures.
  }
}

export function useLocation() {
  const [location, setLocation] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [permissionGranted, setPermissionGranted] = useState(false)

  const watchIdRef = useRef(null)
  const updateTimerRef = useRef(null)
  const prevLocationCoordsRef = useRef({ latitude: null, longitude: null })
  const lastGeocodeRef = useRef({ ts: 0, latitude: null, longitude: null, addr: null })
  const lastDbWriteRef = useRef({ ts: 0, latitude: null, longitude: null, signature: "" })
  const dbUnavailableBackoffUntilRef = useRef(0)
  const ENABLE_GOOGLE_MAPS_REVERSE_GEOCODE = false
  const ENABLE_GOOGLE_PLACES_DETAILS = false
  const MIN_GEOCODE_INTERVAL_MS = 120000
  const MIN_GEOCODE_DISTANCE_M = 100
  const MIN_DB_WRITE_INTERVAL_MS = 30000
  const MIN_DB_WRITE_DISTANCE_M = 25
  const DB_UNAVAILABLE_BACKOFF_MS = 120000
  const LOCATION_STALE_MS = 15 * 60 * 1000

  useEffect(() => {
    const applySavedAddressLocation = () => {
      const locationSource = getUserLocationSource()
      // Respect explicit "Use current location" choice and avoid overwriting it
      // when addresses are refreshed in the background.
      if (locationSource === "current") return

      const savedAddressLocation = getSavedAddressLocation()
      if (!savedAddressLocation) return

      setUserLocationSource("saved")
      localStorage.setItem("userLocation", JSON.stringify(savedAddressLocation))
      window.dispatchEvent(new CustomEvent("userLocationChanged", { detail: savedAddressLocation }))
      setLocation(savedAddressLocation)
      setPermissionGranted(true)
      setLoading(false)
      setError(null)
      stopWatchingLocation()
    }

    const applyManualLocationSelection = (event) => {
      try {
        const detailLocation = event?.detail && typeof event.detail === "object" ? event.detail : null
        const storedLocation = detailLocation || JSON.parse(localStorage.getItem("userLocation") || "null")
        if (!storedLocation || typeof storedLocation !== "object") return

        setLocation(storedLocation)
        setPermissionGranted(true)
        setLoading(false)
        setError(null)
        stopWatchingLocation()
      } catch {
        // Ignore malformed payloads or storage parsing issues.
      }
    }

    const applyStorageLocationUpdate = (event) => {
      if (event?.key && event.key !== "userLocation") return
      applyManualLocationSelection()
    }

    window.addEventListener("userAddressesChanged", applySavedAddressLocation)
    window.addEventListener("userLocationChanged", applyManualLocationSelection)
    window.addEventListener("storage", applyStorageLocationUpdate)
    return () => {
      window.removeEventListener("userAddressesChanged", applySavedAddressLocation)
      window.removeEventListener("userLocationChanged", applyManualLocationSelection)
      window.removeEventListener("storage", applyStorageLocationUpdate)
    }
  }, [])

  /* ===================== DB UPDATE (LIVE LOCATION TRACKING) ===================== */
  const updateLocationInDB = async (locationData) => {
    try {
      const attemptTs = Date.now()
      if (attemptTs < dbUnavailableBackoffUntilRef.current) {
        return
      }

      // Check if location has placeholder values - don't save placeholders
      const hasPlaceholder = 
        locationData?.city === "Current Location" ||
        locationData?.address === "Select location" ||
        locationData?.formattedAddress === "Select location" ||
        (!locationData?.city && !locationData?.address && !locationData?.formattedAddress);
      
      if (hasPlaceholder || isIncompleteAddressData(locationData)) {
        return;
      }

      // Check if user is authenticated before trying to update DB
      const userToken = localStorage.getItem('user_accessToken') || localStorage.getItem('accessToken')
      if (!userToken || userToken === 'null' || userToken === 'undefined') {
        // User not logged in - skip DB update, just use localStorage
        return
      }

      // Prepare complete location data for database storage
      const locationPayload = {
        latitude: locationData.latitude,
        longitude: locationData.longitude,
        address: locationData.address || "",
        city: locationData.city || "",
        state: locationData.state || "",
        area: locationData.area || "",
        formattedAddress: locationData.formattedAddress || locationData.address || "",
        lastUpdated: locationData.lastUpdated || locationData.timestamp || Date.now(),
      }

      // Add optional fields if available
      if (locationData.accuracy !== undefined && locationData.accuracy !== null) {
        locationPayload.accuracy = locationData.accuracy
      }
      if (locationData.postalCode) {
        locationPayload.postalCode = locationData.postalCode
      }
      if (locationData.street) {
        locationPayload.street = locationData.street
      }
      if (locationData.streetNumber) {
        locationPayload.streetNumber = locationData.streetNumber
      }

      const payloadSignature = JSON.stringify({
        city: locationPayload.city || "",
        state: locationPayload.state || "",
        area: locationPayload.area || "",
        address: locationPayload.address || "",
        formattedAddress: locationPayload.formattedAddress || "",
      })
      const prevWrite = lastDbWriteRef.current
      const now = attemptTs
      let movedMeters = Number.POSITIVE_INFINITY
      if (
        typeof prevWrite.latitude === "number" &&
        typeof prevWrite.longitude === "number" &&
        typeof locationPayload.latitude === "number" &&
        typeof locationPayload.longitude === "number"
      ) {
        movedMeters = calculateDistanceMeters(
          prevWrite.latitude,
          prevWrite.longitude,
          locationPayload.latitude,
          locationPayload.longitude
        )
      }
      const withinWriteInterval = now - (prevWrite.ts || 0) < MIN_DB_WRITE_INTERVAL_MS
      const sameAddressSignature = prevWrite.signature === payloadSignature
      if (withinWriteInterval && movedMeters < MIN_DB_WRITE_DISTANCE_M && sameAddressSignature) {
        return
      }

      await userAPI.updateLocation(locationPayload)
      lastDbWriteRef.current = {
        ts: now,
        latitude: locationPayload.latitude,
        longitude: locationPayload.longitude,
        signature: payloadSignature
      }
    } catch (err) {
      // Only log unexpected errors; 429 is an expected throttle signal.
      if (err.response?.status === 429) {
        // Location update throttled - silently handle
      } else if (err.response?.status === 503) {
        dbUnavailableBackoffUntilRef.current = Date.now() + DB_UNAVAILABLE_BACKOFF_MS
      } else if (err.code !== "ERR_NETWORK" && err.response?.status !== 404 && err.response?.status !== 401) {
        // DB location update error - silently handle
      } else if (err.response?.status === 404 || err.response?.status === 401) {
        // 404 or 401 means user not authenticated or route doesn't exist
        // Silently skip - this is expected for non-authenticated users
      }
    }
  }

  // Google Places API removed - using OLA Maps only

  /* ===================== DIRECT REVERSE GEOCODE ===================== */
  const reverseGeocodeDirect = async (latitude, longitude) => {
    try {
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 3000) // Faster timeout

      const res = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`,
        { signal: controller.signal }
      )

      const data = await res.json()

      return {
        city: data.city || data.locality || "Unknown City",
        state: data.principalSubdivision || "",
        country: data.countryName || "",
        area: data.subLocality || "",
        address:
          data.formattedAddress ||
          `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
        formattedAddress:
          data.formattedAddress ||
          `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
        lastUpdated: Date.now(),
      }
    } catch {
      return {
        city: "Current Location",
        address: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
        formattedAddress: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
        lastUpdated: Date.now(),
      }
    }
  }

  /* ===================== GOOGLE MAPS REVERSE GEOCODE ===================== */
  const reverseGeocodeWithGoogleMaps = async (latitude, longitude) => {
    try {
      // Get Google Maps API key from backend database
      const { getGoogleMapsApiKey } = await import('@/lib/utils/googleMapsApiKey.js');
      const GOOGLE_MAPS_API_KEY = await getGoogleMapsApiKey();
      
      if (!GOOGLE_MAPS_API_KEY) {
        return reverseGeocodeDirect(latitude, longitude);
      }
      
      // Validate coordinates are in India range BEFORE fetching
      // India: Latitude 6.5° to 37.1° N, Longitude 68.7° to 97.4° E
      const isInIndiaRange = latitude >= 6.5 && latitude <= 37.1 && longitude >= 68.7 && longitude <= 97.4 && longitude > 0
      
      if (!isInIndiaRange || longitude < 0) {
        throw new Error("Coordinates outside India range")
      }
      
      // Use AbortController for proper timeout handling
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort();
      }, 20000); // 20 seconds timeout (increased from 15)
      
      let data;
      try {
        // ZOMATO-STYLE: Use Geocoding API with proper parameters for EXACT location
        // language=en for English, region=in for India (helps with better results)
        // result_type: prioritize premise > street_address > establishment > point_of_interest for exact location
        const response = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&key=${GOOGLE_MAPS_API_KEY}&language=en&region=in&result_type=premise|street_address|establishment|point_of_interest|route|sublocality`,
          { signal: controller.signal }
        );
        
        clearTimeout(timeoutId); // Clear timeout if request completes
        
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        data = await response.json();
      } catch (error) {
        clearTimeout(timeoutId); // Clear timeout on error
        if (error.name === 'AbortError') {
          console.error("❌ Google Maps API request was aborted due to timeout");
          throw new Error("Google Maps API timeout");
        }
        throw error;
      }
      
      // Check if response is valid
      if (!data) {
        console.error("❌ Google Maps API returned null/undefined response");
        throw new Error("Google Maps API returned null response");
      }
      
      // Log full response for debugging
      console.log("📦📦📦 Google Maps API Full Response:", {
        status: data.status,
        error_message: data.error_message,
        results_count: data.results?.length || 0,
        has_results: !!data.results && data.results.length > 0
      });
      
      // Check for API errors
      if (data.status === "REQUEST_DENIED") {
        console.error("❌❌❌ Google Maps API REQUEST_DENIED!");
        console.error("❌ Error message:", data.error_message);
        console.error("❌ Possible reasons:");
        console.error("   1. API key is invalid or missing");
        console.error("   2. Geocoding API is not enabled in Google Cloud Console");
        console.error("   3. Billing is not enabled");
        console.error("   4. API key restrictions are blocking the request");
        throw new Error(`Google Maps API REQUEST_DENIED: ${data.error_message || "Check API key and billing"}`);
      }
      
      if (data.status === "OVER_QUERY_LIMIT") {
        console.error("❌❌❌ Google Maps API OVER_QUERY_LIMIT!");
        console.error("❌ You have exceeded your quota. Check billing in Google Cloud Console");
        throw new Error("Google Maps API quota exceeded. Check billing.");
      }
      
      if (data.status === "ZERO_RESULTS") {
        throw new Error("No address found for these coordinates");
      }
      
      if (data.status !== "OK" || !data.results || data.results.length === 0) {
        console.error("❌ Google Maps Geocoding Error:", {
          status: data.status,
          error_message: data.error_message,
          results_count: data.results?.length || 0
        });
        throw new Error(`Invalid response from Google Maps API: ${data.status} - ${data.error_message || "No results"}`);
      }
      
      // ZOMATO-STYLE: Find the MOST PRECISE result with POI/premise
      // Filter India results first, then find most specific
      let exactResult = null;
      let bestResultIndex = 0;
      
      // First, filter India results only
      const indiaResults = data.results.filter(r => {
        const addressComponents = r.address_components || []
        return addressComponents.some(ac => 
          ac.types.includes('country') && 
          (ac.short_name === 'IN' || ac.long_name === 'India')
        )
      })
      
      if (indiaResults.length === 0) {
        console.warn("⚠️ No India results found in geocoding response")
        // Check if first result is foreign
        const firstResult = data.results[0]
        const addressComponents = firstResult.address_components || []
        const countryComponent = addressComponents.find(ac => ac.types.includes('country'))
        
        if (countryComponent && countryComponent.short_name !== 'IN' && countryComponent.long_name !== 'India') {
          console.error("❌ Address is from foreign country:", countryComponent.long_name)
          throw new Error("Address outside India")
        }
        // If no country info, use first result but log warning
        exactResult = data.results[0]
      } else {
        // Priority: Find result with premise/establishment/street_address (most specific)
        for (let i = 0; i < Math.min(5, indiaResults.length); i++) {
          const result = indiaResults[i];
          const types = result.types || []
          const hasPremise = types.includes("premise") || result.address_components?.some(c => c.types.includes("premise"))
          const hasEstablishment = types.includes("establishment") || result.address_components?.some(c => c.types.includes("establishment"))
          const hasStreetAddress = types.includes("street_address") || result.address_components?.some(c => c.types.includes("street_address"))
          const hasPOI = types.includes("point_of_interest") || result.address_components?.some(c => c.types.includes("point_of_interest"))
          
          // Priority: premise > establishment > street_address > point_of_interest
          if (hasPremise || hasEstablishment || hasStreetAddress || hasPOI) {
            exactResult = result;
            bestResultIndex = i;
            console.log(`✅✅✅ Found India result with exact location at index ${i}`, {
              hasPremise,
              hasEstablishment,
              hasStreetAddress,
              hasPOI
            });
            break;
          }
        }
        
        // If no specific result found, use first India result
        if (!exactResult) {
          exactResult = indiaResults[0];
        }
      }
      
      const addressComponents = exactResult.address_components || [];
      const formattedAddress = exactResult.formatted_address || "";
      
      // Validate address is not foreign (additional check)
      const foreignPattern = /\b(USA|United States|Los Angeles|California|CA \d{5}|New York|NY|UK|United Kingdom|London|Canada|Australia|Singapore|Dubai)\b/i
      if (foreignPattern.test(formattedAddress)) {
        console.error("❌ REJECTED: Address is from foreign country:", formattedAddress)
        throw new Error("Foreign address detected")
      }
      
      // Log detailed information about the selected result
      console.log(`📦 Using results[${bestResultIndex}] (Most Precise - Zomato Style):`, {
        index: bestResultIndex,
        formattedAddress,
        formattedAddressParts: formattedAddress.split(',').length,
        hasPOI: addressComponents.some(c => c.types.includes("point_of_interest")),
        hasPremise: addressComponents.some(c => c.types.includes("premise")),
        hasSublocality: addressComponents.some(c => c.types.includes("sublocality_level_1")),
        allComponents: addressComponents.map(c => ({
          name: c.long_name,
          types: c.types
        }))
      });
      
      // If formattedAddress is incomplete (only 2 parts = city, state), log warning
      const addressPartsCount = formattedAddress.split(',').map(p => p.trim()).filter(p => p.length > 0).length;
      if (addressPartsCount <= 2 && !addressComponents.some(c => c.types.includes("point_of_interest") || c.types.includes("premise"))) {
      }
      
      // Log ALL results to see what Google is returning
      console.log("📦 Google Maps API Response - All Results:", {
        totalResults: data.results.length,
        results: data.results.map((r, i) => ({
          index: i,
          formatted_address: r.formatted_address,
          types: r.types,
          hasPOI: r.address_components?.some(c => c.types.includes("point_of_interest")),
          hasPremise: r.address_components?.some(c => c.types.includes("premise")),
          hasSublocality: r.address_components?.some(c => c.types.includes("sublocality_level_1"))
        }))
      });
      
      console.log("📦 Using results[0] (Most Precise - Zomato Style):", {
        status: data.status,
        formattedAddress,
        addressComponentsCount: addressComponents.length,
        hasPremise: addressComponents.some(c => c.types.includes("premise")),
        hasPOI: addressComponents.some(c => c.types.includes("point_of_interest")),
        hasSublocality: addressComponents.some(c => c.types.includes("sublocality_level_1")),
        allComponentTypes: addressComponents.map(c => ({
          name: c.long_name,
          types: c.types
        }))
      });
      
      // Extract address components with priority order (Zomato style - EXACT LOCATION)
      let city = "";
      let state = "";
      let area = "";
      let street = "";
      let streetNumber = "";
      let premise = ""; // Building name (e.g., "Princess Center")
      let pointOfInterest = ""; // Shop/Cafe name (e.g., "Mama Loca Cafe")
      let sublocalityLevel1 = ""; // Area name (e.g., "New Palasia")
      let sublocalityLevel2 = ""; // Sub-area name
      let postalCode = ""; // Pincode (e.g., "452001")
      let floor = ""; // Floor number (e.g., "5th Floor")
      
      // 1. EXACT LOCATION EXTRACTION - Extract ALL components for complete address
      // Google Maps formatted_address format: "Mama Loca Cafe, 501 Princess Center, 5th Floor, New Palasia, Indore, Madhya Pradesh 452001, India"
      
      // Extract all address components systematically
      for (const component of addressComponents) {
        const types = component.types || [];
        const longName = component.long_name || "";
        const shortName = component.short_name || "";
        
        // Point of Interest (POI) - Cafe/Shop name (e.g., "Mama Loca Cafe")
        if (types.includes("point_of_interest") && !pointOfInterest) {
          pointOfInterest = longName;
        }
        
        // Premise - Building name (e.g., "Princess Center", "501 Princess Center")
        if (types.includes("premise") && !premise) {
          premise = longName;
        }
        
        // Subpremise - Floor/Unit (e.g., "5th Floor", "G-2")
        if (types.includes("subpremise")) {
          floor = longName;
        }
        
        // Street number (e.g., "501")
        if (types.includes("street_number") && !streetNumber) {
          streetNumber = longName;
        }
        
        // Route/Street name
        if (types.includes("route") && !street) {
          street = longName;
        }
        
        // Sublocality Level 1 - Area name (e.g., "New Palasia")
        if (types.includes("sublocality_level_1") && !sublocalityLevel1) {
          sublocalityLevel1 = longName;
        }
        
        // Sublocality Level 2 - Sub-area name
        if (types.includes("sublocality_level_2") && !sublocalityLevel2) {
          sublocalityLevel2 = longName;
        }
        
        // City (locality)
        if (types.includes("locality") && !city) {
          city = longName;
        } else if (types.includes("administrative_area_level_2") && !city) {
          city = longName;
        }
        
        // State
        if (types.includes("administrative_area_level_1") && !state) {
          state = longName;
        }
        
        // Postal Code (Pincode)
        if (types.includes("postal_code") && !postalCode) {
          postalCode = longName;
        }
      }
      
      // ===================== GOOGLE PLACES API - GET DETAILED PLACE INFORMATION =====================
      // Use Places API to get comprehensive details (name, phone, website, rating, etc.)
      let placeDetails = null;
      let placeId = null;
      let placeName = "";
      let placePhone = "";
      let placeWebsite = "";
      let placeRating = null;
      let placeOpeningHours = null;
      let placePhotos = [];
      
      try {
        if (!ENABLE_GOOGLE_PLACES_DETAILS) {
          throw new Error("Google Places API disabled for cost optimization")
        }

        // Get API key dynamically from backend
        const { getGoogleMapsApiKey } = await import('@/lib/utils/googleMapsApiKey.js');
        const apiKey = await getGoogleMapsApiKey();
        
        if (!apiKey) {
          return null;
        }
        
        // Step 1: Use Nearby Search to find the closest place
        const nearbySearchUrl = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${latitude},${longitude}&radius=50&key=${apiKey}&language=en`;
        
        // Add timeout for Nearby Search
        const nearbyController = new AbortController();
        const nearbyTimeoutId = setTimeout(() => nearbyController.abort(), 15000); // 15 seconds
        
        let nearbyResponse;
        try {
          const nearbyRes = await fetch(nearbySearchUrl, { signal: nearbyController.signal });
          clearTimeout(nearbyTimeoutId);
          if (!nearbyRes.ok) {
            throw new Error(`HTTP error! status: ${nearbyRes.status}`);
          }
          nearbyResponse = await nearbyRes.json();
        } catch (error) {
          clearTimeout(nearbyTimeoutId);
          if (error.name === 'AbortError') {
            console.warn("⚠️ Google Places Nearby Search timeout, skipping Places API");
            throw new Error("Google Places Nearby Search timeout");
          }
          throw error;
        }
        
        if (nearbyResponse.status === "OK" && nearbyResponse.results && nearbyResponse.results.length > 0) {
          // Find the closest place (first result is usually the closest)
          const closestPlace = nearbyResponse.results[0];
          placeId = closestPlace.place_id;
          placeName = closestPlace.name || "";
          
          console.log("✅ Found nearby place:", {
            name: placeName,
            placeId: placeId,
            types: closestPlace.types,
            vicinity: closestPlace.vicinity
          });
          
          // Step 2: Get detailed place information using Place Details API
          if (placeId) {
            const placeDetailsUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${placeId}&fields=name,formatted_address,formatted_phone_number,website,rating,opening_hours,photos,address_components,geometry,types&key=${apiKey}&language=en`;
            
            // Add timeout for Place Details
            const detailsController = new AbortController();
            const detailsTimeoutId = setTimeout(() => detailsController.abort(), 15000); // 15 seconds
            
            let detailsResponse;
            try {
              const detailsRes = await fetch(placeDetailsUrl, { signal: detailsController.signal });
              clearTimeout(detailsTimeoutId);
              if (!detailsRes.ok) {
                throw new Error(`HTTP error! status: ${detailsRes.status}`);
              }
              detailsResponse = await detailsRes.json();
            } catch (error) {
              clearTimeout(detailsTimeoutId);
              if (error.name === 'AbortError') {
                console.warn("⚠️ Google Places Details timeout, using geocoding results only");
                throw new Error("Google Places Details timeout");
              }
              throw error;
            }
            
            if (detailsResponse.status === "OK" && detailsResponse.result) {
              placeDetails = detailsResponse.result;
              placeName = placeDetails.name || placeName;
              placePhone = placeDetails.formatted_phone_number || "";
              placeWebsite = placeDetails.website || "";
              placeRating = placeDetails.rating || null;
              placeOpeningHours = placeDetails.opening_hours || null;
              
              // Get photo references (first 3 photos)
              if (placeDetails.photos && placeDetails.photos.length > 0) {
                placePhotos = placeDetails.photos.slice(0, 3).map(photo => ({
                  reference: photo.photo_reference,
                  width: photo.width,
                  height: photo.height,
                  url: `https://maps.googleapis.com/maps/api/place/photo?maxwidth=400&photoreference=${photo.photo_reference}&key=${apiKey}`
                }));
              }
              
              console.log("✅✅✅ Google Places API - Complete Details:", {
                name: placeName,
                phone: placePhone,
                website: placeWebsite,
                rating: placeRating,
                hasOpeningHours: !!placeOpeningHours,
                photosCount: placePhotos.length,
                address: placeDetails.formatted_address
              });
              
              // If Places API has better address components, use them
              if (placeDetails.address_components && placeDetails.address_components.length > addressComponents.length) {
                // Merge Places API address components with geocoding results
                const placesComponents = placeDetails.address_components;
                // Update missing components from Places API
                for (const comp of placesComponents) {
                  const types = comp.types || [];
                  if (types.includes("point_of_interest") && !pointOfInterest) {
                    pointOfInterest = comp.long_name;
                  }
                  if (types.includes("premise") && !premise) {
                    premise = comp.long_name;
                  }
                }
              }
            }
          }
        }
      } catch (placesError) {
        if (ENABLE_GOOGLE_PLACES_DETAILS && !String(placesError?.message || "").includes("disabled")) {
          console.warn("⚠️ Google Places API error (non-critical):", placesError.message);
        }
        // Continue with geocoding results even if Places API fails
      }
      
      // ZOMATO-STYLE: Extract exact building/cafe name (Mama Loca Cafe, Princess Center)
      // Priority: Places API name > point_of_interest > premise > sublocality_level_1
      let mainTitle = "";
      
      // First priority: Use name from Places API (most accurate)
      if (placeName && placeName.trim() !== "") {
        mainTitle = placeName;
      } else {
        // Fallback to geocoding components
        const building = addressComponents.find(c => 
          c.types.includes("point_of_interest") || 
          c.types.includes("premise") ||
          c.types.includes("sublocality_level_1")
        );
        
        if (building) {
          mainTitle = building.long_name;
        } else {
          mainTitle = "Location Found";
        }
      }
      
      // Use mainTitle as mainLocation (Zomato-style)
      let mainLocation = mainTitle;
      
      // Set area from main location (Zomato priority order)
      if (mainLocation && mainLocation !== "Location Found") {
        area = mainLocation;
      } else if (pointOfInterest) {
        area = pointOfInterest;
        mainLocation = pointOfInterest;
      } else if (premise) {
        area = premise;
        mainLocation = premise;
      } else if (sublocalityLevel1) {
        area = sublocalityLevel1;
        mainLocation = sublocalityLevel1;
      } else {
        // Fallback: Use city if nothing else found
        area = city || "Location Found";
        mainLocation = city || "Location Found";
      }
      
      // 3. Build COMPLETE detailed address from extracted components
      // Format: "Mama Loca Cafe, 501 Princess Center, 5th Floor, New Palasia, Indore, Madhya Pradesh 452001"
      // Order: POI > Street Number + Premise > Floor > Sublocality > City > State + Pincode
      
      let completeAddressParts = [];
      
      // Add Point of Interest (Cafe/Shop name) - e.g., "Mama Loca Cafe"
      if (pointOfInterest && pointOfInterest.trim() !== "") {
        completeAddressParts.push(pointOfInterest);
      }
      
      // Add Street Number + Premise (Building) - e.g., "501 Princess Center"
      if (streetNumber && premise) {
        completeAddressParts.push(`${streetNumber} ${premise}`);
      } else if (premise && premise.trim() !== "") {
        completeAddressParts.push(premise);
      } else if (streetNumber && streetNumber.trim() !== "") {
        completeAddressParts.push(streetNumber);
      }
      
      // Add Floor/Subpremise - e.g., "5th Floor"
      if (floor && floor.trim() !== "") {
        completeAddressParts.push(floor);
      }
      
      // Add Sublocality Level 1 (Area) - e.g., "New Palasia"
      if (sublocalityLevel1 && sublocalityLevel1.trim() !== "") {
        completeAddressParts.push(sublocalityLevel1);
      }
      
      // Add City - e.g., "Indore"
      if (city && city.trim() !== "") {
        completeAddressParts.push(city);
      }
      
      // Add State + Pincode - e.g., "Madhya Pradesh 452001"
      if (state && state.trim() !== "") {
        if (postalCode && postalCode.trim() !== "") {
          completeAddressParts.push(`${state} ${postalCode}`);
        } else {
          completeAddressParts.push(state);
        }
      } else if (postalCode && postalCode.trim() !== "") {
        completeAddressParts.push(postalCode);
      }
      
      // Build complete formatted address
      // CRITICAL: Check if Google's formatted_address has complete details
      const formattedParts = formattedAddress.split(',').map(p => p.trim()).filter(p => p.length > 0);
      const hasCompleteFormattedAddress = formattedParts.length >= 4;
      
      let completeFormattedAddress = formattedAddress; // Default to Google's formatted_address
      
      // If Google's formatted_address is complete (4+ parts), use it directly
      // Otherwise, try to build from components
      if (hasCompleteFormattedAddress) {
        completeFormattedAddress = formattedAddress;
      } else if (completeAddressParts.length > 0 && (pointOfInterest || premise)) {
        // Build from components if we have POI/premise
        completeFormattedAddress = completeAddressParts.join(', ');
      } else {
        // Google's formatted_address is incomplete - log warning
        completeFormattedAddress = formattedAddress; // Use what we have
      }
      
      // Build display address (for navbar) - ZOMATO-STYLE: Show exact landmark first
      // Format: "Mama Loca Cafe, 501 Princess Center, 5th Floor, New Palasia"
      let displayAddressParts = [];
      
      // Priority 1: Use mainTitle/mainLocation (building/cafe name) - ZOMATO-STYLE
      // This is the exact Zomato approach - show "Mama Loca Cafe" as the main title
      if (mainLocation && mainLocation.trim() !== "" && mainLocation !== "Location Found") {
        displayAddressParts.push(mainLocation);
      } else if (pointOfInterest && pointOfInterest.trim() !== "") {
        // Fallback to pointOfInterest if mainLocation not set
        displayAddressParts.push(pointOfInterest);
      } else if (premise && premise.trim() !== "") {
        // Fallback to premise
        displayAddressParts.push(premise);
      }
      
      // Add building details if not already included in mainLocation
      if (premise && premise.trim() !== "" && premise !== mainLocation && premise !== pointOfInterest) {
        if (streetNumber && streetNumber.trim() !== "") {
          displayAddressParts.push(`${streetNumber} ${premise}`);
        } else {
          displayAddressParts.push(premise);
        }
      } else if (streetNumber && streetNumber.trim() !== "" && !mainLocation) {
        displayAddressParts.push(streetNumber);
      }
      
      // Add floor if available
      if (floor && floor.trim() !== "") {
        displayAddressParts.push(floor);
      }
      
      // Add sublocality if not already included
      if (sublocalityLevel1 && sublocalityLevel1.trim() !== "" && sublocalityLevel1 !== mainLocation) {
        displayAddressParts.push(sublocalityLevel1);
      }
      
      // If we couldn't build from components, extract from formatted_address (ZOMATO-STYLE)
      // formatted_address from results[0] usually has: "Mama Loca Cafe, 501 Princess Center, 5th Floor, New Palasia, Indore, Madhya Pradesh 452001"
      if (displayAddressParts.length === 0 && formattedAddress) {
        const parts = formattedAddress.split(',').map(p => p.trim()).filter(p => p.length > 0);
        
        // Remove pincode, country, and city/state parts
        const filteredParts = parts.filter(part => {
          if (/^\d{6}$/.test(part)) return false; // Skip standalone pincode
          if (/\s+\d{6}$/.test(part)) {
            return part.replace(/\s+\d{6}$/, '').trim(); // Remove pincode from state
          }
          if (part.toLowerCase() === "india" || part.length > 25) return false;
          if (city && part.toLowerCase() === city.toLowerCase()) return false;
          if (state && part.toLowerCase().includes(state.toLowerCase())) return false;
          return true;
        });
        
        
        // Find city index
        let cityIndex = -1;
        if (city) {
          cityIndex = filteredParts.findIndex(part => part.toLowerCase() === city.toLowerCase());
        }
        if (cityIndex === -1) {
          const commonCities = ["Indore", "indore", "Bhopal", "bhopal", "Mumbai", "mumbai", "Delhi", "delhi"];
          cityIndex = filteredParts.findIndex(part => 
            commonCities.some(c => part.toLowerCase() === c.toLowerCase())
          );
        }
        
        // Extract locality parts (everything before city) - this includes POI, building, floor, area
        if (cityIndex > 0) {
          displayAddressParts = filteredParts.slice(0, cityIndex);
        } else if (filteredParts.length >= 4) {
          // If city not found, take first 4 parts (usually POI, building, floor, area)
          displayAddressParts = filteredParts.slice(0, 4);
        } else if (filteredParts.length >= 3) {
          displayAddressParts = filteredParts.slice(0, 3);
        } else if (filteredParts.length >= 2) {
          displayAddressParts = filteredParts.slice(0, 2);
        } else if (filteredParts.length >= 1) {
          displayAddressParts = [filteredParts[0]];
        }
      }
      
      // Final display address - prioritize extracted parts, fallback to area/mainLocation
      const displayAddress = displayAddressParts.length > 0 
        ? displayAddressParts.join(', ')
        : (mainLocation || area || city || "Select location");
      
      
      // Set area for backward compatibility
      if (!area) {
        if (sublocalityLevel1) {
          area = sublocalityLevel1;
        } else if (premise) {
          area = premise;
        } else if (pointOfInterest) {
          area = pointOfInterest;
        } else if (city) {
          area = city;
        } else {
          area = "Location Found";
        }
      }
      
      console.log("✅✅✅ Google Maps Reverse Geocode + Places API - Complete Address:", {
        mainTitle, // ZOMATO-STYLE: Building/Cafe name
        mainLocation, // ZOMATO-STYLE: Main location for display
        placeName: placeName || "Not found", // From Places API
        pointOfInterest,
        premise,
        streetNumber,
        floor,
        sublocalityLevel1,
        city,
        state,
        postalCode,
        completeFormattedAddress,
        displayAddress,
        area,
        formattedAddressFromGoogle: formattedAddress, // Original from Google
        // Places API Details
        hasPlaceDetails: !!placeDetails,
        phone: placePhone || "Not available",
        website: placeWebsite || "Not available",
        rating: placeRating || "Not rated",
        photosCount: placePhotos.length
      });
      
      // Final validation: Ensure mainTitle/mainLocation is used properly
      if (mainTitle && mainTitle !== "Location Found") {
      } else {
      }
      
      // Return location object with ZOMATO-STYLE exact location + Google Places API details
      const locationResult = {
        city: city || "Unknown City",
        state: state || "",
        area: area || city || "Location Found",
        address: displayAddress, // Locality parts for navbar display (e.g., "Mama Loca Cafe, 501 Princess Center")
        formattedAddress: completeFormattedAddress, // Complete detailed address (e.g., "Mama Loca Cafe, 501 Princess Center, 5th Floor, New Palasia, Indore, Madhya Pradesh 452001")
        street: street || "",
        streetNumber: streetNumber || "",
        postalCode: postalCode || "",
        // ZOMATO-STYLE: Add mainTitle for exact building/cafe name
        mainTitle: mainTitle !== "Location Found" ? mainTitle : null,
        pointOfInterest: pointOfInterest || null,
        premise: premise || null,
        // Google Places API - Complete Details
        placeId: placeId || null,
        placeName: placeName || null,
        phone: placePhone || null,
        website: placeWebsite || null,
        rating: placeRating || null,
        openingHours: placeOpeningHours ? {
          openNow: placeOpeningHours.open_now,
          weekdayText: placeOpeningHours.weekday_text || []
        } : null,
        photos: placePhotos.length > 0 ? placePhotos : null,
        // Additional metadata
        hasPlaceDetails: !!placeDetails,
        placeTypes: placeDetails?.types || []
      };
      
      console.log("✅✅✅ FINAL Location Result (ZOMATO-STYLE + Google Places API):", {
        mainTitle: locationResult.mainTitle,
        placeName: locationResult.placeName,
        address: locationResult.address,
        formattedAddress: locationResult.formattedAddress,
        area: locationResult.area,
        city: locationResult.city,
        state: locationResult.state,
        phone: locationResult.phone,
        website: locationResult.website,
        rating: locationResult.rating,
        photosCount: locationResult.photos?.length || 0,
        hasPlaceDetails: locationResult.hasPlaceDetails,
        hasCompleteAddress: locationResult.formattedAddress && 
          locationResult.formattedAddress.split(',').length >= 4
      });
      
      return locationResult;
    } catch (error) {
      console.error("❌❌❌ Google Maps Reverse Geocode Error:", error);
      console.error("❌ Error details:", {
        message: error.message,
        stack: error.stack,
        coordinates: { latitude, longitude }
      });
      
      // If it's an API key or billing error, don't fallback - show error
      if (error.message.includes("REQUEST_DENIED") || error.message.includes("OVER_QUERY_LIMIT")) {
        console.error("❌❌❌ CRITICAL: Google Maps API configuration issue!");
        console.error("❌ Please check:");
        console.error("   1. API key is correct in Admin ENV Setup");
        console.error("   2. Geocoding API is enabled in Google Cloud Console");
        console.error("   3. Billing is enabled and linked");
        console.error("   4. API key restrictions allow this request");
        
        // Return error location instead of fallback
        return {
          city: "API Error",
          state: "",
          area: "",
          address: "Google Maps API configuration issue",
          formattedAddress: "Please check API key and billing",
          street: "",
          streetNumber: "",
          postalCode: "",
          mainTitle: null,
          pointOfInterest: null,
          premise: null,
          placeId: null,
          placeName: null,
          phone: null,
          website: null,
          rating: null,
          openingHours: null,
          photos: null,
          hasPlaceDetails: false,
          placeTypes: []
        };
      }
      
      // For other errors, try fallback
      console.warn("⚠️ Trying fallback reverse geocoding...");
      return reverseGeocodeDirect(latitude, longitude);
    }
  };
  
  /* ===================== OLA MAPS REVERSE GEOCODE (DEPRECATED - KEPT FOR FALLBACK) ===================== */
  const reverseGeocodeWithOLAMaps = async (latitude, longitude) => {
    try {
      // Add timeout to prevent hanging
      const timeoutPromise = new Promise((_, reject) => 
        setTimeout(() => reject(new Error("OLA Maps API timeout")), 10000)
      )
      
      const apiPromise = locationAPI.reverseGeocode(latitude, longitude)
      const res = await Promise.race([apiPromise, timeoutPromise])
      
      // Check if response is valid
      if (!res || !res.data) {
        throw new Error("Invalid response from OLA Maps API")
      }
      
      // Check if API call was successful
      if (res.data.success === false) {
        throw new Error(res.data.message || "OLA Maps API returned error")
      }
      
      // Backend returns: { success: true, data: { results: [{ formatted_address, address_components: { city, state, country, area } }] } }
      const backendData = res?.data?.data || {}
      
      // Handle different OLA Maps response structures
      // Backend processes OLA Maps response and returns: { results: [{ formatted_address, address_components: { city, state, area } }] }
      let result = null;
      if (backendData.results && Array.isArray(backendData.results) && backendData.results.length > 0) {
        result = backendData.results[0];
      } else if (backendData.result && Array.isArray(backendData.result) && backendData.result.length > 0) {
        result = backendData.result[0];
      } else if (backendData.results && !Array.isArray(backendData.results)) {
        result = backendData.results;
      } else {
        result = backendData;
      }
      
      if (!result) {
        result = {};
      }
      
      // Extract address_components - handle both object and array formats
      let addressComponents = {};
      if (result.address_components) {
        if (Array.isArray(result.address_components)) {
          // Google Maps style array
          result.address_components.forEach(comp => {
            const types = comp.types || [];
            if (types.includes('sublocality') || types.includes('sublocality_level_1')) {
              addressComponents.area = comp.long_name || comp.short_name;
            } else if (types.includes('neighborhood') && !addressComponents.area) {
              addressComponents.area = comp.long_name || comp.short_name;
            } else if (types.includes('locality')) {
              addressComponents.city = comp.long_name || comp.short_name;
            } else if (types.includes('administrative_area_level_1')) {
              addressComponents.state = comp.long_name || comp.short_name;
            } else if (types.includes('country')) {
              addressComponents.country = comp.long_name || comp.short_name;
            }
          });
        } else {
          // Object format
          addressComponents = result.address_components;
        }
      } else if (result.components) {
        addressComponents = result.components;
      }
      
      // Extract address details - try multiple possible response structures
      let city = addressComponents?.city || 
                 result?.city || 
                 result?.locality || 
                 result?.address_components?.city || 
                 ""
      
      let state = addressComponents?.state || 
                  result?.state || 
                  result?.administrative_area_level_1 || 
                  result?.address_components?.state || 
                  ""
      
      let country = addressComponents?.country || 
                    result?.country || 
                    result?.country_name || 
                    result?.address_components?.country || 
                    ""
      
      let formattedAddress = result?.formatted_address || 
                            result?.formattedAddress || 
                            result?.address || 
                            ""

      // PRIORITY 1: Extract area from formatted_address FIRST (most reliable for Indian addresses)
      // Indian address format: "Area, City, State" e.g., "New Palasia, Indore, Madhya Pradesh"
      // ALWAYS try formatted_address FIRST - it's the most reliable source and preserves full names like "New Palasia"
      let area = ""
      if (formattedAddress) {
        const addressParts = formattedAddress.split(',').map(part => part.trim()).filter(part => part.length > 0)
        
        // ZOMATO-STYLE: If we have 3+ parts, first part is ALWAYS the area/locality
        // Format: "New Palasia, Indore, Madhya Pradesh" -> area = "New Palasia"
        if (addressParts.length >= 3) {
          const firstPart = addressParts[0]
          const secondPart = addressParts[1] // Usually city
          const thirdPart = addressParts[2]  // Usually state
          
          // First part is the area (e.g., "New Palasia")
          // Second part is usually city (e.g., "Indore")
          // Third part is usually state (e.g., "Madhya Pradesh")
          if (firstPart && firstPart.length > 2 && firstPart.length < 50) {
            // Make sure first part is not the same as city or state
            const firstLower = firstPart.toLowerCase()
            const cityLower = (city || secondPart || "").toLowerCase()
            const stateLower = (state || thirdPart || "").toLowerCase()
            
            if (firstLower !== cityLower && 
                firstLower !== stateLower &&
                !firstPart.match(/^\d+/) && // Not a number
                !firstPart.match(/^\d+\s*(km|m|meters?)$/i) && // Not a distance
                !firstLower.includes("district") && // Not a district name
                !firstLower.includes("city")) { // Not a city name
              area = firstPart
              console.log("✅✅✅ EXTRACTED AREA from formatted address (3+ parts):", area)
              
              // Also update city if second part matches better
              if (secondPart && (!city || secondPart.toLowerCase() !== city.toLowerCase())) {
                city = secondPart
              }
              // Also update state if third part matches better
              if (thirdPart && (!state || thirdPart.toLowerCase() !== state.toLowerCase())) {
                state = thirdPart
              }
            }
          }
        } else if (addressParts.length === 2 && !area) {
          // Two parts: Could be "Area, City" or "City, State"
          const firstPart = addressParts[0]
          const secondPart = addressParts[1]
          
          // Check if first part is city (if we already have city name)
          const isFirstCity = city && firstPart.toLowerCase() === city.toLowerCase()
          
          // If first part is NOT the city, it's likely the area
          if (!isFirstCity && 
              firstPart.length > 2 && 
              firstPart.length < 50 &&
              !firstPart.toLowerCase().includes("district") &&
              !firstPart.toLowerCase().includes("city") &&
              !firstPart.match(/^\d+/)) {
            area = firstPart
            console.log("✅ Extracted area from 2 part address:", area)
            // Update city if second part exists
            if (secondPart && !city) {
              city = secondPart
            }
          } else if (isFirstCity) {
            // First part is city, second part might be state
            // No area in this case, but update state if needed
            if (secondPart && !state) {
              state = secondPart
            }
          }
        } else if (addressParts.length === 1 && !area) {
          // Single part - could be just city or area
          const singlePart = addressParts[0]
          if (singlePart && singlePart.length > 2 && singlePart.length < 50) {
            // If it doesn't match city exactly, it might be an area
            if (!city || singlePart.toLowerCase() !== city.toLowerCase()) {
              // Don't use as area if it looks like a city name (contains common city indicators)
              if (!singlePart.toLowerCase().includes("city") &&
                  !singlePart.toLowerCase().includes("district")) {
                // Could be area, but be cautious - only use if we're sure
                console.log("⚠️ Single part address - ambiguous, not using as area:", singlePart)
              }
            }
          }
        }
      }
      
      // PRIORITY 2: If still no area from formatted_address, try from address_components (fallback)
      // Note: address_components might have incomplete/truncated names like "Palacia" instead of "New Palasia"
      // So we ALWAYS prefer formatted_address extraction over address_components
      if (!area && addressComponents) {
        // Try all possible area fields (but exclude state and generic names!)
        const possibleAreaFields = [
          addressComponents.sublocality,
          addressComponents.sublocality_level_1,
          addressComponents.neighborhood,
          addressComponents.sublocality_level_2,
          addressComponents.locality,
          addressComponents.area, // Check area last
        ].filter(field => {
          // Filter out invalid/generic area names
          if (!field) return false
          const fieldLower = field.toLowerCase()
          return fieldLower !== state.toLowerCase() && 
                 fieldLower !== city.toLowerCase() &&
                 !fieldLower.includes("district") &&
                 !fieldLower.includes("city") &&
                 field.length > 3 // Minimum length
        })
        
        if (possibleAreaFields.length > 0) {
          const fallbackArea = possibleAreaFields[0]
          // CRITICAL: If formatted_address exists and has a different area, prefer formatted_address
          // This ensures "New Palasia" from formatted_address beats "Palacia" from address_components
          if (formattedAddress && formattedAddress.toLowerCase().includes(fallbackArea.toLowerCase())) {
            // formatted_address contains the fallback area, so it's likely more complete
            // Try one more time to extract from formatted_address
            console.log("⚠️ address_components has area but formatted_address might have full name, re-checking formatted_address")
          } else {
            area = fallbackArea
            console.log("✅ Extracted area from address_components (fallback):", area)
          }
        }
      }

      // Also check address_components array structure (Google Maps style)
      if (!area && result?.address_components && Array.isArray(result.address_components)) {
        const components = result.address_components
        // Find sublocality or neighborhood in the components array
        const sublocality = components.find(comp => 
          comp.types?.includes('sublocality') || 
          comp.types?.includes('sublocality_level_1') ||
          comp.types?.includes('neighborhood')
        )
        if (sublocality?.long_name || sublocality?.short_name) {
          area = sublocality.long_name || sublocality.short_name
        }
      }

      // FINAL FALLBACK: If area is still empty, force extract from formatted_address
      // This is the last resort - be very aggressive (ZOMATO-STYLE)
      // Even if formatted_address only has 2 parts (City, State), try to extract area
      if (!area && formattedAddress) {
        const parts = formattedAddress.split(',').map(p => p.trim()).filter(p => p.length > 0)
        
        if (parts.length >= 2) {
          const potentialArea = parts[0]
          // Very lenient check - if it's not obviously city/state, use it as area
          const potentialAreaLower = potentialArea.toLowerCase()
          const cityLower = (city || "").toLowerCase()
          const stateLower = (state || "").toLowerCase()
          
          if (potentialArea && 
              potentialArea.length > 2 && 
              potentialArea.length < 50 &&
              !potentialArea.match(/^\d+/) &&
              potentialAreaLower !== cityLower &&
              potentialAreaLower !== stateLower &&
              !potentialAreaLower.includes("district") &&
              !potentialAreaLower.includes("city")) {
            area = potentialArea
            console.log("✅✅✅ FORCE EXTRACTED area (final fallback):", area)
          }
        }
      }

      // CRITICAL: If formattedAddress has only 2 parts, OLA Maps didn't provide sublocality
      // Try to get more detailed location using coordinates-based search
      if (!area && formattedAddress) {
        const parts = formattedAddress.split(',').map(p => p.trim()).filter(p => p.length > 0)
        
        // If we have 3+ parts, extract area from first part
        if (parts.length >= 3) {
          // ZOMATO PATTERN: "New Palasia, Indore, Madhya Pradesh"
          // First part = Area, Second = City, Third = State
          const potentialArea = parts[0]
          // Validate it's not state, city, or generic names
          const potentialAreaLower = potentialArea.toLowerCase()
          if (potentialAreaLower !== state.toLowerCase() && 
              potentialAreaLower !== city.toLowerCase() &&
              !potentialAreaLower.includes("district") &&
              !potentialAreaLower.includes("city")) {
            area = potentialArea
            if (!city && parts[1]) city = parts[1]
            if (!state && parts[2]) state = parts[2]
            console.log("✅✅✅ ZOMATO-STYLE EXTRACTION:", { area, city, state })
          }
        } else if (parts.length === 2) {
          // Only 2 parts: "Indore, Madhya Pradesh" - area is missing
          // OLA Maps API didn't provide sublocality
          console.warn("⚠️ Only 2 parts in address - OLA Maps didn't provide sublocality")
          // Try to extract from other fields in the response
          // Check if result has any other location fields
          if (result.locality && result.locality !== city) {
            area = result.locality
            console.log("✅ Using locality as area:", area)
          } else if (result.neighborhood) {
            area = result.neighborhood
            console.log("✅ Using neighborhood as area:", area)
          } else {
            // Leave area empty - will show city instead
            area = ""
          }
        }
      }
      
      // FINAL VALIDATION: Never use state as area!
      if (area && state && area.toLowerCase() === state.toLowerCase()) {
        console.warn("⚠️⚠️⚠️ REJECTING area (same as state):", area)
        area = ""
      }
      
      // FINAL VALIDATION: Reject district names
      if (area && area.toLowerCase().includes("district")) {
        console.warn("⚠️⚠️⚠️ REJECTING area (contains district):", area)
        area = ""
      }

      // If we have a valid formatted address or city, return it
      if (formattedAddress || city) {
        const finalLocation = {
          city: city || "Unknown City",
          state: state || "",
          country: country || "",
          area: area || "", // Area is CRITICAL - must be extracted
          address: formattedAddress || `${city || "Current Location"}`,
          formattedAddress: formattedAddress || `${city || "Current Location"}`,
          lastUpdated: Date.now(),
        }
        
        return finalLocation
      }

      // If no valid data, throw to trigger fallback
      throw new Error("No valid address data from OLA Maps")
    } catch (err) {
      console.warn("⚠️ OLA reverse geocode failed, using fallback:", err.message)
      if (ENABLE_GOOGLE_MAPS_REVERSE_GEOCODE) {
        try {
          return await reverseGeocodeWithGoogleMaps(latitude, longitude)
        } catch (googleFallbackErr) {
          console.warn("⚠️ Google fallback failed, trying direct geocode:", googleFallbackErr.message)
        }
      }

      try {
        return await reverseGeocodeDirect(latitude, longitude)
      } catch (fallbackErr) {
        // If all fail, return minimal location data
        console.error("❌ All reverse geocoding failed:", fallbackErr)
        return {
          city: "Current Location",
          address: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
          formattedAddress: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
        }
      }
    }
  }

  /* ===================== DB FETCH ===================== */
  const fetchLocationFromDB = async () => {
    try {
      const source = getUserLocationSource()
      const strictSavedLocation = getSavedAddressLocation()
      if (source === "saved" && strictSavedLocation) {
        return strictSavedLocation
      }

      // Check if user is authenticated before trying to fetch from DB
      const userToken = localStorage.getItem('user_accessToken') || localStorage.getItem('accessToken')
      if (!userToken || userToken === 'null' || userToken === 'undefined') {
        // User not logged in - skip DB fetch, return null to use localStorage
        return null
      }

      const res = await userAPI.getLocation()
      const loc = res?.data?.data?.location
      if (loc?.latitude && loc?.longitude) {
        const savedPreferredLocation = getSavedAddressLocation()
        if (
          savedPreferredLocation &&
          !isIncompleteAddressData(savedPreferredLocation) &&
          Number.isFinite(Number(savedPreferredLocation?.latitude)) &&
          Number.isFinite(Number(savedPreferredLocation?.longitude)) &&
          calculateDistanceMeters(
            Number(loc.latitude),
            Number(loc.longitude),
            Number(savedPreferredLocation.latitude),
            Number(savedPreferredLocation.longitude)
          ) <= 300
        ) {
          return mergeAddressFromPreferred(
            {
              ...loc,
              latitude: Number(loc.latitude),
              longitude: Number(loc.longitude),
              lastUpdated: loc.lastUpdated || Date.now(),
            },
            savedPreferredLocation
          )
        }

        const looksLikeCoordinates = typeof loc?.formattedAddress === "string" &&
          /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(loc.formattedAddress.trim())
        const hasUsableStoredAddress =
          typeof loc?.formattedAddress === "string" &&
          loc.formattedAddress.trim() !== "" &&
          loc.formattedAddress !== "Select location" &&
          !looksLikeCoordinates &&
          !isIncompleteAddressData(loc)
        if (hasUsableStoredAddress) {
          return {
            ...loc,
            latitude: Number(loc.latitude),
            longitude: Number(loc.longitude),
            lastUpdated: loc.lastUpdated || Date.now()
          }
        }

        // Validate coordinates are in India range BEFORE attempting geocoding
        const isInIndiaRange = loc.latitude >= 6.5 && loc.latitude <= 37.1 && loc.longitude >= 68.7 && loc.longitude <= 97.4 && loc.longitude > 0
        
        if (!isInIndiaRange || loc.longitude < 0) {
          // Coordinates are outside India - return placeholder
          console.warn("⚠️ Coordinates from DB are outside India range:", { latitude: loc.latitude, longitude: loc.longitude })
          return {
            latitude: loc.latitude,
            longitude: loc.longitude,
            city: "Current Location",
            state: "",
            country: "",
            area: "",
            address: "Select location",
            formattedAddress: "Select location",
          }
        }
        
        try {
          const addr = await reverseGeocodeWithOLAMaps(
            loc.latitude,
            loc.longitude
          )
          return {
            ...addr,
            latitude: loc.latitude,
            longitude: loc.longitude,
            lastUpdated: loc.lastUpdated || Date.now()
          }
        } catch (geocodeErr) {
          // If reverse geocoding fails, return location without coordinates in address
          console.warn("⚠️ Reverse geocoding failed in fetchLocationFromDB:", geocodeErr.message)
          return {
            latitude: loc.latitude,
            longitude: loc.longitude,
            city: "Current Location",
            area: "",
            state: "",
            address: "Select location", // Don't show coordinates
            formattedAddress: "Select location", // Don't show coordinates
          }
        }
      }
    } catch (err) {
      // Silently fail for 404/401 (user not authenticated) or network errors
      if (err.code !== "ERR_NETWORK" && err.response?.status !== 404 && err.response?.status !== 401) {
        console.error("DB location fetch error:", err)
      }
    }
    return null
  }

  /* ===================== MAIN LOCATION ===================== */
  const getLocation = async (updateDB = true, forceFresh = false, showLoading = false) => {
    const source = getUserLocationSource()
    const strictSavedLocation = getSavedAddressLocation()
    if (!forceFresh && source === "saved" && strictSavedLocation) {
      setLocation(strictSavedLocation)
      if (showLoading) setLoading(false)
      return strictSavedLocation
    }

    // If not forcing fresh, try DB first (faster)
    let dbLocation = !forceFresh ? await fetchLocationFromDB() : null
    if (dbLocation && !forceFresh) {
      setLocation(dbLocation)
      if (showLoading) setLoading(false)
      return dbLocation
    }

    if (!navigator.geolocation) {
      setError("Geolocation not supported")
      if (showLoading) setLoading(false)
      return dbLocation
    }

    // Helper function to get position with retry mechanism
    const getPositionWithRetry = (options, retryCount = 0) => {
      return new Promise((resolve, reject) => {
        const isRetry = retryCount > 0
        
        // Use cached location if available and not too old (faster response)
        // If forceFresh is true, don't use cache (maximumAge: 0)
        const cachedOptions = {
          ...options,
          maximumAge: forceFresh ? 0 : (options.maximumAge || 60000), // If forceFresh, get fresh location
        }
        
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            try {
              const { latitude, longitude, accuracy } = pos.coords
              const timestamp = pos.timestamp || Date.now()
              
              // Validate coordinates are in India range BEFORE attempting geocoding
              // India: Latitude 6.5° to 37.1° N, Longitude 68.7° to 97.4° E
              const isInIndiaRange = latitude >= 6.5 && latitude <= 37.1 && longitude >= 68.7 && longitude <= 97.4 && longitude > 0
              
              // Get address from Google Maps API
              let addr
              if (!isInIndiaRange || longitude < 0) {
                // Coordinates are outside India - skip geocoding and use placeholder
                console.warn("⚠️ Coordinates outside India range, skipping geocoding:", { latitude, longitude })
                addr = {
                  city: "Current Location",
                  state: "",
                  country: "",
                  area: "",
                  address: "Select location",
                  formattedAddress: "Select location",
                }
              } else {
                try {
                  // Prefer non-Google geocoding on user route to reduce Maps cost
                  addr = await reverseGeocodeWithOLAMaps(latitude, longitude)
                } catch (geocodeErr) {
                  try {
                    // Fallback to direct reverse geocode (BigDataCloud)
                    addr = await reverseGeocodeDirect(latitude, longitude)
                    
                    // Validate fallback result - if it still has placeholder values, don't use it
                    if (addr.city === "Current Location" || addr.address.includes(latitude.toFixed(4))) {
                      addr = {
                        city: "Current Location",
                        state: "",
                        country: "",
                        area: "",
                        address: "Select location",
                        formattedAddress: "Select location",
                      }
                    }
                  } catch (fallbackErr) {
                    addr = {
                      city: "Current Location",
                      state: "",
                      country: "",
                      area: "",
                      address: "Select location",
                      formattedAddress: "Select location",
                    }
                  }
                }
              }

              // Ensure we don't use coordinates as address if we have area/city
              // Keep the complete formattedAddress from Google Maps (it has all details)
              const completeFormattedAddress = addr.formattedAddress || "";
              let displayAddress = addr.address || "";
              
              // If address contains coordinates pattern, use area/city instead
              const isCoordinatesPattern = /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(displayAddress.trim());
              if (isCoordinatesPattern) {
                if (addr.area && addr.area.trim() !== "") {
                  displayAddress = addr.area;
                } else if (addr.city && addr.city.trim() !== "" && addr.city !== "Unknown City") {
                  displayAddress = addr.city;
                }
              }

              // Build location object with ALL fields from reverse geocoding
              const finalLoc = { 
                ...addr, // This includes: city, state, area, street, streetNumber, postalCode, formattedAddress
                latitude, 
                longitude,
                accuracy: accuracy || null,
                lastUpdated: timestamp,
                address: displayAddress, // Locality parts for navbar display
                formattedAddress: completeFormattedAddress || addr.formattedAddress || displayAddress // Complete detailed address
              }

              const savedPreferredLocation = getSavedAddressLocation()
              const currentKnownLocation = location
              const source = getUserLocationSource()
              if (!forceFresh && source !== "saved" && isIncompleteAddressData(finalLoc)) {
                if (
                  savedPreferredLocation &&
                  !isIncompleteAddressData(savedPreferredLocation) &&
                  Number.isFinite(Number(savedPreferredLocation?.latitude)) &&
                  Number.isFinite(Number(savedPreferredLocation?.longitude)) &&
                  calculateDistanceMeters(
                    latitude,
                    longitude,
                    Number(savedPreferredLocation.latitude),
                    Number(savedPreferredLocation.longitude)
                  ) <= 300
                ) {
                  Object.assign(finalLoc, mergeAddressFromPreferred(finalLoc, savedPreferredLocation))
                } else if (
                  currentKnownLocation &&
                  !isIncompleteAddressData(currentKnownLocation) &&
                  Number.isFinite(Number(currentKnownLocation?.latitude)) &&
                  Number.isFinite(Number(currentKnownLocation?.longitude)) &&
                  calculateDistanceMeters(
                    latitude,
                    longitude,
                    Number(currentKnownLocation.latitude),
                    Number(currentKnownLocation.longitude)
                  ) <= 300
                ) {
                  Object.assign(finalLoc, mergeAddressFromPreferred(finalLoc, currentKnownLocation))
                }
              }
              
              // Check if location has placeholder values - don't save placeholders
              const hasPlaceholder = 
                finalLoc.city === "Current Location" ||
                finalLoc.address === "Select location" ||
                finalLoc.formattedAddress === "Select location" ||
                (!finalLoc.city && !finalLoc.address && !finalLoc.formattedAddress && !finalLoc.area);
              
              if (hasPlaceholder) {
                // Don't save placeholder values to localStorage or DB
                // Just set in state for display but don't persist
                const coordOnlyLoc = {
                  latitude,
                  longitude,
                  accuracy: accuracy || null,
                  lastUpdated: timestamp,
                  city: finalLoc.city,
                  address: finalLoc.address,
                  formattedAddress: finalLoc.formattedAddress
                }
                setLocation(coordOnlyLoc)
                setPermissionGranted(true)
                if (showLoading) setLoading(false)
                setError(null)
                resolve(coordOnlyLoc)
                return
              }
              
            localStorage.setItem("userLocation", JSON.stringify(finalLoc))
            window.dispatchEvent(new CustomEvent("userLocationChanged", { detail: finalLoc }))
            setLocation(finalLoc)
            setPermissionGranted(true)
            if (showLoading) setLoading(false)
            setError(null)

              if (updateDB) {
                await updateLocationInDB(finalLoc).catch(err => {
                  console.warn("Failed to update location in DB:", err)
                })
              }
              resolve(finalLoc)
            } catch (err) {
              console.error("❌ Error processing location:", err)
              // Try one more time with direct reverse geocode as last resort
              const { latitude, longitude } = pos.coords
              
              try {
                console.log("🔄 Last attempt: trying direct reverse geocode...")
                const lastResortAddr = await reverseGeocodeDirect(latitude, longitude)
                
                // Check if we got valid data (not just coordinates)
                if (lastResortAddr && 
                    lastResortAddr.city !== "Current Location" && 
                    !lastResortAddr.address.includes(latitude.toFixed(4)) &&
                    lastResortAddr.formattedAddress &&
                    !lastResortAddr.formattedAddress.includes(latitude.toFixed(4))) {
                  const lastResortLoc = {
                    ...lastResortAddr,
                    latitude,
                    longitude,
                    accuracy: pos.coords.accuracy || null,
                    lastUpdated: pos.timestamp || Date.now()
                  }
                  console.log("✅ Last resort geocoding succeeded:", lastResortLoc)
                  localStorage.setItem("userLocation", JSON.stringify(lastResortLoc))
                  window.dispatchEvent(new CustomEvent("userLocationChanged", { detail: lastResortLoc }))
                  setLocation(lastResortLoc)
                  setPermissionGranted(true)
                  if (showLoading) setLoading(false)
                  setError(null)
                  if (updateDB) await updateLocationInDB(lastResortLoc).catch(() => {})
                  resolve(lastResortLoc)
                  return
                } else {
                  console.warn("⚠️ Last resort geocoding returned invalid data:", lastResortAddr)
                }
              } catch (lastErr) {
                console.error("❌ Last resort geocoding also failed:", lastErr.message)
              }
              
              // If all geocoding fails, use placeholder but don't save
              const fallbackLoc = {
                latitude,
                longitude,
                city: "Current Location",
                area: "",
                state: "",
                address: "Select location", // Don't show coordinates
                formattedAddress: "Select location", // Don't show coordinates
                lastUpdated: pos.timestamp || Date.now(),
              }
            // Don't save placeholder values to localStorage
            // Only set in state for display
            console.warn("⚠️ Skipping save - all geocoding failed, using placeholder")
            setLocation(fallbackLoc)
            setPermissionGranted(true)
            if (showLoading) setLoading(false)
            // Don't try to update DB with placeholder
            resolve(fallbackLoc)
            }
          },
          async (err) => {
            // If timeout and we haven't retried yet, try with lower accuracy
            if (err.code === 3 && retryCount === 0 && options.enableHighAccuracy) {
              // Retry with lower accuracy - faster response (uses network-based location)
              getPositionWithRetry({
                enableHighAccuracy: false,
                timeout: 5000,  // 5 seconds for lower accuracy (network-based is faster)
                maximumAge: 300000 // Allow 5 minute old cached location for instant response
              }, 1).then(resolve).catch(reject)
              return
            }

            // Don't log timeout errors as errors - they're expected in some cases
            if (err.code === 3) {
              console.warn("⏱️ Geolocation timeout (code 3) - using fallback location")
            } else {
              console.error("❌ Geolocation error:", err.code, err.message)
            }
            // Try multiple fallback strategies
            try {
              // Strategy 1: Use DB location if available
              let fallback = dbLocation
              if (!fallback) {
                fallback = await fetchLocationFromDB()
              }
              
              // Strategy 2: Use cached location from localStorage
              if (!fallback) {
                const stored = localStorage.getItem("userLocation")
                if (stored) {
                  try {
                    fallback = JSON.parse(stored)
                    console.log("✅ Using cached location from localStorage")
                  } catch (parseErr) {
                    console.warn("⚠️ Failed to parse stored location:", parseErr)
                  }
                }
              }
              
              if (fallback) {
                console.log("✅ Using fallback location:", fallback)
                setLocation(fallback)
                // Don't set error for timeout when we have fallback
                if (err.code !== 3) {
                  setError(err.message)
                }
                setPermissionGranted(true) // Still grant permission if we have location
                if (showLoading) setLoading(false)
                resolve(fallback)
              } else {
                // No fallback available - set a default location so UI doesn't hang
                console.warn("⚠️ No fallback location available, setting default")
                const defaultLocation = {
                  city: "Select location",
                  address: "Select location",
                  formattedAddress: "Select location"
                }
                setLocation(defaultLocation)
                setError(err.code === 3 ? "Location request timed out. Please try again." : err.message)
                setPermissionGranted(false)
                if (showLoading) setLoading(false)
                resolve(defaultLocation) // Always resolve with something
              }
            } catch (fallbackErr) {
              console.warn("⚠️ Fallback retrieval failed:", fallbackErr)
              setLocation(null)
              setError(err.code === 3 ? "Location request timed out. Please try again." : err.message)
              setPermissionGranted(false)
              if (showLoading) setLoading(false)
              resolve(null)
            }
          },
          options
        )
      })
    }

    // Try with high accuracy first
    // If forceFresh is true, don't use cached location (maximumAge: 0)
    // Otherwise, allow cached location for faster response
    return getPositionWithRetry({ 
      enableHighAccuracy: true,  // Use GPS for exact location (highest accuracy)
      timeout: 15000,            // 15 seconds timeout (gives GPS more time to get accurate fix)
      maximumAge: forceFresh ? 0 : 60000  // If forceFresh, get fresh location. Otherwise allow 1 minute cache
    })
  }

  /* ===================== WATCH LOCATION ===================== */
  const startWatchingLocation = () => {
    if (!navigator.geolocation) {
      console.warn("⚠️ Geolocation not supported")
      return
    }

    // Clear any existing watch
    if (watchIdRef.current) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }

    let retryCount = 0
    const maxRetries = 2

    const startWatch = (options) => {
      watchIdRef.current = navigator.geolocation.watchPosition(
        async (pos) => {
          if (getUserLocationSource() === "saved") {
            // User explicitly selected a saved/default address.
            // Keep header/location stable until user chooses current location manually.
            return
          }
          try {
            const { latitude, longitude, accuracy } = pos.coords
            
            // Reset retry count on success
            retryCount = 0
            
            // Validate coordinates are in India range BEFORE attempting geocoding
            // India: Latitude 6.5° to 37.1° N, Longitude 68.7° to 97.4° E
            const isInIndiaRange = latitude >= 6.5 && latitude <= 37.1 && longitude >= 68.7 && longitude <= 97.4 && longitude > 0
            
            // Get address from Google Maps API with error handling
            let addr
            if (!isInIndiaRange || longitude < 0) {
              // Coordinates are outside India - skip geocoding and use placeholder
              addr = {
                city: "Current Location",
                state: "",
                country: "",
                area: "",
                address: "Select location",
                formattedAddress: "Select location",
              }
            } else {
              const previousGeocode = lastGeocodeRef.current
              const hasRecentGeocode =
                previousGeocode?.addr &&
                typeof previousGeocode.latitude === "number" &&
                typeof previousGeocode.longitude === "number"
              const movedSinceGeocode = hasRecentGeocode
                ? calculateDistanceMeters(
                    previousGeocode.latitude,
                    previousGeocode.longitude,
                    latitude,
                    longitude
                  )
                : Number.POSITIVE_INFINITY
              const geocodeAgeMs = Date.now() - (previousGeocode?.ts || 0)
              const shouldReuseRecentGeocode =
                hasRecentGeocode &&
                movedSinceGeocode < MIN_GEOCODE_DISTANCE_M &&
                geocodeAgeMs < MIN_GEOCODE_INTERVAL_MS

              try {
                if (shouldReuseRecentGeocode) {
                  addr = previousGeocode.addr
                } else {
                  addr = await reverseGeocodeWithOLAMaps(latitude, longitude)
                  if (addr && addr.formattedAddress && addr.formattedAddress !== "Select location") {
                    lastGeocodeRef.current = {
                      ts: Date.now(),
                      latitude,
                      longitude,
                      addr
                    }
                  }
                }
              } catch (geocodeErr) {
                console.error("❌ Reverse geocoding failed:", geocodeErr.message)
                // Try fallback geocoding
                try {
                  addr = await reverseGeocodeDirect(latitude, longitude)
                } catch (fallbackErr) {
                  console.error("❌ Fallback geocoding also failed:", fallbackErr.message)
                  // Don't use coordinates - use placeholder instead
                  addr = {
                    city: "Current Location",
                    state: "",
                    country: "",
                    area: "",
                    address: "Select location", // Don't show coordinates
                    formattedAddress: "Select location", // Don't show coordinates
                  }
                }
              }
            }
            
            // CRITICAL: Ensure formattedAddress is NEVER coordinates
            // Check if reverse geocoding returned proper address or just coordinates
            let completeFormattedAddress = addr.formattedAddress || "";
            let displayAddress = addr.address || "";
            
            // Check if formattedAddress is coordinates pattern
            const isFormattedAddressCoordinates = /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(completeFormattedAddress.trim());
            const isDisplayAddressCoordinates = /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(displayAddress.trim());
            
            // If formattedAddress is coordinates, it means reverse geocoding failed
            // Build proper address from components or use fallback
            if (isFormattedAddressCoordinates || !completeFormattedAddress || completeFormattedAddress === "Select location") {
              console.warn("⚠️⚠️⚠️ Reverse geocoding returned coordinates or empty address!")
              console.warn("⚠️ Attempting to build address from components:", {
                city: addr.city,
                state: addr.state,
                area: addr.area,
                street: addr.street,
                streetNumber: addr.streetNumber
              })
              
              // Build address from components
              const addressParts = [];
              if (addr.area && addr.area.trim() !== "") {
                addressParts.push(addr.area);
              }
              if (addr.city && addr.city.trim() !== "") {
                addressParts.push(addr.city);
              }
              if (addr.state && addr.state.trim() !== "") {
                addressParts.push(addr.state);
              }
              
              if (addressParts.length > 0) {
                completeFormattedAddress = addressParts.join(', ');
                displayAddress = addr.area || addr.city || "Select location";
              } else {
                // Final fallback - don't use coordinates
                completeFormattedAddress = addr.city || "Select location";
                displayAddress = addr.city || "Select location";
              }
            }
            
            // Also check displayAddress
            if (isDisplayAddressCoordinates) {
              displayAddress = addr.area || addr.city || "Select location";
            }
            
            // Build location object with ALL fields from reverse geocoding
            // NEVER include coordinates in formattedAddress or address
            const loc = { 
              ...addr, // This includes: city, state, area, street, streetNumber, postalCode
              latitude, 
              longitude,
              accuracy: accuracy || null,
              lastUpdated: pos.timestamp || Date.now(),
              address: displayAddress, // Locality parts for navbar display (NEVER coordinates)
              formattedAddress: completeFormattedAddress // Complete detailed address (NEVER coordinates)
            }

            const currentLoc = location
            const savedPreferredLocation = getSavedAddressLocation()
            const source = getUserLocationSource()
            if (source !== "saved" && isIncompleteAddressData(loc)) {
              if (
                savedPreferredLocation &&
                !isIncompleteAddressData(savedPreferredLocation) &&
                Number.isFinite(Number(savedPreferredLocation?.latitude)) &&
                Number.isFinite(Number(savedPreferredLocation?.longitude)) &&
                calculateDistanceMeters(
                  latitude,
                  longitude,
                  Number(savedPreferredLocation.latitude),
                  Number(savedPreferredLocation.longitude)
                ) <= 300
              ) {
                Object.assign(loc, mergeAddressFromPreferred(loc, savedPreferredLocation))
              } else if (
                currentLoc &&
                !isIncompleteAddressData(currentLoc) &&
                Number.isFinite(Number(currentLoc?.latitude)) &&
                Number.isFinite(Number(currentLoc?.longitude)) &&
                calculateDistanceMeters(
                  latitude,
                  longitude,
                  Number(currentLoc.latitude),
                  Number(currentLoc.longitude)
                ) <= 300
              ) {
                Object.assign(loc, mergeAddressFromPreferred(loc, currentLoc))
              }
            }
            
            // STABILITY: Only update if location changed significantly (>10m) OR address improved
            if (currentLoc && currentLoc.latitude && currentLoc.longitude) {
              // Calculate distance in meters (Haversine formula simplified for small distances)
              const latDiff = latitude - currentLoc.latitude
              const lngDiff = longitude - currentLoc.longitude
              const distanceMeters = Math.sqrt(latDiff * latDiff + lngDiff * lngDiff) * 111320 // ~111320m per degree
              
              // Check if address is better (more parts = more complete)
              const currentParts = (currentLoc.formattedAddress || "").split(',').filter(p => p.trim()).length
              const newParts = (loc.formattedAddress || "").split(',').filter(p => p.trim()).length
              const addressImproved = newParts > currentParts
              
              // Only update if moved >10 meters OR address significantly improved
              if (distanceMeters <= 10 && !addressImproved) {
                console.log(`📍 Location unchanged (${distanceMeters.toFixed(1)}m change), keeping stable address`)
                return // Don't update - keep current stable address
              }
              
              console.log(`📍 Location updated: ${distanceMeters.toFixed(1)}m change, address parts: ${currentParts} → ${newParts}`)
            }
            
            // Final validation - ensure formattedAddress is never coordinates
            if (loc.formattedAddress && /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(loc.formattedAddress.trim())) {
              console.error("❌❌❌ CRITICAL: formattedAddress is still coordinates! Replacing with city/area")
              loc.formattedAddress = loc.area || loc.city || "Select location";
              loc.address = loc.area || loc.city || "Select location";
            }

            // Check if location has placeholder values - don't save placeholders
            const hasPlaceholder = 
              loc.city === "Current Location" ||
              loc.address === "Select location" ||
              loc.formattedAddress === "Select location" ||
              (!loc.city && !loc.address && !loc.formattedAddress && !loc.area);
            
            if (hasPlaceholder) {
              console.warn("⚠️ Skipping live location update - contains placeholder values:", loc)
              return // Don't update location or save to DB
            }

            // Check if coordinates have changed significantly (threshold: ~10 meters)
            const coordThreshold = 0.0001 // approximately 10 meters
            const coordsChanged = 
              !prevLocationCoordsRef.current.latitude ||
              !prevLocationCoordsRef.current.longitude ||
              Math.abs(prevLocationCoordsRef.current.latitude - loc.latitude) > coordThreshold ||
              Math.abs(prevLocationCoordsRef.current.longitude - loc.longitude) > coordThreshold

            // Only update location state if coordinates changed significantly
            if (coordsChanged) {
              prevLocationCoordsRef.current = { latitude: loc.latitude, longitude: loc.longitude }
              localStorage.setItem("userLocation", JSON.stringify(loc))
              window.dispatchEvent(new CustomEvent("userLocationChanged", { detail: loc }))
              setLocation(loc)
              setPermissionGranted(true)
              setError(null)
            } else {
              // Coordinates haven't changed significantly; avoid emitting another
              // location-changed event to prevent UI refresh loops on /home.
            }

            // Debounce DB updates - timer + internal write guard both apply
            clearTimeout(updateTimerRef.current)
            updateTimerRef.current = setTimeout(() => {
              updateLocationInDB(loc).catch(err => {
                console.warn("Failed to update location in DB:", err)
              })
            }, 20000)
          } catch (err) {
            console.error("❌ Error processing live location update:", err)
            // If reverse geocoding fails, DON'T use coordinates - use placeholder
            const { latitude, longitude } = pos.coords
            const fallbackLoc = {
              latitude,
              longitude,
              city: "Current Location",
              area: "",
              state: "",
              address: "Select location", // NEVER use coordinates
              formattedAddress: "Select location", // NEVER use coordinates
              lastUpdated: pos.timestamp || Date.now(),
            }
            console.warn("⚠️ Using fallback location (reverse geocoding failed):", fallbackLoc)
            // Don't save placeholder values to localStorage
            // Only set in state for display
            console.warn("⚠️ Skipping localStorage save - fallback location contains placeholder values")
            setLocation(fallbackLoc)
            setPermissionGranted(true)
          }
        },
        (err) => {
          // Don't log timeout errors for watchPosition (it's a background operation)
          // Only log non-timeout errors
          if (err.code !== 3) {
            console.warn("⚠️ Watch position error (non-timeout):", err.code, err.message)
          }
          
          // If timeout and we haven't exceeded max retries, retry with HIGH ACCURACY GPS
          // CRITICAL: Keep using GPS (not network-based) for accurate location
          // Network-based location won't give exact landmarks like "Mama Loca Cafe"
          if (err.code === 3 && retryCount < maxRetries) {
            retryCount++
            
            // Clear current watch
            if (watchIdRef.current) {
              navigator.geolocation.clearWatch(watchIdRef.current)
              watchIdRef.current = null
            }
            
            // Retry with HIGH ACCURACY GPS (don't use network-based location)
            // Network-based location is less accurate and won't give exact landmarks
            setTimeout(() => {
              startWatch({
                enableHighAccuracy: true,   // Keep using GPS (not network-based)
                timeout: 20000,              // 20 seconds timeout (give GPS more time)
                maximumAge: 0                // Always get fresh GPS location
              })
            }, 3000) // 3 second delay before retry
            return
          }

          // If all retries failed, silently continue - don't set error state for background watch
          // The watch will keep trying in background, user won't notice
          // Only set error for non-timeout errors that are critical
          if (err.code !== 3) {
            setError(err.message)
            setPermissionGranted(false)
          }
          
          // Don't clear the watch - let it keep trying in background
          // The user might move to a location with better GPS signal
        },
        options
      )
    }

    // Start with HIGH ACCURACY GPS for live location tracking
    // CRITICAL: enableHighAccuracy: true forces GPS (not network-based) for accurate location
    // Network-based location won't give exact landmarks like "Mama Loca Cafe"
    startWatch({ 
      enableHighAccuracy: true,   // CRITICAL: Use GPS (not network-based) for accurate location
      timeout: 15000,             // 15 seconds timeout (gives GPS more time to get accurate fix)
      maximumAge: 0               // Always get fresh GPS location (no cache for live tracking)
    })
    
  }

  const stopWatchingLocation = () => {
    if (watchIdRef.current) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
    clearTimeout(updateTimerRef.current)
  }

  /* ===================== INIT ===================== */
  useEffect(() => {
    const locationSource = getUserLocationSource()
    const savedAddressLocation = getSavedAddressLocation()
    if (savedAddressLocation && locationSource !== "current") {
      setUserLocationSource("saved")
      localStorage.setItem("userLocation", JSON.stringify(savedAddressLocation))
      window.dispatchEvent(new CustomEvent("userLocationChanged", { detail: savedAddressLocation }))
      setLocation(savedAddressLocation)
      setPermissionGranted(true)
      setLoading(false)
      setError(null)

      return () => {
        stopWatchingLocation()
      }
    }

    // Load stored location first for IMMEDIATE display (no loading state)
    const stored = localStorage.getItem("userLocation")
    let shouldForceRefresh = false
    let hasInitialLocation = false
    
    if (stored) {
      try {
        const parsedLocation = JSON.parse(stored)
        const locationAgeMs = Date.now() - Number(parsedLocation?.lastUpdated || 0)
        const isLocationStale =
          !parsedLocation?.lastUpdated ||
          !Number.isFinite(locationAgeMs) ||
          locationAgeMs > LOCATION_STALE_MS
        
        // Show cached location immediately (even if incomplete) - better UX
        // We'll refresh in background but user sees something right away
        // BUT: Skip if it's just placeholder values ("Select location" or "Current Location")
        if (parsedLocation && 
            (parsedLocation.latitude || parsedLocation.city) &&
            parsedLocation.formattedAddress !== "Select location" &&
            parsedLocation.city !== "Current Location") {
          setLocation(parsedLocation)
          setPermissionGranted(true)
          setLoading(false) // Set loading to false immediately
          hasInitialLocation = true
          
          // Check if we should refresh in background for better address
          const hasCompleteAddress = parsedLocation?.formattedAddress && 
            parsedLocation.formattedAddress !== "Select location" &&
            !parsedLocation.formattedAddress.match(/^-?\d+\.\d+,\s*-?\d+\.\d+$/) &&
            parsedLocation.formattedAddress.split(',').length >= 4
          
          if (!hasCompleteAddress) {
            shouldForceRefresh = true
          }
          if (isLocationStale) {
            shouldForceRefresh = true
          }
        } else {
          shouldForceRefresh = true
        }
      } catch (err) {
        console.error("Failed to parse stored location:", err)
        shouldForceRefresh = true
      }
    }
    
    // If no cached location, try DB
    if (!hasInitialLocation) {
      fetchLocationFromDB()
        .then((dbLoc) => {
          if (dbLoc && (dbLoc.latitude || dbLoc.city)) {
            setLocation(dbLoc)
            setPermissionGranted(true)
            setLoading(false)
            hasInitialLocation = true
            // Check if we should refresh for better address
            const hasCompleteAddress = dbLoc?.formattedAddress && 
              dbLoc.formattedAddress !== "Select location" &&
              !dbLoc.formattedAddress.match(/^-?\d+\.\d+,\s*-?\d+\.\d+$/) &&
              dbLoc.formattedAddress.split(',').length >= 4
            
            if (!hasCompleteAddress) {
              shouldForceRefresh = true
            }
            const dbLocationAgeMs = Date.now() - Number(dbLoc?.lastUpdated || 0)
            if (
              !dbLoc?.lastUpdated ||
              !Number.isFinite(dbLocationAgeMs) ||
              dbLocationAgeMs > LOCATION_STALE_MS
            ) {
              shouldForceRefresh = true
            }
          } else {
            // No location found - set loading to false and show fallback
            setLoading(false)
            shouldForceRefresh = true
          }
        })
        .catch(() => {
          setLoading(false)
          shouldForceRefresh = true
        })
    }

    // Always ensure loading is false after initial check
    // Safety timeout to prevent infinite loading
    const loadingTimeout = setTimeout(() => {
      setLoading((currentLoading) => {
        if (currentLoading) {
          // Only set fallback if we still don't have a location
          setLocation((currentLocation) => {
            if (!currentLocation || 
                (currentLocation.formattedAddress === "Select location" && 
                 !currentLocation.latitude && !currentLocation.city)) {
              return {
                city: "Select location",
                address: "Select location",
                formattedAddress: "Select location"
              }
            }
            return currentLocation
          })
        }
        return false
      })
    }, 5000) // 5 second safety timeout (increased to allow background fetch to complete)
    
    // Don't set fallback immediately - wait for background fetch to complete
    // The background fetch will set the location, or we'll use the cached/DB location
    // Only set fallback if we have no location after all attempts
    
    // Request fresh location in BACKGROUND (non-blocking)
    // This updates the location silently without showing loading
    
    // Always fetch fresh location if we don't have a valid one
    // Check current location state to see if it's a placeholder
    const currentLocation = location
    const hasPlaceholder = currentLocation && 
      (currentLocation.formattedAddress === "Select location" || 
       currentLocation.city === "Current Location")
    
    const shouldFetch = shouldForceRefresh || !hasInitialLocation || hasPlaceholder
    
    if (shouldFetch) {
      getLocation(true, shouldForceRefresh) // forceFresh = true if cached location is incomplete
        .then((location) => {
          if (location && 
              location.formattedAddress !== "Select location" && 
              location.city !== "Current Location") {
            // CRITICAL: Update state with fresh location so PageNavbar displays it
            setLocation(location)
            setPermissionGranted(true)
            // Start watching for live updates
            startWatchingLocation()
          } else {
            // Retry after 2 seconds if we got placeholder
            setTimeout(() => {
              getLocation(true, true)
                .then((retryLocation) => {
                  if (retryLocation && 
                      retryLocation.formattedAddress !== "Select location" && 
                      retryLocation.city !== "Current Location") {
                    setLocation(retryLocation)
                    setPermissionGranted(true)
                    startWatchingLocation()
                  }
                })
                .catch(() => {
                  startWatchingLocation()
                })
            }, 2000)
          }
        })
        .catch((err) => {
          // Still start watching in case permission is granted later
          startWatchingLocation()
        })
    } else {
      // We have a valid location, just start watching
      startWatchingLocation()
    }
    
    // Cleanup timeout and watcher
    return () => {
      clearTimeout(loadingTimeout)
      stopWatchingLocation()
    }
  }, [])

  const requestLocation = async (forceFresh = true, updateDB = true, showLoadingIndicator = true) => {
    setLoading(true)
    setError(null)
    
    try {
      if (forceFresh) {
        setUserLocationSource("current")
        // Clear cached location to force fresh GPS + reverse geocode
        localStorage.removeItem("userLocation")
      }
      
      let nextLocation = await getLocation(updateDB, forceFresh, showLoadingIndicator)

      // One-shot refinement to match the accurate "Detect Current Location" behavior
      // used in map/address picker flows.
      if (
        nextLocation?.latitude &&
        nextLocation?.longitude &&
        isIncompleteAddressData(nextLocation)
      ) {
        try {
          const refined = await reverseGeocodeWithOLAMaps(
            Number(nextLocation.latitude),
            Number(nextLocation.longitude)
          )
          const refinedLocation = {
            ...nextLocation,
            ...refined,
            latitude: Number(nextLocation.latitude),
            longitude: Number(nextLocation.longitude),
            accuracy: nextLocation?.accuracy ?? null,
            lastUpdated: Date.now(),
          }

          if (!isIncompleteAddressData(refinedLocation)) {
            nextLocation = refinedLocation
            localStorage.setItem("userLocation", JSON.stringify(refinedLocation))
            window.dispatchEvent(new CustomEvent("userLocationChanged", { detail: refinedLocation }))
            setLocation(refinedLocation)
            setPermissionGranted(true)
            if (updateDB) {
              await updateLocationInDB(refinedLocation).catch(() => {})
            }
          }
        } catch {
          // keep original nextLocation if refinement fails
        }
      }
      
      // Restart watching for live updates
      startWatchingLocation()
      
      return nextLocation
    } catch (err) {
      setError(err.message || "Failed to get location")
      // Still try to start watching in case it works
      startWatchingLocation()
      throw err
    } finally {
      setLoading(false)
    }
  }

  return {
    location,
    loading,
    error,
    permissionGranted,
    requestLocation,
    startWatchingLocation,
    stopWatchingLocation,
  }
}
