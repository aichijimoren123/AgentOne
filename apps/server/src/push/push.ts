import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  type JsonWebKey,
} from 'node:crypto'
import type { Database } from 'bun:sqlite'
import { getSetting, setSetting } from '../db/database.ts'

/**
 * Web Push (RFC 8030) with encrypted payloads (RFC 8291) and VAPID (RFC 8292), so a device gets a
 * system notification when a chat speaks up while no desk tab is open. The browser's push service
 * only ever sees ciphertext.
 */

const KEYS_SETTING = 'push.vapid'
/** The kinds of notification a device can narrow. `test` always goes, to prove the subscription works. */
export const PUSH_KINDS = ['finished', 'approval', 'error', 'wake'] as const
export type PushKind = (typeof PUSH_KINDS)[number] | 'test'
const RECORD_SIZE = 4096
/** Endpoints that fail this many times in a row are dropped. */
const MAX_FAILURES = 5
const TTL_SECONDS = 24 * 60 * 60

type VapidKeys = { publicKey: string; privateJwk: JsonWebKey }

export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } }
/**
 * `kind` says why the chat spoke: a turn finished, an approval is waiting, a turn failed, or a chat
 * spoke up on its own (a background wake turn). Devices narrow what they get by kind.
 * `terminalId`: on a hub, which terminal the chat is on, so a tap opens it there.
 */
export type PushMessage = {
  kind: PushKind
  title: string
  body: string
  sessionId?: string
  tag?: string
  terminalId?: string
}

type SubscriptionRow = {
  endpoint: string
  session_id: string
  p256dh: string
  auth: string
  failures: number
  events: string | null
}

/** Whether a value names a kind this desk knows, including `test`. */
export function isPushKind(value: unknown): value is PushKind {
  return typeof value === 'string' && (value === 'test' || (PUSH_KINDS as readonly string[]).includes(value))
}

/** A kind the device asked for. No stored preference means every kind. */
function wants(row: SubscriptionRow, kind: PushKind) {
  if (kind === 'test') return true
  if (!row.events) return true
  try {
    const stored = JSON.parse(row.events) as unknown
    return Array.isArray(stored) && stored.includes(kind)
  } catch {
    return true
  }
}

export function createPusher({
  db,
  subject = 'mailto:agent-desk@localhost',
  send = fetch,
  now = Date.now,
}: {
  db: Database
  /** Who runs this push sender, as push services ask (a mailto: or https: URL). */
  subject?: string
  send?: typeof fetch
  now?: () => number
}) {
  const keys = loadKeys(db)

  async function deliver(row: SubscriptionRow, message: PushMessage) {
    const body = encryptPayload(Buffer.from(JSON.stringify(message)), row.p256dh, row.auth)
    let status = 0
    try {
      const response = await send(row.endpoint, {
        method: 'POST',
        headers: {
          TTL: String(TTL_SECONDS),
          Urgency: 'normal',
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          Authorization: vapidAuthorization(row.endpoint, keys, subject, now()),
          ...(message.tag ? { Topic: topicOf(message.tag) } : {}),
        },
        body,
      })
      status = response.status
    } catch {
      status = 0
    }
    if (status >= 200 && status < 300) {
      db.query('UPDATE push_subscriptions SET last_sent_at = ?, failures = 0 WHERE endpoint = ?').run(
        now(),
        row.endpoint,
      )
      return true
    }
    // Gone means the browser unsubscribed or the user cleared site data.
    if (status === 404 || status === 410 || row.failures + 1 >= MAX_FAILURES) {
      db.query('DELETE FROM push_subscriptions WHERE endpoint = ?').run(row.endpoint)
    } else {
      db.query('UPDATE push_subscriptions SET failures = failures + 1 WHERE endpoint = ?').run(row.endpoint)
    }
    return false
  }

  return {
    /** The application server key browsers subscribe with (base64url, uncompressed P-256 point). */
    publicKey: keys.publicKey,

    /** Saves this session's subscription. A message when it does not look like one. */
    subscribe(sessionId: string, input: unknown): string | null {
      const parsed = parseSubscription(input)
      if (typeof parsed === 'string') return parsed
      db.query(
        `INSERT INTO push_subscriptions (endpoint, session_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth, failures = 0`,
      ).run(parsed.endpoint, sessionId, parsed.keys.p256dh, parsed.keys.auth, now())
      return null
    },

    /**
     * Narrows what one of this session's subscriptions sends. Returns false when the endpoint is not
     * this session's (or a kind is not one the desk knows): a typo must not silently silence a device.
     */
    setEvents(sessionId: string, endpoint: string, events: readonly string[]): boolean {
      if (!events.every((kind) => (PUSH_KINDS as readonly string[]).includes(kind))) return false
      const result = db
        .query('UPDATE push_subscriptions SET events = ? WHERE session_id = ? AND endpoint = ?')
        .run(JSON.stringify(events), sessionId, endpoint)
      return result.changes > 0
    },

    /** This session's subscriptions and what each of them narrowed to (null: everything). */
    events(sessionId: string): { endpoint: string; events: PushKind[] | null }[] {
      return db
        .query<{ endpoint: string; events: string | null }, [string]>(
          'SELECT endpoint, events FROM push_subscriptions WHERE session_id = ? ORDER BY created_at ASC',
        )
        .all(sessionId)
        .map((row) => ({ endpoint: row.endpoint, events: row.events ? (JSON.parse(row.events) as PushKind[]) : null }))
    },

    /** Removes this session's subscription (one endpoint, or all of them). */
    unsubscribe(sessionId: string, endpoint?: string) {
      if (endpoint)
        db.query('DELETE FROM push_subscriptions WHERE session_id = ? AND endpoint = ?').run(sessionId, endpoint)
      else db.query('DELETE FROM push_subscriptions WHERE session_id = ?').run(sessionId)
    },

    subscribed(sessionId: string) {
      return db
        .query<{ endpoint: string }, [string]>('SELECT endpoint FROM push_subscriptions WHERE session_id = ?')
        .all(sessionId)
        .map((row) => row.endpoint)
    },

    /** Sends to every subscribed session (optionally scoped to one user or one session). */
    async notify(message: PushMessage, sessionId?: string, userId?: string) {
      const rows = sessionId
        ? db.query<SubscriptionRow, [string]>('SELECT * FROM push_subscriptions WHERE session_id = ?').all(sessionId)
        : userId
          ? db
              .query<SubscriptionRow, [string]>(
                `SELECT p.* FROM push_subscriptions p
                 JOIN auth_sessions s ON s.id = p.session_id
                 WHERE s.user_id = ?`,
              )
              .all(userId)
          : db.query<SubscriptionRow, []>('SELECT * FROM push_subscriptions').all()
      const results = await Promise.all(
        rows.filter((row) => wants(row, message.kind)).map((row) => deliver(row, message)),
      )
      return results.filter(Boolean).length
    },
  }
}

export type Pusher = ReturnType<typeof createPusher>

/** aes128gcm content coding of one record, keyed from the subscription (RFC 8291 section 3). */
export function encryptPayload(plaintext: Buffer, p256dh: string, auth: string) {
  const userAgentPublic = Buffer.from(p256dh, 'base64url')
  const authSecret = Buffer.from(auth, 'base64url')
  const ephemeral = createECDH('prime256v1')
  ephemeral.generateKeys()
  const serverPublic = ephemeral.getPublicKey()
  const shared = ephemeral.computeSecret(userAgentPublic)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), userAgentPublic, serverPublic])
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32))
  const salt = randomBytes(16)
  const contentKey = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  const cipher = createCipheriv('aes-128-gcm', contentKey, nonce)
  // One record, so the padding delimiter is 2 ("last record").
  const sealed = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  const header = Buffer.alloc(21)
  salt.copy(header, 0)
  header.writeUInt32BE(RECORD_SIZE, 16)
  header.writeUInt8(serverPublic.length, 20)
  return Buffer.concat([header, serverPublic, sealed])
}

/** `vapid t=<ES256 JWT>, k=<public key>` for the endpoint's push service. */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now: number) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 60 * 60,
    sub: subject,
  })}`
  const key = createPrivateKey({ key: keys.privateJwk, format: 'jwk' })
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  return `vapid t=${unsigned}.${signature}, k=${keys.publicKey}`
}

/** The desk's VAPID key pair, made once and kept in the database. */
function loadKeys(db: Database): VapidKeys {
  const stored = getSetting(db, KEYS_SETTING)
  if (stored) {
    try {
      const keys = JSON.parse(stored) as VapidKeys
      if (keys.publicKey && keys.privateJwk?.d) return keys
    } catch {
      // Make new ones below; old subscriptions stop working and browsers subscribe again.
    }
  }
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const jwk = publicKey.export({ format: 'jwk' })
  const raw = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x as string, 'base64url'),
    Buffer.from(jwk.y as string, 'base64url'),
  ])
  const keys: VapidKeys = { publicKey: raw.toString('base64url'), privateJwk: privateKey.export({ format: 'jwk' }) }
  setSetting(db, KEYS_SETTING, JSON.stringify(keys))
  return keys
}

function parseSubscription(input: unknown): PushSubscriptionInput | string {
  const value = input as Partial<PushSubscriptionInput> | null
  const endpoint = typeof value?.endpoint === 'string' ? value.endpoint : ''
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return 'That is not a push subscription.'
  }
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  if (endpoint.length > 2048 || !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    return 'Push endpoints must be https addresses.'
  }
  const p256dh = typeof value?.keys?.p256dh === 'string' ? value.keys.p256dh : ''
  const auth = typeof value?.keys?.auth === 'string' ? value.keys.auth : ''
  const point = Buffer.from(p256dh, 'base64url')
  if (point.length !== 65 || point[0] !== 4 || Buffer.from(auth, 'base64url').length !== 16) {
    return 'The subscription keys are not valid.'
  }
  return { endpoint, keys: { p256dh, auth } }
}

/** Push services accept a short URL-safe topic; a newer message with the same topic replaces an undelivered one. */
function topicOf(tag: string) {
  return tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'desk'
}

/** A notification line from Markdown: no markup, one line, short. */
export function plainPreview(markdown: string, max = 180) {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}
