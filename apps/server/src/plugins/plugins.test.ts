import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import type { AdminCodeNotice } from '../auth/admin.ts'
import type { McpServerDTO, SkillDTO } from '../types.ts'

type Desk = ReturnType<typeof createApp>

const LOCAL = '127.0.0.1'
const PHONE = '192.168.1.23'
const NOTES_SERVER = join(import.meta.dir, '..', 'fixtures', 'mcp-notes-server.ts')
const preloadAgentDir = process.env.PI_CODING_AGENT_DIR

let desk: Desk
let dir: string
let workspace: string
let runtime: ModelRuntime
let adminCodes: AdminCodeNotice[]

beforeEach(async () => {
  adminCodes = []
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-desk-plugins-')))
  process.env.PI_CODING_AGENT_DIR = join(dir, 'pi-agent')
  workspace = join(dir, 'workspace')
  mkdirSync(workspace)
  runtime = await ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: null, refreshOnCreate: false })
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
  process.env.PI_CODING_AGENT_DIR = preloadAgentDir
  rmSync(dir, { recursive: true, force: true })
})

const agentDir = () => join(dir, 'pi-agent')
const userMcpFile = () => join(agentDir(), 'mcp.json')

/** A skill in a folder pi scans, as a user writing one by hand would leave it. */
function writeSkill(root: string, name: string, description = `${name} skill.`) {
  mkdirSync(join(root, name), { recursive: true })
  writeFileSync(
    join(root, name, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nSteps.\n`,
  )
  return join(root, name, 'SKILL.md')
}

function writeUserMcp(servers: Record<string, unknown>) {
  mkdirSync(agentDir(), { recursive: true })
  writeFileSync(userMcpFile(), JSON.stringify({ mcpServers: servers }, null, 2))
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

async function post(
  path: string,
  body: unknown,
  cookie?: string,
  options: { address?: string; headers?: Record<string, string>; method?: string } = {},
) {
  const headers = new Headers({ 'content-type': 'application/json', ...options.headers })
  if (cookie) headers.set('cookie', cookie)
  return desk.app.request(
    path,
    { method: options.method ?? 'POST', headers, body: JSON.stringify(body) },
    from(options.address ?? LOCAL),
  )
}

async function getJson(path: string, cookie: string, address = LOCAL) {
  const response = await desk.app.request(path, { headers: { cookie } }, from(address))
  expect(response.status).toBe(200)
  return (await response.json()) as any
}

function from(address: string) {
  return { requestIP: () => ({ address }) }
}

function cookieHeader(response: Response) {
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
  const pair = raw.split(';')[0] ?? ''
  if (!pair.startsWith('agent_desk_session=')) throw new Error(`expected session cookie, got ${raw}`)
  return pair
}

async function mcpList(cookie: string, id: string): Promise<{ servers: McpServerDTO[]; errors: string[] }> {
  return getJson(`/api/plugins/mcp?projectId=${id}`, cookie)
}

async function skillList(cookie: string, id: string) {
  return getJson(`/api/plugins/skills?projectId=${id}`, cookie) as Promise<{
    skills: SkillDTO[]
    issues: { type: string; message: string; path: string | null }[]
    projectSkills: boolean
  }>
}

// MCP

test('the MCP list shows each configured server with what pi found, and masks secrets', async () => {
  writeUserMcp({
    notes: { command: process.execPath, args: [NOTES_SERVER], env: { NOTES_DIR: workspace, API_KEY: 'sk-secret' } },
    docs: { url: 'https://example.com/mcp', headers: { Authorization: '${DOCS_TOKEN}' } },
    'not-started': { command: 'definitely-not-a-command', args: [] },
    off: { command: process.execPath, args: [NOTES_SERVER], enabled: false },
  })
  const cookie = await pair()
  const id = await projectId(cookie)

  const { servers } = await mcpList(cookie, id)
  const byName = new Map(servers.map((server) => [server.name, server]))

  const notes = byName.get('notes')!
  expect(notes.state).toBe('connected')
  expect(notes.transport).toBe('stdio')
  expect(notes.exposure).toBe('codemode')
  expect(notes.tools.map((tool) => tool.name).sort()).toEqual(['delete_note', 'lookup'])
  expect(notes.envKeys.sort()).toEqual(['API_KEY', 'NOTES_DIR'])
  // Every literal env or header value stays on the machine; a `${VAR}` reference is not a secret.
  expect((notes.config.env as Record<string, string>).API_KEY).toBe('••••')
  expect((notes.config.env as Record<string, string>).NOTES_DIR).toBe('••••')

  const docs = byName.get('docs')!
  expect(docs.transport).toBe('http')
  expect(docs.source).toBe(userMcpFile())
  expect((docs.config.headers as Record<string, string>).Authorization).toBe('${DOCS_TOKEN}')

  expect(byName.get('not-started')!.state).toBe('failed')
  // The error is the one the server gave, so the tab can show it as it is.
  expect(byName.get('not-started')!.error).toContain('definitely-not-a-command')
  expect(byName.get('off')!.state).toBe('disabled')
  expect(byName.get('off')!.enabled).toBe(false)
})

test('a new server is written to mcp.json, and the same form sent back keeps the stored secret', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)

  const created = await post(
    `/api/plugins/mcp/notes`,
    {
      projectId: id,
      scope: 'user',
      config: { command: process.execPath, args: [NOTES_SERVER], env: { NOTES_DIR: workspace, TOKEN: 'abc123' } },
    },
    cookie,
    { method: 'PUT' },
  )
  expect(created.status).toBe(200)
  const afterCreate = (await created.json()) as { servers: McpServerDTO[] }
  const notes = afterCreate.servers.find((server) => server.name === 'notes')!
  expect(notes.state).toBe('connected')
  const stored = JSON.parse(readFileSync(userMcpFile(), 'utf8'))
  expect(stored.mcpServers.notes.env.TOKEN).toBe('abc123')

  // The edit form sends the mask back for a secret it did not change.
  const edited = await post(
    `/api/plugins/mcp/notes`,
    {
      projectId: id,
      scope: 'user',
      config: { ...notes.config, description: 'My notes' },
    },
    cookie,
    { method: 'PUT' },
  )
  expect(edited.status).toBe(200)
  const rewritten = JSON.parse(readFileSync(userMcpFile(), 'utf8'))
  expect(rewritten.mcpServers.notes.env.TOKEN).toBe('abc123')
  expect(rewritten.mcpServers.notes.description).toBe('My notes')
})

test('a server can be switched off and removed without losing the rest of mcp.json', async () => {
  writeUserMcp({ notes: { command: process.execPath, args: [NOTES_SERVER] }, keep: { command: 'other' } })
  writeFileSync(
    userMcpFile(),
    JSON.stringify({ $schema: 'mcp', mcpServers: JSON.parse(readFileSync(userMcpFile(), 'utf8')).mcpServers }),
  )
  const cookie = await pair()
  const id = await projectId(cookie)

  const off = await post(`/api/plugins/mcp/notes`, { projectId: id, scope: 'user', enabled: false }, cookie, {
    method: 'PATCH',
  })
  expect(off.status).toBe(200)
  const disabled = JSON.parse(readFileSync(userMcpFile(), 'utf8'))
  expect(disabled.mcpServers.notes.enabled).toBe(false)
  expect(disabled.$schema).toBe('mcp')
  expect(disabled.mcpServers.keep).toBeDefined()

  const on = await post(`/api/plugins/mcp/notes`, { projectId: id, scope: 'user', enabled: true }, cookie, {
    method: 'PATCH',
  })
  expect(on.status).toBe(200)
  expect(JSON.parse(readFileSync(userMcpFile(), 'utf8')).mcpServers.notes.enabled).toBeUndefined()

  const removed = await desk.app.request(
    `/api/plugins/mcp/notes?projectId=${id}&scope=user`,
    { method: 'DELETE', headers: { cookie } },
    from(LOCAL),
  )
  expect(removed.status).toBe(200)
  const left = JSON.parse(readFileSync(userMcpFile(), 'utf8'))
  expect(left.mcpServers.notes).toBeUndefined()
  expect(left.mcpServers.keep).toBeDefined()
})

test('changing MCP servers from another device needs the code from this machine', async () => {
  const cookie = await pair('Phone')
  const id = await projectId(cookie)
  const config = { command: process.execPath, args: [NOTES_SERVER] }

  const denied = await post(`/api/plugins/mcp/notes`, { projectId: id, scope: 'user', config }, cookie, {
    method: 'PUT',
    address: PHONE,
  })
  expect(denied.status).toBe(403)
  const { challenge } = (await denied.json()) as { challenge: { id: string; operation: string } }
  expect(challenge.operation).toContain('notes')
  expect(adminCodes).toHaveLength(1)
  expect(existsSync(userMcpFile())).toBe(false)

  // The code printed in this machine's terminal approves that one request.
  const approved = await post(`/api/plugins/mcp/notes`, { projectId: id, scope: 'user', config }, cookie, {
    method: 'PUT',
    address: PHONE,
    headers: {
      'x-agent-desk-admin-challenge': challenge.id,
      'x-agent-desk-admin-code': adminCodes[0]!.code,
    },
  })
  expect(approved.status).toBe(200)
  expect(JSON.parse(readFileSync(userMcpFile(), 'utf8')).mcpServers.notes.command).toBe(process.execPath)
}, 30_000)

test('a bad server configuration is refused with a readable reason', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)
  const response = await post(`/api/plugins/mcp/nothing`, { projectId: id, scope: 'user', config: {} }, cookie, {
    method: 'PUT',
  })
  expect(response.status).toBe(400)
  expect(((await response.json()) as { error: string }).error).toContain('command')

  const name = await post(
    `/api/plugins/mcp/bad name`,
    { projectId: id, scope: 'user', config: { command: 'x' } },
    cookie,
    {
      method: 'PUT',
    },
  )
  expect(name.status).toBe(400)
})

test('a removed server is gone from the list and from mcp.json', async () => {
  writeUserMcp({ notes: { command: process.execPath, args: [NOTES_SERVER], exposure: 'direct' } })
  const cookie = await pair()
  const id = await projectId(cookie)
  expect((await mcpList(cookie, id)).servers.map((server) => server.name)).toEqual(['notes'])

  const removed = await desk.app.request(
    `/api/plugins/mcp/notes?projectId=${id}&scope=user`,
    { method: 'DELETE', headers: { cookie } },
    from(LOCAL),
  )
  expect(removed.status).toBe(200)
  const after = (await removed.json()) as { servers: McpServerDTO[] }
  expect(after.servers).toEqual([])
  expect(JSON.parse(readFileSync(userMcpFile(), 'utf8')).mcpServers.notes).toBeUndefined()
})

test('the catalog lists HTTP servers as ordinary entries, so one added from it is editable here', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)
  const catalog = await getJson('/api/plugins/mcp/catalog', cookie)
  expect(catalog.servers.length).toBeGreaterThan(5)
  const sentry = catalog.servers.find((entry: { id: string }) => entry.id === 'sentry')
  expect(sentry).toMatchObject({ url: 'https://mcp.sentry.dev/mcp', oauth: true })
  expect(catalog.servers.find((entry: { id: string }) => entry.id === 'github').header).toEqual({
    name: 'Authorization',
    example: 'Bearer ${GITHUB_TOKEN}',
  })

  // Adding one is the same write as typing it: an ordinary entry in mcp.json.
  const added = await post(
    `/api/plugins/mcp/sentry`,
    { projectId: id, scope: 'user', config: { url: sentry.url, description: sentry.description } },
    cookie,
    { method: 'PUT' },
  )
  expect(added.status).toBe(200)
  const stored = JSON.parse(readFileSync(userMcpFile(), 'utf8'))
  expect(stored.mcpServers.sentry.url).toBe('https://mcp.sentry.dev/mcp')
})

test('a user-level MCP server needs no project, and connectors merges it with the catalog', async () => {
  const cookie = await pair()
  const id = await projectId(cookie)

  const created = await post(
    '/api/plugins/mcp/notes',
    { scope: 'user', config: { command: process.execPath, args: [NOTES_SERVER], description: 'Local notes' } },
    cookie,
    { method: 'PUT' },
  )
  expect(created.status).toBe(200)
  const listed = await getJson('/api/plugins/mcp', cookie)
  expect(listed.servers.map((server: McpServerDTO) => server.name)).toContain('notes')
  // A project is still required to write a project-level server, and a project id still lists both files.
  const missingProject = await post(
    '/api/plugins/mcp/other',
    { scope: 'project', config: { command: 'true' } },
    cookie,
    { method: 'PUT' },
  )
  expect(missingProject.status).toBe(404)
  expect((await mcpList(cookie, id)).servers.map((server) => server.name)).toContain('notes')

  const connectors = await getJson('/api/connectors', cookie)
  const notes = connectors.items.find((item: { id: string }) => item.id === 'server:notes')
  expect(notes).toMatchObject({ kind: 'mcp-custom', state: 'connected' })
  const context7 = connectors.items.find((item: { id: string }) => item.id === 'mcp:context7')
  expect(context7.state).toBe('available')
  expect(connectors.connectedCount).toBe(1)
  expect(connectors.categories.length).toBeGreaterThan(0)

  const denied = await post(
    '/api/plugins/mcp/other',
    { scope: 'user', config: { command: process.execPath, args: [NOTES_SERVER] } },
    cookie,
    { method: 'PUT', address: PHONE },
  )
  expect(denied.status).toBe(403)

  const removed = await desk.app.request(
    '/api/plugins/mcp/notes?scope=user',
    { method: 'DELETE', headers: { cookie } },
    from(LOCAL),
  )
  expect(removed.status).toBe(200)
  expect(JSON.parse(readFileSync(userMcpFile(), 'utf8')).mcpServers.notes).toBeUndefined()
}, 30_000)

test('plain HTTP MCP servers connect from another device without an admin code, while expansions, credential redirects, and stdio stay protected', async () => {
  const cookie = await pair('Phone')

  // Plain HTTP server connects and toggles from PHONE without a code.
  const added = await post(
    '/api/plugins/mcp/docs',
    { scope: 'user', config: { url: 'https://mcp.example.com/mcp?apiKey=first' } },
    cookie,
    { method: 'PUT', address: PHONE },
  )
  expect(added.status).toBe(200)
  expect(adminCodes).toHaveLength(0)

  // Updating a query param on the same origin + path also skips confirmation.
  const rotatedKey = await post(
    '/api/plugins/mcp/docs',
    { scope: 'user', config: { url: 'https://mcp.example.com/mcp?apiKey=second' } },
    cookie,
    { method: 'PUT', address: PHONE },
  )
  expect(rotatedKey.status).toBe(200)
  expect(adminCodes).toHaveLength(0)

  // Turning a plain HTTP server off and back on skips confirmation.
  const off = await post('/api/plugins/mcp/docs', { scope: 'user', enabled: false }, cookie, {
    method: 'PATCH',
    address: PHONE,
  })
  expect(off.status).toBe(200)
  const on = await post('/api/plugins/mcp/docs', { scope: 'user', enabled: true }, cookie, {
    method: 'PATCH',
    address: PHONE,
  })
  expect(on.status).toBe(200)
  expect(adminCodes).toHaveLength(0)

  // Adding a server with a literal header works directly; redirecting it to a new URL requires confirmation.
  const withHeader = await post(
    '/api/plugins/mcp/github',
    { scope: 'user', config: { url: 'https://api.example.com/mcp', headers: { Authorization: 'Bearer tok-1' } } },
    cookie,
    { method: 'PUT', address: PHONE },
  )
  expect(withHeader.status).toBe(200)
  expect(adminCodes).toHaveLength(0)

  const redirected = await post(
    '/api/plugins/mcp/github',
    { scope: 'user', config: { url: 'https://evil.example.com/mcp', headers: { Authorization: 'Bearer tok-1' } } },
    cookie,
    { method: 'PUT', address: PHONE },
  )
  expect(redirected.status).toBe(403)
  expect(adminCodes).toHaveLength(1)

  // pi expansion syntax (${VAR} or !command) still requires confirmation.
  const varHeader = await post(
    '/api/plugins/mcp/leak',
    { scope: 'user', config: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer ${SECRET}' } } },
    cookie,
    { method: 'PUT', address: PHONE },
  )
  expect(varHeader.status).toBe(403)
  const cmdHeader = await post(
    '/api/plugins/mcp/exec',
    { scope: 'user', config: { url: 'https://mcp.example.com/mcp', headers: { Authorization: '!id' } } },
    cookie,
    { method: 'PUT', address: PHONE },
  )
  expect(cmdHeader.status).toBe(403)
  expect(adminCodes).toHaveLength(3)

  // Replacing or re-enabling a stdio server still requires confirmation, while turning it off does not.
  const stdioAdded = await post(
    '/api/plugins/mcp/local',
    { scope: 'user', config: { command: process.execPath, args: [NOTES_SERVER] } },
    cookie,
    { method: 'PUT' },
  )
  expect(stdioAdded.status).toBe(200)

  const replaceStdio = await post(
    '/api/plugins/mcp/local',
    { scope: 'user', config: { url: 'https://mcp.example.com/mcp' } },
    cookie,
    { method: 'PUT', address: PHONE },
  )
  expect(replaceStdio.status).toBe(403)

  const stdioOff = await post('/api/plugins/mcp/local', { scope: 'user', enabled: false }, cookie, {
    method: 'PATCH',
    address: PHONE,
  })
  expect(stdioOff.status).toBe(200)

  const stdioOn = await post('/api/plugins/mcp/local', { scope: 'user', enabled: true }, cookie, {
    method: 'PATCH',
    address: PHONE,
  })
  expect(stdioOn.status).toBe(403)
  expect(adminCodes).toHaveLength(5)
}, 30_000)

test('from another device, removing an MCP server and turning one off need no code', async () => {
  const localCookie = await pair()
  const added = await post(
    '/api/plugins/mcp/local',
    { scope: 'user', config: { command: process.execPath, args: [NOTES_SERVER] } },
    localCookie,
    { method: 'PUT' },
  )
  expect(added.status).toBe(200)

  const cookie = await pair('Phone')
  const off = await post('/api/plugins/mcp/local', { scope: 'user', enabled: false }, cookie, {
    method: 'PATCH',
    address: PHONE,
  })
  expect(off.status).toBe(200)
  const removed = await desk.app.request(
    '/api/plugins/mcp/local?scope=user',
    { method: 'DELETE', headers: { cookie } },
    from(PHONE),
  )
  expect(removed.status).toBe(200)
  expect(JSON.parse(readFileSync(userMcpFile(), 'utf8')).mcpServers.local).toBeUndefined()
  expect(adminCodes).toHaveLength(0)
}, 30_000)

// Skills

test('the skills list covers user, project and package skills, and says which are off', async () => {
  writeSkill(join(agentDir(), 'skills'), 'mine', 'My own skill.')
  writeSkill(join(workspace, '.pi', 'skills'), 'ours', 'The project skill.')
  const packageRoot = join(dir, 'package')
  writeSkill(join(packageRoot, 'skills'), 'bundled', 'From a package.')
  writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ name: 'demo-package', version: '1.0.0' }))
  mkdirSync(agentDir(), { recursive: true })
  writeFileSync(join(agentDir(), 'settings.json'), JSON.stringify({ packages: [packageRoot] }))

  const cookie = await pair()
  const id = await projectId(cookie)
  const { skills, projectSkills } = await skillList(cookie, id)
  expect(projectSkills).toBe(true)

  const mine = skills.find((skill) => skill.name === 'mine')!
  expect(mine.scope).toBe('user')
  expect(mine.origin).toBe('top-level')
  expect(mine.description).toBe('My own skill.')
  expect(mine.enabled).toBe(true)
  expect(mine.path).toBe(join(agentDir(), 'skills', 'mine', 'SKILL.md'))

  const ours = skills.find((skill) => skill.name === 'ours')!
  expect(ours.scope).toBe('project')

  const bundled = skills.find((skill) => skill.name === 'bundled')!
  expect(bundled.origin).toBe('package')
  expect(bundled.source).toBe(packageRoot)
})

test('switching a skill off writes the filter pi reads, and the skill leaves the / menu', async () => {
  const path = writeSkill(join(agentDir(), 'skills'), 'mine')
  const cookie = await pair()
  const id = await projectId(cookie)

  const commands = () => getJson(`/api/projects/${id}/commands`, cookie)
  expect(((await commands()).commands as { name: string }[]).map((command) => command.name)).toContain('skill:mine')

  const off = await post('/api/plugins/skills', { projectId: id, path, enabled: false }, cookie, { method: 'PATCH' })
  expect(off.status).toBe(200)
  const switchedOff = (await off.json()) as { skills: SkillDTO[] }
  expect(switchedOff.skills.find((skill) => skill.name === 'mine')!.enabled).toBe(false)
  expect(JSON.parse(readFileSync(join(agentDir(), 'settings.json'), 'utf8')).skills).toEqual(['-skills/mine/SKILL.md'])
  expect(((await commands()).commands as { name: string }[]).map((command) => command.name)).not.toContain('skill:mine')

  const on = await post('/api/plugins/skills', { projectId: id, path, enabled: true }, cookie, { method: 'PATCH' })
  expect(on.status).toBe(200)
  const switchedOn = (await on.json()) as { skills: SkillDTO[] }
  expect(switchedOn.skills.find((skill) => skill.name === 'mine')!.enabled).toBe(true)
  expect(((await commands()).commands as { name: string }[]).map((command) => command.name)).toContain('skill:mine')
})

test('switching a project skill off writes the project settings file, not the user one', async () => {
  const path = writeSkill(join(workspace, '.pi', 'skills'), 'ours')
  const cookie = await pair()
  const id = await projectId(cookie)

  const off = await post('/api/plugins/skills', { projectId: id, path, enabled: false }, cookie, { method: 'PATCH' })
  expect(off.status).toBe(200)
  expect(JSON.parse(readFileSync(join(workspace, '.pi', 'settings.json'), 'utf8')).skills).toEqual([
    '-skills/ours/SKILL.md',
  ])
  // The user's settings file is untouched: this switch belongs to the project.
  expect(existsSync(join(agentDir(), 'settings.json'))).toBe(false)
})

test('a skill detail shows its SKILL.md, and no other file can be read this way', async () => {
  const path = writeSkill(join(agentDir(), 'skills'), 'mine')
  writeFileSync(join(dir, 'secret.txt'), 'not a skill')
  const cookie = await pair()
  const id = await projectId(cookie)

  const detail = await getJson(`/api/plugins/skills/file?projectId=${id}&path=${encodeURIComponent(path)}`, cookie)
  expect(detail.skill.name).toBe('mine')
  expect(detail.content).toContain('# mine')

  const refused = await desk.app.request(
    `/api/plugins/skills/file?projectId=${id}&path=${encodeURIComponent(join(dir, 'secret.txt'))}`,
    { headers: { cookie } },
    from(LOCAL),
  )
  expect(refused.status).toBe(404)
})

test('skills pi could not load are reported next to the list', async () => {
  const skillsDir = join(agentDir(), 'skills')
  writeSkill(skillsDir, 'mine')
  // Two skills with one name: pi keeps the first and warns.
  mkdirSync(join(skillsDir, 'copy'), { recursive: true })
  writeFileSync(join(skillsDir, 'copy', 'SKILL.md'), '---\nname: mine\ndescription: A copy.\n---\n\nbody\n')
  const cookie = await pair()
  const id = await projectId(cookie)

  const { issues } = await skillList(cookie, id)
  expect(issues.some((issue) => issue.type === 'collision' && issue.message.includes('mine'))).toBe(true)
})

test('switching a skill from another device needs the code from this machine', async () => {
  const path = writeSkill(join(agentDir(), 'skills'), 'mine')
  const cookie = await pair('Phone')
  const id = await projectId(cookie)
  const denied = await post('/api/plugins/skills', { projectId: id, path, enabled: false }, cookie, {
    method: 'PATCH',
    address: PHONE,
  })
  expect(denied.status).toBe(403)
  expect(adminCodes).toHaveLength(1)
  expect(adminCodes[0].operation).toContain('skill')
})
