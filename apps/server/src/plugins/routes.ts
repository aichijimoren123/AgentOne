import { readFileSync } from 'node:fs'
import { readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { getProject } from '../projects/project-store.ts'
import { expandHome } from '../projects/folders.ts'
import { HttpError } from '../agent/agent.ts'
import type { McpServerInput } from '../types.ts'

/**
 * The Plugins tab: MCP servers and skills on this terminal.
 *
 * Everything here is per terminal (docs/plan/plugins-and-models.md §1.5): the files live in this
 * machine's `~/.pi/agent` and in the project's `.pi/`. Through a hub the same paths work, because the
 * browser prefixes them with `/api/terminals/<id>` and the hub forwards to this desk unchanged.
 *
 * Reads are open to any paired device. Writes install code paths and credentials on the machine, so
 * they go through the admin gate: a browser on this machine acts directly, another device needs the
 * code printed in this terminal.
 */

/** A `SKILL.md`, for the detail view. */
function readSkillFile(path: string) {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    throw new HttpError(404, 'There is no skill at that path any more.')
  }
  return text
}

export function mountPluginRoutes(app: App, { db, hub, admin, mcp, skills }: Services) {
  /** The project a request is about, or 404. Its folder is where project-level config lives. */
  function projectFolder(id: string | undefined) {
    const project = getProject(db, id ?? '')
    if (!project) throw new HttpError(404, 'Project not found.')
    return expandHome(project.workspacePath)
  }

  /** What the services refuse (a bad entry, a file that is not JSON) is the request's fault, not a crash. */
  function edit(work: () => void) {
    try {
      work()
    } catch (error) {
      if (error instanceof HttpError) throw error
      throw new HttpError(400, error instanceof Error ? error.message : String(error))
    }
  }

  // MCP servers. `refresh=1` asks pi to reconnect instead of using the answer it gave a moment ago.
  app.get('/api/plugins/mcp', async (c) => {
    const cwd = projectFolder(c.req.query('projectId'))
    return c.json(await mcp.list(cwd, c.req.query('refresh') === '1'))
  })

  app.put(
    '/api/plugins/mcp/:name',
    admin.require((c) => `Change the MCP server "${c.req.param('name')}" on this machine`),
    async (c) => {
      const body = await readJson(c)
      const cwd = projectFolder(typeof body?.projectId === 'string' ? body.projectId : undefined)
      const input: McpServerInput = {
        name: c.req.param('name'),
        scope: body?.scope === 'project' ? 'project' : 'user',
        config: (body?.config ?? {}) as Record<string, unknown>,
      }
      edit(() => mcp.save(cwd, input))
      hub.broadcast({ type: 'plugins' })
      return c.json(await mcp.list(cwd, true))
    },
  )

  app.delete(
    '/api/plugins/mcp/:name',
    admin.require((c) => `Remove the MCP server "${c.req.param('name')}" from this machine`),
    async (c) => {
      const cwd = projectFolder(c.req.query('projectId'))
      const scope = c.req.query('scope') === 'project' ? 'project' : 'user'
      edit(() => mcp.remove(cwd, c.req.param('name'), scope))
      hub.broadcast({ type: 'plugins' })
      return c.json(await mcp.list(cwd, true))
    },
  )

  /** On or off without removing the entry. */
  app.patch(
    '/api/plugins/mcp/:name',
    admin.require((c) => `Switch the MCP server "${c.req.param('name')}"`),
    async (c) => {
      const body = await readJson(c)
      const cwd = projectFolder(typeof body?.projectId === 'string' ? body.projectId : undefined)
      if (typeof body?.enabled !== 'boolean') return c.json({ error: 'Send whether the server is enabled.' }, 400)
      const enabled = body.enabled
      edit(() => mcp.setEnabled(cwd, c.req.param('name'), body.scope === 'project' ? 'project' : 'user', enabled))
      hub.broadcast({ type: 'plugins' })
      return c.json(await mcp.list(cwd, true))
    },
  )

  // Skills.
  app.get('/api/plugins/skills', async (c) => {
    const cwd = projectFolder(c.req.query('projectId'))
    return c.json({ ...(await skills.list(cwd)), projectSkills: skills.projectSkills(cwd) })
  })

  app.get('/api/plugins/skills/file', async (c) => {
    const cwd = projectFolder(c.req.query('projectId'))
    const path = c.req.query('path') ?? ''
    const { skills: list } = await skills.list(cwd)
    const skill = list.find((item) => item.path === path)
    // Only a skill pi already loaded can be read: the query cannot name any other file.
    if (!skill) throw new HttpError(404, 'That is not a skill pi loaded.')
    return c.json({ skill, content: readSkillFile(skill.path) })
  })

  app.patch('/api/plugins/skills', admin.require('Switch a skill on this machine'), async (c) => {
    const body = await readJson(c)
    const cwd = projectFolder(typeof body?.projectId === 'string' ? body.projectId : undefined)
    if (typeof body?.path !== 'string' || typeof body.enabled !== 'boolean') {
      return c.json({ error: 'Send the skill path and whether it is enabled.' }, 400)
    }
    await skills.setEnabled(cwd, body.path, body.enabled).catch((error: unknown) => {
      throw new HttpError(400, error instanceof Error ? error.message : String(error))
    })
    hub.broadcast({ type: 'plugins' })
    return c.json({ ...(await skills.list(cwd)), projectSkills: skills.projectSkills(cwd) })
  })
}
