import { useState } from 'react'
import { useNow } from '@/hooks/use-now'
import type { Message } from '@/types'
import { clusterGroupOf, text } from './tool-copy'
import type { TurnGroup } from './TurnTrace'

/** What the agent is doing in a turn at this moment. */
export function turnActivity(turn: TurnGroup) {
  const tools = turnTools(turn)
  const hasPendingApproval = tools.some((tool) => tool.toolStatus === 'pending')
  const runningTool = tools.filter((tool) => tool.toolStatus === 'running').at(-1) ?? null
  // Between steps: no tool running, nothing being written, no approval asked.
  const writing = turn.finalMessages.some((message) => message.status === 'streaming')
  const thinking = turn.live && !hasPendingApproval && !runningTool && !writing
  return { hasPendingApproval, runningTool, thinking }
}

/** What a turn's steps say about themselves, in the desktop trace and on a phone: the clock and the headline. */
export function useTurnWork(turn: TurnGroup) {
  const now = useNow(1000)
  const { hasPendingApproval } = turnActivity(turn)
  // A text on its own is no sign that the work is over: that is when the turn ends, or when the provider says the
  // reply has begun.
  const stepping = turn.live && !turn.finalMessages.some((message) => message.answer)

  const measuredMs = Math.max(0, (stepping ? now : turn.endedAt) - turn.startedAt)
  // `endedAt` is when the last row began, so a long reply would turn the clock back as the turn ends.
  const [shownMs, setShownMs] = useState(0)
  if (stepping && measuredMs > shownMs) setShownMs(measuredMs)
  const durationMs = Math.max(measuredMs, shownMs)
  const durationLabel = formatDuration(durationMs)

  let headline: string
  if (hasPendingApproval) {
    headline = 'Waiting for approval'
  } else if (stepping || turn.continued) {
    headline = durationMs >= 1000 ? `Working for ${durationLabel}` : 'Working'
  } else {
    headline = durationMs >= 1000 ? `Worked for ${durationLabel}` : buildStepCountSummary(turnTools(turn).length)
  }

  return { headline, stepping }
}

export function turnTools(turn: TurnGroup): Message[] {
  return turn.work.flatMap((step) => (step.kind === 'tools' ? step.tools : []))
}

/** Most telling first: what changed, what ran, then what was looked at. */
const KINDS = [
  { group: 'edit', verb: 'edited', noun: 'file' },
  { group: 'bash', verb: 'ran', noun: 'command' },
  { group: 'read', verb: 'read', noun: 'file' },
  { group: 'search', verb: 'explored', noun: 'path' },
  { group: null, verb: 'used', noun: 'tool' },
] as const

/**
 * What the finished calls add up to, on one line: `Edited 2 files, ran 3 commands, and 4 more`. A file read or
 * edited several times counts once. Null while nothing has finished.
 */
export function tallyTools(tools: Message[]): string | null {
  const finished = tools.filter((tool) => tool.toolStatus === 'done' || tool.toolStatus === 'error')
  const counts = KINDS.flatMap(({ group, verb, noun }) => {
    const calls = finished.filter((tool) => clusterGroupOf(tool.toolName) === group)
    const count = noun === 'file' ? new Set(calls.map((tool) => text(tool.toolInput?.path))).size : calls.length
    return count > 0 ? [{ count, label: `${verb} ${count} ${noun}${count === 1 ? '' : 's'}` }] : []
  })
  if (counts.length === 0) return null
  const shown = counts.slice(0, 2).map((item) => item.label)
  const rest = counts.slice(2).reduce((sum, item) => sum + item.count, 0)
  const line = rest > 0 ? `${shown.join(', ')}, and ${rest} more` : shown.join(', ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}

function buildStepCountSummary(toolCount: number): string {
  if (toolCount <= 0) return 'Worked'
  return toolCount === 1 ? 'Completed 1 step' : `Completed ${toolCount} steps`
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000))
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes < 60) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remMinutes = minutes % 60
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`
}
