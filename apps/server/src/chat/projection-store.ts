import type { SessionEntry } from '@earendil-works/pi-coding-agent'
import type { Database } from 'bun:sqlite'
import { createId } from '../db/ids.ts'
import {
  insertMessage,
  listSourceMessages,
  nextDisplayOrder,
  refreshSessionPreview,
  setSessionPreview,
} from './session-store.ts'
import {
  displayItems,
  parseDisplaySource,
  preparingTool,
  sourceSnapshot,
  type DisplayItem,
  type DisplaySource,
} from './message-projection.ts'
import type { MessageDTO, ProjectionEvent, ToolInput, WakeTag } from '../types.ts'

type SourceMeta = { session_id: string; entry_id: string | null; display_order: number; wake: string | null }
type SourceRow = SourceMeta & { id: string; snapshot: string }

export function createDisplaySource(
  db: Database,
  sessionId: string,
  snapshot: DisplaySource,
  wake: WakeTag | null = null,
  entryId: string | null = null,
  displayOrder?: number,
): string {
  const id = createId('source')
  db.query(
    'INSERT INTO display_sources (id, session_id, entry_id, display_order, snapshot, wake) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    sessionId,
    entryId,
    displayOrder ?? nextDisplayOrder(db, sessionId),
    JSON.stringify(snapshot),
    wake ? JSON.stringify(wake) : null,
  )
  return id
}

/** Single-pass insert for Pi sync/rebuild: 1 source INSERT + 1 message INSERT per item, zero re-reads or UPDATEs. */
export function insertFinalAssistantSource(
  db: Database,
  sessionId: string,
  displayOrder: number,
  entryId: string,
  snapshot: DisplaySource,
  wake: WakeTag | null,
  createdAt: number,
): MessageDTO[] {
  const id = createDisplaySource(db, sessionId, snapshot, wake, entryId, displayOrder)
  return displayItems(snapshot).map((item) =>
    insertDisplayItem(db, id, sessionId, displayOrder, entryId, wake, item, createdAt),
  )
}

export function recordDisplaySource(db: Database, id: string, snapshot: DisplaySource): ProjectionEvent {
  return db.transaction(() => {
    db.query('UPDATE display_sources SET snapshot = ? WHERE id = ?').run(JSON.stringify(snapshot), id)
    const meta = db
      .query<SourceMeta, [string]>('SELECT session_id, entry_id, display_order, wake FROM display_sources WHERE id = ?')
      .get(id)
    if (!meta) throw new Error(`Missing display source ${id}`)
    return materialize(db, id, meta, snapshot)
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
    return materialize(db, id, source, parseDisplaySource(source.snapshot))
  })()
}

function insertDisplayItem(
  db: Database,
  sourceId: string,
  sessionId: string,
  displayOrder: number,
  entryId: string | null,
  wake: WakeTag | null,
  item: DisplayItem,
  createdAt?: number,
): MessageDTO {
  const input = item.tool?.input
  const message = insertMessage(db, {
    id: `${sourceId}:${item.key}`,
    sessionId,
    role: item.role,
    content: item.content,
    status: item.status,
    toolName: item.tool?.name,
    toolInput: typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as ToolInput) : null,
    toolStatus: item.tool ? 'running' : null,
    createdAt,
    order: { group: displayOrder, position: item.position },
    projection: { sourceId, sourceEntryId: entryId, key: item.key },
    wake,
    skipPreview: true,
  })
  return item.answer ? { ...message, answer: true } : message
}

function materialize(db: Database, id: string, source: SourceMeta, snapshot: DisplaySource): ProjectionEvent {
  const existing = listSourceMessages(db, id)
  const byKey = new Map(existing.map((m) => [m.projection?.key ?? '', m]))
  const wake = source.wake ? (JSON.parse(source.wake) as WakeTag) : null
  const retained = new Set<string>()
  const messages: MessageDTO[] = []
  let latestAssistantText: string | null = null

  for (const item of displayItems(snapshot)) {
    const previous = byKey.get(item.key)
    const messageId = previous?.id ?? `${id}:${item.key}`
    retained.add(messageId)

    if (!previous) {
      messages.push(insertDisplayItem(db, id, source.session_id, source.display_order, source.entry_id, wake, item))
    } else {
      // Ordinary tool output and approval state are owned by the execution path, not projection.
      const metaChanged =
        previous.order?.position !== item.position || (previous.projection?.sourceEntryId ?? null) !== source.entry_id
      const textChanged =
        item.role === 'assistant' && (previous.content !== item.content || previous.status !== item.status)
      if (textChanged) {
        db.query('UPDATE messages SET content = ?, status = ?, item_order = ?, source_entry_id = ? WHERE id = ?').run(
          item.content,
          item.status,
          item.position,
          source.entry_id,
          messageId,
        )
      } else if (metaChanged) {
        db.query('UPDATE messages SET item_order = ?, source_entry_id = ? WHERE id = ?').run(
          item.position,
          source.entry_id,
          messageId,
        )
      }
      messages.push({
        ...previous,
        ...(item.role === 'assistant' ? { content: item.content, status: item.status } : {}),
        order: { group: source.display_order, position: item.position },
        projection: { sourceId: id, sourceEntryId: source.entry_id, key: item.key },
        ...(item.answer ? { answer: true } : {}),
      })
    }
    if (item.role === 'assistant' && item.content.trim()) latestAssistantText = item.content
  }

  const retractedIds = existing.filter((m) => !retained.has(m.id)).map((m) => m.id)
  for (const messageId of retractedIds) db.query('DELETE FROM messages WHERE id = ?').run(messageId)
  if (latestAssistantText !== null) setSessionPreview(db, source.session_id, latestAssistantText)
  else if (retractedIds.length > 0) refreshSessionPreview(db, source.session_id)
  const preparing = preparingTool(snapshot)
  return { type: 'projection', sourceId: id, retractedIds, messages, ...(preparing ? { preparing } : {}) }
}

export function recoverDisplaySources(db: Database) {
  for (const source of db.query<SourceRow, []>('SELECT * FROM display_sources').all()) {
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
  const bound = new Set(sources.flatMap((s) => (s.entry_id ? [s.entry_id] : [])))
  for (const source of sources) {
    if (source.entry_id) continue
    const saved = parseDisplaySource(source.snapshot)
    const savedBlocks = JSON.stringify(saved.blocks)
    const candidates = entries.filter(
      (e) =>
        !bound.has(e.id) &&
        e.type === 'message' &&
        e.message.role === 'assistant' &&
        e.message.timestamp === saved.timestamp &&
        JSON.stringify(sourceSnapshot(e.message, new Set(saved.completed), saved.messageTools, true).blocks) ===
          savedBlocks,
    )
    if (candidates.length === 1) {
      events.push(rebindDisplaySource(db, source.id, candidates[0].id))
      bound.add(candidates[0].id)
    }
  }
  return events
}
