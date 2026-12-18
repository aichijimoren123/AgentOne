import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { ToolInfo, ToolResultEvent } from '@earendil-works/pi-coding-agent'
import { isPlainObject } from './spec.ts'

export type PreToolProfile =
  | { name: 'shell'; input: { command: string } }
  | { name: 'file.read'; input: { path: string } }
  | { name: 'file.modify'; input: { operations: { kind: 'edit' | 'write'; path: string }[] } }
  | { name: 'mcp'; input: { name: string; arguments: Record<string, unknown> } }

export type PostToolProfile =
  | { name: 'shell'; input: { command: string }; result: { output: string; exit_code: number } }
  | {
      name: 'file.read'
      input: { path: string }
      result:
        | { content: ({ type: 'text'; text: string } | { type: 'binary'; media_type: string; data: string })[] }
        | { error: string }
    }
  | {
      name: 'file.modify'
      input: { operations: { kind: 'edit' | 'write'; path: string }[] }
      result: Record<string, never> | { error: string }
    }
  | { name: 'mcp'; input: { name: string; arguments: Record<string, unknown> }; result: Record<string, unknown> }

/** Resolves a tool path like pi's `resolveToCwd` / `resolveReadPath`: strips `@`, expands `~/`, resolves against `cwd`. */
export function resolveToolPath(rawPath: string, cwd: string, checkReadVariants = false): string {
  const unicodeFixed = rawPath.replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
  const stripped = unicodeFixed.startsWith('@') ? unicodeFixed.slice(1) : unicodeFixed
  let expanded = stripped
  if (stripped === '~') expanded = homedir()
  else if (stripped.startsWith('~/')) expanded = join(homedir(), stripped.slice(2))
  const base = isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded)
  if (!checkReadVariants || existsSync(base)) return base

  const amPm = base.replace(/ (AM|PM)\./gi, '\u202F$1.')
  if (amPm !== base && existsSync(amPm)) return amPm
  const nfd = base.normalize('NFD')
  if (nfd !== base && existsSync(nfd)) return nfd
  const curly = base.replace(/'/g, '\u2019')
  if (curly !== base && existsSync(curly)) return curly
  return base
}

export type McpNameCache = Map<string, { server: string; tool: string }>

/**
 * Learns raw `{ server, tool }` mappings from `tool_result.details` and optionally from known raw
 * tool lists when sanitization maps uniquely.
 */
export function recordMcpToolResult(cache: McpNameCache, piToolName: string, details: unknown): void {
  if (!isPlainObject(details)) return
  if (typeof details.server === 'string' && typeof details.tool === 'string' && details.tool) {
    cache.set(piToolName, { server: details.server, tool: details.tool })
  }
}

function isMcpNamespaceTool(toolName: string, tools: ToolInfo[]): boolean {
  if (!toolName.startsWith('mcp__')) return false
  const info = tools.find((t) => t.name === toolName)
  return Boolean(info?.namespace?.name.startsWith('mcp__'))
}

export function preProfile(
  toolName: string,
  input: unknown,
  cwd: string,
  tools: ToolInfo[],
  mcpCache: McpNameCache,
): PreToolProfile | undefined {
  if (!isPlainObject(input)) return undefined
  switch (toolName) {
    case 'bash': {
      if (typeof input.command !== 'string') return undefined
      return { name: 'shell', input: { command: input.command } }
    }
    case 'read': {
      if (typeof input.path !== 'string' || !input.path) return undefined
      return { name: 'file.read', input: { path: resolveToolPath(input.path, cwd, true) } }
    }
    case 'edit': {
      if (typeof input.path !== 'string' || !input.path) return undefined
      return { name: 'file.modify', input: { operations: [{ kind: 'edit', path: resolveToolPath(input.path, cwd) }] } }
    }
    case 'write': {
      if (typeof input.path !== 'string' || !input.path) return undefined
      return { name: 'file.modify', input: { operations: [{ kind: 'write', path: resolveToolPath(input.path, cwd) }] } }
    }
    default: {
      if (!isMcpNamespaceTool(toolName, tools)) return undefined
      const known = mcpCache.get(toolName)
      if (!known) return undefined
      return {
        name: 'mcp',
        input: { name: known.tool, arguments: { ...input } },
      }
    }
  }
}

function textFromContent(content: ToolResultEvent['content']): string {
  return content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
}

export function postProfile(
  event: ToolResultEvent,
  cwd: string,
  tools: ToolInfo[],
  mcpCache: McpNameCache,
  priorPre?: PreToolProfile,
): PostToolProfile | undefined {
  recordMcpToolResult(mcpCache, event.toolName, event.details)
  const pre = priorPre ?? preProfile(event.toolName, event.input, cwd, tools, mcpCache)
  if (!pre) return undefined

  switch (pre.name) {
    case 'shell': {
      const sc = isPlainObject(event.structuredContent) ? event.structuredContent : null
      if (!sc || typeof sc.exit_code !== 'number' || !Number.isInteger(sc.exit_code)) {
        return undefined
      }
      return {
        name: 'shell',
        input: pre.input,
        result: {
          output: textFromContent(event.content),
          exit_code: sc.exit_code,
        },
      }
    }
    case 'file.read': {
      if (event.isError) {
        return {
          name: 'file.read',
          input: pre.input,
          result: { error: textFromContent(event.content) || 'Read failed.' },
        }
      }
      const blocks: ({ type: 'text'; text: string } | { type: 'binary'; media_type: string; data: string })[] = []
      for (const block of event.content) {
        if (block.type === 'text') {
          blocks.push({ type: 'text', text: block.text })
        } else if (block.type === 'image') {
          blocks.push({ type: 'binary', media_type: block.mimeType, data: block.data })
        }
      }
      return { name: 'file.read', input: pre.input, result: { content: blocks } }
    }
    case 'file.modify': {
      if (event.isError) {
        return {
          name: 'file.modify',
          input: pre.input,
          result: { error: textFromContent(event.content) || 'File modification failed.' },
        }
      }
      return { name: 'file.modify', input: pre.input, result: {} }
    }
    case 'mcp': {
      if (!isPlainObject(event.structuredContent)) return undefined
      return {
        name: 'mcp',
        input: pre.input,
        result: event.structuredContent,
      }
    }
  }
}
