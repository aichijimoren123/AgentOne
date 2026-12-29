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
import { appendPluginContexts } from '../agent-plugins/context-block.ts'
import type { HookHost } from '../agent-plugins/dispatch.ts'
import { agentPluginsExtension, runUserPromptSubmitHooks } from '../agent-plugins/extension.ts'
import { createHookMonitor, type HookMonitor } from '../agent-plugins/monitor.ts'
import { pluginsHome } from '../agent-plugins/paths.ts'
import { createPluginRegistry, type PluginRegistry } from '../agent-plugins/registry.ts'
import {
  deleteMessage,
  setMessageBlocked,
  setMessageQueued,
  getMaxDisplayOrder,
  getMessage,
  getPiSessionFile,
  getPiSyncState,
  createSessionWithFile,
  getSession,
  getSessionModel,
  getSessionWorktree,
  insertMessage,
  renameSession,
  setSessionApprovalMode,
  setSessionWorktree,
  moveMessageToEnd,
  setPiIndexState,
  setPiSessionFile,
  setPiSyncState,
  setSessionModel,
  setSessionStatus,
  updateToolMessage,
} from '../chat/session-store.ts'
import { bringBackWorktree } from '../chat/session-root.ts'
import type { AttachmentStore } from '../chat/attachments.ts'
import type { UploadDTO, UploadStore } from '../chat/uploads.ts'
import type { Hub } from '../events/hub.ts'
import { recordTurnRollup } from '../changes/turn-rollup.ts'
import { expandHome } from '../projects/folders.ts'
import { INTELLIGENT_UI, intelligentUiExtension } from './intelligent-ui.ts'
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
import type { TurnSignal } from '../push/turn-notify.ts'
import type { TaskInput } from '../tasks/task-store.ts'
import { taskToolNames, taskToolsExtension } from '../tasks/task-tools.ts'
import { nameOf } from '../video/video-models.ts'
import { videoToolNames, videoToolsExtension } from '../video/video-tools.ts'
import { sourceSnapshot, type DisplaySource } from '../chat/message-projection.ts'
import { estimateContextTokens, summarizeBranch } from '../chat/context-usage.ts'
import { forkPoint, forkTitle, latestForkPoint } from '../chat/fork.ts'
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
  QueueDelivery,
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
  ...videoToolNames,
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
/** `customType` of a note only the model reads. */
const NOTE_CUSTOM_TYPE = 'agent-desk.note'
/** Nobody is there to approve, so a wake turn never changes the machine. */
const WAKE_BLOCKED_REASON =
  'Blocked: this turn was started by a background event, not by the user, so it cannot change files, run commands, change schedules or use tools that change things. Tell the user what you would do and let them ask for it.'

/**
 * pi's own extensions and the desk's rich replies, loaded the way the `pi` CLI loads them: a `-builtin:<name>` entry in the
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
    { name: INTELLIGENT_UI, factory: intelligentUiExtension(), builtin: true },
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
function configFiles(agentDir: string, cwd: string, pluginRegistry: PluginRegistry) {
  const files = [
    join(getAgentDir(), 'mcp.json'),
    join(cwd, '.pi', 'mcp.json'),
    join(agentDir, 'mcp-auth.json'),
    join(agentDir, 'settings.json'),
    join(cwd, '.pi', 'settings.json'),
    join(agentDir, 'skills'),
    join(homedir(), '.agents', 'skills'),
    join(cwd, '.pi', 'skills'),
    join(cwd, '.agents', 'skills'),
    pluginRegistry.registryPath(),
    pluginsHome(),
  ]
  for (const { plugin } of pluginRegistry.listEnabled()) {
    files.push(
      join(plugin.root, 'plugin.json'),
      join(plugin.root, 'mcp.json'),
      join(plugin.root, 'hooks.json'),
      join(plugin.root, 'skills'),
    )
    for (const skill of plugin.skills) files.push(skill.file)
    for (const hook of plugin.hooks) files.push(hook.command)
    for (const server of plugin.mcpServers) {
      if (server.type === 'stdio') files.push(server.command)
    }
  }
  return files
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
  /** Files sent with messages: a message taken back hands its files back as drafts. */
  uploads?: UploadStore
  /** Models to offer even when pi does not list them as available (tests, demo provider). */
  extraModels?: PiModel[]
  /** The agent created or cancelled a schedule with its tools. */
  onSchedulesChanged?: () => void
  /** Queues an approved background command for a chat. */
  startTask?: (input: TaskInput) => TaskDTO | string
  /** The model that watches videos for `watch_video`; null when none here can. */
  videoModel?: () => Promise<PiModel | null>
  /** Called when something happened the user might want to know about away from the screen. */
  onTurnSignal?: (signal: TurnSignal) => void
  /** Grace period before unloading an idle in-memory Pi session with zero subscribers. Default 60s; 0 disables. */
  idleUnloadMs?: number
  /** Installed Agent Plugins on this machine. */
  pluginRegistry?: PluginRegistry
  /** Records hook runs and recent failures. */
  hookMonitor?: HookMonitor
}

function approvalModeOf(session: Pick<SessionDTO, 'approvalMode'> | null): ApprovalMode {
  return session?.approvalMode ?? 'ask'
}

/** One live pi session, bound to one desk session. */
type Live = {
  session: AgentSession
  /** `answer`: the provider marked its text as the turn's reply (see `message_update`). */
  source: { id: string; completed: Set<string>; answer: boolean } | null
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
  /** Tool call IDs that a PreToolUse plugin hook allowed (consumed by `approvalGate`). */
  pluginAllowed: Map<string, string[]>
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
  /**
   * User messages handed to pi's queue and not delivered yet, by queue. Each entry is a desk message
   * id. pi sends `queue_update` before `message_start`, so a shorter queue names what was delivered.
   */
  queue: Record<QueueDelivery, string[]>
  /** The lengths of pi's two queues as of the last `queue_update`, to spot which one shrank. */
  piQueue: Record<QueueDelivery, number>
  /** While a withdrawal is re-queuing the rest, the shrinking queues are ours, not deliveries. */
  requeueing: boolean
  /** The desk row whose delivery pi is starting; claimed at `message_start`. */
  arriving: string | null
  /**
   * What was handed to pi, by row id: the text (pi's `message_start` carries the same text) and the
   * images, so a queue cleared to withdraw or promote one message can be put back whole.
   */
  queuedInput: Map<string, HeldInput>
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

/** A message taken back before pi read it. `files` only when it had some, so older clients see the same shape. */
type Unsent = { text: string; images: number; pictures?: UploadDTO[]; files?: UploadDTO[] }

/** A message desk is holding because pi cannot take it yet: it has not started, or is compacting. `text` is what pi gets. */
type HeldInput = {
  id: string
  text: string
  images: TurnImage[]
  delivery: QueueDelivery
}

export function createAgent({
  db,
  hub,
  modelRuntime,
  agentDir,
  sessionDir,
  attachments: attachmentStore,
  uploads: uploadStore,
  extraModels = [],
  onSchedulesChanged = () => {},
  startTask = () => 'Background tasks are not available.',
  videoModel = async () => null,
  /** A turn ended, failed, or a tool is waiting: whether that is worth a notification is up to L2. */
  onTurnSignal = () => {},
  idleUnloadMs = DEFAULT_IDLE_UNLOAD_MS,
  pluginRegistry = createPluginRegistry({ agentDir }),
  hookMonitor = createHookMonitor(agentDir),
}: AgentOptions) {
  recoverDisplaySources(db)
  const lives = new Map<string, Promise<Live>>()
  const idleTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Desk sessions with a turn in flight, from the POST until pi settles. */
  const running = new Set<string>()
  /** Per-session serial queue for UserPromptSubmit hooks so queued messages never reorder. */
  const promptGates = new Map<string, Promise<void>>()
  /** Desk tool message id → the approval the gate is waiting on. */
  const waiters = new Map<string, Waiter>()
  /** A message the user sent while a wake turn was running; it starts when that turn settles. */
  const queued = new Map<string, () => void>()
  /**
   * Messages desk holds because pi cannot take them yet: the turn is starting up, pi is compacting, or
   * the run is a background wake turn. Handed to pi (or run as a new turn) when it can take them.
   */
  const held = new Map<string, HeldInput[]>()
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

  function hookHostFor(sessionId: string, getLive: () => Live | undefined): HookHost {
    return {
      plugins: () => pluginRegistry.listEnabled().map((item) => item.plugin),
      onRun: (record) => hookMonitor.record(sessionId, record),
      onAllowed: (toolCallId, plugins) => {
        getLive()?.pluginAllowed.set(toolCallId, plugins)
      },
      onDenied: (toolCallId, denials) => {
        const live = getLive()
        if (!live) return
        flush(sessionId, live)
        const call = live.step?.content.find((block) => block.type === 'toolCall' && block.id === toolCallId)
        const toolName = call && call.type === 'toolCall' ? call.name : 'tool'
        const args = call && call.type === 'toolCall' ? call.arguments : null
        const messageId = ensureToolMessage(sessionId, live, toolCallId, toolName, args)
        publishMessage(
          updateToolMessage(db, messageId, 'denied', denials.map((d) => `${d.plugin}: ${d.reason}`).join('\n')),
        )
      },
      onContinuationRefused: (plugins) => {
        publishMessage(
          insertMessage(db, {
            sessionId,
            role: 'assistant',
            content: `_Plugin continuation limit reached (${plugins.join(', ')})._`,
            status: 'complete',
          }),
        )
      },
    }
  }

  function runPromptHookSerial<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
    const prev = promptGates.get(sessionId) ?? Promise.resolve()
    const next = prev.catch(() => {}).then(work)
    const settled = next.then(
      () => {},
      () => {},
    )
    promptGates.set(sessionId, settled)
    return next
  }
  async function videoModelName() {
    const model = await videoModel().catch(() => null)
    return model ? `${nameOf(model)} (${model.provider})` : null
  }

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
          live.pluginAllowed.delete(event.toolCallId)
          if (allowedInWake(event.toolName, hints)) return undefined
          const messageId = ensureToolMessage(sessionId, live, event.toolCallId, event.toolName, event.input)
          // Not terminated: the model can still tell the user what it found.
          publishMessage(updateToolMessage(db, messageId, 'denied', ''))
          return { block: true, reason: WAKE_BLOCKED_REASON }
        }

        const allowedBy = live.pluginAllowed.get(event.toolCallId)
        live.pluginAllowed.delete(event.toolCallId)

        const deskSession = getSession(db, sessionId)
        const mode = approvalModeOf(deskSession)
        const workspacePath = deskSession?.workspacePath ?? ctx.cwd
        if (!shouldAskApproval(mode, workspacePath, event.toolName, event.input, hints)) return undefined

        if (mode === 'auto' && allowedBy && allowedBy.length > 0) return undefined

        // What the card says beyond the call itself: the plugins that allowed it, and where a video goes.
        const sentTo = event.toolName === 'watch_video' ? await videoModelName() : null
        const notes = { ...(allowedBy?.length ? { allowedBy } : {}), ...(sentTo ? { sentTo } : {}) }
        const noted = Object.keys(notes).length > 0
        const storedInput =
          noted && event.input && typeof event.input === 'object' && !Array.isArray(event.input)
            ? { ...(event.input as Record<string, unknown>), ...notes }
            : event.input

        const messageId = ensureToolMessage(sessionId, live, event.toolCallId, event.toolName, storedInput)
        publishMessage(
          updateToolMessage(db, messageId, 'pending', undefined, noted ? toToolInput(storedInput) : undefined),
        )
        safely('notify that an approval is waiting', () =>
          onTurnSignal({ kind: 'approval', sessionId, toolName: event.toolName, input: storedInput }),
        )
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
    queueSnapshot(
      sessionId,
      live,
      source.id,
      sourceSnapshot(message, source.completed, messageToolNames, final, source.answer),
    )
  }

  function handleEvent(sessionId: string, live: Live, event: AgentSessionEvent) {
    bindSources(sessionId, live)
    switch (event.type) {
      case 'message_start': {
        if (event.message.role !== 'assistant') {
          // A queued message reaching the model: it is where it was said from now on, after whatever
          // the turn has written so far.
          claimDelivery(sessionId, live, userTextOf(event.message))
          return
        }
        const completed = new Set<string>()
        const snapshot = sourceSnapshot(event.message, completed, messageToolNames, false)
        live.source = { id: createDisplaySource(db, sessionId, snapshot, live.wake), completed, answer: false }
        return
      }
      case 'queue_update': {
        noteQueue(sessionId, live, event)
        return
      }
      case 'message_update': {
        if (event.message.role !== 'assistant') return
        const callEnded = event.assistantMessageEvent.type === 'toolcall_end'
        if (event.assistantMessageEvent.type === 'toolcall_end') {
          live.source?.completed.add(event.assistantMessageEvent.toolCall.id)
        }
        // A partial message is `pending` until the provider says how it ends. OpenAI's Responses API says so before
        // the first word of the reply (`phase: final_answer`), which pi turns into `stop`; others only at the end.
        if (event.assistantMessageEvent.type === 'text_start' && event.message.stopReason === 'stop' && live.source) {
          live.source.answer = true
        }
        projectAssistant(sessionId, live, event.message, false)
        // A finished call shows at once: a message line the moment its text is complete, and the
        // tool's row before it runs, so the tool's own updates land on that row.
        // A call just begun shows as being prepared: its arguments can take a while.
        if (callEnded || event.assistantMessageEvent.type === 'toolcall_start') flush(sessionId, live)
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

  /**
   * pi sends `queue_update` right before a queued message starts, so a queue that got shorter names
   * what it is delivering. Matching on the text would not do: pi expands `/skill:` and templates
   * before queueing, and the delivered text is the expanded one.
   */
  function noteQueue(
    sessionId: string,
    live: Live,
    event: { steering: readonly string[]; followUp: readonly string[] },
  ) {
    const size = { steer: event.steering.length, followUp: event.followUp.length }
    // While withdrawing or re-queuing, the queue shrinks on desk's own account: that is no delivery.
    if (live.requeueing) return
    if (size.steer < live.piQueue.steer) claimFirst(live, 'steer')
    else if (size.followUp < live.piQueue.followUp) claimFirst(live, 'followUp')
    live.piQueue = size
    // Anything still held goes the moment pi is streaming (a turn just began, or a compaction ended).
    void drainHeld(sessionId, live).catch((error) => console.error('could not queue a held message', error))
  }

  /** The text of a message pi is starting, as the row would hold it. */
  function userTextOf(message: unknown) {
    const content = (message as { content?: { type: string; text?: string }[] }).content
    if (!Array.isArray(content)) return ''
    return content
      .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
      .join('')
      .trim()
  }

  /** The queued row whose text is exactly this one, if any. */
  function firstQueuedWithText(live: Live, text: string) {
    for (const delivery of ['steer', 'followUp'] as QueueDelivery[]) {
      const id = live.queue[delivery].find((item) => live.queuedInput.get(item)?.text === text)
      if (id) {
        live.queue[delivery] = live.queue[delivery].filter((item) => item !== id)
        live.queuedInput.delete(id)
        return id
      }
    }
    return null
  }

  /** The head of a queue is on its way: remember it until its `message_start` names the row. */
  function claimFirst(live: Live, delivery: QueueDelivery) {
    const id = live.queue[delivery].shift()
    if (!id) return
    live.arriving = id
    live.queuedInput.delete(id)
  }

  /** The queued message pi just started is now an ordinary message in the transcript. */
  function claimDelivery(sessionId: string, live: Live, text: string) {
    // The queue update names it when it can; matching the text covers a queue pi drained itself.
    const id = live.arriving ?? firstQueuedWithText(live, text)
    live.arriving = null
    if (!id) return
    // Whatever the turn wrote before it is written first, so the row lands in order.
    flush(sessionId, live)
    publishMessage(moveMessageToEnd(db, id, 'complete'))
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

  /** Adds an entry to an idle chat's transcript file, when it has one, without the chat's rows being read again. */
  function appendToPi(sessionId: string, write: (manager: SessionManager) => void) {
    if (running.has(sessionId)) return
    const sync = getPiSyncState(db, sessionId)
    const file = sync?.file
    if (!file || !existsSync(file)) return
    try {
      const prevSize = statSync(file).size
      const manager = SessionManager.open(file, sessionDir)
      write(manager)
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
      console.error('could not add to the pi transcript', error)
    }
  }

  async function openLive(sessionId: string, model: PiModel): Promise<Live> {
    const desk = getSession(db, sessionId)
    if (!desk) throw new HttpError(404, 'Session not found.')
    bringBackWorktree(db, hub, desk)
    const cwd = expandHome(desk.workspacePath)
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
      throw new HttpError(400, `The workspace folder ${desk.workspacePath} does not exist on this machine.`)
    }

    if (attachmentStore) {
      syncSessionFromPiFile({ db, agentDir, attachments: attachmentStore, hub, expandHome }, sessionId)
    }

    let live: Live | undefined
    const watched = configFiles(agentDir, cwd, pluginRegistry)
    const watchedMark = filesMark(watched)
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      extensionFactories: [
        ...builtInExtensions(),
        agentPluginsExtension({
          sessionId,
          plugins: () => pluginRegistry.listEnabled().map((item) => item.plugin),
          hooks: hookHostFor(sessionId, () => live),
        }),
        messageToolsExtension({ endsTurn: (toolCallId) => endsTurnAfter(live, toolCallId) }),
        scheduleToolsExtension({ db, sessionId, now: Date.now, onChange: () => onSchedulesChanged() }),
        taskToolsExtension({ sessionId, start: (input) => startTask(input) }),
        videoToolsExtension({ modelRuntime, videoModel }),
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
      pluginAllowed: new Map(),
      unwritten: new Map(),
      written: new Set(),
      flushTimer: null,
      flushFailures: 0,
      queue: { steer: [], followUp: [] },
      piQueue: { steer: 0, followUp: 0 },
      requeueing: false,
      arriving: null,
      queuedInput: new Map(),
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

  /**
   * While the agent works a message waits for the end of the turn unless it is asked in sooner: the
   * Queue sheet's up arrow (or ⌘/Ctrl+Enter) promotes it to a steer.
   */
  function deliveryOf(value: unknown): QueueDelivery {
    return value === 'steer' ? 'steer' : 'followUp'
  }

  /**
   * pi runs an extension command on the spot, even mid-turn (`_tryExecuteExtensionCommand`). A queued
   * `/mcp` would take over the running turn, so only skill commands and prompt templates go in.
   */
  function rejectCommandWhileBusy(text: string) {
    if (!text.startsWith('/') || text.startsWith('/skill:')) return
    throw new HttpError(400, 'Commands cannot run while the agent is working. Wait for the turn to end.')
  }

  function toPiImages(images: TurnImage[]) {
    return images.length
      ? { images: images.map((image) => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })) }
      : undefined
  }

  /** Hands a queued message to pi's queue. `isStreaming` is the only moment pi accepts one. */
  async function handToPi(live: Live, input: HeldInput) {
    live.queue[input.delivery].push(input.id)
    live.queuedInput.set(input.id, input)
    await live.session.prompt(input.text, {
      ...toPiImages(input.images),
      streamingBehavior: input.delivery,
    })
    // pi's own `queue_update` may arrive after this returns: count it here so a camera that later
    // shrinks is recognised as that message being delivered, not as a queue desk emptied itself.
    live.piQueue[input.delivery] = Math.min(live.piQueue[input.delivery] + 1, live.queue[input.delivery].length)
  }

  /**
   * Puts a message sent mid-turn where it can wait for pi: its queue when pi is streaming, desk's own
   * `held` while the turn is starting up (pi would start a second run) or when it is a wake turn or a
   * compaction (pi takes none of those). Runs UserPromptSubmit hooks serially first.
   *
   * The hooks can take seconds. Meanwhile the sender may take the message back (withdraw, stop), and the turn it
   * was meant for may end. So once they answer, a message that is no longer waiting is dropped, and one whose turn
   * already ended starts a turn of its own instead of sitting in `held` with nothing to pick it up.
   */
  async function enqueue(sessionId: string, input: HeldInput, takesNow: boolean, model: PiModel, userText?: string) {
    const deskSession = getSession(db, sessionId)
    const cwd = deskSession ? expandHome(deskSession.workspacePath) : ''
    const check = await runPromptHookSerial(sessionId, () =>
      runUserPromptSubmitHooks(
        hookHostFor(sessionId, () => undefined),
        {
          sessionId,
          cwd,
          prompt: userText ?? input.text,
        },
      ),
    )
    const delivery = stillQueued(input.id)
    if (!delivery) return
    if (check.decision === 'deny') {
      const denial = check.denials[0]!
      const updated = setMessageBlocked(db, input.id, {
        plugin: denial.plugin,
        reason: check.denials.map((d) => d.reason).join('; '),
      })
      publishMessage(updated)
      return
    }
    const withContext: HeldInput =
      check.contexts.length > 0 ? { ...input, text: appendPluginContexts(input.text, check.contexts) } : input
    // "Send now" while the hooks ran made a follow-up a steer. A wake turn or compaction takes neither, so it waits.
    const finalInput: HeldInput = takesNow ? { ...withContext, delivery } : withContext
    if (takesNow) {
      const live = await lives.get(sessionId)?.catch(() => null)
      if (!stillQueued(input.id)) return
      if (live?.session.isStreaming) {
        await handToPi(live, finalInput)
        return
      }
    }
    hold(sessionId, finalInput, model)
  }

  /** How a queued message is still to be delivered, or `null` once it was taken back or delivered. */
  function stillQueued(messageId: string): QueueDelivery | null {
    const message = getMessage(db, messageId)
    return message?.queued === 'steer' || message?.queued === 'followUp' ? message.queued : null
  }

  /**
   * Puts a message in `held`. A running turn hands it on when it ends (`startHeld`). When the turn already ended
   * (its UserPromptSubmit check outlasted it), the message starts a turn now, as if it had been sent to an idle chat.
   */
  function hold(sessionId: string, input: HeldInput, model: PiModel) {
    held.set(sessionId, [...(held.get(sessionId) ?? []), input])
    if (running.has(sessionId)) return
    try {
      claim(sessionId, () => setSessionStatus(db, sessionId, 'working'))
    } catch (error) {
      console.error('could not start the message whose turn had ended', error)
      return
    }
    if (!startHeld(sessionId, model)) {
      running.delete(sessionId)
      settle(sessionId)
    }
  }

  /** Gives the held messages to pi, once it has a run going. Called on the first event of a turn. */
  /** Registers held messages in pi's queue without starting a run: the next `prompt()` picks them up. */
  async function handHeldToQueue(sessionId: string, live: Live) {
    const list = held.get(sessionId)
    if (!list?.length) return
    held.delete(sessionId)
    for (const input of list) {
      try {
        await handToPi(live, input)
      } catch (error) {
        console.error('could not queue a message into the turn', error)
        held.set(sessionId, [...(held.get(sessionId) ?? []), input])
      }
    }
  }

  /** After a run turned out to be in flight (a compaction, a retry): held messages join it now. */
  async function drainHeld(sessionId: string, live: Live) {
    if (!live.session.isStreaming) return
    await handHeldToQueue(sessionId, live)
  }

  /**
   * Starts a new turn from the first held message, with any others queued after it. `false` when there
   * is nothing held for this chat. Runs in the same `running` claim: the chat does not settle between.
   */
  function startHeld(sessionId: string, model: PiModel): boolean {
    const list = held.get(sessionId)
    if (!list?.length) return false
    held.delete(sessionId)
    const [first, ...rest] = list
    // The rest waits for this turn's end, then runs as a turn of its own: pi has stopped by then, so
    // `streamingBehavior` no longer applies and a follow-up would never be read.
    if (rest.length) held.set(sessionId, rest)
    const started = safely('start the message sent during the background turn', () => {
      publishMessage(moveMessageToEnd(db, first!.id, 'complete'))
      running.add(sessionId)
      void runTurn(sessionId, first!.text, model, first!.images, first!.id, undefined, undefined, true).catch((error) =>
        console.error('pi turn failed', error),
      )
    })
    if (!started) held.set(sessionId, list)
    return started
  }

  /**
   * After `prompt()` returns: anything not delivered goes in now, in this same turn. pi checks its
   * queues a moment before the run ends, so a message that lands in that gap would sit there forever.
   */
  async function deliverLeftovers(sessionId: string, live: Live) {
    for (let round = 0; round < 5; round++) {
      await drainHeld(sessionId, live)
      // What pi still holds, by the rows desk kept for them. pi checked its queues a moment before the
      // run ended, so a message in this gap would sit there forever: take them back and send them again.
      if (!live.queue.steer.length && !live.queue.followUp.length) return
      const inputs = [...live.queue.steer, ...live.queue.followUp]
        .map((id) => live.queuedInput.get(id))
        .filter((input): input is HeldInput => Boolean(input))
      live.requeueing = true
      try {
        live.session.clearQueue()
      } finally {
        live.requeueing = false
      }
      live.queue = { steer: [], followUp: [] }
      live.piQueue = { steer: 0, followUp: 0 }
      live.queuedInput.clear()
      live.arriving = null
      if (!inputs.length) return
      // pi has stopped, so none of them can join a run: each starts one of its own, in order, with its
      // row moved below what came before, as any turn's is.
      for (const input of inputs) {
        publishMessage(moveMessageToEnd(db, input.id, 'complete'))
        await live.session.prompt(input.text, toPiImages(input.images))
      }
    }
  }

  /**
   * A stop: everything not delivered comes back. pi's queues are cleared first (its `abort` leaves them),
   * the rows are removed and their text returned so the device that stopped can put it back in the box.
   */
  function takeUnsent(sessionId: string, live: Live) {
    live.requeueing = true
    try {
      live.session.clearQueue()
    } finally {
      live.requeueing = false
    }
    const ids = [...live.queue.steer, ...live.queue.followUp]
    live.queue = { steer: [], followUp: [] }
    live.piQueue = { steer: 0, followUp: 0 }
    live.arriving = null
    const fromHeld = (held.get(sessionId) ?? []).map((input) => input.id)
    held.delete(sessionId)
    const returned: Unsent[] = []
    for (const id of [...ids, ...fromHeld]) {
      const row = getMessage(db, id)
      if (!row || (row.queued !== 'steer' && row.queued !== 'followUp')) continue
      returned.push(unsentOf(row))
      if (attachmentStore) attachmentStore.remove(row.attachments)
      deleteMessage(db, id)
      hub.publish(sessionId, { type: 'message-removed', messageId: id })
    }
    return returned
  }

  /**
   * A message that never reached pi, coming back to the composer: its text, how many images it lost (the ones
   * sent inside the message are not kept), and its uploads, which go back to being drafts it can send again.
   */
  function unsentOf(row: MessageDTO): Unsent {
    const uploads = takeUploads(row)
    const images = row.attachments.filter((item) => !item.path).length - (uploads.pictures?.length ?? 0)
    return { text: row.content, images, ...uploads }
  }

  /** The uploads a message gives back, as `pictures` (shown to the model) and `files` (read by path). */
  function takeUploads(row: MessageDTO): { pictures?: UploadDTO[]; files?: UploadDTO[] } {
    const uploads = uploadStore?.dropMessageRefs(row.id) ?? []
    const shown = new Set(row.attachments.filter((item) => !item.path).map((item) => item.id))
    const pictures = uploads.filter((item) => shown.has(item.id))
    const files = uploads.filter((item) => !shown.has(item.id))
    return { ...(pictures.length ? { pictures } : {}), ...(files.length ? { files } : {}) }
  }

  /** A chat closed or unreachable: its held messages go, saying they were not sent. */
  function dropHeld(sessionId: string) {
    const list = held.get(sessionId) ?? []
    held.delete(sessionId)
    const returned: Unsent[] = []
    for (const input of list) {
      const row = getMessage(db, input.id)
      if (!row) continue
      returned.push(unsentOf(row))
      if (attachmentStore) attachmentStore.remove(row.attachments)
      deleteMessage(db, input.id)
      hub.publish(sessionId, { type: 'message-removed', messageId: input.id })
    }
    return returned
  }

  /**
   * Rewrites pi's queue: pi cannot drop or reorder a single message, so it is cleared and `change`
   * decides what goes back, in what order and how. Images go back too (`queuedInput` kept them).
   * Steers are handed over first, as pi delivers them first.
   */
  async function requeue(sessionId: string, live: Live, change: (inputs: HeldInput[]) => HeldInput[]) {
    const current = [...live.queue.steer, ...live.queue.followUp]
      .map((id) => live.queuedInput.get(id))
      .filter((input): input is HeldInput => Boolean(input))
    live.requeueing = true
    try {
      live.session.clearQueue()
    } finally {
      live.requeueing = false
    }
    live.queue = { steer: [], followUp: [] }
    live.piQueue = { steer: 0, followUp: 0 }
    live.queuedInput.clear()
    const next = change(current)
    const ordered = [
      ...next.filter((input) => input.delivery === 'steer'),
      ...next.filter((input) => input.delivery === 'followUp'),
    ]
    for (const input of ordered) {
      try {
        await handToPi(live, input)
      } catch (error) {
        console.error('could not put a queued message back', error)
        held.set(sessionId, [...(held.get(sessionId) ?? []), input])
      }
    }
  }

  /** Takes one message out of pi's queue; the rest go back in the same order. */
  async function removeFromQueue(sessionId: string, live: Live, messageId: string) {
    if (!live.queue.steer.includes(messageId) && !live.queue.followUp.includes(messageId)) return
    if (live.arriving === messageId) live.arriving = null
    await requeue(sessionId, live, (inputs) => inputs.filter((input) => input.id !== messageId))
  }

  function failTurn(sessionId: string, error: unknown) {
    const text = error instanceof Error ? error.message : String(error)
    safely('notify that the turn failed', () => onTurnSignal({ kind: 'error', sessionId, error: text }))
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
    rawUserText?: string,
    skipPromptHook = false,
  ) {
    const startedAt = Date.now()
    let live: Live | undefined
    let failed = false
    let blockedByHook = false
    try {
      let promptToSend = text
      if (!skipPromptHook) {
        const deskSession = getSession(db, sessionId)
        const cwd = deskSession ? expandHome(deskSession.workspacePath) : ''
        const check = await runPromptHookSerial(sessionId, () =>
          runUserPromptSubmitHooks(
            hookHostFor(sessionId, () => live),
            {
              sessionId,
              cwd,
              prompt: rawUserText ?? text,
            },
          ),
        )
        if (check.decision === 'deny') {
          blockedByHook = true
          if (userMessageId) {
            const denial = check.denials[0]!
            publishMessage(
              setMessageBlocked(db, userMessageId, {
                plugin: denial.plugin,
                reason: check.denials.map((d) => d.reason).join('; '),
              }),
            )
          }
          return
        }
        if (check.contexts.length > 0) {
          promptToSend = appendPluginContexts(promptToSend, check.contexts)
        }
      }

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
      live.queue = { steer: [], followUp: [] }
      live.piQueue = { steer: 0, followUp: 0 }
      await live.session.prompt(promptToSend, toPiImages(images))
      // This prompt is the run: held messages queue behind it, in the order they were sent.
      await handHeldToQueue(sessionId, live)
      await deliverLeftovers(sessionId, live)
      await drainWrites(sessionId, live)
      recordLiveCursor(sessionId, live)
    } catch (error) {
      // An HttpError is a problem the user can fix (missing folder, unknown model); it shows in the chat.
      if (!(error instanceof HttpError)) console.error('pi turn failed', error)
      failed = true
      safely('record why the turn turned out badly', () => failTurn(sessionId, error))
    } finally {
      // A turn that threw may still hold the end of its reply.
      if (live) await drainWrites(sessionId, live)
      // In memory first: whatever the database does next, the chat takes messages again.
      running.delete(sessionId)
      if (live) safely('record where the transcript ends', () => recordLiveCursor(sessionId, live!))
      // A message sent during the turn that did not make it in runs now, without settling in between.
      if (startHeld(sessionId, model)) return
      // A turn the user stopped, or one that failed (already reported), or one blocked by a hook says nothing more.
      const stopped = live?.lastStop?.reason === 'aborted'
      if (!failed && !stopped && !blockedByHook) {
        safely('notify that the turn finished', () =>
          onTurnSignal({ kind: 'finished', sessionId, text: lastReplyText(sessionId), startedAt }),
        )
      }
      settle(sessionId)
      scheduleIdleUnload(sessionId)
    }
  }

  /** The newest thing the agent said, for a "finished" notification's line. */
  function lastReplyText(sessionId: string) {
    const row = db
      .query<{ content: string }, [string]>(
        `SELECT content FROM messages WHERE session_id = ? AND role = 'assistant' AND content != ''
         ORDER BY display_order DESC, item_order DESC, rowid DESC LIMIT 1`,
      )
      .get(sessionId)
    return row?.content ?? ''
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

    /** The largest picture this model takes, when it says. */
    imageLimits(modelId: string) {
      return resolveModel(modelId).inputLimits?.images?.resize
    },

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
        // Messages the user sent meanwhile go now, without the chat settling in between.
        if (!startHeld(sessionId, model)) {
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
      appendToPi(sessionId, (manager) => manager.appendSessionInfo(title))
    },

    /** Leaves the model a note it reads with the next message; the chat does not show it. */
    tellInPi(sessionId: string, note: string) {
      appendToPi(sessionId, (manager) => manager.appendCustomMessageEntry(NOTE_CUSTOM_TYPE, note, false))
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
      /** Only while the chat is working: how the message joins the turn. Idle, it starts a new one. */
      delivery?: QueueDelivery,
      /**
       * What pi gets, when it differs from what the chat shows: the text plus the files' footer
       * (docs/plan/file-attachments.md §4). The row keeps `userText`.
       */
      promptText: string = userText,
    ) {
      const session = getSession(db, sessionId)
      if (!session) throw new HttpError(404, 'Session not found.')
      const model = resolveModel(modelId)
      if (images.length && !acceptsImages(model)) {
        throw new HttpError(400, `${model.name || model.id} cannot read images. Pick another model or remove them.`)
      }
      const firstFile = attachments.find((item) => item.path)?.name
      const title =
        session.title === 'New chat'
          ? titleFromPrompt(userText || (images.length ? 'Image' : (firstFile ?? '')))
          : undefined
      const begin = (userMessageId: string) => {
        const next = claim(sessionId, () => setSessionStatus(db, sessionId, 'working', title))
        void runTurn(sessionId, promptText, model, images, userMessageId, thinkingLevel, userText).catch((error) =>
          console.error('pi turn failed', error),
        )
        return next
      }

      if (running.has(sessionId)) {
        // A tool is waiting for the user: steer cannot get in until it is answered, and answering it for
        // them would cancel a command they may still want. Say so, plainly.
        if (hasPendingWaiter(sessionId)) {
          throw new HttpError(409, 'A tool is waiting for your approval. Answer it, or stop the turn.')
        }
        // A background wake turn or a compaction cannot take it at all: desk holds it until that ends,
        // and it starts a turn of its own then. That is a follow-up, whatever was asked for.
        const takesNow = session.runKind !== 'wake' && session.runKind !== 'compaction'
        const how = takesNow ? deliveryOf(delivery) : 'followUp'
        rejectCommandWhileBusy(userText)
        setSessionModel(db, sessionId, modelKey(model))
        const waiting = insertMessage(db, {
          sessionId,
          role: 'user',
          content: userText,
          attachments,
          status: 'pending',
          queued: how,
        })
        publishMessage(waiting)
        void enqueue(
          sessionId,
          { id: waiting.id, text: promptText, images, delivery: how },
          takesNow,
          model,
          userText,
        ).catch((error) => console.error('could not queue a message', error))
        return { session, userMessage: waiting, queued: true, delivery: how }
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
      const additionalSkillPaths = pluginRegistry
        .listEnabled()
        .flatMap(({ plugin }) => plugin.skills.map((skill) => skill.file))
      const loader = new DefaultResourceLoader({
        cwd,
        agentDir,
        additionalSkillPaths,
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

    /**
     * How full the context is and what the chat has spent. A loaded chat asks pi; one pi has not opened since the
     * server started is read from its file, against the chat's last model (or `modelHint`, the composer's).
     * `null` when there is no file yet or the model's window is unknown.
     */
    async contextUsage(sessionId: string, modelHint?: string | null): Promise<ContextUsageDTO | null> {
      if (!getSession(db, sessionId)) throw new HttpError(404, 'Session not found.')
      const live = await lives.get(sessionId)?.catch(() => null)
      if (live) {
        const usage = live.session.getContextUsage()
        if (!usage) return null
        const current = live.session.model
        return {
          tokens: usage.tokens,
          contextWindow: usage.contextWindow,
          percent: usage.percent,
          model: current ? modelKey(current) : null,
          ...summarizeBranch(live.session.sessionManager.getBranch()),
        }
      }
      const file = getPiSessionFile(db, sessionId)
      if (!file || !existsSync(file)) return null
      const key = getSessionModel(db, sessionId) ?? modelHint ?? null
      let model: PiModel | null = null
      try {
        model = key ? resolveModel(key) : null
      } catch {
        model = null
      }
      const contextWindow = model?.contextWindow ?? 0
      if (!model || contextWindow <= 0) return null
      let branch
      try {
        branch = SessionManager.open(file).getBranch()
      } catch {
        return null
      }
      const tokens = estimateContextTokens(branch)
      return {
        tokens,
        contextWindow,
        percent: tokens === null ? null : (tokens / contextWindow) * 100,
        model: modelKey(model),
        ...summarizeBranch(branch),
      }
    },

    /**
     * Copies a chat up to the end of one of its turns (the latest finished one when no row is named) into a new
     * chat, which then goes its own way. Pi writes
     * the fork as a file of its own (`createBranchedSession`, the entries keep their ids) and the new chat is
     * projected from it like any pi file. It keeps the project, the worktree (both chats share its folder),
     * the permissions and the model. Synchronous from opening the file to inserting the row, so the pi
     * indexer cannot pick the new file up first and make a second chat of it.
     */
    forkSession(sessionId: string, messageId?: string | null): SessionDTO {
      const session = getSession(db, sessionId)
      if (!session) throw new HttpError(404, 'Session not found.')
      let entryId: string | null = null
      if (messageId) {
        const message = getMessage(db, messageId)
        if (!message || message.sessionId !== sessionId) throw new HttpError(404, 'Message not found.')
        entryId = message.projection?.sourceEntryId ?? null
        if (!entryId) throw new HttpError(409, 'This reply is not saved yet. Try again when the turn has finished.')
      }
      const file = getPiSessionFile(db, sessionId)
      if (!file || !existsSync(file)) throw new HttpError(409, 'This chat has no saved history to fork.')

      const manager = SessionManager.open(file)
      // No row named: the whole chat, up to its latest finished turn.
      const point = entryId
        ? forkPoint(manager.getBranch(), entryId)
        : latestForkPoint(manager.getBranch(), running.has(sessionId))
      if (!point.ok) throw new HttpError(409, point.reason)
      if (point.lastOnBranch && running.has(sessionId)) {
        throw new HttpError(409, 'Wait for this turn to finish before forking from it.')
      }
      const forkFile = manager.createBranchedSession(point.leafId)
      if (!forkFile || !existsSync(forkFile)) throw new HttpError(500, 'Could not write the fork.')

      const now = Date.now()
      const fork = createSessionWithFile(db, {
        projectId: session.projectId,
        title: forkTitle(session.title),
        piSessionFile: forkFile,
        createdAt: now,
        updatedAt: now,
        preview: session.preview ?? null,
      })
      const worktree = getSessionWorktree(db, sessionId)
      if (worktree) setSessionWorktree(db, fork.id, worktree)
      setSessionApprovalMode(db, fork.id, session.approvalMode)
      const model = getSessionModel(db, sessionId)
      if (model) setSessionModel(db, fork.id, model)
      if (attachmentStore) {
        syncSessionFromPiFile({ db, agentDir, attachments: attachmentStore, hub, expandHome }, fork.id)
      }
      // The projection names a chat after its first message; a fork keeps the name it was given.
      const result = renameSession(db, fork.id, forkTitle(session.title)) ?? fork
      hub.publish(fork.id, { type: 'session', session: result })
      return result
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
      const pending = lives.get(sessionId)
      const live = pending ? await pending.catch(() => null) : null
      // Unsent messages would otherwise be delivered into the next turn.
      const unsent = live ? takeUnsent(sessionId, live) : dropHeld(sessionId)
      if (live) await live.session.abort()
      return { ok: true as const, returned: unsent }
    },

    /**
     * Sends a queued message now: a follow-up waiting for the end of the turn becomes a steer, which pi
     * reads once the running step's tool calls have finished. Nothing running is interrupted. 409 once
     * pi has delivered it.
     */
    async promote(sessionId: string, messageId: string) {
      const message = getMessage(db, messageId)
      if (!message || message.sessionId !== sessionId) throw new HttpError(404, 'Message not found.')
      if (message.queued !== 'steer' && message.queued !== 'followUp') {
        throw new HttpError(409, 'That message was already delivered.')
      }
      if (message.queued === 'steer') return { ok: true as const, message }
      const list = held.get(sessionId)
      const waiting = list?.find((input) => input.id === messageId)
      if (waiting && list) {
        // Not in pi yet: it goes first, as a steer if the turn can take one when it is handed over.
        held.set(sessionId, [{ ...waiting, delivery: 'steer' }, ...list.filter((input) => input !== waiting)])
      } else {
        const pending = lives.get(sessionId)
        const live = pending ? await pending.catch(() => null) : null
        if (live?.queue.followUp.includes(messageId)) {
          await requeue(sessionId, live, (inputs) =>
            inputs.map((input) => (input.id === messageId ? { ...input, delivery: 'steer' } : input)),
          )
        }
      }
      const updated = setMessageQueued(db, messageId, 'steer')
      publishMessage(updated)
      return { ok: true as const, message: updated ?? message }
    },

    /** Takes one queued message back out. 409 when pi already delivered it. */
    async withdraw(sessionId: string, messageId: string) {
      const message = getMessage(db, messageId)
      if (!message || message.sessionId !== sessionId) throw new HttpError(404, 'Message not found.')
      if (message.queued !== 'steer' && message.queued !== 'followUp' && message.queued !== 'dropped') {
        throw new HttpError(409, 'That message was already delivered.')
      }
      if (message.queued !== 'dropped') {
        const pending = lives.get(sessionId)
        const live = pending ? await pending.catch(() => null) : null
        if (live) await removeFromQueue(sessionId, live, messageId)
        const list = held.get(sessionId)
        if (list)
          held.set(
            sessionId,
            list.filter((input) => input.id !== messageId),
          )
      }
      const uploads = takeUploads(message)
      if (attachmentStore) attachmentStore.remove(message.attachments)
      const removed = deleteMessage(db, messageId)
      hub.publish(sessionId, { type: 'message-removed', messageId })
      const text = removed?.content ?? message.content
      return { ok: true as const, text, ...uploads }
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
      held.delete(sessionId)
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
