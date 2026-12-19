import { readFileSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { resolve } from 'node:path'
import type { McpServerConfig } from '@earendil-works/pi-coding-agent'
import { validateExtensionsObject } from './manifest.ts'
import { expandPlaceholders, inspectRootEntry, isWithinRoot, resolveCommand, resolveWithNonexistent } from './paths.ts'
import { isPlainObject, mcpSchemaFor, SPEC_VERSION, type Diagnostic, type SpecVersion } from './spec.ts'

export type PluginMcpServer =
  | {
      name: string
      type: 'stdio'
      command: string
      args: string[]
      env: Record<string, string>
      cwd: string
      extensions?: Record<string, Record<string, unknown>>
    }
  | {
      name: string
      type: 'streamable-http'
      url: string
      headers: Record<string, string>
      extensions?: Record<string, Record<string, unknown>>
    }

const TOP_KEYS = new Set(['$schema', 'mcpServers'])
const STDIO_KEYS = new Set(['type', 'command', 'args', 'env', 'cwd', 'extensions'])
const HTTP_KEYS = new Set(['type', 'url', 'headers', 'extensions'])
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

function hasOnly(obj: Record<string, unknown>, allowed: Set<string>): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return key
  }
  return null
}

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  if (lower === 'localhost') return true
  if (lower === '[::1]' || lower === '::1') return true
  if (isIPv4(lower) && lower.startsWith('127.')) return true
  return false
}

function hasPiExpansionHazard(value: string): boolean {
  return value.includes('${') || value.startsWith('!')
}

export function loadMcpServers(
  realRoot: string,
  realDataDir: string,
  specVersion: SpecVersion = SPEC_VERSION,
): { servers: PluginMcpServer[]; diagnostics: Diagnostic[] } {
  const expectedSchema = mcpSchemaFor(specVersion)
  const diagnostics: Diagnostic[] = []
  const entry = inspectRootEntry(realRoot, 'mcp.json', 'file')
  if (entry.kind === 'missing') return { servers: [], diagnostics }
  if (entry.kind === 'invalid') {
    diagnostics.push({ level: 'error', scope: 'mcp', where: 'mcp.json', message: entry.reason })
    return { servers: [], diagnostics }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(entry.path, 'utf8'))
  } catch (error) {
    diagnostics.push({
      level: 'error',
      scope: 'mcp',
      where: 'mcp.json',
      message: `mcp.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    })
    return { servers: [], diagnostics }
  }

  if (!isPlainObject(parsed)) {
    diagnostics.push({ level: 'error', scope: 'mcp', where: 'mcp.json', message: 'mcp.json must be a JSON object.' })
    return { servers: [], diagnostics }
  }

  const badTop = hasOnly(parsed, TOP_KEYS)
  if (badTop) {
    diagnostics.push({
      level: 'error',
      scope: 'mcp',
      where: badTop,
      message: `Unknown top-level field "${badTop}" in mcp.json.`,
    })
    return { servers: [], diagnostics }
  }

  if (parsed.$schema !== expectedSchema) {
    diagnostics.push({
      level: 'error',
      scope: 'mcp',
      where: '$schema',
      message: `Unsupported or mismatched mcp.json $schema "${String(parsed.$schema ?? '')}". Expected "${expectedSchema}" to match plugin.json.`,
    })
    return { servers: [], diagnostics }
  }

  if (!isPlainObject(parsed.mcpServers)) {
    diagnostics.push({
      level: 'error',
      scope: 'mcp',
      where: 'mcpServers',
      message: 'mcp.json requires an "mcpServers" object.',
    })
    return { servers: [], diagnostics }
  }

  const vars = { root: realRoot, data: realDataDir }
  const servers: PluginMcpServer[] = []

  for (const [serverName, rawServer] of Object.entries(parsed.mcpServers)) {
    const where = `mcpServers.${serverName}`
    if (!isPlainObject(rawServer)) {
      diagnostics.push({ level: 'error', scope: 'mcp', where, message: `Server "${serverName}" must be an object.` })
      continue
    }

    let extensions: Record<string, Record<string, unknown>> | undefined
    if (rawServer.extensions !== undefined) {
      const checked = validateExtensionsObject(rawServer.extensions, `${where}.extensions`)
      if (!checked.ok) {
        diagnostics.push({ level: 'error', scope: 'mcp', where: `${where}.extensions`, message: checked.error })
        continue
      }
      extensions = checked.data
    }

    if (rawServer.type === 'stdio') {
      const unknown = hasOnly(rawServer, STDIO_KEYS)
      if (unknown) {
        diagnostics.push({
          level: 'error',
          scope: 'mcp',
          where,
          message: `Unknown field "${unknown}" on stdio server "${serverName}".`,
        })
        continue
      }
      if (typeof rawServer.command !== 'string') {
        diagnostics.push({ level: 'error', scope: 'mcp', where, message: `Server "${serverName}" requires "command".` })
        continue
      }
      const cmd = resolveCommand(rawServer.command, realRoot)
      if (!cmd.ok) {
        diagnostics.push({ level: 'error', scope: 'mcp', where, message: cmd.reason })
        continue
      }

      const args: string[] = []
      if (rawServer.args !== undefined) {
        if (!Array.isArray(rawServer.args) || rawServer.args.some((item) => typeof item !== 'string')) {
          diagnostics.push({
            level: 'error',
            scope: 'mcp',
            where,
            message: `Server "${serverName}" "args" must be an array of strings.`,
          })
          continue
        }
        let badArg = false
        for (const arg of rawServer.args) {
          const expanded = expandPlaceholders(arg, vars)
          if (expanded.startsWith('~/')) {
            diagnostics.push({
              level: 'error',
              scope: 'mcp',
              where,
              message: `Server "${serverName}" has an argument starting with "~/", which pi would expand against HOME contrary to the Agent Plugins spec.`,
            })
            badArg = true
            break
          }
          args.push(expanded)
        }
        if (badArg) continue
      }

      const env: Record<string, string> = {}
      if (rawServer.env !== undefined) {
        if (!isPlainObject(rawServer.env)) {
          diagnostics.push({
            level: 'error',
            scope: 'mcp',
            where,
            message: `Server "${serverName}" "env" must be an object of strings.`,
          })
          continue
        }
        let badEnv = false
        for (const [k, v] of Object.entries(rawServer.env)) {
          if (k === 'PLUGIN_ROOT' || k === 'PLUGIN_DATA') {
            diagnostics.push({
              level: 'error',
              scope: 'mcp',
              where,
              message: `Server "${serverName}" env must not define reserved variable "${k}".`,
            })
            badEnv = true
            break
          }
          if (typeof v !== 'string') {
            diagnostics.push({
              level: 'error',
              scope: 'mcp',
              where,
              message: `Server "${serverName}" env.${k} must be a string.`,
            })
            badEnv = true
            break
          }
          const expanded = expandPlaceholders(v, vars)
          if (hasPiExpansionHazard(expanded)) {
            diagnostics.push({
              level: 'error',
              scope: 'mcp',
              where,
              message: `Server "${serverName}" env.${k} uses "\${...}" or "!", which pi would expand/execute contrary to the Agent Plugins spec.`,
            })
            badEnv = true
            break
          }
          env[k] = expanded
        }
        if (badEnv) continue
      }

      let cwd = realRoot
      if (rawServer.cwd !== undefined) {
        if (typeof rawServer.cwd !== 'string') {
          diagnostics.push({
            level: 'error',
            scope: 'mcp',
            where,
            message: `Server "${serverName}" "cwd" must be a string.`,
          })
          continue
        }
        const rawCwd = rawServer.cwd
        const isRootedInPlugin =
          rawCwd.startsWith('./') || rawCwd === '${PLUGIN_ROOT}' || rawCwd.startsWith('${PLUGIN_ROOT}/')
        const isRootedInData = rawCwd === '${PLUGIN_DATA}' || rawCwd.startsWith('${PLUGIN_DATA}/')
        if (!isRootedInPlugin && !isRootedInData) {
          diagnostics.push({
            level: 'error',
            scope: 'mcp',
            where,
            message: `Server "${serverName}" cwd "${rawCwd}" must begin with "./", "\${PLUGIN_ROOT}", or "\${PLUGIN_DATA}".`,
          })
          continue
        }
        const expandedCwd = expandPlaceholders(rawCwd, vars)
        if (expandedCwd.startsWith('~/')) {
          diagnostics.push({
            level: 'error',
            scope: 'mcp',
            where,
            message: `Server "${serverName}" cwd resolves to "~/", which pi would expand contrary to the Agent Plugins spec.`,
          })
          continue
        }
        const target =
          isRootedInPlugin && rawCwd.startsWith('./') ? resolve(realRoot, expandedCwd) : resolve(expandedCwd)
        const resolved = resolveWithNonexistent(target)
        const base = isRootedInPlugin ? realRoot : realDataDir
        if (!isWithinRoot(base, resolved)) {
          diagnostics.push({
            level: 'error',
            scope: 'mcp',
            where,
            message: `Server "${serverName}" cwd "${rawCwd}" escapes its allowed root.`,
          })
          continue
        }
        cwd = resolved
      }

      servers.push({
        name: serverName,
        type: 'stdio',
        command: cmd.command,
        args,
        env,
        cwd,
        ...(extensions ? { extensions } : {}),
      })
      continue
    }

    if (rawServer.type === 'streamable-http' || rawServer.type === 'sse') {
      const unknown = hasOnly(rawServer, HTTP_KEYS)
      if (unknown) {
        diagnostics.push({
          level: 'error',
          scope: 'mcp',
          where,
          message: `Unknown field "${unknown}" on HTTP server "${serverName}".`,
        })
        continue
      }
      if (typeof rawServer.url !== 'string' || !rawServer.url) {
        diagnostics.push({ level: 'error', scope: 'mcp', where, message: `Server "${serverName}" requires "url".` })
        continue
      }
      if (rawServer.url.includes('#')) {
        diagnostics.push({
          level: 'error',
          scope: 'mcp',
          where,
          message: `Server "${serverName}" url must not contain a fragment.`,
        })
        continue
      }
      let parsedUrl: URL
      try {
        parsedUrl = new URL(rawServer.url)
      } catch {
        diagnostics.push({
          level: 'error',
          scope: 'mcp',
          where,
          message: `Server "${serverName}" url is not a valid URL.`,
        })
        continue
      }
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        diagnostics.push({
          level: 'error',
          scope: 'mcp',
          where,
          message: `Server "${serverName}" url must use http or https.`,
        })
        continue
      }
      if (parsedUrl.username || parsedUrl.password) {
        diagnostics.push({
          level: 'error',
          scope: 'mcp',
          where,
          message: `Server "${serverName}" url must not contain user information.`,
        })
        continue
      }
      if (parsedUrl.protocol === 'http:' && !isLoopbackHostname(parsedUrl.hostname)) {
        diagnostics.push({
          level: 'error',
          scope: 'mcp',
          where,
          message: `Server "${serverName}" non-loopback URL must use https.`,
        })
        continue
      }

      const headers: Record<string, string> = {}
      if (rawServer.headers !== undefined) {
        if (!isPlainObject(rawServer.headers)) {
          diagnostics.push({
            level: 'error',
            scope: 'mcp',
            where,
            message: `Server "${serverName}" "headers" must be an object of strings.`,
          })
          continue
        }
        const seenLower = new Set<string>()
        let badHeader = false
        for (const [k, v] of Object.entries(rawServer.headers)) {
          if (!HEADER_NAME_RE.test(k)) {
            diagnostics.push({
              level: 'error',
              scope: 'mcp',
              where,
              message: `Server "${serverName}" has invalid HTTP header name "${k}".`,
            })
            badHeader = true
            break
          }
          const lower = k.toLowerCase()
          if (seenLower.has(lower)) {
            diagnostics.push({
              level: 'error',
              scope: 'mcp',
              where,
              message: `Server "${serverName}" defines header "${k}" more than once with different casing.`,
            })
            badHeader = true
            break
          }
          seenLower.add(lower)
          if (typeof v !== 'string' || /[\r\n\0]/.test(v)) {
            diagnostics.push({
              level: 'error',
              scope: 'mcp',
              where,
              message: `Server "${serverName}" header "${k}" has an invalid value.`,
            })
            badHeader = true
            break
          }
          if (hasPiExpansionHazard(v)) {
            diagnostics.push({
              level: 'error',
              scope: 'mcp',
              where,
              message: `Server "${serverName}" header "${k}" uses "\${...}" or "!", which pi would expand/execute contrary to the Agent Plugins spec.`,
            })
            badHeader = true
            break
          }
          headers[k] = v
        }
        if (badHeader) continue
      }

      if (rawServer.type === 'sse') {
        diagnostics.push({
          level: 'warning',
          scope: 'mcp',
          where,
          message: `Server "${serverName}" uses legacy SSE transport, which pi does not support; skipped.`,
        })
        continue
      }

      servers.push({
        name: serverName,
        type: 'streamable-http',
        url: rawServer.url,
        headers,
        ...(extensions ? { extensions } : {}),
      })
      continue
    }

    diagnostics.push({
      level: 'error',
      scope: 'mcp',
      where,
      message: `Server "${serverName}" has unsupported type "${String(rawServer.type ?? '')}".`,
    })
  }

  return { servers, diagnostics }
}

/** Converts `<plugin>-<server>` into a pi-safe MCP server name (`[A-Za-z0-9_-]`). */
export function sanitizePiServerName(pluginName: string, serverName: string): string {
  const raw = `${pluginName}-${serverName}`.replace(/[^A-Za-z0-9_-]/g, '_')
  return raw || 'plugin_server'
}

/** pi treats `-` and `_` as identical when detecting MCP server name collisions. */
export function piServerNameKey(name: string): string {
  return name.replace(/-/g, '_')
}

export function toPiMcpConfig(server: PluginMcpServer, paths: { root: string; dataDir: string }): McpServerConfig {
  if (server.type === 'stdio') {
    return {
      type: 'stdio',
      command: server.command,
      ...(server.args.length > 0 ? { args: server.args } : {}),
      env: {
        ...server.env,
        PLUGIN_ROOT: paths.root,
        PLUGIN_DATA: paths.dataDir,
      },
      cwd: server.cwd,
    }
  }
  return {
    type: 'http',
    url: server.url,
    ...(Object.keys(server.headers).length > 0 ? { headers: server.headers } : {}),
  }
}
