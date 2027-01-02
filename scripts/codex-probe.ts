import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createAppServer, type Params } from '../apps/server/src/runtimes/codex/app-server.ts'
import { createNativeHistory, readNativeMessage } from '../apps/server/src/runtimes/codex/history.ts'

// Opt-in: bun scripts/codex-probe.ts [other-codex-binary]. See docs/plan/codex-native-sessions.md.
// Only the Responses endpoint is simulated. Use real processes and never touch the user's Codex home.
const codex = Bun.which('codex')
if (!codex) throw new Error('Install Codex first')
const peer = process.argv[2] ? resolve(process.argv[2]) : codex
const original = process.cwd()
const home = realpathSync(mkdtempSync(join(tmpdir(), 'codex-probe-')))
const cwd = join(home, 'work')
const bin = ['/usr/bin/env', '-i', `PATH=${process.env.PATH}`, `HOME=${home}`, `CODEX_HOME=${home}`]
const settings = { cwd, sandbox: 'read-only', approvalPolicy: 'untrusted', approvalsReviewer: 'user' }
const filters = { cwd, currentAccountOnly: true, modelProviders: [], useStateDbOnly: true, sortKey: 'updated_at' }
const patch =
  'apply_patch <<"PATCH"\n*** Begin Patch\n*** Add File: a.txt\n+aaa\n*** Add File: b.txt\n+bbb\n*** End Patch\nPATCH'
let command: string | undefined
let calls = 0
let prompts: string[] = []
const model = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    if (!req.url.endsWith('/responses')) return new Response(null, { status: 404 })
    const id = `resp_${++calls}`
    const body = (await req.json()) as { input: { role?: string; content?: { text: string }[] }[] }
    prompts = body.input.flatMap((v) => (v.role === 'user' && v.content?.[0] ? [v.content[0].text] : []))
    const item = command
      ? {
          type: 'function_call',
          name: 'exec_command',
          arguments: JSON.stringify({ cmd: command }),
          call_id: `call_${calls}`,
          id: `fc_${calls}`,
        }
      : {
          type: 'message',
          role: 'assistant',
          id: `msg_${calls}`,
          status: 'completed',
          content: [{ type: 'output_text', text: `reply ${calls}` }],
        }
    command = undefined
    const events = [
      { type: 'response.created', response: { id } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id, status: 'completed', output: [item] } },
    ]
    return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    })
  },
})

type Item = { type: string; id: string; changes?: unknown[]; status?: string }
type Entry = { turnId: string; item: Item }
type Turn = { id: string; items: Item[]; status: string }
type Thread = { id: string; source: string; status: { type: string; activeFlags?: string[] } }
type Page<T> = { data: T[]; nextCursor: string | null; itemsRevision?: string | null }
const ids = (entries: Entry[]) => entries.map(({ turnId, item }) => [turnId, item.type, item.id])
const clients = new Set<() => Promise<void>>()
const approval = Promise.withResolvers<void>()
const release = Promise.withResolvers<void>()

async function client(executable: string) {
  const live: Entry[] = []
  const done = new Map<string, Turn>()
  const server = createAppServer([...bin, executable], {
    isInUse: () => true,
    onNotification(method, params) {
      if (method === 'item/completed') live.push(params as Entry)
      if (method === 'turn/completed') {
        const turn = params.turn as Turn
        done.set(turn.id, turn)
      }
    },
    async onRequest(method) {
      if (method === 'item/commandExecution/requestApproval') {
        approval.resolve()
        await release.promise
      } else if (method !== 'item/fileChange/requestApproval') throw new Error(method)
      return { decision: 'decline' }
    },
  })
  const { request, closed } = await server.connect()
  async function stop() {
    server.stop()
    await closed
    clients.delete(stop)
  }
  clients.add(stop)
  async function send(threadId: string, text: string) {
    const { turn } = await request<{ turn: Turn }>('turn/start', { threadId, input: [{ type: 'text', text }] })
    for (let i = 0; i < 400 && !done.has(turn.id); i++) await Bun.sleep(25)
    assert.equal(done.get(turn.id)?.status, 'completed', `turn failed or timed out: ${text}`)
    return turn.id
  }
  return {
    server,
    live,
    request,
    send,
    stop,
    list: (params: Params = {}) => request<Page<Thread>>('thread/list', { ...filters, ...params }),
    read: async (threadId: string) => (await request<{ thread: Thread }>('thread/read', { threadId })).thread.status,
    resume: (threadId: string) =>
      request<{ thread: Thread }>('thread/resume', { ...settings, threadId, excludeTurns: true }),
    turns: (threadId: string, params: Params = {}) => request<Page<Turn>>('thread/turns/list', { threadId, ...params }),
    items: (threadId: string, params: Params = {}) =>
      request<Page<Entry>>('thread/items/list', { threadId, ...params }),
  }
}

try {
  mkdirSync(cwd)
  process.chdir(cwd)
  writeFileSync(
    join(home, 'config.toml'),
    `model_provider = "fixture"
model = "gpt-5.4"
cli_auth_credentials_store = "file"
check_for_update_on_startup = false
[model_providers.fixture]
name = "fixture"
base_url = "http://127.0.0.1:${model.port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
  )
  const a = await client(peer)
  const b = await client(codex)
  console.log('Writer:', (await a.server.version()).version, 'Reader:', (await b.server.version()).version)
  const account = await b.request<{ account: unknown }>('account/read', {})
  assert.equal(account.account, null, 'expected a disposable, signed-out profile')
  const {
    thread: { id: threadId },
  } = await a.request<{ thread: Thread }>('thread/start', settings)
  const first = await a.send(threadId, 'repeat')
  const second = await a.send(threadId, 'repeat')
  for (const useStateDbOnly of [true, false]) {
    const list = await b.list({ useStateDbOnly })
    assert.deepEqual(
      list.data.map((t) => t.id),
      [threadId],
    )
  }
  assert.deepEqual((await b.list({ cwd: home })).data, [])
  console.log('Signed out: currentAccountOnly returned the local thread. Parent cwd excluded it.')
  assert.equal(a.live.length, 4)
  assert.notEqual(a.live[0]!.item.id, a.live[2]!.item.id)
  for (const itemsView of ['summary', 'full', 'notLoaded']) {
    const page = await b.turns(threadId, { itemsView, limit: 1 })
    assert.ok(page.nextCursor)
    const older = await b.turns(threadId, { itemsView, limit: 1, cursor: page.nextCursor })
    assert.equal(older.nextCursor, null)
    const turns = [...older.data, ...page.data]
    assert.deepEqual(
      turns.map((t) => t.id),
      [first, second],
    )
    const entries = turns.flatMap((t) => t.items.map((item) => ({ turnId: t.id, item })))
    assert.deepEqual(ids(entries), itemsView === 'notLoaded' ? [] : ids(a.live))
    console.log(itemsView, 'itemsRevision:', Boolean(page.itemsRevision))
  }
  const page = await b.items(threadId, { limit: 2 })
  assert.ok(page.nextCursor)
  const newer = await b.items(threadId, { limit: 2, cursor: page.nextCursor })
  assert.deepEqual(ids([...page.data, ...newer.data]), ids(a.live))

  command = patch
  const patchTurn = await a.send(threadId, 'patch')
  command = 'printf fixture'
  const pending = a.send(threadId, 'approval')
  await Promise.race([
    approval.promise,
    pending.then(() => {
      throw new Error('expected command approval')
    }),
  ])
  const status = await a.read(threadId)
  assert.ok(status.activeFlags?.includes('waitingOnApproval'))
  console.log(
    'Waiting for approval; other process sees:',
    (await b.read(threadId)).type,
    (await b.turns(threadId)).data[0]?.status,
  )
  const writer = /already has an active writer/
  await assert.rejects(b.resume(threadId), writer)
  release.resolve()
  await pending
  assert.equal((await a.read(threadId)).type, 'idle')
  await assert.rejects(b.resume(threadId), writer)
  await a.request('thread/unsubscribe', { threadId })
  await Bun.sleep(300)
  await assert.rejects(b.resume(threadId), writer)
  await a.stop()
  assert.equal((await b.resume(threadId)).thread.id, threadId)
  const last = await b.send(threadId, 'after release')
  assert.deepEqual(prompts.slice(-5), ['repeat', 'repeat', 'patch', 'approval', 'after release'])
  console.log('Writer held through idle and unsubscribe; resumed with prior prompts after exit.')
  await b.stop()

  const c = await client(codex)
  const saved = (await c.items(threadId)).data
  const changes = saved.find((e) => e.turnId === patchTurn && e.item.type === 'fileChange')?.item
  assert.equal(changes?.status, 'declined')
  assert.equal(changes.changes?.length, 2)
  const live = [...a.live, ...b.live]
  const missing = live.filter((e) => !saved.some((s) => s.turnId === e.turnId && s.item.id === e.item.id))
  console.log(
    'Live items absent after restart:',
    missing.map((e) => e.item.type),
  )
  assert.deepEqual(ids(saved), ids(live.filter((e) => !missing.includes(e))))
  if (peer === codex) assert.equal(missing.length, 0)
  else assert.ok(missing.every((e) => e.item.type === 'commandExecution' && e.item.status === 'declined'))
  const summary = await c.turns(threadId, { itemsView: 'summary' })
  console.log(
    'Patch summary:',
    summary.data.find((t) => t.id === patchTurn)?.items.map((i) => i.type),
  )
  // Test the same history projection used by the read-only routes, including a split file patch.
  const session = { id: 'native_probe', createdAt: Date.now() }
  const readPage = createNativeHistory()
  const connection = await c.server.connect()
  let cursor: string | null = null
  const messages = []
  do {
    const page = await readPage(connection, session, threadId, {
      limit: 2,
      view: 'summary',
      cursor,
      direction: 'before',
    })
    messages.unshift(...page.messages)
    cursor = page.page.nextCursor
    assert.ok(messages.length <= saved.length + 1)
  } while (cursor)
  assert.equal(messages.length, saved.length + 1)
  assert.equal(new Set(messages.map((m) => m.id)).size, messages.length)
  const writes = messages.filter((m) => m.toolName === 'write')
  assert.equal(writes.length, 2)
  const detail = await readNativeMessage(connection, session, threadId, writes[0]!.id)
  assert.equal(detail.toolStatus, 'denied')
  assert.equal(detail.id, writes[0]!.id)
  console.log('Read-only history: replayed all rows and expanded the first file of a two-file patch.')
  const d = await client(codex)
  const race = await Promise.allSettled([c.resume(threadId), d.resume(threadId)])
  assert.equal(race.filter((v) => v.status === 'fulfilled').length, 1)
  for (const result of race) if (result.status === 'rejected') assert.match(String(result.reason), writer)
  const owner = race[0].status === 'fulfilled' ? c : d
  const before = await owner.turns(threadId, { itemsView: 'notLoaded', limit: 1 })
  assert.equal(before.data[0]?.id, last)
  assert.ok(before.nextCursor)
  await owner.request('thread/revert', { threadId, beforeTurnId: last })
  const after = await owner.turns(threadId, { itemsView: 'notLoaded' })
  assert.ok(after.data.every((t) => t.id !== last))
  assert.notEqual(after.itemsRevision, before.itemsRevision)
  await assert.rejects(owner.turns(threadId, { cursor: before.nextCursor }), /invalid cursor/)
  console.log('One winner in concurrent resume; revert invalidated revision and cursor.')

  // Non-interactive exec is deliberately outside the default list of interactive chats.
  const exec = Bun.spawn([...bin, codex, 'exec', '--skip-git-repo-check', '-s', 'read-only', 'from-exec'], {
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
    timeout: 15000,
  })
  assert.equal(await exec.exited, 0)
  assert.ok((await c.list()).data.every((t) => t.source !== 'exec'))
  const [cli] = (await c.list({ sourceKinds: ['exec'] })).data
  assert.equal(cli?.source, 'exec')
  assert.equal((await c.resume(cli.id)).thread.id, cli.id)
  await c.send(cli.id, 'from-app-server')
  assert.deepEqual(prompts.slice(-2), ['from-exec', 'from-app-server'])
  console.log('Resumed a codex exec thread with its original prompt.')
} finally {
  release.resolve()
  await Promise.all([...clients].map((stop) => stop()))
  model.stop(true)
  process.chdir(original)
  rmSync(home, { recursive: true, force: true })
}
