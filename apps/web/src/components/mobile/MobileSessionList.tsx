import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, Layers, SlidersHorizontal } from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import { runtimeIcons } from '@/components/composer/runtime-icons'
import { runtimeName, runtimeOf, useRuntimes } from '@/state/runtimes'
import type { RuntimeId } from '@/types'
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

type Filter = 'all' | RuntimeId

type MobileSessionListProps = {
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
}

/** Search and agent filters share one workspace list. Only the pencil opens the New Chat page. */
export function MobileSessionList({ searchOpen, onSearchOpenChange }: MobileSessionListProps) {
  const { projects, sessions, sessionsLoaded, openSession, setNewChatProject } = useChat()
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
  const agents = useRuntimes((state) => state.runtimes)
    .filter((agent) => agent.available)
    .map((agent) => agent.id)
  const [selected, setSelected] = useState<Filter>(() => history.state?.agentFilter ?? 'all')
  const filter = selected !== 'all' && agents.length > 1 && agents.includes(selected) ? selected : 'all'
  const listed = sessions.filter(
    (session) => (!projectId || session.projectId === projectId) && (filter === 'all' || runtimeOf(session) === filter),
  )
  const title = project?.name ?? listed[0]?.projectName ?? 'Chats'
  const groups = groupPhoneSessions(listed, prefs.groupBy, now, needle)
  const count = groups.reduce((total, group) => total + group.sessions.length, 0)
  const category = filter === 'all' ? 'All' : runtimeName(filter)

  // Keep each list's offset on this history entry. Back from a chat restores it, but a new
  // visit to the workspace starts in All. Selecting an agent never pushes a page.
  const scroller = useRef<HTMLDivElement>(null)
  const offsets = useRef<Partial<Record<Filter, number>>>(history.state?.agentOffsets ?? {})
  useLayoutEffect(() => {
    if (scroller.current && sessionsLoaded) scroller.current.scrollTop = needle ? 0 : (offsets.current[filter] ?? 0)
  }, [filter, sessionsLoaded, needle])

  function remember(next: Filter) {
    if (!needle) offsets.current[filter] = scroller.current?.scrollTop ?? 0
    if (agents.length < 2 && !query && !history.state?.sessionSearch) return
    history.replaceState(
      { ...history.state, agentFilter: next, agentOffsets: offsets.current, sessionSearch: query },
      '',
    )
  }

  function search(value: string) {
    if (!needle && value.trim()) offsets.current[filter] = scroller.current?.scrollTop ?? 0
    setQuery(value)
  }

  function changeComposer(open: boolean) {
    if (open) {
      remember(filter)
      // Browsing Codex alone shouldn't start its app-server or change the preferred agent.
      if (filter !== 'all') useRuntimes.getState().choose(filter)
    }
    setNewChatOpen(open)
  }

  function openChat(id: string) {
    remember(filter)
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
              {agents.length > 1 ? category + ' · ' : ''}
              {sessionsLoaded ? count + (count === 1 ? ' chat' : ' chats') : 'Loading…'}
            </p>
          </div>
          <PhoneCircleButton label="Customize" onClick={() => setCustomizeOpen(true)}>
            <SlidersHorizontal className="size-[18px]" aria-hidden="true" />
          </PhoneCircleButton>
        </header>

        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pb-32">
          {agents.length > 1 ? (
            <AgentFilters
              options={['all', ...agents]}
              value={filter}
              onChange={(next) => {
                remember(next)
                setSelected(next)
              }}
            />
          ) : null}
          {!sessionsLoaded && listed.length === 0 ? (
            <p className="px-4 py-6 text-subhead text-muted-foreground">Loading…</p>
          ) : null}
          {sessionsLoaded && count === 0 ? (
            <p className="px-4 py-6 text-center text-subhead text-muted-foreground">
              {needle
                ? 'No matching sessions'
                : filter === 'all'
                  ? 'No chats in this workspace yet.'
                  : `No ${category} chats in this workspace yet.`}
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

/** Only the selected filter expands, but each button keeps its name and 44px hit area. */
function AgentFilters({
  options,
  value,
  onChange,
}: {
  options: Filter[]
  value: Filter
  onChange: (id: Filter) => void
}) {
  return (
    <div role="group" aria-label="Filter chats by agent" className="sticky top-0 z-10 flex gap-2 bg-grouped px-4 py-1">
      {options.map((id) => {
        const label = id === 'all' ? 'All' : runtimeName(id)
        const Icon = id === 'all' ? Layers : runtimeIcons[id]
        const active = id === value
        return (
          <button
            key={id}
            type="button"
            aria-label={label}
            aria-pressed={active}
            onClick={() => onChange(id)}
            className={cn(
              'flex h-11 min-w-11 items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition-[flex-grow] motion-safe:duration-300 ease-(--ease-continuity)',
              active ? 'flex-[2_1_0%]' : 'flex-1',
            )}
          >
            <span
              className={cn(
                'press-grow flex h-10 w-full items-center justify-center overflow-hidden rounded-full transition-colors active:opacity-75',
                active
                  ? 'bg-accent-blue text-white dark:bg-[color-mix(in_srgb,var(--accent-blue)_77%,black)]'
                  : 'bg-control-fill text-muted-foreground',
              )}
            >
              <Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={2.25} />
              <span
                aria-hidden="true"
                className={cn(
                  'grid motion-safe:transition-[grid-template-columns,opacity] motion-safe:duration-300 ease-(--ease-continuity)',
                  active ? 'grid-cols-[1fr] opacity-100' : 'grid-cols-[0fr] opacity-0',
                )}
              >
                <span className="overflow-hidden text-headline">
                  <span className="pl-1.5">{label}</span>
                </span>
              </span>
            </span>
          </button>
        )
      })}
    </div>
  )
}
