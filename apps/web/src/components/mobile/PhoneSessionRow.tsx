import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { HighlightFollower } from '@/components/ui/highlight-follower'
import {
  openActionsFromKeyboard,
  sessionActionPopupClass,
  SessionActionItems,
  SessionDeleteDialog,
} from '@/components/sidebar/session-actions'
import { useChat } from '@/state/chat-context'
import type { Session } from '@/types'

type PhoneSessionRowProps = {
  session: Session
  onSelect: (id: string) => void
}

/**
 * One chat in the phone sidebar: a single-line title, 48px tall. Long-press still renames, mutes,
 * or deletes. Working and unread stay available to assistive tech without a status dot.
 */
export function PhoneSessionRow({ session, onSelect }: PhoneSessionRowProps) {
  const { renameSession, deleteSession, setSessionWake, unreadIds } = useChat()
  const working = session.status === 'working'
  const unread = !working && unreadIds.has(session.id)
  const tone = working ? 'working' : unread ? 'unread' : 'settled'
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

  function toggleWake() {
    void setSessionWake(session.id, !session.wakeEnabled).catch(() => {})
  }

  if (editing) {
    return (
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void commitRename()
        }}
        className="flex min-h-16 items-center px-4"
      >
        <input
          ref={inputRef}
          name="title"
          value={draftTitle}
          maxLength={120}
          aria-label="Session title"
          className="w-full min-w-0 border-b border-[#e8e8e8] bg-transparent py-3 text-[17px] text-[#1a1a1a] outline-none"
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
          className="block w-full"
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
            className="flex h-[48px] w-full items-center px-5 text-left text-[17px] leading-6 font-normal text-[#141414] active:bg-black/4"
          >
            <span className="min-w-0 flex-1 truncate">{session.title}</span>
            {working ? <span className="sr-only">(working)</span> : null}
            {unread ? <span className="sr-only">(unread)</span> : null}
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
                onToggleWake={toggleWake}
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
