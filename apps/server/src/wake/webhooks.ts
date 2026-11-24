import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import { createId } from '../db/ids.ts'
import type { WebhookDTO } from '../types.ts'
import type { WakeInput } from './wake-store.ts'

/** Bodies larger than this are refused before anything is stored. */
export const MAX_WEBHOOK_BODY = 64 * 1024
/** Deliveries per hook per rolling hour. A noisy sender is cut off, not the desk. */
export const WEBHOOK_RATE_PER_HOUR = 60
const MAX_HOOKS = 50
/** Senders retry within minutes; the same body inside this window is the same delivery. */
const DEDUPE_WINDOW_MS = 10 * 60_000

type WebhookRow = {
  id: string
  session_id: string
  session_title: string
  name: string
  secret: string
  urgent: number
  enabled: number
  use_count: number
  last_used_at: number | null
  created_at: number
}

const SELECT = `SELECT w.*, s.title AS session_title FROM webhooks w JOIN sessions s ON s.id = w.session_id`

/** Creates a hook. The secret is returned this once; afterwards only its last four characters are. */
export function createWebhook(
  db: Database,
  input: { sessionId: string; name: string; urgent: boolean },
  now: number,
): { webhook: WebhookDTO; secret: string } | string {
  const count = db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM webhooks').get()?.n ?? 0
  if (count >= MAX_HOOKS) return `The desk already has ${MAX_HOOKS} webhooks. Delete one first.`
  const id = createId('hook')
  const secret = randomBytes(24).toString('base64url')
  db.query(
    `INSERT INTO webhooks (id, session_id, name, secret, urgent, enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`,
  ).run(id, input.sessionId, input.name, secret, input.urgent ? 1 : 0, now)
  return { webhook: getWebhook(db, id) as WebhookDTO, secret }
}

export function getWebhook(db: Database, id: string) {
  const row = db.query<WebhookRow, [string]>(`${SELECT} WHERE w.id = ?`).get(id)
  return row ? toDTO(row) : null
}

export function listWebhooks(db: Database) {
  return db.query<WebhookRow, []>(`${SELECT} ORDER BY w.created_at DESC`).all().map(toDTO)
}

export function updateWebhook(db: Database, id: string, changes: { enabled?: boolean; urgent?: boolean }) {
  if (changes.enabled !== undefined)
    db.query('UPDATE webhooks SET enabled = ? WHERE id = ?').run(changes.enabled ? 1 : 0, id)
  if (changes.urgent !== undefined)
    db.query('UPDATE webhooks SET urgent = ? WHERE id = ?').run(changes.urgent ? 1 : 0, id)
  return getWebhook(db, id)
}

export function deleteWebhook(db: Database, id: string) {
  return db.query('DELETE FROM webhooks WHERE id = ?').run(id).changes > 0
}

/**
 * Checks a delivery against a hook. Accepts an HMAC-SHA256 of the raw body (`X-Hub-Signature-256`,
 * as GitHub sends it, or `X-Agent-Desk-Signature`, both `sha256=<hex>`), or the secret itself as
 * `Authorization: Bearer <secret>`. Returns the hook when it matches and is on.
 */
export function verifyDelivery(db: Database, id: string, headers: Headers, body: Uint8Array) {
  const row = db.query<WebhookRow, [string]>(`${SELECT} WHERE w.id = ?`).get(id)
  if (!row || row.enabled === 0) return null
  const signature = headers.get('x-hub-signature-256') ?? headers.get('x-agent-desk-signature')
  if (signature) {
    const expected = `sha256=${createHmac('sha256', row.secret).update(body).digest('hex')}`
    return safeEqual(signature.trim().toLowerCase(), expected) ? row : null
  }
  const bearer = /^Bearer\s+(.+)$/i.exec(headers.get('authorization') ?? '')?.[1]?.trim()
  return bearer && safeEqual(bearer, row.secret) ? row : null
}

/** Deliveries this hook made in the last hour, for the rate limit. */
export function recentDeliveries(db: Database, hookId: string, now: number) {
  return (
    db
      .query<{ n: number }, [string, string, number]>(
        `SELECT COUNT(*) AS n FROM wake_events
         WHERE source = 'webhook' AND substr(dedupe_key, 1, length(?)) = ? AND created_at > ?`,
      )
      .get(`hook:${hookId}:`, `hook:${hookId}:`, now - 60 * 60_000)?.n ?? 0
  )
}

export function recordDelivery(db: Database, id: string, now: number) {
  db.query('UPDATE webhooks SET use_count = use_count + 1, last_used_at = ? WHERE id = ?').run(now, id)
}

/**
 * The wake event for a delivery. The summary comes from a `summary`, `title`, `message` or `text`
 * field when there is one, else from what GitHub's headers say, else the hook's name. Everything
 * the sender wrote stays untrusted data.
 */
export function deliveryEvent(
  hook: { id: string; session_id: string; name: string; urgent: number },
  headers: Headers,
  body: Uint8Array,
  now: number,
): WakeInput {
  const text = new TextDecoder().decode(body)
  let payload: unknown = text
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    // Not JSON: keep the text.
  }
  const delivery =
    headers.get('x-github-delivery') ??
    headers.get('x-gitlab-event-uuid') ??
    headers.get('idempotency-key') ??
    headers.get('x-request-id') ??
    (isRecord(payload) && typeof payload.id === 'string' ? payload.id : null)
  const dedupe = delivery
    ? `id:${delivery.slice(0, 200)}`
    : `body:${createHash('sha256').update(body).digest('hex').slice(0, 32)}:${Math.floor(now / DEDUPE_WINDOW_MS)}`
  return {
    sessionId: hook.session_id,
    source: 'webhook',
    summary: clip(summaryOf(hook.name, headers, payload, text), 300),
    payload: {
      webhook: hook.name,
      ...(headers.get('x-github-event') ? { githubEvent: headers.get('x-github-event') } : {}),
      body: payload,
    },
    dedupeKey: `hook:${hook.id}:${dedupe}`,
    occurredAt: now,
    urgent: hook.urgent !== 0,
  }
}

function summaryOf(name: string, headers: Headers, payload: unknown, text: string) {
  if (isRecord(payload)) {
    for (const key of ['summary', 'title', 'message', 'text']) {
      const value = payload[key]
      if (typeof value === 'string' && value.trim()) return `${name}: ${value.trim()}`
    }
    const github = headers.get('x-github-event')
    if (github) {
      const action = typeof payload.action === 'string' ? ` ${payload.action}` : ''
      const repository =
        isRecord(payload.repository) && typeof payload.repository.full_name === 'string'
          ? ` in ${payload.repository.full_name}`
          : ''
      return `${name}: GitHub ${github}${action}${repository}`
    }
    return `${name}: event received`
  }
  const line = text.trim().split('\n')[0]
  return line ? `${name}: ${line}` : `${name}: event received`
}

function toDTO(row: WebhookRow): WebhookDTO {
  return {
    id: row.id,
    sessionId: row.session_id,
    sessionTitle: row.session_title,
    name: row.name,
    path: `/api/hooks/${row.id}`,
    secretHint: row.secret.slice(-4),
    urgent: row.urgent !== 0,
    enabled: row.enabled !== 0,
    useCount: row.use_count,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
  }
}

function safeEqual(given: string, expected: string) {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function clip(text: string, max: number) {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}
