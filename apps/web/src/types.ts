// Domain types shared with the local server (see apps/server/src/types.ts).

export type Project = {
  id: string
  name: string
  slug: string
  workspacePath: string
  createdAt: number
  /** Checked-out git branch of the folder, or null when it is not a repository. */
  branch: string | null
}

/** Subfolders of one folder, from `GET /api/folders`. */
/** One entry of a project folder in the side panel's file tree. */
export type FileEntry = {
  name: string
  kind: 'dir' | 'file'
  size?: number
  /** Left out by `.gitignore`, or inside a folder that is. */
  ignored: boolean
}

export type FileListing = {
  /** Relative to the project; `''` is the project folder. */
  path: string
  entries: FileEntry[]
  truncated: boolean
}

/** A file's text, or why there is none to show. */
export type FileContent = {
  path: string
  size: number
  content?: string
  binary?: true
  tooLarge?: true
}

export type FileSearchResult = { path: string; kind: 'dir' | 'file' }

/** Which changes the Changes tab shows. `turn` is one chat turn's share of the uncommitted ones. */
export type ChangeMode = 'turn' | 'uncommitted' | 'unstaged' | 'staged' | 'branch'

export type ChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed'

export type ChangedFile = {
  /** Relative to the repository root. */
  path: string
  oldPath?: string
  status: ChangeStatus
  additions: number
  deletions: number
  binary: boolean
}

export type ChangeList =
  | { git: false }
  | {
      git: true
      branch: string | null
      /** What `branch` mode compares against. */
      base: string | null
      /** The project folder inside the repository; `''` when it is the repository. */
      prefix: string
      files: ChangedFile[]
      additions: number
      deletions: number
      truncated: boolean
      /** `turn` mode: the turn shown, or null when the chat has none that wrote files. */
      turn?: TurnChanges | null
    }

export type TurnFileChange = {
  path: string
  oldPath?: string
  status?: ChangeStatus
  additions?: number
  deletions?: number
  binary?: boolean
  /** Set when the Changes panel has compared the file with git. Absent on the transcript card. */
  state?: 'changed' | 'committed' | 'outside'
}

/**
 * What one chat turn wrote. The transcript card is only `files[].path`.
 * Additions and `state` are filled when the Changes panel loads git.
 */
export type TurnChanges = {
  /** The user message that starts the turn. */
  id: string
  prompt: string
  createdAt: number
  files: TurnFileChange[]
  additions?: number
  deletions?: number
}

export type FileSide = { name: string; contents: string } | null

export type ChangedFileContents = {
  path: string
  oldFile: FileSide
  newFile: FileSide
  binary?: true
  tooLarge?: true
}

/** A terminal open in a project folder: a shell on a pseudo-terminal, on the machine that runs it. */
export type Shell = {
  id: string
  projectId: string
  /** The chat whose worktree it runs in; null or absent for a terminal in the project folder. */
  sessionId?: string | null
  /** The folder it was opened in. */
  cwd: string
  /** The shell's program, shown as the tab's name. */
  title: string
  pid: number
  cols: number
  rows: number
  createdAt: number
  /** Set once the shell exited by itself; it stays listed until closed. */
  exit: { code: number | null; signal: string | null } | null
  /** Browsers streaming it now. With none for 30 minutes, the server ends it. */
  watchers: number
}

export type FolderListing = {
  /** The folder as the machine resolves it. */
  path: string
  /** Its parent, or null at `/`. */
  parent: string | null
  /** The user's home folder on that machine. */
  home: string
  /** Subfolder names, sorted; hidden ones are left out. */
  folders: string[]
  truncated: boolean
}

export type SessionStatus = 'working' | 'settled'
/** How mutating tool calls in a user-driven turn are gated. `wake` turns ignore this and stay read-only. */
export type ApprovalMode = 'ask' | 'auto' | 'full'
/** What a working chat is busy with. A message sent during a `wake` turn waits for it. */
export type RunKind = 'turn' | 'wake' | 'compaction'

/**
 * A chat's own git worktree (docs/plan/lody-m2.md). `missing`: the folder is gone; it can be restored
 * from the branch.
 */
export type Worktree = {
  branch: string
  /** The branch it started from; null when the project folder was on a detached HEAD. */
  baseRef: string | null
  baseCommit: string
  missing: boolean
}

/**
 * A worktree folder on the host, for Settings → Worktrees. `sessions`: the chats working there; empty for a
 * folder no chat knows (left behind when removing it failed).
 */
export type WorktreeEntry = {
  root: string
  /** Null when detached, or when git no longer knows the folder. */
  branch: string | null
  projectName: string | null
  sessions: { id: string; title: string }[]
  /** On disk; null until it is measured (a `worktrees` event follows). */
  bytes: number | null
  lastActiveAt: number
  /** A chat there is working, or one of its terminals is open: it cannot be released now. */
  inUse: boolean
  /** Why the files of an already released folder could not be deleted. Absent for a worktree. */
  stuck?: string
}

export type WorktreeOverview = {
  worktrees: WorktreeEntry[]
}

/** Which agent a chat runs on. */
export type RuntimeId = 'pi' | 'codex'

export type RuntimeSupport = {
  fork: boolean
  compact: boolean
  wake: boolean
  commands: boolean
  sideChat: boolean
}

/** An agent the host could run chats on; `reason` says why it is not available. */
export type AgentRuntime = {
  nativeSessions?: boolean
  id: RuntimeId
  name: string
  available: boolean
  version: string | null
  reason: string | null
  supports: RuntimeSupport
}

export type Session = {
  external?: true
  id: string
  /** Absent from a host older than Codex chats: pi. */
  runtime?: RuntimeId
  projectId: string
  projectName: string
  projectSlug: string
  /** Where this chat works: its worktree when it has one, else the project folder. */
  workspacePath: string
  /** The project folder. Absent from a terminal older than worktrees. */
  projectPath?: string
  /** The chat's own worktree; null or absent when it works in the project folder. */
  worktree?: Worktree | null
  title: string
  status: SessionStatus
  createdAt: number
  updatedAt: number
  /** Background events may make this chat speak up. */
  wakeEnabled: boolean
  /** How file edits and shell commands are approved during user turns in this chat. */
  approvalMode: ApprovalMode
  /** When the chat last spoke up on its own; unread until this browser opens it. */
  lastWakeAt: number | null
  runKind: RunKind | null
  /** Latest user or assistant text for the sidebar. Missing on older servers. */
  preview?: string | null
}

export type WakeSource = 'manual' | 'schedule' | 'webhook' | 'task'

/** On rows written in a turn a background event started. */
export type WakeTag = {
  batchId: string
  source: WakeSource
  summary: string
  count: number
}

export type WakeStatus =
  'pending' | 'judging' | 'speaking' | 'silent' | 'suppressed' | 'notified' | 'failed' | 'expired' | 'cancelled'

/** One background event and what became of it. */
export type WakeActivity = {
  id: string
  sessionId: string
  sessionTitle: string
  source: WakeSource
  summary: string
  status: WakeStatus
  hold: 'quiet-hours' | 'chat-limit' | 'daily-limit' | null
  availableAt: number
  reason: string | null
  error: string | null
  urgent: boolean
  createdAt: number
  finishedAt: number | null
}

export type Webhook = {
  id: string
  sessionId: string
  sessionTitle: string
  name: string
  path: string
  secretHint: string
  urgent: boolean
  enabled: boolean
  useCount: number
  lastUsedAt: number | null
  createdAt: number
}

export type TaskStatus = 'queued' | 'running' | 'done' | 'failed' | 'timed_out' | 'cancelled' | 'interrupted'

export type BackgroundTask = {
  id: string
  sessionId: string
  sessionTitle: string
  command: string
  note: string
  origin: 'agent' | 'schedule'
  status: TaskStatus
  exitCode: number | null
  output: string
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
}

/** Rules for background updates, shared by every chat. Times are `HH:MM` in `timeZone`. */
export type WakePolicy = {
  enabled: boolean
  quietHours: { start: string; end: string } | null
  timeZone: string
  /** `null` is no limit. */
  maxPerChatPerHour: number | null
  maxPerDay: number | null
}

export type WakePolicyPayload = { policy: WakePolicy; serverTimeZone: string }

/** A reminder or check-in for one chat. When due, the chat is woken and the model decides whether to speak. */
export type Schedule = {
  id: string
  sessionId: string
  sessionTitle: string
  note: string
  /** Only the kind is read here; `description` says the rest. */
  spec: { kind: 'once' | 'daily' | 'interval' }
  /** "Every weekday at 09:00 (Asia/Shanghai)". */
  description: string
  enabled: boolean
  /** Null when it will not fire again (paused, or a one-off that already fired). */
  nextRunAt: number | null
  lastRunAt: number | null
  runCount: number
  /** `model` when the agent set it up during a chat. */
  createdBy: 'user' | 'model'
  createdAt: number
  /** A check: this command runs on the schedule and its result is the event. */
  command: string | null
  /** Its events go out during quiet hours. */
  urgent: boolean
}

export type MessageRole = 'user' | 'assistant' | 'tool'
export type MessageStatus = 'complete' | 'streaming' | 'pending'

/** How a message sent while the agent is working joins the turn. See docs/plan/lody-m1.md, L1. */
export type QueueDelivery = 'steer' | 'followUp'

/**
 * Why a chat is worth a notification, and what a device can narrow to (docs/plan/lody-m1.md, L2):
 * a turn finished, an approval is waiting, a turn failed, or a chat spoke up on its own.
 */
export type PushKind = 'finished' | 'approval' | 'error' | 'wake'
/**
 * pending: waiting for approval. running: executing. done / error: finished.
 * denied: the user said no, so it never ran.
 */
export type ToolStatus = 'pending' | 'running' | 'done' | 'error' | 'denied'
export type ToolDecision = 'approve' | 'deny'

/** Arguments the model passed to the tool, as JSON. */
export type ToolInput = Record<string, unknown>

/** An image attached to a user message, served from `/api/attachments/:id`. */
export type Attachment = {
  id: string
  mimeType: string
  /** Original file name, when the browser knew it. */
  name: string | null
  /** Bytes as stored. */
  size: number
  /** Files only (not images): where the agent finds it, relative to the chat's folder. */
  path?: string | null
}

/** A file uploaded for a message, before or after it is sent (docs/plan/file-attachments.md §3). */
export type Upload = { id: string; name: string; size: number; mimeType: string }

/**
 * A file picked in the composer. It uploads at once: `uploading`, then `done` (with `upload`) or `error`. One that
 * failed on the way still has its `blob` and can be tried again.
 */
export type FileDraft = {
  id: string
  name: string
  size: number
  mimeType: string
  state: 'uploading' | 'done' | 'error'
  upload: Upload | null
  error: string | null
  /** The picked file, while it may still have to be sent. */
  blob?: Blob | null
  /** How much has gone out, 0 to 1. */
  progress?: number
  /** The connection is down; the upload goes on by itself when it is back. */
  waiting?: boolean
}

/**
 * A queued message taken back: its text, how many images were lost (sent inside the message, not kept), and its
 * uploaded images and files, which are drafts again.
 */
export type ReturnedMessage = { text: string; images: number; pictures?: Upload[]; files?: Upload[] }

/**
 * An image picked in the composer, sent as it is: the agent needs every detail. It is `uploading` while it goes to
 * the host, and ends `done` (with `upload`, or `data` for a host that takes no
 * uploaded images) or `error`. One that failed on the way still has its `blob` and can be tried again.
 */
export type ImageDraft = {
  id: string
  name: string
  /** Object URL for the thumbnail. */
  preview: string
  state: 'uploading' | 'done' | 'error'
  mimeType: string
  /** Base64, only for a host that takes images inside the message. */
  data: string
  /** What is uploaded: the picked file. */
  blob?: Blob | null
  /** How far it is on its way, 0 to 1. At 1 the host has yet to confirm it. */
  progress?: number
  upload?: Upload | null
  /** Size of what will be sent, once ready; the original file's size before that. */
  size: number
  error: string | null
}

/** How much of a message a payload includes. Missing means the whole stored body. */
export type MessageBody = 'notLoaded' | 'summary' | 'full'

export type MessageBlocked = {
  plugin: string
  reason: string
}

export type Message = {
  order?: { group: number; position: number }
  projection?: { sourceId: string; sourceEntryId: string | null; key: string }
  /** Written in a turn a background event started. */
  wake?: WakeTag
  id: string
  sessionId: string
  role: MessageRole
  content: string
  attachments: Attachment[]
  toolName: string | null
  toolInput: ToolInput | null
  toolStatus: ToolStatus | null
  status: MessageStatus
  /** Sent while the agent was working: how it joins the turn, or `dropped` if it never got there. */
  queued?: QueueDelivery | 'dropped'
  /**
   * On live events only: the provider marked this text as the reply to the turn while it was still being written.
   * Most providers never say, so its absence means nothing.
   */
  answer?: boolean
  /** Set when a UserPromptSubmit plugin hook denied this user message. */
  blocked?: MessageBlocked
  createdAt: number
  /** Set on paged reads. Absent means the body is complete. */
  body?: MessageBody
  /** The stored body is longer than `content`. */
  truncated?: boolean
}

export type HistoryPageInfo = {
  view: MessageBody
  limit: number
  /** Older messages exist. Pass back as `cursor` to load them. */
  nextCursor: string | null
  /** Newer messages exist beyond this page. */
  prevCursor: string | null
}

/** A model pi can reach with the credentials on the server's machine. `id` is `provider/model`. */
export type ModelOption = {
  id: string
  name: string
  provider: string
  reasoning: boolean
  /** Thinking levels the model takes, mildest first; missing from older servers. */
  thinkingLevels?: ThinkingLevel[]
  /** Accepts image input, so the composer can attach pictures. */
  images: boolean
  /** Maximum input context in tokens, when pi knows it. */
  contextWindow?: number
  /** Maximum output tokens, when pi knows it. */
  maxTokens?: number
  /** Offered in the composer's picker (pi's `enabledModels`; all of them when that is unset). */
  enabled: boolean
}

export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** The models that take video, and which one watches for `watch_video`. */
export type VideoModels = {
  models: { id: string; name: string; provider: string }[]
  /** Null is Automatic. */
  chosen: string | null
  /** The one in use; null when no model takes video. */
  active: string | null
}

export type ModelList = {
  models: ModelOption[]
  defaultModel: string | null
  /** pi's `defaultThinkingLevel`, when set. */
  defaultThinkingLevel?: ThinkingLevel | null
  /** pi's `enabledModels` is unset, so every available model is enabled. */
  allEnabled: boolean
}

export type ProviderAuthSource =
  'stored' | 'runtime' | 'environment' | 'fallback' | 'models_json_key' | 'models_json_command'

/** A model provider pi knows, with where its credentials come from. Never carries a secret. */
export type Provider = {
  id: string
  name: string
  configured: boolean
  source: ProviderAuthSource | null
  sourceLabel: string | null
  oauthSignedIn: boolean
  acceptsApiKey: boolean
  oauthName: string | null
  modelCount: number
}

export type User = {
  id: string
  email: string
  /** What the app calls this person; absent from a server that predates it. */
  displayName?: string | null
  role: 'owner'
  createdAt: number
}

export type AuthSession = {
  id: string
  userId: string
  label: string
  userAgent: string
  createdAt: number
  expiresAt: number
  lastSeenAt: number | null
}

/** A signed-in browser session as the sessions list shows it. */
export type AuthSessionListItem = AuthSession & { current: boolean }

export type AuthStatus = {
  authenticated: boolean
  registrationOpen: boolean
  mode: 'hub' | 'desk'
  publicUrl?: string
  /** Signed in: the same body as `/auth/me`, so startup needs one request. Older servers omit it. */
  me?: Me
}

export type BindCode = {
  id: string
  code: string
  expiresAt: number
  hubUrl: string
  command: string
}

export type Device = {
  id: string
  label: string
  pairedAt: number
  lastSeenAt: number | null
}

/** A paired device as the device list shows it. */
export type DeviceListItem = Device & { current: boolean }

export type Me = {
  user: User
  session: AuthSession
  device: Device
  /** Standalone desk only; on a hub each terminal has its own (see `TerminalProfile`). */
  dataDir?: string
  /** pi's config directory, shared with the `pi` command line. */
  agentDir?: string
  version: string
  /** This browser runs on the server machine, so admin changes need no code. */
  local: boolean
  /** `hub`: this server only relays; chats live on its terminals. */
  mode?: 'hub'
  publicUrl?: string
  terminals?: Terminal[]
}

/** A machine that joined the hub and runs chats. */
export type Terminal = {
  id: string
  label: string
  platform: string
  version: string
  createdAt: number
  lastSeenAt: number | null
  online: boolean
  /** It says how much of an upload it has, so progress covers the way from the hub too. Not from an older one. */
  uploadProgress?: boolean
}

/** A terminal's own `/api/me`, through the hub. */
export type TerminalProfile = {
  device: Device
  dataDir: string
  agentDir: string
  version: string
}

/** A skill (`skill:name`) or prompt template (`name`) pi expands when a message starts with `/name`. */
export type SlashCommand = {
  kind: 'skill' | 'prompt'
  name: string
  description: string
  argumentHint: string | null
  scope: 'project' | 'user'
}

/** How an MCP server's tools reach the model. `codemode` is pi's default: only from codemode scripts. */
export type McpExposure = 'codemode' | 'deferred' | 'direct' | 'hidden'

/**
 * connecting: still starting. disconnected: the connection dropped, the next call reconnects.
 * needs-auth: an OAuth sign-in is required. failed: it did not start.
 */
export type McpServerState =
  'connected' | 'connecting' | 'disconnected' | 'needs-auth' | 'failed' | 'disabled' | 'unknown'

/** An MCP server on this terminal. `config` has its `env` and `headers` values masked. */
export type McpServer = {
  name: string
  scope: 'user' | 'project'
  pluginName?: string | null
  /** The `mcp.json` file the entry is in. */
  source: string
  enabled: boolean
  exposure: McpExposure
  transport: 'stdio' | 'http'
  command: string | null
  url: string | null
  description: string | null
  state: McpServerState
  error: string | null
  tools: { name: string; exposure: McpExposure }[]
  resources: boolean
  authProvider: string | null
  /** An HTTP server without a fixed `Authorization` header: it can sign in from the browser. */
  oauth: boolean
  /** Tokens for it are stored in `mcp-auth.json`. Never the tokens themselves. */
  signedIn: boolean
  envKeys: string[]
  headerKeys: string[]
  config: Record<string, unknown>
}

/** A skill pi loads, with its on/off switch. A package can bring skills too. */
export type Skill = {
  name: string
  description: string
  /** `SKILL.md`. */
  path: string
  baseDir: string
  scope: 'user' | 'project' | 'other'
  origin: 'top-level' | 'package' | 'plugin'
  source: string
  manualOnly: boolean
  enabled: boolean
}

/** What pi reported while loading skills: a bad frontmatter, or two skills with one name. */
export type SkillIssue = {
  type: 'warning' | 'error' | 'collision'
  message: string
  path: string | null
}

/** Tokens of one request or of a whole chat, split the way providers report them. */
export type TokenBreakdown = { input: number; output: number; cacheRead: number; cacheWrite: number }

/** How full the model's context window is, as pi estimates it, and what the chat has spent so far. */
export type ContextUsage = {
  /** `null` right after a compaction, until the next reply reports a size. */
  tokens: number | null
  contextWindow: number
  percent: number | null
  /** The model the window belongs to, `provider/id`. Absent from older servers, like the fields below. */
  model?: string | null
  /** The last finished reply's request. */
  lastResponse?: TokenBreakdown | null
  /** Every request on this chat's branch, compactions included. */
  totals?: TokenBreakdown & { cost: number }
  compactions?: number
  /** The ```ui blocks still in the context and about how many tokens they take. */
  richReplies?: { blocks: number; tokens: number }
}

/** Events on the global stream, sent to every paired browser. */
export type GlobalEvent =
  | { type: 'session'; session: Session }
  | { type: 'session-deleted'; sessionId: string }
  | { type: 'devices' }
  | { type: 'projects' }
  | { type: 'models' }
  /** MCP servers or skills were added, changed, removed, or reconnected. */
  | { type: 'plugins' }
  | { type: 'wake-policy' }
  | { type: 'schedules' }
  | { type: 'wakes' }
  | { type: 'webhooks' }
  | { type: 'tasks' }
  | { type: 'security' }
  /** Hub only: terminals joined, left, or went on- or offline. */
  | { type: 'terminals' }
  /** A terminal (shell) in a project opened, exited, or closed. */
  | { type: 'shells' }
  /** A worktree was released or measured, or a browser opened or left a terminal (Settings → Worktrees). */
  | { type: 'worktrees' }

/** A chat's pull request on GitHub, read through GitHub's API with the token in Settings → GitHub (D18). */
export type PullRequestState = 'open' | 'closed' | 'merged'

export type GitHubUser = { login: string; avatarUrl: string | null }

/** The signed-in account's GitHub link (Settings → GitHub → Account), from `/auth/github`. */
export type GitHubAccountStatus = {
  /** Connect goes to GitHub and back in one tap; otherwise a code is typed on github.com. */
  web: boolean
  /** This desk has a GitHub App to connect with. */
  available: boolean
  linked: boolean
  login: string | null
  avatarUrl: string | null
  /** The token stopped working: connect again. */
  needsReconnect: boolean
  /** Where to install the App on repositories, when known. */
  installUrl: string | null
  /** Accounts or organizations the App is installed on, that this user can see. */
  installations: number | null
}

/** A device-flow sign-in for GitHub: type this code on github.com. */
export type GitHubDeviceStart = { userCode: string; verificationUri: string; expiresAt: number; interval: number }

export type GitHubDevicePoll =
  | { status: 'pending' | 'slow_down'; interval: number }
  | { status: 'expired' | 'denied' | 'none' }
  | { status: 'error'; error: string }
  | { status: 'linked'; account: GitHubAccountStatus }

/** Settings → GitHub. The token itself never comes back from the server. */
export type GitHubStatus = {
  connected: boolean
  /** `stored`: pasted in Settings; `env`: `AGENT_DESK_GITHUB_TOKEN` on the host. */
  source: 'stored' | 'env' | null
  user: GitHubUser | null
  /** A classic token's scopes; null for a fine-grained token. */
  scopes: string[] | null
  error?: string
}

export type PullRequestSummary = {
  number: number
  title: string
  url: string
  state: PullRequestState
  draft: boolean
  headRefName: string
  baseRefName: string
  /** `owner/name` of the repository the pull request is in. */
  repo: string
}

export type PullRequestCommit = {
  oid: string
  headline: string
  body: string
  authoredAt: number
  author: GitHubUser | null
}

export type PullRequestComment = {
  id: string
  kind: 'comment' | 'review'
  author: GitHubUser | null
  body: string
  createdAt: number
  reviewState?: 'approved' | 'changes_requested' | 'commented' | 'dismissed'
}

/** Where a chat's pull request came from (docs/plan/github.md). */
export type PullRequestSource = 'created' | 'pushed' | 'branch' | 'manual'

/** One pull request of a chat; `summary` is null without a GitHub token, or when GitHub cannot see it. */
export type SessionPullRequest = {
  repo: string
  number: number
  url: string
  source: PullRequestSource
  summary: PullRequestSummary | null
  /** GitHub would not show it because the GitHub App is not installed on its repository; where to install it. */
  blocked?: { reason: 'not-installed'; installUrl: string | null }
}

/** One of the host's projects' GitHub repositories, and whether the account's GitHub App is installed on it. */
export type GitHubHostRepo = { repo: string; projects: string[]; installed: boolean; installUrl: string | null }

export type SessionPullRequests = { pullRequests: SessionPullRequest[]; unavailable?: string }

export type PullRequestDetail = PullRequestSummary & {
  body: string
  additions: number
  deletions: number
  changedFiles: number
  author: GitHubUser | null
  createdAt: number
  mergedAt: number | null
  mergedBy: GitHubUser | null
  closedAt: number | null
  commits: PullRequestCommit[]
  discussion: PullRequestComment[]
}

export type PullRequestFile = {
  path: string
  oldPath?: string
  status: ChangeStatus
  additions: number
  deletions: number
  /** GitHub's hunks (no `diff --git` header); null for a binary file or one too large to show. */
  patch: string | null
}

export type PullRequestFiles = { files: PullRequestFile[]; truncated: boolean }

export type AgentPluginSource =
  { kind: 'git'; url: string; ref?: string; subdir?: string; commit: string } | { kind: 'local'; path: string }

export type AgentPluginDiagnostic = {
  level: 'error' | 'warning'
  scope: 'plugin' | 'skills' | 'mcp' | 'hooks'
  where?: string
  message: string
}

export type AgentPluginFailure = {
  at: number
  event: string
  command: string
  reason: string
  detail: string
  ms: number
}

export type AgentPluginSummary = {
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
  source: AgentPluginSource | null
  installedAt: number | null
}

export type AgentPluginSkill = {
  name: string
  description: string
  path: string
  enabled: boolean
}

export type AgentPluginMcp = {
  name: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  url?: string
  envKeys: string[]
  headerKeys: string[]
}

export type AgentPluginHook = {
  event: string
  command: string
  args: string[]
  failClosed: boolean
}

export type AgentPluginDetail = AgentPluginSummary & {
  author: { name?: string; email?: string; url?: string } | null
  homepage: string | null
  repository: string | null
  license: string | null
  privacyPolicyUrl: string | null
  termsOfServiceUrl: string | null
  skills: AgentPluginSkill[]
  mcpServers: AgentPluginMcp[]
  hooks: AgentPluginHook[]
  diagnostics: AgentPluginDiagnostic[]
  recentFailures: AgentPluginFailure[]
}

export type AgentPluginPreview = {
  previewId: string
  source: AgentPluginSource
  ok: boolean
  alreadyInstalled: boolean
  plugin: AgentPluginDetail
}

export type AgentPluginDiff = {
  skillsAdded: string[]
  skillsRemoved: string[]
  mcpChanged: boolean
  hooksChanged: boolean
  previousCommit?: string
  nextCommit?: string
}

/** One app in Settings → Apps (docs/plan/settings-apps.md). Mirrors the server's ConnectorDTO. */
export type ConnectorCategory = 'developer' | 'docs' | 'productivity' | 'design' | 'data'

export type ConnectorState =
  'available' | 'connected' | 'needs-auth' | 'failed' | 'disabled' | 'pending-approval' | 'checking'

/** One MCP server a plugin brings, under pi's name for it (`<plugin>-<server>`). */
export type ConnectorPluginServer = {
  name: string
  state: ConnectorState
  error: string | null
  tools: string[]
}

export type Connector = {
  id: string
  kind: 'mcp-catalog' | 'mcp-custom' | 'plugin-featured' | 'plugin-installed'
  name: string
  description: string | null
  publisher: string | null
  category: ConnectorCategory | null
  icon: { kind: 'bundled'; key: string } | { kind: 'plugin'; name: string } | null
  state: ConnectorState
  error: string | null
  mcp?: {
    name: string
    url: string | null
    auth: 'none' | 'oauth' | 'token' | 'key'
    toolCount: number
    tools: string[]
    tokenHeader?: string
    tokenPrefix?: string
    keyParam?: string
    hint?: string | null
  }
  plugin?: {
    name: string
    source?: string
    hasHooks: boolean
    pendingApproval: boolean
    /** The MCP servers it brings, as the probe found them. */
    servers?: ConnectorPluginServer[]
  }
  keywords: string[]
}

export type ConnectorList = {
  items: Connector[]
  connectedCount: number
  categories: { id: ConnectorCategory; label: string }[]
  errors: string[]
}
