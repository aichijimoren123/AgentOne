import type { ModelId } from '@/config/models'
import type { Message, Project, Session, ToolDecision, Whoami } from '@/types'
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
    body: json({ code, label: 'This browser' }),
  })
}

export function logout() {
  return request<unknown>('/api/logout', { method: 'POST' })
}

// Projects and sessions

export async function listProjects() {
  const payload = await request<{ projects: Project[] }>('/api/projects')
  return payload.projects
}

export async function listSessions() {
  const payload = await request<{ sessions: Session[] }>('/api/sessions')
  return payload.sessions
}

export async function createSession(projectId: string) {
  const payload = await request<{ session: Session }>('/api/sessions', {
    method: 'POST',
    body: json({ projectId }),
  })
  return payload.session
}

// Chat

export function sendMessage(sessionId: string, content: string, model: ModelId) {
  return request<{ session: Session; userMessage: Message }>(`${sessionPath(sessionId)}/messages`, {
    method: 'POST',
    body: json({ content, model }),
  })
}

export function decideToolCall(toolId: string, decision: ToolDecision, model: ModelId) {
  return request<unknown>(`/api/tool-calls/${encodeURIComponent(toolId)}/decision`, {
    method: 'POST',
    body: json({ decision, model }),
  })
}

/** Server-sent events: `snapshot`, then `upsert` / `token` / `session` as the agent works. */
export function sessionStreamUrl(sessionId: string) {
  return `${sessionPath(sessionId)}/stream`
}
