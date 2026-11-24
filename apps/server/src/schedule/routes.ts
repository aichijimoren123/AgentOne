import { getSession } from '../chat/session-store.ts'
import { readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { getWakePolicy } from '../wake/wake-store.ts'
import { parseScheduleInput } from './schedule.ts'
import { createSchedule, deleteSchedule, getSchedule, listSchedules, setScheduleEnabled } from './schedule-store.ts'

/** Reminders and check-ins, per chat and across chats. */
export function mountScheduleRoutes(app: App, { db, scheduler }: Services) {
  /** Every chat's reminders and check-ins, soonest first. */
  app.get('/api/schedules', (c) => c.json({ schedules: listSchedules(db) }))

  app.get('/api/sessions/:id/schedules', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    return c.json({ schedules: listSchedules(db, session.id) })
  })

  /** Same shape the agent's create_schedule tool takes; times are in the background-updates time zone. */
  app.post('/api/sessions/:id/schedules', async (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    const parsed = parseScheduleInput(await readJson(c), { timeZone: getWakePolicy(db).timeZone, now: Date.now() })
    if (typeof parsed === 'string') return c.json({ error: parsed }, 400)
    if (parsed.command) {
      // A command that runs unattended is approved in the chat, where the agent asks for it.
      return c.json(
        { error: 'Ask the agent in the chat for a scheduled check; it will ask you to approve the command.' },
        400,
      )
    }
    const schedule = createSchedule(db, { sessionId: session.id, ...parsed, createdBy: 'user' }, Date.now())
    if (typeof schedule === 'string') return c.json({ error: schedule }, 409)
    scheduler.changed()
    return c.json({ schedule }, 201)
  })

  app.patch('/api/schedules/:id', async (c) => {
    const body = await readJson(c)
    if (typeof body?.enabled !== 'boolean') return c.json({ error: 'Send enabled: true or false.' }, 400)
    const schedule = setScheduleEnabled(db, c.req.param('id'), body.enabled, Date.now())
    if (schedule === null) return c.json({ error: 'Schedule not found.' }, 404)
    if (typeof schedule === 'string') return c.json({ error: schedule }, 409)
    scheduler.changed()
    return c.json({ schedule })
  })

  app.delete('/api/schedules/:id', (c) => {
    if (!deleteSchedule(db, c.req.param('id'))) return c.json({ error: 'Schedule not found.' }, 404)
    scheduler.changed()
    return c.json({ ok: true })
  })

  /** Fires an active schedule now, to try it out. Its regular runs stay as they were. */
  app.post('/api/schedules/:id/run', (c) => {
    if (!getSchedule(db, c.req.param('id'))) return c.json({ error: 'Schedule not found.' }, 404)
    const result = scheduler.runNow(c.req.param('id'))
    if (!result) return c.json({ error: 'Resume the schedule first.' }, 409)
    return c.json(result, 202)
  })
}
