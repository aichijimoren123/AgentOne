import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type FauxProviderHandle } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import type { MessageDTO } from '../types.ts'
import { videoToolsExtension } from './video-tools.ts'
import { prepareVideo, resolveVideoPath, type ConvertVideo } from './video-file.ts'

/**
 * `watch_video` (docs/plan/watch-video.md): the agent asks about a video file, a model that takes video answers.
 * The provider here is a local stand-in for an OpenAI-compatible gateway, reached the way pi reaches a real one.
 */

const MODEL = 'faux/faux-1'
const BYTES = 'not really a video'

let dir: string
let workspace: string
let faux: FauxProviderHandle
let desk: ReturnType<typeof createApp>
let gateway: ReturnType<typeof Bun.serve>
/** What the gateway's model list says, and what it answers a video with. */
let listed: { id: string; modalities?: { input: string[] } }[]
let answer: string
let asked: { model: string; messages: { role: string; content: any }[] }[]
let authorized: (string | null)[]

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-video-test-'))
  workspace = join(dir, 'workspace')
  mkdirSync(workspace)
  writeFileSync(join(workspace, 'demo.mp4'), BYTES)
  asked = []
  authorized = []
  answer = '0:12 the button is pressed.'
  listed = [
    { id: 'gemini-3-flash', modalities: { input: ['text', 'image', 'audio', 'video'] } },
    { id: 'gemini-4-hydrogen', modalities: { input: ['text', 'image', 'audio', 'video'] } },
    { id: 'silent-vl', modalities: { input: ['text', 'image', 'video'] } },
    { id: 'gemini-4-neon', modalities: { input: ['text', 'image'] } },
  ]
  gateway = Bun.serve({
    port: 0,
    async fetch(request) {
      authorized.push(request.headers.get('authorization'))
      if (new URL(request.url).pathname === '/v1/models') return Response.json({ data: listed })
      asked.push((await request.json()) as (typeof asked)[number])
      const chunk = (delta: object, finish: string | null) =>
        `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      return new Response(
        `${chunk({ role: 'assistant', content: answer }, null)}${chunk({}, 'stop')}data: [DONE]\n\n`,
        { headers: { 'content-type': 'text/event-stream' } },
      )
    },
  })
  const modelsPath = join(dir, 'models.json')
  const model = (id: string) => ({ id, name: id, input: ['text', 'image'], contextWindow: 100_000, maxTokens: 8_000 })
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        gate: {
          api: 'openai-completions',
          baseUrl: `http://127.0.0.1:${gateway.port}/v1`,
          apiKey: 'gate-key',
          models: ['gemini-3-flash', 'gemini-4-hydrogen', 'silent-vl', 'gemini-4-neon'].map(model),
        },
      },
    }),
  )
  const runtime = await ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath, refreshOnCreate: false })
  faux = fauxProvider({ tokensPerSecond: 100_000 })
  runtime.registerNativeProvider(faux.provider)
  desk = createApp({
    dataDir: join(dir, 'data'),
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir: join(dir, 'pi-agent'),
    extraModels: faux.models,
    onAdminCode() {},
  })
})

afterEach(async () => {
  await desk.close()
  await gateway.stop(true)
  rmSync(dir, { recursive: true, force: true })
})

/** The agent calls `watch_video`, then says something; `toolResult` is what it got back. */
async function ask(cookie: string, args: Record<string, string | number>) {
  let toolResult = ''
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('watch_video', args)], { stopReason: 'toolUse' }),
    (context) => {
      toolResult = JSON.stringify(context.messages.at(-1))
      return fauxAssistantMessage('Done.')
    },
  ])
  const { projects } = await send('/api/projects', 'GET', cookie)
  const created = await send('/api/sessions', 'POST', cookie, { projectId: projects[0].id })
  const id = created.session.id as string
  await send(`/api/sessions/${id}/messages`, 'POST', cookie, { content: 'What happens here?', model: MODEL })
  const pending = await waitForTool(id, cookie, 'pending')
  return {
    pending,
    async decide(decision: 'approve' | 'deny') {
      await send(`/api/tool-calls/${pending.id}/decision`, 'POST', cookie, { decision })
      const tool = await waitForTool(id, cookie, decision === 'deny' ? 'denied' : 'done', 'error')
      await waitFor(async () => (await send('/api/sessions', 'GET', cookie)).sessions[0].status === 'settled')
      return { tool, toolResult }
    },
  }
}

test('the agent asks about a video: it waits for approval, then the file goes to the model and its answer comes back', async () => {
  const cookie = await signIn()
  const { pending, decide } = await ask(cookie, { path: 'demo.mp4', question: 'When is the button pressed?' })
  // The card says who gets the video, and nothing has left yet.
  expect(pending.toolInput).toMatchObject({ path: 'demo.mp4', sentTo: 'gemini-4-hydrogen (gate)' })
  expect(asked).toEqual([])

  const { tool, toolResult } = await decide('approve')
  expect(tool).toMatchObject({ toolName: 'watch_video', toolStatus: 'done' })
  expect(tool.content).toContain('gemini-4-hydrogen watched demo.mp4.')
  expect(toolResult).toContain('0:12 the button is pressed.')

  expect(asked).toHaveLength(1)
  expect(asked[0]!.model).toBe('gemini-4-hydrogen')
  const content = asked[0]!.messages.at(-1)!.content
  expect(content[0].image_url.url).toBe(`data:video/mp4;base64,${Buffer.from(BYTES).toString('base64')}`)
  expect(content[1].text).toContain('When is the button pressed?')
  expect(new Set(authorized)).toEqual(new Set(['Bearer gate-key']))
})

test('denied, the video never leaves', async () => {
  const { decide } = await ask(await signIn(), { path: 'demo.mp4', question: 'What is this?' })
  await decide('deny')
  expect(asked).toEqual([])
})

test('a video the provider dropped is an error, not an answer', async () => {
  answer = 'NO_VIDEO_RECEIVED'
  const { decide } = await ask(await signIn(), { path: 'demo.mp4', question: 'What is this?' })
  const { tool } = await decide('approve')
  expect(tool.toolStatus).toBe('error')
  expect(tool.content).toContain('The video did not reach gemini-4-hydrogen')
})

test('a missing file and a range that ends before it starts are refused before anything is sent', async () => {
  const cookie = await signIn()
  const missing = await (await ask(cookie, { path: 'gone.mp4', question: 'x' })).decide('approve')
  expect(missing.tool.content).toContain('There is no file at')
  const range = await (await ask(cookie, { path: 'demo.mp4', question: 'x', start: 9, end: 3 })).decide('approve')
  expect(range.tool.content).toContain('end must be after start')
  expect(asked).toEqual([])
})

test('Settings lists the models that say they take video, best first, and keeps a pick', async () => {
  const cookie = await signIn()
  const first = await send('/api/models/video', 'GET', cookie)
  // Hears sound, then the newer Gemini. Neon does not say it takes video here, so it is not offered.
  expect(first.models.map((model: { id: string }) => model.id)).toEqual([
    'gate/gemini-4-hydrogen',
    'gate/gemini-3-flash',
    'gate/silent-vl',
  ])
  expect(first).toMatchObject({ chosen: null, active: 'gate/gemini-4-hydrogen' })

  const picked = await send('/api/models/video', 'PUT', cookie, { id: 'gate/silent-vl' })
  expect(picked).toMatchObject({ chosen: 'gate/silent-vl', active: 'gate/silent-vl' })
  expect((await send('/api/models/video', 'PUT', cookie, { id: 'gate/gemini-4-neon' })).error).toContain(
    'does not take video',
  )
  await (await ask(cookie, { path: 'demo.mp4', question: 'x' })).decide('approve')
  expect(asked[0]!.model).toBe('silent-vl')

  expect(await send('/api/models/video', 'PUT', cookie, { id: null })).toMatchObject({ chosen: null })
})

test('with no model that takes video, the tool says what to set up', async () => {
  listed = []
  const cookie = await signIn()
  expect(await send('/api/models/video', 'GET', cookie)).toEqual({ models: [], chosen: null, active: null })
  const { pending, decide } = await ask(cookie, { path: 'demo.mp4', question: 'x' })
  expect(pending.toolInput).not.toHaveProperty('sentTo')
  expect((await decide('approve')).tool.content).toContain('No model here takes video')
})

test('a part is cut out where the machine can, and otherwise asked for on the whole file', async () => {
  const file = join(workspace, 'demo.mp4')
  const seen: unknown[] = []
  const convert: ConvertVideo = async ({ target, start, end }) => {
    seen.push({ start, end })
    writeFileSync(target, 'part')
  }
  const cut = await prepareVideo(file, { start: 10, end: 16 }, undefined, { convert })
  expect(seen).toEqual([{ start: 10, end: 16 }])
  expect(cut).toEqual({ data: Buffer.from('part').toString('base64'), mimeType: 'video/mp4', cut: true })

  const whole = { data: Buffer.from(BYTES).toString('base64'), mimeType: 'video/mp4', cut: false }
  expect(await prepareVideo(file, { start: 10 }, undefined, { convert: null })).toEqual(whole)
  const broken: ConvertVideo = () => Promise.reject(new Error('unreadable'))
  expect(await prepareVideo(file, { start: 10 }, undefined, { convert: broken })).toEqual(whole)
})

test('a big file is made smaller until it fits, or refused with what to do', async () => {
  const file = join(workspace, 'demo.mp4')
  const targets: string[] = []
  const convert: ConvertVideo = async ({ target, preset }) => {
    targets.push(target)
    writeFileSync(target, preset === 'Preset640x480' ? 'small' : 'still too big')
  }
  const sent = await prepareVideo(file, {}, undefined, { convert, maxBytes: 8 })
  expect(sent).toMatchObject({ data: Buffer.from('small').toString('base64'), cut: false })
  // The copies it made are gone.
  expect(targets).toHaveLength(2)
  for (const target of targets) expect(existsSync(target)).toBe(false)

  await expect(prepareVideo(file, {}, undefined, { convert: null, maxBytes: 8 })).rejects.toThrow('too big')
  writeFileSync(join(workspace, 'notes.txt'), 'x')
  await expect(prepareVideo(join(workspace, 'notes.txt'), {}, undefined)).rejects.toThrow('not a video')
})

test('the model is told when it got only a part, since the question may name times of the full video', async () => {
  let prompt = ''
  let tool: any
  const register = (convert: ConvertVideo | null) =>
    videoToolsExtension({
      videoModel: async () => ({ ...faux.models[0]!, name: 'Watcher' }),
      convert,
      modelRuntime: {
        completeSimple: async (_model: unknown, context: any) => {
          prompt = context.messages[0].content[1].text
          return fauxAssistantMessage('0:07 "What a rally."')
        },
      } as unknown as ModelRuntime,
    })({ registerTool: (item: unknown) => (tool = item) } as never)
  const watch = async () =>
    (
      await tool.execute(
        'call',
        { path: 'demo.mp4', question: 'What is said from second 20?', start: 20 },
        undefined,
        undefined,
        { cwd: workspace },
      )
    ).content[0].text as string

  register(async ({ target }) => writeFileSync(target, 'part'))
  expect(await watch()).toContain('add 0:20 for the time in the full video')
  expect(prompt).toContain('a part already cut from a longer one: from 0:20 to the end')
  expect(prompt).not.toContain('Look only at')

  register(null)
  expect(await watch()).toStartWith('Watcher watched demo.mp4, from 0:20 to the end.\n\n')
  expect(prompt).toContain('Look only at the part from 0:20 to the end.')
})

test('paths are read from the project, home, or as they are', () => {
  expect(resolveVideoPath('/work/app', 'a/b.mp4')).toBe('/work/app/a/b.mp4')
  expect(resolveVideoPath('/work/app', '~/b.mp4')).toBe(join(homedir(), 'b.mp4'))
  expect(resolveVideoPath('/work/app', '/tmp/b.mp4')).toBe('/tmp/b.mp4')
})

async function signIn() {
  const response = await desk.app.request('/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@example.com', password: 'correct-horse-battery', label: 'Test' }),
  })
  return (response.headers.get('set-cookie') ?? '').split(';')[0]!
}

async function send(path: string, method: string, cookie: string, body?: unknown): Promise<any> {
  const response = await desk.app.request(path, {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return response.json()
}

async function waitFor(check: () => Promise<boolean>) {
  const until = Date.now() + 5_000
  while (!(await check())) {
    if (Date.now() > until) throw new Error('Timed out.')
    await Bun.sleep(10)
  }
}

async function waitForTool(id: string, cookie: string, ...statuses: string[]): Promise<MessageDTO> {
  let found: MessageDTO | undefined
  await waitFor(async () => {
    const { messages } = await send(`/api/sessions/${id}/messages`, 'GET', cookie)
    found = (messages as MessageDTO[]).find(
      (message) => message.role === 'tool' && statuses.includes(message.toolStatus ?? ''),
    )
    return Boolean(found)
  })
  return found!
}
