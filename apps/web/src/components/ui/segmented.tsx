import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useSlidingIndicator } from '@/hooks/use-sliding-indicator'
import { cn } from '@/lib/utils'

export type SegmentedOption<T extends string> = {
  value: T
  label: ReactNode
  /** Spoken name when `label` is only an icon. */
  title?: string
  /** A choice that needs care (Full access): red when chosen. */
  caution?: boolean
}

/**
 * A row of mutually exclusive choices on a muted pill track (DESIGN.md → Settings); the chosen one is a white
 * pill. A radio group: arrow keys move the choice, and only the chosen option is in the tab order.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  value: T
  options: readonly SegmentedOption<T>[]
  onChange: (value: T) => void
  className?: string
}) {
  const groupRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useSlidingIndicator({
    containerRef: groupRef,
    activeKey: value,
    layoutKey: options.length,
    selector: '[role="radio"][aria-checked="true"]',
  })

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (!step) return
    event.preventDefault()
    const index = options.findIndex((option) => option.value === value)
    const next = options[(index + step + options.length) % options.length]
    onChange(next.value)
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    buttons[options.indexOf(next)]?.focus()
  }

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn('relative inline-flex items-center gap-0.5 rounded-(--radius-control) bg-muted p-0.5', className)}
    >
      <div
        ref={indicatorRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 z-0 rounded-(--radius-control) bg-card opacity-0 shadow-(--shadow-float) ring-1 ring-border-subtle"
      />
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.title}
            title={option.title}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              'relative z-1 inline-flex h-7 items-center justify-center gap-1.5 rounded-(--radius-control) px-3 text-[13px] whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-9 max-md:text-subhead [&_svg]:size-4',
              selected
                ? option.caution
                  ? 'text-destructive'
                  : 'text-foreground'
                : 'text-muted-foreground hoverable:hover:text-foreground active:bg-foreground/12 active:duration-0',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
