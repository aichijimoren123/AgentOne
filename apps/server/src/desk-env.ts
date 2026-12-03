/**
 * The desk's own settings: every `AGENT_DESK_*` variable (ports, data folder, workspace, shell, …), and
 * `PORT` when it is the server port. They come from the repo-root `.env` (`bun --env-file`) or from the
 * shell that started the desk, and configure this process only.
 *
 * Everything the desk starts inherits its environment: the agent's commands (pi's bash tool copies
 * `process.env`), terminals, tasks and MCP servers. Left in place, a project that is itself an Agent Desk
 * checkout would run its own `bun run dev` on this desk's ports and data folder. So the server calls
 * `isolateDeskEnv()` before anything else: the settings move out of `process.env`, and the desk reads them
 * through `deskEnv()` from then on.
 *
 * `Bun.spawn` without an `env` option still hands the child the environment the process started with,
 * deletions or not. Anything that runs user or agent code passes `env` explicitly.
 */

export type Env = Record<string, string | undefined>

const PREFIX = 'AGENT_DESK_'

/** Moves the desk's settings out of `env`, in place, and returns them. */
export function takeDeskEnv(env: Env): Env {
  const taken: Env = {}
  for (const name of Object.keys(env)) {
    if (!name.startsWith(PREFIX)) continue
    taken[name] = env[name]
    delete env[name]
  }
  // `PORT` is an older alias for the server port, read only when AGENT_DESK_SERVER_PORT is not set
  // (http/ports.ts). Then it is this desk's port; otherwise it belongs to whoever set it.
  if (!taken.AGENT_DESK_SERVER_PORT && env.PORT !== undefined) {
    taken.PORT = env.PORT
    delete env.PORT
  }
  return taken
}

let isolated: Readonly<Env> | null = null

/** Server startup, before anything is spawned. Calling it again returns what the first call took. */
export function isolateDeskEnv(): Readonly<Env> {
  isolated ??= Object.freeze(takeDeskEnv(process.env))
  return isolated
}

/** Where the desk reads its settings: what `isolateDeskEnv` took, or `process.env` before that (tests, scripts). */
export function deskEnv(): Env {
  return isolated ?? process.env
}
