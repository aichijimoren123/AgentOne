import { createContext, useContext } from 'react'
import type {
  ApprovalMode,
  ImageDraft,
  Message,
  ModelOption,
  Project,
  QueueDelivery,
  ReturnedMessage,
  RuntimeId,
  Session,
  ThinkingLevel,
  ToolDecision,
  Upload,
} from '@/types'

export type ChatContextValue = {
  /** Folders the agent can work in, with their current git branch. */
  projects: Project[]
  /** The project a new chat will start in. */
  newChatProject: Project | null
  setNewChatProject: (projectId: string) => void
  /** Admin action. Adds the project and makes it the one new chats start in. */
  addProject: (name: string, workspacePath: string) => Promise<Project>

  /** All chats, most recently updated first. */
  sessions: Session[]
  sessionsLoaded: boolean
  nativeReadError?: boolean
  native?: {
    loading: boolean
    error: boolean
    hidden: number
    hide: (id: string) => void
    restore: () => void
    refresh: () => void
  }
  /**
   * Whether a new chat in `newChatProject` starts in a git worktree of its own (docs/plan/lody-m2.md).
   * Remembered per project in this browser.
   */
  newChatWorktree: boolean
  /** The local branch that worktree starts from; null for the project folder's checked-out branch. Not stored. */
  newChatWorktreeBase: string | null
  /** `base`: start the worktree from this branch instead of the checked-out one. */
  setNewChatWorktree: (worktree: boolean, base?: string | null) => void
  /** Makes the active chat's worktree folder again from its branch, after it was lost. */
  restoreWorktree: () => Promise<void>
  /** `null` means a new, unsaved chat: it is created on the first send. */
  activeSessionId: string | null
  /**
   * The chat a first send just created from the new-chat page, until the transcript's opening travel has
   * taken it (`finishOpening`). Lets ChatView animate the first message up from the composer.
   */
  openingSessionId: string | null
  finishOpening: () => void
  activeSession: Session | null
  /** Messages of the active chat, unordered. Older pages are included once the reader scrolls up. */
  messages: Message[]
  /** False while switching to a chat whose first page has not arrived yet. */
  messagesLoaded: boolean
  /** Older messages exist above the ones loaded so far. */
  hasOlder: boolean
  loadingOlder: boolean
  /** Loads the next older page. Sending a message does not wait for this. */
  loadOlder: () => Promise<void>
  /** Replaces a summary or omitted body with the stored message. */
  expandMessage: (messageId: string) => Promise<void>
  pendingToolCall: Message | null
  isStreaming: boolean
  /** The agent is busy in the active chat: streaming, running a tool, or waiting on approval. */
  isWorking: boolean
  /** The tool whose arguments the model is writing right now, before its row appears. */
  preparingTool?: string | null
  /** Chats that spoke up on their own since this browser last had them open. */
  unreadIds: ReadonlySet<string>

  /** Enabled models, the ones the composer offers. Empty when pi has no credentials. */
  models: ModelOption[]
  /** Every model the server can reach, enabled or not, for settings. */
  allModels: ModelOption[]
  /** pi's default model, or null when nothing is available. */
  defaultModel: string | null
  /** pi's `enabledModels` is unset, so every model is enabled. */
  allEnabled: boolean
  modelsLoaded: boolean
  /** Which agent the active chat runs on, or a new one will. `models` and `model` are that agent's. */
  runtime: RuntimeId
  /** Why an agent other than pi offers no models (not signed in, for one). */
  modelsError: string | null
  /** Re-reads the model list (after keys or enabled models change). */
  refreshModels: () => Promise<void>
  /** Selected `provider/model`, or `null` when there is nothing to pick. */
  model: string | null
  setModel: (model: string) => void
  /** Thinking level for the selected model, clamped to what it supports. */
  thinkingLevel: ThinkingLevel
  setThinkingLevel: (level: ThinkingLevel) => void

  /** Effective approval mode: the active chat's mode, or the draft mode for a new chat. */
  approvalMode: ApprovalMode
  setApprovalMode: (mode: ApprovalMode) => Promise<void>

  /** Opens an empty chat, optionally in a given project. */
  startNewChat: (projectId?: string) => void
  openSession: (id: string) => void
  renameSession: (id: string, title: string) => Promise<void>
  deleteSession: (id: string) => Promise<void>
  /** Lets background events make this chat speak up, or mutes them. */
  setSessionWake: (id: string, enabled: boolean) => Promise<void>
  /**
   * Sends a message. While the agent is working, `delivery` says how it joins the turn: `steer` as
   * soon as the running step finishes, `followUp` after it. Idle, both just start a turn.
   * From a new chat it creates the chat first; if the message then fails, it throws `FirstMessageError`.
   */
  sendMessage: (content: string, images?: ImageDraft[], delivery?: QueueDelivery, files?: Upload[]) => Promise<void>
  decideToolCall: (toolId: string, decision: ToolDecision) => Promise<void>
  /**
   * Stops the turn. Resolves with the messages that were queued but never delivered, so the device
   * that stopped can put their text back in the composer.
   */
  stop: () => Promise<ReturnedMessage[]>
  /** Takes back one message queued while the agent was working. Resolves with its text; its files are discarded. */
  withdrawQueued: (messageId: string) => Promise<string>
  /** Sends a queued message now: it goes in once the running step's tools finish. */
  sendQueuedNow: (messageId: string) => Promise<void>
  /** Summarizes older turns of the active chat so it fits the context window again. Throws on refusal. */
  compact: () => Promise<void>
  /**
   * Copies the active chat into a new chat and opens it: up to the end of the turn `messageId` belongs to, or,
   * without one, up to its latest finished turn.
   */
  forkChat: (messageId?: string) => Promise<void>

  notice: string | null
  dismissNotice: () => void
  /** Shows a short message in the toast, for an action whose control has no room to say why it failed. */
  notify: (message: string) => void
}

export const ChatContext = createContext<ChatContextValue | null>(null)

/**
 * `sendMessage` from a new chat created the chat, then the message itself failed. The chat is open now,
 * so the composer puts the message back in that chat's draft rather than the new-chat one.
 */
export class FirstMessageError extends Error {
  readonly sessionId: string

  constructor(message: string, sessionId: string) {
    super(message)
    this.name = 'FirstMessageError'
    this.sessionId = sessionId
  }
}

export function useChat() {
  const value = useContext(ChatContext)
  if (!value) throw new Error('useChat must be used inside <ChatProvider>')
  return value
}
