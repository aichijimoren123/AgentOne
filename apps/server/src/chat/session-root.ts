import type { Database } from 'bun:sqlite'
import { getProject } from '../projects/project-store.ts'
import type { ProjectDTO, SessionDTO } from '../types.ts'
import { getSession } from './session-store.ts'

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
