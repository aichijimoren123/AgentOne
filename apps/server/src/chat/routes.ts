import { rmSync } from 'node:fs'
import { HttpError } from '../agent/agent.ts'
import { approvalRank, isApprovalMode } from '../agent/permissions.ts'
import { clipText, readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { isThinkingLevel } from '../models/models.ts'
import { getProject } from '../projects/project-store.ts'
import { createWorktree, removeWorktree, restoreWorktree, WorktreeError } from '../projects/worktrees.ts'
import { expandHome } from '../projects/folders.ts'
import type { ApprovalMode, AttachmentDTO } from '../types.ts'
import { formatFooter } from './attachment-footer.ts'
import type { UploadDTO } from './uploads.ts'
import { placeInWorkspace } from './workspace-attachments.ts'
import {
  HistoryCursorError,
  MAX_PAGE_LIMIT,
  hasHistoryAnchor,
  listMessagePage,
  parseHistoryQuery,
  presentMessage,
} from './history.ts'
import { discoverPiSessions, indexPiSessions, piSyncedRecently, syncSessionFromPiFile } from './pi-session-sync.ts'
import {
  SessionCursorError,
  createSession,
  deleteSession,
  getMessage,
  getSession,
  getSessionWorktree,
  listMessages,
  listSessionPage,
  listSessions,
  newestMessageId,
  renameSession,
  otherSessionsOnWorktree,
  setSessionApprovalMode,
  setSessionWake,
  setSessionWorktree,
} from './session-store.ts'

/** Chats: creating and changing them, sending messages, approvals, and their live streams. */
export function mountChatRoutes(
  app: App,
  { db, hub, agent, waker, tasks, attachments, uploads, admin, boundHost, piSync, streams, shells, dataDir }: Services,
) {
  // Index only: titles and previews, not transcript bodies. `fast=1` skips fs scan (SQLite state DB only).
  // Optional `limit` / `cursor` / `projectId` / `q` enable Codex-style keyset-paginated listing.
  app.get('/api/sessions', (c) => {
    const fast = c.req.query('fast') === '1'
    const rawLimit = c.req.query('limit')
    const rawCursor = c.req.query('cursor')
    const projectId = c.req.query('projectId')?.trim() || null
    const q = c.req.query('q')?.trim() || null
    const paged = rawLimit !== undefined || rawCursor !== undefined || projectId !== null || q !== null
    if (!paged) {
      return c.json({ sessions: fast ? listSessions(db) : discoverPiSessions(piSync, { syncBodies: false }) })
    }
    let limit = 50
    if (rawLimit !== undefined) {
      if (!/^\d+$/.test(rawLimit)) return c.json({ error: 'limit must be a positive number.' }, 400)
      limit = Number(rawLimit)
      if (limit < 1 || limit > MAX_PAGE_LIMIT) {
        return c.json({ error: `limit must be between 1 and ${MAX_PAGE_LIMIT}.` }, 400)
      }
    }
    const cursor = rawCursor?.trim() || null
    if (rawCursor !== undefined && !cursor) return c.json({ error: 'cursor must be a session id.' }, 400)
    if (!fast) indexPiSessions(piSync, { syncBodies: false })
    try {
      const page = listSessionPage(db, { limit, cursor, projectId, q })
      return c.json({ sessions: page.sessions, page: { limit, nextCursor: page.nextCursor } })
    } catch (error) {
      if (error instanceof SessionCursorError) return c.json({ error: error.message }, 400)
      throw error
    }
  })

  app.post('/api/sessions', async (c) => {
    const body = await readJson(c)
    const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
    const project = getProject(db, projectId)
    if (!project) return c.json({ error: 'Project not found.' }, 404)
    let approvalMode: ApprovalMode = 'ask'
    if (body?.approvalMode !== undefined) {
      if (!isApprovalMode(body.approvalMode)) {
        return c.json({ error: 'approvalMode must be ask, auto, or full.' }, 400)
      }
      approvalMode = body.approvalMode
    }
    if (needsApprovalCode(approvalMode, 'ask', boundHost)) {
      const denied = await admin.verify(c, describeApprovalAction(approvalMode))
      if (denied) return denied
    }
    const title = clipText(body?.title, 120) ?? 'New chat'
    let session = createSession(db, projectId, title, approvalMode)
    // A worktree of its own (docs/plan/lody-m2.md §3.3). If git cannot make one, the chat goes too:
    // no half-made chat that would quietly work in the project folder instead.
    if (body?.worktree === true) {
      // What the worktree starts from: a local branch, or the project folder's commit when absent.
      const base = clipText(body?.worktreeBase, 250) ?? undefined
      try {
        const made = createWorktree({
          projectPath: project.workspacePath,
          projectSlug: project.slug,
          sessionId: session.id,
          dataDir,
          base,
        })
        session = setSessionWorktree(db, session.id, made) ?? session
      } catch (error) {
        deleteSession(db, session.id)
        if (error instanceof WorktreeError) return c.json({ error: error.message }, error.status)
        throw error
      }
    }
    hub.publish(session.id, { type: 'session', session })
    return c.json({ session }, 201)
  })

  app.patch('/api/sessions/:id', async (c) => {
    const existing = getSession(db, c.req.param('id'))
    if (!existing) return c.json({ error: 'Session not found.' }, 404)
    const body = await readJson(c)
    const hasTitle = body?.title !== undefined
    const hasWake = body?.wakeEnabled !== undefined
    const hasApproval = body?.approvalMode !== undefined
    if (!hasTitle && !hasWake && !hasApproval) {
      return c.json({ error: 'Send a title, wakeEnabled, or approvalMode.' }, 400)
    }
    const title = hasTitle ? clipText(body?.title, 120) : null
    if (hasTitle && !title) return c.json({ error: 'Give the session a title.' }, 400)
    if (hasWake && typeof body?.wakeEnabled !== 'boolean') {
      return c.json({ error: 'wakeEnabled must be true or false.' }, 400)
    }
    let nextApproval: ApprovalMode | null = null
    if (hasApproval) {
      if (!isApprovalMode(body?.approvalMode)) {
        return c.json({ error: 'approvalMode must be ask, auto, or full.' }, 400)
      }
      nextApproval = body.approvalMode
      if (needsApprovalCode(nextApproval, existing.approvalMode, boundHost)) {
        const denied = await admin.verify(c, describeApprovalAction(nextApproval, existing.title))
        if (denied) return denied
      }
    }
    let session = existing
    if (title) {
      session = renameSession(db, existing.id, title) ?? session
      agent.renameInPi(existing.id, title)
    }
    if (hasWake) {
      session = setSessionWake(db, existing.id, body?.wakeEnabled === true) ?? session
      waker.rulesChanged(existing.id)
    }
    if (nextApproval && nextApproval !== existing.approvalMode) {
      session = setSessionApprovalMode(db, existing.id, nextApproval) ?? session
      agent.recheckApprovals(existing.id)
    }
    hub.publish(session.id, { type: 'session', session })
    return c.json({ session })
  })

  app.delete('/api/sessions/:id', async (c) => {
    const id = c.req.param('id')
    const existing = getSession(db, id)
    if (!existing) return c.json({ error: 'Session not found.' }, 404)
    await agent.closeSession(id)
    tasks.discardSession(id)
    const worktree = await dropWorktree(id, existing.projectPath)
    const removed = deleteSession(db, id)
    // Its uploads stay for the file library (docs/plan/file-attachments.md §8 Q2); only the links go.
    uploads.dropSessionRefs(id)
    if (removed) {
      attachments.remove(removed.attachments)
      if (removed.piSessionFile) rmSync(removed.piSessionFile, { force: true })
    }
    hub.broadcast({ type: 'session-deleted', sessionId: id })
    return c.json({ ok: true, worktree })
  })

  /**
   * The chat's worktree goes with it, unless another chat shares it (a pi CLI chat started there). Its
   * terminals are ended first. Work left in it is committed to its branch, and the branch stays.
   * A failure is logged and never keeps the chat from being deleted.
   */
  async function dropWorktree(sessionId: string, projectPath: string) {
    const worktree = getSessionWorktree(db, sessionId)
    if (!worktree || otherSessionsOnWorktree(db, worktree.root, sessionId).length > 0) return null
    const inside = (cwd: string) => cwd === worktree.root || cwd.startsWith(`${worktree.root}/`)
    await Promise.allSettled(
      shells
        .list()
        .filter((shell) => shell.sessionId === sessionId || inside(shell.cwd))
        .map((shell) => shells.close(shell.id)),
    )
    try {
      return removeWorktree({ ...worktree, projectPath })
    } catch (error) {
      console.error(`could not remove the worktree of chat ${sessionId}`, error)
      return null
    }
  }

  /** Makes a chat's worktree folder again from its branch, after it was removed by hand or pruned. */
  app.post('/api/sessions/:id/worktree/restore', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    const worktree = getSessionWorktree(db, session.id)
    if (!worktree) return c.json({ error: 'This chat works in the project folder; it has no worktree.' }, 409)
    try {
      restoreWorktree({ ...worktree, projectPath: session.projectPath })
    } catch (error) {
      if (error instanceof WorktreeError) return c.json({ error: error.message }, error.status)
      throw error
    }
    const restored = getSession(db, session.id) ?? session
    hub.publish(restored.id, { type: 'session', session: restored })
    return c.json({ session: restored })
  })

  app.get('/api/sessions/:id/messages', (c) => {
    const existing = getSession(db, c.req.param('id'))
    if (!existing) return c.json({ error: 'Session not found.' }, 404)
    syncSessionFromPiFile(piSync, existing.id)
    const session = getSession(db, existing.id) ?? existing
    const parsed = parseHistoryQuery(historyParams(c), 'legacy')
    if ('error' in parsed) return c.json({ error: parsed.error }, 400)
    // No paging params: the whole transcript, for callers that already depend on it.
    if ('legacy' in parsed) return c.json({ session, messages: listMessages(db, session.id) })
    try {
      const page = listMessagePage(db, session.id, parsed.query)
      return c.json({ session, messages: page.messages, page: page.page })
    } catch (error) {
      if (error instanceof HistoryCursorError) return c.json({ error: error.message }, 400)
      throw error
    }
  })

  /** One message at full depth. The open page is a summary; expanding a long tool result uses this. */
  app.get('/api/sessions/:id/messages/:messageId', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    const messageId = c.req.param('messageId')
    let message = getMessage(db, messageId)
    if (!message) {
      // Fallback sync once in case a client asks for a message before the chat was opened.
      syncSessionFromPiFile(piSync, session.id)
      message = getMessage(db, messageId)
    }
    if (!message || message.sessionId !== session.id) return c.json({ error: 'Message not found.' }, 404)
    const view = c.req.query('view')
    if (view !== undefined && view !== 'notLoaded' && view !== 'summary' && view !== 'full') {
      return c.json({ error: 'view must be notLoaded, summary, or full.' }, 400)
    }
    return c.json({ message: presentMessage(message, view ?? 'full') })
  })

  app.post('/api/sessions/:id/messages', async (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    const body = await readJson(c)
    const images = attachments.parse(body?.images)
    const files = parseFiles(body?.files)
    const raw = typeof body?.content === 'string' ? body.content.trim() : ''
    if (raw.length > 8000) return c.json({ error: 'That message is too long.' }, 400)
    if (!raw && images.length === 0 && files.length === 0) return c.json({ error: 'Write a message first.' }, 400)
    // A prompt template would take the footer as its arguments. Skills read the rest of the message, so they may.
    if (files.length && raw.startsWith('/') && !raw.startsWith('/skill:')) {
      return c.json({ error: 'Commands cannot carry files. Send the files in a message of their own.' }, 400)
    }
    const model = typeof body?.model === 'string' ? body.model : ''
    if (!model) return c.json({ error: 'Pick a model first.' }, 400)
    const thinkingLevel = body?.thinkingLevel
    if (thinkingLevel !== undefined && !isThinkingLevel(thinkingLevel)) {
      return c.json({ error: 'Unknown thinking level.' }, 400)
    }
    const delivery = body?.delivery
    if (delivery !== undefined && delivery !== 'steer' && delivery !== 'followUp') {
      return c.json({ error: 'delivery must be steer or followUp.' }, 400)
    }
    // Files go into the chat's folder first: the footer names where they are, and pi gets it with the text.
    const placed = placeInWorkspace(
      expandHome(session.workspacePath),
      files.map((file) => ({ id: file.id, name: file.name, source: uploads.source(file.id)! })),
    )
    const fileAttachments: AttachmentDTO[] = files.map((file, index) => ({
      id: file.id,
      mimeType: file.mimeType,
      name: file.name,
      size: file.size,
      path: placed[index]!.path,
    }))
    const saved = await attachments.save(images)
    try {
      const started = agent.startTurn(
        session.id,
        raw,
        model,
        images,
        [...saved, ...fileAttachments],
        thinkingLevel,
        delivery,
        formatFooter(raw, files),
      )
      if (files.length)
        uploads.addRefs(
          session.id,
          started.userMessage.id,
          files.map((file) => file.id),
        )
      return c.json(started, 202)
    } catch (error) {
      attachments.remove(saved)
      throw error
    }
  })

  /** The `files` of a message: upload ids, at most 8, each one known. */
  function parseFiles(value: unknown): UploadDTO[] {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) {
      throw new HttpError(400, 'Files must be a list of upload ids.')
    }
    const ids = [...new Set(value as string[])]
    if (ids.length > MAX_FILES) throw new HttpError(400, `Attach at most ${MAX_FILES} files.`)
    return ids.map((id) => {
      const upload = uploads.get(id)
      if (!upload) throw new HttpError(400, 'A file is no longer available. Remove it and attach it again.')
      return upload
    })
  }

  /** Sends a queued message now: it goes in once the running step's tools finish. 409 once delivered. */
  app.post('/api/sessions/:id/queued/:messageId/steer', async (c) =>
    c.json(await agent.promote(c.req.param('id'), c.req.param('messageId'))),
  )

  /** Takes back a message queued while the agent was working. 409 once pi has delivered it. */
  app.delete('/api/sessions/:id/queued/:messageId', async (c) =>
    c.json(await agent.withdraw(c.req.param('id'), c.req.param('messageId'))),
  )

  /**
   * One file for a message: the raw bytes are the body, the name is `X-File-Name` (percent-encoded), the type is
   * `Content-Type`. It belongs to no chat until a message sends it (docs/plan/file-attachments.md §3).
   */
  app.post('/api/uploads', async (c) => {
    let name: string
    try {
      name = decodeURIComponent(c.req.header('x-file-name') ?? '')
    } catch {
      return c.json({ error: 'The file name did not arrive intact.' }, 400)
    }
    const length = c.req.header('content-length')
    const upload = await uploads.save({
      name,
      mimeType: c.req.header('content-type'),
      body: c.req.raw.body,
      declaredSize: length && /^\d+$/.test(length) ? Number(length) : null,
    })
    return c.json({ upload }, 201)
  })

  /** Removes a file from the composer before it was sent. A sent file stays: 409. */
  app.delete('/api/uploads/:id', (c) => {
    uploads.discard(c.req.param('id'))
    return c.json({ ok: true })
  })

  app.get('/api/attachments/:id', (c) => {
    const id = c.req.param('id')
    const image = attachments.file(id)
    const upload = image ? null : uploads.file(id)
    const found = image ?? upload
    if (!found || found.handle.size === 0) return c.json({ error: 'Not found.' }, 404)
    const headers: Record<string, string> = {
      'content-type': found.mimeType,
      'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    }
    // Only the pictures the composer sends open in place. Anything else, html and svg included, downloads and
    // runs nothing: opened on this origin it could act as the signed-in user.
    if (!INLINE_TYPES.has(found.mimeType)) {
      headers['content-disposition'] = contentDisposition(upload?.name ?? id)
      headers['content-security-policy'] = 'sandbox'
    }
    return new Response(found.handle, { headers })
  })

  app.post('/api/sessions/:id/abort', async (c) => c.json(await agent.abort(c.req.param('id'))))

  app.get('/api/sessions/:id/context', async (c) =>
    c.json({ usage: await agent.contextUsage(c.req.param('id'), c.req.query('model') || null) }),
  )

  /**
   * A new chat with this one's history up to the end of the turn `messageId` belongs to, or, without one, up to
   * the end of its latest finished turn.
   */
  app.post('/api/sessions/:id/fork', async (c) => {
    const body = await readJson(c)
    const messageId = typeof body?.messageId === 'string' && body.messageId ? body.messageId : null
    return c.json({ session: agent.forkSession(c.req.param('id'), messageId) }, 201)
  })

  app.post('/api/sessions/:id/compact', async (c) => {
    const body = await readJson(c)
    const model = typeof body?.model === 'string' ? body.model : ''
    if (!model) return c.json({ error: 'Pick a model first.' }, 400)
    return c.json(agent.startCompaction(c.req.param('id'), model), 202)
  })

  app.post('/api/tool-calls/:id/decision', async (c) => {
    const body = await readJson(c)
    const decision = body?.decision
    if (decision !== 'approve' && decision !== 'deny') {
      return c.json({ error: 'Decision must be approve or deny.' }, 400)
    }
    return c.json(agent.decide(c.req.param('id'), decision))
  })

  app.get('/api/sessions/:id/stream', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    // `live=1` is metadata and later events only. The page itself is the gzip-able messages REST call.
    const live = c.req.query('live') === '1'
    // `full=1` is the old snapshot. Otherwise the first event is the newest page, summarized.
    const full = c.req.query('full') === '1'
    const parsed = full || live ? null : parseHistoryQuery(historyParams(c), 'page')
    if (parsed && 'error' in parsed) return c.json({ error: parsed.error }, 400)
    const query = parsed && 'query' in parsed ? parsed.query : null
    // Sync and validate any cursor BEFORE opening SSE headers so invalid cursors cleanly return 400.
    // A messages read from this same open already synced; don't do it again on the stream.
    if (!piSyncedRecently(session.id)) syncSessionFromPiFile(piSync, session.id)
    if (query?.cursor && !hasHistoryAnchor(db, session.id, query.cursor)) {
      return c.json({ error: 'Unknown history cursor.' }, 400)
    }
    return streams.open(c, {
      initial: () => {
        const current = getSession(db, session.id) ?? session
        if (live) {
          return { event: 'ready', data: { session: current, head: newestMessageId(db, session.id) } }
        }
        if (!query) {
          return { event: 'snapshot', data: { session: current, messages: listMessages(db, session.id) } }
        }
        const page = listMessagePage(db, session.id, query)
        return { event: 'snapshot', data: { session: current, messages: page.messages, page: page.page } }
      },
      subscribe: (send) =>
        hub.subscribe(session.id, (event) =>
          // "message" is EventSource's default event, so named upserts use their own type.
          send(eventNameOf(event.type), event),
        ),
    })
  })

  /** Every paired browser listens here for changes that are not tied to one chat. */
  app.get('/api/events', (c) =>
    streams.open(c, {
      initial: () => ({ event: 'hello', data: {} }),
      subscribe: (send) => hub.subscribeGlobal((event) => send(event.type, event)),
    }),
  )
}

/** The stream's event names: short, and never EventSource's default `message`. */
function eventNameOf(type: string) {
  if (type === 'message') return 'upsert'
  if (type === 'message-removed') return 'removed'
  return type
}

function historyParams(c: { req: { query: (name: string) => string | undefined } }) {
  return {
    limit: c.req.query('limit'),
    cursor: c.req.query('cursor'),
    direction: c.req.query('direction'),
    view: c.req.query('view'),
    toolView: c.req.query('toolView'),
  }
}

/**
 * Raising a chat's approval mode prints a one-time code on the terminal, except Full access on a
 * host that is already bound. That bind (`terminal join --code`, or the legacy join confirmation)
 * is the risk acceptance: any signed-in client may then grant Full access without touching the
 * machine again. Approve for me, other admin actions, and a standalone desk still ask for the code.
 * Lowering the mode never does.
 */
function needsApprovalCode(next: ApprovalMode, current: ApprovalMode, boundHost: boolean) {
  if (approvalRank(next) <= approvalRank(current)) return false
  return !(boundHost && next === 'full')
}

function describeApprovalAction(mode: ApprovalMode, title?: string) {
  const target = title ? ` in "${title}"` : ''
  return mode === 'full'
    ? `Grant Full access (run commands and edit any file without asking)${target}`
    : `Enable Auto-approve for safe workspace edits and commands${target}`
}

/** Files one message can carry (docs/plan/file-attachments.md §8 Q1). */
const MAX_FILES = 8

/** Types `/api/attachments/:id` shows in place: the images the composer attaches. */
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** `attachment` with the name as an ASCII fallback and, for anything else, RFC 5987 UTF-8. */
export function contentDisposition(name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
