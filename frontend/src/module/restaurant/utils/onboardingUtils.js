import { api } from "@/lib/api"

// Helper function to check if a step is complete
const isStepComplete = (stepData, stepNumber) => {
  if (!stepData) return false

  if (stepNumber === 1) {
    return (
      stepData.restaurantName &&
      stepData.ownerName &&
      stepData.ownerEmail &&
      stepData.ownerPhone &&
      stepData.primaryContactNumber &&
      stepData.location?.area &&
      stepData.location?.city
    )
  }

  if (stepNumber === 2) {
    return (
      Array.isArray(stepData.cuisines) &&
      stepData.cuisines.length > 0 &&
      stepData.deliveryTimings?.openingTime &&
      stepData.deliveryTimings?.closingTime &&
      Array.isArray(stepData.openDays) &&
      stepData.openDays.length > 0
    )
  }

  if (stepNumber === 3) {
    return true
  }

  return false
}

// Determine which step to show based on completeness
export const determineStepToShow = (data) => {
  if (!data) return 1

  const completedSteps = Number(data.completedSteps || 0)

  // Completed steps are the source of truth once a step has been saved.
  if (completedSteps >= 4) {
    return null
  }
  if (completedSteps >= 3) {
    return 4
  }
  if (completedSteps >= 2) {
    return 3
  }
  if (completedSteps >= 1) {
    return 2
  }

  // Check step 1
  if (!isStepComplete(data.step1, 1)) {
    return 1
  }

  // Check step 2
  if (!isStepComplete(data.step2, 2)) {
    return 2
  }

  // Check step 3
  if (!isStepComplete(data.step3, 3)) {
    return 3
  }

  // All steps complete
  return null
}

const hasProvisionedRestaurantProfile = (restaurant) => {
  if (!restaurant || typeof restaurant !== "object") return false
  if (restaurant.isActive === true) return true

  const normalizedStatus = String(restaurant.status || "").trim().toLowerCase()
  if (normalizedStatus && normalizedStatus !== "onboarding") return true

  if (restaurant.approvedAt || restaurant.rejectedAt || restaurant.rejectionReason) {
    return true
  }

  if (Number(restaurant?.onboarding?.completedSteps || 0) >= 4) {
    return true
  }

  const hasBasicInfo = Boolean(
    restaurant.name &&
    restaurant.ownerName &&
    restaurant.ownerEmail &&
    (restaurant.ownerPhone || restaurant.phone || restaurant.primaryContactNumber),
  )
  const hasLocation = Boolean(restaurant.location?.area || restaurant.location?.city)
  const hasCatalogSignals = Boolean(
    (Array.isArray(restaurant.cuisines) && restaurant.cuisines.length > 0) ||
    (Array.isArray(restaurant.menuImages) && restaurant.menuImages.length > 0) ||
    restaurant.profileImage,
  )

  return hasBasicInfo && hasLocation && hasCatalogSignals
}

// Check onboarding status from API and return the step to navigate to
export const checkOnboardingStatus = async () => {
  try {
    const [onboardingResult, profileResult] = await Promise.allSettled([
      api.get("/restaurant/onboarding"),
      api.get("/restaurant/auth/me"),
    ])

    const onboardingData =
      onboardingResult.status === "fulfilled"
        ? onboardingResult.value?.data?.data?.onboarding
        : null
    const restaurantProfile =
      profileResult.status === "fulfilled"
        ? profileResult.value?.data?.data?.restaurant || profileResult.value?.data?.restaurant
        : null

    const normalizedStatus = String(restaurantProfile?.status || "").trim().toLowerCase()
    const completedOnboardingSteps = Number(
      restaurantProfile?.onboarding?.completedSteps ||
      onboardingData?.completedSteps ||
      0
    )
    const isApprovedAndActive =
      restaurantProfile?.isActive === true ||
      Boolean(restaurantProfile?.approvedAt) ||
      normalizedStatus === "active" ||
      normalizedStatus === "approved"

    // When onboarding is already complete but the restaurant is still awaiting approval,
    // always prefer the pending-approval screen over bouncing back to onboarding/home.
    if (
      restaurantProfile &&
      !isApprovedAndActive &&
      (
        normalizedStatus === "pending" ||
        normalizedStatus === "rejected" ||
        normalizedStatus === "declined" ||
        completedOnboardingSteps >= 4
      )
    ) {
      return "pending-approval"
    }

    if (hasProvisionedRestaurantProfile(restaurantProfile)) {
      return null
    }

    if (onboardingData) {
      const stepToShow = determineStepToShow(onboardingData)
      return stepToShow
    }

    // No onboarding/profile data, start from step 1
    return 1
  } catch (err) {
    return 1
  }
}

export const getOnboardingStepFromRestaurantPayload = (restaurant) => {
  const onboarding = restaurant?.onboarding
  if (!onboarding) return 1
  return determineStepToShow(onboarding)
}

export const getPostAuthRestaurantPathFromCachedData = () => {
  return "/restaurant"
}

export const redirectRestaurantAfterAuth = async (navigate, { replace = true } = {}) => {
  try {
    const step = await checkOnboardingStatus()
    const targetPath =
      step === "pending-approval"
        ? "/restaurant/pending-approval"
        : step
          ? `/restaurant/onboarding?step=${step}`
          : "/restaurant"
    navigate(targetPath, { replace })
  } catch {
    navigate("/restaurant", { replace })
  }
}

