import { useState, useEffect, useRef } from "react"
import { useNavigate, useLocation } from "react-router-dom"
import { MapPin, Search, Save, Loader2, ArrowLeft } from "lucide-react"
import RestaurantNavbar from "../components/RestaurantNavbar"
import { restaurantAPI, groceryStoreAPI, zoneAPI } from "@/lib/api"
import { getGoogleMapsApiKey } from "@/lib/utils/googleMapsApiKey"
import { Loader } from "@googlemaps/js-api-loader"

const parseAddressComponents = (components = []) => {
  const byType = (type) => components.find((component) => component.types?.includes(type))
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
  const zipCode = byType("postal_code")?.long_name || ""
  const landmark = byType("point_of_interest")?.long_name || ""

  return {
    addressLine1: [streetNumber, route].filter(Boolean).join(" ").trim(),
    addressLine2: "",
    area: sublocality || city,
    city,
    state,
    landmark,
    zipCode,
  }
}

export default function ZoneSetup() {
  const navigate = useNavigate()
  const location = useLocation()
  const isGroceryStore = location.pathname.startsWith("/store")
  const mapRef = useRef(null)
  const mapInstanceRef = useRef(null)
  const markerRef = useRef(null)
  const zonePolygonsRef = useRef([])
  const autocompleteInputRef = useRef(null)
  const autocompleteRef = useRef(null)
  
  const [googleMapsApiKey, setGoogleMapsApiKey] = useState("")
  const [mapLoading, setMapLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [restaurantData, setRestaurantData] = useState(null)
  const [locationSearch, setLocationSearch] = useState("")
  const [selectedLocation, setSelectedLocation] = useState(null)
  const [selectedAddress, setSelectedAddress] = useState("")
  const [availableZones, setAvailableZones] = useState([])

  const updateSelectedLocation = (lat, lng, address, components = []) => {
    const parsedAddress = parseAddressComponents(components)
    const normalizedLat = Number(Number(lat).toFixed(6))
    const normalizedLng = Number(Number(lng).toFixed(6))
    const resolvedAddress = String(address || "").trim() || `${normalizedLat}, ${normalizedLng}`

    setLocationSearch(resolvedAddress)
    setSelectedAddress(resolvedAddress)
    setSelectedLocation({
      lat: normalizedLat,
      lng: normalizedLng,
      address: resolvedAddress,
      formattedAddress: resolvedAddress,
      addressLine1: parsedAddress.addressLine1 || restaurantData?.location?.addressLine1 || "",
      addressLine2: parsedAddress.addressLine2 || restaurantData?.location?.addressLine2 || "",
      area: parsedAddress.area || restaurantData?.location?.area || "",
      city: parsedAddress.city || restaurantData?.location?.city || "",
      state: parsedAddress.state || restaurantData?.location?.state || "",
      landmark: parsedAddress.landmark || restaurantData?.location?.landmark || "",
      zipCode:
        parsedAddress.zipCode ||
        restaurantData?.location?.zipCode ||
        restaurantData?.location?.pincode ||
        "",
    })

    updateMarker(normalizedLat, normalizedLng, resolvedAddress)
  }

  useEffect(() => {
    fetchRestaurantData()
    fetchActiveZones()
    loadGoogleMaps()
  }, [isGroceryStore])

  useEffect(() => {
    if (!mapLoading && mapInstanceRef.current && window.google) {
      renderZoneOverlays()
    }
  }, [mapLoading, availableZones])

  useEffect(() => {
    return () => {
      zonePolygonsRef.current.forEach((polygon) => polygon?.setMap?.(null))
      zonePolygonsRef.current = []
    }
  }, [])

  // Initialize Places Autocomplete when map is loaded
  useEffect(() => {
    if (!mapLoading && mapInstanceRef.current && autocompleteInputRef.current && window.google?.maps?.places && !autocompleteRef.current) {
      const autocomplete = new window.google.maps.places.Autocomplete(autocompleteInputRef.current, {
        types: ['geocode', 'establishment'],
        componentRestrictions: { country: 'in' } // Restrict to India
      })
      
      autocomplete.addListener('place_changed', () => {
        const place = autocomplete.getPlace()
        if (place.geometry && place.geometry.location && mapInstanceRef.current) {
          const placeLocation = place.geometry.location
          const lat = placeLocation.lat()
          const lng = placeLocation.lng()
          
          // Center map on selected location
          mapInstanceRef.current.setCenter(placeLocation)
          mapInstanceRef.current.setZoom(17) // Zoom in when location is selected

          updateSelectedLocation(lat, lng, place.formatted_address || place.name || "", place.address_components || [])
        }
      })
      
      autocompleteRef.current = autocomplete
    }
  }, [mapLoading])

  // Load existing restaurant location when data is fetched
  useEffect(() => {
    if (restaurantData?.location && mapInstanceRef.current && !mapLoading && window.google) {
      const location = restaurantData.location
      let lat = null
      let lng = null
      
      // Get coordinates from different possible structures
      if (location.coordinates && Array.isArray(location.coordinates) && location.coordinates.length >= 2) {
        lng = location.coordinates[0]
        lat = location.coordinates[1]
      } else if (location.latitude && location.longitude) {
        lat = parseFloat(location.latitude)
        lng = parseFloat(location.longitude)
      }
      
      if (lat && lng && !isNaN(lat) && !isNaN(lng)) {
        const locationObj = new window.google.maps.LatLng(lat, lng)
        mapInstanceRef.current.setCenter(locationObj)
        mapInstanceRef.current.setZoom(17)
        
        const address = location.formattedAddress || location.address || formatAddress(location) || ""
        updateSelectedLocation(lat, lng, address)
      }
    }
  }, [restaurantData, mapLoading])

  const fetchRestaurantData = async () => {
    try {
      const response = isGroceryStore
        ? await groceryStoreAPI.getCurrentStore()
        : await restaurantAPI.getCurrentRestaurant()
      const data = isGroceryStore
        ? (response?.data?.data?.store || response?.data?.store || response?.data?.data?.restaurant || response?.data?.restaurant)
        : (response?.data?.data?.restaurant || response?.data?.restaurant)
      if (data) {
        setRestaurantData(data)
      }
    } catch (error) {
      console.error(`Error fetching ${isGroceryStore ? "store" : "restaurant"} data:`, error)
    }
  }

  const fetchActiveZones = async () => {
    try {
      const platform = isGroceryStore ? "mogrocery" : "mofood"
      const response = await zoneAPI.getActiveZones(platform)
      const zones = response?.data?.data?.zones || []
      setAvailableZones(Array.isArray(zones) ? zones : [])
    } catch (error) {
      console.error("Error fetching active zones:", error)
      setAvailableZones([])
    }
  }

  const getPolygonPaths = (coordinates = []) =>
    (Array.isArray(coordinates) ? coordinates : [])
      .map((coord) => ({
        lat: Number(coord?.latitude ?? coord?.lat),
        lng: Number(coord?.longitude ?? coord?.lng),
      }))
      .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng))

  const renderZoneOverlays = () => {
    if (!mapInstanceRef.current || !window.google) return

    zonePolygonsRef.current.forEach((polygon) => polygon?.setMap?.(null))
    zonePolygonsRef.current = []

    availableZones.forEach((zone) => {
      const outerPaths = getPolygonPaths(zone?.coordinates)
      if (outerPaths.length >= 3) {
        const outerPolygon = new window.google.maps.Polygon({
          paths: outerPaths,
          strokeColor: "#7c3aed",
          strokeOpacity: 0.9,
          strokeWeight: 2,
          fillColor: "#7c3aed",
          fillOpacity: 0.14,
          map: mapInstanceRef.current,
          clickable: false,
        })
        zonePolygonsRef.current.push(outerPolygon)
      }

      const layers = Array.isArray(zone?.layers) ? zone.layers : []
      layers.forEach((layer) => {
        const layerPaths = getPolygonPaths(layer?.coordinates)
        if (layerPaths.length < 3) return

        const layerColor =
          layer?.type === "inner"
            ? "#16a34a"
            : layer?.type === "outer"
              ? "#2563eb"
              : "#7c3aed"

        const layerPolygon = new window.google.maps.Polygon({
          paths: layerPaths,
          strokeColor: layerColor,
          strokeOpacity: 0.95,
          strokeWeight: 2,
          fillColor: layerColor,
          fillOpacity: 0.2,
          map: mapInstanceRef.current,
          clickable: false,
        })
        zonePolygonsRef.current.push(layerPolygon)
      })
    })
  }

  const loadGoogleMaps = async () => {
    try {
      console.log("📍 Starting Google Maps load...")
      
      // Fetch API key from database
      let apiKey = null
      try {
        apiKey = await getGoogleMapsApiKey()
        console.log("📍 API Key received:", apiKey ? `Yes (${apiKey.substring(0, 10)}...)` : "No")
        
        if (!apiKey || apiKey.trim() === "") {
          console.error("❌ API key is empty or not found in database")
          setMapLoading(false)
          alert("Google Maps API key not found in database. Please contact administrator to add the API key in admin panel.")
          return
        }
      } catch (apiKeyError) {
        console.error("❌ Error fetching API key from database:", apiKeyError)
        setMapLoading(false)
        alert("Failed to fetch Google Maps API key from database. Please check your connection or contact administrator.")
        return
      }
      
      setGoogleMapsApiKey(apiKey)
      
      // Wait for Google Maps to be loaded from main.jsx if it's loading
      let retries = 0
      const maxRetries = 100 // Wait up to 10 seconds
      
      console.log("📍 Waiting for Google Maps to load from main.jsx...")
      while (!window.google && retries < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, 100))
        retries++
      }

      // Wait for mapRef to be available (retry mechanism)
      let refRetries = 0
      const maxRefRetries = 50 // Wait up to 5 seconds for ref
      while (!mapRef.current && refRetries < maxRefRetries) {
        await new Promise(resolve => setTimeout(resolve, 100))
        refRetries++
      }

      if (!mapRef.current) {
        console.error("❌ mapRef.current is still null after waiting")
        setMapLoading(false)
        alert("Failed to initialize map container. Please refresh the page.")
        return
      }

      // If Google Maps is already loaded, use it directly
      if (window.google && window.google.maps) {
        console.log("✅ Google Maps already loaded from main.jsx, initializing map...")
        initializeMap(window.google)
        return
      }

      // If Google Maps is not loaded yet and we have an API key, use Loader as fallback
      if (apiKey) {
        console.log("📍 Google Maps not loaded from main.jsx, loading with Loader...")
        const loader = new Loader({
          apiKey: apiKey,
          version: "weekly",
          libraries: ["places"]
        })

        const google = await loader.load()
        console.log("✅ Google Maps loaded via Loader, initializing map...")
        initializeMap(google)
      } else {
        console.error("❌ No API key available")
        setMapLoading(false)
        alert("Google Maps API key not found. Please contact administrator.")
      }
    } catch (error) {
      console.error("❌ Error loading Google Maps:", error)
      setMapLoading(false)
      alert(`Failed to load Google Maps: ${error.message}. Please refresh the page or contact administrator.`)
    }
  }

  const initializeMap = (google) => {
    try {
      if (!mapRef.current) {
        console.error("❌ mapRef.current is null in initializeMap")
        setMapLoading(false)
        return
      }

      console.log("📍 Initializing map...")
      // Initial location (India center)
      const initialLocation = { lat: 20.5937, lng: 78.9629 }

      // Create map
      const map = new google.maps.Map(mapRef.current, {
        center: initialLocation,
        zoom: 5,
        mapTypeControl: true,
        mapTypeControlOptions: {
          style: google.maps.MapTypeControlStyle.HORIZONTAL_BAR,
          position: google.maps.ControlPosition.TOP_RIGHT,
          mapTypeIds: [google.maps.MapTypeId.ROADMAP, google.maps.MapTypeId.SATELLITE]
        },
        zoomControl: true,
        streetViewControl: false,
        fullscreenControl: true,
        scrollwheel: true,
        gestureHandling: 'greedy',
        disableDoubleClickZoom: false,
      })

      mapInstanceRef.current = map
      console.log("✅ Map initialized successfully")
      renderZoneOverlays()

      // Add click listener to place marker
      map.addListener('click', (event) => {
        const lat = event.latLng.lat()
        const lng = event.latLng.lng()
        
        // Reverse geocode to get address
        const geocoder = new google.maps.Geocoder()
        geocoder.geocode({ location: { lat, lng } }, (results, status) => {
          if (status === 'OK' && results && results.length > 0) {
            updateSelectedLocation(lat, lng, results[0].formatted_address, results[0].address_components || [])
          } else {
            // If geocoding fails, still allow pinning
            const address = `${lat.toFixed(6)}, ${lng.toFixed(6)}`
            updateSelectedLocation(lat, lng, address)
          }
        })
      })

      setMapLoading(false)
      console.log("✅ Map loading complete")
    } catch (error) {
      console.error("❌ Error in initializeMap:", error)
      setMapLoading(false)
      alert("Failed to initialize map. Please refresh the page.")
    }
  }

  const updateMarker = (lat, lng, address) => {
    if (!mapInstanceRef.current || !window.google) return

    // Remove existing marker
    if (markerRef.current) {
      markerRef.current.setMap(null)
    }

    // Create new marker
    const marker = new window.google.maps.Marker({
      position: { lat, lng },
      map: mapInstanceRef.current,
      draggable: true,
      animation: window.google.maps.Animation.DROP,
      title: address || `${isGroceryStore ? "Store" : "Restaurant"} Location`
    })

    // Add info window
    const infoWindow = new window.google.maps.InfoWindow({
      content: `
        <div style="padding: 8px; max-width: 250px;">
          <strong>${isGroceryStore ? "Store" : "Restaurant"} Location</strong><br/>
          <small>${address || `${lat.toFixed(6)}, ${lng.toFixed(6)}`}</small>
        </div>
      `
    })

    marker.addListener('click', () => {
      infoWindow.open(mapInstanceRef.current, marker)
    })

    // Update location when marker is dragged
    marker.addListener('dragend', (event) => {
      const newLat = event.latLng.lat()
      const newLng = event.latLng.lng()
      
      // Reverse geocode new position
      const geocoder = new window.google.maps.Geocoder()
      geocoder.geocode({ location: { lat: newLat, lng: newLng } }, (results, status) => {
        if (status === 'OK' && results && results.length > 0) {
          updateSelectedLocation(newLat, newLng, results[0].formatted_address, results[0].address_components || [])
        } else {
          const newAddress = `${newLat.toFixed(6)}, ${newLng.toFixed(6)}`
          updateSelectedLocation(newLat, newLng, newAddress)
        }
      })
    })

    markerRef.current = marker
  }

  const formatAddress = (location) => {
    if (!location) return ""
    
    if (location.formattedAddress && location.formattedAddress.trim() !== "") {
      return location.formattedAddress.trim()
    }
    
    if (location.address && location.address.trim() !== "") {
      return location.address.trim()
    }
    
    const parts = []
    if (location.addressLine1) parts.push(location.addressLine1.trim())
    if (location.addressLine2) parts.push(location.addressLine2.trim())
    if (location.area) parts.push(location.area.trim())
    if (location.city) parts.push(location.city.trim())
    if (location.state) parts.push(location.state.trim())
    if (location.zipCode || location.pincode) parts.push((location.zipCode || location.pincode).trim())
    
    return parts.length > 0 ? parts.join(", ") : ""
  }

  const handleSaveLocation = async () => {
    if (!selectedLocation) {
      alert("Please select a location on the map first")
      return
    }

    try {
      setSaving(true)
      
      const { lat, lng, address, addressLine1, addressLine2, area, city, state, landmark, zipCode } = selectedLocation
      const locationPayload = {
        ...(restaurantData?.location || {}),
        latitude: lat,
        longitude: lng,
        coordinates: [lng, lat],
        formattedAddress: address,
        address,
        addressLine1: addressLine1 || restaurantData?.location?.addressLine1 || "",
        addressLine2: addressLine2 || restaurantData?.location?.addressLine2 || "",
        area: area || restaurantData?.location?.area || "",
        city: city || restaurantData?.location?.city || "",
        state: state || restaurantData?.location?.state || "",
        landmark: landmark || restaurantData?.location?.landmark || "",
        zipCode: zipCode || restaurantData?.location?.zipCode || restaurantData?.location?.pincode || "",
        pincode: zipCode || restaurantData?.location?.pincode || restaurantData?.location?.zipCode || "",
        postalCode: zipCode || restaurantData?.location?.postalCode || restaurantData?.location?.zipCode || "",
      }
      
      // Update store/restaurant location
      const response = isGroceryStore
        ? await groceryStoreAPI.updateProfile({ location: locationPayload })
        : await restaurantAPI.updateProfile({ location: locationPayload })

      const updatedEntity =
        response?.data?.data?.restaurant ||
        response?.data?.data?.store ||
        response?.data?.restaurant ||
        response?.data?.store

      if (updatedEntity) {
        setRestaurantData(updatedEntity)
        try {
          const storageKey = isGroceryStore ? "grocery-store_user" : "restaurant_user"
          const cachedRaw = localStorage.getItem(storageKey)
          const cachedValue = cachedRaw ? JSON.parse(cachedRaw) : {}
          localStorage.setItem(
            storageKey,
            JSON.stringify({
              ...cachedValue,
              ...updatedEntity,
              location: updatedEntity.location || locationPayload,
            }),
          )
          window.dispatchEvent(new Event(isGroceryStore ? "groceryStoreAuthChanged" : "restaurantAuthChanged"))
          if (!isGroceryStore) {
            window.dispatchEvent(new Event("restaurantProfileRefresh"))
          }
        } catch (storageError) {
          console.error("Failed to sync updated profile cache:", storageError)
        }

        alert("Location saved successfully!")
      } else {
        throw new Error("Failed to save location")
      }
    } catch (error) {
      console.error("Error saving location:", error)
      alert(error.response?.data?.message || "Failed to save location. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <RestaurantNavbar />
      <div className="p-4 md:p-6 max-w-7xl mx-auto">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between mb-6">
          <div className="flex items-center gap-3 mb-4 md:mb-0">
            {/* Back Button */}
            <button
              onClick={() => navigate(-1)}
              className="p-2 hover:bg-gray-100 rounded-full transition-colors"
              aria-label="Go back"
            >
              <ArrowLeft className="w-5 h-5 text-gray-700" />
            </button>
            <div className="w-10 h-10 rounded-lg bg-red-500 flex items-center justify-center">
              <MapPin className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">Zone Setup</h1>
              <p className="text-sm text-gray-600">
                Set your {isGroceryStore ? "store" : "restaurant"} location on the map
              </p>
            </div>
          </div>
        </div>

        {/* Search Bar */}
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4 mb-6">
          <div className="flex items-center gap-3">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
              <input
                ref={autocompleteInputRef}
                type="text"
                value={locationSearch}
                onChange={(e) => setLocationSearch(e.target.value)}
                placeholder={`Search for your ${isGroceryStore ? "store" : "restaurant"} location...`}
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent"
              />
            </div>
            <button
              onClick={handleSaveLocation}
              disabled={!selectedLocation || saving}
              className="flex items-center gap-2 px-6 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors disabled:bg-gray-400 disabled:cursor-not-allowed"
            >
              {saving ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save className="w-5 h-5" />
                  <span>Save Location</span>
                </>
              )}
            </button>
          </div>
          {selectedLocation && (
            <div className="mt-3 p-3 bg-green-50 border border-green-200 rounded-lg">
              <p className="text-sm text-gray-700">
                <strong>Selected Location:</strong> {selectedAddress}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                Coordinates: {selectedLocation.lat.toFixed(6)}, {selectedLocation.lng.toFixed(6)}
              </p>
            </div>
          )}
        </div>

        {/* Instructions */}
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-6">
          <h3 className="text-sm font-semibold text-blue-900 mb-2">How to set your location:</h3>
          <ul className="text-sm text-blue-800 space-y-1 list-disc list-inside">
            <li>Search for your location using the search bar above, or</li>
            <li>Click anywhere on the map to place a pin at that location</li>
            <li>You can drag the pin to adjust the exact position</li>
            <li>Colored polygons show available delivery zones and their layers</li>
            <li>Click "Save Location" to save your {isGroceryStore ? "store" : "restaurant"} location</li>
          </ul>
        </div>

        {/* Map Container */}
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden relative">
          {/* Always render the map div, show loading overlay on top */}
          <div ref={mapRef} className="w-full h-[600px]" style={{ minHeight: '600px' }} />
          {mapLoading && (
            <div className="absolute inset-0 bg-white flex items-center justify-center z-10">
              <div className="text-center">
                <Loader2 className="w-8 h-8 animate-spin text-red-600 mx-auto mb-2" />
                <p className="text-gray-600">Loading map...</p>
                <p className="text-xs text-gray-400 mt-2">If this takes too long, please refresh the page</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
