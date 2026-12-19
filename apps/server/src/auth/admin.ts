import { randomBytes } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { formatPairingCode, generatePairingCode, normalizePairingCode } from './device-store.ts'
import { hashesEqual, sha256 } from '../db/ids.ts'
import type { DeviceDTO } from '../types.ts'

/**
 * Not used by any route since 2026-12-19: codes are only for binding a terminal (`link/gateway.ts`), and
 * every signed-in device acts directly. Kept as a library so a route can opt back in.
 *
 * Admin actions (install plugins, change model sources, add projects, revoke devices) can run code
 * or spend credentials on this machine. A browser on this machine may do them directly. Any other
 * paired device has to type a one-time code that the server prints in its terminal, and that code
 * approves exactly one request: same device, method, path, and body.
 *
 * In personal mode (`trusted()` returns true) pairing is treated as proof enough: the pairing code
 * already showed the device's owner can reach the terminal, so every paired device acts directly.
 */

export const CHALLENGE_HEADER = 'x-agent-desk-admin-challenge'
export const CODE_HEADER = 'x-agent-desk-admin-code'

const TTL_MS = 5 * 60 * 1000
const MAX_ATTEMPTS = 5

export type AdminCodeNotice = {
  code: string
  device: string
  operation: string
}

type Challenge = {
  id: string
  deviceId: string
  fingerprint: string
  codeHash: string
  operation: string
  expiresAt: number
  attempts: number
}

/** Shape of the 403 body; the web client reads it to show the code dialog and retry. */
export type AdminChallengeBody = {
  error: string
  code: 'admin_confirmation_required' | 'admin_code_invalid'
  challenge: { id: string; operation: string; expiresAt: number }
}

type DeviceEnv = { Variables: { device: DeviceDTO } }

export type AdminGateOptions = {
  /** When true, bypasses the "Trust paired devices" personal-mode exemption. */
  strict?: boolean
}

export function createAdminGate(options: {
  onCode: (notice: AdminCodeNotice) => void
  ttlMs?: number
  /** True when paired devices are trusted for admin actions (personal mode). */
  trusted?: () => boolean
}) {
  const ttlMs = options.ttlMs ?? TTL_MS
  /** One open challenge per device; a new admin request replaces the old one. */
  const challenges = new Map<string, Challenge>()

  function issue(device: DeviceDTO, fingerprint: string, operation: string) {
    const raw = generatePairingCode()
    const challenge: Challenge = {
      id: randomBytes(9).toString('base64url'),
      deviceId: device.id,
      fingerprint,
      codeHash: sha256(raw),
      operation,
      expiresAt: Date.now() + ttlMs,
      attempts: 0,
    }
    challenges.set(device.id, challenge)
    options.onCode({ code: formatPairingCode(raw), device: device.label, operation })
    return challenge
  }

  function deny(c: Context, challenge: Challenge, code: AdminChallengeBody['code'], error: string) {
    const body: AdminChallengeBody = {
      error,
      code,
      challenge: { id: challenge.id, operation: challenge.operation, expiresAt: challenge.expiresAt },
    }
    return c.json(body, 403)
  }

  /**
   * Verifies an admin action inside a route handler (for conditional gates such as raising approval
   * permissions). Returns `null` when allowed, or a 403 challenge Response to return right away.
   */
  async function verify<E extends DeviceEnv>(
    c: Context<E>,
    operation: string,
    gateOptions?: AdminGateOptions,
  ): Promise<Response | null> {
    if (isLocalRequest(c) || (!gateOptions?.strict && options.trusted?.())) return null

    const device = c.get('device')
    const body = c.req.method === 'GET' || c.req.method === 'HEAD' ? '' : await c.req.text()
    const fingerprint = sha256(`${c.req.method} ${c.req.path}\n${body}`)

    const challengeId = c.req.header(CHALLENGE_HEADER)
    const code = c.req.header(CODE_HEADER)
    const open = challenges.get(device.id)

    if (!challengeId || !code) {
      return deny(c, issue(device, fingerprint, operation), 'admin_confirmation_required', confirmMessage())
    }
    if (!open || open.id !== challengeId || open.fingerprint !== fingerprint) {
      return deny(
        c,
        issue(device, fingerprint, operation),
        'admin_confirmation_required',
        'That code was for a different request. A new one is in the server terminal.',
      )
    }
    if (open.expiresAt <= Date.now()) {
      return deny(
        c,
        issue(device, fingerprint, operation),
        'admin_confirmation_required',
        'That code expired. A new one is in the server terminal.',
      )
    }
    if (!hashesEqual(sha256(normalizePairingCode(code)), open.codeHash)) {
      open.attempts += 1
      if (open.attempts >= MAX_ATTEMPTS) {
        return deny(
          c,
          issue(device, fingerprint, operation),
          'admin_confirmation_required',
          'Too many attempts. A new code is in the server terminal.',
        )
      }
      return deny(c, open, 'admin_code_invalid', 'That code did not match.')
    }

    challenges.delete(device.id)
    return null
  }

  /** Route middleware. `describe` names the action in the terminal and the dialog. */
  function require<E extends DeviceEnv>(
    describe: string | ((c: Context<E>) => string),
    gateOptions?: AdminGateOptions,
  ): MiddlewareHandler<E> {
    return async (c, next) => {
      const operation = typeof describe === 'string' ? describe : describe(c)
      const denied = await verify(c, operation, gateOptions)
      if (denied) return denied
      return next()
    }
  }

  return { require, verify }
}

export type AdminGate = ReturnType<typeof createAdminGate>

function confirmMessage() {
  return 'Confirm this change with the code just printed in the server terminal.'
}

type ConnInfoServer = { requestIP?: (request: Request) => { address: string } | null }

/**
 * True when the browser runs on the server machine. Bun passes its server as the Hono env, which
 * gives the socket address. The Vite dev proxy connects from loopback and appends the real client
 * to X-Forwarded-For (`xfwd: true`), so behind a loopback socket the last entry wins; a client
 * cannot spoof it because the proxy appends after whatever the client sent.
 */
export function isLocalRequest(c: Context) {
  const address = clientAddress(c)
  return address !== null && isLoopback(address)
}

export function clientAddress(c: Context): string | null {
  const server = c.env as ConnInfoServer | undefined
  let socket: string | null = null
  try {
    socket = server?.requestIP?.(c.req.raw)?.address ?? null
  } catch {
    socket = null
  }
  if (!socket) return null
  if (!isLoopback(socket)) return socket
  const forwarded = c.req.header('x-forwarded-for')
  if (!forwarded) return socket
  const last = forwarded.split(',').at(-1)?.trim()
  return last || socket
}

function isLoopback(address: string) {
  const plain = address.replace(/^::ffff:/i, '')
  return plain === '::1' || plain.startsWith('127.')
}
