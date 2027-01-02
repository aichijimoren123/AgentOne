import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openTestDesk, type TestDesk } from '../fixtures/test-desk.ts'
import { setRuntimeRef, setSessionWorktree } from './session-store.ts'
import type { MessageDTO, SessionDTO } from '../types.ts'

let t: TestDesk
let dir: string
let profile: string
let listing: string
let log: string
const history = (id: string) => `/api/native-sessions/${id}/messages`
const methods = () =>
  readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).method)
const list = async (): Promise<SessionDTO[]> => (await t.json(t.get(listing))).sessions

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'native-codex-'))
  profile = join(dir, 'account')
  writeFileSync(profile, 'reader')
  writeFileSync(join(dir, 'revision'), 'r1')
  log = join(dir, 'log')
  process.env.FAKE_CODEX_LOG = log
  const workspace = join(dir, 'work')
  t = await openTestDesk({
    workspace,
    codexHistory: true,
    codexCommand: [
      'bun',
      join(import.meta.dir, '../fixtures/fake-codex.ts'),
      '--native',
      '--cwd=' + workspace,
      '--profile=' + profile,
      '--revision=' + join(dir, 'revision'),
    ],
  })
  listing = `/api/projects/${(await t.project()).id}/native-sessions/codex`
})
afterEach(async () => {
  delete process.env.FAKE_CODEX_LOG
  await t.close()
  rmSync(dir, { recursive: true, force: true })
})

test('discovery is opt-in and never changes legacy session lists', async () => {
  const off = await openTestDesk({
    codexCommand: ['bun', join(import.meta.dir, '../fixtures/fake-codex.ts'), '--native'],
  })
  try {
    expect((await off.get(`/api/projects/${(await off.project()).id}/native-sessions/codex`)).status).toBe(404)
    expect((await off.json(off.get('/api/runtimes'))).runtimes[1].nativeSessions).toBeUndefined()
  } finally {
    await off.close()
  }
  expect((await t.json(t.get('/api/runtimes'))).runtimes[1].nativeSessions).toBe(true)
  const [a, b] = await Promise.all([list(), list()])
  expect(a).toEqual(b)
  expect(a).toMatchObject([{ external: true, runtime: 'codex', title: 'repeat', updatedAt: 1700000002000 }])
  expect(a[0]!.id).toStartWith('native_')
  expect(await list()).toEqual(a)
  expect((await t.json(t.get('/api/sessions?fast=1'))).sessions).toEqual([])
  expect(methods()).not.toContain('thread/items/list')
  expect(methods()).not.toContain('thread/turns/list')
  expect(methods()).not.toContain('thread/resume')
})

test('one-message pages split a patch without dropping either file, preserve duplicate prompts and expand on demand', async () => {
  const [chat] = await list()
  const path = history(chat!.id)
  expect((await t.get(path)).status).toBe(400)
  expect((await t.get(path + '?cursor=unknown')).status).toBe(409)
  const latest = await t.json(t.get(path + '?limit=2'))
  expect((await t.get(path + '?limit=1&cursor=' + latest.page.nextCursor)).status).toBe(409)
  const rows: MessageDTO[] = []
  let cursor: string | null = null
  do {
    const page = await t.json(t.get(path + '?limit=1&view=summary' + (cursor ? '&cursor=' + cursor : '')))
    expect(page.messages).toHaveLength(1)
    rows.unshift(...page.messages)
    cursor = page.page.nextCursor
  } while (cursor && rows.length < 8)
  expect(cursor).toBeNull()
  expect(rows.map((r) => r.role)).toEqual(['user', 'tool', 'tool', 'assistant', 'user'])
  expect(rows.map((r) => r.order?.group)).toEqual([-4, -3, -2, -1, 0])
  expect(new Set(rows.map((r) => r.id)).size).toBe(5)
  expect(rows).toMatchObject([
    { content: 'repeat' },
    { toolStatus: 'denied', toolInput: { path: '/fixture/work/a.txt' } },
    { toolStatus: 'denied', toolInput: { path: '/fixture/work/b.txt' } },
    { truncated: true },
    { content: 'repeat' },
  ])
  const { message } = await t.json(t.get(`${path}/${rows[3]!.id}`))
  expect(message.content).toBe('reply '.repeat(121))
  expect(message.id).toBe(rows[3]!.id)
  expect((await t.json(t.get(path + '?limit=40'))).messages.map((m: MessageDTO) => m.id)).toEqual(rows.map((r) => r.id))
  expect(t.desk.db.query('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 0 })
  expect(methods()).not.toContain('turn/start')
  expect(methods()).not.toContain('thread/resume')
})

test('an invalidated page cannot append messages across a native history rollback', async () => {
  const [chat] = await list()
  const path = history(chat!.id) + '?limit=2'
  const first = await t.json(t.get(path))
  writeFileSync(join(dir, 'revision'), 'r2')
  expect((await t.get(path + '&cursor=' + first.page.nextCursor)).status).toBe(409)
  expect((await t.get(path)).status).toBe(200)
})

test('only exact projects and known worktrees match; a platform binding supersedes the external handle', async () => {
  const other = await t.addProject('parent', dir)
  const parent = `/api/projects/${other.id}/native-sessions/codex`
  expect((await t.json(t.get(parent))).sessions).toEqual([])
  const owned = await t.newSession({ projectId: other.id, runtime: 'codex' })
  setSessionWorktree(t.desk.db, owned.id, {
    root: t.workspace,
    path: t.workspace,
    branch: 'topic',
    baseRef: 'main',
    baseCommit: 'a',
  })
  const [linked] = (await t.json(t.get(parent))).sessions
  expect(linked.projectId).toBe(other.id)
  const path = history(linked.id) + '?limit=1'
  expect((await t.get(path)).status).toBe(200)
  setRuntimeRef(t.desk.db, owned.id, 'external')
  expect((await t.json(t.get(parent))).sessions).toEqual([])
  expect((await t.get(path)).status).toBe(404)
  expect(await list()).toEqual([])
})

test('hidden and signed-out chats are inaccessible even via old message URLs; hiding never archives', async () => {
  const [chat] = await list()
  const id = chat!.id
  const path = history(id)
  const { messages } = await t.json(t.get(path + '?limit=1'))
  const detail = path + '/' + messages[0].id
  const visibility = '/api/native-sessions/' + id
  await t.json(t.post(visibility + '/hide'))
  expect(await t.json(t.get(listing))).toMatchObject({ sessions: [], hidden: [id] })
  expect((await t.get(detail)).status).toBe(404)
  writeFileSync(profile, 'different')
  expect((await t.post(visibility + '/restore')).status).toBe(404)
  expect((await list())[0]!.id).not.toBe(id)
  writeFileSync(profile, 'reader')
  await t.json(t.post(visibility + '/restore'))
  expect(await list()).toEqual([chat])
  writeFileSync(profile, 'different')
  expect((await t.get(detail)).status).toBe(404)
  writeFileSync(profile, '')
  expect((await t.get(listing)).status).toBe(409)
  expect((await t.get(path + '?limit=2')).status).toBe(409)
  expect(methods()).not.toContain('thread/archive')
})

test('legacy mutations cannot send, delete, restore a worktree or archive an external thread', async () => {
  const [chat] = await list()
  const path = '/api/sessions/' + chat!.id
  expect((await t.post(path + '/messages', { model: 'codex/gpt-one', content: 'no' })).status).toBe(404)
  expect((await t.post(path + '/worktree/restore')).status).toBe(404)
  expect(
    (
      await t.desk.app.request(path, {
        method: 'PATCH',
        headers: { cookie: t.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'new' }),
      })
    ).status,
  ).toBe(404)
  expect((await t.del(path)).status).toBe(404)
  expect(await list()).toEqual([chat])
  expect(existsSync(t.workspace)).toBe(true)
  expect(methods().filter((m) => ['thread/archive', 'turn/start', 'thread/name/set'].includes(m))).toEqual([])
  rmSync(t.workspace, { recursive: true, force: true })
  expect(await list()).toEqual([])
  expect((await t.get(history(chat!.id) + '?limit=1')).status).toBe(404)
  mkdirSync(t.workspace)
})
