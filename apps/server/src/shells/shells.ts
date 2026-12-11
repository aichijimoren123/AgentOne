import { basename } from 'node:path'
import { createId } from '../db/ids.ts'
import { deskEnv } from '../desk-env.ts'
import { HttpError } from '../agent/agent.ts'
import type { ShellDTO } from '../types.ts'
import { killTree, killTreeNow, type KillResult } from './process-tree.ts'

/**
 * Terminals in a project folder: one PTY running the user's shell each. Output is kept in a ring
 * buffer with byte offsets, so a browser that reconnects (a refresh, a dropped network) gets what it
 * missed and the shell keeps running in between. A shell ends when it is closed on purpose, when no
 * browser has watched it for `idleMs`, or when the desk stops. See docs/plan/terminal.md.
 */

export type ShellOptions = {
  /** Command that starts a shell. Default: `$SHELL -l` (`/bin/sh` without `$SHELL`). */
  command?: string[]
  /** Close a shell no browser has watched for this long. Default 30 minutes. */
  idleMs?: number
  /** After SIGHUP, how long processes get before SIGKILL. Default 2 seconds. */
  graceMs?: number
  /** Output kept for reconnecting browsers. Default 1 MiB per shell. */
  bufferBytes?: number
  /** Open shells at most, across projects. Default 32. */
  maxShells?: number
  /** Called when the list changes: opened, exited, closed. */
  onChange?: () => void
}

export type ShellEvent =
  { type: 'output'; offset: number; data: string } | { type: 'exit'; shell: ShellDTO } | { type: 'closed'; id: string }

export type ShellReplay = {
  shell: ShellDTO
  /** Byte offset of `data`'s first byte; later than `since` when that part was dropped. */
  offset: number
  /** Base64 bytes from `offset` to the end of the output so far. */
  data: string
  /** Some output after `since` was dropped from the buffer. */
  truncated: boolean
}

type Shell = {
  dto: ShellDTO
  proc: Bun.Subprocess
  terminal: Bun.Terminal
  chunks: Uint8Array[]
  /** Offset of the first byte still in `chunks`. */
  start: number
  /** Offset just past the last byte flushed into `chunks`. */
  end: number
  pending: Uint8Array[]
  flushTimer: ReturnType<typeof setTimeout> | null
  listeners: Set<(event: ShellEvent) => void>
  idleTimer: ReturnType<typeof setTimeout> | null
  closing: Promise<KillResult> | null
}

const FLUSH_MS = 4
const MIN_SIZE = 2
const MAX_SIZE = 1000

export function createShellManager(options: ShellOptions = {}) {
  const idleMs = options.idleMs ?? 30 * 60_000
  const graceMs = options.graceMs ?? 2_000
  const bufferBytes = options.bufferBytes ?? 1024 * 1024
  const maxShells = options.maxShells ?? 32
  const command = options.command ?? defaultCommand()
  const shells = new Map<string, Shell>()
  let disposed = false

  const changed = () => options.onChange?.()

  function find(id: string) {
    const shell = shells.get(id)
    if (!shell) throw new HttpError(404, 'Terminal not found.')
    return shell
  }

  function open(input: {
    projectId: string
    sessionId?: string | null
    cwd: string
    cols?: number
    rows?: number
  }): ShellDTO {
    if (process.platform === 'win32') throw new HttpError(400, 'Terminals need macOS or Linux on the server machine.')
    if (disposed) throw new HttpError(409, 'The desk is shutting down.')
    if (shells.size >= maxShells) throw new HttpError(409, `Close a terminal first; at most ${maxShells} can be open.`)
    const cols = clampSize(input.cols, 80)
    const rows = clampSize(input.rows, 24)
    const id = createId('sh')

    // Bound late: the PTY can report output before `spawn` returns.
    let self: Shell | undefined
    const early: Uint8Array[] = []
    let proc: Bun.Subprocess
    try {
      // Options, not a `new Bun.Terminal`: only then does the shell get its own session with the PTY
      // as its controlling terminal (job control, Ctrl-C, and a process group to signal).
      proc = Bun.spawn(command, {
        cwd: input.cwd,
        env: shellEnv(input.cwd),
        terminal: {
          cols,
          rows,
          name: 'xterm-256color',
          data(_terminal, data) {
            if (self) receive(self, data)
            else early.push(new Uint8Array(data))
          },
        },
      })
    } catch (error) {
      throw new HttpError(500, `Could not start ${command[0]}: ${error instanceof Error ? error.message : error}`)
    }
    const terminal = proc.terminal as Bun.Terminal

    const shell: Shell = {
      dto: {
        id,
        projectId: input.projectId,
        sessionId: input.sessionId ?? null,
        cwd: input.cwd,
        title: basename(command[0] ?? 'shell'),
        pid: proc.pid,
        cols,
        rows,
        createdAt: Date.now(),
        exit: null,
        watchers: 0,
      },
      proc,
      terminal,
      chunks: [],
      start: 0,
      end: 0,
      pending: [],
      flushTimer: null,
      listeners: new Set(),
      idleTimer: null,
      closing: null,
    }
    self = shell
    shells.set(id, shell)
    for (const data of early) receive(shell, data)
    armIdle(shell)

    void proc.exited.then(async (code) => {
      // The PTY may still hold the last output; let it arrive before saying the shell is gone.
      await Bun.sleep(50)
      flush(shell)
      const signal = proc.signalCode
      shell.dto.exit = { code: signal ? null : code, signal: signal ? String(signal) : null }
      if (!shell.terminal.closed) shell.terminal.close()
      if (shells.get(id) !== shell) return
      emit(shell, { type: 'exit', shell: { ...shell.dto } })
      changed()
    })

    changed()
    return { ...shell.dto }
  }

  function receive(shell: Shell, data: Uint8Array) {
    // The callback's buffer may be reused by the PTY reader.
    shell.pending.push(new Uint8Array(data))
    shell.flushTimer ??= setTimeout(() => flush(shell), FLUSH_MS)
  }

  /** Coalesces a burst of PTY reads into one event, so `cat` of a big file is not thousands of them. */
  function flush(shell: Shell) {
    if (shell.flushTimer) clearTimeout(shell.flushTimer)
    shell.flushTimer = null
    if (shell.pending.length === 0) return
    const bytes = concat(shell.pending)
    shell.pending = []
    const offset = shell.end
    shell.chunks.push(bytes)
    shell.end += bytes.length
    while (shell.end - shell.start > bufferBytes) {
      const first = shell.chunks[0] as Uint8Array
      const over = shell.end - shell.start - bufferBytes
      if (first.length <= over) shell.chunks.shift()
      else shell.chunks[0] = first.subarray(over)
      shell.start += Math.min(first.length, over)
    }
    emit(shell, { type: 'output', offset, data: Buffer.from(bytes).toString('base64') })
  }

  function emit(shell: Shell, event: ShellEvent) {
    for (const listener of shell.listeners) listener(event)
  }

  function replay(shell: Shell, since: number): ShellReplay {
    flush(shell)
    const from = Math.min(Math.max(since, shell.start), shell.end)
    const parts: Uint8Array[] = []
    let at = shell.start
    for (const chunk of shell.chunks) {
      const chunkEnd = at + chunk.length
      if (chunkEnd > from) parts.push(at >= from ? chunk : chunk.subarray(from - at))
      at = chunkEnd
    }
    return {
      shell: { ...shell.dto },
      offset: from,
      data: Buffer.from(concat(parts)).toString('base64'),
      truncated: since < shell.start,
    }
  }

  function armIdle(shell: Shell) {
    if (shell.idleTimer) clearTimeout(shell.idleTimer)
    shell.idleTimer = null
    if (shell.listeners.size > 0 || shell.closing) return
    shell.idleTimer = setTimeout(() => void close(shell.dto.id).catch(() => {}), idleMs)
  }

  /**
   * Starts watching a shell: what was printed since byte `since`, then every new event. Watching
   * keeps it alive; when the last watcher leaves, the idle clock starts.
   */
  function attach(id: string, since: number, listener: (event: ShellEvent) => void) {
    const shell = find(id)
    if (shell.closing) throw new HttpError(404, 'Terminal not found.')
    const snapshot = replay(shell, Number.isFinite(since) && since > 0 ? Math.floor(since) : 0)
    shell.listeners.add(listener)
    shell.dto.watchers = shell.listeners.size
    snapshot.shell.watchers = shell.dto.watchers
    armIdle(shell)
    let attached = true
    return {
      replay: snapshot,
      detach() {
        if (!attached) return
        attached = false
        shell.listeners.delete(listener)
        shell.dto.watchers = shell.listeners.size
        armIdle(shell)
      },
    }
  }

  function write(id: string, data: string) {
    const shell = find(id)
    if (shell.dto.exit || shell.closing || shell.terminal.closed) throw new HttpError(409, 'This terminal has exited.')
    shell.terminal.write(data)
  }

  function resize(id: string, cols: number, rows: number) {
    const shell = find(id)
    if (!isSize(cols) || !isSize(rows)) throw new HttpError(400, `Use whole numbers from ${MIN_SIZE} to ${MAX_SIZE}.`)
    shell.dto.cols = cols
    shell.dto.rows = rows
    if (!shell.dto.exit && !shell.terminal.closed) shell.terminal.resize(cols, rows)
    return { ...shell.dto }
  }

  /** Ends the shell and everything it started, then forgets it. Watchers get `closed`. */
  function close(id: string): Promise<KillResult> {
    const shell = find(id)
    shell.closing ??= (async () => {
      if (shell.idleTimer) clearTimeout(shell.idleTimer)
      shell.idleTimer = null
      // An exited shell's pid may already belong to someone else; its children were reparented.
      const result = running(shell) ? await killTree(shell.proc.pid, graceMs) : { signalled: 0, forced: 0 }
      flush(shell)
      if (!shell.terminal.closed) shell.terminal.close()
      shells.delete(id)
      emit(shell, { type: 'closed', id })
      shell.listeners.clear()
      changed()
      return result
    })()
    return shell.closing
  }

  function list(projectId?: string) {
    return [...shells.values()]
      .filter((shell) => !shell.closing && (!projectId || shell.dto.projectId === projectId))
      .map((shell) => ({ ...shell.dto }))
      .sort((a, b) => a.createdAt - b.createdAt)
  }

  function get(id: string) {
    const shell = shells.get(id)
    return shell && !shell.closing ? { ...shell.dto } : null
  }

  /** Closes every shell, waiting for each to end. */
  async function dispose() {
    disposed = true
    await Promise.all([...shells.keys()].map((id) => close(id).catch(() => {})))
  }

  /** For process exit: kills every shell's tree at once, without waiting. */
  function disposeNow() {
    disposed = true
    for (const shell of shells.values()) {
      if (running(shell)) killTreeNow(shell.proc.pid)
      if (!shell.terminal.closed) shell.terminal.close()
    }
    shells.clear()
  }

  return { open, attach, write, resize, close, list, get, dispose, disposeNow }
}

export type ShellManager = ReturnType<typeof createShellManager>

function running(shell: Shell) {
  return shell.proc.exitCode === null && shell.proc.signalCode === null
}

function defaultCommand() {
  const shell = deskEnv().AGENT_DESK_SHELL
  if (shell) return [shell]
  // A login shell, like Terminal.app and VS Code on macOS: PATH and aliases from the user's profile.
  return process.env.SHELL ? [process.env.SHELL, '-l'] : ['/bin/sh']
}

function shellEnv(cwd: string) {
  // process.env no longer holds the desk's own settings (desk-env.ts), so the shell starts clean.
  // PWD from the desk's own folder would make the shell print a resolved path, or the wrong one.
  const env: Record<string, string | undefined> = {
    ...process.env,
    PWD: cwd,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
  }
  env.LANG ??= 'en_US.UTF-8'
  return env
}

function isSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_SIZE && value <= MAX_SIZE
}

function clampSize(value: unknown, fallback: number) {
  return isSize(value) ? value : fallback
}

function concat(parts: Uint8Array[]) {
  if (parts.length === 1) return parts[0] as Uint8Array
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
