import type { AssistantMessage, Usage } from '@earendil-works/pi-ai'
import { calculateContextTokens, estimateTokens, type SessionEntry } from '@earendil-works/pi-coding-agent'
import type { ContextUsageDTO, TokenBreakdownDTO } from '../types.ts'

/**
 * The parts of `ContextUsageDTO` read from a chat's pi branch: where the last reply's tokens went, what the
 * whole chat has spent, and how many times it was compacted. The fill itself comes from pi when the chat is
 * loaded (`AgentSession.getContextUsage`); for a chat pi has not opened since the server started,
 * `estimateContextTokens` reads the same branch the same way.
 */
export type BranchUsage = Pick<ContextUsageDTO, 'lastResponse' | 'totals' | 'compactions' | 'richReplies'>

/** A reply that finished and reported usage; pi skips the others the same way. */
function validAssistant(entry: SessionEntry): AssistantMessage | null {
  if (entry.type !== 'message' || entry.message.role !== 'assistant') return null
  const message = entry.message as AssistantMessage
  if (message.stopReason === 'aborted' || message.stopReason === 'error') return null
  if (!message.usage || calculateContextTokens(message.usage) <= 0) return null
  return message
}

function breakdown(usage: Usage): TokenBreakdownDTO {
  return { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite }
}

/** Text the model wrote for the reader: its reply, and what it passed to `send_message`. */
function replyTexts(message: AssistantMessage): string[] {
  return message.content.flatMap((part) => {
    if (part.type === 'text') return [part.text]
    if (part.type !== 'toolCall' || part.name !== 'send_message') return []
    const text = (part.arguments as { text?: unknown }).text
    return typeof text === 'string' ? [text] : []
  })
}

/** Roughly pi's own estimate (four characters a token), except that Chinese and the like are about one each. */
function roughTokens(text: string): number {
  const wide = text.match(/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/g)?.length ?? 0
  return Math.ceil(wide + (text.length - wide) / 4)
}

/**
 * The ```ui blocks (docs/plan/intelligent-ui.md §8) every next request carries again: those after the last
 * compaction, and the ones it kept.
 */
function countRichReplies(branch: SessionEntry[]): { blocks: number; tokens: number } {
  const last = branch.map((entry) => entry.type).lastIndexOf('compaction')
  const compaction = branch[last]
  let from = 0
  if (compaction?.type === 'compaction') {
    const kept = branch.findIndex((entry) => entry.id === compaction.firstKeptEntryId)
    from = kept >= 0 ? kept : last
  }
  let blocks = 0
  let tokens = 0
  for (const entry of branch.slice(from)) {
    if (entry.type !== 'message' || entry.message.role !== 'assistant') continue
    for (const text of replyTexts(entry.message as AssistantMessage)) {
      for (const block of text.match(/^ {0,3}```ui[ \t]*\n[\s\S]*?(?:^ {0,3}```[ \t]*$|$(?![\s\S]))/gm) ?? []) {
        blocks += 1
        tokens += roughTokens(block)
      }
    }
  }
  return { blocks, tokens }
}

export function summarizeBranch(branch: SessionEntry[]): BranchUsage {
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }
  const add = (usage: Usage | undefined) => {
    if (!usage) return
    totals.input += usage.input
    totals.output += usage.output
    totals.cacheRead += usage.cacheRead
    totals.cacheWrite += usage.cacheWrite
    totals.cost += usage.cost?.total ?? 0
  }
  let lastResponse: TokenBreakdownDTO | null = null
  let compactions = 0
  for (const entry of branch) {
    if (entry.type === 'compaction') compactions += 1
    if ((entry.type === 'compaction' || entry.type === 'branch_summary') && entry.usage) add(entry.usage)
    if (entry.type !== 'message' || entry.message.role !== 'assistant') continue
    add((entry.message as AssistantMessage).usage)
    const valid = validAssistant(entry)
    if (valid) lastResponse = breakdown(valid.usage)
  }
  return { lastResponse, totals, compactions, richReplies: countRichReplies(branch) }
}

/**
 * How many tokens the next request would carry, for a chat pi does not have open: the last reply's reported
 * size plus an estimate of whatever came after it. After a compaction with no reply since, the size is not
 * known until the next reply, so this is `null`, as pi reports it.
 */
export function estimateContextTokens(branch: SessionEntry[]): number | null {
  let compaction = -1
  for (let i = branch.length - 1; i >= 0; i -= 1) {
    if (branch[i]!.type === 'compaction') {
      compaction = i
      break
    }
  }
  let anchor = -1
  for (let i = branch.length - 1; i > compaction; i -= 1) {
    if (validAssistant(branch[i]!)) {
      anchor = i
      break
    }
  }
  if (anchor === -1 && compaction !== -1) return null

  let tokens =
    anchor === -1 ? 0 : calculateContextTokens((branch[anchor] as { message: AssistantMessage }).message.usage)
  for (let i = anchor + 1; i < branch.length; i += 1) {
    const entry = branch[i]!
    if (entry.type === 'message') tokens += estimateTokens(entry.message)
  }
  return tokens
}
