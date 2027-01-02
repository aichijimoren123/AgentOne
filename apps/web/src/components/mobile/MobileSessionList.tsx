import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, SlidersHorizontal } from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import {
  backToWorkspaces,
  MOBILE_STACK_STATE,
  navigate,
  sessionRoutePath,
  useHashRoute,
  newChatEntryOpen,
} from '@/hooks/use-hash-route'
import { useNow } from '@/hooks/use-now'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { PhoneCircleButton } from './phone-controls'
import { PhoneNewChat } from './PhoneNewChat'
import { usePhoneSessionPrefs } from './phone-session-prefs'
import { PhoneSessionCustomize } from './PhoneSessionCustomize'
import { PhoneSessionRow } from './PhoneSessionRow'
import { useKeyboardInset } from '@/hooks/use-keyboard-inset'
import { groupPhoneSessions } from './session-list-view'

type MobileSessionListProps = {
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
}

/** Search the whole workspace without changing the agent chosen for New Chat. */
export function MobileSessionList({ searchOpen, onSearchOpenChange }: MobileSessionListProps) {
  const { projects, sessions, sessionsLoaded, openSession, setNewChatProject, native } = useChat()
  const route = useHashRoute()
  const now = useNow()
  const { prefs, update } = usePhoneSessionPrefs()
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [newChatOpen, setNewChatOpen] = useState(newChatEntryOpen)
  const [query, setQuery] = useState<string>(() => history.state?.sessionSearch ?? '')
  const needle = query.trim()
  const inset = useKeyboardInset(true)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const projectId = route.name === 'chat' ? route.projectId : undefined
  useEffect(() => {
    if (projectId) setNewChatProject(projectId)
  }, [projectId, setNewChatProject])

  const terminalId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
  const project = projectId ? projects.find((item) => item.id === projectId) : undefined
  const listed = projectId ? sessions.filter((session) => session.projectId === projectId) : sessions
  const title = project?.name ?? listed[0]?.projectName ?? 'Chats'
  const groups = groupPhoneSessions(listed, prefs.groupBy, now, needle)
  const count = groups.reduce((total, group) => total + group.sessions.length, 0)
  const scroller = useRef<HTMLDivElement>(null)
  const offset = useRef<number>(history.state?.sessionOffset ?? 0)
  useLayoutEffect(() => {
    if (scroller.current && sessionsLoaded) scroller.current.scrollTop = needle ? 0 : offset.current
  }, [sessionsLoaded, needle])

  function remember() {
    if (!needle) offset.current = scroller.current?.scrollTop ?? 0
    const { sessionOffset = 0, sessionSearch = '' } = history.state ?? {}
    if (offset.current === sessionOffset && query === sessionSearch) return
    history.replaceState({ ...history.state, sessionOffset: offset.current, sessionSearch: query }, '')
  }

  function search(value: string) {
    if (!needle && value.trim()) offset.current = scroller.current?.scrollTop ?? 0
    setQuery(value)
  }

  function changeComposer(open: boolean) {
    if (open) remember()
    setNewChatOpen(open)
  }

  function openChat(id: string) {
    remember()
    openSession(id)
    navigate(sessionRoutePath(id, terminalId, projectId), { state: MOBILE_STACK_STATE })
  }

  function toggleGroup(id: string) {
    setCollapsed((currentGroups) => {
      const next = new Set(currentGroups)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div data-phone-screen="sessions" className="relative flex h-full min-h-0 flex-col bg-grouped text-foreground">
      <div
        data-phone-list-behind=""
        style={{ marginBottom: newChatOpen ? 0 : inset }}
        inert={newChatOpen ? true : undefined}
        className="flex min-h-0 flex-1 flex-col"
      >
        <header className="flex items-center px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))]">
          <PhoneCircleButton label="Back" onClick={backToWorkspaces}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
          <div className="min-w-0 flex-1 px-2 py-1">
            <h1 className="truncate text-headline font-medium text-foreground">{title}</h1>
            <p className="truncate text-footnote text-muted-foreground" aria-live="polite">
              {native?.loading
                ? 'Updating chats…'
                : sessionsLoaded
                  ? count + (count === 1 ? ' chat' : ' chats')
                  : 'Loading…'}
            </p>
          </div>
          <PhoneCircleButton label="Customize" onClick={() => setCustomizeOpen(true)}>
            <SlidersHorizontal className="size-[18px]" aria-hidden="true" />
          </PhoneCircleButton>
        </header>

        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pb-32">
          {!sessionsLoaded && listed.length === 0 ? (
            <p className="px-4 py-6 text-subhead text-muted-foreground">Loading…</p>
          ) : null}
          {native?.error ? (
            <button type="button" className="min-h-11 px-4 text-subhead text-muted-foreground" onClick={native.refresh}>
              Codex history unavailable · Retry
            </button>
          ) : null}
          {sessionsLoaded && !native?.loading && !native?.error && count === 0 ? (
            <p className="px-4 py-6 text-center text-subhead text-muted-foreground">
              {needle ? 'No matching sessions' : 'No chats in this workspace yet.'}
            </p>
          ) : null}
          {groups.map((group) => {
            const key = needle ? 'search:' + group.id : group.id
            const shut = collapsed.has(key)
            return (
              <section key={group.id} aria-label={group.label || undefined}>
                {group.label ? (
                  <button
                    type="button"
                    aria-expanded={!shut}
                    onClick={() => toggleGroup(key)}
                    className="flex min-h-11 w-full items-center gap-1 px-4 text-left"
                  >
                    <span className="text-subhead text-muted-foreground">{group.label}</span>
                    <ChevronDown
                      className={cn(
                        'size-4 text-muted-foreground motion-safe:transition-transform',
                        shut && '-rotate-90',
                      )}
                      aria-hidden="true"
                    />
                  </button>
                ) : null}
                {shut ? null : (
                  <ul>
                    {group.sessions.map((session) => (
                      <li key={session.id}>
                        <PhoneSessionRow
                          session={session}
                          now={now}
                          showWorkspace={prefs.showWorkspace}
                          showUpdated={prefs.showUpdated}
                          onSelect={openChat}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )
          })}
        </div>
      </div>

      <PhoneNewChat
        open={newChatOpen}
        onOpenChange={changeComposer}
        search={{ label: 'Search sessions', query, onChange: search, inset, searchOpen, onSearchOpenChange }}
      />
      <PhoneSessionCustomize open={customizeOpen} onOpenChange={setCustomizeOpen} prefs={prefs} onChange={update} />
    </div>
  )
}
