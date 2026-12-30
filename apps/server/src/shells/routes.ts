import { existsSync, statSync } from 'node:fs'
import { readJsonBody } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { expandHome } from '../projects/folders.ts'
import { locateRoot } from '../chat/session-root.ts'
import type { ShellReplay } from './shells.ts'

/** Most bytes one input request may carry (a large paste). */
const MAX_INPUT = 64 * 1024

/**
 * Terminals in a project folder. Output streams as SSE and keystrokes come as small POSTs, so this
 * works through a hub's link unchanged. Named "shells" here because a hub's "terminals" are machines.
 */
export function mountShellRoutes(app: App, { db, hub, shells, streams }: Services) {
  app.get('/api/shells', (c) => c.json({ shells: shells.list(c.req.query('projectId') || undefined) }))

  app.post('/api/projects/:id/shells', async (c) => {
    const body = await readJsonBody(c)
    // A terminal for a chat opens where that chat works (docs/plan/lody-m2.md §3.1).
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : undefined
    const located = locateRoot(db, c.req.param('id'), sessionId)
    if (!located) return c.json({ error: 'Project or chat not found.' }, 404)
    const cwd = expandHome(located.root)
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
      return c.json({ error: `There is no folder at ${located.root} on the server machine.` }, 400)
    }
    const shell = shells.open({
      projectId: located.project.id,
      // Only a chat with a worktree has terminals of its own; others share the project folder's.
      sessionId: located.session?.worktree ? located.session.id : null,
      cwd,
      cols: body?.cols as number,
      rows: body?.rows as number,
    })
    return c.json({ shell }, 201)
  })

  app.get('/api/shells/:id', (c) => {
    const shell = shells.get(c.req.param('id'))
    return shell ? c.json({ shell }) : c.json({ error: 'Terminal not found.' }, 404)
  })

  /**
   * `snapshot` (output since byte `since`), then `output`, `exit`, and finally `closed`. A browser
   * that reconnects passes the offset it has reached and gets only what it missed.
   */
  app.get('/api/shells/:id/stream', (c) => {
    const id = c.req.param('id')
    if (!shells.get(id)) return c.json({ error: 'Terminal not found.' }, 404)
    const since = Number(c.req.query('since') ?? 0)
    let snapshot: ShellReplay | undefined
    return streams.open(c, {
      // Called before `initial`, in the same tick: no output can fall between the two.
      subscribe(send) {
        try {
          const watch = shells.attach(id, since, (event) => send(event.type, event))
          snapshot = watch.replay
          // A worktree is in use while a browser shows a terminal in it.
          hub.broadcast({ type: 'worktrees' })
          return () => {
            watch.detach()
            hub.broadcast({ type: 'worktrees' })
          }
        } catch {
          return () => {}
        }
      },
      initial: () => (snapshot ? { event: 'snapshot', data: snapshot } : { event: 'closed', data: { id } }),
    })
  })

  app.post('/api/shells/:id/input', async (c) => {
    const body = await readJsonBody(c)
    const data = body?.data
    if (typeof data !== 'string' || data.length === 0) return c.json({ error: 'Send some input.' }, 400)
    if (Buffer.byteLength(data) > MAX_INPUT) return c.json({ error: 'That is too much input at once.' }, 400)
    shells.write(c.req.param('id'), data)
    return c.json({ ok: true })
  })

  app.post('/api/shells/:id/resize', async (c) => {
    const body = await readJsonBody(c)
    return c.json({ shell: shells.resize(c.req.param('id'), body?.cols as number, body?.rows as number) })
  })

  /** Closing a terminal ends its shell and everything started in it. */
  app.delete('/api/shells/:id', async (c) => {
    const result = await shells.close(c.req.param('id'))
    return c.json({ ok: true, ...result })
  })
}
