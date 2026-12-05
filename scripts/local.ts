/**
 * Local hub + terminal verification. One process, three children:
 *   bun apps/server/src/index.ts hub
 *   bun apps/server/src/index.ts terminal   (only after this machine is bound to the local hub)
 *   bun run dev:web
 *
 * The hub's bind URL falls back to https://xbots.now when AGENT_DESK_PUBLIC_URL is unset and the
 * request host is loopback (resolveBindHubUrl). This script therefore sets a loopback public URL
 * and ~/.agentone-dev before it starts anything, and refuses any other public URL or data directory.
 *
 * Ctrl+C kills each child's process group, same as scripts/dev.ts, so the ports and database leases
 * are released. `bun run dev` is unchanged.
 */
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

export const LOCAL_WEB_PORT = '3100'
export const LOCAL_SERVER_PORT = '3110'
export const LOCAL_PUBLIC_URL = `http://127.0.0.1:${LOCAL_SERVER_PORT}`
export const LOCAL_NAME = 'local-dev'
export const LOCAL_DATA_DIR_NAME = '.agentone-dev'
export const PRODUCTION_DATA_DIR_NAME = '.agentone'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

export type LocalDeskEnv = {
  AGENT_DESK_DATA: string
  AGENT_DESK_PUBLIC_URL: string
  AGENT_DESK_SERVER_PORT: string
  AGENT_DESK_WEB_PORT: string
  AGENT_DESK_WEB_DIR: string
  AGENT_DESK_NAME: string
  AGENT_DESK_ORIGINS: string
}

export type LocalArgs = { help: boolean; reset: boolean; yes: boolean; unknown: string[] }

export type LocalLink =
  { kind: 'missing' } | { kind: 'local'; hub: string } | { kind: 'other'; hub: string } | { kind: 'invalid' }

let started = false

/** True only after this file is executed as the entry point, not when tests import it. */
export function localDevMainStarted() {
  return started
}

export function localDataDir(home: string) {
  return resolve(join(home, LOCAL_DATA_DIR_NAME))
}

export function productionDataDir(home: string) {
  return resolve(join(home, PRODUCTION_DATA_DIR_NAME))
}

/** Existing paths are resolved through symlinks; missing paths stay as given. */
export function canonicalPath(path: string) {
  const resolved = resolve(path)
  if (!existsSync(resolved)) return resolved
  try {
    return realpathSync(resolved)
  } catch {
    return resolved
  }
}

/**
 * The URL the hub will stamp onto Add host. Missing, non-HTTP, or non-loopback is refused:
 * an unset URL makes the hub mint `terminal join https://xbots.now`.
 */
export function assertLocalPublicUrl(raw: string | undefined) {
  const text = raw?.trim() ?? ''
  if (!text || text.toLowerCase().includes('xbots.now')) {
    throw new Error(
      'Refusing AGENT_DESK_PUBLIC_URL' +
        `${text ? ` (${text})` : ''}: local dev must be loopback HTTP such as ${LOCAL_PUBLIC_URL}. ` +
        'An unset or non-local URL makes Add host mint a join command for https://xbots.now.',
    )
  }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error(`Refusing AGENT_DESK_PUBLIC_URL (${text}): not a URL. Use ${LOCAL_PUBLIC_URL}.`)
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (url.username || url.password || url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `Refusing AGENT_DESK_PUBLIC_URL (${url.origin}): local dev must be loopback HTTP (${LOCAL_PUBLIC_URL}), not ${url.protocol}//${url.host}.`,
    )
  }
  return url.origin
}

/** Local dev may use only ~/.agentone-dev, and that path must not be the production directory. */
export function assertLocalDataDir(dataDir: string, home: string) {
  const resolved = resolve(dataDir)
  const local = localDataDir(home)
  const prod = productionDataDir(home)
  const dataReal = canonicalPath(resolved)
  const prodReal = canonicalPath(prod)
  if (resolved === prod || dataReal === prodReal) {
    throw new Error(
      `Refusing AGENT_DESK_DATA ${resolved}: that is the production data directory ~/.agentone. ` +
        `Local dev uses ~/.agentone-dev only (${local}).`,
    )
  }
  if (resolved !== local || basename(resolved) !== LOCAL_DATA_DIR_NAME) {
    throw new Error(
      `Refusing AGENT_DESK_DATA ${resolved}: local dev must use ~/.agentone-dev only (${local}), never ~/.agentone.`,
    )
  }
}

/** ~/.agentone-dev, and a real directory when it already exists (not a symlink). */
export function assertOwnedLocalDataDir(home: string) {
  const target = localDataDir(home)
  assertLocalDataDir(target, home)
  try {
    if (lstatSync(target).isSymbolicLink()) {
      throw new Error(
        `Refusing ${target}: it is a symlink. Local dev only uses a real directory at ~/.agentone-dev, never ~/.agentone.`,
      )
    }
  } catch (error) {
    if (isEnoent(error)) return target
    throw error
  }
  return target
}

export function removeLocalDevData(home: string) {
  const target = assertOwnedLocalDataDir(home)
  if (basename(target) !== LOCAL_DATA_DIR_NAME || resolve(target) === productionDataDir(home)) {
    throw new Error(`Refusing to delete ${target}. This command only deletes ~/.agentone-dev, never ~/.agentone.`)
  }
  if (canonicalPath(target) === canonicalPath(productionDataDir(home))) {
    throw new Error(`Refusing to delete ${target}: it resolves to the production data directory ~/.agentone.`)
  }
  let deleted = false
  try {
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Refusing to delete ${target}: local dev data must be a real directory named .agentone-dev.`)
    }
    deleted = true
  } catch (error) {
    if (!isEnoent(error)) throw error
  }
  if (deleted) rmSync(target, { recursive: true, force: true })
  return { path: target, deleted }
}

export function localDeskEnv(repoRoot: string, home: string): LocalDeskEnv {
  const dataDir = assertOwnedLocalDataDir(home)
  const publicUrl = assertLocalPublicUrl(LOCAL_PUBLIC_URL)
  return {
    AGENT_DESK_DATA: dataDir,
    AGENT_DESK_PUBLIC_URL: publicUrl,
    AGENT_DESK_SERVER_PORT: LOCAL_SERVER_PORT,
    AGENT_DESK_WEB_PORT: LOCAL_WEB_PORT,
    AGENT_DESK_WEB_DIR: join(repoRoot, 'apps/web/dist'),
    AGENT_DESK_NAME: LOCAL_NAME,
    AGENT_DESK_ORIGINS: `http://127.0.0.1:${LOCAL_WEB_PORT},http://localhost:${LOCAL_WEB_PORT}`,
  }
}

/** Child environment: local hub settings replace anything inherited, including a production URL. */
export function childEnv(base: Record<string, string | undefined>, local: LocalDeskEnv): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === 'string') env[key] = value
  }
  env.AGENT_DESK_DATA = local.AGENT_DESK_DATA
  env.AGENT_DESK_PUBLIC_URL = local.AGENT_DESK_PUBLIC_URL
  env.AGENT_DESK_SERVER_PORT = local.AGENT_DESK_SERVER_PORT
  env.AGENT_DESK_WEB_PORT = local.AGENT_DESK_WEB_PORT
  env.AGENT_DESK_WEB_DIR = local.AGENT_DESK_WEB_DIR
  env.AGENT_DESK_NAME = local.AGENT_DESK_NAME
  env.AGENT_DESK_ORIGINS = local.AGENT_DESK_ORIGINS
  assertLocalPublicUrl(env.AGENT_DESK_PUBLIC_URL)
  return env
}

/** A bare bind code, or the `--code` token from a pasted `terminal join` command. The hub URL in the paste is ignored. */
export function extractJoinCode(input: string) {
  const line = input.trim()
  if (!line || line.length > 2000) return null
  const flagged = /(?:^|\s)--code(?:=|\s+)(['"]?)([A-Za-z0-9-]+)\1/.exec(line)
  if (flagged?.[2]) return flagged[2]
  if (/^[A-Za-z0-9-]{4,64}$/.test(line)) return line
  return null
}

export function joinCommandArgs(publicUrl: string, code: string, name: string) {
  return ['bun', 'apps/server/src/index.ts', 'terminal', 'join', publicUrl, '--code', code, '--name', name]
}

/** Args for the local join. A pasted production hub URL is not forwarded. */
export function localJoinArgs(pasted: string, publicUrl: string, name: string) {
  const code = extractJoinCode(pasted)
  if (!code) return null
  return joinCommandArgs(publicUrl, code, name)
}

export function readLocalLink(dataDir: string, publicUrl: string): LocalLink {
  const file = join(dataDir, 'link.json')
  if (!existsSync(file)) return { kind: 'missing' }
  let hub: string
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as { hub?: unknown }
    if (typeof value.hub !== 'string' || !value.hub.trim()) return { kind: 'invalid' }
    hub = new URL(value.hub).origin
  } catch {
    return { kind: 'invalid' }
  }
  let expected: string
  try {
    expected = new URL(publicUrl).origin
  } catch {
    return { kind: 'invalid' }
  }
  if (hub === expected) return { kind: 'local', hub }
  return { kind: 'other', hub }
}

export function foreignLinkMessage(hub: string, publicUrl: string) {
  return [
    `~/.agentone-dev/link.json 指向 ${hub}，不是本地 ${publicUrl}。`,
    '拒绝启动 terminal，否则会连到那个 hub（可能是生产）。',
    '运行 bun run dev:local -- --reset 只删除 ~/.agentone-dev。不会动 ~/.agentone。',
    `link.json points at ${hub}, not ${publicUrl}. The terminal will not be started.`,
  ].join('\n')
}

export function invalidLinkMessage() {
  return [
    '~/.agentone-dev/link.json 无法读取，拒绝启动 terminal。',
    '运行 bun run dev:local -- --reset 只删除 ~/.agentone-dev 后重来。不会动 ~/.agentone。',
    'link.json could not be read. The terminal will not be started.',
  ].join('\n')
}

export function localBanner(input: { dataDir: string; publicUrl: string }) {
  return [
    'LOCAL DEV',
    `data     ${input.dataDir}`,
    `public   ${input.publicUrl}`,
    `vite     http://127.0.0.1:${LOCAL_WEB_PORT}`,
    `hub      http://127.0.0.1:${LOCAL_SERVER_PORT}`,
    'NOT production. Not https://xbots.now. Not ~/.agentone.',
  ].join('\n')
}

export function firstRunInstructions() {
  return [
    '还没有绑定本机终端（~/.agentone-dev 里没有指向本地 hub 的 link.json）。',
    'No local terminal is bound yet.',
    '',
    `  1. 打开 http://127.0.0.1:${LOCAL_WEB_PORT} （Vite 热更新）或 http://127.0.0.1:${LOCAL_SERVER_PORT} （hub 静态页）`,
    '     Open either URL.',
    '  2. 注册第一个 owner 账号。 Register the first owner account.',
    '  3. 点击 Add host，复制一次性 --code。 Click Add host and copy the one-time --code.',
    '  4. 把验证码，或整行 terminal join … --code …，粘贴到这个终端后回车。',
    '     Paste the code, or the full join command, into this terminal.',
    '',
    '绑定会执行 / join runs as:',
    `  bun apps/server/src/index.ts terminal join ${LOCAL_PUBLIC_URL} --code <CODE> --name ${LOCAL_NAME}`,
  ].join('\n')
}

export function parseLocalArgs(argv: string[]): LocalArgs {
  const args = argv.filter((arg) => arg !== '--')
  const known = new Set(['--help', '-h', '--reset', '--yes'])
  return {
    help: args.includes('--help') || args.includes('-h'),
    reset: args.includes('--reset'),
    yes: args.includes('--yes'),
    unknown: args.filter((arg) => !known.has(arg)),
  }
}

/** Interactive terminals must type yes. A non-TTY must pass --yes. --yes does not skip the prompt on a TTY. */
export function resetAllowed(input: { tty: boolean; yes: boolean; answer: string | null }) {
  if (!input.tty) return input.yes ? 'ok' : 'need-yes'
  return input.answer?.trim().toLowerCase() === 'yes' ? 'ok' : 'declined'
}

export function resetDoneMessage(path: string, deleted: boolean) {
  const lead = deleted ? `已删除 ${path}。 Deleted ${path}.` : `${path} 本来就不存在。 ${path} was already absent.`
  return `${lead}\n没有改动 ~/.agentone。 ~/.agentone was not touched.\n再运行 bun run dev:local 会重新开始。 Run bun run dev:local to start again.`
}

export function usageText() {
  return [
    'Usage: bun run dev:local [-- --reset [--yes]]',
    '',
    'Start a local hub, Vite, and (once bound) the terminal. Not production.',
    '',
    '  data     ~/.agentone-dev',
    `  hub      ${LOCAL_PUBLIC_URL}`,
    `  vite     http://127.0.0.1:${LOCAL_WEB_PORT}`,
    '',
    '  --reset  Delete ~/.agentone-dev and exit. Type yes when asked.',
    '           Without a TTY, also pass --yes. Never deletes ~/.agentone.',
    '  --help   Show this help.',
  ].join('\n')
}

function isEnoent(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

type Tracked = { name: string; child: Bun.Subprocess }

const tracked: Tracked[] = []
let stopping = false

function spawnDetached(cmd: string[], env: Record<string, string>) {
  return Bun.spawn(cmd, {
    cwd: root,
    stdout: 'inherit',
    stderr: 'inherit',
    stdin: 'ignore',
    env,
    // Own process group, so stopping reaches the whole `bun run` tree (vite, the hub), not only the wrapper.
    detached: true,
  })
}

function track(name: string, child: Bun.Subprocess, watch: boolean) {
  const item = { name, child }
  tracked.push(item)
  if (watch) {
    void child.exited.then((exitCode) => {
      if (stopping) return
      console.error(`local dev: ${name} exited (${exitCode ?? 0})`)
      void stop(exitCode || 1)
    })
  }
  return item
}

function untrack(item: Tracked) {
  const index = tracked.indexOf(item)
  if (index >= 0) tracked.splice(index, 1)
}

function killGroup(child: Bun.Subprocess, signal: NodeJS.Signals) {
  const pid = child.pid
  if (pid === undefined) {
    child.kill(signal)
    return
  }
  try {
    process.kill(-pid, signal)
  } catch {
    child.kill(signal)
  }
}

async function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const item of tracked) killGroup(item.child, 'SIGTERM')
  const pending = Promise.allSettled(tracked.map((item) => item.child.exited))
  const timer = setTimeout(() => {
    for (const item of tracked) killGroup(item.child, 'SIGKILL')
  }, 2000)
  await pending
  clearTimeout(timer)
  process.exit(code)
}

async function question(prompt: string) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await rl.question(prompt)
  } catch {
    return null
  } finally {
    rl.close()
  }
}

async function ensureWebDist(env: Record<string, string>) {
  const index = join(root, 'apps/web/dist/index.html')
  if (existsSync(index)) return
  console.log('apps/web/dist is missing; building @agent-desk/web once…')
  const child = spawnDetached(['bun', 'run', '--filter', '@agent-desk/web', 'build'], env)
  const item = track('web build', child, false)
  const code = await child.exited
  untrack(item)
  if (stopping) return
  if ((code ?? 1) !== 0) {
    console.error(`web build failed (${code ?? 1})`)
    await stop(code || 1)
  }
}

async function waitForHub(url: string) {
  const deadline = Date.now() + 30_000
  while (!stopping && Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
      await response.body?.cancel().catch(() => {})
      if (!stopping) return true
    } catch {
      // Hub is still starting, or the port is not open yet.
    }
    await Bun.sleep(200)
  }
  return false
}

async function bindFromStdin(env: Record<string, string>, publicUrl: string, name: string) {
  console.log(firstRunInstructions())
  const prompt = '粘贴 code 或 join 命令 / paste code or join command: '
  while (!stopping) {
    const line = await question(prompt)
    if (stopping) return
    if (line === null) {
      console.error('stdin closed before a bind code was pasted.')
      await stop(1)
      return
    }
    const args = localJoinArgs(line, publicUrl, name)
    if (!args) {
      console.error('没有找到绑定码。Paste the code (XXXX-XXXX) or the full join command.')
      continue
    }
    console.log(`Joining ${publicUrl} as ${name}…`)
    const child = spawnDetached(args, env)
    const item = track('join', child, false)
    const code = await child.exited
    untrack(item)
    if (stopping) return
    if ((code ?? 1) !== 0) {
      console.error('Join failed. If the code expired, click Add host again and paste the new one.')
      continue
    }
    const linked = readLocalLink(env.AGENT_DESK_DATA, publicUrl)
    if (linked.kind !== 'local') {
      console.error('Join exited 0, but link.json does not point at the local hub. Not starting the terminal.')
      await stop(1)
      return
    }
    console.log(`已绑定到 ${publicUrl}。正在启动 terminal。`)
    console.log(
      'Bound. Next time, bun run dev:local starts hub, terminal, and Vite with no prompt. Ctrl+C stops all of them.',
    )
    return
  }
}

async function runReset(home: string, yes: boolean) {
  const target = assertOwnedLocalDataDir(home)
  let exists = false
  try {
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Refusing to delete ${target}. Only a real ~/.agentone-dev directory can be removed.`)
    }
    exists = true
  } catch (error) {
    if (!isEnoent(error)) throw error
  }
  if (!exists) {
    console.log(resetDoneMessage(target, false))
    process.exit(0)
  }
  const tty = Boolean(process.stdin.isTTY)
  if (!tty && !yes) {
    console.error(
      `Refusing to delete ${target} without a terminal.\n` +
        'Run bun run dev:local -- --reset and type yes, or add --yes when stdin is not a TTY.\n' +
        'This command never deletes ~/.agentone.',
    )
    process.exit(1)
  }
  const answer = tty
    ? await question(
        `将删除本地开发数据（hub 账号、desk、link.json）：\n  ${target}\n不会动 ~/.agentone。输入 yes 确认 / type yes: `,
      )
    : 'yes'
  if (stopping) return
  if (resetAllowed({ tty, yes, answer }) !== 'ok') {
    console.error('未删除。Not deleted.')
    process.exit(1)
  }
  const result = removeLocalDevData(home)
  console.log(resetDoneMessage(result.path, result.deleted))
  process.exit(0)
}

async function run() {
  const parsed = parseLocalArgs(process.argv.slice(2))
  if (parsed.unknown.length > 0) {
    console.error(`Unknown argument: ${parsed.unknown.join(' ')}`)
    console.log(usageText())
    process.exit(2)
  }
  if (parsed.help) {
    console.log(usageText())
    process.exit(0)
  }

  const home = homedir()
  const local = localDeskEnv(root, home)
  const env = childEnv(process.env, local)
  if (parsed.reset) {
    await runReset(home, parsed.yes)
    return
  }

  console.log(localBanner({ dataDir: local.AGENT_DESK_DATA, publicUrl: local.AGENT_DESK_PUBLIC_URL }))

  const link = readLocalLink(local.AGENT_DESK_DATA, local.AGENT_DESK_PUBLIC_URL)
  if (link.kind === 'other') {
    console.error(foreignLinkMessage(link.hub, local.AGENT_DESK_PUBLIC_URL))
    process.exit(1)
  }
  if (link.kind === 'invalid') {
    console.error(invalidLinkMessage())
    process.exit(1)
  }

  await ensureWebDist(env)
  if (stopping) return

  track('hub', spawnDetached(['bun', 'apps/server/src/index.ts', 'hub'], env), true)
  track('vite', spawnDetached(['bun', 'run', 'dev:web'], env), true)

  const hubUrl = `http://127.0.0.1:${LOCAL_SERVER_PORT}/`
  const ready = await waitForHub(hubUrl)
  if (stopping) return
  if (!ready) {
    console.error(`Hub did not accept connections on ${LOCAL_PUBLIC_URL} within 30s.`)
    await stop(1)
    return
  }

  if (link.kind === 'missing') await bindFromStdin(env, local.AGENT_DESK_PUBLIC_URL, local.AGENT_DESK_NAME)
  if (stopping) return
  track('terminal', spawnDetached(['bun', 'apps/server/src/index.ts', 'terminal'], env), true)
  await new Promise(() => {})
}

async function main() {
  started = true
  process.on('SIGINT', () => void stop(0))
  process.on('SIGTERM', () => void stop(0))
  try {
    await run()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    await stop(1)
  }
}

if (import.meta.main) void main()
