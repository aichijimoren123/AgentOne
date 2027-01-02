import { presentMessage, type HistoryQuery } from '../../chat/history.ts'
import { createId } from '../../db/ids.ts'
import { HttpError } from '../../http/errors.ts'
import type { MessageDTO, SessionDTO } from '../../types.ts'
import type { Connection } from './app-server.ts'
import { rowsOf } from './items.ts'
import type { ThreadItem } from './protocol.ts'

type HistorySession = Pick<SessionDTO, 'id' | 'createdAt'>
type Entry = { turnId: string; item: ThreadItem; startedAtMs?: number | null; completedAtMs?: number | null }
type Position = {
  limit: number
  sessionId: string
  revision: string | null
  cursor: string | null
  skip: number
  offset: number
}
const expired = () => new HttpError(409, 'Codex history changed. Reopen this chat to refresh it.')

/** Both paged reads and expansion use the same stable identity, including the file within a patch. */
function messagesOf(session: HistorySession, { turnId, item, startedAtMs, completedAtMs }: Entry): MessageDTO[] {
  const rows =
    item.type === 'userMessage'
      ? [
          {
            role: 'user' as const,
            content: (item.content ?? [])
              .map(
                (part) =>
                  part.text ?? (part.type === 'image' || part.type === 'localImage' ? '[Image]' : '[Attachment]'),
              )
              .join('\n'),
          },
        ]
      : rowsOf(item)
  return rows.map((row, index) => ({
    id: Buffer.from(JSON.stringify([session.id, turnId, item.id, index])).toString('base64url'),
    sessionId: session.id,
    role: row.role,
    content: row.content,
    attachments: [],
    toolName: row.role === 'tool' ? row.toolName : null,
    toolInput: row.role === 'tool' ? row.toolInput : null,
    // A stored tool must never turn into an active approval or a live spinner.
    toolStatus:
      row.role === 'tool'
        ? row.toolStatus === 'running' || row.toolStatus === 'pending'
          ? null
          : row.toolStatus
        : null,
    status: 'complete',
    createdAt: startedAtMs ?? completedAtMs ?? session.createdAt,
  }))
}

export function createNativeHistory() {
  // Never keep transcript bodies. A handle only points to a page and, for large patches, a row within it.
  const positions = new Map<string, Position>()
  function remember(position: Position) {
    if (positions.size >= 2048) positions.delete(positions.keys().next().value!)
    const id = createId('page')
    positions.set(id, position)
    return id
  }
  async function history(connection: Connection, session: HistorySession, threadId: string, query: HistoryQuery) {
    if (query.direction !== 'before') throw new HttpError(400, 'Native history pages load backwards.')
    const saved = query.cursor ? positions.get(query.cursor) : undefined
    if (query.cursor && (saved?.sessionId !== session.id || saved.limit !== query.limit)) throw expired()
    const head = await connection.request<{ itemsRevision?: string | null }>('thread/turns/list', {
      threadId,
      itemsView: 'notLoaded',
      limit: 1,
    })
    const revision = head.itemsRevision ?? null
    if (saved && saved.revision !== revision) throw expired()
    let cursor = saved?.cursor ?? null
    let skip = saved?.skip ?? 0
    const offset = saved?.offset ?? 0
    const messages: MessageDTO[] = []
    // Read actual items, not turn summaries which omit tool calls. Reverse within a patch too.
    do {
      const page = await connection
        .request<{ data: Entry[]; nextCursor: string | null }>('thread/items/list', {
          threadId,
          sortDirection: 'desc',
          limit: query.limit,
          cursor,
          deferImages: true,
        })
        .catch((error: unknown) => {
          if (cursor && String(error).includes('invalid cursor')) throw expired()
          throw error
        })
      const rows = page.data.flatMap((entry) => messagesOf(session, entry).reverse())
      const take = rows.slice(skip, skip + query.limit)
      messages.push(...take)
      if (skip + take.length < rows.length) {
        skip += take.length
        break
      }
      skip = 0
      if (cursor && cursor === page.nextCursor) throw expired()
      cursor = page.nextCursor
    } while (cursor && !messages.length)
    const nextCursor =
      cursor || skip
        ? remember({
            limit: query.limit,
            sessionId: session.id,
            revision,
            cursor,
            skip,
            offset: offset + messages.length,
          })
        : null
    const projected = messages.map((message, i) =>
      presentMessage(
        { ...message, order: { group: -(offset + i), position: 0 } },
        message.role === 'tool' ? (query.toolView ?? query.view) : query.view,
      ),
    )
    return {
      messages: projected.reverse(),
      page: { view: query.view, limit: query.limit, nextCursor, prevCursor: null },
    }
  }
  return history
}

export async function readNativeMessage(connection: Connection, session: HistorySession, threadId: string, id: string) {
  const missing = new HttpError(404, 'Message not found.')
  let key: unknown
  try {
    key = JSON.parse(Buffer.from(id, 'base64url').toString())
  } catch {
    throw missing
  }
  if (!Array.isArray(key) || key[0] !== session.id || typeof key[1] !== 'string' || typeof key[2] !== 'string')
    throw missing
  const { data } = await connection.request<{ data: Entry[] }>('thread/items/read', {
    threadId,
    turnId: key[1],
    itemIds: [key[2]],
    deferImages: true,
  })
  const message = data.flatMap((entry) => messagesOf(session, entry)).find((row) => row.id === id)
  if (!message) throw missing
  return presentMessage(message, 'full')
}
