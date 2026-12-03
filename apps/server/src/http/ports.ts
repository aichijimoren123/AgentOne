import { deskEnv } from '../desk-env.ts'

/**
 * Local ports, shared by the server and the Vite shell (apps/web/vite.config.ts reads the same names).
 * Set them once in the repo-root `.env` (see `.env.example`); shell variables still win.
 */
export const DEFAULT_WEB_PORT = 3100
export const DEFAULT_SERVER_PORT = 3110

function readPort(name: string, raw: string | undefined, fallback: number) {
  if (raw === undefined || raw.trim() === '') return fallback
  const port = Number(raw)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`${name} must be a port number between 1 and 65535 (got "${raw}").`)
  }
  return port
}

/** The API server port. `PORT` is kept as an older alias. */
export function serverPort(env: Record<string, string | undefined> = deskEnv()) {
  const name = env.AGENT_DESK_SERVER_PORT ? 'AGENT_DESK_SERVER_PORT' : 'PORT'
  return readPort(name, env.AGENT_DESK_SERVER_PORT || env.PORT, DEFAULT_SERVER_PORT)
}

/** The port the web UI (Vite dev server) listens on. */
export function webPort(env: Record<string, string | undefined> = deskEnv()) {
  return readPort('AGENT_DESK_WEB_PORT', env.AGENT_DESK_WEB_PORT, DEFAULT_WEB_PORT)
}

/** Browser origins allowed by CORS: `AGENT_DESK_ORIGINS`, or the local web UI on its port. */
export function allowedOrigins(env: Record<string, string | undefined> = deskEnv()) {
  const port = webPort(env)
  return (env.AGENT_DESK_ORIGINS ?? `http://127.0.0.1:${port},http://localhost:${port}`)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
}
