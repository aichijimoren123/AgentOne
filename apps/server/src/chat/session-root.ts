import type { Database } from 'bun:sqlite'
import type { Hub } from '../events/hub.ts'
import { getProject } from '../projects/project-store.ts'
import { restoreWorktree } from '../projects/worktrees.ts'
import type { ProjectDTO, SessionDTO } from '../types.ts'
import { getSession, getSessionWorktree, otherSessionsOnWorktree } from './session-store.ts'

/**
 * Where a request about a project's files works: the project folder, or — when it names a chat — the
 * folder that chat works in. They differ once a chat has a worktree of its own (docs/plan/lody-m2.md).
 * Files, Changes and terminals all ask here, so a side panel opened for a chat shows that chat's files.
 */
export type ChatRoot = { project: ProjectDTO; session: SessionDTO | null; root: string }

/**
 * `null` when the project does not exist, or the chat named is not one of its chats (a 404 either way:
 * a chat id must not open another project's folder).
 */
export function locateRoot(db: Database, projectId: string, sessionId: string | undefined | null): ChatRoot | null {
  const project = getProject(db, projectId)
  if (!project) return null
  if (!sessionId) return { project, session: null, root: project.workspacePath }
  const session = getSession(db, sessionId)
  if (!session || session.projectId !== project.id) return null
  return { project, session, root: session.workspacePath }
}

/**
 * Checks a chat's worktree out again when its folder is gone (released, or removed by hand), so the chat can go on
 * in it. Nothing happens to a chat whose folder is there. Throws a WorktreeError when it cannot come back.
 */
export function bringBackWorktree(db: Database, hub: Hub, session: SessionDTO): SessionDTO {
  const worktree = session.worktree?.missing ? getSessionWorktree(db, session.id) : null
  if (!worktree) return session
  restoreWorktree({ ...worktree, projectPath: session.projectPath })
  for (const id of [session.id, ...otherSessionsOnWorktree(db, worktree.root, session.id)]) {
    const restored = getSession(db, id)
    if (restored) hub.publish(id, { type: 'session', session: restored })
  }
  return getSession(db, session.id) ?? session
}
