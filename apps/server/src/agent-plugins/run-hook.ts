import { mkdirSync } from 'node:fs'
import {
  FAST_HOOK_TIMEOUT_MS,
  MAX_HOOK_STDERR_BYTES,
  MAX_HOOK_STDOUT_BYTES,
  validateHookOutput,
  type HookEvent,
  type HookOutputByEvent,
} from './spec.ts'
import type { HookHandler } from './hooks-config.ts'
import type { LoadedPluginOk } from './load.ts'

export type HookRun<E extends HookEvent = HookEvent> =
  | { status: 'ok'; output: HookOutputByEvent[E] | null; ms: number }
  | {
      status: 'failed'
      reason: 'spawn' | 'timeout' | 'exit' | 'output' | 'too-large'
      detail: string
      ms: number
      stderr?: string
    }

const DEFAULT_TIMEOUT_MS: Record<HookEvent, number> = {
  SessionStart: 30_000,
  UserPromptSubmit: FAST_HOOK_TIMEOUT_MS,
  PreToolUse: FAST_HOOK_TIMEOUT_MS,
  PostToolUse: 30_000,
  Stop: 30_000,
}

export function defaultHookTimeoutMs(event: HookEvent): number {
  return DEFAULT_TIMEOUT_MS[event]
}

async function readStreamCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimit?: () => void,
): Promise<{ text: string; exceeded: boolean }> {
  const reader = stream.getReader()
  const chunks: Buffer[] = []
  let total = 0
  let exceeded = false
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      if (total + value.byteLength > maxBytes) {
        exceeded = true
        onLimit?.()
        break
      }
      chunks.push(Buffer.from(value))
      total += value.byteLength
    }
  } catch {
    // Process closed/killed during read.
  } finally {
    try {
      await reader.cancel()
    } catch {
      // ignore
    }
  }
  return { text: Buffer.concat(chunks).toString('utf8'), exceeded }
}

async function readTailText(stream: ReadableStream<Uint8Array>, tailBytes: number): Promise<string> {
  const reader = stream.getReader()
  let buf = Buffer.alloc(0)
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      buf = Buffer.concat([buf, Buffer.from(value)])
      if (buf.byteLength > tailBytes) {
        buf = buf.subarray(buf.byteLength - tailBytes)
      }
    }
  } catch {
    // ignore
  }
  return buf.toString('utf8')
}

export async function runHook<E extends HookEvent>(
  handler: HookHandler,
  plugin: LoadedPluginOk,
  input: Record<string, unknown> & { hook_event_name: E },
  options: { timeoutMs?: number; signal?: AbortSignal; env?: Record<string, string | undefined> } = {},
): Promise<HookRun<E>> {
  const startedAt = performance.now()
  const elapsed = () => Math.round(performance.now() - startedAt)
  const timeoutMs = options.timeoutMs ?? defaultHookTimeoutMs(handler.event)

  try {
    mkdirSync(plugin.dataDir, { recursive: true })
  } catch (error) {
    return {
      status: 'failed',
      reason: 'spawn',
      detail: `Could not create PLUGIN_DATA directory "${plugin.dataDir}": ${error instanceof Error ? error.message : String(error)}`,
      ms: elapsed(),
    }
  }

  const baseEnv: Record<string, string> = {}
  for (const [k, v] of Object.entries(options.env ?? process.env)) {
    if (v !== undefined) baseEnv[k] = v
  }
  const env: Record<string, string> = {
    ...baseEnv,
    PLUGIN_ROOT: plugin.root,
    PLUGIN_DATA: plugin.dataDir,
  }

  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn([handler.command, ...handler.args], {
      cwd: plugin.root,
      env,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    })
  } catch (error) {
    return {
      status: 'failed',
      reason: 'spawn',
      detail: error instanceof Error ? error.message : String(error),
      ms: elapsed(),
    }
  }

  let timedOut = false
  let aborted = false
  let killTimer: ReturnType<typeof setTimeout> | null = null
  const forceKill = () => {
    try {
      proc.kill('SIGTERM')
    } catch {
      // ignore
    }
    killTimer = setTimeout(() => {
      try {
        proc.kill('SIGKILL')
      } catch {
        // ignore
      }
    }, 2000)
    killTimer.unref?.()
  }

  const timer = setTimeout(() => {
    timedOut = true
    forceKill()
  }, timeoutMs)
  timer.unref?.()

  const onAbort = () => {
    aborted = true
    forceKill()
  }
  options.signal?.addEventListener('abort', onAbort, { once: true })

  try {
    const stdin = proc.stdin
    if (stdin && typeof stdin !== 'number') {
      try {
        stdin.write(`${JSON.stringify(input)}\n`)
        await stdin.end()
      } catch {
        // Child may exit before reading stdin; exit code and stderr capture it.
      }
    }

    const stdoutPromise =
      proc.stdout && typeof proc.stdout !== 'number'
        ? readStreamCapped(proc.stdout, MAX_HOOK_STDOUT_BYTES, forceKill)
        : Promise.resolve({ text: '', exceeded: false })
    const stderrPromise =
      proc.stderr && typeof proc.stderr !== 'number'
        ? readTailText(proc.stderr, MAX_HOOK_STDERR_BYTES)
        : Promise.resolve('')

    const [exitCode, stdoutResult, stderrText] = await Promise.all([proc.exited, stdoutPromise, stderrPromise])

    if (timedOut || aborted) {
      return {
        status: 'failed',
        reason: 'timeout',
        detail: aborted ? 'Hook aborted.' : `Hook timed out after ${timeoutMs} ms.`,
        ms: elapsed(),
        ...(stderrText ? { stderr: stderrText } : {}),
      }
    }

    if (stdoutResult.exceeded) {
      return {
        status: 'failed',
        reason: 'too-large',
        detail: `Hook stdout exceeded ${MAX_HOOK_STDOUT_BYTES} bytes.`,
        ms: elapsed(),
        ...(stderrText ? { stderr: stderrText } : {}),
      }
    }

    if (exitCode !== 0) {
      return {
        status: 'failed',
        reason: 'exit',
        detail: `Hook exited with status ${exitCode}.`,
        ms: elapsed(),
        ...(stderrText ? { stderr: stderrText } : {}),
      }
    }

    const trimmed = stdoutResult.text.trim()
    if (trimmed === '') {
      return { status: 'ok', output: null, ms: elapsed() }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (error) {
      return {
        status: 'failed',
        reason: 'output',
        detail: `Hook stdout is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        ms: elapsed(),
        ...(stderrText ? { stderr: stderrText } : {}),
      }
    }

    const checked = validateHookOutput(handler.event, parsed)
    if (!checked.ok) {
      return {
        status: 'failed',
        reason: 'output',
        detail: checked.error,
        ms: elapsed(),
        ...(stderrText ? { stderr: stderrText } : {}),
      }
    }

    return { status: 'ok', output: checked.data as HookOutputByEvent[E], ms: elapsed() }
  } finally {
    clearTimeout(timer)
    if (killTimer) clearTimeout(killTimer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}
