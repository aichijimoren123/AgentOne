import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Database } from 'bun:sqlite'
import { HttpError } from '../agent.ts'
import {
  clearInterrupted,
  getMessage,
  getSession,
  hasPendingTool,
  insertMessage,
  listMessages,
  markInterruptedPiRuns,
  setSessionCursor,
  setSessionPi,
  setSessionStatus,
  updateMessageById,
} from '../db.ts'
import type { Hub } from '../hub.ts'
import type { Decision, MessageDTO, SessionDTO } from '../types.ts'
import { validateWorkspace } from './cwd.ts'
import { applyPiEntry } from './project.ts'
import { createPiTransport, type PiTransport } from './transport.ts'

const WATCHDOG_MS = 180_000
const MAX_SESSIONS = 2

type Live = {
  transport: PiTransport
  sessionId: string
  pendingApproval: string | null
  lastEvent: number
  streaming: boolean
}

export function createPiRuntime(options: {
  db: Database
  hub: Hub
  dataDir: string
  cliPath?: string
  maxSessions?: number
}) {
  const lives = new Map<string, Live>()
  const agentDir = join(options.dataDir, 'pi-agent')
  const sessionDir = join(options.dataDir, 'pi-sessions')
  mkdirSync(agentDir, { recursive: true })
  mkdirSync(sessionDir, { recursive: true })
  const interrupted = markInterruptedPiRuns(options.db)
  const maxSessions = options.maxSessions ?? MAX_SESSIONS
  const watchdog = setInterval(() => {
    for (const live of lives.values()) {
      if (!live.streaming || live.pendingApproval) continue
      if (Date.now() - live.lastEvent < WATCHDOG_MS) continue
      void abort(live.sessionId)
    }
  }, 30_000)
  watchdog.unref?.()

  function publishMessage(message: MessageDTO | null) {
    if (!message) return
    options.hub.publish(message.sessionId, { type: 'message', message })
  }

  function publishSession(sessionId: string) {
    const session = getSession(options.db, sessionId)
    if (session) options.hub.publish(sessionId, { type: 'session', session })
  }

  async function ensure(session: SessionDTO) {
    const existing = lives.get(session.id)
    if (existing) return existing
    if (lives.size >= maxSessions) {
      throw new HttpError(429, 'Too many Pi sessions are running on this machine.')
    }
    const workspace = validateWorkspace(session.workspacePath, options.dataDir)
    if (!workspace.ok) throw new HttpError(400, workspace.error)
    const transport = createPiTransport({
      cwd: workspace.cwd,
      agentDir,
      sessionDir,
      sessionId: session.id,
      cliPath: options.cliPath,
    })
    await transport.start()
    try {
      const commands = await transport.request<{ commands: { name: string }[] }>({ type: 'get_commands' })
      if (!commands.commands?.some((command) => command.name === 'desk-gate')) {
        throw new HttpError(503, 'The Desk approval extension did not load. Pi will not run.')
      }
      const state = await transport.request<{ sessionFile?: string }>({ type: 'get_state' })
      if (state.sessionFile) setSessionPi(options.db, session.id, state.sessionFile, null)
    } catch (error) {
      await transport.stop()
      throw error
    }
    const live: Live = { transport, sessionId: session.id, pendingApproval: null, lastEvent: Date.now(), streaming: false }
    transport.onEvent((event) => {
      live.lastEvent = Date.now()
      handleEvent(live, event)
    })
    lives.set(session.id, live)
    return live
  }

  function handleEvent(live: Live, event: Record<string, unknown>) {
    if (event.type === 'extension_ui_request' && event.method === 'confirm' && typeof event.id === 'string') {
      live.pendingApproval = event.id
      live.streaming = true
      const args = parseArgs(typeof event.message === 'string' ? event.message : '')
      const pending = listMessages(options.db, live.sessionId).find(
        (item) => item.role === 'tool' && item.toolStatus === 'pending' && !item.approvalId,
      )
      const message = pending
        ? updateMessageById(options.db, pending.id, {
            toolInput: args,
            toolPhase: 'awaiting_approval',
            approvalId: event.id,
            sourceId: pending.sourceId ?? `approval:${event.id}`,
          })
        : insertMessage(options.db, {
            sessionId: live.sessionId,
            role: 'tool',
            content: '',
            toolName: toolNameFromTitle(typeof event.title === 'string' ? event.title : ''),
            toolInput: args,
            toolStatus: 'pending',
            toolPhase: 'awaiting_approval',
            approvalId: event.id,
            status: 'pending',
            sourceId: `approval:${event.id}`,
          })
      publishMessage(message)
      return
    }
    if (event.type === 'message_update') {
      const inner = event.assistantMessageEvent as { type?: string; delta?: string } | undefined
      if (inner?.type === 'text_delta' && inner.delta) {
        live.streaming = true
        const current = listMessages(options.db, live.sessionId).find((message) => message.status === 'streaming')
        const message = current
          ? updateMessageById(options.db, current.id, { content: current.content + inner.delta })
          : insertMessage(options.db, {
              sessionId: live.sessionId,
              role: 'assistant',
              content: inner.delta,
              status: 'streaming',
            })
        if (message) options.hub.publish(live.sessionId, { type: 'token', messageId: message.id, delta: inner.delta })
        if (!current && message) publishMessage(message)
      }
      return
    }
    if (event.type === 'entry_appended') {
      const entry = event.entry as { id?: string }
      const saved = applyPiEntry(options.db, live.sessionId, event.entry as never)
      if (entry.id) setSessionCursor(options.db, live.sessionId, entry.id)
      if (saved) publishMessage(saved)
      if (saved?.role === 'assistant') {
        for (const message of listMessages(options.db, live.sessionId)) {
          if (message.role === 'tool' && message.createdAt >= saved.createdAt) publishMessage(message)
        }
      }
      return
    }
    if (event.type === 'tool_execution_update') {
      const id = typeof event.toolCallId === 'string' ? event.toolCallId : ''
      const message = listMessages(options.db, live.sessionId).find((item) => item.toolName && item.toolStatus === 'pending')
      if (message && id) {
        publishMessage(updateMessageById(options.db, message.id, { toolPhase: 'executing' }))
      }
      return
    }
    if (event.type === 'agent_settled') {
      live.streaming = false
      live.pendingApproval = null
      publishSession(live.sessionId)
      const session = setSessionStatus(options.db, live.sessionId, 'settled')
      if (session) options.hub.publish(live.sessionId, { type: 'session', session })
    }
  }

  async function startTurn(sessionId: string, userText: string) {
    const session = getSession(options.db, sessionId)
    if (!session) throw new HttpError(404, 'Session not found.')
    if (session.engine !== 'pi') throw new HttpError(400, 'This session is not using Pi.')
    if (hasPendingTool(options.db, sessionId)) {
      throw new HttpError(409, 'Approve or deny the tool call before sending another message.')
    }
    const live = lives.get(sessionId)
    if (live?.streaming) throw new HttpError(409, 'Pi is still working in this session.')
    const ready = await ensure(session)
    clearInterrupted(options.db, sessionId)
    const userMessage = insertMessage(options.db, {
      sessionId,
      role: 'user',
      content: userText,
      status: 'complete',
    })
    const title = session.title === 'New chat' ? userText.trim().slice(0, 48) : undefined
    const next = setSessionStatus(options.db, sessionId, 'working', title)
    if (next) options.hub.publish(sessionId, { type: 'session', session: next })
    ready.streaming = true
    await ready.transport.request({ type: 'prompt', message: userText })
    return { session: getSession(options.db, sessionId) ?? session, userMessage }
  }

  async function decide(toolId: string, decision: Decision) {
    const message = getMessage(options.db, toolId)
    if (!message || message.role !== 'tool') throw new HttpError(404, 'Tool call not found.')
    if (message.toolPhase !== 'awaiting_approval' || !message.approvalId) {
      throw new HttpError(409, 'That tool call is no longer waiting.')
    }
    const live = lives.get(message.sessionId)
    if (!live) throw new HttpError(409, 'Pi is not running for this session.')
    live.transport.respond({
      type: 'extension_ui_response',
      id: message.approvalId,
      confirmed: decision === 'approve',
    })
    live.pendingApproval = null
    publishMessage(
      updateMessageById(options.db, message.id, {
        toolPhase: decision === 'approve' ? 'executing' : null,
        toolStatus: decision === 'approve' ? 'pending' : 'denied',
        status: decision === 'approve' ? 'pending' : 'complete',
        content: decision === 'deny' ? 'Denied. The tool was not run.' : message.content,
      }),
    )
    return { ok: true as const, resumed: 'pi' as const }
  }

  async function abort(sessionId: string) {
    const live = lives.get(sessionId)
    if (live?.pendingApproval) {
      live.transport.respond({ type: 'extension_ui_response', id: live.pendingApproval, cancelled: true })
      live.pendingApproval = null
    }
    if (live) {
      await live.transport.request({ type: 'clear_queue' }).catch(() => undefined)
      await live.transport.request({ type: 'abort' }).catch(() => undefined)
    }
    for (const message of listMessages(options.db, sessionId)) {
      if (message.role === 'tool' && message.toolStatus === 'pending') {
        publishMessage(
          updateMessageById(options.db, message.id, {
            toolStatus: 'denied',
            toolPhase: null,
            status: 'complete',
            content: 'Aborted. The tool was not run.',
          }),
        )
      }
    }
    const session = setSessionStatus(options.db, sessionId, 'settled')
    if (session) options.hub.publish(sessionId, { type: 'session', session })
    return { ok: true as const }
  }

  return {
    interrupted,
    startTurn,
    decide,
    abort,
    isBusy(sessionId: string) {
      return Boolean(lives.get(sessionId)?.streaming) || hasPendingTool(options.db, sessionId)
    },
    async stop() {
      clearInterval(watchdog)
      await Promise.all([...lives.values()].map((live) => live.transport.stop()))
      lives.clear()
    },
  }
}

function parseArgs(message: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(message) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    // The extension sends JSON. Anything else is still shown verbatim.
  }
  return { value: message }
}

function toolNameFromTitle(title: string) {
  const match = /^Allow (\w+) once\?$/.exec(title)
  return match?.[1] ?? 'tool'
}

export type PiRuntime = ReturnType<typeof createPiRuntime>
