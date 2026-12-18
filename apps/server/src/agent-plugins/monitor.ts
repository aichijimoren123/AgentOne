import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { HookRecord } from './dispatch.ts'
import type { HookEvent } from './spec.ts'

export type HookFailureEntry = {
  at: number
  plugin: string
  event: HookEvent
  command: string
  reason: string
  detail: string
  ms: number
}

const MAX_FAILURES_PER_PLUGIN = 20
const MAX_LOG_BYTES = 5 * 1024 * 1024

export function createHookMonitor(agentDir: string) {
  const failures = new Map<string, HookFailureEntry[]>()
  const logFile = join(agentDir, 'agent-plugins.log')

  function record(sessionId: string, entry: HookRecord) {
    const at = Date.now()
    if (entry.run.status === 'failed') {
      const list = failures.get(entry.plugin) ?? []
      list.unshift({
        at,
        plugin: entry.plugin,
        event: entry.event,
        command: entry.command,
        reason: entry.run.reason,
        detail: entry.run.detail,
        ms: entry.run.ms,
      })
      if (list.length > MAX_FAILURES_PER_PLUGIN) list.length = MAX_FAILURES_PER_PLUGIN
      failures.set(entry.plugin, list)
    }

    const line = JSON.stringify({
      at,
      sessionId,
      plugin: entry.plugin,
      event: entry.event,
      ms: entry.run.ms,
      status: entry.run.status,
      ...(entry.run.status === 'failed'
        ? { reason: entry.run.reason, detail: entry.run.detail }
        : { hasOutput: entry.run.output !== null }),
    })

    try {
      mkdirSync(dirname(logFile), { recursive: true })
      if (existsSync(logFile) && statSync(logFile).size > MAX_LOG_BYTES) {
        renameSync(logFile, `${logFile}.1`)
      }
      appendFileSync(logFile, `${line}\n`)
    } catch {
      // Logging must never break agent execution.
    }
  }

  function recentFailures(pluginName: string): HookFailureEntry[] {
    return [...(failures.get(pluginName) ?? [])]
  }

  function allRecentFailures(): HookFailureEntry[] {
    return [...failures.values()].flat().sort((a, b) => b.at - a.at)
  }

  return { record, recentFailures, allRecentFailures, logFile }
}

export type HookMonitor = ReturnType<typeof createHookMonitor>
