import {
  Timer,
  Video,
  CalendarClock,
  CalendarX,
  FilePen,
  FilePlus,
  FileText,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  ShieldQuestion,
  Search,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import type { Message, ToolInput } from '@/types'

/* What a tool call is called, everywhere it shows: the desktop trace, the approval card, and the phone's activity sheet. */

export type ClusterGroup = 'bash' | 'read' | 'edit' | 'search'

export function clusterGroupOf(name: string | null): ClusterGroup | null {
  switch (name) {
    case 'bash':
      return 'bash'
    case 'read':
      return 'read'
    case 'edit':
    case 'write':
      return 'edit'
    case 'grep':
    case 'find':
    case 'ls':
      return 'search'
    default:
      return null
  }
}

export type ToolCopy = {
  /** Only the approval card shows it; trace lines are text-only. */
  icon: LucideIcon
  /** "Ran", "Read", … */
  done: string
  running: string
  failed: string
  /** The question on the approval card. */
  ask: string
  /** The line under the question: what approving does. */
  effect: string
}

export const TOOLS: Record<string, ToolCopy> = {
  bash: {
    icon: SquareTerminal,
    done: 'Ran',
    running: 'Running',
    failed: 'Failed to run',
    ask: 'Run',
    effect: 'The command runs in this project.',
  },
  read: {
    icon: FileText,
    done: 'Read',
    running: 'Reading',
    failed: 'Failed to read',
    ask: 'Read',
    effect: 'The agent reads this file.',
  },
  edit: {
    icon: FilePen,
    done: 'Edited',
    running: 'Editing',
    failed: 'Failed to edit',
    ask: 'Edit',
    effect: 'The file changes in this project.',
  },
  write: {
    icon: FilePlus,
    done: 'Wrote',
    running: 'Writing',
    failed: 'Failed to write',
    ask: 'Write',
    effect: 'The file is created or replaced.',
  },
  grep: {
    icon: Search,
    done: 'Searched for',
    running: 'Searching for',
    failed: 'Failed to search for',
    ask: 'Search for',
    effect: 'The agent searches this project.',
  },
  find: {
    icon: Search,
    done: 'Found',
    running: 'Finding',
    failed: 'Failed to find',
    ask: 'Find',
    effect: 'The agent searches this project.',
  },
  ls: {
    icon: FolderOpen,
    done: 'Listed',
    running: 'Listing',
    failed: 'Failed to list',
    ask: 'List',
    effect: 'The agent lists this folder.',
  },
  create_schedule: {
    icon: CalendarClock,
    done: 'Scheduled',
    running: 'Scheduling',
    failed: 'Could not schedule',
    ask: 'Schedule',
    effect: 'The chat will wake up for it.',
  },
  list_schedules: {
    icon: CalendarClock,
    done: 'Checked schedules',
    running: 'Checking schedules',
    failed: 'Could not check schedules',
    ask: 'Check schedules',
    effect: "The agent reads this chat's schedules.",
  },
  start_background_task: {
    icon: Timer,
    done: 'Started in the background',
    running: 'Starting',
    failed: 'Could not start',
    ask: 'Run in the background',
    effect: 'It runs in this project; the chat wakes up when it ends.',
  },
  watch_video: {
    icon: Video,
    done: 'Watched',
    running: 'Watching',
    failed: 'Failed to watch',
    ask: 'Watch',
    effect: 'Sends the video and its sound to a model that takes video.',
  },
  web_search: {
    icon: Globe,
    done: 'Searched the web for',
    running: 'Searching the web for',
    failed: 'Failed to search the web for',
    ask: 'Search the web for',
    effect: 'The query goes to a search service.',
  },
  generate_image: {
    icon: ImageIcon,
    done: 'Made an image',
    running: 'Making an image',
    failed: 'Failed to make an image',
    ask: 'Make an image',
    effect: 'The image is saved on this machine.',
  },
  request_permissions: {
    icon: ShieldQuestion,
    done: 'Got more access',
    running: 'Asking for more access',
    failed: 'Did not get more access',
    ask: 'Give more access',
    effect: 'The agent may reach past its sandbox until this turn ends.',
  },
  cancel_schedule: {
    icon: CalendarX,
    done: 'Cancelled schedule',
    running: 'Cancelling schedule',
    failed: 'Could not cancel schedule',
    ask: 'Cancel schedule',
    effect: 'The schedule is removed.',
  },
}

/** A schedule with a command is a check that runs unattended, so it reads (and is approved) like one. */
export const SCHEDULED_CHECK: ToolCopy = {
  icon: CalendarClock,
  done: 'Scheduled a check:',
  running: 'Scheduling a check:',
  failed: 'Could not schedule',
  ask: 'Run on a schedule',
  effect: 'It runs on its schedule in this project without asking again; you hear about the result.',
}

export function copyFor(name: string, input: ToolInput = {}): ToolCopy {
  // Codex says why it asks when a call leaves its sandbox; that is worth more than the usual line.
  const reason = text(input.reason)
  return reason ? { ...baseCopy(name, input), effect: reason } : baseCopy(name, input)
}

function baseCopy(name: string, input: ToolInput): ToolCopy {
  if (name === 'create_schedule' && text(input.command)) return SCHEDULED_CHECK
  if (name === 'watch_video' && text(input.sentTo)) {
    return { ...TOOLS.watch_video!, effect: `Sends it, with sound, to ${text(input.sentTo)}.` }
  }
  return (
    TOOLS[name] ?? {
      icon: Wrench,
      done: `Used ${name}`,
      running: `Using ${name}`,
      failed: `${name} failed`,
      ask: `Use ${name}`,
      effect: 'The tool runs in this project.',
    }
  )
}

/**
 * The object of the sentence: the command, the path, or the pattern. Paths inside the project are
 * shown relative to it, and a leading `cd <project> &&` is dropped, since every call runs there.
 */
export function subjectOf(name: string, input: ToolInput, workspace?: string) {
  const root = workspace?.replace(/\/+$/, '')
  const relative = (value: string) => (root && value.startsWith(`${root}/`) ? value.slice(root.length + 1) : value)
  const path = relative(text(input.path))
  switch (name) {
    case 'bash': {
      let command = text(input.command).trimStart().split('\n')[0] ?? ''
      if (root) {
        for (const prefix of [`cd ${root} && `, `cd "${root}" && `, `cd ${root}; `]) {
          if (command.startsWith(prefix)) command = command.slice(prefix.length)
        }
        command = command.split(`${root}/`).join('')
      }
      return command
    }
    case 'grep':
    case 'find':
      return path ? `${text(input.pattern)} in ${path}` : text(input.pattern)
    case 'ls':
      return path || '.'
    case 'create_schedule':
      return text(input.command) || text(input.note)
    case 'start_background_task':
      return text(input.command).split('\n')[0] ?? ''
    case 'cancel_schedule':
      return text(input.id)
    case 'list_schedules':
      return ''
    case 'watch_video':
      return videoSubject(input)
    case 'web_search':
      return text(input.query)
    default:
      return path
  }
}

/** `demo.mp4`, or `demo.mp4, 0:10–0:16` when only a part is watched. */
function videoSubject(input: ToolInput) {
  const name = text(input.path).split('/').at(-1) ?? ''
  const start = typeof input.start === 'number' ? input.start : null
  const end = typeof input.end === 'number' ? input.end : null
  if (start === null && end === null) return name
  return `${name}, ${clock(start ?? 0)}–${end === null ? 'end' : clock(end)}`
}

function clock(seconds: number) {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** What a running call is doing, on one line: `Running npm test`, `Reading src/app.ts`. */
export function nowRunning(tool: Message, workspace?: string) {
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  return `${copyFor(name, input).running} ${subjectOf(name, input, workspace)}`.trim()
}

export function diffCountsOf(tool: Message): { added: number; removed: number } | null {
  if (tool.toolStatus === 'error' || tool.toolStatus === 'denied') return null
  const input = tool.toolInput ?? {}
  if (tool.toolName === 'edit' && Array.isArray(input.edits)) {
    let added = 0
    let removed = 0
    for (const raw of input.edits) {
      const edit = (raw ?? {}) as Record<string, unknown>
      const before = text(edit.oldText)
      const after = text(edit.newText)
      if (before) removed += before.split('\n').length
      if (after) added += after.split('\n').length
    }
    if (added > 0 || removed > 0) return { added, removed }
  }
  if (tool.toolName === 'write') {
    const content = text(input.content)
    if (content) return { added: content.split('\n').length, removed: 0 }
  }
  return null
}

export function formatDiffCounts(counts: { added: number; removed: number }): string {
  const parts: string[] = []
  if (counts.added > 0) parts.push(`+${counts.added}`)
  if (counts.removed > 0) parts.push(`−${counts.removed}`)
  return parts.join(' ')
}

export function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}
