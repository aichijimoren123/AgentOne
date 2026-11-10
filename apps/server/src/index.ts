import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createApp } from './app.ts'

const port = Number(process.env.PORT ?? 8791)
const hostname = process.env.HOST ?? '0.0.0.0'
const dataDir = process.env.AGENT_DESK_DATA ?? join(import.meta.dir, '../../../data')
const webUrl = process.env.AGENT_DESK_WEB ?? 'http://127.0.0.1:43123'

if (!Number.isInteger(port) || port <= 0) {
  throw new Error('PORT must be a positive integer.')
}

mkdirSync(dataDir, { recursive: true })

const { app } = createApp({
  dataDir,
  onPairingCode(code) {
    printBanner(code)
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
  const lines = [
    'Agent Desk',
    `server   http://127.0.0.1:${port}`,
    `web      ${webUrl}`,
    `sqlite   ${join(dataDir, 'agent-desk.sqlite')}`,
    '',
    'One-time pairing code',
    '',
    `    ${code}`,
    '',
    'Expires in 10 minutes. Works once.',
    'A new code is printed when this one is used or expires.',
  ]
  const width = Math.max(...lines.map((line) => line.length)) + 2
  const bar = '─'.repeat(width)
  console.log(`┌${bar}┐`)
  for (const line of lines) console.log(`│ ${line.padEnd(width - 1)}│`)
  console.log(`└${bar}┘`)
}
