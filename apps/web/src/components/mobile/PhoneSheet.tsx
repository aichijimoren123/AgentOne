import type { ReactNode } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import { X } from 'lucide-react'
import { useSquircle } from '@/lib/squircle'
import { cn } from '@/lib/utils'
import { PhoneCircleButton } from './phone-controls'

type PhoneSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Replaces the circular Close on the left: a Back on a sheet's second page. */
  leading?: ReactNode
  /** At the right of the title: Done on a sheet's second page. */
  action?: ReactNode
  /**
   * `medium` (Search, Customize, +) is about 75% of the screen; `large` (Settings) about 92%, leaving a strip
   * of the dimmed page above it. `grouped` puts white cards on the grouped background, like iOS Settings.
   */
  size?: 'medium' | 'large'
  surface?: 'popover' | 'grouped'
  children: ReactNode
}

/**
 * Search, Customize, the + sheet, and Settings. The visible sheet is about 75% (or 92%) of the screen, so the
 * dimmed page stays visible above it. Rounded top, circular close, and drag-to-dismiss. Opaque fill, hairline circle.
 */
export function PhoneSheet({
  open,
  onOpenChange,
  title,
  leading,
  action,
  size = 'medium',
  surface = 'popover',
  children,
}: PhoneSheetProps) {
  // Continuous top corners (lib/squircle.ts); the sheet sits on the scrim, with no edge or lift of its own.
  const sheet = useSquircle<HTMLDivElement>({ radius: 28, corners: { bottomLeft: 0, bottomRight: 0 } })
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.VirtualKeyboardProvider>
        <Drawer.Portal>
          <Drawer.Backdrop className="fixed inset-0 min-h-dvh bg-black opacity-[calc(0.35*(1-var(--drawer-swipe-progress)))] transition-opacity duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] motion-reduce:duration-150 motion-reduce:data-ending-style:duration-150 supports-[-webkit-touch-callout:none]:absolute" />
          <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
            <Drawer.Popup
              ref={sheet}
              data-phone-sheet={title}
              className={cn(
                '-mb-12 flex w-full flex-col rounded-t-[28px] pb-[calc(env(safe-area-inset-bottom,0px)+3rem)] text-foreground outline-none [transform:translateY(var(--drawer-swipe-movement-y))] transition-transform duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:select-none data-starting-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] motion-reduce:[transform:none] motion-reduce:transition-opacity motion-reduce:duration-150 motion-reduce:data-starting-style:[transform:none] motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:[transform:none] motion-reduce:data-ending-style:opacity-0 motion-reduce:data-ending-style:duration-150',
                size === 'large' ? 'h-[calc(92dvh+3rem)]' : 'h-[calc(75dvh+3rem)]',
                surface === 'grouped' ? 'bg-grouped' : 'bg-popover',
              )}
            >
              <div className="relative flex h-14 shrink-0 items-center px-2">
                {leading ?? (
                  <PhoneCircleButton label="Close" onClick={() => onOpenChange(false)}>
                    <X className="size-5" aria-hidden="true" />
                  </PhoneCircleButton>
                )}
                <Drawer.Title className="pointer-events-none absolute inset-x-24 truncate text-center text-headline">
                  {title}
                </Drawer.Title>
                {action ? <div className="ml-auto pr-1">{action}</div> : null}
              </div>
              <Drawer.Content className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.VirtualKeyboardProvider>
    </Drawer.Root>
  )
}
