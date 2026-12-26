import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { MessageStatus } from '../types.ts'

export type DisplayBlock =
  { type: 'text'; text: string } | { type: 'tool'; id: string; name: string; input: unknown } | { type: 'hidden' }

export type DisplaySource = {
  timestamp: number
  blocks: DisplayBlock[]
  completed: string[]
  messageTools: string[]
  state: 'streaming' | 'complete' | 'interrupted'
  note: string | null
  /** The provider said this text is the reply to the turn, not a word between steps (`phase: final_answer`). */
  answer?: boolean
}

export type DisplayItem = {
  key: string
  position: number
  role: 'assistant' | 'tool'
  content: string
  status: MessageStatus
  tool?: { id: string; name: string; input: unknown }
  answer?: boolean
}

export function sourceSnapshot(
  message: AssistantMessage,
  completed: ReadonlySet<string>,
  messageTools: string[],
  final: boolean,
  answer = false,
): DisplaySource {
  const interrupted = ['error', 'aborted', 'length'].includes(message.stopReason)
  const hasMessageTools = message.content.some(
    (block) => block.type === 'toolCall' && messageTools.includes(block.name),
  )
  return {
    timestamp: message.timestamp,
    blocks: message.content.map((block): DisplayBlock => {
      if (block.type === 'text') return { type: 'text', text: block.text }
      if (block.type === 'toolCall') return { type: 'tool', id: block.id, name: block.name, input: block.arguments }
      return { type: 'hidden' }
    }),
    completed: [...completed],
    messageTools,
    state: final ? (interrupted ? 'interrupted' : 'complete') : 'streaming',
    note: !final
      ? null
      : message.stopReason === 'error'
        ? `**The model returned an error.** ${message.errorMessage ?? 'No details.'}`
        : message.stopReason === 'aborted'
          ? '_Stopped._'
          : message.stopReason === 'length' && hasMessageTools
            ? '_Response truncated._'
            : null,
    ...(answer ? { answer } : {}),
  }
}

/** The tool whose arguments the model is writing right now. Its row shows only once they are complete. */
export function preparingTool(source: DisplaySource): string | null {
  const last = source.blocks.at(-1)
  if (source.state !== 'streaming' || last?.type !== 'tool') return null
  return source.completed.includes(last.id) || source.messageTools.includes(last.name) ? null : last.name
}

export function displayItems(source: DisplaySource): DisplayItem[] {
  const complete = new Set(source.completed)
  const messageTools = new Set(source.messageTools)
  const hasMessages = source.blocks.some((block) => block.type === 'tool' && messageTools.has(block.name))
  const payloads = new Set<string>()
  for (const block of source.blocks) {
    if (block.type === 'tool' && complete.has(block.id) && messageTools.has(block.name)) {
      const text = messageText(block.input)
      if (text !== null) payloads.add(text)
    }
  }
  const items: DisplayItem[] = []
  let text = ''
  source.blocks.forEach((block, position) => {
    if (block.type === 'text') {
      if (!hasMessages || !payloads.has(block.text)) text += block.text
    } else if (block.type === 'tool' && complete.has(block.id)) {
      if (messageTools.has(block.name)) {
        const content = messageText(block.input)
        if (content !== null)
          items.push({
            key: `call:${block.id}`,
            position,
            role: 'assistant',
            content,
            status: source.state === 'streaming' ? 'streaming' : 'complete',
          })
      } else {
        items.push({
          key: `call:${block.id}`,
          position,
          role: 'tool',
          content: '',
          status: 'streaming',
          tool: { id: block.id, name: block.name, input: block.input },
        })
      }
    }
  })
  if (source.note) text += (text.trim() ? '\n\n' : '') + source.note
  if (text)
    items.push({
      key: 'text',
      position: hasMessages ? source.blocks.length : -1,
      role: 'assistant',
      content: text,
      // Written out once the model has moved on to something else, though the reply around it goes on.
      status: source.state === 'streaming' && source.blocks.at(-1)?.type === 'text' ? 'streaming' : 'complete',
      ...(source.answer ? { answer: true } : {}),
    })
  return items.sort((a, b) => a.position - b.position)
}

function messageText(input: unknown): string | null {
  return typeof input === 'object' && input !== null && 'text' in input && typeof input.text === 'string'
    ? input.text
    : null
}

// Validate our durable display snapshot, never reinterpret arbitrary JSON as a Pi message.
export function parseDisplaySource(json: string): DisplaySource {
  const value: unknown = JSON.parse(json)
  if (
    typeof value !== 'object' ||
    value === null ||
    !('timestamp' in value) ||
    typeof value.timestamp !== 'number' ||
    !Number.isFinite(value.timestamp) ||
    !('blocks' in value) ||
    !Array.isArray(value.blocks) ||
    !('completed' in value) ||
    !Array.isArray(value.completed) ||
    !value.completed.every((id) => typeof id === 'string') ||
    !('messageTools' in value) ||
    !Array.isArray(value.messageTools) ||
    !value.messageTools.every((name) => typeof name === 'string') ||
    !('state' in value) ||
    !['streaming', 'complete', 'interrupted'].some((state) => state === value.state) ||
    !('note' in value) ||
    !(value.note === null || typeof value.note === 'string') ||
    ('answer' in value && typeof value.answer !== 'boolean')
  )
    throw new Error('Invalid display source')
  const blocks: DisplayBlock[] = value.blocks.map((block: unknown) => {
    if (typeof block !== 'object' || block === null || !('type' in block)) throw new Error('Invalid display block')
    if (block.type === 'hidden') return { type: 'hidden' }
    if (block.type === 'text' && 'text' in block && typeof block.text === 'string')
      return { type: 'text', text: block.text }
    if (
      block.type === 'tool' &&
      'id' in block &&
      typeof block.id === 'string' &&
      'name' in block &&
      typeof block.name === 'string' &&
      'input' in block
    )
      return { type: 'tool', id: block.id, name: block.name, input: block.input }
    throw new Error('Invalid display block')
  })
  const state = value.state
  if (state !== 'streaming' && state !== 'complete' && state !== 'interrupted') throw new Error('Invalid display state')
  return {
    timestamp: value.timestamp,
    blocks,
    completed: value.completed,
    messageTools: value.messageTools,
    state,
    note: value.note,
    ...('answer' in value && value.answer ? { answer: true } : {}),
  }
}
