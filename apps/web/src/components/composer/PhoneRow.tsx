import { Check, ChevronRight, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * One row of a picker sheet beside the composer (Work in, Agent): an icon, a Body title, and a check (a choice) or a chevron (a page). The
 * hairline under it starts where the text does, like iOS, and the last row has none.
 */
export function PhoneRow({
  icon: Icon,
  title,
  mono,
  value,
  selected,
  opensPage = false,
  onClick,
}: {
  icon: LucideIcon
  title: string
  mono?: boolean
  /** Follows the title in mono and truncates first: the branch a page row has chosen. */
  value?: string
  /** Whether it is the choice in use. */
  selected?: boolean
  /** A row that opens the sheet's second page: a chevron at the end. */
  opensPage?: boolean
  onClick: () => void
}) {
  return (
    <li className="group">
      <button
        type="button"
        aria-pressed={opensPage ? undefined : Boolean(selected)}
        onClick={onClick}
        className="flex w-full items-stretch rounded-xl pl-3 text-left transition-colors select-none active:bg-foreground/12 active:duration-0"
      >
        <span className="flex shrink-0 items-center pr-3">
          <Icon className="size-5 text-foreground/60" aria-hidden="true" strokeWidth={1.75} />
        </span>
        <span className="flex min-h-12 min-w-0 flex-1 items-center gap-3 border-b border-border-subtle py-2.5 mr-3 group-last:border-b-0">
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <span className={cn('truncate text-body', mono && 'font-mono', value && 'shrink-0')}>{title}</span>
            {value ? <span className="min-w-0 truncate font-mono text-body text-muted-foreground">{value}</span> : null}
          </span>
          {selected ? <Check className="size-5 shrink-0 text-accent-blue" aria-hidden="true" /> : null}
          {opensPage ? (
            <ChevronRight className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
          ) : null}
        </span>
      </button>
    </li>
  )
}
