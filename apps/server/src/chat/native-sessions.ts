import type { Database } from 'bun:sqlite'
import { realpathSync } from 'node:fs'
import { createId, sha256 } from '../db/ids.ts'
import { HttpError } from '../http/errors.ts'
import type { App, Services } from '../http/context.ts'
import { expandHome } from '../projects/folders.ts'
import { getProject } from '../projects/project-store.ts'
import type { NativeThread } from '../runtimes/runtime.ts'
import type { ProjectDTO, RuntimeId, SessionDTO } from '../types.ts'
import { parseHistoryQuery } from './history.ts'

type Handle = { id: string; project_id: string; runtime: RuntimeId; runtime_ref: string; scope: string; hidden: number }
const missing = () => new HttpError(404, 'Native chat is no longer available.')

function pathsFor(db: Database, project: ProjectDTO) {
  const worktrees = db
    .query<{ path: string }, [string]>(
      'SELECT DISTINCT worktree_path AS path FROM sessions WHERE project_id=? AND worktree_path IS NOT NULL',
    )
    .all(project.id)
  const paths = new Set<string>()
  for (const path of [project.workspacePath, ...worktrees.map((t) => t.path)]) {
    try {
      const absolute = expandHome(path)
      paths.add(realpathSync(absolute))
      paths.add(absolute)
    } catch {
      /* A removed root must not fall back to another project. */
    }
  }
  return [...paths]
}

function projectThread(project: ProjectDTO, handle: Handle, thread: NativeThread): SessionDTO {
  return {
    id: handle.id,
    runtime: handle.runtime,
    external: true,
    projectId: project.id,
    projectName: project.name,
    projectSlug: project.slug,
    workspacePath: thread.cwd,
    projectPath: project.workspacePath,
    worktree: null,
    title: thread.title,
    preview: null,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    status: 'settled',
    approvalMode: 'ask',
    wakeEnabled: false,
    lastWakeAt: null,
    runKind: null,
  }
}

/** External IDs never enter sessions, messages, or the event hub. No ordinary write route can resolve them. */
export function mountNativeSessions(app: App, { db, agent }: Pick<Services, 'db' | 'agent'>) {
  function reader(id: RuntimeId) {
    const native = agent.runtime(id).nativeSessions
    if (!native) throw missing()
    return native
  }
  function projectFor(id: string) {
    const project = getProject(db, id)
    if (!project) throw missing()
    return project
  }
  function owned(id: RuntimeId, ref: string) {
    return db.query('SELECT 1 FROM sessions WHERE runtime=? AND runtime_ref=?').get(id, ref)
  }
  async function resolve(id: string, allowHidden = false) {
    const handle = db.query<Handle, [string]>('SELECT * FROM native_sessions WHERE id=?').get(id)
    if (!handle || (!allowHidden && handle.hidden) || owned(handle.runtime, handle.runtime_ref)) throw missing()
    const project = projectFor(handle.project_id)
    const native = reader(handle.runtime)
    const paths = pathsFor(db, project)
    if (!paths.length) throw missing()
    const { scope, threads } = await native.list(paths, null, handle.runtime_ref)
    const thread = threads.find((t) => t.ref === handle.runtime_ref)
    if (!thread || scope !== handle.scope || owned(handle.runtime, thread.ref)) throw missing()
    return { native, scope, ref: thread.ref, session: projectThread(project, handle, thread) }
  }

  const instance = createId('scope')
  // One index page per response. Normal chats never wait for the native list to finish.
  async function discover(project: ProjectDTO, runtime: RuntimeId, cursor: string | null) {
    const native = reader(runtime)
    const paths = pathsFor(db, project)
    const sessions: SessionDTO[] = []
    const hidden: string[] = []
    if (!paths.length) return { sessions, hidden, nextCursor: null, scope: null }
    const seen = new Set<string>()
    const page = await native.list(paths, cursor)
    db.transaction(() => {
      for (const thread of page.threads) {
        if (seen.has(thread.ref) || owned(runtime, thread.ref)) continue
        seen.add(thread.ref)
        const existing = db
          .query<Handle, [string, string, string]>(
            'SELECT * FROM native_sessions WHERE runtime=? AND scope=? AND runtime_ref=?',
          )
          .get(runtime, page.scope, thread.ref)
        const handle = existing ?? {
          id: createId('native'),
          project_id: project.id,
          runtime,
          runtime_ref: thread.ref,
          scope: page.scope,
          hidden: 0,
        }
        if (handle.project_id !== project.id) continue
        if (handle.hidden) {
          hidden.push(handle.id)
          continue
        }
        if (!existing)
          db.query('INSERT INTO native_sessions(id,project_id,runtime,runtime_ref,scope) VALUES(?,?,?,?,?)').run(
            handle.id,
            project.id,
            runtime,
            thread.ref,
            page.scope,
          )
        sessions.push(projectThread(project, handle, thread))
      }
    })()

    return { sessions, hidden, nextCursor: page.nextCursor, scope: sha256(instance + page.scope) }
  }
  const pending = new Map<string, ReturnType<typeof discover>>()
  app.get('/api/projects/:projectId/native-sessions/:runtime', async (c) => {
    const runtime = agent.runtime(c.req.param('runtime')).id
    const project = projectFor(c.req.param('projectId'))
    const cursor = c.req.query('cursor') || null
    const key = JSON.stringify([runtime, project.id, cursor])
    let loading = pending.get(key)
    if (!loading) {
      loading = discover(project, runtime, cursor).finally(() => pending.delete(key))
      pending.set(key, loading)
    }
    c.header('Cache-Control', 'no-store')
    return c.json(await loading)
  })
  app.post('/api/native-sessions/:id/:action', async (c) => {
    const action = c.req.param('action')
    if (action !== 'hide' && action !== 'restore') throw missing()
    const { session } = await resolve(c.req.param('id'), true)
    db.query('UPDATE native_sessions SET hidden=? WHERE id=?').run(Number(action === 'hide'), session.id)
    return c.json({ ok: true })
  })
  app.get('/api/native-sessions/:id/messages', async (c) => {
    const parsed = parseHistoryQuery(c.req.query(), 'legacy')
    if ('legacy' in parsed || 'error' in parsed)
      throw new HttpError(400, 'error' in parsed ? parsed.error : 'Native chat history requires pagination.')
    const { native, session, scope, ref } = await resolve(c.req.param('id'))
    c.header('Cache-Control', 'no-store')
    return c.json({ session, ...(await native.history(session, ref, scope, parsed.query)) })
  })
  app.get('/api/native-sessions/:id/messages/:messageId', async (c) => {
    const { native, session, scope, ref } = await resolve(c.req.param('id'))
    c.header('Cache-Control', 'no-store')
    return c.json({ message: await native.message(session, ref, scope, c.req.param('messageId')) })
  })
}
