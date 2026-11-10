export const VERSION = '0.2.0'

export type SessionStatus = 'working' | 'settled'
export type MessageRole = 'user' | 'assistant' | 'tool'
export type MessageStatus = 'complete' | 'streaming' | 'pending'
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

export type SessionDTO = {
  id: string
  projectId: string
  projectName: string
  projectSlug: string
  workspacePath: string
  title: string
  status: SessionStatus
  createdAt: number
  updatedAt: number
}

export type MessageDTO = {
  id: string
  sessionId: string
  role: MessageRole
  content: string
  toolName: string | null
  toolInput: ToolInput | null
  toolStatus: ToolStatus | null
  status: MessageStatus
  createdAt: number
}

/** A model pi can reach with the credentials on this machine. `id` is `provider/model`. */
export type ModelDTO = {
  id: string
  name: string
  provider: string
  reasoning: boolean
}

export type DeviceDTO = {
  id: string
  label: string
  pairedAt: number
  lastSeenAt: number | null
}

/** Per-chat stream events. */
export type ServerEvent =
  | { type: 'token'; messageId: string; delta: string }
  | { type: 'message'; message: MessageDTO }
  | { type: 'session'; session: SessionDTO }

/** Events on the global stream (`/api/events`), sent to every paired browser. */
export type GlobalEvent =
  | { type: 'session'; session: SessionDTO }
  | { type: 'devices' }
  | { type: 'projects' }
