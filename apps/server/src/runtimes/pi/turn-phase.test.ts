import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../../app.ts'
import type { ProjectionEvent } from '../../types.ts'

/** What a browser hears while a turn runs, so it does not take a word between steps for the reply (docs/plan/turn-text-phase.md). */

let dir: string
let desk: ReturnType<typeof createApp>
const preloadAgentDir = process.env.PI_CODING_AGENT_DIR
const from = { requestIP: () => ({ address: '127.0.0.1' }) }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-phase-'))
  process.env.PI_CODING_AGENT_DIR = join(dir, 'pi-agent')
  mkdirSync(join(dir, 'workspace'))
})

afterEach(async () => {
  await desk.close()
  process.env.PI_CODING_AGENT_DIR = preloadAgentDir
  rmSync(dir, { recursive: true, force: true })
})

/** Runs one turn, a step with a tool and then a reply, and returns every projection its stream carried. */
async function runTurn(marksReply: boolean): Promise<ProjectionEvent[]> {
  const runtime = await ModelRuntime.create({
    authPath: join(dir, 'auth.json'),
    modelsPath: null,
    refreshOnCreate: false,
  })
  const faux = fauxProvider({ tokensPerSecond: 400 })
  if (marksReply) {
    // As pi reads OpenAI's `phase: final_answer`: the partial message is `stop` from the reply's first event on.
    for (const name of ['stream', 'streamSimple'] as const) {
      const original = faux.provider[name].bind(faux.provider) as (...args: unknown[]) => any
      const patched = (...args: unknown[]) => {
        const stream = original(...args)
        const push = stream.push.bind(stream)
        const reply = (args[1] as { messages: { role: string }[] }).messages.at(-1)?.role === 'toolResult'
        stream.push = (event: any) => {
          if (reply && event.type.startsWith('text_')) event.partial.stopReason = 'stop'
          push(event)
        }
        return stream
      }
      Object.assign(faux.provider, { [name]: patched })
    }
  }
  runtime.registerNativeProvider(faux.provider)
  desk = createApp({
    dataDir: join(dir, 'data'),
    defaultWorkspace: join(dir, 'workspace'),
    modelRuntime: runtime,
    agentDir: join(dir, 'pi-agent'),
    extraModels: faux.models,
    onAdminCode() {},
  })
  faux.setResponses([
    fauxAssistantMessage(
      [fauxText('I will write it.'), fauxToolCall('write', { path: 'a.txt', content: 'line\n'.repeat(60) })],
      { stopReason: 'toolUse' },
    ),
    // Long enough to be written over several of the server's 100ms batches.
    fauxAssistantMessage('Written, and here is what it does. '.repeat(20)),
  ])

  const post = (path: string, body: unknown, cookie = '') =>
    desk.app.request(
      path,
      { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) },
      from,
    )
  const joined = await post('/auth/register', { email: 'a@example.com', password: 'correct-horse-battery', label: 't' })
  const cookie = joined.headers.get('set-cookie')!.split(';')[0]
  const get = async (path: string) => (await desk.app.request(path, { headers: { cookie } }, from)).json() as any
  const projectId = (await get('/api/projects')).projects[0].id
  const id = ((await (await post('/api/sessions', { projectId, approvalMode: 'full' }, cookie)).json()) as any).session
    .id

  const stream = await desk.app.request(`/api/sessions/${id}/stream`, { headers: { cookie } }, from)
  const reader = stream.body!.getReader()
  const sent = await post(`/api/sessions/${id}/messages`, { content: 'Write it', model: 'faux/faux-1' }, cookie)
  expect(sent.ok).toBe(true)
  const decoder = new TextDecoder()
  let text = ''
  while (!/event: session\ndata: .*"status":"settled"/.test(text)) {
    const { value, done } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  await reader.cancel()
  return [...text.matchAll(/event: projection\ndata: (.*)\n/g)].map((match) => JSON.parse(match[1]))
}

test('while a tool call is being written the stream names it, and the text before it is no longer streaming', async () => {
  const events = await runTurn(false)
  const preparing = events.filter((event) => event.preparing)
  expect(preparing.length).toBeGreaterThan(0)
  for (const event of preparing) {
    expect(event.preparing).toBe('write')
    expect(event.messages.map((row) => [row.role, row.status])).toEqual([['assistant', 'complete']])
  }
  // A provider that does not mark its reply leaves it unmarked: the turn's end decides.
  expect(events.flatMap((event) => event.messages).some((row) => row.answer)).toBe(false)
}, 20_000)

test('a reply the provider marks is marked while it is still being written; the word before the tool is not', async () => {
  const rows = (await runTurn(true)).flatMap((event) => event.messages).filter((row) => row.role === 'assistant')
  const reply = rows.filter((row) => row.content.startsWith('Written'))
  expect(reply.some((row) => row.status === 'streaming')).toBe(true)
  expect(reply.every((row) => row.answer === true)).toBe(true)
  expect(rows.filter((row) => row.content.startsWith('I will')).some((row) => row.answer)).toBe(false)
}, 20_000)
