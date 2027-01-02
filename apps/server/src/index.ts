import { existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { hostname as machineName } from 'node:os'
import { join, resolve } from 'node:path'
import { getAgentDir, ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { Database } from 'bun:sqlite'
import type { AdminCodeNotice } from './auth/admin.ts'
import type { PasswordResetNotice } from './auth/account-auth.ts'
import {
  getOwnerUser,
  hashPassword,
  issuePasswordResetCode,
  normalizeEmail,
  setUserPassword,
  validatePassword,
} from './auth/account-store.ts'
import { createApp, type Identity } from './app.ts'
import { isolateDeskEnv } from './desk-env.ts'
import { expandHome } from './projects/folders.ts'
import { defaultDataDir, migrateLegacyData } from './db/data-dir.ts'
import { openDatabase, openHubDatabase } from './db/database.ts'
import { acquireLease, describeHolder } from './db/lease.ts'
import { registerDemoModel } from './runtimes/pi/demo.ts'
import { createGateway } from './link/gateway.ts'
import {
  bindWithCode,
  connectToHub,
  loadLinkConfig,
  mcpOAuthCallbackUrl,
  requestJoin,
  saveLinkConfig,
  type HubLink,
} from './link/terminal-link.ts'
import { serverPort, webPort } from './http/ports.ts'
import type { ShellManager } from './shells/shells.ts'
import { VERSION } from './types.ts'

/**
 * Entry points:
 *   bun src/index.ts                                  standalone desk (default; what `bun run dev` starts)
 *   bun src/index.ts hub                              the hub phones and browsers use
 *   bun src/index.ts terminal join <hub> --code CODE  bind this host using a hub-generated code
 *   bun src/index.ts terminal                         run as a terminal of that hub (no listening port)
 *   bun src/index.ts auth reset-code <email>          mint a one-time password reset code
 *   bun src/index.ts auth set-password <email>        set a user's password directly on the server
 */

// First: the desk's own settings leave process.env, so the agent, terminals and tasks never inherit them.
const desk = isolateDeskEnv()
const port = serverPort()
const hostname = process.env.HOST ?? '0.0.0.0'
const dataDir = defaultDataDir()
const legacyDataDir = join(import.meta.dir, '../../../data')
const webUrl = desk.AGENT_DESK_WEB ?? `http://127.0.0.1:${webPort()}`
const workspace = resolve(expandHome(desk.AGENT_DESK_WORKSPACE ?? join(import.meta.dir, '../../..')))
const agentDir = getAgentDir()
const platform = `${process.platform}-${process.arch}`

mkdirSync(dataDir, { recursive: true })
logUncaughtErrors()

const args = process.argv.slice(2)
const [role, action] = args

// Before anything opens the database (the legacy copy included): one long-running desk/hub process per data folder.
if (role === undefined || role === 'hub' || (role === 'terminal' && action === undefined)) {
  await holdDataFolder(role === 'hub' ? 'hub' : 'desk', role ?? 'standalone')
}
reportLegacyData()

if (role === 'hub') await runHub()
else if (role === 'terminal' && action === 'join') await joinHub(args.slice(2))
else if (role === 'terminal' && action === undefined) await runTerminal()
else if (role === 'auth' && action === 'reset-code') await runAuthResetCode(args.slice(2))
else if (role === 'auth' && action === 'set-password') await runAuthSetPassword(args.slice(2))
else if (role === undefined) await runStandalone()
else {
  const message =
    `Unknown command "${args.join(' ')}". ` +
    'Use: hub | terminal join <hub> --code <CODE> | terminal | auth reset-code <email> | auth set-password <email>'
  console.error(message)
  process.exit(2)
}

async function runStandalone() {
  const { modelRuntime, extraModels, models } = await loadModels()
  const { app, db, shells } = createApp({
    dataDir,
    defaultWorkspace: workspace,
    modelRuntime,
    agentDir,
    extraModels,
    publicUrl: desk.AGENT_DESK_PUBLIC_URL,
    onPasswordResetCode: printPasswordResetCode,
    onAdminCode: printAdminCode,
  })
  const owner = getOwnerUser(db)
  printBox([
    'Agent Desk',
    `server   http://127.0.0.1:${port}`,
    `web      ${webUrl}`,
    `sqlite   ${join(dataDir, 'agent-desk.sqlite')}`,
    `pi       ${agentDir}`,
    modelsLine(models),
    '',
    owner ? `owner    ${owner.email}` : `setup    open ${webUrl} to create the owner account`,
  ])
  endShellsOnExit(shells)
  exitOnSignals()

  Bun.serve({
    port,
    hostname,
    // Session streams ping every 15s; Bun's default 10s idle timeout would cut them between pings.
    idleTimeout: 60,
    fetch: app.fetch,
  })
}

async function runHub() {
  const webDir = desk.AGENT_DESK_WEB_DIR ?? join(import.meta.dir, '../../web/dist')
  const publicUrl = desk.AGENT_DESK_PUBLIC_URL
  const gateway = createGateway({
    dataDir,
    webDir,
    publicUrl,
    onAdminCode: printAdminCode,
    onPasswordResetCode: printPasswordResetCode,
    onJoinRequest({ label, platform }) {
      console.log(`terminal "${label}" (${platform || 'unknown'}) asked to join; enter the code in the hub.`)
    },
  })
  const owner = getOwnerUser(gateway.db)
  const displayUrl = publicUrl ?? webUrl
  printBox([
    'Agent Desk hub',
    `server   http://127.0.0.1:${port}`,
    `web      ${displayUrl}`,
    `sqlite   ${join(dataDir, 'agent-desk-hub.sqlite')}`,
    '',
    owner ? `owner    ${owner.email}` : `setup    open ${displayUrl} to create the owner account`,
    'host     sign in on the hub and click "Add host" to generate a --code command',
  ])
  exitOnSignals()

  Bun.serve({
    port,
    hostname,
    idleTimeout: 60,
    fetch: gateway.fetch,
    websocket: gateway.websocket,
  })
}

function parseJoinArgs(rest: string[]) {
  let hub: string | undefined
  let code: string | undefined
  let name: string | undefined
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    if (arg === '--code' || arg === '-c') {
      code = rest[++i]
    } else if (arg.startsWith('--code=')) {
      code = arg.slice('--code='.length)
    } else if (arg === '--name' || arg === '--label') {
      name = rest[++i]
    } else if (arg.startsWith('--name=')) {
      name = arg.slice('--name='.length)
    } else if (arg.startsWith('--label=')) {
      name = arg.slice('--label='.length)
    } else if (!arg.startsWith('-') && !hub) {
      hub = arg
    }
  }
  return { hub, code, name }
}

async function joinHub(rest: string[]) {
  const { hub, code, name } = parseJoinArgs(rest)
  if (!hub) {
    console.error('Usage: bun apps/server/src/index.ts terminal join <hub address> --code <CODE> [--name <label>]')
    process.exit(2)
  }
  const label = name?.trim() || desk.AGENT_DESK_NAME || machineName().replace(/\.local$/, '')
  try {
    if (code) {
      const bound = await bindWithCode({
        hub,
        code,
        label,
        platform,
        version: VERSION,
      })
      saveLinkConfig(dataDir, { hub: bound.hub, terminalId: bound.terminalId, token: bound.token })
      console.log(`Bound ${bound.label} to ${bound.hub}. Start it with: bun apps/server/src/index.ts terminal`)
      return
    }
    const config = await requestJoin({
      hub,
      label,
      platform,
      version: VERSION,
      onCode(printedCode) {
        printBox([
          'Join an Agent Desk hub',
          `hub      ${hub}`,
          `name     ${label}`,
          '',
          'Recommended: generate a --code command in the logged-in hub ("Add host").',
          'Or enter this fallback code in Settings -> Hosts -> Legacy code:',
          '',
          `    ${printedCode}`,
          '',
          'Expires in 10 minutes. Waiting…',
        ])
      },
    })
    saveLinkConfig(dataDir, config)
    console.log(`Joined ${config.hub} as ${label}. Start it with: bun apps/server/src/index.ts terminal`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

async function runTerminal() {
  const config = loadLinkConfig(dataDir)
  const msg =
    'This machine has not joined a hub yet. ' +
    'Run: bun apps/server/src/index.ts terminal join https://xbots.now --code <CODE>'
  if (!config) {
    console.error(msg)
    process.exit(2)
  }
  const { modelRuntime, extraModels, models } = await loadModels()
  const label = desk.AGENT_DESK_NAME ?? machineName().replace(/\.local$/, '')
  let link: HubLink | null = null
  const identity: Identity = 'link'
  const { app, shells } = createApp({
    dataDir,
    defaultWorkspace: workspace,
    modelRuntime,
    agentDir,
    extraModels,
    identity,
    // MCP sign-ins come back through the hub, so a phone never pastes a redirect (docs/plan/mcp-oauth-hub-callback.md).
    mcpOAuthCallbackUrl: () => mcpOAuthCallbackUrl(config),
    notify: (message) => link?.notify(message),
    // Asked from a browser through the hub: the code shows here, on the terminal it changes.
    onAdminCode: printAdminCode,
  })
  printBox([
    'Agent Desk terminal',
    `hub      ${config.hub}`,
    `sqlite   ${join(dataDir, 'agent-desk.sqlite')}`,
    `pi       ${agentDir}`,
    modelsLine(models),
    '',
    'No port is open here; the hub reaches this desk over the link.',
  ])
  link = connectToHub({
    hub: config.hub,
    token: config.token,
    fetch: (request) => app.fetch(request),
    label,
    platform,
    version: VERSION,
    onStatus(status, detail) {
      console.log(`link     ${status}${detail ? `: ${detail}` : ''}`)
      if (status === 'removed') process.exit(3)
    },
  })
  const stop = () => {
    link?.close()
    process.exit(0)
  }
  endShellsOnExit(shells)
  exitOnSignals(stop)
}

function parseAuthCliArgs(rest: string[]) {
  let email: string | undefined
  let target: 'auto' | 'hub' | 'desk' = 'auto'
  let passwordStdin = false
  for (const arg of rest) {
    if (arg === '--hub') target = 'hub'
    else if (arg === '--desk') target = 'desk'
    else if (arg === '--password-stdin') passwordStdin = true
    else if (!arg.startsWith('-') && !email) email = arg
  }
  return { email, target, passwordStdin }
}

function openAuthTargetDb(target: 'auto' | 'hub' | 'desk', email: string): { db: Database; label: string } {
  const hubPath = join(dataDir, 'agent-desk-hub.sqlite')
  const deskPath = join(dataDir, 'agent-desk.sqlite')
  const candidates: { kind: 'hub' | 'desk'; path: string }[] =
    target === 'hub'
      ? [{ kind: 'hub', path: hubPath }]
      : target === 'desk'
        ? [{ kind: 'desk', path: deskPath }]
        : [
            { kind: 'hub', path: hubPath },
            { kind: 'desk', path: deskPath },
          ]

  const opened: { kind: 'hub' | 'desk'; db: Database; path: string }[] = []
  for (const candidate of candidates) {
    if (!existsSync(candidate.path)) continue
    const db = candidate.kind === 'hub' ? openHubDatabase(dataDir) : openDatabase(dataDir, workspace)
    opened.push({ kind: candidate.kind, db, path: candidate.path })
  }
  if (opened.length === 0) {
    console.error(`No database found in ${dataDir}. Start the hub or desk and register an owner account first.`)
    process.exit(1)
  }
  for (const entry of opened) {
    const found = entry.db.query<{ id: string }, [string]>('SELECT id FROM users WHERE email = ?').get(email)
    if (found) {
      for (const other of opened) {
        if (other !== entry) other.db.close()
      }
      return { db: entry.db, label: entry.kind }
    }
  }
  for (const entry of opened) entry.db.close()
  console.error(`No account found for ${email} in ${dataDir}.`)
  process.exit(1)
}

async function runAuthResetCode(rest: string[]) {
  const { email: rawEmail, target } = parseAuthCliArgs(rest)
  const email = normalizeEmail(rawEmail)
  if (!email) {
    console.error('Usage: bun apps/server/src/index.ts auth reset-code <email> [--hub|--desk]')
    process.exit(2)
  }
  const { db } = openAuthTargetDb(target, email)
  try {
    const issued = issuePasswordResetCode(db, email, { replaceUnused: true })
    if (issued.status !== 'issued') {
      console.error(`No account found for ${email}.`)
      process.exit(1)
    }
    printPasswordResetCode({ email: issued.email, code: issued.code, expiresAt: issued.expiresAt })
  } finally {
    db.close()
  }
}

async function runAuthSetPassword(rest: string[]) {
  const { email: rawEmail, target, passwordStdin } = parseAuthCliArgs(rest)
  const email = normalizeEmail(rawEmail)
  if (!email) {
    console.error('Usage: bun apps/server/src/index.ts auth set-password <email> [--hub|--desk] [--password-stdin]')
    process.exit(2)
  }
  const { db } = openAuthTargetDb(target, email)
  try {
    const rawPassword = await readSecretPassword(passwordStdin)
    const validated = validatePassword(rawPassword)
    if (!validated.ok) {
      console.error(validated.error)
      process.exit(2)
    }
    const passwordHash = await hashPassword(validated.password)
    const updated = setUserPassword(db, email, passwordHash)
    if (!updated.ok) {
      console.error(`No account found for ${email}.`)
      process.exit(1)
    }
    console.log(`Password updated for ${updated.email}. Revoked ${updated.revokedSessionIds.length} active session(s).`)
  } finally {
    db.close()
  }
}

async function readSecretPassword(passwordStdin: boolean): Promise<string> {
  if (passwordStdin || !process.stdin.isTTY) {
    const text = await new Response(Bun.stdin.stream()).text()
    return text.replace(/[\r\n]+$/, '')
  }
  const first = await promptHidden('New password (min 8 characters): ')
  const confirm = await promptHidden('Confirm new password: ')
  if (first !== confirm) {
    console.error('Passwords do not match.')
    process.exit(2)
  }
  return first
}

function promptHidden(prompt: string): Promise<string> {
  return new Promise((resolvePrompt) => {
    process.stdout.write(prompt)
    const stdin = process.stdin
    const wasRaw = stdin.isRaw
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    let value = ''
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(Boolean(wasRaw))
          stdin.pause()
          stdin.removeListener('data', onData)
          process.stdout.write('\n')
          resolvePrompt(value)
          return
        }
        if (ch === '\u0003') {
          stdin.setRawMode(Boolean(wasRaw))
          process.stdout.write('\n')
          process.exit(130)
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1)
        } else {
          value += ch
        }
      }
    }
    stdin.on('data', onData)
  })
}

/**
 * A desk and its terminal role share `agent-desk.sqlite` (`desk`); the hub has its own database (`hub`).
 * Exits when another process holds it: two writers on one SQLite file make each other's writes fail.
 */
async function holdDataFolder(name: 'desk' | 'hub', label: string) {
  const result = await acquireLease({ dataDir, name, role: label })
  if (!result.ok) {
    console.error(describeHolder(result.holder, dataDir, result.socketPath))
    process.exit(2)
  }
  const { socketPath } = result.lease
  // The OS closes the listener whatever ends the process; removing the file just saves the next start a probe.
  process.on('exit', () => {
    try {
      unlinkSync(socketPath)
    } catch {}
  })
}

/**
 * Bun ends the process on an unhandled rejection or an error thrown from a timer or event callback.
 * Every chat goes down with it, for what is usually one failed write in one of them. Nothing
 * restarts the desk, so it logs the error and carries on; the code that failed recovers on its own
 * path (a turn settles, a timer re-arms).
 */
function logUncaughtErrors() {
  process.on('unhandledRejection', (reason) => console.error('unhandled rejection (the desk keeps running):', reason))
  process.on('uncaughtException', (error) => console.error('uncaught exception (the desk keeps running):', error))
}

/** Terminals opened from the browser end with the desk, not linger as orphans. */
function endShellsOnExit(shells: ShellManager) {
  process.on('exit', () => shells.disposeNow())
}

/**
 * Ends the process on SIGINT, SIGTERM and SIGHUP through `process.exit`, so 'exit' listeners run.
 * Installed whatever else listens: pi loads `proper-lockfile`, whose `signal-exit` listens to these
 * signals too and, when it is the only listener, sends the signal again to kill the process.
 * `bun --watch` delivers a SIGTERM on every reload, so an edit to the server killed it (exit 143)
 * and `bun run dev` went down with it.
 */
function exitOnSignals(stop: () => void = () => process.exit(0)) {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop)
}

async function loadModels() {
  // Same credentials and model catalog as the `pi` CLI (~/.pi/agent/auth.json, models.json, API key env vars).
  const modelRuntime = await ModelRuntime.create()
  const extraModels = desk.AGENT_DESK_DEMO === '1' ? registerDemoModel(modelRuntime) : []
  const available = await modelRuntime.getAvailable()
  return { modelRuntime, extraModels, models: available.length + extraModels.length }
}

function modelsLine(count: number) {
  return count > 0 ? `models   ${count} available` : 'models   none: run `pi` and /login, or set an API key'
}

function reportLegacyData() {
  const result = migrateLegacyData(legacyDataDir, dataDir)
  if (result.kind === 'migrated') {
    printBox([
      'Data moved',
      `from     ${result.from}`,
      `to       ${dataDir}`,
      `copied   ${result.files.join(', ')}`,
      '',
      'The old folder is kept as a backup; the desk reads only the new one now.',
    ])
  } else if (result.kind === 'conflict') {
    printBox([
      'Two data folders',
      `using    ${dataDir}`,
      `ignored  ${result.from}`,
      '',
      'Both hold a database, so nothing was copied. To use the old one instead, stop the desk,',
      `move ${dataDir} aside, and start again.`,
    ])
  }
}

function printPasswordResetCode({ email, code, expiresAt }: PasswordResetNotice) {
  const minutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60_000))
  printBox([
    'One-time password reset code',
    '',
    `account  ${email}`,
    '',
    `    ${code}`,
    '',
    `Expires in ${minutes} minutes. Single use.`,
    'Enter this on the login page under "Forgot password?".',
  ])
}

function printAdminCode({ code, device, operation }: AdminCodeNotice) {
  printBox([
    'Admin confirmation',
    '',
    `device   ${device}`,
    `wants to ${operation}`,
    '',
    `    ${code}`,
    '',
    'Enter it on that device to allow this one change.',
    'Expires in 5 minutes. Ignore it if you did not ask.',
  ])
}

function printBox(lines: string[]) {
  const width = Math.max(...lines.map((line) => line.length)) + 2
  const bar = '─'.repeat(width)
  console.log(`┌${bar}┐`)
  for (const line of lines) console.log(`│ ${line.padEnd(width - 1)}│`)
  console.log(`└${bar}┘`)
}
