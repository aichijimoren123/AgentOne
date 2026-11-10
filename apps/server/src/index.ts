import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getAgentDir, ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from './app.ts'
import { expandHome } from './agent.ts'
import { registerDemoModel } from './demo.ts'

const port = Number(process.env.PORT ?? 3010)
const hostname = process.env.HOST ?? '0.0.0.0'
const dataDir = process.env.AGENT_DESK_DATA ?? join(import.meta.dir, '../../../data')
const webUrl = process.env.AGENT_DESK_WEB ?? 'http://127.0.0.1:3000'
const workspace = resolve(expandHome(process.env.AGENT_DESK_WORKSPACE ?? join(import.meta.dir, '../../..')))
const agentDir = getAgentDir()

if (!Number.isInteger(port) || port <= 0) {
  throw new Error('PORT must be a positive integer.')
}

mkdirSync(dataDir, { recursive: true })

// Same credentials and model catalog as the `pi` CLI (~/.pi/agent/auth.json, models.json, API key env vars).
const modelRuntime = await ModelRuntime.create()
const extraModels = process.env.AGENT_DESK_DEMO === '1' ? registerDemoModel(modelRuntime) : []
const available = await modelRuntime.getAvailable()

const { app } = createApp({
  dataDir,
  defaultWorkspace: workspace,
  modelRuntime,
  agentDir,
  extraModels,
  onPairingCode(code) {
    printBanner(code)
  },
  onAdminCode({ code, device, operation }) {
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
  },
})

Bun.serve({
  port,
  hostname,
  // Session streams ping every 15s; Bun's default 10s idle timeout would cut them between pings.
  idleTimeout: 60,
  fetch: app.fetch,
})

function printBanner(code: string) {
  const models = available.length + extraModels.length
  const lines = [
    'Agent Desk',
    `server   http://127.0.0.1:${port}`,
    `web      ${webUrl}`,
    `sqlite   ${join(dataDir, 'agent-desk.sqlite')}`,
    `pi       ${agentDir}`,
    models > 0
      ? `models   ${models} available`
      : 'models   none: run `pi` and /login, or set an API key',
    '',
    'One-time pairing code',
    '',
    `    ${code}`,
    '',
    'Expires in 10 minutes. Works once.',
    'A new code is printed when this one is used or expires.',
  ]
  printBox(lines)
}

function printBox(lines: string[]) {
  const width = Math.max(...lines.map((line) => line.length)) + 2
  const bar = '─'.repeat(width)
  console.log(`┌${bar}┐`)
  for (const line of lines) console.log(`│ ${line.padEnd(width - 1)}│`)
  console.log(`└${bar}┘`)
}
