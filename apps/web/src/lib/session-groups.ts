import { projectLocation } from '@/lib/project-location'
import type { Project, Session } from '@/types'

export type ProjectGroup = {
  projectId: string
  name: string
  /** Where the folder is, for a tooltip. */
  location: string
  /** Newest first, in the order the sessions came in. */
  sessions: Session[]
}

/**
 * Nests sessions under their projects. Projects with recent chats come first; projects without any
 * follow, newest first, unless `includeEmpty` is off (e.g. while searching).
 */
export function groupByProject(sessions: Session[], projects: Project[], includeEmpty: boolean): ProjectGroup[] {
  const names = new Map(projects.map((project) => [project.id, project.name]))
  const groups = new Map<string, ProjectGroup>()
  for (const session of sessions) {
    let group = groups.get(session.projectId)
    if (!group) {
      group = {
        projectId: session.projectId,
        name: names.get(session.projectId) ?? session.projectName,
        location: projectLocation(session),
        sessions: [],
      }
      groups.set(session.projectId, group)
    }
    group.sessions.push(session)
  }

  const active = [...groups.values()].sort(
    (a, b) => Math.max(...b.sessions.map((s) => s.updatedAt)) - Math.max(...a.sessions.map((s) => s.updatedAt)),
  )
  if (!includeEmpty) return active

  const empty = projects
    .filter((project) => !groups.has(project.id))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((project) => ({
      projectId: project.id,
      name: project.name,
      location: projectLocation(project),
      sessions: [],
    }))
  return [...active, ...empty]
}
