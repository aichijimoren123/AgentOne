import { mkdirSync, unlinkSync } from 'node:fs'
import { hostname as machineName } from 'node:os'
import { join, resolve } from 'node:path'
import { getAgentDir, ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { AdminCodeNotice } from './auth/admin.ts'
import { createApp, type Identity } from './app.ts'
import { isolateDeskEnv } from './desk-env.ts'
import { expandHome } from './projects/folders.ts'
import { defaultDataDir, migrateLegacyData } from './db/data-dir.ts'
import { acquireLease, describeHolder } from './db/lease.ts'
import { registerDemoModel } from './agent/demo.ts'
import { createGateway } from './link/gateway.ts'
import { connectToHub, loadLinkConfig, requestJoin, saveLinkConfig, type HubLink } from './link/terminal-link.ts'
import { serverPort, webPort } from './http/ports.ts'
import type { ShellManager } from './shells/shells.ts'
import { VERSION } from './types.ts'

/**
 * Three ways to run (docs/plan/hub-and-terminals.md):
 *   bun src/index.ts                         standalone desk (default; what `bun run dev` starts)
 *   bun src/index.ts hub                     the hub phones and browsers use
 *   bun src/index.ts terminal join <hub>     join a hub once, with a code shown here
 *   bun src/index.ts terminal                run as a terminal of that hub (no listening port)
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

const [role, action, target] = process.argv.slice(2)

// Before anything opens the database (the legacy copy included): one desk process per data folder.
if (role === undefined || role === 'hub' || (role === 'terminal' && action === undefined)) {
  await holdDataFolder(role === 'hub' ? 'hub' : 'desk', role ?? 'standalone')
}
reportLegacyData()

if (role === 'hub') await runHub()
else if (role === 'terminal' && action === 'join') await joinHub(target)
else if (role === 'terminal') await runTerminal()
else if (role === undefined) await runStandalone()
else {
  console.error(`Unknown command "${process.argv.slice(2).join(' ')}". Use: hub | terminal join <hub> | terminal`)
  process.exit(2)
}

async function runStandalone() {
  const { modelRuntime, extraModels, models } = await loadModels()
  const { app, shells } = createApp({
    dataDir,
    defaultWorkspace: workspace,
    modelRuntime,
    agentDir,
    extraModels,
    onPairingCode(code) {
      printBox([
        'Agent Desk',
        `server   http://127.0.0.1:${port}`,
        `web      ${webUrl}`,
        `sqlite   ${join(dataDir, 'agent-desk.sqlite')}`,
        `pi       ${agentDir}`,
        modelsLine(models),
        '',
        ...pairingLines(code),
      ])
    },
    onAdminCode: printAdminCode,
  })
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
  const publicUrl = desk.AGENT_DESK_PUBLIC_URL ?? `http://127.0.0.1:${port}`
  const gateway = createGateway({
    dataDir,
    webDir,
    onPairingCode(code) {
      printBox([
        'Agent Desk hub',
        `server   http://127.0.0.1:${port}`,
        `web      ${webUrl}`,
        `sqlite   ${join(dataDir, 'agent-desk-hub.sqlite')}`,
        '',
        ...pairingLines(code),
        '',
        'Add a terminal: on that machine run',
        `    bun apps/server/src/index.ts terminal join ${publicUrl}`,
      ])
    },
    onAdminCode: printAdminCode,
    onJoinRequest({ label, platform }) {
      console.log(`terminal "${label}" (${platform || 'unknown'}) asked to join; enter the code its screen shows.`)
    },
  })
  exitOnSignals()

  Bun.serve({
    port,
    hostname,
    idleTimeout: 60,
    fetch: gateway.fetch,
    websocket: gateway.websocket,
  })
}

async function joinHub(hub: string | undefined) {
  if (!hub) {
    console.error('Usage: bun src/index.ts terminal join <hub address>   e.g. https://desk.example.com')
    process.exit(2)
  }
  const label = desk.AGENT_DESK_NAME ?? machineName().replace(/\.local$/, '')
  try {
    const config = await requestJoin({
      hub,
      label,
      platform,
      version: VERSION,
      onCode(code) {
        printBox([
          'Join an Agent Desk hub',
          `hub      ${hub}`,
          `name     ${label}`,
          '',
          'Enter this code in the hub: Settings → Devices → Add terminal',
          '',
          `    ${code}`,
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
  if (!config) {
    console.error(`This machine has not joined a hub yet. Run: bun apps/server/src/index.ts terminal join <hub>`)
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

function pairingLines(code: string) {
  return [
    'One-time pairing code',
    '',
    `    ${code}`,
    '',
    'Expires in 10 minutes. Works once.',
    'A new code is printed when this one is used or expires.',
  ]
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
