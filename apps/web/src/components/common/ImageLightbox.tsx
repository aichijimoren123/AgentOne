import { Dialog } from '@base-ui/react/dialog'
import { ChevronLeft, ChevronRight, XIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { cn } from '@/lib/utils'

/** `placeholder` is a smaller version already on the page, shown until `src` has arrived. */
export type LightboxImage = { src: string; alt: string; placeholder?: string }

type ImageLightboxProps = {
  images: LightboxImage[]
  /** The image on screen; `null` keeps the lightbox closed. */
  index: number | null
  onIndexChange: (index: number) => void
  onClose: () => void
  /** Optional thumbnail rect lookup for shared-element expand/collapse motion. */
  getOriginRect?: (index: number) => DOMRect | null
}

const CONTINUITY_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'

function isRectInViewport(rect: DOMRect | null): rect is DOMRect {
  if (!rect || rect.width <= 0 || rect.height <= 0) return false
  if (typeof window === 'undefined') return false
  return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth
}

function lightboxTransform(origin: DOMRect, target: DOMRect) {
  const dx = origin.left + origin.width / 2 - (target.left + target.width / 2)
  const dy = origin.top + origin.height / 2 - (target.top + target.height / 2)
  const scale = Math.max(origin.width / target.width, origin.height / target.height)
  return `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`
}

function zoomDuration() {
  if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches) return 400
  return 260
}

/** Round controls floating on the dark backdrop. */
const control =
  'grid size-10 place-items-center rounded-full bg-white/12 text-white backdrop-blur-sm transition-colors outline-none hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/70 active:bg-white/24 [&_svg]:size-5'

/** The image's own `src` once it is loaded; its placeholder, when it has one, until then. */
function useArrivedSrc(image: LightboxImage | null | undefined) {
  const [arrived, setArrived] = useState<string | null>(null)
  const src = image?.src
  const waits = Boolean(image?.placeholder) && image?.placeholder !== src
  useEffect(() => {
    if (!waits || !src) return
    const loader = new Image()
    loader.onload = () => setArrived(src)
    loader.src = src
    return () => {
      loader.onload = null
    }
  }, [src, waits])
  return waits && arrived !== src ? image?.placeholder : src
}

/**
 * Images open full size over the page, instead of in a new tab. Click outside the image or press Escape
 * to close; with several images, the side arrows and the ← → keys step through them.
 */
export function ImageLightbox({ images, index, onIndexChange, onClose, getOriginRect }: ImageLightboxProps) {
  const open = index !== null && images[index] !== undefined
  const current = open ? images[index] : null
  const many = images.length > 1
  const shownSrc = useArrivedSrc(current)
  const imgRef = useRef<HTMLImageElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const prevOpenRef = useRef(false)
  const closingRef = useRef<{ cancel: () => void } | null>(null)
  const getOriginRef = useRef(getOriginRect)

  useEffect(() => {
    getOriginRef.current = getOriginRect
  }, [getOriginRect])

  useEffect(() => {
    return () => {
      closingRef.current?.cancel()
      closingRef.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current
    prevOpenRef.current = open
    if (open) {
      closingRef.current?.cancel()
      closingRef.current = null
    }
    if (!open || wasOpen || index === null) return
    const img = imgRef.current
    if (!img || typeof img.animate !== 'function' || prefersReducedMotion()) return
    const origin = getOriginRef.current?.(index) ?? null
    if (!isRectInViewport(origin)) return
    const target = img.getBoundingClientRect()
    if (target.width <= 0 || target.height <= 0) return

    for (const anim of img.getAnimations?.() ?? []) anim.cancel()
    const anim = img.animate(
      [
        { transform: lightboxTransform(origin, target), opacity: 0.75 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: zoomDuration(), easing: CONTINUITY_EASE, fill: 'both' },
    )
    anim.onfinish = () => anim.cancel()
  }, [open, index])

  function requestClose() {
    if (!open || index === null) {
      onClose()
      return
    }
    if (closingRef.current) {
      closingRef.current.cancel()
      closingRef.current = null
      onClose()
      return
    }
    const img = imgRef.current
    const origin = getOriginRef.current?.(index) ?? null
    if (!img || typeof img.animate !== 'function' || prefersReducedMotion() || !isRectInViewport(origin)) {
      onClose()
      return
    }
    const target = img.getBoundingClientRect()
    if (target.width <= 0 || target.height <= 0) {
      onClose()
      return
    }

    const duration = zoomDuration()
    for (const anim of img.getAnimations?.() ?? []) anim.cancel()
    const imgAnim = img.animate(
      [
        { transform: 'none', opacity: 1 },
        { transform: lightboxTransform(origin, target), opacity: 0 },
      ],
      { duration, easing: CONTINUITY_EASE, fill: 'forwards' },
    )
    const backdrop = backdropRef.current
    const backdropAnim = backdrop?.animate?.([{ opacity: 1 }, { opacity: 0 }], {
      duration,
      easing: CONTINUITY_EASE,
      fill: 'forwards',
    })
    let settled = false
    const cleanup = () => {
      imgAnim.cancel()
      backdropAnim?.cancel()
    }
    const cancel = () => {
      if (settled) return
      settled = true
      cleanup()
    }
    closingRef.current = { cancel }
    imgAnim.onfinish = () => {
      if (settled) return
      settled = true
      closingRef.current = null
      onClose()
      // Release forwards-filled WAAPI styles on the next frame so a quick reopen never inherits opacity: 0.
      requestAnimationFrame(cleanup)
    }
  }

  function step(delta: number) {
    if (index === null || !many) return
    if (closingRef.current) {
      closingRef.current.cancel()
      closingRef.current = null
    }
    onIndexChange((index + delta + images.length) % images.length)
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      step(-1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      step(1)
    }
  }

  // The popup fills the screen, so a click on its empty area counts as a click outside the image.
  function onBackgroundClick(event: MouseEvent) {
    if (event.target === event.currentTarget) requestClose()
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) requestClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          ref={backdropRef}
          className="fixed inset-0 z-50 bg-black/80 transition-opacity duration-200 ease-(--ease-continuity) data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:duration-150"
        />
        <Dialog.Popup
          aria-label={current?.alt || 'Image preview'}
          onKeyDown={onKeyDown}
          onClick={onBackgroundClick}
          className="group/lightbox fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(4rem,env(safe-area-inset-top,0px))] pb-[max(4rem,env(safe-area-inset-bottom,0px))] outline-none data-ending-style:pointer-events-none md:px-20"
        >
          <Dialog.Title className="sr-only">{current?.alt || 'Image preview'}</Dialog.Title>
          {current ? (
            <img
              ref={imgRef}
              key={current.src}
              src={shownSrc}
              alt={current.alt}
              className={cn(
                'max-h-full max-w-full rounded-lg object-contain shadow-2xl transition-[opacity,scale] duration-200 ease-(--ease-continuity) select-none group-data-ending-style/lightbox:opacity-0 group-data-starting-style/lightbox:opacity-0 motion-reduce:scale-100 motion-reduce:duration-150',
                !getOriginRect &&
                  'group-data-ending-style/lightbox:scale-95 group-data-starting-style/lightbox:scale-95',
              )}
            />
          ) : null}

          <Dialog.Close
            aria-label="Close preview"
            className={cn(control, 'absolute top-[max(1rem,env(safe-area-inset-top,0px))] right-4')}
          >
            <XIcon />
          </Dialog.Close>

          {many && index !== null ? (
            <>
              <button
                type="button"
                aria-label="Previous image"
                onClick={() => step(-1)}
                className={cn(control, 'absolute top-1/2 left-3 -translate-y-1/2 md:left-5')}
              >
                <ChevronLeft />
              </button>
              <button
                type="button"
                aria-label="Next image"
                onClick={() => step(1)}
                className={cn(control, 'absolute top-1/2 right-3 -translate-y-1/2 md:right-5')}
              >
                <ChevronRight />
              </button>
              <p
                aria-live="polite"
                className="absolute bottom-[max(1.25rem,env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 rounded-full bg-white/12 px-3 py-1 text-[12px] text-white tabular-nums backdrop-blur-sm"
              >
                {index + 1} / {images.length}
              </p>
            </>
          ) : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
