import { useState } from 'react'
import { Folder, FolderOpen, SquarePen } from 'lucide-react'
import { useNow } from '@/hooks/use-now'
import { groupByProject, type ProjectGroup } from '@/lib/session-groups'
import { groupByRecency } from '@/lib/time'
import { useChat } from '@/state/chat-context'
import { useSidebarPrefs } from '@/state/sidebar-prefs'
import type { Session } from '@/types'
import { SessionItem } from './SessionItem'

type SessionListProps = {
  query: string
  /** Highlight the open chat. Off while another page (e.g. Plugins) fills the main area. */
  showActive?: boolean
  onSelect: (id: string) => void
  /** Starts a new chat in a project (from a project heading). */
  onNewChat: (projectId: string) => void
}

/** How many chats a project shows before "Show more". */
const PROJECT_PREVIEW = 5

/** Chat history, either by date (Today / Last 30 Days / Older) or nested under projects. */
export function SessionList({ query, showActive = true, onSelect, onNewChat }: SessionListProps) {
  const { sessions, sessionsLoaded, projects, activeSessionId: openSessionId } = useChat()
  const activeSessionId = showActive ? openSessionId : null
  const grouping = useSidebarPrefs((state) => state.grouping)
  const now = useNow()

  const needle = query.trim().toLowerCase()
  const visible = needle
    ? sessions.filter((session) => `${session.title} ${session.projectName}`.toLowerCase().includes(needle))
    : sessions

  if (!sessionsLoaded) return null

  if (grouping === 'project') {
    const groups = groupByProject(visible, projects, !needle)
    if (groups.length === 0) return <EmptyList query={query} />
    return (
      <div className="mt-1 flex flex-col gap-px">
        {groups.map((group) => (
          <ProjectSection
            key={group.projectId}
            group={group}
            now={now}
            searching={Boolean(needle)}
            activeSessionId={activeSessionId}
            onSelect={onSelect}
            onNewChat={onNewChat}
          />
        ))}
      </div>
    )
  }

  const groups = groupByRecency(visible, now)
  if (groups.length === 0) return <EmptyList query={query} />
  return (
    <div>
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`chats-${group.key}`} className="mt-5 first:mt-1">
          <h2
            id={`chats-${group.key}`}
            className="px-3 pb-1 text-[11.5px] font-medium tracking-[0.01em] text-muted-foreground"
          >
            {group.label}
          </h2>
          <SessionRows sessions={group.items} now={now} activeSessionId={activeSessionId} onSelect={onSelect} />
        </section>
      ))}
    </div>
  )
}

function EmptyList({ query }: { query: string }) {
  const trimmed = query.trim()
  return (
    <p className="px-3 py-6 text-[13px] text-muted-foreground">
      {trimmed ? `No chats match “${trimmed}”.` : 'Your chats will show up here.'}
    </p>
  )
}

type SessionRowsProps = {
  sessions: Session[]
  now: number
  activeSessionId: string | null
  inset?: boolean
  onSelect: (id: string) => void
}

function SessionRows({ sessions, now, activeSessionId, inset, onSelect }: SessionRowsProps) {
  return (
    <ul className="flex flex-col gap-px">
      {sessions.map((session) => (
        <li key={session.id}>
          <SessionItem
            session={session}
            now={now}
            active={session.id === activeSessionId}
            inset={inset}
            onSelect={onSelect}
          />
        </li>
      ))}
    </ul>
  )
}

type ProjectSectionProps = {
  group: ProjectGroup
  now: number
  /** While searching every match shows, folded or not. */
  searching: boolean
  activeSessionId: string | null
  onSelect: (id: string) => void
  onNewChat: (projectId: string) => void
}

function ProjectSection({ group, now, searching, activeSessionId, onSelect, onNewChat }: ProjectSectionProps) {
  const collapsed = useSidebarPrefs((state) => state.collapsedProjects.has(group.projectId))
  const toggleProject = useSidebarPrefs((state) => state.toggleProject)
  const [showAll, setShowAll] = useState(false)

  const open = searching || !collapsed
  const limit = searching || showAll ? group.sessions.length : PROJECT_PREVIEW
  // Keep the open chat visible even when it is past the preview cut.
  const activeIndex = group.sessions.findIndex((session) => session.id === activeSessionId)
  const shown = group.sessions.slice(0, Math.max(limit, activeIndex + 1))
  const hidden = group.sessions.length - shown.length
  const headingId = `project-${group.projectId}`
  const FolderIcon = open && group.sessions.length > 0 ? FolderOpen : Folder

  return (
    <section aria-labelledby={headingId}>
      <div className="group/project relative flex h-8 w-full items-center rounded-lg transition-colors hover:bg-surface-hover">
        <button
          type="button"
          id={headingId}
          aria-expanded={open}
          disabled={searching}
          title={group.location}
          onClick={() => toggleProject(group.projectId)}
          className="flex h-full min-w-0 flex-1 items-center gap-2.5 pr-8 pl-3 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <FolderIcon aria-hidden="true" className="size-4 shrink-0 text-foreground/70" />
          <span className="min-w-0 flex-1 truncate">{group.name}</span>
        </button>
        <button
          type="button"
          aria-label={`New chat in ${group.name}`}
          title={`New chat in ${group.name}`}
          onClick={() => onNewChat(group.projectId)}
          className="absolute right-1.5 flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-surface-active hover:text-foreground focus-visible:opacity-100 group-focus-within/project:opacity-100 group-hover/project:opacity-100 pointer-coarse:opacity-100"
        >
          <SquarePen className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      {open && shown.length > 0 ? (
        <SessionRows sessions={shown} now={now} activeSessionId={activeSessionId} inset onSelect={onSelect} />
      ) : null}

      {open && (hidden > 0 || (showAll && group.sessions.length > PROJECT_PREVIEW)) ? (
        <button
          type="button"
          onClick={() => setShowAll(!showAll)}
          className="flex h-7 w-full items-center rounded-lg pl-[38px] text-left text-[12px] text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          {showAll ? 'Show less' : `Show ${hidden} more`}
        </button>
      ) : null}
    </section>
  )
}
