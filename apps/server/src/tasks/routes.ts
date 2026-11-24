import type { App, Services } from '../http/context.ts'
import { listTasks } from './task-store.ts'

/** Background tasks: commands the user approved in a chat, and scheduled checks. */
export function mountTaskRoutes(app: App, { db, tasks }: Services) {
  // Background tasks: commands the user approved in a chat, and scheduled checks.
  app.get('/api/tasks', (c) => c.json({ tasks: listTasks(db) }))

  app.post('/api/tasks/:id/cancel', (c) => {
    const task = tasks.cancel(c.req.param('id'))
    if (!task) return c.json({ error: 'That task is not running.' }, 409)
    return c.json({ task })
  })
}
