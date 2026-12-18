import { mkdirSync } from 'node:fs'
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { appendPluginContexts, formatPluginContexts } from './context-block.ts'
import {
  dispatchHook,
  mergePostToolUse,
  mergePreToolUse,
  mergeSessionStart,
  mergeStop,
  mergeUserPromptSubmit,
  type HookHost,
} from './dispatch.ts'
import type { LoadedPluginOk } from './load.ts'
import { piServerNameKey, sanitizePiServerName, toPiMcpConfig } from './mcp-config.ts'
import { postProfile, preProfile, type McpNameCache, type PreToolProfile } from './profiles.ts'
import { MAX_STOP_CONTINUATIONS, type Diagnostic, type HookEvent } from './spec.ts'

export type PluginDiagnosticReport = {
  plugin: string
  diagnostics: Diagnostic[]
}

export type AgentPluginsExtensionOptions = {
  sessionId: string
  plugins: () => LoadedPluginOk[]
  onDiagnostics?: (reports: PluginDiagnosticReport[]) => void
  hooks?: HookHost
}

export const SESSION_CONTEXT_CUSTOM_TYPE = 'agent-plugins.context'
export const STOP_CONTINUATION_CUSTOM_TYPE = 'agent-plugins.stop'

export async function runUserPromptSubmitHooks(
  host: HookHost,
  params: { sessionId: string; cwd: string; prompt: string; signal?: AbortSignal },
): Promise<
  | { decision: 'deny'; denials: { plugin: string; reason: string }[] }
  | { decision: 'allow'; contexts: { plugin: string; text: string }[] }
> {
  const results = await dispatchHook(
    host,
    'UserPromptSubmit',
    {
      hook_event_name: 'UserPromptSubmit',
      session_id: params.sessionId,
      cwd: params.cwd,
      prompt: params.prompt,
    },
    { signal: params.signal },
  )
  return mergeUserPromptSubmit(results)
}

/**
 * Portable Agent Plugins 1.1 runtime packaged as an independent pi extension.
 * Does not import Desk- or Bots-specific modules; hosts pass policy callbacks through `options`.
 */
export function agentPluginsExtension(options: AgentPluginsExtensionOptions) {
  return (pi: ExtensionAPI) => {
    const enabled = options.plugins()
    const reports: PluginDiagnosticReport[] = []
    const seenServerKeys = new Set<string>()

    for (const plugin of enabled) {
      const diagnostics: Diagnostic[] = [...plugin.diagnostics]
      const pluginName = plugin.manifest.name

      for (const server of plugin.mcpServers) {
        const piName = sanitizePiServerName(pluginName, server.name)
        const key = piServerNameKey(piName)
        if (seenServerKeys.has(key)) {
          diagnostics.push({
            level: 'error',
            scope: 'mcp',
            where: `mcpServers.${server.name}`,
            message: `MCP server name "${piName}" collides with another plugin's server; skipped.`,
          })
          continue
        }
        seenServerKeys.add(key)

        if (server.type === 'stdio') {
          try {
            mkdirSync(plugin.dataDir, { recursive: true })
          } catch (error) {
            diagnostics.push({
              level: 'error',
              scope: 'mcp',
              where: `mcpServers.${server.name}`,
              message: `Could not create PLUGIN_DATA directory "${plugin.dataDir}": ${
                error instanceof Error ? error.message : String(error)
              }`,
            })
            continue
          }
        }

        try {
          pi.registerMcpServer(piName, toPiMcpConfig(server, { root: plugin.root, dataDir: plugin.dataDir }))
        } catch (error) {
          diagnostics.push({
            level: 'error',
            scope: 'mcp',
            where: `mcpServers.${server.name}`,
            message: `Could not register MCP server "${piName}": ${
              error instanceof Error ? error.message : String(error)
            }`,
          })
        }
      }

      if (diagnostics.length > 0) {
        reports.push({ plugin: pluginName, diagnostics })
      }
    }

    if (reports.length > 0) {
      options.onDiagnostics?.(reports)
    }

    pi.on('resources_discover', () => {
      const skillPaths: string[] = []
      for (const plugin of options.plugins()) {
        for (const skill of plugin.skills) {
          skillPaths.push(skill.file)
        }
      }
      if (skillPaths.length === 0) return undefined
      return { skillPaths }
    })

    const hookHost = options.hooks
    if (!hookHost) return

    // Handlers bail out before touching `pi` or `ctx` when no enabled plugin hooks the event: most sessions have
    // none, and a captured `pi`/`ctx` throws once pi replaces or disposes the session ("ctx is stale").
    const hooked = (event: HookEvent) =>
      hookHost.plugins().some((plugin) => plugin.hooks.some((handler) => handler.event === event))

    let sessionStartRan = false
    let consecutiveContinuations = 0
    const mcpCache: McpNameCache = new Map()
    const preProfiles = new Map<string, PreToolProfile>()

    pi.on('before_agent_start', async (event, ctx) => {
      if (event.messageType === 'user') {
        consecutiveContinuations = 0
      }

      if (sessionStartRan) return undefined
      if (!hooked('SessionStart')) return undefined
      const priorEntries = ctx.sessionManager
        .getEntries()
        .filter((entry) => entry.type === 'message' || entry.type === 'custom_message')
      // When pi fires `before_agent_start` for the very first user turn, that user message is already in sessionManager;
      // treat <= 1 non-assistant message (the initial user/custom prompt) and no assistant/context entries as fresh start.
      const hasAssistantOrPluginStart = priorEntries.some(
        (entry) =>
          (entry.type === 'message' && entry.message.role === 'assistant') ||
          (entry.type === 'custom_message' && entry.customType === SESSION_CONTEXT_CUSTOM_TYPE),
      )
      if (hasAssistantOrPluginStart) {
        sessionStartRan = true
        return undefined
      }
      sessionStartRan = true

      const results = await dispatchHook(
        hookHost,
        'SessionStart',
        {
          hook_event_name: 'SessionStart',
          session_id: options.sessionId,
          cwd: ctx.cwd,
        },
        { signal: ctx.signal },
      )
      const { contexts } = mergeSessionStart(results)
      if (contexts.length === 0) return undefined
      return {
        message: {
          customType: SESSION_CONTEXT_CUSTOM_TYPE,
          content: formatPluginContexts(contexts),
          display: false,
          details: { event: 'SessionStart', plugins: contexts.map((c) => c.plugin) },
        },
      }
    })

    pi.on('tool_call', async (event, ctx) => {
      const pre = hooked('PreToolUse')
      if (!pre && !hooked('PostToolUse')) return undefined
      const profile = preProfile(event.toolName, event.input, ctx.cwd, pi.getAllTools(), mcpCache)
      if (profile) preProfiles.set(event.toolCallId, profile)
      if (!pre) return undefined

      const results = await dispatchHook(
        hookHost,
        'PreToolUse',
        {
          hook_event_name: 'PreToolUse',
          session_id: options.sessionId,
          cwd: ctx.cwd,
          tool_use_id: event.toolCallId,
          tool_name: event.toolName,
          tool_input: event.input,
          ...(profile ? { tool_profile: profile } : {}),
        },
        { signal: ctx.signal },
      )
      const merged = mergePreToolUse(results)
      if (merged.denials.length > 0) {
        preProfiles.delete(event.toolCallId)
        hookHost.onDenied?.(event.toolCallId, merged.denials)
        return {
          block: true,
          reason: merged.denials.map((d) => `${d.plugin}: ${d.reason}`).join('\n'),
        }
      }
      if (merged.allowedBy.length > 0) {
        hookHost.onAllowed?.(event.toolCallId, merged.allowedBy)
      }
      return undefined
    })

    pi.on('tool_result', async (event, ctx) => {
      const priorPre = preProfiles.get(event.toolCallId)
      preProfiles.delete(event.toolCallId)
      if (!hooked('PostToolUse')) return undefined
      const profile = postProfile(event, ctx.cwd, pi.getAllTools(), mcpCache, priorPre)

      const results = await dispatchHook(
        hookHost,
        'PostToolUse',
        {
          hook_event_name: 'PostToolUse',
          session_id: options.sessionId,
          cwd: ctx.cwd,
          tool_use_id: event.toolCallId,
          tool_name: event.toolName,
          tool_input: event.input,
          tool_result: {
            content: event.content,
            ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
            isError: event.isError,
          },
          ...(profile ? { tool_profile: profile } : {}),
        },
        { signal: ctx.signal },
      )
      const { contexts } = mergePostToolUse(results)
      if (contexts.length === 0) return undefined
      return {
        content: [...event.content, { type: 'text' as const, text: appendPluginContexts('', contexts) }],
        structuredContent: event.structuredContent,
      }
    })

    pi.on('agent_before_settle', async (event, ctx) => {
      if (event.outcome !== 'completed') return undefined
      if (!hooked('Stop')) return undefined

      const results = await dispatchHook(
        hookHost,
        'Stop',
        {
          hook_event_name: 'Stop',
          session_id: options.sessionId,
          cwd: ctx.cwd,
          continuation_active: consecutiveContinuations > 0,
        },
        { signal: ctx.signal },
      )
      const { continuations } = mergeStop(results)
      if (continuations.length === 0) return undefined

      if (consecutiveContinuations >= MAX_STOP_CONTINUATIONS) {
        hookHost.onContinuationRefused?.(continuations.map((c) => c.plugin))
        return undefined
      }

      consecutiveContinuations++
      return {
        entries: [
          ...event.entries,
          {
            type: 'custom_message' as const,
            customType: STOP_CONTINUATION_CUSTOM_TYPE,
            content: continuations.map((c) => `${c.plugin}: ${c.reason}`).join('\n'),
            display: true,
            details: { plugins: continuations.map((c) => c.plugin), continuations },
          },
        ],
        continue: true,
      }
    })
  }
}
