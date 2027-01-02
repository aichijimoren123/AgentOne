import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { BellOff, MoreHorizontal } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { HighlightFollower } from '@/components/ui/highlight-follower'
import { useTouchUi } from '@/hooks/use-touch-ui'
import { formatAge } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { useCan } from '@/state/runtimes'
import type { Session } from '@/types'
import {
  openActionsFromKeyboard,
  sessionActionPopupClass,
  SessionActionItems,
  SessionDeleteDialog,
} from './session-actions'

type SessionItemProps = {
  session: Session
  now: number
  active: boolean
  /** Indents the row under a project heading, with a dot marking every row. */
  inset?: boolean
  onSelect: (id: string) => void
}

export function SessionItem({ session, now, active, inset = false, onSelect }: SessionItemProps) {
  const { renameSession, deleteSession, setSessionWake, unreadIds } = useChat()
  const touchUi = useTouchUi()
  const canWake = useCan(session, 'wake')
  const working = session.status === 'working'
  const unread = !working && unreadIds.has(session.id)
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState(session.title)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  // The long-press that opens the menu is followed by a click. Swallow that click so the chat does not open too.
  const blockSelect = useRef(false)

  useEffect(() => {
    if (!editing) return
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    return () => cancelAnimationFrame(id)
  }, [editing])

  function startRename() {
    setDraftTitle(session.title)
    setEditing(true)
  }

  async function commitRename() {
    const next = draftTitle.trim()
    setEditing(false)
    if (!next || next === session.title) return
    await renameSession(session.id, next).catch(() => {})
  }

  function onRenameSubmit(event: FormEvent) {
    event.preventDefault()
    void commitRename()
  }

  async function confirmRemove() {
    setDeleting(true)
    try {
      await deleteSession(session.id)
      setConfirmDelete(false)
    } finally {
      setDeleting(false)
    }
  }

  function select() {
    if (blockSelect.current) return
    onSelect(session.id)
  }

  if (editing) {
    return (
      <form
        onSubmit={onRenameSubmit}
        className="flex h-8 w-full touch:h-11 items-center rounded-(--radius-input) bg-card px-2 ring-1 ring-ring/60"
      >
        <input
          ref={inputRef}
          name="title"
          value={draftTitle}
          maxLength={120}
          aria-label="Session title"
          className="w-full min-w-0 bg-transparent text-[15px] text-foreground outline-none md:text-sm"
          onChange={(event) => setDraftTitle(event.target.value)}
          onBlur={() => void commitRename()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              setEditing(false)
            }
          }}
        />
      </form>
    )
  }

  const rowClass = cn(
    'group/session relative flex h-8 w-full touch:h-11 items-center rounded-lg transition-colors active:duration-0 active:bg-foreground/12 data-[popup-open]:bg-foreground/12',
    active ? 'bg-sidebar-accent font-medium text-foreground md:font-normal' : 'hoverable:hover:bg-surface-hover',
  )

  const row = (
    <>
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        title={session.preview ? `${session.title}\n${session.preview}` : session.title}
        onClick={select}
        className={cn(
          'flex h-full min-w-0 flex-1 items-center gap-2 pr-12 text-left text-[15px] outline-none md:text-sm focus-visible:ring-2 focus-visible:ring-ring/40',
          inset ? 'pl-6' : 'pl-2.5',
        )}
      >
        {working ? (
          <>
            <span aria-hidden="true" className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent-blue" />
            <span className="sr-only">(working)</span>
          </>
        ) : unread ? (
          <>
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-accent-blue" />
            <span className="sr-only">(new background update)</span>
          </>
        ) : inset ? (
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-muted-foreground/30" />
        ) : null}
        <span className={cn('min-w-0 flex-1 truncate', unread && 'font-medium text-foreground md:font-normal')}>
          {session.title}
        </span>
        {session.external ? (
          <span className="text-xs text-muted-foreground" title="Codex · Read-only">
            Read-only
          </span>
        ) : null}
        {session.wakeEnabled || !canWake ? null : (
          <>
            <BellOff aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/70" />
            <span className="sr-only">(background updates muted)</span>
          </>
        )}
      </button>

      <time
        dateTime={new Date(session.updatedAt).toISOString()}
        className={cn(
          'pointer-events-none absolute right-2.5 text-xs font-normal text-muted-foreground tabular-nums transition-opacity',
          // On touch the age stays put: focus sticks after a tap, and there is no ··· button to swap in.
          !touchUi &&
            'group-focus-within/session:opacity-0 group-hover/session:opacity-0 has-[~[aria-expanded=true]]:opacity-0',
        )}
      >
        {formatAge(session.updatedAt, now)}
      </time>

      {touchUi ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                data-session-overflow=""
                aria-label={`Actions for ${session.title}`}
                className="absolute right-1.5 flex size-6 items-center justify-center rounded-(--radius-control) text-muted-foreground opacity-0 transition-opacity hover:bg-surface-active hover:text-foreground focus-visible:opacity-100 group-focus-within/session:opacity-100 group-hover/session:opacity-100 aria-expanded:opacity-100"
              />
            }
          >
            <MoreHorizontal className="size-3.5" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={4} className="w-52">
            <SessionActionItems
              session={session}
              onRename={startRename}
              onAllowWake={() => void setSessionWake(session.id, true).catch(() => {})}
              onDelete={() => setConfirmDelete(true)}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  )

  return (
    <>
      {touchUi ? (
        <ContextMenu.Root
          onOpenChange={(open) => {
            blockSelect.current = open
          }}
        >
          <ContextMenu.Trigger
            data-sidebar-row=""
            data-session-row=""
            className={rowClass}
            onClickCapture={(event) => {
              if (!blockSelect.current) return
              event.preventDefault()
              event.stopPropagation()
            }}
            onKeyDown={openActionsFromKeyboard}
          >
            {row}
          </ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Positioner className="isolate z-50 outline-none" align="start" sideOffset={4}>
              <ContextMenu.Popup className={sessionActionPopupClass}>
                <HighlightFollower selector="[data-highlighted]" />
                <SessionActionItems
                  session={session}
                  itemClassName="min-h-11"
                  onRename={startRename}
                  onAllowWake={() => void setSessionWake(session.id, true).catch(() => {})}
                  onDelete={() => setConfirmDelete(true)}
                />
              </ContextMenu.Popup>
            </ContextMenu.Positioner>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      ) : (
        <div data-sidebar-row="" data-session-row="" className={rowClass}>
          {row}
        </div>
      )}

      <SessionDeleteDialog
        session={session}
        open={confirmDelete}
        deleting={deleting}
        onOpenChange={setConfirmDelete}
        onConfirm={() => void confirmRemove()}
      />
    </>
  )
}
