import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getPackageDir, ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import type { AdminCodeNotice } from '../auth/admin.ts'
import { startOAuthServer, type OAuthServer } from '../fixtures/oauth-mcp-server.ts'
import type { McpServerDTO } from '../types.ts'

type Desk = ReturnType<typeof createApp>

const LOCAL = '127.0.0.1'
const preloadAgentDir = process.env.PI_CODING_AGENT_DIR

let desk: Desk
let dir: string
let workspace: string
let runtime: ModelRuntime
let adminCodes: AdminCodeNotice[]
let oauthServer: OAuthServer

beforeEach(async () => {
  adminCodes = []
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-desk-signin-')))
  process.env.PI_CODING_AGENT_DIR = join(dir, 'pi-agent')
  workspace = join(dir, 'workspace')
  mkdirSync(workspace)
  runtime = await ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: null, refreshOnCreate: false })
  oauthServer = await startOAuthServer()
  writeServer({ notes: { url: oauthServer.url } })
  desk = createApp({
    dataDir: join(dir, 'data'),
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir: join(dir, 'pi-agent'),
    onAdminCode(notice) {
      adminCodes.push(notice)
    },
  })
})

afterEach(async () => {
  await desk.close()
  await oauthServer.close()
  process.env.PI_CODING_AGENT_DIR = preloadAgentDir
  rmSync(dir, { recursive: true, force: true })
})

function writeServer(servers: Record<string, unknown>) {
  mkdirSync(join(dir, 'pi-agent'), { recursive: true })
  writeFileSync(join(dir, 'pi-agent', 'mcp.json'), JSON.stringify({ mcpServers: servers }))
}

async function pair(label = 'Test browser') {
  let response = await post('/auth/register', { email: 'owner@example.com', password: 'correct-horse-battery', label })
  if (response.status === 403) {
    response = await post('/auth/login', { email: 'owner@example.com', password: 'correct-horse-battery', label })
  }
  expect(response.ok).toBe(true)
  return cookieHeader(response)
}

async function projectId(cookie: string): Promise<string> {
  const { projects } = await getJson('/api/projects', cookie)
  return projects[0].id as string
}

async function post(path: string, body: unknown, cookie?: string, method = 'POST') {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (cookie) headers.set('cookie', cookie)
  return desk.app.request(path, { method, headers, body: JSON.stringify(body) }, from(LOCAL))
}

async function getJson(path: string, cookie: string) {
  const response = await desk.app.request(path, { headers: { cookie } }, from(LOCAL))
  expect(response.status).toBe(200)
  return (await response.json()) as any
}

async function waitForStatus(cookie: string, id: string, states: string[]) {
  const started = Date.now()
  for (;;) {
    const response = await desk.app.request(`/api/plugins/mcp/sign-in/${id}`, { headers: { cookie } }, from(LOCAL))
    const status = (await response.json()) as { state?: string; error?: string }
    if (status.state && states.includes(status.state)) return status
    if (Date.now() - started > 10_000) throw new Error(`sign-in stayed at ${JSON.stringify(status)}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

const from = (address: string) => ({ requestIP: () => ({ address }) })

function cookieHeader(response: Response) {
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
  const pair = raw.split(';')[0] ?? ''
  if (!pair.startsWith('agent_desk_session=')) throw new Error(`expected session cookie, got ${raw}`)
  return pair
}

test('a sign-in finishes with the pasted redirect URL and stores tokens in mcp-auth.json', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)

  const started = await post(`/api/plugins/mcp/notes/sign-in`, { projectId: id }, cookie)
  expect(started.status).toBe(200)
  const signIn = (await started.json()) as { id: string; authorizationUrl: string; redirectUrl: string }
  expect(signIn.authorizationUrl).toContain('/authorize?')
  expect(signIn.redirectUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)

  // The browser on another machine approves and lands on the loopback page it cannot load; the
  // address bar URL comes back here instead.
  const approved = await fetch(signIn.authorizationUrl, { redirect: 'manual' })
  const pasted = approved.headers.get('location')!
  const paste = await post(`/api/plugins/mcp/sign-in/${signIn.id}/paste`, { url: pasted }, cookie)
  expect(paste.status).toBe(200)
  expect(await waitForStatus(cookie, signIn.id, ['done'])).toEqual({ state: 'done' })

  const stored = JSON.parse(readFileSync(join(dir, 'pi-agent', 'mcp-auth.json'), 'utf8'))
  const entry = Object.values(stored)[0] as { tokens: { access_token: string } }
  expect(entry.tokens.access_token).toBe(oauthServer.accessTokens[0]!)

  // The list says it is signed in, and never carries the token.
  const { servers } = (await getJson(`/api/plugins/mcp?projectId=${id}`, cookie)) as { servers: McpServerDTO[] }
  const notes = servers.find((server) => server.name === 'notes')!
  expect(notes.oauth).toBe(true)
  expect(notes.signedIn).toBe(true)
  expect(JSON.stringify(notes)).not.toContain(oauthServer.accessTokens[0]!)
})

test('signing out deletes the tokens, and the list says so', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)
  const started = await post(`/api/plugins/mcp/notes/sign-in`, { projectId: id }, cookie)
  const signIn = (await started.json()) as { id: string; authorizationUrl: string }
  const approved = await fetch(signIn.authorizationUrl, { redirect: 'manual' })
  await post(`/api/plugins/mcp/sign-in/${signIn.id}/paste`, { url: approved.headers.get('location') }, cookie)
  await waitForStatus(cookie, signIn.id, ['done'])

  const out = await desk.app.request(
    `/api/plugins/mcp/notes/credentials?projectId=${id}`,
    { method: 'DELETE', headers: { cookie } },
    from(LOCAL),
  )
  expect(out.status).toBe(200)
  const after = (await out.json()) as { servers: McpServerDTO[] }
  expect(after.servers.find((server) => server.name === 'notes')!.signedIn).toBe(false)
  expect(JSON.parse(readFileSync(join(dir, 'pi-agent', 'mcp-auth.json'), 'utf8'))).toEqual({})
})

test('a sign-in can be cancelled, and a bad redirect URL is refused without failing it', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)
  const started = await post(`/api/plugins/mcp/notes/sign-in`, { projectId: id }, cookie)
  const signIn = (await started.json()) as { id: string; authorizationUrl: string }

  const wrong = await post(
    `/api/plugins/mcp/sign-in/${signIn.id}/paste`,
    { url: 'http://127.0.0.1:1/callback?code=x&state=y' },
    cookie,
  )
  expect(wrong.status).toBe(400)
  expect(((await wrong.json()) as { error: string }).error).toContain('redirect URI')
  expect(await waitForStatus(cookie, signIn.id, ['pending'])).toMatchObject({ state: 'pending' })

  await desk.app.request(
    `/api/plugins/mcp/sign-in/${signIn.id}`,
    { method: 'DELETE', headers: { cookie } },
    from(LOCAL),
  )
  const failed = await waitForStatus(cookie, signIn.id, ['failed'])
  expect(failed.error).toContain('cancelled')
})

test('asking again while a sign-in waits returns the same one, so a reloaded page finishes it', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)
  const first = (await (await post(`/api/plugins/mcp/notes/sign-in`, { projectId: id }, cookie)).json()) as {
    id: string
    authorizationUrl: string
    redirectUrl: string
  }
  const second = (await (await post(`/api/plugins/mcp/notes/sign-in`, { projectId: id }, cookie)).json()) as {
    id: string
    authorizationUrl: string
    redirectUrl: string
  }
  expect(second.id).toBe(first.id)
  expect(second.authorizationUrl).toBe(first.authorizationUrl)
  expect(second.redirectUrl).toBe(first.redirectUrl)

  // Only that one can finish, and it still does after the second request.
  const approved = await fetch(first.authorizationUrl, { redirect: 'manual' })
  const paste = await post(
    `/api/plugins/mcp/sign-in/${first.id}/paste`,
    { url: approved.headers.get('location') },
    cookie,
  )
  expect(paste.status).toBe(200)
  expect(await waitForStatus(cookie, first.id, ['done'])).toEqual({ state: 'done' })
})

test('a stdio server and a server with a fixed Authorization header cannot sign in here', async () => {
  writeServer({
    local: { command: process.execPath, args: ['-e', ''] },
    fixed: { url: oauthServer.url, headers: { authorization: 'Bearer ${TOKEN}' } },
  })
  const cookie = await pair()
  const id = await projectId(cookie)

  const local = await post(`/api/plugins/mcp/local/sign-in`, { projectId: id }, cookie)
  expect(local.status).toBe(400)
  expect(((await local.json()) as { error: string }).error).toContain('stdio')

  const fixed = await post(`/api/plugins/mcp/fixed/sign-in`, { projectId: id }, cookie)
  expect(fixed.status).toBe(400)
  expect(((await fixed.json()) as { error: string }).error).toContain('Authorization')

  // Both are listed, and neither offers the sign-in the page would show a button for.
  const { servers } = (await getJson(`/api/plugins/mcp?projectId=${id}`, cookie)) as { servers: McpServerDTO[] }
  expect(servers.find((server) => server.name === 'fixed')!.oauth).toBe(false)
  expect(servers.find((server) => server.name === 'local')!.oauth).toBe(false)
})

test('pi reads the tokens this page stored: a sign-in here is a sign-in for the command line', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)
  const started = await post(`/api/plugins/mcp/notes/sign-in`, { projectId: id }, cookie)
  const signIn = (await started.json()) as { id: string; authorizationUrl: string }
  const approved = await fetch(signIn.authorizationUrl, { redirect: 'manual' })
  await post(`/api/plugins/mcp/sign-in/${signIn.id}/paste`, { url: approved.headers.get('location') }, cookie)
  await waitForStatus(cookie, signIn.id, ['done'])

  // `pi mcp list` runs the CLI's own check against the same folder: it connects, which means the CLI
  // accepted the stored tokens. The desk's list and the CLI do not otherwise share memory.
  const cli = join(getPackageDir(), 'dist', 'bundle', 'cli.js')
  const proc = Bun.spawn([process.execPath, cli, 'mcp', 'list', '--json'], {
    env: { ...process.env, PI_CODING_AGENT_DIR: join(dir, 'pi-agent') },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const output = await new Response(proc.stdout).text()
  await proc.exited
  const report = JSON.parse(output.slice(output.indexOf('{'))) as {
    servers: { name: string; state: string; tools: string[] }[]
  }
  expect(report.servers.find((server) => server.name === 'notes')).toMatchObject({
    state: 'connected',
    tools: ['lookup'],
  })
})

test('starting a sign-in for a plain HTTP server from another device needs no admin code', async () => {
  const cookie = await pair('Phone')
  const id = await projectId(cookie)
  const response = await desk.app.request(
    '/api/plugins/mcp/notes/sign-in',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ projectId: id }),
    },
    from('192.168.1.23'),
  )
  expect(response.status).toBe(200)
  expect(adminCodes).toHaveLength(0)
  const signIn = (await response.json()) as { id: string; authorizationUrl: string }
  expect(signIn.authorizationUrl).toContain('/authorize')
  await desk.app.request(
    `/api/plugins/mcp/sign-in/${signIn.id}`,
    { method: 'DELETE', headers: { cookie } },
    from(LOCAL),
  )
})

test('signing out from another device needs no admin code', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)
  const started = await post(`/api/plugins/mcp/notes/sign-in`, { projectId: id }, cookie)
  const signIn = (await started.json()) as { id: string; authorizationUrl: string }
  const approved = await fetch(signIn.authorizationUrl, { redirect: 'manual' })
  await post(`/api/plugins/mcp/sign-in/${signIn.id}/paste`, { url: approved.headers.get('location') }, cookie)
  await waitForStatus(cookie, signIn.id, ['done'])

  const phone = await pair('Phone')
  const out = await desk.app.request(
    `/api/plugins/mcp/notes/credentials?projectId=${id}`,
    { method: 'DELETE', headers: { cookie: phone } },
    from('192.168.1.23'),
  )
  expect(out.status).toBe(200)
  expect(adminCodes).toHaveLength(0)
  const notes = ((await out.json()) as { servers: McpServerDTO[] }).servers.find((server) => server.name === 'notes')
  expect(notes?.signedIn).toBe(false)
})

test('starting a sign-in for an unknown server is a 400 with a readable reason', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)
  const response = await post(`/api/plugins/mcp/nope/sign-in`, { projectId: id }, cookie)
  expect(response.status).toBe(400)
  expect(((await response.json()) as { error: string }).error).toContain('not configured')
})
