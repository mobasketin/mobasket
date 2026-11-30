import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader } from "@googlemaps/js-api-loader";
import { MapPin, Navigation, LocateFixed } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getGoogleMapsApiKey } from "@/lib/utils/googleMapsApiKey";
import { geocodeAddress } from "@/lib/utils/addressGeocoding";
import { locationAPI } from "@/lib/api";

const DEFAULT_CENTER = { lat: 22.7196, lng: 75.8577 };
const DESIRED_GPS_ACCURACY_METERS = 30;
const MAX_GPS_ACCURACY_METERS = 150;
const GPS_WATCH_TIMEOUT_MS = 20000;
const GPS_SETTLE_DELAY_MS = 4000;

function toFiniteNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function buildTypedAddressQuery(address = {}) {
  const preferredFormattedAddress = String(address?.formattedAddress || "").trim();
  if (preferredFormattedAddress && preferredFormattedAddress.length >= 8) {
    return preferredFormattedAddress;
  }

  const street = String(address?.street || "").trim();
  const additionalDetails = String(address?.additionalDetails || "").trim();
  const city = String(address?.city || "").trim();
  const state = String(address?.state || "").trim();
  const zipCode = String(address?.zipCode || "").trim();

  const parts = [
    hasMeaningfulStreet(street) ? street : "",
    hasMeaningfulStreet(additionalDetails) ? additionalDetails : "",
    city,
    state,
    zipCode,
  ]
    .map((part) => String(part || "").trim())
    .filter(Boolean);

  return [...new Set(parts.map((part) => part.toLowerCase()))]
    .map((normalized) => parts.find((part) => part.toLowerCase() === normalized))
    .filter(Boolean)
    .join(", ");
}

function hasMeaningfulStreet(value) {
  const text = String(value || "").trim();
  if (!text) return false;
  const normalized = text.toLowerCase();
  if (text.includes(",")) return false;
  if (/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(text)) return false;
  if (!/[a-z]/i.test(text)) return false;
  if (["district", "state", "india"].some((token) => normalized.includes(token))) return false;
  return text.length >= 3;
}

function resolveStreetForForm(...candidates) {
  const cleaned = candidates
    .map((candidate) => String(candidate || "").trim())
    .filter(Boolean);

  const strict = cleaned.find((candidate) => hasMeaningfulStreet(candidate));
  if (strict) return strict;

  const relaxed = cleaned.find((candidate) => {
    const lower = candidate.toLowerCase();
    if (/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(candidate)) return false;
    if (lower === "india") return false;
    if (lower.includes("district") || lower.includes("division") || lower.includes("zone")) return false;
    return true;
  });
  return relaxed || "";
}

function haversineDistanceMeters(lat1, lng1, lat2, lng2) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const earthRadiusMeters = 6371000;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusMeters * c;
}

function pickBestGoogleResult(results = [], latitude = null, longitude = null) {
  if (!Array.isArray(results) || results.length === 0) return null;

  const score = (entry, latitude = null, longitude = null) => {
    const types = Array.isArray(entry?.types) ? entry.types : [];
    let value = 0;
    if (types.includes("street_address")) value += 100;
    if (types.includes("intersection")) value += 90;
    if (types.includes("premise")) value += 80;
    if (types.includes("subpremise")) value += 70;
    if (types.includes("route")) value += 60;
    if (types.includes("point_of_interest")) value += 40;
    if (types.includes("establishment")) value += 30;
    if (types.includes("sublocality")) value += 20;
    if (types.includes("locality")) value += 10;
    if (entry?.partial_match) value -= 40;

    const locationType = String(entry?.geometry?.location_type || "").toUpperCase();
    if (locationType === "ROOFTOP") value += 60;
    if (locationType === "RANGE_INTERPOLATED") value += 35;
    if (locationType === "GEOMETRIC_CENTER") value += 10;
    if (locationType === "APPROXIMATE") value -= 10;

    const resultLat = toFiniteNumber(
      typeof entry?.geometry?.location?.lat === "function"
        ? entry.geometry.location.lat()
        : entry?.geometry?.location?.lat,
    );
    const resultLng = toFiniteNumber(
      typeof entry?.geometry?.location?.lng === "function"
        ? entry.geometry.location.lng()
        : entry?.geometry?.location?.lng,
    );

    if (
      latitude !== null &&
      longitude !== null &&
      resultLat !== null &&
      resultLng !== null
    ) {
      const distanceMeters = haversineDistanceMeters(latitude, longitude, resultLat, resultLng);
      value -= Math.min(distanceMeters / 5, 80);
    }

    return value;
  };

  const queryLat = toFiniteNumber(latitude);
  const queryLng = toFiniteNumber(longitude);
  return [...results].sort((a, b) => score(b, queryLat, queryLng) - score(a, queryLat, queryLng))[0] || results[0];
}

function pickBestBackendResult(results = [], latitude = null, longitude = null) {
  if (!Array.isArray(results) || results.length === 0) return null;

  const score = (entry) => {
    const components = entry?.address_components || {};
    const componentArray = Array.isArray(components) ? components : [];
    const formattedAddress = String(entry?.formatted_address || entry?.formattedAddress || "").trim();
    const types = Array.isArray(entry?.types) ? entry.types : [];
    const route = Array.isArray(components)
      ? components.find((c) => c.types?.includes("route"))?.long_name || ""
      : components.route || "";
    const postalCode = Array.isArray(components)
      ? components.find((c) => c.types?.includes("postal_code"))?.long_name || ""
      : components.postalCode || components.postal_code || components.zipCode || "";
    const locality = Array.isArray(components)
      ? components.find((c) => c.types?.includes("locality"))?.long_name || ""
      : components.city || components.locality || "";
    const premise = Array.isArray(components)
      ? componentArray.find((c) => c.types?.includes("premise"))?.long_name || ""
      : components.premise || "";

    let value = 0;
    if (hasMeaningfulStreet(route)) value += 40;
    if (hasMeaningfulStreet(premise)) value += 30;
    if (postalCode) value += 25;
    if (locality) value += 20;
    if (formattedAddress.split(",").filter(Boolean).length >= 4) value += 15;
    if (types.includes("street_address")) value += 40;
    if (types.includes("premise")) value += 30;
    if (types.includes("route")) value += 20;

    const resultLat = toFiniteNumber(
      entry?.geometry?.location?.lat ?? entry?.location?.lat ?? entry?.latitude,
    );
    const resultLng = toFiniteNumber(
      entry?.geometry?.location?.lng ?? entry?.location?.lng ?? entry?.longitude,
    );

    if (
      latitude !== null &&
      longitude !== null &&
      resultLat !== null &&
      resultLng !== null
    ) {
      const distanceMeters = haversineDistanceMeters(latitude, longitude, resultLat, resultLng);
      value -= Math.min(distanceMeters / 5, 80);
    }

    return value;
  };

  return [...results].sort((a, b) => score(b) - score(a))[0] || results[0];
}

function extractAddressFromGoogleResult(result, latitude, longitude) {
  const components = Array.isArray(result?.address_components) ? result.address_components : [];
  const byType = (type) => components.find((component) => component?.types?.includes(type))?.long_name || "";

  const streetNumber = byType("street_number");
  const route = byType("route");
  const premise = byType("premise") || byType("subpremise");
  const neighborhood = byType("sublocality_level_1") || byType("sublocality") || byType("neighborhood");
  const city = byType("locality") || byType("administrative_area_level_2");
  const state = byType("administrative_area_level_1");
  const zipCode = byType("postal_code");
  const formattedAddress = String(result?.formatted_address || "").trim();

  return {
    street: resolveStreetForForm([streetNumber, route].filter(Boolean).join(" "), route, premise, neighborhood),
    formattedAddress,
    additionalDetails: resolveStreetForForm(neighborhood, premise, route, ""),
    city,
    state,
    zipCode,
    latitude: String(latitude),
    longitude: String(longitude),
  };
}

function hasDeepLocationData(address = {}) {
  const street = String(address?.street || "").trim();
  const additional = String(address?.additionalDetails || "").trim();
  const zipCode = String(address?.zipCode || "").trim();
  const formatted = String(address?.formattedAddress || "").trim();

  return (
    hasMeaningfulStreet(street) ||
    (additional && !additional.toLowerCase().includes("district")) ||
    Boolean(zipCode) ||
    formatted.split(",").filter(Boolean).length >= 4
  );
}

function scoreAddressDetail(address = {}) {
  const street = String(address?.street || "").trim();
  const additional = String(address?.additionalDetails || "").trim();
  const city = String(address?.city || "").trim();
  const state = String(address?.state || "").trim();
  const zip = String(address?.zipCode || "").trim();
  const formatted = String(address?.formattedAddress || "").trim();
  return (
    (street ? 4 : 0) +
    (additional ? 3 : 0) +
    (city ? 2 : 0) +
    (state ? 2 : 0) +
    (zip ? 2 : 0) +
    (formatted.split(",").filter(Boolean).length >= 4 ? 3 : 0)
  );
}

function mergeAddressDetails(primary = null, secondary = null) {
  const first = primary || {};
  const second = secondary || {};

  const preferred = scoreAddressDetail(second) > scoreAddressDetail(first) ? second : first;
  const fallback = preferred === first ? second : first;
  const chosenStreet = resolveStreetForForm(preferred?.street, fallback?.street);
  const chosenAdditional = resolveStreetForForm(
    preferred?.additionalDetails,
    fallback?.additionalDetails,
  );

  return {
    street: chosenStreet,
    additionalDetails:
      chosenAdditional && chosenAdditional !== chosenStreet
        ? chosenAdditional
        : resolveStreetForForm(fallback?.additionalDetails, preferred?.formattedAddress),
    city: String(preferred?.city || fallback?.city || "").trim(),
    state: String(preferred?.state || fallback?.state || "").trim(),
    zipCode: String(preferred?.zipCode || fallback?.zipCode || "").trim(),
    formattedAddress: String(
      preferred?.formattedAddress || fallback?.formattedAddress || "",
    ).trim(),
    latitude: String(preferred?.latitude || fallback?.latitude || ""),
    longitude: String(preferred?.longitude || fallback?.longitude || ""),
  };
}

function extractReverseGeocodedAddress(response, latitude, longitude) {
  const results = response?.data?.data?.results || [];
  const firstResult = pickBestBackendResult(results, latitude, longitude) || {};
  const components = firstResult?.address_components || {};

  const fromArray = Array.isArray(components)
    ? {
      city:
        components.find((c) => c.types?.includes("locality"))?.long_name ||
        components.find((c) => c.types?.includes("administrative_area_level_2"))?.long_name ||
        "",
      state:
        components.find((c) => c.types?.includes("administrative_area_level_1"))?.long_name ||
        "",
      zipCode: components.find((c) => c.types?.includes("postal_code"))?.long_name || "",
    }
    : {
      city: components.city || "",
      state: components.state || "",
      zipCode: components.zipCode || components.postal_code || "",
    };

  const formattedAddress = String(firstResult?.formatted_address || "");
  const pincodeFromText =
    formattedAddress.match(/\b\d{6}\b/)?.[0] ||
    response?.data?.data?.formattedAddress?.match(/\b\d{6}\b/)?.[0] ||
    "";
  const parts = formattedAddress.split(",").map((part) => part.trim()).filter(Boolean);
  const route = Array.isArray(components)
    ? components.find((c) => c.types?.includes("route"))?.long_name || ""
    : "";
  const premise = Array.isArray(components)
    ? components.find((c) => c.types?.includes("premise"))?.long_name || ""
    : "";
  const fallbackStreet = resolveStreetForForm(
    firstResult?.street,
    route,
    premise,
    parts[0],
    firstResult?.area,
    firstResult?.sublocality,
  );

  return {
    street: fallbackStreet,
    formattedAddress,
    additionalDetails:
      firstResult?.area ||
      firstResult?.sublocality ||
      firstResult?.neighborhood ||
      (parts.length > 1 ? parts.slice(1, Math.min(parts.length - 2, 3)).join(", ") : "") ||
      formattedAddress,
    city: fromArray.city,
    state: fromArray.state,
    zipCode: fromArray.zipCode || pincodeFromText,
    latitude: String(latitude),
    longitude: String(longitude),
  };
}

export default function AddressLocationPicker({
  value,
  onChange,
  className = "",
  title = "Set delivery location",
  description = "Drag the pin or tap on the map to lock the exact delivery point.",
}) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const dragListenerRef = useRef(null);
  const dragStartListenerRef = useRef(null);
  const dragMoveListenerRef = useRef(null);
  const clickListenerRef = useRef(null);
  const reverseGeocodeTimerRef = useRef(null);
  const typedAddressTimerRef = useRef(null);
  const lastTypedQueryRef = useRef("");
  const reverseGeocodeRequestIdRef = useRef(0);
  const [mapsReady, setMapsReady] = useState(false);
  const [mapsLoading, setMapsLoading] = useState(false);
  const [isLocatingTypedAddress, setIsLocatingTypedAddress] = useState(false);
  const [isReadingMapLocation, setIsReadingMapLocation] = useState(false);
  const [currentLocationAccuracy, setCurrentLocationAccuracy] = useState(null);

  const latitude = toFiniteNumber(value?.latitude);
  const longitude = toFiniteNumber(value?.longitude);

  const targetPosition = useMemo(() => {
    if (latitude !== null && longitude !== null) {
      return { lat: latitude, lng: longitude };
    }
    return DEFAULT_CENTER;
  }, [latitude, longitude]);

  const typedAddressQuery = useMemo(
    () => buildTypedAddressQuery(value),
    [value],
  );

  const updateMarkerPosition = useCallback((position, shouldPan = true) => {
    if (!mapRef.current || !markerRef.current) return;
    markerRef.current.setPosition(position);
    if (shouldPan) {
      mapRef.current.panTo(position);
    }
  }, []);

  const syncLocationFields = useCallback(
    (partial) => {
      onChange((prev) => ({
        ...prev,
        ...partial,
      }));
    },
    [onChange],
  );

  const reverseGeocodeAt = useCallback(
    async (lat, lng) => {
      const requestId = reverseGeocodeRequestIdRef.current + 1;
      reverseGeocodeRequestIdRef.current = requestId;
      setIsReadingMapLocation(true);
      try {
        let googleParsed = null;
        let backendParsed = null;

        if (window.google?.maps?.Geocoder) {
          try {
            const geocoder = new window.google.maps.Geocoder();
            const googleResult = await new Promise((resolve) => {
              geocoder.geocode(
                { location: { lat: Number(lat), lng: Number(lng) }, region: "in" },
                (results, status) => {
                  const ok = status === "OK" || status === window.google?.maps?.GeocoderStatus?.OK;
                  if (!ok || !Array.isArray(results) || results.length === 0) {
                    resolve(null);
                    return;
                  }
                  resolve(pickBestGoogleResult(results, lat, lng));
                },
              );
            });

            if (googleResult) {
              googleParsed = extractAddressFromGoogleResult(googleResult, lat, lng);
            }
          } catch (googleError) {
            console.error("Google reverse geocoding from marker failed:", googleError);
          }
        }

        try {
          const response = await locationAPI.reverseGeocode(lat, lng);
          backendParsed = extractReverseGeocodedAddress(response, lat, lng);
        } catch (fallbackError) {
          console.error("Backend reverse geocoding from marker failed:", fallbackError);
        }

        const parsed = mergeAddressDetails(googleParsed, backendParsed);
        if (!hasDeepLocationData(parsed)) {
          // Keep coordinates even when deep fields are unavailable.
          parsed.latitude = String(lat);
          parsed.longitude = String(lng);
        }

        if (reverseGeocodeRequestIdRef.current !== requestId) {
          return;
        }

        onChange((prev) => {
          const nextValue = {
            ...prev,
            ...parsed,
            // Marker-driven updates should reflect the current pin, not stale fields
            // from a previous typed or selected address.
            street: String(parsed.street || "").trim(),
            additionalDetails: String(parsed.additionalDetails || "").trim(),
            city: String(parsed.city || "").trim(),
            state: String(parsed.state || "").trim(),
            zipCode: String(parsed.zipCode || "").trim(),
          };
          // Prevent the auto-typed-address geocode effect from snapping the pin away
          // right after a live GPS pick or manual map move.
          lastTypedQueryRef.current = buildTypedAddressQuery(nextValue);
          return nextValue;
        });
      } catch (error) {
        if (reverseGeocodeRequestIdRef.current !== requestId) {
          return;
        }
        console.error("Map reverse geocoding failed:", error);
        syncLocationFields({
          latitude: String(lat),
          longitude: String(lng),
        });
      } finally {
        if (reverseGeocodeRequestIdRef.current === requestId) {
          setIsReadingMapLocation(false);
        }
      }
    },
    [onChange, syncLocationFields],
  );

  const scheduleReverseGeocode = useCallback(
    (lat, lng, options = {}) => {
      const { delayMs = 350 } = options;
      const roundedLat = Number(lat.toFixed(6));
      const roundedLng = Number(lng.toFixed(6));

      setCurrentLocationAccuracy(null);
      syncLocationFields({
        latitude: String(roundedLat),
        longitude: String(roundedLng),
      });

      if (reverseGeocodeTimerRef.current) {
        clearTimeout(reverseGeocodeTimerRef.current);
      }

      reverseGeocodeTimerRef.current = window.setTimeout(() => {
        reverseGeocodeAt(roundedLat, roundedLng);
      }, delayMs);
    },
    [reverseGeocodeAt, syncLocationFields],
  );

  useEffect(() => {
    let isMounted = true;

    const initMap = async () => {
      if (!mapContainerRef.current || mapRef.current) return;
      setMapsLoading(true);
      try {
        const apiKey = await getGoogleMapsApiKey();
        if (!apiKey) {
          throw new Error("Google Maps API key is missing.");
        }

        const loader = new Loader({
          apiKey,
          version: "weekly",
          libraries: ["places", "geocoding"],
        });

        const google = await loader.load();
        if (!isMounted || !mapContainerRef.current) return;

        const map = new google.maps.Map(mapContainerRef.current, {
          center: targetPosition,
          zoom: latitude !== null && longitude !== null ? 16 : 12,
          disableDefaultUI: true,
          zoomControl: true,
          streetViewControl: false,
          fullscreenControl: false,
          mapTypeControl: false,
        });

        const marker = new google.maps.Marker({
          position: targetPosition,
          map,
          draggable: true,
          title: "Drag to set exact delivery location",
          icon: {
            url: "http://maps.google.com/mapfiles/ms/icons/orange-dot.png",
            scaledSize: new google.maps.Size(38, 38),
            anchor: new google.maps.Point(19, 38),
          },
        });

        dragStartListenerRef.current = google.maps.event.addListener(marker, "dragstart", () => {
          if (reverseGeocodeTimerRef.current) {
            clearTimeout(reverseGeocodeTimerRef.current);
          }
        });

        dragMoveListenerRef.current = google.maps.event.addListener(marker, "drag", () => {
          const next = marker.getPosition();
          if (!next) return;
          scheduleReverseGeocode(next.lat(), next.lng(), { delayMs: 120 });
        });

        dragListenerRef.current = google.maps.event.addListener(marker, "dragend", () => {
          const next = marker.getPosition();
          if (!next) return;
          scheduleReverseGeocode(next.lat(), next.lng(), { delayMs: 0 });
        });

        clickListenerRef.current = google.maps.event.addListener(map, "click", (event) => {
          const next = event?.latLng;
          if (!next) return;
          marker.setPosition(next);
          scheduleReverseGeocode(next.lat(), next.lng());
        });

        mapRef.current = map;
        markerRef.current = marker;
        setMapsReady(true);
      } catch (error) {
        console.error("Address map picker init failed:", error);
        toast.error("Map could not be loaded for manual location selection.");
      } finally {
        if (isMounted) {
          setMapsLoading(false);
        }
      }
    };

    initMap();

    return () => {
      isMounted = false;
      if (reverseGeocodeTimerRef.current) {
        clearTimeout(reverseGeocodeTimerRef.current);
      }
      if (typedAddressTimerRef.current) {
        clearTimeout(typedAddressTimerRef.current);
      }
      if (dragListenerRef.current && window.google?.maps?.event) {
        window.google.maps.event.removeListener(dragListenerRef.current);
      }
      if (dragStartListenerRef.current && window.google?.maps?.event) {
        window.google.maps.event.removeListener(dragStartListenerRef.current);
      }
      if (dragMoveListenerRef.current && window.google?.maps?.event) {
        window.google.maps.event.removeListener(dragMoveListenerRef.current);
      }
      if (clickListenerRef.current && window.google?.maps?.event) {
        window.google.maps.event.removeListener(clickListenerRef.current);
      }
    };
  }, [latitude, longitude, scheduleReverseGeocode, targetPosition]);

  useEffect(() => {
    if (!mapsReady) return;
    updateMarkerPosition(targetPosition, false);
  }, [mapsReady, targetPosition, updateMarkerPosition]);

  const locateTypedAddress = useCallback(async (options = {}) => {
    const { showToast = false } = options;
    try {
      const apiKey = await getGoogleMapsApiKey();
      const result = await geocodeAddress(
        {
          street: value?.street,
          additionalDetails: value?.additionalDetails,
          city: value?.city,
          state: value?.state,
          zipCode: value?.zipCode,
        },
        apiKey,
      );
      if (!result?.latitude || !result?.longitude) {
        if (showToast) {
          toast.error("Enter a more complete address to set its map location.");
        }
        return;
      }

      const nextPosition = {
        lat: Number(result.latitude),
        lng: Number(result.longitude),
      };

      if (!Number.isFinite(nextPosition.lat) || !Number.isFinite(nextPosition.lng)) {
        toast.error("Unable to resolve the typed address on the map.");
        return;
      }

      setCurrentLocationAccuracy(null);
      syncLocationFields({
        latitude: String(nextPosition.lat),
        longitude: String(nextPosition.lng),
      });
      lastTypedQueryRef.current = typedAddressQuery;

      updateMarkerPosition(nextPosition, true);
      if (mapRef.current) {
        mapRef.current.setZoom(16);
      }

      if (showToast) {
        await reverseGeocodeAt(nextPosition.lat, nextPosition.lng);
        toast.success("Map location updated from the typed address.");
      }
    } catch (error) {
      console.error("Typed address geocoding failed:", error);
      if (showToast) {
        toast.error("Unable to set map location from the typed address.");
      }
    } finally {
      if (showToast) {
        setIsLocatingTypedAddress(false);
      }
    }
  }, [reverseGeocodeAt, syncLocationFields, typedAddressQuery, updateMarkerPosition, value]);

  const handleLocateTypedAddress = useCallback(async () => {
    setIsLocatingTypedAddress(true);
    await locateTypedAddress({ showToast: true });
  }, [locateTypedAddress]);

  useEffect(() => {
    if (!mapsReady) return;

    const query = typedAddressQuery;
    const shouldAutoLocate =
      query.length >= 3 &&
      (String(value?.city || "").trim().length >= 2 ||
        String(value?.street || "").trim().length >= 3 ||
        String(value?.zipCode || "").trim().length >= 5);

    if (!shouldAutoLocate) return;
    if (query === lastTypedQueryRef.current) return;

    if (typedAddressTimerRef.current) {
      clearTimeout(typedAddressTimerRef.current);
    }

    typedAddressTimerRef.current = window.setTimeout(() => {
      locateTypedAddress({ showToast: false });
    }, 500);

    return () => {
      if (typedAddressTimerRef.current) {
        clearTimeout(typedAddressTimerRef.current);
      }
    };
  }, [locateTypedAddress, mapsReady, typedAddressQuery, value?.city, value?.street, value?.zipCode]);

  const handleUseCurrentLocation = useCallback(async () => {
    const applyCoordinates = async (nextLat, nextLng, successMessage, accuracyMeters = null) => {
      syncLocationFields({
        latitude: String(nextLat),
        longitude: String(nextLng),
      });
      updateMarkerPosition({ lat: nextLat, lng: nextLng }, true);
      if (mapRef.current) {
        mapRef.current.setZoom(16);
      }
      setCurrentLocationAccuracy(Number.isFinite(accuracyMeters) ? accuracyMeters : null);
      await reverseGeocodeAt(nextLat, nextLng);
      toast.success(successMessage);
    };

    const resolveBestCurrentPosition = () => new Promise((resolve, reject) => {
      let bestPosition = null;
      let watchId = null;
      let hardTimeoutId = null;
      let settleTimeoutId = null;

      const cleanup = () => {
        if (watchId !== null) {
          navigator.geolocation.clearWatch(watchId);
        }
        if (hardTimeoutId) {
          clearTimeout(hardTimeoutId);
        }
        if (settleTimeoutId) {
          clearTimeout(settleTimeoutId);
        }
      };

      const finishWithBest = () => {
        cleanup();
        if (bestPosition) {
          resolve(bestPosition);
          return;
        }
        reject(new Error("Unable to resolve a valid live location."));
      };

      const handleCandidate = (position) => {
        const nextLat = toFiniteNumber(position?.coords?.latitude);
        const nextLng = toFiniteNumber(position?.coords?.longitude);
        const nextAccuracy = toFiniteNumber(position?.coords?.accuracy);

        if (nextLat === null || nextLng === null) {
          return;
        }

        if (
          !bestPosition ||
          (Number.isFinite(nextAccuracy) &&
            (!Number.isFinite(bestPosition.coords?.accuracy) ||
              nextAccuracy < Number(bestPosition.coords.accuracy)))
        ) {
          bestPosition = position;
        }

        if (Number.isFinite(nextAccuracy) && nextAccuracy <= DESIRED_GPS_ACCURACY_METERS) {
          cleanup();
          resolve(position);
          return;
        }

        if (settleTimeoutId) {
          clearTimeout(settleTimeoutId);
        }
        settleTimeoutId = window.setTimeout(finishWithBest, GPS_SETTLE_DELAY_MS);
      };

      watchId = navigator.geolocation.watchPosition(
        handleCandidate,
        (error) => {
          cleanup();
          if (bestPosition) {
            resolve(bestPosition);
            return;
          }
          reject(error);
        },
        {
          enableHighAccuracy: true,
          timeout: GPS_WATCH_TIMEOUT_MS,
          maximumAge: 0,
        },
      );

      hardTimeoutId = window.setTimeout(finishWithBest, GPS_WATCH_TIMEOUT_MS);
    });

    if (!navigator.geolocation) {
      toast.error("Geolocation is not supported on this device.");
      return;
    }

    setIsReadingMapLocation(true);
    try {
      const position = await resolveBestCurrentPosition();

      const nextLat = Number(position?.coords?.latitude);
      const nextLng = Number(position?.coords?.longitude);
      const accuracyMeters = Number(position?.coords?.accuracy);
      if (!Number.isFinite(nextLat) || !Number.isFinite(nextLng)) {
        throw new Error("Invalid geolocation coordinates.");
      }

      await applyCoordinates(
        nextLat,
        nextLng,
        Number.isFinite(accuracyMeters) && accuracyMeters > MAX_GPS_ACCURACY_METERS
          ? "Live location found, but GPS accuracy is weak. Please drag the pin if needed."
          : "Pinned to your current location.",
        accuracyMeters,
      );

      if (Number.isFinite(accuracyMeters) && accuracyMeters > MAX_GPS_ACCURACY_METERS) {
        toast.warning(
          `GPS accuracy is currently about ±${Math.round(accuracyMeters)}m. Double-check the pin before saving.`,
        );
      }
    } catch (error) {
      console.error("Current location pinning failed:", error);
      setCurrentLocationAccuracy(null);
      const code = Number(error?.code);
      if (code === 1) {
        toast.error("Location permission denied. Enable location permission and try again.");
      } else if (code === 2) {
        toast.error("Location unavailable right now. Please try again.");
      } else if (code === 3) {
        toast.error("Location request timed out. Please try again.");
      } else {
        toast.error("Unable to fetch a reliable live location for the map.");
      }
    } finally {
      setIsReadingMapLocation(false);
    }
  }, [reverseGeocodeAt, syncLocationFields, updateMarkerPosition]);

  return (
    <div className={`space-y-2 rounded-xl border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-[#0f172a] ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-gray-900 dark:text-gray-100">{title}</p>
          <p className="text-[11px] leading-4 text-gray-500 dark:text-gray-400">{description}</p>
        </div>
        <MapPin className="mt-0.5 h-4 w-4 text-[#ff8100]" />
      </div>

      <div
        ref={mapContainerRef}
        className="h-44 w-full overflow-hidden rounded-lg border border-gray-200 bg-gray-100 dark:border-white/10 dark:bg-slate-900"
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-8 min-w-0 justify-start gap-1.5 whitespace-normal px-2 py-2 text-left text-[11px] leading-tight border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-[#111827] dark:text-gray-100 dark:hover:bg-[#172036] dark:hover:text-gray-100 dark:disabled:text-gray-300"
          onClick={handleLocateTypedAddress}
          disabled={mapsLoading || isLocatingTypedAddress}
        >
          <Navigation className="h-3.5 w-3.5 shrink-0" />
          {isLocatingTypedAddress ? "Setting..." : "Set from typed address"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-8 min-w-0 justify-start gap-1.5 whitespace-normal px-2 py-2 text-left text-[11px] leading-tight border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-[#111827] dark:text-gray-100 dark:hover:bg-[#172036] dark:hover:text-gray-100 dark:disabled:text-gray-300"
          onClick={handleUseCurrentLocation}
          disabled={mapsLoading || isReadingMapLocation}
        >
          <LocateFixed className="h-3.5 w-3.5 shrink-0" />
          {isReadingMapLocation ? "Locating..." : "Use current location"}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-600 dark:text-gray-400">
        <span className="rounded-full bg-orange-50 px-2 py-1 text-[#c55f00] dark:bg-orange-500/10 dark:text-orange-300">
          {latitude !== null && longitude !== null
            ? `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
            : "No coordinates pinned yet"}
        </span>
        {currentLocationAccuracy !== null ? (
          <span className="rounded-full bg-sky-50 px-2 py-1 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
            GPS accuracy ±{Math.round(currentLocationAccuracy)}m
          </span>
        ) : null}
        {mapsLoading ? <span>Loading map...</span> : null}
        {!mapsLoading && isReadingMapLocation ? <span>Updating address from map...</span> : null}
      </div>
    </div>
  );
}
