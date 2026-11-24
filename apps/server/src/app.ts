import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { cors } from 'hono/cors'
import { streamSSE, type SSEStreamingApi } from 'hono/streaming'
import type { Context } from 'hono'
import { existsSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { Database } from 'bun:sqlite'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createAdminGate, isLocalRequest, type AdminCodeNotice, type AdminGate } from './admin.ts'
import { HttpError, createAgent, expandHome, type Agent } from './agent.ts'
import {
  createProject,
  createSession,
  deleteSession,
  getProject,
  getSession,
  issuePairingCode,
  listMessages,
  listProjects,
  openDatabase,
  renameSession,
  setSessionApprovalMode,
  setSessionWake,
  setTrustPairedDevices,
  trustsPairedDevices,
} from './db.ts'
import { approvalRank, isApprovalMode } from './permissions.ts'
import { gitBranch } from './git.ts'
import { listFolders, readSshHosts } from './folders.ts'
import {
  isValidHost,
  localTransport,
  RemoteError,
  resolveRemoteFolder,
  sshTransport,
  type Transport,
} from './remote.ts'
import { createModelService, isThinkingLevel, type ModelService } from './models.ts'
import { createAttachmentStore, type AttachmentStore } from './attachments.ts'
import { createHub, type Hub } from './hub.ts'
import { discoverPiSessions, syncSessionFromPiFile } from './pi-session-sync.ts'
import { createWaker, type Waker } from './wake.ts'
import { createScheduler, type Scheduler } from './scheduler.ts'
import { parseScheduleInput } from './schedule.ts'
import { createSchedule, deleteSchedule, getSchedule, listSchedules, setScheduleEnabled } from './schedule-store.ts'
import { getWake, getWakePolicy, listActivity, listWakes, saveWakePolicy } from './wake-store.ts'
import { parseWakePolicy, serverTimeZone } from './wake-policy.ts'
import { createTaskRunner, type TaskRunner } from './tasks.ts'
import { listTasks } from './task-store.ts'
import { createPusher, type PushMessage, type Pusher } from './push.ts'
import { mountDeviceAuth, readJsonBody as readJson, type DeviceEnv } from './device-auth.ts'
import { DEVICE_HEADER, readLinkedDevice } from './link-protocol.ts'
import {
  createWebhook,
  deleteWebhook,
  deliveryEvent,
  getWebhook,
  listWebhooks,
  MAX_WEBHOOK_BODY,
  recentDeliveries,
  recordDelivery,
  updateWebhook,
  verifyDelivery,
  WEBHOOK_RATE_PER_HOUR,
} from './webhooks.ts'
import { VERSION, type ApprovalMode, type DeviceDTO } from './types.ts'

type AppEnv = DeviceEnv

/**
 * How requests prove which paired device sent them. `cookie`: this server pairs browsers itself
 * (standalone). `link`: a terminal behind a hub; requests come only over the hub link, which names
 * the device in `x-agent-desk-device`.
 */
export type Identity = 'cookie' | 'link'

type BuildOptions = {
  db: Database
  hub: Hub
  agent: Agent
  waker: Waker
  scheduler: Scheduler
  tasks: TaskRunner
  pusher: Pusher
  models: ModelService
  attachments: AttachmentStore
  admin: AdminGate
  dataDir: string
  agentDir: string
  rotatePairingCode: () => string
  remoteTransport: (host: string) => Transport
  identity: Identity
}

export type CreateAppOptions = {
  dataDir: string
  /** Folder the first project points at when the database is new. */
  defaultWorkspace: string
  modelRuntime: ModelRuntime
  /** pi's config directory: credentials, settings, global skills and extensions. */
  agentDir: string
  extraModels?: Parameters<typeof createAgent>[0]['extraModels']
  pairingTtlMs?: number
  onPairingCode?: (code: string) => void
  /** A device that is not this machine asked for an admin action; print the code for the user. */
  onAdminCode?: (notice: AdminCodeNotice) => void
  /** How to reach an SSH host for remote projects. Defaults to OpenSSH; tests pass a local shell. */
  remoteTransport?: (host: string) => Transport
  /** `link` runs this desk as a hub's terminal: no pairing of its own. Default `cookie`. */
  identity?: Identity
  /** Where a chat's notification goes. Default: Web Push to this desk's paired devices. */
  notify?: (message: PushMessage) => void
}

export function createApp(options: CreateAppOptions) {
  const pairingTtlMs = options.pairingTtlMs ?? 10 * 60 * 1000
  const db = openDatabase(options.dataDir, options.defaultWorkspace)
  const hub = createHub()
  const attachments = createAttachmentStore(options.dataDir)
  const remoteTransport = options.remoteTransport ?? sshTransport
  const agent = createAgent({
    db,
    hub,
    modelRuntime: options.modelRuntime,
    agentDir: options.agentDir,
    attachments,
    extraModels: options.extraModels,
    // Late-bound: the scheduler and the task runner are made after the agent they serve.
    onSchedulesChanged: () => scheduler.changed(),
    startTask: (input) => tasks.start(input),
    remote: { transport: remoteTransport, sessionDir: join(options.dataDir, 'remote-sessions') },
  })

  const identity = options.identity ?? 'cookie'
  let pairingCode = ''
  const rotatePairingCode = () => {
    // A hub's terminal pairs no browsers; the hub does.
    if (identity === 'link') return ''
    pairingCode = issuePairingCode(db, pairingTtlMs)
    options.onPairingCode?.(pairingCode)
    return pairingCode
  }
  rotatePairingCode()

  const models = createModelService({
    modelRuntime: options.modelRuntime,
    agentDir: options.agentDir,
    extraModels: options.extraModels,
  })
  const admin = createAdminGate({
    onCode: (notice) => options.onAdminCode?.(notice),
    trusted: () => trustsPairedDevices(db),
  })
  const pusher = createPusher({ db, subject: process.env.AGENT_DESK_PUSH_SUBJECT })
  const notify =
    options.notify ??
    ((message: PushMessage) => {
      void pusher.notify(message).catch((error: unknown) => console.error('push failed', error))
    })
  const waker = createWaker({
    db,
    hub,
    agent,
    modelRuntime: options.modelRuntime,
    defaultModel: async () => (await models.listModels()).defaultModel,
    onNotified: (sessionId, batchId) => {
      const session = getSession(db, sessionId)
      const said = listMessages(db, sessionId).find(
        (message) => message.role === 'assistant' && message.wake?.batchId === batchId && message.content.trim(),
      )
      if (!session || !said) return
      notify({ title: session.title, body: plainPreview(said.content), sessionId, tag: sessionId })
    },
  })
  const tasks = createTaskRunner({ db, hub, enqueue: (input) => waker.enqueue(input) })
  const scheduler = createScheduler({ db, hub, waker, startTasks: () => tasks.pump() })

  const app = buildApp({
    db,
    hub,
    agent,
    waker,
    scheduler,
    tasks,
    pusher,
    models,
    attachments,
    admin,
    dataDir: options.dataDir,
    agentDir: options.agentDir,
    rotatePairingCode,
    remoteTransport,
    identity,
  })

  return {
    app,
    db,
    agent,
    waker,
    scheduler,
    tasks,
    pusher,
    getPairingCode: () => pairingCode,
    close: async () => {
      scheduler.dispose()
      await waker.dispose()
      // After the waker: interrupted tasks are recorded as events for the next start, not judged now.
      tasks.dispose()
      await agent.dispose()
      db.close()
    },
  }
}

export function buildApp(options: BuildOptions) {
  const { db, hub, agent, waker, scheduler, tasks, pusher, models, attachments, admin, remoteTransport, identity } =
    options
  /** Branches come from this machine's git; a remote folder has none here. */
  const branchOf = (project: { workspacePath: string; host: string | null }) =>
    project.host ? null : gitBranch(project.workspacePath)
  /** Open SSE streams per device, so revoking a device also cuts its live connections. */
  const streams = new Map<string, Set<() => void>>()
  const origins = (process.env.AGENT_DESK_ORIGINS ?? 'http://127.0.0.1:3100,http://localhost:3100')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  const app = new Hono<AppEnv>()

  app.use(
    '*',
    cors({
      origin: origins,
      credentials: true,
    }),
  )

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ error: err.message }, statusOf(err.status))
    }
    console.error(err)
    return c.json({ error: 'Something went wrong on the local server.' }, 500)
  })

  app.notFound((c) => c.json({ error: 'Not found.' }, 404))

  if (identity === 'cookie') {
    mountDeviceAuth(app, {
      db,
      admin,
      pusher,
      rotatePairingCode: options.rotatePairingCode,
      devicesChanged: () => hub.broadcast({ type: 'devices' }),
      closeStreams,
      profile,
      // Outside services sign their deliveries instead of holding a pairing cookie.
      isPublic: (path) => path.startsWith('/api/hooks/'),
    })
  } else {
    // Requests reach a terminal only through its hub link; the hub names the device that sent them.
    app.use('/api/*', async (c, next) => {
      if (c.req.path === '/api/health' || c.req.path.startsWith('/api/hooks/')) return next()
      const device = readLinkedDevice(c.req.header(DEVICE_HEADER))
      if (!device) return c.json({ error: 'This browser is not paired.' }, 401)
      c.set('device', device)
      await next()
    })
    app.get('/api/me', (c) => c.json(profile(c, c.get('device'))))
  }

  app.get('/api/health', (c) => c.json({ ok: true, service: 'agent-desk', version: VERSION }))

  app.get('/api/models', async (c) => c.json(await models.listModels()))

  app.get('/api/providers', async (c) => c.json({ providers: await models.listProviders() }))

  // Saving or removing a key changes what this machine can spend money on.
  app.put(
    '/api/providers/:id/key',
    admin.require((c) => `Save an API key for ${c.req.param('id')}`),
    async (c) => {
      const body = await readJson(c)
      const key = typeof body?.key === 'string' ? body.key.trim() : ''
      if (!key) return c.json({ error: 'Paste the API key first.' }, 400)
      if (key.length > 4096 || /\s/.test(key)) return c.json({ error: 'That does not look like an API key.' }, 400)
      await models.setApiKey(c.req.param('id'), key)
      hub.broadcast({ type: 'models' })
      return c.json({ ok: true })
    },
  )

  app.delete(
    '/api/providers/:id/key',
    admin.require((c) => `Remove the saved credential for ${c.req.param('id')}`),
    async (c) => {
      await models.removeCredential(c.req.param('id'))
      hub.broadcast({ type: 'models' })
      return c.json({ ok: true })
    },
  )

  // Which models the picker offers and which one is the default. Shared with the pi CLI.
  app.put('/api/models/enabled', async (c) => {
    const body = await readJson(c)
    const ids = body?.ids
    if (ids !== null && !(Array.isArray(ids) && ids.every((id) => typeof id === 'string'))) {
      return c.json({ error: 'Send a list of model ids, or null for all.' }, 400)
    }
    await models.setEnabledModels(ids)
    hub.broadcast({ type: 'models' })
    return c.json(await models.listModels())
  })

  app.put('/api/models/default', async (c) => {
    const body = await readJson(c)
    const id = typeof body?.id === 'string' ? body.id : ''
    if (!id) return c.json({ error: 'Pick a model.' }, 400)
    await models.setDefaultModel(id)
    hub.broadcast({ type: 'models' })
    return c.json(await models.listModels())
  })

  const syncDeps = {
    db,
    agentDir: options.agentDir,
    attachments,
    hub,
    isBusy: (id: string) => agent.isBusy(id),
    expandHome,
  }

  app.get('/api/projects', (c) => {
    discoverPiSessions(syncDeps)
    return c.json({ projects: listProjects(db).map((project) => ({ ...project, branch: branchOf(project) })) })
  })

  // The project picker browses folders before a project exists: on this machine, or on an SSH host.
  app.get('/api/folders', async (c) => {
    const host = c.req.query('host')?.trim() || null
    const path = c.req.query('path')?.trim() || '~'
    if (host && !isValidHost(host))
      return c.json({ error: 'Use an SSH host alias from ~/.ssh/config or user@host.' }, 400)
    if (path.length > 240) return c.json({ error: 'That path is too long.' }, 400)
    try {
      const transport = host ? remoteTransport(host) : localTransport()
      return c.json(await listFolders(transport, path))
    } catch (error) {
      const message = error instanceof RemoteError || error instanceof Error ? error.message : String(error)
      return c.json({ error: message }, 400)
    }
  })

  // Hosts from ~/.ssh/config, so the picker can offer them instead of asking for a name.
  app.get('/api/hosts', (c) =>
    c.json({ hosts: readSshHosts(join(homedir(), '.ssh', 'config')).filter((host) => isValidHost(host)) }),
  )

  // A project names a folder the agent can read, edit, and run commands in.
  app.post('/api/projects', admin.require('Add a project folder the agent can work in'), async (c) => {
    const body = await readJson(c)
    const name = clipText(body?.name, 80)
    const workspacePath = clipText(body?.workspacePath, 240)
    if (!name) return c.json({ error: 'Give the project a name.' }, 400)
    if (!workspacePath) return c.json({ error: 'Give the project a workspace path.' }, 400)
    const host = typeof body?.host === 'string' && body.host.trim() ? body.host.trim() : null
    if (host) {
      // A folder on an SSH host: check it is there and store the path the host resolves it to.
      if (!isValidHost(host)) return c.json({ error: 'Use an SSH host alias from ~/.ssh/config or user@host.' }, 400)
      if (!workspacePath.startsWith('/') && !workspacePath.startsWith('~')) {
        return c.json({ error: 'Use a full path on the host, such as ~/code/app or /srv/app.' }, 400)
      }
      let resolved: string
      try {
        resolved = await resolveRemoteFolder(remoteTransport(host), workspacePath)
      } catch (error) {
        const message = error instanceof RemoteError || error instanceof Error ? error.message : String(error)
        return c.json({ error: message }, 400)
      }
      const project = createProject(db, name, resolved, host)
      hub.broadcast({ type: 'projects' })
      return c.json({ project: { ...project, branch: null } }, 201)
    }
    const folder = expandHome(workspacePath)
    if (!isAbsolute(folder)) return c.json({ error: 'Use a full path, such as ~/code/app or /Users/me/app.' }, 400)
    if (!existsSync(folder) || !statSync(folder).isDirectory()) {
      return c.json({ error: `There is no folder at ${workspacePath} on the server machine.` }, 400)
    }
    const project = createProject(db, name, workspacePath)
    discoverPiSessions(syncDeps)
    hub.broadcast({ type: 'projects' })
    return c.json({ project: { ...project, branch: branchOf(project) } }, 201)
  })

  app.get('/api/projects/:id/commands', async (c) => {
    const project = getProject(db, c.req.param('id'))
    if (!project) return c.json({ error: 'Project not found.' }, 404)
    return c.json({ commands: await agent.listCommands(project.workspacePath, project.host) })
  })

  app.get('/api/sessions', (c) => c.json({ sessions: discoverPiSessions(syncDeps) }))

  app.post('/api/sessions', async (c) => {
    const body = await readJson(c)
    const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
    if (!getProject(db, projectId)) return c.json({ error: 'Project not found.' }, 404)
    let approvalMode: ApprovalMode = 'ask'
    if (body?.approvalMode !== undefined) {
      if (!isApprovalMode(body.approvalMode)) {
        return c.json({ error: 'approvalMode must be ask, auto, or full.' }, 400)
      }
      approvalMode = body.approvalMode
    }
    if (approvalRank(approvalMode) > approvalRank('ask')) {
      const denied = await admin.verify(c, describeApprovalAction(approvalMode))
      if (denied) return denied
    }
    const title = clipText(body?.title, 120) ?? 'New chat'
    const session = createSession(db, projectId, title, approvalMode)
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
      if (approvalRank(nextApproval) > approvalRank(existing.approvalMode)) {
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
    if (!getSession(db, id)) return c.json({ error: 'Session not found.' }, 404)
    await agent.closeSession(id)
    tasks.discardSession(id)
    const removed = deleteSession(db, id)
    if (removed) {
      attachments.remove(removed.attachments)
      if (removed.piSessionFile) rmSync(removed.piSessionFile, { force: true })
    }
    hub.broadcast({ type: 'session-deleted', sessionId: id })
    return c.json({ ok: true })
  })

  app.get('/api/sessions/:id/messages', (c) => {
    const existing = getSession(db, c.req.param('id'))
    if (!existing) return c.json({ error: 'Session not found.' }, 404)
    syncSessionFromPiFile(syncDeps, existing.id)
    const session = getSession(db, existing.id) ?? existing
    return c.json({ session, messages: listMessages(db, session.id) })
  })

  app.post('/api/sessions/:id/messages', async (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    const body = await readJson(c)
    const images = attachments.parse(body?.images)
    const raw = typeof body?.content === 'string' ? body.content.trim() : ''
    if (raw.length > 8000) return c.json({ error: 'That message is too long.' }, 400)
    if (!raw && images.length === 0) return c.json({ error: 'Write a message first.' }, 400)
    const model = typeof body?.model === 'string' ? body.model : ''
    if (!model) return c.json({ error: 'Pick a model first.' }, 400)
    const thinkingLevel = body?.thinkingLevel
    if (thinkingLevel !== undefined && !isThinkingLevel(thinkingLevel)) {
      return c.json({ error: 'Unknown thinking level.' }, 400)
    }
    const saved = await attachments.save(images)
    try {
      return c.json(agent.startTurn(session.id, raw, model, images, saved, thinkingLevel), 202)
    } catch (error) {
      attachments.remove(saved)
      throw error
    }
  })

  app.get('/api/attachments/:id', (c) => {
    const found = attachments.file(c.req.param('id'))
    if (!found) return c.json({ error: 'Not found.' }, 404)
    return new Response(found.handle, {
      headers: {
        'content-type': found.mimeType,
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      },
    })
  })

  app.post('/api/sessions/:id/abort', async (c) => c.json(await agent.abort(c.req.param('id'))))

  /**
   * Hands this chat a background event, as a scheduler or webhook later will. The model decides whether
   * it is worth saying; nothing is written to the chat when it is not. Spends model tokens, so devices
   * other than this machine need an admin code.
   */
  app.post(
    '/api/sessions/:id/wake',
    admin.require('Wake a chat with a test event (the model may answer in it)'),
    async (c) => {
      const session = getSession(db, c.req.param('id'))
      if (!session) return c.json({ error: 'Session not found.' }, 404)
      const body = await readJson(c)
      const summary = clipText(body?.summary, 500)
      if (!summary) return c.json({ error: 'Describe the event in a summary of up to 500 characters.' }, 400)
      const payload = body?.payload
      if (payload !== undefined && JSON.stringify(payload).length > 8000) {
        return c.json({ error: 'The payload is too large.' }, 400)
      }
      let dedupeKey: string | undefined
      if (body?.dedupeKey !== undefined) {
        dedupeKey = clipText(body.dedupeKey, 200) ?? undefined
        if (!dedupeKey) return c.json({ error: 'dedupeKey must be a short string.' }, 400)
      }
      let expiresAt: number | null = null
      if (body?.expiresInMs !== undefined) {
        const ms = body.expiresInMs
        if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
          return c.json({ error: 'expiresInMs must be a positive number.' }, 400)
        }
        expiresAt = Date.now() + ms
      }
      if (body?.urgent !== undefined && typeof body.urgent !== 'boolean') {
        return c.json({ error: 'urgent must be true or false.' }, 400)
      }
      const result = waker.enqueue({
        sessionId: session.id,
        source: 'manual',
        summary,
        payload,
        dedupeKey,
        expiresAt,
        urgent: body?.urgent === true,
      })
      return c.json(result, result.created ? 202 : 200)
    },
  )

  app.get('/api/sessions/:id/wakes', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    return c.json({ wakes: listWakes(db, session.id) })
  })

  app.post('/api/wakes/:id/cancel', (c) => {
    if (!getWake(db, c.req.param('id'))) return c.json({ error: 'Wake event not found.' }, 404)
    const wake = waker.cancel(c.req.param('id'))
    if (!wake) return c.json({ error: 'That event is not waiting anymore.' }, 409)
    return c.json({ wake })
  })

  app.get('/api/sessions/:id/context', async (c) => c.json({ usage: await agent.contextUsage(c.req.param('id')) }))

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

  /** What background events did lately, across chats: held, dropped, silent, said. */
  app.get('/api/wakes', (c) => c.json({ wakes: listActivity(db) }))

  // Webhooks: outside services post events for one chat. Creating one opens a door from outside,
  // so devices other than this machine need an admin code.
  app.get('/api/webhooks', (c) => c.json({ webhooks: listWebhooks(db) }))

  app.post('/api/webhooks', admin.require('Create a webhook that outside services can post to'), async (c) => {
    const body = await readJson(c)
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    if (!getSession(db, sessionId)) return c.json({ error: 'Pick the chat it wakes.' }, 400)
    const name = clipText(body?.name, 80)
    if (!name) return c.json({ error: 'Give the webhook a short name, such as "GitHub CI".' }, 400)
    if (body?.urgent !== undefined && typeof body.urgent !== 'boolean')
      return c.json({ error: 'urgent must be true or false.' }, 400)
    const created = createWebhook(db, { sessionId, name, urgent: body?.urgent === true }, Date.now())
    if (typeof created === 'string') return c.json({ error: created }, 409)
    hub.broadcast({ type: 'webhooks' })
    return c.json(created, 201)
  })

  app.patch('/api/webhooks/:id', async (c) => {
    if (!getWebhook(db, c.req.param('id'))) return c.json({ error: 'Webhook not found.' }, 404)
    const body = await readJson(c)
    const changes: { enabled?: boolean; urgent?: boolean } = {}
    for (const key of ['enabled', 'urgent'] as const) {
      if (body?.[key] === undefined) continue
      if (typeof body[key] !== 'boolean') return c.json({ error: `${key} must be true or false.` }, 400)
      changes[key] = body[key] as boolean
    }
    if (!Object.keys(changes).length) return c.json({ error: 'Send enabled or urgent.' }, 400)
    const webhook = updateWebhook(db, c.req.param('id'), changes)
    hub.broadcast({ type: 'webhooks' })
    return c.json({ webhook })
  })

  app.delete('/api/webhooks/:id', (c) => {
    if (!deleteWebhook(db, c.req.param('id'))) return c.json({ error: 'Webhook not found.' }, 404)
    hub.broadcast({ type: 'webhooks' })
    return c.json({ ok: true })
  })

  /**
   * Where outside services deliver. Signed with the hook's secret (see `verifyDelivery`). Unknown,
   * switched off and badly signed all look the same from outside.
   */
  app.post('/api/hooks/:id', async (c) => {
    const declared = Number(c.req.header('content-length') ?? 0)
    if (declared > MAX_WEBHOOK_BODY) return c.json({ error: 'Too large.' }, 413)
    const body = new Uint8Array(await c.req.arrayBuffer())
    if (body.length > MAX_WEBHOOK_BODY) return c.json({ error: 'Too large.' }, 413)
    const headers = c.req.raw.headers
    const hook = verifyDelivery(db, c.req.param('id'), headers, body)
    if (!hook) return c.json({ error: 'Not accepted.' }, 401)
    const now = Date.now()
    if (recentDeliveries(db, hook.id, now) >= WEBHOOK_RATE_PER_HOUR) {
      return c.json({ error: `More than ${WEBHOOK_RATE_PER_HOUR} deliveries in an hour.` }, 429)
    }
    const { event, created } = waker.enqueue(deliveryEvent(hook, headers, body, now))
    recordDelivery(db, hook.id, now)
    hub.broadcast({ type: 'webhooks' })
    return c.json({ ok: true, duplicate: !created, id: event.id }, created ? 202 : 200)
  })

  // Background tasks: commands the user approved in a chat, and scheduled checks.
  app.get('/api/tasks', (c) => c.json({ tasks: listTasks(db) }))

  app.post('/api/tasks/:id/cancel', (c) => {
    const task = tasks.cancel(c.req.param('id'))
    if (!task) return c.json({ error: 'That task is not running.' }, 409)
    return c.json({ task })
  })

  /** Every chat's reminders and check-ins, soonest first. */
  app.get('/api/schedules', (c) => c.json({ schedules: listSchedules(db) }))

  app.get('/api/sessions/:id/schedules', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    return c.json({ schedules: listSchedules(db, session.id) })
  })

  /** Same shape the agent's create_schedule tool takes; times are in the background-updates time zone. */
  app.post('/api/sessions/:id/schedules', async (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    const parsed = parseScheduleInput(await readJson(c), { timeZone: getWakePolicy(db).timeZone, now: Date.now() })
    if (typeof parsed === 'string') return c.json({ error: parsed }, 400)
    if (parsed.command) {
      // A command that runs unattended is approved in the chat, where the agent asks for it.
      return c.json(
        { error: 'Ask the agent in the chat for a scheduled check; it will ask you to approve the command.' },
        400,
      )
    }
    const schedule = createSchedule(db, { sessionId: session.id, ...parsed, createdBy: 'user' }, Date.now())
    if (typeof schedule === 'string') return c.json({ error: schedule }, 409)
    scheduler.changed()
    return c.json({ schedule }, 201)
  })

  app.patch('/api/schedules/:id', async (c) => {
    const body = await readJson(c)
    if (typeof body?.enabled !== 'boolean') return c.json({ error: 'Send enabled: true or false.' }, 400)
    const schedule = setScheduleEnabled(db, c.req.param('id'), body.enabled, Date.now())
    if (schedule === null) return c.json({ error: 'Schedule not found.' }, 404)
    if (typeof schedule === 'string') return c.json({ error: schedule }, 409)
    scheduler.changed()
    return c.json({ schedule })
  })

  app.delete('/api/schedules/:id', (c) => {
    if (!deleteSchedule(db, c.req.param('id'))) return c.json({ error: 'Schedule not found.' }, 404)
    scheduler.changed()
    return c.json({ ok: true })
  })

  /** Fires an active schedule now, to try it out. Its regular runs stay as they were. */
  app.post('/api/schedules/:id/run', (c) => {
    if (!getSchedule(db, c.req.param('id'))) return c.json({ error: 'Schedule not found.' }, 404)
    const result = scheduler.runNow(c.req.param('id'))
    if (!result) return c.json({ error: 'Resume the schedule first.' }, 409)
    return c.json(result, 202)
  })

  /**
   * Personal mode: trust every paired device for admin actions. Only a browser on the server
   * machine may turn it on, so a stolen cookie cannot switch the gate off; any device may turn it off.
   */
  app.get('/api/security', (c) => c.json({ trustPairedDevices: trustsPairedDevices(db) }))

  app.put('/api/security', async (c) => {
    const body = await readJson(c)
    if (typeof body?.trustPairedDevices !== 'boolean') {
      return c.json({ error: 'trustPairedDevices must be true or false.' }, 400)
    }
    const next = body.trustPairedDevices
    if (next && !trustsPairedDevices(db) && !isLocalRequest(c)) {
      return c.json({ error: 'Turn this on from a browser on the server machine.' }, 403)
    }
    setTrustPairedDevices(db, next)
    hub.broadcast({ type: 'security' })
    return c.json({ trustPairedDevices: next })
  })

  /** Rules for background updates: master switch, quiet hours, limits. */
  app.get('/api/wake-policy', (c) => c.json({ policy: getWakePolicy(db), serverTimeZone: serverTimeZone() }))

  app.put('/api/wake-policy', async (c) => {
    const parsed = parseWakePolicy(await readJson(c), getWakePolicy(db))
    if (typeof parsed === 'string') return c.json({ error: parsed }, 400)
    saveWakePolicy(db, parsed)
    waker.rulesChanged()
    hub.broadcast({ type: 'wake-policy' })
    return c.json({ policy: parsed, serverTimeZone: serverTimeZone() })
  })

  app.get('/api/sessions/:id/stream', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    return openStream(c, {
      initial: () => {
        syncSessionFromPiFile(syncDeps, session.id)
        return {
          event: 'snapshot',
          data: { session: getSession(db, session.id), messages: listMessages(db, session.id) },
        }
      },
      subscribe: (send) =>
        hub.subscribe(session.id, (event) =>
          // "message" is EventSource's default event, so named upserts use their own type.
          send(event.type === 'message' ? 'upsert' : event.type, event),
        ),
    })
  })

  /** Every paired browser listens here for changes that are not tied to one chat. */
  app.get('/api/events', (c) =>
    openStream(c, {
      initial: () => ({ event: 'hello', data: {} }),
      subscribe: (send) => hub.subscribeGlobal((event) => send(event.type, event)),
    }),
  )

  function profile(c: Context, device: DeviceDTO) {
    return {
      device,
      dataDir: options.dataDir,
      agentDir: options.agentDir,
      version: VERSION,
      /** This browser runs on the server machine, so admin actions need no code. */
      local: isLocalRequest(c),
      /** Paired devices are trusted for admin actions (personal mode). */
      trustPairedDevices: trustsPairedDevices(db),
    }
  }

  function closeStreams(deviceId: string) {
    for (const close of streams.get(deviceId) ?? []) close()
  }

  /**
   * One SSE response: an initial event, then whatever `subscribe` forwards, with a ping every 15s.
   * Writes are chained so events keep their order.
   */
  function openStream(
    c: Context<AppEnv>,
    source: {
      initial: () => { event: string; data: unknown }
      subscribe: (send: (event: string, data: unknown) => void) => () => void
    },
  ) {
    const deviceId = c.get('device').id
    return streamSSE(c, async (stream: SSEStreamingApi) => {
      let aborted = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const abort = new Promise<void>((resolve) => {
        stream.onAbort(() => {
          aborted = true
          if (timer) clearTimeout(timer)
          resolve()
        })
      })

      const close = () => stream.abort()
      let mine = streams.get(deviceId)
      if (!mine) streams.set(deviceId, (mine = new Set()))
      mine.add(close)

      let chain = Promise.resolve()
      const unsubscribe = source.subscribe((event, data) => {
        chain = chain
          .then(async () => {
            if (aborted) return
            await stream.writeSSE({ event, data: JSON.stringify(data) })
          })
          .catch(() => {
            aborted = true
          })
      })

      const sleepOrAbort = (ms: number) => {
        const timeout = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, ms)
        })
        return Promise.race([timeout, abort]).finally(() => {
          if (timer) clearTimeout(timer)
        })
      }

      try {
        const first = source.initial()
        await stream.writeSSE({ event: first.event, data: JSON.stringify(first.data) })
        while (!aborted) {
          await sleepOrAbort(15_000)
          if (aborted) break
          await stream.writeSSE({ event: 'ping', data: '{}' })
        }
      } finally {
        unsubscribe()
        mine.delete(close)
        if (mine.size === 0) streams.delete(deviceId)
      }
    })
  }

  return app
}

function statusOf(status: number): ContentfulStatusCode {
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 409 || status === 500) {
    return status
  }
  return 500
}

/** A notification line from Markdown: no markup, one line, short. */
export function plainPreview(markdown: string, max = 180) {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function clipText(value: unknown, max: number) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > max) return null
  return text
}

function describeApprovalAction(mode: ApprovalMode, title?: string) {
  const target = title ? ` in "${title}"` : ''
  return mode === 'full'
    ? `Grant Full access (run commands and edit any file without asking)${target}`
    : `Enable Auto-approve for safe workspace edits and commands${target}`
}
