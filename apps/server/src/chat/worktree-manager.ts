import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Database } from 'bun:sqlite'
import type { Runtimes } from '../runtimes/runtimes.ts'
import type { Hub } from '../events/hub.ts'
import { gitBranch } from '../projects/git.ts'
import {
  deleteFolder,
  folderBytes,
  removeLooseWorktree,
  TRASH,
  trashPath,
  WorktreeError,
} from '../projects/worktrees.ts'
import type { ShellManager } from '../shells/shells.ts'
import { tasksWithStatus } from '../tasks/task-store.ts'
import type { SessionDTO, WorktreeEntryDTO, WorktreeOverviewDTO } from '../types.ts'
import { getSession, getSessionWorktree, listWorktreeSessions, setSessionWorktree } from './session-store.ts'

/**
 * Worktrees and the disk they take (Settings → Worktrees). A chat's worktree is a full checkout, and
 * once the agent installs dependencies or builds, often hundreds of megabytes. Releasing one frees that
 * space without losing work: what is left in it is committed to its branch, the folder goes, and the
 * chat shows "restore" (docs/plan/lody-m2.md §3.2). The chat and its branch stay.
 *
 * Only by hand: nothing scans or releases on a timer.
 */

export type ReleaseResult = {
  root: string
  branch: string | null
  saved: boolean
  /** The chats that worked there, now showing their worktree as missing. */
  sessions: SessionDTO[]
}

export function createWorktreeManager(deps: {
  db: Database
  hub: Hub
  agent: Runtimes
  shells: ShellManager
  dataDir: string
}) {
  const { db, hub, agent, shells } = deps
  const base = resolve(deps.dataDir, 'worktrees')

  /** Each folder's size, and `lastActiveAt` when it was measured: once that moves on, it is measured again. */
  const sizes = new Map<string, { bytes: number; lastActiveAt: number }>()
  let measuring = false
  /** Released folders whose files are not gone yet: null while they are being deleted, else why they could not be. */
  const deletions = new Map<string, string | null>()

  const inside = (root: string, path: string) => path === root || path.startsWith(`${root}/`)

  /** Every folder that takes space and its chats: a pi CLI chat started in one shares it, a left-behind one has none. */
  function folders() {
    const found = new Map<string, string[]>()
    for (const { id, root } of listWorktreeSessions(db)) {
      const folder = resolve(root)
      found.set(folder, [...(found.get(folder) ?? []), id])
    }
    for (const project of subfolders(base)) {
      for (const folder of subfolders(project)) if (!found.has(folder)) found.set(folder, [])
    }
    for (const [folder, problem] of deletions) if (problem) found.set(folder, [])
    return found
  }

  function busy(sessionIds: string[], root: string) {
    return (
      sessionIds.some(
        (id) =>
          agent.isBusy(id) ||
          tasksWithStatus(db, 'running', id).length > 0 ||
          tasksWithStatus(db, 'queued', id).length > 0,
      ) ||
      shells
        .list()
        .some((shell) => shell.watchers > 0 && (inside(root, shell.cwd) || sessionIds.includes(shell.sessionId ?? '')))
    )
  }

  /** Answers at once, with the sizes known so far; the others follow, each with a `worktrees` event. */
  function list(): WorktreeOverviewDTO {
    const worktrees: WorktreeEntryDTO[] = []
    for (const [root, sessionIds] of folders()) {
      const stat = statSync(root, { throwIfNoEntry: false })
      if (!stat) continue
      const sessions = sessionIds.map((id) => getSession(db, id)).filter((item) => item !== null)
      worktrees.push({
        root,
        branch: gitBranch(root),
        projectName: sessions[0]?.projectName ?? null,
        sessions: sessions.map((item) => ({ id: item.id, title: item.title })),
        bytes: sizes.get(root)?.bytes ?? null,
        lastActiveAt: sessions.length > 0 ? Math.max(...sessions.map((item) => item.updatedAt)) : stat.mtimeMs,
        inUse: busy(sessionIds, root),
        stuck: deletions.get(root) ?? undefined,
      })
    }
    // Longest untouched first: the likeliest to go, and an order that holds while the sizes come in.
    worktrees.sort((a, b) => a.lastActiveAt - b.lastActiveAt)
    void measure(worktrees)
    return { worktrees }
  }

  /** One folder at a time: `du` over all of them together keeps every core busy for seconds. */
  async function measure(worktrees: WorktreeEntryDTO[]) {
    if (measuring) return
    measuring = true
    for (const { root, lastActiveAt, inUse } of worktrees) {
      const known = sizes.get(root)
      if (known && (inUse || known.lastActiveAt === lastActiveAt)) continue
      const bytes = await folderBytes(root)
      if (bytes === null) continue
      sizes.set(root, { bytes, lastActiveAt })
      hub.broadcast({ type: 'worktrees' })
    }
    measuring = false
  }

  /** Deletes a released folder's files. What cannot be deleted goes back on the list, with the reason. */
  async function deleteReleased(folder: string) {
    deletions.set(folder, null)
    const problem = await deleteFolder(folder)
    if (problem) deletions.set(folder, problem)
    else deletions.delete(folder)
    hub.broadcast({ type: 'worktrees' })
    if (problem) {
      throw new WorktreeError('Released, but some of its files could not be deleted. See the list for the reason.', 500)
    }
  }

  /** Deletes what is in the trash: after a chat was deleted, and at start, for what the last stop cut short. */
  function emptyTrash() {
    const waiting = subfolders(join(base, TRASH)).filter((folder) => deletions.get(folder) !== null)
    return Promise.allSettled(waiting.map(deleteReleased))
  }
  void emptyTrash()

  /**
   * Releases the worktree at `root`: its terminals end, its chats' agents unload, work left in it goes to
   * its branch, and the folder leaves the list. Resolves once its files are deleted too, so the space is free.
   * Refused while a chat there is working. For a folder released before whose files stayed: tries them again.
   */
  async function release(root: string, options: { discardBroken?: boolean } = {}): Promise<ReleaseResult> {
    const target = resolve(root)
    if (!existsSync(target)) throw new WorktreeError('That worktree is already gone.', 409)
    if (deletions.get(target)) {
      await deleteReleased(target)
      return { root: target, branch: null, saved: false, sessions: [] }
    }
    const sessionIds = folders().get(target)
    if (!sessionIds) throw new WorktreeError('That folder is not one of the desk’s worktrees.', 400)
    const refuseIfBusy = () => {
      if (!busy(sessionIds, target)) return
      throw new WorktreeError('A chat or a terminal is using this worktree. Try again when it is done.', 409)
    }
    refuseIfBusy()
    await Promise.allSettled([
      ...shells
        .list()
        .filter((shell) => inside(target, shell.cwd) || sessionIds.includes(shell.sessionId ?? ''))
        .map((shell) => shells.close(shell.id)),
      // The next message loads the agent again, in the restored folder.
      ...sessionIds.map((id) => agent.closeSession(id)),
    ])
    // Closing takes a moment, in which a message may have come in.
    refuseIfBusy()

    const moved = trashPath(target)
    const outcome = removeLooseWorktree(target, { ...options, moveTo: moved })
    sizes.delete(target)
    if (outcome.branch) {
      for (const id of sessionIds) {
        // The branch it was on, not the one it was made with: that is where the chat goes on.
        setSessionWorktree(db, id, { ...getSessionWorktree(db, id)!, branch: outcome.branch })
        agent.of(id).tell(id, releasedNote(outcome.branch, outcome.saved))
      }
    }
    const sessions = sessionIds.map((id) => getSession(db, id)).filter((item) => item !== null)
    for (const session of sessions) hub.publish(session.id, { type: 'session', session })
    hub.broadcast({ type: 'worktrees' })
    await deleteReleased(moved)
    return { root: target, ...outcome, sessions }
  }

  return { list, release, emptyTrash }
}

export type WorktreeManager = ReturnType<typeof createWorktreeManager>

/** What a chat's agent reads when the chat goes on after a release. */
const releasedNote = (branch: string, saved: boolean) =>
  `[Agent Desk] The user released this chat's worktree to free disk space. ${saved ? 'What was not committed yet is now a commit' : 'Nothing was left uncommitted'} on ${branch}, and the folder was checked out from that branch again before you read this. Files git ignores (installed dependencies, build output, local .env files) did not come back: install or make them again when you need them.`

/** The folders in `dir`, hidden ones (`.trash`) aside; none when it is not there. */
function subfolders(dir: string) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => join(dir, entry.name))
}
