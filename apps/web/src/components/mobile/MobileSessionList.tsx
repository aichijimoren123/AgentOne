import { useState } from 'react'
import {
  ArrowLeft,
  Blocks,
  Check,
  ChevronsUpDown,
  Folder,
  GitPullRequestArrow,
  LogOut,
  Monitor,
  Plus,
  Search,
  Settings,
  SquarePen,
} from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import { Logo } from '@/components/brand/Logo'
import { AddTerminalForm } from '@/components/terminals/AddTerminalForm'
import { OnlineDot } from '@/components/terminals/TerminalSwitcher'
import { SessionListHeader } from '@/components/sidebar/SessionListHeader'
import { SessionSearch } from '@/components/sidebar/SessionSearch'
import { SidebarNavItem } from '@/components/sidebar/SidebarNavItem'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { MOBILE_STACK_STATE, navigate, newChatRoutePath, sessionRoutePath, useHashRoute } from '@/hooks/use-hash-route'
import { useNow } from '@/hooks/use-now'
import { groupByProject } from '@/lib/session-groups'
import { groupByRecency } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useAuth } from '@/state/auth-context'
import { useChat } from '@/state/chat-context'
import { useSidebarPrefs } from '@/state/sidebar-prefs'
import { useTerminals } from '@/state/terminal-context'
import { MobileSessionRow } from './MobileSessionRow'

const PROJECT_PREVIEW = 5

type MobileSessionListProps = {
  searchOpen?: boolean
  onSearchOpenChange?: (open: boolean) => void
}

/**
 * Full-screen phone session list. Desktop keeps `Sidebar`; this page does not share its row markup.
 */
export function MobileSessionList({ searchOpen: controlledSearchOpen, onSearchOpenChange }: MobileSessionListProps) {
  const { activeSessionId, startNewChat, openSession, sessions, sessionsLoaded, projects } = useChat()
  const { hub, current } = useTerminals()
  const route = useHashRoute()
  const now = useNow()
  const [internalSearchOpen, setInternalSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const searchOpen = controlledSearchOpen ?? internalSearchOpen
  const terminalId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
  const grouping = useSidebarPrefs((state) => state.grouping)

  function setSearchOpen(next: boolean) {
    setInternalSearchOpen(next)
    onSearchOpenChange?.(next)
  }

  function closeSearch() {
    setSearchOpen(false)
    setQuery('')
  }

  function openNewChat(projectId?: string) {
    startNewChat(projectId)
    navigate(newChatRoutePath(terminalId), { state: MOBILE_STACK_STATE })
  }

  function selectSession(id: string) {
    navigate(sessionRoutePath(id, terminalId), { state: MOBILE_STACK_STATE })
    openSession(id)
  }

  const needle = query.trim().toLowerCase()
  const visible = needle
    ? sessions.filter((session) => `${session.title} ${session.projectName}`.toLowerCase().includes(needle))
    : sessions

  return (
    <aside
      aria-label="Chats"
      className="flex h-full w-full flex-col bg-sidebar pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] text-sidebar-foreground"
    >
      <div className="flex h-12 shrink-0 items-center justify-between pr-1 pl-4">
        <Logo className="size-[22px]" />
        <div className="flex items-center">
          <SidebarSearchButton open={searchOpen} onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))} />
          <MobileAccountButton />
        </div>
      </div>

      {hub && current ? <MobileHostSwitcher /> : null}

      <nav aria-label="Primary" className="flex flex-col gap-1 px-2 pt-3">
        <SidebarNavItem
          icon={<GitPullRequestArrow />}
          label="Code review"
          active={route.name === 'review'}
          onClick={() => navigate('/review', { state: MOBILE_STACK_STATE })}
        />
        <SidebarNavItem
          icon={<Blocks />}
          label="Plugins"
          active={route.name === 'plugins'}
          onClick={() => navigate('/plugins', { state: MOBILE_STACK_STATE })}
        />
      </nav>

      {searchOpen ? <SessionSearch value={query} onChange={setQuery} onClose={closeSearch} /> : null}

      <div className="flex min-h-0 flex-1 flex-col">
        <SessionListHeader />
        <ScrollArea
          className="min-h-0 flex-1"
          scrollbarClassName="w-2 p-0.5 opacity-0 transition-opacity data-vertical:w-2 data-hovering:opacity-100 data-scrolling:opacity-100 pointer-coarse:opacity-100 [&>[data-slot=scroll-area-thumb]]:bg-foreground/16 [&>[data-slot=scroll-area-thumb]:hover]:bg-foreground/28"
        >
          <div className="px-2 pb-4">
            {!sessionsLoaded ? null : visible.length === 0 ? (
              <p className="px-2.5 py-6 text-[15px] text-muted-foreground">
                {needle ? `No chats match “${needle}”.` : 'Your chats will show up here.'}
              </p>
            ) : grouping === 'project' ? (
              <ProjectGroups
                sessions={visible}
                projects={projects}
                now={now}
                searching={Boolean(needle)}
                activeSessionId={route.name === 'chat' ? activeSessionId : null}
                onSelect={selectSession}
                onNewChat={openNewChat}
              />
            ) : (
              groupByRecency(visible, now).map((group) => (
                <section key={group.key} aria-labelledby={`chats-${group.key}`} className="mt-6 first:mt-2">
                  <h2 id={`chats-${group.key}`} className="px-3 pb-1.5 text-[13px] font-medium text-muted-foreground">
                    {group.label}
                  </h2>
                  <ul className="flex flex-col gap-1">
                    {group.items.map((session) => (
                      <li key={session.id}>
                        <MobileSessionRow
                          session={session}
                          now={now}
                          active={route.name === 'chat' && session.id === activeSessionId}
                          onSelect={selectSession}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </div>
        </ScrollArea>
      </div>

      <div data-new-chat-bar="" className="shrink-0 px-3 pt-1 pb-3">
        <div className="rounded-(--radius-composer) bg-shell p-1 shadow-(--shadow-composer) ring-1 ring-ink/8">
          <button
            type="button"
            onClick={() => openNewChat()}
            className="flex min-h-11 w-full items-center gap-1 rounded-[calc(var(--radius-composer)-4px)] bg-card px-1.5 text-left text-[15px] text-muted-foreground shadow-(--shadow-card) ring-1 ring-ink/7 active:bg-foreground/12"
          >
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center">
              <Plus className="size-4" />
            </span>
            New chat
          </button>
        </div>
      </div>
    </aside>
  )
}

function SidebarSearchButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Search chats"
      aria-pressed={open}
      data-touch-icon=""
      onClick={onClick}
      className={cn(
        'flex size-11 items-center justify-center rounded-(--radius-control) text-muted-foreground active:bg-surface-active active:text-foreground',
        open && 'bg-surface-active text-foreground',
      )}
    >
      <Search className="size-4" aria-hidden="true" />
    </button>
  )
}

function MobileAccountButton() {
  const { me, logout } = useAuth()
  const { hub, current, select } = useTerminals()
  const email = me?.user.email ?? 'Account'
  const initial = Array.from(email.trim())[0]?.toUpperCase() ?? '?'

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={email}
            className="flex size-11 items-center justify-center rounded-full active:bg-foreground/12"
          />
        }
      >
        <span
          aria-hidden="true"
          className="flex size-8 items-center justify-center rounded-full bg-accent-blue-subtle text-xs font-semibold text-accent-blue ring-1 ring-inset ring-accent-blue/15"
        >
          {initial}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="end" sideOffset={6} className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate font-normal text-muted-foreground">
            {email} · v{me?.version ?? ''}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {hub && current ? (
          <DropdownMenuItem className="touch:min-h-11" onClick={() => select(null)}>
            <Monitor className="size-4" />
            All hosts
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem className="touch:min-h-11" onClick={() => navigate('/settings')}>
          <Settings />
          Settings
        </DropdownMenuItem>
        <DropdownMenuItem className="touch:min-h-11" variant="destructive" onClick={() => void logout()}>
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function MobileHostSwitcher() {
  const { terminals, current, select } = useTerminals()
  const [adding, setAdding] = useState(false)
  if (!current) return null

  return (
    <section aria-labelledby="sidebar-host-heading" className="px-2 pb-1">
      <h2 id="sidebar-host-heading" className="pt-1 pr-2 pb-1.5 pl-2.5 text-[13px] font-medium text-muted-foreground">
        Host
      </h2>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="flex min-h-12 w-full items-center gap-3 rounded-(--radius-card) border bg-card px-3.5 text-left text-[15px] shadow-(--shadow-float) active:bg-foreground/12"
            />
          }
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-shell text-foreground/70 ring-1 ring-inset ring-border">
            <Monitor className="size-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 truncate font-medium">{current.label}</span>
          <OnlineDot online={current.online} className={current.online ? undefined : 'bg-warning'} />
          <span className="text-[13px] text-muted-foreground">{current.online ? 'Online' : 'Offline'}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={4} className="w-64">
          <DropdownMenuItem className="touch:min-h-11" onClick={() => select(null)}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            All hosts
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Hosts</DropdownMenuLabel>
            {terminals.map((terminal) => (
              <DropdownMenuItem key={terminal.id} onClick={() => select(terminal.id)} className="touch:min-h-11 py-1.5">
                <OnlineDot online={terminal.online} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{terminal.label}</span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {terminal.online ? 'Online' : 'Offline'}
                    {terminal.platform ? ` · ${terminal.platform}` : ''}
                  </span>
                </span>
                {terminal.id === current.id ? <Check className="size-4 shrink-0 text-accent-blue" /> : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="touch:min-h-11" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden="true" />
            Add host…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>Add a host</DialogTitle>
            <DialogDescription>
              Run this one-time command on your machine to bind it to your account. Its chat history stays on it.
            </DialogDescription>
          </DialogHeader>
          <AddTerminalForm autoFocus onAdded={() => setAdding(false)} />
        </DialogContent>
      </Dialog>
    </section>
  )
}

function ProjectGroups({
  sessions,
  projects,
  now,
  searching,
  activeSessionId,
  onSelect,
  onNewChat,
}: {
  sessions: import('@/types').Session[]
  projects: import('@/types').Project[]
  now: number
  searching: boolean
  activeSessionId: string | null
  onSelect: (id: string) => void
  onNewChat: (projectId: string) => void
}) {
  const groups = groupByProject(sessions, projects, !searching)
  return (
    <div className="mt-1 flex flex-col gap-1">
      {groups.map((group) => (
        <ProjectBlock
          key={group.projectId}
          group={group}
          now={now}
          searching={searching}
          activeSessionId={activeSessionId}
          onSelect={onSelect}
          onNewChat={onNewChat}
        />
      ))}
    </div>
  )
}

function ProjectBlock({
  group,
  now,
  searching,
  activeSessionId,
  onSelect,
  onNewChat,
}: {
  group: import('@/lib/session-groups').ProjectGroup
  now: number
  searching: boolean
  activeSessionId: string | null
  onSelect: (id: string) => void
  onNewChat: (projectId: string) => void
}) {
  const collapsed = useSidebarPrefs((state) => state.collapsedProjects.has(group.projectId))
  const toggleProject = useSidebarPrefs((state) => state.toggleProject)
  const [showAll, setShowAll] = useState(false)
  const open = searching || !collapsed
  const limit = searching || showAll ? group.sessions.length : PROJECT_PREVIEW
  const activeIndex = group.sessions.findIndex((session) => session.id === activeSessionId)
  const shown = group.sessions.slice(0, Math.max(limit, activeIndex + 1))
  const hidden = group.sessions.length - shown.length

  return (
    <section aria-labelledby={`project-${group.projectId}`}>
      <div className="flex h-12 items-center rounded-lg active:bg-foreground/16">
        <button
          type="button"
          id={`project-${group.projectId}`}
          aria-expanded={open}
          disabled={searching}
          title={group.location}
          onClick={() => toggleProject(group.projectId)}
          className="flex h-full min-w-0 flex-1 items-center gap-2.5 pr-2 pl-2.5 text-left text-[15px]"
        >
          <Folder aria-hidden="true" className="size-4 shrink-0 text-foreground/70" />
          <span className="min-w-0 flex-1 truncate">{group.name}</span>
        </button>
        <button
          type="button"
          aria-label={`New chat in ${group.name}`}
          onClick={() => onNewChat(group.projectId)}
          className="flex size-11 items-center justify-center rounded-(--radius-control) text-muted-foreground active:bg-surface-active active:text-foreground"
        >
          <SquarePen className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      {open
        ? shown.map((session) => (
            <MobileSessionRow
              key={session.id}
              session={session}
              now={now}
              inset
              active={session.id === activeSessionId}
              onSelect={onSelect}
            />
          ))
        : null}
      {open && hidden > 0 ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="flex h-12 w-full items-center rounded-lg pl-10 text-left text-xs text-muted-foreground active:bg-foreground/16"
        >
          Show {hidden} more
        </button>
      ) : null}
    </section>
  )
}
