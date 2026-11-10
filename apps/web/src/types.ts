export const MODELS = [
  { id: 'desk-mock', label: 'Desk Mock' },
  { id: 'desk-mock-mini', label: 'Desk Mock Mini' },
] as const

export type ModelId = (typeof MODELS)[number]['id']

export type Project = {
  id: string
  name: string
  slug: string
  workspacePath: string
  createdAt: number
}

export type Session = {
  id: string
  projectId: string
  projectName: string
  projectSlug: string
  workspacePath: string
  title: string
  status: 'working' | 'settled'
  engine: 'mock' | 'pi'
  interrupted: boolean
  createdAt: number
  updatedAt: number
}

export type ToolPhase = 'awaiting_approval' | 'executing'

export type ToolInput = {
  command?: string
  cwd?: string
  [key: string]: unknown
}

export type Message = {
  id: string
  sessionId: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  toolName: string | null
  toolInput: ToolInput | null
  toolStatus: 'pending' | 'approved' | 'denied' | null
  toolPhase: ToolPhase | null
  approvalId: string | null
  sourceId: string | null
  status: 'complete' | 'streaming' | 'pending'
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
  engine?: 'mock' | 'pi'
  piVersion?: string
}

export type Whoami =
  | { paired: false }
  | ({ paired: true } & Me)

export type SurfaceId =
  | 'browser'
  | 'terminal'
  | 'files'
  | 'diff'
  | 'pull'
  | 'linked'
  | 'device'
  | 'side'

export type ServerEvent =
  | { type: 'token'; messageId: string; delta: string }
  | { type: 'message'; message: Message }
  | { type: 'session'; session: Session }
