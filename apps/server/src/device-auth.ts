import { randomBytes } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import type { Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { AdminGate } from './admin.ts'
import {
  findDeviceByToken,
  getPendingDevice,
  hashesEqual,
  listDevices,
  normalizePairingCode,
  pairDevice,
  registerFailedAttempt,
  revokeDevice,
  sha256,
  toDeviceDTO,
  touchDevice,
} from './db.ts'
import type { Pusher } from './push.ts'
import type { DeviceDTO } from './types.ts'

export const COOKIE = 'agent_desk_token'
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30

export type DeviceEnv = { Variables: { device: DeviceDTO } }

export type DeviceAuthOptions = {
  db: Database
  admin: AdminGate
  pusher: Pusher
  rotatePairingCode: () => string
  /** Tells every paired browser the device list changed. */
  devicesChanged: () => void
  /** Cuts a device's open streams (it signed out or was revoked). */
  closeStreams: (deviceId: string) => void
  /** Body of `/api/whoami` and `/api/me` for a paired device. */
  profile: (c: Context, device: DeviceDTO) => Record<string, unknown>
  /** Paths that need no pairing cookie, besides health, pair, and whoami. */
  isPublic?: (path: string) => boolean
}

/**
 * Pairing and paired browsers: the cookie check on every `/api/*` request, the one-time pairing code,
 * sign out, the device list, and Web Push subscriptions. The standalone desk and the hub both mount it.
 */
export function mountDeviceAuth<E extends DeviceEnv>(app: Hono<E>, options: DeviceAuthOptions) {
  const { db, admin, pusher } = options

  app.use('/api/*', async (c, next) => {
    const path = c.req.path
    if (path === '/api/health' || path === '/api/pair' || path === '/api/whoami' || options.isPublic?.(path)) {
      return next()
    }
    const token = getCookie(c, COOKIE)
    if (!token) return c.json({ error: 'This browser is not paired.' }, 401)
    const row = findDeviceByToken(db, token)
    if (!row) return c.json({ error: 'This browser is not paired.' }, 401)
    const lastSeenAt = touchDevice(db, row.id)
    c.set('device', toDeviceDTO(row, lastSeenAt))
    await next()
  })

  app.get('/api/whoami', (c) => {
    const token = getCookie(c, COOKIE)
    const row = token ? findDeviceByToken(db, token) : null
    if (!row) return c.json({ paired: false })
    const lastSeenAt = touchDevice(db, row.id)
    return c.json({ paired: true, ...options.profile(c, toDeviceDTO(row, lastSeenAt)) })
  })

  app.post('/api/pair', async (c) => {
    const body = await readJsonBody(c)
    const code = typeof body?.code === 'string' ? body.code : ''
    const label = cleanLabel(body?.label)
    const pending = getPendingDevice(db)
    if (!pending?.pairing_code_hash || pending.pairing_expires_at == null) {
      options.rotatePairingCode()
      return c.json(
        { error: 'No pairing code is active. A new one was printed in the server terminal.' },
        401,
      )
    }
    if (pending.pairing_expires_at <= Date.now()) {
      options.rotatePairingCode()
      return c.json({ error: 'That code expired. A new one is in the server terminal.' }, 401)
    }

    const normalized = normalizePairingCode(code)
    const matches = hashesEqual(sha256(normalized), pending.pairing_code_hash)
    if (!matches) {
      const attempts = pending.pairing_attempts + 1
      if (attempts >= 5) {
        options.rotatePairingCode()
        return c.json({ error: 'Too many attempts. A new code is in the server terminal.' }, 401)
      }
      registerFailedAttempt(db, pending.id)
      return c.json({ error: 'That code did not match.' }, 401)
    }

    const token = randomBytes(32).toString('base64url')
    const pairedAt = pairDevice(db, pending.id, label, token)
    options.rotatePairingCode()
    setCookie(c, COOKIE, token, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: COOKIE_MAX_AGE,
    })
    options.devicesChanged()
    return c.json({
      device: { id: pending.id, label, pairedAt, lastSeenAt: pairedAt },
    })
  })

  app.post('/api/logout', (c) => {
    const id = c.get('device').id
    revokeDevice(db, id)
    deleteCookie(c, COOKIE, { path: '/' })
    options.rotatePairingCode()
    options.closeStreams(id)
    options.devicesChanged()
    return c.json({ ok: true })
  })

  app.get('/api/me', (c) => c.json(options.profile(c, c.get('device'))))

  app.get('/api/devices', (c) => {
    const current = c.get('device').id
    return c.json({ devices: listDevices(db).map((device) => ({ ...device, current: device.id === current })) })
  })

  app.delete(
    '/api/devices/:id',
    admin.require((c) => {
      const target = listDevices(db).find((device) => device.id === c.req.param('id'))
      return `Revoke the device "${target?.label ?? 'unknown'}"`
    }),
    (c) => {
      const id = c.req.param('id')
      if (id === c.get('device').id) return c.json({ error: 'Use "Unpair this browser" for the device you are on.' }, 400)
      if (!listDevices(db).some((device) => device.id === id)) return c.json({ error: 'Device not found.' }, 404)
      revokeDevice(db, id)
      options.closeStreams(id)
      options.devicesChanged()
      return c.json({ ok: true })
    },
  )

  // Push notifications for this device.
  app.get('/api/push', (c) => {
    const endpoints = pusher.subscribed(c.get('device').id)
    return c.json({ publicKey: pusher.publicKey, endpoints })
  })

  app.post('/api/push/subscription', async (c) => {
    const error = pusher.subscribe(c.get('device').id, await readJsonBody(c))
    if (error) return c.json({ error }, 400)
    return c.json({ ok: true }, 201)
  })

  app.delete('/api/push/subscription', async (c) => {
    const body = await readJsonBody(c)
    pusher.unsubscribe(c.get('device').id, typeof body?.endpoint === 'string' ? body.endpoint : undefined)
    return c.json({ ok: true })
  })

  /** Sends a notification to this device, to check that it arrives. */
  app.post('/api/push/test', async (c) => {
    const sent = await pusher.notify(
      { title: 'Agent Desk', body: 'Notifications work on this device.', tag: 'test' },
      c.get('device').id,
    )
    if (!sent) return c.json({ error: 'No subscription on this device accepted it. Turn notifications off and on again.' }, 409)
    return c.json({ ok: true, sent })
  })
}

export async function readJsonBody(c: { req: { json: () => Promise<unknown> } }) {
  try {
    const value = await c.req.json()
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return value as Record<string, unknown>
  } catch {
    return null
  }
}

function cleanLabel(value: unknown) {
  if (typeof value !== 'string') return 'Browser'
  const label = value.trim().slice(0, 60)
  return label || 'Browser'
}
