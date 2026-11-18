import type {
  ApprovalMode,
  ContextUsage,
  DeviceListItem,
  Message,
  ModelList,
  Project,
  Provider,
  Session,
  SlashCommand,
  BackgroundTask,
  Schedule,
  ToolDecision,
  WakeActivity,
  Webhook,
  WakePolicy,
  WakePolicyPayload,
  Whoami,
} from '@/types'
import { deviceLabel } from '@/lib/device-label'
import { request } from './client'

const json = (body: unknown) => JSON.stringify(body)
const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`

// Device pairing

export function whoami() {
  return request<Whoami>('/api/whoami')
}

export function pair(code: string) {
  return request<unknown>('/api/pair', {
    method: 'POST',
    body: json({ code, label: deviceLabel() }),
  })
}

export function logout() {
  return request<unknown>('/api/logout', { method: 'POST' })
}

// Devices

export async function listDevices() {
  const payload = await request<{ devices: DeviceListItem[] }>('/api/devices')
  return payload.devices
}

/** Admin action: from another device it asks for a code from the server terminal. */
export function revokeDevice(id: string) {
  return request<unknown>(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** Personal mode: whether paired devices may run admin actions without a terminal code. */
export function getSecurity() {
  return request<{ trustPairedDevices: boolean }>('/api/security')
}

/** Turning it on only works from a browser on the server machine. */
export function setTrustPairedDevices(on: boolean) {
  return request<{ trustPairedDevices: boolean }>('/api/security', {
    method: 'PUT',
    body: json({ trustPairedDevices: on }),
  })
}

/** Server-sent events every paired browser gets: `hello`, then `session` / `devices`. */
export const GLOBAL_EVENTS_URL = '/api/events'

// Projects and sessions

export async function listProjects() {
  const payload = await request<{ projects: Project[] }>('/api/projects')
  return payload.projects
}

/** Admin action: from another device it asks for a code from the server terminal. */
export async function createProject(name: string, workspacePath: string) {
  const payload = await request<{ project: Project }>('/api/projects', {
    method: 'POST',
    body: json({ name, workspacePath }),
  })
  return payload.project
}

/** Skills and prompt templates pi finds for this project (its folder plus pi's config directory). */
export async function listCommands(projectId: string) {
  const payload = await request<{ commands: SlashCommand[] }>(`/api/projects/${encodeURIComponent(projectId)}/commands`)
  return payload.commands
}

export async function listSessions() {
  const payload = await request<{ sessions: Session[] }>('/api/sessions')
  return payload.sessions
}

export async function createSession(projectId: string, approvalMode?: ApprovalMode) {
  const payload = await request<{ session: Session }>('/api/sessions', {
    method: 'POST',
    body: json(approvalMode && approvalMode !== 'ask' ? { projectId, approvalMode } : { projectId }),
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

export function deleteSession(id: string) {
  return request<unknown>(sessionPath(id), { method: 'DELETE' })
}

/** Whether background events may make this chat speak up. */
export async function setSessionWake(id: string, wakeEnabled: boolean) {
  const payload = await request<{ session: Session }>(sessionPath(id), {
    method: 'PATCH',
    body: json({ wakeEnabled }),
  })
  return payload.session
}

/** How file edits and shell commands are approved in this chat. Raising permissions off-machine asks for an admin code. */
export async function setSessionApprovalMode(id: string, approvalMode: ApprovalMode) {
  const payload = await request<{ session: Session }>(sessionPath(id), {
    method: 'PATCH',
    body: json({ approvalMode }),
  })
  return payload.session
}

// Background updates

export function getWakePolicy() {
  return request<WakePolicyPayload>('/api/wake-policy')
}

/** Fields left out keep their current value. */
export function saveWakePolicy(changes: Partial<WakePolicy>) {
  return request<WakePolicyPayload>('/api/wake-policy', { method: 'PUT', body: json(changes) })
}

/** Background events across chats, newest first. */
export async function listActivity() {
  const payload = await request<{ wakes: WakeActivity[] }>('/api/wakes')
  return payload.wakes
}

/** Drops an event that is still waiting. */
export function cancelWake(id: string) {
  return request<unknown>(`/api/wakes/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
}

export async function listWebhooks() {
  const payload = await request<{ webhooks: Webhook[] }>('/api/webhooks')
  return payload.webhooks
}

/** Admin action. The secret comes back this once. */
export function createWebhook(sessionId: string, name: string, urgent: boolean) {
  return request<{ webhook: Webhook; secret: string }>('/api/webhooks', {
    method: 'POST',
    body: json({ sessionId, name, urgent }),
  })
}

export async function updateWebhook(id: string, changes: { enabled?: boolean; urgent?: boolean }) {
  const payload = await request<{ webhook: Webhook }>(`/api/webhooks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: json(changes),
  })
  return payload.webhook
}

export function deleteWebhook(id: string) {
  return request<unknown>(`/api/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function listTasks() {
  const payload = await request<{ tasks: BackgroundTask[] }>('/api/tasks')
  return payload.tasks
}

export function cancelTask(id: string) {
  return request<unknown>(`/api/tasks/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
}

/** The server's push key, and the endpoints this device has registered. */
export function getPush() {
  return request<{ publicKey: string; endpoints: string[] }>('/api/push')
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

const schedulePath = (id: string) => `/api/schedules/${encodeURIComponent(id)}`

/** Every chat's reminders and check-ins, soonest first. */
export async function listSchedules() {
  const payload = await request<{ schedules: Schedule[] }>('/api/schedules')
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

export function listModels() {
  return request<ModelList>('/api/models')
}

/** `null` enables every available model. */
export function setEnabledModels(ids: string[] | null) {
  return request<ModelList>('/api/models/enabled', { method: 'PUT', body: json({ ids }) })
}

export function setDefaultModel(id: string) {
  return request<ModelList>('/api/models/default', { method: 'PUT', body: json({ id }) })
}

export async function listProviders() {
  const payload = await request<{ providers: Provider[] }>('/api/providers')
  return payload.providers
}

/** Admin action. The key goes to pi's auth.json on the server and is never sent back. */
export function saveProviderKey(providerId: string, key: string) {
  return request<unknown>(`/api/providers/${encodeURIComponent(providerId)}/key`, {
    method: 'PUT',
    body: json({ key }),
  })
}

/** Admin action. Removes the credential saved in auth.json; environment variables are untouched. */
export function removeProviderKey(providerId: string) {
  return request<unknown>(`/api/providers/${encodeURIComponent(providerId)}/key`, { method: 'DELETE' })
}

// Chat

/** `queued` when the chat was answering a background event: the message goes once that is done. */
export function sendMessage(
  sessionId: string,
  content: string,
  model: string,
  images: { mimeType: string; data: string; name: string }[] = [],
) {
  return request<{ session: Session; userMessage: Message; queued?: boolean }>(`${sessionPath(sessionId)}/messages`, {
    method: 'POST',
    body: json({ content, model, images }),
  })
}

export function attachmentUrl(id: string) {
  return `/api/attachments/${encodeURIComponent(id)}`
}

export function decideToolCall(toolId: string, decision: ToolDecision) {
  return request<unknown>(`/api/tool-calls/${encodeURIComponent(toolId)}/decision`, {
    method: 'POST',
    body: json({ decision }),
  })
}

export function stopSession(sessionId: string) {
  return request<unknown>(`${sessionPath(sessionId)}/abort`, { method: 'POST' })
}

/** `null` until pi has loaded the chat (its first turn since the server started). */
export async function getContextUsage(sessionId: string) {
  const payload = await request<{ usage: ContextUsage | null }>(`${sessionPath(sessionId)}/context`)
  return payload.usage
}

/** Summarizes older turns in the background; the chat shows as working until it is done. */
export async function compactSession(sessionId: string, model: string) {
  const payload = await request<{ session: Session }>(`${sessionPath(sessionId)}/compact`, {
    method: 'POST',
    body: json({ model }),
  })
  return payload.session
}

/** Server-sent events: `snapshot`, then `upsert` / `token` / `session` as the agent works. */
export function sessionStreamUrl(sessionId: string) {
  return `${sessionPath(sessionId)}/stream`
}
