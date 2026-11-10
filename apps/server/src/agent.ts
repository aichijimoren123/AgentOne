import type { Database } from 'bun:sqlite'
import {
  appendMessageContent,
  completeMessage,
  getMessage,
  getSession,
  hasPendingTool,
  insertMessage,
  listMessages,
  resolveToolMessage,
  setSessionStatus,
} from './db.ts'
import type { Hub } from './hub.ts'
import type { Decision, MessageDTO, ModelId, SessionDTO } from './types.ts'

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

type AgentOptions = {
  db: Database
  hub: Hub
  delayMs: number
}

export function createAgent({ db, hub, delayMs }: AgentOptions) {
  const running = new Set<string>()
  const aborted = new Set<string>()
  const waiters = new Map<string, (decision: Decision) => void>()

  function publishMessage(message: MessageDTO) {
    hub.publish(message.sessionId, { type: 'message', message })
  }

  function publishSession(session: SessionDTO | null) {
    if (!session) return
    hub.publish(session.id, { type: 'session', session })
  }

  async function streamInto(sessionId: string, messageId: string, text: string) {
    for (const delta of chunkText(text)) {
      if (aborted.has(sessionId)) return
      appendMessageContent(db, messageId, delta)
      hub.publish(sessionId, { type: 'token', messageId, delta })
      await sleep(delayMs)
    }
    const message = completeMessage(db, messageId)
    if (message) publishMessage(message)
  }

  async function writeCoda(sessionId: string, decision: Decision, command: string, model: ModelId) {
    const message = insertMessage(db, {
      sessionId,
      role: 'assistant',
      content: '',
      status: 'streaming',
    })
    publishMessage(message)
    await streamInto(sessionId, message.id, codaText(decision, command, model))
  }

  async function runTurn(sessionId: string, userText: string, model: ModelId, cwd: string) {
    try {
      const command = inferCommand(userText)
      const opening = insertMessage(db, {
        sessionId,
        role: 'assistant',
        content: '',
        status: 'streaming',
      })
      publishMessage(opening)
      await streamInto(sessionId, opening.id, beforeText(userText, cwd))

      const tool = insertMessage(db, {
        sessionId,
        role: 'tool',
        content: '',
        toolName: 'shell',
        toolInput: { command, cwd },
        toolStatus: 'pending',
        status: 'pending',
      })
      const decision = await new Promise<Decision>((resolve) => {
        waiters.set(tool.id, resolve)
        publishMessage(tool)
      })
      waiters.delete(tool.id)

      const output = decision === 'approve' ? fakeOutput(command) : 'Not run.'
      const resolved = resolveToolMessage(db, tool.id, decision === 'approve' ? 'approved' : 'denied', output)
      if (resolved) publishMessage(resolved)
      await writeCoda(sessionId, decision, command, model)
      publishSession(setSessionStatus(db, sessionId, 'settled'))
    } catch (error) {
      console.error('mock agent failed', error)
      const session = getSession(db, sessionId)
      if (session?.status === 'working') publishSession(setSessionStatus(db, sessionId, 'settled'))
    } finally {
      running.delete(sessionId)
    }
  }

  return {
    isBusy(sessionId: string) {
      return running.has(sessionId) || hasPendingTool(db, sessionId)
    },
    abort(sessionId: string) {
      aborted.add(sessionId)
      for (const [toolId, waiter] of waiters) {
        const message = getMessage(db, toolId)
        if (message?.sessionId !== sessionId) continue
        waiters.delete(toolId)
        waiter('deny')
      }
      for (const message of listMessages(db, sessionId)) {
        if (message.role === 'tool' && message.toolStatus === 'pending') {
          const resolved = resolveToolMessage(db, message.id, 'denied', 'Aborted. The tool was not run.')
          if (resolved) publishMessage(resolved)
        }
      }
      const session = setSessionStatus(db, sessionId, 'settled')
      if (session) publishSession(session)
      running.delete(sessionId)
      return { ok: true as const }
    },
    startTurn(sessionId: string, userText: string, model: ModelId) {
      const session = getSession(db, sessionId)
      if (!session) throw new HttpError(404, 'Session not found.')
      if (hasPendingTool(db, sessionId)) {
        throw new HttpError(409, 'Approve or deny the shell call before sending another message.')
      }
      if (running.has(sessionId)) {
        throw new HttpError(409, 'The mock agent is still writing in this session.')
      }

      running.add(sessionId)
      try {
        const userMessage = insertMessage(db, {
          sessionId,
          role: 'user',
          content: userText,
          status: 'complete',
        })
        const title = session.title === 'New chat' ? titleFromPrompt(userText) : undefined
        const next = setSessionStatus(db, sessionId, 'working', title)
        if (next) publishSession(next)
        void runTurn(sessionId, userText, model, session.workspacePath)
        return { session: next ?? session, userMessage }
      } catch (error) {
        running.delete(sessionId)
        throw error
      }
    },
    decide(toolId: string, decision: Decision, model: ModelId) {
      const message = getMessage(db, toolId)
      if (!message || message.role !== 'tool') throw new HttpError(404, 'Tool call not found.')
      if (message.toolStatus !== 'pending') {
        throw new HttpError(409, 'That tool call is no longer waiting.')
      }

      const waiter = waiters.get(toolId)
      if (waiter) {
        waiters.delete(toolId)
        waiter(decision)
        return { ok: true as const, resumed: 'live' as const }
      }

      const command = message.toolInput?.command ?? 'bun test'
      const output = decision === 'approve' ? fakeOutput(command) : 'Not run.'
      const resolved = resolveToolMessage(
        db,
        toolId,
        decision === 'approve' ? 'approved' : 'denied',
        output,
      )
      if (!resolved) throw new HttpError(409, 'That tool call is no longer waiting.')
      publishMessage(resolved)
      void (async () => {
        running.add(message.sessionId)
        try {
          await writeCoda(message.sessionId, decision, command, model)
          publishSession(setSessionStatus(db, message.sessionId, 'settled'))
        } finally {
          running.delete(message.sessionId)
        }
      })()
      return { ok: true as const, resumed: 'seeded' as const }
    },
  }
}

export type Agent = ReturnType<typeof createAgent>

export function inferCommand(text: string) {
  const lower = text.toLowerCase()
  if (/\bgit\b/.test(lower)) return 'git status --short'
  if (/install|依赖|安装/.test(lower)) return 'bun install'
  if (/typecheck|tsc/.test(lower)) return 'bunx tsc -b --pretty false'
  if (/\blint\b/.test(lower)) return 'bun run lint'
  if (/\bbuild\b/.test(lower)) return 'bun run build'
  return 'bun test'
}

export function chunkText(text: string) {
  if (!text) return []
  const parts = text.split(/(\s+)/)
  const chunks: string[] = []
  let buffer = ''
  for (const part of parts) {
    buffer += part
    if (buffer.length >= 14) {
      chunks.push(buffer)
      buffer = ''
    }
  }
  if (buffer) chunks.push(buffer)
  return chunks
}

function titleFromPrompt(text: string) {
  const title = text.trim().replace(/\s+/g, ' ')
  if (title.length <= 48) return title
  return `${title.slice(0, 47)}…`
}

function beforeText(userText: string, cwd: string) {
  const clipped = clip(userText)
  return [
    `I am going to run a shell command in \`${cwd}\`. Nothing starts until you approve it.`,
    '',
    '**You asked**',
    '',
    clipped,
    '',
  ].join('\n')
}

function codaText(decision: Decision, command: string, model: ModelId) {
  if (decision === 'deny') {
    return [
      `Denied. I did not run \`${command}\`.`,
      '',
      'Tell me what to do instead, or send a narrower request.',
      '',
    ].join('\n')
  }
  if (model === 'desk-mock-mini') {
    return `Approved. Mock output is in the card above. \`${command}\` did not run on this machine.\n`
  }
  return [
    `Approved. The mock runner returned output for \`${command}\` and did not start a process on this machine.`,
    '',
    '| Check | Result |',
    '| --- | --- |',
    '| exit | 0 |',
    `| command | \`${command}\` |`,
    '| live shell | not connected in v1 |',
    '',
    'The same card is the gate a real agent will hit. [Bun](https://bun.sh) is the runtime this desk expects locally.',
    '',
  ].join('\n')
}

function fakeOutput(command: string) {
  if (command.startsWith('bun test')) {
    return [
      'apps/server/src/app.test.ts:',
      '  pairing rejects a reused code',
      '  approve resumes the mock stream',
      '',
      ' 8 pass',
      ' 0 fail',
    ].join('\n')
  }
  if (command.startsWith('git')) {
    return ' M apps/server/src/agent.ts\n'
  }
  return `${command}\n(mock exit 0)`
}

function clip(text: string) {
  const flat = text.trim().replace(/\s+/g, ' ')
  if (flat.length <= 180) return flat
  return `${flat.slice(0, 177)}…`
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
