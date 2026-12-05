import { useEffect, useRef, useState, type FormEvent } from 'react'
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
  onSelect: (id: string) => void
}

export function SessionItem({ session, now, active, inset = false, onSelect }: SessionItemProps) {
  const { renameSession, deleteSession, setSessionWake, unreadIds } = useChat()
  const working = session.status === 'working'
  const unread = !working && unreadIds.has(session.id)
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState(session.title)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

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

  if (editing) {
    return (
      <form
        onSubmit={onRenameSubmit}
        className="flex h-8 w-full items-center rounded-(--radius-input) bg-card px-2 ring-1 ring-ring/60"
      >
        <input
          ref={inputRef}
          name="title"
          value={draftTitle}
          maxLength={120}
          aria-label="Session title"
          className="w-full min-w-0 bg-transparent text-sm text-foreground outline-none"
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

  return (
    <div
      className={cn(
        'group/session relative flex h-8 w-full items-center rounded-lg transition-colors',
        active ? 'bg-sidebar-accent font-medium text-foreground' : 'hover:bg-surface-hover',
      )}
    >
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        title={session.preview ? `${session.title}\n${session.preview}` : session.title}
        onClick={() => onSelect(session.id)}
        className={cn(
          'flex h-full min-w-0 flex-1 items-center gap-2 pr-12 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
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
        <span className={cn('min-w-0 flex-1 truncate', unread && 'font-medium text-foreground')}>{session.title}</span>
        {session.wakeEnabled ? null : (
          <>
            <BellOff aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/70" />
            <span className="sr-only">(background updates muted)</span>
          </>
        )}
      </button>

      <time
        dateTime={new Date(session.updatedAt).toISOString()}
        className="pointer-events-none absolute right-2.5 text-xs font-normal text-muted-foreground tabular-nums transition-opacity group-focus-within/session:opacity-0 group-hover/session:opacity-0 has-[~[aria-expanded=true]]:opacity-0"
      >
        {formatAge(session.updatedAt, now)}
      </time>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={`Actions for ${session.title}`}
              className="absolute right-1.5 flex size-6 items-center justify-center rounded-(--radius-control) text-muted-foreground opacity-0 transition-opacity hover:bg-surface-active hover:text-foreground focus-visible:opacity-100 group-focus-within/session:opacity-100 group-hover/session:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
            />
          }
        >
          <MoreHorizontal className="size-3.5" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={4} className="w-52">
          <DropdownMenuItem onClick={startRename}>
            <Pencil />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void setSessionWake(session.id, !session.wakeEnabled).catch(() => {})}>
            {session.wakeEnabled ? <BellOff /> : <Bell />}
            {session.wakeEnabled ? 'Mute background updates' : 'Allow background updates'}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
            <Trash2 />
            Delete chat
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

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
    </div>
  )
}
