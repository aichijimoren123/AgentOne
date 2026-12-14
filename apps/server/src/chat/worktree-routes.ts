import { readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { WorktreeError } from '../projects/worktrees.ts'

/** Settings → Worktrees: what chats' worktrees take on disk, and releasing them by hand. */
export function mountWorktreeRoutes(app: App, { worktrees, hub }: Services) {
  app.get('/api/worktrees', async (c) => c.json(await worktrees.list()))

  /**
   * Frees a worktree's disk: work left in it is committed to its branch, then the folder goes. Its chats
   * stay and can restore it. `discard`: also delete a folder git no longer knows, whose work cannot be saved.
   */
  app.post('/api/worktrees/release', async (c) => {
    const body = await readJson(c)
    const root = typeof body?.root === 'string' ? body.root : ''
    if (!root) return c.json({ error: 'Name the worktree folder to release.' }, 400)
    try {
      const released = await worktrees.release(root, { discardBroken: body?.discard === true })
      hub.broadcast({ type: 'worktrees' })
      return c.json({ released })
    } catch (error) {
      if (error instanceof WorktreeError) return c.json({ error: error.message }, error.status)
      throw error
    }
  })
}
