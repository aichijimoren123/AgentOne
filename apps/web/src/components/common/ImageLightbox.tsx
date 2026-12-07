import { Dialog } from '@base-ui/react/dialog'
import { ChevronLeft, ChevronRight, XIcon } from 'lucide-react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { cn } from '@/lib/utils'

export type LightboxImage = { src: string; alt: string }

type ImageLightboxProps = {
  images: LightboxImage[]
  /** The image on screen; `null` keeps the lightbox closed. */
  index: number | null
  onIndexChange: (index: number) => void
  onClose: () => void
}

/** Round controls floating on the dark backdrop. */
const control =
  'grid size-10 place-items-center rounded-full bg-white/12 text-white backdrop-blur-sm transition-colors outline-none hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/70 active:bg-white/24 [&_svg]:size-5'

/**
 * Images open full size over the page, instead of in a new tab. Click outside the image or press Escape
 * to close; with several images, the side arrows and the ← → keys step through them.
 */
export function ImageLightbox({ images, index, onIndexChange, onClose }: ImageLightboxProps) {
  const open = index !== null && images[index] !== undefined
  const current = open ? images[index] : null
  const many = images.length > 1

  function step(delta: number) {
    if (index === null || !many) return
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
    if (event.target === event.currentTarget) onClose()
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/80 transition-opacity duration-200 ease-(--ease-continuity) data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:duration-150" />
        <Dialog.Popup
          aria-label={current?.alt || 'Image preview'}
          onKeyDown={onKeyDown}
          onClick={onBackgroundClick}
          className="group/lightbox fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(4rem,env(safe-area-inset-top,0px))] pb-[max(4rem,env(safe-area-inset-bottom,0px))] outline-none md:px-20"
        >
          <Dialog.Title className="sr-only">{current?.alt || 'Image preview'}</Dialog.Title>
          {current ? (
            <img
              key={current.src}
              src={current.src}
              alt={current.alt}
              className="max-h-full max-w-full rounded-lg object-contain shadow-2xl transition-[opacity,scale] duration-200 ease-(--ease-continuity) select-none group-data-ending-style/lightbox:scale-95 group-data-ending-style/lightbox:opacity-0 group-data-starting-style/lightbox:scale-95 group-data-starting-style/lightbox:opacity-0 motion-reduce:scale-100 motion-reduce:duration-150"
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
