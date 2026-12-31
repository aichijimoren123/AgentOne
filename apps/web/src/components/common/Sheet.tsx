import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import { X } from 'lucide-react'
import { PhoneCircleButton } from '@/components/mobile/phone-controls'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { cn } from '@/lib/utils'

type SheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Replaces the circular Close on the left: a Back on a sheet's second page. */
  leading?: ReactNode
  /** The Close circle's accessible name, where the sheet needs a more specific one ("Close queue"). */
  closeLabel?: string
  /** At the right of the title: Done, or a page's own button (Save, Add). */
  action?: ReactNode
  /** Pinned under the title, above the scrolling body: a search field, a segmented choice. */
  header?: ReactNode
  /** `grouped` puts white cards on the grouped background, like iOS Settings. */
  surface?: 'popover' | 'grouped'
  /** Changing this key while open slides the inner page horizontally and resets scroll to the top. */
  pageKey?: string
  /** Subpage transition direction ('forward' enters from right, 'back' enters from left). */
  pageDirection?: 'forward' | 'back'
  /** Extra classes for the sheet itself, such as a width cap where it also opens on a wide screen. */
  className?: string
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
 * Every bottom sheet (DESIGN.md → Phone → Sheets): the big ones (Search, Settings, the composer's +, Changes) and
 * the pickers (Permissions, Model, Work in, Queue) alike. On a phone it is about 92% of the screen, leaving a strip
 * of the dimmed page above it, so its rows sit above the keyboard and a search never shrinks it; on a wide screen
 * (Queue) it fits its rows, up to 85%.
 *
 * The title bar is one margin from the sheet's top and sides (`--sheet-inset`: 16px, 20px on the large phones): a
 * 44px circular Close on the left (or Back), the title centered on it, Done or a page's button on the right. The
 * content starts at the same margin, so its rows line up under the Close. No grabber: the sheet has one height,
 * and a swipe down still closes it. Opaque fill, `28px` top corners.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  leading,
  closeLabel = 'Close',
  action,
  header,
  surface = 'popover',
  pageKey,
  pageDirection = 'forward',
  className,
  children,
}: SheetProps) {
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
            {/* The popup extends 3rem below the screen ("bleed") so an upward overshoot never shows a gap. */}
            <Drawer.Popup
              data-phone-sheet={title}
              data-surface={surface}
              className={cn(
                'smooth-clip-top -mb-12 flex h-[calc(92dvh+3rem)] w-full flex-col rounded-t-(--radius-sheet) pb-[calc(env(safe-area-inset-bottom,0px)+3rem)] text-foreground outline-none md:h-auto md:max-h-[calc(85dvh+3rem)] [transform:translateY(var(--drawer-swipe-movement-y,0px))] transition-transform duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:duration-0 data-swiping:select-none data-starting-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] motion-reduce:[transform:none] motion-reduce:transition-opacity motion-reduce:duration-150 motion-reduce:data-starting-style:[transform:none] motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:[transform:none] motion-reduce:data-ending-style:opacity-0 motion-reduce:data-ending-style:duration-150',
                surface === 'grouped' ? 'bg-grouped' : 'bg-popover',
                className,
              )}
            >
              <div
                data-slot="sheet-bar"
                className="relative flex shrink-0 items-center gap-2 px-sheet pt-sheet pb-2 select-none [--phone-circle:2.75rem]"
              >
                {leading ?? (
                  <PhoneCircleButton label={closeLabel} onClick={() => onOpenChange(false)}>
                    <X className="size-5" aria-hidden="true" />
                  </PhoneCircleButton>
                )}
                <Drawer.Title
                  ref={titleRef}
                  className="pointer-events-none absolute inset-x-[calc(var(--sheet-inset)+5rem)] top-sheet h-11 truncate text-center text-headline leading-11"
                >
                  {title}
                </Drawer.Title>
                {action ? <div className="ml-auto flex items-center">{action}</div> : null}
              </div>
              {header ? <div className="shrink-0 px-sheet pb-2">{header}</div> : null}
              <Drawer.Content
                ref={contentRef}
                data-slot="sheet-body"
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
