import { motion, AnimatePresence } from 'framer-motion';

import { useLocation, useNavigate } from 'react-router-dom';

import { useCart } from '../context/CartContext';

import { useEffect, useRef, useState } from 'react';

import { createPortal } from 'react-dom';

import { gsap } from 'gsap';



const getSafeImageUrl = (imageUrl) => {

  const url = String(imageUrl || '').trim();

  if (!url) return '';

  if (/^https?:\/\/via\.placeholder\.com\//i.test(url)) return '';

  return url;

};

const resolveThumbnailImage = (item) => {

  return getSafeImageUrl(
    item?.product?.imageUrl ||
    item?.product?.image ||
    item?.imageUrl ||
    item?.image ||
    (Array.isArray(item?.images) ? item.images[0] : '') ||
    (Array.isArray(item?.product?.images) ? item.product.images[0] : ''),
  );

};





/**

 * AddToCartAnimation Component

 * 

 * A self-contained component that handles:

 * - Fly-to-cart animation when products are added

 * - Bounce-out animation when products are removed

 * - Pulse animation on cart changes

 * - "View cart" button display at bottom center

 * 

 * This component automatically integrates with the CartContext and

 * listens for cart changes to trigger appropriate animations.

 */

export default function AddToCartAnimation({

  bottomOffset = 96,

  pillClassName = '',

  hideOnPages = true,

  linkTo = '/cart',

  dynamicBottom = null,

  platform = null,

  /** When true, hide the View cart pill when the cart contains grocery items (for restaurant/food pages) */

  hideWhenGroceryCart = false,

}) {

  const {

    items,

    itemCount,

    total,

    lastAddEvent,

    lastRemoveEvent,

    foodItems,

    groceryItems,

    foodItemCount,

    groceryItemCount,

    foodTotal,

    groceryTotal,

    lastAddEventFood,

    lastAddEventGrocery,

    lastRemoveEventFood,

    lastRemoveEventGrocery,

    groceryCart,

  } = useCart();

  const location = useLocation();

  const navigate = useNavigate();

  const linkRef = useRef(null);

  const [removedProduct, setRemovedProduct] = useState(null);

  const [flyingProduct, setFlyingProduct] = useState(null);

  const removedThumbnailRef = useRef(null);

  const flyingThumbnailRef = useRef(null);

  const prevItemsRef = useRef(items);



  const resolvedPlatform = platform || (linkTo.startsWith('/grocery') ? 'mogrocery' : 'mofood');

  const isGroceryMode = resolvedPlatform === 'mogrocery';

  const animationItems = isGroceryMode ? groceryItems : foodItems;

  const animationItemCount = isGroceryMode ? groceryItemCount : foodItemCount;

  const animationTotal = isGroceryMode ? groceryTotal : foodTotal;

  const animationLastAddEvent = isGroceryMode ? lastAddEventGrocery : (lastAddEventFood || lastAddEvent);

  const animationLastRemoveEvent = isGroceryMode ? lastRemoveEventGrocery : (lastRemoveEventFood || lastRemoveEvent);



  // Hide pill on cart pages, order pages, and account page (if enabled)

  const iscartPage = location.pathname === '/cart' ||

    location.pathname === '/user/cart' ||

    location.pathname === '/grocery/cart' ||

    location.pathname.startsWith('/cart/') ||

    location.pathname.startsWith('/user/cart/') ||

    location.pathname.startsWith('/grocery/cart/');

  const isOrderPage = location.pathname.startsWith('/orders/');

  const isAccountPage = location.pathname === '/account';

  const shouldHidePill = hideOnPages && (iscartPage || isOrderPage || isAccountPage);



  // On restaurant/food pages: don't show View cart when cart has grocery items (keep carts separate)

  const shouldHideForGroceryCart =

    hideWhenGroceryCart &&

    !isGroceryMode &&

    Array.isArray(groceryCart) &&

    groceryCart.length > 0 &&

    animationItemCount === 0;



  // Handle removal animation when product is removed

  useEffect(() => {

    if (animationLastRemoveEvent && animationLastRemoveEvent.sourcePosition && linkRef.current) {

      const { product, sourcePosition } = animationLastRemoveEvent;



      // Store the sourcePosition immediately to prevent it from being lost

      const savedSourcePosition = { ...sourcePosition };

      const savedProduct = { ...product };



      setRemovedProduct({ product: savedProduct, targetPos: savedSourcePosition });



      // Wait a bit to ensure pill is rendered

      setTimeout(() => {

        if (removedThumbnailRef.current && linkRef.current) {

          const thumbnail = removedThumbnailRef.current;

          // Get fresh position of the pill (viewport-relative)

          const pillRect = linkRef.current.getBoundingClientRect();

          // Start position: center of the pill (where thumbnails are)

          const startX = pillRect.left + 16; // Approximate position of first thumbnail

          const startY = pillRect.top + pillRect.height / 2; // Vertical center of pill



          // Calculate current viewport position accounting for scroll changes

          // Check multiple sources to get accurate scroll position

          const getScrollX = () => {

            if (window.scrollX !== undefined) return window.scrollX

            if (window.pageXOffset !== undefined) return window.pageXOffset

            if (document.documentElement && document.documentElement.scrollLeft !== undefined) {

              return document.documentElement.scrollLeft

            }

            if (document.body && document.body.scrollLeft !== undefined) {

              return document.body.scrollLeft

            }

            return 0

          }



          const getScrollY = () => {

            if (window.scrollY !== undefined) return window.scrollY

            if (window.pageYOffset !== undefined) return window.pageYOffset

            if (document.documentElement && document.documentElement.scrollTop !== undefined) {

              return document.documentElement.scrollTop

            }

            if (document.body && document.body.scrollTop !== undefined) {

              return document.body.scrollTop

            }

            return 0

          }



          const currentScrollX = getScrollX()

          const currentScrollY = getScrollY()



          // Determine target position (support both new format with viewportX/Y and old format with x/y)

          let targetX, targetY



          if (savedSourcePosition.viewportX !== undefined && savedSourcePosition.viewportY !== undefined) {

            // New format: stored viewport position + scroll at capture time

            // Adjust for scroll changes since capture

            const scrollDeltaX = currentScrollX - (savedSourcePosition.scrollX || 0)

            const scrollDeltaY = currentScrollY - (savedSourcePosition.scrollY || 0)

            // If page scrolled right/down, button moved left/up in viewport

            targetX = savedSourcePosition.viewportX - scrollDeltaX

            targetY = savedSourcePosition.viewportY - scrollDeltaY

          } else {

            // Old format: document-relative position (backward compatibility)

            targetX = savedSourcePosition.x - currentScrollX

            targetY = savedSourcePosition.y - currentScrollY

          }



          // Calculate thumbnail center offset (16px = half of 32px thumbnail)

          const thumbnailCenterOffset = 16;



          // Position at pill location initially (viewport-relative)

          gsap.set(thumbnail, {

            position: 'fixed',

            left: startX - thumbnailCenterOffset,

            top: startY - thumbnailCenterOffset,

            zIndex: 1000,

            scale: 1,

            rotation: 0,

            opacity: 1,

            width: '32px',

            height: '32px',

            borderRadius: '50%',

            x: 0,

            y: 0,

          });



          // Calculate relative movement from pill to source position

          // Both positions are now viewport-relative

          const deltaX = targetX - startX;

          const deltaY = targetY - startY;



          // Fly back to source animation

          const tl = gsap.timeline({

            onComplete: () => {

              setRemovedProduct(null);

            },

          });



          // Step 1: Pop out from pill (scale up slightly)

          tl.to(thumbnail, {

            scale: 1.3,

            duration: 0.15,

            ease: 'power2.out',

          })

            // Step 2: Fly towards source with rotation

            .to(thumbnail, {

              x: deltaX * 0.98, // Slight overshoot for bounce

              y: deltaY,

              rotation: -360,

              scale: 1.1,

              duration: 0.4,

              ease: 'power2.inOut',

            })

            // Step 3: Bounce back slightly

            .to(thumbnail, {

              x: deltaX,

              y: deltaY,

              scale: 0.9,

              duration: 0.15,

              ease: 'power2.out',

            })

            // Step 4: Final bounce into position

            .to(thumbnail, {

              scale: 0.85,

              duration: 0.1,

              ease: 'power2.in',

            })

            // Step 5: Fade out smoothly

            .to(thumbnail, {

              scale: 0.7,

              opacity: 0,

              duration: 0.15,

              ease: 'power2.in',

            });

        }

      }, 10);

    }

  }, [animationLastRemoveEvent]);



  // Handle fly-to-cart animation when product is added

  useEffect(() => {

    if (animationLastAddEvent && animationLastAddEvent.sourcePosition && linkRef.current) {

      const { product, sourcePosition } = animationLastAddEvent;



      // Store the sourcePosition immediately to prevent it from being lost

      const savedSourcePosition = { ...sourcePosition };

      const savedProduct = { ...product };



      setFlyingProduct({ product: savedProduct, startPos: savedSourcePosition });



      // Wait a bit longer to ensure pill is fully rendered and in position

      setTimeout(() => {

        if (flyingThumbnailRef.current && linkRef.current) {

          const thumbnail = flyingThumbnailRef.current;

          // Get fresh position after pill animation completes

          const pillRect = linkRef.current.getBoundingClientRect();

          // Target position: center of the pill (viewport-relative)

          const endX = pillRect.left + pillRect.width / 2; // Horizontal center of pill

          const endY = pillRect.top + pillRect.height / 2; // Vertical center of pill



          // Calculate current viewport position accounting for scroll changes

          // Check multiple sources to get accurate scroll position

          const getScrollX = () => {

            if (window.scrollX !== undefined) return window.scrollX

            if (window.pageXOffset !== undefined) return window.pageXOffset

            if (document.documentElement && document.documentElement.scrollLeft !== undefined) {

              return document.documentElement.scrollLeft

            }

            if (document.body && document.body.scrollLeft !== undefined) {

              return document.body.scrollLeft

            }

            return 0

          }



          const getScrollY = () => {

            if (window.scrollY !== undefined) return window.scrollY

            if (window.pageYOffset !== undefined) return window.pageYOffset

            if (document.documentElement && document.documentElement.scrollTop !== undefined) {

              return document.documentElement.scrollTop

            }

            if (document.body && document.body.scrollTop !== undefined) {

              return document.body.scrollTop

            }

            return 0

          }



          const currentScrollX = getScrollX()

          const currentScrollY = getScrollY()



          // Determine source position (support both new format with viewportX/Y and old format with x/y)

          let sourceX, sourceY



          if (savedSourcePosition.viewportX !== undefined && savedSourcePosition.viewportY !== undefined) {

            // New format: stored viewport position + scroll at capture time

            // Adjust for scroll changes since capture

            const scrollDeltaX = currentScrollX - (savedSourcePosition.scrollX || 0)

            const scrollDeltaY = currentScrollY - (savedSourcePosition.scrollY || 0)

            // If page scrolled right/down, button moved left/up in viewport

            sourceX = savedSourcePosition.viewportX - scrollDeltaX

            sourceY = savedSourcePosition.viewportY - scrollDeltaY

          } else {

            // Old format: document-relative position (backward compatibility)

            sourceX = savedSourcePosition.x - currentScrollX

            sourceY = savedSourcePosition.y - currentScrollY

          }



          // Calculate thumbnail center offset (16px = half of 32px thumbnail)

          const thumbnailCenterOffset = 16;



          // Position at source (center of button) - use viewport-relative position

          // Set initial position so the center of thumbnail is at sourcePosition

          gsap.set(thumbnail, {

            position: 'fixed',

            left: sourceX - thumbnailCenterOffset,

            top: sourceY - thumbnailCenterOffset,

            zIndex: 1000,

            scale: 1,

            rotation: 0,

            opacity: 1,

            width: '32px',

            height: '32px',

            borderRadius: '50%', // Ensure circular

            x: 0,

            y: 0,

          });



          // Fly to cart animation with bounce

          const tl = gsap.timeline({

            onComplete: () => {

              setFlyingProduct(null);

            },

          });



          // Calculate relative movement from source center to target center

          // Both positions are now viewport-relative, so delta is direct

          const deltaX = endX - sourceX;

          const deltaY = endY - sourceY;



          // Step 1: Pop out from button (scale up slightly)

          tl.to(thumbnail, {

            scale: 1.3,

            duration: 0.15,

            ease: 'power2.out',

          })

            // Step 2: Fly towards cart with rotation (no Y overshoot to prevent going below)

            .to(thumbnail, {

              x: deltaX * 0.98, // Slight X overshoot for bounce

              y: deltaY, // No overshoot on Y to prevent going below pill

              rotation: 360,

              scale: 1.1,

              duration: 0.4,

              ease: 'power2.inOut',

            })

            // Step 3: Bounce back slightly on X only (overshoot correction)

            .to(thumbnail, {

              x: deltaX,

              y: deltaY, // Keep Y at exact target

              scale: 0.9,

              duration: 0.15,

              ease: 'power2.out',

            })

            // Step 4: Final bounce into position

            .to(thumbnail, {

              scale: 0.85,

              duration: 0.1,

              ease: 'power2.in',

            })

            // Step 5: Fade out smoothly

            .to(thumbnail, {

              scale: 0.7,

              opacity: 0,

              duration: 0.15,

              ease: 'power2.in',

            });

        }

      }, 150); // Increased delay to ensure pill animation completes

    }

  }, [animationLastAddEvent]);



  // Enhanced GSAP pulse animation when cart changes (but not on removal or fly-to-cart)

  useEffect(() => {

    if (animationItemCount > 0 && linkRef.current && !removedProduct && !flyingProduct && !animationLastRemoveEvent) {

      // Kill any existing animations first

      gsap.killTweensOf(linkRef.current);



      // Enhanced pulse animation with glow effect

      const tl = gsap.timeline();



      // Step 1: Scale up with glow

      tl.to(linkRef.current, {

        scale: 1.08,

        boxShadow: '0 10px 25px rgba(22, 163, 74, 0.4)',

        duration: 0.15,

        ease: 'power2.out',

        transformOrigin: 'center center',

        force3D: true,

      })

        // Step 2: Bounce back

        .to(linkRef.current, {

          scale: 1.0,

          boxShadow: '0 4px 12px rgba(22, 163, 74, 0.3)',

          duration: 0.2,

          ease: 'power2.inOut',

        })

        // Step 3: Subtle second pulse

        .to(linkRef.current, {

          scale: 1.04,

          duration: 0.1,

          ease: 'power1.out',

        })

        .to(linkRef.current, {

          scale: 1.0,

          duration: 0.15,

          ease: 'power1.in',

        });

    }

  }, [animationItemCount, animationTotal, removedProduct, flyingProduct, animationLastRemoveEvent]);



  // Get up to 3 most recently added items for thumbnails

  // Since items are added to the end of the array, we take the last 3

  const thumbnailItems = animationItems
    .slice(-3)
    .reverse()
    .filter(Boolean);


  const content = (

    <>

      {/* Removed product thumbnail - flying back to source */}

      {removedProduct && (

        <div

          ref={removedThumbnailRef}

          className="w-8 h-8 rounded-full border-2 border-white overflow-hidden bg-white flex-shrink-0 shadow-lg"

          style={{

            borderRadius: '50%',

            objectFit: 'cover',

          }}

        >

          {resolveThumbnailImage(removedProduct) ? (

            <img

              src={resolveThumbnailImage(removedProduct)}

              alt={removedProduct.product?.name || 'Product'}
              className="w-full h-full object-cover rounded-full"

            />

          ) : (

            <div className="w-full h-full flex items-center justify-center bg-neutral-200 text-neutral-400 text-xs font-semibold rounded-full">

              {removedProduct.product?.name?.charAt(0).toUpperCase() || '?'}

            </div>

          )}

        </div>

      )}



      {/* Flying product thumbnail - going to cart */}

      {flyingProduct && (

        <div

          ref={flyingThumbnailRef}

          className="w-8 h-8 rounded-full border-2 border-white overflow-hidden bg-white flex-shrink-0 shadow-lg"

          style={{

            borderRadius: '50%',

            objectFit: 'cover',

          }}

        >

          {resolveThumbnailImage(flyingProduct) ? (

            <img

              src={resolveThumbnailImage(flyingProduct)}

              alt={flyingProduct.product?.name || 'Product'}
              className="w-full h-full object-cover rounded-full"

            />

          ) : (

            <div className="w-full h-full flex items-center justify-center bg-neutral-200 text-neutral-400 text-xs font-semibold rounded-full">

              {flyingProduct.product?.name?.charAt(0)?.toUpperCase() || '?'}
            </div>

          )}

        </div>

      )}



      <AnimatePresence>

        {animationItemCount > 0 && !shouldHidePill && !shouldHideForGroceryCart && (

          <motion.div

            initial={{ y: 60, opacity: 0, scale: 0.8 }}

            animate={{

              y: 0,

              opacity: 1,

              scale: 1,

            }}

            exit={{ y: 60, opacity: 0, scale: 0.8 }}

            transition={{

              type: 'spring',

              stiffness: 400,

              damping: 30,

              mass: 0.8,

            }}

            style={{

              bottom: dynamicBottom ? undefined : `${bottomOffset || 20}px`,

            }}

            className={`fixed ${dynamicBottom || ''} left-0 right-0 z-[60] flex justify-center px-4 pb-4 md:pb-6 transition-all duration-300 ease-in-out bg-transparent`}

          >

            <button

              ref={linkRef}

              onClick={(e) => {

                e.preventDefault();

                e.stopPropagation();

                navigate(linkTo);

              }}

              className={`bg-gradient-to-r from-green-700 via-green-600 to-green-700 text-white rounded-full shadow-xl shadow-green-900/30 px-4 py-3 flex items-center gap-3 hover:from-green-800 hover:via-green-700 hover:to-green-800 transition-all duration-300 pointer-events-auto border border-green-800/30 backdrop-blur-sm cursor-pointer ${pillClassName}`}

            >

              {/* Left: Product thumbnails */}

              <div className="flex items-center -space-x-5">

                {thumbnailItems.map((item, idx) => (

                  <motion.div

                    key={item.product?.id || item.product?._id || item.id || item._id || `thumb-${idx}`}
                    initial={{ scale: 0, opacity: 0 }}

                    animate={{ scale: 1, opacity: 1 }}

                    transition={{

                      delay: idx * 0.1,

                      type: 'spring',

                      stiffness: 500,

                      damping: 25,

                    }}

                    className="w-9 h-9 rounded-full border-2 border-white/90 overflow-hidden bg-white flex-shrink-0 shadow-md"

                  >

                    {resolveThumbnailImage(item) ? (

                      <img

                        src={resolveThumbnailImage(item)}

                        alt={item.product?.name || 'Product'}
                        className="w-full h-full object-cover"

                      />

                    ) : (

                      <div className="w-full h-full flex items-center justify-center bg-neutral-200 text-neutral-400 text-xs font-semibold">

                        {(item.product?.name || item.name)?.charAt(0)?.toUpperCase() || '?'}
                      </div>

                    )}

                  </motion.div>

                ))}

              </div>



              {/* Middle: Text */}

              <motion.div

                className="flex flex-col"

                initial={{ opacity: 0, x: -10 }}

                animate={{ opacity: 1, x: 0 }}

                transition={{ delay: 0.1, duration: 0.3 }}

              >

                <span className="text-sm font-bold leading-tight drop-shadow-sm">View cart</span>

                <span className="text-xs opacity-95 leading-tight font-medium">

                  {animationItemCount} {animationItemCount === 1 ? 'item' : 'items'}

                </span>

              </motion.div>



              {/* Right: Arrow icon */}

              <motion.div

                className="ml-auto bg-white/25 rounded-full p-1.5 backdrop-blur-sm"

                initial={{ opacity: 0, x: 10 }}

                animate={{ opacity: 1, x: 0 }}

                transition={{ delay: 0.15, duration: 0.3 }}

                whileHover={{ scale: 1.1, rotate: -5 }}

              >

                <svg

                  width="16"

                  height="16"

                  viewBox="0 0 16 16"

                  fill="none"

                  xmlns="http://www.w3.org/2000/svg"

                  className="text-white"

                >

                  <path

                    d="M6 12L10 8L6 4"

                    stroke="currentColor"

                    strokeWidth="2"

                    strokeLinecap="round"

                    strokeLinejoin="round"

                  />

                </svg>

              </motion.div>

            </button>

          </motion.div>

        )}

      </AnimatePresence>

    </>

  );



  if (typeof document === 'undefined') {

    return content;

  }



  return createPortal(content, document.body);

}
