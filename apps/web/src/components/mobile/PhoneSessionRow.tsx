import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { GitBranch } from 'lucide-react'
import { HighlightFollower } from '@/components/ui/highlight-follower'
import {
  openActionsFromKeyboard,
  sessionActionPopupClass,
  SessionActionItems,
  SessionDeleteDialog,
} from '@/components/sidebar/session-actions'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import type { Session } from '@/types'
import { sessionSubtitle } from './session-list-view'

type PhoneSessionRowProps = {
  session: Session
  now: number
  showWorkspace: boolean
  showUpdated: boolean
  onSelect: (id: string) => void
}

/**
 * One chat on the phone session list: a status dot, the title, and a subtitle of the workspace
 * and the updated time. Blue means working or unread. Long-press still renames or deletes.
 * Its side padding is `--row-inset` (16px), so the Search sheet can line it up with its own margin.
 */
export function PhoneSessionRow({ session, now, showWorkspace, showUpdated, onSelect }: PhoneSessionRowProps) {
  const { renameSession, deleteSession, setSessionWake, unreadIds } = useChat()
  const working = session.status === 'working'
  const unread = !working && unreadIds.has(session.id)
  const tone = working ? 'working' : unread ? 'unread' : 'settled'
  const details = sessionSubtitle(session, now, showWorkspace, showUpdated)
  const subtitle = session.external ? ['Codex · Read-only', details].filter(Boolean).join(' · ') : details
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
        className="flex min-h-16 items-center px-[var(--row-inset,1rem)]"
      >
        <input
          ref={inputRef}
          name="title"
          value={draftTitle}
          maxLength={120}
          aria-label="Session title"
          className="w-full min-w-0 border-b border-border-subtle bg-transparent py-3 text-body text-foreground outline-none"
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
    <>
      <ContextMenu.Root
        onOpenChange={(open) => {
          blockSelect.current = open
        }}
      >
        <ContextMenu.Trigger
          data-session-row=""
          data-status={tone}
          className="flex w-full items-center transition-colors outline-none active:bg-foreground/12 active:duration-0 data-popup-open:bg-foreground/12"
          onClickCapture={(event) => {
            if (!blockSelect.current) return
            event.preventDefault()
            event.stopPropagation()
          }}
          onKeyDown={openActionsFromKeyboard}
        >
          <button
            type="button"
            onClick={() => {
              if (blockSelect.current) return
              onSelect(session.id)
            }}
            className="flex min-h-16 w-full items-center gap-3 px-[var(--row-inset,1rem)] text-left"
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-2.5 shrink-0 rounded-full',
                working || unread ? 'bg-accent-blue' : 'bg-faint',
                working && 'animate-pulse',
              )}
            />
            {working ? <span className="sr-only">(working)</span> : null}
            {unread ? <span className="sr-only">(unread)</span> : null}
            <span className="flex min-w-0 flex-1 flex-col justify-center self-stretch border-b border-border-subtle py-[18px]">
              <span className="truncate text-body text-foreground">{session.title}</span>
              {subtitle ? (
                <span className="mt-0.5 flex min-w-0 items-center gap-1 text-footnote text-muted-foreground">
                  <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{subtitle}</span>
                </span>
              ) : null}
            </span>
          </button>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Positioner className="isolate z-50 outline-none" align="start" sideOffset={4}>
            <ContextMenu.Popup className={sessionActionPopupClass}>
              <HighlightFollower selector="[data-highlighted]" />
              <SessionActionItems
                session={session}
                itemClassName="min-h-11"
                onRename={startRename}
                onAllowWake={allowWake}
                onDelete={() => setConfirmDelete(true)}
              />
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
