import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { Database } from 'bun:sqlite'
import type { Agent } from '../agent/agent.ts'
import type { Hub } from '../events/hub.ts'
import {
  folderBytes,
  removeLooseWorktree,
  removeWorktree,
  worktreeBranch,
  WorktreeError,
} from '../projects/worktrees.ts'
import type { ShellManager } from '../shells/shells.ts'
import { tasksWithStatus } from '../tasks/task-store.ts'
import type { SessionDTO, WorktreeEntryDTO, WorktreeOverviewDTO } from '../types.ts'
import { getSession, getSessionWorktree, listWorktreeSessions } from './session-store.ts'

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

type Group = { root: string; sessionIds: string[] }

export function createWorktreeManager(deps: {
  db: Database
  hub: Hub
  agent: Agent
  shells: ShellManager
  dataDir: string
}) {
  const { db, hub, agent, shells } = deps
  const base = resolve(deps.dataDir, 'worktrees')

  const inside = (root: string, path: string) => path === root || path.startsWith(`${root}/`)

  /** Chats' worktrees, grouped by folder: a pi CLI chat started in one shares it. */
  function groups(): Group[] {
    const byRoot = new Map<string, Group>()
    for (const row of listWorktreeSessions(db)) {
      const group = byRoot.get(row.root) ?? { root: row.root, sessionIds: [] }
      group.sessionIds.push(row.id)
      byRoot.set(row.root, group)
    }
    return [...byRoot.values()]
  }

  /** Folders under `worktrees/<project>/` no chat points at. */
  function looseFolders(known: Set<string>): string[] {
    if (!existsSync(base)) return []
    const found: string[] = []
    for (const project of safeList(base)) {
      const projectDir = join(base, project)
      for (const name of safeList(projectDir)) {
        const folder = join(projectDir, name)
        if (!known.has(resolve(folder))) found.push(folder)
      }
    }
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

  async function list(): Promise<WorktreeOverviewDTO> {
    const known = new Set<string>()
    const entries: Promise<WorktreeEntryDTO>[] = []
    for (const group of groups()) {
      known.add(resolve(group.root))
      if (!existsSync(group.root)) continue
      const sessions = group.sessionIds.map((id) => getSession(db, id)).filter((item) => item !== null)
      const first = sessions[0]
      entries.push(
        folderBytes(group.root).then((bytes) => ({
          root: group.root,
          branch: getSessionWorktree(db, group.sessionIds[0] ?? '')?.branch ?? worktreeBranch(group.root),
          projectName: first?.projectName ?? null,
          sessions: sessions.map((item) => ({ id: item.id, title: item.title })),
          bytes,
          lastActiveAt: Math.max(0, ...sessions.map((item) => item.updatedAt)),
          inUse: busy(group.sessionIds, group.root),
        })),
      )
    }
    for (const folder of looseFolders(known)) {
      entries.push(
        folderBytes(folder).then((bytes) => ({
          root: folder,
          branch: worktreeBranch(folder),
          projectName: null,
          sessions: [],
          bytes,
          lastActiveAt: safeMtime(folder),
          inUse: busy([], folder),
        })),
      )
    }
    const worktrees = await Promise.all(entries)
    // Biggest first: that is where releasing frees the most.
    worktrees.sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0) || b.lastActiveAt - a.lastActiveAt)
    return { worktrees }
  }

  /**
   * Releases the worktree at `root`: its terminals end, its chats' agents unload, work left in it goes to
   * its branch, and the folder is removed. Refused while a chat there is working.
   */
  async function release(root: string, options: { discardBroken?: boolean } = {}): Promise<ReleaseResult> {
    const target = resolve(root)
    if (!target.startsWith(`${base}${sep}`)) {
      throw new WorktreeError('That folder is not one of the desk’s worktrees.', 400)
    }
    const group = groups().find((item) => resolve(item.root) === target)
    const sessionIds = group?.sessionIds ?? []
    if (!existsSync(target)) throw new WorktreeError('That worktree is already gone.', 409)
    if (busy(sessionIds, target)) {
      throw new WorktreeError('A chat or a terminal is using this worktree. Try again when it is done.', 409)
    }
    await Promise.allSettled(
      shells
        .list()
        .filter((shell) => inside(target, shell.cwd) || sessionIds.includes(shell.sessionId ?? ''))
        .map((shell) => shells.close(shell.id)),
    )
    // The next message loads the agent again, in the restored folder.
    await Promise.allSettled(sessionIds.map((id) => agent.closeSession(id)))

    const outcome = removeFolder(target, sessionIds, options)
    const sessions = sessionIds.map((id) => getSession(db, id)).filter((item) => item !== null)
    for (const session of sessions) hub.publish(session.id, { type: 'session', session })
    return { root: target, ...outcome, sessions }
  }

  /** Through its chat's project, or through the worktree itself when that project folder moved or no chat knows it. */
  function removeFolder(root: string, sessionIds: string[], options: { discardBroken?: boolean }) {
    for (const id of sessionIds) {
      const session = getSession(db, id)
      const stored = getSessionWorktree(db, id)
      if (!session || !stored) continue
      try {
        return removeWorktree({ ...stored, projectPath: session.projectPath })
      } catch (error) {
        if (!(error instanceof WorktreeError && error.status === 400)) throw error
      }
      break
    }
    return removeLooseWorktree(root, options)
  }

  return { list, release }
}

export type WorktreeManager = ReturnType<typeof createWorktreeManager>

function safeList(dir: string) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

function safeMtime(path: string) {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}
