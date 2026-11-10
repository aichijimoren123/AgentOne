import { formatAge } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { Session } from '@/types'

type SessionItemProps = {
  session: Session
  now: number
  active: boolean
  onSelect: (id: string) => void
}

export function SessionItem({ session, now, active, onSelect }: SessionItemProps) {
  const working = session.status === 'working'

  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      title={session.title}
      onClick={() => onSelect(session.id)}
      className={cn(
        'flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[14px] transition-colors',
        active ? 'bg-sidebar-accent' : 'hover:bg-black/[0.04]',
      )}
    >
      <span
        aria-hidden="true"
        className={cn('size-1.5 shrink-0 rounded-full', working ? 'animate-pulse bg-sky-500' : 'bg-foreground/20')}
      />
      <span className="min-w-0 flex-1 truncate">{session.title}</span>
      {working ? <span className="sr-only">(working)</span> : null}
      <time
        dateTime={new Date(session.updatedAt).toISOString()}
        className="shrink-0 text-xs text-muted-foreground tabular-nums"
      >
        {formatAge(session.updatedAt, now)}
      </time>
    </button>
  )
}
