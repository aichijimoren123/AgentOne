import type { ComponentProps, ReactNode, Ref } from 'react'
import { PlusLarge } from '@/components/common/icons'
import { cn } from '@/lib/utils'

type PhoneComposerSurfaceProps = Omit<ComponentProps<'form'>, 'children'> & {
  formRef?: Ref<HTMLFormElement>
  expanded: boolean
  placeholder: string
  /** The shut row's stand-in was tapped: open the card and focus the message, inside this same gesture. */
  onOpen: () => void
  /** Above the message, inside the area that opens: the project, a notice, attached images. */
  top?: ReactNode
  /** The message field. The caller owns it; give it `PHONE_MESSAGE_CLASS` and `phoneMessageA11y(expanded)` from `phone-composer.ts`. */
  message: ReactNode
  /** The row's leading circle (`PhonePlusButton`). */
  plus?: ReactNode
  /** Fades in beside the leading circle once open (the model picker, the context ring). */
  picker?: ReactNode
  /** The row's trailing circle: send, or stop. */
  sendButton: ReactNode
}

/**
 * Every phone composer's one surface (DESIGN.md → Phone → Composer). Shut, it is a single 48px row: the leading
 * circle, a stand-in for the message, and send. Open, the card grows upward: the message area opens above the row
 * (grid row 0fr → 1fr) and the stand-in goes with the card's top edge, from beside the circle to the message's first
 * line, where it is the placeholder. It is one piece of text throughout, on the same spring as the height, so the
 * eye has something to follow. The circles never move; the picker fades in place, once the stand-in is clear of it.
 * The radius steps from 25px (half the pill) to 24px (concentric with the circles), with continuous corners once
 * open (a capsule keeps round ends). They are pure CSS, resolved in layout (smooth-corners.css), so a new line or
 * the keyboard can never leave the card's bottom edge a frame behind.
 */
export function PhoneComposerSurface({
  formRef,
  expanded,
  placeholder,
  onOpen,
  top,
  message,
  plus,
  picker,
  sendButton,
  className,
  ...form
}: PhoneComposerSurfaceProps) {
  return (
    <form
      ref={formRef}
      data-expanded={expanded ? 'true' : 'false'}
      {...form}
      className={cn(
        // Shut, the radius is half the 50px pill; open, 24px, concentric with the 32px circles 8px in (16 + 8).
        // No panning from the card: with the keyboard up, iOS would drag the whole page by it.
        // Frosted glass in both states (index.css): what scrolls under the card shows through it, blurred. Its
        // transitions are there too, with the shut row's growth under a finger.
        'phone-composer-glass relative isolate touch-pinch-zoom overflow-clip',
        expanded
          ? 'smooth-surface p-px rounded-[24px] shadow-(--shadow-composer) [--smooth-r:24px]'
          : 'rounded-[25px] border',
        className,
      )}
    >
      <span data-composer-press="" aria-hidden="true" />
      <div
        className={cn(
          'grid transition-[grid-template-rows] duration-(--composer-expand-ms,400ms) ease-(--ease-settle) motion-reduce:transition-none',
          // Shut, the message lies over the row, unseen: the row takes the taps.
          expanded ? 'grid-rows-[1fr]' : 'pointer-events-none grid-rows-[0fr]',
        )}
      >
        {/* Not clipped here: the stand-in belongs to this area and shows in the row while it is shut. The card clips. */}
        <div className="min-h-0">
          <div data-focus-text className="px-3.5 pt-3">
            {/* Shut, the project and the rest are out of reach; only the message stays focusable. They take no room
                either, so the stand-in starts from the card's top edge. */}
            {top ? (
              <div
                inert={expanded ? undefined : true}
                aria-hidden={expanded ? undefined : true}
                className={cn(
                  'grid transition-[grid-template-rows,opacity] duration-(--composer-expand-ms,400ms) ease-(--ease-settle) motion-reduce:transition-opacity motion-reduce:duration-150',
                  expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
                )}
              >
                <div className="min-h-0 overflow-hidden">{top}</div>
              </div>
            ) : null}
            {/* Shut: past the 32px circle and its gap, and centered in the 48px row at any text size. */}
            <div
              className={cn(
                'relative text-(length:--prose-size) leading-[1.3] transition-[translate] duration-(--composer-expand-ms,400ms) ease-(--ease-settle) motion-reduce:transition-none',
                expanded ? 'translate-0' : 'translate-x-9 translate-y-[calc(0.75rem-0.65em)]',
              )}
            >
              <div
                className={cn(
                  'transition-opacity duration-150 ease-(--ease-continuity)',
                  expanded ? 'opacity-100' : 'opacity-0',
                )}
              >
                {message}
              </div>
              <span
                data-composer-stand-in=""
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute top-0 left-0 truncate text-muted-foreground',
                  // Shut, it stops short of the send circle.
                  expanded ? 'max-w-full' : 'max-w-[calc(100%-4.5rem)]',
                )}
              >
                {placeholder}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* The row's gaps and empty middle count as the message: a tap there focuses it (data-focus-text). It lies over
          the message area, which reaches down into it until the card is open. */}
      <div data-slot="composer-toolbar" data-focus-text className="relative flex h-12 items-center gap-2 px-2">
        {plus}
        <div data-focus-text className="relative flex min-w-0 flex-1 items-center self-stretch">
          {/* The shut row's control: the whole empty middle. Its words are the stand-in's. */}
          <button
            type="button"
            data-new-chat-bar={expanded ? undefined : ''}
            tabIndex={expanded ? -1 : undefined}
            aria-hidden={expanded || undefined}
            aria-label={placeholder}
            onClick={onOpen}
            className={cn('absolute inset-0 outline-none', expanded && 'pointer-events-none')}
          />
          {picker ? (
            <div
              inert={expanded ? undefined : true}
              className={cn(
                'flex max-w-full min-w-0 origin-left items-center gap-1 transition-[opacity,scale] ease-(--ease-continuity) motion-reduce:scale-100 motion-reduce:delay-0',
                // In after the stand-in has risen past it, out before the stand-in is back.
                expanded
                  ? 'scale-100 opacity-100 delay-90 duration-200 motion-reduce:duration-150'
                  : 'pointer-events-none scale-95 opacity-0 duration-80 motion-reduce:duration-0',
              )}
            >
              {picker}
            </div>
          ) : null}
        </div>
        {sendButton}
      </div>
    </form>
  )
}

/** The row's leading 32px circle, with a 44px hit area. It has a fill at rest, so it presses a step past the usual wash. */
export function PhonePlusButton({
  label,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'aria-label' | 'children'> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className={cn(
        'press-grow relative flex size-8 shrink-0 items-center justify-center rounded-full bg-control-fill text-muted-foreground after:absolute after:-inset-1.5 active:bg-foreground/20 aria-expanded:bg-foreground/20',
        className,
      )}
    >
      <PlusLarge className="size-4" strokeWidth={2.75} />
    </button>
  )
}
