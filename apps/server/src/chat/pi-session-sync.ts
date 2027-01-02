import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { SessionManager, type FileEntry, type SessionEntry, type SessionHeader } from '@earendil-works/pi-coding-agent'
import type { Database } from 'bun:sqlite'
import type { AttachmentStore } from './attachments.ts'
import { splitPluginContext } from '../agent-plugins/context-block.ts'
import { SESSION_CONTEXT_CUSTOM_TYPE, STOP_CONTINUATION_CUSTOM_TYPE } from '../agent-plugins/extension.ts'
import { splitFooter } from './attachment-footer.ts'
import { recordTurnRollup, turnRollupMissing } from '../changes/turn-rollup.ts'
import { createProject, listProjects } from '../projects/project-store.ts'
import {
  clipPreview,
  createSessionWithFile,
  findSessionByWorktreePath,
  getSessionWorktree,
  setSessionWorktree,
  getPiSyncState,
  getSession,
  insertMessage,
  listPiIndexedSessions,
  listSessions,
  listToolRowIdsByCallKeys,
  nextDisplayOrder,
  setPiIndexState,
  setPiSyncState,
  toMessageDTO,
  type InsertMessageInput,
  type MessageRow,
} from './session-store.ts'
import type { Hub } from '../events/hub.ts'
import { messageToolNames } from '../runtimes/pi/message-tools.ts'
import { sourceSnapshot } from './message-projection.ts'
import { insertFinalAssistantSource } from './projection-store.ts'
import type { AttachmentDTO, SessionDTO, WakeTag } from '../types.ts'

export const MAX_TOOL_OUTPUT = 32_000
const WAKE_CUSTOM_TYPE = 'agent-desk.wake'
const HEAD_BYTES = 64 * 1024
const TAIL_BYTES = 32 * 1024
const RE_TEXT_FALLBACK = /"text"\s*:\s*"((?:\\.|[^"\\])*)"/

export type SyncDeps = {
  db: Database
  agentDir: string
  attachments: AttachmentStore
  hub?: Hub
  isBusy?: (sessionId: string) => boolean
  expandHome: (path: string) => string
  /**
   * Where chats' worktrees live. A pi CLI chat started in one belongs to that chat's project and shares
   * its worktree; it never becomes a project of its own (docs/plan/lody-m2.md §3.4).
   */
  worktreesDir?: string
}

export const piProjectSessionDir = (cwd: string, agentDir: string) =>
  join(
    resolve(agentDir),
    'sessions',
    `--${resolve(cwd)
      .replace(/^[/\\]/, '')
      .replace(/[/\\:]/g, '-')}--`,
  )

export function ensurePiProjectSessionDir(cwd: string, agentDir: string): string {
  const dir = piProjectSessionDir(cwd, agentDir)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function flattenToolResult(result: unknown): string {
  const content = (result as { content?: unknown } | null)?.content
  const text = Array.isArray(content)
    ? content
        .map((p) => {
          if (!p || typeof p !== 'object') return ''
          if ('text' in p && typeof p.text === 'string') return p.text
          return (p as { type?: unknown }).type === 'image' ? '[image]' : ''
        })
        .filter(Boolean)
        .join('\n')
    : typeof content === 'string'
      ? content
      : ''
  return clipToolOutput(text)
}

export const shortenTitle = (text: string) => {
  const t = text.trim().replace(/\s+/g, ' ')
  return !t ? 'New chat' : t.length <= 48 ? t : `${t.slice(0, 47)}…`
}

export const formatTokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n)

/** Scans `<agentDir>/sessions/` and updates SQLite metadata only for files whose `(size, mtime)` changed. */
export function indexPiSessions(deps: SyncDeps, options?: { syncBodies?: boolean }): void {
  const syncBodies = options?.syncBodies !== false
  const { db, agentDir, expandHome } = deps
  const root = join(resolve(agentDir), 'sessions')
  if (!existsSync(root)) return

  let subdirs: string[]
  try {
    subdirs = readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() || e.isSymbolicLink())
      .map((e) => join(root, e.name))
  } catch {
    return
  }

  const byFile = new Map(listPiIndexedSessions(db).map((s) => [s.pi_session_file, s]))
  const projectByCwd = new Map(listProjects(db).map((p) => [resolve(expandHome(p.workspacePath)), p.id]))
  const ops: (() => void)[] = []
  const created: SessionDTO[] = []
  let projectsCreated = false

  for (const dir of subdirs) {
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue
      const file = join(dir, name)
      let stats: ReturnType<typeof statSync>
      try {
        stats = statSync(file)
      } catch {
        continue
      }
      if (stats.size === 0) continue

      const mtime = Math.trunc(stats.mtimeMs)
      const existing = byFile.get(file)
      if (existing) {
        if (deps.isBusy?.(existing.id) || (existing.pi_sync_offset === stats.size && existing.pi_sync_mtime === mtime))
          continue
        if (!syncBodies) {
          if (existing.pi_index_size === stats.size && existing.pi_index_mtime === mtime) continue
          const peek = peekPiFile(file, stats.size, false)
          const title =
            peek.namedTitle && peek.namedTitle !== existing.title
              ? peek.namedTitle
              : existing.title === 'New chat' && peek.title && peek.title !== existing.title
                ? peek.title
                : undefined
          ops.push(() =>
            setPiIndexState(db, existing.id, {
              size: stats.size,
              mtime,
              ...(title ? { title } : {}),
              ...(mtime > existing.updated_at ? { updatedAt: mtime } : {}),
              ...(peek.preview ? { preview: peek.preview } : {}),
            }),
          )
          continue
        }
        syncSessionFromPiFile(deps, existing.id)
        continue
      }

      const peek = peekPiFile(file, stats.size, true)
      if (!peek.header?.cwd || typeof peek.header.cwd !== 'string') continue
      const cwd = resolve(peek.header.cwd)
      // Started inside a chat's worktree: it joins that chat's project and shares the worktree. One in a
      // worktree no chat knows (its chat was deleted) is left alone rather than becoming a project.
      const shared = worktreeChatAt(deps, cwd)
      if (shared) {
        ops.push(() => {
          const session = createSessionWithFile(db, {
            projectId: shared.projectId,
            title: peek.title ?? 'New chat',
            piSessionFile: file,
            createdAt: parseIso(peek.header!.timestamp, mtime),
            updatedAt: mtime,
            preview: peek.preview,
            indexSize: syncBodies ? 0 : stats.size,
            indexMtime: syncBodies ? 0 : mtime,
          })
          created.push(setSessionWorktree(db, session.id, getSessionWorktree(db, shared.id)) ?? session)
        })
        continue
      }
      if (insideWorktrees(deps, cwd)) continue
      if (!projectByCwd.has(cwd)) {
        try {
          if (!statSync(cwd).isDirectory()) continue
        } catch {
          continue
        }
      }
      ops.push(() => {
        let projectId = projectByCwd.get(cwd)
        if (!projectId) {
          projectId = createProject(db, cwd.split(/[/\\]/).filter(Boolean).at(-1) || 'Workspace', cwd).id
          projectByCwd.set(cwd, projectId)
          projectsCreated = true
        }
        created.push(
          createSessionWithFile(db, {
            projectId,
            title: peek.title ?? 'New chat',
            piSessionFile: file,
            createdAt: parseIso(peek.header!.timestamp, mtime),
            updatedAt: mtime,
            preview: peek.preview,
            indexSize: syncBodies ? 0 : stats.size,
            indexMtime: syncBodies ? 0 : mtime,
          }),
        )
      })
    }
  }

  if (ops.length > 0) db.transaction(() => ops.forEach((fn) => fn()))()
  for (const s of created) {
    if (syncBodies) syncSessionFromPiFile(deps, s.id)
    deps.hub?.publish(s.id, { type: 'session', session: syncBodies ? (getSession(db, s.id) ?? s) : s })
  }
  if (projectsCreated) deps.hub?.broadcast({ type: 'projects' })
}

/** A path as the file system has it, links resolved; the path itself when it does not exist. */
function realPath(path: string) {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** The chat whose worktree is `cwd`, compared as given and with links resolved. */
function worktreeChatAt(deps: SyncDeps, cwd: string) {
  return findSessionByWorktreePath(deps.db, cwd) ?? findSessionByWorktreePath(deps.db, realPath(cwd))
}

function insideWorktrees(deps: SyncDeps, cwd: string) {
  if (!deps.worktreesDir) return false
  const roots = [resolve(deps.worktreesDir), realPath(deps.worktreesDir)]
  const paths = [cwd, realPath(cwd)]
  return roots.some((root) => paths.some((path) => path === root || path.startsWith(`${root}${sep}`)))
}

export function discoverPiSessions(deps: SyncDeps, options?: { syncBodies?: boolean }): SessionDTO[] {
  indexPiSessions(deps, options)
  return listSessions(deps.db)
}

let piSyncCalls = 0
const recentPiSyncAt = new Map<string, number>()
/** Long enough for one open (REST page, then the live stream) to share a single sync. */
const PI_SYNC_REUSE_MS = 3_000

export function takePiSyncCalls() {
  const count = piSyncCalls
  piSyncCalls = 0
  return count
}

/** True when this session was synced moments ago, so a second open request can skip the work. */
export function piSyncedRecently(sessionId: string, now = Date.now()) {
  const at = recentPiSyncAt.get(sessionId)
  return at !== undefined && now - at < PI_SYNC_REUSE_MS
}

/** Catches SQLite `messages` up with a session's `.jsonl` file (O(1) stat / incremental tail / O(N) atomic rebuild). */
export function syncSessionFromPiFile(deps: SyncDeps, sessionId: string): boolean {
  piSyncCalls += 1
  if (deps.isBusy?.(sessionId)) return false
  const session = getSession(deps.db, sessionId)
  if (!session || session.runtime !== 'pi') return false
  let changed = false
  try {
    changed = syncPiFile(deps, session)
  } finally {
    recentPiSyncAt.set(sessionId, Date.now())
    try {
      if (changed || turnRollupMissing(deps.db, sessionId)) {
        recordTurnRollup(deps.db, sessionId, session.workspacePath)
      }
    } catch (error) {
      console.error('could not record turn files', error)
    }
  }
  return changed
}

function syncPiFile(deps: SyncDeps, session: SessionDTO): boolean {
  const { db } = deps
  const sessionId = session.id
  const sync = getPiSyncState(db, sessionId)
  const file = sync?.file
  if (!sync || !file || !existsSync(file)) return false

  let stats: ReturnType<typeof statSync>
  try {
    stats = statSync(file)
  } catch {
    return false
  }
  const size = stats.size
  const mtime = Math.trunc(stats.mtimeMs)
  if (sync.offset === size && sync.mtime === mtime) return false

  if (sync.offset > 0 && size > sync.offset) {
    const raw = readSlice(file, sync.offset, size - sync.offset)
    const lastNl = raw.lastIndexOf(0x0a)
    if (lastNl === -1) return false
    const entries = parseJsonl(raw.subarray(0, lastNl + 1).toString('utf8'))
    if (entries && canAppendIncrementally(entries, sync.leafId)) {
      const nextOffset = sync.offset + lastNl + 1
      projectAtomic(deps, sessionId, session, entries, false, undefined, {
        offset: nextOffset,
        mtime: nextOffset === size ? mtime : sync.mtime,
        leafId: entries.at(-1)?.id ?? sync.leafId,
      })
      return entries.length > 0
    }
  }

  let manager: SessionManager
  try {
    manager = SessionManager.open(file)
  } catch {
    return false
  }
  const branch = manager.getBranch()
  const leafId = manager.getLeafId()
  const sessionName = manager.getSessionName()

  if (sync.offset === 0 && isProjectionComplete(db, sessionId, branch)) {
    db.transaction(() => {
      const title =
        sessionName && sessionName !== session.title
          ? sessionName
          : session.title === 'New chat'
            ? firstUserTitle(branch)
            : undefined
      setPiSyncState(db, sessionId, { offset: size, mtime, leafId })
      if (title) db.query('UPDATE sessions SET title = ? WHERE id = ?').run(title, sessionId)
    })()
    return false
  }

  projectAtomic(deps, sessionId, session, branch, true, sessionName, { offset: size, mtime, leafId })
  return true
}

/** Single-fd head + bounded tail scan for header, title, and sidebar preview. */
function peekPiFile(
  filePath: string,
  size: number,
  needHeader: boolean,
): { header: SessionHeader | null; title: string | null; namedTitle: string | null; preview: string | null } {
  let header: SessionHeader | null = null
  let title: string | null = null
  let namedTitle: string | null = null
  let preview: string | null = null
  let fd: number
  try {
    fd = openSync(filePath, 'r')
  } catch {
    return { header, title, namedTitle, preview }
  }
  try {
    const scanLine = (line: string, isHead: boolean) => {
      if (!line.trim() || line.includes('"role":"toolResult"') || line.includes('"role": "toolResult"')) return
      if (line.length > HEAD_BYTES) {
        const m = RE_TEXT_FALLBACK.exec(line.slice(0, 8192))?.[1]
        if (!m) return
        try {
          const text = splitFooter(String(JSON.parse(`"${m}"`)))
            .text.trim()
            .replace(/\s+/g, ' ')
          if (isHead && !title && text && /"role"\s*:\s*"user"/.test(line.slice(0, 512))) title = shortenTitle(text)
          if (text) preview = clipPreview(text)
        } catch {}
        return
      }
      let p: FileEntry
      try {
        p = JSON.parse(line) as FileEntry
      } catch {
        return
      }
      if (p.type === 'session' && needHeader && !header && typeof p.id === 'string') header = p
      else if (p.type === 'session_info' && p.name?.trim()) namedTitle = shortenTitle(p.name)
      else if (p.type === 'message' && (p.message.role === 'user' || p.message.role === 'assistant')) {
        const raw = extractText(p.message.content)
        const text = (p.message.role === 'user' ? splitFooter(raw).text : raw).trim().replace(/\s+/g, ' ')
        if (isHead && !title && p.message.role === 'user' && text) title = shortenTitle(text)
        preview = clipPreview(text) ?? preview
      }
    }

    const headLines = readFd(fd, 0, Math.min(size, HEAD_BYTES)).toString('utf8').split('\n')
    if (size > HEAD_BYTES) headLines.pop()
    for (const line of headLines) scanLine(line, true)

    if (size > HEAD_BYTES && (!needHeader || header)) {
      const headPreview = preview
      preview = null
      let end = size
      let start = Math.max(0, end - TAIL_BYTES)
      for (let pass = 0; pass < 2; pass++) {
        const from = start > 0 ? start - 1 : 0
        const lines = readFd(fd, from, end - from)
          .toString('utf8')
          .split('\n')
        if (from > 0) lines.shift()
        for (const line of lines) scanLine(line, false)
        if (preview || start === 0) break
        end = start
        start = Math.max(0, end - 96 * 1024)
      }
      preview ??= headPreview
    }
    return { header, title: namedTitle ?? title, namedTitle, preview }
  } catch {
    return { header, title, namedTitle, preview }
  } finally {
    closeSync(fd)
  }
}

function isProjectionComplete(db: Database, sessionId: string, branch: SessionEntry[]): boolean {
  const rows = db
    .query<{ role: string; content: string; source_entry_id: string | null }, [string]>(
      `SELECT role, CASE WHEN role = 'user' THEN content ELSE '' END AS content, source_entry_id
       FROM messages WHERE session_id = ? ORDER BY display_order ASC, item_order ASC, rowid ASC`,
    )
    .all(sessionId)
  if (rows.length === 0) return branch.every((e) => !isVisibleEntry(e))
  const bound = new Set(rows.map((r) => r.source_entry_id).filter(Boolean))
  const dbUsers = rows.filter((r) => r.role === 'user').map((r) => r.content.trim())
  let ui = 0
  for (const e of branch) {
    if (e.type !== 'message') continue
    if (e.message.role === 'assistant' && !bound.has(e.id)) return false
    if (e.message.role === 'user' && userText(e.message.content).text.trim() !== dbUsers[ui++]) return false
  }
  return ui === dbUsers.length
}

function projectAtomic(
  deps: SyncDeps,
  sessionId: string,
  session: SessionDTO,
  entries: SessionEntry[],
  rebuild: boolean,
  sessionName: string | undefined,
  syncState: { offset: number; mtime: number; leafId: string | null },
) {
  const { db } = deps
  const prevUsers: { content: string; attachments: AttachmentDTO[] }[] = []
  const prevWake = new Map<string, WakeTag>()
  const prevDenied = new Set<string>()
  let toolRows = new Map<string, string>()

  if (rebuild) {
    const kept = db
      .query<MessageRow, [string]>(
        `SELECT * FROM messages WHERE session_id = ?
         AND (role = 'user' OR wake IS NOT NULL OR (role = 'tool' AND tool_status = 'denied'))
         ORDER BY display_order ASC, item_order ASC, rowid ASC`,
      )
      .all(sessionId)
      .map(toMessageDTO)
    for (const m of kept) {
      if (m.role === 'user') prevUsers.push({ content: m.content, attachments: m.attachments })
      if (m.wake && m.projection?.sourceEntryId) prevWake.set(m.projection.sourceEntryId, m.wake)
      if (m.role === 'tool' && m.toolStatus === 'denied' && m.projection?.key.startsWith('call:')) {
        prevDenied.add(m.projection.key.slice(5))
      }
    }
  } else {
    const ids = entries.flatMap((e) =>
      e.type === 'message' && e.message.role === 'toolResult' ? [e.message.toolCallId] : [],
    )
    if (ids.length > 0) toolRows = listToolRowIdsByCallKeys(db, sessionId, ids)
  }

  let prevUserIdx = 0
  let activeWake: WakeTag | null = null
  let latestTitle: string | null = sessionName ?? null
  let firstTitle: string | null = null
  let latestAt = 0
  let latestPreview: string | null = null

  db.transaction(() => {
    let order = rebuild ? 0 : nextDisplayOrder(db, sessionId) - 1
    if (rebuild) {
      db.query('DELETE FROM messages WHERE session_id = ?').run(sessionId)
      db.query('DELETE FROM display_sources WHERE session_id = ?').run(sessionId)
    }
    const append = (fields: Omit<InsertMessageInput, 'sessionId' | 'status' | 'order' | 'skipPreview'>) =>
      insertMessage(db, {
        ...fields,
        sessionId,
        status: 'complete',
        order: { group: ++order, position: 0 },
        skipPreview: true,
      })

    for (const entry of entries) {
      if (entry.type === 'session_info') {
        latestTitle = entry.name?.trim() || null
      } else if (entry.type === 'custom_message' && entry.customType === WAKE_CUSTOM_TYPE) {
        const batchId = (entry.details as { batchId?: unknown } | undefined)?.batchId
        if (typeof batchId === 'string')
          activeWake = { batchId, source: 'manual', summary: 'Background update', count: 1 }
      } else if (entry.type === 'custom_message' && entry.customType === SESSION_CONTEXT_CUSTOM_TYPE) {
        // Hidden session-start plugin context; never projected as a chat row.
      } else if (entry.type === 'custom_message' && entry.customType === STOP_CONTINUATION_CUSTOM_TYPE) {
        const createdAt = parseIso(entry.timestamp)
        latestAt = Math.max(latestAt, createdAt)
        const text = extractText(entry.content).trim()
        if (text) append({ role: 'assistant', content: `_Plugin continuation · ${text}_`, createdAt })
      } else if (entry.type === 'compaction' || entry.type === 'branch_summary') {
        const createdAt = parseIso(entry.timestamp)
        latestAt = Math.max(latestAt, createdAt)
        const content =
          entry.type === 'compaction'
            ? `_Context compacted · ${formatTokens(entry.tokensBefore)} tokens summarized._`
            : `_Branched · ${entry.summary.trim()}_`
        append({ role: 'assistant', content, createdAt })
        latestPreview = content
      } else if (entry.type === 'message') {
        const msg = entry.message
        if (msg.role === 'user') {
          activeWake = null
          const createdAt = typeof msg.timestamp === 'number' ? msg.timestamp : parseIso(entry.timestamp)
          latestAt = Math.max(latestAt, createdAt)
          const { text, files } = userText(msg.content)
          const prev = rebuild ? prevUsers[prevUserIdx] : undefined
          const reused =
            prev && prev.content === text
              ? (prevUserIdx++, prev.attachments.length ? prev.attachments : undefined)
              : undefined
          const attachments = reused ?? [...extractPiImages(deps.attachments, entry.id, msg.content), ...files]
          if (!firstTitle) firstTitle = shortenTitle(text || (attachments.length ? 'Image' : ''))
          append({ role: 'user', content: text, attachments, createdAt })
          if (text.trim()) latestPreview = text
        } else if (msg.role === 'assistant') {
          const a = msg as AssistantMessage
          const createdAt = typeof a.timestamp === 'number' ? a.timestamp : Date.now()
          latestAt = Math.max(latestAt, createdAt)
          const completed = new Set(a.content.filter((b) => b.type === 'toolCall').map((b) => b.id))
          const wake = rebuild ? (prevWake.get(entry.id) ?? activeWake) : activeWake
          const rows = insertFinalAssistantSource(
            db,
            sessionId,
            ++order,
            entry.id,
            sourceSnapshot(a, completed, messageToolNames, true),
            wake,
            createdAt,
          )
          for (const row of rows) {
            if (row.role === 'tool' && row.projection?.key.startsWith('call:'))
              toolRows.set(row.projection.key.slice(5), row.id)
            else if (row.role === 'assistant' && row.content.trim()) latestPreview = row.content
          }
        } else if (msg.role === 'toolResult') {
          const rowId = toolRows.get(msg.toolCallId)
          if (rowId) {
            const denied = prevDenied.has(msg.toolCallId)
            db.query('UPDATE messages SET tool_status = ?, status = ?, content = ? WHERE id = ?').run(
              denied ? 'denied' : msg.isError ? 'error' : 'done',
              'complete',
              denied ? '' : flattenToolResult(msg),
              rowId,
            )
          }
        } else if (msg.role === 'bashExecution') {
          const createdAt = typeof msg.timestamp === 'number' ? msg.timestamp : parseIso(entry.timestamp)
          latestAt = Math.max(latestAt, createdAt)
          append({
            role: 'tool',
            toolName: 'bash',
            toolInput: { command: msg.command },
            toolStatus: msg.cancelled ? 'denied' : msg.exitCode && msg.exitCode !== 0 ? 'error' : 'done',
            content: clipToolOutput(msg.output),
            createdAt,
          })
        }
      }
    }

    const title =
      latestTitle && latestTitle !== session.title
        ? latestTitle
        : session.title === 'New chat' && firstTitle
          ? firstTitle
          : null
    if (title) db.query('UPDATE sessions SET title = ? WHERE id = ?').run(title, sessionId)
    if (latestAt > session.updatedAt)
      db.query('UPDATE sessions SET updated_at = ? WHERE id = ?').run(latestAt, sessionId)
    if (rebuild || latestPreview !== null)
      db.query('UPDATE sessions SET preview = ? WHERE id = ?').run(clipPreview(latestPreview), sessionId)
    setPiSyncState(db, sessionId, syncState)
  })()
}

const isVisibleEntry = (e: SessionEntry) =>
  e.type === 'compaction' ||
  e.type === 'branch_summary' ||
  e.type === 'session_info' ||
  (e.type === 'custom_message' && e.customType === WAKE_CUSTOM_TYPE) ||
  (e.type === 'message' && ['user', 'assistant', 'toolResult', 'bashExecution'].includes(e.message.role))

function canAppendIncrementally(entries: SessionEntry[], leafId: string | null): boolean {
  let parent = leafId
  for (const e of entries) {
    if (e.type === 'branch_summary' || e.type === 'context_edit' || e.parentId !== parent) return false
    parent = e.id
  }
  return true
}

function firstUserTitle(branch: SessionEntry[]): string | undefined {
  const u = branch.find(
    (e): e is Extract<SessionEntry, { type: 'message' }> => e.type === 'message' && e.message.role === 'user',
  )
  const text = u && u.message.role === 'user' ? userText(u.message.content).text : ''
  return text ? shortenTitle(text) : undefined
}

/**
 * What a user message shows: pi keeps the text with the files' footer (docs/plan/file-attachments.md §4), Desk
 * shows the text and draws the files as cards. Files come back from the footer for chats Desk did not send. The
 * original of an image in the message is left out: the image itself is read from the message.
 */
function userText(content: unknown): { text: string; files: AttachmentDTO[] } {
  const withoutPlugin = splitPluginContext(extractText(content)).text
  const split = splitFooter(withoutPlugin)
  return {
    text: split.text,
    files: split.files
      .filter((file) => !file.shown)
      .map((file) => ({
        id: file.id,
        mimeType: file.mimeType,
        name: file.name,
        size: file.size,
        path: file.path,
      })),
  }
}

function extractText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const p of content) {
    if (
      p &&
      typeof p === 'object' &&
      'type' in p &&
      p.type === 'text' &&
      typeof (p as { text?: unknown }).text === 'string'
    ) {
      out = out ? `${out}\n${(p as { text: string }).text}` : (p as { text: string }).text
    }
  }
  return out
}

function extractPiImages(attachments: AttachmentStore, entryId: string, content: unknown): AttachmentDTO[] {
  if (!Array.isArray(content)) return []
  const out: AttachmentDTO[] = []
  content.forEach((part, index) => {
    const p = part as { type?: unknown; mimeType?: unknown; data?: unknown } | null
    if (p?.type !== 'image' || typeof p.mimeType !== 'string' || typeof p.data !== 'string') return
    const id = `att_pi_${createHash('sha256')
      .update(`${entryId}:${index}:${p.data.slice(0, 256)}`)
      .digest('base64url')
      .slice(0, 14)}`
    const saved = attachments.saveDeterministic(id, p.mimeType, p.data)
    if (saved) out.push(saved)
  })
  return out
}

function parseJsonl(chunk: string): SessionEntry[] | null {
  const entries: SessionEntry[] = []
  for (const raw of chunk.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    try {
      const parsed = JSON.parse(line) as FileEntry
      if (parsed.type === 'session') return null
      entries.push(parsed)
    } catch {
      return null
    }
  }
  return entries
}

function readSlice(filePath: string, offset: number, length: number): Buffer {
  const fd = openSync(filePath, 'r')
  try {
    return readFd(fd, offset, length)
  } finally {
    closeSync(fd)
  }
}

function readFd(fd: number, offset: number, length: number): Buffer {
  const buf = Buffer.allocUnsafe(length)
  let total = 0
  while (total < length) {
    const n = readSync(fd, buf, total, length - total, offset + total)
    if (n === 0) break
    total += n
  }
  return total === length ? buf : buf.subarray(0, total)
}

const clipToolOutput = (t: string) =>
  t.length <= MAX_TOOL_OUTPUT
    ? t
    : `${t.slice(0, MAX_TOOL_OUTPUT)}\n… (${t.length - MAX_TOOL_OUTPUT} more characters not shown)`
const parseIso = (iso: string, fallback = Date.now()) => {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : fallback
}
