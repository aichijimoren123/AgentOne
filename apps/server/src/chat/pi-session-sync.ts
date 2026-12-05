import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { SessionManager, type FileEntry, type SessionEntry, type SessionHeader } from '@earendil-works/pi-coding-agent'
import type { Database } from 'bun:sqlite'
import type { AttachmentStore } from './attachments.ts'
import { createProject, listProjects } from '../projects/project-store.ts'
import {
  createSessionWithFile,
  getPiSyncState,
  getSession,
  getSessionByPiFile,
  insertMessage,
  listMessages,
  listSessions,
  nextDisplayOrder,
  renameSession,
  setPiSyncState,
  touchSessionUpdatedAt,
  updateToolMessage,
} from './session-store.ts'
import type { Hub } from '../events/hub.ts'
import { messageToolNames } from '../agent/message-tools.ts'
import { sourceSnapshot } from './message-projection.ts'
import { createDisplaySource, recordDisplaySource } from './projection-store.ts'
import type { AttachmentDTO, SessionDTO, WakeTag } from '../types.ts'

/** Keep huge tool output (a `cat` of a lockfile) out of SQLite and the SSE stream. */
export const MAX_TOOL_OUTPUT = 32_000
const WAKE_CUSTOM_TYPE = 'agent-desk.wake'
const HEADER_SCAN_BYTES = 64 * 1024

/**
 * Matches Pi's `getDefaultSessionDirPath(cwd, agentDir)`:
 * `<agentDir>/sessions/--<resolved-cwd-without-leading-sep-and-dashes>--`
 */
export function piProjectSessionDir(cwd: string, agentDir: string): string {
  const resolvedCwd = resolve(cwd)
  const resolvedAgentDir = resolve(agentDir)
  const safePath = `--${resolvedCwd.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`
  return join(resolvedAgentDir, 'sessions', safePath)
}

export function ensurePiProjectSessionDir(cwd: string, agentDir: string): string {
  const dir = piProjectSessionDir(cwd, agentDir)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

/** Flattens a pi tool result (`{ content: [{ type: 'text', text }] }`) to bounded plain text. */
export function flattenToolResult(result: unknown): string {
  const content = (result as { content?: unknown } | null)?.content
  let text = ''
  if (Array.isArray(content)) {
    text = content
      .map((part) => {
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') return part.text
        if (part && typeof part === 'object' && 'type' in part && part.type === 'image') return '[image]'
        return ''
      })
      .filter(Boolean)
      .join('\n')
  } else if (typeof content === 'string') {
    text = content
  }
  if (text.length <= MAX_TOOL_OUTPUT) return text
  return `${text.slice(0, MAX_TOOL_OUTPUT)}\n… (${text.length - MAX_TOOL_OUTPUT} more characters not shown)`
}

export function shortenTitle(text: string): string {
  const title = text.trim().replace(/\s+/g, ' ')
  if (!title) return 'New chat'
  return title.length <= 48 ? title : `${title.slice(0, 47)}…`
}

export type SyncDeps = {
  db: Database
  agentDir: string
  attachments: AttachmentStore
  hub?: Hub
  isBusy?: (sessionId: string) => boolean
  expandHome: (path: string) => string
}

/**
 * Discovers any `.jsonl` files under `<agentDir>/sessions/` that belong to known projects
 * (or auto-discovers workspaces from `<agentDir>/sessions/*`) and registers/updates their
 * lightweight SQLite rows. Only inspects files whose `(size, mtime)` changed since last sync.
 *
 * `syncBodies: false` (the session list and the project list) registers files and refreshes
 * titles from a short read. It does not project transcripts. Opening a chat syncs that file.
 */
export function discoverPiSessions(deps: SyncDeps, options?: { syncBodies?: boolean }): SessionDTO[] {
  const syncBodies = options?.syncBodies !== false
  const previews = new Map<string, string>()
  const { db, agentDir, expandHome } = deps
  const sessionsRoot = join(resolve(agentDir), 'sessions')
  if (!existsSync(sessionsRoot)) return listSessions(db)

  const projects = listProjects(db)
  const projectByCwd = new Map<string, string>()
  for (const project of projects) {
    projectByCwd.set(resolve(expandHome(project.workspacePath)), project.id)
  }

  let subdirs: string[] = []
  try {
    subdirs = readdirSync(sessionsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => join(sessionsRoot, entry.name))
  } catch {
    return listSessions(db)
  }

  for (const dir of subdirs) {
    let files: string[] = []
    try {
      files = readdirSync(dir)
        .filter((file) => file.endsWith('.jsonl'))
        .map((file) => join(dir, file))
    } catch {
      continue
    }
    for (const file of files) {
      let stats: ReturnType<typeof statSync>
      try {
        stats = statSync(file)
      } catch {
        continue
      }
      if (stats.size === 0) continue

      const resolvedFile = resolve(file)
      const existing = getSessionByPiFile(db, resolvedFile)
      if (existing) {
        if (deps.isBusy?.(existing.id)) continue
        const syncState = getPiSyncState(db, existing.id)
        const mtime = Math.trunc(stats.mtimeMs)
        if (syncState && syncState.offset === stats.size && syncState.mtime === mtime) {
          continue
        }
        if (!syncBodies) {
          const preview = applyIndexPeek(deps, existing, resolvedFile, mtime)
          if (preview) previews.set(existing.id, preview)
          continue
        }
        syncSessionFromPiFile(deps, existing.id)
        continue
      }

      const header = readHeaderFast(resolvedFile)
      if (!header || typeof header.cwd !== 'string' || !header.cwd) continue
      const resolvedCwd = resolve(header.cwd)
      let projectId = projectByCwd.get(resolvedCwd)
      if (!projectId) {
        if (!existsSync(resolvedCwd)) continue
        try {
          if (!statSync(resolvedCwd).isDirectory()) continue
        } catch {
          continue
        }
        const folderName = resolvedCwd.split(/[/\\]/).filter(Boolean).at(-1) || 'Workspace'
        const created = createProject(db, folderName, resolvedCwd)
        projectId = created.id
        projectByCwd.set(resolvedCwd, projectId)
        deps.hub?.broadcast({ type: 'projects' })
      }

      const headerTime = Date.parse(header.timestamp)
      const createdAt = Number.isFinite(headerTime) ? headerTime : Math.trunc(stats.mtimeMs)
      const peeked = syncBodies ? null : peekPiIndex(resolvedFile)
      const created = createSessionWithFile(db, {
        projectId,
        title: peeked?.title ?? 'New chat',
        piSessionFile: resolvedFile,
        createdAt,
        updatedAt: Math.trunc(stats.mtimeMs),
      })
      if (peeked?.preview) previews.set(created.id, peeked.preview)
      if (syncBodies) syncSessionFromPiFile(deps, created.id)
      const refreshed = getSession(db, created.id)
      if (refreshed) deps.hub?.publish(refreshed.id, { type: 'session', session: refreshed })
    }
  }

  const sessions = listSessions(db)
  if (previews.size === 0) return sessions
  return sessions.map((session) => {
    const preview = previews.get(session.id)
    return preview ? { ...session, preview } : session
  })
}

/** Title and sidebar preview from the head and tail of a session file, without reading it all. */
const INDEX_SCAN_BYTES = 64 * 1024
const TAIL_SCAN_BYTES = 16 * 1024
const LINE_INSPECT_BYTES = 8_000

function applyIndexPeek(deps: SyncDeps, session: SessionDTO, file: string, mtime: number): string | null {
  const peeked = peekPiIndex(file)
  if (peeked.namedTitle && peeked.namedTitle !== session.title) {
    renameSession(deps.db, session.id, peeked.namedTitle)
  } else if (session.title === 'New chat' && peeked.title && peeked.title !== session.title) {
    renameSession(deps.db, session.id, peeked.title)
  }
  if (mtime > session.updatedAt) touchSessionUpdatedAt(deps.db, session.id, mtime)
  return peeked.preview
}

function peekPiIndex(filePath: string): { title: string | null; namedTitle: string | null; preview: string | null } {
  let size = 0
  try {
    size = statSync(filePath).size
  } catch {
    return { title: null, namedTitle: null, preview: null }
  }
  const head = splitLines(readSliceUtf8(filePath, 0, Math.min(size, INDEX_SCAN_BYTES)), size > INDEX_SCAN_BYTES)
  let title: string | null = null
  let namedTitle: string | null = null
  let preview: string | null = null
  for (const line of head) {
    const found = inspectIndexLine(line)
    if (!title && found.title) title = found.title
    if (found.named) namedTitle = found.named
    if (found.snippet) preview = found.snippet
  }
  if (size > INDEX_SCAN_BYTES) {
    const tailStart = Math.max(0, size - TAIL_SCAN_BYTES)
    const tail = readSliceUtf8(filePath, tailStart, size - tailStart)
      .split('\n')
      .slice(1)
    let tailPreview: string | null = null
    for (const line of tail) {
      if (!line.trim()) continue
      const found = inspectIndexLine(line)
      if (found.named) namedTitle = found.named
      if (found.snippet) tailPreview = found.snippet
    }
    if (tailPreview) preview = tailPreview
  }
  return { title: namedTitle ?? title, namedTitle, preview }
}

function splitLines(text: string, dropPartialTail: boolean): string[] {
  const lines = text.split('\n')
  if (dropPartialTail) lines.pop()
  return lines
}

function inspectIndexLine(line: string): { title: string | null; named: string | null; snippet: string | null } {
  const empty = { title: null, named: null, snippet: null }
  if (!line.trim()) return empty
  if (line.length <= LINE_INSPECT_BYTES) {
    try {
      const parsed = JSON.parse(line) as {
        type?: string
        name?: string
        message?: { role?: string; content?: unknown }
      }
      if (parsed.type === 'session_info' && parsed.name?.trim()) {
        return { title: null, named: shortenTitle(parsed.name), snippet: null }
      }
      const role = parsed.type === 'message' ? parsed.message?.role : null
      if (role === 'user' || role === 'assistant') {
        const text = extractUserText(parsed.message?.content).trim().replace(/\s+/g, ' ')
        return {
          title: role === 'user' && text ? shortenTitle(text) : null,
          named: null,
          snippet: clipIndexSnippet(text),
        }
      }
      return empty
    } catch {
      return empty
    }
  }
  const slice = line.slice(0, LINE_INSPECT_BYTES)
  if (/"type"\s*:\s*"session_info"/.test(slice)) {
    const named = jsonStringField(slice, 'name')
    return { title: null, named: named ? shortenTitle(named) : null, snippet: null }
  }
  if (/"role"\s*:\s*"user"/.test(slice)) {
    const text = jsonStringField(slice, 'text')?.trim().replace(/\s+/g, ' ')
    return { title: text ? shortenTitle(text) : null, named: null, snippet: text ? clipIndexSnippet(text) : null }
  }
  return empty
}

function jsonStringField(source: string, field: string): string | null {
  const match = new RegExp(`"${field}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`).exec(source)
  if (!match?.[1]) return null
  try {
    const value = JSON.parse(`"${match[1]}"`) as unknown
    return typeof value === 'string' && value.trim() ? value.trim() : null
  } catch {
    return null
  }
}

function clipIndexSnippet(text: string): string | null {
  if (!text) return null
  return text.length <= 160 ? text : `${text.slice(0, 157)}…`
}

/**
 * Ensures the SQLite `messages` projection for `sessionId` is caught up with its `.jsonl` file.
 *
 * - Fast path (O(1) stat): if `(offset === size && mtime === mtimeMs)`, returns immediately.
 * - Incremental tail path: reads only bytes `[offset, size)`. If every new entry appends linearly
 *   onto `lastLeafId` without branching, compaction, or context edits, projects only those new lines!
 * - Full branch rebuild: if the file shrunk, branched (`/tree`), compacted, or was never synced,
 *   rebuilds the active branch cleanly via `SessionManager.open()`.
 */
export function syncSessionFromPiFile(deps: SyncDeps, sessionId: string): boolean {
  const { db } = deps
  if (deps.isBusy?.(sessionId)) return false
  const session = getSession(db, sessionId)
  if (!session) return false
  const sync = getPiSyncState(db, sessionId)
  const file = sync?.file
  if (!file || !existsSync(file)) return false

  let stats: ReturnType<typeof statSync>
  try {
    stats = statSync(file)
  } catch {
    return false
  }
  const size = stats.size
  const mtime = Math.trunc(stats.mtimeMs)
  if (sync && sync.offset === size && sync.mtime === mtime) return false

  // Try incremental tail append when we have a valid cursor and the file grew.
  if (sync && sync.offset > 0 && size > sync.offset) {
    const tail = readSliceUtf8(file, sync.offset, size - sync.offset)
    // Only process up to the last complete newline so a half-written line is retried next time.
    const lastNewline = tail.lastIndexOf('\n')
    if (lastNewline !== -1) {
      const completeChunk = tail.slice(0, lastNewline + 1)
      const consumedBytes = Buffer.byteLength(completeChunk, 'utf8')
      const parsed = parseJsonlLines(completeChunk)
      if (parsed.ok && canAppendIncrementally(parsed.entries, sync.leafId)) {
        applyIncrementalEntries(deps, sessionId, parsed.entries)
        const nextLeaf = parsed.entries.length > 0 ? parsed.entries.at(-1)!.id : sync.leafId
        const newOffset = sync.offset + consumedBytes
        setPiSyncState(db, sessionId, {
          offset: newOffset,
          mtime: newOffset === size ? mtime : sync.mtime,
          leafId: nextLeaf,
        })
        return parsed.entries.length > 0
      }
    } else {
      return false
    }
  }

  // Initial sync (e.g. external CLI session, or legacy DB getting offset tracking) or tree rewrite/branch:
  // If Desk already projected live rows and every entry in the file is already accounted for, just record the cursor!
  let manager: SessionManager
  try {
    manager = SessionManager.open(file)
  } catch {
    return false
  }
  const branch = manager.getBranch()
  const leafId = manager.getLeafId()

  if (sync && sync.offset === 0 && isExistingProjectionComplete(db, sessionId, branch)) {
    updateMetadataFromBranch(db, sessionId, session, branch, manager.getSessionName())
    setPiSyncState(db, sessionId, { offset: size, mtime, leafId })
    return false
  }

  rebuildSessionFromBranch(deps, sessionId, session, branch, manager.getSessionName())
  setPiSyncState(db, sessionId, { offset: size, mtime, leafId })
  return true
}

/** Checks whether Desk's live turn handler already materialized every message on `branch`. */
function isExistingProjectionComplete(db: Database, sessionId: string, branch: SessionEntry[]): boolean {
  const existing = listMessages(db, sessionId)
  if (existing.length === 0) return branch.every((e) => !isVisibleEntry(e))

  const boundEntries = new Set(
    existing.map((m) => m.projection?.sourceEntryId).filter((id): id is string => typeof id === 'string'),
  )
  const assistantEntries = branch.filter(
    (e): e is Extract<SessionEntry, { type: 'message' }> => e.type === 'message' && e.message.role === 'assistant',
  )
  if (assistantEntries.some((entry) => !boundEntries.has(entry.id))) return false

  const fileUsers = branch.filter(
    (e): e is Extract<SessionEntry, { type: 'message' }> & { message: { role: 'user'; content: unknown } } =>
      e.type === 'message' && e.message.role === 'user',
  )
  const dbUsers = existing.filter((m) => m.role === 'user')
  if (fileUsers.length !== dbUsers.length) return false
  return fileUsers.every((entry, idx) => extractUserText(entry.message.content).trim() === dbUsers[idx]!.content.trim())
}

function isVisibleEntry(entry: SessionEntry): boolean {
  if (entry.type === 'compaction' || entry.type === 'branch_summary' || entry.type === 'session_info') return true
  if (entry.type === 'custom_message' && entry.customType === WAKE_CUSTOM_TYPE) return true
  if (entry.type !== 'message') return false
  const role = entry.message.role
  return role === 'user' || role === 'assistant' || role === 'toolResult' || role === 'bashExecution'
}

/**
 * Entries can be appended incrementally iff each entry's `parentId` chains linearly from `lastLeafId`
 * and none of them rewrites earlier context (`branch_summary`, `context_edit`).
 */
function canAppendIncrementally(entries: SessionEntry[], lastLeafId: string | null): boolean {
  let expectedParent = lastLeafId
  for (const entry of entries) {
    if (entry.type === 'branch_summary' || entry.type === 'context_edit') return false
    if (entry.parentId !== expectedParent) return false
    expectedParent = entry.id
  }
  return true
}

type ProjectState = {
  toolRowsByCallId: Map<string, string>
  activeWake: WakeTag | null
  latestTitle: string | null
  firstUserTitle: string | null
  latestActivityAt: number | null
}

function applyIncrementalEntries(deps: SyncDeps, sessionId: string, entries: SessionEntry[]) {
  const { db } = deps
  const session = getSession(db, sessionId)
  if (!session) return

  // Seed tool call map from existing rows in case a `toolResult` arrives in a separate flush from its `assistant` call.
  const toolRowsByCallId = new Map<string, string>()
  for (const msg of listMessages(db, sessionId)) {
    if (msg.role === 'tool' && msg.projection?.key.startsWith('call:')) {
      toolRowsByCallId.set(msg.projection.key.slice(5), msg.id)
    }
  }

  const state: ProjectState = {
    toolRowsByCallId,
    activeWake: null,
    latestTitle: null,
    firstUserTitle: null,
    latestActivityAt: null,
  }

  db.transaction(() => {
    for (const entry of entries) {
      projectSingleEntry(deps, sessionId, entry, state)
    }
    applySessionMetadata(db, sessionId, session, state)
  })()
}

function rebuildSessionFromBranch(
  deps: SyncDeps,
  sessionId: string,
  session: SessionDTO,
  branch: SessionEntry[],
  sessionName: string | undefined,
) {
  const { db } = deps
  // Preserve existing Desk-saved user attachments by matching user message order/text when rebuilding.
  const previousUsers = listMessages(db, sessionId).filter((m) => m.role === 'user')
  let prevUserIdx = 0

  // Preserve wake tags and denied tool statuses from previous Desk turns if bound by entryId or callId.
  const previousWakeByEntry = new Map<string, WakeTag>()
  const previousDeniedByCallId = new Set<string>()
  for (const msg of listMessages(db, sessionId)) {
    if (msg.wake && msg.projection?.sourceEntryId) previousWakeByEntry.set(msg.projection.sourceEntryId, msg.wake)
    if (msg.role === 'tool' && msg.toolStatus === 'denied' && msg.projection?.key.startsWith('call:')) {
      previousDeniedByCallId.add(msg.projection.key.slice(5))
    }
  }

  const state: ProjectState = {
    toolRowsByCallId: new Map(),
    activeWake: null,
    latestTitle: sessionName ?? null,
    firstUserTitle: null,
    latestActivityAt: null,
  }

  db.transaction(() => {
    db.query('DELETE FROM messages WHERE session_id = ?').run(sessionId)
    db.query('DELETE FROM display_sources WHERE session_id = ?').run(sessionId)

    for (const entry of branch) {
      if (entry.type === 'message' && entry.message.role === 'user') {
        const text = extractUserText(entry.message.content)
        const prev = previousUsers[prevUserIdx]
        let reusedAttachments: AttachmentDTO[] | undefined
        if (prev && prev.content === text && prev.attachments.length > 0) {
          reusedAttachments = prev.attachments
          prevUserIdx++
        }
        projectUserEntry(deps, sessionId, entry, state, reusedAttachments)
        continue
      }
      if (entry.type === 'message' && entry.message.role === 'assistant') {
        const wake = previousWakeByEntry.get(entry.id) ?? state.activeWake
        projectAssistantEntry(db, sessionId, entry.id, entry.message, state, wake)
        continue
      }
      projectSingleEntry(deps, sessionId, entry, state, previousDeniedByCallId)
    }

    applySessionMetadata(db, sessionId, session, state)
  })()
}

function projectSingleEntry(
  deps: SyncDeps,
  sessionId: string,
  entry: SessionEntry,
  state: ProjectState,
  deniedCallIds?: ReadonlySet<string>,
) {
  const { db } = deps
  switch (entry.type) {
    case 'session_info': {
      state.latestTitle = entry.name?.trim() || null
      return
    }
    case 'custom_message': {
      if (entry.customType === WAKE_CUSTOM_TYPE) {
        const batchId = (entry.details as { batchId?: unknown } | undefined)?.batchId
        if (typeof batchId === 'string') {
          state.activeWake = { batchId, source: 'manual', summary: 'Background update', count: 1 }
        }
      }
      return
    }
    case 'compaction': {
      const createdAt = parseIso(entry.timestamp)
      state.latestActivityAt = Math.max(state.latestActivityAt ?? 0, createdAt)
      insertMessage(db, {
        sessionId,
        role: 'assistant',
        content: `_Context compacted · ${formatTokens(entry.tokensBefore)} tokens summarized._`,
        status: 'complete',
        createdAt,
        order: { group: nextDisplayOrder(db, sessionId), position: 0 },
      })
      return
    }
    case 'branch_summary': {
      const createdAt = parseIso(entry.timestamp)
      state.latestActivityAt = Math.max(state.latestActivityAt ?? 0, createdAt)
      insertMessage(db, {
        sessionId,
        role: 'assistant',
        content: `_Branched · ${entry.summary.trim()}_`,
        status: 'complete',
        createdAt,
        order: { group: nextDisplayOrder(db, sessionId), position: 0 },
      })
      return
    }
    case 'message': {
      const msg = entry.message
      if (msg.role === 'user') {
        state.activeWake = null
        projectUserEntry(deps, sessionId, entry, state)
        return
      }
      if (msg.role === 'assistant') {
        projectAssistantEntry(db, sessionId, entry.id, msg, state, state.activeWake)
        return
      }
      if (msg.role === 'toolResult') {
        const rowId = state.toolRowsByCallId.get(msg.toolCallId)
        if (!rowId) return
        if (deniedCallIds?.has(msg.toolCallId)) {
          updateToolMessage(db, rowId, 'denied', '')
          return
        }
        updateToolMessage(db, rowId, msg.isError ? 'error' : 'done', flattenToolResult(msg))
        return
      }
      if (msg.role === 'bashExecution') {
        const createdAt = typeof msg.timestamp === 'number' ? msg.timestamp : parseIso(entry.timestamp)
        state.latestActivityAt = Math.max(state.latestActivityAt ?? 0, createdAt)
        const status = msg.cancelled ? 'denied' : msg.exitCode && msg.exitCode !== 0 ? 'error' : 'done'
        const output =
          msg.output.length <= MAX_TOOL_OUTPUT
            ? msg.output
            : `${msg.output.slice(0, MAX_TOOL_OUTPUT)}\n… (${msg.output.length - MAX_TOOL_OUTPUT} more characters not shown)`
        insertMessage(db, {
          sessionId,
          role: 'tool',
          toolName: 'bash',
          toolInput: { command: msg.command },
          toolStatus: status,
          content: output,
          status: 'complete',
          createdAt,
          order: { group: nextDisplayOrder(db, sessionId), position: 0 },
        })
        return
      }
    }
  }
}

function projectUserEntry(
  deps: SyncDeps,
  sessionId: string,
  entry: Extract<SessionEntry, { type: 'message' }>,
  state: ProjectState,
  reusedAttachments?: AttachmentDTO[],
) {
  const msg = entry.message
  if (msg.role !== 'user') return
  const createdAt = typeof msg.timestamp === 'number' ? msg.timestamp : parseIso(entry.timestamp)
  state.latestActivityAt = Math.max(state.latestActivityAt ?? 0, createdAt)
  const text = extractUserText(msg.content)
  const attachments = reusedAttachments ?? extractPiImages(deps.attachments, entry.id, msg.content)
  if (!state.firstUserTitle) {
    state.firstUserTitle = shortenTitle(text || (attachments.length > 0 ? 'Image' : ''))
  }
  insertMessage(deps.db, {
    sessionId,
    role: 'user',
    content: text,
    attachments,
    status: 'complete',
    createdAt,
    order: { group: nextDisplayOrder(deps.db, sessionId), position: 0 },
  })
}

function projectAssistantEntry(
  db: Database,
  sessionId: string,
  entryId: string,
  msg: AssistantMessage,
  state: ProjectState,
  wake: WakeTag | null,
) {
  const createdAt = typeof msg.timestamp === 'number' ? msg.timestamp : Date.now()
  state.latestActivityAt = Math.max(state.latestActivityAt ?? 0, createdAt)
  const completedIds = new Set<string>()
  for (const block of msg.content) {
    if (block.type === 'toolCall') completedIds.add(block.id)
  }
  const snapshot = sourceSnapshot(msg, completedIds, messageToolNames, true)
  const sourceId = createDisplaySource(db, sessionId, snapshot, wake, entryId)
  const event = recordDisplaySource(db, sourceId, snapshot)
  for (const row of event.messages) {
    if (row.role === 'tool' && row.projection?.key.startsWith('call:')) {
      state.toolRowsByCallId.set(row.projection.key.slice(5), row.id)
    }
  }
}

function updateMetadataFromBranch(
  db: Database,
  sessionId: string,
  session: SessionDTO,
  branch: SessionEntry[],
  sessionName: string | undefined,
) {
  if (sessionName && sessionName !== session.title) {
    renameSession(db, sessionId, sessionName)
    return
  }
  if (session.title === 'New chat') {
    const firstUser = branch.find(
      (e): e is Extract<SessionEntry, { type: 'message' }> => e.type === 'message' && e.message.role === 'user',
    )
    if (firstUser && firstUser.message.role === 'user') {
      const text = extractUserText(firstUser.message.content)
      if (text) renameSession(db, sessionId, shortenTitle(text))
    }
  }
}

function applySessionMetadata(db: Database, sessionId: string, session: SessionDTO, state: ProjectState) {
  if (state.latestTitle && state.latestTitle !== session.title) {
    renameSession(db, sessionId, state.latestTitle)
  } else if (session.title === 'New chat' && state.firstUserTitle) {
    renameSession(db, sessionId, state.firstUserTitle)
  }
  if (state.latestActivityAt && state.latestActivityAt > session.updatedAt) {
    touchSessionUpdatedAt(db, sessionId, state.latestActivityAt)
  }
}

function extractUserText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((part): part is { type: 'text'; text: string } =>
      Boolean(
        part &&
        typeof part === 'object' &&
        'type' in part &&
        part.type === 'text' &&
        typeof (part as { text?: unknown }).text === 'string',
      ),
    )
    .map((part) => part.text)
    .join('\n')
}

/**
 * Extracts inline base64 images from a CLI user message into deterministic attachment files
 * (`att_pi_<hash>`) so huge base64 blobs are never stored in SQLite or sent inline in JSON.
 */
function extractPiImages(attachments: AttachmentStore, entryId: string, content: unknown): AttachmentDTO[] {
  if (!Array.isArray(content)) return []
  const out: AttachmentDTO[] = []
  content.forEach((part, index) => {
    if (!part || typeof part !== 'object') return
    const candidate = part as { type?: unknown; mimeType?: unknown; data?: unknown }
    if (candidate.type !== 'image' || typeof candidate.mimeType !== 'string' || typeof candidate.data !== 'string') {
      return
    }
    const digest = createHash('sha256')
      .update(`${entryId}:${index}:${candidate.data.slice(0, 256)}`)
      .digest('base64url')
      .slice(0, 14)
    const id = `att_pi_${digest}`
    const saved = attachments.saveDeterministic(id, candidate.mimeType, candidate.data)
    if (saved) out.push(saved)
  })
  return out
}

function readHeaderFast(filePath: string): SessionHeader | null {
  let fd: number
  try {
    fd = openSync(filePath, 'r')
  } catch {
    return null
  }
  try {
    const buffer = Buffer.allocUnsafe(Math.min(HEADER_SCAN_BYTES, 8192))
    const decoder = new StringDecoder('utf8')
    let scanned = 0
    let pending = ''
    while (scanned < HEADER_SCAN_BYTES) {
      const bytesRead = readSync(fd, buffer, 0, Math.min(buffer.length, HEADER_SCAN_BYTES - scanned), null)
      if (bytesRead === 0) break
      scanned += bytesRead
      pending += decoder.write(buffer.subarray(0, bytesRead))
      let start = 0
      let nl = pending.indexOf('\n', start)
      while (nl !== -1) {
        const line = pending.slice(start, nl).trim()
        start = nl + 1
        nl = pending.indexOf('\n', start)
        if (!line) continue
        try {
          const parsed = JSON.parse(line) as FileEntry
          return parsed.type === 'session' && typeof parsed.id === 'string' ? parsed : null
        } catch {
          continue
        }
      }
      pending = pending.slice(start)
    }
    pending += decoder.end()
    const trimmed = pending.trim()
    if (!trimmed) return null
    const parsed = JSON.parse(trimmed) as FileEntry
    return parsed.type === 'session' && typeof parsed.id === 'string' ? parsed : null
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}

function readSliceUtf8(filePath: string, offset: number, length: number): string {
  const fd = openSync(filePath, 'r')
  try {
    const buf = Buffer.allocUnsafe(length)
    let total = 0
    while (total < length) {
      const read = readSync(fd, buf, total, length - total, offset + total)
      if (read === 0) break
      total += read
    }
    return buf.subarray(0, total).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

function parseJsonlLines(chunk: string): { ok: true; entries: SessionEntry[] } | { ok: false } {
  const entries: SessionEntry[] = []
  for (const raw of chunk.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    try {
      const parsed = JSON.parse(line) as FileEntry
      if (parsed.type === 'session') return { ok: false }
      entries.push(parsed)
    } catch {
      return { ok: false }
    }
  }
  return { ok: true, entries }
}

function parseIso(iso: string): number {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : Date.now()
}

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`
  return String(count)
}
