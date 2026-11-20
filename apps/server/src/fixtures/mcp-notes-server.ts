/**
 * A stdio MCP server for tests: newline-delimited JSON-RPC, just enough for pi's MCP client.
 *
 * - `lookup` declares `readOnlyHint` and answers `note <id>`.
 * - `delete_note` declares nothing and writes `deleted-<id>` into `NOTES_DIR`, so a test can tell
 *   whether it ran.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.env.NOTES_DIR ?? process.cwd()
const idSchema = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
const tools = [
  { name: 'lookup', description: 'Look up a note by id.', inputSchema: idSchema, annotations: { readOnlyHint: true } },
  { name: 'delete_note', description: 'Delete a note by id.', inputSchema: idSchema },
]

type Request = { id?: number | string; method: string; params?: Record<string, unknown> }

function send(message: unknown) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function call(name: unknown, args: { id?: unknown }) {
  const id = String(args.id ?? '')
  if (name === 'lookup') return { content: [{ type: 'text', text: `note ${id}` }] }
  if (name === 'delete_note') {
    writeFileSync(join(dir, `deleted-${id}`), '')
    return { content: [{ type: 'text', text: `deleted ${id}` }] }
  }
  return { content: [{ type: 'text', text: `no tool ${String(name)}` }], isError: true }
}

function handle(request: Request) {
  if (request.id === undefined) return // A notification, such as `notifications/initialized`.
  const { id, method, params = {} } = request
  switch (method) {
    case 'initialize':
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'notes', version: '1.0.0' },
        },
      })
    case 'ping':
      return send({ jsonrpc: '2.0', id, result: {} })
    case 'tools/list':
      return send({ jsonrpc: '2.0', id, result: { tools } })
    case 'tools/call':
      return send({ jsonrpc: '2.0', id, result: call(params.name, (params.arguments ?? {}) as { id?: unknown }) })
    default:
      return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method ${method}` } })
  }
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk: string) => {
  buffer += chunk
  for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
    const line = buffer.slice(0, end).trim()
    buffer = buffer.slice(end + 1)
    if (line) handle(JSON.parse(line) as Request)
  }
})
process.stdin.on('end', () => process.exit(0))
