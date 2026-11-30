import { useState, useEffect, useRef } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import Lenis from "lenis"
import {
  ArrowLeft,
  User,
  Edit,
  Trash2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { groceryStoreAPI, restaurantAPI, uploadAPI } from "@/lib/api"
import OptimizedImage from "@/components/OptimizedImage"
import { clearModuleAuth } from "@/lib/utils/auth"
import { firebaseAuth } from "@/lib/firebase"
import { useCompanyName } from "@/lib/hooks/useCompanyName"

export default function EditOwner() {
  const companyName = useCompanyName()
  const navigate = useNavigate()
  const location = useLocation()
  const isStore = location.pathname.startsWith("/store")
  const STORAGE_KEY = isStore ? "grocery-store_owner_contact" : "restaurant_owner_contact"
  const moduleName = isStore ? "grocery-store" : "restaurant"
  const appName = companyName || "MoFood"
  const welcomeRoute = isStore ? "/store/login" : "/restaurant/welcome"
  const storagePrefix = isStore ? "grocery-store" : "restaurant"
  const [ownerData, setOwnerData] = useState({
    name: "",
    phone: "",
    email: "",
    photo: null
  })
  
  const [formData, setFormData] = useState({
    name: "",
    phone: "",
    email: "",
    photo: null
  })
  const [hasChanges, setHasChanges] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [profileImageFile, setProfileImageFile] = useState(null)
  const [isCameraLoading, setIsCameraLoading] = useState(false)
  const [isGalleryLoading, setIsGalleryLoading] = useState(false)
  const [restaurantName, setRestaurantName] = useState("restaurant")
  const fileInputRef = useRef(null)
  const cameraInputRef = useRef(null)
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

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

  // Fetch restaurant data from backend on mount
  useEffect(() => {
    const fetchRestaurantData = async () => {
      try {
        setLoading(true)
        const response = isStore
          ? await groceryStoreAPI.getCurrentStore()
          : await restaurantAPI.getCurrentRestaurant()
        const data = isStore
          ? (response?.data?.data?.store || response?.data?.store || response?.data?.data?.restaurant || response?.data?.restaurant)
          : (response?.data?.data?.restaurant || response?.data?.restaurant)
        if (data) {
          const resolvedName = (data.name || data.restaurantName || "").trim()
          if (resolvedName) {
            setRestaurantName(resolvedName)
          }
          const ownerDataFromBackend = {
            name: data.ownerName || data.name || "",
            phone: data.ownerPhone || data.primaryContactNumber || data.phone || "",
            email: data.ownerEmail || data.email || "",
            photo: data.profileImage?.url || null
          }
          setOwnerData(ownerDataFromBackend)
          setFormData(ownerDataFromBackend)
        }
      } catch (error) {
        // Only log error if it's not a network/timeout error (backend might be down/slow)
        if (error.code !== 'ERR_NETWORK' && error.code !== 'ECONNABORTED' && !error.message?.includes('timeout')) {
          console.error("Error fetching restaurant data:", error)
        }
        // Fallback to localStorage
        try {
          const saved = localStorage.getItem(STORAGE_KEY)
          if (saved) {
            const parsed = JSON.parse(saved)
            setOwnerData(parsed)
            setFormData(parsed)
            if (parsed?.restaurantName) {
              setRestaurantName(String(parsed.restaurantName).trim() || "restaurant")
            }
          }
        } catch (e) {
          console.error("Error loading owner data from localStorage:", e)
        }
      } finally {
        setLoading(false)
      }
    }

    fetchRestaurantData()
  }, [])

  // Check for changes
  useEffect(() => {
    const changed = 
      formData.name !== ownerData.name ||
      formData.phone !== ownerData.phone ||
      formData.email !== ownerData.email ||
      profileImageFile !== null
    setHasChanges(changed)
  }, [formData.name, formData.phone, formData.email, ownerData.name, ownerData.phone, ownerData.email, profileImageFile])

  const handleInputChange = (field, value) => {
    setFormData(prev => ({
      ...prev,
      [field]: value
    }))
  }

  const handlePhotoChange = (event) => {
    const file = event.target.files?.[0]
    if (file) {
      setProfileImageFile(file)
      const reader = new FileReader()
      reader.onload = (e) => {
        const photoData = e.target?.result
        setFormData(prev => ({
          ...prev,
          photo: photoData
        }))
      }
      reader.readAsDataURL(file)
    }
  }

  const buildFileFromBase64 = (base64, fileName, mimeType) => {
    if (!base64) {
      throw new Error("Invalid image data")
    }
    const cleanedBase64 = base64.includes("base64,") ? base64.split("base64,")[1] : base64
    const binaryString = window.atob(cleanedBase64)
    const bytes = new Uint8Array(binaryString.length)
    for (let i = 0; i < binaryString.length; i += 1) {
      bytes[i] = binaryString.charCodeAt(i)
    }
    return new File([bytes], fileName, { type: mimeType })
  }

  const handleCameraCapture = async () => {
    if (isCameraLoading) return
    setIsCameraLoading(true)
    try {
      if (window?.flutter_inappwebview?.callHandler) {
        const result = await window.flutter_inappwebview.callHandler("openCamera")
        if (result?.success && result?.base64) {
          const fileName = result?.fileName || `owner-${Date.now()}.jpg`
          const mimeType = result?.mimeType || "image/jpeg"
          const file = buildFileFromBase64(result.base64, fileName, mimeType)
          setProfileImageFile(file)
          setFormData(prev => ({
            ...prev,
            photo: `data:${mimeType};base64,${result.base64.includes("base64,") ? result.base64.split("base64,")[1] : result.base64}`
          }))
        } else if (result?.success === false) {
          // User cancelled or failed; no action needed
        } else {
          alert("Failed to capture image")
        }
      } else {
        cameraInputRef.current?.click()
      }
    } catch (error) {
      console.error("Camera capture error:", error)
      alert("Failed to capture image")
    } finally {
      setIsCameraLoading(false)
    }
  }

  const handleGalleryPick = async () => {
    if (isGalleryLoading) return
    setIsGalleryLoading(true)
    try {
      if (window?.flutter_inappwebview?.callHandler) {
        const result = await window.flutter_inappwebview.callHandler("openGallery")
        const fileData = Array.isArray(result?.files) && result.files.length
          ? result.files[0]
          : (Array.isArray(result) && result.length ? result[0] : result)

        if (fileData?.success === false) {
          return
        }

        if (fileData?.base64) {
          const fileName = fileData?.fileName || `owner-gallery-${Date.now()}.jpg`
          const mimeType = fileData?.mimeType || "image/jpeg"
          const file = buildFileFromBase64(fileData.base64, fileName, mimeType)
          setProfileImageFile(file)
          setFormData((prev) => ({
            ...prev,
            photo: `data:${mimeType};base64,${String(fileData.base64).includes("base64,") ? String(fileData.base64).split("base64,")[1] : fileData.base64}`
          }))
          return
        }
      }

      fileInputRef.current?.click()
    } catch (error) {
      console.error("Gallery pick error:", error)
      fileInputRef.current?.click()
    } finally {
      setIsGalleryLoading(false)
    }
  }

  const handleSave = async () => {
    try {
      setSaving(true)

      // First, upload profile image if changed
      let uploadedProfileImage = null
      if (profileImageFile) {
        try {
          if (isStore) {
            const imageResponse = await uploadAPI.uploadMedia(profileImageFile, { folder: "mobasket/grocery-store/store" })
            const imageData = imageResponse?.data?.data || imageResponse?.data
            if (imageData?.url) {
              uploadedProfileImage = { url: imageData.url, publicId: imageData.publicId }
              formData.photo = imageData.url
            }
          } else {
            const imageResponse = await restaurantAPI.uploadProfileImage(profileImageFile)
            const imageData = imageResponse?.data?.data?.image || imageResponse?.data?.image
            if (imageData?.url) {
              formData.photo = imageData.url
            }
          }
        } catch (error) {
          console.error("Error uploading profile image:", error)
          alert("Failed to upload profile image. Please try again.")
          setSaving(false)
          return
        }
      }

      // Update owner details in backend
      const updatePayload = {
        ownerName: formData.name.trim(),
        ownerEmail: formData.email.trim(),
        ownerPhone: formData.phone.trim(),
      }

      if (isStore && uploadedProfileImage) {
        updatePayload.profileImage = uploadedProfileImage
      }

      // If profile image was uploaded, include it
      if (profileImageFile && formData.photo) {
        // Extract publicId from the uploaded image response if available
        // For now, we'll let the backend handle it via the profileImage field
        // The uploadProfileImage already updates it, so we might not need to send it again
      }

      const response = isStore
        ? await groceryStoreAPI.updateProfile(updatePayload)
        : await restaurantAPI.updateProfile(updatePayload)
      
      if (response?.data?.success) {
        // Save to localStorage as backup
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(formData))
        } catch (e) {
          console.error("Error saving to localStorage:", e)
        }
        
        // Dispatch event to notify parent page
        window.dispatchEvent(new Event("ownerDataUpdated"))
        
        // Update local state
        setOwnerData({ ...formData })
        setProfileImageFile(null)
        setHasChanges(false)
        
        // Navigate back
        navigate(-1)
      } else {
        throw new Error("Invalid response from server")
      }
    } catch (error) {
      console.error("Error saving owner data:", error)
      alert(`Failed to save owner details: ${error.response?.data?.message || error.message || "Please try again."}`)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteAccount = async () => {
    if (isDeleting) return // Prevent multiple clicks
    
    setIsDeleting(true)
    
    try {
      // Call backend API to delete the account
      await restaurantAPI.deleteAccount()
      
      // Sign out from Firebase if restaurant logged in via Google
      try {
        const { signOut } = await import("firebase/auth")
        const currentUser = firebaseAuth?.currentUser
        if (currentUser && firebaseAuth) {
          await signOut(firebaseAuth)
        }
      } catch (firebaseError) {
        // Continue even if Firebase logout fails
        console.warn("Firebase logout failed, continuing with cleanup:", firebaseError)
      }

      // Clear restaurant module authentication data
      clearModuleAuth(moduleName)
      
      // Clear all restaurant-related localStorage data
      localStorage.removeItem(STORAGE_KEY)
      localStorage.removeItem(`${storagePrefix}_onboarding`)
      localStorage.removeItem(`${storagePrefix}_accessToken`)
      localStorage.removeItem(`${storagePrefix}_authenticated`)
      localStorage.removeItem(`${storagePrefix}_user`)
      localStorage.removeItem(`${storagePrefix}_invited_users`)
      
      // Clear sessionStorage
      sessionStorage.removeItem("restaurantAuthData")
      
      // Dispatch auth change event to notify other components
      window.dispatchEvent(new Event(isStore ? "storeAuthChanged" : "restaurantAuthChanged"))
      
      setShowDeleteDialog(false)
      
      // Navigate to welcome page
      setTimeout(() => {
        navigate(welcomeRoute, { replace: true })
      }, 300)
    } catch (error) {
      console.error("Error deleting account:", error)
      alert(`Failed to delete account: ${error.response?.data?.message || error.message || "Please try again."}`)
      setIsDeleting(false)
    }
  }

  return (
    <div className="min-h-screen bg-white overflow-x-hidden">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-4 py-3 sticky top-0 z-50">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate(-1)}
            className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors"
            aria-label="Go back"
          >
            <ArrowLeft className="w-6 h-6 text-gray-900" />
          </button>
          <h1 className="text-lg font-bold text-gray-900">Contact details</h1>
        </div>
      </div>

      {/* Content */}
      <div className="px-4 py-6 space-y-6">
        {/* Profile Photo Section */}
        <div className="flex flex-col items-center gap-3">
          <div className="relative">
            <div className="w-24 h-24 bg-gray-200 rounded-full flex items-center justify-center overflow-hidden">
              {loading ? (
                <User className="w-12 h-12 text-gray-500" />
              ) : formData.photo ? (
                <OptimizedImage
                  src={formData.photo}
                  alt="Owner profile"
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-12 h-12 text-gray-500" />
              )}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={handleCameraCapture}
              disabled={loading || saving || isCameraLoading}
              className="px-4 py-2 rounded-lg bg-black text-white text-sm font-medium hover:bg-gray-900 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isCameraLoading ? "Opening..." : "Camera"}
            </button>
            <button
              onClick={handleGalleryPick}
              disabled={loading || saving || isGalleryLoading}
              className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 text-sm font-medium hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isGalleryLoading ? "Opening..." : "Gallery"}
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handlePhotoChange}
            disabled={loading || saving}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handlePhotoChange}
            disabled={loading || saving}
          />
        </div>

        {/* Editable Fields */}
        <div className="space-y-4">
          {/* Name Field */}
          <div>
            <label className="text-sm font-medium text-gray-700 mb-2 block">Name</label>
            <div className="relative">
              <Input
                type="text"
                value={loading ? "Loading..." : formData.name}
                onChange={(e) => handleInputChange("name", e.target.value)}
                placeholder="Enter name"
                className="w-full pr-10"
                disabled={loading || saving}
              />
              <Edit className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-blue-600" />
            </div>
          </div>

          {/* Phone Number Field */}
          <div>
            <label className="text-sm font-medium text-gray-700 mb-2 block">Phone number</label>
            <div className="relative">
              <Input
                type="tel"
                value={loading ? "Loading..." : formData.phone}
                onChange={(e) => handleInputChange("phone", e.target.value)}
                placeholder="Enter phone number"
                className="w-full pr-10 focus-visible:border-black focus-visible:ring-0"
                disabled={loading || saving}
              />
              <Edit className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-blue-600" />
            </div>
          </div>

          {/* Email Field */}
          <div>
            <label className="text-sm font-medium text-gray-700 mb-2 block">Email</label>
            <div className="relative">
              <Input
                type="email"
                value={loading ? "Loading..." : formData.email}
                onChange={(e) => handleInputChange("email", e.target.value)}
                placeholder="Enter email address"
                className="w-full pr-10 focus-visible:border-black focus-visible:ring-0"
                disabled={loading || saving}
              />
              <Edit className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-blue-600" />
            </div>
          </div>
        </div>

        {/* Delete Account Section */}
        <div className="pt-4">
          <button
            onClick={() => setShowDeleteDialog(true)}
            className="flex items-center gap-2 text-red-600 hover:text-red-700 transition-colors"
          >
            <Trash2 className="w-5 h-5" />
            <span className="text-sm font-normal">Delete your {appName} account</span>
          </button>
        </div>
      </div>

      {/* Delete Account Confirmation Dialog */}
      <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <DialogContent className="sm:max-w-md p-4 w-[90%]">
          <DialogHeader className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-100">
              <span className="text-2xl leading-none text-red-600">!</span>
            </div>
            <DialogTitle className="text-base font-semibold text-gray-900 text-center">
              You are about to delete your {appName} account
            </DialogTitle>
            <DialogDescription className="mt-2 text-sm text-gray-600">
              All information associated with your account will be deleted, and you will lose access to your {isStore ? "store" : "restaurant"} permanently.
              This information cannot be recovered once the account is deleted. Are you sure you want to proceed?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex flex-col gap-2 sm:flex-col">
            <Button
              onClick={handleDeleteAccount}
              disabled={isDeleting}
              className="w-full bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isDeleting ? "Deleting..." : "Confirm"}
            </Button>
            <Button
              variant="outline"
              onClick={() => setShowDeleteDialog(false)}
              disabled={isDeleting}
              className="w-full disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Save Button - Fixed at bottom */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 px-4 py-4 z-40">
        <Button
          onClick={handleSave}
          disabled={!hasChanges || loading || saving}
          className={`w-full py-3 ${
            hasChanges && !loading && !saving
              ? "bg-black hover:bg-gray-900 text-white" 
              : "bg-gray-200 text-gray-500 cursor-not-allowed"
          } transition-colors`}
        >
          {saving ? "Saving..." : "Save"}
        </Button>
      </div>
    </div>
  )
}
