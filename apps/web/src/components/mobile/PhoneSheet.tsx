import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import { X } from 'lucide-react'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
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
  /** `grouped` puts white cards on the grouped background, like iOS Settings. */
  surface?: 'popover' | 'grouped'
  /** Changing this key while open slides the inner page horizontally and resets scroll to the top. */
  pageKey?: string
  /** Subpage transition direction ('forward' enters from right, 'back' enters from left). */
  pageDirection?: 'forward' | 'back'
  children: ReactNode
}

function slidePage(element: HTMLElement | null, distance: number, duration: number) {
  if (!element || typeof element.animate !== 'function') return
  const reduced = prefersReducedMotion()
  const existing = element.getAnimations?.() ?? []
  let fromOpacity = 0
  let fromX = reduced ? 0 : distance
  if (existing.some((animation) => animation.playState === 'running')) {
    const style = getComputedStyle(element)
    const opacity = Number(style.opacity)
    if (Number.isFinite(opacity)) fromOpacity = opacity
    if (!reduced && typeof DOMMatrix === 'function') {
      const currentX = new DOMMatrix(style.transform).m41
      // Only carry over current offset when continuing in the same direction; a reversal should enter from its own side.
      if (Math.sign(currentX) === Math.sign(distance)) fromX = currentX
    }
  }
  for (const animation of existing) animation.cancel()
  const animation = element.animate(
    [
      { opacity: fromOpacity, transform: reduced ? 'none' : `translate3d(${fromX}px, 0, 0)` },
      { opacity: 1, transform: 'none' },
    ],
    {
      duration: reduced ? 150 : duration,
      easing: reduced ? 'ease' : 'cubic-bezier(0.32, 0.72, 0, 1)',
      fill: 'both',
    },
  )
  animation.onfinish = () => animation.cancel()
}

/**
 * Search, Customize, the + sheet, Settings, and the other phone sheets. Every one is the same height, about 92%
 * of the screen, leaving a strip of the dimmed page above it. Rounded top, circular close, and drag-to-dismiss.
 * Opaque fill, hairline circle.
 */
export function PhoneSheet({
  open,
  onOpenChange,
  title,
  leading,
  action,
  surface = 'popover',
  pageKey,
  pageDirection = 'forward',
  children,
}: PhoneSheetProps) {
  const contentRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const lastPage = useRef<{ open: boolean; pageKey?: string }>({ open, pageKey })

  useLayoutEffect(() => {
    const prev = lastPage.current
    lastPage.current = { open, pageKey }
    if (!open || !prev.open || pageKey === undefined || prev.pageKey === pageKey) return
    contentRef.current?.scrollTo(0, 0)
    const sign = pageDirection === 'back' ? -1 : 1
    slidePage(bodyRef.current, sign * 24, 320)
    slidePage(titleRef.current, sign * 8, 220)
  }, [open, pageKey, pageDirection])

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.VirtualKeyboardProvider>
        <Drawer.Portal>
          <Drawer.Backdrop className="fixed inset-0 min-h-dvh bg-black opacity-[calc(0.35*(1-var(--drawer-swipe-progress)))] transition-opacity duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] motion-reduce:duration-150 motion-reduce:data-ending-style:duration-150 supports-[-webkit-touch-callout:none]:absolute" />
          <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
            <Drawer.Popup
              data-phone-sheet={title}
              className={cn(
                '-mb-12 flex h-[calc(92dvh+3rem)] w-full flex-col rounded-t-[28px] pb-[calc(env(safe-area-inset-bottom,0px)+3rem)] text-foreground outline-none [transform:translateY(var(--drawer-swipe-movement-y,0px))] transition-transform duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:duration-0 data-swiping:select-none data-starting-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] motion-reduce:[transform:none] motion-reduce:transition-opacity motion-reduce:duration-150 motion-reduce:data-starting-style:[transform:none] motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:[transform:none] motion-reduce:data-ending-style:opacity-0 motion-reduce:data-ending-style:duration-150',
                surface === 'grouped' ? 'bg-grouped' : 'bg-popover',
              )}
            >
              <div className="relative flex h-14 shrink-0 items-center px-2">
                {leading ?? (
                  <PhoneCircleButton label="Close" onClick={() => onOpenChange(false)}>
                    <X className="size-5" aria-hidden="true" />
                  </PhoneCircleButton>
                )}
                <Drawer.Title
                  ref={titleRef}
                  className="pointer-events-none absolute inset-x-24 truncate text-center text-headline"
                >
                  {title}
                </Drawer.Title>
                {action ? <div className="ml-auto pr-1">{action}</div> : null}
              </div>
              <Drawer.Content
                ref={contentRef}
                className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
              >
                <div ref={bodyRef}>{children}</div>
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.VirtualKeyboardProvider>
    </Drawer.Root>
  )
}
