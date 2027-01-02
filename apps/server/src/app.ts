import { join } from 'node:path'
import { Hono, type Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { cors } from 'hono/cors'
import type { Database } from 'bun:sqlite'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createPluginInstaller, type PluginInstaller } from './agent-plugins/install.ts'
import { createHookMonitor, type HookMonitor } from './agent-plugins/monitor.ts'
import { createPluginRegistry, type PluginRegistry } from './agent-plugins/registry.ts'
import { HttpError } from './http/errors.ts'
import { createRuntimes, type Runtimes } from './runtimes/runtimes.ts'
import { createPiRuntime, type PiRuntimeOptions } from './runtimes/pi/pi-runtime.ts'
import { createCodexRuntime } from './runtimes/codex/codex-runtime.ts'
import { createAdminGate, isLocalRequest, type AdminCodeNotice, type AdminGate } from './auth/admin.ts'
import { mountAccountAuth, type PasswordResetNotice } from './auth/account-auth.ts'
import { trustsPairedDevices } from './auth/device-store.ts'
import { mountSecurityRoutes } from './auth/routes.ts'
import { createAttachmentStore, type AttachmentStore } from './chat/attachments.ts'
import { createUploadStore, type UploadStore } from './chat/uploads.ts'
import { mountChangeRoutes } from './changes/routes.ts'
import type { GitHubFetch } from './github/github-api.ts'
import { createGitHubAccounts, mountGitHubAccountRoutes, type GitHubAppConfig } from './github/account.ts'
import { mountGitHubRoutes } from './github/routes.ts'
import { createSecretBox } from './github/secret-box.ts'
import { mountNativeSessions } from './chat/native-sessions.ts'
import { mountChatRoutes } from './chat/routes.ts'
import { createSideChat, mountSideChatRoutes, type SideChat } from './chat/side-chat.ts'
import { findWakeReply, getSession } from './chat/session-store.ts'
import { createWorktreeManager, type WorktreeManager } from './chat/worktree-manager.ts'
import { WorktreeError } from './projects/worktrees.ts'
import { mountWorktreeRoutes } from './chat/worktree-routes.ts'
import { openDatabase } from './db/database.ts'
import { createHub, type Hub } from './events/hub.ts'
import type { AppEnv, Services } from './http/context.ts'
import { allowedOrigins } from './http/ports.ts'
import { createStreams } from './http/streams.ts'
import { DEVICE_HEADER, readLinkedDevice } from './link/protocol.ts'
import { createModelService, type ModelService } from './models/models.ts'
import { mountModelRoutes } from './models/routes.ts'
import { createVideoModels, type VideoModels } from './video/video-models.ts'
import { mountAgentPluginRoutes } from './plugins/agent-plugins-routes.ts'
import { createMcpService, type McpService } from './plugins/mcp.ts'
import { createMcpOAuthService, MCP_OAUTH_CALLBACK_PATH, type McpOAuthService } from './plugins/mcp-oauth.ts'
import { mountPluginRoutes } from './plugins/routes.ts'
import { mountRichReplyRoutes } from './runtimes/pi/intelligent-ui.ts'
import { createSkillService, type SkillService } from './plugins/skills.ts'
import { expandHome } from './projects/folders.ts'
import { mountProjectRoutes } from './projects/routes.ts'
import { createPusher, plainPreview, type PushMessage, type Pusher } from './push/push.ts'
import { createTurnNotifier } from './push/turn-notify.ts'
import { mountScheduleRoutes } from './schedule/routes.ts'
import { createScheduler, type Scheduler } from './schedule/scheduler.ts'
import { mountShellRoutes } from './shells/routes.ts'
import { createShellManager, type ShellManager, type ShellOptions } from './shells/shells.ts'
import { mountTaskRoutes } from './tasks/routes.ts'
import { createTaskRunner, type TaskRunner } from './tasks/tasks.ts'
import { mountWakeRoutes } from './wake/routes.ts'
import { createWaker, type Waker } from './wake/wake.ts'
import { VERSION, type DeviceDTO } from './types.ts'
import { deskEnv } from './desk-env.ts'

/**
 * One desk: opens the database, makes each feature's service, and mounts each feature's routes
 * (`<feature>/routes.ts`). `index.ts` runs it standalone or as a hub's terminal; the hub itself is
 * `link/gateway.ts`.
 */
/**
 * How requests prove which paired device sent them. `cookie`: this server pairs browsers itself
 * (standalone). `link`: a terminal behind a hub; requests come only over the hub link, which names
 * the device in `x-agent-desk-device`.
 */
export type Identity = 'cookie' | 'link'

type BuildOptions = {
  db: Database
  hub: Hub
  agent: Runtimes
  sideChat: SideChat
  waker: Waker
  scheduler: Scheduler
  tasks: TaskRunner
  pusher: Pusher
  models: ModelService
  videoModels: VideoModels
  mcp: McpService
  mcpOAuth: McpOAuthService
  skills: SkillService
  pluginRegistry: PluginRegistry
  pluginInstaller: PluginInstaller
  hookMonitor: HookMonitor
  attachments: AttachmentStore
  uploads: UploadStore
  admin: AdminGate
  dataDir: string
  agentDir: string
  publicUrl?: string
  onPasswordResetCode?: (notice: PasswordResetNotice) => void
  identity: Identity
  shells: ShellManager
  worktrees: WorktreeManager
  /** Calls GitHub's API for a chat's pull request. Tests pass a fake. */
  githubFetch?: GitHubFetch
  /** The GitHub App accounts link with; undefined reads `AGENT_DESK_GITHUB_APP_*`. Tests pass one. */
  githubApp?: GitHubAppConfig | null
}

export type CreateAppOptions = {
  dataDir: string
  /** Folder the first project points at when the database is new. */
  defaultWorkspace: string
  modelRuntime: ModelRuntime
  /** pi's config directory: credentials, settings, global skills and extensions. */
  agentDir: string
  extraModels?: PiRuntimeOptions['extraModels']
  publicUrl?: string
  onPasswordResetCode?: (notice: PasswordResetNotice) => void
  /** A device that is not this machine asked for an admin action; print the code for the user. */
  onAdminCode?: (notice: AdminCodeNotice) => void
  /** `link` runs this desk as a hub's terminal: no account auth of its own. Default `cookie`. */
  identity?: Identity
  /**
   * The hub's public redirect URI for MCP sign-ins on this terminal (`mcpOAuthCallbackUrl` in
   * `link/terminal-link.ts`), or null for the loopback one. Asked at each sign-in.
   */
  mcpOAuthCallbackUrl?: () => string | null
  /** Where a chat's notification goes. Default: Web Push to this desk's signed-in sessions. */
  notify?: (message: PushMessage) => void
  /** Terminals: shell command, idle timeout, and so on. Tests use a plain `/bin/sh`. */
  shells?: Omit<ShellOptions, 'onChange'>
  /** How to start Codex. Default: `AGENT_DESK_CODEX_BIN`, or the `codex` on this machine; tests pass a fake. */
  codexCommand?: string[] | null
  /** Isolated protocol fixtures only until real account switching is verified. */
  codexHistory?: boolean
  /** Grace period before unloading idle in-memory Pi sessions with no subscribers. Default 60s. */
  idleUnloadMs?: number
  /** Turns shorter than this do not notify when they finish. Default 10s; tests shorten it. */
  shortTurnMs?: number
  /** Calls GitHub's API for a chat's pull request. Default: `fetch`; tests pass a fake. */
  githubFetch?: GitHubFetch
  /** The GitHub App accounts link with. Default: `AGENT_DESK_GITHUB_APP_*`; tests pass one. */
  githubApp?: GitHubAppConfig | null
}

export function createApp(options: CreateAppOptions) {
  const db = openDatabase(options.dataDir, options.defaultWorkspace)
  const hub = createHub()
  const attachments = createAttachmentStore(options.dataDir)
  const uploads = createUploadStore(db, options.dataDir)
  // Drafts nobody sent: once at start, then hourly. A failure is logged and tried again next hour.
  const pruneUploads = () => {
    try {
      uploads.prune()
    } catch (error) {
      console.error('could not prune uploads', error)
    }
  }
  pruneUploads()
  const pruneTimer = setInterval(pruneUploads, 60 * 60 * 1000)
  pruneTimer.unref?.()
  // Late-bound like the rest: the pusher is made below, and a turn only signals once it is running.
  let notifyUser: (message: PushMessage) => void = () => {}
  const turnNotifier = createTurnNotifier({
    db,
    notify: (message) => notifyUser(message),
    shortTurnMs: options.shortTurnMs,
  })
  const pluginRegistry = createPluginRegistry({ agentDir: options.agentDir })
  const pluginInstaller = createPluginInstaller({ registry: pluginRegistry })
  const hookMonitor = createHookMonitor(options.agentDir)
  const videoModels = createVideoModels({
    db,
    modelRuntime: options.modelRuntime,
    extraModels: options.extraModels,
  })
  const pi = createPiRuntime({
    db,
    hub,
    modelRuntime: options.modelRuntime,
    agentDir: options.agentDir,
    attachments,
    uploads,
    extraModels: options.extraModels,
    idleUnloadMs: options.idleUnloadMs,
    pluginRegistry,
    hookMonitor,
    listModels: () => models.listModels(),
    // Late-bound: the scheduler and the task runner are made after the agent they serve.
    onSchedulesChanged: () => scheduler.changed(),
    startTask: (input) => tasks.start(input),
    videoModel: () => videoModels.active(),
    onTurnSignal: (signal) => turnNotifier.signal(signal),
  })
  const codex = createCodexRuntime({
    db,
    hub,
    attachments,
    uploads,
    command: options.codexCommand,
    history:
      options.codexHistory ??
      (deskEnv().AGENT_DESK_DEMO === '1' &&
        deskEnv().AGENT_DESK_CODEX_HISTORY === '1' &&
        Boolean(deskEnv().AGENT_DESK_CODEX_BIN?.trim())),
    onTurnSignal: (signal) => turnNotifier.signal(signal),
  })
  const agent = createRuntimes(db, [pi, codex])

  const identity = options.identity ?? 'cookie'

  const models = createModelService({
    modelRuntime: options.modelRuntime,
    agentDir: options.agentDir,
    extraModels: options.extraModels,
  })
  // Late-bound, like the agent's other services: the hub is created above, the routes below.
  const mcpOAuth = createMcpOAuthService({
    agentDir: options.agentDir,
    onChange: () => hub.broadcast({ type: 'plugins' }),
    callbackUrl: options.mcpOAuthCallbackUrl,
  })
  const mcp = createMcpService({
    agentDir: options.agentDir,
    signedIn: (cwd, name) => mcpOAuth.signedIn(cwd, name),
    pluginRegistry,
  })
  const skills = createSkillService({ agentDir: options.agentDir, pluginRegistry })
  const admin = createAdminGate({
    onCode: (notice) => options.onAdminCode?.(notice),
    trusted: () => trustsPairedDevices(db),
  })
  const pusher = createPusher({ db, subject: deskEnv().AGENT_DESK_PUSH_SUBJECT })
  const notify =
    options.notify ??
    ((message: PushMessage) => {
      void pusher.notify(message).catch((error: unknown) => console.error('push failed', error))
    })
  notifyUser = notify
  const waker = createWaker({
    db,
    hub,
    agent,
    pi,
    modelRuntime: options.modelRuntime,
    defaultModel: async () => (await models.listModels()).defaultModel,
    onNotified: (sessionId, batchId) => {
      const session = getSession(db, sessionId)
      const said = findWakeReply(db, sessionId, batchId)
      if (!session || !said) return
      notify({
        kind: 'wake',
        title: session.title,
        body: plainPreview(said.content),
        sessionId,
        tag: `session:${sessionId}`,
      })
    },
  })
  const tasks = createTaskRunner({ db, hub, enqueue: (input) => waker.enqueue(input) })
  const scheduler = createScheduler({ db, hub, waker, startTasks: () => tasks.pump() })
  const shells = createShellManager({ ...options.shells, onChange: () => hub.broadcast({ type: 'shells' }) })
  const worktrees = createWorktreeManager({ db, hub, agent, shells, dataDir: options.dataDir })

  const sideChat = createSideChat(db, pi, options.modelRuntime)
  const app = buildApp({
    db,
    hub,
    agent,
    sideChat,
    waker,
    scheduler,
    tasks,
    pusher,
    models,
    videoModels,
    mcp,
    mcpOAuth,
    skills,
    pluginRegistry,
    pluginInstaller,
    hookMonitor,
    attachments,
    uploads,
    admin,
    dataDir: options.dataDir,
    agentDir: options.agentDir,
    publicUrl: options.publicUrl,
    onPasswordResetCode: options.onPasswordResetCode,
    identity,
    shells,
    worktrees,
    githubFetch: options.githubFetch,
    githubApp: options.githubApp,
  })

  return {
    app,
    db,
    agent,
    waker,
    scheduler,
    tasks,
    pusher,
    shells,
    worktrees,
    close: async () => {
      clearInterval(pruneTimer)
      sideChat.dispose()
      pluginInstaller.dispose()
      await shells.dispose()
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
  const {
    db,
    hub,
    agent,
    waker,
    scheduler,
    tasks,
    pusher,
    models,
    videoModels,
    mcp,
    mcpOAuth,
    skills,
    pluginRegistry,
    pluginInstaller,
    hookMonitor,
    attachments,
    uploads,
    admin,
    identity,
    shells,
  } = options
  const streams = createStreams()
  // A standalone desk keeps accounts, so it keeps their GitHub links too; a hub's host gets the token per request.
  const githubAccounts =
    identity === 'cookie'
      ? createGitHubAccounts({
          db,
          box: createSecretBox(options.dataDir),
          fetch: options.githubFetch,
          ...(options.githubApp !== undefined ? { config: () => options.githubApp ?? null } : {}),
        })
      : null
  const origins = allowedOrigins()

  const app = new Hono<AppEnv>()

  app.use(
    '*',
    cors({
      origin: origins,
      credentials: true,
    }),
  )

  app.onError((err, c) => {
    if (err instanceof HttpError || err instanceof WorktreeError) {
      return c.json({ error: err.message }, statusOf(err.status))
    }
    console.error(err)
    return c.json({ error: 'Something went wrong on the local server.' }, 500)
  })

  app.notFound((c) => c.json({ error: 'Not found.' }, 404))

  if (identity === 'cookie') {
    mountAccountAuth(app, {
      db,
      pusher,
      mode: 'desk',
      publicUrl: options.publicUrl,
      sessionsChanged: () => hub.broadcast({ type: 'devices' }),
      closeStreams: streams.closeDevice,
      onPasswordResetCode: options.onPasswordResetCode,
      profile: (c, user, session, device) => ({
        user,
        session,
        ...deviceProfile(c, device),
      }),
      // Outside services sign their deliveries instead of holding an account cookie.
      isPublic: (path) => path.startsWith('/api/hooks/'),
    })
    mountGitHubAccountRoutes(app, githubAccounts as NonNullable<typeof githubAccounts>, {
      publicUrl: options.publicUrl,
    })
  } else {
    // Requests reach a terminal only through its hub link; the hub names the session that sent them.
    // Webhook deliveries and the provider's redirect after an MCP sign-in come without one.
    app.use('/api/*', async (c, next) => {
      if (
        c.req.path === '/api/health' ||
        c.req.path.startsWith('/api/hooks/') ||
        c.req.path === MCP_OAUTH_CALLBACK_PATH
      )
        return next()
      const device = readLinkedDevice(c.req.header(DEVICE_HEADER))
      if (!device) return c.json({ error: 'Not signed in.' }, 401)
      c.set('device', device)
      await next()
    })
    app.get('/api/me', (c) => c.json(deviceProfile(c, c.get('device'))))
  }

  app.get('/api/health', (c) => c.json({ ok: true, service: 'agent-desk', version: VERSION }))

  const services: Services = {
    db,
    hub,
    agent,
    sideChat: options.sideChat,
    waker,
    scheduler,
    tasks,
    pusher,
    models,
    videoModels,
    mcp,
    mcpOAuth,
    skills,
    pluginRegistry,
    pluginInstaller,
    hookMonitor,
    attachments,
    uploads,
    admin,
    piSync: {
      db,
      agentDir: options.agentDir,
      attachments,
      hub,
      isBusy: (id) => agent.isBusy(id),
      expandHome,
      worktreesDir: join(options.dataDir, 'worktrees'),
    },
    streams,
    shells,
    dataDir: options.dataDir,
    agentDir: options.agentDir,
    worktrees: options.worktrees,
  }
  mountModelRoutes(app, services)
  mountRichReplyRoutes(app, services)
  mountPluginRoutes(app, services)
  mountAgentPluginRoutes(app, services)
  mountProjectRoutes(app, services)
  mountNativeSessions(app, services)
  mountChatRoutes(app, services)
  mountSideChatRoutes(app, services)
  mountWakeRoutes(app, services)
  mountTaskRoutes(app, services)
  mountScheduleRoutes(app, services)
  mountSecurityRoutes(app, services)
  mountShellRoutes(app, services)
  mountChangeRoutes(app, services)
  mountGitHubRoutes(app, services, {
    fetch: options.githubFetch,
    accounts: githubAccounts,
    linked: identity === 'link',
  })
  mountWorktreeRoutes(app, services)

  function deviceProfile(c: Context, device: DeviceDTO) {
    return {
      device,
      dataDir: options.dataDir,
      agentDir: options.agentDir,
      version: VERSION,
      /** This browser runs on the server machine, so admin actions need no code. */
      local: isLocalRequest(c),
      /** Signed-in browsers are trusted for admin actions (personal mode). */
      trustPairedDevices: trustsPairedDevices(db),
    }
  }

  return app
}

function statusOf(status: number): ContentfulStatusCode {
  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 409 ||
    status === 413 ||
    status === 500 ||
    status === 504
  ) {
    return status
  }
  return 500
}
