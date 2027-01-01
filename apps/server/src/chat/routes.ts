import { HttpError } from '../http/errors.ts'
import type { TurnImage } from '../runtimes/runtime.ts'
import { isRuntimeId } from '../runtimes/runtimes.ts'
import { isApprovalMode } from '../runtimes/permissions.ts'
import { clipText, readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { isThinkingLevel } from '../models/models.ts'
import { getProject } from '../projects/project-store.ts'
import { createWorktree, removeWorktree } from '../projects/worktrees.ts'
import { bringBackWorktree } from './session-root.ts'
import { expandHome } from '../projects/folders.ts'
import type { ApprovalMode, AttachmentDTO } from '../types.ts'
import { formatFooter, type FooterEntry } from './attachment-footer.ts'
import { isImageType, MAX_IMAGES } from './attachments.ts'
import { createUploadedImages, type ShownImage } from './uploaded-images.ts'
import { MAX_PART_BYTES, type UploadDTO } from './uploads.ts'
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
  {
    db,
    hub,
    agent,
    sideChat,
    waker,
    tasks,
    attachments,
    uploads,
    piSync,
    streams,
    shells,
    worktrees,
    dataDir,
  }: Services,
) {
  const uploadedImages = createUploadedImages(uploads)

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
    const runtime = body?.runtime ?? 'pi'
    if (!isRuntimeId(runtime)) return c.json({ error: 'runtime must be pi or codex.' }, 400)
    if (runtime !== 'pi') {
      const { available, reason } = await agent.runtime(runtime).describe()
      if (!available) return c.json({ error: reason ?? 'That agent is not installed on this machine.' }, 409)
    }
    const title = clipText(body?.title, 120) ?? 'New chat'
    let session = createSession(db, projectId, title, approvalMode, runtime)
    // Nothing may start a turn on its own where the runtime cannot hold one to reading.
    if (!agent.runtime(runtime).supports.wake) session = setSessionWake(db, session.id, false) ?? session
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
    if (hasWake && body?.wakeEnabled === true && !agent.of(existing.id).supports.wake) {
      return c.json({ error: 'This chat’s agent does not take background updates yet.' }, 409)
    }
    let nextApproval: ApprovalMode | null = null
    if (hasApproval) {
      if (!isApprovalMode(body?.approvalMode)) {
        return c.json({ error: 'approvalMode must be ask, auto, or full.' }, 400)
      }
      nextApproval = body.approvalMode
    }
    let session = existing
    if (title) {
      session = renameSession(db, existing.id, title) ?? session
      agent.rename(existing.id, title)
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
    sideChat.stop(id)
    agent.discardTranscript(id)
    const removed = deleteSession(db, id)
    // Its uploads stay for the file library (docs/plan/file-attachments.md §8 Q2); only the links go.
    uploads.dropSessionRefs(id)
    if (removed) {
      attachments.remove(removed.attachments)
      // Images are not files (no `path`): they go with the chat.
      uploads.removeUnheld(removed.attachments.flatMap((item) => (item.path ? [] : [item.id])))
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
      const removed = removeWorktree({ ...worktree, projectPath })
      void worktrees.emptyTrash()
      return removed
    } catch (error) {
      console.error(`could not remove the worktree of chat ${sessionId}`, error)
      return null
    }
  }

  /** Makes a chat's worktree folder again from its branch, after it was removed by hand or pruned. */
  app.post('/api/sessions/:id/worktree/restore', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    if (!session.worktree) {
      return c.json({ error: 'This chat works in the project folder; it has no worktree.' }, 409)
    }
    return c.json({ session: bringBackWorktree(db, hub, session) })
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
    const imageCount = Array.isArray(body?.images) ? body.images.length : 0
    const files = parseFiles(body?.files)
    const raw = typeof body?.content === 'string' ? body.content.trim() : ''
    if (raw.length > 8000) return c.json({ error: 'That message is too long.' }, 400)
    if (!raw && imageCount === 0 && files.length === 0) return c.json({ error: 'Write a message first.' }, 400)
    // A prompt template would take the footer as its arguments. Skills read the rest of the message, so they may.
    const isCommand = raw.startsWith('/') && !raw.startsWith('/skill:')
    if (files.length && isCommand) {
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
    const images = await readImages(session.id, body?.images, model)
    // Files, and the originals of images, go into the chat's folder first: the footer names where they are, and pi
    // gets it with the text. The model sees an image at a limited size; the original is there to crop or to use.
    const originals: FooterEntry[] = isCommand
      ? []
      : images.flatMap(({ upload, shown }) => (upload && shown ? [{ ...upload, shown }] : []))
    bringBackWorktree(db, hub, session)
    const placed = placeInWorkspace(
      expandHome(session.workspacePath),
      [...files, ...originals].map((file) => ({ id: file.id, name: file.name, source: uploads.source(file.id)! })),
    )
    const fileAttachments: AttachmentDTO[] = files.map((file, index) => ({
      id: file.id,
      mimeType: file.mimeType,
      name: file.name,
      size: file.size,
      path: placed[index]!.path,
    }))
    // Uploaded images are on disk already; the ones that came inside the message are saved now.
    const inline = images.filter((image) => !image.upload)
    const saved = await attachments.save(inline.map((image) => image.turn))
    const imageAttachments: AttachmentDTO[] = images.map((image) => image.upload ?? saved[inline.indexOf(image)]!)
    const uploadIds = [...images.flatMap((image) => image.upload?.id ?? []), ...files.map((file) => file.id)]
    try {
      const started = agent.startTurn(session.id, {
        text: raw,
        prompt: formatFooter(raw, [...originals, ...files]),
        model,
        images: images.map((image) => image.turn),
        attachments: [...imageAttachments, ...fileAttachments],
        thinkingLevel,
        delivery,
      })
      if (uploadIds.length) uploads.addRefs(session.id, started.userMessage.id, uploadIds)
      return c.json(started, 202)
    } catch (error) {
      attachments.remove(saved)
      throw error
    }
  })

  /**
   * The `images` of a message, in order. Each is `{ upload }`, the id of an image uploaded while the message was
   * being written, or `{ mimeType, data, name }` with the bytes in base64, as older browsers send it.
   */
  async function readImages(sessionId: string, value: unknown, model: string): Promise<MessageImage[]> {
    if (!Array.isArray(value)) return attachments.parse(value).map((turn) => ({ turn, upload: null, shown: null }))
    if (value.length > MAX_IMAGES) throw new HttpError(400, `Attach at most ${MAX_IMAGES} images.`)
    const limits = agent.of(sessionId).imageLimits(model)
    return Promise.all(
      value.map(async (item: { upload?: unknown } | null) => {
        const id = item?.upload
        if (id === undefined) return { turn: attachments.parse([item])[0]!, upload: null, shown: null }
        const upload = typeof id === 'string' ? uploads.get(id) : null
        if (!upload) {
          throw new HttpError(400, 'An image is no longer available. Remove it and attach it again.')
        }
        if (!isImageType(upload.mimeType)) throw new HttpError(400, 'Attach PNG, JPEG, WebP, or GIF images.')
        const shown = await uploadedImages.forModel(upload.id, limits)
        if (!shown) throw new HttpError(400, `${upload.name} could not be read as an image. Remove it and try again.`)
        return { turn: { mimeType: shown.mimeType, data: shown.data, name: upload.name }, upload, shown }
      }),
    )
  }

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
   * `images` tells the browser that a message here may name an uploaded image by id; a host from before that
   * does not say so, and gets its images inside the message.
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
    uploadedImages.prepare(upload.id)
    return c.json({ upload, images: true }, 201)
  })

  /**
   * A file in parts (docs/plan/file-attachments.md §11): this starts it, `parts/:id?offset=` takes the bytes from
   * there on and answers with how much is here, and `GET parts/:id` only asks, to go on after a dropped connection.
   * The part that completes the file answers with its `upload`, the same as `POST /api/uploads`.
   */
  app.post('/api/uploads/parts', async (c) => {
    const body = await readJson(c)
    const started = uploads.begin({
      name: typeof body?.name === 'string' ? body.name : '',
      mimeType: typeof body?.mimeType === 'string' ? body.mimeType : null,
      size: typeof body?.size === 'number' ? body.size : NaN,
    })
    return c.json(started, 201)
  })

  app.get('/api/uploads/parts/:id', async (c) => takePart(c.req.param('id'), 0, new Uint8Array()))

  app.post('/api/uploads/parts/:id', async (c) => {
    const offset = c.req.query('offset') ?? ''
    if (!/^\d+$/.test(offset)) return c.json({ error: 'offset must be a number of bytes.' }, 400)
    const tooBig = () => c.json({ error: 'That part is too large.' }, 413)
    if (Number(c.req.header('content-length') ?? 0) > MAX_PART_BYTES) return tooBig()
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (bytes.byteLength > MAX_PART_BYTES) return tooBig()
    return takePart(c.req.param('id'), Number(offset), bytes)
  })

  async function takePart(id: string, offset: number, bytes: Uint8Array) {
    const status = await uploads.append(id, offset, bytes)
    if (status.upload) uploadedImages.prepare(id)
    return Response.json({ ...status, images: true })
  }

  /** Removes a file from the composer before it was sent, or while it is on its way. A sent file stays: 409. */
  app.delete('/api/uploads/:id', (c) => {
    uploads.discard(c.req.param('id'))
    return c.json({ ok: true })
  })

  /** An attachment as it was sent. `?size=small` is enough for a tile: a big image comes scaled down. */
  app.get('/api/attachments/:id', async (c) => {
    const id = c.req.param('id')
    const small = c.req.query('size') === 'small' ? await uploadedImages.small(id) : null
    const image = small ?? attachments.file(id)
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
    if (!isImageType(found.mimeType)) {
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

/** One image of a message: what the model gets and, for an uploaded one, the original and the size it is shown at. */
type MessageImage = { turn: TurnImage; upload: UploadDTO | null; shown: ShownImage | null }

/** Files one message can carry (docs/plan/file-attachments.md §8 Q1). */
const MAX_FILES = 8

/** `attachment` with the name as an ASCII fallback and, for anything else, RFC 5987 UTF-8. */
export function contentDisposition(name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
