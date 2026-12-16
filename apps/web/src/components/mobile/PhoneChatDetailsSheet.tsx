import { useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronLeft, GitFork, Pencil } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { approvalModeTitle } from '@/components/composer/approval-modes'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { copyText } from '@/lib/clipboard'
import { formatRelative } from '@/lib/time'
import { mergeCommand } from '@/lib/worktree'
import { useChat } from '@/state/chat-context'
import { TerminalContext } from '@/state/terminal-context'
import type { Project, Session } from '@/types'
import { PhoneCircleButton } from './phone-controls'
import {
  PhoneBarAction,
  PhoneCopyRow,
  PhoneFormNote,
  PhoneGroup,
  PhoneInfoRow,
  PhonePage,
  PhoneWideFieldRow,
} from './phone-form'
import { PhoneSheet } from './PhoneSheet'

/** The history entries the sheet pushes: 1 for its first page, 2 for Rename opened from the details. */
const SHEET_STATE = 'chatDetailsSheet'

export type ChatDetailsPage = 'details' | 'rename'

/**
 * A chat's details on a phone (DESIGN.md → Phone → Chat details), from the chat page's More: where the chat works
 * (its branch, the folder it runs in, the merge command for a worktree, each with Copy), then the project, the base
 * branch, permissions, host and times. The title and its actions (Rename, Fork chat) head the page. Rename is a page
 * of its own, from here or straight from More. The system Back walks back a page, then closes the sheet.
 */
export function PhoneChatDetailsSheet({
  open,
  page: startPage,
  onOpenChange,
}: {
  open: boolean
  /** The page the sheet opens on: More → View details, or More → Rename. */
  page: ChatDetailsPage
  onOpenChange: (open: boolean) => void
}) {
  const { activeSession } = useChat()
  const [page, setPage] = useState<ChatDetailsPage>(startPage)
  // Rename opened from the details page has Back to it; opened from More it is the sheet's only page.
  const [pushed, setPushed] = useState(false)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPage(startPage)
      setPushed(false)
    }
  }

  const sheetHistory = useSheetHistory(SHEET_STATE, open, (depth) => {
    if (depth === 0) onOpenChange(false)
    else if (depth === 1 && pushed) {
      setPushed(false)
      setPage('details')
    }
  })

  function openRename() {
    sheetHistory.pushPage()
    setPushed(true)
    setPage('rename')
  }

  /** Leaves Rename: back to the details when it came from there, else the sheet closes. */
  function leaveRename() {
    if (pushed) sheetHistory.back()
    else onOpenChange(false)
  }

  const renaming = page === 'rename'
  return (
    <PhoneSheet
      open={open && activeSession !== null}
      onOpenChange={onOpenChange}
      title={renaming ? 'Rename' : 'Details'}
      surface="grouped"
      pageKey={page}
      pageDirection={renaming ? 'forward' : 'back'}
      leading={
        renaming && pushed ? (
          <PhoneCircleButton label="Back" onClick={() => sheetHistory.back()}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
        ) : undefined
      }
      action={renaming ? <PhoneBarAction form="chat-rename-form">Save</PhoneBarAction> : undefined}
    >
      {activeSession ? (
        renaming ? (
          <RenamePage session={activeSession} onDone={leaveRename} />
        ) : (
          <DetailsPage session={activeSession} onRename={openRename} onForked={() => onOpenChange(false)} />
        )
      ) : null}
    </PhoneSheet>
  )
}

function DetailsPage({
  session,
  onRename,
  onForked,
}: {
  session: Session
  onRename: () => void
  onForked: () => void
}) {
  const { projects, forkChat, notify } = useChat()
  // Optional: a phone page rendered without the host list (tests, a standalone desk) just leaves Host out.
  const terminals = useContext(TerminalContext)
  const [copied, setCopied] = useState<string | null>(null)
  const project: Project | undefined = (projects ?? []).find((item) => item.id === session.projectId)
  const worktree = session.worktree ?? null
  const branch = worktree?.branch ?? project?.branch ?? null
  const host = terminals?.hub ? terminals.current?.label : null
  // Read once when the page opens; the ages are rough ("41 minutes ago") and need no ticking.
  const [now] = useState(() => Date.now())

  const copy = (label: string, text: string) =>
    void copyText(text)
      .then(() => setCopied(label))
      .catch(() => {})

  return (
    <PhonePage>
      <div className="flex flex-col items-center gap-4 px-2 pt-2 pb-2">
        <h2 className="text-center text-title-3 font-semibold break-words text-foreground">{session.title}</h2>
        <div className="flex gap-3">
          <ActionCircle label="Rename" onClick={onRename}>
            <Pencil className="size-5" aria-hidden="true" />
          </ActionCircle>
          <ActionCircle
            label="Fork chat"
            onClick={() =>
              void forkChat()
                .then(onForked)
                .catch((reason) => notify(errorMessage(reason, 'Could not fork this chat.')))
            }
          >
            <GitFork className="size-5" aria-hidden="true" />
          </ActionCircle>
        </div>
      </div>

      <PhoneGroup
        title="Where It Works"
        footer={
          worktree
            ? 'This chat has a worktree of its own: a separate folder on its own branch, so the project folder is untouched.'
            : 'This chat works in the project folder, on whatever branch it has checked out.'
        }
      >
        {branch ? <PhoneCopyRow title="Branch" value={branch} onCopy={() => copy('branch', branch)} /> : null}
        <PhoneCopyRow
          title={worktree ? 'Source · Worktree' : 'Source · Project Folder'}
          value={session.workspacePath}
          onCopy={() => copy('path', session.workspacePath)}
        />
        {worktree ? (
          <PhoneCopyRow
            title="Merge Command"
            value={mergeCommand(
              session.projectPath ?? project?.workspacePath ?? session.workspacePath,
              worktree.branch,
            )}
            onCopy={() =>
              copy(
                'merge command',
                mergeCommand(session.projectPath ?? project?.workspacePath ?? session.workspacePath, worktree.branch),
              )
            }
          />
        ) : null}
      </PhoneGroup>
      {copied ? <PhoneFormNote tone="success">Copied the {copied}.</PhoneFormNote> : null}
      {worktree?.missing ? (
        <PhoneFormNote tone="error">
          The worktree folder is gone. Restore it from the notice above the composer.
        </PhoneFormNote>
      ) : null}

      <PhoneGroup title="Info">
        {/* The name only: the folder is above (Source, or the merge command for a worktree). */}
        <PhoneInfoRow title="Project" value={session.projectName || project?.name} />
        {worktree ? (
          <PhoneInfoRow
            title="Based On"
            value={`${worktree.baseRef ?? 'detached'} · ${worktree.baseCommit.slice(0, 7)}`}
          />
        ) : null}
        <PhoneInfoRow title="Permissions" value={approvalModeTitle(session.approvalMode)} />
        {host ? <PhoneInfoRow title="Host" value={host} /> : null}
        <PhoneInfoRow title="Created" value={formatRelative(session.createdAt, now)} />
        <PhoneInfoRow title="Last Updated" value={formatRelative(session.updatedAt, now)} />
      </PhoneGroup>
    </PhonePage>
  )
}

/** A 48px circle under the title for an action on the chat, labelled for VoiceOver. */
function ActionCircle({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex size-12 items-center justify-center rounded-full bg-card text-foreground transition-colors select-none active:bg-foreground/12 active:duration-0"
    >
      {children}
    </button>
  )
}

function RenamePage({ session, onDone }: { session: Session; onDone: () => void }) {
  const { renameSession } = useChat()
  const [draft, setDraft] = useState(session.title)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    // The sheet is a portal inside the chat page: keep the submit from reaching a form around it (the composer).
    event.stopPropagation()
    const next = draft.trim()
    if (!next) {
      setError('Give the chat a name.')
      return
    }
    if (next === session.title) {
      onDone()
      return
    }
    setSaving(true)
    try {
      await renameSession(session.id, next)
      onDone()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not rename the chat.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <PhonePage>
      <form id="chat-rename-form" onSubmit={(event) => void submit(event)} aria-busy={saving}>
        <PhoneGroup label="Chat name">
          <PhoneWideFieldRow
            ref={inputRef}
            aria-label="Chat name"
            value={draft}
            maxLength={120}
            enterKeyHint="done"
            autoComplete="off"
            onChange={(event) => {
              setDraft(event.target.value)
              setError(null)
            }}
          />
        </PhoneGroup>
        {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
      </form>
    </PhonePage>
  )
}
