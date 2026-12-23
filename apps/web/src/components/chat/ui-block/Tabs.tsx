import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useSlidingIndicator } from '@/hooks/use-sliding-indicator'
import { cn } from '@/lib/utils'

export type TabItem = { key: string; label: ReactNode; panel: ReactNode }

/**
 * Tabs in a ```ui block, on the same pill track as the segmented control. The choice is kept by the tab's key, so it
 * stays put while more tabs stream in, and panels stay mounted, so what was opened inside one is still open.
 */
export function Tabs({ items }: { items: TabItem[] }) {
  const id = useId()
  const [chosen, setChosen] = useState<string | null>(null)
  const active = items.find((item) => item.key === chosen) ?? items[0]
  const listRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useSlidingIndicator({
    containerRef: listRef,
    activeKey: active?.key ?? null,
    layoutKey: items.length,
    selector: '[role="tab"][aria-selected="true"]',
  })
  if (!active) return null

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const from = items.indexOf(active!)
    const to = { ArrowRight: from + 1, ArrowLeft: from - 1, Home: 0, End: items.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    const next = (to + items.length) % items.length
    setChosen(items[next]!.key)
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }

  return (
    <>
      <div className="scrollbar-none max-w-full overflow-x-auto">
        <div
          ref={listRef}
          role="tablist"
          onKeyDown={onKeyDown}
          className="relative inline-flex items-center gap-0.5 rounded-(--radius-control) bg-muted p-0.5"
        >
          <div
            ref={indicatorRef}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-0 rounded-(--radius-control) bg-card opacity-0 shadow-(--shadow-float) ring-1 ring-border-subtle"
          />
          {items.map((item) => {
            const selected = item === active
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                id={`${id}${item.key}`}
                aria-selected={selected}
                aria-controls={`${id}${item.key}-panel`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setChosen(item.key)}
                className={cn(
                  'relative z-1 inline-flex h-7 items-center rounded-(--radius-control) px-3 text-(length:--ui-text-sm) whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset touch:h-10',
                  selected ? 'text-foreground' : 'text-muted-foreground hoverable:hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            )
          })}
        </div>
      </div>
      {items.map((item) => (
        <div
          key={item.key}
          role="tabpanel"
          id={`${id}${item.key}-panel`}
          aria-labelledby={`${id}${item.key}`}
          hidden={item !== active}
          className="flex flex-col gap-3 [&[hidden]]:hidden"
        >
          {item.panel}
        </div>
      ))}
    </>
  )
}
