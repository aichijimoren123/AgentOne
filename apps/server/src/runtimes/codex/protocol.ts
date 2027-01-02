/**
 * The part of Codex's app-server protocol (v2) the desk uses, written down from
 * `codex app-server generate-ts` of 0.179.0. Each machine has its own Codex version, so fields a neighbouring
 * version may lack are optional here, and anything unknown is ignored rather than refused.
 */

export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | (string & {})
export type ApprovalPolicy = 'untrusted' | 'on-request' | 'never'
export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access'
export type SandboxPolicy =
  | { type: 'dangerFullAccess' }
  | {
      type: 'workspaceWrite'
      writableRoots: string[]
      networkAccess: boolean
      excludeTmpdirEnvVar: boolean
      excludeSlashTmp: boolean
    }

export type UserInput = { type: 'text'; text: string; text_elements: [] } | { type: 'image'; url: string }

export type FileChange = {
  path: string
  kind: { type: 'add' } | { type: 'delete' } | { type: 'update'; move_path?: string | null }
  /** The whole file for add and delete, unified hunks for update. */
  diff: string
}

export type ThreadItem = { id: string } & (
  | { type: 'userMessage'; content?: Array<{ type: string; text?: string }> }
  | { type: 'agentMessage'; text: string; phase?: 'commentary' | 'partial_answer' | 'final_answer' | null }
  | { type: 'plan'; text: string }
  | { type: 'reasoning' }
  | {
      type: 'commandExecution'
      command: string
      status: 'inProgress' | 'completed' | 'failed' | 'declined'
      aggregatedOutput?: string | null
      exitCode?: number | null
    }
  | { type: 'fileChange'; changes: FileChange[]; status: 'inProgress' | 'completed' | 'failed' | 'declined' }
  | {
      type: 'mcpToolCall'
      server: string
      tool: string
      status: 'inProgress' | 'completed' | 'failed'
      arguments: unknown
      result?: { content?: unknown[] } | null
      error?: { message: string } | null
    }
  | { type: 'webSearch'; query: string }
  | { type: 'imageView'; path: string }
  | { type: 'imageGeneration'; status: string; revisedPrompt?: string | null; savedPath?: string }
  | { type: 'collabAgentToolCall'; tool: string; status: 'inProgress' | 'completed' | 'failed'; prompt?: string | null }
  | { type: 'contextCompaction' }
)

export type TurnError = { message: string; codexErrorInfo?: unknown; additionalDetails?: string | null }
export type Turn = {
  id: string
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress'
  error?: TurnError | null
}

export type TokenBreakdown = {
  totalTokens: number
  inputTokens: number
  cachedInputTokens: number
  cacheWriteInputTokens?: number
  outputTokens: number
}
export type TokenUsage = { total: TokenBreakdown; last: TokenBreakdown; modelContextWindow: number | null }

export type CodexModel = {
  id: string
  model: string
  displayName: string
  hidden?: boolean
  isDefault?: boolean
  supportedReasoningEfforts?: { reasoningEffort: ReasoningEffort }[]
  defaultReasoningEffort?: ReasoningEffort
  inputModalities?: string[]
}

/** Requests Codex sends, all about one thread. */
export type ApprovalParams = {
  threadId: string
  turnId?: string | null
  itemId?: string
  reason?: string | null
  command?: string | null
  availableDecisions?: unknown[] | null
  permissions?: { network?: unknown; fileSystem?: unknown }
  serverName?: string
  message?: string
  _meta?: unknown
}
