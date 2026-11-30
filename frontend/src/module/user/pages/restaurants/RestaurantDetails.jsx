import { useState, useEffect, useRef, useCallback, useMemo } from "react";

import { createPortal } from "react-dom";

import { motion, AnimatePresence } from "framer-motion";

import { useParams, useNavigate, useSearchParams, useLocation as useRouterLocation } from "react-router-dom";

import { restaurantAPI, orderAPI } from "@/lib/api";

import { API_BASE_URL } from "@/lib/api/config";
import { resolveLocalAssetUrl } from "@/lib/utils/localAssetResolver";

import { toast } from "sonner";


import { useLocation as useUserLocation } from "../../hooks/useLocation";

import { useZone } from "../../hooks/useZone";

import {

  ArrowLeft,

  Search,

  MoreVertical,

  MapPin,

  Clock,

  Tag,

  ChevronDown,

  Info,

  Star,

  Utensils,

  Flame,

  Bookmark,

  Share2,

  Plus,

  Minus,

  X,

  RotateCcw,

  Zap,

  Check,

  Lock,

  Percent,

  Eye,

  Users,

  AlertCircle,

} from "lucide-react";

import { Button } from "@/components/ui/button";

import { Badge } from "@/components/ui/badge";

import { Checkbox } from "@/components/ui/checkbox";

import AnimatedPage from "../../components/AnimatedPage";

import { useCart } from "../../context/CartContext";

import { useProfile } from "../../context/ProfileContext";

import AddToCartAnimation from "../../components/AddToCartAnimation";
import ItemOptionsSheet from "../../components/ItemOptionsSheet";
import { usableVariations } from "../../utils/variations";

import { getCompanyNameAsync } from "@/lib/utils/businessSettings";

import { evaluateStoreAvailability } from "@/lib/utils/storeAvailability";
import {
  awaitPrefetchedRestaurantForRoute,
  getPrefetchedRestaurantForRoute,
} from "../../utils/restaurantPrefetch";
import { foodImages } from "@/constants/images";

import {

  clearOrderEditSession,

  getOrderEditRemainingSeconds,

  getOrderEditSession,

  saveOrderEditSession,

} from "../../utils/orderEditSession";

const normalizeSlugLike = (value = "") =>
  String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const toCompactSlug = (value = "") => normalizeSlugLike(value).replace(/-/g, "");

const shouldPreferRestaurantApi = (value = "") => {
  const normalizedValue = String(value || "").trim().toLowerCase();
  return (
    /^restaurant-[a-z0-9-]+$/.test(normalizedValue) ||
    /^rest-[a-z0-9-]+$/.test(normalizedValue) ||
    /^[a-f0-9]{24}$/.test(normalizedValue)
  );
};

const isMongoObjectId = (value = "") => /^[a-fA-F0-9]{24}$/.test(String(value || "").trim());
const backendAssetBaseUrl = API_BASE_URL.replace(/\/api\/?$/, "");
const FALLBACK_RESTAURANT_IMAGE =
  "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=800&h=600&fit=crop";

const resolveRestaurantImageUrl = (value) => {
  const src = String(value || "").trim();
  if (!src || src.startsWith("data:")) return "";

  if (src.startsWith("http://") || src.startsWith("https://")) {
    return resolveLocalAssetUrl(src);
  }

  if (src.startsWith("//")) {
    return `https:${src}`;
  }

  const normalizedPath = src.replace(/^(\.\/|\.\.\/)+/, "").replace(/^\/+/, "");
  if (!normalizedPath) return "";

  if (normalizedPath.startsWith("restored-assets/")) {
    return `/${normalizedPath}`;
  }

  if (src.startsWith("/") || normalizedPath.startsWith("uploads/")) {
    return `${backendAssetBaseUrl}/${normalizedPath}`;
  }

  return "";
};

const extractImageUrlFromValue = (value) => {
  if (!value) return "";
  if (typeof value === "string") {
    return resolveRestaurantImageUrl(value);
  }
  if (typeof value !== "object") return "";

  const candidates = [
    value.url,
    value.imageUrl,
    value.image,
    value.src,
    value.secure_url,
    value.publicUrl,
    value.path,
    value.profileImage?.url,
    value.profileImage,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string") {
      const resolvedUrl = resolveRestaurantImageUrl(candidate);
      if (resolvedUrl) return resolvedUrl;
    }
  }

  return "";
};

const isStorefrontLikeImage = (value) => {
  const src = String(value || "").toLowerCase();
  if (!src) return false;
  return /(cover|banner|store|restaurant|profile|logo|outlet|shop)/.test(src);
};

const fallbackImageBySeed = (seed) => {
  const str = String(seed || "");
  const hash = str.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return foodImages[hash % foodImages.length] || FALLBACK_RESTAURANT_IMAGE;
};

const extractRestaurantImages = (restaurant = {}) => {
  const pushIfValid = (list, value) => {
    const url = extractImageUrlFromValue(value);
    if (url) list.push(url);
  };

  const storefront = [];
  const all = [];

  (restaurant.coverImages || []).forEach((entry) => {
    const url = extractImageUrlFromValue(entry);
    if (!url) return;
    all.push(url);
    if (isStorefrontLikeImage(url)) storefront.push(url);
  });

  (restaurant.menuImages || []).forEach((entry) => {
    const url = extractImageUrlFromValue(entry);
    if (!url) return;
    all.push(url);
  });

  (restaurant.onboarding?.step2?.menuImageUrls || []).forEach((entry) => {
    const url = extractImageUrlFromValue(entry);
    if (!url) return;
    all.push(url);
  });

  pushIfValid(storefront, restaurant.profileImage?.url);
  pushIfValid(storefront, restaurant.profileImage);
  pushIfValid(storefront, restaurant.onboarding?.step2?.profileImageUrl?.url);
  pushIfValid(storefront, restaurant.imageUrl);
  pushIfValid(storefront, restaurant.image);
  pushIfValid(storefront, restaurant.logo);
  pushIfValid(storefront, restaurant.thumbnail);

  storefront.forEach((url) => all.push(url));

  return {
    storefront: Array.from(new Set(storefront.filter(Boolean))),
    all: Array.from(new Set(all.filter(Boolean))),
  };
};

const resolveBooleanLike = (...values) => {
  for (const value of values) {
    if (typeof value === "boolean") return value;
    if (typeof value === "number") {
      if (value === 1) return true;
      if (value === 0) return false;
    }
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (["true", "1", "yes", "online", "open", "active", "enabled"].includes(normalized)) return true;
      if (["false", "0", "no", "offline", "closed", "inactive", "disabled"].includes(normalized)) return false;
    }
  }
  return undefined;
};

const resolveIsAcceptingOrders = (restaurant = {}) => {
  const explicit = resolveBooleanLike(
    restaurant?.isAcceptingOrders,
    restaurant?.acceptingOrders,
    restaurant?.deliveryStatus,
    restaurant?.isOnline,
    restaurant?.status,
  );
  if (typeof explicit === "boolean") return explicit;
  return restaurant?.isAcceptingOrders !== false;
};

const levenshteinDistance = (a = "", b = "") => {
  const left = String(a);
  const right = String(b);
  const rows = left.length + 1;
  const cols = right.length + 1;
  const matrix = Array.from({ length: rows }, () => Array(cols).fill(0));

  for (let i = 0; i < rows; i += 1) matrix[i][0] = i;
  for (let j = 0; j < cols; j += 1) matrix[0][j] = j;

  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }

  return matrix[rows - 1][cols - 1];
};

const findRestaurantByFlexibleSlug = (restaurants = [], rawSlug = "") => {
  const targetSlug = normalizeSlugLike(rawSlug);
  const targetCompact = toCompactSlug(rawSlug);
  if (!targetSlug) return null;

  const exact = restaurants.find((restaurant) => {
    const restaurantSlug = normalizeSlugLike(restaurant?.slug || "");
    const derivedSlug = normalizeSlugLike(restaurant?.name || "");
    return (
      restaurantSlug === targetSlug ||
      derivedSlug === targetSlug ||
      toCompactSlug(restaurantSlug) === targetCompact ||
      toCompactSlug(derivedSlug) === targetCompact
    );
  });
  if (exact) return exact;

  let best = null;
  let bestScore = Number.POSITIVE_INFINITY;
  restaurants.forEach((restaurant) => {
    const candidates = [
      normalizeSlugLike(restaurant?.slug || ""),
      normalizeSlugLike(restaurant?.name || ""),
    ].filter(Boolean);
    candidates.forEach((candidate) => {
      const score = Math.min(
        levenshteinDistance(targetSlug, candidate),
        levenshteinDistance(targetCompact, toCompactSlug(candidate))
      );
      if (score < bestScore) {
        bestScore = score;
        best = restaurant;
      }
    });
  });

  return bestScore <= 2 ? best : null;
};

function MenuContentSkeleton() {
  const skeletonSections = [0, 1, 2];
  const skeletonItems = [0, 1, 2];

  return (
    <div className="max-w-[1100px] mx-auto px-4 sm:px-6 md:px-8 lg:px-10 xl:px-12 py-6 sm:py-8 md:py-10 lg:py-12 space-y-6 md:space-y-8 lg:space-y-10">
      {skeletonSections.map((section) => (
        <div
          key={`skeleton-section-${section}`}
          className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 shadow-sm"
        >
          <div className="h-6 w-40 rounded-md bg-gray-200 animate-pulse" />
          {skeletonItems.map((item) => (
            <div
              key={`skeleton-item-${section}-${item}`}
              className="flex items-start justify-between gap-4 border-t border-gray-100 pt-4 first:border-t-0 first:pt-0"
            >
              <div className="flex-1 space-y-2">
                <div className="h-4 w-3/4 rounded bg-gray-200 animate-pulse" />
                <div className="h-4 w-1/3 rounded bg-gray-200 animate-pulse" />
                <div className="h-3 w-full rounded bg-gray-100 animate-pulse" />
              </div>
              <div className="h-20 w-24 rounded-xl bg-gray-200 animate-pulse shrink-0" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}



export default function RestaurantDetails() {

  const { slug } = useParams();

  const navigate = useNavigate();

  const routerLocation = useRouterLocation();

  const [searchParams] = useSearchParams();

  const showOnlyUnder250 = searchParams.get("under250") === "true";

  const { addToCart, updateQuantity, removeFromCart, getCartItem, cart, clearCart } =

    useCart();

  const {

    vegMode,

    addDishFavorite,

    removeDishFavorite,

    isDishFavorite,

    getDishFavorites,

    getFavorites,

    addFavorite,

    removeFavorite,

    isFavorite,

  } = useProfile();

  const { location: userLocation } = useUserLocation(); // Get user's current location

  const {

    zoneId,

    zone,

    loading: loadingZone,

    isOutOfService,

  } = useZone(userLocation); // Get user's zone for zone-based filtering

  const [currentImageIndex, setCurrentImageIndex] = useState(0);

  const [highlightIndex, setHighlightIndex] = useState(0);

  const [quantities, setQuantities] = useState({});
  // Dish waiting for the customer to pick its size and/or add-ons.
  const [optionsItem, setOptionsItem] = useState(null);

  const [showManageCollections, setShowManageCollections] = useState(false);

  const [showItemDetail, setShowItemDetail] = useState(false);

  const [selectedItem, setSelectedItem] = useState(null);

  const [showFilterSheet, setShowFilterSheet] = useState(false);

  const [showLocationSheet, setShowLocationSheet] = useState(false);

  const [showScheduleSheet, setShowScheduleSheet] = useState(false);

  const [showOffersSheet, setShowOffersSheet] = useState(false);

  const [selectedDate, setSelectedDate] = useState(null);

  const [selectedTimeSlot, setSelectedTimeSlot] = useState(null);

  const [expandedCoupons, setExpandedCoupons] = useState(new Set());

  const [showMenuSheet, setShowMenuSheet] = useState(false);

  const [showLargeOrderMenu, setShowLargeOrderMenu] = useState(false);

  const [showSearch, setShowSearch] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");

  const [showMenuOptionsSheet, setShowMenuOptionsSheet] = useState(false);

  const [expandedAddButtons, setExpandedAddButtons] = useState(new Set());

  const [expandedSections, setExpandedSections] = useState(new Set());
  const [visibleSectionCount, setVisibleSectionCount] = useState(1);
  const MENU_ITEMS_RENDER_BATCH = 12;
  const [visibleDirectItemsBySection, setVisibleDirectItemsBySection] = useState({});
  const [visibleSubsectionItemsBySection, setVisibleSubsectionItemsBySection] = useState({});
  const progressiveSectionsInitializedForSlugRef = useRef("");
  const autoExpandedFirstSectionForSlugRef = useRef("");

  const [filters, setFilters] = useState({

    sortBy: null, // "low-to-high" | "high-to-low"

    vegNonVeg: null, // "veg" | "non-veg"

  });



  // Restaurant data state

  const [restaurant, setRestaurant] = useState(null);

  const [loadingRestaurant, setLoadingRestaurant] = useState(true);
  const [loadingDeferredContent, setLoadingDeferredContent] = useState(false);

  const [restaurantError, setRestaurantError] = useState(null);

  const [restaurantAvailability, setRestaurantAvailability] = useState({

    isAvailable: true,

    reason: "",

  });
  const [availabilityRefreshKey, setAvailabilityRefreshKey] = useState(0);

  const fetchedRestaurantRef = useRef(false); // Track if restaurant has been fetched for current slug
  // The restaurant the page is showing, and whether it is still mounted. A
  // restaurant fetch goes stale only when one of these changes; see the fetch
  // effect below.
  const activeRestaurantSlugRef = useRef(null);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [orderEditSession, setOrderEditSession] = useState(() => getOrderEditSession());

  const [editSecondsLeft, setEditSecondsLeft] = useState(() =>

    getOrderEditRemainingSeconds(getOrderEditSession()),

  );

  const initializedEditSessionRef = useRef("");



  const formatCountdown = (seconds) => {

    const safeSeconds = Math.max(0, Number(seconds) || 0);

    const mins = Math.floor(safeSeconds / 60);

    const secs = safeSeconds % 60;

    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

  };



  const normalizedSlug = String(slug || "").trim().toLowerCase();

  const normalizedSessionSlug = String(orderEditSession?.restaurantSlug || "")

    .trim()

    .toLowerCase();

  const normalizedSessionRestaurantId = String(orderEditSession?.restaurantId || "").trim();

  const normalizedRestaurantId = String(

    restaurant?.restaurantId || restaurant?.id || restaurant?._id || "",

  ).trim();

  const isOrderEditSessionActive = editSecondsLeft > 0 && Boolean(orderEditSession?.orderRouteId);

  const isOrderEditSessionForCurrentRestaurant = Boolean(

    isOrderEditSessionActive &&

    ((normalizedSessionSlug && normalizedSessionSlug === normalizedSlug) ||

      (normalizedSessionRestaurantId &&

        normalizedRestaurantId &&

        normalizedSessionRestaurantId === normalizedRestaurantId)),

  );



  const refreshRestaurantMenu = useCallback(async () => {

    const restaurantIdForMenu =

      restaurant?.id || restaurant?.restaurantId || restaurant?._id;

    if (!restaurantIdForMenu) return;



    try {

      const menuResponse = await restaurantAPI.getMenuByRestaurantId(restaurantIdForMenu);

      const menuSections = menuResponse?.data?.data?.menu?.sections || [];



      setRestaurant((prev) => {

        if (!prev) return prev;

        const existingSections = Array.isArray(prev.menuSections) ? prev.menuSections : [];

        const personalizedSection = existingSections.find(

          (section) => section?.isPersonalizedRecommended,

        );

        const nextSections = personalizedSection

          ? [personalizedSection, ...menuSections]

          : menuSections;



        return {

          ...prev,

          menuSections: nextSections,

        };

      });

    } catch {
      // Ignore background refresh failures.
    }

  }, [restaurant?.id, restaurant?.restaurantId, restaurant?._id]);

  // "Best of this restaurant" (requirements 3 and 9). The public endpoint gives
  // the pinned item ids in the vendor's order; the items themselves come from the
  // menu already loaded, so pinned cards behave exactly like the rest of the menu,
  // including add-to-cart, variants and add-ons.
  const [bestItemIds, setBestItemIds] = useState(null);
  const bestItemsRestaurantKey = String(
    restaurant?._id || restaurant?.id || restaurant?.restaurantId || slug || "",
  ).trim();

  useEffect(() => {
    if (!bestItemsRestaurantKey) return;
    let cancelled = false;
    restaurantAPI
      .getPublicBestItems(bestItemsRestaurantKey)
      .then((res) => {
        const items = Array.isArray(res?.data?.data?.items) ? res.data.data.items : [];
        if (!cancelled) {
          setBestItemIds(items.map((entry) => String(entry?.menuItemId || "")).filter(Boolean));
        }
      })
      // Optional block: a failed lookup just means no pinned section.
      .catch(() => {
        if (!cancelled) setBestItemIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [bestItemsRestaurantKey]);

  // Add-ons the restaurant has linked to particular menu categories, offered
  // when a dish from one of them is added (requirement 10). Add-ons for every
  // dish stay in the cart's "Complete your meal" strip instead.
  const [scopedAddons, setScopedAddons] = useState([]);
  const addonsRestaurantId = String(restaurant?._id || "").trim();

  useEffect(() => {
    if (!addonsRestaurantId) return undefined;
    let cancelled = false;
    restaurantAPI
      .getAddonsByRestaurantId(addonsRestaurantId)
      .then((res) => {
        const list = res?.data?.data?.addons || res?.data?.addons || [];
        if (cancelled) return;
        setScopedAddons(
          (Array.isArray(list) ? list : []).filter(
            (addon) => addon?.id && Array.isArray(addon.applicableCategoryIds) && addon.applicableCategoryIds.length > 0,
          ),
        );
      })
      // Optional: without add-ons, dishes are simply added as they are.
      .catch(() => {
        if (!cancelled) setScopedAddons([]);
      });
    return () => {
      cancelled = true;
    };
  }, [addonsRestaurantId]);

  // Which menu category (section) each dish belongs to, from the real menu
  // sections only; the injected Recommended and Best-of sections reuse dishes.
  const sectionIdByItemId = useMemo(() => {
    const map = new Map();
    for (const section of Array.isArray(restaurant?.menuSections) ? restaurant.menuSections : []) {
      if (!section?.id || section.isPersonalizedRecommended || section.isBestOfRestaurant) continue;
      for (const dish of section.items || []) map.set(String(dish?.id || dish?._id || ""), String(section.id));
      for (const sub of section.subsections || []) {
        for (const dish of sub?.items || []) map.set(String(dish?.id || dish?._id || ""), String(section.id));
      }
    }
    return map;
  }, [restaurant?.menuSections]);

  const scopedAddonsFor = (dish) => {
    if (!dish || scopedAddons.length === 0) return [];
    const sectionId = sectionIdByItemId.get(String(dish.id || dish._id || ""));
    if (!sectionId) return [];
    return scopedAddons.filter((addon) => addon.applicableCategoryIds.map(String).includes(sectionId));
  };

  // menuSections is rebuilt from a freshly fetched menu by a refresh and by the
  // "Recommended for you" injection, and both drop this section. Re-apply it when
  // that happens, first in the list as the requirement asks, and only write state
  // when it is missing, misplaced or out of date, so this cannot loop.
  useEffect(() => {
    if (!Array.isArray(bestItemIds)) return;
    const sections = Array.isArray(restaurant?.menuSections) ? restaurant.menuSections : null;
    if (!sections) return;

    const itemsById = new Map();
    for (const section of sections) {
      if (section?.isBestOfRestaurant || section?.isPersonalizedRecommended) continue;
      const all = [
        ...(Array.isArray(section?.items) ? section.items : []),
        ...(Array.isArray(section?.subsections)
          ? section.subsections.flatMap((sub) => (Array.isArray(sub?.items) ? sub.items : []))
          : []),
      ];
      for (const item of all) {
        const key = String(item?.id ?? item?._id ?? "");
        if (key && !itemsById.has(key)) itemsById.set(key, item);
      }
    }

    // Pins for items since removed from the menu are skipped rather than shown.
    const pinnedItems = bestItemIds.map((id) => itemsById.get(id)).filter(Boolean);
    const idsOf = (items) => items.map((item) => String(item?.id ?? item?._id ?? "")).join("|");

    const leading = sections[0]?.isBestOfRestaurant ? sections[0] : null;
    const hasStray = sections.some((section, index) => index > 0 && section?.isBestOfRestaurant);

    if (pinnedItems.length === 0) {
      if (leading || hasStray) {
        setRestaurant((prev) =>
          prev && Array.isArray(prev.menuSections)
            ? { ...prev, menuSections: prev.menuSections.filter((section) => !section?.isBestOfRestaurant) }
            : prev,
        );
      }
      return;
    }

    if (leading && !hasStray && idsOf(leading.items || []) === idsOf(pinnedItems)) return;

    setRestaurant((prev) => {
      if (!prev || !Array.isArray(prev.menuSections)) return prev;
      return {
        ...prev,
        menuSections: [
          {
            name: "Best of this restaurant",
            isBestOfRestaurant: true,
            items: pinnedItems,
            subsections: [],
          },
          ...prev.menuSections.filter((section) => !section?.isBestOfRestaurant),
        ],
      };
    });
  }, [bestItemIds, restaurant?.menuSections]);

  const _hydrateRestaurantDeferredData = useCallback(
    async (
      restaurantIdForMenu,
      transformedRestaurant,
      { cancelledRef, silentlyRefreshMenu = false } = {},
    ) => {
      if (!restaurantIdForMenu) return;

      const isCancelled = () => cancelledRef?.current === true;

      if (!silentlyRefreshMenu) {
        setLoadingDeferredContent(true);
      }

      try {
        const normalizeLookupId = (value) => String(value || "").trim();
        const menuLookupIds = Array.from(
          new Set(
            [
              restaurantIdForMenu,
              transformedRestaurant?.id,
              transformedRestaurant?.restaurantId,
              transformedRestaurant?.mongoId,
            ]
              .map(normalizeLookupId)
              .filter(Boolean),
          ),
        ).slice(0, 2);

        const fetchMenuWithTimeout = async (timeoutMs) => {
          const notFoundError = () =>
            Object.assign(new Error("Menu not found"), {
              response: { status: 404 },
              __menuNotFound: true,
            });

          const controllers = menuLookupIds.map(() => new AbortController());
          const lookupPromises = menuLookupIds.map((lookupId, index) =>
            (async () => {
              try {
                const candidateResponse = await restaurantAPI.getMenuByRestaurantId(lookupId, {
                  timeout: timeoutMs,
                  signal: controllers[index].signal,
                });
                if (candidateResponse?.data?.success && candidateResponse?.data?.data?.menu) {
                  return candidateResponse;
                }
                throw notFoundError();
              } catch (lookupError) {
                if (lookupError?.response?.status === 404) throw notFoundError();
                throw lookupError;
              }
            })(),
          );

          try {
            const resolvedMenu = await Promise.any(lookupPromises);
            controllers.forEach((controller) => controller.abort());
            return resolvedMenu;
          } catch (aggregateError) {
            const possibleErrors = Array.isArray(aggregateError?.errors)
              ? aggregateError.errors
              : [aggregateError];
            const realError = possibleErrors.find(
              (err) => err && !err.__menuNotFound && err?.code !== "ERR_CANCELED",
            );
            if (realError) throw realError;
            throw notFoundError();
          }
        };

        let menuResponse = null;
        try {
          menuResponse = await fetchMenuWithTimeout(3500);
        } catch (fastMenuLookupError) {
          if (fastMenuLookupError?.response?.status !== 404) {
            throw fastMenuLookupError;
          }

          if (!isCancelled() && !silentlyRefreshMenu) {
            setRestaurant((prev) =>
              prev
                ? {
                  ...prev,
                  menuSections: [],
                }
                : prev,
            );
            setLoadingDeferredContent(false);
          }

          window.setTimeout(async () => {
            try {
              if (isCancelled()) return;
              const slowMenuResponse = await fetchMenuWithTimeout(12000);
              if (isCancelled()) return;
              const recoveredSections = slowMenuResponse?.data?.data?.menu?.sections || [];
              setRestaurant((prev) =>
                prev
                  ? {
                    ...prev,
                    menuSections: recoveredSections,
                  }
                  : prev,
              );
            } catch {
            }
          }, 0);

          throw fastMenuLookupError;
        }
        if (isCancelled()) return;

        if (
          menuResponse.data &&
          menuResponse.data.success &&
          menuResponse.data.data &&
          menuResponse.data.data.menu
        ) {
          const menuSections = menuResponse.data.data.menu.sections || [];

          setRestaurant((prev) =>
            prev
              ? {
                ...prev,
                menuSections,
              }
              : prev,
          );

          setExpandedSections(getInitialExpandedSections(menuSections));

          // Resolve menu-loading state immediately from menu API result.
          // Do not block empty-state UI on slower personalization/inventory calls.
          if (!isCancelled() && !silentlyRefreshMenu) {
            setLoadingDeferredContent(false);
          }

          window.setTimeout(async () => {
            try {
              if (isCancelled()) return;

              const normalizeText = (value) =>
                String(value || "")
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, " ")
                  .trim();
              const normalizeId = (value) => String(value || "").trim().toLowerCase();

              const availableMenuItems = [];
              menuSections.forEach((section) => {
                if (Array.isArray(section.items)) {
                  section.items.forEach((item) => {
                    if (item?.isAvailable !== false) {
                      availableMenuItems.push(item);
                    }
                  });
                }
                if (Array.isArray(section.subsections)) {
                  section.subsections.forEach((subsection) => {
                    if (Array.isArray(subsection.items)) {
                      subsection.items.forEach((item) => {
                        if (item?.isAvailable !== false) {
                          availableMenuItems.push(item);
                        }
                      });
                    }
                  });
                }
              });

              // Skip personalization fetch if there are no available menu items.
              if (availableMenuItems.length === 0) return;

              const itemById = new Map();
              const itemByName = new Map();
              availableMenuItems.forEach((item) => {
                const itemId = normalizeId(item?.id || item?._id);
                const itemName = normalizeText(item?.name);
                if (itemId && !itemById.has(itemId)) itemById.set(itemId, item);
                if (itemName && !itemByName.has(itemName)) itemByName.set(itemName, item);
              });

              const ordersResponse = await orderAPI.getOrders({ limit: 200, page: 1 });
              if (isCancelled()) return;

              const ordersData =
                ordersResponse?.data?.data?.orders ||
                ordersResponse?.data?.orders ||
                (Array.isArray(ordersResponse?.data?.data) ? ordersResponse.data.data : []);

              const targetRestaurantId = normalizeId(restaurantIdForMenu);
              const targetRestaurantName = normalizeText(transformedRestaurant?.name);

              const itemScore = new Map();
              const addScore = (key, item) => {
                if (!key || !item) return;
                const current = itemScore.get(key) || { item, score: 0 };
                current.score += 1;
                itemScore.set(key, current);
              };

              ordersData
                .filter((order) => {
                  const orderRestaurantId = normalizeId(
                    order?.restaurantId?._id ||
                    order?.restaurantId ||
                    order?.restaurant ||
                    order?.restaurantName,
                  );
                  const orderRestaurantName = normalizeText(
                    order?.restaurantId?.name || order?.restaurant || order?.restaurantName,
                  );

                  return (
                    (targetRestaurantId && orderRestaurantId === targetRestaurantId) ||
                    (targetRestaurantName && orderRestaurantName === targetRestaurantName)
                  );
                })
                .forEach((order) => {
                  const orderItems = Array.isArray(order?.items) ? order.items : [];
                  orderItems.forEach((orderedItem) => {
                    const orderedIds = [
                      orderedItem?.itemId,
                      orderedItem?.menuItemId,
                      orderedItem?._id,
                      orderedItem?.id,
                    ]
                      .map(normalizeId)
                      .filter(Boolean);
                    const orderedName = normalizeText(orderedItem?.name || orderedItem?.foodName);

                    let matched = false;
                    for (const orderedId of orderedIds) {
                      if (itemById.has(orderedId)) {
                        addScore(orderedId, itemById.get(orderedId));
                        matched = true;
                        break;
                      }
                    }

                    if (!matched && orderedName && itemByName.has(orderedName)) {
                      addScore(`name:${orderedName}`, itemByName.get(orderedName));
                    }
                  });
                });

              const personalizedRecommendedItems = Array.from(itemScore.values())
                .sort((a, b) => b.score - a.score)
                .map((entry) => entry.item);

              if (personalizedRecommendedItems.length === 0 || isCancelled()) return;

              const finalMenuSections = [
                {
                  name: "Recommended for you",
                  isPersonalizedRecommended: true,
                  items: personalizedRecommendedItems,
                  subsections: [],
                },
                ...menuSections,
              ];

              setRestaurant((prev) =>
                prev
                  ? {
                    ...prev,
                    menuSections: finalMenuSections,
                  }
                  : prev,
              );
            } catch {
            }
          }, 0);
        } else {
          // If menu not found, stop showing the loader
          setLoadingDeferredContent(false);
        }
      } catch (menuError) {
        if (menuError?.response?.status !== 404) {
          console.error("❌ Error fetching menu:", menuError);
        }
        if (!isCancelled()) {
          setLoadingDeferredContent(false);
        }
      }

      try {
        const inventoryResponse = await restaurantAPI.getInventoryByRestaurantId(restaurantIdForMenu, {
          timeout: 7000,
        });
        if (isCancelled()) return;

        if (
          inventoryResponse.data &&
          inventoryResponse.data.success &&
          inventoryResponse.data.data &&
          inventoryResponse.data.data.inventory
        ) {
          const inventoryCategories = inventoryResponse.data.data.inventory.categories || [];

          const normalizedInventory = inventoryCategories.map((category, index) => ({
            id: category.id || `category-${index}`,
            name: category.name || "Unnamed Category",
            description: category.description || "",
            itemCount: category.itemCount ?? (category.items?.length || 0),
            inStock: category.inStock !== undefined ? category.inStock : true,
            items: Array.isArray(category.items)
              ? category.items.map((item) => ({
                id: String(item.id || Date.now() + Math.random()),
                name: item.name || "Unnamed Item",
                inStock: item.inStock !== undefined ? item.inStock : true,
                isVeg: item.isVeg !== undefined ? item.isVeg : true,
                stockQuantity: item.stockQuantity || "Unlimited",
                unit: item.unit || "piece",
                expiryDate: item.expiryDate || null,
                lastRestocked: item.lastRestocked || null,
              }))
              : [],
            order: category.order !== undefined ? category.order : index,
          }));

          setRestaurant((prev) =>
            prev
              ? {
                ...prev,
                inventory: normalizedInventory,
              }
              : prev,
          );
        }
      } catch (inventoryError) {
        if (inventoryError.response && inventoryError.response.status !== 404) {
          console.error("❌ Error fetching inventory:", inventoryError);
        }
      }
    },
    [slug],
  );



  useEffect(() => {

    const incomingSession = routerLocation.state?.orderEditSession;

    if (incomingSession?.orderRouteId) {

      const saved = saveOrderEditSession(incomingSession);

      setOrderEditSession(saved);

      setEditSecondsLeft(getOrderEditRemainingSeconds(saved));

      return;

    }



    const saved = getOrderEditSession();

    setOrderEditSession(saved);

    setEditSecondsLeft(getOrderEditRemainingSeconds(saved));

  }, [routerLocation.state]);



  useEffect(() => {

    if (!orderEditSession?.orderRouteId) return;



    const tick = () => {

      const next = getOrderEditRemainingSeconds(orderEditSession);

      setEditSecondsLeft(next);

      if (next <= 0) {

        clearOrderEditSession();

      }

    };



    tick();

    const timer = window.setInterval(tick, 1000);

    return () => window.clearInterval(timer);

  }, [orderEditSession]);



  useEffect(() => {

    if (!restaurant) return;



    const handleFocus = () => {

      refreshRestaurantMenu();

    };



    const handleVisibilityChange = () => {

      if (document.visibilityState === "visible") {

        refreshRestaurantMenu();

      }

    };



    const pollTimer = window.setInterval(() => {

      if (document.visibilityState === "visible") {

        refreshRestaurantMenu();

      }

    }, 10000);



    window.addEventListener("focus", handleFocus);

    document.addEventListener("visibilitychange", handleVisibilityChange);



    return () => {

      window.clearInterval(pollTimer);

      window.removeEventListener("focus", handleFocus);

      document.removeEventListener("visibilitychange", handleVisibilityChange);

    };

  }, [Boolean(restaurant), refreshRestaurantMenu]);



  // Fetch restaurant data from API

  useEffect(() => {
    // Stale only once the page has moved to another restaurant or unmounted.
    // This used to be a flag the cleanup set on every re-run. Storing the
    // fetched restaurant changes restaurant?.slug, a dependency, so the effect
    // re-ran and cancelled its own menu request mid-flight; the re-run then
    // skipped fetching because the restaurant was already loaded, and the menu
    // that arrived was dropped. Customers saw "No items available" until the
    // 10s background refresh, or indefinitely in a background tab.
    const requestedSlug = slug;
    activeRestaurantSlugRef.current = slug;
    const cancelledRef = {
      get current() {
        return !isMountedRef.current || activeRestaurantSlugRef.current !== requestedSlug;
      },
    };

    const fetchRestaurant = async () => {

      if (!slug) return;



      if (
        fetchedRestaurantRef.current &&
        restaurant &&
        restaurant.slug === slug
      ) {
        return;
      }



      try {

        // Keep rendered content visible on retry fetches.
        setLoadingRestaurant(!fetchedRestaurantRef.current && !restaurant);
        setLoadingDeferredContent(false);

        setRestaurantError(null);



        let response = null;
        let attemptedDirectLookup = false;

        let prefetchedPayload = getPrefetchedRestaurantForRoute(slug);
        if (!prefetchedPayload) {
          prefetchedPayload = await awaitPrefetchedRestaurantForRoute(slug, { maxWaitMs: 250 });
        }
        const prefetchedMenuSections = Array.isArray(prefetchedPayload?.menuSections)
          ? prefetchedPayload.menuSections
          : [];
        let apiRestaurant = prefetchedPayload?.restaurantData || null;
        if (apiRestaurant) {
          response = { data: { success: true, data: apiRestaurant } };
        }

        if (shouldPreferRestaurantApi(slug)) {

          try {
            attemptedDirectLookup = true;

            response = await restaurantAPI.getRestaurantById(slug);

            if (response.data && response.data.success && response.data.data) {

              apiRestaurant = response.data.data;

            }

          } catch (directLookupError) {

            if (directLookupError.response?.status !== 404) {

              throw directLookupError;

            }

          }

        }
        if (!apiRestaurant && !attemptedDirectLookup) {
          try {
            // Primary lookup by id/slug from restaurant APIs.
            response = await restaurantAPI.getRestaurantById(slug);
            if (response.data && response.data.success && response.data.data) {
              apiRestaurant = response.data.data;
            }
          } catch (directLookupError) {
            // Only attempt zone-scoped search for 404s.
            if (directLookupError.response?.status !== 404) {
              throw directLookupError;
            }

            const searchParams = {
              limit: 40,
              ...(zoneId ? { zoneId } : {}),
            };
            const searchResponse = await restaurantAPI.getRestaurants(searchParams);
            const restaurants =
              searchResponse?.data?.data?.restaurants ||
              searchResponse?.data?.data ||
              [];

            const matchingRestaurant = findRestaurantByFlexibleSlug(restaurants, slug);

            if (matchingRestaurant) {
              const fullResponse = await restaurantAPI.getRestaurantById(
                matchingRestaurant._id || matchingRestaurant.restaurantId || matchingRestaurant.id,
              );
              if (fullResponse.data && fullResponse.data.success && fullResponse.data.data) {
                apiRestaurant = fullResponse.data.data;
                response = fullResponse;
              }
            }
          }
        }

        if (apiRestaurant) {








          // Check if this is a dining restaurant with nested restaurant data

          const actualRestaurant = apiRestaurant?.restaurant || apiRestaurant;
          const actualRestaurantImages = extractRestaurantImages(actualRestaurant || {});
          const apiRestaurantImages = extractRestaurantImages(apiRestaurant || {});
          const resolvedRestaurantHeroImage =
            actualRestaurantImages.storefront[0] ||
            apiRestaurantImages.storefront[0] ||
            actualRestaurantImages.all[0] ||
            apiRestaurantImages.all[0] ||
            fallbackImageBySeed(
              actualRestaurant?.slug ||
              apiRestaurant?.slug ||
              actualRestaurant?.name ||
              apiRestaurant?.name,
            );



          // Helper function to format address with zone and pin code

          const formatRestaurantAddress = (locationObj) => {

            if (!locationObj) return "Location";



            // If location is a string, return it as is

            if (typeof locationObj === "string") {

              return locationObj;

            }



            // PRIORITY 1: Use formattedAddress if it's complete and has pin code

            // formattedAddress usually has the most complete information from Google Maps

            if (

              locationObj.formattedAddress &&

              locationObj.formattedAddress.trim() !== "" &&

              locationObj.formattedAddress !== "Select location"

            ) {

              const isCoordinates = /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(

                locationObj.formattedAddress.trim(),

              );

              if (!isCoordinates) {

                const formattedAddr = locationObj.formattedAddress.trim();

                // Check if it contains a pin code (6 digit number)

                const hasPinCode = /\b\d{6}\b/.test(formattedAddr);

                // If it has pin code, it's complete - use it directly

                if (hasPinCode) {

                  // Clean up the address - remove Google Plus Code if present (e.g., "PV6X+JXX, ")

                  const cleanedAddr = formattedAddr.replace(

                    /^[A-Z0-9]+\+[A-Z0-9]+,\s*/i,

                    "",

                  );

                  return cleanedAddr;

                }

                // If it has multiple parts (3+), it's likely complete

                if (formattedAddr.split(",").length >= 3) {

                  const cleanedAddr = formattedAddr.replace(

                    /^[A-Z0-9]+\+[A-Z0-9]+,\s*/i,

                    "",

                  );

                  return cleanedAddr;

                }

              }

            }



            // PRIORITY 2: Build address from location object components (with zone and pin code)

            // This ensures we always show zone and pin code if available

            const addressParts = [];



            // Add addressLine1 if available

            if (

              locationObj.addressLine1 &&

              locationObj.addressLine1.trim() !== ""

            ) {

              addressParts.push(locationObj.addressLine1.trim());

            }



            // Add addressLine2 if available

            if (

              locationObj.addressLine2 &&

              locationObj.addressLine2.trim() !== ""

            ) {

              addressParts.push(locationObj.addressLine2.trim());

            }



            // Add area (zone) if available

            if (locationObj.area && locationObj.area.trim() !== "") {

              addressParts.push(locationObj.area.trim());

            }



            // Add city if available

            if (locationObj.city && locationObj.city.trim() !== "") {

              addressParts.push(locationObj.city.trim());

            }



            // Add state if available

            if (locationObj.state && locationObj.state.trim() !== "") {

              addressParts.push(locationObj.state.trim());

            }



            // Add pin code (priority: pincode > zipCode > postalCode)

            const pinCode =

              locationObj.pincode ||

              locationObj.zipCode ||

              locationObj.postalCode;

            if (pinCode && pinCode.toString().trim() !== "") {

              addressParts.push(pinCode.toString().trim());

            }



            // If we have at least 3 parts (complete address), use it

            if (addressParts.length >= 3) {

              return addressParts.join(", ");

            }



            // If we have at least 2 parts, use it

            if (addressParts.length >= 2) {

              return addressParts.join(", ");

            }



            // PRIORITY 3: Fallback to formattedAddress (even if incomplete)

            if (

              locationObj.formattedAddress &&

              locationObj.formattedAddress.trim() !== "" &&

              locationObj.formattedAddress !== "Select location"

            ) {

              const isCoordinates = /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(

                locationObj.formattedAddress.trim(),

              );

              if (!isCoordinates) {

                const cleanedAddr = locationObj.formattedAddress

                  .trim()

                  .replace(/^[A-Z0-9]+\+[A-Z0-9]+,\s*/i, "");

                return cleanedAddr;

              }

            }



            // PRIORITY 4: Fallback to address field

            if (locationObj.address && locationObj.address.trim() !== "") {

              return locationObj.address.trim();

            }



            // PRIORITY 5: Last fallback - use area or city

            return locationObj.area || locationObj.city || "Location";

          };



          // Get location object for address formatting

          const locationObj =

            actualRestaurant?.location || apiRestaurant?.location;


          const formattedAddress = formatRestaurantAddress(locationObj);



          // Calculate distance from user to restaurant

          const calculateDistance = (lat1, lng1, lat2, lng2) => {

            const R = 6371; // Earth's radius in kilometers

            const dLat = ((lat2 - lat1) * Math.PI) / 180;

            const dLng = ((lng2 - lng1) * Math.PI) / 180;

            const a =

              Math.sin(dLat / 2) * Math.sin(dLat / 2) +

              Math.cos((lat1 * Math.PI) / 180) *

              Math.cos((lat2 * Math.PI) / 180) *

              Math.sin(dLng / 2) *

              Math.sin(dLng / 2);

            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

            return R * c; // Distance in kilometers

          };



          // Get restaurant coordinates

          // Priority: latitude/longitude fields > coordinates array (GeoJSON format: [lng, lat])

          const restaurantLat =

            locationObj?.latitude ||

            (locationObj?.coordinates && Array.isArray(locationObj.coordinates)

              ? locationObj.coordinates[1]

              : null);

          const restaurantLng =

            locationObj?.longitude ||

            (locationObj?.coordinates && Array.isArray(locationObj.coordinates)

              ? locationObj.coordinates[0]

              : null);






          // Get user coordinates

          const userLat = userLocation?.latitude;

          const userLng = userLocation?.longitude;





          // Calculate distance if both coordinates are available

          let calculatedDistance = null;

          if (

            userLat &&

            userLng &&

            restaurantLat &&

            restaurantLng &&

            !isNaN(userLat) &&

            !isNaN(userLng) &&

            !isNaN(restaurantLat) &&

            !isNaN(restaurantLng)

          ) {

            const distanceInKm = calculateDistance(

              userLat,

              userLng,

              restaurantLat,

              restaurantLng,

            );

            // Format distance: show 1 decimal place if >= 1km, otherwise show in meters

            if (distanceInKm >= 1) {

              calculatedDistance = `${distanceInKm.toFixed(1)} km`;

            } else {

              const distanceInMeters = Math.round(distanceInKm * 1000);

              calculatedDistance = `${distanceInMeters} m`;

            }


          } else {


          }



          // Transform API data to match expected format with comprehensive fallbacks

          // Handle both dining restaurant and regular restaurant data structures

          const transformedRestaurant = {

            id:

              actualRestaurant?._id ||

              actualRestaurant?.restaurantId ||

              actualRestaurant?.id ||

              apiRestaurant?._id ||

              apiRestaurant?.restaurantId ||

              null,
            mongoId:
              actualRestaurant?._id ||
              apiRestaurant?._id ||
              null,

            name:

              actualRestaurant?.name ||

              apiRestaurant?.name ||

              apiRestaurant?.restaurantName ||

              "Unknown Restaurant",

            cuisine:

              actualRestaurant?.cuisines &&

                Array.isArray(actualRestaurant.cuisines) &&

                actualRestaurant.cuisines.length > 0

                ? actualRestaurant.cuisines[0]

                : apiRestaurant?.cuisines &&

                  Array.isArray(apiRestaurant.cuisines) &&

                  apiRestaurant.cuisines.length > 0

                  ? apiRestaurant.cuisines[0]

                  : actualRestaurant?.cuisine ||

                  apiRestaurant?.cuisine ||

                  actualRestaurant?.category ||

                  apiRestaurant?.category ||

                  "Multi-cuisine",

            rating:

              actualRestaurant?.rating ??

              apiRestaurant?.rating ??

              actualRestaurant?.averageRating ??

              apiRestaurant?.averageRating ??

              4.5,

            reviews:

              actualRestaurant?.totalRatings ??

              apiRestaurant?.totalRatings ??

              actualRestaurant?.reviewCount ??

              apiRestaurant?.reviewCount ??

              actualRestaurant?.reviews?.length ??

              apiRestaurant?.reviews?.length ??

              0,

            deliveryTime:

              actualRestaurant?.estimatedDeliveryTime ||

              apiRestaurant?.estimatedDeliveryTime ||

              actualRestaurant?.deliveryTime ||

              apiRestaurant?.deliveryTime ||

              actualRestaurant?.avgDeliveryTime ||

              apiRestaurant?.avgDeliveryTime ||

              "25-30 mins",

            distance:

              calculatedDistance ||

              actualRestaurant?.distance ||

              apiRestaurant?.distance ||

              actualRestaurant?.distanceFromUser ||

              apiRestaurant?.distanceFromUser ||

              "1.2 km",

            location: formattedAddress,

            locationObject: locationObj, // Store full location object for reference

            image: resolvedRestaurantHeroImage,

            priceRange: typeof apiRestaurant?.priceRange === "string"
              ? apiRestaurant.priceRange.replace(/\$/g, "₹")
              : (apiRestaurant?.priceRange || "₹₹"),

            offers: Array.isArray(apiRestaurant?.offers)

              ? apiRestaurant.offers

              : [], // Will be populated from menu/offers API later

            offerText: apiRestaurant?.offer || "FLAT 50% OFF",

            offerCount: apiRestaurant?.offerCount ?? 0,

            restaurantOffers: {

              goldOffer: {

                title:

                  apiRestaurant?.restaurantOffers?.goldOffer?.title ||

                  "Gold exclusive offer",

                description:

                  apiRestaurant?.restaurantOffers?.goldOffer?.description ||

                  "Free delivery above ₹99",

                unlockText:

                  apiRestaurant?.restaurantOffers?.goldOffer?.unlockText ||

                  "join Gold to unlock",

                buttonText:

                  apiRestaurant?.restaurantOffers?.goldOffer?.buttonText ||

                  "Add Gold - ₹1",

              },

              coupons: Array.isArray(apiRestaurant?.restaurantOffers?.coupons)

                ? apiRestaurant.restaurantOffers.coupons

                : [],

            },

            outlets: Array.isArray(apiRestaurant?.outlets)

              ? apiRestaurant.outlets

              : [],

            categories: Array.isArray(apiRestaurant?.categories)

              ? apiRestaurant.categories

              : [],

            menu: Array.isArray(apiRestaurant?.menu) ? apiRestaurant.menu : [],

            slug:

              apiRestaurant?.slug ||

              apiRestaurant?.name?.toLowerCase().replace(/\s+/g, "-") ||

              slug ||

              "unknown",

            restaurantId:

              apiRestaurant?.restaurantId ||

              apiRestaurant?._id ||

              apiRestaurant?.id ||

              null,

            // Add other fields with defaults

            featuredDish: apiRestaurant?.featuredDish || "Special Dish",

            featuredPrice: apiRestaurant?.featuredPrice ?? 249,

            // Additional safety fields

            openDays: Array.isArray(apiRestaurant?.openDays)

              ? apiRestaurant.openDays

              : [],

            deliveryTimings: apiRestaurant?.deliveryTimings || {

              openingTime: "09:00",

              closingTime: "22:00",

            },

            cuisines: Array.isArray(apiRestaurant?.cuisines)

              ? apiRestaurant.cuisines

              : [],

            profileImage: apiRestaurant?.profileImage || null,

            menuImages: Array.isArray(apiRestaurant?.menuImages)

              ? apiRestaurant.menuImages

              : [],
            coverImages: Array.isArray(apiRestaurant?.coverImages)
              ? apiRestaurant.coverImages
              : [],

            // Menu sections for display (will be populated from menu API)

            menuSections: [],

            platform: actualRestaurant?.platform || apiRestaurant?.platform || "mofood",

            // Availability fields for grayscale styling

            isActive: actualRestaurant?.isActive !== false, // Default to true if not specified

            isAcceptingOrders: resolveIsAcceptingOrders(actualRestaurant || apiRestaurant),

          };






          if (!transformedRestaurant.id) {

            console.error("❌ No restaurant ID found! Cannot fetch menu.");

          }



          const initialMenuSections = prefetchedMenuSections;
          setRestaurant(
            initialMenuSections.length > 0
              ? {
                ...transformedRestaurant,
                menuSections: initialMenuSections,
              }
              : transformedRestaurant,
          );
          if (initialMenuSections.length > 0) {
            setExpandedSections(getInitialExpandedSections(initialMenuSections));
          }

          fetchedRestaurantRef.current = true; // Mark as fetched
          setLoadingRestaurant(false);
          setLoadingDeferredContent(initialMenuSections.length === 0);



          // Fetch menu and inventory in deferred background path.
          // If no restaurant ID, try to find matching restaurant by name first.
          let restaurantIdForMenu = transformedRestaurant.id;

          if (!restaurantIdForMenu) {
            try {
              const searchParams = {
                limit: 100,
                ...(zoneId ? { zoneId } : {}),
              };
              const searchResponse = await restaurantAPI.getRestaurants(searchParams);
              const restaurants =
                searchResponse?.data?.data?.restaurants || searchResponse?.data?.data || [];

              const matchingRestaurant =
                findRestaurantByFlexibleSlug(restaurants, transformedRestaurant.slug) ||
                restaurants.find(
                  (r) =>
                    r.name?.toLowerCase().trim() ===
                    transformedRestaurant.name?.toLowerCase().trim(),
                );

              if (matchingRestaurant) {
                restaurantIdForMenu =
                  matchingRestaurant._id ||
                  matchingRestaurant.restaurantId ||
                  matchingRestaurant.id;

                setRestaurant((prev) =>
                  prev
                    ? {
                      ...prev,
                      id: restaurantIdForMenu,
                      restaurantId: restaurantIdForMenu,
                    }
                    : prev,
                );
              }
            } catch (searchError) {
              console.error("❌ Error searching for restaurant:", searchError);
            }
          }

          if (restaurantIdForMenu) {
            _hydrateRestaurantDeferredData(restaurantIdForMenu, transformedRestaurant, {
              cancelledRef,
              silentlyRefreshMenu: initialMenuSections.length > 0,
            });
          } else {
            setLoadingDeferredContent(false);
          }
        } else {

          console.error("❌ No restaurant data found in API response");

          console.error("❌ Response:", response);

          console.error("❌ apiRestaurant:", apiRestaurant);

          setRestaurantError("Restaurant not found");

          setRestaurant(null);

        }

      } catch (error) {
        setLoadingDeferredContent(false);

        // Check if it's a network error (backend not running)

        const isNetworkError =

          error.code === "ERR_NETWORK" || error.message === "Network Error";



        // Check if it's a 404 error (restaurant doesn't exist)

        const is404Error = error.response?.status === 404;



        if (isNetworkError) {

          // Network error - backend is not running

          // Don't show "Restaurant not found" for network errors

          // The axios interceptor will show a toast notification

          console.error(

            "Network error fetching restaurant (backend may not be running):",

            error,

          );

          setRestaurantError(

            "Backend server is not connected. Please make sure the backend is running.",

          );

          setRestaurant(null);

        } else if (is404Error) {

          // 404 error - restaurant doesn't exist in database


          setRestaurantError("Restaurant not found");

          setRestaurant(null);
          setLoadingDeferredContent(false);

        } else {

          // Other errors

          console.error("Error fetching restaurant:", error);

          setRestaurantError(error.message || "Failed to load restaurant");

          setRestaurant(null);
          setLoadingDeferredContent(false);

        }

      } finally {

        setLoadingRestaurant(false);

      }

    };



    // Reset fetched flag when slug changes

    if (fetchedRestaurantRef.current && restaurant?.slug !== slug) {

      fetchedRestaurantRef.current = false;

    }



    // Wait for zone only when slug resolution may require zone-scoped search.
    // Direct IDs/slugs (e.g. restaurant-9517, rest-*, mongo IDs) should fetch immediately.
    if (loadingZone && !shouldPreferRestaurantApi(slug)) {


      return;

    }



    fetchRestaurant();

  }, [slug, zoneId, loadingZone, restaurant?.slug, _hydrateRestaurantDeferredData]);



  useEffect(() => {

    const fetchRestaurantAvailability = async () => {

      if (!restaurant) {

        setRestaurantAvailability({ isAvailable: true, reason: "" });

        return;

      }

      // Apply immediate availability from restaurant payload
      // so offline state greys out UI without waiting for timings API.
      setRestaurantAvailability(
        evaluateStoreAvailability({
          store: restaurant,
          label: "Restaurant",
        }),
      );



      const restaurantIdForTiming = restaurant?.id || restaurant?.restaurantId || restaurant?._id;
      const resolvedRestaurantMongoId = String(
        restaurant?._id || (isMongoObjectId(restaurantIdForTiming) ? restaurantIdForTiming : ""),
      ).trim();

      if (!resolvedRestaurantMongoId) {

        setRestaurantAvailability(

          evaluateStoreAvailability({

            store: restaurant,

            label: "Restaurant",

          }),

        );

        return;

      }



      const controller = new AbortController();
      let timeoutId = null;
      try {
        timeoutId = window.setTimeout(() => controller.abort(), 3500);

        const outletTimingsResponse = await fetch(

          `${API_BASE_URL}/restaurant/${resolvedRestaurantMongoId}/outlet-timings`,
          { signal: controller.signal },

        );
        window.clearTimeout(timeoutId);

        const timingsJson = await outletTimingsResponse.json();

        const outletTimings =

          timingsJson?.data?.outletTimings?.timings || timingsJson?.outletTimings?.timings || [];



        setRestaurantAvailability(

          evaluateStoreAvailability({

            store: restaurant,

            outletTimings,

            label: "Restaurant",

          }),

        );

      } catch {

        setRestaurantAvailability(

          evaluateStoreAvailability({

            store: restaurant,

            label: "Restaurant",

          }),

        );

      } finally {
        if (timeoutId) {
          window.clearTimeout(timeoutId);
        }
      }

    };



    fetchRestaurantAvailability();

  }, [restaurant, availabilityRefreshKey]);

  useEffect(() => {
    const refresh = () => setAvailabilityRefreshKey((prev) => prev + 1);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);



  // Track previous values to prevent unnecessary recalculations

  const prevCoordsRef = useRef({

    userLat: null,

    userLng: null,

    restaurantLat: null,

    restaurantLng: null,

  });

  const prevDistanceRef = useRef(null);



  // Extract restaurant coordinates as stable values (not array references)

  const restaurantLat =

    restaurant?.locationObject?.latitude ||

    (restaurant?.locationObject?.coordinates &&

      Array.isArray(restaurant.locationObject.coordinates)

      ? restaurant.locationObject.coordinates[1]

      : null);

  const restaurantLng =

    restaurant?.locationObject?.longitude ||

    (restaurant?.locationObject?.coordinates &&

      Array.isArray(restaurant.locationObject.coordinates)

      ? restaurant.locationObject.coordinates[0]

      : null);



  // Recalculate distance when user location updates

  useEffect(() => {

    if (!restaurant || !userLocation?.latitude || !userLocation?.longitude)

      return;

    if (!restaurantLat || !restaurantLng) return;



    const userLat = userLocation.latitude;

    const userLng = userLocation.longitude;



    // Check if coordinates have actually changed (with small threshold to avoid floating point issues)

    const coordsChanged =

      Math.abs(prevCoordsRef.current.userLat - userLat) > 0.0001 ||

      Math.abs(prevCoordsRef.current.userLng - userLng) > 0.0001 ||

      Math.abs(prevCoordsRef.current.restaurantLat - restaurantLat) > 0.0001 ||

      Math.abs(prevCoordsRef.current.restaurantLng - restaurantLng) > 0.0001;



    // Skip recalculation if coordinates haven't changed

    if (!coordsChanged && prevDistanceRef.current !== null) {

      return;

    }



    // Update refs with current coordinates

    prevCoordsRef.current = { userLat, userLng, restaurantLat, restaurantLng };



    if (

      userLat &&

      userLng &&

      restaurantLat &&

      restaurantLng &&

      !isNaN(userLat) &&

      !isNaN(userLng) &&

      !isNaN(restaurantLat) &&

      !isNaN(restaurantLng)

    ) {

      // Calculate distance

      const calculateDistance = (lat1, lng1, lat2, lng2) => {

        const R = 6371; // Earth's radius in kilometers

        const dLat = ((lat2 - lat1) * Math.PI) / 180;

        const dLng = ((lng2 - lng1) * Math.PI) / 180;

        const a =

          Math.sin(dLat / 2) * Math.sin(dLat / 2) +

          Math.cos((lat1 * Math.PI) / 180) *

          Math.cos((lat2 * Math.PI) / 180) *

          Math.sin(dLng / 2) *

          Math.sin(dLng / 2);

        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

        return R * c; // Distance in kilometers

      };



      const distanceInKm = calculateDistance(

        userLat,

        userLng,

        restaurantLat,

        restaurantLng,

      );

      let calculatedDistance = null;



      // Format distance: show 1 decimal place if >= 1km, otherwise show in meters

      if (distanceInKm >= 1) {

        calculatedDistance = `${distanceInKm.toFixed(1)} km`;

      } else {

        const distanceInMeters = Math.round(distanceInKm * 1000);

        calculatedDistance = `${distanceInMeters} m`;

      }



      // Only update if distance actually changed

      if (calculatedDistance !== prevDistanceRef.current) {


        prevDistanceRef.current = calculatedDistance;



        // Update restaurant distance

        setRestaurant((prev) => {

          // Only update if distance actually changed to prevent infinite loop

          if (prev?.distance === calculatedDistance) {

            return prev;

          }

          return {

            ...prev,

            distance: calculatedDistance,

          };

        });

      }

    }

  }, [

    userLocation?.latitude,

    userLocation?.longitude,

    restaurantLat,

    restaurantLng,

  ]);



  // Sync quantities from cart on mount and when restaurant changes

  useEffect(() => {

    if (!restaurant || !restaurant.name) return;



    const cartQuantities = {};

    cart.forEach((item) => {

      if (item.restaurant === restaurant.name) {

        // Keyed by the menu item, so every size of an item (one cart line
        // each) adds up to the count shown on its card. For items without
        // sizes itemId and id are the same, so nothing changes for them.
        const key = String(item.itemId || item.id);
        cartQuantities[key] = (cartQuantities[key] || 0) + (item.quantity || 0);

      }

    });

    setQuantities(cartQuantities);

    // eslint-disable-next-line react-hooks/exhaustive-deps

  }, [restaurant?.name, cart]);



  useEffect(() => {

    if (!isOrderEditSessionForCurrentRestaurant) return;

    if (!restaurant || !restaurant.name) return;

    if (!Array.isArray(orderEditSession?.items) || orderEditSession.items.length === 0) return;



    const sessionKey = `${orderEditSession.orderRouteId}:${orderEditSession.restaurantId || orderEditSession.restaurantSlug || ""}`;

    if (initializedEditSessionRef.current === sessionKey) return;



    clearCart("mofood");



    const validRestaurantId =

      restaurant?._id || restaurant?.restaurantId || restaurant?.id || orderEditSession.restaurantId;



    orderEditSession.items.forEach((item, index) => {

      const itemId = String(item?.itemId || `${item?.name || "item"}-${index}`);

      const cartItem = {

        id: itemId,

        name: item?.name || "Item",

        price: Number(item?.price || 0),

        image: item?.image || "",

        restaurant: restaurant.name,

        restaurantId: validRestaurantId,

        platform: "mofood",

        restaurantPlatform: "mofood",

        description: item?.description || "",

        isVeg: item?.isVeg !== false,

      };



      addToCart(cartItem);

      const qty = Math.max(1, Number(item?.quantity || 1));

      if (qty > 1) {

        updateQuantity(itemId, qty);

      }

    });



    initializedEditSessionRef.current = sessionKey;

  }, [

    addToCart,

    clearCart,

    isOrderEditSessionForCurrentRestaurant,

    orderEditSession,

    restaurant,

    updateQuantity,

  ]);



  // Helper function to update item quantity in both local state and cart

  // Adds one of the dish as the customer configured it. Each combination of
  // size and add-ons is its own cart line carrying those choices, so checkout
  // can send them and the server prices them from the menu.
  const addConfiguredItemToCart = (item, { variant = null, addons = [] } = {}) => {
    setOptionsItem(null);

    const baseItemId = String(item?.id || item?._id || "");
    const validRestaurantId = restaurant?._id || restaurant?.restaurantId || restaurant?.id;
    if (!baseItemId || !restaurant?.name || !validRestaurantId) {
      toast.error("Restaurant information is missing. Please refresh the page.");
      return;
    }

    const sizeName = variant ? String(variant.name || "").trim() : "";
    const basePrice = variant ? Number(variant.price || 0) : Number(item?.price || 0);
    const linePrice = basePrice + addons.reduce((sum, addon) => sum + Number(addon.price || 0), 0);
    const lineName = `${item.name}${sizeName ? ` (${sizeName})` : ""}${
      addons.length > 0 ? ` + ${addons.map((addon) => addon.name).join(", ")}` : ""
    }`;

    try {
      addToCart({
        id: baseItemId,
        itemId: baseItemId,
        name: lineName,
        price: linePrice,
        image: item.image,
        restaurant: restaurant.name,
        restaurantId: validRestaurantId,
        platform: "mofood",
        restaurantPlatform: "mofood",
        description: item.description,
        originalPrice: linePrice,
        isVeg: getItemDietType(item) === "veg",
        ...(variant ? { variant: { id: String(variant.id || ""), name: sizeName, price: basePrice } } : {}),
        ...(addons.length > 0 ? { addons } : {}),
      });
    } catch (error) {
      const normalizedError = String(error?.message || "").toLowerCase();
      toast.error(
        normalizedError.includes("cannot mix")
          ? "Your cart has grocery items. Clear cart to add MoFood items."
          : error?.message || "Cannot add item from different restaurant. Please clear cart first.",
      );
    }
  };

  const updateItemQuantity = (item, newQuantity, event = null) => {
    if (item?.isAvailable === false) {
      toast.error("This item is out of stock.");
      return;
    }

    // CRITICAL: Check if user is in service zone or restaurant is available

    if (isOutOfService) {

      toast.error(

        "You are outside the service zone. Please select a location within the service area.",

      );

      return;

    }



    if (!restaurantAvailability.isAvailable) {

      toast.error(

        restaurantAvailability.reason || "Restaurant is offline. You cannot order right now.",

      );

      return;

    }



    // Dishes with sizes (Half / Full) or with add-ons linked to their category
    // go in through the options sheet, so the customer chooses before the dish
    // reaches the cart.
    if (usableVariations(item).length > 0 || scopedAddonsFor(item).length > 0) {
      const baseItemId = String(item.id || item._id || "");
      const currentTotal = quantities[baseItemId] || 0;
      if (newQuantity > currentTotal) {
        setOptionsItem(item);
        return;
      }
      // Removing: take one off the size added most recently.
      const sizeLines = cart.filter((line) => String(line.itemId || line.id) === baseItemId);
      const lastLine = sizeLines[sizeLines.length - 1];
      if (lastLine) {
        updateQuantity(lastLine.id, (lastLine.quantity || 0) - 1);
      }
      return;
    }



    // Use stable item id (API may return id or _id)

    const stableItemId = String(item.id || item._id || `item-${Date.now()}-${Math.random()}`);



    // Update local state

    setQuantities((prev) => ({

      ...prev,

      [stableItemId]: newQuantity,

    }));



    // CRITICAL: Validate restaurant data before adding to cart

    if (!restaurant || !restaurant.name) {

      console.error("❌ Cannot add item to cart: Restaurant data is missing!");

      toast.error(

        "Restaurant information is missing. Please refresh the page.",

      );

      return;

    }



    // Ensure we have a valid restaurantId

    const validRestaurantId =

      restaurant?._id || restaurant?.restaurantId || restaurant?.id;

    if (!validRestaurantId) {

      console.error("❌ Cannot add item to cart: Restaurant ID is missing!", {

        restaurant: restaurant,

        restaurantId: restaurant?.restaurantId,

        _id: restaurant?._id,

        id: restaurant?.id,

      });

      toast.error("Restaurant ID is missing. Please refresh the page.");

      return;

    }



    // Log for debugging




    // Prepare cart item with all required properties

    const cartItem = {

      id: stableItemId,

      name: item.name,

      price: item.price,

      image: item.image,

      restaurant: restaurant.name, // Use restaurant.name directly (already validated)

      restaurantId: validRestaurantId, // Use validated restaurantId

      platform: "mofood",

      restaurantPlatform: "mofood",

      description: item.description,

      originalPrice: item.originalPrice,

      isVeg: getItemDietType(item) === "veg",

    };



    // Get source position for animation from event target

    // Prefer currentTarget (the button) over target (might be icon inside button)

    let sourcePosition = null;

    if (event) {

      // Use currentTarget (the button element) for accurate button position

      // If currentTarget is not available, try to find the button element

      let buttonElement = event.currentTarget;

      if (!buttonElement && event.target) {

        // If we clicked on an icon inside, find the closest button

        buttonElement = event.target.closest("button") || event.target;

      }



      if (buttonElement) {

        // Store button reference and current viewport position

        // We'll recalculate position right before animation to account for scroll

        const rect = buttonElement.getBoundingClientRect();

        const scrollX = window.pageXOffset || window.scrollX || 0;

        const scrollY = window.pageYOffset || window.scrollY || 0;



        // Store both viewport position and scroll at capture time

        // This allows us to adjust for scroll changes later

        sourcePosition = {

          // Viewport-relative position at capture time

          viewportX: rect.left + rect.width / 2,

          viewportY: rect.top + rect.height / 2,

          // Scroll position at capture time

          scrollX: scrollX,

          scrollY: scrollY,

          // Store button identifier to potentially find it again

          itemId: item.id,

        };

      }

    }



    // Update cart context

    if (newQuantity <= 0) {

      // Pass sourcePosition and product info for removal animation

      const productInfo = {

        id: stableItemId,

        name: item.name,

        imageUrl: item.image,

      };

      removeFromCart(stableItemId, sourcePosition, productInfo);

    } else {

      const existingCartItem = getCartItem(stableItemId);

      if (existingCartItem) {

        // Prepare product info for animation

        const productInfo = {

          id: item.id,

          name: item.name,

          imageUrl: item.image,

        };



        // If incrementing quantity, trigger add animation with sourcePosition

        if (newQuantity > existingCartItem.quantity && sourcePosition) {

          try {

            addToCart(cartItem, sourcePosition);

            if (newQuantity > existingCartItem.quantity + 1) {

              updateQuantity(stableItemId, newQuantity);

            }

          } catch (error) {

            // Handle restaurant mismatch error

            console.error("❌ Error adding item to cart:", error);

            const fallbackMessage = "Cannot add item from different restaurant. Please clear cart first.";

            const normalizedError = String(error?.message || "").toLowerCase();

            if (normalizedError.includes("cannot mix")) {

              toast.error("Your cart has grocery items. Clear cart to add MoFood items.");

            } else {

              toast.error(error.message || fallbackMessage);

            }

            return; // Don't update quantity if add failed

          }

        }

        // If decreasing quantity, trigger removal animation with sourcePosition

        else if (newQuantity < existingCartItem.quantity && sourcePosition) {

          updateQuantity(stableItemId, newQuantity, sourcePosition, productInfo);

        }

        // Otherwise just update quantity without animation

        else {

          updateQuantity(stableItemId, newQuantity);

        }

      } else {

        // Add to cart first (adds with quantity 1), then update to desired quantity

        // Pass sourcePosition when adding a new item

        try {

          addToCart(cartItem, sourcePosition);

          if (newQuantity > 1) {

            updateQuantity(stableItemId, newQuantity);

          }

        } catch (error) {

          // Handle restaurant mismatch error

          console.error("❌ Error adding item to cart:", error);

          const fallbackMessage = "Cannot add item from different restaurant. Please clear cart first.";

          const normalizedError = String(error?.message || "").toLowerCase();

          if (normalizedError.includes("cannot mix")) {

            toast.error("Your cart has grocery items. Clear cart to add MoFood items.");

          } else {

            toast.error(error.message || fallbackMessage);

          }

        }

      }

    }

  };



  // Menu categories - dynamically generated from restaurant menu sections

  const menuCategories =

    restaurant?.menuSections && Array.isArray(restaurant.menuSections)

      ? restaurant.menuSections.map((section, index) => {

        // Handle section name - check for valid non-empty string

        let sectionTitle = "Unnamed Section";

        if (section?.isPersonalizedRecommended) {

          sectionTitle = "Recommended for you";

        } else if (

          section?.name &&

          typeof section.name === "string" &&

          section.name.trim()

        ) {

          sectionTitle = section.name.trim();

        } else if (

          section?.title &&

          typeof section.title === "string" &&

          section.title.trim()

        ) {

          sectionTitle = section.title.trim();

        }



        const itemCount = section?.items?.length || 0;

        const subsectionCount =

          section?.subsections?.reduce(

            (sum, sub) => sum + (sub?.items?.length || 0),

            0,

          ) || 0;

        const totalCount = itemCount + subsectionCount;



        return {

          name: sectionTitle,

          count: totalCount,

          sectionIndex: index,

        };

      })

      : [];



  // Count active filters

  const getActiveFilterCount = () => {

    let count = 0;

    if (filters.sortBy) count++;

    if (filters.vegNonVeg) count++;

    return count;

  };



  const activeFilterCount = getActiveFilterCount();



  // Handle bookmark click

  const handleBookmarkClick = (item) => {

    const restaurantId =

      restaurant?._id || restaurant?.restaurantId || restaurant?.id;

    if (!restaurantId) {

      toast.error("Restaurant information is missing");

      return;

    }



    const dishId = item.id || item._id;

    if (!dishId) {

      toast.error("Dish information is missing");

      return;

    }



    const isFavorite = isDishFavorite(dishId, restaurantId);



    if (isFavorite) {

      // If already bookmarked, remove it

      removeDishFavorite(dishId, restaurantId);

      toast.success("Dish removed from favorites");

    } else {

      // Add to favorites

      const dishData = {

        id: dishId,

        name: item.name,

        description: item.description,

        price: item.price,

        originalPrice: item.originalPrice,

        image: item.image,

        restaurantId: restaurantId,

        restaurantName: restaurant?.name || "",

        restaurantSlug: restaurant?.slug || slug || "",

        foodType: item.foodType,

        isSpicy: item.isSpicy,

        customisable: item.customisable,

      };

      addDishFavorite(dishData);

      toast.success("Dish added to favorites");

    }

  };



  // Handle add to collection

  const handleAddToCollection = () => {

    const restaurantSlug = restaurant?.slug || slug || "";



    if (!restaurantSlug) {

      toast.error("Restaurant information is missing");

      return;

    }



    if (!restaurant) {

      toast.error("Restaurant data not available");

      return;

    }



    const isAlreadyFavorite = isFavorite(restaurantSlug);



    if (isAlreadyFavorite) {

      // Remove from collection

      removeFavorite(restaurantSlug);

      toast.success("Restaurant removed from collection");

    } else {

      // Add to collection

      addFavorite({

        slug: restaurantSlug,

        name: restaurant.name || "",

        cuisine: restaurant.cuisine || "",

        rating: restaurant.rating || 0,

        deliveryTime:

          restaurant.deliveryTime || restaurant.estimatedDeliveryTime || "",

        distance: restaurant.distance || "",

        priceRange: restaurant.priceRange || "",

        image: restaurant.profileImageUrl?.url || restaurant.image || "",

      });

      toast.success("Restaurant added to collection");

    }



    setShowMenuOptionsSheet(false);

  };



  // Handle share restaurant

  const openDirectShare = (shareText) => {

    try {

      const encoded = encodeURIComponent(shareText);

      const whatsappUrl = `https://wa.me/?text=${encoded}`;

      window.open(whatsappUrl, "_blank", "noopener,noreferrer");

      toast.success("Opening share options");

      return true;

    } catch {

      return false;

    }

  };



  const handleShareRestaurant = async () => {

    const companyName = await getCompanyNameAsync();

    const restaurantSlug = restaurant?.slug || slug || "";

    const restaurantName = restaurant?.name || "this restaurant";



    // Create share URL

    const shareUrl = `${window.location.origin}/user/restaurants/${restaurantSlug}`;

    const shareText = `Check out ${restaurantName} on ${companyName}! ${shareUrl}`;



    // Try Web Share API first (mobile)

    if (navigator.share) {

      try {

        await navigator.share({

          title: restaurantName,

          text: shareText,

          url: shareUrl,

        });

        toast.success("Restaurant shared successfully");

        setShowMenuOptionsSheet(false);

      } catch (error) {

        // User cancelled or error occurred

        if (error.name !== "AbortError") {

          // Fallback to direct app sharing first, then copy

          if (!openDirectShare(shareText)) {

            await copyToClipboard(shareUrl);

          }

        }

      }

    } else {

      // Fallback to direct app sharing first, then copy

      if (!openDirectShare(shareText)) {

        await copyToClipboard(shareUrl);

      }

    }

  };



  // Handle share click

  const handleShareClick = async (item) => {

    const restaurantId =

      restaurant?._id || restaurant?.restaurantId || restaurant?.id;

    const dishId = item.id || item._id;

    const restaurantSlug = restaurant?.slug || slug || "";



    // Create share URL

    const shareUrl = `${window.location.origin}/user/restaurants/${restaurantSlug}?dish=${dishId}`;

    const shareText = `Check out ${item.name} from ${restaurant?.name || "this restaurant"}! ${shareUrl}`;



    // Try Web Share API first (mobile)

    if (navigator.share) {

      try {

        await navigator.share({

          title: `${item.name} - ${restaurant?.name || ""}`,

          text: shareText,

          url: shareUrl,

        });

        toast.success("Dish shared successfully");

      } catch (error) {

        // User cancelled or error occurred

        if (error.name !== "AbortError") {

          // Fallback to direct app sharing first, then copy

          if (!openDirectShare(shareText)) {

            await copyToClipboard(shareUrl);

          }

        }

      }

    } else {

      // Fallback to direct app sharing first, then copy

      if (!openDirectShare(shareText)) {

        await copyToClipboard(shareUrl);

      }

    }

  };



  // Copy to clipboard helper

  const copyToClipboard = async (text) => {

    try {

      await navigator.clipboard.writeText(text);

      toast.success("Link copied to clipboard!");

    } catch (error) {

      // Fallback for older browsers

      const textArea = document.createElement("textarea");

      textArea.value = text;

      textArea.style.position = "fixed";

      textArea.style.opacity = "0";

      document.body.appendChild(textArea);

      textArea.select();

      try {

        document.execCommand("copy");

        toast.success("Link copied to clipboard!");

      } catch (err) {

        toast.error("Failed to copy link");

      }

      document.body.removeChild(textArea);

    }

  };



  // Handle item card click

  const handleItemClick = (item) => {

    setSelectedItem(item);

    setShowItemDetail(true);

  };



  const getItemImages = (item) => {

    const images = [];

    if (typeof item?.image === "string" && item.image.trim()) {

      images.push(item.image.trim());

    }



    if (Array.isArray(item?.images)) {

      item.images.forEach((img) => {

        const candidate =

          typeof img === "string"

            ? img

            : typeof img?.url === "string"

              ? img.url

              : "";

        if (candidate && candidate.trim()) {

          images.push(candidate.trim());

        }

      });

    }



    return Array.from(new Set(images));

  };



  const getItemDietType = (item) => {

    const normalizedFoodType = String(item?.foodType || "")

      .toLowerCase()

      .replace(/[\s_-]/g, "");



    if (normalizedFoodType === "veg" || normalizedFoodType === "vegetarian") {

      return "veg";

    }

    if (

      normalizedFoodType === "nonveg" ||

      normalizedFoodType === "nonvegetarian"

    ) {

      return "non-veg";

    }

    if (item?.isVeg === true) return "veg";

    if (item?.isVeg === false) return "non-veg";

    return "unknown";

  };



  // Helper function to calculate final price after discount

  const getFinalPrice = (item) => {

    // If discount exists, calculate from originalPrice, otherwise use price directly

    if (item.originalPrice && item.discountAmount && item.discountAmount > 0) {

      // Calculate discounted price from originalPrice

      let discountedPrice = item.originalPrice;

      if (item.discountType === "Percent") {

        discountedPrice =

          item.originalPrice - (item.originalPrice * item.discountAmount) / 100;

      } else if (item.discountType === "Fixed") {

        discountedPrice = item.originalPrice - item.discountAmount;

      }

      return Math.max(0, discountedPrice);

    }

    // Otherwise, use price as the final price

    return Math.max(0, item.price || 0);

  };



  // Filter menu items based on active filters

  const filterMenuItems = (items) => {

    if (!items) return items;



    const query = searchQuery.toLowerCase().trim();

    const hasSearchQuery = Boolean(query);

    const itemMatchesSearch = (item) => {

      if (!hasSearchQuery) return true;

      const searchableText = [

        item?.name,

        item?.title,

        item?.itemName,

        item?.foodName,

        item?.description,

      ]

        .filter(Boolean)

        .join(" ")

        .toLowerCase();

      return searchableText.includes(query);

    };



    return items.filter((item) => {

      const itemDietType = getItemDietType(item);



      // Under 250 filter (when coming from Under 250 page)

      if (showOnlyUnder250) {

        const finalPrice = getFinalPrice(item);

        if (finalPrice > 250) return false;

      }



      // Search filter

      if (!itemMatchesSearch(item)) {

        return false;

      }



      // VegMode filter - when vegMode is ON, show only Veg items

      // When vegMode is false/null/undefined, show all items (Veg and Non-Veg)

      if (vegMode === true) {

        if (itemDietType !== "veg") return false;

      }



      // Veg/Non-veg filter (local filter override)

      if (filters.vegNonVeg === "veg") {

        // Show only veg items

        if (itemDietType !== "veg") return false;

      }

      if (filters.vegNonVeg === "non-veg") {

        // Show only non-veg items

        if (itemDietType !== "non-veg") return false;

      }



      return true;

    });

  };



  // Sort items based on sortBy filter

  const sortMenuItems = (items) => {

    if (!items) return items;

    if (!filters.sortBy) return items;



    const sorted = [...items];

    if (filters.sortBy === "low-to-high") {

      return sorted.sort((a, b) => getFinalPrice(a) - getFinalPrice(b));

    } else if (filters.sortBy === "high-to-low") {

      return sorted.sort((a, b) => getFinalPrice(b) - getFinalPrice(a));

    }

    return sorted;

  };



  // Helper function to check if a section has any items under ₹250

  const sectionHasItemsUnder250 = (section) => {

    if (!showOnlyUnder250) return true; // If not filtering, show all sections



    // Check direct items

    if (section.items && section.items.length > 0) {

      const hasUnder250Items = section.items.some((item) => {
        const finalPrice = getFinalPrice(item);

        return finalPrice <= 250;

      });

      if (hasUnder250Items) return true;

    }



    // Check subsection items

    if (section.subsections && section.subsections.length > 0) {

      for (const subsection of section.subsections) {

        if (subsection.items && subsection.items.length > 0) {

          const hasUnder250Items = subsection.items.some((item) => {
            const finalPrice = getFinalPrice(item);

            return finalPrice <= 250;

          });

          if (hasUnder250Items) return true;

        }

      }

    }



    return false;

  };



  // Filter sections to only show those with items under ₹250

  // Returns array of { section, originalIndex } to preserve original index for expanded sections

  const getFilteredSections = () => {

    if (!restaurant?.menuSections) return [];



    const hasSearchQuery = Boolean(searchQuery.trim());

    const sectionEntries = restaurant.menuSections.map((section, index) => ({

      section,

      originalIndex: index,

    }));



    return sectionEntries.filter(({ section }) => {

      if (showOnlyUnder250 && !sectionHasItemsUnder250(section)) {

        return false;

      }



      if (!hasSearchQuery) return true;



      const directItemsMatch =

        Array.isArray(section?.items) &&

        filterMenuItems(section.items).length > 0;

      if (directItemsMatch) return true;



      const subsectionItemsMatch =

        Array.isArray(section?.subsections) &&

        section.subsections.some(

          (subsection) =>

            Array.isArray(subsection?.items) &&

            filterMenuItems(subsection.items).length > 0,

        );



      return subsectionItemsMatch;

    });

  };



  const filteredSections = useMemo(() => getFilteredSections(), [
    restaurant?.menuSections,
    searchQuery,
    showOnlyUnder250,
    vegMode,
    filters.sortBy,
    filters.vegNonVeg,
  ]);

  useEffect(() => {
    progressiveSectionsInitializedForSlugRef.current = "";
    autoExpandedFirstSectionForSlugRef.current = "";
    setExpandedSections(new Set());
    setVisibleSectionCount(1);
    setVisibleDirectItemsBySection({});
    setVisibleSubsectionItemsBySection({});
  }, [normalizedSlug]);

  const toggleExpandedSection = useCallback((sectionKey) => {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionKey)) {
        next.delete(sectionKey);
      } else {
        next.add(sectionKey);
      }
      return next;
    });
  }, []);

  const getInitialExpandedSections = useCallback((sections = []) => {
    if (!Array.isArray(sections) || sections.length === 0) {
      return new Set();
    }
    return new Set([0]);
  }, []);

  useEffect(() => {
    if (!loadingDeferredContent) return undefined;

    const timeoutId = window.setTimeout(() => {
      setLoadingDeferredContent(false);
    }, 12000);

    return () => window.clearTimeout(timeoutId);
  }, [loadingDeferredContent, normalizedSlug]);

  useEffect(() => {
    const menuSectionCount = Array.isArray(restaurant?.menuSections)
      ? restaurant.menuSections.length
      : 0;

    if (menuSectionCount === 0) {
      setVisibleSectionCount(0);
      return;
    }

    if (progressiveSectionsInitializedForSlugRef.current === normalizedSlug) {
      setVisibleSectionCount((prev) => Math.max(prev, menuSectionCount));
      return;
    }

    progressiveSectionsInitializedForSlugRef.current = normalizedSlug;
    setVisibleSectionCount(1);

    if (menuSectionCount <= 1) return;

    const intervalId = window.setInterval(() => {
      setVisibleSectionCount((prev) => {
        if (prev >= menuSectionCount) {
          window.clearInterval(intervalId);
          return prev;
        }
        return Math.min(menuSectionCount, prev + 2);
      });
    }, 120);

    return () => window.clearInterval(intervalId);
  }, [restaurant?.menuSections, normalizedSlug]);

  const hasActiveSearchQuery = Boolean(searchQuery.trim());
  const hasAnyMenuSections =
    Array.isArray(restaurant?.menuSections) && restaurant.menuSections.length > 0;
  const hasAnyMenuItems = useMemo(() => {
    if (!hasAnyMenuSections) return false;

    return restaurant.menuSections.some((section) => {
      if (Array.isArray(section?.items) && section.items.length > 0) return true;
      if (!Array.isArray(section?.subsections)) return false;
      return section.subsections.some(
        (subsection) => Array.isArray(subsection?.items) && subsection.items.length > 0,
      );
    });
  }, [hasAnyMenuSections, restaurant?.menuSections]);
  const renderedSections = useMemo(() => {
    if (hasActiveSearchQuery) return filteredSections;
    return filteredSections.slice(0, Math.max(1, visibleSectionCount));
  }, [filteredSections, hasActiveSearchQuery, visibleSectionCount]);

  useEffect(() => {
    if (hasActiveSearchQuery) return;
    if (autoExpandedFirstSectionForSlugRef.current === normalizedSlug) return;
    if (!Array.isArray(renderedSections) || renderedSections.length === 0) return;

    autoExpandedFirstSectionForSlugRef.current = normalizedSlug;
    setExpandedSections(new Set([renderedSections[0].originalIndex]));
  }, [renderedSections, hasActiveSearchQuery, normalizedSlug]);

  const hasRenderableMenuSections = renderedSections.length > 0;



  // Highlight offers/texts for the blue offer line

  const highlightOffers = [

    "Upto 50% OFF",

    restaurant?.offerText || "",

    ...(Array.isArray(restaurant?.offers)

      ? restaurant.offers.map((offer) => offer?.title || "")

      : []),

  ];



  // Auto-rotate images every 3 seconds

  useEffect(() => {

    const interval = setInterval(() => {

      setCurrentImageIndex((prev) => {

        const offersLength = Array.isArray(restaurant?.offers)

          ? restaurant.offers.length

          : 1;

        return (prev + 1) % offersLength;

      });

    }, 3000);

    return () => clearInterval(interval);

  }, [restaurant?.offers?.length || 0]);



  // Auto-rotate highlight offer text every 2 seconds

  useEffect(() => {

    const interval = setInterval(() => {

      setHighlightIndex((prev) => (prev + 1) % highlightOffers.length);

    }, 2000);



    return () => clearInterval(interval);

  }, [highlightOffers.length]);



  // Show loading state

  if (loadingRestaurant) {

    return (

      <AnimatedPage>

        <div className="min-h-screen bg-gray-50">
          <div className="max-w-[1100px] mx-auto px-4 sm:px-6 md:px-8 lg:px-10 xl:px-12 pt-6">
            <div className="h-8 w-56 rounded-md bg-gray-200 animate-pulse mb-3" />
            <div className="h-4 w-40 rounded bg-gray-100 animate-pulse" />
          </div>
          <MenuContentSkeleton />
        </div>

      </AnimatedPage>

    );

  }



  // Show error state if restaurant not found or network error

  if (restaurantError && !restaurant) {

    const isNetworkError = restaurantError.includes(

      "Backend server is not connected",

    );

    const isNotFoundError = restaurantError === "Restaurant not found";



    return (

      <AnimatedPage>

        <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">

          <div className="flex flex-col items-center gap-4 text-center">

            <AlertCircle

              className={`h-12 w-12 ${isNetworkError ? "text-orange-500" : "text-red-500"}`}

            />

            <div>

              <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">

                {isNetworkError

                  ? "Connection Error"

                  : isNotFoundError

                    ? "Restaurant not found"

                    : "Error"}

              </h2>

              <p className="text-sm text-gray-600 mb-4 max-w-md">

                {restaurantError}

              </p>

              {isNetworkError && (

                <p className="text-xs text-gray-500 mb-4">

                  Make sure the backend server is running at{" "}

                  {API_BASE_URL.replace("/api", "")}

                </p>

              )}

              <Button onClick={() => navigate(-1)} variant="outline">

                Go Back

              </Button>

            </div>

          </div>

        </div>

      </AnimatedPage>

    );

  }



  // Show error if restaurant is still null

  if (!restaurant) {

    return (

      <AnimatedPage>

        <div className="min-h-screen bg-gray-50 flex items-center justify-center">

          <div className="flex flex-col items-center gap-4">

            <AlertCircle className="h-12 w-12 text-red-500" />

            <span className="text-sm text-gray-600">Restaurant not found</span>

            <Button onClick={() => navigate(-1)} variant="outline">

              Go Back

            </Button>

          </div>

        </div>

      </AnimatedPage>

    );

  }



  const isRestaurantUnavailable = !restaurantAvailability.isAvailable;

  // Show grayscale if either user is out of service OR restaurant is offline/closed as per outlet timings.

  const shouldShowGrayscale = isOutOfService || isRestaurantUnavailable;



  return (

    <AnimatedPage

      id="scrollingelement"

      className={`min-h-screen overflow-x-hidden bg-white dark:bg-[#0a0a0a] flex flex-col transition-all duration-300 ${shouldShowGrayscale ? "grayscale opacity-75" : ""

        }`}

    >

      {isRestaurantUnavailable && (

        <div className="sticky top-0 z-[55] px-4 pt-2">

          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2">

            <p className="text-xs font-semibold text-red-700">

              {restaurantAvailability.reason || "Restaurant is offline. You cannot order right now."}

            </p>

          </div>

        </div>

      )}



      {/* Hero Image Section */}

      <div className="relative w-full h-[220px] sm:h-[280px] md:h-[320px] overflow-hidden">

        <img

          src={restaurant?.image || fallbackImageBySeed(restaurant?.slug || restaurant?.name)}

          alt={restaurant?.name}

          className="w-full h-full object-cover"

        />

        <div className="absolute inset-0 bg-gradient-to-b from-white/70 via-transparent to-black/40" />
        {isRestaurantUnavailable && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 rounded-full bg-gray-900/85 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-white">
            Offline
          </div>
        )}



        {/* Floating Header Controls */}

        <div className="absolute top-4 left-4 right-4 flex items-center justify-between z-30">

          <Button

            variant="ghost"

            size="icon"

            className="rounded-full h-10 w-10 bg-white/90 backdrop-blur-md shadow-md hover:bg-white text-gray-900"

            onClick={() => navigate(-1)}

          >

            <ArrowLeft className="h-5 w-5" />

          </Button>



          <div className="flex items-center gap-2">


            <Button

              variant="ghost"

              size="icon"

              className="rounded-full h-10 w-10 bg-white/90 backdrop-blur-md shadow-md hover:bg-white text-gray-900"

              onClick={() => setShowMenuOptionsSheet(true)}

            >

              <MoreVertical className="h-5 w-5" />

            </Button>

          </div>

        </div>

      </div>



      {/* Floating Info Card */}

      <div className="px-4 -mt-10 relative z-20 max-w-[1100px] mx-auto w-full">

        <div className="bg-white dark:bg-[#1a1a1a] rounded-[24px] shadow-xl p-5 border border-gray-100 dark:border-gray-800">

          <div className="flex justify-between items-start mb-4">

            <div className="flex-1 min-w-0">

              <h1 className="text-2xl font-[900] text-gray-900 dark:text-white flex items-center gap-2 leading-tight">

                {restaurant?.name}

              </h1>

              <p className="text-[13px] text-gray-500 font-medium mt-1 line-clamp-1">

                {restaurant?.cuisine || "North Indian, Fast Food, Chinese"}

              </p>

              <p className="text-[13px] text-gray-400 mt-0.5 break-words whitespace-normal">

                {restaurant?.location || "Indore"}

              </p>

            </div>



            <div className="flex flex-col items-end gap-1">

              <div className="bg-[#15803d] text-white px-2 py-0.5 rounded-lg flex items-center gap-1 text-[14px] font-black shadow-sm">

                <span>{restaurant?.rating}</span>

                <Star className="h-3 w-3 fill-white" strokeWidth={3} />

              </div>

              <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider text-right">

                {(restaurant?.reviews || 0).toLocaleString()}+ ratings

              </span>

            </div>

          </div>



          <div className="flex items-center gap-4 text-sm font-bold border-t border-dashed pt-4 dark:border-gray-800">

            <div className="flex items-center gap-1.5 text-gray-800 dark:text-gray-200">

              <Clock className="h-4 w-4 text-gray-500" />

              <span>{restaurant?.deliveryTime || "25-30 mins"}</span>

            </div>

            <div className="h-1.5 w-1.5 bg-gray-200 dark:bg-gray-700 rounded-full" />

            <div className="text-gray-800 dark:text-gray-200">

              ₹{restaurant?.priceRange && !["₹", "₹₹", "₹₹₹"].includes(restaurant?.priceRange) ? restaurant?.priceRange : (restaurant?.featuredPrice || "200")} for one

            </div>

          </div>

        </div>

      </div>

      {isOrderEditSessionForCurrentRestaurant && (

        <div className="px-4 mt-3 max-w-[1100px] mx-auto w-full">

          <div className="bg-orange-50 border border-orange-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">

            <div>

              <p className="text-xs font-semibold text-orange-700 uppercase tracking-wide">

                Editing order #{orderEditSession?.orderRouteId}

              </p>

              <p className="text-sm font-semibold text-orange-900">

                Add items before timer ends

              </p>

            </div>

            <div className="text-right">

              <p className="text-[11px] font-medium text-orange-700">Time left</p>

              <p className="text-lg font-extrabold text-orange-900 tabular-nums">

                {formatCountdown(editSecondsLeft)}

              </p>

            </div>

          </div>

        </div>

      )}

      {/* Menu Content Section */}

      <div className="max-w-[1100px] mx-auto px-4 sm:px-6 md:px-8 lg:px-10 xl:px-12 py-4 space-y-4">

        {/* Filter/Category Buttons */}

        <div className="sticky top-0 z-40 -mx-4 border-y border-gray-200 bg-white/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-white/85 dark:border-gray-800 dark:bg-[#0a0a0a]/95 dark:supports-[backdrop-filter]:bg-[#0a0a0a]/85">

          <div className="flex items-center justify-between gap-3">

            <div className="overflow-x-auto scrollbar-hide">
              <div className="flex items-center gap-2 w-max">

                <Button

                  variant="outline"

                  size="sm"

                  className={`flex items-center gap-1.5 whitespace-nowrap border-gray-300 bg-white rounded-full ${filters.vegNonVeg === "veg"

                    ? "border-green-500 bg-green-50"

                    : ""

                    }`}

                  onClick={() =>

                    setFilters((prev) => ({

                      ...prev,

                      vegNonVeg: prev.vegNonVeg === "veg" ? null : "veg",

                    }))

                  }

                >

                  <div className="h-3 w-3 rounded-full bg-green-500" />

                  Veg

                  {filters.vegNonVeg === "veg" && (

                    <X className="h-3 w-3 text-gray-600" />

                  )}

                </Button>

                {!vegMode && (

                  <Button

                    variant="outline"

                    size="sm"

                    className={`flex items-center gap-1.5 whitespace-nowrap border-gray-300 bg-white rounded-full ${filters.vegNonVeg === "non-veg"

                      ? "border-amber-700 bg-amber-50"

                      : ""

                      }`}

                    onClick={() =>

                      setFilters((prev) => ({

                        ...prev,

                        vegNonVeg: prev.vegNonVeg === "non-veg" ? null : "non-veg",

                      }))

                    }

                  >

                    <div className="h-3 w-3 rounded-full bg-amber-700" />

                    Non-veg

                    {filters.vegNonVeg === "non-veg" && (

                      <X className="h-3 w-3 text-gray-600" />

                    )}

                  </Button>

                )}
              </div>
            </div>

          </div>

        </div>

      </div>



      {/* Menu Items Section */}

      {loadingDeferredContent &&
        !hasAnyMenuItems && (
          <MenuContentSkeleton />
        )}

      {!loadingDeferredContent && (!hasAnyMenuItems || !hasRenderableMenuSections) && (
        <div className="max-w-[1100px] mx-auto px-4 sm:px-6 md:px-8 lg:px-10 xl:px-12 py-8">
          <div className="rounded-2xl border border-gray-200 bg-white p-6 text-center dark:border-gray-800 dark:bg-[#111827]">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {hasAnyMenuItems ? "No matching items" : "No items available"}
            </h3>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
              {hasAnyMenuItems
                ? "Try changing filters or search to see available menu items."
                : "This restaurant has not added menu items yet."}
            </p>
          </div>
        </div>
      )}

      {hasAnyMenuSections && hasAnyMenuItems && hasRenderableMenuSections && (

        <div className="max-w-[1100px] mx-auto px-4 sm:px-6 md:px-8 lg:px-10 xl:px-12 py-6 sm:py-8 md:py-10 lg:py-12 space-y-6 md:space-y-8 lg:space-y-10">

          {renderedSections.map(

            ({ section, originalIndex }, sectionIndex) => {

              const isRecommendedSection =

                section?.isPersonalizedRecommended === true;

              const hasSearchQuery = Boolean(searchQuery.trim());

              // Handle section name - check for valid non-empty string

              let sectionTitle = "Unnamed Section";

              if (isRecommendedSection) {

                sectionTitle = "Recommended for you";

              } else if (

                section?.name &&

                typeof section.name === "string" &&

                section.name.trim()

              ) {

                sectionTitle = section.name.trim();

              } else if (

                section?.title &&

                typeof section.title === "string" &&

                section.title.trim()

              ) {

                sectionTitle = section.title.trim();

              }

              const sectionId = `menu-section-${originalIndex}`;



              const isExpanded = expandedSections.has(originalIndex);
              const directItemCount = Array.isArray(section?.items) ? section.items.length : 0;
              const subsectionCount = Array.isArray(section?.subsections) ? section.subsections.length : 0;
              const subsectionItemCount = subsectionCount
                ? section.subsections.reduce(
                    (total, subsection) =>
                      total + (Array.isArray(subsection?.items) ? subsection.items.length : 0),
                    0,
                  )
                : 0;
              const totalItemCount = directItemCount + subsectionItemCount;
              const sectionMeta = [
                totalItemCount > 0 ? `${totalItemCount} item${totalItemCount === 1 ? "" : "s"}` : null,
                subsectionCount > 0
                  ? `${subsectionCount} ${subsectionCount === 1 ? "group" : "groups"}`
                  : null,
              ].filter(Boolean);
              const shouldShowSectionItems = isExpanded || hasSearchQuery;

              const filteredDirectItems = shouldShowSectionItems
                ? sortMenuItems(filterMenuItems(section?.items || []))
                : [];
              const directItemsVisibleCount =
                visibleDirectItemsBySection[originalIndex] || MENU_ITEMS_RENDER_BATCH;
              const visibleDirectItems = hasSearchQuery
                ? filteredDirectItems
                : filteredDirectItems.slice(0, directItemsVisibleCount);
              const hasMoreDirectItems =
                !hasSearchQuery && filteredDirectItems.length > visibleDirectItems.length;



              return (

                <div
                  key={sectionIndex}
                  id={sectionId}
                  className={`scroll-mt-20 rounded-[28px] border transition-all duration-200 ${
                    isExpanded
                      ? "space-y-4 border-orange-200 bg-white p-4 shadow-[0_18px_50px_rgba(15,23,42,0.08)] sm:p-5"
                      : "border-slate-200/90 bg-gradient-to-br from-white via-orange-50/50 to-slate-50 p-3 shadow-[0_8px_24px_rgba(15,23,42,0.05)] sm:p-4"
                  }`}
                >

                  {/* Section Header */}

                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleExpandedSection(originalIndex)}
                    className="flex w-full items-start justify-between gap-3 rounded-2xl text-left"
                  >
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {isRecommendedSection && (
                          <span className="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-orange-700">
                            Picks for you
                          </span>
                        )}
                        {sectionMeta.map((meta) => (
                          <span
                            key={`${sectionId}-${meta}`}
                            className="inline-flex items-center rounded-full bg-white/90 px-2.5 py-1 text-xs font-medium text-slate-600 ring-1 ring-slate-200"
                          >
                            {meta}
                          </span>
                        ))}
                      </div>

                      <div className="space-y-1">
                        <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                          {sectionTitle}
                        </h2>
                        {section.subtitle && (
                          <p className="text-sm text-slate-500 dark:text-slate-400">
                            {section.subtitle}
                          </p>
                        )}
                        {!isExpanded && !hasSearchQuery && totalItemCount > 0 && (
                          <p className="text-sm text-slate-500 dark:text-slate-400">
                            Tap to view this category
                          </p>
                        )}
                      </div>
                    </div>

                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-600 shadow-sm transition-transform duration-200">
                      <ChevronDown
                        className={`h-5 w-5 transition-transform duration-200 ${
                          isExpanded ? "rotate-0" : "-rotate-90"
                        }`}
                      />
                    </span>
                  </button>



                  {/* Direct Items */}

                  {isExpanded &&

                    isRecommendedSection &&

                    section.items &&

                    section.items.length === 0 && (

                      <div className="text-center py-8">

                        <p className="text-gray-500 dark:text-gray-400 text-sm md:text-base">

                          No dish recommended

                        </p>

                      </div>

                    )}

                  {shouldShowSectionItems && filteredDirectItems.length > 0 && (

                    <div className="grid grid-cols-1 md:grid-cols-3 md:gap-6 md:py-2">

                      {visibleDirectItems.map((item) => {

                        const quantity = quantities[item.id || item._id] || 0;

                        // Determine veg/non-veg based on foodType

                        const isVeg = getItemDietType(item) === "veg";
                        const isItemOutOfStock = item?.isAvailable === false;
                        const isItemDisabled = shouldShowGrayscale || isItemOutOfStock;



                        // Debug: Log preparationTime for troubleshooting

                        if (item.preparationTime) {


                        }



                        return (

                          <div

                            key={item.id}

                            className={`flex gap-4 p-4 relative cursor-pointer border-b border-gray-100 last:border-none md:last:border md:border md:border-gray-200 dark:md:border-gray-800 md:rounded-2xl ${isItemOutOfStock ? "opacity-70" : ""}`}

                            onClick={() => handleItemClick(item)}

                          >

                            {/* Left Side - Details */}

                            <div className="flex-1 min-w-0">

                              {/* Veg Icon & Spicy Indicator */}

                              <div className="flex items-center gap-2 mb-1">

                                {isVeg ? (

                                  <div className="w-4 h-4 border-2 border-green-600 flex items-center justify-center rounded-sm flex-shrink-0">

                                    <div className="w-2 h-2 bg-green-600 rounded-full"></div>

                                  </div>

                                ) : (

                                  <div className="w-4 h-4 border-2 border-orange-600 flex items-center justify-center rounded-sm flex-shrink-0">

                                    <div className="w-2 h-2 bg-orange-600 rounded-full"></div>

                                  </div>

                                )}

                                {item.isSpicy && (

                                  <span className="text-red-500">🌶️</span>

                                )}

                              </div>



                              <h3 className="font-bold text-gray-800 dark:text-white text-lg leading-tight">

                                {item.name}

                              </h3>
                              {isItemOutOfStock && (
                                <p className="mt-1 text-xs font-bold uppercase tracking-wide text-rose-600 dark:text-rose-300">
                                  Out of stock
                                </p>
                              )}



                              {/* Highly Reordered Progress Bar - Show if customisable */}

                              {item.customisable && (

                                <div className="flex items-center gap-2 mt-1">

                                  <div className="h-1.5 w-16 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">

                                    <div className="h-full bg-green-600 w-3/4"></div>

                                  </div>

                                  <span className="text-xs text-gray-500 dark:text-gray-400 font-medium">

                                    Highly reordered

                                  </span>

                                </div>

                              )}



                              <div className="flex items-center gap-3 mt-1">

                                <p className="font-semibold text-gray-900 dark:text-white">

                                  ₹{Math.round(item.price)}

                                </p>

                                {/* Preparation Time - Show if available */}

                                {item.preparationTime &&

                                  String(item.preparationTime).trim() && (

                                    <div className="flex items-center gap-1.5 text-xs font-medium text-gray-600 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded-full">

                                      <Clock

                                        size={12}

                                        className="text-gray-500"

                                      />

                                      <span>

                                        {String(

                                          item.preparationTime,

                                        ).trim()}

                                      </span>

                                    </div>

                                  )}

                              </div>



                              {/* Description - Show if available */}

                              {item.description && (

                                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">

                                  {item.description}

                                </p>

                              )}



                              {/* Action Buttons - Bookmark and Share */}

                              <div className="flex gap-4 mt-3">

                                <button

                                  type="button"

                                  onClick={(e) => {

                                    e.preventDefault();

                                    e.stopPropagation();

                                    handleBookmarkClick(item);

                                  }}

                                  className={`p-1.5 border rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors ${isDishFavorite(

                                    item.id,

                                    restaurant?.restaurantId ||

                                    restaurant?._id ||

                                    restaurant?.id,

                                  )

                                    ? "border-red-500 text-red-500 bg-red-50 dark:bg-red-900/20"

                                    : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-400"

                                    }`}

                                >

                                  <Bookmark

                                    size={18}

                                    className={

                                      isDishFavorite(

                                        item.id,

                                        restaurant?.restaurantId ||

                                        restaurant?._id ||

                                        restaurant?.id,

                                      )

                                        ? "fill-red-500"

                                        : ""

                                    }

                                  />

                                </button>

                                <button

                                  onClick={(e) => {

                                    e.preventDefault();

                                    e.stopPropagation();

                                    handleShareClick(item);

                                  }}

                                  className="p-1.5 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"

                                >

                                  <Share2 size={18} />

                                </button>

                              </div>

                            </div>



                            {/* Right Side - Image and Add Button */}

                            <div className="relative w-32 h-32 flex-shrink-0">

                              {(() => {

                                const itemImages = getItemImages(item);

                                if (itemImages.length > 1) {

                                  return (

                                    <div className="grid grid-cols-2 gap-1 w-full h-full rounded-2xl overflow-hidden shadow-sm bg-white">

                                      {itemImages.slice(0, 2).map((img, idx) => (

                                        <img

                                          key={`${item.id || item._id || item.name}-img-${idx}`}

                                          src={img}

                                          alt={`${item.name} ${idx + 1}`}
                                          loading="lazy"
                                          decoding="async"

                                          className="w-full h-full object-cover"

                                        />

                                      ))}

                                    </div>

                                  );

                                }



                                if (itemImages.length === 1) {

                                  return (

                                    <img

                                      src={itemImages[0]}

                                      alt={item.name}
                                      loading="lazy"
                                      decoding="async"

                                      className="w-full h-full object-cover rounded-2xl shadow-sm"

                                    />

                                  );

                                }



                                return (

                                  <div className="w-full h-full bg-gray-200 dark:bg-gray-700 rounded-2xl flex items-center justify-center">

                                    <span className="text-xs text-gray-400">

                                      No image

                                    </span>

                                  </div>

                                );

                              })()}

                              {quantity > 0 ? (

                                <motion.div

                                  initial={{ opacity: 0, scale: 0.8 }}

                                  animate={{ opacity: 1, scale: 1 }}

                                  className={`absolute -bottom-2 left-1/2 -translate-x-1/2 bg-white border font-bold px-4 py-1.5 rounded-lg shadow-md flex items-center gap-1 ${isItemDisabled

                                    ? "border-gray-300 text-gray-400 cursor-not-allowed opacity-50"

                                    : "border-green-600 text-green-600 hover:bg-green-50"

                                    }`}

                                >

                                  <button

                                    onClick={(e) => {

                                      e.stopPropagation();

                                      if (!isItemDisabled) {

                                        updateItemQuantity(

                                          item,

                                          Math.max(0, quantity - 1),

                                          e,

                                        );

                                      }

                                    }}

                                    disabled={isItemDisabled}

                                    className={

                                      isItemDisabled

                                        ? "text-gray-400 cursor-not-allowed"

                                        : "text-green-600 hover:text-green-700"

                                    }

                                  >

                                    <Minus size={14} />

                                  </button>

                                  <span

                                    className={`mx-2 text-sm ${isItemDisabled ? "text-gray-400" : ""}`}

                                  >

                                    {quantity}

                                  </span>

                                  <button

                                    onClick={(e) => {

                                      e.stopPropagation();

                                      if (!isItemDisabled) {

                                        updateItemQuantity(

                                          item,

                                          quantity + 1,

                                          e,

                                        );

                                      }

                                    }}

                                    disabled={isItemDisabled}

                                    className={

                                      isItemDisabled

                                        ? "text-gray-400 cursor-not-allowed"

                                        : "text-green-600 hover:text-green-700"

                                    }

                                  >

                                    <Plus

                                      size={14}

                                      className="stroke-[3px]"

                                    />

                                  </button>

                                </motion.div>

                              ) : (

                                <motion.button

                                  layoutId={`add-button-${item.id}`}

                                  initial={{ opacity: 0, scale: 0.9 }}

                                  animate={{ opacity: 1, scale: 1 }}

                                  transition={{

                                    duration: 0.3,

                                    type: "spring",

                                    damping: 20,

                                    stiffness: 300,

                                  }}

                                  onClick={(e) => {

                                    e.stopPropagation();

                                    if (!isItemDisabled) {

                                      updateItemQuantity(item, 1, e);

                                    }

                                  }}

                                  disabled={isItemDisabled}

                                  className={`absolute -bottom-2 left-1/2 -translate-x-1/2 bg-white border font-bold px-6 py-1.5 rounded-lg shadow-md flex items-center gap-1 transition-colors ${isItemDisabled

                                    ? "border-gray-300 text-gray-400 cursor-not-allowed opacity-50"

                                    : "border-green-600 text-green-600 hover:bg-green-50"

                                    }`}

                                >

                                  ADD{" "}

                                  <Plus

                                    size={14}

                                    className="stroke-[3px]"

                                  />

                                </motion.button>

                              )}

                            </div>

                          </div>

                        );

                      })}

                      {hasMoreDirectItems && (
                        <div className="md:col-span-3 flex justify-center pt-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="rounded-full"
                            onClick={() =>
                              setVisibleDirectItemsBySection((prev) => ({
                                ...prev,
                                [originalIndex]:
                                  (prev[originalIndex] || MENU_ITEMS_RENDER_BATCH) +
                                  MENU_ITEMS_RENDER_BATCH,
                              }))
                            }
                          >
                            Show more items
                          </Button>
                        </div>
                      )}

                    </div>

                  )}



                  {/* Subsections */}

                  {shouldShowSectionItems &&

                    section.subsections &&

                    section.subsections.length > 0 && (

                      <div className="space-y-4">

                        {section.subsections

                          .filter((subsection) => {

                            // Filter subsections to only show those with items under ₹250

                            if (!showOnlyUnder250) return true;

                            if (

                              !subsection.items ||

                              subsection.items.length === 0

                            )

                              return false;

                            return subsection.items.some((item) => {
                              const finalPrice = getFinalPrice(item);

                              return finalPrice <= 250;

                            });

                          })

                          .map((subsection, subIndex) => {

                            const subsectionKey = `${originalIndex}-${subIndex}`;

                            const isSubsectionExpanded =

                              expandedSections.has(subsectionKey);

                            const filteredSubsectionItems = sortMenuItems(

                              filterMenuItems(subsection?.items || []),

                            );
                            const subsectionVisibleCount =
                              visibleSubsectionItemsBySection[subsectionKey] ||
                              MENU_ITEMS_RENDER_BATCH;
                            const visibleSubsectionItems = hasSearchQuery
                              ? filteredSubsectionItems
                              : filteredSubsectionItems.slice(0, subsectionVisibleCount);
                            const hasMoreSubsectionItems =
                              !hasSearchQuery &&
                              filteredSubsectionItems.length > visibleSubsectionItems.length;

                            const shouldShowSubsectionItems =

                              isSubsectionExpanded || hasSearchQuery;



                            if (filteredSubsectionItems.length === 0) {

                              return null;

                            }



                            return (

                              <div key={subIndex} className="space-y-4">

                                {/* Subsection Header */}

                                <div className="flex items-center justify-between">

                                  <h3 className="text-base font-semibold text-gray-900 dark:text-white">

                                    {subsection?.name ||

                                      subsection?.title ||

                                      "Subsection"}

                                  </h3>

                                  <button

                                    onClick={(e) => {

                                      e.stopPropagation();

                                      setExpandedSections((prev) => {

                                        const newSet = new Set(prev);

                                        if (newSet.has(subsectionKey)) {

                                          newSet.delete(subsectionKey);

                                        } else {

                                          newSet.add(subsectionKey);

                                        }

                                        return newSet;

                                      });

                                    }}

                                    className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded transition-colors"

                                  >

                                    <ChevronDown

                                      className={`h-4 w-4 text-gray-500 dark:text-gray-400 transition-transform duration-200 ${isSubsectionExpanded

                                        ? ""

                                        : "-rotate-90"

                                        }`}

                                    />

                                  </button>

                                </div>



                                {/* Subsection Items */}

                                {shouldShowSubsectionItems &&

                                  filteredSubsectionItems.length > 0 && (

                                    <div className="space-y-0">

                                      {visibleSubsectionItems.map((item) => {

                                        const quantity =

                                          quantities[item.id || item._id] || 0;

                                        // Determine veg/non-veg based on foodType

                                        const isVeg =

                                          getItemDietType(item) === "veg";
                                        const isItemOutOfStock =
                                          item?.isAvailable === false;
                                        const isItemDisabled =
                                          shouldShowGrayscale || isItemOutOfStock;



                                        // Debug: Log preparationTime for troubleshooting

                                        if (item.preparationTime) {


                                        }



                                        return (

                                          <div

                                            key={item.id}

                                            className={`flex gap-4 p-4 border-b border-gray-100 last:border-none relative cursor-pointer ${isItemOutOfStock ? "opacity-70" : ""}`}

                                            onClick={() =>

                                              handleItemClick(item)

                                            }

                                          >

                                            {/* Left Side - Details */}

                                            <div className="flex-1 min-w-0">

                                              {/* Veg Icon & Spicy Indicator */}

                                              <div className="flex items-center gap-2 mb-1">

                                                {isVeg ? (

                                                  <div className="w-4 h-4 border-2 border-green-600 flex items-center justify-center rounded-sm flex-shrink-0">

                                                    <div className="w-2 h-2 bg-green-600 rounded-full"></div>

                                                  </div>

                                                ) : (

                                                  <div className="w-4 h-4 border-2 border-orange-600 flex items-center justify-center rounded-sm flex-shrink-0">

                                                    <div className="w-2 h-2 bg-orange-600 rounded-full"></div>

                                                  </div>

                                                )}

                                                {item.isSpicy && (

                                                  <span className="text-red-500">

                                                    🌶️

                                                  </span>

                                                )}

                                              </div>



                                              <h3 className="font-bold text-gray-800 dark:text-white text-lg leading-tight">

                                                {item.name}

                                              </h3>
                                              {isItemOutOfStock && (
                                                <p className="mt-1 text-xs font-bold uppercase tracking-wide text-rose-600 dark:text-rose-300">
                                                  Out of stock
                                                </p>
                                              )}



                                              {/* Highly Reordered Progress Bar - Show if customisable */}

                                              {item.customisable && (

                                                <div className="flex items-center gap-2 mt-1">

                                                  <div className="h-1.5 w-16 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">

                                                    <div className="h-full bg-green-600 w-3/4"></div>

                                                  </div>

                                                  <span className="text-xs text-gray-500 dark:text-gray-400 font-medium">

                                                    Highly reordered

                                                  </span>

                                                </div>

                                              )}



                                              <div className="flex items-center gap-3 mt-1">

                                                <p className="font-semibold text-gray-900 dark:text-white">

                                                  ₹{Math.round(item.price)}

                                                </p>

                                                {/* Preparation Time - Show if available */}

                                                {item.preparationTime &&

                                                  String(

                                                    item.preparationTime,

                                                  ).trim() && (

                                                    <div className="flex items-center gap-1.5 text-xs font-medium text-gray-600 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded-full">

                                                      <Clock

                                                        size={12}

                                                        className="text-gray-500"

                                                      />

                                                      <span>

                                                        {String(

                                                          item.preparationTime,

                                                        ).trim()}

                                                      </span>

                                                    </div>

                                                  )}

                                              </div>



                                              {/* Description - Show if available */}

                                              {item.description && (

                                                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">

                                                  {item.description}

                                                </p>

                                              )}



                                              {/* Action Buttons - Bookmark and Share */}

                                              <div className="flex gap-4 mt-3">

                                                <button

                                                  type="button"

                                                  onClick={(e) => {

                                                    e.preventDefault();

                                                    e.stopPropagation();

                                                    handleBookmarkClick(item);

                                                  }}

                                                  className={`p-1.5 border rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors ${isDishFavorite(

                                                    item.id,

                                                    restaurant?.restaurantId ||

                                                    restaurant?._id ||

                                                    restaurant?.id,

                                                  )

                                                    ? "border-red-500 text-red-500 bg-red-50 dark:bg-red-900/20"

                                                    : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-400"

                                                    }`}

                                                >

                                                  <Bookmark

                                                    size={18}

                                                    className={

                                                      isDishFavorite(

                                                        item.id,

                                                        restaurant?.restaurantId ||

                                                        restaurant?._id ||

                                                        restaurant?.id,

                                                      )

                                                        ? "fill-red-500"

                                                        : ""

                                                    }

                                                  />

                                                </button>

                                                <button

                                                  onClick={(e) => {

                                                    e.preventDefault();

                                                    e.stopPropagation();

                                                    handleShareClick(item);

                                                  }}

                                                  className="p-1.5 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"

                                                >

                                                  <Share2 size={18} />

                                                </button>

                                              </div>

                                            </div>



                                            {/* Right Side - Image and Add Button */}

                                            <div className="relative w-32 h-32 flex-shrink-0">

                                              {(() => {

                                                const itemImages = getItemImages(item);

                                                if (itemImages.length > 1) {

                                                  return (

                                                    <div className="grid grid-cols-2 gap-1 w-full h-full rounded-2xl overflow-hidden shadow-sm bg-white">

                                                      {itemImages.slice(0, 2).map((img, idx) => (

                                                        <img

                                                          key={`${item.id || item._id || item.name}-sheet-img-${idx}`}

                                                          src={img}

                                                          alt={`${item.name} ${idx + 1}`}
                                                          loading="lazy"
                                                          decoding="async"

                                                          className="w-full h-full object-cover"

                                                        />

                                                      ))}

                                                    </div>

                                                  );

                                                }



                                                if (itemImages.length === 1) {

                                                  return (

                                                    <img

                                                      src={itemImages[0]}

                                                      alt={item.name}
                                                      loading="lazy"
                                                      decoding="async"

                                                      className="w-full h-full object-cover rounded-2xl shadow-sm"

                                                    />

                                                  );

                                                }



                                                return (

                                                  <div className="w-full h-full bg-gray-200 dark:bg-gray-700 rounded-2xl flex items-center justify-center">

                                                    <span className="text-xs text-gray-400">

                                                      No image

                                                    </span>

                                                  </div>

                                                );

                                              })()}

                                              {quantity > 0 ? (

                                                <motion.div

                                                  initial={{

                                                    opacity: 0,

                                                    scale: 0.8,

                                                  }}

                                                  animate={{

                                                    opacity: 1,

                                                    scale: 1,

                                                  }}

                                                  className={`absolute -bottom-2 left-1/2 -translate-x-1/2 bg-white border font-bold px-4 py-1.5 rounded-lg shadow-md flex items-center gap-1 ${isItemDisabled

                                                    ? "border-gray-300 text-gray-400 cursor-not-allowed opacity-50"

                                                    : "border-green-600 text-green-600 hover:bg-green-50"

                                                    }`}

                                                >

                                                  <button

                                                    onClick={(e) => {

                                                      e.stopPropagation();

                                                      if (!isItemDisabled) {

                                                        updateItemQuantity(

                                                          item,

                                                          Math.max(

                                                            0,

                                                            quantity - 1,

                                                          ),

                                                          e,

                                                        );

                                                      }

                                                    }}

                                                    disabled={isItemDisabled}

                                                    className={

                                                      isItemDisabled

                                                        ? "text-gray-400 cursor-not-allowed"

                                                        : "text-green-600 hover:text-green-700"

                                                    }

                                                  >

                                                    <Minus size={14} />

                                                  </button>

                                                  <span

                                                    className={`mx-2 text-sm ${isItemDisabled ? "text-gray-400" : ""}`}

                                                  >

                                                    {quantity}

                                                  </span>

                                                  <button

                                                    onClick={(e) => {

                                                      e.stopPropagation();

                                                      if (!isItemDisabled) {

                                                        updateItemQuantity(

                                                          item,

                                                          quantity + 1,

                                                          e,

                                                        );

                                                      }

                                                    }}

                                                    disabled={isItemDisabled}

                                                    className={

                                                      isItemDisabled

                                                        ? "text-gray-400 cursor-not-allowed"

                                                        : "text-green-600 hover:text-green-700"

                                                    }

                                                  >

                                                    <Plus

                                                      size={14}

                                                      className="stroke-[3px]"

                                                    />

                                                  </button>

                                                </motion.div>

                                              ) : (

                                                <motion.button

                                                  layoutId={`add-button-sub-${item.id}`}

                                                  initial={{

                                                    opacity: 0,

                                                    scale: 0.9,

                                                  }}

                                                  animate={{

                                                    opacity: 1,

                                                    scale: 1,

                                                  }}

                                                  transition={{

                                                    duration: 0.3,

                                                    type: "spring",

                                                    damping: 20,

                                                    stiffness: 300,

                                                  }}

                                                  onClick={(e) => {

                                                    e.stopPropagation();

                                                    if (!isItemDisabled) {

                                                      updateItemQuantity(

                                                        item,

                                                        1,

                                                        e,

                                                      );

                                                    }

                                                  }}

                                                  disabled={isItemDisabled}

                                                  className={`absolute -bottom-2 left-1/2 -translate-x-1/2 bg-white border font-bold px-6 py-1.5 rounded-lg shadow-md flex items-center gap-1 transition-colors ${isItemDisabled

                                                    ? "border-gray-300 text-gray-400 cursor-not-allowed opacity-50"

                                                    : "border-green-600 text-green-600 hover:bg-green-50"

                                                    }`}

                                                >

                                                  ADD{" "}

                                                  <Plus

                                                    size={14}

                                                    className="stroke-[3px]"

                                                  />

                                                </motion.button>

                                              )}

                                            </div>

                                          </div>

                                        );

                                      })}

                                      {hasMoreSubsectionItems && (
                                        <div className="flex justify-center pt-3">
                                          <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            className="rounded-full"
                                            onClick={() =>
                                              setVisibleSubsectionItemsBySection((prev) => ({
                                                ...prev,
                                                [subsectionKey]:
                                                  (prev[subsectionKey] || MENU_ITEMS_RENDER_BATCH) +
                                                  MENU_ITEMS_RENDER_BATCH,
                                              }))
                                            }
                                          >
                                            Show more items
                                          </Button>
                                        </div>
                                      )}

                                    </div>

                                  )}

                              </div>

                            );

                          })}

                      </div>

                    )}

                </div>

              );

            },

          )}

        </div>

      )}

      {typeof window !== "undefined" &&
        !showFilterSheet &&
        !showMenuSheet &&
        !showMenuOptionsSheet &&
        hasRenderableMenuSections &&
        createPortal(
          <div className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+3.45rem)] right-3 z-[9998] sm:bottom-5 sm:right-5">
            <Button
              className="rounded-full bg-gray-900 px-5 py-3.5 text-white shadow-[0_14px_30px_rgba(15,23,42,0.28)] hover:bg-black"
              size="sm"
              onClick={() => setShowMenuSheet(true)}
            >
              <Utensils className="mr-2 h-4.5 w-4.5" />
              Menu
            </Button>
          </div>,
          document.body,
        )}

      {/* Menu Categories Bottom Sheet - Rendered via Portal */}

      {typeof window !== "undefined" &&

        createPortal(

          <AnimatePresence>

            {showMenuSheet && (

              <>

                {/* Backdrop */}

                <motion.div

                  className="fixed inset-0 bg-black/40 z-[9999]"

                  initial={{ opacity: 0 }}

                  animate={{ opacity: 1 }}

                  exit={{ opacity: 0 }}

                  transition={{ duration: 0.2 }}

                  onClick={() => setShowMenuSheet(false)}

                />



                {/* Menu Sheet */}

                <motion.div

                  className="fixed left-0 right-0 bottom-0 md:left-1/2 md:right-auto md:-translate-x-1/2 md:bottom-auto md:top-1/2 md:-translate-y-1/2 z-[10000] bg-white dark:bg-[#1a1a1a] rounded-t-3xl md:rounded-3xl shadow-2xl max-h-[85vh] md:max-h-[90vh] md:max-w-lg w-full md:w-auto flex flex-col"

                  initial={{ y: "100%" }}

                  animate={{ y: 0 }}

                  exit={{ y: "100%" }}

                  transition={{

                    duration: 0.2,

                    type: "spring",

                    damping: 30,

                    stiffness: 400,

                  }}

                  style={{ willChange: "transform" }}

                >

                  {/* Scrollable Content */}

                  <div className="flex-1 overflow-y-auto px-4 py-6">

                    <div className="space-y-1">

                      {menuCategories.map((category, index) => (

                        <button

                          key={index}

                          className="w-full flex items-center justify-between py-3 px-2 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-colors text-left"

                          onClick={() => {

                            setShowMenuSheet(false);

                            // Scroll to category section

                            setTimeout(() => {

                              const sectionId = `menu-section-${category.sectionIndex}`;

                              const sectionElement =

                                document.getElementById(sectionId);

                              if (sectionElement) {

                                sectionElement.scrollIntoView({

                                  behavior: "smooth",

                                  block: "start",

                                });

                              }

                            }, 300); // Small delay to allow sheet to close

                          }}

                        >

                          <span className="text-base font-medium text-gray-900 dark:text-white">

                            {category.name}

                          </span>

                          <div className="flex items-center gap-2">

                            <span className="text-sm text-gray-500 dark:text-gray-400">

                              {category.count}

                            </span>

                          </div>

                        </button>

                      ))}

                    </div>



                    {/* Large Order Menu Section */}

                    <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-800">

                      <button

                        className="w-full flex items-center justify-between py-3 px-2 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-colors"

                        onClick={() =>

                          setShowLargeOrderMenu(!showLargeOrderMenu)

                        }

                      >

                        <span className="text-base font-semibold text-gray-900 dark:text-white">

                          LARGE ORDER MENU

                        </span>

                        <ChevronDown

                          className={`h-4 w-4 text-gray-500 dark:text-gray-400 transition-transform ${showLargeOrderMenu ? "rotate-180" : ""

                            }`}

                        />

                      </button>

                      {showLargeOrderMenu && (

                        <div className="mt-2 space-y-1 pl-4">

                          {/* Add large order menu items here if needed */}

                          <p className="text-sm text-gray-500 dark:text-gray-400 py-2">

                            Large order options coming soon

                          </p>

                        </div>

                      )}

                    </div>

                  </div>



                  {/* Close Button */}

                  <div className="border-t border-gray-200 dark:border-gray-800 px-4 py-4 bg-white dark:bg-[#1a1a1a]">

                    <Button

                      variant="outline"

                      className="w-full bg-gray-800 hover:bg-gray-900 text-white border-0 flex items-center justify-center gap-2 py-3 rounded-lg"

                      onClick={() => setShowMenuSheet(false)}

                    >

                      <X className="h-5 w-5" />

                      Close

                    </Button>

                  </div>

                </motion.div>

              </>

            )}

          </AnimatePresence>,

          document.body,

        )}



      {/* Filters and Sorting Bottom Sheet - Rendered via Portal */}

      {typeof window !== "undefined" &&

        createPortal(

          <AnimatePresence>

            {showFilterSheet && (

              <>

                {/* Backdrop */}

                <motion.div

                  className="fixed inset-0 bg-black/40 z-[9999]"

                  initial={{ opacity: 0 }}

                  animate={{ opacity: 1 }}

                  exit={{ opacity: 0 }}

                  transition={{ duration: 0.15 }}

                  onClick={() => setShowFilterSheet(false)}

                />



                {/* Bottom Sheet */}

                <motion.div

                  className="fixed left-0 right-0 bottom-0 md:left-1/2 md:right-auto md:-translate-x-1/2 md:bottom-auto md:top-1/2 md:-translate-y-1/2 z-[10000] bg-white dark:bg-[#1a1a1a] rounded-t-3xl md:rounded-3xl shadow-2xl h-[80vh] md:h-auto md:max-h-[90vh] md:max-w-lg w-full md:w-auto flex flex-col"

                  initial={{ y: "100%" }}

                  animate={{ y: 0 }}

                  exit={{ y: "100%" }}

                  transition={{

                    duration: 0.2,

                    type: "spring",

                    damping: 30,

                    stiffness: 400,

                  }}

                  style={{ willChange: "transform" }}

                >

                  {/* Header with X button */}

                  <div className="flex items-center justify-between px-4 pt-3 pb-2 border-b border-gray-200 dark:border-gray-800">

                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">

                      Filters and Sorting

                    </h2>

                    <button

                      onClick={() => setShowFilterSheet(false)}

                      className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors"

                    >

                      <X className="h-5 w-5 text-gray-600 dark:text-gray-400" />

                    </button>

                  </div>



                  {/* Scrollable Content */}

                  <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">

                    {/* Sort by */}

                    <div className="space-y-2">

                      <h3 className="text-sm font-semibold text-gray-900 dark:text-white">

                        Sort by:

                      </h3>

                      <div className="flex flex-col gap-1.5">

                        <button

                          onClick={() =>

                            setFilters((prev) => ({

                              ...prev,

                              sortBy:

                                prev.sortBy === "low-to-high"

                                  ? null

                                  : "low-to-high",

                            }))

                          }

                          className={`text-left px-4 py-2.5 rounded-lg border-2 transition-all ${filters.sortBy === "low-to-high"

                            ? "border-blue-500 dark:border-blue-400 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400"

                            : "border-gray-200 dark:border-gray-700 bg-white dark:bg-[#2a2a2a] text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600"

                            }`}

                        >

                          Price - low to high

                        </button>

                        <button

                          onClick={() =>

                            setFilters((prev) => ({

                              ...prev,

                              sortBy:

                                prev.sortBy === "high-to-low"

                                  ? null

                                  : "high-to-low",

                            }))

                          }

                          className={`text-left px-4 py-2.5 rounded-lg border-2 transition-all ${filters.sortBy === "high-to-low"

                            ? "border-blue-500 dark:border-blue-400 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400"

                            : "border-gray-200 dark:border-gray-700 bg-white dark:bg-[#2a2a2a] text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600"

                            }`}

                        >

                          Price - high to low

                        </button>

                      </div>

                    </div>



                    {/* Veg/Non-veg preference */}

                    <div className="space-y-2">

                      <h3 className="text-sm font-semibold text-gray-900 dark:text-white">

                        Veg/Non-veg preference:

                      </h3>

                      <div className="flex gap-2">

                        <button

                          onClick={() =>

                            setFilters((prev) => ({

                              ...prev,

                              vegNonVeg:

                                prev.vegNonVeg === "veg" ? null : "veg",

                            }))

                          }

                          className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 transition-all flex-1 ${filters.vegNonVeg === "veg"

                            ? "border-green-500 dark:border-green-400 bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400"

                            : "border-gray-200 dark:border-gray-700 bg-white dark:bg-[#2a2a2a] text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600"

                            }`}

                        >

                          <div className="h-4 w-4 rounded-full bg-green-500 dark:bg-green-400" />

                          <span className="font-medium">Veg</span>

                        </button>

                        {!vegMode && (

                          <button

                            onClick={() =>

                              setFilters((prev) => ({

                                ...prev,

                                vegNonVeg:

                                  prev.vegNonVeg === "non-veg" ? null : "non-veg",

                              }))

                            }

                            className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 transition-all flex-1 ${filters.vegNonVeg === "non-veg"

                              ? "border-amber-700 dark:border-amber-600 bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400"

                              : "border-gray-200 dark:border-gray-700 bg-white dark:bg-[#2a2a2a] text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600"

                              }`}

                          >

                            <div className="h-4 w-4 rounded-full bg-amber-700 dark:bg-amber-600" />

                            <span className="font-medium">Non-veg</span>

                          </button>

                        )}

                      </div>

                    </div>



                    {/* Top picks */}

                    <div className="space-y-2">

                      <h3 className="text-sm font-semibold text-gray-900 dark:text-white">

                        Top picks:

                      </h3>

                      <button

                        onClick={() =>

                          setFilters((prev) => ({

                            ...prev,

                            highlyReordered: !prev.highlyReordered,

                          }))

                        }

                        className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 transition-all w-full ${filters.highlyReordered

                          ? "border-green-500 dark:border-green-400 bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400"

                          : "border-gray-200 dark:border-gray-700 bg-white dark:bg-[#2a2a2a] text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600"

                          }`}

                      >

                        <RotateCcw className="h-4 w-4" />

                        <span className="font-medium">Highly reordered</span>

                      </button>

                    </div>



                    {/* Dietary preference */}

                    <div className="space-y-2">

                      <h3 className="text-sm font-semibold text-gray-900 dark:text-white">

                        Dietary preference:

                      </h3>

                      <button

                        onClick={() =>

                          setFilters((prev) => ({

                            ...prev,

                            spicy: !prev.spicy,

                          }))

                        }

                        className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 transition-all w-full ${filters.spicy

                          ? "border-red-500 dark:border-red-400 bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400"

                          : "border-gray-200 dark:border-gray-700 bg-white dark:bg-[#2a2a2a] text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600"

                          }`}

                      >

                        <Flame className="h-4 w-4" />

                        <span className="font-medium">Spicy</span>

                      </button>

                    </div>

                  </div>



                  {/* Bottom Action Bar */}

                  <div className="border-t border-gray-200 dark:border-gray-800 px-4 py-3 flex items-center justify-between bg-white dark:bg-[#1a1a1a]">

                    <button

                      onClick={() => {

                        setFilters({

                          sortBy: null,

                          vegNonVeg: null,

                          highlyReordered: false,

                          spicy: false,

                        });

                      }}

                      className="text-red-600 dark:text-red-400 font-medium text-sm hover:text-red-700 dark:hover:text-red-500"

                    >

                      Clear All

                    </button>

                    <Button

                      className="bg-gray-300 dark:bg-gray-700 hover:bg-gray-400 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 px-6 py-2.5 rounded-lg font-medium"

                      onClick={() => setShowFilterSheet(false)}

                    >

                      Apply {activeFilterCount > 0 && `(${activeFilterCount})`}

                    </Button>

                  </div>

                </motion.div>

              </>

            )}

          </AnimatePresence>,

          document.body,

        )}



      {/* Location Outlets Bottom Sheet - Rendered via Portal */}

      {typeof window !== "undefined" &&

        createPortal(

          <AnimatePresence>

            {showLocationSheet && (

              <>

                {/* Backdrop */}

                <motion.div

                  className="fixed inset-0 bg-black/40 z-[9999]"

                  initial={{ opacity: 0 }}

                  animate={{ opacity: 1 }}

                  exit={{ opacity: 0 }}

                  transition={{ duration: 0.2 }}

                  onClick={() => setShowLocationSheet(false)}

                />



                {/* Bottom Sheet */}

                <motion.div

                  className="fixed left-0 right-0 bottom-0 md:left-1/2 md:right-auto md:-translate-x-1/2 md:bottom-auto md:top-1/2 md:-translate-y-1/2 z-[10000] bg-white dark:bg-[#1a1a1a] rounded-t-3xl md:rounded-3xl shadow-2xl h-[75vh] md:h-auto md:max-h-[90vh] md:max-w-xl w-full md:w-auto flex flex-col"

                  initial={{ y: "100%" }}

                  animate={{ y: 0 }}

                  exit={{ y: "100%" }}

                  transition={{

                    duration: 0.2,

                    type: "spring",

                    damping: 30,

                    stiffness: 400,

                  }}

                  style={{ willChange: "transform" }}

                >

                  {/* Header */}

                  <div className="px-4 pt-4 pb-3 border-b border-gray-200 dark:border-gray-800">

                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-1.5">

                      All delivery outlets for

                    </p>

                    <div className="flex items-center gap-2">

                      <div className="w-8 h-8 bg-red-600 dark:bg-red-500 rounded-lg flex items-center justify-center">

                        <span className="text-white font-bold text-base">

                          {(restaurant.name || "R").charAt(0).toUpperCase()}

                        </span>

                      </div>

                      <h2 className="text-lg font-bold text-gray-900 dark:text-white">

                        {restaurant?.name || "Unknown Restaurant"}

                      </h2>

                    </div>

                  </div>



                  {/* Outlets List */}

                  <div className="flex-1 overflow-y-auto px-4 py-3">

                    {restaurant?.outlets &&

                      Array.isArray(restaurant.outlets) &&

                      restaurant.outlets.length > 0 ? (

                      <div className="space-y-2">

                        {restaurant.outlets.map((outlet) => (

                          <div

                            key={outlet?.id || Math.random()}

                            className="p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#2a2a2a]"

                          >

                            {outlet?.isNearest && (

                              <div className="flex items-center gap-1.5 mb-2 px-2 py-1 bg-green-50 dark:bg-green-900/30 rounded-md">

                                <Zap className="h-3.5 w-3.5 text-green-600 dark:text-green-400 fill-green-600 dark:fill-green-400" />

                                <span className="text-xs font-semibold text-green-700 dark:text-green-400">

                                  Nearest available outlet

                                </span>

                              </div>

                            )}

                            <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-2">

                              {outlet?.location || "Location"}

                            </h3>

                            <div className="flex items-center justify-between gap-4">

                              <div className="flex items-center gap-3 text-xs text-gray-600 dark:text-gray-400">

                                <div className="flex items-center gap-1">

                                  <Clock className="h-3.5 w-3.5" />

                                  <span>

                                    {outlet?.deliveryTime || "25-30 mins"}

                                  </span>

                                </div>

                                <div className="flex items-center gap-1">

                                  <MapPin className="h-3.5 w-3.5" />

                                  <span>{outlet?.distance || "1.2 km"}</span>

                                </div>

                              </div>

                              <div className="flex flex-col items-end gap-0.5">

                                <div className="flex items-center gap-1">

                                  <Star className="h-3.5 w-3.5 text-green-600 dark:text-green-400 fill-green-600 dark:fill-green-400" />

                                  <span className="text-xs font-medium text-gray-900 dark:text-white">

                                    {outlet?.rating ?? 4.5}

                                  </span>

                                </div>

                                <span className="text-xs text-gray-500 dark:text-gray-400">

                                  By{" "}

                                  {(outlet?.reviews || 0) >= 1000

                                    ? `${((outlet.reviews || 0) / 1000).toFixed(1)}K+`

                                    : `${outlet?.reviews || 0}+`}

                                </span>

                              </div>

                            </div>

                          </div>

                        ))}

                      </div>

                    ) : (

                      <div className="text-center py-8 text-gray-500 dark:text-gray-400">

                        No outlets available

                      </div>

                    )}

                  </div>



                  {/* Footer */}

                  {restaurant?.outlets &&

                    Array.isArray(restaurant.outlets) &&

                    restaurant.outlets.length > 5 && (

                      <div className="border-t border-gray-200 dark:border-gray-800 px-4 py-3 bg-white dark:bg-[#1a1a1a]">

                        <button className="flex items-center justify-center gap-2 text-red-600 dark:text-red-400 font-medium text-sm w-full">

                          <span>

                            See all {restaurant.outlets.length} outlets

                          </span>

                          <ChevronDown className="h-4 w-4" />

                        </button>

                      </div>

                    )}

                </motion.div>

              </>

            )}

          </AnimatePresence>,

          document.body,

        )}



      {/* Manage Collections Modal */}

      {typeof window !== "undefined" &&

        createPortal(

          <AnimatePresence>

            {showManageCollections && (

              <>

                {/* Backdrop */}

                <motion.div

                  className="fixed inset-0 bg-black/40 z-[9999]"

                  initial={{ opacity: 0 }}

                  animate={{ opacity: 1 }}

                  exit={{ opacity: 0 }}

                  transition={{ duration: 0.2 }}

                  onClick={() => setShowManageCollections(false)}

                />



                {/* Manage Collections Bottom Sheet */}

                <motion.div

                  className="fixed left-0 right-0 bottom-0 md:left-1/2 md:right-auto md:-translate-x-1/2 md:bottom-auto md:top-1/2 md:-translate-y-1/2 z-[10000] bg-white dark:bg-[#1a1a1a] rounded-t-3xl md:rounded-3xl shadow-2xl md:max-w-lg w-full md:w-auto"

                  initial={{ y: "100%" }}

                  animate={{ y: 0 }}

                  exit={{ y: "100%" }}

                  transition={{

                    duration: 0.2,

                    type: "spring",

                    damping: 30,

                    stiffness: 400,

                  }}

                >

                  {/* Header */}

                  <div className="flex items-center justify-between px-4 pt-6 pb-4 border-b border-gray-200 dark:border-gray-800">

                    <h2 className="text-lg font-bold text-gray-900 dark:text-white">

                      Manage Collections

                    </h2>

                    <button

                      onClick={() => setShowManageCollections(false)}

                      className="h-8 w-8 rounded-full bg-gray-700 dark:bg-gray-600 flex items-center justify-center hover:bg-gray-800 dark:hover:bg-gray-700 transition-colors"

                    >

                      <X className="h-4 w-4 text-white" />

                    </button>

                  </div>



                  {/* Collections List */}

                  <div className="px-4 py-4 space-y-2">

                    {/* Bookmarks Collection */}

                    <button

                      className="w-full flex items-start gap-3 p-3 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-colors"

                      onClick={(e) => {

                        e.stopPropagation();

                        // Don't close modal on click, let checkbox handle it

                      }}

                    >

                      <div className="h-12 w-12 rounded-lg bg-pink-100 dark:bg-pink-900/30 flex items-center justify-center flex-shrink-0">

                        <Bookmark className="h-6 w-6 text-red-500 dark:text-red-400 fill-red-500 dark:fill-red-400" />

                      </div>

                      <div className="flex-1 text-left">

                        <div className="flex items-center justify-between">

                          <span className="text-base font-medium text-gray-900 dark:text-white">

                            Bookmarks

                          </span>

                          {selectedItem && (

                            <Checkbox

                              checked={isDishFavorite(

                                selectedItem.id,

                                restaurant?.restaurantId ||

                                restaurant?._id ||

                                restaurant?.id,

                              )}

                              onCheckedChange={(checked) => {

                                if (!checked && selectedItem) {

                                  const restaurantId =

                                    restaurant?.restaurantId ||

                                    restaurant?._id ||

                                    restaurant?.id;

                                  removeDishFavorite(

                                    selectedItem.id,

                                    restaurantId,

                                  );

                                  setShowManageCollections(false);

                                }

                              }}

                              className="h-5 w-5 rounded border-2 border-red-500 data-[state=checked]:bg-red-500 data-[state=checked]:border-red-500"

                              onClick={(e) => e.stopPropagation()}

                            />

                          )}

                          {!selectedItem && (

                            <div className="h-5 w-5 rounded border-2 border-red-500 bg-red-500 flex items-center justify-center">

                              <Check className="h-3 w-3 text-white" />

                            </div>

                          )}

                        </div>

                        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">

                          {getDishFavorites().length} dishes •{" "}

                          {getFavorites().length} restaurant

                        </p>

                      </div>

                    </button>



                    {/* Create new Collection */}

                    <button

                      className="w-full flex items-start gap-3 p-3 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-colors"

                      onClick={() => setShowManageCollections(false)}

                    >

                      <div className="h-12 w-12 rounded-lg bg-pink-100 dark:bg-pink-900/30 flex items-center justify-center flex-shrink-0">

                        <Plus className="h-6 w-6 text-red-500 dark:text-red-400" />

                      </div>

                      <div className="flex-1 text-left">

                        <span className="text-base font-medium text-gray-900 dark:text-white">

                          Create new Collection

                        </span>

                      </div>

                    </button>

                  </div>



                  {/* Done Button */}

                  <div className="border-t border-gray-200 dark:border-gray-800 px-4 py-4">

                    <Button

                      className="w-full bg-gray-300 dark:bg-gray-700 hover:bg-gray-400 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 py-3 rounded-lg font-medium"

                      onClick={() => {

                        setShowManageCollections(false);

                      }}

                    >

                      Done

                    </Button>

                  </div>

                </motion.div>

              </>

            )}

          </AnimatePresence>,

          document.body,

        )}



      {/* Item Detail Modal */}

      {typeof window !== "undefined" &&

        createPortal(

          <AnimatePresence>

            {showItemDetail && selectedItem && (

              <>

                {/* Backdrop */}

                <motion.div

                  className="fixed inset-0 bg-black/40 z-[9999]"

                  initial={{ opacity: 0 }}

                  animate={{ opacity: 1 }}

                  exit={{ opacity: 0 }}

                  transition={{ duration: 0.2 }}

                  onClick={() => setShowItemDetail(false)}

                />



                {/* Item Detail Bottom Sheet */}

                <motion.div

                  className="fixed left-0 right-0 bottom-0 md:left-1/2 md:right-auto md:-translate-x-1/2 md:bottom-auto md:top-1/2 md:-translate-y-1/2 z-[10000] bg-white dark:bg-[#1a1a1a] rounded-t-3xl md:rounded-3xl shadow-2xl max-h-[90vh] md:max-w-2xl lg:max-w-3xl w-full md:w-auto flex flex-col"

                  initial={{ y: "100%" }}

                  animate={{ y: 0 }}

                  exit={{ y: "100%" }}

                  transition={{

                    duration: 0.15,

                    type: "spring",

                    damping: 30,

                    stiffness: 400,

                  }}

                  onClick={(e) => e.stopPropagation()}

                >

                  {/* Close Button - Top Center Above Popup with 4px gap */}

                  <div className="absolute -top-[44px] left-1/2 -translate-x-1/2 z-[10001]">

                    <motion.button

                      onClick={() => setShowItemDetail(false)}

                      className="h-10 w-10 rounded-full bg-gray-800 flex items-center justify-center hover:bg-gray-900 transition-colors shadow-lg"

                      initial={{ opacity: 0, y: -10 }}

                      animate={{ opacity: 1, y: 0 }}

                      exit={{ opacity: 0, y: -10 }}

                      transition={{ duration: 0.2 }}

                    >

                      <X className="h-5 w-5 text-white" />

                    </motion.button>

                  </div>



                  {/* Image Section */}

                  <div className="relative w-full h-64 overflow-hidden rounded-t-3xl">

                    {(() => {

                      const selectedImages = getItemImages(selectedItem);

                      if (selectedImages.length > 1) {

                        return (

                          <div className="grid grid-cols-2 gap-1 w-full h-full bg-white">

                            {selectedImages.slice(0, 2).map((img, idx) => (

                              <img

                                key={`${selectedItem.id || selectedItem._id || selectedItem.name}-modal-img-${idx}`}

                                src={img}

                                alt={`${selectedItem.name} ${idx + 1}`}

                                className="w-full h-full object-cover"

                              />

                            ))}

                          </div>

                        );

                      }



                      if (selectedImages.length === 1) {

                        return (

                          <img

                            src={selectedImages[0]}

                            alt={selectedItem.name}

                            className="w-full h-full object-cover"

                          />

                        );

                      }



                      return (

                        <div className="w-full h-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center">

                          <span className="text-sm text-gray-400">

                            No image available

                          </span>

                        </div>

                      );

                    })()}

                    {/* Bookmark and Share Icons Overlay */}

                    <div className="absolute bottom-4 right-4 flex items-center gap-3">

                      <button

                        onClick={(e) => {

                          e.stopPropagation();

                          handleBookmarkClick(selectedItem);

                        }}

                        className={`h-10 w-10 rounded-full border flex items-center justify-center transition-all duration-300 ${isDishFavorite(

                          selectedItem.id,

                          restaurant?.restaurantId ||

                          restaurant?._id ||

                          restaurant?.id,

                        )

                          ? "border-red-500 dark:border-red-400 bg-red-50 dark:bg-red-900/30 text-red-500 dark:text-red-400"

                          : "border-white dark:border-gray-800 bg-white/90 dark:bg-[#1a1a1a]/90 text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-[#2a2a2a]"

                          }`}

                      >

                        <Bookmark

                          className={`h-5 w-5 transition-all duration-300 ${isDishFavorite(

                            selectedItem.id,

                            restaurant?.restaurantId ||

                            restaurant?._id ||

                            restaurant?.id,

                          )

                            ? "fill-red-500 dark:fill-red-400"

                            : ""

                            }`}

                        />

                      </button>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleShareClick(selectedItem);
                        }}
                        className="h-10 w-10 rounded-full border border-white dark:border-gray-800 bg-white/90 dark:bg-[#1a1a1a]/90 text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-[#2a2a2a] flex items-center justify-center transition-colors"
                      >
                        <Share2 className="h-5 w-5" />
                      </button>

                    </div>

                  </div>



                  {/* Content Section */}

                  <div className="flex-1 overflow-y-auto px-4 py-4">

                    {/* Item Name and Indicator */}

                    <div className="flex items-start justify-between mb-3">

                      <div className="flex items-center gap-2 flex-1">

                        {getItemDietType(selectedItem) === "veg" ? (

                          <div className="w-5 h-5 border-2 border-green-600 flex items-center justify-center rounded-sm flex-shrink-0">

                            <div className="w-2.5 h-2.5 bg-green-600 rounded-full"></div>

                          </div>

                        ) : (

                          <div className="w-5 h-5 border-2 border-orange-600 flex items-center justify-center rounded-sm flex-shrink-0">

                            <div className="w-2.5 h-2.5 bg-orange-600 rounded-full"></div>

                          </div>

                        )}

                        <h2 className="text-xl font-bold text-gray-900 dark:text-white">

                          {selectedItem.name}

                        </h2>

                      </div>

                      {/* Bookmark and Share Icons (Desktop) */}

                      <div className="hidden md:flex items-center gap-2">

                        <button

                          onClick={(e) => {

                            e.stopPropagation();

                            handleBookmarkClick(selectedItem);

                          }}

                          className={`h-8 w-8 rounded-full border flex items-center justify-center transition-all duration-300 ${isDishFavorite(

                            selectedItem.id,

                            restaurant?.restaurantId ||

                            restaurant?._id ||

                            restaurant?.id,

                          )

                            ? "border-red-500 dark:border-red-400 bg-red-50 dark:bg-red-900/30 text-red-500 dark:text-red-400"

                            : "border-gray-300 dark:border-gray-700 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"

                            }`}

                        >

                          <Bookmark

                            className={`h-4 w-4 transition-all duration-300 ${isDishFavorite(

                              selectedItem.id,

                              restaurant?.restaurantId ||

                              restaurant?._id ||

                              restaurant?.id,

                            )

                              ? "fill-red-500 dark:fill-red-400"

                              : ""

                              }`}

                          />

                        </button>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleShareClick(selectedItem);
                          }}
                          className="h-8 w-8 rounded-full border border-gray-300 dark:border-gray-700 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 flex items-center justify-center transition-colors"
                        >
                          <Share2 className="h-4 w-4" />
                        </button>

                      </div>

                    </div>



                    {/* Description */}

                    <p className="text-sm text-gray-600 dark:text-gray-400 mb-4 leading-relaxed">

                      {selectedItem.description}

                    </p>
                    {selectedItem.isAvailable === false && (
                      <p className="mb-4 text-sm font-bold uppercase tracking-wide text-rose-600 dark:text-rose-300">
                        Out of stock
                      </p>
                    )}



                    {/* Highly Reordered Progress Bar */}

                    {selectedItem.customisable && (

                      <div className="flex items-center gap-2 mb-4">

                        <div className="flex-1 h-0.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">

                          <div

                            className="h-full bg-green-500 dark:bg-green-400 rounded-full"

                            style={{ width: "50%" }}

                          />

                        </div>

                        <span className="text-xs text-gray-600 dark:text-gray-400 font-medium whitespace-nowrap">

                          highly reordered

                        </span>

                      </div>

                    )}



                    {/* Not Eligible for Coupons */}

                    {selectedItem.notEligibleForCoupons && (

                      <p className="text-xs text-gray-500 dark:text-gray-400 font-medium mb-4">

                        NOT ELIGIBLE FOR COUPONS

                      </p>

                    )}

                  </div>



                  {/* Bottom Action Bar */}

                  <div className="border-t border-gray-200 dark:border-gray-800 px-4 py-4 bg-white dark:bg-[#1a1a1a]">

                    <div className="flex items-center gap-4">

                      {/* Quantity Selector */}

                      <div

                        className={`flex items-center gap-3 border-2 rounded-lg px-3 h-[44px] bg-white dark:bg-[#2a2a2a] ${shouldShowGrayscale || selectedItem.isAvailable === false

                          ? "border-gray-300 dark:border-gray-700 opacity-50"

                          : "border-gray-300 dark:border-gray-700"

                          }`}

                      >

                        <button

                          onClick={(e) => {

                            if (!(shouldShowGrayscale || selectedItem.isAvailable === false)) {

                              updateItemQuantity(

                                selectedItem,

                                Math.max(

                                  0,

                                  (quantities[selectedItem.id || selectedItem._id] || 0) - 1,

                                ),

                                e,

                              );

                            }

                          }}

                          disabled={

                            (quantities[selectedItem.id || selectedItem._id] || 0) === 0 ||

                            shouldShowGrayscale || selectedItem.isAvailable === false

                          }

                          className={`${shouldShowGrayscale || selectedItem.isAvailable === false

                            ? "text-gray-300 dark:text-gray-600 cursor-not-allowed"

                            : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white disabled:text-gray-300 dark:disabled:text-gray-600 disabled:cursor-not-allowed"

                            }`}

                        >

                          <Minus className="h-5 w-5" />

                        </button>

                        <span

                          className={`text-lg font-semibold min-w-[2rem] text-center ${shouldShowGrayscale || selectedItem.isAvailable === false

                            ? "text-gray-400 dark:text-gray-600"

                            : "text-gray-900 dark:text-white"

                            }`}

                        >

                          {quantities[selectedItem.id || selectedItem._id] || 0}

                        </span>

                        <button

                          onClick={(e) => {

                            if (!(shouldShowGrayscale || selectedItem.isAvailable === false)) {

                              updateItemQuantity(

                                selectedItem,

                                (quantities[selectedItem.id || selectedItem._id] || 0) + 1,

                                e,

                              );

                            }

                          }}

                          disabled={shouldShowGrayscale || selectedItem.isAvailable === false}

                          className={

                            shouldShowGrayscale || selectedItem.isAvailable === false

                              ? "text-gray-300 dark:text-gray-600 cursor-not-allowed"

                              : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"

                          }

                        >

                          <Plus className="h-5 w-5" />

                        </button>

                      </div>



                      {/* Add Item Button */}

                      <Button

                        className={`flex-1 h-[44px] rounded-lg font-semibold flex items-center justify-center gap-2 ${shouldShowGrayscale || selectedItem.isAvailable === false

                          ? "bg-gray-300 dark:bg-gray-700 text-gray-500 dark:text-gray-600 cursor-not-allowed opacity-50"

                          : "bg-red-500 hover:bg-red-600 text-white"

                          }`}

                        onClick={(e) => {

                          if (!(shouldShowGrayscale || selectedItem.isAvailable === false)) {

                            updateItemQuantity(

                              selectedItem,

                              (quantities[selectedItem.id || selectedItem._id] || 0) + 1,

                              e,

                            );

                            setShowItemDetail(false);

                          }

                        }}

                        disabled={shouldShowGrayscale || selectedItem.isAvailable === false}

                      >

                        <span>Add item</span>

                        <div className="flex items-center gap-1">

                          {selectedItem.originalPrice &&

                            selectedItem.originalPrice > selectedItem.price && (

                              <span className="text-sm line-through text-red-200">

                                ₹{Math.round(selectedItem.originalPrice)}

                              </span>

                            )}

                          <span className="text-base font-bold">

                            ₹{Math.round(selectedItem.price)}

                          </span>

                        </div>

                      </Button>

                    </div>

                  </div>

                </motion.div>

              </>

            )}

          </AnimatePresence>,

          document.body,

        )}



      {/* Schedule Delivery Time Modal */}

      {typeof window !== "undefined" &&

        createPortal(

          <AnimatePresence>

            {showScheduleSheet && (

              <>

                {/* Backdrop */}

                <motion.div

                  className="fixed inset-0 bg-black/40 z-[9999]"

                  initial={{ opacity: 0 }}

                  animate={{ opacity: 1 }}

                  exit={{ opacity: 0 }}

                  transition={{ duration: 0.2 }}

                  onClick={() => setShowScheduleSheet(false)}

                />



                {/* Schedule Bottom Sheet */}

                <motion.div

                  className="fixed left-0 right-0 bottom-0 md:left-1/2 md:right-auto md:-translate-x-1/2 md:bottom-auto md:top-1/2 md:-translate-y-1/2 z-[10000] bg-white dark:bg-[#1a1a1a] rounded-t-3xl md:rounded-3xl shadow-2xl max-h-[60vh] md:max-h-[90vh] md:max-w-lg w-full md:w-auto flex flex-col"

                  initial={{ y: "100%" }}

                  animate={{ y: 0 }}

                  exit={{ y: "100%" }}

                  transition={{

                    duration: 0.15,

                    type: "spring",

                    damping: 30,

                    stiffness: 400,

                  }}

                  onClick={(e) => e.stopPropagation()}

                >

                  {/* Close Button - Centered Overlapping */}

                  <div className="absolute -top-5 left-1/2 -translate-x-1/2 z-10">

                    <button

                      onClick={() => setShowScheduleSheet(false)}

                      className="h-10 w-10 rounded-full bg-gray-800 flex items-center justify-center hover:bg-gray-900 transition-colors shadow-lg"

                    >

                      <X className="h-5 w-5 text-white" />

                    </button>

                  </div>



                  {/* Scrollable Content */}

                  <div className="flex-1 overflow-y-auto px-4 pt-10 pb-4">

                    {/* Title */}

                    <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-4 text-center">

                      Select your delivery time

                    </h2>



                    {/* Date Selection */}

                    <div className="flex items-center gap-3 mb-4 overflow-x-auto pb-2 scrollbar-hide">

                      {(() => {

                        const today = new Date();

                        const tomorrow = new Date(today);

                        tomorrow.setDate(tomorrow.getDate() + 1);

                        const dayAfter = new Date(today);

                        dayAfter.setDate(dayAfter.getDate() + 2);



                        const dates = [

                          { date: today, label: "Today" },

                          { date: tomorrow, label: "Tomorrow" },

                          {

                            date: dayAfter,

                            label: dayAfter.toLocaleDateString("en-US", {

                              weekday: "short",

                            }),

                          },

                        ];



                        return dates.map((item, index) => {

                          const dateStr = item.date.toISOString().split("T")[0];

                          const day = String(item.date.getDate()).padStart(

                            2,

                            "0",

                          );

                          const month = item.date.toLocaleDateString("en-US", {

                            month: "short",

                          });

                          const isSelected = selectedDate === dateStr;



                          return (

                            <button

                              key={index}

                              onClick={() => setSelectedDate(dateStr)}

                              className="flex flex-col items-center gap-0.5 flex-shrink-0 pb-1"

                            >

                              <span

                                className={`text-sm font-medium ${isSelected ? "text-gray-900 dark:text-white" : "text-gray-500 dark:text-gray-400"}`}

                              >

                                {day} {month} {item.label}

                              </span>

                              {isSelected && (

                                <div className="h-0.5 w-full bg-red-500 mt-0.5" />

                              )}

                            </button>

                          );

                        });

                      })()}

                    </div>



                    {/* Time Slot Selection */}

                    <div className="space-y-2 mb-4">

                      {[

                        "6:30 - 7 PM",

                        "7 - 7:30 PM",

                        "7:30 - 8 PM",

                        "8 - 8:30 PM",

                      ].map((slot, index) => {

                        const isSelected = selectedTimeSlot === slot;

                        return (

                          <button

                            key={index}

                            onClick={() => setSelectedTimeSlot(slot)}

                            className={`w-full text-left px-4 py-2.5 rounded-lg transition-all ${isSelected

                              ? "bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600"

                              : "bg-white dark:bg-[#2a2a2a] text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 border border-transparent"

                              }`}

                          >

                            <span className="text-sm font-medium">{slot}</span>

                          </button>

                        );

                      })}

                    </div>

                  </div>



                  {/* Confirm Button - Fixed at bottom */}

                  <div className="px-4 pb-4 pt-2 border-t border-gray-100">

                    <Button

                      className="w-full bg-red-500 hover:bg-red-600 text-white py-3 rounded-lg font-semibold"

                      onClick={() => {

                        setShowScheduleSheet(false);

                        // Handle schedule confirmation

                      }}

                    >

                      Confirm

                    </Button>

                  </div>

                </motion.div>

              </>

            )}

          </AnimatePresence>,

          document.body,

        )}



      {/* Offers Bottom Sheet - Rendered via Portal */}

      {typeof window !== "undefined" &&

        createPortal(

          <AnimatePresence>

            {showOffersSheet && (

              <>

                {/* Backdrop */}

                <motion.div

                  className="fixed inset-0 bg-black/40 z-[9999]"

                  initial={{ opacity: 0 }}

                  animate={{ opacity: 1 }}

                  exit={{ opacity: 0 }}

                  transition={{ duration: 0.15 }}

                  onClick={() => setShowOffersSheet(false)}

                />



                {/* Offers Bottom Sheet */}

                <motion.div

                  className="fixed left-0 right-0 bottom-0 md:left-1/2 md:right-auto md:-translate-x-1/2 md:bottom-auto md:top-1/2 md:-translate-y-1/2 z-[10000] bg-white dark:bg-[#1a1a1a] rounded-t-3xl md:rounded-3xl shadow-2xl max-h-[85vh] md:max-h-[90vh] md:max-w-lg w-full md:w-auto flex flex-col"

                  initial={{ y: "100%" }}

                  animate={{ y: 0 }}

                  exit={{ y: "100%" }}

                  transition={{

                    duration: 0.2,

                    type: "spring",

                    damping: 30,

                    stiffness: 400,

                  }}

                  style={{ willChange: "transform" }}

                >

                  {/* Header */}

                  <div className="px-4 pt-6 pb-4 border-b border-gray-200 dark:border-gray-800">

                    <h2 className="text-lg font-bold text-gray-900 dark:text-white">

                      Offers at {restaurant?.name || "Unknown Restaurant"}

                    </h2>

                  </div>



                  {/* Scrollable Content */}

                  <div className="flex-1 overflow-y-auto px-4 py-4">

                    {/* Gold Exclusive Offer Section */}

                    {restaurant?.restaurantOffers?.goldOffer && (

                      <div className="mb-6">

                        <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-3">

                          {restaurant.restaurantOffers.goldOffer?.title ||

                            "Gold exclusive offer"}

                        </h3>

                        <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 flex items-start justify-between gap-4">

                          <div className="flex items-start gap-3 flex-1">

                            <Lock className="h-5 w-5 text-yellow-600 dark:text-yellow-500 flex-shrink-0 mt-0.5" />

                            <div className="flex-1">

                              <p className="text-sm font-medium text-gray-900 dark:text-white mb-1">

                                {restaurant.restaurantOffers.goldOffer

                                  ?.description || "Free delivery above ₹99"}

                              </p>

                              <p className="text-xs text-gray-500 dark:text-gray-400">

                                {restaurant.restaurantOffers.goldOffer

                                  ?.unlockText || "join Gold to unlock"}

                              </p>

                            </div>

                          </div>

                          <Button

                            className="bg-red-500 hover:bg-red-600 text-white text-sm px-4 py-2 rounded-lg whitespace-nowrap"

                            onClick={() => {

                              // Handle add gold

                            }}

                          >

                            {restaurant.restaurantOffers.goldOffer

                              ?.buttonText || "Add Gold - ₹1"}

                          </Button>

                        </div>

                      </div>

                    )}



                    {/* Restaurant Coupons Section */}

                    {restaurant?.restaurantOffers?.coupons &&

                      Array.isArray(restaurant.restaurantOffers.coupons) &&

                      restaurant.restaurantOffers.coupons.length > 0 && (

                        <div>

                          <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-3">

                            Restaurant coupons

                          </h3>

                          <div className="space-y-3">

                            {restaurant.restaurantOffers.coupons.map(

                              (coupon) => {

                                const isExpanded = expandedCoupons.has(

                                  coupon.id,

                                );

                                return (

                                  <div

                                    key={coupon.id}

                                    className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden"

                                  >

                                    <button

                                      className="w-full flex items-center gap-3 p-4 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"

                                      onClick={() => {

                                        setExpandedCoupons((prev) => {

                                          const newSet = new Set(prev);

                                          if (newSet.has(coupon.id)) {

                                            newSet.delete(coupon.id);

                                          } else {

                                            newSet.add(coupon.id);

                                          }

                                          return newSet;

                                        });

                                      }}

                                    >

                                      <Percent className="h-5 w-5 text-blue-600 dark:text-blue-400 flex-shrink-0" />

                                      <div className="flex-1 text-left">

                                        <p className="text-sm font-medium text-gray-900 dark:text-white mb-1">

                                          {coupon.title}

                                        </p>

                                        <p className="text-xs text-gray-500 dark:text-gray-400">

                                          Use code {coupon.code}

                                        </p>

                                      </div>

                                      <div className="flex items-center gap-2">

                                        <button

                                          className="px-3 py-1 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 text-xs font-medium rounded"

                                          onClick={(e) => {

                                            e.stopPropagation();

                                            // Copy code to clipboard

                                            navigator.clipboard.writeText(

                                              coupon.code,

                                            );

                                          }}

                                        >

                                          {coupon.code}

                                        </button>

                                        <ChevronDown

                                          className={`h-4 w-4 text-gray-500 dark:text-gray-400 transition-transform ${isExpanded ? "rotate-180" : ""

                                            }`}

                                        />

                                      </div>

                                    </button>

                                    {isExpanded && (

                                      <div className="px-4 pb-4 pt-2 border-t border-gray-100 dark:border-gray-800">

                                        <p className="text-xs text-gray-600 dark:text-gray-400">

                                          Terms and conditions apply

                                        </p>

                                      </div>

                                    )}

                                  </div>

                                );

                              },

                            )}

                          </div>

                        </div>

                      )}

                  </div>



                  {/* Close Button */}

                  <div className="border-t border-gray-200 dark:border-gray-800 px-4 py-4 bg-white dark:bg-[#1a1a1a]">

                    <Button

                      variant="outline"

                      className="w-full bg-gray-800 dark:bg-gray-700 hover:bg-gray-900 dark:hover:bg-gray-600 text-white border-0 flex items-center justify-center gap-2 py-3 rounded-lg"

                      onClick={() => setShowOffersSheet(false)}

                    >

                      <X className="h-5 w-5" />

                      Close

                    </Button>

                  </div>

                </motion.div>

              </>

            )}

          </AnimatePresence>,

          document.body,

        )}



      {/* Menu Options Bottom Sheet - Rendered via Portal */}

      {typeof window !== "undefined" &&

        createPortal(

          <AnimatePresence>

            {showMenuOptionsSheet && (

              <>

                {/* Backdrop */}

                <motion.div

                  className="fixed inset-0 bg-black/40 z-[9999]"

                  initial={{ opacity: 0 }}

                  animate={{ opacity: 1 }}

                  exit={{ opacity: 0 }}

                  transition={{ duration: 0.15 }}

                  onClick={() => setShowMenuOptionsSheet(false)}

                />



                {/* Menu Options Bottom Sheet */}

                <motion.div

                  className="fixed left-0 right-0 bottom-0 md:left-1/2 md:right-auto md:-translate-x-1/2 md:bottom-auto md:top-1/2 md:-translate-y-1/2 z-[10000] bg-white dark:bg-[#1a1a1a] rounded-t-3xl md:rounded-3xl shadow-2xl max-h-[70vh] md:max-h-[90vh] md:max-w-lg w-full md:w-auto flex flex-col"

                  initial={{ y: "100%" }}

                  animate={{ y: 0 }}

                  exit={{ y: "100%" }}

                  transition={{

                    duration: 0.2,

                    type: "spring",

                    damping: 30,

                    stiffness: 400,

                  }}

                  style={{ willChange: "transform" }}

                  onClick={(e) => e.stopPropagation()}

                >

                  {/* Header */}

                  <div className="px-4 pt-6 pb-4 border-b border-gray-200 dark:border-gray-800">

                    <h2 className="text-lg font-bold text-gray-900 dark:text-white">

                      {restaurant?.name || "Unknown Restaurant"}

                    </h2>

                  </div>



                  {/* Scrollable Content */}

                  <div className="flex-1 overflow-y-auto px-4 py-4">

                    {/* Menu Options List */}

                    <div className="space-y-1">

                      {/* Add to Collection */}

                      <button

                        className="w-full flex items-center gap-4 px-2 py-3 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-colors text-left"

                        onClick={handleAddToCollection}

                      >

                        <Bookmark
                          className={`h-5 w-5 ${isFavorite(restaurant?.slug || slug || "")
                            ? "text-red-500 fill-red-500"
                            : "text-gray-700 dark:text-gray-300"
                            }`}
                        />

                        <span className="text-base text-gray-900 dark:text-white">

                          {isFavorite(restaurant?.slug || slug || "")

                            ? "Remove from Collection"

                            : "Add to Collection"}

                        </span>

                      </button>



                      {/* Share this restaurant */}

                      <button

                        className="w-full flex items-center gap-4 px-2 py-3 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-colors text-left"

                        onClick={handleShareRestaurant}

                      >

                        <Share2 className="h-5 w-5 text-gray-700 dark:text-gray-300" />

                        <span className="text-base text-gray-900 dark:text-white">

                          Share this restaurant

                        </span>

                      </button>

                    </div>



                    {/* Disclaimer Text */}

                    <div className="mt-6 px-2">

                      <p className="text-xs text-gray-500 leading-relaxed">

                        Menu items, prices, photos and descriptions are set

                        directly by the restaurant. In case you see any

                        incorrect information, please report it to us.

                      </p>

                    </div>

                  </div>



                  {/* Bottom Handle */}

                  <div className="px-4 pb-2 pt-2 flex justify-center">

                    <div className="h-1 w-12 bg-gray-300 rounded-full" />

                  </div>

                </motion.div>

              </>

            )}

          </AnimatePresence>,

          document.body,

        )}



      {/* Add to Cart Animation Component */}

      {!isRestaurantUnavailable && (

        <AddToCartAnimation

          bottomOffset={24}

          pillClassName="scale-105"

          linkTo="/cart"

          hideOnPages={true}

          hideWhenGroceryCart={true}

        />

      )}

      <ItemOptionsSheet
        item={optionsItem}
        addons={scopedAddonsFor(optionsItem)}
        onClose={() => setOptionsItem(null)}
        onConfirm={(choice) => addConfiguredItemToCart(optionsItem, choice)}
      />

    </AnimatedPage>

  );

}



