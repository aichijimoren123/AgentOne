import { readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'

/** Models the picker offers, the default one, and provider credentials. */
export function mountModelRoutes(app: App, { hub, models, admin }: Services) {
  app.get('/api/models', async (c) => c.json(await models.listModels()))

  app.get('/api/providers', async (c) => c.json({ providers: await models.listProviders() }))

  // Saving or removing a key changes what this machine can spend money on.
  app.put(
    '/api/providers/:id/key',
    admin.require((c) => `Save an API key for ${c.req.param('id')}`),
    async (c) => {
      const body = await readJson(c)
      const key = typeof body?.key === 'string' ? body.key.trim() : ''
      if (!key) return c.json({ error: 'Paste the API key first.' }, 400)
      if (key.length > 4096 || /\s/.test(key)) return c.json({ error: 'That does not look like an API key.' }, 400)
      await models.setApiKey(c.req.param('id'), key)
      hub.broadcast({ type: 'models' })
      return c.json({ ok: true })
    },
  )

  app.delete(
    '/api/providers/:id/key',
    admin.require((c) => `Remove the saved credential for ${c.req.param('id')}`),
    async (c) => {
      await models.removeCredential(c.req.param('id'))
      hub.broadcast({ type: 'models' })
      return c.json({ ok: true })
    },
  )

  // Which models the picker offers and which one is the default. Shared with the pi CLI.
  app.put('/api/models/enabled', async (c) => {
    const body = await readJson(c)
    const ids = body?.ids
    if (ids !== null && !(Array.isArray(ids) && ids.every((id) => typeof id === 'string'))) {
      return c.json({ error: 'Send a list of model ids, or null for all.' }, 400)
    }
    await models.setEnabledModels(ids)
    hub.broadcast({ type: 'models' })
    return c.json(await models.listModels())
  })

  app.put('/api/models/default', async (c) => {
    const body = await readJson(c)
    const id = typeof body?.id === 'string' ? body.id : ''
    if (!id) return c.json({ error: 'Pick a model.' }, 400)
    await models.setDefaultModel(id)
    hub.broadcast({ type: 'models' })
    return c.json(await models.listModels())
  })
}
