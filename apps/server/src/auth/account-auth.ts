import type { Database } from 'bun:sqlite'
import type { Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { readJsonBody } from '../http/body.ts'
import type { Pusher } from '../push/push.ts'
import type { AuthSessionDTO, DeviceDTO, UserDTO } from '../types.ts'
import {
  changePasswordWithCurrent,
  consumePasswordResetCode,
  countUsers,
  findAuthSessionByToken,
  hashPassword,
  issuePasswordResetCode,
  listAuthSessions,
  loginWithPassword,
  normalizeDisplayName,
  normalizeEmail,
  registerOwner,
  RESET_REQUEST_COOLDOWN_MS,
  revokeAuthSession,
  SESSION_TTL_MS,
  setDisplayName,
  toDeviceDTOFromSession,
  touchAuthSession,
  validatePassword,
} from './account-store.ts'

export const SESSION_COOKIE = 'agent_desk_session'
const LEGACY_PAIRING_COOKIE = 'agent_desk_token'
const COOKIE_MAX_AGE = Math.floor(SESSION_TTL_MS / 1000)

export type AuthEnv = {
  Variables: {
    user: UserDTO
    session: AuthSessionDTO
    device: DeviceDTO
  }
}

export type PasswordResetNotice = {
  email: string
  code: string
  expiresAt: number
}

export type AccountAuthOptions = {
  db: Database
  pusher: Pusher
  mode: 'hub' | 'desk'
  publicUrl?: string
  /** Tells open browsers the session list changed. */
  sessionsChanged: () => void
  /** Tells open browsers the terminal list changed (e.g. first owner absorbed existing terminals). */
  onTerminalsAbsorbed?: (count: number) => void
  /** Cuts a session's open streams (signed out, revoked, or password reset). */
  closeStreams: (sessionId: string) => void
  /** Emits a newly minted one-time reset code to server stdout/journal (never HTTP). */
  onPasswordResetCode?: (notice: PasswordResetNotice) => void
  /** Body of `/auth/me` and `/api/me` for an authenticated session. */
  profile: (c: Context, user: UserDTO, session: AuthSessionDTO, device: DeviceDTO) => Record<string, unknown>
  /** `/api/*` paths that need no account cookie (health, link endpoints, signed webhooks). */
  isPublic?: (path: string) => boolean
}

const PUBLIC_AUTH_PATHS = new Set([
  '/auth/status',
  '/auth/register',
  '/auth/login',
  '/auth/logout',
  '/auth/password-reset',
  '/auth/password-reset/request',
  // GitHub sends the browser back here; the sign-in's state and the browser's nonce prove who started it.
  '/auth/github/callback',
])

export function shouldUseSecureCookie(c: Context, publicUrl?: string) {
  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  if (forwardedProto === 'https') return true
  if (forwardedProto === 'http') return false
  try {
    if (new URL(c.req.url).protocol === 'https:') return true
  } catch {
    // Ignore malformed URL and fall back to configured publicUrl.
  }
  return Boolean(publicUrl?.toLowerCase().startsWith('https://'))
}

function writeSessionCookie(c: Context, token: string, publicUrl?: string) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: shouldUseSecureCookie(c, publicUrl),
    sameSite: 'Lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  })
}

function clearSessionCookies(c: Context, publicUrl?: string) {
  const secure = shouldUseSecureCookie(c, publicUrl)
  deleteCookie(c, SESSION_COOKIE, { path: '/', httpOnly: true, secure, sameSite: 'Lax' })
  if (getCookie(c, LEGACY_PAIRING_COOKIE)) {
    deleteCookie(c, LEGACY_PAIRING_COOKIE, { path: '/' })
  }
}

export function mountAccountAuth<E extends AuthEnv>(app: Hono<E>, options: AccountAuthOptions) {
  const { db, pusher, publicUrl } = options

  async function requireAuth(c: Context<E>, next: () => Promise<void>) {
    const token = getCookie(c, SESSION_COOKIE)
    if (!token) return c.json({ error: 'Not signed in.' }, 401)
    const found = findAuthSessionByToken(db, token)
    if (!found) return c.json({ error: 'Not signed in.' }, 401)
    const { session, renewed } = touchAuthSession(db, found.session)
    if (renewed) writeSessionCookie(c, token, publicUrl)
    c.set('user', found.user)
    c.set('session', session)
    c.set('device', toDeviceDTOFromSession(session, found.user))
    await next()
  }

  app.use('/api/*', async (c, next) => {
    const path = c.req.path
    if (path === '/api/health' || options.isPublic?.(path)) return next()
    return requireAuth(c, next)
  })

  app.use('/auth/*', async (c, next) => {
    if (PUBLIC_AUTH_PATHS.has(c.req.path)) return next()
    return requireAuth(c, next)
  })

  app.get('/auth/status', (c) => {
    const token = getCookie(c, SESSION_COOKIE)
    const found = token ? findAuthSessionByToken(db, token) : null
    // Signed in: carry the `/auth/me` body too (renewing the session the same way), so a cold page
    // load needs one round trip instead of two.
    let me: Record<string, unknown> | undefined
    if (token && found) {
      const { session, renewed } = touchAuthSession(db, found.session)
      if (renewed) writeSessionCookie(c, token, publicUrl)
      me = options.profile(c, found.user, session, toDeviceDTOFromSession(session, found.user))
    }
    return c.json({
      authenticated: Boolean(found),
      registrationOpen: countUsers(db) === 0,
      mode: options.mode,
      ...(publicUrl ? { publicUrl } : {}),
      ...(me ? { me } : {}),
    })
  })

  app.get('/auth/me', (c) => {
    return c.json(options.profile(c, c.get('user'), c.get('session'), c.get('device')))
  })

  app.post('/auth/register', async (c) => {
    if (countUsers(db) > 0) {
      return c.json({ error: 'Registration is closed. An owner account already exists.' }, 403)
    }
    const body = await readJsonBody(c)
    const email = normalizeEmail(body?.email)
    if (!email) return c.json({ error: 'Enter a valid email address.' }, 400)
    const pw = validatePassword(body?.password)
    if (!pw.ok) return c.json({ error: pw.error }, 400)

    const passwordHash = await hashPassword(pw.password)
    const result = registerOwner(db, {
      email,
      passwordHash,
      label: typeof body?.label === 'string' ? body.label : undefined,
      userAgent: c.req.header('user-agent') ?? '',
    })
    if (!result.ok) {
      return c.json({ error: 'Registration is closed. An owner account already exists.' }, 403)
    }

    writeSessionCookie(c, result.token, publicUrl)
    if (getCookie(c, LEGACY_PAIRING_COOKIE)) {
      deleteCookie(c, LEGACY_PAIRING_COOKIE, { path: '/' })
    }
    if (result.absorbedTerminals > 0) options.onTerminalsAbsorbed?.(result.absorbedTerminals)
    options.sessionsChanged()

    const device = toDeviceDTOFromSession(result.session, result.user)
    return c.json(
      {
        ...options.profile(c, result.user, result.session, device),
        absorbedTerminals: result.absorbedTerminals,
      },
      201,
    )
  })

  app.post('/auth/login', async (c) => {
    const body = await readJsonBody(c)
    const email = normalizeEmail(body?.email)
    const password = typeof body?.password === 'string' ? body.password : ''
    if (!email || !password) {
      return c.json({ error: 'Enter your email and password.' }, 400)
    }

    const result = await loginWithPassword(db, {
      email,
      password,
      label: typeof body?.label === 'string' ? body.label : undefined,
      userAgent: c.req.header('user-agent') ?? '',
    })
    if (!result) return c.json({ error: 'Invalid email or password.' }, 401)

    writeSessionCookie(c, result.token, publicUrl)
    if (getCookie(c, LEGACY_PAIRING_COOKIE)) {
      deleteCookie(c, LEGACY_PAIRING_COOKIE, { path: '/' })
    }
    options.sessionsChanged()
    const device = toDeviceDTOFromSession(result.session, result.user)
    return c.json(options.profile(c, result.user, result.session, device))
  })

  app.post('/auth/logout', (c) => {
    const token = getCookie(c, SESSION_COOKIE)
    const found = token ? findAuthSessionByToken(db, token) : null
    clearSessionCookies(c, publicUrl)
    if (found) {
      revokeAuthSession(db, found.session.id, found.user.id)
      options.closeStreams(found.session.id)
      options.sessionsChanged()
    }
    return c.json({ ok: true })
  })

  app.post('/auth/profile', async (c) => {
    const body = await readJsonBody(c)
    if (!body || !('displayName' in body)) return c.json({ error: 'Send a displayName.' }, 400)
    const name = normalizeDisplayName(body.displayName)
    if (!name.ok) return c.json({ error: name.error }, 400)
    const user = setDisplayName(db, c.get('user').id, name.displayName)
    if (!user) return c.json({ error: 'Account not found.' }, 404)
    return c.json({ user })
  })

  app.post('/auth/password', async (c) => {
    const body = await readJsonBody(c)
    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : ''
    if (!currentPassword) return c.json({ error: 'Enter your current password.' }, 400)
    const nextPw = validatePassword(body?.newPassword)
    if (!nextPw.ok) return c.json({ error: nextPw.error }, 400)

    const user = c.get('user')
    const currentSession = c.get('session')
    const newPasswordHash = await hashPassword(nextPw.password)
    const changed = await changePasswordWithCurrent(db, {
      userId: user.id,
      currentPassword,
      newPasswordHash,
      keepSessionId: currentSession.id,
    })
    if (!changed.ok) return c.json({ error: 'Current password is incorrect.' }, 401)

    for (const sessionId of changed.revokedSessionIds) options.closeStreams(sessionId)
    if (changed.revokedSessionIds.length > 0) options.sessionsChanged()
    return c.json({ ok: true })
  })

  app.post('/auth/password-reset/request', async (c) => {
    const body = await readJsonBody(c)
    const email = normalizeEmail(body?.email)
    if (!email) return c.json({ error: 'Enter a valid email address.' }, 400)

    const issued = issuePasswordResetCode(db, email, { cooldownMs: RESET_REQUEST_COOLDOWN_MS })
    if (issued.status === 'issued') {
      options.onPasswordResetCode?.({ email: issued.email, code: issued.code, expiresAt: issued.expiresAt })
    }
    return c.json(
      {
        ok: true,
        message: 'If that account exists, a one-time reset code was printed to the server log.',
      },
      202,
    )
  })

  app.post('/auth/password-reset', async (c) => {
    const body = await readJsonBody(c)
    const email = normalizeEmail(body?.email)
    const code = typeof body?.code === 'string' ? body.code : ''
    if (!email) return c.json({ error: 'Enter a valid email address.' }, 400)
    if (!code.trim()) return c.json({ error: 'Enter the reset code.' }, 400)
    const nextPw = validatePassword(body?.newPassword)
    if (!nextPw.ok) return c.json({ error: nextPw.error }, 400)

    const newPasswordHash = await hashPassword(nextPw.password)
    const result = consumePasswordResetCode(db, { email, code, newPasswordHash })
    if (!result.ok) {
      if (result.reason === 'too_many_attempts') {
        return c.json({ error: 'Too many invalid attempts. Generate a new reset code on the server.' }, 429)
      }
      return c.json({ error: 'Invalid or expired reset code.' }, 401)
    }

    for (const sessionId of result.revokedSessionIds) options.closeStreams(sessionId)
    clearSessionCookies(c, publicUrl)
    if (result.revokedSessionIds.length > 0) options.sessionsChanged()
    return c.json({ ok: true })
  })

  app.get('/auth/sessions', (c) => {
    const currentId = c.get('session').id
    const sessions = listAuthSessions(db, c.get('user').id).map((item) => ({
      ...item,
      current: item.id === currentId,
    }))
    return c.json({ sessions })
  })

  app.delete('/auth/sessions/:id', (c) => {
    const id = c.req.param('id')
    if (id === c.get('session').id) {
      return c.json({ error: 'Use "Sign out" for the browser you are on.' }, 400)
    }
    if (!revokeAuthSession(db, id, c.get('user').id)) {
      return c.json({ error: 'Session not found.' }, 404)
    }
    options.closeStreams(id)
    options.sessionsChanged()
    return c.json({ ok: true })
  })

  app.get('/api/me', (c) => {
    return c.json(options.profile(c, c.get('user'), c.get('session'), c.get('device')))
  })

  // Push notifications for this signed-in browser session.
  app.get('/api/push', (c) => {
    const sessionId = c.get('session').id
    const endpoints = pusher.subscribed(sessionId)
    // What each of this browser's subscriptions sends; `null` means every kind.
    return c.json({ publicKey: pusher.publicKey, endpoints, subscriptions: pusher.events(sessionId) })
  })

  /**
   * Narrows what this device is told (docs/plan/lody-m1.md, L2). A phone may want everything while a
   * laptop wants only approvals. The subscription is this browser session's, never another's.
   */
  app.put('/api/push/subscription/events', async (c) => {
    const body = await readJsonBody(c)
    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : ''
    const events = Array.isArray(body?.events) ? body.events.filter((kind: unknown) => typeof kind === 'string') : null
    if (!endpoint || !events) return c.json({ error: 'Send an endpoint and the kinds to keep.' }, 400)
    if (!pusher.setEvents(c.get('session').id, endpoint, events)) {
      return c.json({ error: 'That subscription is not this browser’s, or a kind is not one we send.' }, 400)
    }
    return c.json({ ok: true })
  })

  app.post('/api/push/subscription', async (c) => {
    const error = pusher.subscribe(c.get('session').id, await readJsonBody(c))
    if (error) return c.json({ error }, 400)
    return c.json({ ok: true }, 201)
  })

  app.delete('/api/push/subscription', async (c) => {
    const body = await readJsonBody(c)
    pusher.unsubscribe(c.get('session').id, typeof body?.endpoint === 'string' ? body.endpoint : undefined)
    return c.json({ ok: true })
  })

  /** Sends a notification to this browser session, to check that it arrives. */
  app.post('/api/push/test', async (c) => {
    const sent = await pusher.notify(
      { kind: 'test', title: 'Agent Desk', body: 'Notifications work on this device.', tag: 'test' },
      c.get('session').id,
    )
    if (!sent) {
      return c.json({ error: 'No subscription on this device accepted it. Turn notifications off and on again.' }, 409)
    }
    return c.json({ ok: true, sent })
  })
}
