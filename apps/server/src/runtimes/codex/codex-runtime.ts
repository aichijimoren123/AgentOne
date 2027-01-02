import { existsSync, statSync } from 'node:fs'
import { bringBackWorktree } from '../../chat/session-root.ts'
import {
  getMessage,
  getRuntimeRef,
  getSession,
  insertMessage,
  moveMessageToEnd,
  nextDisplayOrder,
  setMessageQueued,
  setRuntimeRef,
  setSessionModel,
  setSessionStatus,
  updateAssistantMessage,
  updateToolMessage,
} from '../../chat/session-store.ts'
import { shortenTitle } from '../../chat/pi-session-sync.ts'
import { HttpError } from '../../http/errors.ts'
import { expandHome } from '../../projects/folders.ts'
import type {
  ApprovalMode,
  ContextUsageDTO,
  Decision,
  MessageDTO,
  QueueDelivery,
  RuntimeDTO,
  SessionDTO,
  ToolInput,
  ToolStatus,
} from '../../types.ts'
import { shouldAskApproval } from '../permissions.ts'
import { approvalModeOf, type AgentRuntime, type TurnImage, type Unsent } from '../runtime.ts'
import { createTurnHost, type TurnHostOptions } from '../turn-host.ts'
import { createAppServer, type Connection, type Params } from './app-server.ts'
import { rowsOf, type ItemRow } from './items.ts'
import { createNativeSessions } from './sessions.ts'
import { createCodexModels, effortOf, modelOf } from './models.ts'
import type {
  ApprovalParams,
  ApprovalPolicy,
  FileChange,
  SandboxMode,
  SandboxPolicy,
  ThreadItem,
  TokenUsage,
  Turn,
  UserInput,
} from './protocol.ts'

/** Browsers get a growing reply, and a command's output, at most this often. */
const STREAM_BATCH_MS = 100
/** A reply that could not be written (a busy database) is tried again this often, this many times, at the turn's end. */
const DRAIN_RETRY_MS = 300
const DRAIN_RETRIES = 5
/** Codex confirms a stop with the end of the turn. Without one by then, the turn is over anyway. */
const STOP_TIMEOUT_MS = 10_000

const SUPPORTS = { fork: false, compact: false, wake: false, commands: false, sideChat: false }
const NOT_YET = (what: string) => new HttpError(409, `Codex chats cannot ${what} yet.`)

/**
 * How each approval mode maps onto Codex's own policy and sandbox. `ask` stops at every command and file change;
 * `auto` runs inside the sandbox (this folder, no network) and asks to leave it; `full` has neither.
 */
const POLICIES: Record<ApprovalMode, { approvalPolicy: ApprovalPolicy; sandbox: SandboxMode }> = {
  ask: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  auto: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  full: { approvalPolicy: 'never', sandbox: 'danger-full-access' },
}
const sandboxPolicy = (mode: SandboxMode): SandboxPolicy =>
  mode === 'danger-full-access'
    ? { type: 'dangerFullAccess' }
    : {
        type: 'workspaceWrite',
        writableRoots: [],
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      }

/** A transcript row an item of the running turn made. `text` may be ahead of what is written. */
type Row = { id: string; role: ItemRow['role']; text: string; answer: boolean; done: boolean }

type Queued = { id: string; steer?: boolean; text: string; images: TurnImage[]; model: string; thinkingLevel?: string }

type Chat = {
  sessionId: string
  threadId: string | null
  /** The connection that has the thread loaded; a new app-server has to resume it. */
  loadedIn: Connection | null
  turnId: string | null
  /** The user stopped the turn. */
  stopped: boolean
  /** The chat was closed or deleted: whatever still arrives is dropped. */
  closed: boolean
  rows: Map<string, Row>
  dirty: Set<Row>
  /** What a sub-agent's thread is doing. Shown only when it needs an approval. */
  childItems: Map<string, ThreadItem>
  flushTimer: ReturnType<typeof setTimeout> | null
  /** Ends the wait for `turn/completed`. */
  finish: ((turn: Turn) => void) | null
  /** Messages for after this turn, or for when a starting turn can take them. The rows say how each is to go in. */
  held: Queued[]
  /** Read by the model with the next message. */
  notes: string[]
  usage: TokenUsage | null
}

type Waiter = {
  sessionId: string
  toolName: string
  input: unknown
  /** Codex asked because of its own sandbox or a server's rules, so the desk's rules cannot answer for the user. */
  special: boolean
  resolve: (decision: Decision) => void
}

export type CodexRuntimeOptions = TurnHostOptions & {
  /** How to start Codex; null for none, absent to look for it. */
  command?: string[] | null
  history?: boolean
}

/** Runs chats on the machine's own Codex, through `codex app-server` (docs/plan/codex-runtime.md). */
export function createCodexRuntime(options: CodexRuntimeOptions) {
  const { db, hub, onTurnSignal = () => {} } = options
  const host = createTurnHost(options)
  const { running, publishMessage, safely, invalidateTurnFiles, settle, claim, takeBack } = host
  const chats = new Map<string, Chat>()
  /** Codex thread → chat. A sub-agent's thread belongs to the chat that started it. */
  const threads = new Map<string, { chat: Chat; child: boolean }>()
  /** Row id → the approval waiting on it. */
  const waiters = new Map<string, Waiter>()
  let disposed = false

  const server = createAppServer(options.command, {
    onNotification,
    onRequest,
    isInUse: () => running.size > 0,
  })
  const models = createCodexModels(server)

  function chatOf(sessionId: string): Chat {
    const known = chats.get(sessionId)
    if (known) return known
    const chat: Chat = {
      sessionId,
      threadId: getRuntimeRef(db, sessionId),
      loadedIn: null,
      turnId: null,
      stopped: false,
      closed: false,
      rows: new Map(),
      dirty: new Set(),
      childItems: new Map(),
      flushTimer: null,
      finish: null,
      held: [],
      notes: [],
      usage: null,
    }
    chats.set(sessionId, chat)
    return chat
  }

  // Codex → transcript

  function onNotification(method: string, params: Params) {
    if (disposed) return
    if (method === 'thread/started') {
      const thread = params.thread as { id?: string; parentThreadId?: string | null } | undefined
      const parent = thread?.parentThreadId ? threads.get(thread.parentThreadId) : undefined
      if (thread?.id && parent) threads.set(thread.id, { chat: parent.chat, child: true })
      return
    }
    const owner = threads.get(String(params.threadId))
    if (!owner || owner.chat.closed) return
    if (!owner.chat.finish && method !== 'thread/tokenUsage/updated') return
    const { chat, child } = owner
    if (child) {
      const item = params.item as ThreadItem | undefined
      if (method === 'item/started' && item) chat.childItems.set(item.id, item)
      if (method === 'item/completed' && item) {
        chat.childItems.delete(item.id)
        // Shown because it needed an approval: it ends like any other.
        const rows = rowsOf(item)
        if (rows.some((row) => chat.rows.has(row.key))) applyRows(chat, rows, true)
      }
      return
    }
    switch (method) {
      case 'turn/started':
        chat.turnId = (params.turn as Turn).id
        if (chat.stopped) interrupt(chat)
        else deliverSteers(chat)
        return
      case 'turn/completed':
        if (!chat.turnId || chat.turnId === (params.turn as Turn).id) chat.finish?.(params.turn as Turn)
        return
      case 'item/started':
      case 'item/completed':
        return applyRows(chat, rowsOf(params.item as ThreadItem), method === 'item/completed')
      case 'item/fileChange/patchUpdated': {
        const changes = params.changes as FileChange[]
        return applyRows(
          chat,
          rowsOf({ id: String(params.itemId), type: 'fileChange', status: 'inProgress', changes }),
          false,
        )
      }
      case 'item/agentMessage/delta':
      case 'item/plan/delta':
      case 'item/commandExecution/outputDelta': {
        const row = chat.rows.get(String(params.itemId))
        if (!row || row.done) return
        row.text += String(params.delta ?? '')
        chat.dirty.add(row)
        flushSoon(chat)
        return
      }
      case 'thread/tokenUsage/updated':
        chat.usage = params.tokenUsage as TokenUsage
        return
    }
  }

  // A patch shares one transaction and one display-order lookup. Publish only after commit.
  const writeItems = db.transaction((chat: Chat, items: ItemRow[], completed: boolean) => {
    const saved: { key: string; message: MessageDTO }[] = []
    let order: number | undefined
    let wroteFiles = false
    for (const item of items) {
      const row = chat.rows.get(item.key)
      if (row?.done) continue
      const content = item.content || row?.text || ''
      const status = completed ? 'complete' : 'streaming'
      let message: MessageDTO | null
      if (item.role === 'assistant') {
        message = insertMessage(db, { sessionId: chat.sessionId, role: 'assistant', content, status })
        if (item.answer) message.answer = true
      } else {
        const previous = row && toolStatusOf(row.id)
        if (previous === 'denied') continue
        const toolStatus = completed
          ? item.toolStatus === 'running'
            ? 'done'
            : item.toolStatus
          : (previous ?? 'running')
        const { toolName, toolInput } = item
        if (row) message = updateToolMessage(db, row.id, toolStatus, completed ? content : undefined, toolInput)
        else {
          order ??= nextDisplayOrder(db, chat.sessionId)
          message = insertMessage(db, {
            sessionId: chat.sessionId,
            role: 'tool',
            toolName,
            toolInput,
            content,
            toolStatus,
            status,
            order: { group: order++, position: 0 },
          })
        }
        if (toolStatus === 'done' && (toolName === 'edit' || toolName === 'write')) wroteFiles = true
      }
      if (message) saved.push({ key: item.key, message })
    }
    if (wroteFiles) invalidateTurnFiles(chat.sessionId)
    return saved
  })

  function applyRows(chat: Chat, rows: ItemRow[], completed: boolean) {
    if (!rows.length) return
    // The final text replaces the last delta. Use the same retryable write, not two upserts.
    const first = rows[0]!
    const reply = chat.rows.get(first.key)
    if (first.role === 'assistant' && reply) {
      reply.text = first.content || reply.text
      reply.answer = first.answer
      reply.done = completed
      chat.dirty.add(reply)
      flush(chat)
      return
    }
    flush(chat)
    for (const { key, message } of writeItems(chat, rows, completed)) {
      const { id, content, answer = false } = message
      const old = chat.rows.get(key)
      if (old) chat.dirty.delete(old)
      chat.rows.set(key, {
        id,
        role: message.role === 'tool' ? 'tool' : 'assistant',
        text: completed ? '' : content,
        answer,
        done: completed,
      })
      publishMessage(message)
    }
  }

  const statusQuery = db.query<{ tool_status: ToolStatus }, [string]>('SELECT tool_status FROM messages WHERE id = ?')
  const toolStatusOf = (id: string) => statusQuery.get(id)?.tool_status

  function flushSoon(chat: Chat) {
    chat.flushTimer ??= setTimeout(() => {
      chat.flushTimer = null
      flush(chat)
    }, STREAM_BATCH_MS)
  }

  /** Writes what streamed since the last time. True when nothing is left; a failed write stays for the next one. */
  function flush(chat: Chat): boolean {
    if (chat.flushTimer) clearTimeout(chat.flushTimer)
    chat.flushTimer = null
    if (disposed || chat.closed) return true
    for (const row of chat.dirty) {
      const written = safely('write a reply', () => {
        if (row.role === 'assistant') {
          const message = updateAssistantMessage(db, row.id, row.text, row.done ? 'complete' : 'streaming')
          publishMessage(message && row.answer ? { ...message, answer: true } : message)
        } else if (toolStatusOf(row.id) === 'running') {
          publishMessage(updateToolMessage(db, row.id, 'running', row.text))
        }
      })
      if (written) chat.dirty.delete(row)
    }
    return chat.dirty.size === 0
  }

  // Approvals

  async function onRequest(method: string, raw: Params): Promise<unknown> {
    const params = raw as ApprovalParams
    const chat = threads.get(String(params.threadId))?.chat
    const reachable = chat && !chat.closed && !disposed && running.has(chat.sessionId) ? chat : null
    switch (method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval': {
        const ok =
          reachable &&
          params.itemId &&
          (await ask(
            reachable,
            params.itemId,
            params.reason,
            method === 'item/commandExecution/requestApproval' ? params.command : null,
          ))
        return { decision: ok ? 'accept' : 'cancel' }
      }
      case 'item/permissions/requestApproval': {
        const ok =
          reachable &&
          (await askRow(reachable, `permissions:${params.itemId}:${crypto.randomUUID()}`, 'request_permissions', {
            ...(params.reason ? { reason: params.reason } : {}),
            permissions: params.permissions,
          }))
        // Left out when null: a grant names only what it gives.
        const granted = Object.fromEntries(Object.entries(params.permissions ?? {}).filter(([, value]) => value))
        return { permissions: ok ? granted : {}, scope: 'turn' }
      }
      case 'mcpServer/elicitation/request': {
        const meta = (params._meta ?? {}) as { codex_approval_kind?: string; tool_params?: unknown }
        // A server asking the user to fill in a form: nothing here shows one.
        if (!reachable || meta.codex_approval_kind !== 'mcp_tool_call')
          return { action: 'decline', content: null, _meta: null }
        const ok = await askMcp(reachable, params, meta.tool_params)
        return { action: ok ? 'accept' : 'cancel', content: ok ? {} : null, _meta: null }
      }
      case 'item/tool/requestUserInput':
        return { answers: {} }
      default:
        throw new Error(`Agent Desk does not handle ${method}.`)
    }
  }

  /**
   * Waits for the user on an item's rows. A patch has a card for each file and goes ahead once every one is approved;
   * the first refusal refuses it whole, as Codex applies a patch or does not.
   */
  async function ask(chat: Chat, id: string, reason?: string | null, command?: string | null) {
    const child = chat.childItems.get(id)
    if (child) applyRows(chat, rowsOf(child), false)
    const call = chat.rows.get(id)
    if (call) return askRows(chat, [call.id], reason)
    const files: string[] = []
    for (let i = 0; ; i++) {
      const file = chat.rows.get(`${id}:${i}`)
      if (!file) break
      files.push(file.id)
    }
    if (files.length) return askRows(chat, files, reason)
    if (command) {
      applyRows(chat, rowsOf({ id, type: 'commandExecution', command, status: 'inProgress' }), false)
      return askRows(chat, [chat.rows.get(id)!.id], reason)
    }
    return askRow(chat, `${id}:patch`, 'edit', reason ? { reason } : {})
  }

  /** The approval of a server's tool goes on the call's own row, when it has one. */
  function askMcp(chat: Chat, params: ApprovalParams, toolParams: unknown) {
    const prefix = `mcp__${params.serverName}__`
    for (const row of [...chat.rows.values()].reverse()) {
      if (row.done || waiters.has(row.id)) continue
      if (getMessage(db, row.id)?.toolName?.startsWith(prefix)) return askRows(chat, [row.id], null, true)
    }
    return askRow(chat, `mcp:${crypto.randomUUID()}`, `mcp__${params.serverName}`, {
      ...(params.message ? { reason: params.message } : {}),
      ...(toolParams && typeof toolParams === 'object' ? { arguments: toolParams } : {}),
    })
  }

  async function askRow(chat: Chat, key: string, toolName: string, toolInput: ToolInput) {
    applyRows(chat, [{ key, role: 'tool', toolName, toolInput, toolStatus: 'running', content: '' }], false)
    const row = chat.rows.get(key)!
    const ok = await askRows(chat, [row.id], null, true)
    row.done = true
    if (ok && !chat.closed) publishMessage(updateToolMessage(db, row.id, 'done'))
    return ok
  }

  async function askRows(chat: Chat, rowIds: string[], reason?: string | null, special = Boolean(reason)) {
    if (chat.stopped) return false
    flush(chat)
    const mode = approvalModeOf(getSession(db, chat.sessionId))
    if (mode === 'full') return true
    // One Codex request, one answer. Declining a single file cancels the entire patch.
    return new Promise<boolean>((resolve) => {
      let remaining = rowIds.length
      const refuse = () => {
        for (const id of rowIds) {
          waiters.delete(id)
          if (!chat.closed) publishMessage(updateToolMessage(db, id, 'denied', ''))
        }
        if (!chat.stopped && !chat.closed) {
          chat.stopped = true
          interrupt(chat)
        }
        resolve(false)
      }
      for (const id of rowIds) {
        const input = reason ? { ...getMessage(db, id)?.toolInput, reason } : undefined
        const message = updateToolMessage(db, id, 'pending', undefined, input)
        if (!message) return refuse()
        const toolName = message.toolName ?? 'tool'
        waiters.set(id, {
          sessionId: chat.sessionId,
          toolName,
          input: message.toolInput,
          special,
          resolve(decision) {
            if (decision === 'deny') return refuse()
            waiters.delete(id)
            publishMessage(updateToolMessage(db, id, 'running'))
            if (--remaining === 0) resolve(true)
          },
        })
        publishMessage(message)
        if (id === rowIds[0])
          safely('notify that an approval is waiting', () =>
            onTurnSignal({ kind: 'approval', sessionId: chat.sessionId, toolName, input: message.toolInput }),
          )
      }
    })
  }

  function denyAll(sessionId: string) {
    for (const waiter of waiters.values()) if (waiter.sessionId === sessionId) waiter.resolve('deny')
  }

  // Turns

  function interrupt(chat: Chat) {
    const { turnId, threadId, loadedIn } = chat
    if (!turnId || !threadId || !loadedIn) return
    loadedIn
      .request('turn/interrupt', { threadId, turnId })
      .catch((error) => console.error('could not stop codex', error))
    setTimeout(() => {
      if (chat.turnId === turnId) chat.finish?.({ id: turnId, status: 'interrupted' })
    }, STOP_TIMEOUT_MS).unref?.()
  }

  /**
   * Codex leaves a stopped turn's commands running, as terminals it could come back to. The user pressed Stop, so the
   * ones this turn was still waiting for end; a dev server an earlier turn left running stays.
   */
  function endCommands(chat: Chat) {
    const { threadId, loadedIn } = chat
    const unfinished = new Set([...chat.rows].filter(([, row]) => row.role === 'tool' && !row.done).map(([key]) => key))
    if (!threadId || !loadedIn || !unfinished.size) return
    loadedIn
      .request<{ data: { itemId: string; processId: string }[] }>('thread/backgroundTerminals/list', { threadId })
      .then(({ data }) =>
        Promise.all(
          data
            .filter((terminal) => unfinished.has(terminal.itemId))
            .map(({ processId }) => loadedIn.request('thread/backgroundTerminals/terminate', { threadId, processId })),
        ),
      )
      .catch((error) => console.error('could not end the commands of a stopped codex turn', error))
  }

  /** The chat's thread, open in the running app-server: made, or resumed from Codex's own history. */
  async function openThread(chat: Chat, session: SessionDTO, cwd: string, model: string): Promise<Connection> {
    const connection = await server.connect()
    if (chat.threadId && chat.loadedIn === connection) return connection
    const mode = POLICIES[approvalModeOf(session)]
    const settings = { cwd, model, ...mode, approvalsReviewer: 'user' }
    const { thread } = chat.threadId
      ? await connection.request<{ thread: { id: string } }>('thread/resume', {
          threadId: chat.threadId,
          excludeTurns: true,
          ...settings,
        })
      : await connection.request<{ thread: { id: string } }>('thread/start', settings)
    chat.threadId = thread.id
    chat.loadedIn = connection
    threads.set(thread.id, { chat, child: false })
    return connection
  }

  async function runTurn(chat: Chat, input: Queued) {
    const { sessionId } = chat
    const startedAt = Date.now()
    let failed = false
    chat.stopped = false
    chat.turnId = null
    try {
      const session = getSession(db, sessionId)
      if (!session) return
      bringBackWorktree(db, hub, session)
      const cwd = expandHome(session.workspacePath)
      if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
        throw new HttpError(400, `The workspace folder ${session.workspacePath} does not exist on this machine.`)
      }
      const { model } = input
      const fresh = !chat.threadId
      const connection = await openThread(chat, session, cwd, model)
      if (chat.stopped || chat.closed) return
      const { promise: ended, resolve } = Promise.withResolvers<Turn>()
      chat.finish = resolve
      const mode = POLICIES[approvalModeOf(getSession(db, sessionId))]
      const effort = effortOf(input.thinkingLevel)
      const { turn } = await connection.request<{ turn: Turn }>('turn/start', {
        threadId: chat.threadId,
        input: toUserInput(input, chat.notes),
        cwd,
        model,
        approvalPolicy: mode.approvalPolicy,
        approvalsReviewer: 'user',
        sandboxPolicy: sandboxPolicy(mode.sandbox),
        ...(effort ? { effort } : {}),
      })
      chat.notes = []
      chat.turnId ??= turn.id
      if (fresh && !chat.closed) {
        // Only now: a thread without a turn is not kept by Codex, and could not be resumed.
        setRuntimeRef(db, sessionId, chat.threadId)
        nameThread(chat, connection, getSession(db, sessionId)?.title ?? session.title)
      }
      if (chat.stopped) interrupt(chat)
      const result = await Promise.race([ended, connection.closed])
      if (result instanceof Error) throw result
      if (result.status === 'failed') throw new Error(explain(result))
    } catch (error) {
      if (chat.closed || disposed) return
      failed = true
      if (!(error instanceof HttpError)) console.error('codex turn failed', error)
      safely('record why the turn turned out badly', () => host.failTurn(sessionId, error))
    } finally {
      chat.finish = null
      chat.turnId = null
      if (!chat.closed && !disposed) await endTurn(chat, { failed, startedAt })
      // A closed chat gave up its claim already; the same chat may be running again by now.
      else if (disposed) running.delete(sessionId)
    }
  }

  async function endTurn(chat: Chat, { failed, startedAt }: { failed: boolean; startedAt: number }) {
    const { sessionId } = chat
    denyAll(sessionId)
    if (chat.stopped) endCommands(chat)
    for (const row of chat.rows.values()) {
      if (row.done) continue
      row.done = true
      if (row.role === 'assistant') chat.dirty.add(row)
      else {
        safely('end a tool call', () => {
          if (toolStatusOf(row.id) === 'running') {
            publishMessage(updateToolMessage(db, row.id, 'error', row.text || 'Stopped before it finished.'))
          }
        })
      }
    }
    for (let round = 0; !flush(chat) && round < DRAIN_RETRIES; round++) {
      await new Promise((resolve) => setTimeout(resolve, DRAIN_RETRY_MS))
    }
    if (chat.closed || disposed) return
    chat.rows.clear()
    chat.dirty.clear()
    chat.childItems.clear()
    const stopped = chat.stopped
    if (stopped && !failed) {
      safely('say that the turn was stopped', () =>
        publishMessage(insertMessage(db, { sessionId, role: 'assistant', content: '_Stopped._', status: 'complete' })),
      )
    }
    running.delete(sessionId)
    // A message sent during the turn runs now, without the chat settling in between.
    const next = chat.held.shift()
    if (next) {
      const started = safely('start the next message', () => {
        publishMessage(moveMessageToEnd(db, next.id, 'complete'))
        begin(chat, next)
      })
      if (started) return
      chat.held.unshift(next)
    }
    if (!failed && !stopped) {
      safely('notify that the turn finished', () =>
        onTurnSignal({ kind: 'finished', sessionId, text: host.lastReplyText(sessionId), startedAt }),
      )
    }
    settle(sessionId)
  }

  function begin(chat: Chat, input: Queued, title?: string) {
    const session = claim(chat.sessionId, () => setSessionStatus(db, chat.sessionId, 'working', title))
    void runTurn(chat, input).catch((error) => console.error('codex turn failed', error))
    return session
  }

  /** Steer the current turn. If Codex refuses, keep the input for the next turn. */
  function deliverSteers(chat: Chat) {
    const { turnId, threadId, loadedIn } = chat
    if (!turnId || !threadId || !loadedIn || chat.stopped) return
    const steers = chat.held.filter((input) => input.steer)
    if (!steers.length) return
    chat.held = chat.held.filter((input) => !input.steer)
    for (const input of steers) {
      loadedIn.request('turn/steer', { threadId, expectedTurnId: turnId, input: toUserInput(input, []) }).then(
        () => {
          if (chat.closed) return
          flush(chat)
          publishMessage(moveMessageToEnd(db, input.id, 'complete'))
        },
        () => {
          // The turn ended first, or takes no messages (a review).
          if (chat.closed || !getMessage(db, input.id)?.queued) return
          safely('keep a message for the next turn', () => publishMessage(setMessageQueued(db, input.id, 'followUp')))
          if (running.has(chat.sessionId)) {
            input.steer = false
            chat.held.unshift(input)
          } else {
            publishMessage(moveMessageToEnd(db, input.id, 'complete'))
            begin(chat, input)
          }
        },
      )
    }
  }

  function nameThread(chat: Chat, connection: Connection, name: string) {
    connection
      .request('thread/name/set', { threadId: chat.threadId, name })
      .catch((error) => console.error('could not name the codex thread', error))
  }

  function requireQueued(sessionId: string, messageId: string, allowDropped = false) {
    const message = getMessage(db, messageId)
    if (!message || message.sessionId !== sessionId) throw new HttpError(404, 'Message not found.')
    const waiting = message.queued && (message.queued !== 'dropped' || allowDropped)
    if (!waiting) throw new HttpError(409, 'That message was already delivered.')
    return message
  }

  // The picker and first send share the same probe, including concurrent requests.
  let probe: Promise<RuntimeDTO> | undefined
  let expires = 0
  return {
    id: 'codex' as const,
    supports: SUPPORTS,
    nativeSessions: options.history ? createNativeSessions(server) : undefined,

    describe() {
      if (probe && Date.now() < expires) return probe
      expires = Date.now() + 60_000
      probe = server.version().then(({ installed, version }) => {
        const reason = !installed
          ? 'Codex is not installed on this machine.'
          : version
            ? null
            : 'Codex is installed but does not start. Run `codex --version` on this machine.'
        if (!version) probe = undefined
        return {
          id: 'codex' as const,
          name: 'Codex',
          available: !reason,
          version,
          reason,
          supports: SUPPORTS,
          ...(options.history && !reason ? { nativeSessions: true } : {}),
        }
      })
      return probe
    },

    listModels: () => models.list(),
    async listCommands() {
      return []
    },
    imageLimits: () => undefined,
    isBusy: (sessionId) => running.has(sessionId),
    loadedSessionIds: () => [...chats.values()].filter((chat) => chat.loadedIn).map((chat) => chat.sessionId),

    startTurn(sessionId, { text, prompt = text, model, images = [], attachments = [], thinkingLevel, delivery }) {
      const session = getSession(db, sessionId)
      if (!session) throw new HttpError(404, 'Session not found.')
      const codexModel = modelOf(model)
      const chat = chatOf(sessionId)
      const queued: QueueDelivery | undefined = running.has(sessionId) ? (delivery ?? 'followUp') : undefined
      if (queued && [...waiters.values()].some((waiter) => waiter.sessionId === sessionId)) {
        throw new HttpError(409, 'A tool is waiting for your approval. Answer it, or stop the turn.')
      }
      setSessionModel(db, sessionId, model)
      const userMessage = insertMessage(db, {
        sessionId,
        role: 'user',
        content: text,
        attachments,
        status: queued ? 'pending' : 'complete',
        queued,
      })
      publishMessage(userMessage)
      const message = { id: userMessage.id, text: prompt, images, model: codexModel, thinkingLevel }
      if (queued) {
        chat.held.push({ ...message, steer: queued === 'steer' })
        if (queued === 'steer') queueMicrotask(() => deliverSteers(chat))
        return { session, userMessage, queued: true, delivery: queued }
      }
      const firstFile = attachments.find((item) => item.path)?.name
      const title =
        session.title === 'New chat' ? shortenTitle(text || (images.length ? 'Image' : (firstFile ?? ''))) : undefined
      const next = begin(chat, message, title)
      return { session: next ?? session, userMessage }
    },

    async abort(sessionId) {
      if (!getSession(db, sessionId)) throw new HttpError(404, 'Session not found.')
      const chat = chats.get(sessionId)
      if (!chat) return { ok: true as const, returned: [] }
      const returned = chat.held
        .splice(0)
        .map((input) => takeBack(input.id))
        .filter((item): item is Unsent => item !== null)
      if (running.has(sessionId)) {
        chat.stopped = true
        denyAll(sessionId)
        interrupt(chat)
      }
      return { ok: true as const, returned }
    },

    decide(toolId, decision) {
      const waiter = waiters.get(toolId)
      if (!waiter) throw new HttpError(409, 'That tool call is no longer waiting.')
      waiter.resolve(decision)
      return { ok: true as const }
    },

    recheckApprovals(sessionId) {
      const session = getSession(db, sessionId)
      if (!session) return
      const mode = approvalModeOf(session)
      for (const waiter of waiters.values()) {
        if (waiter.sessionId !== sessionId) continue
        const allowed =
          mode === 'full' ||
          (!waiter.special && !shouldAskApproval(mode, session.workspacePath, waiter.toolName, waiter.input))
        if (allowed) waiter.resolve('approve')
      }
    },

    async promote(sessionId, messageId) {
      const message = requireQueued(sessionId, messageId)
      if (message.queued === 'steer') return { ok: true as const, message }
      const chat = chatOf(sessionId)
      const input = chat.held.find((item) => item.id === messageId)
      if (!input) throw new HttpError(409, 'That message is already on its way.')
      const updated = setMessageQueued(db, messageId, 'steer')
      input.steer = true
      publishMessage(updated)
      deliverSteers(chat)
      return { ok: true as const, message: updated ?? message }
    },

    async withdraw(sessionId, messageId) {
      const message = requireQueued(sessionId, messageId, true)
      const chat = chatOf(sessionId)
      if (message.queued !== 'dropped' && !chat.held.some((input) => input.id === messageId)) {
        throw new HttpError(409, 'That message is already on its way.')
      }
      chat.held = chat.held.filter((input) => input.id !== messageId)
      const { images: _images, ...unsent } = takeBack(messageId)!
      return { ok: true as const, ...unsent }
    },

    async contextUsage(sessionId): Promise<ContextUsageDTO | null> {
      const session = getSession(db, sessionId)
      if (!session) throw new HttpError(404, 'Session not found.')
      const usage = chats.get(sessionId)?.usage
      if (!usage?.modelContextWindow) return null
      const { last, modelContextWindow } = usage
      return {
        tokens: last.totalTokens,
        contextWindow: modelContextWindow,
        percent: (last.totalTokens / modelContextWindow) * 100,
        lastResponse: {
          input: last.inputTokens - last.cachedInputTokens,
          output: last.outputTokens,
          cacheRead: last.cachedInputTokens,
          cacheWrite: last.cacheWriteInputTokens ?? 0,
        },
      }
    },

    forkSession() {
      throw NOT_YET('be forked')
    },
    startCompaction() {
      throw NOT_YET('be compacted by hand')
    },
    async runWake() {
      return { status: 'error' as const, error: 'Codex chats do not take background updates yet.' }
    },
    wakeDelivered: () => false,

    rename(sessionId, title) {
      const threadId = getRuntimeRef(db, sessionId)
      if (!threadId) return
      server
        .connect()
        .then((connection) => connection.request('thread/name/set', { threadId, name: title }))
        .catch((error) => console.error('could not rename the codex thread', error))
    },

    tell(sessionId, note) {
      chatOf(sessionId).notes.push(note)
    },

    async closeSession(sessionId) {
      const chat = chats.get(sessionId)
      if (!chat) return
      chat.closed = true
      if (chat.flushTimer) clearTimeout(chat.flushTimer)
      denyAll(sessionId)
      interrupt(chat)
      chat.finish?.({ id: chat.turnId ?? '', status: 'interrupted' })
      const { threadId, loadedIn } = chat
      if (threadId && loadedIn) {
        // Nothing it started outlives it: its folder may be going too.
        loadedIn.request('thread/backgroundTerminals/clean', { threadId }).catch(() => {})
        loadedIn.request('thread/unsubscribe', { threadId }).catch(() => {})
      }
      for (const [id, owner] of threads) if (owner.chat === chat) threads.delete(id)
      chats.delete(sessionId)
      running.delete(sessionId)
    },

    /** Archived rather than deleted: it leaves Codex's list, and `codex unarchive` brings it back. */
    discardTranscript(sessionId) {
      const threadId = getRuntimeRef(db, sessionId)
      if (!threadId) return
      server
        .connect()
        .then((connection) => connection.request('thread/archive', { threadId }))
        .catch((error) => console.error('could not archive the codex thread', error))
    },

    async dispose() {
      disposed = true
      host.close()
      for (const chat of chats.values()) {
        if (chat.flushTimer) clearTimeout(chat.flushTimer)
        chat.closed = true
      }
      for (const waiter of waiters.values()) waiter.resolve('deny')
      server.stop()
    },
  } satisfies AgentRuntime
}

function toUserInput(message: Pick<Queued, 'text' | 'images'>, notes: string[]): UserInput[] {
  return [
    ...notes.map((text) => ({ type: 'text' as const, text, text_elements: [] as [] })),
    ...(message.text ? [{ type: 'text' as const, text: message.text, text_elements: [] as [] }] : []),
    ...message.images.map((image) => ({ type: 'image' as const, url: `data:${image.mimeType};base64,${image.data}` })),
  ]
}

function explain(turn: Turn) {
  const message = turn.error?.message || 'Codex ended the turn with an error.'
  return turn.error?.codexErrorInfo === 'unauthorized' ? `${message} Run \`codex login\` on this machine.` : message
}
