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
export type ToolStatus = 'pending' | 'approved' | 'denied'
export type ToolDecision = 'approve' | 'deny'

export type ToolInput = {
  command: string
  cwd: string
}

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
