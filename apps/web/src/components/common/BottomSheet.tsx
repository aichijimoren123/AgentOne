import type { ReactNode } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import { useSquircle } from '@/lib/squircle'
import { cn } from '@/lib/utils'

type BottomSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Pinned under the title, above the scrolling body (a search field, for example). */
  header?: ReactNode
  /** At the right of the title: a Done button for a sheet that is not a picker. */
  action?: ReactNode
  /** Extra classes for the sheet itself, such as a width cap where it also opens on a wide screen. */
  className?: string
  children: ReactNode
}

/**
 * A sheet that slides up from the bottom of the screen, for pickers on phones. Swipe down,
 * tap outside, or press Escape to close. The header stays put while the body scrolls.
 */
export function BottomSheet({ open, onOpenChange, title, header, action, className, children }: BottomSheetProps) {
  // Continuous top corners (lib/squircle.ts); a sheet has no edge or lift of its own, it sits on the scrim.
  const surface = useSquircle<HTMLDivElement>({ radius: '--radius-dialog', corners: { bottomLeft: 0, bottomRight: 0 } })
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.VirtualKeyboardProvider>
        <Drawer.Portal>
          <Drawer.Backdrop className="fixed inset-0 min-h-dvh bg-black opacity-[calc(0.25*(1-var(--drawer-swipe-progress)))] transition-opacity duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] motion-reduce:duration-150 motion-reduce:data-ending-style:duration-150 supports-[-webkit-touch-callout:none]:absolute" />
          <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
            {/* The popup extends 3rem below the screen ("bleed") so an upward overshoot never shows a gap. */}
            <Drawer.Popup
              ref={surface}
              className={cn(
                `-mb-12 flex max-h-[calc(85dvh+3rem)] w-full flex-col rounded-t-(--radius-dialog) bg-popover pb-[calc(env(safe-area-inset-bottom,0px)+3rem)] text-foreground outline-none [transform:translateY(var(--drawer-swipe-movement-y))] transition-transform duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:select-none data-starting-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] motion-reduce:[transform:none] motion-reduce:transition-opacity motion-reduce:duration-150 motion-reduce:data-starting-style:[transform:none] motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:[transform:none] motion-reduce:data-ending-style:opacity-0 motion-reduce:data-ending-style:duration-150`,
                className,
              )}
            >
              <div className="shrink-0 px-4 pt-2.5 pb-2 select-none">
                <div aria-hidden="true" className="mx-auto h-1 w-9 rounded-full bg-border-strong" />
                <div className="relative mt-3 flex min-h-9 items-center justify-center">
                  <Drawer.Title className="text-center text-headline">{title}</Drawer.Title>
                  {action ? <div className="absolute top-1/2 right-0 -translate-y-1/2">{action}</div> : null}
                </div>
                {header ? <div className="mt-3">{header}</div> : null}
              </div>
              <Drawer.Content className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
                {children}
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.VirtualKeyboardProvider>
    </Drawer.Root>
  )
}
