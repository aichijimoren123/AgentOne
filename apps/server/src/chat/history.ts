import type { Database } from 'bun:sqlite'
import type { MessageBody, MessageDTO, ToolInput } from '../types.ts'
import { toMessageDTO, type MessageRow } from './session-store.ts'

/** Recent messages returned when a chat is opened or a stream connects. */
export const RECENT_PAGE_LIMIT = 40
export const MAX_PAGE_LIMIT = 200
/** Assistant and user text kept on a summary payload. */
export const SUMMARY_TEXT_LIMIT = 480
/** Tool output kept on a summary payload. Long output is the usual large field. */
export const SUMMARY_TOOL_LIMIT = 240
const SUMMARY_INPUT_LIMIT = 400
const SUMMARY_INPUT_STRING = 120

export type PageDirection = 'before' | 'after'

export type HistoryQuery = {
  limit: number
  cursor: string | null
  direction: PageDirection
  view: MessageBody
}

export type HistoryPageInfo = {
  view: MessageBody
  limit: number
  /** Pass as `cursor` with `direction=before` to load older messages. Null at the start of the transcript. */
  nextCursor: string | null
  /** Pass as `cursor` with `direction=after` to load newer messages. Null at the latest message. */
  prevCursor: string | null
}

export type HistoryPage = {
  messages: MessageDTO[]
  page: HistoryPageInfo
}

export class HistoryCursorError extends Error {
  constructor() {
    super('Unknown history cursor.')
    this.name = 'HistoryCursorError'
  }
}

type Anchor = { rowid: number; displayOrder: number; itemOrder: number; id: string }
type PageRow = MessageRow & { rowid: number }

const MESSAGE_COLUMNS = `rowid AS rowid, id, session_id, role, content, tool_name, tool_input, tool_status,
  attachments, status, created_at, display_order, item_order, source_id, source_entry_id, item_key, wake`

const OLDER_THAN = `(display_order < ? OR (display_order = ? AND item_order < ?) OR (display_order = ? AND item_order = ? AND rowid < ?))`
const NEWER_THAN = `(display_order > ? OR (display_order = ? AND item_order > ?) OR (display_order = ? AND item_order = ? AND rowid > ?))`

/**
 * One page of a transcript, oldest first.
 * With no cursor, `before` is the newest page and `after` is the oldest page.
 * `nextCursor` always walks toward older messages.
 */
export function listMessagePage(db: Database, sessionId: string, query: HistoryQuery): HistoryPage {
  const anchor = query.cursor ? anchorOf(db, sessionId, query.cursor) : null
  if (query.cursor && !anchor) throw new HistoryCursorError()

  const rows = selectRows(db, sessionId, query.limit, query.direction, anchor)
  const chronological = query.direction === 'before' ? rows.reverse() : rows
  const messages = chronological.map((row) => presentMessage(toMessageDTO(row), query.view))
  const oldest = chronological[0]
  const newest = chronological[chronological.length - 1]
  return {
    messages,
    page: {
      view: query.view,
      limit: query.limit,
      nextCursor: oldest && existsBeyond(db, sessionId, oldest, 'older') ? oldest.id : null,
      prevCursor: newest && existsBeyond(db, sessionId, newest, 'newer') ? newest.id : null,
    },
  }
}

/** A stored message at the requested depth. Live rows stay complete so token deltas can append. */
export function presentMessage(message: MessageDTO, view: MessageBody): MessageDTO {
  if (message.status === 'streaming' || message.status === 'pending') return message
  if (view === 'full') return { ...message, body: 'full' }
  if (view === 'notLoaded') {
    const hadBody = message.content.length > 0 || message.toolInput !== null
    return {
      ...message,
      content: '',
      toolInput: null,
      body: 'notLoaded',
      ...(hadBody ? { truncated: true } : {}),
    }
  }
  const limit = message.role === 'tool' ? SUMMARY_TOOL_LIMIT : SUMMARY_TEXT_LIMIT
  const contentTruncated = message.content.length > limit
  const input = clipToolInput(message.toolInput)
  return {
    ...message,
    content: contentTruncated ? message.content.slice(0, limit) : message.content,
    toolInput: input.value,
    body: 'summary',
    ...(contentTruncated || input.truncated ? { truncated: true } : {}),
  }
}

type QueryParams = {
  limit?: string
  cursor?: string
  direction?: string
  view?: string
}

/**
 * `legacy` is the unpaged full transcript (no limit, cursor, direction, or view).
 * `page` always returns a page, using the defaults for anything the request left out.
 */
export function parseHistoryQuery(
  params: QueryParams,
  mode: 'legacy' | 'page',
): { legacy: true } | { query: HistoryQuery } | { error: string } {
  const paging = params.limit !== undefined || params.cursor !== undefined || params.direction !== undefined
  const viewing = params.view !== undefined
  if (mode === 'legacy' && !paging && !viewing) return { legacy: true }

  let limit = RECENT_PAGE_LIMIT
  if (params.limit !== undefined) {
    if (!/^\d+$/.test(params.limit)) return { error: 'limit must be a positive number.' }
    limit = Number(params.limit)
    if (limit < 1 || limit > MAX_PAGE_LIMIT) {
      return { error: `limit must be between 1 and ${MAX_PAGE_LIMIT}.` }
    }
  }
  if (params.direction !== undefined && params.direction !== 'before' && params.direction !== 'after') {
    return { error: 'direction must be before or after.' }
  }
  if (params.view !== undefined && !isView(params.view)) {
    return { error: 'view must be notLoaded, summary, or full.' }
  }
  const cursor = params.cursor?.trim() || null
  if (params.cursor !== undefined && !cursor) return { error: 'cursor must be a message id.' }
  return {
    query: {
      limit,
      cursor,
      direction: params.direction === 'after' ? 'after' : 'before',
      view: isView(params.view) ? params.view : 'summary',
    },
  }
}

function isView(value: string | undefined): value is MessageBody {
  return value === 'notLoaded' || value === 'summary' || value === 'full'
}

function anchorOf(db: Database, sessionId: string, id: string): Anchor | null {
  const row = db
    .query<{ rowid: number; display_order: number; item_order: number }, [string, string]>(
      `SELECT rowid AS rowid, display_order, item_order FROM messages WHERE session_id = ? AND id = ?`,
    )
    .get(sessionId, id)
  if (!row) return null
  return { rowid: row.rowid, displayOrder: row.display_order, itemOrder: row.item_order, id }
}

function selectRows(
  db: Database,
  sessionId: string,
  limit: number,
  direction: PageDirection,
  anchor: Anchor | null,
): PageRow[] {
  if (!anchor) {
    const order = direction === 'before' ? 'DESC' : 'ASC'
    return db
      .query<PageRow, [string, number]>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE session_id = ?
         ORDER BY display_order ${order}, item_order ${order}, rowid ${order} LIMIT ?`,
      )
      .all(sessionId, limit)
  }
  const compare = direction === 'before' ? OLDER_THAN : NEWER_THAN
  const order = direction === 'before' ? 'DESC' : 'ASC'
  return db
    .query<PageRow, [string, number, number, number, number, number, number, number]>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE session_id = ? AND ${compare}
       ORDER BY display_order ${order}, item_order ${order}, rowid ${order} LIMIT ?`,
    )
    .all(sessionId, ...tuple(anchor.displayOrder, anchor.itemOrder, anchor.rowid), limit)
}

function existsBeyond(db: Database, sessionId: string, row: PageRow, side: 'older' | 'newer'): boolean {
  const compare = side === 'older' ? OLDER_THAN : NEWER_THAN
  const found = db
    .query<{ n: number }, [string, number, number, number, number, number, number]>(
      `SELECT 1 AS n FROM messages WHERE session_id = ? AND ${compare} LIMIT 1`,
    )
    .get(sessionId, ...tuple(row.display_order, row.item_order, row.rowid))
  return found !== null
}

function tuple(display: number, item: number, rowid: number): [number, number, number, number, number, number] {
  return [display, display, item, display, item, rowid]
}

function clipToolInput(input: ToolInput | null): { value: ToolInput | null; truncated: boolean } {
  if (!input) return { value: null, truncated: false }
  if (JSON.stringify(input).length <= SUMMARY_INPUT_LIMIT) return { value: input, truncated: false }
  const value: ToolInput = {}
  for (const [key, item] of Object.entries(input)) {
    if (typeof item === 'string') {
      value[key] = item.length > SUMMARY_INPUT_STRING ? `${item.slice(0, SUMMARY_INPUT_STRING - 1)}…` : item
    } else if (typeof item === 'number' || typeof item === 'boolean' || item === null) value[key] = item
    else value[key] = Array.isArray(item) ? `[${item.length}]` : '{…}'
  }
  return { value, truncated: true }
}
