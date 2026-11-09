/**
 * Starts the local Hono server and the Vite shell together.
 * Both processes share this terminal; Ctrl+C stops them.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const shared = {
  cwd: root,
  stdout: 'inherit' as const,
  stderr: 'inherit' as const,
  env: process.env,
}

const server = Bun.spawn(['bun', 'run', 'dev:server'], shared)
const web = Bun.spawn(['bun', 'run', 'dev:web'], shared)

let stopping = false

async function stop(code = 0) {
  if (stopping) return
  stopping = true
  server.kill()
  web.kill()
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
