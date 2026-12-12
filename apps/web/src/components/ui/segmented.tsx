import type { KeyboardEvent, ReactNode } from 'react'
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
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn('inline-flex items-center gap-0.5 rounded-(--radius-control) bg-muted p-0.5', className)}
    >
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
              'inline-flex h-7 items-center justify-center gap-1.5 rounded-(--radius-control) px-3 text-[13px] whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-9 max-md:text-subhead [&_svg]:size-4',
              selected
                ? cn(
                    'bg-card shadow-(--shadow-float) ring-1 ring-border-subtle',
                    option.caution ? 'text-destructive' : 'text-foreground',
                  )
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
