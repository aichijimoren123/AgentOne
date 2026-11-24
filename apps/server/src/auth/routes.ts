import { readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { isLocalRequest } from './admin.ts'
import { setTrustPairedDevices, trustsPairedDevices } from './device-store.ts'

/** Personal mode: whether paired devices are trusted for admin actions. */
export function mountSecurityRoutes(app: App, { db, hub }: Services) {
  /**
   * Personal mode: trust every paired device for admin actions. Only a browser on the server
   * machine may turn it on, so a stolen cookie cannot switch the gate off; any device may turn it off.
   */
  app.get('/api/security', (c) => c.json({ trustPairedDevices: trustsPairedDevices(db) }))

  app.put('/api/security', async (c) => {
    const body = await readJson(c)
    if (typeof body?.trustPairedDevices !== 'boolean') {
      return c.json({ error: 'trustPairedDevices must be true or false.' }, 400)
    }
    const next = body.trustPairedDevices
    if (next && !trustsPairedDevices(db) && !isLocalRequest(c)) {
      return c.json({ error: 'Turn this on from a browser on the server machine.' }, 403)
    }
    setTrustPairedDevices(db, next)
    hub.broadcast({ type: 'security' })
    return c.json({ trustPairedDevices: next })
  })
}
