import { expect } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxProvider, type FauxProviderHandle } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp, type CreateAppOptions } from '../app.ts'
import type { MessageDTO, SessionDTO } from '../types.ts'

/**
 * A desk for route-level tests: its own data folder, a faux model, a signed-in owner, and request
 * helpers. New tests use this; the older files keep their own copies.
 */

export const FAUX_MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'

export type TestDesk = Awaited<ReturnType<typeof openTestDesk>>

export async function openTestDesk(options: { workspace?: string } & Partial<CreateAppOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-desk-test-'))
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  process.env.PI_CODING_AGENT_DIR = join(dir, 'pi-agent')
  const workspace = options.workspace ?? join(dir, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const runtime = await ModelRuntime.create({
    authPath: join(dir, 'auth.json'),
    modelsPath: null,
    refreshOnCreate: false,
  })
  const faux: FauxProviderHandle = fauxProvider({ tokensPerSecond: 100_000 })
  runtime.registerNativeProvider(faux.provider)
  const desk = createApp({
    dataDir: join(dir, 'data'),
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir: join(dir, 'pi-agent'),
    extraModels: faux.models,
    onAdminCode() {},
    ...options,
  })

  const from = () => ({ requestIP: () => ({ address: LOCAL }) })

  async function request(method: string, path: string, body?: unknown, cookie = '') {
    const headers = new Headers()
    if (cookie) headers.set('cookie', cookie)
    if (body !== undefined) headers.set('content-type', 'application/json')
    return desk.app.request(
      path,
      { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
      from(),
    )
  }

  async function pair() {
    const credentials = { email: 'owner@example.com', password: 'correct-horse-battery', label: 'Test browser' }
    let response = await request('POST', '/auth/register', credentials)
    if (response.status === 403) response = await request('POST', '/auth/login', credentials)
    expect(response.ok).toBe(true)
    const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
    return raw.split(';')[0] ?? ''
  }

  const cookie = await pair()
  const get = (path: string) => request('GET', path, undefined, cookie)
  const post = (path: string, body: unknown = {}) => request('POST', path, body, cookie)
  const put = (path: string, body: unknown = {}) => request('PUT', path, body, cookie)
  const del = (path: string) => request('DELETE', path, undefined, cookie)

  /** A JSON body, after checking the status. Typed loosely on purpose: tests read what they assert. */
  // oxlint-disable-next-line typescript/no-explicit-any
  async function json(response: Response | Promise<Response>, status = 200): Promise<any> {
    const resolved = await response
    const payload = (await resolved.json()) as unknown
    if (resolved.status !== status)
      throw new Error(`expected ${status}, got ${resolved.status}: ${JSON.stringify(payload)}`)
    return payload
  }

  async function project(): Promise<{ id: string; workspacePath: string }> {
    return (await json(get('/api/projects'))).projects[0]
  }

  async function addProject(name: string, workspacePath: string): Promise<{ id: string; workspacePath: string }> {
    return (await json(post('/api/projects', { name, workspacePath }), 201)).project
  }

  async function newSession(body: Record<string, unknown> = {}): Promise<SessionDTO> {
    const projectId = (body.projectId as string | undefined) ?? (await project()).id
    return (await json(post('/api/sessions', { approvalMode: 'full', ...body, projectId }), 201)).session
  }

  async function messages(sessionId: string): Promise<MessageDTO[]> {
    return (await json(get(`/api/sessions/${sessionId}/messages`))).messages
  }

  async function waitFor(predicate: () => Promise<boolean> | boolean, what: string, timeoutMs = 20_000) {
    const started = Date.now()
    for (;;) {
      if (await predicate()) return
      if (Date.now() - started > timeoutMs) throw new Error(what)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }

  async function settled(sessionId: string) {
    await waitFor(async () => {
      const { sessions } = await json(get('/api/sessions'))
      return (sessions as SessionDTO[]).some((item) => item.id === sessionId && item.status === 'settled')
    }, `chat ${sessionId} did not settle`)
  }

  return {
    desk,
    dir,
    workspace,
    faux,
    cookie,
    get,
    post,
    put,
    del,
    json,
    project,
    addProject,
    newSession,
    messages,
    waitFor,
    settled,
    async close() {
      await desk.close()
      process.env.PI_CODING_AGENT_DIR = previousAgentDir
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
