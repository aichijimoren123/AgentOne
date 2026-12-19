import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadPlugin } from './load.ts'
import { computeApprovalHash, createPluginRegistry } from './registry.ts'
import { HOOKS_SCHEMA_1_1, MCP_SCHEMA_1_0, MCP_SCHEMA_1_1, PLUGIN_SCHEMA_1_0, PLUGIN_SCHEMA_1_1 } from './spec.ts'

let dir: string
let pluginRoot: string
let dataDir: string
let outside: string
let agentDir: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ap-load-')))
  pluginRoot = join(dir, 'my-plugin')
  dataDir = join(dir, 'data', 'my-plugin')
  outside = join(dir, 'outside')
  agentDir = join(dir, 'agent')
  mkdirSync(pluginRoot, { recursive: true })
  mkdirSync(outside, { recursive: true })
  mkdirSync(agentDir, { recursive: true })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function writeJson(path: string, data: unknown) {
  writeFileSync(path, JSON.stringify(data, null, 2))
}

function writeMinimalManifest(extra: Record<string, unknown> = {}) {
  writeJson(join(pluginRoot, 'plugin.json'), {
    $schema: PLUGIN_SCHEMA_1_1,
    name: 'my-plugin',
    ...extra,
  })
}

function writeExec(relPath: string, content = '#!/bin/sh\nexit 0\n') {
  const full = join(pluginRoot, relPath)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, content)
  chmodSync(full, 0o755)
  return full
}

// --- Manifest (§5) ---

test('§5.2-5.3 minimal and full valid plugin.json load cleanly', () => {
  writeMinimalManifest()
  const min = loadPlugin(pluginRoot, { dataDir })
  expect(min.ok).toBe(true)
  if (!min.ok) return
  expect(min.manifest.name).toBe('my-plugin')
  expect(min.diagnostics).toEqual([])

  writeMinimalManifest({
    name: 'acme.tools-1',
    displayName: 'Acme Tools',
    version: 'not-semver', // §5.4 forbids rejecting non-semver
    description: 'Useful tools',
    author: { name: 'Alex', email: 'not-an-email', url: 'not-a-url' },
    homepage: 'plain-text',
    repository: 'repo',
    license: 'custom',
    privacyPolicyUrl: 'privacy',
    termsOfServiceUrl: 'terms',
    keywords: ['a', 'b'],
    extensions: { 'com.example.client': { anything: [1, 2, 3] } },
  })
  const full = loadPlugin(pluginRoot, { dataDir })
  expect(full.ok).toBe(true)
  if (!full.ok) return
  expect(full.manifest.displayName).toBe('Acme Tools')
  expect(full.manifest.extensions?.['com.example.client']).toEqual({ anything: [1, 2, 3] })
})

test('§5.2-5.3 missing or bad $schema or invalid JSON rejects plugin', () => {
  expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(false)

  writeFileSync(join(pluginRoot, 'plugin.json'), '{bad json')
  expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(false)

  writeJson(join(pluginRoot, 'plugin.json'), { name: 'my-plugin' })
  expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(false)

  // A version this client does not recognize (1.0.0 and 1.1.0 load; see the 1.0.0 tests below).
  writeJson(join(pluginRoot, 'plugin.json'), {
    $schema: 'https://agent-plugins.org/schemas/2.0.0/plugin.schema.json',
    name: 'my-plugin',
  })
  expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(false)
})

// --- Agent Plugins 1.0.0, read as compatible with 1.1.0 (§5.2) ---

test('§5.2 a 1.0.0 plugin loads with its skills and its 1.0.0 mcp.json', () => {
  writeJson(join(pluginRoot, 'plugin.json'), {
    $schema: PLUGIN_SCHEMA_1_0,
    name: 'my-plugin',
    version: '1.0.4',
    description: 'Shaped like cloudflare/skills.',
    author: { name: 'Cloudflare' },
    repository: 'https://github.com/cloudflare/skills',
    license: 'Apache-2.0',
    keywords: ['cloudflare'],
  })
  mkdirSync(join(pluginRoot, 'skills', 'workers'), { recursive: true })
  writeFileSync(join(pluginRoot, 'skills', 'workers', 'SKILL.md'), '---\nname: workers\ndescription: Workers.\n---\n')
  writeJson(join(pluginRoot, 'mcp.json'), {
    $schema: MCP_SCHEMA_1_0,
    mcpServers: { cloudflare: { type: 'streamable-http', url: 'https://mcp.cloudflare.com/mcp' } },
  })
  const res = loadPlugin(pluginRoot, { dataDir })
  expect(res.ok).toBe(true)
  if (!res.ok) return
  expect(res.specVersion).toBe('1.0.0')
  expect(res.manifest.version).toBe('1.0.4')
  expect(res.skills.map((skill) => skill.name)).toEqual(['workers'])
  expect(res.mcpServers).toMatchObject([
    { name: 'cloudflare', type: 'streamable-http', url: 'https://mcp.cloudflare.com/mcp' },
  ])
  expect(res.diagnostics).toEqual([])
})

test('§7.2.2 a 1.0.0 plugin with a 1.1.0 mcp.json disables only MCP', () => {
  writeJson(join(pluginRoot, 'plugin.json'), { $schema: PLUGIN_SCHEMA_1_0, name: 'my-plugin' })
  mkdirSync(join(pluginRoot, 'skills', 'ok'), { recursive: true })
  writeFileSync(join(pluginRoot, 'skills', 'ok', 'SKILL.md'), '---\nname: ok\ndescription: Ok.\n---\n')
  writeJson(join(pluginRoot, 'mcp.json'), {
    $schema: MCP_SCHEMA_1_1,
    mcpServers: { s: { type: 'streamable-http', url: 'https://example.com/mcp' } },
  })
  const res = loadPlugin(pluginRoot, { dataDir })
  expect(res.ok).toBe(true)
  if (!res.ok) return
  expect(res.mcpServers).toEqual([])
  expect(res.skills).toHaveLength(1)
  expect(res.diagnostics.some((d) => d.scope === 'mcp' && d.level === 'error')).toBe(true)
})

test('§7.3.2 1.0.0 has no hooks: a hooks.json next to a 1.0.0 manifest is ignored and reported', () => {
  writeJson(join(pluginRoot, 'plugin.json'), { $schema: PLUGIN_SCHEMA_1_0, name: 'my-plugin' })
  writeExec('hooks/check')
  writeJson(join(pluginRoot, 'hooks.json'), {
    $schema: HOOKS_SCHEMA_1_1,
    hooks: { PreToolUse: [{ command: './hooks/check' }] },
  })
  const res = loadPlugin(pluginRoot, { dataDir })
  expect(res.ok).toBe(true)
  if (!res.ok) return
  expect(res.hooks).toEqual([])
  const hooks = res.diagnostics.filter((d) => d.scope === 'hooks')
  expect(hooks).toHaveLength(1)
  expect(hooks[0]!.message).toContain('1.0.0')
})

test('§5.5 enforces plugin name constraints', () => {
  for (const valid of ['a', 'my-plugin', 'acme.tools', 'lint3r']) {
    writeMinimalManifest({ name: valid })
    expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(true)
  }
  for (const invalid of [
    '',
    'My-Plugin',
    '-start',
    'end-',
    '.dot',
    'dot.',
    'has--double',
    'has..dots',
    'bad_underscore',
    'a'.repeat(65),
  ]) {
    writeMinimalManifest({ name: invalid })
    expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(false)
  }
})

test('§5.2 unknown top-level fields warn and load, while author/extensions violations are fatal', () => {
  writeMinimalManifest({ unexpected: 123 })
  const res = loadPlugin(pluginRoot, { dataDir })
  expect(res.ok).toBe(true)
  if (res.ok) {
    expect(res.diagnostics.some((d) => d.level === 'warning' && d.where === 'unexpected')).toBe(true)
  }

  writeMinimalManifest({ author: { name: 'A', extra: 'no' } })
  expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(false)

  writeMinimalManifest({ extensions: { 'com.example': 'not-an-object' } })
  expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(false)

  writeMinimalManifest({ keywords: ['ok', 42] })
  expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(false)
})

test('§4.1 rejects plugin.json symlink resolving outside plugin root', () => {
  writeJson(join(outside, 'plugin.json'), { $schema: PLUGIN_SCHEMA_1_1, name: 'my-plugin' })
  symlinkSync(join(outside, 'plugin.json'), join(pluginRoot, 'plugin.json'))
  expect(loadPlugin(pluginRoot, { dataDir }).ok).toBe(false)
})

test('§4.3.1 discovers lowercase icon candidates in assets/ and ignores invalid ones', () => {
  writeMinimalManifest()
  mkdirSync(join(pluginRoot, 'assets', 'icons'), { recursive: true })
  writeFileSync(join(pluginRoot, 'assets', 'Icon.png'), 'not-lowercase')
  writeFileSync(join(pluginRoot, 'assets', 'icon.png.backup'), 'backup')
  writeFileSync(join(pluginRoot, 'assets', 'icons', 'icon.png'), 'nested')
  expect((loadPlugin(pluginRoot, { dataDir }) as any).icon).toBeNull()

  writeFileSync(join(pluginRoot, 'assets', 'icon.svg'), '<svg/>')
  expect((loadPlugin(pluginRoot, { dataDir }) as any).icon).toBe(join(pluginRoot, 'assets', 'icon.svg'))

  rmSync(join(pluginRoot, 'assets', 'Icon.png'))
  writeFileSync(join(pluginRoot, 'assets', 'icon.png'), 'png')
  expect((loadPlugin(pluginRoot, { dataDir }) as any).icon).toBe(join(pluginRoot, 'assets', 'icon.png'))
})

// --- Skills (§7.1) ---

test('§7.1 discovers immediate skills, skips nested/escaping/invalid skills, and isolates wrong kind', () => {
  writeMinimalManifest()
  // Wrong filesystem kind: skills is a file
  writeFileSync(join(pluginRoot, 'skills'), 'not a dir')
  const fileSkills = loadPlugin(pluginRoot, { dataDir })
  expect(fileSkills.ok).toBe(true)
  if (fileSkills.ok) {
    expect(fileSkills.skills).toEqual([])
    expect(fileSkills.diagnostics.some((d) => d.level === 'error' && d.scope === 'skills')).toBe(true)
  }

  rmSync(join(pluginRoot, 'skills'))
  mkdirSync(join(pluginRoot, 'skills', 'good', 'references', 'nested'), { recursive: true })
  writeFileSync(
    join(pluginRoot, 'skills', 'good', 'SKILL.md'),
    '---\nname: good\ndescription: A good skill.\ndisable-model-invocation: true\n---\nbody\n',
  )
  // Nested SKILL.md must NOT be discovered
  writeFileSync(
    join(pluginRoot, 'skills', 'good', 'references', 'nested', 'SKILL.md'),
    '---\nname: nested\ndescription: Should not be discovered.\n---\n',
  )
  // Missing description -> skipped
  mkdirSync(join(pluginRoot, 'skills', 'incomplete'), { recursive: true })
  writeFileSync(join(pluginRoot, 'skills', 'incomplete', 'SKILL.md'), '---\nname: incomplete\n---\n')
  // Symlink escaping outside root -> skipped
  mkdirSync(join(pluginRoot, 'skills', 'escaped'), { recursive: true })
  writeFileSync(join(outside, 'SKILL.md'), '---\nname: escaped\ndescription: Outside.\n---\n')
  symlinkSync(join(outside, 'SKILL.md'), join(pluginRoot, 'skills', 'escaped', 'SKILL.md'))

  const res = loadPlugin(pluginRoot, { dataDir })
  expect(res.ok).toBe(true)
  if (!res.ok) return
  expect(res.skills.map((s) => s.name)).toEqual(['good'])
  expect(res.skills[0]!.manualOnly).toBe(true)
  expect(res.diagnostics.filter((d) => d.scope === 'skills').length).toBe(2)
})

// --- MCP (§7.2) ---

test('§7.2.2 mismatched mcp.json version disables only MCP component', () => {
  writeMinimalManifest()
  mkdirSync(join(pluginRoot, 'skills', 'ok'), { recursive: true })
  writeFileSync(join(pluginRoot, 'skills', 'ok', 'SKILL.md'), '---\nname: ok\ndescription: Ok.\n---\n')
  writeJson(join(pluginRoot, 'mcp.json'), {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
    mcpServers: { s: { type: 'streamable-http', url: 'https://example.com/mcp' } },
  })
  const res = loadPlugin(pluginRoot, { dataDir })
  expect(res.ok).toBe(true)
  if (!res.ok) return
  expect(res.mcpServers).toEqual([])
  expect(res.skills).toHaveLength(1)
  expect(res.diagnostics.some((d) => d.scope === 'mcp' && d.level === 'error')).toBe(true)
})

test('§7.2.1 validates stdio and HTTP server entries and isolates per-server failures', () => {
  writeMinimalManifest()
  const exec = writeExec('bin/srv')
  mkdirSync(join(pluginRoot, 'data'), { recursive: true })

  writeJson(join(pluginRoot, 'mcp.json'), {
    $schema: MCP_SCHEMA_1_1,
    mcpServers: {
      goodStdio: {
        type: 'stdio',
        command: './bin/srv',
        args: ['--root', '${PLUGIN_ROOT}/cfg', '--data', '${PLUGIN_DATA}/db'],
        env: { DATA: '${PLUGIN_DATA}' },
        cwd: '${PLUGIN_DATA}/sub',
      },
      goodHttp: {
        type: 'streamable-http',
        url: 'https://example.com/mcp',
        headers: { 'X-Tenant': 'acme' },
      },
      loopbackHttp: {
        type: 'streamable-http',
        url: 'http://127.0.0.1:8080/mcp',
      },
      legacySse: {
        type: 'sse',
        url: 'https://legacy.example.com/sse',
      },
      badRelCmd: { type: 'stdio', command: '../srv' },
      badBareDot: { type: 'stdio', command: 'bin/srv' },
      badCwd: { type: 'stdio', command: './bin/srv', cwd: 'data' },
      badReservedEnv: { type: 'stdio', command: './bin/srv', env: { PLUGIN_ROOT: '/x' } },
      badPiEnvExpand: { type: 'stdio', command: './bin/srv', env: { TOKEN: '${HOME}' } },
      badPiBang: { type: 'stdio', command: './bin/srv', env: { TOKEN: '!echo hi' } },
      badHttpNonLoopback: { type: 'streamable-http', url: 'http://example.com/mcp' },
      badHttpUserinfo: { type: 'streamable-http', url: 'https://user@example.com/mcp' },
      badHttpFragment: { type: 'streamable-http', url: 'https://example.com/mcp#frag' },
      badDupHeader: {
        type: 'streamable-http',
        url: 'https://example.com/mcp',
        headers: { 'X-Key': '1', 'x-key': '2' },
      },
      badUnknownField: {
        type: 'streamable-http',
        url: 'https://example.com/mcp',
        args: ['nope'],
      },
    },
  })

  const res = loadPlugin(pluginRoot, { dataDir })
  expect(res.ok).toBe(true)
  if (!res.ok) return
  expect(res.mcpServers.map((s) => s.name)).toEqual(['goodStdio', 'goodHttp', 'loopbackHttp'])

  const stdio = res.mcpServers[0]!
  expect(stdio.type).toBe('stdio')
  if (stdio.type === 'stdio') {
    expect(stdio.command).toBe(exec)
    expect(stdio.args).toEqual(['--root', `${pluginRoot}/cfg`, '--data', `${dataDir}/db`])
    expect(stdio.env).toEqual({ DATA: dataDir })
    expect(stdio.cwd).toBe(join(dataDir, 'sub'))
  }
  expect(res.diagnostics.some((d) => d.where === 'mcpServers.legacySse' && d.level === 'warning')).toBe(true)
  expect(res.diagnostics.filter((d) => d.level === 'error' && d.scope === 'mcp')).toHaveLength(11)
})

// --- Hooks (§7.3) ---

test('§7.3.1-7.3.2 validates hooks.json, isolates bad events/handlers, and reads failClosed', () => {
  writeMinimalManifest()
  const h1 = writeExec('hooks/check')
  writeFileSync(join(pluginRoot, 'hooks', 'noexec'), '#!/bin/sh\n')

  writeJson(join(pluginRoot, 'hooks.json'), {
    $schema: HOOKS_SCHEMA_1_1,
    hooks: {
      PreToolUse: [
        {
          command: './hooks/check',
          args: ['--p', '${PLUGIN_ROOT}/p', '--d', '${PLUGIN_DATA}/d', '--keep', '${HOME}'],
          extensions: {
            'dev.agentdesk': { failClosed: true, extraKey: 1 },
            'com.other.client': { setting: 'ok' },
          },
        },
        {
          command: './hooks/noexec',
        },
        {
          command: './hooks/check',
          unknownField: true,
        },
      ],
      PostToolUse: [], // invalid: empty array
      UnknownEvent: [{ command: './hooks/check' }], // invalid: unknown event
    },
  })

  const res = loadPlugin(pluginRoot, { dataDir })
  expect(res.ok).toBe(true)
  if (!res.ok) return
  expect(res.hooks).toHaveLength(1)
  expect(res.hooks[0]).toMatchObject({
    event: 'PreToolUse',
    index: 0,
    command: h1,
    args: ['--p', `${pluginRoot}/p`, '--d', `${dataDir}/d`, '--keep', '${HOME}'],
    failClosed: true,
  })
  expect(res.diagnostics.some((d) => d.where === 'hooks.PostToolUse' && d.level === 'error')).toBe(true)
  expect(res.diagnostics.some((d) => d.where === 'hooks.UnknownEvent' && d.level === 'error')).toBe(true)
  expect(res.diagnostics.some((d) => d.where === 'hooks.PreToolUse[1]' && d.level === 'error')).toBe(true)
  expect(res.diagnostics.some((d) => d.where === 'hooks.PreToolUse[2]' && d.level === 'error')).toBe(true)
  expect(res.diagnostics.some((d) => d.level === 'warning' && d.message.includes('extraKey'))).toBe(true)
})

// --- Registry ---

test('registry roundtrips, filters disabledSkills, and detects approval hash changes', () => {
  writeMinimalManifest()
  mkdirSync(join(pluginRoot, 'skills', 's1'), { recursive: true })
  mkdirSync(join(pluginRoot, 'skills', 's2'), { recursive: true })
  writeFileSync(join(pluginRoot, 'skills', 's1', 'SKILL.md'), '---\nname: s1\ndescription: one\n---\n')
  writeFileSync(join(pluginRoot, 'skills', 's2', 'SKILL.md'), '---\nname: s2\ndescription: two\n---\n')
  writeExec('hooks/h')
  writeJson(join(pluginRoot, 'hooks.json'), {
    $schema: HOOKS_SCHEMA_1_1,
    hooks: { Stop: [{ command: './hooks/h' }] },
  })

  const loaded = loadPlugin(pluginRoot, { dataDir })
  expect(loaded.ok).toBe(true)
  if (!loaded.ok) return
  const hash1 = computeApprovalHash(loaded)

  const registry = createPluginRegistry({ agentDir, pluginsDir: dir })
  registry.upsert('my-plugin', {
    path: pluginRoot,
    enabled: true,
    approvedHash: hash1,
  })
  registry.setSkillEnabled('my-plugin', 's2', false)

  let enabled = registry.listEnabled()
  expect(enabled).toHaveLength(1)
  expect(enabled[0]!.plugin.skills.map((s) => s.name)).toEqual(['s1'])

  // Modifying skill does NOT change approval hash
  writeFileSync(join(pluginRoot, 'skills', 's1', 'SKILL.md'), '---\nname: s1\ndescription: updated\n---\n')
  expect(registry.listEnabled()).toHaveLength(1)

  // Modifying hook executable DOES change approval hash -> pendingApproval, excluded from listEnabled
  writeExec('hooks/h', '#!/bin/sh\necho changed\n')
  const installed = registry.listInstalled()
  expect(installed.records[0]!.pendingApproval).toBe(true)
  expect(registry.listEnabled()).toEqual([])

  // Bad JSON in agent-plugins.json reports registryError without crashing
  writeFileSync(registry.registryPath(), '{broken')
  const broken = registry.listInstalled()
  expect(broken.registryError).toBeTruthy()
  expect(broken.records).toEqual([])
})
