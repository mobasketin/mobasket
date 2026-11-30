const WEEK_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const BUSINESS_TIME_ZONE = import.meta.env.VITE_BUSINESS_TIME_ZONE || "Asia/Kolkata";

const getBusinessNowParts = (at = new Date()) => {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(at);
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);

  return { weekday, hour, minute };
};

export const parseTimeToMinutes = (timeText) => {
  if (!timeText || typeof timeText !== "string") return null;
  const normalized = timeText.trim().toUpperCase();
  const match = normalized.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/);
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3] || null;

  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (minutes < 0 || minutes > 59) return null;

  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === "PM" && hours !== 12) hours += 12;
    if (meridiem === "AM" && hours === 12) hours = 0;
  } else if (hours < 0 || hours > 23) {
    return null;
  }

  return hours * 60 + minutes;
};

const isTimeWithinWindow = (currentMinutes, openingMinutes, closingMinutes) => {
  if (
    !Number.isFinite(currentMinutes) ||
    !Number.isFinite(openingMinutes) ||
    !Number.isFinite(closingMinutes)
  ) {
    return false;
  }

  if (closingMinutes === openingMinutes) return true;
  if (closingMinutes > openingMinutes) {
    return currentMinutes >= openingMinutes && currentMinutes <= closingMinutes;
  }
  return currentMinutes >= openingMinutes || currentMinutes <= closingMinutes;
};

const parseSlotTimeToMinutes = (timeValue, periodValue) => {
  if (!timeValue || typeof timeValue !== "string") return null;
  const normalizedTime = timeValue.trim();
  const normalizedPeriod = String(periodValue || "").trim().toUpperCase();
  if (!normalizedPeriod || (normalizedPeriod !== "AM" && normalizedPeriod !== "PM")) return null;
  return parseTimeToMinutes(`${normalizedTime} ${normalizedPeriod}`);
};

const normalizeOutletTimings = (outletTimings) => {
  if (Array.isArray(outletTimings)) return outletTimings;
  if (Array.isArray(outletTimings?.timings)) return outletTimings.timings;
  return [];
};

export const evaluateStoreAvailability = ({
  store,
  outletTimings = null,
  at = new Date(),
  label = "Restaurant",
} = {}) => {
  if (!store || typeof store !== "object") {
    return { isAvailable: false, reason: `${label} details are unavailable.` };
  }

  if (store.isActive === false) {
    return { isAvailable: false, reason: `${label} is inactive right now.` };
  }

  if (store.isAcceptingOrders === false) {
    return { isAvailable: false, reason: `${label} is offline and not accepting orders.` };
  }

  const zonedNow = getBusinessNowParts(at);
  const currentDayName =
    zonedNow.weekday && WEEK_DAYS.includes(zonedNow.weekday)
      ? zonedNow.weekday
      : WEEK_DAYS[at.getDay()];
  const currentMinutes =
    Number.isFinite(zonedNow.hour) && Number.isFinite(zonedNow.minute)
      ? zonedNow.hour * 60 + zonedNow.minute
      : at.getHours() * 60 + at.getMinutes();

  const timings = normalizeOutletTimings(outletTimings);
  const dayTiming = timings.find(
    (entry) => String(entry?.day || "").toLowerCase() === currentDayName.toLowerCase(),
  );

  if (dayTiming) {
    if (dayTiming.isOpen === false) {
      return { isAvailable: false, reason: `${label} is closed today.` };
    }

    const slots = Array.isArray(dayTiming?.slots) ? dayTiming.slots : [];
    if (slots.length > 0) {
      const hasActiveSlot = slots.some((slot) => {
        const startMinutes = parseSlotTimeToMinutes(slot?.start, slot?.startPeriod);
        const endMinutes = parseSlotTimeToMinutes(slot?.end, slot?.endPeriod);
        return isTimeWithinWindow(currentMinutes, startMinutes, endMinutes);
      });
      if (!hasActiveSlot) {
        return { isAvailable: false, reason: `${label} is currently closed.` };
      }
      return { isAvailable: true, reason: "" };
    }

    const openingMinutes = parseTimeToMinutes(dayTiming.openingTime);
    const closingMinutes = parseTimeToMinutes(dayTiming.closingTime);
    if (
      Number.isFinite(openingMinutes) &&
      Number.isFinite(closingMinutes) &&
      !isTimeWithinWindow(currentMinutes, openingMinutes, closingMinutes)
    ) {
      return { isAvailable: false, reason: `${label} is currently closed.` };
    }

    return { isAvailable: true, reason: "" };
  }

  const openDays = Array.isArray(store?.openDays) ? store.openDays : [];
  if (openDays.length > 0) {
    const dayOpen = openDays.some(
      (day) => String(day || "").slice(0, 3).toLowerCase() === currentDayName.slice(0, 3).toLowerCase(),
    );
    if (!dayOpen) {
      return { isAvailable: false, reason: `${label} is closed today.` };
    }
  }

  const openingMinutes = parseTimeToMinutes(store?.deliveryTimings?.openingTime);
  const closingMinutes = parseTimeToMinutes(store?.deliveryTimings?.closingTime);
  if (
    Number.isFinite(openingMinutes) &&
    Number.isFinite(closingMinutes) &&
    !isTimeWithinWindow(currentMinutes, openingMinutes, closingMinutes)
  ) {
    return { isAvailable: false, reason: `${label} is currently closed.` };
  }

  return { isAvailable: true, reason: "" };
};
