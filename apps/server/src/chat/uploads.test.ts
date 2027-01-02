import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import { openDatabase } from '../db/database.ts'
import { HttpError } from '../http/errors.ts'
import { MAX_UPLOAD_BYTES, UPLOAD_DRAFT_TTL_MS, createUploadStore, type UploadStore } from './uploads.ts'

/** Files uploaded for messages, before and after a message sends them (docs/plan/file-attachments.md §3). */

let dir: string
let db: Database
let clock: number
let store: UploadStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-uploads-'))
  mkdirSync(join(dir, 'workspace'))
  db = openDatabase(join(dir, 'data'), join(dir, 'workspace'))
  clock = Date.now()
  store = createUploadStore(db, join(dir, 'data'), () => clock)
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function stream(...chunks: (string | Uint8Array)[]) {
  return new Response(new Blob(chunks)).body
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    return error as HttpError
  }
  throw new Error('expected a rejection')
}

const onDisk = (id: string, name: string) => join(dir, 'data', 'attachments', id, name)

test('a file is stored under its own folder with a clean name, a type and a hash', async () => {
  const upload = await store.save({
    name: '../../报告 v2.pdf',
    mimeType: 'application/pdf',
    body: stream('%PDF', '-1.7'),
  })
  expect(upload).toEqual({
    id: expect.stringMatching(/^att_/),
    name: '报告 v2.pdf',
    size: 8,
    mimeType: 'application/pdf',
  })
  expect(readFileSync(onDisk(upload.id, '报告 v2.pdf'), 'utf8')).toBe('%PDF-1.7')
  const row = db.query<{ sha256: string; sent_at: number | null }, [string]>('SELECT * FROM uploads WHERE id = ?')
  expect(row.get(upload.id)).toMatchObject({
    sha256: createHash('sha256').update('%PDF-1.7').digest('hex'),
    sent_at: null,
  })
  expect(store.get(upload.id)).toEqual(upload)
  const file = store.file(upload.id)!
  expect(await file.handle.text()).toBe('%PDF-1.7')
  expect(file).toMatchObject({ mimeType: 'application/pdf', name: '报告 v2.pdf' })
})

test('an odd type is stored as octet-stream', async () => {
  const upload = await store.save({ name: 'blob', mimeType: 'what even', body: stream('x') })
  expect(upload.mimeType).toBe('application/octet-stream')
  const html = await store.save({ name: 'page.html', mimeType: 'text/html; charset=utf-8', body: stream('<p>') })
  expect(html.mimeType).toBe('text/html')
})

test('empty and oversized files are refused and leave nothing behind', async () => {
  expect((await rejection(store.save({ name: 'a', mimeType: null, body: null }))).status).toBe(400)
  expect((await rejection(store.save({ name: 'a', mimeType: null, body: stream('') }))).status).toBe(400)
  const declared = await rejection(
    store.save({ name: 'a', mimeType: null, body: stream('x'), declaredSize: MAX_UPLOAD_BYTES + 1 }),
  )
  expect(declared.status).toBe(413)
  // A body larger than it said: caught while streaming.
  const big = new Uint8Array(MAX_UPLOAD_BYTES / 4)
  const streamed = await rejection(
    store.save({ name: 'a', mimeType: null, body: stream(big, big, big, big, 'x'), declaredSize: 10 }),
  )
  expect(streamed.status).toBe(413)
  expect(streamed.message).toBe('Each file must be under 50 MB.')
  expect(db.query('SELECT COUNT(*) AS n FROM uploads').get()).toEqual({ n: 0 })
  expect(existsSync(join(dir, 'data', 'attachments'))).toBe(true)
  expect(readdirSync(join(dir, 'data', 'attachments'))).toEqual([])
})

test('a file exactly at the limit is accepted', async () => {
  const upload = await store.save({ name: 'max.bin', mimeType: null, body: stream(new Uint8Array(MAX_UPLOAD_BYTES)) })
  expect(upload.size).toBe(MAX_UPLOAD_BYTES)
})

test('a draft can be discarded; a sent file cannot', async () => {
  const draft = await store.save({ name: 'a.txt', mimeType: 'text/plain', body: stream('a') })
  store.discard(draft.id)
  expect(store.get(draft.id)).toBeNull()
  expect(existsSync(onDisk(draft.id, 'a.txt'))).toBe(false)
  expect(() => store.discard(draft.id)).toThrow('Upload not found.')
  expect(() => store.discard('../etc')).toThrow('Upload not found.')

  const sent = await store.save({ name: 'b.txt', mimeType: 'text/plain', body: stream('b') })
  store.addRefs('ses_1', 'msg_1', [sent.id])
  let refused: HttpError | null = null
  try {
    store.discard(sent.id)
  } catch (error) {
    refused = error as HttpError
  }
  expect(refused?.status).toBe(409)
  expect(store.get(sent.id)).not.toBeNull()
})

test('pruning removes old drafts only, plus folders the table lost', async () => {
  const start = clock
  const old = await store.save({ name: 'old.txt', mimeType: null, body: stream('o') })
  const sent = await store.save({ name: 'sent.txt', mimeType: null, body: stream('s') })
  store.addRefs('ses_1', 'msg_1', [sent.id])
  clock += UPLOAD_DRAFT_TTL_MS - 1
  const fresh = await store.save({ name: 'fresh.txt', mimeType: null, body: stream('f') })
  // A crash mid-upload: a folder with no row. Recent ones may still be writing, so only old ones go.
  const lost = join(dir, 'data', 'attachments', 'att_lost')
  const writing = join(dir, 'data', 'attachments', 'att_writing')
  for (const folder of [lost, writing]) {
    mkdirSync(folder)
    writeFileSync(join(folder, 'x'), 'x')
  }
  const longAgo = new Date(start - UPLOAD_DRAFT_TTL_MS)
  utimesSync(lost, longAgo, longAgo)
  const justNow = new Date(start + UPLOAD_DRAFT_TTL_MS)
  utimesSync(writing, justNow, justNow)
  // Older images live beside uploads as `<id>.<ext>` files and are never touched.
  writeFileSync(join(dir, 'data', 'attachments', 'att_image.png'), 'png')
  clock = start + UPLOAD_DRAFT_TTL_MS + 1

  expect(store.prune()).toBe(1)
  expect(store.get(old.id)).toBeNull()
  expect(existsSync(onDisk(old.id, 'old.txt'))).toBe(false)
  expect(store.get(sent.id)).not.toBeNull()
  expect(store.get(fresh.id)).not.toBeNull()
  expect(existsSync(lost)).toBe(false)
  expect(existsSync(writing)).toBe(true)
  expect(existsSync(join(dir, 'data', 'attachments', 'att_image.png'))).toBe(true)
})

test('taking a message back makes its files drafts again, unless another message holds them', async () => {
  const a = await store.save({ name: 'a.txt', mimeType: null, body: stream('a') })
  const b = await store.save({ name: 'b.txt', mimeType: null, body: stream('b') })
  store.addRefs('ses_1', 'msg_1', [a.id, b.id])
  store.addRefs('ses_2', 'msg_2', [b.id])
  clock += 5000

  expect(store.dropMessageRefs('msg_1').map((upload) => upload.id)).toEqual([a.id, b.id])
  const sentAt = db.query<{ sent_at: number | null; created_at: number }, [string]>(
    'SELECT sent_at, created_at FROM uploads WHERE id = ?',
  )
  // Back in the composer: a draft again, and its 24 hours start over.
  expect(sentAt.get(a.id)).toEqual({ sent_at: null, created_at: clock })
  expect(sentAt.get(b.id)?.sent_at).not.toBeNull()
  expect(store.dropMessageRefs('msg_1')).toEqual([])
})

test('deleting a chat keeps the files it sent', async () => {
  const a = await store.save({ name: 'a.txt', mimeType: null, body: stream('a') })
  store.addRefs('ses_1', 'msg_1', [a.id])
  store.dropSessionRefs('ses_1')
  expect(db.query('SELECT COUNT(*) AS n FROM upload_refs').get()).toEqual({ n: 0 })
  clock += UPLOAD_DRAFT_TTL_MS * 10
  store.prune()
  expect(store.get(a.id)).toEqual(a)
  expect(existsSync(onDisk(a.id, 'a.txt'))).toBe(true)
})

test('a file in parts comes together whole, whatever is sent twice', async () => {
  const started = store.begin({ name: '../旅行.mp4', mimeType: 'video/mp4', size: 10 })
  expect(started).toEqual({ id: expect.stringMatching(/^att_/), received: 0, upload: null })
  const { id } = started
  const bytes = (text: string) => new TextEncoder().encode(text)
  expect(await store.append(id, 0, bytes('0123'))).toEqual({ id, received: 4, upload: null })
  // Its answer was lost, so it came again: left out, and the sender hears where to go on.
  expect(await store.append(id, 0, bytes('0123'))).toEqual({ id, received: 4, upload: null })
  // From past the end: something is missing in between.
  expect(await store.append(id, 6, bytes('67'))).toEqual({ id, received: 4, upload: null })
  expect(store.get(id)).toBeNull()

  // The last part, twice at the same moment: one file, one row, the same answer.
  const upload = { id, name: '旅行.mp4', size: 10, mimeType: 'video/mp4' }
  const last = await Promise.all([store.append(id, 4, bytes('456789')), store.append(id, 4, bytes('456789'))])
  expect(last).toEqual([
    { id, received: 10, upload },
    { id, received: 10, upload },
  ])
  expect(await store.append(id, 0, bytes(''))).toEqual({ id, received: 10, upload })
  expect(readdirSync(join(dir, 'data', 'attachments', id))).toEqual(['旅行.mp4'])
  expect(readFileSync(onDisk(id, '旅行.mp4'), 'utf8')).toBe('0123456789')
  expect(db.query('SELECT sha256 FROM uploads').all()).toEqual([
    { sha256: createHash('sha256').update('0123456789').digest('hex') },
  ])
})

test('a file in parts goes on after the host restarts, and can be dropped on the way', async () => {
  const { id } = store.begin({ name: 'a.mov', mimeType: 'video/quicktime', size: 4 })
  await store.append(id, 0, new Uint8Array(3))
  const restarted = createUploadStore(db, join(dir, 'data'), () => clock)
  expect(await restarted.append(id, 0, new Uint8Array())).toEqual({ id, received: 3, upload: null })
  expect((await restarted.append(id, 3, new Uint8Array(1))).upload).toMatchObject({ id, size: 4 })

  const dropped = store.begin({ name: 'b.mov', mimeType: null, size: 4 })
  store.discard(dropped.id)
  expect(existsSync(join(dir, 'data', 'attachments', dropped.id))).toBe(false)
  expect((await rejection(store.append(dropped.id, 0, new Uint8Array(1)))).status).toBe(404)
  expect((await rejection(store.append('../etc', 0, new Uint8Array(1)))).status).toBe(404)
})

test('a file in parts keeps to its size and the limit', async () => {
  const begin = (size: number) => rejection((async () => store.begin({ name: 'a', mimeType: null, size }))())
  expect((await begin(MAX_UPLOAD_BYTES + 1)).status).toBe(413)
  expect((await begin(0)).message).toBe('The file is empty.')
  expect((await begin(Number.NaN)).status).toBe(400)
  const { id } = store.begin({ name: 'a', mimeType: null, size: 2 })
  expect((await rejection(store.append(id, 0, new Uint8Array(3)))).status).toBe(400)
  expect(await store.append(id, 0, new Uint8Array())).toEqual({ id, received: 0, upload: null })
})
