import { useRef, useState } from 'react'
import { CircleAlert, RotateCw, XIcon } from 'lucide-react'
import { attachmentUrl } from '@/api/endpoints'
import { ImageLightbox } from '@/components/common/ImageLightbox'
import { Spinner } from '@/components/ui/spinner'
import { sentImageUrl } from '@/lib/sent-images'
import { cn } from '@/lib/utils'
import type { Attachment as SentAttachment, ImageDraft } from '@/types'

/** A square image tile: the picture alone, with an ink hairline so white images keep an edge. */
const tile =
  'block overflow-hidden bg-surface-subtle ring-1 ring-hairline-composer outline-none transition-[box-shadow] focus-visible:ring-2 focus-visible:ring-ring'

/** What a tile is doing, over its picture: white on a dark disc, so it reads on any picture in either theme. */
const badge = 'grid size-8 place-items-center rounded-full bg-black/55 text-white'

/**
 * Images waiting in the composer: only the picture, at 64px, so the draft stays about the words. A tap
 * previews it in place; the × in the corner removes it. While an image uploads it
 * dims under a ring that fills, and a failed one gets a red edge with the reason as its tooltip.
 * One that failed on the way (it still has its `blob`) uploads again on a tap.
 */
export function DraftAttachments({
  images,
  onRemove,
  onRetry,
}: {
  images: ImageDraft[]
  onRemove: (id: string) => void
  onRetry?: (id: string) => void
}) {
  const [previewing, setPreviewing] = useState<number | null>(null)
  const tileRefs = useRef<Map<number, HTMLElement>>(new Map())
  if (images.length === 0) return null
  return (
    <>
      {/* Room above and to the right for the remove buttons, which sit over the corners. */}
      <div
        role="group"
        aria-label="Attached images"
        className="-mt-1 mb-2 flex scrollbar-none gap-2.5 overflow-x-auto pt-2 pr-2 pb-0.5"
      >
        {images.map((image, index) => {
          const retry = onRetry && image.state === 'error' && image.blob ? () => onRetry(image.id) : null
          return (
            <div key={image.id} data-state={image.state} className="relative size-16 shrink-0">
              <button
                ref={(node) => {
                  if (node) tileRefs.current.set(index, node)
                  else tileRefs.current.delete(index)
                }}
                type="button"
                aria-label={retry ? `Try uploading ${image.name} again` : `Preview ${image.name}`}
                title={
                  image.state !== 'error'
                    ? image.name
                    : retry
                      ? `${image.error ?? 'Could not upload this image.'} Click to try again.`
                      : (image.error ?? undefined)
                }
                onClick={retry ?? (() => setPreviewing(index))}
                className={cn(tile, 'size-full rounded-xl', image.state === 'error' && 'ring-destructive/50')}
              >
                <img
                  src={image.preview}
                  alt=""
                  className={cn('size-full object-cover', image.state !== 'done' && 'opacity-50')}
                />
              </button>
              {image.state === 'uploading' ? (
                <span className="pointer-events-none absolute inset-0 grid place-items-center" role="status">
                  {(image.progress ?? 0) < 1 ? (
                    <ProgressRing value={image.progress ?? 0} />
                  ) : (
                    // All sent: waiting for the host to say it has it.
                    <span className={badge}>
                      <Spinner className="size-4" aria-hidden="true" />
                    </span>
                  )}
                  <span className="sr-only">Uploading {image.name}</span>
                </span>
              ) : image.state === 'error' ? (
                <span className="pointer-events-none absolute inset-0 grid place-items-center" role="alert">
                  {retry ? (
                    <span className={badge}>
                      <RotateCw className="size-4" aria-hidden="true" />
                    </span>
                  ) : (
                    <CircleAlert className="size-5 text-destructive" aria-hidden="true" />
                  )}
                  <span className="sr-only">
                    {image.name}: {image.error}
                  </span>
                </span>
              ) : null}
              <button
                type="button"
                aria-label={`Remove ${image.name}`}
                onClick={() => onRemove(image.id)}
                // 20px circle; the ::after stretches the hit area to 36px for fingers.
                className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-foreground text-background ring-2 ring-card transition-colors outline-none after:absolute after:-inset-2 hover:bg-foreground/80 focus-visible:ring-ring [&_svg]:size-3"
              >
                <XIcon strokeWidth={2.5} />
              </button>
            </div>
          )
        })}
      </div>
      <ImageLightbox
        images={images.map((image) => ({ src: image.preview, alt: image.name }))}
        index={previewing}
        onIndexChange={setPreviewing}
        onClose={() => setPreviewing(null)}
        getOriginRect={(i) => tileRefs.current.get(i)?.getBoundingClientRect() ?? null}
      />
    </>
  )
}

/** How much of an upload has gone out: a `20px` ring that fills clockwise from the top. */
function ProgressRing({ value }: { value: number }) {
  const shown = Math.min(1, Math.max(0, value))
  return (
    <span className={badge} aria-hidden="true">
      <svg viewBox="0 0 20 20" className="size-5 -rotate-90" data-progress={shown}>
        <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="2.5" className="opacity-30" />
        <circle
          cx="10"
          cy="10"
          r="8"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={1 - shown}
          // Nothing yet: a round cap would still draw a dot.
          className={cn('transition-[stroke-dashoffset] duration-200 ease-out', shown === 0 && 'opacity-0')}
        />
      </svg>
    </span>
  )
}

/**
 * Images sent with a message: squares above the bubble, 160px on a computer and 64px on a phone, the size they had
 * in the composer, so several fit on one line. A click previews them full size in place.
 */
export function SentAttachments({ attachments, className }: { attachments: SentAttachment[]; className?: string }) {
  const [previewing, setPreviewing] = useState<number | null>(null)
  const tileRefs = useRef<Map<number, HTMLElement>>(new Map())
  if (attachments.length === 0) return null
  const images = attachments.map((item, index) => {
    // Just sent from here: the picture this browser already has.
    const mine = sentImageUrl(item.id)
    return {
      // Full size in the lightbox. The tiles take a small one: an original can be many megabytes.
      src: mine ?? attachmentUrl(item.id),
      placeholder: mine ?? attachmentUrl(item.id, 'small'),
      alt: item.name ?? `Image ${index + 1}`,
    }
  })
  return (
    <>
      <div role="group" aria-label="Attached images" className={cn('flex flex-wrap justify-end gap-2', className)}>
        {images.map((image, index) => (
          <button
            ref={(node) => {
              if (node) tileRefs.current.set(index, node)
              else tileRefs.current.delete(index)
            }}
            key={attachments[index]!.id}
            type="button"
            aria-label={`Preview ${image.alt}`}
            title={image.alt}
            onClick={() => setPreviewing(index)}
            className={cn(tile, 'size-40 rounded-2xl max-md:size-16 max-md:rounded-(--radius-block)')}
          >
            <img src={image.placeholder} alt={image.alt} loading="lazy" className="size-full object-cover" />
          </button>
        ))}
      </div>
      <ImageLightbox
        images={images}
        index={previewing}
        onIndexChange={setPreviewing}
        onClose={() => setPreviewing(null)}
        getOriginRect={(i) => tileRefs.current.get(i)?.getBoundingClientRect() ?? null}
      />
    </>
  )
}
