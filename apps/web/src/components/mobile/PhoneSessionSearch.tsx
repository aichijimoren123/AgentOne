import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import type { Session } from '@/types'
import { PhoneSessionRow } from './PhoneSessionRow'
import { PhoneSheet } from './PhoneSheet'
import { filterSessionsByTitle } from './session-list-view'

type PhoneSessionSearchProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  sessions: Session[]
  now: number
  showWorkspace: boolean
  showUpdated: boolean
  onSelect: (id: string) => void
}

/** Bottom sheet that filters this host's sessions by title. A result opens that chat. */
export function PhoneSessionSearch({
  open,
  onOpenChange,
  sessions,
  now,
  showWorkspace,
  showUpdated,
  onSelect,
}: PhoneSessionSearchProps) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const matches = filterSessionsByTitle(sessions, query)

  function changeOpen(next: boolean) {
    onOpenChange(next)
    if (!next) setQuery('')
  }

  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [open])

  return (
    <PhoneSheet open={open} onOpenChange={changeOpen} title="Search">
      <div className="px-4 pb-2">
        <label className="flex h-11 items-center gap-2 rounded-xl bg-muted px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder="Sessions..."
            aria-label="Search sessions"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[16px] text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      {matches.length === 0 ? (
        <p className="px-4 py-8 text-center text-[15px] text-muted-foreground">No matching sessions</p>
      ) : (
        <ul>
          {matches.map((session) => (
            <li key={session.id}>
              <PhoneSessionRow
                session={session}
                now={now}
                showWorkspace={showWorkspace}
                showUpdated={showUpdated}
                onSelect={onSelect}
              />
            </li>
          ))}
        </ul>
      )}
    </PhoneSheet>
  )
}
