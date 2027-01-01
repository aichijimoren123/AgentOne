import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { deskEnv } from '../../desk-env.ts'
import { HttpError } from '../../http/errors.ts'
import { VERSION } from '../../version.ts'

/** With no chat working, the app-server (and the MCP servers it started) goes after this long. */
const IDLE_STOP_MS = 5 * 60_000
/** The handshake took 40ms here; a Codex that says nothing for this long is not going to. */
const START_TIMEOUT_MS = 20_000
const REQUEST_TIMEOUT_MS = 60_000
/** The end of stderr, to say why it stopped. */
const STDERR_CHARS = 2_000

export type Params = Record<string, unknown>

export type Connection = {
  /** Codex's answer, or an error with Codex's own message. */
  request<T>(method: string, params: Params): Promise<T>
  /** Resolves with the reason once the process is gone. */
  closed: Promise<Error>
}

type Handlers = {
  onNotification: (method: string, params: Params) => void
  /** Codex asks the desk something. Throwing answers with an error. */
  onRequest: (method: string, params: Params) => Promise<unknown>
  /** Any chat working keeps the process. */
  isInUse: () => boolean
}

/** Where Codex is on this machine: a desk started by launchd has a short PATH, so the usual folders count too. */
export function findCodex(): string[] | null {
  const chosen = deskEnv().AGENT_DESK_CODEX_BIN?.trim()
  if (chosen) return existsSync(chosen) ? [chosen] : null
  const found = Bun.which('codex')
  if (found) return [found]
  const usual = [join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'].map((dir) =>
    join(dir, 'codex'),
  )
  const path = usual.find((file) => existsSync(file))
  return path ? [path] : null
}

/**
 * One `codex app-server` for the whole desk, JSON-RPC over its stdin and stdout, one message a line. It starts
 * with the first thing that needs it and serves every Codex chat; each is a thread in it.
 */
export function createAppServer(command: string[] | null | undefined, handlers: Handlers) {
  let current: Promise<Connection & { stop: () => void }> | null = null
  let idle: ReturnType<typeof setTimeout> | null = null
  const resolveCommand = () => (command === undefined ? findCodex() : command)

  function touch() {
    if (idle) clearTimeout(idle)
    idle = setTimeout(() => {
      if (handlers.isInUse()) touch()
      else stop()
    }, IDLE_STOP_MS)
    idle.unref?.()
  }

  function connect(): Promise<Connection> {
    touch()
    if (current) return current
    const starting = start()
    current = starting
    const forget = () => {
      if (current === starting) current = null
    }
    starting.then((connection) => connection.closed.then(forget), forget)
    return starting
  }

  async function start() {
    const argv = resolveCommand()
    if (!argv) throw new HttpError(409, 'Codex is not installed on this machine.')
    const child = Bun.spawn([...argv, 'app-server'], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      // Explicit: without it the child would get the desk's own settings back (desk-env.ts).
      env: { ...process.env },
    })
    const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
    let nextId = 0
    let gone: Error | null = null
    let errors = ''

    const send = (message: Params) => {
      if (gone) return
      try {
        child.stdin.write(`${JSON.stringify(message)}\n`)
        void Promise.resolve(child.stdin.flush()).catch(() => {})
      } catch (error) {
        console.error('could not write to codex', error)
      }
    }

    function request<T>(method: string, params: Params, timeoutMs = REQUEST_TIMEOUT_MS) {
      if (gone) return Promise.reject<T>(gone)
      const id = ++nextId
      const { promise, resolve, reject } = Promise.withResolvers<unknown>()
      const timer = setTimeout(() => {
        waiting.delete(id)
        reject(new Error(`Codex did not answer ${method}.`))
      }, timeoutMs)
      waiting.set(id, {
        resolve(value) {
          clearTimeout(timer)
          resolve(value)
        },
        reject(error) {
          clearTimeout(timer)
          reject(error)
        },
      })
      send({ id, method, params })
      return promise as Promise<T>
    }

    function receive(line: string): true | undefined {
      let message: {
        id?: number | string
        method?: string
        params?: Params
        result?: unknown
        error?: { message?: string }
      }
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      const { id, method, params = {} } = message
      if (method && id !== undefined) {
        handlers.onRequest(method, params).then(
          (result) => send({ id, result }),
          (error) =>
            send({ id, error: { code: -32601, message: error instanceof Error ? error.message : String(error) } }),
        )
      } else if (method) {
        try {
          handlers.onNotification(method, params)
        } catch (error) {
          console.error(`could not record codex's ${method}`, error)
        }
      } else if (typeof id === 'number') {
        const waiter = waiting.get(id)
        waiting.delete(id)
        if (message.error) waiter?.reject(new Error(message.error.message || 'Codex refused the request.'))
        else waiter?.resolve(message.result)
        return true
      }
    }

    void readLines(child.stdout, receive).catch((error) => console.error('could not read from codex', error))
    void readText(child.stderr, (text) => {
      errors = (errors + text).slice(-STDERR_CHARS)
    }).catch(() => {})

    const closed = child.exited.then((code) => {
      const last = errors.trim().split('\n').at(-1)
      gone = new Error(`Codex stopped (exit code ${code}).${last ? ` ${last}` : ''}`)
      for (const waiter of waiting.values()) waiter.reject(gone)
      waiting.clear()
      return gone
    })

    try {
      await request(
        'initialize',
        {
          clientInfo: { name: 'agent_desk', title: 'Agent Desk', version: VERSION },
          capabilities: { experimentalApi: true, requestAttestation: false },
        },
        START_TIMEOUT_MS,
      )
      send({ method: 'initialized' })
    } catch (error) {
      child.kill()
      throw error
    }
    return { request, closed, stop: () => child.kill() }
  }

  function stop() {
    if (idle) clearTimeout(idle)
    idle = null
    const stopping = current
    current = null
    void stopping?.then((connection) => connection.stop()).catch(() => {})
  }

  return {
    connect,
    stop,
    /** `codex --version`, or null when it is not here or does not run. */
    async version(): Promise<{ installed: boolean; version: string | null }> {
      const argv = resolveCommand()
      if (!argv) return { installed: false, version: null }
      try {
        const child = Bun.spawn([...argv, '--version'], {
          stdout: 'pipe',
          stderr: 'ignore',
          env: { ...process.env },
          timeout: 5_000,
        })
        const text = await new Response(child.stdout).text()
        return {
          installed: true,
          version: (await child.exited) === 0 ? (text.match(/\d+\.\d+\.\S+/)?.[0] ?? null) : null,
        }
      } catch {
        return { installed: true, version: null }
      }
    },
  }
}

export type AppServer = ReturnType<typeof createAppServer>

async function readText(stream: ReadableStream<Uint8Array>, onText: (text: string) => void) {
  const decoder = new TextDecoder()
  for await (const chunk of stream) onText(decoder.decode(chunk, { stream: true }))
}

async function readLines(stream: ReadableStream<Uint8Array>, onLine: (line: string) => true | undefined) {
  let rest = ''
  const decoder = new TextDecoder()
  for await (const chunk of stream) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = lines.pop() ?? ''
    // A steer acknowledgement and the next reply can share a chunk. Let the RPC caller
    // place the user message before processing that reply, without yielding on every token.
    for (const line of lines) if (line && onLine(line)) await Promise.resolve()
  }
  if (rest.trim()) onLine(rest)
}
