import type { SessionEntry } from '@earendil-works/pi-coding-agent'
import type { Database } from 'bun:sqlite'
import { createId } from '../db/ids.ts'
import { insertMessage, listSourceMessages, nextDisplayOrder } from './session-store.ts'
import { displayItems, parseDisplaySource, sourceSnapshot, type DisplaySource } from './message-projection.ts'
import type { ProjectionEvent, WakeTag } from '../types.ts'

type SourceRow = {
  id: string
  session_id: string
  entry_id: string | null
  display_order: number
  snapshot: string
  wake: string | null
}

/** `wake` tags every row this source makes: it belongs to a turn a background event started. */
export function createDisplaySource(
  db: Database,
  sessionId: string,
  snapshot: DisplaySource,
  wake: WakeTag | null = null,
  entryId: string | null = null,
): string {
  const id = createId('source')
  db.query(
    'INSERT INTO display_sources (id, session_id, entry_id, display_order, snapshot, wake) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    sessionId,
    entryId,
    nextDisplayOrder(db, sessionId),
    JSON.stringify(snapshot),
    wake ? JSON.stringify(wake) : null,
  )
  return id
}

export function recordDisplaySource(db: Database, id: string, snapshot: DisplaySource): ProjectionEvent {
  return db.transaction(() => {
    db.query('UPDATE display_sources SET snapshot = ? WHERE id = ?').run(JSON.stringify(snapshot), id)
    return rebuildDisplaySource(db, id)
  })()
}

export function rebindDisplaySource(db: Database, id: string, entryId: string): ProjectionEvent {
  return db.transaction(() => {
    db.query('UPDATE display_sources SET entry_id = ? WHERE id = ?').run(entryId, id)
    return rebuildDisplaySource(db, id)
  })()
}

/** Idempotent materialization of the durable desk snapshot; Pi's model transcript is untouched. */
export function rebuildDisplaySource(db: Database, id: string): ProjectionEvent {
  return db.transaction((): ProjectionEvent => {
    const source = db.query<SourceRow, [string]>('SELECT * FROM display_sources WHERE id = ?').get(id)
    if (!source) throw new Error(`Missing display source ${id}`)
    const snapshot = parseDisplaySource(source.snapshot)
    const existing = listSourceMessages(db, id)
    const retained = new Set<string>()
    for (const item of displayItems(snapshot)) {
      const previous = existing.find((message) => message.projection?.key === item.key)
      const messageId = previous?.id ?? `${id}:${item.key}`
      retained.add(messageId)
      if (!previous) {
        const input = item.tool?.input
        insertMessage(db, {
          id: messageId,
          sessionId: source.session_id,
          role: item.role,
          content: item.content,
          status: item.status,
          toolName: item.tool?.name,
          toolInput:
            typeof input === 'object' && input !== null && !Array.isArray(input)
              ? Object.fromEntries(Object.entries(input))
              : null,
          toolStatus: item.tool ? 'running' : null,
          order: { group: source.display_order, position: item.position },
          projection: { sourceId: id, sourceEntryId: source.entry_id, key: item.key },
          wake: source.wake ? (JSON.parse(source.wake) as WakeTag) : null,
        })
      }
      // Ordinary tool output and approval state are owned by the execution path, not projection.
      if (item.role === 'assistant') {
        db.query('UPDATE messages SET content = ?, status = ? WHERE id = ?').run(item.content, item.status, messageId)
      }
      db.query('UPDATE messages SET item_order = ?, source_entry_id = ? WHERE id = ?').run(
        item.position,
        source.entry_id,
        messageId,
      )
    }
    const retractedIds = existing.filter((message) => !retained.has(message.id)).map((message) => message.id)
    for (const messageId of retractedIds) db.query('DELETE FROM messages WHERE id = ?').run(messageId)
    return { type: 'projection', sourceId: id, retractedIds, messages: listSourceMessages(db, id) }
  })()
}

export function recoverDisplaySources(db: Database) {
  const sources = db.query<SourceRow, []>('SELECT * FROM display_sources').all()
  for (const source of sources) {
    const snapshot = parseDisplaySource(source.snapshot)
    if (snapshot.state === 'streaming') {
      snapshot.state = 'interrupted'
      snapshot.note = '_Interrupted: the server stopped before this finished._'
    }
    recordDisplaySource(db, source.id, snapshot)
  }
}

/** Recover only identity bindings after a crash between public message_end and SDK persistence. */
export function bindRestoredDisplaySources(
  db: Database,
  sessionId: string,
  entries: SessionEntry[],
): ProjectionEvent[] {
  const events: ProjectionEvent[] = []
  const sources = db.query<SourceRow, [string]>('SELECT * FROM display_sources WHERE session_id = ?').all(sessionId)
  const bound = new Set(sources.flatMap((source) => (source.entry_id ? [source.entry_id] : [])))
  for (const source of sources) {
    if (source.entry_id) continue
    const saved = parseDisplaySource(source.snapshot)
    const candidates = entries.filter((entry) => {
      if (
        bound.has(entry.id) ||
        entry.type !== 'message' ||
        entry.message.role !== 'assistant' ||
        entry.message.timestamp !== saved.timestamp
      )
        return false
      const snapshot = sourceSnapshot(entry.message, new Set(saved.completed), saved.messageTools, true)
      return JSON.stringify(snapshot.blocks) === JSON.stringify(saved.blocks)
    })
    if (candidates.length === 1) {
      events.push(rebindDisplaySource(db, source.id, candidates[0].id))
      bound.add(candidates[0].id)
    }
  }
  return events
}
