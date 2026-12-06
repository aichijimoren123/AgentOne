import type { AssistantMessage, ModelThinkingLevel as ThinkingLevel } from '@earendil-works/pi-ai'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Database } from 'bun:sqlite'
import {
  createAgentSession,
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  DefaultResourceLoader,
  getAgentDir,
  SessionManager,
  type AgentSession,
  type AgentSessionEvent,
  type ExtensionAPI,
  type InlineExtension,
  type ModelRuntime,
} from '@earendil-works/pi-coding-agent'
import {
  getMaxDisplayOrder,
  getMessage,
  getPiSessionFile,
  getPiSyncState,
  getSession,
  insertMessage,
  moveMessageToEnd,
  setPiIndexState,
  setPiSessionFile,
  setPiSyncState,
  setSessionModel,
  setSessionStatus,
  updateToolMessage,
} from '../chat/session-store.ts'
import type { AttachmentStore } from '../chat/attachments.ts'
import type { Hub } from '../events/hub.ts'
import { recordTurnRollup } from '../changes/turn-rollup.ts'
import { expandHome } from '../projects/folders.ts'
import { messageToolNames, isMessageTool, messageToolsExtension } from './message-tools.ts'
import { toolResultImagesExtension } from './tool-result-images.ts'
import { allowedInWake, isMcpTool, shouldAskApproval, type ToolHints } from './permissions.ts'
import {
  ensurePiProjectSessionDir,
  flattenToolResult,
  formatTokens,
  shortenTitle,
  syncSessionFromPiFile,
} from '../chat/pi-session-sync.ts'
import { scheduleToolNames, scheduleToolsExtension } from '../schedule/schedule-tools.ts'
import type { TaskInput } from '../tasks/task-store.ts'
import { taskToolNames, taskToolsExtension } from '../tasks/task-tools.ts'
import { sourceSnapshot, type DisplaySource } from '../chat/message-projection.ts'
import {
  bindRestoredDisplaySources,
  createDisplaySource,
  recordDisplaySource,
  rebindDisplaySource,
  recoverDisplaySources,
} from '../chat/projection-store.ts'
import type {
  ApprovalMode,
  AttachmentDTO,
  CommandDTO,
  ContextUsageDTO,
  Decision,
  MessageDTO,
  ProjectionEvent,
  SessionDTO,
  TaskDTO,
  ToolInput,
  WakeTag,
} from '../types.ts'

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/**
 * The tools every chat starts with, added to pi's `defaultTools` setting (`+name`) rather than
 * replacing it: an allowlist would also shut out `codemode`, `tool_search`, MCP and extension tools.
 */
const TOOLS = [
  'read',
  'bash',
  'edit',
  'write',
  'grep',
  'find',
  'ls',
  ...messageToolNames,
  ...scheduleToolNames,
  ...taskToolNames,
].map((name) => `+${name}`)
const TOOL_UPDATE_INTERVAL_MS = 200
/** Unload idle in-memory Pi sessions after the last subscriber leaves (matches Codex app-server's 60s default). */
const DEFAULT_IDLE_UNLOAD_MS = 60_000
/**
 * A streaming reply is written to SQLite in batches, not on every token (docs/plan/sqlite-writes.md):
 * the first batch soon, so a new reply shows up at once, then at most every 100ms. Browsers follow
 * the same batches. A failed write is retried after 100ms, 200ms, … 1.6s, five times at most.
 */
const FIRST_BATCH_MS = 10
const STREAM_BATCH_MS = 100
const STREAM_RETRY_MS = 100
const STREAM_RETRY_MAX_MS = 1_600
const STREAM_MAX_FAILURES = 5
/** Marking a chat settled is retried after 200ms, 400ms, … 3.2s, then left to the next start. */
const SETTLE_RETRIES = 5
const SETTLE_RETRY_MS = 200
/** `customType` of the session entry a wake turn starts from. Its `details.batchId` names the wake batch. */
export const WAKE_CUSTOM_TYPE = 'agent-desk.wake'
/** Nobody is there to approve, so a wake turn never changes the machine. */
const WAKE_BLOCKED_REASON =
  'Blocked: this turn was started by a background event, not by the user, so it cannot change files, run commands, change schedules or use tools that change things. Tell the user what you would do and let them ask for it.'

/**
 * pi's own extensions, loaded the way the `pi` CLI loads them: a `-builtin:<name>` entry in the
 * `extensions` setting turns one off, and an installed extension that registers `/mcp` (or
 * `codemode`, `tool_search`) replaces it.
 */
function builtInExtensions(): InlineExtension[] {
  const mcp = createMcpExtension({
    // pi opens a browser on this machine by default, which may have no screen. The sign-in flow in
    // the browser comes with the Customize page; until then the link goes to the console.
    openUrl: (url) => console.log(`MCP sign-in: open ${url}`),
  })
  return [
    { name: 'codemode', factory: createCodemodeExtension(), replaceable: true, builtin: true },
    { name: 'tool-search', factory: createToolSearchExtension(), replaceable: true, builtin: true },
    { name: 'mcp', factory: mcp, replaceable: true, builtin: true },
  ]
}

/**
 * The files a chat's plugins come from; a change to any of them reopens the chat before its next turn.
 * - `mcp.json`, the user's and the project's. pi's MCP extension reads the user's from `getAgentDir()`
 *   (`PI_CODING_AGENT_DIR`), not from the `agentDir` the desk was given; they are the same folder outside tests.
 * - `mcp-auth.json`: an OAuth sign-in from the Plugins page, or `pi mcp login`.
 * - `settings.json`, the user's and the project's: skill on/off entries and packages.
 * - The skill folders: a skill added or removed changes the folder.
 */
function configFiles(agentDir: string, cwd: string) {
  return [
    join(getAgentDir(), 'mcp.json'),
    join(cwd, '.pi', 'mcp.json'),
    join(agentDir, 'mcp-auth.json'),
    join(agentDir, 'settings.json'),
    join(cwd, '.pi', 'settings.json'),
    join(agentDir, 'skills'),
    join(homedir(), '.agents', 'skills'),
    join(cwd, '.pi', 'skills'),
    join(cwd, '.agents', 'skills'),
  ]
}

/** Changes when one of the files or folders is written, created or removed. */
function filesMark(files: string[]) {
  return files
    .map((file) => {
      try {
        const stats = statSync(file)
        return `${stats.size}:${Math.trunc(stats.mtimeMs)}`
      } catch {
        return '-'
      }
    })
    .join('|')
}

type PiModel = NonNullable<AgentSession['model']>

/** How a wake turn ended. `busy` means it never started because the chat was already running. */
export type WakeOutcome =
  { status: 'busy' } | { status: 'completed' } | { status: 'aborted' } | { status: 'error'; error: string }

type AgentOptions = {
  db: Database
  hub: Hub
  modelRuntime: ModelRuntime
  /** pi's config directory (credentials, settings, global skills, and shared sessions). Defaults to ~/.pi/agent. */
  agentDir: string
  /** Optional override directory; when omitted, shares `<agentDir>/sessions/<encoded-cwd>/` with the `pi` CLI. */
  sessionDir?: string
  attachments?: AttachmentStore
  /** Models to offer even when pi does not list them as available (tests, demo provider). */
  extraModels?: PiModel[]
  /** The agent created or cancelled a schedule with its tools. */
  onSchedulesChanged?: () => void
  /** Queues an approved background command for a chat. */
  startTask?: (input: TaskInput) => TaskDTO | string
  /** Grace period before unloading an idle in-memory Pi session with zero subscribers. Default 60s; 0 disables. */
  idleUnloadMs?: number
}

function approvalModeOf(session: Pick<SessionDTO, 'approvalMode'> | null): ApprovalMode {
  return session?.approvalMode ?? 'ask'
}

/** One live pi session, bound to one desk session. */
type Live = {
  session: AgentSession
  source: { id: string; completed: Set<string> } | null
  pendingBindings: { id: string; message: AssistantMessage }[]
  /** pi tool call id → desk message id, for calls that have not finished. */
  tools: Map<string, string>
  lastToolUpdate: Map<string, number>
  /** `wake` while a background event, not the user, is driving the turn. */
  mode: 'user' | 'wake'
  /** The wake turn's tag, put on every row it writes. */
  wake: WakeTag | null
  /** How the latest assistant message ended, to tell a wake turn's outcome. */
  lastStop: { reason: string; error: string | null } | null
  /** The step whose tool calls are running now. */
  step: AssistantMessage | null
  /** File `(size, mtimeMs)` after the latest Desk turn or load, so external CLI edits trigger a reload. */
  fileMark: { size: number; mtime: number } | null
  /** The plugin config files the session loaded, and how they were then; a change reopens the session. */
  configFiles: string[]
  configMark: string
  /**
   * Snapshots of replies not written to SQLite yet, by display source. Streaming changes a reply on
   * every token; it is written in batches instead (`queueSnapshot`). Only the newest snapshot of a
   * source matters, as each one replaces the whole source.
   */
  unwritten: Map<string, DisplaySource>
  /** Sources whose first batch is written; later batches wait longer. */
  written: Set<string>
  flushTimer: ReturnType<typeof setTimeout> | null
  /** Failed writes in a row; retries back off, then stop until the next change or the turn's end. */
  flushFailures: number
  /** Ends the session: MCP servers are stopped (`session_shutdown`), then pi lets go of it. */
  dispose: () => Promise<void>
}

/** Every call in the step is a message (and there is at least one). */
function messagesOnly(message: AssistantMessage) {
  const calls = message.content.filter((block) => block.type === 'toolCall')
  return calls.length > 0 && calls.every((call) => isMessageTool(call.name))
}

/** A step of messages only, one of them marked `last`, ends the turn once the messages are out. */
function endsTurnAfter(live: Live | undefined, toolCallId: string) {
  const step = live?.step
  if (!step || !messagesOnly(step)) return false
  const calls = step.content.filter((block) => block.type === 'toolCall')
  return (
    calls.some((call) => call.id === toolCallId) &&
    calls.some((call) => (call.arguments as { last?: unknown }).last === true)
  )
}

/** A reply with nothing in it that the provider reported as an error. */
function emptyFailure(message: AssistantMessage) {
  return (
    message.stopReason === 'error' &&
    !message.content.some((block) => block.type === 'toolCall' || (block.type === 'text' && block.text.trim()))
  )
}

type Waiter = {
  sessionId: string
  toolName: string
  input: unknown
  hints: ToolHints | undefined
  resolve: (decision: Decision) => void
}

export function createAgent({
  db,
  hub,
  modelRuntime,
  agentDir,
  sessionDir,
  attachments: attachmentStore,
  extraModels = [],
  onSchedulesChanged = () => {},
  startTask = () => 'Background tasks are not available.',
  idleUnloadMs = DEFAULT_IDLE_UNLOAD_MS,
}: AgentOptions) {
  recoverDisplaySources(db)
  const lives = new Map<string, Promise<Live>>()
  const idleTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Desk sessions with a turn in flight, from the POST until pi settles. */
  const running = new Set<string>()
  /** Desk tool message id → the approval the gate is waiting on. */
  const waiters = new Map<string, Waiter>()
  /** A message the user sent while a wake turn was running; it starts when that turn settles. */
  const queued = new Map<string, () => void>()
  /** The desk is closing (or closed its database): turns still finishing write nothing more. */
  let disposed = false

  function cancelIdleUnload(sessionId: string) {
    const timer = idleTimers.get(sessionId)
    if (!timer) return
    clearTimeout(timer)
    idleTimers.delete(sessionId)
  }

  function hasPendingWaiter(sessionId: string) {
    for (const waiter of waiters.values()) {
      if (waiter.sessionId === sessionId) return true
    }
    return false
  }

  function scheduleIdleUnload(sessionId: string) {
    cancelIdleUnload(sessionId)
    if (disposed || idleUnloadMs <= 0 || !lives.has(sessionId)) return
    if (running.has(sessionId) || queued.has(sessionId) || hub.subscriberCount(sessionId) > 0) return
    const timer = setTimeout(() => {
      idleTimers.delete(sessionId)
      if (
        disposed ||
        running.has(sessionId) ||
        queued.has(sessionId) ||
        hub.subscriberCount(sessionId) > 0 ||
        hasPendingWaiter(sessionId)
      ) {
        return
      }
      const pending = lives.get(sessionId)
      if (!pending) return
      lives.delete(sessionId)
      void pending
        .then((live) => live.dispose())
        .catch((error) => console.error('could not unload idle session', error))
    }, idleUnloadMs)
    timer.unref?.()
    idleTimers.set(sessionId, timer)
  }

  const unsubSubscribers = hub.onSessionSubscribers((sessionId, count) => {
    if (count > 0) cancelIdleUnload(sessionId)
    else scheduleIdleUnload(sessionId)
  })

  const publishMessage = (message: MessageDTO | null) => {
    if (message) hub.publish(message.sessionId, { type: 'message', message })
  }
  const publishSession = (session: SessionDTO | null) => {
    if (session) hub.publish(session.id, { type: 'session', session })
  }

  /**
   * Runs a write the chat can do without. A failure is logged, never thrown: thrown from a turn's
   * `finally` it became an unhandled rejection, and Bun ends the process on those.
   */
  function safely(what: string, write: () => void) {
    try {
      write()
      return true
    } catch (error) {
      console.error(`could not ${what}`, error)
      return false
    }
  }

  /** Writes the turn's file list before browsers hear that the turn ended, so the card does not race git. */
  function rememberTurnFiles(sessionId: string) {
    const current = getSession(db, sessionId)
    if (current) recordTurnRollup(db, sessionId, current.workspacePath)
  }

  /** Marks the chat settled, retrying a few times: a chat left `working` in the database looks stuck to every browser. */
  function settle(sessionId: string, attempt = 0) {
    if (disposed || running.has(sessionId)) return
    const done = safely('mark the chat settled', () => {
      rememberTurnFiles(sessionId)
      publishSession(setSessionStatus(db, sessionId, 'settled'))
    })
    if (!done && attempt < SETTLE_RETRIES) {
      setTimeout(() => settle(sessionId, attempt + 1), SETTLE_RETRY_MS * 2 ** attempt).unref?.()
    }
  }

  /** Marks the chat working, or takes back the claim: a chat in `running` that never starts stays busy forever. */
  function claim(sessionId: string, mark: () => SessionDTO | null) {
    running.add(sessionId)
    try {
      const next = mark()
      publishSession(next)
      return next
    } catch (error) {
      running.delete(sessionId)
      throw error
    }
  }

  function resolveModel(key: string): PiModel {
    const slash = key.indexOf('/')
    if (slash <= 0) throw new HttpError(400, 'Pick a model from the list.')
    const provider = key.slice(0, slash)
    const id = key.slice(slash + 1)
    const model =
      extraModels.find((item) => item.provider === provider && item.id === id) ?? modelRuntime.getModel(provider, id)
    if (!model) throw new HttpError(400, `pi does not know the model ${key}.`)
    return model
  }

  /** Creates the tool message the first time pi mentions a call, from whichever event arrives first. */
  function ensureToolMessage(sessionId: string, live: Live, toolCallId: string, toolName: string, args: unknown) {
    const existing = live.tools.get(toolCallId)
    if (existing) return existing
    const message = insertMessage(db, {
      sessionId,
      role: 'tool',
      toolName,
      toolInput: toToolInput(args),
      toolStatus: 'running',
      status: 'streaming',
      wake: live.wake,
    })
    live.tools.set(toolCallId, message.id)
    publishMessage(message)
    return message.id
  }

  function waitForDecision(
    sessionId: string,
    messageId: string,
    toolName: string,
    input: unknown,
    hints: ToolHints | undefined,
    signal: AbortSignal | undefined,
  ) {
    return new Promise<Decision>((resolve) => {
      if (signal?.aborted) return resolve('deny')
      const onAbort = () => finish('deny')
      const finish = (decision: Decision) => {
        signal?.removeEventListener('abort', onAbort)
        waiters.delete(messageId)
        resolve(decision)
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      waiters.set(messageId, { sessionId, toolName, input, hints, resolve: finish })
    })
  }

  /** pi has no permission prompts of its own; this inline extension is the desk's approval gate. */
  function approvalGate(sessionId: string, getLive: () => Live | undefined) {
    return (pi: ExtensionAPI) => {
      pi.on('tool_call', async (event, ctx) => {
        const live = getLive()
        if (!live) return { block: true, reason: 'The desk lost track of this session.' }
        // The call's row comes from its reply's snapshot: written before the gate marks it.
        flush(sessionId, live)
        // What an MCP server says about its tool, such as `readOnlyHint`.
        const hints = isMcpTool(event.toolName)
          ? pi.getAllTools().find((tool) => tool.name === event.toolName)?.annotations
          : undefined

        // Background wake turns stay strictly read-only regardless of the session's approval mode.
        if (live.mode === 'wake') {
          if (allowedInWake(event.toolName, hints)) return undefined
          const messageId = ensureToolMessage(sessionId, live, event.toolCallId, event.toolName, event.input)
          // Not terminated: the model can still tell the user what it found.
          publishMessage(updateToolMessage(db, messageId, 'denied', ''))
          return { block: true, reason: WAKE_BLOCKED_REASON }
        }

        const deskSession = getSession(db, sessionId)
        const mode = approvalModeOf(deskSession)
        const workspacePath = deskSession?.workspacePath ?? ctx.cwd
        if (!shouldAskApproval(mode, workspacePath, event.toolName, event.input, hints)) return undefined

        const messageId = ensureToolMessage(sessionId, live, event.toolCallId, event.toolName, event.input)
        publishMessage(updateToolMessage(db, messageId, 'pending'))
        const decision = await waitForDecision(sessionId, messageId, event.toolName, event.input, hints, ctx.signal)
        if (decision === 'deny') {
          publishMessage(updateToolMessage(db, messageId, 'denied', ''))
          // Stop the run so the user can say what to do instead, rather than letting the model route around it.
          return { block: true, reason: 'The user denied this tool call.', terminate: true }
        }
        publishMessage(updateToolMessage(db, messageId, 'running'))
        return undefined
      })
    }
  }

  function bindSources(sessionId: string, live: Live) {
    if (!live.pendingBindings.length) return
    const entries = live.session.sessionManager.getEntries()
    live.pendingBindings = live.pendingBindings.filter((pending) => {
      // Rebinding rebuilds rows from the stored snapshot: wait until the newest one is written.
      if (live.unwritten.has(pending.id)) return true
      const entry = entries.find((entry) => entry.type === 'message' && entry.message === pending.message)
      if (!entry) return true // SDK public message_end precedes its own persistence.
      try {
        hub.publish(sessionId, rebindDisplaySource(db, pending.id, entry.id))
        return false
      } catch (error) {
        console.error('could not bind a reply to its pi entry; trying again on the next event', error)
        return true
      }
    })
  }

  /** Holds the newest snapshot of a streaming reply and arranges for it to be written soon. */
  function queueSnapshot(sessionId: string, live: Live, sourceId: string, snapshot: DisplaySource) {
    live.unwritten.set(sourceId, snapshot)
    if (live.flushTimer) return
    const delay = live.written.has(sourceId) ? STREAM_BATCH_MS : FIRST_BATCH_MS
    live.flushTimer = setTimeout(() => {
      live.flushTimer = null
      flush(sessionId, live)
    }, delay)
  }

  /**
   * Writes every unwritten snapshot now, and sends browsers the rows. True when nothing is left.
   * Never throws: a failed write stays in memory and is retried with backoff, then on the next change.
   */
  function flush(sessionId: string, live: Live): boolean {
    if (live.flushTimer) {
      clearTimeout(live.flushTimer)
      live.flushTimer = null
    }
    // Left unwritten; the next start marks the reply interrupted.
    if (disposed) return true
    for (const [sourceId, snapshot] of live.unwritten) {
      let event: ProjectionEvent
      try {
        event = recordDisplaySource(db, sourceId, snapshot)
      } catch (error) {
        live.flushFailures++
        console.error(`could not write a reply (attempt ${live.flushFailures})`, error)
        if (live.flushFailures < STREAM_MAX_FAILURES) {
          const delay = Math.min(STREAM_RETRY_MS * 2 ** (live.flushFailures - 1), STREAM_RETRY_MAX_MS)
          live.flushTimer = setTimeout(() => {
            live.flushTimer = null
            flush(sessionId, live)
          }, delay)
        }
        return false
      }
      live.unwritten.delete(sourceId)
      live.written.add(sourceId)
      live.flushFailures = 0
      for (const item of event.messages) {
        if (item.role === 'tool' && item.projection?.key.startsWith('call:')) {
          live.tools.set(item.projection.key.slice(5), item.id)
        }
      }
      hub.publish(sessionId, event)
    }
    return true
  }

  /**
   * Before a turn counts as over: everything it streamed is written and bound to pi's entries. Tries
   * for about three seconds; after that the rows keep their last written state, and the next start
   * marks them interrupted.
   */
  async function drainWrites(sessionId: string, live: Live) {
    for (let round = 0; ; round++) {
      if (flush(sessionId, live)) break
      if (round >= STREAM_MAX_FAILURES) {
        console.error(`gave up writing the end of a reply in chat ${sessionId}`)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(STREAM_RETRY_MS * 2 ** round, STREAM_RETRY_MAX_MS)))
    }
    bindSources(sessionId, live)
  }

  function projectAssistant(sessionId: string, live: Live, message: AssistantMessage, final: boolean) {
    const source = live.source
    if (!source) return
    queueSnapshot(sessionId, live, source.id, sourceSnapshot(message, source.completed, messageToolNames, final))
  }

  function handleEvent(sessionId: string, live: Live, event: AgentSessionEvent) {
    bindSources(sessionId, live)
    switch (event.type) {
      case 'message_start': {
        if (event.message.role !== 'assistant') return
        const completed = new Set<string>()
        const snapshot = sourceSnapshot(event.message, completed, messageToolNames, false)
        live.source = { id: createDisplaySource(db, sessionId, snapshot, live.wake), completed }
        return
      }
      case 'message_update': {
        if (event.message.role !== 'assistant') return
        const callEnded = event.assistantMessageEvent.type === 'toolcall_end'
        if (event.assistantMessageEvent.type === 'toolcall_end') {
          live.source?.completed.add(event.assistantMessageEvent.toolCall.id)
        }
        projectAssistant(sessionId, live, event.message, false)
        // A finished call shows at once: a message line the moment its text is complete, and the
        // tool's row before it runs, so the tool's own updates land on that row.
        if (callEnded) flush(sessionId, live)
        return
      }
      case 'message_end': {
        if (event.message.role !== 'assistant' || !live.source) return
        const previous = live.step
        live.step = event.message
        if (previous && messagesOnly(previous) && emptyFailure(event.message)) {
          // The model already said its piece and had nothing to add; some providers turn that empty
          // reply into an error. End the turn as finished: no error row, and no retry that could
          // only repeat the messages.
          live.lastStop = { reason: 'stop', error: null }
          const quiet = {
            ...sourceSnapshot(event.message, live.source.completed, messageToolNames, true),
            state: 'complete' as const,
            note: null,
          }
          queueSnapshot(sessionId, live, live.source.id, quiet)
          void live.session.abort().catch(() => {})
        } else {
          live.lastStop = { reason: event.message.stopReason, error: event.message.errorMessage ?? null }
          projectAssistant(sessionId, live, event.message, true)
        }
        // The reply is complete: write it now rather than with the next batch.
        flush(sessionId, live)
        live.pendingBindings.push({ id: live.source.id, message: event.message })
        live.source = null
        return
      }
      case 'tool_execution_start': {
        if (isMessageTool(event.toolName)) return
        // The call's row comes from its reply's snapshot; write that first so it is not made twice.
        flush(sessionId, live)
        ensureToolMessage(sessionId, live, event.toolCallId, event.toolName, event.args)
        return
      }
      case 'tool_execution_update': {
        if (isMessageTool(event.toolName)) return
        const id = live.tools.get(event.toolCallId)
        if (!id) return
        const now = Date.now()
        if (now - (live.lastToolUpdate.get(id) ?? 0) < TOOL_UPDATE_INTERVAL_MS) return
        live.lastToolUpdate.set(id, now)
        if (getMessage(db, id)?.toolStatus !== 'running') return
        publishMessage(updateToolMessage(db, id, 'running', resultText(event.partialResult)))
        return
      }
      case 'tool_execution_end': {
        if (isMessageTool(event.toolName)) return
        const id = ensureToolMessage(sessionId, live, event.toolCallId, event.toolName, null)
        live.tools.delete(event.toolCallId)
        live.lastToolUpdate.delete(id)
        if (getMessage(db, id)?.toolStatus === 'denied') return
        publishMessage(updateToolMessage(db, id, event.isError ? 'error' : 'done', resultText(event.result)))
        if (!event.isError && (event.toolName === 'edit' || event.toolName === 'write')) {
          safely('record the files this turn wrote', () => rememberTurnFiles(sessionId))
        }
        return
      }
    }
  }

  function recordLiveCursor(sessionId: string, live: Live) {
    const file = live.session.sessionFile
    if (!file) return
    setPiSessionFile(db, sessionId, file)
    if (!existsSync(file)) {
      live.fileMark = null
      return
    }
    try {
      const stats = statSync(file)
      const mark = { size: stats.size, mtime: Math.trunc(stats.mtimeMs) }
      live.fileMark = mark
      setPiSyncState(db, sessionId, {
        offset: mark.size,
        mtime: mark.mtime,
        leafId: live.session.sessionManager.getLeafId(),
      })
    } catch {
      live.fileMark = null
    }
  }

  function hasExternalFileChange(sessionId: string, live: Live): boolean {
    const file = live.session.sessionFile ?? getPiSessionFile(db, sessionId)
    if (!file || !existsSync(file)) return false
    try {
      const stats = statSync(file)
      const size = stats.size
      const mtime = Math.trunc(stats.mtimeMs)
      if (!live.fileMark) return size > 0
      return live.fileMark.size !== size || live.fileMark.mtime !== mtime
    } catch {
      return false
    }
  }

  async function getLive(sessionId: string, model: PiModel): Promise<Live> {
    cancelIdleUnload(sessionId)
    const cached = lives.get(sessionId)
    if (cached) {
      const existing = await cached.catch(() => null)
      if (existing) {
        const fileChanged = hasExternalFileChange(sessionId, existing)
        // An MCP server, a skill switch or a package changed: reopen so pi reads it (and stops the old servers).
        if (!fileChanged && filesMark(existing.configFiles) === existing.configMark) return existing
        lives.delete(sessionId)
        await existing.dispose()
        if (fileChanged && attachmentStore) {
          syncSessionFromPiFile({ db, agentDir, attachments: attachmentStore, hub, expandHome }, sessionId)
        }
      } else {
        lives.delete(sessionId)
      }
    }
    const created = openLive(sessionId, model)
    lives.set(sessionId, created)
    created.catch(() => lives.delete(sessionId))
    return created
  }

  async function openLive(sessionId: string, model: PiModel): Promise<Live> {
    const desk = getSession(db, sessionId)
    if (!desk) throw new HttpError(404, 'Session not found.')
    const cwd = expandHome(desk.workspacePath)
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
      throw new HttpError(400, `The workspace folder ${desk.workspacePath} does not exist on this machine.`)
    }

    if (attachmentStore) {
      syncSessionFromPiFile({ db, agentDir, attachments: attachmentStore, hub, expandHome }, sessionId)
    }

    let live: Live | undefined
    const watched = configFiles(agentDir, cwd)
    const watchedMark = filesMark(watched)
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      extensionFactories: [
        ...builtInExtensions(),
        messageToolsExtension({ endsTurn: (toolCallId) => endsTurnAfter(live, toolCallId) }),
        scheduleToolsExtension({ db, sessionId, now: Date.now, onChange: () => onSchedulesChanged() }),
        taskToolsExtension({ sessionId, start: (input) => startTask(input) }),
        approvalGate(sessionId, () => live),
        toolResultImagesExtension(),
      ],
    })
    await resourceLoader.reload()

    const targetDir = sessionDir ?? ensurePiProjectSessionDir(cwd, agentDir)
    const file = getPiSessionFile(db, sessionId)
    const sessionManager =
      file && existsSync(file) ? SessionManager.open(file, targetDir, cwd) : SessionManager.create(cwd, targetDir)

    for (const event of bindRestoredDisplaySources(db, sessionId, sessionManager.getEntries())) {
      hub.publish(sessionId, event)
    }
    const { session } = await createAgentSession({
      cwd,
      agentDir,
      modelRuntime,
      model,
      resourceLoader,
      sessionManager,
      tools: TOOLS,
    })
    if (session.sessionFile) setPiSessionFile(db, sessionId, session.sessionFile)

    const current: Live = {
      session,
      source: null,
      pendingBindings: [],
      tools: new Map(),
      lastToolUpdate: new Map(),
      mode: 'user',
      wake: null,
      lastStop: null,
      step: null,
      fileMark: null,
      configFiles: watched,
      configMark: watchedMark,
      unwritten: new Map(),
      written: new Set(),
      flushTimer: null,
      flushFailures: 0,
      dispose: async () => {
        unsubscribe()
        if (current.flushTimer) clearTimeout(current.flushTimer)
        current.flushTimer = null
        // pi's dispose() does not tell extensions; without this, MCP servers would outlive the session.
        await session.extensionRunner
          .emit({ type: 'session_shutdown', reason: 'quit' })
          .catch((error) => console.error('could not shut down session extensions', error))
        session.dispose()
      },
    }
    recordLiveCursor(sessionId, current)
    live = current
    const unsubscribe = session.subscribe((event) => {
      try {
        handleEvent(sessionId, current, event)
      } catch (error) {
        console.error('could not record a pi event', error)
      }
    })
    // Starts the extensions (`session_start`): MCP connects its servers in the background here.
    try {
      await session.bindExtensions({
        onError: (error) => console.error(`extension ${error.extensionPath} failed on ${error.event}: ${error.error}`),
      })
    } catch (error) {
      await current.dispose()
      throw error
    }
    return current
  }

  function failTurn(sessionId: string, error: unknown) {
    const text = error instanceof Error ? error.message : String(error)
    const message = insertMessage(db, {
      sessionId,
      role: 'assistant',
      content: `**The agent could not run.** ${text}`,
      status: 'complete',
    })
    publishMessage(message)
  }

  async function runTurn(
    sessionId: string,
    text: string,
    model: PiModel,
    images: TurnImage[],
    userMessageId?: string,
    thinkingLevel?: ThinkingLevel,
  ) {
    let live: Live | undefined
    try {
      live = await getLive(sessionId, model)
      // If external CLI turns arrived just before this user message, keep the user row after them.
      if (userMessageId) {
        const tailOrder = getMaxDisplayOrder(db, sessionId, userMessageId)
        const mine = getMessage(db, userMessageId)
        if (mine && (mine.order?.group ?? 0) <= tailOrder) {
          publishMessage(moveMessageToEnd(db, userMessageId, 'complete'))
        }
      }
      const current = live.session.model
      if (!current || modelKey(current) !== modelKey(model)) await live.session.setModel(model)
      // Session-only: pi clamps the level to what the model supports.
      if (thinkingLevel) live.session.setThinkingLevel(thinkingLevel)
      live.step = null
      await live.session.prompt(
        text,
        images.length
          ? { images: images.map((image) => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })) }
          : undefined,
      )
      await drainWrites(sessionId, live)
      recordLiveCursor(sessionId, live)
    } catch (error) {
      // An HttpError is a problem the user can fix (missing folder, unknown model); it shows in the chat.
      if (!(error instanceof HttpError)) console.error('pi turn failed', error)
      safely('record why the turn failed', () => failTurn(sessionId, error))
    } finally {
      // A turn that threw may still hold the end of its reply.
      if (live) await drainWrites(sessionId, live)
      // In memory first: whatever the database does next, the chat takes messages again.
      running.delete(sessionId)
      if (live) safely('record where the transcript ends', () => recordLiveCursor(sessionId, live!))
      settle(sessionId)
      scheduleIdleUnload(sessionId)
    }
  }

  async function runCompaction(sessionId: string, model: PiModel) {
    let live: Live | undefined
    try {
      live = await getLive(sessionId, model)
      const current = live.session.model
      if (!current || modelKey(current) !== modelKey(model)) await live.session.setModel(model)
      const result = await live.session.compact()
      recordLiveCursor(sessionId, live)
      const after = result.estimatedTokensAfter
      const sizes = after
        ? `${formatTokens(result.tokensBefore)} → ${formatTokens(after)} tokens`
        : `${formatTokens(result.tokensBefore)} tokens summarized`
      publishMessage(
        insertMessage(db, {
          sessionId,
          role: 'assistant',
          content: `_Context compacted · ${sizes}._`,
          status: 'complete',
        }),
      )
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      const expected = error instanceof HttpError || /nothing to compact|already compacted/i.test(text)
      if (!expected) console.error('pi compaction failed', error)
      safely('record why compaction failed', () =>
        publishMessage(
          insertMessage(db, {
            sessionId,
            role: 'assistant',
            content: `**Could not compact the context.** ${text}`,
            status: 'complete',
          }),
        ),
      )
    } finally {
      running.delete(sessionId)
      settle(sessionId)
      scheduleIdleUnload(sessionId)
    }
  }

  return {
    isBusy(sessionId: string) {
      return running.has(sessionId)
    },

    loadedSessionIds() {
      return [...lives.keys()]
    },

    /** `provider/model` to a pi model. Throws an HttpError the user can act on when it is unknown. */
    resolveModel,

    /**
     * Runs one turn started by background events instead of the user. No user row is written: pi records
     * `content` as a custom session entry the model reads as context, and whatever the model says goes
     * through the same projection as any turn. Resolves when the turn has settled. Never waits for an
     * approval: bash, edit and write are refused for the whole turn.
     */
    async runWake(
      sessionId: string,
      input: { batchId: string; content: string; modelId: string; tag?: WakeTag },
    ): Promise<WakeOutcome> {
      if (!getSession(db, sessionId)) throw new HttpError(404, 'Session not found.')
      if (running.has(sessionId)) return { status: 'busy' }
      const model = resolveModel(input.modelId)
      claim(sessionId, () => setSessionStatus(db, sessionId, 'working', undefined, 'wake'))
      let live: Live | undefined
      try {
        live = await getLive(sessionId, model)
        const current = live.session.model
        if (!current || modelKey(current) !== modelKey(model)) await live.session.setModel(model)
        live.mode = 'wake'
        live.wake = input.tag ?? null
        live.lastStop = null
        live.step = null
        await live.session.sendCustomMessage(
          { customType: WAKE_CUSTOM_TYPE, content: input.content, display: true, details: { batchId: input.batchId } },
          { triggerTurn: true },
        )
        await drainWrites(sessionId, live)
        recordLiveCursor(sessionId, live)
        const stop = live.lastStop as Live['lastStop']
        if (stop?.reason === 'aborted') return { status: 'aborted' }
        if (stop?.reason === 'error') return { status: 'error', error: stop.error ?? 'The model returned an error.' }
        return { status: 'completed' }
      } catch (error) {
        if (!(error instanceof HttpError)) console.error('pi wake turn failed', error)
        return { status: 'error', error: error instanceof Error ? error.message : String(error) }
      } finally {
        if (live) await drainWrites(sessionId, live)
        if (live) {
          live.mode = 'user'
          live.wake = null
        }
        running.delete(sessionId)
        if (live) safely('record where the transcript ends', () => recordLiveCursor(sessionId, live!))
        const next = queued.get(sessionId)
        queued.delete(sessionId)
        // A message the user sent meanwhile goes now, without the chat settling in between.
        if (!next || !safely('start the message sent during the background turn', next)) {
          settle(sessionId)
          scheduleIdleUnload(sessionId)
        }
      }
    },

    /** Whether a wake batch already reached this chat's pi transcript, so recovery never replays it. */
    wakeDelivered(sessionId: string, batchId: string) {
      const file = getPiSessionFile(db, sessionId)
      if (!file || !existsSync(file)) return false
      return SessionManager.open(file, sessionDir)
        .getEntries()
        .some(
          (entry) =>
            entry.type === 'custom_message' &&
            entry.customType === WAKE_CUSTOM_TYPE &&
            (entry.details as { batchId?: unknown } | undefined)?.batchId === batchId,
        )
    },

    /** Persists a session title into Pi's `.jsonl` (`session_info`) when a transcript file exists. */
    renameInPi(sessionId: string, title: string) {
      if (running.has(sessionId)) return
      const sync = getPiSyncState(db, sessionId)
      const file = sync?.file
      if (!file || !existsSync(file)) return
      try {
        const prevSize = statSync(file).size
        const manager = SessionManager.open(file, sessionDir)
        manager.appendSessionInfo(title)
        const stats = statSync(file)
        const mtime = Math.trunc(stats.mtimeMs)
        // Only advance the body sync cursor if the file was already synced to EOF;
        // otherwise keep `offset` intact so opening an unprojected chat still loads its messages.
        if (sync.offset > 0 && sync.offset === prevSize) {
          setPiSyncState(db, sessionId, { offset: stats.size, mtime, leafId: manager.getLeafId() })
        } else {
          setPiIndexState(db, sessionId, { size: stats.size, mtime })
        }
        // Invalidate cached live session so its next turn sees the updated leafId.
        cancelIdleUnload(sessionId)
        const cached = lives.get(sessionId)
        if (cached) {
          lives.delete(sessionId)
          void cached.then((live) => live.dispose()).catch(() => {})
        }
      } catch (error) {
        console.error('could not persist session name to pi transcript', error)
      }
    },

    /**
     * `images` go to the model; `attachments` are the same images already saved for display.
     * Saving happens first so a refused turn does not leave files behind (the caller cleans up).
     */
    startTurn(
      sessionId: string,
      userText: string,
      modelId: string,
      images: TurnImage[] = [],
      attachments: AttachmentDTO[] = [],
      thinkingLevel?: ThinkingLevel,
    ) {
      const session = getSession(db, sessionId)
      if (!session) throw new HttpError(404, 'Session not found.')
      const model = resolveModel(modelId)
      if (images.length && !acceptsImages(model)) {
        throw new HttpError(400, `${model.name || model.id} cannot read images. Pick another model or remove them.`)
      }
      const title =
        session.title === 'New chat' ? titleFromPrompt(userText || (images.length ? 'Image' : '')) : undefined
      const begin = (userMessageId: string) => {
        const next = claim(sessionId, () => setSessionStatus(db, sessionId, 'working', title))
        void runTurn(sessionId, userText, model, images, userMessageId, thinkingLevel).catch((error) =>
          console.error('pi turn failed', error),
        )
        return next
      }

      if (running.has(sessionId)) {
        // The chat is answering a background event, not the user: take the message and send it after.
        if (session.runKind !== 'wake' || queued.has(sessionId)) {
          throw new HttpError(409, 'The agent is still working in this chat. Wait for it or stop it first.')
        }
        setSessionModel(db, sessionId, modelKey(model))
        const waiting = insertMessage(db, {
          sessionId,
          role: 'user',
          content: userText,
          attachments,
          status: 'pending',
        })
        publishMessage(waiting)
        queued.set(sessionId, () => {
          // Below whatever the background turn wrote, as it is answered after it.
          publishMessage(moveMessageToEnd(db, waiting.id, 'complete'))
          begin(waiting.id)
        })
        return { session, userMessage: waiting, queued: true }
      }

      if (attachmentStore) {
        syncSessionFromPiFile({ db, agentDir, attachments: attachmentStore, hub, expandHome }, sessionId)
      }

      setSessionModel(db, sessionId, modelKey(model))
      const userMessage = insertMessage(db, {
        sessionId,
        role: 'user',
        content: userText,
        attachments,
        status: 'complete',
      })
      publishMessage(userMessage)
      const next = begin(userMessage.id)
      return { session: next ?? session, userMessage }
    },

    /** Skills and prompt templates pi would expand for a message in this folder. */
    async listCommands(workspacePath: string): Promise<CommandDTO[]> {
      const cwd = expandHome(workspacePath)
      if (!existsSync(cwd) || !statSync(cwd).isDirectory()) return []
      const loader = new DefaultResourceLoader({
        cwd,
        agentDir,
        noExtensions: true,
        noThemes: true,
        noContextFiles: true,
      })
      await loader.reload()
      const scopeOf = (scope: string): CommandDTO['scope'] => (scope === 'project' ? 'project' : 'user')
      const prompts: CommandDTO[] = loader.getPrompts().prompts.map((prompt) => ({
        kind: 'prompt',
        name: prompt.name,
        description: prompt.description,
        argumentHint: prompt.argumentHint ?? null,
        scope: scopeOf(prompt.sourceInfo.scope),
      }))
      const skills: CommandDTO[] = loader.getSkills().skills.map((skill) => ({
        kind: 'skill',
        name: `skill:${skill.name}`,
        description: skill.description,
        argumentHint: null,
        scope: scopeOf(skill.sourceInfo.scope),
      }))
      const byName = (a: CommandDTO, b: CommandDTO) => a.name.localeCompare(b.name)
      return [...prompts.sort(byName), ...skills.sort(byName)]
    },

    /** How full the context is. `null` until pi has the chat loaded (after a turn since the server started). */
    async contextUsage(sessionId: string): Promise<ContextUsageDTO | null> {
      if (!getSession(db, sessionId)) throw new HttpError(404, 'Session not found.')
      const live = await lives.get(sessionId)?.catch(() => null)
      const usage = live?.session.getContextUsage()
      if (!usage) return null
      return { tokens: usage.tokens, contextWindow: usage.contextWindow, percent: usage.percent }
    },

    /**
     * Summarizes older turns so the chat fits the context window again. Runs in the background like a
     * turn: the chat shows as working, then a note with the before and after sizes lands in the transcript.
     */
    startCompaction(sessionId: string, modelId: string) {
      const session = getSession(db, sessionId)
      if (!session) throw new HttpError(404, 'Session not found.')
      if (running.has(sessionId)) {
        throw new HttpError(409, 'The agent is still working in this chat. Wait for it or stop it first.')
      }
      if (!getPiSessionFile(db, sessionId)) throw new HttpError(400, 'Nothing to compact yet. Send a message first.')
      const model = resolveModel(modelId)
      const next = claim(sessionId, () => setSessionStatus(db, sessionId, 'working', undefined, 'compaction'))
      void runCompaction(sessionId, model).catch((error) => console.error('pi compaction failed', error))
      return { session: next ?? session }
    },

    decide(toolId: string, decision: Decision) {
      const message = getMessage(db, toolId)
      if (!message || message.role !== 'tool') throw new HttpError(404, 'Tool call not found.')
      const waiter = waiters.get(toolId)
      if (message.toolStatus !== 'pending' || !waiter) {
        throw new HttpError(409, 'That tool call is no longer waiting.')
      }
      waiter.resolve(decision)
      return { ok: true as const }
    },

    /**
     * Re-evaluates open approval prompts in a chat after its `approvalMode` changes, automatically
     * releasing any pending call that the new mode allows without asking.
     */
    recheckApprovals(sessionId: string) {
      const deskSession = getSession(db, sessionId)
      if (!deskSession) return
      for (const [, waiter] of [...waiters.entries()]) {
        if (waiter.sessionId !== sessionId) continue
        if (
          !shouldAskApproval(
            approvalModeOf(deskSession),
            deskSession.workspacePath,
            waiter.toolName,
            waiter.input,
            waiter.hints,
          )
        ) {
          waiter.resolve('approve')
        }
      }
    },

    async abort(sessionId: string) {
      if (!getSession(db, sessionId)) throw new HttpError(404, 'Session not found.')
      for (const [, waiter] of waiters) {
        if (waiter.sessionId === sessionId) waiter.resolve('deny')
      }
      const live = lives.get(sessionId)
      if (live) await (await live.catch(() => null))?.session.abort()
      return { ok: true as const }
    },

    async closeSession(sessionId: string) {
      cancelIdleUnload(sessionId)
      for (const [, waiter] of waiters) {
        if (waiter.sessionId === sessionId) waiter.resolve('deny')
      }
      const pending = lives.get(sessionId)
      lives.delete(sessionId)
      running.delete(sessionId)
      queued.delete(sessionId)
      if (pending) {
        const live = await pending.catch(() => null)
        if (live) {
          await live.session.abort().catch(() => {})
          await live.dispose()
        }
      }
    },

    async dispose() {
      disposed = true
      unsubSubscribers()
      for (const timer of idleTimers.values()) clearTimeout(timer)
      idleTimers.clear()
      for (const [, waiter] of waiters) waiter.resolve('deny')
      const all = await Promise.allSettled(lives.values())
      await Promise.allSettled(
        all.map((result) => (result.status === 'fulfilled' ? result.value.dispose() : undefined)),
      )
      lives.clear()
    },
  }
}

export type Agent = ReturnType<typeof createAgent>

/** An image for one prompt, base64 encoded. */
export type TurnImage = { mimeType: string; data: string; name?: string | null }

export function acceptsImages(model: { input?: readonly string[] }) {
  return Boolean(model.input?.includes('image'))
}

export function modelKey(model: { provider: string; id: string }) {
  return `${model.provider}/${model.id}`
}

export const titleFromPrompt = shortenTitle
export const resultText = flattenToolResult

function toToolInput(args: unknown): ToolInput | null {
  if (args && typeof args === 'object' && !Array.isArray(args)) return args as ToolInput
  return null
}
