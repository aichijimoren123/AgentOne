import { useEffect, useState } from 'react'
import { ChevronLeft, FolderPlus, Pencil, Search } from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import { backToHostList, navigate, newChatRoutePath, sessionRoutePath, useHashRoute } from '@/hooks/use-hash-route'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { useTerminals } from '@/state/terminal-context'
import type { Project, Session } from '@/types'
import { PhoneAvatar } from './PhoneToolbar'
import { PhoneCircleButton } from './phone-controls'
import { PhoneNewWorkspaceSheet } from './PhoneNewWorkspaceSheet'
import { PhoneSessionRow } from './PhoneSessionRow'
import { PhoneSessionSearch } from './PhoneSessionSearch'
import { sortSessionsByUpdated } from './session-list-view'

type PhoneHostSidebarProps = {
  open: boolean
  onClose: () => void
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
}

type WorkspaceGroup = {
  id: string
  label: string
  sessions: Session[]
}

/**
 * Phone host sidebar. About 80% of the screen, over the conversation. Back returns to the host
 * list. Workspace names are group headers; chats are plain titles under them.
 */
export function PhoneHostSidebar({ open, onClose, searchOpen, onSearchOpenChange }: PhoneHostSidebarProps) {
  const { hub, current } = useTerminals()
  const { projects, sessions, sessionsLoaded, openSession, startNewChat } = useChat()
  const route = useHashRoute()
  const [adding, setAdding] = useState(false)
  // The shell can open search (⌘K). The button opens it too, so this keeps its own flag and tells
  // the shell when that changes. A parent that stays false does not force the sheet shut.
  const [searching, setSearching] = useState(searchOpen)
  const [openedFromShell, setOpenedFromShell] = useState(searchOpen)
  if (searchOpen !== openedFromShell) {
    setOpenedFromShell(searchOpen)
    if (searchOpen) setSearching(true)
  }

  function setSearchOpen(next: boolean) {
    setSearching(next)
    onSearchOpenChange(next)
  }
  const terminalId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
  const hostName = current?.label ?? ''
  const groups = groupsFor(projects, sessions)
  const showEmpty = sessionsLoaded && projects.length === 0 && sessions.length === 0

  function openChat(id: string) {
    const session = sessions.find((item) => item.id === id)
    setSearchOpen(false)
    openSession(id)
    navigate(sessionRoutePath(id, terminalId, session?.projectId), {
      replace: true,
      state: history.state,
      transition: false,
    })
    onClose()
  }

  function newChat() {
    startNewChat()
    navigate(newChatRoutePath(terminalId), { replace: true, state: history.state, transition: false })
    onClose()
  }

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      const root = document.querySelector('[data-phone-sidebar]')
      if (!(root instanceof HTMLElement) || root.getAttribute('data-open') !== 'true') return
      root.querySelector<HTMLButtonElement>('button[aria-label="Back"]')?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  return (
    <>
      <div
        data-phone-sidebar=""
        data-open={open ? 'true' : 'false'}
        aria-hidden={open ? undefined : true}
        inert={open ? undefined : true}
        className={cn(
          'absolute inset-0 z-30 flex transform-gpu transition-transform duration-[320ms] ease-(--ease-continuity) motion-reduce:transition-none',
          open ? 'translate-x-0' : 'pointer-events-none -translate-x-full',
        )}
      >
        <aside
          aria-label="Sidebar"
          className="flex h-full w-[80%] min-w-0 shrink-0 flex-col border-r border-[#e4e4e4] bg-[#fcfcfc] text-[#1a1a1a]"
        >
          <header className="flex items-center gap-1 pr-2 pl-2 pt-[max(4px,env(safe-area-inset-top,0px))]">
            {hub ? (
              <PhoneCircleButton label="Back" onClick={backToHostList}>
                <ChevronLeft className="size-5" aria-hidden="true" />
              </PhoneCircleButton>
            ) : (
              <div className="w-2 shrink-0" />
            )}
            {hub ? (
              <h1
                data-host-name=""
                className="min-w-0 flex-1 truncate text-[17px] leading-6 font-normal text-[#141414]"
              >
                {hostName}
              </h1>
            ) : (
              <div className="min-w-0 flex-1" />
            )}
            <PhoneCircleButton label="Search" onClick={() => setSearchOpen(true)}>
              <Search className="size-[18px]" aria-hidden="true" />
            </PhoneCircleButton>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2 pb-2">
            {!sessionsLoaded && sessions.length === 0 ? (
              <p className="px-5 py-6 text-[15px] text-[#8a8a8e]">Loading…</p>
            ) : null}
            {showEmpty ? <p className="px-5 py-6 text-[15px] text-[#8a8a8e]">No workspaces on this host yet.</p> : null}
            {groups.map((group) => (
              <section key={group.id} aria-labelledby={`phone-workspace-${group.id}`} className="pt-3">
                <h2
                  id={`phone-workspace-${group.id}`}
                  className="px-5 pb-1 text-[15px] leading-5 font-normal text-[#6f6f6f]"
                >
                  {group.label}
                </h2>
                {group.sessions.length > 0 ? (
                  <ul>
                    {group.sessions.map((session) => (
                      <li key={session.id}>
                        <PhoneSessionRow session={session} onSelect={openChat} />
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))}
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="mt-2 flex h-[48px] w-full items-center gap-3 px-5 text-left text-[17px] font-normal text-[#8a8a8e] active:bg-black/4"
            >
              <FolderPlus className="size-[22px] shrink-0 text-[#c5c5c8]" aria-hidden="true" strokeWidth={1.75} />
              Add Workspace
            </button>
          </div>

          <footer className="flex items-center justify-between px-2 pt-1 pb-[max(6px,env(safe-area-inset-bottom,0px))]">
            <PhoneCircleButton label="New chat" onClick={newChat}>
              <Pencil className="size-[18px]" aria-hidden="true" />
            </PhoneCircleButton>
            <PhoneAvatar />
          </footer>
        </aside>
        <button type="button" aria-label="Close sidebar" className="h-full w-[20%] shrink-0" onClick={onClose} />
      </div>
      <PhoneSessionSearch open={searching} onOpenChange={setSearchOpen} sessions={sessions} onSelect={openChat} />
      <PhoneNewWorkspaceSheet open={adding} onOpenChange={setAdding} />
    </>
  )
}

/** Every workspace, in server order, then chats whose workspace is missing from that list. */
function groupsFor(projects: Project[], sessions: Session[]): WorkspaceGroup[] {
  const byProject = new Map<string, Session[]>()
  for (const session of sortSessionsByUpdated(sessions)) {
    const list = byProject.get(session.projectId)
    if (list) list.push(session)
    else byProject.set(session.projectId, [session])
  }
  const seen = new Set(projects.map((project) => project.id))
  const groups: WorkspaceGroup[] = projects.map((project) => ({
    id: project.id,
    label: project.name,
    sessions: byProject.get(project.id) ?? [],
  }))
  for (const [id, list] of byProject) {
    if (seen.has(id)) continue
    groups.push({ id, label: list[0]?.projectName || id, sessions: list })
  }
  return groups
}
