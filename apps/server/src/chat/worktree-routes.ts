import { readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'

/** Settings → Worktrees: what chats' worktrees take on disk, and releasing them by hand. */
export function mountWorktreeRoutes(app: App, { worktrees }: Services) {
  app.get('/api/worktrees', (c) => c.json(worktrees.list()))

  /**
   * Frees a worktree's disk: work left in it is committed to its branch, then the folder goes. Answers once
   * its files are deleted, or with why they are not. Its chats stay and can restore it. `discard`: also delete a folder git no longer knows, whose work cannot be saved.
   */
  app.post('/api/worktrees/release', async (c) => {
    const body = await readJson(c)
    const root = typeof body?.root === 'string' ? body.root : ''
    if (!root) return c.json({ error: 'Name the worktree folder to release.' }, 400)
    return c.json({ released: await worktrees.release(root, { discardBroken: body?.discard === true }) })
  })
}
