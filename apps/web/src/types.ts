// Domain types shared with the local server (see apps/server/src/types.ts).

export type Project = {
  id: string
  name: string
  slug: string
  workspacePath: string
  createdAt: number
}

export type SessionStatus = 'working' | 'settled'

export type Session = {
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

export type MessageRole = 'user' | 'assistant' | 'tool'
export type MessageStatus = 'complete' | 'streaming' | 'pending'
/**
 * pending: waiting for approval. running: executing. done / error: finished.
 * denied: the user said no, so it never ran.
 */
export type ToolStatus = 'pending' | 'running' | 'done' | 'error' | 'denied'
export type ToolDecision = 'approve' | 'deny'

/** Arguments the model passed to the tool, as JSON. */
export type ToolInput = Record<string, unknown>

export type Message = {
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

/** A model pi can reach with the credentials on the server's machine. `id` is `provider/model`. */
export type ModelOption = {
  id: string
  name: string
  provider: string
  reasoning: boolean
}

export type Device = {
  id: string
  label: string
  pairedAt: number
  lastSeenAt: number | null
}

export type Me = {
  device: Device
  dataDir: string
  version: string
}

export type Whoami = { paired: false } | ({ paired: true } & Me)
