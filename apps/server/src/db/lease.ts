import { createHash } from 'node:crypto'
import { existsSync, lstatSync, unlinkSync } from 'node:fs'
import { connect, createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * One desk process per data folder. SQLite takes one writer at a time: a second process writing the
 * same database makes the first one's writes fail with `database is locked`, and its `busy_timeout`
 * waits freeze the whole event loop. Two forgotten servers on `~/.agentone` did exactly that.
 *
 * The lease is a Unix socket the holder listens on. The OS closes it when the process dies, however
 * it dies, so a crash never leaves a lease nobody can take: a socket file nobody answers on is stale
 * and the next process removes it. Anyone who connects reads who holds it, one line of JSON.
 */

export type LeaseHolder = { pid: number; role: string; startedAt: number; dataDir: string }

export type DeskLease = {
  holder: LeaseHolder
  socketPath: string
  release: () => Promise<void>
}

export type LeaseResult = { ok: true; lease: DeskLease } | { ok: false; holder: LeaseHolder | null; socketPath: string }

/** macOS allows 104 bytes in a socket path, Linux 108. */
const MAX_SOCKET_PATH = 100
const PROBE_TIMEOUT_MS = 800

/** `<dataDir>/<name>.sock`, or a short name in the temp folder when that path is too long for a socket. */
export function leaseSocketPath(dataDir: string, name: string) {
  const inside = join(dataDir, `${name}.sock`)
  if (Buffer.byteLength(inside) <= MAX_SOCKET_PATH) return inside
  const digest = createHash('sha1').update(dataDir).digest('hex').slice(0, 12)
  return join(tmpdir(), `agentone-${digest}-${name}.sock`)
}

/** Who answers on the socket, or null when nobody does (no file, a stale file, or not one of ours). */
export function probeLease(socketPath: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<LeaseHolder | null> {
  if (!existsSync(socketPath)) return Promise.resolve(null)
  return new Promise((resolve) => {
    const socket = connect(socketPath)
    let buffer = ''
    let settled = false
    const finish = (holder: LeaseHolder | null) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(holder)
    }
    socket.setTimeout(timeoutMs, () => finish(null))
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      const newline = buffer.indexOf('\n')
      if (newline >= 0) finish(parseHolder(buffer.slice(0, newline)))
      else if (buffer.length > 4096) finish(null)
    })
    socket.once('error', () => finish(null))
    socket.once('end', () => finish(parseHolder(buffer)))
  })
}

function parseHolder(line: string): LeaseHolder | null {
  try {
    const value = JSON.parse(line) as Partial<LeaseHolder>
    if (typeof value.pid !== 'number' || typeof value.role !== 'string') return null
    return {
      pid: value.pid,
      role: value.role,
      startedAt: typeof value.startedAt === 'number' ? value.startedAt : 0,
      dataDir: typeof value.dataDir === 'string' ? value.dataDir : '',
    }
  } catch {
    return null
  }
}

function listen(socketPath: string, holder: LeaseHolder): Promise<Server | null> {
  return new Promise((resolve) => {
    const line = `${JSON.stringify(holder)}\n`
    const server = createServer((socket) => {
      socket.on('error', () => {})
      socket.end(line)
    })
    server.once('error', () => resolve(null))
    server.listen(socketPath, () => {
      // A process that only probes must not keep this one alive.
      server.unref()
      resolve(server)
    })
  })
}

/** Takes the lease, or says who holds it. Never waits for the holder to let go. */
export async function acquireLease(input: { dataDir: string; name: string; role: string }): Promise<LeaseResult> {
  const socketPath = leaseSocketPath(input.dataDir, input.name)
  const holder: LeaseHolder = { pid: process.pid, role: input.role, startedAt: Date.now(), dataDir: input.dataDir }

  const current = await probeLease(socketPath)
  if (current) return { ok: false, holder: current, socketPath }
  // Nobody answers: whoever made the file is gone. Only a socket is removed, never a file someone put there.
  if (existsSync(socketPath)) {
    if (!lstatSync(socketPath).isSocket()) return { ok: false, holder: null, socketPath }
    try {
      unlinkSync(socketPath)
    } catch {}
  }

  const server = await listen(socketPath, holder)
  // Lost a race to another process starting at the same moment.
  if (!server) return { ok: false, holder: await probeLease(socketPath), socketPath }

  let released = false
  return {
    ok: true,
    lease: {
      holder,
      socketPath,
      release: async () => {
        if (released) return
        released = true
        await new Promise<void>((resolve) => server.close(() => resolve()))
        // `close` removes the file; a process exiting without it leaves the file for the next one to clear.
        try {
          if (existsSync(socketPath) && lstatSync(socketPath).isSocket()) unlinkSync(socketPath)
        } catch {}
      },
    },
  }
}

/** What to print when the lease is taken. */
export function describeHolder(holder: LeaseHolder | null, dataDir: string, socketPath: string) {
  if (!holder) {
    return `Something else is using ${socketPath}. Remove it if no Agent Desk is running on ${dataDir}.`
  }
  const since = holder.startedAt ? `, started ${new Date(holder.startedAt).toLocaleString()}` : ''
  return [
    `Another Agent Desk (pid ${holder.pid}, ${holder.role}${since}) is already using ${dataDir}.`,
    `Two processes writing one database make each other's writes fail. Stop it first (kill ${holder.pid}),`,
    'or give this one its own folder: AGENT_DESK_DATA=~/.agentone-dev bun run dev',
  ].join('\n')
}
