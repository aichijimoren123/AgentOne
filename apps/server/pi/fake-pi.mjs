// Deterministic Pi RPC stand-in. It never calls a model.
// Prompt emits one gated bash confirmation. Approval executes a fake result.
// Denial and abort do not execute.
let entries = []
let leaf = null
let waiting = null
let executed = false
let streaming = false
const pending = new Map()

function send(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

function entry(message) {
  const id = `ent_${entries.length + 1}`
  const row = { type: 'message', id, parentId: leaf, timestamp: new Date().toISOString(), message }
  entries.push(row)
  leaf = id
  send({ type: 'entry_appended', entry: row })
  return row
}

function respond(command, data) {
  const id = command.id
  send({ id, type: 'response', command: command.type, success: true, data })
}

process.stdin.setEncoding('utf8')
let buffer = ''
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let index = buffer.indexOf('\n')
  while (index !== -1) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (line) handle(JSON.parse(line))
    index = buffer.indexOf('\n')
  }
})

function handle(command) {
  if (command.type === 'extension_ui_response') {
    const waiter = waiting
    waiting = null
    streaming = false
    if (!waiter) return
    const confirmed = command.confirmed === true
    if (confirmed) {
      executed = true
      send({
        type: 'tool_execution_update',
        toolCallId: 'call_bash',
        toolName: 'bash',
        partialResult: { content: [{ type: 'text', text: 'EXECUTED' }] },
      })
      send({
        type: 'tool_execution_end',
        toolCallId: 'call_bash',
        toolName: 'bash',
        isError: false,
        result: { content: [{ type: 'text', text: 'EXECUTED' }] },
      })
      entry({
        role: 'toolResult',
        toolName: 'bash',
        toolCallId: 'call_bash',
        isError: false,
        content: [{ type: 'text', text: 'EXECUTED' }],
      })
    } else {
      send({
        type: 'tool_execution_end',
        toolCallId: 'call_bash',
        toolName: 'bash',
        isError: true,
        result: { content: [{ type: 'text', text: 'blocked' }] },
      })
      entry({
        role: 'toolResult',
        toolName: 'bash',
        toolCallId: 'call_bash',
        isError: true,
        content: [{ type: 'text', text: 'blocked' }],
      })
    }
    send({ type: 'agent_settled', aborted: false })
    return
  }

  if (command.type === 'get_state') {
    respond(command, {
      thinkingLevel: 'off',
      isStreaming: streaming,
      isCompacting: false,
      steeringMode: 'one-at-a-time',
      followUpMode: 'one-at-a-time',
      sessionFile: '/tmp/fake-session.jsonl',
      sessionId: 'fake',
      autoCompactionEnabled: false,
      messageCount: entries.length,
      pendingMessageCount: 0,
    })
    return
  }
  if (command.type === 'get_commands') {
    respond(command, { commands: [{ name: 'desk-gate', source: 'extension', description: 'marker' }] })
    return
  }
  if (command.type === 'get_entries') {
    const since = command.since
    const start = since ? entries.findIndex((item) => item.id === since) + 1 : 0
    respond(command, { entries: entries.slice(Math.max(0, start)), leafId: leaf })
    return
  }
  if (command.type === 'clear_queue') {
    respond(command, { steering: [], followUp: [] })
    return
  }
  if (command.type === 'abort') {
    if (waiting) {
      waiting = null
      send({
        type: 'tool_execution_end',
        toolCallId: 'call_bash',
        toolName: 'bash',
        isError: true,
        result: { content: [{ type: 'text', text: 'aborted' }] },
      })
    }
    streaming = false
    send({ type: 'agent_settled', aborted: true })
    respond(command, undefined)
    return
  }
  if (command.type === 'prompt') {
    streaming = true
    respond(command, { disposition: 'started' })
    send({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: 'Looking.' },
    })
    entry({ role: 'user', content: command.message })
    entry({
      role: 'assistant',
      content: [
        { type: 'text', text: 'Looking.' },
        { type: 'toolCall', id: 'call_bash', name: 'bash', arguments: { command: 'echo hi', cwd: process.cwd() } },
      ],
    })
    send({ type: 'tool_execution_start', toolCallId: 'call_bash', toolName: 'bash', args: { command: 'echo hi' } })
    const id = 'confirm_1'
    waiting = id
    send({
      type: 'extension_ui_request',
      id,
      method: 'confirm',
      title: 'Allow bash once?',
      message: JSON.stringify({ command: 'echo hi', cwd: process.cwd() }),
      timeout: 120000,
    })
    return
  }
  respond(command, {})
}
