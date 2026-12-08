import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Folder, FolderOpen, SquarePen } from 'lucide-react'
import { useExpandFlip } from '@/hooks/use-expand-flip'
import { useNow } from '@/hooks/use-now'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { groupByProject, type ProjectGroup } from '@/lib/session-groups'
import { groupByRecency } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { useSidebarPrefs } from '@/state/sidebar-prefs'
import type { Session } from '@/types'
import { SessionItem } from './SessionItem'

/** Filter slides are short same-screen moves. */
const FILTER_MS = 180
const FILTER_EASE = 'ease-in-out'
/** Past this many rows, only the viewport is measured. */
const MEASURE_CAP = 100

type SessionListProps = {
  query: string
  /** Highlight the open chat. Off while another page (e.g. Plugins) fills the main area. */
  showActive?: boolean
  onSelect: (id: string) => void
  /** Starts a new chat in a project (from a project heading). */
  onNewChat: (projectId: string) => void
  /** Phone session-list page: clearer section spacing and taller rows. */
  stack?: boolean
}

/** How many chats a project shows before "Show more". */
const PROJECT_PREVIEW = 5

/** Chat history, either by date (Today / Last 30 Days / Older) or nested under projects. */
export function SessionList({ query, showActive = true, onSelect, onNewChat, stack = false }: SessionListProps) {
  const { sessions, sessionsLoaded, projects, activeSessionId: openSessionId } = useChat()
  const activeSessionId = showActive ? openSessionId : null
  const grouping = useSidebarPrefs((state) => state.grouping)
  const now = useNow()

  const needle = query.trim().toLowerCase()
  const visible = needle
    ? sessions.filter((session) => `${session.title} ${session.projectName}`.toLowerCase().includes(needle))
    : sessions
  const rootRef = useRef<HTMLDivElement>(null)
  const ghosts = useSessionFilterMotion(rootRef, query, visible, grouping === 'project')

  if (!sessionsLoaded) return null

  if (grouping === 'project') {
    const groups = groupByProject(visible, projects, !needle)
    return (
      <div ref={rootRef} className={cn('relative mt-1 flex flex-col', stack ? 'gap-1' : 'gap-px')}>
        {groups.length === 0 ? <EmptyList query={query} /> : null}
        {groups.map((group) => (
          <ProjectSection
            key={group.projectId}
            group={group}
            now={now}
            searching={Boolean(needle)}
            activeSessionId={activeSessionId}
            stack={stack}
            onSelect={onSelect}
            onNewChat={onNewChat}
          />
        ))}
        <FilterGhosts ghosts={ghosts} now={now} activeSessionId={activeSessionId} stack={stack} onSelect={onSelect} />
      </div>
    )
  }

  const groups = groupByRecency(visible, now)
  return (
    <div ref={rootRef} className="relative">
      {groups.length === 0 ? <EmptyList query={query} /> : null}
      {groups.map((group) => (
        <section
          key={group.key}
          aria-labelledby={`chats-${group.key}`}
          className={stack ? 'mt-6 first:mt-2' : 'mt-5 first:mt-1'}
        >
          <h2
            id={`chats-${group.key}`}
            className={cn(
              'px-2.5 pb-1 text-xs font-medium text-muted-foreground md:font-normal',
              stack && 'px-3 pb-1.5 text-[13px]',
            )}
          >
            {group.label}
          </h2>
          <SessionRows
            sessions={group.items}
            now={now}
            activeSessionId={activeSessionId}
            stack={stack}
            onSelect={onSelect}
          />
        </section>
      ))}
      <FilterGhosts ghosts={ghosts} now={now} activeSessionId={activeSessionId} stack={stack} onSelect={onSelect} />
    </div>
  )
}

function EmptyList({ query }: { query: string }) {
  const trimmed = query.trim()
  return (
    <p className="px-2.5 py-6 text-[15px] text-muted-foreground md:text-sm">
      {trimmed ? `No chats match “${trimmed}”.` : 'Your chats will show up here.'}
    </p>
  )
}

type SessionRowsProps = {
  sessions: Session[]
  now: number
  activeSessionId: string | null
  inset?: boolean
  stack?: boolean
  onSelect: (id: string) => void
}

function SessionRows({ sessions, now, activeSessionId, inset, stack, onSelect }: SessionRowsProps) {
  return (
    <ul className={cn('flex flex-col', stack ? 'gap-1' : 'gap-px')}>
      {sessions.map((session) => (
        <li key={session.id} data-session-id={session.id} data-inset={inset ? '' : undefined}>
          <SessionItem
            session={session}
            now={now}
            active={session.id === activeSessionId}
            inset={inset}
            stack={stack}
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
  stack?: boolean
  onSelect: (id: string) => void
  onNewChat: (projectId: string) => void
}

function ProjectSection({
  group,
  now,
  searching,
  activeSessionId,
  stack = false,
  onSelect,
  onNewChat,
}: ProjectSectionProps) {
  const collapsed = useSidebarPrefs((state) => state.collapsedProjects.has(group.projectId))
  const toggleProject = useSidebarPrefs((state) => state.toggleProject)
  const [showAll, setShowAll] = useState(false)
  const open = searching || !collapsed
  const bodyRef = useExpandFlip(open)
  const limit = searching || showAll ? group.sessions.length : PROJECT_PREVIEW
  // Keep the open chat visible even when it is past the preview cut.
  const activeIndex = group.sessions.findIndex((session) => session.id === activeSessionId)
  const shown = group.sessions.slice(0, Math.max(limit, activeIndex + 1))
  const hidden = group.sessions.length - shown.length
  const headingId = `project-${group.projectId}`
  const FolderIcon = open && group.sessions.length > 0 ? FolderOpen : Folder

  return (
    <section aria-labelledby={headingId}>
      <div
        data-sidebar-row=""
        className={cn(
          'group/project relative flex w-full items-center rounded-lg transition-colors hoverable:hover:bg-surface-hover',
          stack ? 'h-12 active:bg-foreground/16' : 'h-8 touch:h-11 active:bg-foreground/12',
        )}
      >
        <button
          type="button"
          id={headingId}
          aria-expanded={open}
          disabled={searching}
          title={group.location}
          onClick={() => toggleProject(group.projectId)}
          className="flex h-full min-w-0 flex-1 items-center gap-2.5 pr-8 pl-2.5 text-left text-[15px] outline-none md:text-sm touch:pr-14 focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <FolderIcon aria-hidden="true" className="size-4 shrink-0 text-foreground/70" />
          <span className="min-w-0 flex-1 truncate">{group.name}</span>
        </button>
        <button
          type="button"
          aria-label={`New chat in ${group.name}`}
          title={`New chat in ${group.name}`}
          onClick={() => onNewChat(group.projectId)}
          className="absolute right-1.5 flex size-6 touch:size-11 items-center justify-center rounded-(--radius-control) text-muted-foreground opacity-0 transition-opacity hoverable:hover:bg-surface-active hoverable:hover:text-foreground focus-visible:opacity-100 group-focus-within/project:opacity-100 group-hover/project:opacity-100 touch:opacity-100 active:bg-surface-active active:text-foreground"
        >
          <SquarePen className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <div ref={bodyRef}>
        {open && shown.length > 0 ? (
          <SessionRows
            sessions={shown}
            now={now}
            activeSessionId={activeSessionId}
            inset
            stack={stack}
            onSelect={onSelect}
          />
        ) : null}
        {open && (hidden > 0 || (showAll && group.sessions.length > PROJECT_PREVIEW)) ? (
          <button
            type="button"
            onClick={() => setShowAll(!showAll)}
            data-sidebar-row=""
            className={cn(
              'flex w-full items-center rounded-lg text-left text-xs text-muted-foreground transition-colors active:text-foreground hoverable:hover:bg-surface-hover hoverable:hover:text-foreground',
              stack ? 'h-12 pl-10 active:bg-foreground/16' : 'h-7 touch:h-11 pl-[36px] active:bg-foreground/12',
            )}
          >
            {showAll ? 'Show less' : `Show ${hidden} more`}
          </button>
        ) : null}
      </div>
    </section>
  )
}

type Ghost = { id: string; session: Session; top: number; inset: boolean }
type Placed = { top: number; inset: boolean; session: Session }

/**
 * Keeps the chats that remain on screen sliding into their new rows, and fades the ones that
 * no longer match during the first 30% of that move. Off-screen rows, and lists past
 * MEASURE_CAP, are not measured.
 */
function useSessionFilterMotion(
  rootRef: RefObject<HTMLDivElement | null>,
  query: string,
  visible: Session[],
  inset: boolean,
) {
  const positions = useRef(new Map<string, Placed>())
  const appliedGeneration = useRef(0)
  const [trackedQuery, setTrackedQuery] = useState(query)
  const [previous, setPrevious] = useState(visible)
  const [ghosts, setGhosts] = useState<Ghost[]>([])
  const [generation, setGeneration] = useState(0)
  const visibleKey = visible.map((session) => session.id).join('\n')

  // The query prop changed: remember who just disappeared. Their last tops are applied before paint.
  if (trackedQuery !== query) {
    const nextIds = new Set(visible.map((session) => session.id))
    const leaving = previous
      .filter((session) => !nextIds.has(session.id))
      .map((session) => ({ id: session.id, session, top: 0, inset }))
    setTrackedQuery(query)
    setPrevious(visible)
    setGhosts(leaving)
    setGeneration((current) => current + 1)
  }

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const reduced = prefersReducedMotion()
    const scroller = root.closest('[data-slot="scroll-area-viewport"], .overflow-y-auto')
    const nodes = [...root.querySelectorAll<HTMLElement>('[data-session-id]')]
    const viewportOnly = nodes.length > MEASURE_CAP
    const animate = generation !== appliedGeneration.current
    appliedGeneration.current = generation
    const byId = new Map(visible.map((session) => [session.id, session]))
    const view = scroller instanceof HTMLElement ? scroller.getBoundingClientRect() : null
    const next = new Map<string, Placed>()

    for (const node of nodes) {
      const id = node.dataset.sessionId
      if (!id) continue
      if (viewportOnly && view && node.getBoundingClientRect().top > view.bottom + 24) break
      const onScreen = !(scroller instanceof HTMLElement) || inView(node, scroller)
      const transformY = new DOMMatrix(getComputedStyle(node).transform).m42
      for (const animation of node.getAnimations()) animation.cancel()
      const layoutTop = topInRoot(node, root)
      const session = byId.get(id)
      if (onScreen && session) next.set(id, { top: layoutTop, inset: node.dataset.inset !== undefined, session })
      if (!animate || (viewportOnly && !onScreen)) continue
      const placed = positions.current.get(id)
      if (reduced) {
        if (onScreen && !placed) fade(node, 150, 0)
        continue
      }
      if (placed && onScreen) {
        const delta = placed.top + transformY - layoutTop
        if (Math.abs(delta) >= 1) {
          const animation = node.animate([{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }], {
            duration: FILTER_MS,
            easing: FILTER_EASE,
            fill: 'both',
          })
          animation.onfinish = () => animation.cancel()
        }
      } else if (!placed && onScreen) {
        fade(node, Math.round(FILTER_MS * 0.5), Math.round(FILTER_MS * 0.45))
      }
    }

    if (animate) {
      const duration = reduced ? 150 : Math.round(FILTER_MS * 0.3)
      for (const node of root.querySelectorAll<HTMLElement>('[data-session-ghost]')) {
        const placed = node.dataset.sessionGhost ? positions.current.get(node.dataset.sessionGhost) : undefined
        // Off-screen rows were never measured; don't fly them in from the top of the list.
        if (!placed) {
          node.style.visibility = 'hidden'
          continue
        }
        node.style.top = `${placed.top}px`
        const animation = node.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration,
          easing: 'ease-out',
          fill: 'both',
        })
        animation.onfinish = () => animation.cancel()
      }
    }

    positions.current = next
    // `visible` is the session objects for `visibleKey`; depending on the array would remeasure on every token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generation, rootRef, visibleKey])

  useEffect(() => {
    if (ghosts.length === 0) return
    const duration = prefersReducedMotion() ? 150 : Math.round(FILTER_MS * 0.3)
    const timer = window.setTimeout(() => setGhosts([]), duration + 40)
    return () => window.clearTimeout(timer)
  }, [ghosts])

  return ghosts
}

function FilterGhosts({
  ghosts,
  now,
  activeSessionId,
  stack,
  onSelect,
}: {
  ghosts: Ghost[]
  now: number
  activeSessionId: string | null
  stack?: boolean
  onSelect: (id: string) => void
}) {
  if (ghosts.length === 0) return null
  return (
    <>
      {ghosts.map((ghost) => (
        <div
          key={ghost.id}
          data-session-ghost={ghost.id}
          className="pointer-events-none absolute right-0 left-0 z-10"
          style={{ top: ghost.top }}
        >
          <SessionItem
            session={ghost.session}
            now={now}
            active={ghost.session.id === activeSessionId}
            inset={ghost.inset}
            stack={stack}
            onSelect={onSelect}
          />
        </div>
      ))}
    </>
  )
}

/** Layout y inside `root`. `offsetTop` ignores transforms, so a running FLIP does not pollute the next measurement. */
function topInRoot(node: HTMLElement, root: HTMLElement) {
  let top = 0
  let current: HTMLElement | null = node
  while (current && current !== root) {
    top += current.offsetTop
    const parent: Element | null = current.offsetParent
    current = parent instanceof HTMLElement ? parent : null
  }
  return top
}

function inView(node: HTMLElement, scroller: HTMLElement) {
  const row = node.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  return row.bottom > view.top - 24 && row.top < view.bottom + 24
}

function fade(node: HTMLElement, duration: number, delay: number) {
  const animation = node.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration,
    delay,
    easing: 'ease-out',
    fill: 'backwards',
  })
  animation.onfinish = () => animation.cancel()
}
