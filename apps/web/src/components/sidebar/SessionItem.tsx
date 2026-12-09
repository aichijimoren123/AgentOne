import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Bell, BellOff, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { HighlightFollower } from '@/components/ui/highlight-follower'
import { useTouchUi } from '@/hooks/use-touch-ui'
import { formatAge } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import type { Session } from '@/types'

type SessionItemProps = {
  session: Session
  now: number
  active: boolean
  /** Indents the row under a project heading, with a dot marking every row. */
  inset?: boolean
  /** Phone session-list page: taller rows and a stronger press. */
  stack?: boolean
  onSelect: (id: string) => void
}

const actionPopupClass =
  'z-50 max-h-(--available-height) w-52 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-(--radius-popover) bg-popover p-1.5 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none duration-240 ease-(--ease-continuity) data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95'

export function SessionItem({ session, now, active, inset = false, stack = false, onSelect }: SessionItemProps) {
  const { renameSession, deleteSession, setSessionWake, unreadIds } = useChat()
  const touchUi = useTouchUi()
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
        className={cn(
          'flex w-full items-center rounded-(--radius-input) bg-card px-2 ring-1 ring-ring/60',
          stack ? 'h-12' : 'h-8 touch:h-11',
        )}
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
    'group/session relative flex w-full items-center rounded-lg transition-colors data-[popup-open]:bg-foreground/12',
    stack ? 'min-h-14 active:bg-foreground/16' : 'h-8 touch:h-11 active:bg-foreground/12',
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
          'flex h-full min-w-0 flex-1 items-center gap-2 text-left text-[15px] outline-none md:text-sm focus-visible:ring-2 focus-visible:ring-ring/40',
          stack ? 'min-h-14 py-1.5 pr-1' : 'pr-12',
          inset ? (stack ? 'pl-7' : 'pl-6') : stack ? 'pl-3' : 'pl-2.5',
        )}
      >
        {working ? (
          <>
            <span
              aria-hidden="true"
              className={cn('shrink-0 animate-pulse rounded-full bg-accent-blue', stack ? 'size-2' : 'size-1.5')}
            />
            <span className="sr-only">(working)</span>
          </>
        ) : unread ? (
          <>
            <span
              aria-hidden="true"
              className={cn('shrink-0 rounded-full bg-accent-blue', stack ? 'size-2' : 'size-1.5')}
            />
            <span className="sr-only">(new background update)</span>
          </>
        ) : inset ? (
          <span
            aria-hidden="true"
            className={cn('shrink-0 rounded-full bg-muted-foreground/30', stack ? 'size-2' : 'size-1.5')}
          />
        ) : null}
        <span className={cn('min-w-0 flex-1', stack && 'flex flex-col')}>
          <span className={cn('truncate', unread && 'font-medium text-foreground md:font-normal')}>
            {session.title}
          </span>
          {stack ? (
            <time
              dateTime={new Date(session.updatedAt).toISOString()}
              className="text-[13px] font-normal text-muted-foreground tabular-nums"
            >
              {formatAge(session.updatedAt, now)}
            </time>
          ) : null}
        </span>
        {session.wakeEnabled ? null : (
          <>
            <BellOff aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/70" />
            <span className="sr-only">(background updates muted)</span>
          </>
        )}
      </button>

      {stack ? null : (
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
      )}

      {stack ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                data-session-overflow=""
                aria-label={`Actions for ${session.title}`}
                className="flex size-11 shrink-0 items-center justify-center rounded-(--radius-control) text-muted-foreground active:bg-foreground/12 active:text-foreground"
              />
            }
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={4} className="w-52">
            <SessionActionItems
              session={session}
              itemClassName="min-h-11"
              onRename={startRename}
              onToggleWake={() => void setSessionWake(session.id, !session.wakeEnabled).catch(() => {})}
              onDelete={() => setConfirmDelete(true)}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : touchUi ? null : (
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
              onToggleWake={() => void setSessionWake(session.id, !session.wakeEnabled).catch(() => {})}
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
              <ContextMenu.Popup className={actionPopupClass}>
                <HighlightFollower selector="[data-highlighted]" />
                <SessionActionItems
                  session={session}
                  itemClassName="min-h-11"
                  onRename={startRename}
                  onToggleWake={() => void setSessionWake(session.id, !session.wakeEnabled).catch(() => {})}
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

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete chat?</DialogTitle>
            <DialogDescription>
              “{session.title}” and its transcript will be removed from Agent Desk. Workspace files are untouched.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={deleting} onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void confirmRemove()}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {deleting ? 'Deleting…' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function SessionActionItems({
  session,
  itemClassName,
  onRename,
  onToggleWake,
  onDelete,
}: {
  session: Session
  itemClassName?: string
  onRename: () => void
  onToggleWake: () => void
  onDelete: () => void
}) {
  return (
    <>
      <DropdownMenuItem className={itemClassName} onClick={onRename}>
        <Pencil />
        Rename
      </DropdownMenuItem>
      <DropdownMenuItem className={itemClassName} onClick={onToggleWake}>
        {session.wakeEnabled ? <BellOff /> : <Bell />}
        {session.wakeEnabled ? 'Mute background updates' : 'Allow background updates'}
      </DropdownMenuItem>
      <DropdownMenuItem className={itemClassName} variant="destructive" onClick={onDelete}>
        <Trash2 />
        Delete chat
      </DropdownMenuItem>
    </>
  )
}

/** Keyboard equivalent of the long-press, for a hardware keyboard on a phone-width window. */
function openActionsFromKeyboard(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  event.preventDefault()
  const rect = event.currentTarget.getBoundingClientRect()
  event.currentTarget.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  )
}
