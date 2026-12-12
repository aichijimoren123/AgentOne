import type { TurnGroup } from './TurnTrace'

/** The reply's words, as Markdown: the final messages, or for a turn that ended on a tool, its last words. */
export function replyText(turn: TurnGroup) {
  const final = turn.finalMessages.map((message) => message.content.trim()).filter(Boolean)
  if (final.length > 0) return final.join('\n\n')
  for (let i = turn.work.length - 1; i >= 0; i -= 1) {
    const step = turn.work[i]
    if (step.kind === 'text') return step.message.content.trim()
  }
  return ''
}

/** A row of this turn that pi has saved: the server forks from the end of the turn it belongs to. */
export function forkRow(turn: TurnGroup) {
  const rows = [
    ...turn.work.flatMap((step) => (step.kind === 'tools' ? step.tools : [step.message])),
    ...turn.finalMessages,
  ]
  for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i].projection?.sourceEntryId) return rows[i].id
  return null
}
