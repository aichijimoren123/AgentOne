import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { ApprovalMode } from '../types.ts'

export const APPROVAL_MODES: readonly ApprovalMode[] = ['ask', 'auto', 'full']

const RANK: Record<ApprovalMode, number> = {
  ask: 0,
  auto: 1,
  full: 2,
}

export function isApprovalMode(value: unknown): value is ApprovalMode {
  return value === 'ask' || value === 'auto' || value === 'full'
}

export function approvalRank(mode: ApprovalMode): number {
  return RANK[mode]
}

const TASK_TOOLS = new Set(['start_background_task'])
/** pi's built-in tools that only read. */
const READ_ONLY_TOOLS = new Set(['read', 'grep', 'find', 'ls'])
/**
 * Tools that only run or declare other tools: `codemode` scripts and `tool_search`. They are not asked
 * about themselves; every call a script makes passes the gate on its own, with `parentToolCallId` set.
 */
const TOOL_RUNNERS = new Set(['codemode', 'tool_search'])
/** pi's MCP resource tools only list and read resources. */
const MCP_RESOURCE_TOOLS = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'])
/**
 * The desk's own tools that never ask (message-tools.ts, schedule-tools.ts). `create_schedule` only
 * asks when it schedules a command. A desk tool missing here asks, like any tool the desk does not know.
 */
const DESK_QUIET_TOOLS = new Set(['send_message', 'list_schedules', 'cancel_schedule'])

/** What a tool declares about itself. MCP servers send these with their tools. */
export type ToolHints = { readOnlyHint?: boolean }

/** A tool from an MCP server, named `mcp__<server>__<tool>` by pi. */
export function isMcpTool(toolName: string) {
  return toolName.startsWith('mcp__')
}

function schedulesCommand(toolName: string, input: unknown) {
  return (
    toolName === 'create_schedule' &&
    typeof (input as { command?: unknown } | null)?.command === 'string' &&
    (input as { command: string }).command.trim() !== ''
  )
}

/**
 * Calls that read and nothing else. An MCP server says which of its tools only read; the user chose
 * to connect it, so that is trusted. Extension tools are not: their hints are not checked.
 */
function onlyReads(toolName: string, hints: ToolHints | undefined) {
  if (READ_ONLY_TOOLS.has(toolName) || TOOL_RUNNERS.has(toolName) || MCP_RESOURCE_TOOLS.has(toolName)) return true
  return isMcpTool(toolName) && hints?.readOnlyHint === true
}

/**
 * Whether a background (`wake`) turn may run the tool. Nobody is there to approve, so only calls that
 * read, and messages to the user. Everything else is refused, including tools the desk does not know.
 */
export function allowedInWake(toolName: string, hints?: ToolHints): boolean {
  return toolName === 'send_message' || onlyReads(toolName, hints)
}

/**
 * Decides whether a tool call in a user-driven turn must pause for human approval. Tools the desk
 * does not know (MCP tools that may write, extension tools) ask unless the chat has full access.
 * Background (`wake`) turns never use this; see `allowedInWake`.
 */
export function shouldAskApproval(
  mode: ApprovalMode,
  workspacePath: string,
  toolName: string,
  input: unknown,
  hints?: ToolHints,
): boolean {
  const scheduledCommand = schedulesCommand(toolName, input)

  if (onlyReads(toolName, hints) || DESK_QUIET_TOOLS.has(toolName)) return false
  if (toolName === 'create_schedule' && !scheduledCommand) return false

  if (mode === 'full') return false
  if (mode === 'ask') return true

  // `auto` ("Approve for me"): scheduled unattended commands always ask.
  if (scheduledCommand) return true

  const cwd = expandWorkspace(workspacePath)

  if (toolName === 'edit' || toolName === 'write') {
    const rawPath = (input as { path?: unknown } | null)?.path
    if (typeof rawPath !== 'string' || !rawPath.trim()) return true
    return !isSafeWorkspaceEdit(cwd, rawPath)
  }

  if (toolName === 'bash' || TASK_TOOLS.has(toolName)) {
    const command = (input as { command?: unknown } | null)?.command
    if (typeof command !== 'string' || !command.trim()) return true
    return !isSafeAutoCommand(cwd, command)
  }

  // MCP and extension tools: the desk cannot tell whether a call is safe.
  return true
}

function expandWorkspace(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return path
}

/** Resolves a path through symlinks even when the target file/leaf directories do not exist yet. */
export function resolveCanonicalPath(baseDir: string, targetPath: string): string | null {
  try {
    const root = realpathSync(baseDir)
    const stripped = targetPath.trim().replace(/^@/, '')
    if (!stripped) return null
    const full = isAbsolute(stripped) ? resolve(stripped) : resolve(root, stripped)
    const missing: string[] = []
    let cursor = full
    while (!existsSync(cursor)) {
      const parent = dirname(cursor)
      if (parent === cursor) return null
      missing.unshift(basename(cursor))
      cursor = parent
    }
    const realExisting = realpathSync(cursor)
    return missing.length > 0 ? join(realExisting, ...missing) : realExisting
  } catch {
    return null
  }
}

export function isInsideWorkspace(workspaceDir: string, targetPath: string): { inside: boolean; relPath: string } {
  try {
    const root = realpathSync(workspaceDir)
    const resolved = resolveCanonicalPath(root, targetPath)
    if (!resolved) return { inside: false, relPath: '' }
    const rel = relative(root, resolved)
    if (rel === '') return { inside: true, relPath: '' }
    if (rel.startsWith('..') || isAbsolute(rel)) return { inside: false, relPath: rel }
    return { inside: true, relPath: rel }
  } catch {
    return { inside: false, relPath: '' }
  }
}

const SAFE_ENV_EXAMPLES = new Set(['.env.example', '.env.sample', '.env.template', '.env.test.example'])

/** Paths inside the workspace that still warrant explicit confirmation before writing. */
export function isProtectedWorkspacePath(relPath: string): boolean {
  if (!relPath) return true
  const segments = relPath.split(sep).filter(Boolean)
  if (segments.length === 0) return true

  for (const seg of segments) {
    const lower = seg.toLowerCase()
    if (lower === '.git' || lower === '.pi' || lower === '.ssh' || lower === '.aws' || lower === '.gnupg') {
      return true
    }
  }

  const leaf = segments.at(-1)!.toLowerCase()
  if ((leaf === '.env' || leaf.startsWith('.env.')) && !SAFE_ENV_EXAMPLES.has(leaf)) return true
  if (leaf === '.npmrc' || leaf === '.pypirc' || leaf === '.netrc') return true
  if (leaf.endsWith('.pem') || leaf.endsWith('.key') || leaf.endsWith('.p12') || leaf.endsWith('.pfx')) return true
  if (leaf.startsWith('id_rsa') || leaf.startsWith('id_ed25519') || leaf.startsWith('id_ecdsa')) return true

  return false
}

export function isSafeWorkspaceEdit(workspaceDir: string, targetPath: string): boolean {
  const { inside, relPath } = isInsideWorkspace(workspaceDir, targetPath)
  if (!inside || !relPath) return false
  return !isProtectedWorkspacePath(relPath)
}

const UNSAFE_SHELL_SYNTAX = [
  /`/, // backtick command substitution
  /\$\(/, // $(...) command substitution
  /\$\{/, // parameter expansion tricks
  /<\(/, // process substitution
  />\(/,
  /[\r\n]/, // multiline scripts
  /;/, // arbitrary semicolon chaining (&& and || are handled explicitly)
]

const DANGEROUS_TOKENS = [
  /\bsudo\b/i,
  /\bsu\b/i,
  /\bdoas\b/i,
  /\brm\b/i,
  /\brmdir\b/i,
  /\bunlink\b/i,
  /\bmv\b/i,
  /\bcp\b/i,
  /\bdd\b/i,
  /\btee\b/i,
  /\btruncate\b/i,
  /\bshred\b/i,
  /\bchmod\b/i,
  /\bchown\b/i,
  /\bchgrp\b/i,
  /\bln\b/i,
  /\bkill\b/i,
  /\bpkill\b/i,
  /\bkillall\b/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
  /\blaunchctl\b/i,
  /\bsystemctl\b/i,
  /\bcurl\b/i,
  /\bwget\b/i,
  /\bssh\b/i,
  /\bscp\b/i,
  /\bsftp\b/i,
  /\brsync\b/i,
  /\bnc\b/i,
  /\bncat\b/i,
  /\btelnet\b/i,
  /\bopen\b/i,
  /\bosascript\b/i,
  /\bpbcopy\b/i,
  /\bnpx\b/i,
  /\bbunx\b/i,
  /\bsed\s+(-[a-zA-Z]*i|--in-place)/i,
  /\bperl\s+-[a-zA-Z]*i/i,
  /\bfind\b.*\s-(delete|exec|execdir|ok)\b/i,
  /\bgit\s+(push|pull|fetch|clone|commit|add|rm|mv|merge|rebase|reset|checkout|switch|clean|stash|tag|worktree|cherry-pick|revert|am|apply|init|config)\b/i,
  /\bgit\s+branch\s+(-[dDmM]|--delete|--move)/i,
  /\b(npm|pnpm|yarn|bun)\s+(install|i|add|remove|rm|uninstall|update|upgrade|publish|link|unlink|dlx|exec|create|init)\b/i,
  /\b(pip|pip3|uv)\s+(install|uninstall|run|tool)\b/i,
  /\bbrew\s+/i,
]

const SAFE_SIMPLE_COMMANDS = [
  /^(ls|pwd|whoami|id|uname|date|cal|uptime|which|whereis|type)\b/,
  /^(cat|head|tail|wc|stat|file|du|df|tree|nl)\b/,
  /^(echo|printf)\b/,
  /^(rg|grep|egrep|fgrep|find|fd|jq|yq|sort|uniq|cut|tr|diff|comm|basename|dirname|realpath)\b/,
  /^sed\s+-n\b/,
  /^git\s+(status|diff|log|show|branch|rev-parse|ls-files|ls-tree|blame|shortlog|describe|remote)\b/,
  /^bun\s+test\b/,
  /^bun\s+run\s+(--filter\s+\S+\s+)?(test|typecheck|lint|check|build)\b/,
  /^bun\s+--version\b/,
  /^(npx\s+)?tsc(\s|$)/,
  /^eslint\b/,
  /^prettier\s+(--check|-c)\b/,
  /^vitest\s+run\b/,
  /^jest\b/,
  /^cargo\s+(check|test|clippy)\b/,
  /^go\s+(test|vet|version)\b/,
  /^pytest\b/,
  /^(node|python|python3|rustc|cargo)\s+(--version|-V)\b/,
]

/** Checks for output redirections (`>`, `>>`) or background `&` after stripping harmless `2>&1` / `>&2`. */
function hasRedirectionOrBackground(command: string): boolean {
  // Strip quoted segments so `grep "a > b"` is not mistaken for shell redirection, while still forbidding quotes containing `$` or backticks above.
  const unquoted = stripQuotes(command)
  if (unquoted === null) return true // Unbalanced quotes: ask the user.
  const cleaned = unquoted.replace(/\b[12]?>&[12]\b/g, ' ')
  if (/[<>]/.test(cleaned)) return true
  // Single `&` not part of `&&`:
  const withoutAnd = cleaned.replace(/&&/g, '  ')
  if (/&/.test(withoutAnd)) return true
  return false
}

function stripQuotes(input: string): string | null {
  let out = ''
  let quote: "'" | '"' | null = null
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!
    if (ch === '\\' && quote !== "'") {
      i += 1
      out += ' '
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      else out += ' '
    } else if (ch === "'" || ch === '"') {
      quote = ch
    } else {
      out += ch
    }
  }
  return quote === null ? out : null
}

/** Splits top-level `&&`, `||`, and `|` while respecting quotes. */
function splitCompoundCommand(command: string): string[] | null {
  const parts: string[] = []
  let current = ''
  let quote: "'" | '"' | null = null
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    if (ch === '\\' && quote !== "'") {
      current += ch + (command[i + 1] ?? '')
      i += 1
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      current += ch
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      current += ch
      continue
    }
    if (ch === '(' || ch === ')') return null // Subshells require manual approval.
    if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
      if (!current.trim()) return null
      parts.push(current.trim())
      current = ''
      i += 1
      continue
    }
    if (ch === '|') {
      if (!current.trim()) return null
      parts.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (quote !== null || !current.trim()) return null
  parts.push(current.trim())
  return parts
}

function tokenizeSimple(segment: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: "'" | '"' | null = null
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!
    if (ch === '\\' && quote !== "'") {
      current += segment[i + 1] ?? ''
      i += 1
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current) tokens.push(current)
  return tokens
}

/** Rejects path arguments that escape the workspace (e.g. `cat ~/.ssh/id_rsa` or `ls ../../etc`). */
function argsStayInWorkspace(workspaceDir: string, tokens: string[]): boolean {
  let effectiveCwd = workspaceDir
  try {
    effectiveCwd = realpathSync(workspaceDir)
  } catch {
    return false
  }

  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i]!
    if (!token || token === '--') continue
    if (token.startsWith('-')) {
      // Check `-C /outside` or `--prefix=/outside`
      const eq = token.indexOf('=')
      if (eq > 0) {
        const val = token.slice(eq + 1)
        if (looksLikePath(val) && !pathAllowedToRead(effectiveCwd, val)) return false
      }
      continue
    }
    if (looksLikePath(token) && !pathAllowedToRead(effectiveCwd, token)) return false
  }
  return true
}

function looksLikePath(token: string): boolean {
  return (
    token.startsWith('/') || token.startsWith('~') || token === '..' || token.startsWith('../') || token.includes('/..')
  )
}

function pathAllowedToRead(workspaceRoot: string, rawToken: string): boolean {
  if (rawToken === '/dev/null') return true
  const expanded =
    rawToken === '~' ? homedir() : rawToken.startsWith('~/') ? join(homedir(), rawToken.slice(2)) : rawToken
  const { inside, relPath } = isInsideWorkspace(workspaceRoot, expanded)
  if (!inside) return false
  if (!relPath) return true // Workspace root itself (e.g. `cd /path/to/workspace`)
  // Reading `.env` via `cat .env` in auto mode should also ask if protected secret:
  const leaf = relPath.split(sep).at(-1)?.toLowerCase() ?? ''
  if ((leaf === '.env' || leaf.startsWith('.env.')) && !SAFE_ENV_EXAMPLES.has(leaf)) return false
  return true
}

export function isSafeAutoCommand(workspaceDir: string, command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed || trimmed.length > 2_000) return false
  if (!existsSync(workspaceDir)) return false

  if (UNSAFE_SHELL_SYNTAX.some((pattern) => pattern.test(trimmed))) return false
  if (hasRedirectionOrBackground(trimmed)) return false
  if (DANGEROUS_TOKENS.some((pattern) => pattern.test(trimmed))) return false

  const segments = splitCompoundCommand(trimmed)
  if (!segments || segments.length === 0) return false

  let currentDir = workspaceDir
  for (const rawSeg of segments) {
    // Strip harmless `2>&1` suffix before matching command prefixes.
    const seg = rawSeg.replace(/\s*\b[12]?>&[12]\b\s*/g, ' ').trim()
    if (!seg) return false
    const tokens = tokenizeSimple(seg)
    if (tokens.length === 0) return false

    // Allow `cd <inside-workspace>` before subsequent segments.
    if (tokens[0] === 'cd') {
      if (tokens.length !== 2) return false
      const target = tokens[1]!
      const expanded = target === '~' ? homedir() : target.startsWith('~/') ? join(homedir(), target.slice(2)) : target
      const check = isInsideWorkspace(workspaceDir, isAbsolute(expanded) ? expanded : join(currentDir, expanded))
      if (!check.inside) return false
      const nextDir = resolveCanonicalPath(workspaceDir, isAbsolute(expanded) ? expanded : join(currentDir, expanded))
      if (!nextDir) return false
      currentDir = nextDir
      continue
    }

    if (!SAFE_SIMPLE_COMMANDS.some((pattern) => pattern.test(seg))) return false
    if (!argsStayInWorkspace(currentDir, tokens)) return false
  }

  return true
}
