import type { ScheduleSpec } from './schedule/schedule.ts'
import type { WakeHold } from './wake/wake-policy.ts'

/** The desk's version: latest reachable `v[0-9]*` tag, else `apps/server/package.json`. See `version.ts`. */
export { VERSION } from './version.ts'

export type SessionStatus = 'working' | 'settled'
/** How mutating tool calls in a user-driven turn are gated. `wake` turns ignore this and stay read-only. */
export type ApprovalMode = 'ask' | 'auto' | 'full'
/** Which agent a chat runs on. Set when the chat is made, and never changed (docs/plan/codex-runtime.md). */
export type RuntimeId = 'pi' | 'codex'
/** What a runtime can do beyond a plain turn; browsers hide what it cannot. */
export type RuntimeSupportDTO = {
  fork: boolean
  compact: boolean
  /** Background updates: schedules, webhooks and finished tasks may start a turn. */
  wake: boolean
  /** Skills and prompt templates in the slash menu. */
  commands: boolean
  sideChat: boolean
}
export type RuntimeDTO = {
  nativeSessions?: boolean
  id: RuntimeId
  name: string
  /** Installed here. `reason` says why not. */
  available: boolean
  version: string | null
  reason: string | null
  supports: RuntimeSupportDTO
}

/** What a `working` chat is busy with. A message sent during a `wake` turn waits for it instead of being refused. */
export type RunKind = 'turn' | 'wake' | 'compaction'
export type MessageRole = 'user' | 'assistant' | 'tool'
export type MessageStatus = 'complete' | 'streaming' | 'pending'

/** How a message sent mid-turn is delivered. See docs/plan/lody-m1.md, L1. */
export type QueueDelivery = 'steer' | 'followUp'
/**
 * pending: waiting for the user to approve. running: executing. done / error: finished.
 * denied: the user said no, so it never ran.
 */
export type ToolStatus = 'pending' | 'running' | 'done' | 'error' | 'denied'
export type Decision = 'approve' | 'deny'

/** Arguments the model passed to the tool, as JSON. */
export type ToolInput = Record<string, unknown>

export type ProjectDTO = {
  id: string
  name: string
  slug: string
  workspacePath: string
  createdAt: number
}

/**
 * A chat's own git worktree (docs/plan/lody-m2.md). `missing`: the folder is gone (removed by hand or
 * pruned); the branch may still be there to restore it from.
 */
export type WorktreeDTO = {
  branch: string
  /** The branch it started from; null when the project folder was on a detached HEAD. */
  baseRef: string | null
  baseCommit: string
  missing: boolean
}

/**
 * A worktree folder on disk, for Settings → Worktrees. `sessions` are the chats working there (a pi CLI
 * chat can share one); empty for a folder no chat knows, left behind when removing it failed.
 */
export type WorktreeEntryDTO = {
  /** The folder; what releasing it takes. */
  root: string
  /** The branch it is on; null when detached or no longer a git worktree. */
  branch: string | null
  projectName: string | null
  sessions: { id: string; title: string }[]
  /** On disk, in bytes; null until it is measured (a `worktrees` event follows). */
  bytes: number | null
  /** When a chat there last changed, or the folder's own time for a folder no chat knows. */
  lastActiveAt: number
  /** A chat there is working (a turn or a background task), or a terminal there is open in a browser. */
  inUse: boolean
  /** Why the files of an already released folder could not be deleted. Absent for a worktree. */
  stuck?: string
}

export type WorktreeOverviewDTO = {
  worktrees: WorktreeEntryDTO[]
}

export type SessionDTO = {
  /** A read-only native thread, not an owned session. */
  external?: true
  id: string
  runtime: RuntimeId
  projectId: string
  projectName: string
  projectSlug: string
  /** Where this chat works: its worktree when it has one, else the project folder. */
  workspacePath: string
  /** The project folder. Differs from `workspacePath` only for a chat with a worktree. */
  projectPath: string
  /** The chat's own git worktree, or null when it works in the project folder. */
  worktree: WorktreeDTO | null
  title: string
  status: SessionStatus
  createdAt: number
  updatedAt: number
  /** Background events may make this chat speak up (still subject to the model and the desk's rules). */
  wakeEnabled: boolean
  /** How file edits and shell commands are approved during user turns in this chat. */
  approvalMode: ApprovalMode
  /** When the chat last spoke up on its own. Browsers compare it with when they last opened the chat. */
  lastWakeAt: number | null
  runKind: RunKind | null
  /**
   * Latest user or assistant text, shortened for the sidebar. Null until that text is known.
   * The list never includes message bodies.
   */
  preview: string | null
}

/** Global rules for background updates. See `wake-policy.ts`. */
export type { WakeHold, WakePolicy } from './wake/wake-policy.ts'

/**
 * An image or file the user attached to a message. The bytes are served from `/api/attachments/:id`.
 * A file (anything with a `path`) was also copied into the chat's folder for the agent to read.
 */
export type AttachmentDTO = {
  id: string
  mimeType: string
  /** Original file name, when the browser sent one. */
  name: string | null
  /** Bytes as stored. */
  size: number
  /** Files only: where the agent finds it, relative to the chat's folder (`.agentone/attachments/<id>/<name>`). */
  path?: string | null
}

/** Marks rows written in a turn a background event started, so the chat can say where they came from. */
export type WakeTag = {
  batchId: string
  source: WakeSource
  /** The event, or the first of several. */
  summary: string
  /** How many events the turn answered. */
  count: number
}

/**
 * How much of a message a payload includes.
 * `notLoaded` omits the body, `summary` is a short preview, `full` is the stored text.
 * Omitted on the legacy full transcript, which is always complete.
 */
export type MessageBody = 'notLoaded' | 'summary' | 'full'

export type MessageBlocked = {
  plugin: string
  reason: string
}

export type MessageDTO = {
  order?: { group: number; position: number }
  wake?: WakeTag
  projection?: { sourceId: string; sourceEntryId: string | null; key: string }
  id: string
  sessionId: string
  role: MessageRole
  content: string
  attachments: AttachmentDTO[]
  toolName: string | null
  toolInput: ToolInput | null
  toolStatus: ToolStatus | null
  status: MessageStatus
  /**
   * A user message sent while the agent was working: `steer` goes in when the running tool finishes,
   * `followUp` after the turn. `dropped` means the server stopped before it was delivered.
   */
  queued?: QueueDelivery | 'dropped'
  /**
   * On live events only: the provider marked this text as the reply to the turn while it was still being written.
   * Most providers never say, so its absence means nothing.
   */
  answer?: boolean
  /** Set when a UserPromptSubmit plugin hook denied this message before delivery. */
  blocked?: MessageBlocked
  createdAt: number
  /** Set on paged reads. Absent means the legacy full body. */
  body?: MessageBody
  /** The stored body is longer than `content` (or `toolInput` was clipped). */
  truncated?: boolean
}

/** A model pi can reach with the credentials on this machine. `id` is `provider/model`. */
export type ModelDTO = {
  id: string
  name: string
  provider: string
  reasoning: boolean
  /** Thinking levels the model takes, mildest first (`['off']` when it does not reason). */
  thinkingLevels: string[]
  /** Accepts image input, so the composer can attach pictures. */
  images: boolean
  /** Maximum input context in tokens, when pi knows it. */
  contextWindow?: number
  /** Maximum output tokens, when pi knows it. */
  maxTokens?: number
  /** In pi's `enabledModels` (or that setting is unset, which means every model). */
  enabled: boolean
}

/** Where a provider's credentials come from, as pi reports it. Never includes the secret. */
export type ProviderAuthSource =
  'stored' | 'runtime' | 'environment' | 'fallback' | 'models_json_key' | 'models_json_command'

export type ProviderDTO = {
  id: string
  name: string
  configured: boolean
  source: ProviderAuthSource | null
  /** For environment credentials: which variable or file, such as `ANTHROPIC_API_KEY`. */
  sourceLabel: string | null
  /** The stored credential is an OAuth login rather than an API key. */
  oauthSignedIn: boolean
  /** The desk can save an API key for it (some providers need extra fields or only sign in). */
  acceptsApiKey: boolean
  /** Name of the sign-in method, for providers that offer one (handled by the pi CLI for now). */
  oauthName: string | null
  modelCount: number
}

export type UserRole = 'owner'

export type UserDTO = {
  id: string
  email: string
  /** What the app calls this person (a new chat's greeting); null until they set one. */
  displayName: string | null
  role: UserRole
  createdAt: number
}

export type AuthSessionDTO = {
  id: string
  userId: string
  label: string
  userAgent: string
  createdAt: number
  expiresAt: number
  lastSeenAt: number | null
}

export type DeviceDTO = {
  id: string
  label: string
  pairedAt: number
  lastSeenAt: number | null
}

/**
 * A slash command pi expands when it starts a message: a skill (`/skill:name`) or a prompt
 * template (`/name`), found in the project folder and pi's config directory.
 */
export type CommandDTO = {
  kind: 'skill' | 'prompt'
  /** What to type after the slash, such as `skill:review` or `fix-tests`. */
  name: string
  description: string
  /** Shown after the name for prompt templates that take arguments, such as `<file>`. */
  argumentHint: string | null
  /** `project` when the file lives in the workspace, `user` when it comes from pi's config directory. */
  scope: 'project' | 'user'
}

/**
 * An MCP server as the Plugins tab shows it: the entry from `mcp.json`, plus what pi found when it
 * connected. Secrets in `config` come back masked (see `plugins/mcp.ts`).
 */
export type McpServerDTO = {
  name: string
  /** `user` for `~/.pi/agent/mcp.json`, `project` for the project's `.pi/mcp.json`. */
  scope: 'user' | 'project'
  /** Set when this server comes from an installed Agent Plugin rather than `mcp.json`. */
  pluginName?: string | null
  /** The file the entry is in. */
  source: string
  enabled: boolean
  /** How the model reaches its tools. `codemode` is pi's default: only from codemode scripts. */
  exposure: 'codemode' | 'deferred' | 'direct' | 'hidden'
  transport: 'stdio' | 'http'
  /** The command line of a stdio server. */
  command: string | null
  url: string | null
  description: string | null
  state: McpServerState
  /** Why it did not connect, as the server said it. */
  error: string | null
  tools: { name: string; exposure: McpServerDTO['exposure'] }[]
  resources: boolean
  /** Set when the server uses another provider's credentials (`auth.provider`). */
  authProvider: string | null
  /** An HTTP server without a fixed `Authorization` header: it can sign in from the browser. */
  oauth: boolean
  /** Tokens for it are stored in `mcp-auth.json`. Never the tokens themselves. */
  signedIn: boolean
  /** Names of `env` and `headers` entries; their values stay on the machine. */
  envKeys: string[]
  headerKeys: string[]
  /** The entry as stored, with `env` and `headers` values masked. */
  config: Record<string, unknown>
}

/**
 * `connecting` while it is still starting, `disconnected` after a dropped connection (the next call
 * reconnects), `needs-auth` until an OAuth sign-in, `failed` when it did not start at all.
 */
export type McpServerState =
  'connected' | 'connecting' | 'disconnected' | 'needs-auth' | 'failed' | 'disabled' | 'unknown'

/** What the New MCP Server form sends. `config` is the entry, in the usual `mcpServers` shape. */
export type McpServerInput = {
  name: string
  scope: 'user' | 'project'
  config: Record<string, unknown>
}

/** A skill pi can load, from a user or project folder, or from a package. */
export type SkillDTO = {
  name: string
  description: string
  /** `SKILL.md`. */
  path: string
  /** The skill's folder, which its instructions can refer to. */
  baseDir: string
  scope: 'user' | 'project' | 'other'
  /** `package` when a pi package brings it, `plugin` when an Agent Plugin brings it. */
  origin: 'top-level' | 'package' | 'plugin'
  /** The package's source when `origin` is `package`. */
  source: string
  /** Available only through `/skill:name`, never chosen by the model on its own. */
  manualOnly: boolean
  /** The on/off switch writes a pi settings entry; off means pi skips the file. */
  enabled: boolean
}

/** Something pi reported while loading skills, such as two skills with one name. */
export type SkillIssueDTO = {
  type: 'warning' | 'error' | 'collision'
  message: string
  path: string | null
}

/** Tokens of one request or of a whole chat, split the way providers report them. */
export type TokenBreakdownDTO = { input: number; output: number; cacheRead: number; cacheWrite: number }

/** How full the model's context window is, as pi estimates it, and what the chat has spent so far. */
export type ContextUsageDTO = {
  /** `null` right after a compaction, until the next reply reports a size. */
  tokens: number | null
  contextWindow: number
  percent: number | null
  /** The model the window belongs to, `provider/id`. */
  model?: string | null
  /** The last finished reply's request, or `null` before the first one. */
  lastResponse?: TokenBreakdownDTO | null
  /** Every request on this chat's branch, compactions included. */
  totals?: TokenBreakdownDTO & { cost: number }
  compactions?: number
  /** The ```ui blocks still in the context and about how many tokens they take. */
  richReplies?: { blocks: number; tokens: number }
}

/** Where a wake event came from. Only `manual` has an entry point so far. */
export type WakeSource = 'manual' | 'schedule' | 'webhook' | 'task'
/**
 * pending: waiting its turn (or held by a rule, see `hold`). judging: the model is deciding whether to
 * speak. speaking: the chat is running a turn for it. silent: the model chose not to. suppressed: a
 * rule dropped it without asking the model. notified / failed / expired / cancelled: finished.
 */
export type WakeStatus =
  'pending' | 'judging' | 'speaking' | 'silent' | 'suppressed' | 'notified' | 'failed' | 'expired' | 'cancelled'

/** Something that happened while nobody was asking, kept until the desk decides whether to say it. */
export type WakeEventDTO = {
  id: string
  sessionId: string
  source: WakeSource
  dedupeKey: string
  summary: string
  /** Event data as JSON. Shown to the model as untrusted data, never as instructions. */
  payload: unknown
  occurredAt: number
  /** Not handled before this time (retry backoff, or a later delivery). */
  availableAt: number
  expiresAt: number | null
  status: WakeStatus
  attempts: number
  /** Events handled together share one batch, one decision and at most one turn. */
  batchId: string | null
  /** Set while a pending event waits for a rule: quiet hours or a limit. */
  hold: WakeHold | null
  /** Why the model chose to speak or stay silent, or which rule held or dropped the event. */
  reason: string | null
  /** Set by the user on its source (a webhook, a schedule): goes out even during quiet hours. Limits still apply. */
  urgent: boolean
  error: string | null
  createdAt: number
  finishedAt: number | null
}

/** A recurring or one-off reminder for one chat. When due it becomes a wake event from `schedule`. */
export type ScheduleDTO = {
  id: string
  sessionId: string
  sessionTitle: string
  note: string
  spec: ScheduleSpec
  /** "Every weekday at 09:00 (Asia/Shanghai)". */
  description: string
  enabled: boolean
  /** Null when it will not fire again (paused, or a one-off that already fired). */
  nextRunAt: number | null
  lastRunAt: number | null
  runCount: number
  /** `model` when the agent set it up with its schedule tool during a chat. */
  createdBy: 'user' | 'model'
  createdAt: number
  /** A check: this command runs on the schedule and its result is the event. Approved by the user. */
  command: string | null
  /** For a check: how long the command may run. */
  timeoutMs: number | null
  /** Its events go out even during quiet hours. */
  urgent: boolean
}

/** A wake event with the chat it belongs to, for the activity list. */
export type WakeActivityDTO = WakeEventDTO & { sessionTitle: string }

/** An address outside services post events to. The secret is only shown when it is created. */
export type WebhookDTO = {
  id: string
  sessionId: string
  sessionTitle: string
  name: string
  /** Path to post to, relative to the desk's address. */
  path: string
  /** Last four characters, to tell secrets apart. */
  secretHint: string
  urgent: boolean
  enabled: boolean
  useCount: number
  lastUsedAt: number | null
  createdAt: number
}

export type TaskStatus = 'queued' | 'running' | 'done' | 'failed' | 'timed_out' | 'cancelled' | 'interrupted'

/** A command running in the background for a chat. When it ends, the result is a wake event. */
export type TaskDTO = {
  id: string
  sessionId: string
  sessionTitle: string
  command: string
  note: string
  /** `agent`: started in a chat after approval. `schedule`: a scheduled check. */
  origin: 'agent' | 'schedule'
  scheduleId: string | null
  status: TaskStatus
  exitCode: number | null
  timeoutMs: number
  /** The last part of stdout and stderr. */
  output: string
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
}

/** Per-chat stream events. */
export type ProjectionEvent = {
  type: 'projection'
  sourceId: string
  // Entire authoritative source replacement, including rebind/order changes and retractions.
  messages: MessageDTO[]
  retractedIds: string[]
  /** The tool whose arguments the model is writing right now; absent while it is not. */
  preparing?: string
}

export type ServerEvent =
  | ProjectionEvent
  | { type: 'token'; messageId: string; delta: string }
  | { type: 'message'; message: MessageDTO }
  /** A row taken away: a queued message its sender withdrew, or that a stop left unsent. */
  | { type: 'message-removed'; messageId: string }
  | { type: 'session'; session: SessionDTO }

/** Events on the global stream (`/api/events`), sent to every paired browser. */
export type GlobalEvent =
  | { type: 'session'; session: SessionDTO }
  | { type: 'session-deleted'; sessionId: string }
  | { type: 'devices' }
  | { type: 'projects' }
  | { type: 'models' }
  /** MCP servers or skills were added, changed, removed, or connected. */
  | { type: 'plugins' }
  | { type: 'wake-policy' }
  | { type: 'schedules' }
  | { type: 'wakes' }
  | { type: 'webhooks' }
  | { type: 'tasks' }
  | { type: 'security' }
  /** Hub only: a terminal joined, left, came online, or went offline. */
  | { type: 'terminals' }
  /** A terminal (shell) in a project opened, exited, or closed. */
  | { type: 'shells' }
  /** A worktree was released or measured, or a browser opened or left a terminal (Settings → Worktrees). */
  | { type: 'worktrees' }

/** A terminal open in a project folder: a shell on a PTY (`shells/shells.ts`). */
export type ShellDTO = {
  id: string
  projectId: string
  /** The chat whose worktree it runs in; null for a terminal in the project folder. */
  sessionId: string | null
  cwd: string
  title: string
  pid: number
  cols: number
  rows: number
  createdAt: number
  /** Set once the shell has exited by itself; it stays listed until closed. */
  exit: { code: number | null; signal: string | null } | null
  /** Browsers streaming it now. With none, it is closed after the idle timeout. */
  watchers: number
}

export type AgentPluginSourceDTO =
  { kind: 'git'; url: string; ref?: string; subdir?: string; commit: string } | { kind: 'local'; path: string }

export type AgentPluginDiagnosticDTO = {
  level: 'error' | 'warning'
  scope: 'plugin' | 'skills' | 'mcp' | 'hooks'
  where?: string
  message: string
}

export type AgentPluginFailureDTO = {
  at: number
  event: string
  command: string
  reason: string
  detail: string
  ms: number
}

export type AgentPluginSummaryDTO = {
  name: string
  displayName: string | null
  version: string | null
  description: string | null
  enabled: boolean
  ok: boolean
  pendingApproval: boolean
  hasIcon: boolean
  counts: { skills: number; mcpServers: number; hooks: number }
  diagnosticCount: number
  failureCount: number
  source: AgentPluginSourceDTO | null
  installedAt: number | null
}

export type AgentPluginSkillDTO = {
  name: string
  description: string
  path: string
  enabled: boolean
}

export type AgentPluginMcpDTO = {
  name: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  url?: string
  envKeys: string[]
  headerKeys: string[]
}

export type AgentPluginHookDTO = {
  event: string
  command: string
  args: string[]
  failClosed: boolean
}

export type AgentPluginDetailDTO = AgentPluginSummaryDTO & {
  author: { name?: string; email?: string; url?: string } | null
  homepage: string | null
  repository: string | null
  license: string | null
  privacyPolicyUrl: string | null
  termsOfServiceUrl: string | null
  skills: AgentPluginSkillDTO[]
  mcpServers: AgentPluginMcpDTO[]
  hooks: AgentPluginHookDTO[]
  diagnostics: AgentPluginDiagnosticDTO[]
  recentFailures: AgentPluginFailureDTO[]
}

export type AgentPluginPreviewDTO = {
  previewId: string
  source: AgentPluginSourceDTO
  ok: boolean
  alreadyInstalled: boolean
  plugin: AgentPluginDetailDTO
}

export type AgentPluginDiffDTO = {
  skillsAdded: string[]
  skillsRemoved: string[]
  mcpChanged: boolean
  hooksChanged: boolean
  previousCommit?: string
  nextCommit?: string
}
