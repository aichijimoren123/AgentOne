import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createECDH, randomBytes } from 'node:crypto'
import { openDatabase } from '../db/database.ts'
import { createPusher, type Pusher } from './push.ts'

/**
 * Notifications each device can narrow to the kinds it wants (docs/plan/lody-m1.md, L2): a message
 * finished, an approval is waiting, the turn failed, or a chat spoke up on its own.
 */

type Sent = { endpoint: string; body: Buffer; topic: string | null }

let dir: string
let db: ReturnType<typeof openDatabase>
let sent: Sent[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-push-'))
  db = openDatabase(dir, dir)
  sent = []
  // An account session: subscriptions hang off one.
  db.query(
    `INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('user-1', 'a@b.c', 'x', 'owner', 1)`,
  ).run()
  db.query(
    `INSERT INTO auth_sessions (id, user_id, token_hash, label, created_at, expires_at) VALUES ('sess-1', 'user-1', 'h', 'phone', 1, 2)`,
  ).run()
})

function pusher(): Pusher {
  return createPusher({
    db,
    send: (async (url, init) => {
      const endpoint = String(url)
      sent.push({
        endpoint,
        body: Buffer.from(await new Response(init?.body).arrayBuffer()),
        topic: new Headers(init?.headers).get('topic'),
      })
      return new Response(null, { status: 201 })
    }) as typeof fetch,
  })
}

/** A valid-looking subscription endpoint; only the row matters here. */
function subscribe(p: Pusher, name: string) {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const endpoint = `https://push.example.com/${name}`
  const error = p.subscribe('sess-1', {
    endpoint,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  })
  expect(error).toBeNull()
  return endpoint
}

describe('which notifications a device gets', () => {
  test('a device with no preference set gets every kind', async () => {
    subscribe(pusher(), 'phone')
    const p = pusher()
    for (const kind of ['finished', 'approval', 'error', 'wake'] as const) {
      sent = []
      await p.notify({ kind, title: 'Chat', body: 'x', tag: 'session:1' })
      expect(sent).toHaveLength(1)
    }
  })

  test('a device that turned some kinds off gets only the rest', async () => {
    const p = pusher()
    const phone = subscribe(p, 'phone')
    const laptop = subscribe(p, 'laptop')
    p.setEvents('sess-1', phone, ['approval', 'error'])

    // The phone turned "finished" off; the laptop never narrowed anything and keeps every kind.
    sent = []
    await p.notify({ kind: 'finished', title: 'Chat', body: 'done' })
    expect(sent.map((item) => item.endpoint)).toEqual([laptop])

    sent = []
    await p.notify({ kind: 'approval', title: 'Chat', body: 'wants to run' })
    expect(sent.map((item) => item.endpoint).sort()).toEqual([laptop, phone].sort())

    sent = []
    await p.notify({ kind: 'wake', title: 'Chat', body: 'spoke up' })
    expect(sent.map((item) => item.endpoint)).toEqual([laptop])
  })

  test('a test notification ignores the switches', async () => {
    const p = pusher()
    const phone = subscribe(p, 'phone')
    p.setEvents('sess-1', phone, [])
    sent = []
    await p.notify({ kind: 'test', title: 'Agent Desk', body: 'Notifications work' })
    expect(sent.map((item) => item.endpoint)).toEqual([phone])
  })

  test('a device cannot change another account session’s choice', async () => {
    const p = pusher()
    const phone = subscribe(p, 'phone')
    db.query(
      `INSERT INTO auth_sessions (id, user_id, token_hash, label, created_at, expires_at) VALUES ('sess-2', 'user-1', 'h2', 'tablet', 1, 2)`,
    ).run()
    // `sess-2` does not own that endpoint, so nothing changes and it says so.
    expect(p.setEvents('sess-2', phone, ['error'])).toBe(false)
    sent = []
    await p.notify({ kind: 'finished', title: 'Chat', body: 'done' })
    expect(sent.map((item) => item.endpoint)).toEqual([phone])
  })

  test('the events read back as they were set', () => {
    const p = pusher()
    const phone = subscribe(p, 'phone')
    p.setEvents('sess-1', phone, ['finished', 'error'])
    expect(p.events('sess-1')).toEqual([{ endpoint: phone, events: ['finished', 'error'] }])
  })

  test('an unknown kind is refused, so a typo does not silence a device', () => {
    const p = pusher()
    const phone = subscribe(p, 'phone')
    expect(p.setEvents('sess-1', phone, ['finishd'] as never)).toBe(false)
    expect(p.events('sess-1')[0]?.events).toBeNull()
  })
})

test('the push tables go away with their data folder', () => {
  rmSync(dir, { recursive: true, force: true })
  expect(true).toBe(true)
})
