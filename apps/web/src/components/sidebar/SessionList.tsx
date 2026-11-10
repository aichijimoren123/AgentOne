import { useNow } from '@/hooks/use-now'
import { groupByRecency } from '@/lib/time'
import { useChat } from '@/state/chat-context'
import { SessionItem } from './SessionItem'

type SessionListProps = {
  query: string
  onSelect: (id: string) => void
}

/** Chat history grouped into Today / Last 30 Days / Older. */
export function SessionList({ query, onSelect }: SessionListProps) {
  const { sessions, sessionsLoaded, activeSessionId } = useChat()
  const now = useNow()

  const needle = query.trim().toLowerCase()
  const visible = needle
    ? sessions.filter((session) => `${session.title} ${session.projectName}`.toLowerCase().includes(needle))
    : sessions
  const groups = groupByRecency(visible, now)

  if (!sessionsLoaded) return <div className="flex-1" />

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {groups.length === 0 ? (
        <p className="px-3 py-6 text-[13px] text-muted-foreground">
          {needle ? `No chats match “${query.trim()}”.` : 'Your chats will show up here.'}
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.key} aria-labelledby={`chats-${group.key}`} className="mt-6">
            <h2 id={`chats-${group.key}`} className="px-3 pb-1.5 text-[13px] text-muted-foreground">
              {group.label}
            </h2>
            <ul className="flex flex-col gap-px">
              {group.items.map((session) => (
                <li key={session.id}>
                  <SessionItem
                    session={session}
                    now={now}
                    active={session.id === activeSessionId}
                    onSelect={onSelect}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}
