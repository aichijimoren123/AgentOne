import type {
  AgentRuntime,
  AgentPluginDetail,
  AgentPluginDiff,
  AgentPluginPreview,
  AgentPluginSummary,
  ApprovalMode,
  AuthSessionListItem,
  AuthStatus,
  BindCode,
  ContextUsage,
  FileContent,
  FileListing,
  FileSearchResult,
  ChangeList,
  ChangeMode,
  ChangedFileContents,
  TurnChanges,
  Shell,
  FolderListing,
  HistoryPageInfo,
  Me,
  Message,
  MessageBody,
  ModelList,
  PushKind,
  QueueDelivery,
  Project,
  Provider,
  Session,
  SlashCommand,
  ConnectorList,
  McpServer,
  Skill,
  SkillIssue,
  BackgroundTask,
  Schedule,
  ToolDecision,
  WakeActivity,
  Webhook,
  WakePolicy,
  WakePolicyPayload,
  Terminal,
  TerminalProfile,
  ThinkingLevel,
  ReturnedMessage,
  Upload,
  User,
  VideoModels,
  WorktreeOverview,
  GitHubAccountStatus,
  GitHubHostRepo,
  GitHubDevicePoll,
  GitHubDeviceStart,
  GitHubStatus,
  PullRequestDetail,
  PullRequestFiles,
  PullRequestSummary,
  SessionPullRequests,
  RuntimeId,
} from '@/types'
import { deviceLabel } from '@/lib/device-label'
import { ApiError, request, uploadBody } from './client'
import { PART_BYTES, persist, readBytes, uploadInParts, type UploadOptions } from './resumable-upload'

const json = (body: unknown) => JSON.stringify(body)

/**
 * On a hub, everything about chats belongs to one terminal and goes to `/api/terminals/<id>/...`.
 * Accounts, sessions, push, and terminals themselves stay at the hub. A standalone desk has no terminal.
 */
let terminalId: string | null = null
/** That terminal says how much of an upload it has (`Terminal.uploadProgress`). */
let terminalReports = false

export function setTerminal(id: string | null, uploadProgress = false) {
  terminalId = id
  terminalReports = uploadProgress
}

export function currentTerminal() {
  return terminalId
}

function node(path: string) {
  return terminalId ? `/api/terminals/${encodeURIComponent(terminalId)}${path.slice('/api'.length)}` : path
}
const sessionPath = (id: string) => node(`/api/sessions/${encodeURIComponent(id)}`)
const transcriptPath = (id: string) =>
  id.startsWith('native_') ? node('/api/native-sessions/' + encodeURIComponent(id)) : sessionPath(id)

export function listNativeSessions(projectId: string, runtime: RuntimeId, cursor: string | null) {
  const search = cursor ? '?' + new URLSearchParams({ cursor }) : ''
  return request<{ sessions: Session[]; hidden: string[]; nextCursor: string | null; scope: string | null }>(
    projectPath(projectId, '/native-sessions/' + runtime + search),
  )
}
export function changeNativeVisibility(id: string, action: 'hide' | 'restore') {
  return request<{ ok: true }>(node('/api/native-sessions/' + encodeURIComponent(id) + '/' + action), {
    method: 'POST',
  })
}

// Account auth & sessions

export function authStatus() {
  return request<AuthStatus>('/auth/status')
}

export function authMe() {
  return request<Me>('/auth/me')
}

export function registerOwner(email: string, password: string) {
  return request<Me & { absorbedTerminals: number }>('/auth/register', {
    method: 'POST',
    body: json({ email, password, label: deviceLabel() }),
  })
}

export function login(email: string, password: string) {
  return request<Me>('/auth/login', {
    method: 'POST',
    body: json({ email, password, label: deviceLabel() }),
  })
}

export function logout() {
  return request<{ ok: true }>('/auth/logout', { method: 'POST' })
}

export async function setDisplayName(displayName: string) {
  return (await request<{ user: User }>('/auth/profile', { method: 'POST', body: json({ displayName }) })).user
}

export function changePassword(currentPassword: string, newPassword: string) {
  return request<{ ok: true }>('/auth/password', {
    method: 'POST',
    body: json({ currentPassword, newPassword }),
  })
}

export function requestPasswordReset(email: string) {
  return request<{ ok: true; message: string }>('/auth/password-reset/request', {
    method: 'POST',
    body: json({ email }),
  })
}

export function resetPassword(email: string, code: string, newPassword: string) {
  return request<{ ok: true }>('/auth/password-reset', {
    method: 'POST',
    body: json({ email, code, newPassword }),
  })
}

export async function listAuthSessions() {
  const payload = await request<{ sessions: AuthSessionListItem[] }>('/auth/sessions')
  return payload.sessions
}

export function revokeAuthSession(id: string) {
  return request<{ ok: true }>(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** Server-sent events every signed-in browser gets from the desk (or, on a hub, the current terminal). */
export function globalEventsUrl() {
  return node('/api/events')
}

/** On a hub: sessions and terminals changing. */
export const HUB_EVENTS_URL = '/api/events'

// Hub hosts / terminals

export async function listTerminals() {
  const payload = await request<{ terminals: Terminal[] }>('/api/terminals')
  return payload.terminals
}

/** Generates a short-lived one-time bind code and CLI command targeting this hub (`--code`). */
export function createBindCode(label?: string) {
  return request<BindCode>('/api/terminals/bind-code', {
    method: 'POST',
    body: json(label?.trim() ? { label: label.trim() } : {}),
  })
}

/** Fallback: approves a terminal waiting to join via legacy `terminal join` without `--code`. */
export async function addTerminal(code: string, label?: string) {
  const payload = await request<{ terminal: Terminal }>('/api/terminals', {
    method: 'POST',
    body: json(label ? { code, label } : { code }),
  })
  return payload.terminal
}

export async function renameTerminal(id: string, label: string) {
  const payload = await request<{ terminal: Terminal }>(`/api/terminals/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: json({ label }),
  })
  return payload.terminal
}

/** Removes a host from this account. The terminal stops and has to bind again. */
export function removeTerminal(id: string) {
  return request<unknown>(`/api/terminals/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** The current terminal's own profile (its data folders), on a hub. */
export function terminalProfile() {
  return request<TerminalProfile>(node('/api/me'))
}

// Projects and sessions

export async function listProjects() {
  const payload = await request<{ projects: Project[] }>(node('/api/projects'))
  return payload.projects
}

export async function createProject(name: string, workspacePath: string) {
  const payload = await request<{ project: Project }>(node('/api/projects'), {
    method: 'POST',
    body: json({ name, workspacePath }),
  })
  return payload.project
}

/** One device's workspaces and chats, whichever device is open: the phone's All devices page reads several. */
export async function listDeviceWorkspaces(id: string) {
  const base = `/api/terminals/${encodeURIComponent(id)}`
  const [{ projects }, { sessions }] = await Promise.all([
    request<{ projects: Project[] }>(`${base}/projects`),
    request<{ sessions: Session[] }>(`${base}/sessions`),
  ])
  return { projects, sessions }
}

/** Subfolders of one folder on the server machine, for the project picker. */
export async function listFolders(path: string) {
  const query = new URLSearchParams({ path })
  return request<FolderListing>(node(`/api/folders?${query.toString()}`))
}

const projectPath = (id: string, rest: string) => node(`/api/projects/${encodeURIComponent(id)}${rest}`)

/**
 * Which folder of a project the side panel reads: the project folder, or the worktree of the chat
 * `chatId` names (docs/plan/lody-m2.md). Files, Changes and terminals all take one.
 */
export type PanelScope = { projectId: string; chatId: string | null }

/** `params` with `session` added when the scope is a chat's worktree. */
function scoped(scope: PanelScope, params: Record<string, string>) {
  const query = new URLSearchParams(params)
  if (scope.chatId) query.set('session', scope.chatId)
  return query.toString()
}

/** One folder of a project, relative to its root (`''` is the root). */
export function listProjectFiles(scope: PanelScope, path: string) {
  return request<FileListing>(projectPath(scope.projectId, `/files?${scoped(scope, { path })}`))
}

/** A project file's text; binary and very large files come back with only their size. */
export function readProjectFile(scope: PanelScope, path: string) {
  return request<FileContent>(projectPath(scope.projectId, `/file?${scoped(scope, { path })}`))
}

/** Files and folders in a project whose name matches `query`, best first. */
export async function searchProjectFiles(scope: PanelScope, query: string) {
  const payload = await request<{ results: FileSearchResult[] }>(
    projectPath(scope.projectId, `/files/search?${scoped(scope, { q: query })}`),
  )
  return payload.results
}

/** Drops the server's cached file index, so search sees files added or removed since. */
export function refreshProjectFiles(scope: PanelScope) {
  return request<{ ok: true }>(projectPath(scope.projectId, `/files/refresh?${scoped(scope, {})}`), {
    method: 'POST',
  })
}

// Changes: a project's uncommitted git changes (docs/plan/changes.md)

export type ChangesQuery = { mode: ChangeMode; sessionId?: string; turnId?: string; ignoreWhitespace?: boolean }

/**
 * `session` names the chat: its turns in `turn` mode, and — for a chat with a worktree — the folder every
 * mode reads. A chat without one reads the project folder either way.
 */
function changesQuery({ mode, sessionId, turnId, ignoreWhitespace }: ChangesQuery) {
  const query = new URLSearchParams({ mode })
  if (sessionId) query.set('session', sessionId)
  if (mode === 'turn') query.set('turn', turnId ?? 'last')
  if (ignoreWhitespace) query.set('ignoreWhitespace', '1')
  return query.toString()
}

/** The files that changed, their line counts, and the branch. */
export function listChanges(projectId: string, query: ChangesQuery) {
  return request<ChangeList>(projectPath(projectId, `/changes?${changesQuery({ ...query, ignoreWhitespace: false })}`))
}

/** The same changes as unified diff text, for the diff view. */
export function changesPatch(projectId: string, query: ChangesQuery) {
  return request<{ patch: string; truncated: boolean }>(projectPath(projectId, `/changes/patch?${changesQuery(query)}`))
}

/** Both sides of one changed file in full, so the diff can show unchanged lines around a change. */
export function readChangedFile(
  projectId: string,
  mode: ChangeMode,
  path: string,
  oldPath?: string,
  sessionId?: string | null,
) {
  const query = new URLSearchParams({ mode: mode === 'turn' ? 'uncommitted' : mode, path })
  if (oldPath) query.set('oldPath', oldPath)
  if (sessionId) query.set('session', sessionId)
  return request<ChangedFileContents>(projectPath(projectId, `/changes/file?${query}`))
}

/** Every pull request of the chat: made in it, from a branch it pushed, on its branch, or linked by hand. */
export function sessionPullRequests(sessionId: string, fresh = false) {
  return request<SessionPullRequests>(`${sessionPath(sessionId)}/pull-requests${fresh ? '?fresh=1' : ''}`)
}

/** Links a pull request to the chat: a URL, `owner/repo#12`, or a number in the chat's repository. */
export function linkSessionPullRequest(sessionId: string, ref: string) {
  return request<SessionPullRequests>(`${sessionPath(sessionId)}/pull-requests`, {
    method: 'POST',
    body: json({ ref }),
  })
}

/** Removes a pull request from the chat; reading the transcript again does not bring it back. */
export function unlinkSessionPullRequest(sessionId: string, repo: string, number: number) {
  return request<SessionPullRequests>(
    `${sessionPath(sessionId)}/pull-requests/${number}?${new URLSearchParams({ repo })}`,
    { method: 'DELETE' },
  )
}

/** The pull request opened from the branch the chat works on, or null. `fresh` asks GitHub again. */
export async function sessionPullRequest(sessionId: string, fresh = false) {
  const payload = await request<{ pullRequest: PullRequestSummary | null }>(
    `${sessionPath(sessionId)}/pull-request${fresh ? '?fresh=1' : ''}`,
  )
  return payload.pullRequest
}

function pullRequestQuery(repo: string, fresh: boolean) {
  const query = new URLSearchParams({ repo })
  if (fresh) query.set('fresh', '1')
  return query
}

/** A pull request's description, commits, and conversation. `repo` is the summary's `owner/name`. */
export async function pullRequestDetail(sessionId: string, number: number, repo: string, fresh = false) {
  const payload = await request<{ pullRequest: PullRequestDetail }>(
    `${sessionPath(sessionId)}/pull-request/${number}?${pullRequestQuery(repo, fresh)}`,
  )
  return payload.pullRequest
}

/** Every file of a pull request with its diff. */
export function pullRequestFiles(sessionId: string, number: number, repo: string, fresh = false) {
  return request<PullRequestFiles>(
    `${sessionPath(sessionId)}/pull-request/${number}/files?${pullRequestQuery(repo, fresh)}`,
  )
}

/** The host's projects' GitHub repositories and whether the App is on each; null without the account's GitHub. */
export async function githubHostRepos(fresh = false) {
  const payload = await request<{ repos: GitHubHostRepo[] | null }>(node(`/api/github/repos${fresh ? '?fresh=1' : ''}`))
  return payload.repos
}

/** The signed-in account's GitHub link: whether it is connected, and whose. */
export function githubAccount() {
  return request<GitHubAccountStatus>('/auth/github')
}

/** Starts the one-tap sign-in: the GitHub page to send this window to, coming back to `returnTo` (a hash route). */
export function authorizeGitHub(returnTo: string) {
  return request<{ url: string }>('/auth/github/authorize', { method: 'POST', body: json({ returnTo }) })
}

/** Starts a device-flow sign-in; the account is linked once `githubDevicePoll` says so. */
export function startGitHubDevice() {
  return request<GitHubDeviceStart>('/auth/github/device', { method: 'POST', body: json({}) })
}

export function pollGitHubDevice() {
  return request<GitHubDevicePoll>('/auth/github/device/poll', { method: 'POST', body: json({}) })
}

/** Disconnects the account's GitHub. */
export function unlinkGitHubAccount() {
  return request<GitHubAccountStatus>('/auth/github', { method: 'DELETE' })
}

/** Settings → GitHub: whether this host has a token, and whose. `fresh` asks GitHub again. */
export function githubStatus(fresh = false) {
  return request<GitHubStatus>(node(`/api/github${fresh ? '?fresh=1' : ''}`))
}

/** Checks the token with GitHub, then keeps it on the host. */
export function saveGitHubToken(token: string) {
  return request<GitHubStatus>(node('/api/github/token'), { method: 'PUT', body: json({ token }) })
}

export function removeGitHubToken() {
  return request<GitHubStatus>(node('/api/github/token'), { method: 'DELETE' })
}

/** Filenames each turn wrote. Does not ask git; Review loads the diff in Changes. */
export async function listTurnChanges(sessionId: string) {
  const payload = await request<{ turns: TurnChanges[] }>(`${sessionPath(sessionId)}/turn-changes`)
  return payload.turns
}

// Terminals: shells in a project folder (docs/plan/terminal.md)

/**
 * Opens a terminal in the project folder, or in the worktree of the scope's chat. The size gives the
 * shell the browser's rows and columns.
 */
export async function openShell(scope: PanelScope, size: { cols: number; rows: number }) {
  const payload = await request<{ shell: Shell }>(projectPath(scope.projectId, '/shells'), {
    method: 'POST',
    body: json(scope.chatId ? { ...size, sessionId: scope.chatId } : size),
  })
  return payload.shell
}

/** Every terminal still running, or just one project's. */
export async function listShells(projectId?: string) {
  const query = projectId ? `?${new URLSearchParams({ projectId })}` : ''
  const payload = await request<{ shells: Shell[] }>(node(`/api/shells${query}`))
  return payload.shells
}

export function sendShellInput(id: string, data: string) {
  return request<{ ok: true }>(node(`/api/shells/${encodeURIComponent(id)}/input`), {
    method: 'POST',
    body: json({ data }),
  })
}

export function resizeShell(id: string, cols: number, rows: number) {
  return request<{ shell: Shell }>(node(`/api/shells/${encodeURIComponent(id)}/resize`), {
    method: 'POST',
    body: json({ cols, rows }),
  })
}

/** Ends the terminal's shell and everything started in it. */
export function closeShell(id: string) {
  return request<{ ok: true; signalled: number; forced: number }>(node(`/api/shells/${encodeURIComponent(id)}`), {
    method: 'DELETE',
  })
}

export const shellStreamUrl = (id: string, since: number) =>
  node(`/api/shells/${encodeURIComponent(id)}/stream?${new URLSearchParams({ since: String(since) })}`)

/** Skills and prompt templates pi finds for this project (its folder plus pi's config directory). */
export async function listCommands(projectId: string) {
  const payload = await request<{ commands: SlashCommand[] }>(
    node(`/api/projects/${encodeURIComponent(projectId)}/commands`),
  )
  return payload.commands
}

/** The project's local branches, most recently committed first: what a new worktree can start from. */
export async function listBranches(projectId: string) {
  const payload = await request<{ current: string | null; branches: string[] }>(
    node(`/api/projects/${encodeURIComponent(projectId)}/branches`),
  )
  return payload.branches
}

export async function listSessions() {
  const payload = await request<{ sessions: Session[] }>(node('/api/sessions'))
  return payload.sessions
}

/** Newest page size for opening a chat. Matches the server's default recent page. */
export const HISTORY_PAGE_LIMIT = 40

export type HistoryQuery = {
  limit?: number
  cursor?: string
  direction?: 'before' | 'after'
  view?: MessageBody
  /** How tool rows are shaped, when not like the rest. `notLoaded` is the name and status only. */
  toolView?: MessageBody
}

/** One page of a chat. The first page is the newest messages; `cursor` walks older. */
export function listSessionMessages(id: string, query: HistoryQuery = {}) {
  const params = new URLSearchParams()
  if (query.limit) params.set('limit', String(query.limit))
  if (query.cursor) params.set('cursor', query.cursor)
  if (query.direction) params.set('direction', query.direction)
  if (query.view) params.set('view', query.view)
  if (query.toolView) params.set('toolView', query.toolView)
  const search = params.toString()
  return request<{ session: Session; messages: Message[]; page?: HistoryPageInfo }>(
    `${transcriptPath(id)}/messages${search ? `?${search}` : ''}`,
  )
}

/** The stored body of one message, for expanding a summary. */
export async function getSessionMessage(sessionId: string, messageId: string) {
  const payload = await request<{ message: Message }>(
    `${transcriptPath(sessionId)}/messages/${encodeURIComponent(messageId)}`,
  )
  return payload.message
}

/**
 * `worktree`: start the chat in a git worktree of its own, on a new branch (docs/plan/lody-m2.md).
 * `base`: the local branch that worktree starts from; the project folder's commit when absent.
 */
export async function createSession(
  projectId: string,
  approvalMode?: ApprovalMode,
  options: { worktree?: boolean; base?: string | null; runtime?: RuntimeId } = {},
) {
  const payload = await request<{ session: Session }>(node('/api/sessions'), {
    method: 'POST',
    body: json({
      projectId,
      ...(approvalMode && approvalMode !== 'ask' ? { approvalMode } : {}),
      ...(options.runtime && options.runtime !== 'pi' ? { runtime: options.runtime } : {}),
      ...(options.worktree ? { worktree: true } : {}),
      ...(options.worktree && options.base ? { worktreeBase: options.base } : {}),
    }),
  })
  return payload.session
}

export async function renameSession(id: string, title: string) {
  const payload = await request<{ session: Session }>(sessionPath(id), {
    method: 'PATCH',
    body: json({ title }),
  })
  return payload.session
}

/** `worktree`: the chat's worktree was removed; `saved` says whether work left in it went to the branch. */
export function deleteSession(id: string) {
  return request<{ ok: true; worktree?: { branch: string; saved: boolean } | null }>(sessionPath(id), {
    method: 'DELETE',
  })
}

/** Makes a chat's worktree folder again from its branch. */
export async function restoreWorktree(id: string) {
  const payload = await request<{ session: Session }>(`${sessionPath(id)}/worktree/restore`, { method: 'POST' })
  return payload.session
}

/** Whether this host's agent is told it can draw ```ui blocks (Settings → Rich replies). */
export async function getRichReplies() {
  return (await request<{ enabled: boolean }>(node('/api/rich-replies'))).enabled
}

export async function setRichReplies(enabled: boolean) {
  const body = JSON.stringify({ enabled })
  return (await request<{ enabled: boolean }>(node('/api/rich-replies'), { method: 'PUT', body })).enabled
}

/** Chats' worktrees on the host and what each takes on disk (Settings → Worktrees). */
export function listWorktrees() {
  return request<WorktreeOverview>(node('/api/worktrees'))
}

/**
 * Frees a worktree's disk. Work left in it is committed to its branch first; its chats stay and can restore it.
 * `discard`: delete a folder git no longer knows, whose work cannot be saved.
 */
export function releaseWorktree(root: string, options: { discard?: boolean } = {}) {
  return request<{ released: { root: string; branch: string | null; saved: boolean; sessions: Session[] } }>(
    node('/api/worktrees/release'),
    { method: 'POST', body: json({ root, ...(options.discard ? { discard: true } : {}) }) },
  )
}

/** Whether background events may make this chat speak up. */
export async function setSessionWake(id: string, wakeEnabled: boolean) {
  const payload = await request<{ session: Session }>(sessionPath(id), {
    method: 'PATCH',
    body: json({ wakeEnabled }),
  })
  return payload.session
}

/** How file edits and shell commands are approved in this chat. */
export async function setSessionApprovalMode(id: string, approvalMode: ApprovalMode) {
  const payload = await request<{ session: Session }>(sessionPath(id), {
    method: 'PATCH',
    body: json({ approvalMode }),
  })
  return payload.session
}

// Background updates

export function getWakePolicy() {
  return request<WakePolicyPayload>(node('/api/wake-policy'))
}

/** Fields left out keep their current value. */
export function saveWakePolicy(changes: Partial<WakePolicy>) {
  return request<WakePolicyPayload>(node('/api/wake-policy'), { method: 'PUT', body: json(changes) })
}

/** Background events across chats, newest first. */
export async function listActivity() {
  const payload = await request<{ wakes: WakeActivity[] }>(node('/api/wakes'))
  return payload.wakes
}

/** Drops an event that is still waiting. */
export function cancelWake(id: string) {
  return request<unknown>(node(`/api/wakes/${encodeURIComponent(id)}/cancel`), { method: 'POST' })
}

export async function listWebhooks() {
  const payload = await request<{ webhooks: Webhook[] }>(node('/api/webhooks'))
  return payload.webhooks
}

/** Admin action. The secret comes back this once. */
export function createWebhook(sessionId: string, name: string, urgent: boolean) {
  return request<{ webhook: Webhook; secret: string }>(node('/api/webhooks'), {
    method: 'POST',
    body: json({ sessionId, name, urgent }),
  })
}

export async function updateWebhook(id: string, changes: { enabled?: boolean; urgent?: boolean }) {
  const payload = await request<{ webhook: Webhook }>(node(`/api/webhooks/${encodeURIComponent(id)}`), {
    method: 'PATCH',
    body: json(changes),
  })
  return payload.webhook
}

export function deleteWebhook(id: string) {
  return request<unknown>(node(`/api/webhooks/${encodeURIComponent(id)}`), { method: 'DELETE' })
}

export async function listTasks() {
  const payload = await request<{ tasks: BackgroundTask[] }>(node('/api/tasks'))
  return payload.tasks
}

export function cancelTask(id: string) {
  return request<unknown>(node(`/api/tasks/${encodeURIComponent(id)}/cancel`), { method: 'POST' })
}

/** What this browser is told: `events: null` means every kind. */
export type PushSubscriptionEvents = { endpoint: string; events: PushKind[] | null }

/** The server's push key, and the endpoints this device has registered, with what each one sends. */
export function getPush() {
  return request<{ publicKey: string; endpoints: string[]; subscriptions: PushSubscriptionEvents[] }>('/api/push')
}

/** Narrows what this device is told. Only this browser session's subscriptions can be changed. */
export function setPushEvents(endpoint: string, events: PushKind[]) {
  return request<unknown>('/api/push/subscription/events', { method: 'PUT', body: json({ endpoint, events }) })
}

export function savePushSubscription(subscription: PushSubscriptionJSON) {
  return request<unknown>('/api/push/subscription', { method: 'POST', body: json(subscription) })
}

export function removePushSubscription(endpoint?: string) {
  return request<unknown>('/api/push/subscription', { method: 'DELETE', body: json({ endpoint }) })
}

export function testPush() {
  return request<unknown>('/api/push/test', { method: 'POST' })
}

const schedulePath = (id: string) => node(`/api/schedules/${encodeURIComponent(id)}`)

/** Every chat's reminders and check-ins, soonest first. */
export async function listSchedules() {
  const payload = await request<{ schedules: Schedule[] }>(node('/api/schedules'))
  return payload.schedules
}

/** Resuming picks the next run from now. */
export async function setScheduleEnabled(id: string, enabled: boolean) {
  const payload = await request<{ schedule: Schedule }>(schedulePath(id), { method: 'PATCH', body: json({ enabled }) })
  return payload.schedule
}

export function deleteSchedule(id: string) {
  return request<unknown>(schedulePath(id), { method: 'DELETE' })
}

/** Fires it now to try it out; its regular runs stay as they were. */
export function runSchedule(id: string) {
  return request<unknown>(`${schedulePath(id)}/run`, { method: 'POST' })
}

// Models

/** What the composer offers for chats on this agent. */
export function listModels(runtime: RuntimeId = 'pi') {
  return request<ModelList>(node(runtime === 'pi' ? '/api/models' : `/api/models?runtime=${runtime}`))
}

/** The agents this host can run chats on. */
export async function listRuntimes() {
  return (await request<{ runtimes: AgentRuntime[] }>(node('/api/runtimes'))).runtimes
}

/** `null` enables every available model. */
export function setEnabledModels(ids: string[] | null) {
  return request<ModelList>(node('/api/models/enabled'), { method: 'PUT', body: json({ ids }) })
}

export function setDefaultModel(id: string) {
  return request<ModelList>(node('/api/models/default'), { method: 'PUT', body: json({ id }) })
}

export function getVideoModels() {
  return request<VideoModels>(node('/api/models/video'))
}

/** `null` lets the desk choose. */
export function setVideoModel(id: string | null) {
  return request<VideoModels>(node('/api/models/video'), { method: 'PUT', body: json({ id }) })
}

export async function listProviders() {
  const payload = await request<{ providers: Provider[] }>(node('/api/providers'))
  return payload.providers
}

/** Admin action. The key goes to pi's auth.json on the server and is never sent back. */
export function saveProviderKey(providerId: string, key: string) {
  return request<unknown>(node(`/api/providers/${encodeURIComponent(providerId)}/key`), {
    method: 'PUT',
    body: json({ key }),
  })
}

/** Admin action. Removes the credential saved in auth.json; environment variables are untouched. */
export function removeProviderKey(providerId: string) {
  return request<unknown>(node(`/api/providers/${encodeURIComponent(providerId)}/key`), { method: 'DELETE' })
}

// Chat

/** An image of a message: one already uploaded, by id, or its bytes in base64 for a host that takes no ids. */
export type MessageImage = { upload: string } | { mimeType: string; data: string; name: string }

/** `queued` when the chat was answering a background event: the message goes once that is done. */
export function sendMessage(
  sessionId: string,
  content: string,
  model: string,
  images: MessageImage[] = [],
  thinkingLevel?: ThinkingLevel,
  delivery?: QueueDelivery,
  /** Upload ids (`uploadFile`). Left out of the request when there are none. */
  files: string[] = [],
) {
  return request<{ session: Session; userMessage: Message; queued?: boolean; delivery?: QueueDelivery }>(
    `${sessionPath(sessionId)}/messages`,
    {
      method: 'POST',
      body: json({ content, model, images, thinkingLevel, delivery, ...(files.length ? { files } : {}) }),
    },
  )
}

/**
 * Uploads one file for a message. It belongs to no chat until sent. A big one goes in parts, so a connection that
 * drops costs little; a small one, or any for a host that takes no parts, is one request: the raw bytes, its name
 * in a header. Either way it is tried again when the connection drops.
 */
export async function uploadFile(file: Blob, name: string, options: UploadOptions = {}): Promise<Upload> {
  const base = node('/api/uploads')
  if (file.size > PART_BYTES) {
    const upload = await uploadInParts(base, file, name, { ...options, reports: terminalReports })
    if (upload) return upload
  }
  const whole = () =>
    request<{ upload: Upload }>(base, {
      method: 'POST',
      headers: {
        'content-type': file.type || 'application/octet-stream',
        'x-file-name': encodeURIComponent(name),
      },
      body: file,
      signal: options.signal,
    })
  const payload = await persist(async () => {
    try {
      return await whole()
    } catch (error) {
      // It may be the file that is gone, not the connection: this says so.
      if (error instanceof ApiError && error.status === 0) await readBytes(file)
      throw error
    }
  }, options)
  return payload.upload
}

/**
 * Uploads one image for a message, with its progress. `upload` is null when this host cannot take an image by id
 * (it runs a version from before that): the caller sends the bytes inside the message instead. A big one goes in
 * parts, like a file.
 */
export async function uploadImage(
  image: Blob,
  name: string,
  options: UploadOptions = {},
): Promise<{ upload: Upload | null; timing: string | null }> {
  const base = node('/api/uploads')
  const reports = terminalReports
  if (image.size > PART_BYTES) {
    // A host that takes parts takes images by id: that came first.
    const upload = await uploadInParts(base, image, name, { ...options, reports })
    if (upload) return { upload, timing: null }
  }
  try {
    const { data, timing } = await uploadBody<{ upload: Upload; images?: boolean }>(base, image, {
      signal: options.signal,
      onProgress: options.onProgress,
      reports,
      headers: { 'content-type': image.type, 'x-file-name': encodeURIComponent(name) },
    })
    if (data.images) return { upload: data.upload, timing }
    void discardUpload(data.upload.id).catch(() => {})
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) throw error
  }
  return { upload: null, timing: null }
}

/** Removes a file from the composer before it was sent. */
export function discardUpload(id: string) {
  return request<{ ok: true }>(node(`/api/uploads/${encodeURIComponent(id)}`), { method: 'DELETE' })
}

/** An attachment as it was sent, or, for a tile, `small`: a big image scaled down. */
export function attachmentUrl(id: string, size?: 'small') {
  return node(`/api/attachments/${encodeURIComponent(id)}${size ? `?size=${size}` : ''}`)
}

export function decideToolCall(toolId: string, decision: ToolDecision) {
  return request<unknown>(node(`/api/tool-calls/${encodeURIComponent(toolId)}/decision`), {
    method: 'POST',
    body: json({ decision }),
  })
}

/** Stops the turn. `returned` is what was queued and never delivered: the text goes back in the box. */
export function stopSession(sessionId: string) {
  return request<{ ok: true; returned?: ReturnedMessage[] }>(`${sessionPath(sessionId)}/abort`, {
    method: 'POST',
  })
}

/** Sends a queued message now: it goes in once the running step's tools finish. 409 once delivered. */
export function sendQueuedNow(sessionId: string, messageId: string) {
  return request<{ ok: true; message: Message }>(
    `${sessionPath(sessionId)}/queued/${encodeURIComponent(messageId)}/steer`,
    { method: 'POST' },
  )
}

/** Takes back a message queued while the agent was working. 409 once pi has delivered it. */
export function withdrawQueuedMessage(sessionId: string, messageId: string) {
  return request<{ ok: true; text: string; pictures?: Upload[]; files?: Upload[] }>(
    `${sessionPath(sessionId)}/queued/${encodeURIComponent(messageId)}`,
    { method: 'DELETE' },
  )
}

/**
 * How full the chat's context is. `model` is the composer's, used when the chat has no model of its own yet.
 * `null` before the chat has a file, or when the model's window is unknown.
 */
export async function getContextUsage(sessionId: string, model?: string | null) {
  const query = model ? `?model=${encodeURIComponent(model)}` : ''
  const payload = await request<{ usage: ContextUsage | null }>(`${sessionPath(sessionId)}/context${query}`)
  return payload.usage
}

/**
 * A new chat with this one's history up to the end of the turn `messageId` belongs to, or, without one, up to the
 * end of its latest finished turn.
 */
export async function forkSession(sessionId: string, messageId?: string) {
  const payload = await request<{ session: Session }>(`${sessionPath(sessionId)}/fork`, {
    method: 'POST',
    body: json({ messageId }),
  })
  return payload.session
}

/** Summarizes older turns in the background; the chat shows as working until it is done. */
export async function compactSession(sessionId: string, model: string) {
  const payload = await request<{ session: Session }>(`${sessionPath(sessionId)}/compact`, {
    method: 'POST',
    body: json({ model }),
  })
  return payload.session
}

/** Side Chat has its own snapshot and deltas, independent of the main chat stream. */
export const sideChatStreamUrl = (id: string) => `${sessionPath(id)}/side-chat/stream`

export function askSideChat(id: string, question: string, model: string, quoteId?: string) {
  return request<{ id: string }>(`${sessionPath(id)}/side-chat`, {
    method: 'POST',
    body: json({ question, model, quoteId }),
  })
}

export function stopSideChat(id: string, turnId: string) {
  return request<{ ok: true }>(`${sessionPath(id)}/side-chat/${encodeURIComponent(turnId)}/stop`, { method: 'POST' })
}

/** Live events after the REST page. The first page is `listSessionMessages`, which the link can gzip. */
export function sessionStreamUrl(sessionId: string) {
  return `${sessionPath(sessionId)}/stream?live=1`
}

// Plugins: MCP servers and skills on this terminal (docs/plan/plugins-and-models.md)

/**
 * Every MCP server configured in this terminal's `mcp.json` files. `refresh` asks pi to connect
 * again instead of using what it reported a moment ago.
 */
export async function listMcpServers(projectId: string, refresh = false) {
  const payload = await request<{ servers: McpServer[]; errors: string[] }>(
    node(`/api/plugins/mcp?projectId=${encodeURIComponent(projectId)}${refresh ? '&refresh=1' : ''}`),
  )
  return payload
}

/** Adds or replaces a server. `config` is the entry in the usual `mcpServers` shape. */
export async function saveMcpServer(
  projectId: string | null,
  name: string,
  scope: 'user' | 'project',
  config: Record<string, unknown>,
) {
  const payload = await request<{ servers: McpServer[]; errors: string[] }>(
    node(`/api/plugins/mcp/${encodeURIComponent(name)}`),
    { method: 'PUT', body: json({ ...(projectId ? { projectId } : {}), scope, config }) },
  )
  return payload
}

export async function setMcpServerEnabled(
  projectId: string | null,
  name: string,
  scope: 'user' | 'project',
  enabled: boolean,
) {
  const payload = await request<{ servers: McpServer[]; errors: string[] }>(
    node(`/api/plugins/mcp/${encodeURIComponent(name)}`),
    { method: 'PATCH', body: json({ ...(projectId ? { projectId } : {}), scope, enabled }) },
  )
  return payload
}

export async function removeMcpServer(projectId: string | null, name: string, scope: 'user' | 'project') {
  const query = new URLSearchParams({ scope })
  if (projectId) query.set('projectId', projectId)
  const payload = await request<{ servers: McpServer[]; errors: string[] }>(
    node(`/api/plugins/mcp/${encodeURIComponent(name)}?${query}`),
    { method: 'DELETE' },
  )
  return payload
}

/** Skills from the user folders, the project, and the packages installed here. */
export function listSkills(projectId: string) {
  return request<{ skills: Skill[]; issues: SkillIssue[]; projectSkills: boolean }>(
    node(`/api/plugins/skills?projectId=${encodeURIComponent(projectId)}`),
  )
}

/** One skill's `SKILL.md`. Only a skill pi already loads can be read. */
export function readSkillFile(projectId: string, path: string) {
  return request<{ skill: Skill; content: string }>(
    node(`/api/plugins/skills/file?projectId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`),
  )
}

/** Writes the filter entry pi's `/resources` screen writes, so the CLI sees the same choice. */
export function setSkillEnabled(projectId: string, path: string, enabled: boolean) {
  return request<{ skills: Skill[]; issues: SkillIssue[]; projectSkills: boolean }>(node('/api/plugins/skills'), {
    method: 'PATCH',
    body: json({ projectId, path, enabled }),
  })
}

// Signing in to an OAuth-protected MCP server (docs/plan/plugins-and-models.md, D6)

/**
 * Starts a sign-in: open `authorizationUrl`. `mode` `callback` (a host behind a hub): the provider sends the
 * browser back through the hub and the sign-in finishes by itself. `paste` (or missing, from an older host):
 * paste the address bar back, unless the browser runs on the host (docs/plan/mcp-oauth-hub-callback.md).
 */
export function startMcpSignIn(projectId: string | null, name: string) {
  return request<{ id: string; authorizationUrl: string; redirectUrl: string; mode?: 'callback' | 'paste' }>(
    node(`/api/plugins/mcp/${encodeURIComponent(name)}/sign-in`),
    { method: 'POST', body: json(projectId ? { projectId } : {}) },
  )
}

/** The redirect URL from the browser's address bar. */
export function pasteMcpSignIn(id: string, url: string) {
  return request<{ ok: true }>(node(`/api/plugins/mcp/sign-in/${encodeURIComponent(id)}/paste`), {
    method: 'POST',
    body: json({ url }),
  })
}

export function cancelMcpSignIn(id: string) {
  return request<{ ok: true }>(node(`/api/plugins/mcp/sign-in/${encodeURIComponent(id)}`), { method: 'DELETE' })
}

export function mcpSignInStreamUrl(id: string) {
  return node(`/api/plugins/mcp/sign-in/${encodeURIComponent(id)}/stream`)
}

/** Deletes the stored tokens of a server, as `pi mcp logout` does. */
export function signOutMcpServer(projectId: string | null, name: string) {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''
  return request<{ servers: McpServer[]; errors: string[] }>(
    node(`/api/plugins/mcp/${encodeURIComponent(name)}/credentials${query}`),
    { method: 'DELETE' },
  )
}

/** Servers many people use, offered as one click (apps/server/src/plugins/mcp-catalog.ts). */
export async function listMcpCatalog() {
  const payload = await request<{
    servers: {
      id: string
      name: string
      description: string
      url: string
      oauth: boolean
      header?: { name: string; example: string }
      hint?: string
    }[]
  }>(node('/api/plugins/mcp/catalog'))
  return payload.servers
}

/** Settings → Apps: catalog, user-level servers and installed plugins as one list. */
export function listConnectors(refresh = false) {
  return request<ConnectorList>(node(`/api/connectors${refresh ? '?refresh=1' : ''}`))
}

// Agent Plugins (Agent Plugins 1.1.0 open standard on this terminal)

export function listAgentPlugins() {
  return request<{ plugins: AgentPluginSummary[]; registryError: string | null }>(node('/api/plugins/agent'))
}

export function getAgentPlugin(name: string) {
  return request<{ plugin: AgentPluginDetail }>(node(`/api/plugins/agent/${encodeURIComponent(name)}`))
}

export function agentPluginIconUrl(name: string) {
  return node(`/api/plugins/agent/${encodeURIComponent(name)}/icon`)
}

export function previewAgentPlugin(source: string) {
  return request<AgentPluginPreview>(node('/api/plugins/agent/preview'), {
    method: 'POST',
    body: json({ source }),
  })
}

export function installAgentPlugin(previewId: string) {
  return request<{ plugin: AgentPluginDetail }>(node('/api/plugins/agent/install'), {
    method: 'POST',
    body: json({ previewId }),
  })
}

export function patchAgentPlugin(name: string, patch: { enabled?: boolean; disabledSkills?: string[] }) {
  return request<{ plugin: AgentPluginDetail }>(node(`/api/plugins/agent/${encodeURIComponent(name)}`), {
    method: 'PATCH',
    body: json(patch),
  })
}

export function updateAgentPlugin(name: string) {
  return request<{ plugin: AgentPluginDetail; approvalRequired: boolean; diff: AgentPluginDiff }>(
    node(`/api/plugins/agent/${encodeURIComponent(name)}/update`),
    { method: 'POST' },
  )
}

export function approveAgentPlugin(name: string) {
  return request<{ plugin: AgentPluginDetail }>(node(`/api/plugins/agent/${encodeURIComponent(name)}/approve`), {
    method: 'POST',
  })
}

export function uninstallAgentPlugin(name: string, keepData: boolean) {
  return request<{ ok: true }>(node(`/api/plugins/agent/${encodeURIComponent(name)}${keepData ? '?keepData=1' : ''}`), {
    method: 'DELETE',
  })
}
