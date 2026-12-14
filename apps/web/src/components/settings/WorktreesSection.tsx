import { Suspense, use, useState, useTransition } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { chatRoutePath, navigate } from '@/hooks/use-hash-route'
import { formatBytes } from '@/lib/images'
import { formatRelative } from '@/lib/time'
import { useChat } from '@/state/chat-context'
import { useServerEvents } from '@/state/events-context'
import type { WorktreeEntry } from '@/types'
import { Mono, RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/**
 * One read of the host's worktrees. Never rejects: a failure is a value, so `use()` needs no error boundary.
 * `at` is when it was read; relative times are measured from it.
 */
type Listing = { ok: true; worktrees: WorktreeEntry[]; at: number } | { ok: false; error: string }

function readWorktrees(): Promise<Listing> {
  return api.listWorktrees().then(
    (overview): Listing => ({ ok: true, worktrees: overview.worktrees, at: Date.now() }),
    (reason: unknown): Listing => ({ ok: false, error: errorMessage(reason, 'Could not load the worktrees.') }),
  )
}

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
const broken = (entry: WorktreeEntry) => entry.sessions.length === 0 && entry.branch === null

/**
 * Settings → Worktrees (docs/plan/lody-m2.md §10): what chats' worktrees take on the host's disk, and freeing
 * it by hand. Releasing commits what is left to the chat's branch and removes the folder; the chat stays and
 * restores it from the branch when it is opened again. Nothing is released by itself.
 */
export function WorktreesSection() {
  // Read once when the section opens; a reload swaps in a new read inside a transition, so the list on screen
  // stays until the new one is in (no Loading flash).
  const [listing, setListing] = useState(readWorktrees)
  const [, startTransition] = useTransition()
  const [step, setStep] = useState<Step>({ kind: 'idle' })

  const reload = () => startTransition(() => setListing(readWorktrees()))
  useServerEvents((event) => {
    if (event.type === 'worktrees' || event.type === 'hello') reload()
  })

  async function release(entry: WorktreeEntry) {
    setStep({ kind: 'releasing', root: entry.root })
    try {
      const { released } = await api.releaseWorktree(entry.root, { discard: broken(entry) })
      const freed = entry.bytes ? `Freed ${formatBytes(entry.bytes)}.` : 'Released.'
      const where = released.saved ? 'Work left in it was committed to' : 'Its work is on'
      setStep({ kind: 'done', message: released.branch ? `${freed} ${where} ${released.branch}.` : freed })
      reload()
    } catch (reason) {
      setStep({ kind: 'failed', message: errorMessage(reason, 'Could not release that worktree.') })
    }
  }

  return (
    <Suspense
      fallback={
        <SettingsGroup title="Worktrees">
          <SettingsRow label="Loading…" />
        </SettingsGroup>
      }
    >
      <WorktreeList listing={listing} step={step} onStep={setStep} onRelease={(entry) => void release(entry)} />
    </Suspense>
  )
}

function WorktreeList({
  listing,
  step,
  onStep,
  onRelease,
}: {
  listing: Promise<Listing>
  step: Step
  onStep: (step: Step) => void
  onRelease: (entry: WorktreeEntry) => void
}) {
  const { openSession } = useChat()
  const result = use(listing)
  const worktrees = result.ok ? result.worktrees : []
  const total = worktrees.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0)
  const releasing = step.kind === 'releasing'

  return (
    <SettingsGroup
      title={worktrees.length > 0 ? `Worktrees · ${formatBytes(total)}` : 'Worktrees'}
      footer="Releasing commits whatever is left in the worktree to its branch, then deletes the folder, installed dependencies and build output included. The chat stays: open it and choose Restore to check the branch out again."
    >
      {result.ok && worktrees.length === 0 ? (
        <SettingsRow
          label={<span className="text-muted-foreground">No worktrees on disk.</span>}
          hint="Chats started in a worktree of their own show here, with the space each takes."
        />
      ) : null}
      {result.ok
        ? worktrees.map((entry) => (
            <WorktreeRow
              key={entry.root}
              entry={entry}
              at={result.at}
              confirming={(step.kind === 'confirming' || step.kind === 'releasing') && step.root === entry.root}
              releasing={releasing && step.root === entry.root}
              locked={releasing}
              onOpenChat={(id) => {
                openSession(id)
                navigate(chatRoutePath())
              }}
              onConfirm={() => onStep({ kind: 'confirming', root: entry.root })}
              onCancel={() => onStep({ kind: 'idle' })}
              onRelease={() => onRelease(entry)}
            />
          ))
        : null}
      {step.kind === 'done' ? <SettingsRow label={<span role="status">{step.message}</span>} /> : null}
      {!result.ok || step.kind === 'failed' ? (
        <SettingsRow
          label={
            <span role="alert" className="text-destructive">
              {result.ok ? (step.kind === 'failed' ? step.message : null) : result.error}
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
            {chat ? chat.title : lost ? 'Unknown folder' : 'No chat'}
            {others > 0 ? <span className="text-muted-foreground"> + {others} more</span> : null}
          </span>
          <Mono>{entry.branch ?? entry.root}</Mono>
        </span>
      }
      hint={[
        entry.bytes === null ? 'Size unknown' : formatBytes(entry.bytes),
        entry.projectName,
        chat
          ? `Active ${formatRelative(entry.lastActiveAt, at)}`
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
            onClick={onConfirm}
          >
            {lost ? 'Delete' : 'Release'}
          </RowButton>
        </div>
      )}
    </SettingsRow>
  )
}
