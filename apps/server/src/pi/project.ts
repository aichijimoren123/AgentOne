import type { Database } from 'bun:sqlite'
import { getMessageBySource, getMessageByToolCall, insertMessage, listMessages, updateMessageById } from '../db.ts'
import { redactSecrets } from './gate.ts'
import type { MessageDTO, ToolInput, ToolStatus } from '../types.ts'

type Entry = {
  id?: string
  type?: string
  message?: {
    role?: string
    content?: unknown
    toolName?: string
    toolCallId?: string
    isError?: boolean
  }
}

export function applyPiEntry(db: Database, sessionId: string, entry: Entry): MessageDTO | null {
  if (!entry.id || entry.type !== 'message' || !entry.message) return null
  const message = entry.message
  if (message.role === 'toolResult') {
    const sourceId = message.toolCallId ? `result:${message.toolCallId}` : entry.id
    const existing =
      getMessageBySource(db, sessionId, sourceId) ??
      (message.toolCallId ? getMessageByToolCall(db, sessionId, message.toolCallId) : null)
    const content = redactSecrets(textOf(message.content))
    const toolStatus: ToolStatus = message.isError ? 'denied' : 'approved'
    if (existing) {
      return updateMessageById(db, existing.id, {
        content,
        toolStatus,
        toolPhase: null,
        status: 'complete',
        sourceId,
      })
    }
    return insertMessage(db, {
      sessionId,
      role: 'tool',
      content,
      toolName: message.toolName ?? null,
      toolStatus,
      status: 'complete',
      sourceId,
      toolCallId: message.toolCallId ?? null,
    })
  }

  if (message.role === 'user' || message.role === 'assistant') {
    const text = redactSecrets(textOf(message.content))
    const existing = getMessageBySource(db, sessionId, entry.id)
    const adoptable = listMessages(db, sessionId).find((item) => {
      if (item.role !== message.role || item.sourceId) return false
      return item.status === 'streaming' || item.content === text
    })
    const target = existing ?? adoptable
    const saved = target
      ? updateMessageById(db, target.id, { content: text, status: 'complete', sourceId: entry.id })
      : insertMessage(db, {
          sessionId,
          role: message.role,
          content: text,
          status: 'complete',
          sourceId: entry.id,
        })
    for (const call of toolCalls(message.content)) {
      const sourceId = `${entry.id}:call:${call.id}`
      if (getMessageBySource(db, sessionId, sourceId)) continue
      insertMessage(db, {
        sessionId,
        role: 'tool',
        content: '',
        toolName: call.name,
        toolInput: call.input,
        toolStatus: 'pending',
        toolPhase: 'awaiting_approval',
        status: 'pending',
        sourceId,
        toolCallId: call.id,
      })
    }
    return saved
  }
  return null
}

function textOf(content: unknown) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      if (!part || typeof part !== 'object') return ''
      const record = part as { type?: string; text?: string }
      return record.type === 'text' && typeof record.text === 'string' ? record.text : ''
    })
    .filter(Boolean)
    .join('\n')
}

function toolCalls(content: unknown) {
  if (!Array.isArray(content)) return []
  const calls: { id: string; name: string; input: ToolInput }[] = []
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    const record = part as { type?: string; id?: string; name?: string; arguments?: unknown }
    if (record.type !== 'toolCall' || typeof record.name !== 'string') continue
    const input = isRecord(record.arguments) ? record.arguments : { value: record.arguments ?? null }
    calls.push({ id: record.id || record.name, name: record.name, input })
  }
  return calls
}

function isRecord(value: unknown): value is ToolInput {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
