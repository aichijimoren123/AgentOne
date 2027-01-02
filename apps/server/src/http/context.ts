import type { Hono } from 'hono'
import type { Database } from 'bun:sqlite'
import type { PluginInstaller } from '../agent-plugins/install.ts'
import type { HookMonitor } from '../agent-plugins/monitor.ts'
import type { PluginRegistry } from '../agent-plugins/registry.ts'
import type { Runtimes } from '../runtimes/runtimes.ts'
import type { AdminGate } from '../auth/admin.ts'
import type { AuthEnv } from '../auth/account-auth.ts'
import type { AttachmentStore } from '../chat/attachments.ts'
import type { UploadStore } from '../chat/uploads.ts'
import type { SideChat } from '../chat/side-chat.ts'
import type { SyncDeps } from '../chat/pi-session-sync.ts'
import type { Hub } from '../events/hub.ts'
import type { ModelService } from '../models/models.ts'
import type { VideoModels } from '../video/video-models.ts'
import type { McpService } from '../plugins/mcp.ts'
import type { McpOAuthService } from '../plugins/mcp-oauth.ts'
import type { SkillService } from '../plugins/skills.ts'
import type { Pusher } from '../push/push.ts'
import type { Scheduler } from '../schedule/scheduler.ts'
import type { ShellManager } from '../shells/shells.ts'
import type { TaskRunner } from '../tasks/tasks.ts'
import type { Waker } from '../wake/wake.ts'
import type { WorktreeManager } from '../chat/worktree-manager.ts'
import type { Streams } from './streams.ts'

export type AppEnv = AuthEnv
export type App = Hono<AppEnv>

/** What each feature's routes can use. Made once per desk in `buildApp`. */
export type Services = {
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
  /** MCP servers this terminal has, and how they connect. */
  mcp: McpService
  /** Skills this terminal loads, and their on/off switches. */
  skills: SkillService
  /** Signing in to OAuth-protected MCP servers, writing pi's `mcp-auth.json`. */
  mcpOAuth: McpOAuthService
  /** Installed Agent Plugins on this machine. */
  pluginRegistry: PluginRegistry
  /** Stages, installs, updates, and uninstalls Agent Plugins. */
  pluginInstaller: PluginInstaller
  /** Records hook runs and recent failures. */
  hookMonitor: HookMonitor
  attachments: AttachmentStore
  /** Files uploaded for messages: any type, kept in `<data>/attachments/<id>/`. */
  uploads: UploadStore
  /**
   * One-time admin codes printed in the terminal. No route asks for one any more (2026-12-19): the only
   * codes in Agent Desk are the ones that bind a terminal to an account (`link/gateway.ts`). The gate
   * stays wired so a route can opt back in, and so tests can see that nothing prints a code.
   */
  admin: AdminGate
  /** Picks up chats the pi CLI wrote, before the desk lists or opens them. */
  piSync: SyncDeps
  streams: Streams
  /** Terminals in project folders. */
  shells: ShellManager
  /** This desk's data folder; chats' worktrees live in `worktrees/` under it (docs/plan/lody-m2.md). */
  dataDir: string
  /** pi's config directory. User-level `mcp.json` lives here, so Apps can use it with no project open. */
  agentDir: string
  /** Chats' worktrees on disk: listing them and releasing them by hand. */
  worktrees: WorktreeManager
}
