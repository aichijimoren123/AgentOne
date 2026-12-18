import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  dispatchHook,
  mergePostToolUse,
  mergePreToolUse,
  mergeSessionStart,
  mergeStop,
  mergeUserPromptSubmit,
  type HookHost,
} from './dispatch.ts'
import { agentPluginsExtension } from './extension.ts'
import type { LoadedPluginOk } from './load.ts'
import { postProfile, preProfile, type McpNameCache } from './profiles.ts'
import { runHook } from './run-hook.ts'
import { SPEC_VERSION } from './spec.ts'

let dir: string
let plugin: LoadedPluginOk

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ap-hooks-')))
  const root = join(dir, 'plug')
  const dataDir = join(dir, 'data', 'plug')
  mkdirSync(join(root, 'hooks'), { recursive: true })
  plugin = {
    ok: true,
    root,
    dataDir,
    specVersion: SPEC_VERSION,
    manifest: { name: 'plug' },
    icon: null,
    skills: [],
    mcpServers: [],
    hooks: [],
    diagnostics: [],
  }
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function makeScript(name: string, body: string) {
  const file = join(plugin.root, 'hooks', name)
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
  return file
}

test('runHook handles no-opinion, whitespace, {}, invalid JSON, non-zero exit, timeout, and output size', async () => {
  const emptyCmd = makeScript('empty', 'cat >/dev/null')
  const wsCmd = makeScript('ws', 'cat >/dev/null; printf "  \\n\\t "')
  const braceCmd = makeScript('brace', 'cat >/dev/null; printf "{}"')
  const twoObjCmd = makeScript('two', 'cat >/dev/null; printf "{}{}"')
  const exitCmd = makeScript('fail', 'cat >/dev/null; echo oops >&2; exit 2')
  const slowCmd = makeScript('slow', 'sleep 2')
  const bigCmd = makeScript('big', 'cat >/dev/null; dd if=/dev/zero bs=4096 count=300 2>/dev/null | tr "\\0" "a"')
  const echoEnvCmd = makeScript(
    'env',
    'stdin=$(cat); node -e "const i=JSON.parse(process.argv[1]); console.log(JSON.stringify({additional_context:[process.cwd(),process.env.PLUGIN_ROOT,process.env.PLUGIN_DATA,i.session_id].join(\\"|\\")}))" "$stdin"',
  )

  const baseInput = { hook_event_name: 'SessionStart' as const, session_id: 's1', cwd: '/work' }

  const rEmpty = await runHook(
    { event: 'SessionStart', index: 0, command: emptyCmd, args: [], failClosed: false },
    plugin,
    baseInput,
  )
  expect(rEmpty).toMatchObject({ status: 'ok', output: null })

  const rWs = await runHook(
    { event: 'SessionStart', index: 0, command: wsCmd, args: [], failClosed: false },
    plugin,
    baseInput,
  )
  expect(rWs).toMatchObject({ status: 'ok', output: null })

  const rBrace = await runHook(
    { event: 'SessionStart', index: 0, command: braceCmd, args: [], failClosed: false },
    plugin,
    baseInput,
  )
  expect(rBrace).toMatchObject({ status: 'failed', reason: 'output' })

  const rTwo = await runHook(
    { event: 'SessionStart', index: 0, command: twoObjCmd, args: [], failClosed: false },
    plugin,
    baseInput,
  )
  expect(rTwo).toMatchObject({ status: 'failed', reason: 'output' })

  const rExit = await runHook(
    { event: 'SessionStart', index: 0, command: exitCmd, args: [], failClosed: false },
    plugin,
    baseInput,
  )
  expect(rExit).toMatchObject({ status: 'failed', reason: 'exit' })
  if (rExit.status === 'failed') expect(rExit.stderr).toContain('oops')

  const rTimeout = await runHook(
    { event: 'SessionStart', index: 0, command: slowCmd, args: [], failClosed: false },
    plugin,
    baseInput,
    { timeoutMs: 80 },
  )
  expect(rTimeout).toMatchObject({ status: 'failed', reason: 'timeout' })

  const rBig = await runHook(
    { event: 'SessionStart', index: 0, command: bigCmd, args: [], failClosed: false },
    plugin,
    baseInput,
  )
  expect(rBig).toMatchObject({ status: 'failed', reason: 'too-large' })

  // Also check PLUGIN_ROOT, PLUGIN_DATA, cwd === plugin.root, and stdin JSON
  const checkCmd = makeScript(
    'check',
    `cat > "${dir}/stdin.json"\nprintf '{"additional_context":"%s|%s|%s"}' "$(pwd)" "$PLUGIN_ROOT" "$PLUGIN_DATA"`,
  )
  const rOk = await runHook(
    { event: 'SessionStart', index: 0, command: checkCmd, args: [], failClosed: false },
    plugin,
    baseInput,
  )
  expect(rOk).toMatchObject({
    status: 'ok',
    output: { additional_context: `${plugin.root}|${plugin.root}|${plugin.dataDir}` },
  })
  const received = await Bun.file(`${dir}/stdin.json`).json()
  expect(received).toEqual(baseInput)
  void echoEnvCmd
})

test('dispatchHook merges deny > allow, failClosed failures, and Stop continuations', async () => {
  const allowCmd = makeScript('allow', 'cat >/dev/null; printf \'{"decision":"allow"}\'')
  const denyCmd = makeScript('deny', 'cat >/dev/null; printf \'{"decision":"deny","reason":"blocked"}\'')
  const failCmd = makeScript('fail', 'exit 1')

  const plugin2: LoadedPluginOk = {
    ...plugin,
    manifest: { name: 'plug2' },
    hooks: [{ event: 'PreToolUse', index: 0, command: denyCmd, args: [], failClosed: false }],
  }
  plugin.hooks = [
    { event: 'PreToolUse', index: 0, command: allowCmd, args: [], failClosed: false },
    { event: 'PreToolUse', index: 1, command: failCmd, args: [], failClosed: true },
  ]

  const records: any[] = []
  const host: HookHost = {
    plugins: () => [plugin, plugin2],
    onRun: (r) => records.push(r),
  }
  const results = await dispatchHook(host, 'PreToolUse', {
    hook_event_name: 'PreToolUse',
    session_id: 's',
    cwd: '/w',
    tool_use_id: 't1',
    tool_name: 'bash',
    tool_input: { command: 'ls' },
  })
  expect(records).toHaveLength(3)
  const merged = mergePreToolUse(results)
  expect(merged.allowedBy).toEqual(['plug'])
  expect(merged.denials).toHaveLength(2)
  expect(merged.denials.some((d) => d.plugin === 'plug2' && d.reason === 'blocked')).toBe(true)
  expect(merged.denials.some((d) => d.plugin === 'plug' && d.reason.includes('did not complete'))).toBe(true)

  // UserPromptSubmit, SessionStart, PostToolUse, Stop mergers
  expect(
    mergeUserPromptSubmit([
      { plugin: 'a', handler: plugin.hooks[0]!, run: { status: 'ok', output: { additional_context: 'ctx' }, ms: 1 } },
      {
        plugin: 'b',
        handler: plugin.hooks[0]!,
        run: { status: 'ok', output: { decision: 'deny', reason: 'no' }, ms: 1 },
      },
    ]),
  ).toEqual({ decision: 'deny', denials: [{ plugin: 'b', reason: 'no' }] })

  expect(
    mergeSessionStart([
      { plugin: 'a', handler: plugin.hooks[0]!, run: { status: 'ok', output: { additional_context: 'hi' }, ms: 1 } },
    ]),
  ).toEqual({ contexts: [{ plugin: 'a', text: 'hi' }] })

  expect(
    mergePostToolUse([
      { plugin: 'a', handler: plugin.hooks[0]!, run: { status: 'ok', output: { additional_context: 'lint' }, ms: 1 } },
    ]),
  ).toEqual({ contexts: [{ plugin: 'a', text: 'lint' }] })

  expect(
    mergeStop([
      {
        plugin: 'a',
        handler: plugin.hooks[0]!,
        run: { status: 'ok', output: { decision: 'continue', reason: 'test' }, ms: 1 },
      },
    ]),
  ).toEqual({ continuations: [{ plugin: 'a', reason: 'test' }] })
})

test('profiles map bash/read/edit/write/mcp and omit unknown or incomplete results', () => {
  const cwd = dir
  const mcpTools: any[] = [
    { name: 'mcp__notes__lookup', namespace: { name: 'mcp__notes' } },
    { name: 'grep' },
    { name: 'codemode' },
  ]
  const cache: McpNameCache = new Map()

  expect(preProfile('bash', { command: 'bun test' }, cwd, mcpTools, cache)).toEqual({
    name: 'shell',
    input: { command: 'bun test' },
  })
  expect(preProfile('read', { path: 'src/a.ts' }, cwd, mcpTools, cache)).toEqual({
    name: 'file.read',
    input: { path: join(cwd, 'src/a.ts') },
  })
  expect(preProfile('edit', { path: '@src/a.ts' }, cwd, mcpTools, cache)).toEqual({
    name: 'file.modify',
    input: { operations: [{ kind: 'edit', path: join(cwd, 'src/a.ts') }] },
  })
  expect(preProfile('write', { path: 'new.ts' }, cwd, mcpTools, cache)).toEqual({
    name: 'file.modify',
    input: { operations: [{ kind: 'write', path: join(cwd, 'new.ts') }] },
  })
  expect(preProfile('grep', { pattern: 'x' }, cwd, mcpTools, cache)).toBeUndefined()
  expect(preProfile('codemode', { code: '1' }, cwd, mcpTools, cache)).toBeUndefined()

  // MCP before cache is populated -> omitted; after tool_result learns raw name -> populated
  expect(preProfile('mcp__notes__lookup', { id: '1' }, cwd, mcpTools, cache)).toBeUndefined()
  const mcpPost = postProfile(
    {
      type: 'tool_result',
      toolName: 'mcp__notes__lookup',
      toolCallId: 'c1',
      input: { id: '1' },
      content: [{ type: 'text', text: 'note 1' }],
      details: { server: 'notes', tool: 'lookup' },
      structuredContent: { content: [{ type: 'text', text: 'note 1' }] },
      isError: false,
    },
    cwd,
    mcpTools,
    cache,
  )
  expect(mcpPost).toEqual({
    name: 'mcp',
    input: { name: 'lookup', arguments: { id: '1' } },
    result: { content: [{ type: 'text', text: 'note 1' }] },
  })
  expect(preProfile('mcp__notes__lookup', { id: '2' }, cwd, mcpTools, cache)).toEqual({
    name: 'mcp',
    input: { name: 'lookup', arguments: { id: '2' } },
  })

  // bash without exit_code omits shell profile
  expect(
    postProfile(
      {
        type: 'tool_result',
        toolName: 'bash',
        toolCallId: 'b1',
        input: { command: 'ls' },
        content: [{ type: 'text', text: 'timed out' }],
        details: undefined,
        isError: true,
      },
      cwd,
      mcpTools,
      cache,
    ),
  ).toBeUndefined()

  expect(
    postProfile(
      {
        type: 'tool_result',
        toolName: 'bash',
        toolCallId: 'b2',
        input: { command: 'ls' },
        content: [{ type: 'text', text: 'a.ts' }],
        details: undefined,
        structuredContent: { output: 'a.ts', exit_code: 0 },
        isError: false,
      },
      cwd,
      mcpTools,
      cache,
    ),
  ).toEqual({
    name: 'shell',
    input: { command: 'ls' },
    result: { output: 'a.ts', exit_code: 0 },
  })
})

test('handlers for events no plugin hooks never touch pi or ctx, so a replaced session cannot make them throw', async () => {
  const stale = () => {
    throw new Error('This extension ctx is stale after session replacement or reload.')
  }
  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>()
  const pi = new Proxy(
    { on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => void handlers.set(event, handler) },
    { get: (target, key) => (key in target ? target[key as keyof typeof target] : stale) },
  )
  const ctx = new Proxy({}, { get: stale })
  // Only a PreToolUse hook: SessionStart, PostToolUse and Stop have nothing to run.
  const onlyPre: LoadedPluginOk = {
    ...plugin,
    hooks: [
      { event: 'PreToolUse', index: 0, command: makeScript('noop', 'cat >/dev/null'), args: [], failClosed: false },
    ],
  }
  const host: HookHost = { plugins: () => [onlyPre] }
  agentPluginsExtension({ sessionId: 's1', plugins: () => [onlyPre], hooks: host })(pi as never)

  expect(await handlers.get('before_agent_start')!({ messageType: 'user' }, ctx)).toBeUndefined()
  expect(
    await handlers.get('tool_result')!({ toolCallId: 't1', toolName: 'bash', input: {}, content: [] }, ctx),
  ).toBeUndefined()
  expect(await handlers.get('agent_before_settle')!({ outcome: 'completed', entries: [] }, ctx)).toBeUndefined()

  // With no hooks at all, tool calls are not looked at either.
  const none: HookHost = { plugins: () => [{ ...plugin, hooks: [] }] }
  handlers.clear()
  agentPluginsExtension({ sessionId: 's1', plugins: () => [], hooks: none })(pi as never)
  expect(await handlers.get('tool_call')!({ toolCallId: 't2', toolName: 'bash', input: {} }, ctx)).toBeUndefined()
})
