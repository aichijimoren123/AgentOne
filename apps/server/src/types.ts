export const VERSION = '0.1.0'

export const MODELS = ['desk-mock', 'desk-mock-mini'] as const

export type ModelId = (typeof MODELS)[number]

export type SessionStatus = 'working' | 'settled'
export type MessageRole = 'user' | 'assistant' | 'tool'
export type MessageStatus = 'complete' | 'streaming' | 'pending'
export type ToolStatus = 'pending' | 'approved' | 'denied'
export type Decision = 'approve' | 'deny'

export type ToolPhase = 'awaiting_approval' | 'executing'

export type ToolInput = {
  command?: string
  cwd?: string
  [key: string]: unknown
}

export type EngineName = 'mock' | 'pi'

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
  engine: EngineName
  interrupted: boolean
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
  toolPhase: ToolPhase | null
  approvalId: string | null
  sourceId: string | null
  status: MessageStatus
  createdAt: number
}

export type DeviceDTO = {
  id: string
  label: string
  pairedAt: number
  lastSeenAt: number | null
}

export type ServerEvent =
  | { type: 'token'; messageId: string; delta: string }
  | { type: 'message'; message: MessageDTO }
  | { type: 'session'; session: SessionDTO }

export function isModelId(value: unknown): value is ModelId {
  return value === 'desk-mock' || value === 'desk-mock-mini'
}
