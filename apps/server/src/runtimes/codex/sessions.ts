import { sha256 } from '../../db/ids.ts'
import { HttpError } from '../../http/errors.ts'
import type { NativeSessions, NativeThread } from '../runtime.ts'
import type { AppServer, Connection } from './app-server.ts'
import { createNativeHistory, readNativeMessage } from './history.ts'

type Thread = {
  id: string
  cwd: string
  name?: string | null
  preview: string
  createdAt: number
  updatedAt: number
  source: unknown
  parentThreadId?: string | null
  attachedToThreadId?: string | null
  ephemeral: boolean
}

async function identity(connection: Connection) {
  const { account, userId, workspaceRouting } = await connection.request<{
    account: { type: string } | null
    userId?: string
    workspaceRouting?: { chatgptAccountId: string } | null
  }>('account/read', {})
  if (account?.type !== 'chatgpt' || !userId || !workspaceRouting?.chatgptAccountId)
    throw new HttpError(409, 'Codex history requires a verified account and workspace.')
  return sha256(JSON.stringify([userId, workspaceRouting.chatgptAccountId]))
}

export function createNativeSessions(server: AppServer): NativeSessions {
  const readPage = createNativeHistory()
  async function scoped<T>(scope: string, fn: (connection: Connection) => Promise<T>) {
    const connection = await server.connect()
    const check = async () => {
      if ((await identity(connection)) !== scope)
        throw new HttpError(409, 'Codex account changed. Refresh the workspace.')
    }
    await check()
    const result = await fn(connection)
    await check()
    return result
  }
  return {
    async list(paths, cursor, ref) {
      const connection = await server.connect()
      const scope = await identity(connection)
      const { data, nextCursor } = await connection.request<{ data: Thread[]; nextCursor: string | null }>(
        'thread/list',
        {
          cwd: paths,
          cursor,
          limit: 100,
          currentAccountOnly: true,
          archived: false,
          useStateDbOnly: true,
          sortKey: 'updated_at',
          modelProviders: [],
          sourceKinds: ['cli', 'vscode', 'appServer'],
          ...(ref ? { includedThreadIds: [ref] } : {}),
        },
      )
      if ((await identity(connection)) !== scope)
        throw new HttpError(409, 'Codex account changed. Refresh the workspace.')
      const threads: NativeThread[] = []
      for (const t of data) {
        if (
          !t.id ||
          !paths.includes(t.cwd) ||
          (ref && t.id !== ref) ||
          t.parentThreadId ||
          t.attachedToThreadId ||
          t.ephemeral
        )
          continue
        if (t.source !== 'cli' && t.source !== 'vscode' && t.source !== 'appServer') continue
        if (!Number.isFinite(t.createdAt) || !Number.isFinite(t.updatedAt)) continue
        threads.push({
          ref: t.id,
          cwd: t.cwd,
          title: (t.name?.trim() || t.preview?.trim() || 'Codex chat').replace(/\s+/g, ' ').slice(0, 160),
          createdAt: t.createdAt * 1000,
          updatedAt: t.updatedAt * 1000,
        })
      }
      return { scope, threads, nextCursor }
    },
    history: (session, ref, scope, query) => scoped(scope, (connection) => readPage(connection, session, ref, query)),
    message: (session, ref, scope, id) =>
      scoped(scope, (connection) => readNativeMessage(connection, session, ref, id)),
  }
}
