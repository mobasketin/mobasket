import { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { useLocation } from "@/module/user/hooks/useLocation";
import { useProfile } from "@/module/user/context/ProfileContext";
import { useZone } from "@/module/user/hooks/useZone";
import { restaurantAPI, zoneAPI } from "@/lib/api";
import {
  MapPin,
  Bell,
  Search,
  Mic,
  ArrowRight,
  Home,
  Heart,
  ShoppingBag,
  Menu,
  ChefHat,
  Clock,
  Star,
  UtensilsCrossed,
  Store,
  Coffee,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_BASE_URL } from "@/lib/api/config";

const HOME_CACHE_VERSION = "v2";
const ZONE_CACHE_TTL_MS = 5 * 60 * 1000;
const RESTAURANT_CACHE_TTL_MS = 3 * 60 * 1000;

const PLACEHOLDER_TEXTS = [
  "Are you hungry !!",
  "Search for delicious food...",
  "What would you like to eat?",
  "Find your favorite restaurant",
  "Craving something special?",
  "Discover amazing dishes",
  "Order your favorite meal",
  "Explore new flavors",
  "Find the best deals",
  "What's cooking today?",
  "Search restaurants nearby",
  "Hungry? We've got you!",
];

const CAROUSEL_SLIDES = [
  {
    id: 1,
    title: "Biryani That Will Change Your Mind",
    image:
      "https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=1200&h=600&fit=crop",
    discount: "14% OFF",
    rating: "5/5",
  },
  {
    id: 2,
    title: "Delicious Pizza",
    image:
      "https://images.unsplash.com/photo-1513104890138-7c749659a591?w=1200&h=600&fit=crop",
    discount: "20% OFF",
    rating: "4.8/5",
  },
  {
    id: 3,
    title: "Fresh Burgers",
    image:
      "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=1200&h=600&fit=crop",
    discount: "15% OFF",
    rating: "4.9/5",
  },
  {
    id: 4,
    title: "Tasty Pasta",
    image:
      "https://images.unsplash.com/photo-1551183053-bf91a1d81141?w=1200&h=600&fit=crop",
    discount: "10% OFF",
    rating: "4.7/5",
  },
  {
    id: 5,
    title: "Sushi Delight",
    image:
      "https://images.unsplash.com/photo-1579584425555-c3ce17fd4351?w=1200&h=600&fit=crop",
    discount: "12% OFF",
    rating: "4.6/5",
  },
];

const readSessionCache = (key, ttlMs) => {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.timestamp || !parsed?.data) return null;
    if (Date.now() - Number(parsed.timestamp) > ttlMs) return null;
    return parsed.data;
  } catch {
    return null;
  }
};

const writeSessionCache = (key, data) => {
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({
        timestamp: Date.now(),
        data,
      }),
    );
  } catch {
    // Ignore cache write failures.
  }
};

const normalizeIdList = (values = []) =>
  Array.from(
    new Set(
      (Array.isArray(values) ? values : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    ),
  );

const haveSameIds = (left = [], right = []) => {
  const a = normalizeIdList(left).sort();
  const b = normalizeIdList(right).sort();
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
};

export default function HomePage() {
  const navigate = useNavigate();
  const { location, loading: locationLoading } = useLocation();
  const { addresses, getDefaultAddress } = useProfile();
  const [persistedAddresses, setPersistedAddresses] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("userAddresses") || "[]");
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  });
  const [currentSlide, setCurrentSlide] = useState(0);
  const [currentPlaceholderIndex, setCurrentPlaceholderIndex] = useState(0);
  const [popularRestaurants, setPopularRestaurants] = useState([]);
  const [restaurantsLoading, setRestaurantsLoading] = useState(true);
  const [matchingZoneIds, setMatchingZoneIds] = useState([]);
  const [wishlist, setWishlist] = useState(() => {
    // Load wishlist from localStorage
    const saved = localStorage.getItem("wishlist");
    return saved ? JSON.parse(saved) : [];
  });
  const zoneRequestVersionRef = useRef(0);
  const restaurantsRequestVersionRef = useRef(0);

  const extractAddressCoordinates = (address) => {
    if (!address) return null;

    const geoJsonCoordinates =
      Array.isArray(address?.location?.coordinates) && address.location.coordinates.length >= 2
        ? address.location.coordinates
        : null;

    if (
      geoJsonCoordinates &&
      Number.isFinite(Number(geoJsonCoordinates[1])) &&
      Number.isFinite(Number(geoJsonCoordinates[0])) &&
      !(Number(geoJsonCoordinates[0]) === 0 && Number(geoJsonCoordinates[1]) === 0)
    ) {
      return {
        latitude: Number(geoJsonCoordinates[1]),
        longitude: Number(geoJsonCoordinates[0]),
      };
    }

    if (
      Number.isFinite(Number(address?.latitude)) &&
      Number.isFinite(Number(address?.longitude)) &&
      !(Number(address.latitude) === 0 && Number(address.longitude) === 0)
    ) {
      return {
        latitude: Number(address.latitude),
        longitude: Number(address.longitude),
      };
    }

    return null;
  };

  const resolveSavedAddress = () => {
    const selectedAddressId = String(localStorage.getItem("userSelectedAddressId") || "").trim();
    const locationSource = String(localStorage.getItem("userLocationSource") || "").trim().toLowerCase();
    const candidateAddresses = [
      ...(Array.isArray(addresses) ? addresses : []),
      ...(Array.isArray(persistedAddresses) ? persistedAddresses : []),
    ];
    const uniqueAddresses = Array.from(
      new Map(
        candidateAddresses.map((address) => [
          String(address?._id || address?.id || address?.label || Math.random()),
          address,
        ]),
      ).values(),
    );

    if (locationSource === "saved" && selectedAddressId && uniqueAddresses.length > 0) {
      const explicitlySelectedAddress = uniqueAddresses.find(
        (address) => String(address?._id || address?.id || "").trim() === selectedAddressId,
      );
      if (explicitlySelectedAddress) return explicitlySelectedAddress;
    }

    const defaultAddress = getDefaultAddress?.();
    const defaultAddressId = String(defaultAddress?._id || defaultAddress?.id || "").trim();

    if (defaultAddressId && Array.isArray(addresses) && addresses.length > 0) {
      const hydratedDefault = addresses.find(
        (address) => String(address?._id || address?.id || "").trim() === defaultAddressId,
      );
      if (hydratedDefault) return hydratedDefault;
    }

    if (defaultAddress) return defaultAddress;

    if (Array.isArray(persistedAddresses) && persistedAddresses.length > 0) {
      return (
        persistedAddresses.find((address) => address?.isDefault) ||
        persistedAddresses[0]
      );
    }

    if (Array.isArray(addresses) && addresses.length > 0) {
      return addresses.find((address) => address?.isDefault) || addresses[0];
    }

    return null;
  };

  // Function to extract location parts for display
  // Main location: First 2 parts only (e.g., "Mama Loca, G-2")
  // Sub location: City and State (e.g., "New Palasia, Indore")
  const getLocationDisplay = (fullAddress, city, state, area) => {
    if (!fullAddress) {
      // Fallback: Use area and city/state if available
      if (area) {
        return {
          main: area,
          sub: city && state ? `${city}, ${state}` : city || state || "",
        };
      }
      if (city) {
        return {
          main: city,
          sub: state || "",
        };
      }
      return { main: "Select location", sub: "" };
    }

    // Split address by comma
    const parts = fullAddress
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);

    // Main location: First 2 parts only (e.g., "Mama Loca, G-2")
    let mainLocation = "";
    if (parts.length >= 2) {
      mainLocation = parts.slice(0, 2).join(", ");
    } else if (parts.length >= 1) {
      mainLocation = parts[0];
    }

    // Sub location: City and State (prefer from location object, fallback to address parts)
    let subLocation = "";
    if (city && state) {
      subLocation = `${city}, ${state}`;
    } else if (city) {
      subLocation = city;
    } else if (state) {
      subLocation = state;
    } else if (parts.length >= 5) {
      // Fallback: Try to extract city and state from address parts
      // Usually city and state are in the middle/end of address
      const cityIndex = parts.findIndex(
        (p) =>
          p.toLowerCase().includes("indore") ||
          p.toLowerCase().includes("city") ||
          (p.length > 3 && !p.match(/^\d/)),
      );
      if (cityIndex !== -1 && cityIndex < parts.length - 1) {
        subLocation = `${parts[cityIndex]}, ${parts[cityIndex + 1]}`;
      }
    }

    return {
      main: mainLocation || "Select location",
      sub: subLocation,
    };
  };

  // Get location from localStorage as fallback
  const [storedLocation, setStoredLocation] = useState(null);

  useEffect(() => {
    try {
      const stored = localStorage.getItem("userLocation");
      if (stored) {
        const parsed = JSON.parse(stored);
        setStoredLocation(parsed);
      }
    } catch (err) {
      console.error("Failed to parse stored location:", err);
    }

    const syncStoredLocation = (event) => {
      try {
        const nextLocation =
          event?.detail && typeof event.detail === "object"
            ? event.detail
            : JSON.parse(localStorage.getItem("userLocation") || "null");
        if (nextLocation && typeof nextLocation === "object") {
          setStoredLocation(nextLocation);
        }
      } catch {
        // Ignore malformed event payloads or storage parse errors.
      }
    };

    const handleStorageLocationSync = (event) => {
      if (event.key === "userLocation") {
        syncStoredLocation();
      }
    };

    window.addEventListener("userLocationChanged", syncStoredLocation);
    window.addEventListener("storage", handleStorageLocationSync);

    return () => {
      window.removeEventListener("userLocationChanged", syncStoredLocation);
      window.removeEventListener("storage", handleStorageLocationSync);
    };
  }, []);

  useEffect(() => {
    if (Array.isArray(addresses) && addresses.length > 0) {
      setPersistedAddresses(addresses);
    }
  }, [addresses]);

  const selectedAddress = useMemo(() => {
    return resolveSavedAddress();
  }, [addresses, getDefaultAddress, persistedAddresses]);

  useEffect(() => {
    if (!selectedAddress) return;

    try {
      const nextLocation = {
        ...(selectedAddress.location && typeof selectedAddress.location === "object"
          ? selectedAddress.location
          : {}),
        ...selectedAddress,
        address:
          selectedAddress.address ||
          selectedAddress.formattedAddress ||
          selectedAddress.street ||
          "",
        formattedAddress:
          selectedAddress.formattedAddress ||
          selectedAddress.address ||
          "",
        city: selectedAddress.city || selectedAddress.location?.city || "",
        state: selectedAddress.state || selectedAddress.location?.state || "",
        area:
          selectedAddress.area ||
          selectedAddress.location?.area ||
          selectedAddress.label ||
          "",
      };

      const coords = extractAddressCoordinates(selectedAddress);
      if (coords) {
        nextLocation.latitude = coords.latitude;
        nextLocation.longitude = coords.longitude;
      }

      localStorage.setItem("userLocationSource", "saved");
      localStorage.setItem("userLocation", JSON.stringify(nextLocation));
      window.dispatchEvent(new CustomEvent("userLocationChanged", { detail: nextLocation }));
    } catch {
      // Ignore localStorage sync issues.
    }
  }, [selectedAddress]);

  const effectiveLocation = useMemo(() => {
    // Always prefer the user's chosen saved/default address to avoid mixed header lines.
    const sourceLocation =
      (selectedAddress && typeof selectedAddress === "object" && (selectedAddress.formattedAddress || selectedAddress.address || selectedAddress.area || selectedAddress.city))
        ? selectedAddress
        : (location && typeof location === "object" && (location.formattedAddress || location.address || location.area || location.city))
          ? location
          : (storedLocation && typeof storedLocation === "object" && (storedLocation.formattedAddress || storedLocation.address || storedLocation.area || storedLocation.city))
            ? storedLocation
            : null;

    if (!sourceLocation) return null;

    const coords = extractAddressCoordinates(sourceLocation);
    const nestedLocation =
      sourceLocation?.location && typeof sourceLocation.location === "object"
        ? sourceLocation.location
        : {};

    return {
      ...sourceLocation,
      latitude:
        coords?.latitude ??
        (Number.isFinite(Number(nestedLocation?.latitude))
          ? Number(nestedLocation?.latitude)
          : undefined),
      longitude:
        coords?.longitude ??
        (Number.isFinite(Number(nestedLocation?.longitude))
          ? Number(nestedLocation?.longitude)
          : undefined),
      address:
        sourceLocation.address ||
        sourceLocation.street ||
        sourceLocation.formattedAddress ||
        "",
      formattedAddress:
        sourceLocation.formattedAddress ||
        "",
      city: sourceLocation.city || nestedLocation?.city || "",
      state: sourceLocation.state || nestedLocation?.state || "",
      area:
        sourceLocation.area ||
        nestedLocation?.area ||
        sourceLocation.label ||
        "",
    };
  }, [location, storedLocation, selectedAddress]);

  const { zoneId, isOutOfService } = useZone(effectiveLocation, "mofood");

  const savedAddressDisplay = useMemo(() => {
    if (!effectiveLocation) return null;

    const formattedAddress = String(
      effectiveLocation?.formattedAddress ||
      effectiveLocation?.address ||
      ""
    ).trim();

    const fullAddressParts = [
      effectiveLocation?.addressLine1,
      effectiveLocation?.street,
      effectiveLocation?.area || effectiveLocation?.location?.area,
      effectiveLocation?.city || effectiveLocation?.location?.city,
      effectiveLocation?.state || effectiveLocation?.location?.state,
      effectiveLocation?.zipCode || effectiveLocation?.pincode || effectiveLocation?.postalCode,
    ]
      .map((part) => String(part || "").trim())
      .filter(Boolean);

    const fullAddress = formattedAddress || fullAddressParts.join(", ");
    const addressSegments = fullAddress
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

    const main = addressSegments.slice(0, 2).join(", ") || "Saved address";
    const sub = addressSegments.slice(2).join(", ");

    return { main, sub };
  }, [effectiveLocation]);

  useEffect(() => {
    const resolveMatchingZones = async () => {
      const latitude = Number(effectiveLocation?.latitude);
      const longitude = Number(effectiveLocation?.longitude);
      const fallbackZoneIds = zoneId ? [zoneId] : [];
      const requestVersion = zoneRequestVersionRef.current + 1;
      zoneRequestVersionRef.current = requestVersion;

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        setMatchingZoneIds((prev) =>
          haveSameIds(prev, fallbackZoneIds) ? prev : fallbackZoneIds,
        );
        return;
      }

      const roundedLat = Number(latitude.toFixed(4));
      const roundedLng = Number(longitude.toFixed(4));
      const cacheKey = `home:zones:${HOME_CACHE_VERSION}:mofood:${roundedLat}:${roundedLng}`;
      const cachedZoneIds = normalizeIdList(readSessionCache(cacheKey, ZONE_CACHE_TTL_MS));
      if (cachedZoneIds.length > 0) {
        setMatchingZoneIds((prev) =>
          haveSameIds(prev, cachedZoneIds) ? prev : cachedZoneIds,
        );
        return;
      }

      try {
        const response = await zoneAPI.detectAllZones(latitude, longitude, "mofood");
        if (zoneRequestVersionRef.current !== requestVersion) return;

        const matchedZoneIds = normalizeIdList(
          Array.isArray(response?.data?.data?.zoneIds)
            ? response.data.data.zoneIds.map((value) => String(value || "").trim())
            : [],
        );

        if (matchedZoneIds.length > 0) {
          writeSessionCache(cacheKey, matchedZoneIds);
          setMatchingZoneIds((prev) =>
            haveSameIds(prev, matchedZoneIds) ? prev : matchedZoneIds,
          );
          return;
        }

        setMatchingZoneIds((prev) =>
          haveSameIds(prev, fallbackZoneIds) ? prev : fallbackZoneIds,
        );
      } catch {
        if (zoneRequestVersionRef.current !== requestVersion) return;
        setMatchingZoneIds((prev) =>
          haveSameIds(prev, fallbackZoneIds) ? prev : fallbackZoneIds,
        );
      }
    };

    resolveMatchingZones();
  }, [effectiveLocation?.latitude, effectiveLocation?.longitude, zoneId]);

  // Get display location parts
  // Priority: formattedAddress > address > area/city
  // IMPORTANT: Sub location ALWAYS uses city and state from location object, never from address parts
  const locationDisplay = (() => {
    if (savedAddressDisplay) {
      return savedAddressDisplay;
    }

    let mainLocation = "";
    let subLocation = "";

    // Get main location from address (first 2 parts)
    if (effectiveLocation?.formattedAddress) {
      const parts = effectiveLocation.formattedAddress
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      if (parts.length >= 2) {
        mainLocation = parts.slice(0, 2).join(", ");
      } else if (parts.length >= 1) {
        mainLocation = parts[0];
      }
    } else if (effectiveLocation?.address) {
      const parts = effectiveLocation.address
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      if (parts.length >= 2) {
        mainLocation = parts.slice(0, 2).join(", ");
      } else if (parts.length >= 1) {
        mainLocation = parts[0];
      }
    } else if (effectiveLocation?.area) {
      mainLocation = effectiveLocation.area;
    } else if (effectiveLocation?.city) {
      mainLocation = effectiveLocation.city;
    } else {
      mainLocation = "Select location";
    }

    // Sub location: ALWAYS use city and state from location object (never from address parts)
    // Check if city and state exist in location object
    const hasCity =
      effectiveLocation?.city &&
      effectiveLocation.city.trim() !== "" &&
      effectiveLocation.city !== "Unknown City";
    const hasState =
      effectiveLocation?.state && effectiveLocation.state.trim() !== "";

    if (hasCity && hasState) {
      subLocation = `${effectiveLocation.city}, ${effectiveLocation.state}`;
    } else if (hasCity) {
      subLocation = effectiveLocation.city;
    } else if (hasState) {
      subLocation = effectiveLocation.state;
    } else {
      // If city/state not available in location object, try to extract from formattedAddress
      // This is a fallback - formattedAddress format: "Mama Loca, G-2, Princess Center 6/3, Opposite Manpasand Garden, New Palasia, Indore, 452001, India"
      if (effectiveLocation?.formattedAddress) {
        const parts = effectiveLocation.formattedAddress
          .split(",")
          .map((part) => part.trim())
          .filter((part) => part.length > 0);

        // For Indian addresses: city and state are usually before pincode (which is a 6-digit number)
        if (parts.length >= 4) {
          // Find pincode index (6-digit number)
          const pincodeIndex = parts.findIndex((part) => /^\d{6}$/.test(part));

          if (pincodeIndex > 1) {
            // City is 2 positions before pincode, State is 1 position before pincode
            const cityPart = parts[pincodeIndex - 2];
            const statePart = parts[pincodeIndex - 1];

            // Validate: both should be non-empty and not numbers
            if (
              cityPart &&
              statePart &&
              !cityPart.match(/^\d+$/) &&
              !statePart.match(/^\d+$/) &&
              cityPart.length > 2 &&
              statePart.length > 2
            ) {
              subLocation = `${cityPart}, ${statePart}`;
            }
          }

          // Method 2: Direct extraction - if we have 8 parts, city and state are at index 4 and 5
          // Format: "Mama Loca, G-2, Princess Center 6/3, Opposite Manpasand Garden, New Palasia, Indore, 452001, India"
          // parts[4] = "New Palasia" (city), parts[5] = "Indore" (state)
          if (!subLocation && parts.length >= 6) {
            // If we have pincode at index 6, city and state are at 4 and 5
            if (pincodeIndex === 6 && parts.length >= 7) {
              const cityPart = parts[4];
              const statePart = parts[5];

              if (
                cityPart &&
                statePart &&
                !cityPart.match(/^\d+$/) &&
                !statePart.match(/^\d+$/) &&
                cityPart.length > 2 &&
                statePart.length > 2
              ) {
                subLocation = `${cityPart}, ${statePart}`;
              }
            }
          }

          // Method 3: Simple fallback - if we have 6+ parts, always try parts[4] and parts[5]
          // This is the most reliable method for the given address format
          if (!subLocation && parts.length >= 6) {
            // Directly use parts[4] and parts[5] if they look like city/state
            const cityPart = parts[4];
            const statePart = parts[5];

            if (
              cityPart &&
              statePart &&
              !cityPart.match(/^\d+$/) &&
              !statePart.match(/^\d+$/) &&
              cityPart.length > 2 &&
              statePart.length > 2 &&
              !cityPart.toLowerCase().includes("center") &&
              !cityPart.toLowerCase().includes("princess") &&
              !cityPart.toLowerCase().includes("opposite") &&
              !cityPart.toLowerCase().includes("garden")
            ) {
              subLocation = `${cityPart}, ${statePart}`;
            }
          }

          // Method 4: Fallback - If pincode not found or extraction failed, try alternative method
          if (!subLocation && parts.length >= 4) {
            // Last part is usually "India", second last might be pincode
            const lastPart = parts[parts.length - 1];
            const secondLastPart = parts[parts.length - 2];

            // If last part is "India" and second last is pincode (6-digit)
            if (lastPart === "India" && /^\d{6}$/.test(secondLastPart)) {
              // City and state are 3 and 4 positions before "India"
              // Format: "..., New Palasia, Indore, 452001, India"
              // parts[length-1] = "India"
              // parts[length-2] = "452001" (pincode)
              // parts[length-3] = "Indore" (state)
              // parts[length-4] = "New Palasia" (city)
              const cityPart = parts[parts.length - 4];
              const statePart = parts[parts.length - 3];

              if (
                cityPart &&
                statePart &&
                !cityPart.match(/^\d+$/) &&
                !statePart.match(/^\d+$/) &&
                cityPart.length > 2 &&
                statePart.length > 2
              ) {
                subLocation = `${cityPart}, ${statePart}`;
              }
            }
          }
        }
      }

      // If still empty, leave it empty
      if (!subLocation) {
        subLocation = "";
      }
    }

    return {
      main: mainLocation,
      sub: subLocation,
    };
  })();

  // Debug: Log location data
  useEffect(() => {
    // Intentionally left empty after removing verbose console logging
  }, [location, storedLocation, effectiveLocation, locationDisplay]);

  // Show toast notification
  // Show toast notification
  const showToast = (message) => {
    toast.success(message);
  };

  // Auto-slide effect
  useEffect(() => {
    // Auto-slide carousel
    const interval = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % CAROUSEL_SLIDES.length);
    }, 4000); // Change slide every 4 seconds

    return () => {
      clearInterval(interval);
    };
  }, []);

  // Rotate placeholder text
  useEffect(() => {
    const placeholderInterval = setInterval(() => {
      setCurrentPlaceholderIndex(
        (prev) => (prev + 1) % PLACEHOLDER_TEXTS.length,
      );
    }, 2000); // Change placeholder every 2 seconds

    return () => clearInterval(placeholderInterval);
  }, []);

  // Save wishlist to localStorage whenever it changes
  useEffect(() => {
    localStorage.setItem("wishlist", JSON.stringify(wishlist));
    // Dispatch custom event to notify other components
    window.dispatchEvent(new Event("wishlistUpdated"));
  }, [wishlist]);

  // Toggle wishlist item
  const toggleWishlist = (item, type = "food") => {
    const itemId =
      type === "food" ? `food-${item.id}` : `restaurant-${item.id}`;
    const { id, ...restItem } = item;
    const wishlistItem = {
      id: itemId,
      type,
      originalId: item.id, // Store original ID separately
      ...restItem,
    };

    setWishlist((prev) => {
      const isInWishlist = prev.some((w) => w.id === itemId);
      if (isInWishlist) {
        return prev.filter((w) => w.id !== itemId);
      } else {
        // Show toast notification
        const itemName = type === "food" ? item.name : item.name;
        toast.success(
          `Your ${type === "food" ? "food item" : "restaurant"} "${itemName}" is added to wishlist`,
        );
        return [...prev, wishlistItem];
      }
    });
  };

  // Check if item is in wishlist
  const isInWishlist = (item, type = "food") => {
    const itemId =
      type === "food" ? `food-${item.id}` : `restaurant-${item.id}`;
    return wishlist.some((w) => w.id === itemId);
  };

  // Food categories
  const categories = [
    {
      id: 1,
      name: "American",
      image:
        "https://images.unsplash.com/photo-1551183053-bf91a1d81141?w=200&h=200&fit=crop",
      color: "bg-blue-100",
    },
    {
      id: 2,
      name: "Bengali",
      image:
        "https://images.unsplash.com/photo-1551024506-0bccd828d307?w=200&h=200&fit=crop",
      color: "bg-orange-100",
    },
    {
      id: 3,
      name: "Caribbean",
      image:
        "https://images.unsplash.com/photo-1559339352-11d035aa65de?w=200&h=200&fit=crop",
      color: "bg-pink-100",
    },
    {
      id: 4,
      name: "Chinese",
      image:
        "https://images.unsplash.com/photo-1525755662778-989d0524087e?w=200&h=200&fit=crop",
      color: "bg-purple-100",
    },
    {
      id: 5,
      name: "Italian",
      image:
        "https://images.unsplash.com/photo-1551183053-bf91a1d81141?w=200&h=200&fit=crop",
      color: "bg-green-100",
    },
    {
      id: 6,
      name: "Mexican",
      image:
        "https://images.unsplash.com/photo-1626700051175-6818013e1d4f?w=200&h=200&fit=crop",
      color: "bg-yellow-100",
    },
    {
      id: 7,
      name: "Indian",
      image:
        "https://images.unsplash.com/photo-1585937421612-70a008356fbe?w=200&h=200&fit=crop",
      color: "bg-red-100",
    },
  ];

  // Today's Trends items
  const trendsItems = [
    {
      id: 1,
      name: "Red n hot pizza",
      description: "Spicy chicken, beef",
      image:
        "https://images.unsplash.com/photo-1628840042765-356cda07504e?w=400&h=400&fit=crop",
      price: "₹9.50",
      rating: 4.5,
      reviews: 25,
    },
    {
      id: 2,
      name: "Meat Pasta",
      description: "meat & Basil",
      image:
        "https://images.unsplash.com/photo-1551183053-bf91a1d81141?w=400&h=400&fit=crop",
      price: "₹9.50",
      rating: 4.5,
      reviews: 25,
    },
    {
      id: 3,
      name: "Brushetta",
      description: "topings & tomato",
      image:
        "https://images.unsplash.com/photo-1572442388796-11668a67e53d?w=400&h=400&fit=crop",
      price: "₹9.50",
      rating: 4.5,
      reviews: 25,
    },
    {
      id: 4,
      name: "Salad",
      description: "Baked Salmon",
      image:
        "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=400&h=400&fit=crop",
      price: "₹9.50",
      rating: 4.5,
      reviews: 25,
    },
  ];

  const normalizeCity = (value) => String(value || "").trim().toLowerCase();
  const backendOrigin = useMemo(() => {
    try {
      return new URL(API_BASE_URL).origin;
    } catch {
      return "";
    }
  }, []);

  const extractImageUrl = (value, seen = new Set()) => {
    if (!value) return "";
    if (typeof value === "string") return value.trim();
    if (typeof value === "object") {
      // Handle nested image objects safely.
      const candidates = [
        value.url,
        value.image,
        value.imageUrl,
        value.secure_url,
        value.src,
        value.profileImageUrl,
        value.profileImage,
      ];
      for (const candidate of candidates) {
        if (!candidate) continue;
        if (typeof candidate === "string") return candidate.trim();
        if (typeof candidate === "object" && !seen.has(candidate)) {
          seen.add(candidate);
          const nested = extractImageUrl(candidate, seen);
          if (nested) return nested;
        }
      }
    }
    return "";
  };

  const resolveRestaurantImageUrl = (value) => {
    const raw = extractImageUrl(value);
    if (!raw) return "";

    const normalized = raw.replace(/\\/g, "/").trim();
    if (!normalized) return "";
    if (/^(https?:|data:|blob:)/i.test(normalized)) return normalized;

    if (normalized.startsWith("//")) {
      const protocol = typeof window !== "undefined" ? window.location.protocol : "https:";
      return `${protocol}${normalized}`;
    }

    if (!backendOrigin) return normalized;

    if (normalized.startsWith("/")) return `${backendOrigin}${normalized}`;
    if (normalized.startsWith("uploads/") || normalized.startsWith("public/")) {
      return `${backendOrigin}/${normalized}`;
    }

    return normalized;
  };

  useEffect(() => {
    const fetchPopularRestaurants = async () => {
      const requestVersion = restaurantsRequestVersionRef.current + 1;
      restaurantsRequestVersionRef.current = requestVersion;

      try {
        const city = effectiveLocation?.city;
        const normalizedCurrentCity = normalizeCity(city);
        if ((!city || city === "Current Location") && matchingZoneIds.length === 0) {
          setPopularRestaurants((prev) => (prev.length === 0 ? prev : []));
          setRestaurantsLoading(false);
          return;
        }

        const zoneIdsToQuery = normalizeIdList(
          matchingZoneIds.length > 0 ? matchingZoneIds : zoneId ? [zoneId] : [],
        );
        const cacheKey = `home:restaurants:${HOME_CACHE_VERSION}:${normalizedCurrentCity || "no-city"}:${zoneIdsToQuery.join(",")}`;
        const cachedRestaurants = readSessionCache(cacheKey, RESTAURANT_CACHE_TTL_MS);
        if (Array.isArray(cachedRestaurants) && cachedRestaurants.length > 0) {
          setPopularRestaurants(cachedRestaurants);
          setRestaurantsLoading(false);
          return;
        }

        setRestaurantsLoading(true);

        const responses = zoneIdsToQuery.length > 0
          ? await Promise.all(
            zoneIdsToQuery.map((currentZoneId) =>
              restaurantAPI.getRestaurants({
                platform: "mofood",
                limit: 24,
                zoneId: currentZoneId,
                onlyZone: "true",
                lite: "true",
              }),
            ),
          )
          : [
            await restaurantAPI.getRestaurants({
              platform: "mofood",
              limit: 24,
              lite: "true",
              ...(city && city !== "Current Location" ? { city } : {}),
            }),
          ];

        if (restaurantsRequestVersionRef.current !== requestVersion) return;

        const rawRestaurants = responses.flatMap((response) =>
          Array.isArray(response?.data?.data?.restaurants) ? response.data.data.restaurants : [],
        );

        const dedupedRestaurants = Array.from(
          new Map(
            rawRestaurants.map((restaurant) => [
              String(restaurant?._id || restaurant?.restaurantId || restaurant?.slug || restaurant?.name),
              restaurant,
            ]),
          ).values(),
        );

        const cityFilteredRestaurants = dedupedRestaurants.filter((restaurant) => {
          if (String(restaurant?.platform || "").toLowerCase() !== "mofood") return false;
          if (zoneIdsToQuery.length > 0) return true;
          if (!normalizedCurrentCity) return true;

          const restaurantCity = normalizeCity(
            restaurant?.location?.city ||
            restaurant?.city ||
            restaurant?.address?.city
          );

          return restaurantCity === normalizedCurrentCity;
        });

        const transformedRestaurants = cityFilteredRestaurants.map((restaurant) => {
          const coverImages = Array.isArray(restaurant?.coverImages)
            ? restaurant.coverImages.map(resolveRestaurantImageUrl).filter(Boolean)
            : [];
          const menuImages = Array.isArray(restaurant?.menuImages)
            ? restaurant.menuImages.map(resolveRestaurantImageUrl).filter(Boolean)
            : [];
          const foodImage =
            coverImages[0] ||
            menuImages[0] ||
            resolveRestaurantImageUrl(restaurant?.profileImage) ||
            resolveRestaurantImageUrl(restaurant?.image) ||
            resolveRestaurantImageUrl(restaurant?.logo) ||
            resolveRestaurantImageUrl(restaurant?.storeImage) ||
            "https://images.unsplash.com/photo-1512058564366-18510be2db19?w=400&h=300&fit=crop";

          const cuisines = Array.isArray(restaurant?.cuisines)
            ? restaurant.cuisines.filter(Boolean).join(", ")
            : String(restaurant?.cuisine || "Multi-cuisine");

          const rawTime =
            restaurant?.estimatedDeliveryTime ||
            restaurant?.deliveryTime ||
            restaurant?.avgDeliveryTime ||
            "25-30 min";
          const deliveryTime =
            typeof rawTime === "number" ? `${rawTime} min` : String(rawTime);

          const numericRating = Number(restaurant?.rating || restaurant?.averageRating || 0);

          return {
            id: restaurant?._id || restaurant?.restaurantId || restaurant?.slug || restaurant?.name,
            slug:
              restaurant?.slug ||
              String(restaurant?.name || "")
                .toLowerCase()
                .replace(/\s+/g, "-"),
            name: restaurant?.name || "Restaurant",
            foodImage,
            restaurantIcon: UtensilsCrossed,
            cuisines,
            distance: restaurant?.distance || "",
            deliveryTime,
            rating: Number.isFinite(numericRating) && numericRating > 0 ? numericRating.toFixed(1) : "N/A",
          };
        });

        writeSessionCache(cacheKey, transformedRestaurants);
        setPopularRestaurants(transformedRestaurants);
      } catch {
        if (restaurantsRequestVersionRef.current !== requestVersion) return;
        setPopularRestaurants((prev) => (prev.length === 0 ? prev : []));
      } finally {
        if (restaurantsRequestVersionRef.current === requestVersion) {
          setRestaurantsLoading(false);
        }
      }
    };

    fetchPopularRestaurants();
  }, [effectiveLocation?.city, matchingZoneIds, zoneId]);

  return (
    <div className="min-h-screen bg-[#f6e9dc] overflow-x-hidden pb-20">
      {/* Top Header - Orange Bar - Reduced Size */}
      <div className="bg-[#ff8100] w-full px-4 py-3 relative rounded-b-3xl">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <MapPin className="w-4 h-4 text-white flex-shrink-0" fill="red" />
            <div className="flex-1 min-w-0">
              <p className="text-white text-xs font-medium mb-0.5">
                {selectedAddress ? "Saved Address" : "Your Location"}
              </p>
              <div className="flex items-center gap-1">
                <div className="flex-1 min-w-0">
                  {!savedAddressDisplay && locationLoading && !location ? (
                    <p className="text-white text-sm font-bold truncate">
                      Loading...
                    </p>
                  ) : (
                    <>
                      <p className="text-white text-sm font-bold truncate">
                        {locationDisplay.main || "Select location"}
                      </p>
                      {locationDisplay.sub && (
                        <p className="text-white text-[10px] truncate">
                          {locationDisplay.sub}
                        </p>
                      )}
                    </>
                  )}
                </div>
                <svg
                  className="w-2.5 h-2.5 text-white flex-shrink-0"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M19 9l-7 7-7-7"
                  />
                </svg>
              </div>
            </div>
          </div>
          <button className="p-1 flex-shrink-0">
            <Bell className="w-5 h-5 text-white" />
          </button>
        </div>
      </div>

      {/* Search Bar Container - Adjusted */}
      <div className="px-4 pt-3 pb-4 relative -mt-5">
        {/* Search Bar - Half above header, half below, more rounded, less width */}
        <div className="bg-white rounded-2xl flex items-center gap-3 px-4 py-3 shadow-lg mx-auto max-w-[90%] relative z-10">
          <Search className="w-5 h-5 text-gray-400" />
          <input
            type="text"
            placeholder={PLACEHOLDER_TEXTS[currentPlaceholderIndex]}
            className="flex-1 outline-none text-sm text-gray-700 placeholder-gray-400 transition-all duration-300"
          />
{/* <button className="p-1">
            <Mic className="w-5 h-5 text-gray-400" />
          </button> */}
        </div>
      </div>
      {isOutOfService && (
        <div className="px-4 mb-4">
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
            <p className="text-sm font-semibold text-red-700">You are out of zone</p>
          </div>
        </div>
      )}

      {/* Promotional Banner Carousel - Full Image Background */}
      <div className="px-4 mb-6">
        <div
          className="relative rounded-xl overflow-hidden h-36 md:h-48 cursor-pointer"
          onClick={() => navigate(`/food/${CAROUSEL_SLIDES[currentSlide].id}`)}
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={currentSlide}
              initial={{ opacity: 0, x: 300 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -300 }}
              transition={{
                duration: 0.6,
                ease: [0.4, 0, 0.2, 1],
              }}
              className="absolute inset-0"
            >
              {/* Full Banner Image */}
              <img
                src={CAROUSEL_SLIDES[currentSlide].image}
                alt={CAROUSEL_SLIDES[currentSlide].title}
                className="w-full h-full object-cover"
                fetchPriority="high"
                decoding="async"
                onError={(e) => {
                  e.target.src = `https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=1200&h=600&fit=crop`;
                }}
              />

              {/* Gradient Overlay for better text readability */}
              <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/50 to-transparent" />

              {/* Content Overlay */}
              <div className="absolute inset-0 flex items-center px-4 py-3">
                <div className="flex-1 z-10">
                  <motion.h2
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.2, duration: 0.5 }}
                    className="text-white text-base md:text-xl font-bold mb-2 md:mb-3"
                  >
                    {CAROUSEL_SLIDES[currentSlide].title}
                  </motion.h2>
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.3, duration: 0.5 }}
                    className="flex items-center gap-2 md:gap-3 mb-2 md:mb-3"
                  >
                    <Button className="bg-transparent border-2 border-[#ff8100] text-white hover:bg-[#ff8100] rounded-full px-3 md:px-5 py-1.5 md:py-2 text-xs md:text-sm font-semibold transition-colors">
                      Order Now
                    </Button>
                    {CAROUSEL_SLIDES[currentSlide].rating && (
                      <span className="text-white text-xs md:text-sm font-semibold bg-white/20 backdrop-blur-sm px-2 md:px-3 py-1 md:py-1.5 rounded-full">
                        {CAROUSEL_SLIDES[currentSlide].rating}
                      </span>
                    )}
                  </motion.div>
                </div>
              </div>

              {/* Discount Tag */}
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ delay: 0.4, type: "spring", stiffness: 200 }}
                className="absolute bottom-2 md:bottom-4 right-2 md:right-4 bg-[#ff8100] text-white rounded-full px-2 md:px-3 py-1 md:py-1.5 text-[10px] md:text-xs font-bold shadow-lg"
              >
                {CAROUSEL_SLIDES[currentSlide].discount}
              </motion.div>
            </motion.div>
          </AnimatePresence>

          {/* Carousel Indicators */}
          <div className="absolute bottom-2 md:bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2 z-20">
            {CAROUSEL_SLIDES.map((_, index) => (
              <button
                key={index}
                onClick={() => setCurrentSlide(index)}
                className={`h-1.5 md:h-2 rounded-full transition-all duration-300 ${index === currentSlide
                  ? "bg-[#ff8100] w-5 md:w-6"
                  : "bg-white/50 w-1.5 md:w-2 hover:bg-white/70"
                  }`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Today's Trends Section */}
      <div className="px-4 mb-6">
        <h3 className="text-lg font-bold text-[#ff8100] mb-1">
          Today's Trends
        </h3>
        <p className="text-sm text-gray-600 mb-4">
          Here's what you might like to taste
        </p>

        <div className="grid grid-cols-2 gap-3">
          {trendsItems.map((item) => (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4 }}
              whileHover={{ y: -5 }}
              className="bg-white rounded-xl overflow-hidden shadow-sm hover:shadow-md transition-shadow cursor-pointer flex flex-col h-full"
              onClick={() => navigate(`/food/${item.id}`)}
            >
              {/* Image Container */}
              <div className="relative flex-shrink-0">
                <img
                  src={item.image}
                  alt={item.name}
                  className="w-full h-32 object-cover rounded-t-xl"
                  loading="lazy"
                  decoding="async"
                  onError={(e) => {
                    e.target.src = `https://images.unsplash.com/photo-1513104890138-7c749659a591?w=400&h=400&fit=crop`;
                  }}
                />
                {/* Price Badge - Top Left - White oval with black border */}
                <div className="absolute top-1.5 left-1.5 bg-white border-2 border-black rounded-full px-2 py-0.5">
                  <span className="text-[10px] font-bold text-gray-900">
                    {item.price}
                  </span>
                </div>
                {/* Favorite Icon - Top Right */}
                <button
                  className="absolute top-1.5 right-1.5 p-0.5 hover:scale-110 transition-transform z-10"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleWishlist(item, "food");
                  }}
                >
                  <Heart
                    className={`w-4 h-4 transition-all ${isInWishlist(item, "food")
                      ? "text-red-500 fill-red-500"
                      : "text-gray-400 hover:text-red-500"
                      }`}
                  />
                </button>
              </div>

              {/* Content */}
              <div className="p-2.5 flex flex-col flex-1">
                {/* Title and Rating - Same Row */}
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h4 className="text-xs font-bold text-gray-900 flex-1 line-clamp-2">
                    {item.name}
                  </h4>
                  <div className="flex items-center gap-0.5 flex-shrink-0">
                    <Star className="w-3 h-3 fill-yellow-400 text-yellow-400" />
                    <span className="text-[10px] font-semibold text-gray-900">
                      {item.rating}
                    </span>
                    <span className="text-[10px] text-gray-500">
                      ({item.reviews}+)
                    </span>
                  </div>
                </div>

                {/* Add Button */}
                <Button
                  className="w-full bg-[#ff8100] hover:bg-[#e67300] text-white text-xs font-semibold py-1.5 rounded-lg"
                  onClick={(e) => {
                    e.stopPropagation();
                    showToast("Item added to the cart");
                    // Handle add to cart logic here
                  }}
                >
                  Add
                </Button>
              </div>
            </motion.div>
          ))}
        </div>
      </div>

      {/* Popular Restaurants Section */}
      <div className="px-4 mb-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-gray-900">
            Popular Restaurants
          </h3>
          <button className="w-8 h-8 rounded-full border-2 border-[#ff8100] flex items-center justify-center hover:bg-[#ff8100]/10 transition-colors">
            <ArrowRight className="w-4 h-4 text-[#ff8100]" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 md:gap-6">
          {restaurantsLoading && (
            <div className="col-span-full rounded-xl bg-white px-4 py-5 text-sm font-medium text-gray-500 shadow-sm text-center">
              Loading restaurants for your zones...
            </div>
          )}
          {!restaurantsLoading && popularRestaurants.length === 0 && (
            <div className="col-span-full rounded-xl bg-white px-4 py-5 text-sm font-medium text-gray-500 shadow-sm text-center">
              No restaurants available in your zones right now.
            </div>
          )}
          {popularRestaurants.map((restaurant) => (
            <motion.div
              key={restaurant.id}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4 }}
              whileHover={{ y: -8, scale: 1.02 }}
              className="w-full h-full bg-white rounded-2xl overflow-visible shadow-[0_4px_15px_rgba(0,0,0,0.05)] hover:shadow-xl transition-all duration-300 cursor-pointer flex flex-col"
              onClick={() => {
                navigate(`/restaurants/${restaurant.slug}`);
              }}
            >
              {/* Food Image - Large */}
              <div className="relative w-full h-40 sm:h-40 rounded-t-xl overflow-hidden bg-gray-100">
                <img
                  src={restaurant.foodImage}
                  alt={restaurant.name}
                  className="w-full h-full object-cover"
                  loading="lazy"
                  decoding="async"
                  onError={(e) => {
                    if (e.currentTarget.dataset.fallbackApplied === "1") return;
                    e.currentTarget.dataset.fallbackApplied = "1";
                    e.target.src = `https://images.unsplash.com/photo-1512058564366-18510be2db19?w=400&h=300&fit=crop`;
                  }}
                />
                {/* Heart Icon - Top Right */}
                <button
                  className="absolute top-2 right-2 p-1.5 bg-white/80 backdrop-blur-sm rounded-full hover:scale-110 transition-transform z-10"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleWishlist(restaurant, "restaurant");
                  }}
                >
                  <Heart
                    className={`w-4 h-4 transition-all ${isInWishlist(restaurant, "restaurant")
                      ? "text-amber-700 fill-amber-700"
                      : "text-gray-400 hover:text-amber-700"
                      }`}
                  />
                </button>
                {/* Distance Badge - Bottom Right (White Banner with Orange Border) */}
                <div className="absolute bottom-2 right-2 bg-white border-2 border-[#ff8100] rounded-lg px-2.5 py-1 shadow-md">
                  <span className="text-[10px] font-bold text-gray-900">
                    {restaurant.distance}
                  </span>
                </div>
              </div>

              {/* Restaurant Details */}
              <div className="p-3 pt-4 relative flex-1 flex flex-col">
                {/* Restaurant Icon - Half on image, half below (Overlapping) */}
                <div className="absolute -top-6 left-4 w-12 h-12 bg-white border border-gray-100 rounded-xl flex items-center justify-center flex-shrink-0 shadow-[0_4px_10px_rgba(0,0,0,0.1)] z-10 transition-transform group-hover:scale-110">
                  {restaurant.restaurantIcon && (
                    <restaurant.restaurantIcon className="w-6 h-6 text-[#ff8100]" />
                  )}
                </div>

                {/* Restaurant Name and Cuisines */}
                <div className="ml-16 mb-2 flex-1">
                  <h4 className="text-base font-extrabold text-gray-900 mb-1 line-clamp-1 group-hover:text-[#ff8100] transition-colors">
                    {restaurant.name}
                  </h4>
                  <p className="text-[11px] text-gray-500 line-clamp-2 leading-relaxed">
                    {restaurant.cuisines}
                  </p>
                </div>

                {/* Rating and Time - Bottom Row with Orange Icons */}
                <div className="flex items-center gap-4 mt-auto pt-3 border-t border-gray-50">
                  <div className="flex items-center gap-1.5">
                    <div className="bg-orange-50 p-1 rounded-md">
                      <Star className="w-3.5 h-3.5 text-[#ff8100] fill-[#ff8100]" />
                    </div>
                    <span className="text-xs font-bold text-gray-900">
                      {restaurant.rating}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 ml-auto">
                    <Clock className="w-3.5 h-3.5 text-[#ff8100]" />
                    <span className="text-xs font-medium text-gray-600">
                      {restaurant.deliveryTime}
                    </span>
                  </div>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      </div>

      {/* Find Nearby Restaurant Banner */}
      <div className="px-4 mb-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="bg-gradient-to-r from-[#f6e9dc] to-[#fef5e7] rounded-2xl overflow-hidden shadow-md relative min-h-[140px] md:min-h-[180px]"
        >
          <div className="flex items-center gap-3 md:gap-6 p-4 md:p-8 h-full">
            {/* Left Side - Cafe Illustration */}
            <div className="flex items-center justify-center flex-shrink-0 w-24 h-24 md:w-40 md:h-40 relative">
              {/* Umbrella with alternating orange and white segments */}
              <div className="absolute top-1 left-1/2 -translate-x-1/2 w-16 h-16 md:w-28 md:h-28 z-10">
                <div className="relative w-full h-full">
                  {/* Umbrella segments */}
                  <div className="absolute inset-0 rounded-t-full overflow-hidden">
                    <div className="w-full h-full bg-[#ff8100]"></div>
                    <div className="absolute top-0 left-0 w-1/2 h-full bg-white rounded-tl-full"></div>
                  </div>
                  {/* Umbrella pole */}
                  <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-10 md:h-16 bg-gray-400 rounded-full"></div>
                </div>
              </div>
              {/* Table with white tablecloth */}
              <div className="absolute bottom-6 md:bottom-12 left-1/2 -translate-x-1/2 w-14 h-14 md:w-24 md:h-24 bg-white rounded-full shadow-lg flex items-center justify-center z-20">
                {/* Plant on table */}
                <div className="relative">
                  <div className="w-7 h-7 md:w-12 md:h-12 bg-green-500 rounded-full flex items-center justify-center">
                    <div className="w-4 h-4 md:w-7 md:h-7 bg-red-500 rounded-full"></div>
                  </div>
                </div>
              </div>
              {/* Chairs - Black ornate frames with orange seats */}
              <div className="absolute bottom-3 md:bottom-8 left-3 md:left-8 w-6 h-6 md:w-10 md:h-10 z-10">
                <div className="w-full h-full relative">
                  {/* Chair frame */}
                  <div className="absolute inset-0 border-2 border-gray-800 rounded-lg"></div>
                  {/* Chair seat */}
                  <div className="absolute bottom-0 left-0 right-0 h-2.5 md:h-4 bg-[#ff8100] rounded-b-lg"></div>
                </div>
              </div>
              <div className="absolute bottom-3 md:bottom-8 right-3 md:right-8 w-6 h-6 md:w-10 md:h-10 z-10">
                <div className="w-full h-full relative">
                  {/* Chair frame */}
                  <div className="absolute inset-0 border-2 border-gray-800 rounded-lg"></div>
                  {/* Chair seat */}
                  <div className="absolute bottom-0 left-0 right-0 h-2.5 md:h-4 bg-[#ff8100] rounded-b-lg"></div>
                </div>
              </div>
            </div>

            {/* Center - Text Content */}
            <div className="flex-1 min-w-0 flex flex-col justify-center">
              <h3 className="text-base md:text-2xl font-bold text-gray-900 mb-0.5 md:mb-2 whitespace-nowrap">
                Find Nearby
              </h3>
              <p className="text-[10px] md:text-sm text-gray-700 leading-tight">
                Restaurant Near from You
              </p>
            </div>

            {/* Right Side - Button with Map Pin */}
            <div className="flex flex-col items-center gap-2 md:gap-3 flex-shrink-0">
              {/* Map Pin Icon - Above Button */}
              <div className="relative">
                <MapPin
                  className="w-6 h-6 md:w-10 md:h-10 text-red-500"
                  fill="red"
                />
              </div>
              {/* See Location Button */}
              <Button
                onClick={() => {
                  // Handle location click
                }}
                className="bg-[#ff8100] hover:bg-[#e67300] text-white font-semibold px-4 py-2 md:px-8 md:py-3 rounded-lg text-sm md:text-base shadow-md transition-all hover:scale-105 whitespace-nowrap"
              >
                See Location
              </Button>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Bottom Navigation Bar - Mobile Only */}
      <div className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 shadow-lg z-50">
        <div className="flex items-center justify-around py-2 px-4">
          <button className="flex flex-col items-center gap-1 p-2 text-[#ff8100]">
            <Home className="w-6 h-6" />
            <span className="text-xs text-[#ff8100] font-medium">Home</span>
          </button>
          <button
            onClick={() => navigate("/wishlist")}
            className="flex flex-col items-center gap-1 p-2 text-gray-600 hover:text-[#ff8100] transition-colors"
          >
            <Heart className="w-6 h-6" />
            <span className="text-xs text-gray-600 font-medium">Wishlist</span>
          </button>
          <button className="flex flex-col items-center gap-1 p-2 -mt-8">
            <div className="bg-white rounded-full p-3 shadow-lg border-2 border-gray-200">
              <ChefHat className="w-6 h-6 text-gray-600" />
            </div>
          </button>
          <button
            onClick={() => navigate("/orders")}
            className="flex flex-col items-center gap-1 p-2 text-gray-600 hover:text-[#ff8100] transition-colors"
          >
            <ShoppingBag className="w-6 h-6" />
            <span className="text-xs text-gray-600 font-medium">Orders</span>
          </button>
          <button className="flex flex-col items-center gap-1 p-2 text-gray-600">
            <Menu className="w-6 h-6" />
            <span className="text-xs text-gray-600 font-medium">Menu</span>
          </button>
        </div>
      </div>
    </div>
  );
}
