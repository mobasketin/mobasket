import { useState, useEffect, useRef } from "react"
import { useNavigate, useLocation } from "react-router-dom"
import { motion, AnimatePresence } from "framer-motion"
import Lenis from "lenis"
import { ArrowLeft, ChevronUp, ChevronDown, Clock, Edit2 } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { MobileTimePicker } from "@mui/x-date-pickers/MobileTimePicker"
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider"
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns"
import { useCompanyName } from "@/lib/hooks/useCompanyName"
import { groceryStoreAPI, restaurantAPI } from "@/lib/api"
import { normalizeOutletTimingsMap, normalizeTimeTo24Hour } from "@/lib/utils/outletTimingsStatus"
import { toast } from "sonner"

const RESTAURANT_STORAGE_KEY = "restaurant_outlet_timings"
const GROCERY_STORAGE_KEY = "grocery_store_outlet_timings"
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

// Helper function to convert "HH:mm" string to Date object
const stringToTime = (timeString) => {
  if (!timeString || !timeString.includes(":")) {
    return new Date(2000, 0, 1, 9, 0) // Default to 9:00 AM
  }
  const [hours, minutes] = timeString.split(":").map(Number)
  // Ensure valid hours (0-23) and minutes (0-59)
  const validHours = Math.max(0, Math.min(23, hours || 9))
  const validMinutes = Math.max(0, Math.min(59, minutes || 0))
  return new Date(2000, 0, 1, validHours, validMinutes)
}

// Helper function to convert Date object to "HH:mm" string
const timeToString = (date) => {
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) {
    return "09:00"
  }
  const hours = date.getHours().toString().padStart(2, "0")
  const minutes = date.getMinutes().toString().padStart(2, "0")
  return `${hours}:${minutes}`
}

// Format time from 24-hour to 12-hour format for display
const formatTime12Hour = (time24) => {
  if (!time24) return "09:00 AM"
  const [hours, minutes] = time24.split(":").map(Number)
  const period = hours >= 12 ? 'PM' : 'AM'
  const hours12 = hours % 12 || 12
  const minutesStr = minutes.toString().padStart(2, '0')
  return `${hours12}:${minutesStr} ${period}`
}

const getDefaultDays = () => ({
  Monday: { isOpen: true, openingTime: "09:00", closingTime: "22:00", slots: [] },
  Tuesday: { isOpen: true, openingTime: "09:00", closingTime: "22:00", slots: [] },
  Wednesday: { isOpen: true, openingTime: "09:00", closingTime: "22:00", slots: [] },
  Thursday: { isOpen: true, openingTime: "09:00", closingTime: "22:00", slots: [] },
  Friday: { isOpen: true, openingTime: "09:00", closingTime: "22:00", slots: [] },
  Saturday: { isOpen: true, openingTime: "09:00", closingTime: "22:00", slots: [] },
  Sunday: { isOpen: true, openingTime: "09:00", closingTime: "22:00", slots: [] },
})

const normalizeTime = (value, fallback) => {
  return normalizeTimeTo24Hour(value, fallback)
}

const mapApiTimingsToDays = (timings) => {
  const next = getDefaultDays()
  const normalized = normalizeOutletTimingsMap(timings)
  if (!normalized) return next

  DAY_NAMES.forEach((day) => {
    if (!normalized[day]) return
    next[day] = {
      isOpen: normalized[day].isOpen !== false,
      openingTime: normalizeTime(normalized[day].openingTime, "09:00"),
      closingTime: normalizeTime(normalized[day].closingTime, "22:00"),
      slots: Array.isArray(normalized[day].slots) ? normalized[day].slots : [],
    }
  })

  return next
}

const mapDaysToApiTimings = (days) =>
  DAY_NAMES.map((day) => ({
    day,
    isOpen: days?.[day]?.isOpen !== false,
    openingTime: normalizeTime(days?.[day]?.openingTime, "09:00"),
    closingTime: normalizeTime(days?.[day]?.closingTime, "22:00"),
    slots: Array.isArray(days?.[day]?.slots) ? days[day].slots : [],
  }))

export default function OutletTimings() {
  const companyName = useCompanyName()
  const navigate = useNavigate()
  const location = useLocation()
  const isStore = location.pathname.startsWith("/store")
  const storageKey = isStore ? GROCERY_STORAGE_KEY : RESTAURANT_STORAGE_KEY
  const baseRoute = isStore ? "/store" : "/restaurant"
  const outletTimingsAPI = isStore ? groceryStoreAPI : restaurantAPI
  const [expandedDay, setExpandedDay] = useState("Monday")
  const saveTimeoutRef = useRef(null)
  const hasMountedRef = useRef(false)
  const hasLocalEditRef = useRef(false)
  const [days, setDays] = useState(() => {
    try {
      const saved = localStorage.getItem(storageKey)
      if (saved) {
        return mapApiTimingsToDays(JSON.parse(saved))
      }
    } catch (error) {
      console.error("Error loading outlet timings:", error)
    }
    return getDefaultDays()
  })

  // Persist day changes locally for other pages and debounce backend sync.
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(days))
      // Dispatch event to notify other components
      window.dispatchEvent(new Event("outletTimingsUpdated"))
    } catch (error) {
      console.error("Error saving outlet timings:", error)
    }

    if (!hasMountedRef.current) {
      hasMountedRef.current = true
      return undefined
    }

    if (hasLocalEditRef.current) {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current)
      }
      saveTimeoutRef.current = setTimeout(async () => {
        try {
          await outletTimingsAPI.upsertOutletTimings({
            outletType: "MoBasket delivery",
            timings: mapDaysToApiTimings(days),
          })
        } catch (error) {
          console.error("Error syncing outlet timings to backend:", error)
          toast.error("Failed to sync outlet timings. Please try again.")
        }
      }, 450)
    }

    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current)
      }
    }
  }, [days, outletTimingsAPI, storageKey])

  // Load outlet timings from backend first so user-side availability uses real saved timings.
  useEffect(() => {
    const loadFromApi = async () => {
      try {
        const response = await outletTimingsAPI.getOutletTimings()
        const apiTimings =
          response?.data?.data?.outletTimings?.timings ||
          response?.data?.outletTimings?.timings ||
          []
        // Avoid overwriting recent local edits with delayed API response.
        if (hasLocalEditRef.current) {
          return
        }
        if (Array.isArray(apiTimings) && apiTimings.length > 0) {
          const mapped = mapApiTimingsToDays(apiTimings)
          setDays(mapped)
      localStorage.setItem(storageKey, JSON.stringify(mapped))
          window.dispatchEvent(new Event("outletTimingsUpdated"))
        }
      } catch (error) {
        console.error("Error loading outlet timings from backend:", error)
      }
    }

    loadFromApi()
  }, [outletTimingsAPI, storageKey])

  // Listen for updates from other components
  useEffect(() => {
    const handleUpdate = () => {
      try {
        const saved = localStorage.getItem(storageKey)
        if (saved) {
          const newDays = JSON.parse(saved)
          setDays(prevDays => {
            if (JSON.stringify(newDays) !== JSON.stringify(prevDays)) {
              return newDays
            }
            return prevDays
          })
        }
      } catch (error) {
        console.error("Error loading updated outlet timings:", error)
      }
    }

    window.addEventListener("outletTimingsUpdated", handleUpdate)
    return () => window.removeEventListener("outletTimingsUpdated", handleUpdate)
  }, [storageKey])

  // Lenis smooth scrolling
  useEffect(() => {
    const lenis = new Lenis({
      duration: 1.2,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
    })

    function raf(time) {
      lenis.raf(time)
      requestAnimationFrame(raf)
    }

    requestAnimationFrame(raf)

    return () => {
      lenis.destroy()
    }
  }, [])

  const toggleDay = (day) => {
    setExpandedDay(expandedDay === day ? null : day)
  }

  const toggleDayOpen = (day) => {
    hasLocalEditRef.current = true
    setDays(prev => ({
      ...prev,
      [day]: {
        ...prev[day],
        isOpen: !prev[day].isOpen
      }
    }))
  }

  const handleTimeChange = (day, timeType, newTime) => {
    if (!newTime) {
      console.warn('⚠️ No time value received in handleTimeChange')
      return
    }
    
    hasLocalEditRef.current = true
    const timeString = timeToString(newTime)
    
    // Validate time string format
    if (!timeString || !timeString.includes(":")) {
      console.warn('⚠️ Invalid time string generated:', timeString)
      return
    }
    
    setDays(prev => ({
      ...prev,
      [day]: {
        ...prev[day],
        [timeType]: timeString
      }
    }))
  }

  return (
    <LocalizationProvider dateAdapter={AdapterDateFns}>
      <div className="min-h-screen bg-white overflow-x-hidden">
        {/* Header */}
        <div className="bg-white border-b border-gray-200 px-4 py-3 sticky top-0 z-50">
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate(baseRoute)}
              className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors"
              aria-label="Go back"
            >
              <ArrowLeft className="w-6 h-6 text-gray-900" />
            </button>
            <h1 className="text-lg font-bold text-gray-900">Outlet timings</h1>
          </div>
        </div>

        {/* Main Content */}
        <div className="px-4 py-6">
          {/* MoBasket delivery Section Header */}
          <div className="mb-6">
            <div className="text-center mb-2">
              <h2 className="text-base font-semibold text-blue-600">{companyName} delivery</h2>
            </div>
            <div className="h-0.5 bg-blue-600"></div>
          </div>

          {/* Day-wise Accordion */}
          <div className="space-y-2">
            {DAY_NAMES.map((day, index) => {
              const dayData = days[day] || { isOpen: true, openingTime: "09:00", closingTime: "22:00", slots: [] }
              const isExpanded = expandedDay === day

              return (
                <motion.div
                  key={day}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: index * 0.03 }}
                  className="bg-white border border-gray-200 rounded-sm overflow-hidden"
                >
                  {/* Day Header */}
                  <div
                    className={`w-full flex items-center justify-between px-4 py-3 hover:bg-gray-50 transition-color transition-all ${isExpanded ? "bg-gray-100" : ""}`}
                  >
                    <button
                      onClick={() => toggleDay(day)}
                      className="flex items-center gap-3 flex-1 text-left"
                    >
                      {isExpanded ? (
                        <ChevronUp className="w-5 h-5 text-gray-700" />
                      ) : (
                        <ChevronDown className="w-5 h-5 text-gray-700" />
                      )}
                      <span className="text-base font-medium text-gray-900">{day}</span>
                    </button>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => navigate(`${baseRoute}/outlet-timings/${day.toLowerCase()}`)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                      >
                        <Edit2 className="w-4 h-4" />
                        Slots
                      </button>
                      <span className="text-sm text-gray-700">{dayData.isOpen ? "Open" : "Close"}</span>
                      <div onClick={(e) => e.stopPropagation()}>
                        <Switch
                          checked={dayData.isOpen}
                          onCheckedChange={() => toggleDayOpen(day)}
                          className="data-[state=checked]:bg-green-500 data-[state=unchecked]:bg-gray-300"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Expanded Content */}
                  <AnimatePresence>
                    {isExpanded && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                      >
                        <div className="p-4 space-y-4 border-t border-gray-100">
                          {dayData.isOpen ? (
                            <>
                              {/* Opening Time */}
                              <div className="space-y-2">
                                <label className="text-sm font-medium text-gray-700 flex items-center gap-2">
                                  <Clock className="w-4 h-4" />
                                  Opening time
                                </label>
                                <div className="border border-gray-200 rounded-md px-3 py-2 bg-gray-50/60">
                                  <MobileTimePicker
                                    value={stringToTime(dayData.openingTime)}
                                    onChange={(newValue) => {
                                      if (newValue) {
                                        handleTimeChange(day, "openingTime", newValue)
                                      }
                                    }}
                                    onAccept={(newValue) => {
                                      if (newValue) {
                                        handleTimeChange(day, "openingTime", newValue)
                                      }
                                    }}
                                    slotProps={{
                                      textField: {
                                        variant: "outlined",
                                        size: "small",
                                        placeholder: "Select opening time",
                                        sx: {
                                          "& .MuiOutlinedInput-root": {
                                            height: "36px",
                                            fontSize: "12px",
                                            backgroundColor: "white",
                                            "& fieldset": {
                                              borderColor: "#e5e7eb",
                                            },
                                            "&:hover fieldset": {
                                              borderColor: "#d1d5db",
                                            },
                                            "&.Mui-focused fieldset": {
                                              borderColor: "#000",
                                            },
                                          },
                                          "& .MuiInputBase-input": {
                                            padding: "8px 12px",
                                            fontSize: "12px",
                                          },
                                        },
                                      },
                                    }}
                                    format="hh:mm a"
                                  />
                                </div>
                                <p className="text-xs text-gray-500">
                                  Current: {formatTime12Hour(dayData.openingTime)}
                                </p>
                              </div>

                              {/* Closing Time */}
                              <div className="space-y-2">
                                <label className="text-sm font-medium text-gray-700 flex items-center gap-2">
                                  <Clock className="w-4 h-4" />
                                  Closing time
                                </label>
                                <div className="border border-gray-200 rounded-md px-3 py-2 bg-gray-50/60">
                                  <MobileTimePicker
                                    value={stringToTime(dayData.closingTime)}
                                    onChange={(newValue) => {
                                      if (newValue) {
                                        handleTimeChange(day, "closingTime", newValue)
                                      }
                                    }}
                                    onAccept={(newValue) => {
                                      if (newValue) {
                                        handleTimeChange(day, "closingTime", newValue)
                                      }
                                    }}
                                    slotProps={{
                                      textField: {
                                        variant: "outlined",
                                        size: "small",
                                        placeholder: "Select closing time",
                                        sx: {
                                          "& .MuiOutlinedInput-root": {
                                            height: "36px",
                                            fontSize: "12px",
                                            backgroundColor: "white",
                                            "& fieldset": {
                                              borderColor: "#e5e7eb",
                                            },
                                            "&:hover fieldset": {
                                              borderColor: "#d1d5db",
                                            },
                                            "&.Mui-focused fieldset": {
                                              borderColor: "#000",
                                            },
                                          },
                                          "& .MuiInputBase-input": {
                                            padding: "8px 12px",
                                            fontSize: "12px",
                                          },
                                        },
                                      },
                                    }}
                                    format="hh:mm a"
                                  />
                                </div>
                                <p className="text-xs text-gray-500">
                                  Current: {formatTime12Hour(dayData.closingTime)}
                                </p>
                              </div>
                            </>
                          ) : (
                            <p className="text-sm text-gray-500 pl-6">This day is closed</p>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              )
            })}
          </div>
        </div>
      </div>
    </LocalizationProvider>
  )
}
