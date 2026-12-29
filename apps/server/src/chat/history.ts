import type { Database, SQLQueryBindings } from 'bun:sqlite'
import type { MessageBody, MessageDTO, ToolInput } from '../types.ts'
import { toMessageDTO, type MessageRow } from './session-store.ts'

export const RECENT_PAGE_LIMIT = 40
export const MAX_PAGE_LIMIT = 200
export const SUMMARY_TEXT_LIMIT = 480
export const SUMMARY_TOOL_LIMIT = 240
/**
 * A reply with a rich block (docs/plan/intelligent-ui.md) is sent whole in a summary: cut in the middle, a table
 * or a card would show broken. The query and `presentMessage` must agree on this, so both look for the same text.
 */
const UI_FENCE = '```ui'
const SUMMARY_INPUT_LIMIT = 400
const SUMMARY_INPUT_STRING = 120
const SUMMARY_INPUT_MAX_KEYS = 16

export type PageDirection = 'before' | 'after'
export type HistoryQuery = {
  limit: number
  cursor: string | null
  direction: PageDirection
  view: MessageBody
  /** How tool rows are shaped. Defaults to `view`. */
  toolView?: MessageBody
}
export type HistoryPageInfo = { view: MessageBody; limit: number; nextCursor: string | null; prevCursor: string | null }
export type HistoryPage = { messages: MessageDTO[]; page: HistoryPageInfo }

export class HistoryCursorError extends Error {
  constructor() {
    super('Unknown history cursor.')
    this.name = 'HistoryCursorError'
  }
}

type PageRow = MessageRow & { has_body: number; input_len: number | null }

const BASE_COLS =
  'id, session_id, role, tool_name, tool_status, attachments, status, created_at, display_order, item_order, source_id, source_entry_id, item_key, wake'

/**
 * `octet_length` reads the record header and does not pull overflow pages into the query result.
 * Summary tool rows never SELECT `tool_input` whole: a small value is returned as stored, a large one
 * as the few short keys its line is titled with. `notLoaded` does not touch the column at all.
 */
function selectCols(view: MessageBody, toolView: MessageBody): string {
  const textDepth = sqlDepth(view)
  const toolDepth = sqlDepth(toolView)
  const content = `CASE
      WHEN status IN ('streaming','pending') THEN content
      WHEN role = 'tool' AND '${toolDepth}' = 'notLoaded' THEN ''
      WHEN role = 'tool' AND '${toolDepth}' = 'full' THEN content
      WHEN role != 'tool' AND '${textDepth}' = 'notLoaded' THEN ''
      WHEN role != 'tool' AND '${textDepth}' = 'full' THEN content
      WHEN role = 'tool' THEN substr(content, 1, ${SUMMARY_TOOL_LIMIT + 1})
      WHEN role = 'assistant' AND instr(content, '${UI_FENCE}') > 0 THEN content
      ELSE substr(content, 1, ${SUMMARY_TEXT_LIMIT + 1})
    END AS content`
  const toolInput = `CASE
      WHEN status IN ('streaming','pending') THEN tool_input
      WHEN role != 'tool' OR '${toolDepth}' = 'notLoaded' THEN NULL
      WHEN '${toolDepth}' = 'full' THEN tool_input
      WHEN octet_length(tool_input) <= ${SUMMARY_INPUT_LIMIT} THEN tool_input
      ELSE json_object(
        'path', json_extract(tool_input, '$.path'),
        'command', substr(json_extract(tool_input, '$.command'), 1, ${SUMMARY_INPUT_STRING}),
        'pattern', substr(json_extract(tool_input, '$.pattern'), 1, ${SUMMARY_INPUT_STRING}),
        'note', substr(json_extract(tool_input, '$.note'), 1, ${SUMMARY_INPUT_STRING}),
        'query', substr(json_extract(tool_input, '$.query'), 1, ${SUMMARY_INPUT_STRING}),
        'id', json_extract(tool_input, '$.id')
      )
    END AS tool_input`
  const sizes = `octet_length(tool_input) AS input_len, (octet_length(content) > 0 OR octet_length(tool_input) > 0) AS has_body`
  return `${BASE_COLS}, ${content}, ${toolInput}, ${sizes}`
}

function sqlDepth(view: MessageBody): MessageBody {
  return view === 'full' || view === 'notLoaded' ? view : 'summary'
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
      `SELECT ${selectCols(query.view, query.toolView ?? query.view)} FROM messages WHERE ${where}
       ORDER BY display_order ${order}, item_order ${order}, rowid ${order} LIMIT ?`,
    )
    .all(...params)

  const hasMore = fetched.length > query.limit
  const rows = hasMore ? fetched.slice(0, query.limit) : fetched
  const chronological = before ? rows.reverse() : rows
  const oldest = chronological[0]
  const newest = chronological.at(-1)
  const toolView = query.toolView ?? query.view
  return {
    messages: chronological.map((row) =>
      presentMessage(
        toMessageDTO(row),
        row.role === 'tool' ? toolView : query.view,
        row.input_len ?? 0,
        row.has_body !== 0,
      ),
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
  const whole = message.role === 'assistant' && message.content.includes(UI_FENCE)
  const cut = !whole && message.content.length > limit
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
  params: { limit?: string; cursor?: string; direction?: string; view?: string; toolView?: string },
  mode: 'legacy' | 'page',
): { legacy: true } | { query: HistoryQuery } | { error: string } {
  const { limit: rawLimit, cursor: rawCursor, direction, view, toolView } = params
  if (
    mode === 'legacy' &&
    rawLimit === undefined &&
    rawCursor === undefined &&
    direction === undefined &&
    view === undefined &&
    toolView === undefined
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
  if (toolView !== undefined && toolView !== 'notLoaded' && toolView !== 'summary' && toolView !== 'full') {
    return { error: 'toolView must be notLoaded, summary, or full.' }
  }
  const cursor = rawCursor?.trim() || null
  if (rawCursor !== undefined && !cursor) return { error: 'cursor must be a message id.' }
  const pageView = view ?? 'summary'
  return {
    query: {
      limit,
      cursor,
      direction: direction === 'after' ? 'after' : 'before',
      view: pageView,
      toolView: toolView ?? pageView,
    },
  }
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
    // The query asks a large input for each of its short keys, and gets null for those this tool does not have.
    if (knownLarge && item === null) continue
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
