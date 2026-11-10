import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { cors } from 'hono/cors'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { streamSSE } from 'hono/streaming'
import { join } from 'node:path'
import type { Database } from 'bun:sqlite'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { HttpError, createAgent, type Agent } from './agent.ts'
import {
  createProject,
  createSession,
  findDeviceByToken,
  getPendingDevice,
  getProject,
  getSession,
  hashesEqual,
  issuePairingCode,
  listMessages,
  listProjects,
  listSessions,
  normalizePairingCode,
  openDatabase,
  pairDevice,
  registerFailedAttempt,
  renameSession,
  revokeDevice,
  sha256,
  toDeviceDTO,
  touchDevice,
} from './db.ts'
import { createHub, type Hub } from './hub.ts'
import { VERSION, type DeviceDTO } from './types.ts'

const COOKIE = 'agent_desk_token'
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30

type AppEnv = {
  Variables: {
    device: DeviceDTO
  }
}

type BuildOptions = {
  db: Database
  hub: Hub
  agent: Agent
  dataDir: string
  rotatePairingCode: () => string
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
}

export function createApp(options: CreateAppOptions) {
  const pairingTtlMs = options.pairingTtlMs ?? 10 * 60 * 1000
  const db = openDatabase(options.dataDir, options.defaultWorkspace)
  const hub = createHub()
  const agent = createAgent({
    db,
    hub,
    modelRuntime: options.modelRuntime,
    agentDir: options.agentDir,
    sessionDir: join(options.dataDir, 'pi-sessions'),
    extraModels: options.extraModels,
  })

  let pairingCode = ''
  const rotatePairingCode = () => {
    pairingCode = issuePairingCode(db, pairingTtlMs)
    options.onPairingCode?.(pairingCode)
    return pairingCode
  }
  rotatePairingCode()

  const app = buildApp({
    db,
    hub,
    agent,
    dataDir: options.dataDir,
    rotatePairingCode,
  })

  return {
    app,
    db,
    agent,
    getPairingCode: () => pairingCode,
    close: async () => {
      await agent.dispose()
      db.close()
    },
  }
}

export function buildApp(options: BuildOptions) {
  const { db, hub, agent } = options
  const origins = (
    process.env.AGENT_DESK_ORIGINS ?? 'http://127.0.0.1:3000,http://localhost:3000'
  )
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

  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/health' || c.req.path === '/api/pair' || c.req.path === '/api/whoami') {
      return next()
    }
    const token = getCookie(c, COOKIE)
    if (!token) return c.json({ error: 'This browser is not paired.' }, 401)
    const row = findDeviceByToken(db, token)
    if (!row) return c.json({ error: 'This browser is not paired.' }, 401)
    const lastSeenAt = touchDevice(db, row.id)
    c.set('device', toDeviceDTO(row, lastSeenAt))
    await next()
  })

  app.get('/api/health', (c) => c.json({ ok: true, service: 'agent-desk', version: VERSION }))

  app.get('/api/whoami', (c) => {
    const token = getCookie(c, COOKIE)
    const row = token ? findDeviceByToken(db, token) : null
    if (!row) return c.json({ paired: false })
    const lastSeenAt = touchDevice(db, row.id)
    return c.json({
      paired: true,
      device: toDeviceDTO(row, lastSeenAt),
      dataDir: options.dataDir,
      version: VERSION,
    })
  })

  app.post('/api/pair', async (c) => {
    const body = await readJson(c)
    const code = typeof body?.code === 'string' ? body.code : ''
    const label = cleanLabel(body?.label)
    const pending = getPendingDevice(db)
    if (!pending?.pairing_code_hash || pending.pairing_expires_at == null) {
      options.rotatePairingCode()
      return c.json(
        { error: 'No pairing code is active. A new one was printed in the server terminal.' },
        401,
      )
    }
    if (pending.pairing_expires_at <= Date.now()) {
      options.rotatePairingCode()
      return c.json({ error: 'That code expired. A new one is in the server terminal.' }, 401)
    }

    const normalized = normalizePairingCode(code)
    const matches = hashesEqual(sha256(normalized), pending.pairing_code_hash)
    if (!matches) {
      const attempts = pending.pairing_attempts + 1
      if (attempts >= 5) {
        options.rotatePairingCode()
        return c.json({ error: 'Too many attempts. A new code is in the server terminal.' }, 401)
      }
      registerFailedAttempt(db, pending.id)
      return c.json({ error: 'That code did not match.' }, 401)
    }

    const token = randomBytes(32).toString('base64url')
    const pairedAt = pairDevice(db, pending.id, label, token)
    options.rotatePairingCode()
    setCookie(c, COOKIE, token, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: COOKIE_MAX_AGE,
    })
    return c.json({
      device: { id: pending.id, label, pairedAt, lastSeenAt: pairedAt },
    })
  })

  app.post('/api/logout', (c) => {
    revokeDevice(db, c.get('device').id)
    deleteCookie(c, COOKIE, { path: '/' })
    options.rotatePairingCode()
    return c.json({ ok: true })
  })

  app.get('/api/me', (c) =>
    c.json({
      device: c.get('device'),
      dataDir: options.dataDir,
      version: VERSION,
    }),
  )

  app.get('/api/models', async (c) => c.json(await agent.listModels()))

  app.get('/api/projects', (c) => c.json({ projects: listProjects(db) }))

  app.post('/api/projects', async (c) => {
    const body = await readJson(c)
    const name = clipText(body?.name, 80)
    const workspacePath = clipText(body?.workspacePath, 240)
    if (!name) return c.json({ error: 'Give the project a name.' }, 400)
    if (!workspacePath) return c.json({ error: 'Give the project a workspace path.' }, 400)
    return c.json({ project: createProject(db, name, workspacePath) }, 201)
  })

  app.get('/api/sessions', (c) => c.json({ sessions: listSessions(db) }))

  app.post('/api/sessions', async (c) => {
    const body = await readJson(c)
    const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
    if (!getProject(db, projectId)) return c.json({ error: 'Project not found.' }, 404)
    const title = clipText(body?.title, 120) ?? 'New chat'
    return c.json({ session: createSession(db, projectId, title) }, 201)
  })

  app.patch('/api/sessions/:id', async (c) => {
    const existing = getSession(db, c.req.param('id'))
    if (!existing) return c.json({ error: 'Session not found.' }, 404)
    const body = await readJson(c)
    const title = clipText(body?.title, 120)
    if (!title) return c.json({ error: 'Give the session a title.' }, 400)
    return c.json({ session: renameSession(db, existing.id, title) })
  })

  app.get('/api/sessions/:id/messages', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    return c.json({ session, messages: listMessages(db, session.id) })
  })

  app.post('/api/sessions/:id/messages', async (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Session not found.' }, 404)
    const body = await readJson(c)
    const content = clipText(body?.content, 8000)
    if (!content) return c.json({ error: 'Write a message first.' }, 400)
    const model = typeof body?.model === 'string' ? body.model : ''
    if (!model) return c.json({ error: 'Pick a model first.' }, 400)
    return c.json(agent.startTurn(session.id, content, model), 202)
  })

  app.post('/api/sessions/:id/abort', async (c) => c.json(await agent.abort(c.req.param('id'))))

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

    return streamSSE(c, async (stream) => {
      let aborted = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const abort = new Promise<void>((resolve) => {
        stream.onAbort(() => {
          aborted = true
          if (timer) clearTimeout(timer)
          resolve()
        })
      })

      let chain = Promise.resolve()
      const unsubscribe = hub.subscribe(session.id, (event) => {
        chain = chain
          .then(async () => {
            if (aborted) return
            // "message" is EventSource's default event, so named upserts use their own type.
            const name = event.type === 'message' ? 'upsert' : event.type
            await stream.writeSSE({ event: name, data: JSON.stringify(event) })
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
        await stream.writeSSE({
          event: 'snapshot',
          data: JSON.stringify({
            session: getSession(db, session.id),
            messages: listMessages(db, session.id),
          }),
        })
        while (!aborted) {
          await sleepOrAbort(15_000)
          if (aborted) break
          await stream.writeSSE({ event: 'ping', data: '{}' })
        }
      } finally {
        unsubscribe()
      }
    })
  })

  return app
}

function statusOf(status: number): ContentfulStatusCode {
  if (status === 400 || status === 401 || status === 404 || status === 409 || status === 500) {
    return status
  }
  return 500
}

async function readJson(c: { req: { json: () => Promise<unknown> } }) {
  try {
    const value = await c.req.json()
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return value as Record<string, unknown>
  } catch {
    return null
  }
}

function clipText(value: unknown, max: number) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > max) return null
  return text
}

function cleanLabel(value: unknown) {
  if (typeof value !== 'string') return 'Browser'
  const label = value.trim().slice(0, 60)
  return label || 'Browser'
}
