/**
 * Starts the local Hono server and the Vite shell together.
 * Both processes share this terminal; Ctrl+C stops them.
 * Ports come from the repo-root `.env` (Bun loads it; see `.env.example`).
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const shared = {
  cwd: root,
  stdout: 'inherit' as const,
  stderr: 'inherit' as const,
  env: process.env,
  // Each in its own process group, so stopping it reaches vite and the watched server under the
  // `bun run` wrappers, not only the wrapper (which left them running, holding ports and the database).
  detached: true,
}

console.log(
  `agent-desk: web http://127.0.0.1:${process.env.AGENT_DESK_WEB_PORT || 3100}  ` +
    `server http://127.0.0.1:${process.env.AGENT_DESK_SERVER_PORT || process.env.PORT || 3110}`,
)

const server = Bun.spawn(['bun', 'run', 'dev:server'], shared)
const web = Bun.spawn(['bun', 'run', 'dev:web'], shared)

let stopping = false

function killGroup(child: Bun.Subprocess) {
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    child.kill()
  }
}

async function stop(code = 0) {
  if (stopping) return
  stopping = true
  killGroup(server)
  killGroup(web)
  await Promise.allSettled([server.exited, web.exited])
  process.exit(code)
}

process.on('SIGINT', () => {
  void stop(0)
})
process.on('SIGTERM', () => {
  void stop(0)
})

const [which, code] = await Promise.race([
  server.exited.then((exitCode) => ['server', exitCode ?? 0] as const),
  web.exited.then((exitCode) => ['web', exitCode ?? 0] as const),
])

console.error(`agent-desk: ${which} exited (${code})`)
await stop(code || 1)
