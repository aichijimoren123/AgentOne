import {
  Folder,
  GitCompare,
  GitPullRequest,
  Globe,
  Link2,
  MessagesSquare,
  MonitorSmartphone,
  SquareTerminal,
  type LucideIcon,
} from 'lucide-react'
import type { SurfaceId } from '@/types'

export type SurfaceSpec = {
  id: SurfaceId
  label: string
  shortcut: string
  icon: LucideIcon
  empty: string
}

export const SURFACES: SurfaceSpec[] = [
  {
    id: 'browser',
    label: 'Browser',
    shortcut: 'B',
    icon: Globe,
    empty: 'No browser is attached. A later build can point this pane at the page the agent is looking at.',
  },
  {
    id: 'terminal',
    label: 'Terminal',
    shortcut: 'T',
    icon: SquareTerminal,
    empty: 'The terminal is not connected. Shell commands still stop in the transcript until you approve them.',
  },
  {
    id: 'files',
    label: 'Files',
    shortcut: 'F',
    icon: Folder,
    empty: 'The file tree is a stub. The workspace path on the session is only a label in this build.',
  },
  {
    id: 'diff',
    label: 'Diff',
    shortcut: 'D',
    icon: GitCompare,
    empty: 'Nothing is being compared. A real diff view waits on a git integration that is out of scope.',
  },
  {
    id: 'pull',
    label: 'Pull Request',
    shortcut: 'P',
    icon: GitPullRequest,
    empty: 'No pull request is open from this desk. The pane is reserved for a later review surface.',
  },
  {
    id: 'linked',
    label: 'Linked PRs',
    shortcut: 'L',
    icon: Link2,
    empty: 'No linked pull requests. This list will stay empty until a forge is connected.',
  },
  {
    id: 'device',
    label: 'Device',
    shortcut: 'M',
    icon: MonitorSmartphone,
    empty: '',
  },
  {
    id: 'side',
    label: 'Side chat',
    shortcut: 'S',
    icon: MessagesSquare,
    empty: 'Side chat is not a second conversation yet. The transcript in the center is the only thread.',
  },
]

export const SURFACE_BY_KEY: Record<string, SurfaceId> = Object.fromEntries(
  SURFACES.map((surface) => [surface.shortcut.toLowerCase(), surface.id]),
)

export function findSurface(id: SurfaceId) {
  return SURFACES.find((surface) => surface.id === id) ?? SURFACES[0]
}
