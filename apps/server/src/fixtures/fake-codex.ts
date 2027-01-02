import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A stand-in for the `codex` command: `--version`, and an `app-server` that speaks the part of the protocol the
 * desk uses. What a turn does is named by its text (see `play`). The events are shaped like a recorded
 * 0.179.0 session. Every message it receives is appended to `$FAKE_CODEX_LOG`, one JSON a line.
 */

const log = process.env.FAKE_CODEX_LOG
if (log && !process.argv.includes('--version')) writeFileSync(log, '')
const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`)
const notify = (method: string, params: unknown) => send({ method, params })
type Params = Record<string, any> // oxlint-disable-line typescript/no-explicit-any
const answers = new Map<string, (result: Params) => void>()
let asked = 0
let turns = 0
let items = 0
type Turn = { id: string; threadId: string; cwd: string; finish: (result: string | null) => void }
let running: Turn | null = null

function ask(method: string, params: unknown) {
  const id = `ask-${++asked}`
  send({ id, method, params })
  return new Promise<Params>((resolve) => answers.set(id, resolve))
}

async function play(text: string, turn: Turn, stopped: Promise<string | null>) {
  const at = { threadId: turn.threadId, turnId: turn.id }
  const start = (item: Params) => notify('item/started', { ...at, item })
  const end = (item: Params) => notify('item/completed', { ...at, item })
  const say = async (words: string, phase = 'final_answer') => {
    const id = `msg-${++items}`
    start({ type: 'agentMessage', id, text: '', phase: null })
    for (const part of words.match(/\S+\s*/g) ?? [])
      notify('item/agentMessage/delta', { ...at, itemId: id, delta: part })
    end({ type: 'agentMessage', id, text: words, phase })
  }
  start({ type: 'userMessage', id: `user-${++items}`, content: [] })

  if (text.includes('crash')) process.exit(3)
  if (text.includes('fail'))
    return { status: 'failed', error: { message: 'usage limit reached', codexErrorInfo: null } }
  if (text.includes('run')) {
    const item = { type: 'commandExecution', id: `exec-${++items}`, command: `/bin/zsh -lc 'echo "hi" > a.txt'` }
    start({ ...item, status: 'inProgress', aggregatedOutput: null, exitCode: null })
    const { decision } = await ask('item/commandExecution/requestApproval', {
      ...at,
      itemId: item.id,
      command: item.command,
      reason: text.includes('network') ? 'Needs the network.' : null,
    })
    if (decision !== 'accept') {
      await stopped
      end({ ...item, status: 'declined', aggregatedOutput: null, exitCode: null })
      return { status: 'interrupted' }
    }
    notify('item/commandExecution/outputDelta', { ...at, itemId: item.id, delta: 'hi\n' })
    end({ ...item, status: 'completed', aggregatedOutput: 'hi\n', exitCode: 0 })
  }
  if (text.includes('patch')) {
    const id = `patch-${++items}`
    const changes = [
      { path: join(turn.cwd, 'b.txt'), kind: { type: 'add' }, diff: 'b\n' },
      {
        path: join(turn.cwd, 't.txt'),
        kind: { type: 'update', move_path: null },
        diff: '@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n',
      },
    ]
    start({ type: 'fileChange', id, changes, status: 'inProgress' })
    const { decision } = await ask('item/fileChange/requestApproval', { ...at, itemId: id, reason: null })
    if (decision !== 'accept') {
      await stopped
      return { status: 'interrupted' }
    }
    writeFileSync(join(turn.cwd, 'b.txt'), 'b\n')
    end({ type: 'fileChange', id, changes, status: 'completed' })
  }
  if (text.includes('child')) {
    notify('thread/started', { thread: { id: 'child-1', parentThreadId: turn.threadId } })
    const child = { threadId: 'child-1', turnId: 'child-turn' }
    const item = { type: 'commandExecution', id: 'child-exec', command: 'make', status: 'inProgress' }
    notify('item/started', { ...child, item })
    const { decision } = await ask('item/commandExecution/requestApproval', {
      ...child,
      itemId: item.id,
      command: 'make',
    })
    notify('item/completed', {
      ...child,
      item: { ...item, status: 'completed', aggregatedOutput: decision, exitCode: 0 },
    })
  }
  if (text.includes('tool')) {
    const item = { type: 'mcpToolCall', id: `mcp-${++items}`, server: 'notes', tool: 'add', arguments: { text: 'x' } }
    start({ ...item, status: 'inProgress' })
    const { action } = await ask('mcpServer/elicitation/request', {
      ...at,
      serverName: 'notes',
      mode: 'form',
      message: 'Allow notes to run add?',
      _meta: { codex_approval_kind: 'mcp_tool_call' },
    })
    end({ ...item, status: 'completed', result: { content: [{ type: 'text', text: action }] } })
  }
  if (text.includes('hang')) {
    start({ type: 'commandExecution', id: 'hanging', command: 'sleep 99', status: 'inProgress' })
    await stopped
    return { status: 'interrupted' }
  }
  if (text.includes('wait')) {
    await say('Working on it.', 'commentary')
    const steer = await stopped
    if (!steer) return { status: 'interrupted' }
    await say(`Also heard: ${steer}`)
  } else await say(`You said: ${text}`)
  notify('thread/tokenUsage/updated', {
    ...at,
    tokenUsage: {
      total: { totalTokens: 300, inputTokens: 280, cachedInputTokens: 100, outputTokens: 20 },
      last: { totalTokens: 150, inputTokens: 140, cachedInputTokens: 100, cacheWriteInputTokens: 0, outputTokens: 10 },
      modelContextWindow: 1000,
    },
  })
  return { status: 'completed' }
}

// Synthetic replay of a thread held open by another app-server (codex-probe.ts).
// The reader sees neither the live approval nor the writer's actual state.
const profile = process.argv.find((arg) => arg.startsWith('--profile='))?.slice(10)
const revision = process.argv.find((arg) => arg.startsWith('--revision='))?.slice(11)
const external = {
  id: 'external',
  sessionId: 'external',
  cwd: process.argv.find((arg) => arg.startsWith('--cwd='))?.slice(6) ?? '/fixture/work',
  createdAt: 1700000000,
  updatedAt: 1700000002,
  ephemeral: false,
  source: 'cli',
  status: { type: 'notLoaded' },
  canAcceptDirectInput: null,
  preview: 'repeat',
  turns: [],
}
const nativeTurns = [
  {
    id: 'first',
    status: 'completed',
    items: [
      { id: 'u1', type: 'userMessage', content: [{ type: 'text', text: 'repeat', text_elements: [] }] },
      {
        id: 'patch',
        type: 'fileChange',
        status: 'declined',
        changes: ['a', 'b'].map((name) => ({
          path: '/fixture/work/' + name + '.txt',
          kind: { type: 'add' },
          diff: name + '\n',
        })),
      },
      { id: 'm1', type: 'agentMessage', text: 'reply '.repeat(121) },
    ],
  },
  {
    id: 'second',
    status: 'interrupted',
    items: [{ id: 'u2', type: 'userMessage', content: [{ type: 'text', text: 'repeat', text_elements: [] }] }],
  },
]

const threads = new Map<string, string>()

function handle(method: string, params: Params): unknown {
  switch (method) {
    case 'initialize':
      return { userAgent: 'fake' }
    case 'account/read':
      if (process.argv.includes('--native')) {
        const userId = profile ? readFileSync(profile, 'utf8') : 'fixture'
        return { account: userId ? { type: 'chatgpt' } : null, userId, workspaceRouting: { chatgptAccountId: 'demo' } }
      }
      return process.env.FAKE_CODEX_SIGNED_OUT
        ? { account: null, requiresOpenaiAuth: true }
        : { account: { type: 'chatgpt' }, requiresOpenaiAuth: true }
    case 'model/list':
      return params.cursor
        ? { data: [{ id: 'gw/two', model: 'gw/two', displayName: 'Two', inputModalities: ['text'] }], nextCursor: null }
        : {
            data: [
              {
                id: 'gpt-one',
                model: 'gpt-one',
                displayName: 'GPT One',
                isDefault: true,
                supportedReasoningEfforts: ['none', 'low', 'high', 'ultra'].map((reasoningEffort) => ({
                  reasoningEffort,
                })),
                defaultReasoningEffort: 'low',
                inputModalities: ['text', 'image'],
              },
              { id: 'old', model: 'old', displayName: 'Old', hidden: true },
            ],
            nextCursor: 'next',
          }
    case 'thread/list': {
      const paths = Array.isArray(params.cwd) ? params.cwd : [params.cwd]
      const visible =
        process.argv.includes('--native') && !params.archived && (!params.cwd || paths.includes(external.cwd))
      return {
        data:
          visible && (!params.includedThreadIds || params.includedThreadIds.includes(external.id)) ? [external] : [],
        nextCursor: null,
      }
    }
    case 'thread/read':
    case 'thread/turns/list':
    case 'thread/items/read':
    case 'thread/items/list': {
      if (params.threadId !== external.id || !process.argv.includes('--native')) throw new Error('thread not found')
      if (method === 'thread/read') return { thread: external }
      if (method === 'thread/items/list' || method === 'thread/items/read') {
        const data = nativeTurns
          .filter((t) => !params.turnId || t.id === params.turnId)
          .flatMap((t) => t.items.map((item) => ({ turnId: t.id, item })))
        if (params.itemIds) return { data: data.filter((v) => params.itemIds.includes(v.item.id)) }
        if (params.sortDirection === 'desc') data.reverse()
        const start = Number(params.cursor ?? 0)
        const end = start + (params.limit ?? data.length)
        return { data: data.slice(start, end), nextCursor: end < data.length ? String(end) : null }
      }
      const itemsView = params.itemsView ?? 'summary'
      const start = Number(params.cursor ?? 0)
      const data = [...nativeTurns]
        .reverse()
        .slice(start, start + (params.limit ?? nativeTurns.length))
        .map((t) => ({
          ...t,
          itemsView,
          items: t.items.filter((i) => itemsView === 'full' || (itemsView === 'summary' && i.type !== 'fileChange')),
        }))
      const next = start + data.length
      return {
        data,
        nextCursor: next < nativeTurns.length ? String(next) : null,
        itemsRevision: itemsView === 'full' ? null : revision ? readFileSync(revision, 'utf8') : 'rev1',
      }
    }
    case 'thread/start': {
      const id = `thread-${process.pid}-${threads.size + 1}`
      threads.set(id, params.cwd)
      return { thread: { id } }
    }
    case 'thread/resume':
      if (params.threadId === external.id) throw new Error('thread external already has an active writer')
      if (params.threadId === 'lost') throw new Error('no rollout found for thread id lost')
      threads.set(params.threadId, params.cwd)
      return { thread: { id: params.threadId } }
    case 'turn/start': {
      if (!threads.has(params.threadId)) throw new Error('thread not found')
      const { promise: stopped, resolve: finish } = Promise.withResolvers<string | null>()
      const turn = { id: `turn-${++turns}`, threadId: params.threadId, cwd: params.cwd, finish }
      running = turn
      const text = params.input.map((part: Params) => part.text ?? '').join('\n')
      queueMicrotask(async () => {
        notify('turn/started', { threadId: turn.threadId, turn: { id: turn.id, status: 'inProgress' } })
        const result = await play(text, turn, stopped)
        if (running === turn) running = null
        notify('turn/completed', { threadId: turn.threadId, turn: { id: turn.id, error: null, ...result } })
      })
      return { turn: { id: turn.id, status: 'inProgress' } }
    }
    case 'turn/steer':
      if (!running || running.id !== params.expectedTurnId) throw new Error('no active turn')
      running.finish(params.input[0].text)
      return { turnId: running.id }
    case 'thread/backgroundTerminals/list':
      return {
        data: [
          { itemId: 'dev-server', processId: '1' },
          { itemId: 'hanging', processId: '2' },
        ],
        nextCursor: null,
      }
    case 'turn/interrupt':
      running?.finish(null)
      return {}
    default:
      return {}
  }
}

if (process.argv.includes('--version')) {
  console.log('codex-cli 0.179.0')
  process.exit(0)
}

for await (const line of console) {
  if (!line) continue
  const message = JSON.parse(line) as { id?: number | string; method?: string; params?: Params; result?: Params }
  if (log) appendFileSync(log, line + '\n')
  if (!message.method) {
    answers.get(String(message.id))?.(message.result ?? {})
    answers.delete(String(message.id))
    continue
  }
  if (message.id === undefined) continue
  try {
    send({ id: message.id, result: handle(message.method, message.params ?? {}) })
  } catch (error) {
    send({ id: message.id, error: { code: -32600, message: (error as Error).message } })
  }
}
