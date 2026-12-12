import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { SessionEntry } from '@earendil-works/pi-coding-agent'

/**
 * Where a fork of a chat ends when it is made from one of a turn's rows: the last entry of that turn, so the
 * fork keeps the whole reply (its tool calls, their results, and the final words) and nothing after it.
 * A turn ends where the next one starts: a user message, or a custom message such as a background update.
 */
export type ForkPoint = { ok: true; leafId: string; lastOnBranch: boolean } | { ok: false; reason: string }

function startsTurn(entry: SessionEntry) {
  return (entry.type === 'message' && entry.message.role === 'user') || entry.type === 'custom_message'
}

export function forkPoint(branch: SessionEntry[], entryId: string): ForkPoint {
  const start = branch.findIndex((entry) => entry.id === entryId)
  if (start === -1) return { ok: false, reason: 'This reply is not on the chat’s current branch.' }
  let end = start
  while (end + 1 < branch.length && !startsTurn(branch[end + 1]!)) end += 1

  // A reply that asked for tools whose results never came is a turn cut short: there is nothing to continue from.
  const answered = new Set<string>()
  let lastReply: AssistantMessage | null = null
  for (let i = start; i <= end; i += 1) {
    const entry = branch[i]!
    if (entry.type !== 'message') continue
    if (entry.message.role === 'toolResult') answered.add(entry.message.toolCallId)
    if (entry.message.role === 'assistant') lastReply = entry.message as AssistantMessage
  }
  const open = lastReply?.content.some((part) => part.type === 'toolCall' && !answered.has(part.id))
  if (open) return { ok: false, reason: 'Wait for this turn to finish before forking from it.' }
  return { ok: true, leafId: branch[end]!.id, lastOnBranch: end === branch.length - 1 }
}

/**
 * Forking the whole chat (the header's Fork chat): up to the end of its latest turn, or, while a turn is running,
 * of the one before it, so the fork never starts in the middle of a reply.
 */
export function latestForkPoint(branch: SessionEntry[], running: boolean): ForkPoint {
  let end = branch.length - 1
  if (running) {
    while (end >= 0 && !startsTurn(branch[end]!)) end -= 1
    end -= 1
  }
  const replied = branch
    .slice(0, end + 1)
    .some((entry) => entry.type === 'message' && entry.message.role === 'assistant')
  if (end < 0 || !replied) return { ok: false, reason: 'There is nothing to fork yet.' }
  return forkPoint(branch, branch[end]!.id)
}

/** The fork's title: the chat's, marked, and never marked twice. */
export function forkTitle(title: string) {
  const base = title.replace(/\s*\(fork\)$/, '').trim() || 'New chat'
  return `${base} (fork)`
}
