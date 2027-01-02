import type {
  ApprovalMode,
  AttachmentDTO,
  CommandDTO,
  ContextUsageDTO,
  Decision,
  MessageDTO,
  ModelDTO,
  QueueDelivery,
  RuntimeDTO,
  RuntimeId,
  RuntimeSupportDTO,
  SessionDTO,
  WakeTag,
} from '../types.ts'
import type { UploadDTO } from '../chat/uploads.ts'
import type { HistoryPage, HistoryQuery } from '../chat/history.ts'

export type NativeThread = { ref: string; cwd: string; title: string; createdAt: number; updatedAt: number }
export type NativeSessions = {
  list(
    paths: string[],
    cursor: string | null,
    ref?: string,
  ): Promise<{ scope: string; threads: NativeThread[]; nextCursor: string | null }>
  history(session: SessionDTO, ref: string, scope: string, query: HistoryQuery): Promise<HistoryPage>
  message(session: SessionDTO, ref: string, scope: string, id: string): Promise<MessageDTO>
}

/**
 * What an agent runtime (pi, Codex) does for the desk: docs/plan/codex-runtime.md.
 *
 * Each runtime lives in a folder of its own and knows its agent's protocol and transcript. Runtimes never
 * import each other, and nothing outside `runtimes/` may depend on which one a chat uses: routes, wakes and
 * worktrees go through `Runtimes` (`runtimes.ts`), which picks the chat's runtime. A chat keeps its runtime
 * for life, as one agent cannot read another's history.
 */
export type AgentRuntime = {
  readonly id: RuntimeId
  readonly nativeSessions?: NativeSessions
  /** What works here. Calling something that does not is refused with a 409 that says so. */
  readonly supports: RuntimeSupportDTO
  /** Whether its agent is installed on this machine, and which version. */
  describe(): Promise<RuntimeDTO>
  listModels(): Promise<ModelListDTO>
  /** Skills and prompt templates a message in this folder may start with. */
  listCommands(workspacePath: string): Promise<CommandDTO[]>
  /** The largest picture a model takes, when it says. */
  imageLimits(modelId: string): { maxWidth?: number; maxHeight?: number; maxBytes?: number } | undefined

  /** A turn, a wake or a compaction is running in this chat. */
  isBusy(sessionId: string): boolean
  /** Chats held in memory. */
  loadedSessionIds(): string[]
  /** Starts a turn, or queues the message when one is running. Returns once the message is stored. */
  startTurn(sessionId: string, input: TurnInput): StartedTurn
  /** Stops the turn. Messages that were not delivered come back to the sender. */
  abort(sessionId: string): Promise<{ ok: true; returned: Unsent[] }>
  /** The user's answer to a tool call waiting for approval. */
  decide(toolId: string, decision: Decision): { ok: true }
  /** The chat's approval mode changed: releases waiting calls the new mode would not have asked about. */
  recheckApprovals(sessionId: string): void
  /** Sends a queued message into the running turn instead of after it. */
  promote(sessionId: string, messageId: string): Promise<{ ok: true; message: MessageDTO }>
  /** Takes back a queued message. */
  withdraw(
    sessionId: string,
    messageId: string,
  ): Promise<{ ok: true; text: string; pictures?: UploadDTO[]; files?: UploadDTO[] }>

  contextUsage(sessionId: string, modelHint?: string | null): Promise<ContextUsageDTO | null>
  forkSession(sessionId: string, messageId?: string | null): SessionDTO
  startCompaction(sessionId: string, modelId: string): { session: SessionDTO }
  /** Runs a turn started by background events, read-only. */
  runWake(
    sessionId: string,
    input: { batchId: string; content: string; modelId: string; tag?: WakeTag },
  ): Promise<WakeOutcome>
  /** Whether a wake batch already reached the agent's transcript, so recovery never replays it. */
  wakeDelivered(sessionId: string, batchId: string): boolean

  /** Puts the chat's title into the agent's own transcript too. */
  rename(sessionId: string, title: string): void
  /** Leaves the model a note it reads with the next message; the chat does not show it. */
  tell(sessionId: string, note: string): void
  /** Ends the chat's turn and lets go of it. */
  closeSession(sessionId: string): Promise<void>
  /** The chat is being deleted: its transcript on the agent's side goes too. Never throws. */
  discardTranscript(sessionId: string): void
  dispose(): Promise<void>
}

export type ModelListDTO = {
  models: ModelDTO[]
  defaultModel: string | null
  defaultThinkingLevel: string | null
  allEnabled: boolean
}

/** An image for one prompt, base64 encoded. */
export type TurnImage = { mimeType: string; data: string; name?: string | null }

export type TurnInput = {
  /** What the user wrote, and what the chat shows. */
  text: string
  /** What the agent gets, when it differs: the text plus the files' footer (docs/plan/file-attachments.md §4). */
  prompt?: string
  model: string
  /** Pictures for the model. `attachments` are the same ones, saved for display, and the files. */
  images?: TurnImage[]
  attachments?: AttachmentDTO[]
  thinkingLevel?: string
  /** Only while the chat is working: how the message joins the turn. */
  delivery?: QueueDelivery
}

export type StartedTurn = {
  session: SessionDTO
  userMessage: MessageDTO
  queued?: boolean
  delivery?: QueueDelivery
}

/** A message taken back before the agent read it. `files` only when it had some, so older clients see the same shape. */
export type Unsent = { text: string; images: number; pictures?: UploadDTO[]; files?: UploadDTO[] }

/** How a wake turn ended. `busy` means it never started because the chat was already running. */
export type WakeOutcome =
  { status: 'busy' } | { status: 'completed' } | { status: 'aborted' } | { status: 'error'; error: string }

export function approvalModeOf(session: Pick<SessionDTO, 'approvalMode'> | null): ApprovalMode {
  return session?.approvalMode ?? 'ask'
}
