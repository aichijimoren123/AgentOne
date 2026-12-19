export const SPEC_VERSION = '1.1.0'

export const PLUGIN_SCHEMA_1_1 = 'https://agent-plugins.org/schemas/1.1.0/plugin.schema.json'
export const MCP_SCHEMA_1_1 = 'https://agent-plugins.org/schemas/1.1.0/mcp.schema.json'
export const HOOKS_SCHEMA_1_1 = 'https://agent-plugins.org/schemas/1.1.0/hooks.schema.json'

export const PLUGIN_SCHEMA_1_0 = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'
export const MCP_SCHEMA_1_0 = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json'

/**
 * The Agent Plugins versions this client loads. 1.1.0 only adds to 1.0.0: optional manifest fields
 * (`displayName`, `privacyPolicyUrl`, `termsOfServiceUrl`), per-server `extensions`, a wider `cwd`, and
 * the hooks component. Every valid 1.0.0 plugin is a valid 1.1.0 plugin, so both are read by the same
 * rules (spec §5.2: a client MAY map versions it explicitly recognizes as compatible to one implementation).
 */
export type SpecVersion = '1.0.0' | '1.1.0'

const SCHEMAS: Record<SpecVersion, { plugin: string; mcp: string; hooks: string | null }> = {
  '1.0.0': { plugin: PLUGIN_SCHEMA_1_0, mcp: MCP_SCHEMA_1_0, hooks: null },
  '1.1.0': { plugin: PLUGIN_SCHEMA_1_1, mcp: MCP_SCHEMA_1_1, hooks: HOOKS_SCHEMA_1_1 },
}

/** The version a `plugin.json` `$schema` declares, or null when this client does not load it. */
export function specVersionOfPluginSchema(schema: unknown): SpecVersion | null {
  for (const [version, schemas] of Object.entries(SCHEMAS)) {
    if (schemas.plugin === schema) return version as SpecVersion
  }
  return null
}

/** The `mcp.json` `$schema` a plugin of this version must declare. */
export function mcpSchemaFor(version: SpecVersion) {
  return SCHEMAS[version].mcp
}

/** The `hooks.json` `$schema` a plugin of this version must declare; null when that version has no hooks. */
export function hooksSchemaFor(version: SpecVersion) {
  return SCHEMAS[version].hooks
}

export const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'] as const
export type HookEvent = (typeof HOOK_EVENTS)[number]

export const TOOL_PROFILES = ['mcp', 'shell', 'file.read', 'file.modify', 'web.fetch', 'web.search'] as const
export type ToolProfileName = (typeof TOOL_PROFILES)[number]

export const DESK_EXTENSION_NAMESPACE = 'dev.agentdesk'

export const FAST_HOOK_TIMEOUT_MS = 10_000
export const SLOW_HOOK_TIMEOUT_MS = 30_000
export const MAX_HOOK_STDOUT_BYTES = 1024 * 1024
export const MAX_HOOK_STDERR_BYTES = 4096
export const MAX_GLOBAL_HOOK_CONCURRENCY = 8
export const MAX_PLUGIN_HOOK_CONCURRENCY = 2
export const MAX_STOP_CONTINUATIONS = 3

export type Diagnostic = {
  level: 'error' | 'warning'
  scope: 'plugin' | 'skills' | 'mcp' | 'hooks'
  where?: string
  message: string
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(obj).every((key) => allowed.includes(key))
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export type SessionStartHookOutput = { additional_context: string }
export type UserPromptSubmitHookOutput = { additional_context: string } | { decision: 'deny'; reason: string }
export type PreToolUseHookOutput = { decision: 'allow' } | { decision: 'deny'; reason: string }
export type PostToolUseHookOutput = { additional_context: string }
export type StopHookOutput = { decision: 'continue'; reason: string }

export type HookOutputByEvent = {
  SessionStart: SessionStartHookOutput
  UserPromptSubmit: UserPromptSubmitHookOutput
  PreToolUse: PreToolUseHookOutput
  PostToolUse: PostToolUseHookOutput
  Stop: StopHookOutput
}

export function validateHookOutput<E extends HookEvent>(
  event: E,
  value: unknown,
): { ok: true; data: HookOutputByEvent[E] } | { ok: false; error: string } {
  if (!isPlainObject(value)) {
    return { ok: false, error: `${event} output must be a JSON object.` }
  }
  switch (event) {
    case 'SessionStart':
    case 'PostToolUse': {
      if (!hasOnlyKeys(value, ['additional_context']) || !isNonEmptyString(value.additional_context)) {
        return { ok: false, error: `${event} output must be { additional_context: "<non-empty>" }.` }
      }
      return { ok: true, data: value as HookOutputByEvent[E] }
    }
    case 'UserPromptSubmit': {
      if (hasOnlyKeys(value, ['additional_context']) && isNonEmptyString(value.additional_context)) {
        return { ok: true, data: value as HookOutputByEvent[E] }
      }
      if (hasOnlyKeys(value, ['decision', 'reason']) && value.decision === 'deny' && isNonEmptyString(value.reason)) {
        return { ok: true, data: value as HookOutputByEvent[E] }
      }
      return {
        ok: false,
        error: 'UserPromptSubmit output must be { additional_context } or { decision: "deny", reason }.',
      }
    }
    case 'PreToolUse': {
      if (hasOnlyKeys(value, ['decision']) && value.decision === 'allow') {
        return { ok: true, data: value as HookOutputByEvent[E] }
      }
      if (hasOnlyKeys(value, ['decision', 'reason']) && value.decision === 'deny' && isNonEmptyString(value.reason)) {
        return { ok: true, data: value as HookOutputByEvent[E] }
      }
      return {
        ok: false,
        error: 'PreToolUse output must be { decision: "allow" } or { decision: "deny", reason }.',
      }
    }
    case 'Stop': {
      if (
        hasOnlyKeys(value, ['decision', 'reason']) &&
        value.decision === 'continue' &&
        isNonEmptyString(value.reason)
      ) {
        return { ok: true, data: value as HookOutputByEvent[E] }
      }
      return {
        ok: false,
        error: 'Stop output must be { decision: "continue", reason }.',
      }
    }
  }
}
