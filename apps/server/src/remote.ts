import { spawn } from 'node:child_process'
import { lstatSync, mkdirSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { basename, dirname, join, posix } from 'node:path'
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  DEFAULT_MAX_BYTES,
  formatSize,
  truncateHead,
  truncateLine,
  type BashOperations,
  type EditOperations,
  type ExtensionAPI,
  type FindOperations,
  type GrepToolDetails,
  type GrepToolInput,
  type LsOperations,
  type ReadOperations,
  type WriteOperations,
} from '@earendil-works/pi-coding-agent'

/**
 * Remote projects (phase one): the model, credentials, approvals, and the pi transcript stay on
 * this machine; the file and shell tools run on an SSH host. Every operation is a short POSIX `sh`
 * script sent through a `Transport`, so the same scripts run over SSH in production and through a
 * local `/bin/sh` in tests. See docs/plan/ssh-remote-projects.md.
 */

export type RunResult = { code: number | null; stdout: Buffer; stderr: Buffer }

export type RunOptions = {
  /** Sent on the script's stdin (file contents for writes). */
  stdin?: Buffer | string
  signal?: AbortSignal
  /** Streams stdout as it arrives (bash); the result's stdout then stays empty. */
  onStdout?: (chunk: Buffer) => void
  onStderr?: (chunk: Buffer) => void
}

export type Transport = {
  /** Shown to the model and in errors, such as `devbox`. */
  label: string
  /** Run bash as a login shell, so a non-interactive SSH session still gets the user's PATH. */
  loginShell: boolean
  run(script: string, options?: RunOptions): Promise<RunResult>
}

const HOST_PATTERN = /^(?=.{1,253}$)[A-Za-z0-9_][A-Za-z0-9._@-]*$/

/** An `~/.ssh/config` alias or `user@host`. Nothing ssh could read as an option (`-oProxyCommand=`). */
export function isValidHost(host: string) {
  return HOST_PATTERN.test(host)
}

/** POSIX single-quote a string for `sh`. */
export function shq(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function runProcess(
  command: string,
  args: string[],
  options: RunOptions = {},
  env?: NodeJS.ProcessEnv,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], env: env ?? process.env })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => (options.onStdout ? options.onStdout(chunk) : out.push(chunk)))
    child.stderr.on('data', (chunk: Buffer) => {
      err.push(chunk)
      options.onStderr?.(chunk)
    })
    const onAbort = () => child.kill('SIGTERM')
    options.signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (error) => {
      options.signal?.removeEventListener('abort', onAbort)
      reject(error)
    })
    child.on('close', (code) => {
      options.signal?.removeEventListener('abort', onAbort)
      resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err) })
    })
    child.stdin.on('error', () => {})
    if (options.stdin !== undefined) child.stdin.end(options.stdin)
    else child.stdin.end()
  })
}

/** Runs scripts through this machine's `/bin/sh`. Tests use it to stand in for a host. */
export function localTransport(label = 'local', env?: NodeJS.ProcessEnv): Transport {
  return { label, loginShell: false, run: (script, options) => runProcess('/bin/sh', ['-c', script], options, env) }
}

/** OpenSSH refuses a `ControlPath` of 104 bytes or more (the Unix socket limit); keep a margin. */
const MAX_CONTROL_PATH = 100
/** What `%C` expands to: a 40-character hash of the connection. */
const CONTROL_HASH = 40

/**
 * A private folder for the multiplexed connections' sockets, short enough for OpenSSH. `TMPDIR` on
 * macOS is already ~50 bytes, so `/tmp` is tried first. `/tmp` is shared, so the folder must be ours
 * and closed to others: someone else's folder there could swap in their own socket. Null when no
 * candidate works; ssh then runs without connection sharing.
 */
export function controlSocketDir(
  candidates = [join('/tmp', `agent-desk-${userInfo().uid}`), join(tmpdir(), `agent-desk-ssh-${userInfo().uid}`)],
) {
  const uid = userInfo().uid
  for (const dir of candidates) {
    if (Buffer.byteLength(dir) + 1 + CONTROL_HASH >= MAX_CONTROL_PATH) continue
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const stat = lstatSync(dir)
      if (stat.isDirectory() && stat.uid === uid && (stat.mode & 0o077) === 0) return dir
    } catch {
      // Not writable here; try the next one.
    }
  }
  return null
}

/** The fixed ssh options: keys only, known hosts only, never a prompt; shared connections when possible. */
export function sshArgs(host: string, socketDir: string | null) {
  const sharing = socketDir
    ? ['-o', 'ControlMaster=auto', '-o', `ControlPath=${join(socketDir, '%C')}`, '-o', 'ControlPersist=10m']
    : []
  return [
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'ConnectTimeout=10',
    '-o',
    'ServerAliveInterval=15',
    ...sharing,
    '--',
    host,
  ]
}

/** One multiplexed OpenSSH connection per host; keys only, known hosts only, never a prompt. */
export function sshTransport(host: string): Transport {
  if (!isValidHost(host)) throw new Error(`"${host}" is not an SSH host name.`)
  const args = sshArgs(host, controlSocketDir())
  return {
    label: host,
    loginShell: true,
    // The remote login shell parses one single-quoted argument and hands the script to sh.
    run: (script, options) => runProcess('ssh', [...args, `sh -c ${shq(script)}`], options),
  }
}

export class RemoteError extends Error {}

function failure(transport: Transport, result: RunResult, fallback: string) {
  const text = result.stderr.toString('utf8').trim()
  if (result.code === 255 && transport.loginShell)
    return new RemoteError(`SSH to ${transport.label} failed: ${text || 'no reason given'}`)
  return new RemoteError(text || fallback)
}

async function must(transport: Transport, script: string, fallback: string, options?: RunOptions) {
  const result = await transport.run(script, options)
  if (result.code !== 0) throw failure(transport, result, fallback)
  return result
}

/** The folder's canonical absolute path on the host, or an error a person can act on. */
export async function resolveRemoteFolder(transport: Transport, path: string) {
  // `~/x` is the remote user's home; a quoted `~` would not expand, so keep it outside the quotes.
  const target = path === '~' ? '"$HOME"' : path.startsWith('~/') ? `"$HOME"/${shq(path.slice(2))}` : shq(path)
  const result = await transport.run(`cd -- ${target} 2>/dev/null || { echo "no folder" >&2; exit 3; }; pwd -P`)
  if (result.code === 3) throw new RemoteError(`There is no folder at ${path} on ${transport.label}.`)
  if (result.code !== 0) throw failure(transport, result, `Could not reach ${transport.label}.`)
  const resolved = result.stdout.toString('utf8').trim()
  if (!resolved.startsWith('/')) throw new RemoteError(`${transport.label} did not return a full path for ${path}.`)
  return resolved
}

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

export function remoteReadOps(transport: Transport): ReadOperations {
  return {
    readFile: async (path) => (await must(transport, `cat -- ${shq(path)}`, `Could not read ${path}.`)).stdout,
    access: async (path) => {
      await must(transport, `test -r ${shq(path)}`, `ENOENT: no such file or directory, access '${path}'`)
    },
    detectImageMimeType: async (path) => IMAGE_TYPES[posix.extname(path).toLowerCase()] ?? null,
  }
}

export function remoteWriteOps(transport: Transport): WriteOperations {
  return {
    writeFile: async (path, content) => {
      await must(transport, `cat > ${shq(path)}`, `Could not write ${path}.`, { stdin: content })
    },
    mkdir: async (dir) => {
      await must(transport, `mkdir -p -- ${shq(dir)}`, `Could not create ${dir}.`)
    },
  }
}

export function remoteEditOps(transport: Transport): EditOperations {
  const read = remoteReadOps(transport)
  const write = remoteWriteOps(transport)
  return {
    readFile: read.readFile,
    writeFile: write.writeFile,
    access: async (path) => {
      await must(
        transport,
        `test -r ${shq(path)} && test -w ${shq(path)}`,
        `ENOENT: no such file or directory, access '${path}'`,
      )
    },
  }
}

/** `ls` stats every entry; one `ls -A1p` per directory answers all of them at once. */
export function remoteLsOps(transport: Transport): LsOperations {
  const kinds = new Map<string, boolean>()
  return {
    exists: async (path) => (await transport.run(`test -e ${shq(path)}`)).code === 0,
    stat: async (path) => {
      const known = kinds.get(path)
      if (known !== undefined) return { isDirectory: () => known }
      const result = await transport.run(
        `if [ -d ${shq(path)} ]; then echo d; elif [ -e ${shq(path)} ]; then echo f; else exit 3; fi`,
      )
      if (result.code !== 0) throw failure(transport, result, `ENOENT: no such file or directory, stat '${path}'`)
      const dir = result.stdout.toString('utf8').trim() === 'd'
      return { isDirectory: () => dir }
    },
    readdir: async (path) => {
      const result = await must(transport, `LC_ALL=C ls -A1p -- ${shq(path)}`, `Cannot read ${path}.`)
      const names: string[] = []
      for (const line of result.stdout.toString('utf8').split('\n')) {
        if (!line) continue
        const dir = line.endsWith('/')
        const name = dir ? line.slice(0, -1) : line
        kinds.set(posix.join(path, name), dir)
        names.push(name)
      }
      return names
    },
  }
}

const MAX_LISTED_FILES = 50_000

function toGlob(pattern: string) {
  // fd semantics: a pattern without a slash matches the file name at any depth.
  return { glob: new Bun.Glob(pattern), byName: !pattern.includes('/') }
}

export function remoteFindOps(transport: Transport): FindOperations {
  return {
    exists: async (path) => (await transport.run(`test -e ${shq(path)}`)).code === 0,
    glob: async (pattern, cwd, options) => {
      const script = [
        `cd -- ${shq(cwd)} || exit 2`,
        'if command -v rg >/dev/null 2>&1; then',
        "  rg --files --hidden --no-config --color=never --glob '!.git' --glob '!node_modules'",
        'else',
        '  find . \\( -name .git -o -name node_modules \\) -prune -o -type f -print',
        `fi | head -n ${MAX_LISTED_FILES}`,
      ].join('\n')
      const result = await must(transport, script, `Could not list files in ${cwd}.`)
      const { glob, byName } = toGlob(pattern)
      const ignore = options.ignore.map((item) => new Bun.Glob(item))
      const found: string[] = []
      for (const line of result.stdout.toString('utf8').split('\n')) {
        const rel = line.replace(/^\.\//, '')
        if (!rel) continue
        if (ignore.some((item) => item.match(rel) || item.match(`x/${rel}`))) continue
        if (!glob.match(byName ? basename(rel) : rel)) continue
        found.push(posix.join(cwd, rel))
        if (found.length >= options.limit) break
      }
      return found
    },
  }
}

const DEFAULT_GREP_LIMIT = 100
const RC_MARK = '__AGENT_DESK_RC__'

type TextResult = { content: { type: 'text'; text: string }[]; details: GrepToolDetails | undefined }

/** grep with rg on the host (or `grep -rn` when rg is missing); same output shape as pi's grep. */
export async function remoteGrep(
  transport: Transport,
  cwd: string,
  params: GrepToolInput,
  signal?: AbortSignal,
): Promise<TextResult> {
  const target = posix.resolve(cwd, (params.path ?? '.').replace(/^@/, ''))
  const kind = await transport.run(
    `if [ -d ${shq(target)} ]; then echo d; elif [ -e ${shq(target)} ]; then echo f; else exit 3; fi`,
    { signal },
  )
  if (kind.code !== 0) throw new RemoteError(`Path not found: ${target}`)
  const isDir = kind.stdout.toString('utf8').trim() === 'd'
  const root = isDir ? target : dirname(target)
  const subject = isDir ? '.' : basename(target)
  const limit = Math.max(1, Math.floor(params.limit ?? DEFAULT_GREP_LIMIT))
  const context = params.context && params.context > 0 ? Math.floor(params.context) : 0
  const maxLines = (limit + 1) * (2 * context + 2) + 10

  const rg = [
    'rg',
    '--no-config',
    '--null',
    '--line-number',
    '--no-heading',
    '--with-filename',
    '--color=never',
    '--hidden',
    "--glob '!.git'",
  ]
  const grep = ['grep', '-rnHI', '--null', '--exclude-dir=.git', '--exclude-dir=node_modules']
  if (params.ignoreCase) {
    rg.push('--ignore-case')
    grep.push('-i')
  }
  if (params.literal) {
    rg.push('--fixed-strings')
    grep.push('-F')
  } else grep.push('-E')
  if (context > 0) {
    rg.push(`--context ${context}`)
    grep.push(`-C ${context}`)
  }
  if (params.glob) {
    rg.push(`--glob ${shq(params.glob.replace(/^(!?)(?:\.\/)+/, '$1'))}`)
    grep.push(`--include=${shq(params.glob)}`)
  }
  const tail = `-e ${shq(params.pattern)} -- ${shq(subject)}`
  const script = [
    `cd -- ${shq(root)} || exit 2`,
    `{ if command -v rg >/dev/null 2>&1; then ${rg.join(' ')} ${tail}; else ${grep.join(' ')} ${tail}; fi; echo "${RC_MARK}$?" >&2; } | head -n ${maxLines}`,
  ].join('\n')
  const result = await transport.run(script, { signal })
  const stderr = result.stderr.toString('utf8')
  const rc = Number(stderr.match(new RegExp(`${RC_MARK}(\\d+)`))?.[1] ?? result.code ?? 2)
  const errorText = stderr.replace(new RegExp(`${RC_MARK}\\d+\\s*`, 'g'), '').trim()

  const lines: string[] = []
  let matches = 0
  let linesTruncated = false
  for (const raw of result.stdout.toString('utf8').split('\n')) {
    const cut = raw.indexOf('\0')
    if (cut < 0) continue
    const found = raw.slice(cut + 1).match(/^(\d+)([:-])(.*)$/)
    if (!found) continue
    const isMatch = found[2] === ':'
    if (isMatch && matches >= limit) break
    if (isMatch) matches += 1
    const path = raw.slice(0, cut).replace(/^\.\//, '')
    const text = truncateLine(found[3] ?? '')
    if (text.wasTruncated) linesTruncated = true
    lines.push(isMatch ? `${path}:${found[1]}: ${text.text}` : `${path}-${found[1]}- ${text.text}`)
  }
  if (matches === 0) {
    if (rc > 1) throw new RemoteError(errorText || `grep failed on ${transport.label}.`)
    return { content: [{ type: 'text', text: 'No matches found' }], details: undefined }
  }
  const truncation = truncateHead(lines.join('\n'), { maxLines: Number.MAX_SAFE_INTEGER })
  const details: GrepToolDetails = {}
  const notices: string[] = []
  if (matches >= limit) {
    details.matchLimitReached = limit
    notices.push(`${limit} matches limit reached. Use limit=${limit * 2} for more, or refine pattern`)
  }
  if (linesTruncated) {
    details.linesTruncated = true
    notices.push('long lines truncated')
  }
  if (truncation.truncated) {
    details.truncation = truncation
    notices.push(`${formatSize(DEFAULT_MAX_BYTES)} limit reached`)
  }
  const text = notices.length > 0 ? `${truncation.content}\n\n[${notices.join('. ')}]` : truncation.content
  return { content: [{ type: 'text', text }], details: Object.keys(details).length > 0 ? details : undefined }
}

const PID_MARK = '__AGENT_DESK_PID__'

/** Runs bash in the folder on the host, streams its output, and stops the remote process on abort. */
export function remoteBashOps(transport: Transport): BashOperations {
  return {
    exec: (command, cwd, { onData, signal, timeout }) =>
      new Promise((resolve, reject) => {
        const bash = transport.loginShell ? 'bash -lc' : 'bash -c'
        const script = [
          `cd -- ${shq(cwd)} || exit 1`,
          `echo "${PID_MARK}$$"`,
          `if command -v bash >/dev/null 2>&1; then exec ${bash} ${shq(command)}; else exec sh -c ${shq(command)}; fi`,
        ].join('\n')
        const local = new AbortController()
        let pid: string | null = null
        let head = ''
        let stopped: 'aborted' | 'timeout' | null = null

        const stop = (why: 'aborted' | 'timeout') => {
          if (stopped) return
          stopped = why
          // Killing the ssh client alone would leave the command running on the host.
          const kill = pid
            ? transport.run(`pkill -TERM -P ${pid} 2>/dev/null; kill -TERM ${pid} 2>/dev/null; true`)
            : Promise.resolve()
          void kill.finally(() => local.abort())
        }
        const timer = timeout && timeout > 0 ? setTimeout(() => stop('timeout'), timeout * 1000) : undefined
        const onAbort = () => stop('aborted')
        if (signal?.aborted) return reject(new Error('aborted'))
        signal?.addEventListener('abort', onAbort, { once: true })

        transport
          .run(script, {
            signal: local.signal,
            onStdout: (chunk) => {
              if (pid !== null) return onData(chunk)
              head += chunk.toString('utf8')
              const end = head.indexOf('\n')
              if (end < 0) return
              pid = head.slice(0, end).replace(PID_MARK, '').trim()
              const rest = head.slice(end + 1)
              if (rest) onData(Buffer.from(rest))
            },
            onStderr: (chunk) => onData(chunk),
          })
          .then((result) => {
            if (stopped === 'aborted') reject(new Error('aborted'))
            else if (stopped === 'timeout') reject(new Error(`timeout:${timeout}`))
            else resolve({ exitCode: result.code })
          }, reject)
          .finally(() => {
            if (timer) clearTimeout(timer)
            signal?.removeEventListener('abort', onAbort)
          })
      }),
  }
}

const MAX_CONTEXT_FILE = 32_000

/** The project's AGENTS.md on the host, if any, to append to the system prompt. */
export async function readRemoteAgentsFile(transport: Transport, cwd: string) {
  try {
    const result = await transport.run(
      `cd -- ${shq(cwd)} && for f in AGENTS.md CLAUDE.md; do if [ -f "$f" ]; then head -c ${MAX_CONTEXT_FILE} -- "$f"; exit 0; fi; done; exit 1`,
    )
    return result.code === 0 ? result.stdout.toString('utf8') : null
  } catch {
    return null
  }
}

/**
 * Replaces pi's built-in file and shell tools with versions that run on the host. The session's
 * cwd is the remote folder, so the prompt's `<cwd>` is already right.
 */
export function remoteToolsExtension({
  transport,
  cwd,
  agentsFile,
}: {
  transport: Transport
  cwd: string
  agentsFile: string | null
}) {
  return (pi: ExtensionAPI) => {
    pi.registerTool(createReadToolDefinition(cwd, { operations: remoteReadOps(transport) }))
    pi.registerTool(createWriteToolDefinition(cwd, { operations: remoteWriteOps(transport) }))
    pi.registerTool(createEditToolDefinition(cwd, { operations: remoteEditOps(transport) }))
    pi.registerTool(
      createBashToolDefinition(cwd, { operations: remoteBashOps(transport), exposeSessionEnvironment: false }),
    )
    pi.registerTool({
      ...createLsToolDefinition(cwd),
      // Fresh operations per call, so the directory cache never goes stale.
      execute: (id, params, signal, onUpdate, ctx) =>
        createLsToolDefinition(cwd, { operations: remoteLsOps(transport) }).execute(id, params, signal, onUpdate, ctx),
    })
    pi.registerTool(createFindToolDefinition(cwd, { operations: remoteFindOps(transport) }))
    pi.registerTool({
      ...createGrepToolDefinition(cwd),
      execute: (_id, params, signal) => remoteGrep(transport, cwd, params, signal),
    })

    pi.on('before_agent_start', async (event) => {
      const lines = [
        `This project is on the SSH host "${transport.label}", in ${cwd}. read, write, edit, ls, find, grep, and bash all run on that host.`,
        'Use paths on that host. `~` in a tool path is not expanded to the remote home; use full paths.',
      ]
      if (agentsFile) lines.push('', `AGENTS.md from ${cwd} on ${transport.label}:`, '', agentsFile)
      return { systemPrompt: `${event.systemPrompt}\n\n${lines.join('\n')}` }
    })
  }
}
