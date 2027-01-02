import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { BellOff, MoreHorizontal } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { HighlightFollower } from '@/components/ui/highlight-follower'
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
} from '@/components/sidebar/session-actions'

type MobileSessionRowProps = {
  session: Session
  now: number
  active: boolean
  inset?: boolean
  onSelect: (id: string) => void
}

/** Phone session row: title truncates, age sits under it, and ··· stays on the row. */
export function MobileSessionRow({ session, now, active, inset = false, onSelect }: MobileSessionRowProps) {
  const { renameSession, deleteSession, setSessionWake, unreadIds } = useChat()
  const canWake = useCan(session, 'wake')
  const working = session.status === 'working'
  const unread = !working && unreadIds.has(session.id)
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState(session.title)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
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

  function allowWake() {
    void setSessionWake(session.id, true).catch(() => {})
  }

  if (editing) {
    return (
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void commitRename()
        }}
        className="flex min-h-14 w-full items-center rounded-(--radius-input) bg-card px-2 ring-1 ring-ring/60"
      >
        <input
          ref={inputRef}
          name="title"
          value={draftTitle}
          maxLength={120}
          aria-label="Session title"
          className="w-full min-w-0 bg-transparent text-[15px] text-foreground outline-none"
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

  function actions() {
    return (
      <SessionActionItems
        session={session}
        itemClassName="min-h-11"
        onRename={startRename}
        onAllowWake={allowWake}
        onDelete={() => setConfirmDelete(true)}
      />
    )
  }

  return (
    <>
      <ContextMenu.Root
        onOpenChange={(open) => {
          blockSelect.current = open
        }}
      >
        <ContextMenu.Trigger
          data-sidebar-row=""
          data-session-row=""
          className={cn(
            'group/session relative flex min-h-14 w-full items-center rounded-lg transition-colors active:duration-0 active:bg-foreground/12 data-[popup-open]:bg-foreground/12',
            active ? 'bg-sidebar-accent font-medium text-foreground' : 'hoverable:hover:bg-surface-hover',
          )}
          onClickCapture={(event) => {
            if (!blockSelect.current) return
            event.preventDefault()
            event.stopPropagation()
          }}
          onKeyDown={openActionsFromKeyboard}
        >
          <button
            type="button"
            aria-current={active ? 'page' : undefined}
            title={session.preview ? `${session.title}\n${session.preview}` : session.title}
            onClick={() => {
              if (blockSelect.current) return
              onSelect(session.id)
            }}
            className={cn(
              'flex min-h-14 min-w-0 flex-1 items-center gap-2 py-1.5 pr-1 text-left text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              inset ? 'pl-7' : 'pl-3',
            )}
          >
            {working ? (
              <>
                <span aria-hidden="true" className="size-2 shrink-0 animate-pulse rounded-full bg-accent-blue" />
                <span className="sr-only">(working)</span>
              </>
            ) : unread ? (
              <>
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent-blue" />
                <span className="sr-only">(new background update)</span>
              </>
            ) : inset ? (
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-muted-foreground/30" />
            ) : null}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={cn('truncate', unread && 'font-medium text-foreground')}>{session.title}</span>
              <time
                dateTime={new Date(session.updatedAt).toISOString()}
                className="text-[13px] font-normal text-muted-foreground tabular-nums"
              >
                {formatAge(session.updatedAt, now)}
              </time>
            </span>
            {session.wakeEnabled || !canWake ? null : (
              <>
                <BellOff aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/70" />
                <span className="sr-only">(background updates muted)</span>
              </>
            )}
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  data-session-overflow=""
                  aria-label={`Actions for ${session.title}`}
                  className="flex size-11 shrink-0 items-center justify-center rounded-(--radius-control) text-muted-foreground transition-colors active:duration-0 active:bg-foreground/12 active:text-foreground"
                />
              }
            >
              <MoreHorizontal className="size-4" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={4} className="w-52">
              {actions()}
            </DropdownMenuContent>
          </DropdownMenu>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Positioner className="isolate z-50 outline-none" align="start" sideOffset={4}>
            <ContextMenu.Popup className={sessionActionPopupClass}>
              <HighlightFollower selector="[data-highlighted]" />
              {actions()}
            </ContextMenu.Popup>
          </ContextMenu.Positioner>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      <SessionDeleteDialog
        session={session}
        open={confirmDelete}
        deleting={deleting}
        onOpenChange={setConfirmDelete}
        onConfirm={() => {
          setDeleting(true)
          void deleteSession(session.id)
            .then(() => setConfirmDelete(false))
            .finally(() => setDeleting(false))
        }}
      />
    </>
  )
}
