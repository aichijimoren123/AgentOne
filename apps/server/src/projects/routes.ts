import { existsSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { indexPiSessions } from '../chat/pi-session-sync.ts'
import { locateRoot } from '../chat/session-root.ts'
import { clipText, readJsonBody as readJson } from '../http/body.ts'
import type { Context } from 'hono'
import type { App, AppEnv, Services } from '../http/context.ts'
import { isRuntimeId } from '../runtimes/runtimes.ts'
import { expandHome, listFolders } from './folders.ts'
import { FileAccessError, listProjectFiles, readProjectFile, refreshProjectFiles, searchProjectFiles } from './files.ts'
import { gitBranch } from './git.ts'
import { createProject, getProject, listProjects } from './project-store.ts'
import { listBranches } from './worktrees.ts'

/** Projects: folders on this machine the agent works in, and browsing for one. */
export function mountProjectRoutes(app: App, { db, hub, agent, piSync }: Services) {
  const branchOf = (project: { workspacePath: string }) => gitBranch(project.workspacePath)

  app.get('/api/projects', (c) => {
    indexPiSessions(piSync, { syncBodies: false })
    return c.json({ projects: listProjects(db).map((project) => ({ ...project, branch: branchOf(project) })) })
  })

  // The project picker browses folders on this machine before a project exists.
  app.get('/api/folders', (c) => {
    const path = c.req.query('path')?.trim() || '~'
    if (path.length > 240) return c.json({ error: 'That path is too long.' }, 400)
    try {
      return c.json(listFolders(path))
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  // A project names a folder the agent can read, edit, and run commands in.
  app.post('/api/projects', async (c) => {
    const body = await readJson(c)
    const name = clipText(body?.name, 80)
    const workspacePath = clipText(body?.workspacePath, 240)
    if (!name) return c.json({ error: 'Give the project a name.' }, 400)
    if (!workspacePath) return c.json({ error: 'Give the project a workspace path.' }, 400)
    const folder = expandHome(workspacePath)
    if (!isAbsolute(folder)) return c.json({ error: 'Use a full path, such as ~/code/app or /Users/me/app.' }, 400)
    if (!existsSync(folder) || !statSync(folder).isDirectory()) {
      return c.json({ error: `There is no folder at ${workspacePath} on the server machine.` }, 400)
    }
    const project = createProject(db, name, workspacePath)
    indexPiSessions(piSync, { syncBodies: false })
    hub.broadcast({ type: 'projects' })
    return c.json({ project: { ...project, branch: branchOf(project) } }, 201)
  })

  // The local branches a new chat's worktree can start from (docs/plan/lody-m2.md §4.1).
  app.get('/api/projects/:id/branches', (c) => {
    const project = getProject(db, c.req.param('id'))
    if (!project) return c.json({ error: 'Project not found.' }, 404)
    return c.json({ current: branchOf(project), branches: listBranches(project.workspacePath) })
  })

  app.get('/api/projects/:id/commands', async (c) => {
    const project = getProject(db, c.req.param('id'))
    if (!project) return c.json({ error: 'Project not found.' }, 404)
    const runtime = c.req.query('runtime') ?? 'pi'
    if (!isRuntimeId(runtime)) return c.json({ error: 'runtime must be pi or codex.' }, 400)
    return c.json({ commands: await agent.runtime(runtime).listCommands(project.workspacePath) })
  })

  // The side panel's Files: read-only browsing inside a project folder, or the folder of the chat that
  // `session` names (docs/plan/lody-m2.md §3.1).
  function withProject<T>(c: Context<AppEnv>, read: (workspacePath: string) => T) {
    const located = locateRoot(db, c.req.param('id') ?? '', c.req.query('session'))
    if (!located) return c.json({ error: 'Project or chat not found.' }, 404)
    try {
      return c.json(read(located.root) as object)
    } catch (error) {
      if (error instanceof FileAccessError) return c.json({ error: error.message }, error.status)
      throw error
    }
  }

  app.get('/api/projects/:id/files', (c) => withProject(c, (root) => listProjectFiles(root, c.req.query('path') ?? '')))

  app.get('/api/projects/:id/file', (c) => withProject(c, (root) => readProjectFile(root, c.req.query('path') ?? '')))

  app.get('/api/projects/:id/files/search', (c) =>
    withProject(c, (root) => ({ results: searchProjectFiles(root, (c.req.query('q') ?? '').slice(0, 200)) })),
  )

  app.post('/api/projects/:id/files/refresh', (c) =>
    withProject(c, (root) => {
      refreshProjectFiles(root)
      return { ok: true }
    }),
  )
}
