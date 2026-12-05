import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { HighlightFollower } from '@/components/ui/highlight-follower'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { cn } from '@/lib/utils'
import { groupSlashItems, type SlashItem } from './slash-commands'

const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'

type SlashMenuProps = {
  open: boolean
  items: SlashItem[]
  activeIndex: number
  query: string
  loading: boolean
  onHover: (index: number) => void
  onChoose: (item: SlashItem) => void
  onExited: () => void
}

/**
 * The list that opens above the composer while the message is a bare `/query`. The text box keeps
 * focus the whole time: arrows move, Enter or Tab picks, Escape closes (handled by the composer).
 */
export function SlashMenu({ open, items, activeIndex, query, loading, onHover, onChoose, onExited }: SlashMenuProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const motion = useRef<Animation | null>(null)
  const groups = groupSlashItems(items)
  const showHeadings = groups.length > 1
  const placement = usePlacement(listRef)

  useLayoutEffect(() => {
    const node = listRef.current
    if (!node) return
    motion.current?.cancel()
    const reduced = prefersReducedMotion()
    const shift = placement.side === 'top' ? 'translateY(8px)' : 'translateY(-8px)'
    const animation = node.animate(
      open
        ? reduced
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              { opacity: 0, transform: shift },
              { opacity: 1, transform: 'none' },
            ]
        : reduced
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              { opacity: 1, transform: 'none' },
              { opacity: 0, transform: shift },
            ],
      { duration: reduced ? 150 : open ? 180 : 160, easing: reduced ? 'ease' : EASE, fill: 'both' },
    )
    motion.current = animation
    animation.onfinish = () => {
      if (motion.current !== animation) return
      if (open) animation.cancel()
      else onExited()
    }
    // `onExited` closes over setState; re-running this effect would replay the open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, placement.side])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  let index = -1
  return (
    <div
      ref={listRef}
      id="slash-menu"
      role="listbox"
      aria-label="Commands"
      // Clicking a row must not blur the text box.
      onMouseDown={(event) => event.preventDefault()}
      style={{ maxHeight: placement.maxHeight }}
      className={cn(
        // Same width as the composer, so the same corners (--radius-composer); rows are concentric inside
        // its 6px padding. The 12px gap is wider than either panel's padding, so they read as two objects.
        'absolute inset-x-0 z-30 overflow-y-auto overscroll-contain rounded-(--radius-composer) bg-popover p-1.5 text-popover-foreground shadow-(--shadow-popover) ring-1 ring-ink/6',
        placement.side === 'top' ? 'bottom-full mb-3 origin-bottom' : 'top-full mt-3 origin-top',
      )}
    >
      <HighlightFollower selector='[role="option"][aria-selected="true"]' />
      {groups.map((group) => (
        <div key={group.label} role="group" aria-label={group.label} className="not-first:mt-1">
          {showHeadings ? (
            <div className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground select-none">
              {group.label}
            </div>
          ) : null}
          {group.items.map((item) => {
            index += 1
            const current = index
            const active = current === activeIndex
            const Icon = item.icon
            return (
              <div
                key={item.id}
                id={`slash-${item.id}`}
                role="option"
                aria-selected={active}
                aria-disabled={item.disabledReason ? true : undefined}
                data-index={current}
                onMouseMove={() => {
                  if (!active) onHover(current)
                }}
                onClick={() => onChoose(item)}
                className={cn(
                  'menu-item-in relative z-1 flex h-8 cursor-default items-center gap-2 rounded-[calc(var(--radius-composer)-6px)] px-2.5 text-sm select-none',
                  item.disabledReason ? 'opacity-45' : undefined,
                )}
                style={current < 8 ? { animationDelay: `${current * 25}ms` } : undefined}
              >
                <Icon className="size-[15px] shrink-0 text-foreground/70" aria-hidden="true" />
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="shrink-0 text-foreground">{item.label}</span>
                  {item.hint ? (
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.hint}</span>
                  ) : null}
                  <span className="min-w-0 truncate text-muted-foreground">{item.description}</span>
                </span>
              </div>
            )
          })}
        </div>
      ))}
      {items.length === 0 ? (
        <p className="px-2.5 py-2 text-[13px] text-muted-foreground">
          {loading ? 'Loading commands…' : `No commands match “/${query}”.`}
        </p>
      ) : null}
    </div>
  )
}

const MAX_HEIGHT = 360
const GAP = 16

/**
 * Opens above the composer when there is room (a chat in progress), and below it when there is not
 * (a new chat, where the box sits mid-screen). The height is capped to the space on that side.
 */
function usePlacement(ref: RefObject<HTMLElement | null>) {
  const [placement, setPlacement] = useState<{ side: 'top' | 'bottom'; maxHeight: number }>({
    side: 'top',
    maxHeight: MAX_HEIGHT,
  })

  useLayoutEffect(() => {
    const anchor = ref.current?.parentElement
    if (!anchor) return
    function measure() {
      const rect = anchor!.getBoundingClientRect()
      const viewport = window.visualViewport?.height ?? window.innerHeight
      const above = rect.top - GAP
      const below = viewport - rect.bottom - GAP
      const side = above >= Math.min(MAX_HEIGHT, 240) || above >= below ? 'top' : 'bottom'
      const maxHeight = Math.max(120, Math.min(MAX_HEIGHT, side === 'top' ? above : below))
      setPlacement((current) =>
        current.side === side && current.maxHeight === maxHeight ? current : { side, maxHeight },
      )
    }
    measure()
    window.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('resize', measure)
    }
  }, [ref])

  return placement
}
