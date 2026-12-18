import type { HookHandler } from './hooks-config.ts'
import type { LoadedPluginOk } from './load.ts'
import { defaultHookTimeoutMs, runHook, type HookRun } from './run-hook.ts'
import {
  MAX_GLOBAL_HOOK_CONCURRENCY,
  MAX_PLUGIN_HOOK_CONCURRENCY,
  type HookEvent,
  type HookOutputByEvent,
} from './spec.ts'

export type HookRecord = {
  plugin: string
  event: HookEvent
  command: string
  run: HookRun
}

export type HookHost = {
  plugins: () => LoadedPluginOk[]
  onRun?: (record: HookRecord) => void
  onAllowed?: (toolCallId: string, plugins: string[]) => void
  onDenied?: (toolCallId: string, denials: { plugin: string; reason: string }[]) => void
  onContinuationRefused?: (plugins: string[]) => void
}

export type DispatchedHookResult<E extends HookEvent = HookEvent> = {
  plugin: string
  handler: HookHandler
  run: HookRun<E>
}

class Semaphore {
  private active = 0
  private waiters: (() => void)[] = []
  constructor(private readonly limit: number) {}
  async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active++
      return
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve))
  }
  release(): void {
    const next = this.waiters.shift()
    if (next) {
      next()
      return
    }
    this.active = Math.max(0, this.active - 1)
  }
}

const globalLimiter = new Semaphore(MAX_GLOBAL_HOOK_CONCURRENCY)
const pluginLimiters = new Map<string, Semaphore>()

function pluginLimiter(name: string): Semaphore {
  let limiter = pluginLimiters.get(name)
  if (!limiter) {
    limiter = new Semaphore(MAX_PLUGIN_HOOK_CONCURRENCY)
    pluginLimiters.set(name, limiter)
  }
  return limiter
}

export async function dispatchHook<E extends HookEvent>(
  host: HookHost,
  event: E,
  input: Record<string, unknown> & { hook_event_name: E },
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<DispatchedHookResult<E>[]> {
  const targets: { plugin: LoadedPluginOk; handler: HookHandler }[] = []
  for (const plugin of host.plugins()) {
    for (const handler of plugin.hooks) {
      if (handler.event === event) targets.push({ plugin, handler })
    }
  }
  if (targets.length === 0) return []

  const timeoutMs = options.timeoutMs ?? defaultHookTimeoutMs(event)
  return Promise.all(
    targets.map(async ({ plugin, handler }) => {
      const pName = plugin.manifest.name
      const pLim = pluginLimiter(pName)
      await globalLimiter.acquire()
      await pLim.acquire()
      let run: HookRun<E>
      try {
        run = await runHook(handler, plugin, input, { timeoutMs, signal: options.signal })
      } finally {
        pLim.release()
        globalLimiter.release()
      }
      host.onRun?.({ plugin: pName, event, command: handler.command, run })
      return { plugin: pName, handler, run }
    }),
  )
}

export function mergeSessionStart(results: DispatchedHookResult<'SessionStart'>[]) {
  const contexts: { plugin: string; text: string }[] = []
  for (const r of results) {
    if (r.run.status === 'ok' && r.run.output) {
      contexts.push({ plugin: r.plugin, text: r.run.output.additional_context })
    }
  }
  return { contexts }
}

export function mergeUserPromptSubmit(
  results: DispatchedHookResult<'UserPromptSubmit'>[],
):
  | { decision: 'deny'; denials: { plugin: string; reason: string }[] }
  | { decision: 'allow'; contexts: { plugin: string; text: string }[] } {
  const denials: { plugin: string; reason: string }[] = []
  const contexts: { plugin: string; text: string }[] = []
  for (const r of results) {
    if (r.run.status === 'failed') {
      if (r.handler.failClosed) {
        denials.push({ plugin: r.plugin, reason: `Plugin "${r.plugin}" check did not complete (${r.run.detail}).` })
      }
      continue
    }
    const out = r.run.output as HookOutputByEvent['UserPromptSubmit'] | null
    if (!out) continue
    if ('decision' in out && out.decision === 'deny') {
      denials.push({ plugin: r.plugin, reason: out.reason })
    } else if ('additional_context' in out) {
      contexts.push({ plugin: r.plugin, text: out.additional_context })
    }
  }
  if (denials.length > 0) return { decision: 'deny', denials }
  return { decision: 'allow', contexts }
}

export function mergePreToolUse(results: DispatchedHookResult<'PreToolUse'>[]): {
  denials: { plugin: string; reason: string }[]
  allowedBy: string[]
} {
  const denials: { plugin: string; reason: string }[] = []
  const allowedBy: string[] = []
  for (const r of results) {
    if (r.run.status === 'failed') {
      if (r.handler.failClosed) {
        denials.push({ plugin: r.plugin, reason: `Plugin "${r.plugin}" check did not complete (${r.run.detail}).` })
      }
      continue
    }
    const out = r.run.output as HookOutputByEvent['PreToolUse'] | null
    if (!out) continue
    if (out.decision === 'deny') denials.push({ plugin: r.plugin, reason: out.reason })
    else if (out.decision === 'allow' && !allowedBy.includes(r.plugin)) allowedBy.push(r.plugin)
  }
  return { denials, allowedBy }
}

export function mergePostToolUse(results: DispatchedHookResult<'PostToolUse'>[]) {
  const contexts: { plugin: string; text: string }[] = []
  for (const r of results) {
    if (r.run.status === 'ok' && r.run.output) {
      contexts.push({ plugin: r.plugin, text: r.run.output.additional_context })
    }
  }
  return { contexts }
}

export function mergeStop(results: DispatchedHookResult<'Stop'>[]) {
  const continuations: { plugin: string; reason: string }[] = []
  for (const r of results) {
    if (r.run.status === 'ok' && r.run.output?.decision === 'continue') {
      continuations.push({ plugin: r.plugin, reason: r.run.output.reason })
    }
  }
  return { continuations }
}
