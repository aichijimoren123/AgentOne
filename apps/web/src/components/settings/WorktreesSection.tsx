import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { chatRoutePath, navigate } from '@/hooks/use-hash-route'
import { formatBytes } from '@/lib/images'
import { formatRelative } from '@/lib/time'
import { useChat } from '@/state/chat-context'
import { useServerEvents } from '@/state/events-context'
import type { WorktreeEntry } from '@/types'
import { Mono, RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/** What changes the list, or whether a worktree in it is in use. */
const RELOAD_ON = new Set(['worktrees', 'session', 'session-deleted', 'tasks', 'shells', 'hello'])

/**
 * Where releasing stands. One worktree at a time: `confirming` and `releasing` name it; `done` and `failed`
 * carry the line shown under the list until the next step.
 */
type Step =
  | { kind: 'idle' }
  | { kind: 'confirming'; root: string }
  | { kind: 'releasing'; root: string }
  | { kind: 'done'; message: string }
  | { kind: 'failed'; message: string }

/** A folder no chat knows and git no longer recognizes: its work cannot be saved, only deleted. */
const broken = (entry: WorktreeEntry) => entry.sessions.length === 0 && entry.branch === null && !entry.stuck

/**
 * Settings → Worktrees (docs/plan/lody-m2.md §10): what chats' worktrees take on the host's disk, and freeing
 * it by hand. Releasing commits what is left to the chat's branch and removes the folder; the chat stays and
 * restores it from the branch when it is opened again. Nothing is released by itself.
 */
export function WorktreesSection() {
  const { openSession } = useChat()
  /** `at` is when it was read; relative times are measured from it. */
  const [listing, setListing] = useState<{ worktrees: WorktreeEntry[]; at: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const { worktrees } = await api.listWorktrees()
      // A later read has the newer list, whichever answers first.
      if (read !== reads.current) return
      setListing({ worktrees, at: Date.now() })
      setError(null)
    } catch (reason) {
      if (read === reads.current) setError(errorMessage(reason, 'Could not load the worktrees.'))
    }
  }, [])
  useEffect(() => void load(), [load])
  useServerEvents((event) => {
    if (RELOAD_ON.has(event.type)) void load()
  })

  async function release(entry: WorktreeEntry) {
    setStep({ kind: 'releasing', root: entry.root })
    let next: Step
    try {
      const { released } = await api.releaseWorktree(entry.root, { discard: broken(entry) })
      const freed = entry.bytes ? `Freed ${formatBytes(entry.bytes)}.` : 'Released.'
      const where = released.saved ? 'Work left in it was committed to' : 'Its work is on'
      next = { kind: 'done', message: released.branch ? `${freed} ${where} ${released.branch}.` : freed }
    } catch (reason) {
      next = { kind: 'failed', message: errorMessage(reason, 'Could not release that worktree.') }
    }
    await load()
    // Its row is gone before its files are, and another one may be up by now: the list tells how this one went.
    setStep((current) => (current.kind === 'releasing' && current.root === entry.root ? next : current))
  }

  const worktrees = listing?.worktrees ?? []
  const total = worktrees.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0)
  const measured = worktrees.length > 0 && worktrees.every((entry) => entry.bytes !== null)
  const releasing = step.kind === 'releasing' && worktrees.some((entry) => entry.root === step.root)
  const note =
    step.kind === 'done' ? step.message : step.kind === 'releasing' && !releasing ? 'Deleting its files…' : null
  const problem = step.kind === 'failed' ? step.message : error

  return (
    <SettingsGroup
      title={measured ? `Worktrees · ${formatBytes(total)}` : 'Worktrees'}
      footer="Releasing commits whatever is left in the worktree to its branch, then deletes the folder, installed dependencies and build output included. The chat stays: your next message in it checks the branch out again."
    >
      {!listing && !error ? <SettingsRow label="Loading…" /> : null}
      {listing && worktrees.length === 0 ? (
        <SettingsRow
          label={<span className="text-muted-foreground">No worktrees on disk.</span>}
          hint="Chats started in a worktree of their own show here, with the space each takes."
        />
      ) : null}
      {listing
        ? worktrees.map((entry) => (
            <WorktreeRow
              key={entry.root}
              entry={entry}
              at={listing.at}
              confirming={(step.kind === 'confirming' || step.kind === 'releasing') && step.root === entry.root}
              releasing={releasing && step.root === entry.root}
              locked={releasing}
              onOpenChat={(id) => {
                openSession(id)
                navigate(chatRoutePath())
              }}
              onConfirm={() => setStep({ kind: 'confirming', root: entry.root })}
              onCancel={() => setStep({ kind: 'idle' })}
              onRelease={() => void release(entry)}
            />
          ))
        : null}
      {note ? <SettingsRow label={<span role="status">{note}</span>} /> : null}
      {problem ? (
        <SettingsRow
          label={
            <span role="alert" className="text-destructive">
              {problem}
            </span>
          }
        />
      ) : null}
    </SettingsGroup>
  )
}

/** One folder: what it is and takes, and Open chat / Release, or the in-place confirm while it is asked. */
function WorktreeRow({
  entry,
  at,
  confirming,
  releasing,
  locked,
  onOpenChat,
  onConfirm,
  onCancel,
  onRelease,
}: {
  entry: WorktreeEntry
  at: number
  confirming: boolean
  releasing: boolean
  /** Another release is running: nothing else can start. */
  locked: boolean
  onOpenChat: (sessionId: string) => void
  onConfirm: () => void
  onCancel: () => void
  onRelease: () => void
}) {
  const chat = entry.sessions[0]
  const others = entry.sessions.length - 1
  const lost = broken(entry)

  return (
    <SettingsRow
      label={
        <span className="flex min-w-0 flex-col">
          <span className="truncate">
            {chat ? chat.title : entry.stuck ? 'Released folder' : lost ? 'Unknown folder' : 'No chat'}
            {others > 0 ? <span className="text-muted-foreground"> + {others} more</span> : null}
          </span>
          <Mono>{entry.branch ?? entry.root}</Mono>
        </span>
      }
      hint={[
        entry.bytes === null ? 'Measuring…' : formatBytes(entry.bytes),
        entry.projectName,
        chat
          ? `Active ${formatRelative(entry.lastActiveAt, at)}`
          : entry.stuck
            ? `Some files could not be deleted: ${entry.stuck}`
            : lost
              ? 'Git no longer knows this folder, so its work cannot be saved'
              : 'Left behind by a deleted chat',
        entry.inUse ? 'In use' : null,
      ]
        .filter(Boolean)
        .join(' · ')}
    >
      {confirming ? (
        <div className="flex gap-2 sm:justify-end">
          <RowButton disabled={locked} onClick={onCancel}>
            Cancel
          </RowButton>
          <RowButton
            className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
            disabled={locked}
            onClick={onRelease}
          >
            {releasing
              ? 'Releasing…'
              : lost
                ? 'Delete, unsaved'
                : `Release ${entry.bytes ? formatBytes(entry.bytes) : ''}`.trim()}
          </RowButton>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {chat ? <RowButton onClick={() => onOpenChat(chat.id)}>Open chat</RowButton> : null}
          <RowButton
            disabled={entry.inUse || locked}
            title={entry.inUse ? 'A chat or a terminal is using it' : undefined}
            onClick={entry.stuck ? onRelease : onConfirm}
          >
            {entry.stuck ? 'Try again' : lost ? 'Delete' : 'Release'}
          </RowButton>
        </div>
      )}
    </SettingsRow>
  )
}
