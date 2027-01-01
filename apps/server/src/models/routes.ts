import { readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { isRuntimeId } from '../runtimes/runtimes.ts'

/** Models the picker offers, the default one, and provider credentials. */
export function mountModelRoutes(app: App, { hub, agent, models, videoModels }: Services) {
  // `?runtime=codex`: the models that agent offers, in the same shape.
  app.get('/api/models', async (c) => {
    const runtime = c.req.query('runtime') ?? 'pi'
    if (!isRuntimeId(runtime)) return c.json({ error: 'runtime must be pi or codex.' }, 400)
    return c.json(await agent.runtime(runtime).listModels())
  })

  /** The agents a new chat here can run on. */
  app.get('/api/runtimes', async (c) => c.json({ runtimes: await agent.describe() }))

  app.get('/api/providers', async (c) => c.json({ providers: await models.listProviders() }))

  app.put('/api/providers/:id/key', async (c) => {
    const body = await readJson(c)
    const key = typeof body?.key === 'string' ? body.key.trim() : ''
    if (!key) return c.json({ error: 'Paste the API key first.' }, 400)
    if (key.length > 4096 || /\s/.test(key)) return c.json({ error: 'That does not look like an API key.' }, 400)
    await models.setApiKey(c.req.param('id'), key)
    hub.broadcast({ type: 'models' })
    return c.json({ ok: true })
  })

  app.delete('/api/providers/:id/key', async (c) => {
    await models.removeCredential(c.req.param('id'))
    hub.broadcast({ type: 'models' })
    return c.json({ ok: true })
  })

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

  // The model that watches videos for `watch_video`; null is Automatic.
  app.get('/api/models/video', async (c) => c.json(await videoModels.describe()))

  app.put('/api/models/video', async (c) => {
    const body = await readJson(c)
    const id = body?.id
    if (id !== null && typeof id !== 'string') return c.json({ error: 'Pick a model, or null for Automatic.' }, 400)
    if (!(await videoModels.choose(id))) return c.json({ error: `${id} does not take video.` }, 400)
    hub.broadcast({ type: 'models' })
    return c.json(await videoModels.describe())
  })
}
