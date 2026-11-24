import { existsSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { discoverPiSessions } from '../chat/pi-session-sync.ts'
import { clipText, readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { expandHome, listFolders } from './folders.ts'
import { gitBranch } from './git.ts'
import { createProject, getProject, listProjects } from './project-store.ts'

/** Projects: folders on this machine the agent works in, and browsing for one. */
export function mountProjectRoutes(app: App, { db, hub, agent, admin, piSync }: Services) {
  const branchOf = (project: { workspacePath: string }) => gitBranch(project.workspacePath)

  app.get('/api/projects', (c) => {
    discoverPiSessions(piSync)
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
  app.post('/api/projects', admin.require('Add a project folder the agent can work in'), async (c) => {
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
    discoverPiSessions(piSync)
    hub.broadcast({ type: 'projects' })
    return c.json({ project: { ...project, branch: branchOf(project) } }, 201)
  })

  app.get('/api/projects/:id/commands', async (c) => {
    const project = getProject(db, c.req.param('id'))
    if (!project) return c.json({ error: 'Project not found.' }, 404)
    return c.json({ commands: await agent.listCommands(project.workspacePath) })
  })
}
