import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setRuntimeRef } from '../../chat/session-store.ts'
import { openTestDesk, type TestDesk } from '../../fixtures/test-desk.ts'
import type { MessageDTO, SessionDTO } from '../../types.ts'

/** Codex chats against a stand-in `codex` (`fixtures/fake-codex.ts`), through the same routes browsers use. */

const MODEL = 'codex/gpt-one'
const FAKE = ['bun', join(import.meta.dir, '../../fixtures/fake-codex.ts')]
let t: TestDesk
let log: string

beforeEach(async () => {
  t = await openTestDesk({ codexCommand: FAKE })
  log = join(t.dir, 'codex.log')
  process.env.FAKE_CODEX_LOG = log
})
afterEach(async () => {
  delete process.env.FAKE_CODEX_LOG
  delete process.env.FAKE_CODEX_SIGNED_OUT
  await t.close()
})

const newChat = (body: Record<string, unknown> = {}) => t.newSession({ runtime: 'codex', approvalMode: 'ask', ...body })
const send = (chat: SessionDTO, content: string, extra: Record<string, unknown> = {}) =>
  t.json(t.post(`/api/sessions/${chat.id}/messages`, { content, model: MODEL, ...extra }), 202)
const sent = (method: string): Record<string, any>[] =>
  (existsSync(log) ? readFileSync(log, 'utf8').split('\n') : [])
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((message) => message.method === method)
    .map((message) => message.params)
const shape = (rows: MessageDTO[]) => rows.map((row) => [row.role, row.toolName ?? row.content, row.toolStatus])

async function pending(chat: SessionDTO, count = 1) {
  let rows: MessageDTO[] = []
  await t.waitFor(async () => {
    rows = (await t.messages(chat.id)).filter((row) => row.toolStatus === 'pending')
    return rows.length === count
  }, 'nothing waits for approval')
  return rows
}
const decide = (row: MessageDTO, decision: 'approve' | 'deny') =>
  t.json(t.post(`/api/tool-calls/${row.id}/decision`, { decision }))

test('a machine says which agents it has, and offers Codex’s own models', async () => {
  const { runtimes } = await t.json(t.get('/api/runtimes'))
  expect(runtimes).toMatchObject([
    { id: 'pi', available: true },
    { id: 'codex', available: true, version: '0.179.0', reason: null, supports: { fork: false, wake: false } },
  ])
  const list = await t.json(t.get('/api/models?runtime=codex'))
  expect(list).toMatchObject({ defaultModel: MODEL, defaultThinkingLevel: 'low' })
  expect(list.models).toMatchObject([
    { id: MODEL, name: 'GPT One', thinkingLevels: ['off', 'low', 'high'], images: true },
    { id: 'codex/gw/two', images: false, reasoning: false },
  ])
  expect((await t.json(t.get('/api/models'))).models[0].provider).toBe('faux')
})

test('a turn streams into the chat, and the next one goes on in the same thread', async () => {
  const chat = await newChat()
  expect(chat).toMatchObject({ runtime: 'codex', wakeEnabled: false })
  await send(chat, 'hello there', { thinkingLevel: 'off' })
  await t.settled(chat.id)
  expect(shape(await t.messages(chat.id))).toEqual([
    ['user', 'hello there', null],
    ['assistant', 'You said: hello there', null],
  ])
  await send(chat, 'again')
  await t.settled(chat.id)
  expect(sent('thread/start')).toHaveLength(1)
  expect(sent('thread/resume')).toHaveLength(0)
  expect(sent('turn/start')[0]).toMatchObject({ model: 'gpt-one', effort: 'none', approvalPolicy: 'untrusted' })
  expect(sent('thread/name/set')[0]!.name).toBe('hello there')
  const { usage } = await t.json(t.get(`/api/sessions/${chat.id}/context`))
  expect(usage).toMatchObject({
    tokens: 150,
    contextWindow: 1000,
    percent: 15,
    lastResponse: { input: 40, cacheRead: 100 },
  })
})

test('a command waits for approval, then runs', async () => {
  const chat = await newChat()
  await send(chat, 'run it')
  const [row] = await pending(chat)
  expect(row).toMatchObject({ toolName: 'bash', toolInput: { command: 'echo "hi" > a.txt' } })
  // The turn cannot take a message while it waits for the user.
  expect((await t.post(`/api/sessions/${chat.id}/messages`, { content: 'x', model: MODEL })).status).toBe(409)
  await decide(row!, 'approve')
  await t.settled(chat.id)
  const rows = await t.messages(chat.id)
  expect(rows.find((item) => item.id === row!.id)).toMatchObject({ toolStatus: 'done', content: 'hi\n' })
  expect(rows.at(-1)!.content).toBe('You said: run it')
})

test('a refusal stops the turn', async () => {
  const chat = await newChat()
  await send(chat, 'run it')
  const [row] = await pending(chat)
  await decide(row!, 'deny')
  await t.settled(chat.id)
  expect(shape(await t.messages(chat.id))).toEqual([
    ['user', 'run it', null],
    ['tool', 'bash', 'denied'],
    ['assistant', '_Stopped._', null],
  ])
  expect(sent('turn/interrupt')).toHaveLength(1)
})

test('a patch over several files goes ahead once every file is approved', async () => {
  const chat = await newChat()
  const db = t.desk.db
  db.exec(`CREATE TEMP TABLE recorded(path_list TEXT);
    CREATE TEMP TRIGGER count_rollups AFTER INSERT ON turn_changes
      BEGIN INSERT INTO recorded VALUES (NEW.paths); END;`)
  await send(chat, 'patch')
  const [first, second] = await pending(chat, 2)
  await decide(first!, 'approve')
  expect((await pending(chat))[0]?.id).toBe(second!.id)
  expect(existsSync(join(t.workspace, 'b.txt'))).toBe(false)
  await decide(second!, 'approve')
  await t.settled(chat.id)
  expect(existsSync(join(t.workspace, 'b.txt'))).toBe(true)
  const stored = t.desk.db.query('SELECT paths FROM turn_changes WHERE session_id = ?').get(chat.id) as {
    paths: string
  }
  expect(JSON.parse(stored.paths)).toEqual(['b.txt', 't.txt'])
  await send(chat, 'hello')
  await t.settled(chat.id)
  // No partial lists for individual files or rewrites on a text-only turn.
  expect(db.query('SELECT path_list FROM recorded').all()).toEqual([{ path_list: stored.paths }])
})

test('refusing one file refuses the whole patch', async () => {
  const chat = await newChat()
  await send(chat, 'patch')
  const [first, second] = await pending(chat, 2)
  await decide(first!, 'approve')
  await decide(second!, 'deny')
  await t.settled(chat.id)
  expect(existsSync(join(t.workspace, 'b.txt'))).toBe(false)
  const tools = (await t.messages(chat.id)).filter((row) => row.role === 'tool')
  expect(tools.map((row) => row.toolStatus)).toEqual(['denied', 'denied'])
})

test('Full access answers what is waiting; the other modes reach Codex as its own policies', async () => {
  const chat = await newChat({ approvalMode: 'auto' })
  await send(chat, 'run with network')
  const [row] = await pending(chat)
  expect(row!.toolInput).toMatchObject({ reason: 'Needs the network.' })
  expect((await t.desk.app.request(`/api/sessions/${chat.id}`, patch({ approvalMode: 'full' }))).status).toBe(200)
  await t.settled(chat.id)
  await send(chat, 'next')
  await t.settled(chat.id)
  expect(sent('turn/start').map((turn) => [turn.approvalPolicy, turn.sandboxPolicy.type])).toEqual([
    ['on-request', 'workspaceWrite'],
    ['never', 'dangerFullAccess'],
  ])
})

const patch = (body: unknown) => ({
  method: 'PATCH',
  headers: { cookie: t.cookie, 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

test('a sub-agent and a server’s tool ask in the chat that started them', async () => {
  const chat = await newChat()
  await send(chat, 'child')
  const [make] = await pending(chat)
  expect(make).toMatchObject({ toolName: 'bash', toolInput: { command: 'make' } })
  await decide(make!, 'approve')
  await t.settled(chat.id)
  await send(chat, 'tool')
  const [note] = await pending(chat)
  expect(note).toMatchObject({ toolName: 'mcp__notes__add', toolInput: { text: 'x' } })
  await decide(note!, 'approve')
  await t.settled(chat.id)
  const tools = (await t.messages(chat.id)).filter((row) => row.role === 'tool')
  expect(tools.map((row) => [row.toolStatus, row.content])).toEqual([
    ['done', 'accept'],
    ['done', 'accept'],
  ])
})

test('messages sent mid-turn: one goes in now, one waits, one is taken back', async () => {
  const chat = await newChat()
  await send(chat, 'wait briefly')
  await t.waitFor(async () => (await t.messages(chat.id)).length === 2, 'the turn did not start')
  await send(chat, 'later')
  const { userMessage } = await send(chat, 'never')
  const response = await t.json(t.del(`/api/sessions/${chat.id}/queued/${userMessage.id}`))
  expect(response.text).toBe('never')
  // The fake finishes on steer, not after a fixed delay.
  await send(chat, 'sooner', { delivery: 'steer' })
  await t.waitFor(async () => (await t.messages(chat.id)).length === 6, 'the waiting message did not run')
  await t.settled(chat.id)
  expect(shape(await t.messages(chat.id)).map(([, text]) => text)).toEqual([
    'wait briefly',
    'Working on it.',
    'sooner',
    'Also heard: sooner',
    'later',
    'You said: later',
  ])
})

test('stopping gives back what was not delivered', async () => {
  const chat = await newChat()
  await send(chat, 'wait')
  await t.waitFor(async () => (await t.messages(chat.id)).length === 2, 'the turn did not start')
  await send(chat, 'after that')
  const { returned } = await t.json(t.post(`/api/sessions/${chat.id}/abort`))
  expect(returned).toEqual([{ text: 'after that', images: 0 }])
  await t.settled(chat.id)
  expect((await t.messages(chat.id)).at(-1)!.content).toBe('_Stopped._')
})

test('stopping ends the command the turn was running, and no other', async () => {
  const chat = await newChat()
  await send(chat, 'hang')
  await t.waitFor(async () => (await t.messages(chat.id)).at(-1)?.toolStatus === 'running', 'the command did not start')
  await t.json(t.post(`/api/sessions/${chat.id}/abort`))
  await t.settled(chat.id)
  await t.waitFor(() => sent('thread/backgroundTerminals/terminate').length > 0, 'the command was left running')
  expect(sent('thread/backgroundTerminals/terminate').map((params) => params.processId)).toEqual(['2'])
  expect((await t.messages(chat.id)).at(-2)).toMatchObject({ toolName: 'bash', toolStatus: 'error' })
})

test('a failed turn and a Codex that dies are said in the chat, and the next message resumes the thread', async () => {
  const chat = await newChat()
  await send(chat, 'hello')
  await t.settled(chat.id)
  await send(chat, 'fail')
  await t.settled(chat.id)
  expect((await t.messages(chat.id)).at(-1)!.content).toContain('usage limit reached')
  await send(chat, 'crash')
  await t.settled(chat.id)
  expect((await t.messages(chat.id)).at(-1)!.content).toContain('exit code 3')
  await send(chat, 'back')
  await t.settled(chat.id)
  expect((await t.messages(chat.id)).at(-1)!.content).toBe('You said: back')
  // The stand-in's log starts over with each process.
  expect(sent('thread/resume')[0]).toMatchObject({ excludeTurns: true })
})

test('what Codex chats cannot do is refused, and pi’s models do not fit them', async () => {
  const chat = await newChat()
  expect((await t.post(`/api/sessions/${chat.id}/fork`)).status).toBe(409)
  expect((await t.post(`/api/sessions/${chat.id}/compact`, { model: MODEL })).status).toBe(409)
  expect((await t.post(`/api/sessions/${chat.id}/side-chat`, { question: 'q', model: MODEL })).status).toBe(409)
  expect((await t.desk.app.request(`/api/sessions/${chat.id}`, patch({ wakeEnabled: true }))).status).toBe(409)
  const wrong = await t.post(`/api/sessions/${chat.id}/messages`, { content: 'hi', model: 'faux/faux-1' })
  expect(wrong.status).toBe(400)
  expect((await t.messages(chat.id)).length).toBe(0)
})

test('a writer conflict on resume never starts a replacement thread or submits the prompt', async () => {
  const chat = await newChat()
  setRuntimeRef(t.desk.db, chat.id, 'external')
  await send(chat, 'keep the same thread')
  await t.settled(chat.id)
  expect(sent('thread/resume')).toMatchObject([{ threadId: 'external', excludeTurns: true }])
  expect(sent('thread/start')).toEqual([])
  expect(sent('turn/start')).toEqual([])
  expect((await t.messages(chat.id)).at(-1)?.content).toContain('active writer')
})

test('deleting the chat archives its thread', async () => {
  const chat = await newChat()
  await send(chat, 'hello')
  await t.settled(chat.id)
  await t.json(t.del(`/api/sessions/${chat.id}`))
  await t.waitFor(() => sent('thread/archive').length === 1, 'the thread was not archived')
})

test('without Codex, or signed out, the desk says what to do', async () => {
  process.env.FAKE_CODEX_SIGNED_OUT = '1'
  const out = await t.json(t.get('/api/models?runtime=codex'), 409)
  expect(out.error).toContain('codex login')
  const bare = await openTestDesk({ codexCommand: null })
  try {
    const { runtimes } = await bare.json(bare.get('/api/runtimes'))
    expect(runtimes[1]).toMatchObject({ id: 'codex', available: false })
    const { id } = await bare.project()
    expect((await bare.post('/api/sessions', { projectId: id, runtime: 'codex' })).status).toBe(409)
  } finally {
    await bare.close()
    process.env.PI_CODING_AGENT_DIR = join(t.dir, 'pi-agent')
  }
})
