import { randomBytes } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { loadPlugin, type LoadedPlugin } from './load.ts'
import { dataDirOf, isWithinRoot, pluginsHome, resolveContainedPath } from './paths.ts'
import { computeApprovalHash, type PluginRegistry, type PluginSource } from './registry.ts'

export const MAX_PLUGIN_BYTES = 50 * 1024 * 1024
export const CLONE_TIMEOUT_MS = 60_000
const PREVIEW_TTL_MS = 15 * 60 * 1000
const MAX_PREVIEWS = 20

export type ParsedSource = { kind: 'git'; url: string; ref?: string; subdir?: string } | { kind: 'local'; path: string }

export type PendingPreview = {
  id: string
  stageDir: string
  source: PluginSource
  plugin: LoadedPlugin
  createdAt: number
}

export type PluginDiff = {
  skillsAdded: string[]
  skillsRemoved: string[]
  mcpChanged: boolean
  hooksChanged: boolean
  previousCommit?: string
  nextCommit?: string
}

export class PluginInstallError extends Error {
  constructor(
    public readonly status: 400 | 404 | 409 | 413 | 504,
    message: string,
  ) {
    super(message)
  }
}

export function parsePluginSource(raw: string): ParsedSource {
  const input = raw.trim()
  if (!input || /[\0\r\n]/.test(input)) {
    throw new PluginInstallError(400, 'Enter a plugin URL, github:owner/repo, or local folder path.')
  }
  if (input.startsWith('-')) {
    throw new PluginInstallError(400, 'Plugin source cannot start with "-".')
  }

  // github:owner/repo[/subdir][#ref]
  if (input.startsWith('github:')) {
    const rest = input.slice('github:'.length)
    const hashIdx = rest.indexOf('#')
    const pathPart = hashIdx === -1 ? rest : rest.slice(0, hashIdx)
    const ref = hashIdx === -1 ? undefined : rest.slice(hashIdx + 1)
    if (ref !== undefined && (!ref || ref.startsWith('-') || /\s/.test(ref))) {
      throw new PluginInstallError(400, 'Invalid git ref after "#".')
    }
    const segments = pathPart.split('/').filter(Boolean)
    if (segments.length < 2) {
      throw new PluginInstallError(400, 'GitHub source must look like github:owner/repo.')
    }
    const [owner, repo, ...subParts] = segments
    if (!/^[A-Za-z0-9._-]+$/.test(owner!) || owner === '.' || owner === '..') {
      throw new PluginInstallError(400, 'Invalid GitHub owner name.')
    }
    const cleanRepo = repo!.endsWith('.git') ? repo!.slice(0, -4) : repo!
    if (!/^[A-Za-z0-9._-]+$/.test(cleanRepo) || cleanRepo === '.' || cleanRepo === '..') {
      throw new PluginInstallError(400, 'Invalid GitHub repository name.')
    }
    if (subParts.some((part) => part === '.' || part === '..')) {
      throw new PluginInstallError(400, 'Subdirectory cannot contain "." or "..".')
    }
    const subdir = subParts.length > 0 ? subParts.join('/') : undefined
    return {
      kind: 'git',
      url: `https://github.com/${owner}/${cleanRepo}.git`,
      ...(ref ? { ref } : {}),
      ...(subdir ? { subdir } : {}),
    }
  }

  // Git URLs: https://..., file://..., git@...
  if (input.startsWith('https://') || input.startsWith('file://') || input.startsWith('git@')) {
    if (/\s/.test(input)) {
      throw new PluginInstallError(400, 'Plugin URL cannot contain spaces.')
    }
    const hashIdx = input.indexOf('#')
    const url = hashIdx === -1 ? input : input.slice(0, hashIdx)
    const ref = hashIdx === -1 ? undefined : input.slice(hashIdx + 1)
    if (ref !== undefined && (!ref || ref.startsWith('-'))) {
      throw new PluginInstallError(400, 'Invalid git ref after "#".')
    }
    if (!url) throw new PluginInstallError(400, 'Plugin URL is empty.')
    return { kind: 'git', url, ...(ref ? { ref } : {}) }
  }

  // Local directory: /path or ~/path
  if (input.startsWith('/') || input.startsWith('~/') || input === '~') {
    const expanded = input === '~' ? homedir() : input.startsWith('~/') ? join(homedir(), input.slice(2)) : input
    const resolved = resolve(expanded)
    let st
    try {
      st = statSync(resolved)
    } catch {
      throw new PluginInstallError(400, `Folder "${input}" does not exist.`)
    }
    if (!st.isDirectory()) {
      throw new PluginInstallError(400, `"${input}" is not a directory.`)
    }
    return { kind: 'local', path: realpathSync(resolved) }
  }

  throw new PluginInstallError(
    400,
    'Unsupported source. Use https://…, git@…, github:owner/repo, or an absolute / ~/ folder path.',
  )
}

/** Whether anything sits at `path`, a dangling symlink included. */
function pathTaken(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

function copyTreeBounded(srcDir: string, dstDir: string, options: { skipGit?: boolean; maxBytes?: number } = {}) {
  const maxBytes = options.maxBytes ?? MAX_PLUGIN_BYTES
  const realSrc = realpathSync(srcDir)
  let totalBytes = 0

  function walk(currentSrc: string, currentDst: string) {
    mkdirSync(currentDst, { recursive: true })
    for (const entry of readdirSync(currentSrc, { withFileTypes: true })) {
      if (options.skipGit && entry.name === '.git') continue
      const from = join(currentSrc, entry.name)
      const to = join(currentDst, entry.name)
      const lst = lstatSync(from)
      if (lst.isSymbolicLink()) {
        // Keep internal symlinks as symlinks only when they resolve inside the source plugin root;
        // refuse symlinks that point outside so installed copies stay self-contained.
        let resolved: string
        try {
          resolved = realpathSync(from)
        } catch {
          throw new PluginInstallError(400, `Broken symlink "${entry.name}" inside plugin.`)
        }
        if (!isWithinRoot(realSrc, resolved)) {
          throw new PluginInstallError(400, `Symlink "${entry.name}" points outside the plugin directory.`)
        }
        symlinkSync(readlinkSync(from), to)
        continue
      }
      if (lst.isDirectory()) {
        walk(from, to)
        continue
      }
      if (lst.isFile()) {
        totalBytes += lst.size
        if (totalBytes > maxBytes) {
          throw new PluginInstallError(413, `Plugin exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB size limit.`)
        }
        copyFileSync(from, to)
        try {
          // Preserve executable bits so hook scripts and stdio commands stay runnable.
          const mode = lst.mode & 0o777
          if (mode & 0o111) {
            Bun.spawnSync(['chmod', mode.toString(8), to])
          }
        } catch {
          // best effort
        }
      }
    }
  }

  walk(realSrc, dstDir)
  return totalBytes
}

async function cloneRepo(
  url: string,
  targetDir: string,
  options: { ref?: string; timeoutMs?: number } = {},
): Promise<string> {
  const timeoutMs = options.timeoutMs ?? CLONE_TIMEOUT_MS
  const args = [
    '-c',
    'submodule.recurse=false',
    'clone',
    '--depth',
    '1',
    ...(options.ref ? ['--branch', options.ref] : []),
    '--',
    url,
    targetDir,
  ]
  const proc = Bun.spawn(['git', ...args], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      proc.kill('SIGTERM')
    } catch {
      // ignore
    }
  }, timeoutMs)

  try {
    const stderrPromise = proc.stderr ? new Response(proc.stderr).text() : Promise.resolve('')
    const code = await proc.exited
    const stderr = (await stderrPromise).trim()
    if (timedOut) {
      throw new PluginInstallError(504, `Cloning "${url}" timed out after ${Math.round(timeoutMs / 1000)}s.`)
    }
    if (code !== 0) {
      throw new PluginInstallError(400, stderr || `git clone failed with exit code ${code}.`)
    }
  } finally {
    clearTimeout(timer)
  }

  const rev = Bun.spawnSync(['git', '-C', targetDir, 'rev-parse', 'HEAD'], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (rev.exitCode !== 0) {
    throw new PluginInstallError(400, 'Could not read cloned commit hash.')
  }
  return rev.stdout.toString('utf8').trim()
}

export function createPluginInstaller(options: {
  registry: PluginRegistry
  pluginsDir?: () => string
  tempRoot?: string
  cloneTimeoutMs?: number
  maxBytes?: number
}) {
  const pluginsDir = () => options.pluginsDir?.() ?? pluginsHome()
  const maxBytes = options.maxBytes ?? MAX_PLUGIN_BYTES
  const cloneTimeoutMs = options.cloneTimeoutMs ?? CLONE_TIMEOUT_MS
  const previews = new Map<string, PendingPreview>()

  function cleanupExpired() {
    const now = Date.now()
    for (const [id, item] of previews) {
      if (now - item.createdAt > PREVIEW_TTL_MS) {
        previews.delete(id)
        rmSync(dirname(item.stageDir), { recursive: true, force: true })
      }
    }
    while (previews.size >= MAX_PREVIEWS) {
      const oldest = previews.keys().next().value
      if (!oldest) break
      const item = previews.get(oldest)
      previews.delete(oldest)
      if (item) rmSync(dirname(item.stageDir), { recursive: true, force: true })
    }
  }

  async function stageFromParsed(
    parsed: ParsedSource,
    tempBase: string,
  ): Promise<{ stageDir: string; source: PluginSource }> {
    const stageDir = join(tempBase, 'plugin')
    if (parsed.kind === 'local') {
      copyTreeBounded(parsed.path, stageDir, { skipGit: true, maxBytes })
      return { stageDir, source: { kind: 'local', path: parsed.path } }
    }

    const cloneDir = join(tempBase, 'clone')
    const commit = await cloneRepo(parsed.url, cloneDir, { ref: parsed.ref, timeoutMs: cloneTimeoutMs })
    let srcSubdir = cloneDir
    if (parsed.subdir) {
      const contained = resolveContainedPath(cloneDir, parsed.subdir)
      if (!contained.ok) {
        throw new PluginInstallError(400, `Subdirectory "${parsed.subdir}" escapes the cloned repository.`)
      }
      if (!existsSync(contained.path) || !statSync(contained.path).isDirectory()) {
        throw new PluginInstallError(400, `Subdirectory "${parsed.subdir}" does not exist in the repository.`)
      }
      srcSubdir = contained.path
    }
    copyTreeBounded(srcSubdir, stageDir, { skipGit: true, maxBytes })
    rmSync(cloneDir, { recursive: true, force: true })
    return {
      stageDir,
      source: {
        kind: 'git',
        url: parsed.url,
        ...(parsed.ref ? { ref: parsed.ref } : {}),
        ...(parsed.subdir ? { subdir: parsed.subdir } : {}),
        commit,
      },
    }
  }

  async function preview(rawSource: string): Promise<PendingPreview> {
    cleanupExpired()
    const parsed = parsePluginSource(rawSource)
    const workRoot = mkdtempSync(join(options.tempRoot ?? tmpdir(), 'agent-plugin-stage-'))
    try {
      const { stageDir, source } = await stageFromParsed(parsed, workRoot)
      const root = pluginsDir()
      const preliminary = loadPlugin(stageDir, { dataDir: dataDirOf('_preview', root) })
      const pluginName = preliminary.ok ? preliminary.manifest.name : '_preview'
      const plugin = loadPlugin(stageDir, { dataDir: dataDirOf(pluginName, root) })
      const id = randomBytes(12).toString('base64url')
      const item: PendingPreview = { id, stageDir, source, plugin, createdAt: Date.now() }
      previews.set(id, item)
      return item
    } catch (error) {
      rmSync(workRoot, { recursive: true, force: true })
      throw error
    }
  }

  function getPreview(id: string): PendingPreview | null {
    cleanupExpired()
    return previews.get(id) ?? null
  }

  function discardPreview(id: string) {
    const item = previews.get(id)
    if (!item) return
    previews.delete(id)
    rmSync(dirname(item.stageDir), { recursive: true, force: true })
  }

  function installFromPreview(previewId: string) {
    const item = getPreview(previewId)
    if (!item) {
      throw new PluginInstallError(404, 'Preview expired or not found. Preview the plugin again.')
    }
    if (!item.plugin.ok) {
      throw new PluginInstallError(400, 'This plugin has errors and cannot be installed.')
    }
    const name = item.plugin.manifest.name
    const { registry, error } = options.registry.readRegistry()
    if (error) throw new PluginInstallError(400, error)
    if (registry.plugins[name]) {
      throw new PluginInstallError(409, `Plugin "${name}" is already installed. Use Update instead.`)
    }

    const home = pluginsDir()
    mkdirSync(home, { recursive: true })
    const targetDir = join(home, name)
    // ~/.agents/plugins is shared with other Agent Plugins clients: a folder we did not install is not ours to replace.
    if (pathTaken(targetDir)) {
      throw new PluginInstallError(
        409,
        `A folder named "${name}" already exists in ${home} but is not installed here. Move or remove it first.`,
      )
    }
    copyTreeBounded(item.stageDir, targetDir, { maxBytes })
    const installed = loadPlugin(targetDir, { dataDir: dataDirOf(name, home) })
    if (!installed.ok) {
      rmSync(targetDir, { recursive: true, force: true })
      throw new PluginInstallError(400, 'Installed plugin failed validation.')
    }
    const approvedHash = computeApprovalHash(installed)
    options.registry.upsert(name, {
      path: targetDir,
      enabled: true,
      source: item.source,
      installedAt: Date.now(),
      approvedHash,
    })
    discardPreview(previewId)
    return { name, plugin: installed }
  }

  async function updatePlugin(name: string): Promise<{ approvalRequired: boolean; diff: PluginDiff }> {
    const { registry, error } = options.registry.readRegistry()
    if (error) throw new PluginInstallError(400, error)
    const entry = registry.plugins[name]
    if (!entry) throw new PluginInstallError(404, `Plugin "${name}" is not installed.`)
    if (!entry.source) {
      throw new PluginInstallError(400, `Plugin "${name}" has no recorded install source and cannot be updated.`)
    }

    const home = pluginsDir()
    const oldLoaded = loadPlugin(entry.path, { dataDir: dataDirOf(name, home) })
    const oldHash = entry.approvedHash ?? (oldLoaded.ok ? computeApprovalHash(oldLoaded) : '')

    const parsed: ParsedSource =
      entry.source.kind === 'git'
        ? {
            kind: 'git',
            url: entry.source.url,
            ...(entry.source.ref ? { ref: entry.source.ref } : {}),
            ...(entry.source.subdir ? { subdir: entry.source.subdir } : {}),
          }
        : { kind: 'local', path: entry.source.path }

    const workRoot = mkdtempSync(join(options.tempRoot ?? tmpdir(), 'agent-plugin-update-'))
    try {
      const { stageDir, source } = await stageFromParsed(parsed, workRoot)
      const fresh = loadPlugin(stageDir, { dataDir: dataDirOf(name, home) })
      if (!fresh.ok) {
        const firstErr = fresh.diagnostics.find((d) => d.level === 'error')?.message ?? 'Invalid plugin manifest.'
        throw new PluginInstallError(400, `Updated plugin is invalid: ${firstErr}`)
      }
      if (fresh.manifest.name !== name) {
        throw new PluginInstallError(
          400,
          `Updated plugin name "${fresh.manifest.name}" does not match installed "${name}".`,
        )
      }

      const newHash = computeApprovalHash(fresh)
      const approvalRequired = newHash !== oldHash

      const oldSkills = new Set(oldLoaded.ok ? oldLoaded.skills.map((s) => s.name) : [])
      const newSkills = new Set(fresh.skills.map((s) => s.name))
      const skillsAdded = [...newSkills].filter((s) => !oldSkills.has(s)).sort()
      const skillsRemoved = [...oldSkills].filter((s) => !newSkills.has(s)).sort()
      const oldMcpSig = oldLoaded.ok ? JSON.stringify(oldLoaded.mcpServers) : ''
      const newMcpSig = JSON.stringify(fresh.mcpServers)
      const oldHooksSig = oldLoaded.ok ? JSON.stringify(oldLoaded.hooks) : ''
      const newHooksSig = JSON.stringify(fresh.hooks)

      const diff: PluginDiff = {
        skillsAdded,
        skillsRemoved,
        mcpChanged: oldMcpSig !== newMcpSig,
        hooksChanged: oldHooksSig !== newHooksSig,
        ...(entry.source.kind === 'git' ? { previousCommit: entry.source.commit } : {}),
        ...(source.kind === 'git' ? { nextCommit: source.commit } : {}),
      }

      // Copy new files into target directory (always inside pluginsHome if managed, or replace entry.path).
      mkdirSync(home, { recursive: true })
      const targetDir = isWithinRoot(realpathSync(home), existsSync(entry.path) ? realpathSync(entry.path) : entry.path)
        ? entry.path
        : join(home, name)
      const tmpReplace = `${targetDir}.new-${randomBytes(4).toString('hex')}`
      copyTreeBounded(stageDir, tmpReplace, { maxBytes })
      rmSync(targetDir, { recursive: true, force: true })
      mkdirSync(dirname(targetDir), { recursive: true })
      // Rename atomically when on same filesystem; fallback to copy if needed
      try {
        const { renameSync } = await import('node:fs')
        renameSync(tmpReplace, targetDir)
      } catch {
        copyTreeBounded(tmpReplace, targetDir, { maxBytes })
        rmSync(tmpReplace, { recursive: true, force: true })
      }

      options.registry.upsert(name, {
        ...entry,
        path: targetDir,
        source,
        installedAt: Date.now(),
        approvedHash: oldHash,
      })

      return { approvalRequired, diff }
    } finally {
      rmSync(workRoot, { recursive: true, force: true })
    }
  }

  function approvePlugin(name: string) {
    const { registry, error } = options.registry.readRegistry()
    if (error) throw new PluginInstallError(400, error)
    const entry = registry.plugins[name]
    if (!entry) throw new PluginInstallError(404, `Plugin "${name}" is not installed.`)
    const loaded = loadPlugin(entry.path, { dataDir: dataDirOf(name, pluginsDir()) })
    if (!loaded.ok) {
      throw new PluginInstallError(400, 'Plugin has errors and cannot be approved.')
    }
    const approvedHash = computeApprovalHash(loaded)
    options.registry.upsert(name, { ...entry, approvedHash })
  }

  function uninstallPlugin(name: string, opts: { keepData?: boolean } = {}) {
    const removed = options.registry.remove(name)
    if (!removed) throw new PluginInstallError(404, `Plugin "${name}" is not installed.`)
    const home = pluginsDir()
    if (existsSync(home) && existsSync(removed.path)) {
      const realHome = realpathSync(home)
      const realPlugin = realpathSync(removed.path)
      if (isWithinRoot(realHome, realPlugin)) {
        rmSync(realPlugin, { recursive: true, force: true })
      }
    }
    if (!opts.keepData) {
      rmSync(dataDirOf(name, home), { recursive: true, force: true })
    }
  }

  function dispose() {
    for (const item of previews.values()) {
      rmSync(dirname(item.stageDir), { recursive: true, force: true })
    }
    previews.clear()
  }

  return {
    preview,
    getPreview,
    discardPreview,
    installFromPreview,
    updatePlugin,
    approvePlugin,
    uninstallPlugin,
    dispose,
  }
}

export type PluginInstaller = ReturnType<typeof createPluginInstaller>
