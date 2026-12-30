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
  /** Slides in beside the send button once open (the model picker). */
  picker?: ReactNode
  /** The row's trailing circle: send, or stop. */
  sendButton: ReactNode
}

/**
 * Every phone composer's one surface (DESIGN.md → Phone → Composer). Shut, it is a single 48px row: the leading
 * circle, a stand-in for the message, and send. Open, the card grows upward: the message area opens above
 * the row (grid row 0fr → 1fr), the stand-in fades out, and the picker slides in beside send. The circles
 * never move. The radius steps from 25px (half the pill) to 24px (concentric with the circles), with continuous
 * corners once open (a capsule keeps round ends). They are pure CSS, resolved in layout (smooth-corners.css), so a
 * new line or the keyboard can never leave the card's bottom edge a frame behind.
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
        // Frosted glass in both states (index.css): what scrolls under the card shows through it, blurred.
        'phone-composer-glass relative isolate touch-pinch-zoom overflow-hidden transition-[border-radius,box-shadow] duration-(--composer-expand-ms,300ms) ease-(--ease-continuity) motion-reduce:transition-none',
        expanded
          ? 'smooth-surface p-px rounded-[24px] shadow-(--shadow-composer) [--smooth-r:24px]'
          : 'rounded-[25px] border',
        className,
      )}
    >
      <span data-composer-press="" aria-hidden="true" />
      <div
        className={cn(
          'grid transition-[grid-template-rows] duration-(--composer-expand-ms,300ms) ease-(--ease-continuity) motion-reduce:transition-none',
          expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            data-focus-text
            className={cn(
              'px-3.5 pt-3 transition-[opacity,translate] duration-(--composer-expand-ms,300ms) ease-(--ease-continuity) motion-reduce:translate-y-0 motion-reduce:transition-opacity motion-reduce:duration-150',
              expanded ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
            )}
          >
            {/* Shut, the project and the rest are out of reach; only the message stays focusable. */}
            {top ? (
              <div inert={expanded ? undefined : true} aria-hidden={expanded ? undefined : true}>
                {top}
              </div>
            ) : null}
            {message}
          </div>
        </div>
      </div>

      {/* The row's gaps and empty middle count as the message: a tap there focuses it (data-focus-text). */}
      <div data-slot="composer-toolbar" data-focus-text className="flex h-12 items-center gap-1 px-2">
        {plus}
        <div data-focus-text className="relative flex min-w-0 flex-1 items-center self-stretch">
          <button
            type="button"
            data-new-chat-bar={expanded ? undefined : ''}
            tabIndex={expanded ? -1 : undefined}
            aria-hidden={expanded || undefined}
            onClick={onOpen}
            className={cn(
              'absolute inset-0 truncate px-1.5 text-left text-body text-muted-foreground outline-none transition-opacity ease-(--ease-continuity) motion-reduce:delay-0 motion-reduce:duration-150',
              expanded ? 'pointer-events-none opacity-0 duration-150' : 'opacity-100 delay-150 duration-200',
            )}
          >
            {placeholder}
          </button>
          {picker ? (
            <div
              inert={expanded ? undefined : true}
              className={cn(
                'ml-auto flex min-w-0 transition-[opacity,translate] ease-(--ease-continuity) motion-reduce:translate-x-0 motion-reduce:delay-0 motion-reduce:duration-150',
                expanded
                  ? 'translate-x-0 opacity-100 delay-75 duration-(--composer-expand-ms,300ms)'
                  : 'pointer-events-none translate-x-2 opacity-0 duration-150',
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
        'relative flex size-8 shrink-0 items-center justify-center rounded-full bg-control-fill text-muted-foreground transition-colors after:absolute after:-inset-1.5 active:bg-foreground/20 active:duration-0 aria-expanded:bg-foreground/20',
        className,
      )}
    >
      <PlusLarge className="size-4" strokeWidth={2} />
    </button>
  )
}
