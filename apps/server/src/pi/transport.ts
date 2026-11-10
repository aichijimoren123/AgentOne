import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { RpcExtensionUIResponse } from '@earendil-works/pi-coding-agent'

const require = createRequire(import.meta.url)

const ENV_ALLOW = ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMROOT', 'COMSPEC', 'PATHEXT']

export function piCliPath() {
  const pkg = require.resolve('@earendil-works/pi-coding-agent/package.json')
  return join(dirname(pkg), 'dist', 'bundle', 'cli.js')
}

export function extensionPath() {
  return join(import.meta.dir, '../../pi/desk-approval.mjs')
}

export function scrubbedEnv(agentDir: string, extra: Record<string, string> = {}) {
  const env: Record<string, string> = {
    PI_CODING_AGENT_DIR: agentDir,
    PI_OFFLINE: '1',
  }
  for (const key of ENV_ALLOW) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  for (const [key, value] of Object.entries(extra)) {
    if (SECRET_ENV.test(key)) continue
    env[key] = value
  }
  return env
}

const SECRET_ENV = /key|token|secret|password|credential|auth/i

export type PiCommand = { type: string; [key: string]: unknown }

export type PiTransport = {
  start(): Promise<void>
  stop(): Promise<void>
  request<T>(command: PiCommand, timeoutMs?: number): Promise<T>
  respond(response: RpcExtensionUIResponse): void
  onEvent(listener: (event: Record<string, unknown>) => void): () => void
  readonly pid: number | undefined
}

export function createPiTransport(options: {
  cwd: string
  agentDir: string
  sessionDir: string
  sessionId: string
  cliPath?: string
  extraArgs?: string[]
  env?: Record<string, string>
  spawnImpl?: typeof spawn
}): PiTransport {
  const cliPath = options.cliPath ?? piCliPath()
  const args = [
    cliPath,
    '--mode',
    'rpc',
    '--no-approve',
    '--no-extensions',
    '--no-skills',
    '--no-prompt-templates',
    '--no-mcp',
    '--no-themes',
    '--no-context-files',
    '--session-dir',
    options.sessionDir,
    '--session-id',
    options.sessionId,
    '--extension',
    extensionPath(),
    ...(options.extraArgs ?? []),
  ]
  let child: ChildProcessWithoutNullStreams | null = null
  let stderr = ''
  const listeners = new Set<(event: Record<string, unknown>) => void>()
  const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  let requestId = 0
  let buffer = ''

  function failAll(error: Error) {
    for (const item of pending.values()) {
      clearTimeout(item.timer)
      item.reject(error)
    }
    pending.clear()
  }

  function handleLine(line: string) {
    const trimmed = line.replace(/\r$/, '')
    if (!trimmed) return
    let data: Record<string, unknown>
    try {
      data = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      return
    }
    if (data.type === 'response' && typeof data.id === 'string' && pending.has(data.id)) {
      const waiter = pending.get(data.id)
      if (!waiter) return
      pending.delete(data.id)
      clearTimeout(waiter.timer)
      if (data.success === false) waiter.reject(new Error(typeof data.error === 'string' ? data.error : 'Pi command failed.'))
      else waiter.resolve(data.data)
      return
    }
    for (const listener of listeners) listener(data)
  }

  return {
    get pid() {
      return child?.pid
    },
    async start() {
      if (child) throw new Error('Pi transport already started.')
      const spawnImpl = options.spawnImpl ?? spawn
      child = spawnImpl('node', args, {
        cwd: options.cwd,
        env: scrubbedEnv(options.agentDir, options.env),
        stdio: ['pipe', 'pipe', 'pipe'],
      }) as ChildProcessWithoutNullStreams
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-4000)
      })
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        buffer += chunk
        let index = buffer.indexOf('\n')
        while (index !== -1) {
          handleLine(buffer.slice(0, index))
          buffer = buffer.slice(index + 1)
          index = buffer.indexOf('\n')
        }
      })
      child.once('exit', (code, signal) => {
        failAll(new Error(`Pi exited (code=${code} signal=${signal}).`))
      })
      await new Promise((resolve) => setTimeout(resolve, 80))
      if (!child || child.exitCode !== null) {
        throw new Error(`Pi failed to start. ${redactStderr(stderr)}`)
      }
    },
    async stop() {
      if (!child) return
      const current = child
      child = null
      if (current.exitCode === null) {
        current.kill('SIGTERM')
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            if (current.exitCode === null) current.kill('SIGKILL')
            resolve()
          }, 1000)
          current.once('exit', () => {
            clearTimeout(timer)
            resolve()
          })
        })
      }
      failAll(new Error('Pi transport stopped.'))
    },
    request<T>(command: PiCommand, timeoutMs = 30_000) {
      if (!child?.stdin.writable) throw new Error(`Pi stdin is not writable. ${redactStderr(stderr)}`)
      if (command.type === 'bash') throw new Error('Raw bash RPC is not available.')
      const id = `req_${++requestId}`
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`Timed out waiting for ${command.type}.`))
        }, timeoutMs)
        pending.set(id, {
          resolve: (value) => resolve(value as T),
          reject,
          timer,
        })
        child?.stdin.write(`${JSON.stringify({ ...command, id })}\n`)
      })
    },
    respond(response) {
      if (!child?.stdin.writable) return
      child.stdin.write(`${JSON.stringify(response)}\n`)
    },
    onEvent(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

function redactStderr(text: string) {
  return text.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]').slice(-500)
}
