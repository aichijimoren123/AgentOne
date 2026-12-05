import type { Database, SQLQueryBindings } from 'bun:sqlite'
import type { MessageBody, MessageDTO, ToolInput } from '../types.ts'
import { toMessageDTO, type MessageRow } from './session-store.ts'

export const RECENT_PAGE_LIMIT = 40
export const MAX_PAGE_LIMIT = 200
export const SUMMARY_TEXT_LIMIT = 480
export const SUMMARY_TOOL_LIMIT = 240
const SUMMARY_INPUT_LIMIT = 400
const SUMMARY_INPUT_STRING = 120
const SUMMARY_INPUT_MAX_KEYS = 16

export type PageDirection = 'before' | 'after'
export type HistoryQuery = { limit: number; cursor: string | null; direction: PageDirection; view: MessageBody }
export type HistoryPageInfo = { view: MessageBody; limit: number; nextCursor: string | null; prevCursor: string | null }
export type HistoryPage = { messages: MessageDTO[]; page: HistoryPageInfo }

export class HistoryCursorError extends Error {
  constructor() {
    super('Unknown history cursor.')
    this.name = 'HistoryCursorError'
  }
}

type PageRow = MessageRow & { has_body: number }

const BASE_COLS =
  'id, session_id, role, tool_name, tool_status, attachments, status, created_at, display_order, item_order, source_id, source_entry_id, item_key, wake'

function selectCols(view: MessageBody): string {
  if (view === 'full') return `${BASE_COLS}, content, tool_input, 0 AS has_body`
  if (view === 'notLoaded') {
    // `octet_length` reads SQLite's record header in O(1) without touching overflow pages.
    return `${BASE_COLS}, CASE WHEN status IN ('streaming','pending') THEN content ELSE '' END AS content,
      CASE WHEN status IN ('streaming','pending') THEN tool_input ELSE NULL END AS tool_input,
      (octet_length(content) > 0 OR tool_input IS NOT NULL) AS has_body`
  }
  // Fetch at most `limit + 1` chars so truncation is detected without scanning 32KB blobs via `length()`.
  return `${BASE_COLS}, CASE WHEN status IN ('streaming','pending') THEN content
    WHEN role = 'tool' THEN substr(content, 1, ${SUMMARY_TOOL_LIMIT + 1})
    ELSE substr(content, 1, ${SUMMARY_TEXT_LIMIT + 1}) END AS content, tool_input, 0 AS has_body`
}

/** One page of a transcript, oldest first, using O(log N) row-value seeks and `LIMIT + 1`. */
export function listMessagePage(db: Database, sessionId: string, query: HistoryQuery): HistoryPage {
  const anchor = query.cursor ? anchorOf(db, sessionId, query.cursor) : null
  if (query.cursor && !anchor) throw new HistoryCursorError()

  const before = query.direction === 'before'
  const order = before ? 'DESC' : 'ASC'
  const where = anchor
    ? `session_id = ? AND (display_order, item_order, rowid) ${before ? '<' : '>'} (?, ?, ?)`
    : 'session_id = ?'
  const params: SQLQueryBindings[] = anchor
    ? [sessionId, anchor.display_order, anchor.item_order, anchor.rowid, query.limit + 1]
    : [sessionId, query.limit + 1]

  const fetched = db
    .query<PageRow, SQLQueryBindings[]>(
      `SELECT ${selectCols(query.view)} FROM messages WHERE ${where}
       ORDER BY display_order ${order}, item_order ${order}, rowid ${order} LIMIT ?`,
    )
    .all(...params)

  const hasMore = fetched.length > query.limit
  const rows = hasMore ? fetched.slice(0, query.limit) : fetched
  const chronological = before ? rows.reverse() : rows
  const oldest = chronological[0]
  const newest = chronological.at(-1)
  return {
    messages: chronological.map((row) =>
      presentMessage(toMessageDTO(row), query.view, row.tool_input?.length ?? 0, row.has_body !== 0),
    ),
    page: {
      view: query.view,
      limit: query.limit,
      nextCursor: (before ? hasMore : Boolean(anchor)) && oldest ? oldest.id : null,
      prevCursor: (!before ? hasMore : Boolean(anchor)) && newest ? newest.id : null,
    },
  }
}

export function hasHistoryAnchor(db: Database, sessionId: string, cursor: string): boolean {
  return anchorOf(db, sessionId, cursor) !== null
}

/** Shapes a message to `notLoaded`, `summary`, or `full`. Live rows stay complete so deltas can append. */
export function presentMessage(
  message: MessageDTO,
  view: MessageBody,
  rawInputLen?: number,
  hasBodyHint?: boolean,
): MessageDTO {
  if (message.status === 'streaming' || message.status === 'pending') return message
  if (view === 'full') return { ...message, body: 'full' }
  if (view === 'notLoaded') {
    const hadBody = hasBodyHint ?? (message.content.length > 0 || message.toolInput !== null)
    return { ...message, content: '', toolInput: null, body: 'notLoaded', ...(hadBody ? { truncated: true } : {}) }
  }
  const limit = message.role === 'tool' ? SUMMARY_TOOL_LIMIT : SUMMARY_TEXT_LIMIT
  const cut = message.content.length > limit
  const input =
    rawInputLen !== undefined && rawInputLen <= SUMMARY_INPUT_LIMIT
      ? { value: message.toolInput, truncated: false }
      : clipToolInput(message.toolInput, rawInputLen !== undefined)
  return {
    ...message,
    content: cut ? sliceSafe(message.content, limit) : message.content,
    toolInput: input.value,
    body: 'summary',
    ...(cut || input.truncated ? { truncated: true } : {}),
  }
}

export function parseHistoryQuery(
  params: { limit?: string; cursor?: string; direction?: string; view?: string },
  mode: 'legacy' | 'page',
): { legacy: true } | { query: HistoryQuery } | { error: string } {
  const { limit: rawLimit, cursor: rawCursor, direction, view } = params
  if (
    mode === 'legacy' &&
    rawLimit === undefined &&
    rawCursor === undefined &&
    direction === undefined &&
    view === undefined
  ) {
    return { legacy: true }
  }
  let limit = RECENT_PAGE_LIMIT
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit)) return { error: 'limit must be a positive number.' }
    limit = Number(rawLimit)
    if (limit < 1 || limit > MAX_PAGE_LIMIT) return { error: `limit must be between 1 and ${MAX_PAGE_LIMIT}.` }
  }
  if (direction !== undefined && direction !== 'before' && direction !== 'after') {
    return { error: 'direction must be before or after.' }
  }
  if (view !== undefined && view !== 'notLoaded' && view !== 'summary' && view !== 'full') {
    return { error: 'view must be notLoaded, summary, or full.' }
  }
  const cursor = rawCursor?.trim() || null
  if (rawCursor !== undefined && !cursor) return { error: 'cursor must be a message id.' }
  return { query: { limit, cursor, direction: direction === 'after' ? 'after' : 'before', view: view ?? 'summary' } }
}

function anchorOf(db: Database, sessionId: string, id: string) {
  return db
    .query<{ rowid: number; display_order: number; item_order: number }, [string, string]>(
      'SELECT rowid, display_order, item_order FROM messages WHERE id = ? AND session_id = ?',
    )
    .get(id, sessionId)
}

function sliceSafe(text: string, limit: number): string {
  const code = text.charCodeAt(limit - 1)
  return code >= 0xd800 && code <= 0xdbff ? text.slice(0, limit - 1) : text.slice(0, limit)
}

function clipToolInput(input: ToolInput | null, knownLarge = false): { value: ToolInput | null; truncated: boolean } {
  if (!input) return { value: null, truncated: false }
  if (!knownLarge && JSON.stringify(input).length <= SUMMARY_INPUT_LIMIT) return { value: input, truncated: false }
  const value: ToolInput = {}
  let keys = 0
  for (const [key, item] of Object.entries(input)) {
    if (++keys > SUMMARY_INPUT_MAX_KEYS) break
    value[key] =
      typeof item === 'string'
        ? item.length > SUMMARY_INPUT_STRING
          ? `${sliceSafe(item, SUMMARY_INPUT_STRING - 1)}…`
          : item
        : typeof item === 'number' || typeof item === 'boolean' || item === null
          ? item
          : Array.isArray(item)
            ? `[${item.length}]`
            : '{…}'
  }
  return { value, truncated: true }
}
