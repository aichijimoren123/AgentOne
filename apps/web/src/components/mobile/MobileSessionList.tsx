import { useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, Search, SlidersHorizontal } from 'lucide-react'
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
import { PhoneSessionSearch } from './PhoneSessionSearch'
import { groupPhoneSessions } from './session-list-view'

type MobileSessionListProps = {
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
}

/**
 * One workspace's chats. The large title is the workspace name. Back returns to the workspaces
 * page. Search and Customize are sheets. The composer is the single card at the bottom.
 */
export function MobileSessionList({ searchOpen, onSearchOpenChange }: MobileSessionListProps) {
  const { projects, sessions, sessionsLoaded, openSession, setNewChatProject } = useChat()
  const route = useHashRoute()
  const now = useNow()
  const { prefs, update } = usePhoneSessionPrefs()
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [newChatOpen, setNewChatOpen] = useState(newChatEntryOpen)
  // The shell can open search (⌘K). The sheet also opens from the button, so this page keeps the
  // open flag and tells the shell when it changes.
  const [searching, setSearching] = useState(searchOpen)
  const [openedFromShell, setOpenedFromShell] = useState(searchOpen)
  if (searchOpen !== openedFromShell) {
    setOpenedFromShell(searchOpen)
    if (searchOpen) setSearching(true)
  }

  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const projectId = route.name === 'chat' ? route.projectId : undefined
  useEffect(() => {
    if (projectId) setNewChatProject(projectId)
  }, [projectId, setNewChatProject])

  function setSearchOpen(open: boolean) {
    setSearching(open)
    onSearchOpenChange(open)
  }
  const terminalId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
  const project = projectId ? projects.find((item) => item.id === projectId) : undefined
  const listed = projectId ? sessions.filter((session) => session.projectId === projectId) : sessions
  const title = project?.name ?? listed[0]?.projectName ?? 'Chats'
  const groups = groupPhoneSessions(listed, prefs.groupBy, now)

  function openChat(id: string) {
    setSearchOpen(false)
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
      <div data-phone-list-behind="" inert={newChatOpen ? true : undefined} className="flex min-h-0 flex-1 flex-col">
        <header className="flex items-center px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))]">
          <PhoneCircleButton label="Back" onClick={backToWorkspaces}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
          <div className="ml-auto flex items-center">
            <PhoneCircleButton label="Search" onClick={() => setSearchOpen(true)}>
              <Search className="size-[18px]" aria-hidden="true" />
            </PhoneCircleButton>
            <PhoneCircleButton label="Customize" onClick={() => setCustomizeOpen(true)}>
              <SlidersHorizontal className="size-[18px]" aria-hidden="true" />
            </PhoneCircleButton>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto pb-32">
          <h1 className="px-4 pt-2 pb-3 text-large-title font-medium tracking-tight font-stretch-normal text-foreground">
            {title}
          </h1>
          {!sessionsLoaded && listed.length === 0 ? (
            <p className="px-4 py-6 text-subhead text-muted-foreground">Loading…</p>
          ) : null}
          {sessionsLoaded && listed.length === 0 ? (
            <p className="px-4 py-6 text-subhead text-muted-foreground">No chats in this workspace yet.</p>
          ) : null}
          {groups.map((group) => {
            const shut = collapsed.has(group.id)
            return (
              <section key={group.id} aria-label={group.label || undefined}>
                {group.label ? (
                  <button
                    type="button"
                    aria-expanded={!shut}
                    onClick={() => toggleGroup(group.id)}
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

      <PhoneNewChat open={newChatOpen} onOpenChange={setNewChatOpen} />
      <PhoneSessionSearch
        open={searching}
        onOpenChange={setSearchOpen}
        sessions={listed}
        now={now}
        showWorkspace={prefs.showWorkspace}
        showUpdated={prefs.showUpdated}
        onSelect={openChat}
      />
      <PhoneSessionCustomize open={customizeOpen} onOpenChange={setCustomizeOpen} prefs={prefs} onChange={update} />
    </div>
  )
}
