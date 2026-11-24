import { getSession } from '../chat/session-store.ts'
import { clipText, readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { parseWakePolicy, serverTimeZone } from './wake-policy.ts'
import { getWake, getWakePolicy, listActivity, listWakes, saveWakePolicy } from './wake-store.ts'
import {
  createWebhook,
  deleteWebhook,
  deliveryEvent,
  getWebhook,
  listWebhooks,
  MAX_WEBHOOK_BODY,
  recentDeliveries,
  recordDelivery,
  updateWebhook,
  verifyDelivery,
  WEBHOOK_RATE_PER_HOUR,
} from './webhooks.ts'

/** Background updates: test wakes, the activity log, webhooks, and the rules they follow. */
export function mountWakeRoutes(app: App, { db, hub, waker, admin }: Services) {
  /**
   * Hands this chat a background event, as a scheduler or webhook later will. The model decides whether
   * it is worth saying; nothing is written to the chat when it is not. Spends model tokens, so devices
   * other than this machine need an admin code.
   */
  app.post(
    '/api/sessions/:id/wake',
    admin.require('Wake a chat with a test event (the model may answer in it)'),
    async (c) => {
      const session = getSession(db, c.req.param('id'))
      if (!session) return c.json({ error: 'Session not found.' }, 404)
      const body = await readJson(c)
      const summary = clipText(body?.summary, 500)
      if (!summary) return c.json({ error: 'Describe the event in a summary of up to 500 characters.' }, 400)
      const payload = body?.payload
      if (payload !== undefined && JSON.stringify(payload).length > 8000) {
        return c.json({ error: 'The payload is too large.' }, 400)
      }
      let dedupeKey: string | undefined
      if (body?.dedupeKey !== undefined) {
        dedupeKey = clipText(body.dedupeKey, 200) ?? undefined
        if (!dedupeKey) return c.json({ error: 'dedupeKey must be a short string.' }, 400)
      }
      let expiresAt: number | null = null
      if (body?.expiresInMs !== undefined) {
        const ms = body.expiresInMs
        if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
          return c.json({ error: 'expiresInMs must be a positive number.' }, 400)
        }
        expiresAt = Date.now() + ms
      }
      if (body?.urgent !== undefined && typeof body.urgent !== 'boolean') {
        return c.json({ error: 'urgent must be true or false.' }, 400)
      }
      const result = waker.enqueue({
        sessionId: session.id,
        source: 'manual',
        summary,
        payload,
        dedupeKey,
        expiresAt,
        urgent: body?.urgent === true,
      })
      return c.json(result, result.created ? 202 : 200)
    },
  )

  app.get('/api/sessions/:id/wakes', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    return c.json({ wakes: listWakes(db, session.id) })
  })

  app.post('/api/wakes/:id/cancel', (c) => {
    if (!getWake(db, c.req.param('id'))) return c.json({ error: 'Wake event not found.' }, 404)
    const wake = waker.cancel(c.req.param('id'))
    if (!wake) return c.json({ error: 'That event is not waiting anymore.' }, 409)
    return c.json({ wake })
  })

  /** What background events did lately, across chats: held, dropped, silent, said. */
  app.get('/api/wakes', (c) => c.json({ wakes: listActivity(db) }))

  // Webhooks: outside services post events for one chat. Creating one opens a door from outside,
  // so devices other than this machine need an admin code.
  app.get('/api/webhooks', (c) => c.json({ webhooks: listWebhooks(db) }))

  app.post('/api/webhooks', admin.require('Create a webhook that outside services can post to'), async (c) => {
    const body = await readJson(c)
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    if (!getSession(db, sessionId)) return c.json({ error: 'Pick the chat it wakes.' }, 400)
    const name = clipText(body?.name, 80)
    if (!name) return c.json({ error: 'Give the webhook a short name, such as "GitHub CI".' }, 400)
    if (body?.urgent !== undefined && typeof body.urgent !== 'boolean')
      return c.json({ error: 'urgent must be true or false.' }, 400)
    const created = createWebhook(db, { sessionId, name, urgent: body?.urgent === true }, Date.now())
    if (typeof created === 'string') return c.json({ error: created }, 409)
    hub.broadcast({ type: 'webhooks' })
    return c.json(created, 201)
  })

  app.patch('/api/webhooks/:id', async (c) => {
    if (!getWebhook(db, c.req.param('id'))) return c.json({ error: 'Webhook not found.' }, 404)
    const body = await readJson(c)
    const changes: { enabled?: boolean; urgent?: boolean } = {}
    for (const key of ['enabled', 'urgent'] as const) {
      if (body?.[key] === undefined) continue
      if (typeof body[key] !== 'boolean') return c.json({ error: `${key} must be true or false.` }, 400)
      changes[key] = body[key] as boolean
    }
    if (!Object.keys(changes).length) return c.json({ error: 'Send enabled or urgent.' }, 400)
    const webhook = updateWebhook(db, c.req.param('id'), changes)
    hub.broadcast({ type: 'webhooks' })
    return c.json({ webhook })
  })

  app.delete('/api/webhooks/:id', (c) => {
    if (!deleteWebhook(db, c.req.param('id'))) return c.json({ error: 'Webhook not found.' }, 404)
    hub.broadcast({ type: 'webhooks' })
    return c.json({ ok: true })
  })

  /**
   * Where outside services deliver. Signed with the hook's secret (see `verifyDelivery`). Unknown,
   * switched off and badly signed all look the same from outside.
   */
  app.post('/api/hooks/:id', async (c) => {
    const declared = Number(c.req.header('content-length') ?? 0)
    if (declared > MAX_WEBHOOK_BODY) return c.json({ error: 'Too large.' }, 413)
    const body = new Uint8Array(await c.req.arrayBuffer())
    if (body.length > MAX_WEBHOOK_BODY) return c.json({ error: 'Too large.' }, 413)
    const headers = c.req.raw.headers
    const hook = verifyDelivery(db, c.req.param('id'), headers, body)
    if (!hook) return c.json({ error: 'Not accepted.' }, 401)
    const now = Date.now()
    if (recentDeliveries(db, hook.id, now) >= WEBHOOK_RATE_PER_HOUR) {
      return c.json({ error: `More than ${WEBHOOK_RATE_PER_HOUR} deliveries in an hour.` }, 429)
    }
    const { event, created } = waker.enqueue(deliveryEvent(hook, headers, body, now))
    recordDelivery(db, hook.id, now)
    hub.broadcast({ type: 'webhooks' })
    return c.json({ ok: true, duplicate: !created, id: event.id }, created ? 202 : 200)
  })

  /** Rules for background updates: master switch, quiet hours, limits. */
  app.get('/api/wake-policy', (c) => c.json({ policy: getWakePolicy(db), serverTimeZone: serverTimeZone() }))

  app.put('/api/wake-policy', async (c) => {
    const parsed = parseWakePolicy(await readJson(c), getWakePolicy(db))
    if (typeof parsed === 'string') return c.json({ error: parsed }, 400)
    saveWakePolicy(db, parsed)
    waker.rulesChanged()
    hub.broadcast({ type: 'wake-policy' })
    return c.json({ policy: parsed, serverTimeZone: serverTimeZone() })
  })
}
