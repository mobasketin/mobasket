import { useState, useEffect, useRef } from "react"
import { useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { AlertCircle, Loader2 } from "lucide-react"
import AnimatedPage from "../../components/AnimatedPage"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import api, { authAPI } from "@/lib/api"
import { API_ENDPOINTS } from "@/lib/api/config"
import { firebaseAuth, googleProvider, ensureFirebaseAuthInitialized } from "@/lib/firebase"
import { isFlutterSignInCancelled, isFlutterWebViewBridgeAvailable, signInWithFlutterNativeGoogle } from "@/lib/utils/flutterGoogleSignIn"
import { setAuthData } from "@/lib/utils/auth"
import { loadBusinessSettings } from "@/lib/utils/businessSettings"
import { syncPushAfterAuth } from "@/lib/pushAuthSync"
import loginBanner from "@/assets/loginbanner.png"
import PolicyModal from "@/components/legal/PolicyModal"

// Common country codes
const countryCodes = [
  { code: "+1", country: "US/CA", flag: "🇺🇸" },
  { code: "+44", country: "UK", flag: "🇬🇧" },
  { code: "+91", country: "IN", flag: "🇮🇳" },
  { code: "+86", country: "CN", flag: "🇨🇳" },
  { code: "+81", country: "JP", flag: "🇯🇵" },
  { code: "+49", country: "DE", flag: "🇩🇪" },
  { code: "+33", country: "FR", flag: "🇫🇷" },
  { code: "+39", country: "IT", flag: "🇮🇹" },
  { code: "+34", country: "ES", flag: "🇪🇸" },
  { code: "+61", country: "AU", flag: "🇦🇺" },
  { code: "+7", country: "RU", flag: "🇷🇺" },
  { code: "+55", country: "BR", flag: "🇧🇷" },
  { code: "+52", country: "MX", flag: "🇲🇽" },
  { code: "+82", country: "KR", flag: "🇰🇷" },
  { code: "+65", country: "SG", flag: "🇸🇬" },
  { code: "+971", country: "AE", flag: "🇦🇪" },
  { code: "+966", country: "SA", flag: "🇸🇦" },
  { code: "+27", country: "ZA", flag: "🇿🇦" },
  { code: "+31", country: "NL", flag: "🇳🇱" },
  { code: "+46", country: "SE", flag: "🇸🇪" },
]

export default function SignIn() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const isSignUp = searchParams.get("mode") === "signup"
  const redirectTo =
    typeof location.state?.from === "string" && location.state.from.trim()
      ? location.state.from
      : "/"

  const [authMethod, setAuthMethod] = useState("phone") // "phone" or "email"
  const [formData, setFormData] = useState({
    phone: "",
    countryCode: "+91",
    email: "",
    name: "",
    rememberMe: false,
  })
  const [errors, setErrors] = useState({
    phone: "",
    email: "",
    name: "",
  })
  const [isLoading, setIsLoading] = useState(false)
  const [apiError, setApiError] = useState("")
  const [policyLinks, setPolicyLinks] = useState({
    termsOfServiceUrl: "",
    privacyPolicyUrl: "",
    contentPolicyUrl: "",
  })
  const [policyModal, setPolicyModal] = useState({
    open: false,
    title: "",
    loading: false,
    content: "",
    fallbackUrl: "",
  })
  const redirectHandledRef = useRef(false)

  const getFirebaseAuthInstance = () => {
    const isInitialized = ensureFirebaseAuthInitialized()
    if (!isInitialized || !firebaseAuth || !googleProvider) {
      return null
    }
    return firebaseAuth
  }

  // Helper function to process signed-in user
  const processSignedInUser = async (user, source = "unknown") => {
    if (redirectHandledRef.current) {
      return
    }

    redirectHandledRef.current = true
    setIsLoading(true)
    setApiError("")

    try {
      const idToken = await user.getIdToken()

      const response = await authAPI.firebaseGoogleLogin(idToken, "user")
      const data = response?.data?.data || {}

      const accessToken = data.accessToken
      const refreshToken = data.refreshToken
      const appUser = data.user

      if (accessToken && appUser) {
        setAuthData("user", accessToken, appUser, refreshToken)
        window.dispatchEvent(new Event("userAuthChanged"))
        await syncPushAfterAuth("user")

        // Clear any URL hash or params
        const hasHash = window.location.hash.length > 0
        const hasQueryParams = window.location.search.length > 0
        if (hasHash || hasQueryParams) {
          window.history.replaceState({}, document.title, window.location.pathname)
        }

        navigate(redirectTo, { replace: true })
      } else {
        redirectHandledRef.current = false
        setIsLoading(false)
        setApiError("Invalid response from server. Please try again.")
      }
    } catch (error) {
      redirectHandledRef.current = false
      setIsLoading(false)

      let errorMessage = "Failed to complete sign-in. Please try again."
      if (error?.response?.data?.message) {
        errorMessage = error.response.data.message
      } else if (error?.message) {
        errorMessage = error.message
      }
      setApiError(errorMessage)
    }
  }

  // Handle Firebase redirect result on component mount.
  useEffect(() => {
    // Prevent multiple calls
    if (redirectHandledRef.current) {
      return
    }

    const handleRedirectResult = async () => {
      try {
        const { getRedirectResult } = await import("firebase/auth")

        const auth = getFirebaseAuthInstance()
        if (!auth) {
          setIsLoading(false)
          return
        }

        // First, try to get redirect result (non-blocking with timeout)
        // Note: getRedirectResult returns null if there's no redirect result (normal on first load)
        // We use a short timeout to avoid hanging, and rely on auth state listener as primary method
        let result = null
        try {
          // Use a short timeout (3 seconds) - if it hangs, auth state listener will handle it
          result = await Promise.race([
            getRedirectResult(auth),
            new Promise((resolve) =>
              setTimeout(() => {
                resolve(null)
              }, 3000)
            )
          ])
        } catch (redirectError) {
          // Don't throw - auth state listener will handle sign-in
          result = null
        }

        if (result && result.user) {
          // Process redirect result
          await processSignedInUser(result.user, "redirect-result")
        } else {
          // No redirect result - check if user is already signed in
          const currentUser = auth.currentUser

          if (currentUser && !redirectHandledRef.current) {
            // Process current user
            await processSignedInUser(currentUser, "current-user-check")
          } else {
            // No redirect result - this is normal on first load
            setIsLoading(false)
          }
        }
      } catch (error) {

        redirectHandledRef.current = false

        // Show error to user
        const errorCode = error?.code || ""
        const errorMessage = error?.message || ""

        // Don't show error for "no redirect result" - this is normal when page first loads
        if (errorCode === "auth/no-auth-event" || errorCode === "auth/popup-closed-by-user") {
          // These are expected cases, don't show error
          setIsLoading(false)
          return
        }

        // Handle backend errors (500, etc.)
        let message = "Google sign-in failed. Please try again."

        if (error?.response) {
          // Axios error with response
          const status = error.response.status
          const responseData = error.response.data || {}

          if (status === 500) {
            message = responseData.message || responseData.error || "Server error. Please try again later."
          } else if (status === 400 || status === 401) {
            message = responseData.message || responseData.error || "Authentication failed. Please try again."
          } else {
            message = responseData.message || responseData.error || errorMessage || message
          }
        } else if (errorMessage) {
          message = errorMessage
        } else if (errorCode) {
          // Firebase auth error codes
          if (errorCode === "auth/network-request-failed") {
            message = "Network error. Please check your connection and try again."
          } else if (errorCode === "auth/invalid-credential") {
            message = "Invalid credentials. Please try again."
          } else {
            message = errorMessage || message
          }
        }

        setApiError(message)
        setIsLoading(false)
      }
    }

    // Set up auth state listener FIRST (before getRedirectResult)
    // This ensures we catch auth state changes immediately
    let unsubscribe = null
    const setupAuthListener = async () => {
      try {
        const { onAuthStateChanged } = await import("firebase/auth")
        const auth = getFirebaseAuthInstance()
        if (!auth) {
          return
        }

        unsubscribe = onAuthStateChanged(auth, async (user) => {
          // If user signed in and we haven't handled it yet
          if (user && !redirectHandledRef.current) {
            await processSignedInUser(user, "auth-state-listener")
          } else if (!user) {
            // User signed out
            redirectHandledRef.current = false
          }
        })
      } catch (error) {
        // Error setting up auth state listener - silently handle
      }
    }

    // Set up auth listener first, then check redirect result
    setupAuthListener()

    // Also check current user immediately (in case redirect already completed)
    const checkCurrentUser = async () => {
      try {
        const auth = getFirebaseAuthInstance()
        if (!auth) {
          return
        }
        const currentUser = auth.currentUser
        if (currentUser && !redirectHandledRef.current) {
          await processSignedInUser(currentUser, "immediate-check")
        }
      } catch (error) {
        // Error checking current user - silently handle
      }
    }

    // Check current user immediately
    checkCurrentUser()

    // Small delay to ensure Firebase is ready, then check redirect result
    const timer = setTimeout(() => {
      handleRedirectResult()
    }, 500)

    return () => {
      clearTimeout(timer)
      if (unsubscribe) {
        unsubscribe()
      }
    }
  }, [navigate])

  useEffect(() => {
    const loadPolicyLinks = async () => {
      try {
        const settings = await loadBusinessSettings()
        if (settings?.policyLinks) {
          setPolicyLinks({
            termsOfServiceUrl: settings.policyLinks.termsOfServiceUrl || "",
            privacyPolicyUrl: settings.policyLinks.privacyPolicyUrl || "",
            contentPolicyUrl: settings.policyLinks.contentPolicyUrl || "",
          })
        }
      } catch {
        // Keep links empty when settings are unavailable
      }
    }

    loadPolicyLinks()
  }, [])

  // Get selected country details dynamically
  const selectedCountry = countryCodes.find(c => c.code === formData.countryCode) || countryCodes[2] // Default to India (+91)

  const validateEmail = (email) => {
    if (!email.trim()) {
      return "Email is required"
    }
    const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/
    if (!emailRegex.test(email.trim())) {
      return "Please enter a valid email address"
    }
    return ""
  }

  const validatePhone = (phone, countryCode = formData.countryCode) => {
    if (!phone.trim()) {
      return "Phone number is required"
    }
    const cleanPhone = phone.replace(/\D/g, "")
    const isIndia = countryCode === "+91"
    const phoneRegex = isIndia ? /^\d{7,10}$/ : /^\d{7,15}$/
    if (!phoneRegex.test(cleanPhone)) {
      return isIndia
        ? "Phone number must be 7-10 digits"
        : "Phone number must be 7-15 digits"
    }
    return ""
  }

  const validateName = (name) => {
    if (!name.trim()) {
      return "Name is required"
    }
    if (name.trim().length < 2) {
      return "Name must be at least 2 characters"
    }
    if (name.trim().length > 50) {
      return "Name must be less than 50 characters"
    }
    const nameRegex = /^[a-zA-Z\s'-]+$/
    if (!nameRegex.test(name.trim())) {
      return "Name can only contain letters, spaces, hyphens, and apostrophes"
    }
    return ""
  }

  const sanitizeOtpErrorMessage = (message, retryAfterSeconds = 0) => {
    const text = String(message || "")
    const looksLikeInfraError =
      /ssl|tls|alert number|routines|socket hang up|econnreset|ehostunreach|etimedout|enotfound/i.test(text)
    const looksLikeProviderConfigLeak =
      /smsindiahub|smshub|environment variables|admin > env setup|\.env file/i.test(text)
    const isRateLimited = /too many otp requests|too many requests/i.test(text)

    if (looksLikeInfraError) {
      return "OTP service is temporarily unavailable. Please try again in a few minutes."
    }

    if (isRateLimited) {
      if (retryAfterSeconds > 0) {
        return `Too many OTP attempts. Please try again in ${retryAfterSeconds} seconds.`
      }
      return "Too many OTP attempts. Please wait and try again."
    }

    if (looksLikeProviderConfigLeak) {
      return "OTP service is temporarily unavailable. Please try again in a few minutes."
    }

    return text || "Failed to send OTP. Please try again."
  }

  const handleChange = (e) => {
    const { name } = e.target
    const value = name === "phone" ? e.target.value.replace(/\D/g, "") : e.target.value
    setFormData({
      ...formData,
      [name]: value,
    })

    // Real-time validation
    if (name === "email") {
      setErrors({ ...errors, email: validateEmail(value) })
    } else if (name === "phone") {
      setErrors({ ...errors, phone: validatePhone(value, formData.countryCode) })
    } else if (name === "name") {
      setErrors({ ...errors, name: validateName(value) })
    }
  }

  const handleCountryCodeChange = (value) => {
    setFormData({
      ...formData,
      countryCode: value,
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setIsLoading(true)
    setApiError("")

    // Validate based on auth method
    let hasErrors = false
    const newErrors = { phone: "", email: "", name: "" }

    if (authMethod === "phone") {
      const phoneError = validatePhone(formData.phone, formData.countryCode)
      newErrors.phone = phoneError
      if (phoneError) hasErrors = true
    } else {
      const emailError = validateEmail(formData.email)
      newErrors.email = emailError
      if (emailError) hasErrors = true
    }

    // Validate name for sign up
    if (isSignUp) {
      const nameError = validateName(formData.name)
      newErrors.name = nameError
      if (nameError) hasErrors = true
    }

    setErrors(newErrors)

    if (hasErrors) {
      setIsLoading(false)
      return
    }

    try {
      const purpose = isSignUp ? "register" : "login"
      const fullPhone = authMethod === "phone" ? `${formData.countryCode} ${formData.phone}`.trim() : null
      const email = authMethod === "email" ? formData.email.trim() : null

      // Call backend to send OTP
      await authAPI.sendOTP(fullPhone, purpose, email)

      // Store auth data in sessionStorage for OTP page
      const authData = {
        method: authMethod,
        phone: fullPhone,
        email: email,
        name: isSignUp ? formData.name.trim() : null,
        isSignUp,
        module: "user",
        redirectTo,
      }
      const serializedAuthData = JSON.stringify(authData)
      sessionStorage.setItem("userAuthData", serializedAuthData)
      // WebView fallback: some Android WebViews can lose sessionStorage between routes.
      localStorage.setItem("userAuthData", serializedAuthData)

      // Navigate to OTP page
      navigate("/user/auth/otp", { state: { from: redirectTo } })
    } catch (error) {
      const retryAfterSeconds = Math.max(
        Number(error?.response?.data?.errors?.retryAfterSeconds) || 0,
        Number(error?.response?.headers?.["retry-after"]) || 0
      )
      const rawMessage =
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        "Failed to send OTP. Please try again."
      setApiError(sanitizeOtpErrorMessage(rawMessage, retryAfterSeconds))
    } finally {
      setIsLoading(false)
    }
  }

  const handleGoogleSignIn = async () => {
    setApiError("")
    setErrors({ phone: "", email: "", name: "" })
    setIsLoading(true)
    redirectHandledRef.current = false // Reset flag when starting new sign-in

    try {
      const auth = getFirebaseAuthInstance()
      if (!auth) {
        throw new Error("Firebase Auth is not initialized. Please check your Firebase configuration.")
      }

      const typedEmail = String(formData?.email || "").trim()
      const providerParams = {}
      if (typedEmail) {
        providerParams.login_hint = typedEmail
      } else if (!isFlutterWebViewBridgeAvailable()) {
        // Keep account chooser in regular browsers, but avoid forcing it in WebView.
        providerParams.prompt = "select_account"
      }
      googleProvider.setCustomParameters(providerParams)

      const isFlutterBridge = isFlutterWebViewBridgeAvailable()
      if (isFlutterBridge) {
        const flutterResult = await signInWithFlutterNativeGoogle(auth)
        if (flutterResult?.user) {
          await processSignedInUser(flutterResult.user, "flutter-native-google")
          return
        }

        // In Flutter WebView, redirect/popup can open a Google email page and break UX.
        // Require native handler success instead of falling back to web OAuth screens.
        throw new Error(
          "Google Sign-In is not available in this app build. Please update the app to continue with Google."
        )
      }

      const { signInWithPopup, signInWithRedirect } = await import("firebase/auth")

      try {
        const popupResult = await signInWithPopup(auth, googleProvider)
        if (popupResult?.user) {
          await processSignedInUser(popupResult.user, "google-popup")
          return
        }
      } catch (popupError) {
        const popupCode = popupError?.code || ""
        const shouldFallbackToRedirect =
          popupCode === "auth/popup-blocked" ||
          popupCode === "auth/cancelled-popup-request" ||
          popupCode === "auth/operation-not-supported-in-this-environment"

        if (popupCode === "auth/popup-closed-by-user") {
          setIsLoading(false)
          setApiError("Sign-in was cancelled. Please try again.")
          return
        }

        if (!shouldFallbackToRedirect) {
          throw popupError
        }

        await signInWithRedirect(auth, googleProvider)
        return
      }
    } catch (error) {
      setIsLoading(false)
      redirectHandledRef.current = false

      const errorCode = error?.code || ""
      const errorMessage = error?.message || ""

      let message = "Google sign-in failed. Please try again."

      if (errorCode === "auth/configuration-not-found") {
        message = "Firebase configuration error. Please ensure your domain is authorized in Firebase Console. Current domain: " + window.location.hostname
      } else if (errorCode === "auth/popup-blocked") {
        message = "Popup was blocked. Please allow popups and try again."
      } else if (errorCode === "auth/popup-closed-by-user") {
        message = "Sign-in was cancelled. Please try again."
      } else if (errorCode === "auth/network-request-failed") {
        message = "Network error. Please check your connection and try again."
      } else if (isFlutterSignInCancelled(error)) {
        message = "Sign-in was cancelled. Please try again."
      } else if (errorMessage) {
        message = errorMessage
      } else if (error?.response?.data?.message) {
        message = error.response.data.message
      } else if (error?.response?.data?.error) {
        message = error.response.data.error
      }

      setApiError(message)
    }
  }

  const toggleMode = () => {
    const newMode = isSignUp ? "signin" : "signup"
    navigate(`/user/auth/sign-in?mode=${newMode}`, { replace: true })
    // Reset form
    setFormData({ phone: "", countryCode: "+91", email: "", name: "", rememberMe: false })
    setErrors({ phone: "", email: "", name: "" })
  }

  const handleLoginMethodChange = () => {
    setAuthMethod(authMethod === "email" ? "phone" : "email")
  }

  const openPolicyModal = async (type) => {
    const modalTitleByType = {
      terms: "Terms of Service",
      privacy: "Privacy Policy",
      content: "Content Policy",
    }

    setPolicyModal({
      open: true,
      title: modalTitleByType[type] || "Policy",
      loading: true,
      content: "",
      fallbackUrl: type === "content" ? policyLinks.contentPolicyUrl : "",
    })

    if (type === "content") {
      setPolicyModal((prev) => ({ ...prev, loading: false }))
      return
    }

    try {
      const endpoint = type === "terms" ? API_ENDPOINTS.ADMIN.TERMS_PUBLIC : API_ENDPOINTS.ADMIN.PRIVACY_PUBLIC
      const response = await api.get(endpoint, {
        params: type === "terms" ? { audience: "user" } : undefined,
      })
      const data = response?.data?.data || {}
      setPolicyModal((prev) => ({
        ...prev,
        loading: false,
        title: data.title || prev.title,
        content: data.content || "<p>Content is not available right now.</p>",
      }))
    } catch {
      setPolicyModal((prev) => ({
        ...prev,
        loading: false,
        content: "<p>Unable to load content right now.</p>",
      }))
    }
  }

  const renderPolicyLink = (label, type) => {
    return (
      <button
        type="button"
        onClick={() => openPolicyModal(type)}
        className="underline hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
      >
        {label}
      </button>
    )
  }

  return (
    <AnimatedPage className="h-screen flex flex-col bg-white dark:bg-[#0a0a0a] overflow-hidden !pb-0 md:flex-row md:overflow-hidden">

      {/* Mobile: Top Section - Banner Image */}
      {/* Desktop: Left Section - Banner Image */}
      <div className="relative md:hidden w-full shrink-0" style={{ height: "45vh", minHeight: "300px" }}>
        <img
          src={loginBanner}
          alt="Food Banner"
          className="w-full h-full object-cover object-center"
        />
      </div>

      <div className="relative hidden md:block w-full shrink-0 md:w-1/2 md:h-screen md:sticky md:top-0">
        <img
          src={loginBanner}
          alt="Food Banner"
          className="w-full h-full object-cover object-center"
        />
        {/* Overlay gradient for better text readability on desktop */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/20 to-transparent" />
      </div>

      {/* Mobile: Bottom Section - White Login Form */}
      {/* Desktop: Right Section - Login Form */}
      <div className="bg-white dark:bg-[#1a1a1a] p-3 sm:p-4 md:p-6 lg:p-8 xl:p-10 overflow-y-auto md:w-1/2 md:flex md:items-center md:justify-center md:h-screen">
        <div className="max-w-md lg:max-w-lg xl:max-w-xl mx-auto space-y-6 md:space-y-8 lg:space-y-10 w-full">
          {/* Heading */}
          <div className="text-center space-y-2 md:space-y-3">
            <h2 className="text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-bold text-black dark:text-white leading-tight">
              India's #1 Food Delivery and Dining App
            </h2>
            <p className="text-sm sm:text-base md:text-lg text-gray-600 dark:text-gray-400">
              Log in or sign up
            </p>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4 md:space-y-5">
            {/* Name field for sign up - hidden by default, shown only when needed */}
            {isSignUp && (
              <div className="space-y-2">
                <Input
                  id="name"
                  name="name"
                  placeholder="Enter your full name"
                  value={formData.name}
                  onChange={handleChange}
                  className={`text-base md:text-lg h-12 md:h-14 bg-white dark:bg-[#1a1a1a] text-black dark:text-white ${errors.name ? "border-red-500" : "border-gray-300 dark:border-gray-700"} transition-colors`}
                  aria-invalid={errors.name ? "true" : "false"}
                />
                {errors.name && (
                  <div className="flex items-center gap-1 text-xs text-red-600">
                    <AlertCircle className="h-3 w-3" />
                    <span>{errors.name}</span>
                  </div>
                )}
              </div>
            )}

            {/* Phone Number Input */}
            {authMethod === "phone" && (
              <div className="space-y-2">
                <div className="flex gap-2 items-stretch">
                  <Select
                    value={formData.countryCode}
                    onValueChange={handleCountryCodeChange}
                  >
                    <SelectTrigger className="w-[100px] md:w-[120px] !h-12 md:!h-14 border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1a1a1a] text-black dark:text-white rounded-lg flex items-center transition-colors" size="default">
                      <SelectValue>
                        <span className="flex items-center gap-2 text-sm md:text-base">
                          <span>{selectedCountry.flag}</span>
                          <span>{selectedCountry.code}</span>
                        </span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="max-h-[300px] overflow-y-auto">
                      {countryCodes.map((country) => (
                        <SelectItem key={country.code} value={country.code}>
                          <span className="flex items-center gap-2">
                            <span>{country.flag}</span>
                            <span>{country.code}</span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    id="phone"
                    name="phone"
                    type="tel"
                    placeholder="Enter Phone Number"
                    value={formData.phone}
                    onChange={handleChange}
                    maxLength={formData.countryCode === "+91" ? 10 : 15}
                    className={`flex-1 h-12 md:h-14 text-base md:text-lg bg-white dark:bg-[#1a1a1a] text-black dark:text-white border-gray-300 dark:border-gray-700 rounded-lg ${errors.phone ? "border-red-500" : ""} transition-colors`}
                    aria-invalid={errors.phone ? "true" : "false"}
                  />
                </div>
                {errors.phone && (
                  <div className="flex items-center gap-1 text-xs text-red-600">
                    <AlertCircle className="h-3 w-3" />
                    <span>{errors.phone}</span>
                  </div>
                )}
                {apiError && authMethod === "phone" && (
                  <div className="flex items-center gap-1 text-xs text-red-600">
                    <AlertCircle className="h-3 w-3" />
                    <span>{apiError}</span>
                  </div>
                )}
              </div>
            )}

            {/* Email Input */}
            {authMethod === "email" && (
              <div className="space-y-2">
                <Input
                  id="email"
                  name="email"
                  type="email"
                  placeholder="Enter your email address"
                  value={formData.email}
                  onChange={handleChange}
                  className={`w-full h-12 md:h-14 text-base md:text-lg bg-white dark:bg-[#1a1a1a] text-black dark:text-white border-gray-300 dark:border-gray-700 rounded-lg ${errors.email ? "border-red-500" : ""} transition-colors`}
                  aria-invalid={errors.email ? "true" : "false"}
                />
                {errors.email && (
                  <div className="flex items-center gap-1 text-xs text-red-600">
                    <AlertCircle className="h-3 w-3" />
                    <span>{errors.email}</span>
                  </div>
                )}
                {apiError && authMethod === "email" && (
                  <div className="flex items-center gap-1 text-xs text-red-600">
                    <AlertCircle className="h-3 w-3" />
                    <span>{apiError}</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAuthMethod("phone")
                    setApiError("")
                  }}
                  className="text-xs text-[#E23744] hover:underline text-left"
                >
                  Use phone instead
                </button>
              </div>
            )}

            {/* Remember Me Checkbox */}
            <div className="flex items-center gap-2">
              <Checkbox
                id="rememberMe"
                checked={formData.rememberMe}
                onCheckedChange={(checked) =>
                  setFormData({ ...formData, rememberMe: checked })
                }
                className="w-4 h-4 border-2 border-gray-300 rounded data-[state=checked]:bg-[#E23744] data-[state=checked]:border-[#E23744] flex items-center justify-center"
              />
              <label
                htmlFor="rememberMe"
                className="text-sm text-gray-700 dark:text-gray-300 cursor-pointer select-none"
              >
                Remember my login for faster sign-in
              </label>
            </div>

            {/* Continue Button */}
            <Button
              type="submit"
              className="w-full h-12 md:h-14 bg-[#E23744] hover:bg-[#d32f3d] text-white font-bold text-base md:text-lg rounded-lg transition-all hover:shadow-lg active:scale-[0.98]"
              disabled={isLoading}
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  {isSignUp ? "Creating Account..." : "Signing In..."}
                </>
              ) : (
                "Continue"
              )}
            </Button>
          </form>

          {/* Legal Disclaimer - keep visible near primary action */}
          <div className="text-center text-xs md:text-sm text-gray-700 dark:text-gray-300">
            <p className="mb-1 md:mb-2">
              By continuing, you agree to our
            </p>
            <div className="leading-5">
              <span className="text-[#E23744] font-medium">
                {renderPolicyLink("Terms of Service", "terms")}
              </span>
              <span className="mx-1 text-gray-500">|</span>
              <span>
                {renderPolicyLink("Privacy Policy", "privacy")}
              </span>
              <span className="mx-1 text-gray-500">|</span>
              <span>
                {renderPolicyLink("Content Policy", "content")}
              </span>
            </div>
          </div>

          {/* Or Separator */}
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-gray-300" />
            </div>
            <div className="relative flex justify-center">
              <span className="bg-white dark:bg-[#1a1a1a] px-2 text-sm text-gray-500 dark:text-gray-400">
                or
              </span>
            </div>
          </div>

          {/* Social Login */}
          <div className="space-y-3">
            <Button
              type="button"
              variant="outline"
              onClick={handleGoogleSignIn}
              disabled={isLoading}
              className="w-full h-12 md:h-14 rounded-xl border border-gray-300 bg-white text-gray-900 hover:bg-gray-50"
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M21.805 10.023h-9.18v3.955h5.27c-.227 1.273-.955 2.352-2.045 3.08v2.56h3.307c1.936-1.782 3.048-4.41 3.048-7.548 0-.681-.061-1.335-.174-1.977Z"
                />
                <path
                  fill="#34A853"
                  d="M12.625 22c2.767 0 5.088-.918 6.783-2.482l-3.307-2.56c-.918.615-2.091.98-3.476.98-2.671 0-4.934-1.804-5.741-4.228H3.467v2.641A10.24 10.24 0 0 0 12.625 22Z"
                />
                <path
                  fill="#FBBC05"
                  d="M6.884 13.71a6.148 6.148 0 0 1-.321-1.96c0-.681.117-1.34.321-1.96V7.149H3.467A10.25 10.25 0 0 0 2.375 11.75c0 1.64.393 3.195 1.092 4.601l3.417-2.641Z"
                />
                <path
                  fill="#EA4335"
                  d="M12.625 5.563c1.505 0 2.857.518 3.92 1.537l2.938-2.938C17.708 2.52 15.388 1.5 12.625 1.5a10.24 10.24 0 0 0-9.158 5.649l3.417 2.641c.807-2.424 3.07-4.227 5.741-4.227Z"
                />
              </svg>
              <span>{isLoading ? "Signing in..." : "Continue with Google"}</span>
            </Button>

            {apiError && (
              <div className="flex items-center justify-center gap-1 text-xs text-red-600">
                <AlertCircle className="h-3 w-3 shrink-0" />
                <span>{apiError}</span>
              </div>
            )}
          </div>

        </div>
      </div>
      <PolicyModal
        open={policyModal.open}
        onOpenChange={(open) => setPolicyModal((prev) => ({ ...prev, open }))}
        title={policyModal.title}
        loading={policyModal.loading}
        content={policyModal.content}
        fallbackUrl={policyModal.fallbackUrl}
      />
    </AnimatedPage>
  )
}
