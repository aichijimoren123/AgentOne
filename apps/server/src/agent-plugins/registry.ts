import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { getAgentDir } from '@earendil-works/pi-coding-agent'
import { readJsonObject, writeJsonObject } from '../plugins/json-file.ts'
import { loadPlugin, type LoadedPlugin, type LoadedPluginOk } from './load.ts'
import { dataDirOf, isWithinRoot, pluginsHome } from './paths.ts'
import { isPlainObject } from './spec.ts'

export type PluginSource =
  { kind: 'git'; url: string; ref?: string; subdir?: string; commit: string } | { kind: 'local'; path: string }

export type RegistryEntry = {
  path: string
  enabled: boolean
  disabledSkills?: string[]
  source?: PluginSource
  installedAt?: number
  approvedHash?: string
}

export type RegistryFile = {
  version: 1
  plugins: Record<string, RegistryEntry>
}

export type InstalledPluginRecord = {
  name: string
  entry: RegistryEntry
  plugin: LoadedPlugin
  pendingApproval: boolean
  currentHash: string | null
}

/**
 * What a user approved when they installed the plugin, as a sha256 over the files that can run code.
 *
 * That is every file in the plugin except its skills, its assets, `plugin.json` and the documents at the top level:
 * hooks and MCP servers often run an interpreter on a plugin file (`node ${PLUGIN_ROOT}/server.js`), and an
 * executable loads its own neighbors, so hashing only `./` commands would let an update swap the code that runs
 * without asking. A skill or asset file that a hook or server names in its command, arguments or environment is
 * hashed too. Symlinks count by where they point. Skill-only updates leave the hash unchanged.
 */
export function computeApprovalHash(plugin: LoadedPluginOk): string {
  const root = plugin.root
  const parts: { label: string; bytes: Buffer | string }[] = []
  const seen = new Set<string>()

  const add = (abs: string) => {
    if (seen.has(abs)) return
    seen.add(abs)
    const rel = relative(root, abs).split(sep).join('/')
    let stats
    try {
      stats = lstatSync(abs)
    } catch {
      return
    }
    if (stats.isSymbolicLink()) {
      parts.push({ label: `link:${rel}`, bytes: readlinkSync(abs) })
      // What it points at runs too, wherever in the plugin that is (a link into skills/ included).
      try {
        const target = realpathSync(abs)
        if (isWithinRoot(root, target)) add(target)
      } catch {
        // dangling: the link text above is all there is
      }
    } else if (stats.isDirectory()) {
      for (const entry of readdirSync(abs)) {
        if (entry === '.git') continue
        add(join(abs, entry))
      }
    } else if (stats.isFile()) {
      parts.push({ label: `file:${rel}`, bytes: readFileSync(abs) })
    }
  }

  for (const entry of readdirSync(root)) {
    if (entry === '.git' || entry === 'skills' || entry === 'assets' || entry === 'plugin.json') continue
    if (TOP_LEVEL_DOC.test(entry)) continue
    add(join(root, entry))
  }
  for (const abs of referencedPaths(plugin)) add(abs)

  parts.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
  const hash = createHash('sha256')
  hash.update(`${APPROVAL_HASH_VERSION}\0`)
  for (const part of parts) {
    hash.update(part.label)
    hash.update('\0')
    hash.update(part.bytes)
    hash.update('\0')
  }
  return hash.digest('hex')
}

const APPROVAL_HASH_VERSION = 'agent-plugins-approval/2'
/** README, CHANGELOG, LICENSE and the like at the plugin root: they change with every release and run nothing. */
const TOP_LEVEL_DOC = /^(readme|changelog|changes|license|licence|notice|authors|contributing)(\.[a-z0-9]+)?$|\.md$/i

/** Plugin files (under skills/ or assets/ too) that a hook or MCP server names in its command, arguments or env. */
function referencedPaths(plugin: LoadedPluginOk): string[] {
  const root = plugin.root
  const out: string[] = []
  const consider = (value: string, cwd: string) => {
    const candidates = [value]
    const eq = value.indexOf('=')
    if (eq > 0) candidates.push(value.slice(eq + 1))
    for (const candidate of candidates) {
      if (!candidate) continue
      const abs = isAbsolute(candidate) ? candidate : resolve(cwd, candidate)
      if (abs !== root && isWithinRoot(root, abs) && existsSync(abs)) out.push(abs)
    }
  }
  for (const hook of plugin.hooks) {
    consider(hook.command, root)
    for (const arg of hook.args) consider(arg, root)
  }
  for (const server of plugin.mcpServers) {
    if (server.type !== 'stdio') continue
    consider(server.command, server.cwd)
    for (const arg of server.args) consider(arg, server.cwd)
    for (const value of Object.values(server.env)) consider(value, server.cwd)
  }
  return out
}

/** The commands a plugin's hooks and MCP servers start, when they are plugin files, and the plugin files they name. */
function runnablePaths(plugin: LoadedPluginOk): string[] {
  const commands = [
    ...plugin.hooks.map((hook) => hook.command),
    ...plugin.mcpServers.flatMap((server) => (server.type === 'stdio' ? [server.command] : [])),
  ].filter((command) => isWithinRoot(plugin.root, command))
  return [...new Set([...commands, ...referencedPaths(plugin)])]
}

export function createPluginRegistry(options: { agentDir?: string; pluginsDir?: string } = {}) {
  const agentDir = () => options.agentDir ?? getAgentDir()
  const pluginsDir = () => options.pluginsDir ?? pluginsHome()
  const registryPath = () => join(agentDir(), 'agent-plugins.json')

  function readRegistry(): { registry: RegistryFile; error: string | null } {
    const file = registryPath()
    if (!existsSync(file)) return { registry: { version: 1, plugins: {} }, error: null }
    let raw: Record<string, unknown>
    try {
      raw = readJsonObject(file)
    } catch (error) {
      return {
        registry: { version: 1, plugins: {} },
        error: error instanceof Error ? error.message : String(error),
      }
    }
    if (Object.keys(raw).length === 0) return { registry: { version: 1, plugins: {} }, error: null }
    if (raw.version !== 1 || !isPlainObject(raw.plugins)) {
      return {
        registry: { version: 1, plugins: {} },
        error: `${file} must have { version: 1, plugins: { ... } }.`,
      }
    }
    const plugins: Record<string, RegistryEntry> = {}
    for (const [name, value] of Object.entries(raw.plugins)) {
      if (!isPlainObject(value) || typeof value.path !== 'string') continue
      const entry: RegistryEntry = {
        path: value.path,
        enabled: value.enabled !== false,
      }
      if (Array.isArray(value.disabledSkills)) {
        entry.disabledSkills = value.disabledSkills.filter((item): item is string => typeof item === 'string')
      }
      if (isPlainObject(value.source) && (value.source.kind === 'git' || value.source.kind === 'local')) {
        entry.source = value.source as PluginSource
      }
      if (typeof value.installedAt === 'number') entry.installedAt = value.installedAt
      if (typeof value.approvedHash === 'string') entry.approvedHash = value.approvedHash
      plugins[name] = entry
    }
    return { registry: { version: 1, plugins }, error: null }
  }

  function writeRegistry(registry: RegistryFile) {
    cached = null
    writeJsonObject(registryPath(), registry as unknown as Record<string, unknown>)
  }

  /**
   * Loading every plugin and hashing what it runs is too much to do on each tool call, so the result is kept while
   * nothing it depends on changed: the registry, each plugin's root, `plugin.json`, `hooks.json`, `mcp.json`,
   * `skills/`, and the files its hooks and MCP servers name (their commands and the plugin files in their
   * arguments). Every write through this registry drops it, and an update through the installer always writes the
   * registry, so new files from an update are hashed again. A deeper file edited in place by hand (a module one of
   * those scripts loads) is noticed with the next change to one of the watched paths.
   */
  let cached: {
    key: string
    watch: string[]
    watchMark: string
    value: { records: InstalledPluginRecord[]; registryError: string | null }
  } | null = null

  function cacheKey(registry: RegistryFile): string {
    const parts = [pluginsDir(), statMark(registryPath())]
    for (const [name, entry] of Object.entries(registry.plugins)) {
      parts.push(
        name,
        entry.path,
        ...[entry.path, ...['plugin.json', 'hooks.json', 'mcp.json', 'skills'].map((f) => join(entry.path, f))].map(
          statMark,
        ),
      )
    }
    return parts.join('\n')
  }

  function listInstalled(): { records: InstalledPluginRecord[]; registryError: string | null } {
    const { registry, error } = readRegistry()
    const key = cacheKey(registry)
    if (cached && cached.key === key && cached.watch.map(statMark).join('\n') === cached.watchMark) return cached.value
    const root = pluginsDir()
    const records: InstalledPluginRecord[] = []
    const watch: string[] = []
    for (const [name, entry] of Object.entries(registry.plugins)) {
      const plugin = loadPlugin(entry.path, { dataDir: dataDirOf(name, root) })
      if (plugin.ok) watch.push(...runnablePaths(plugin))
      records.push({ name, entry, plugin, pendingApproval: false, currentHash: null })
    }
    // Marked before hashing: a file written while it is read shows up as changed on the next call.
    const watchMark = watch.map(statMark).join('\n')
    for (const record of records) {
      const { plugin, entry } = record
      if (!plugin.ok) continue
      record.currentHash = computeApprovalHash(plugin)
      record.pendingApproval = Boolean(entry.approvedHash && entry.approvedHash !== record.currentHash)
      if (record.pendingApproval) {
        plugin.diagnostics.push({
          level: 'error',
          scope: 'plugin',
          message: 'Plugin hooks or MCP configuration changed after update and requires re-approval.',
        })
      }
    }
    const value = { records, registryError: error }
    cached = { key, watch, watchMark, value }
    return value
  }

  function listEnabled(): { entry: RegistryEntry; plugin: LoadedPluginOk }[] {
    const { records } = listInstalled()
    const out: { entry: RegistryEntry; plugin: LoadedPluginOk }[] = []
    for (const record of records) {
      if (!record.entry.enabled) continue
      if (record.pendingApproval) continue
      if (!record.plugin.ok) continue
      const disabled = new Set(record.entry.disabledSkills ?? [])
      const plugin: LoadedPluginOk =
        disabled.size > 0
          ? { ...record.plugin, skills: record.plugin.skills.filter((skill) => !disabled.has(skill.name)) }
          : record.plugin
      out.push({ entry: record.entry, plugin })
    }
    return out
  }

  function upsert(name: string, entry: RegistryEntry) {
    const { registry, error } = readRegistry()
    if (error) throw new Error(error)
    registry.plugins[name] = entry
    writeRegistry(registry)
  }

  function remove(name: string): RegistryEntry | null {
    const { registry, error } = readRegistry()
    if (error) throw new Error(error)
    const existing = registry.plugins[name] ?? null
    if (!existing) return null
    delete registry.plugins[name]
    writeRegistry(registry)
    return existing
  }

  function setEnabled(name: string, enabled: boolean) {
    const { registry, error } = readRegistry()
    if (error) throw new Error(error)
    const existing = registry.plugins[name]
    if (!existing) throw new Error(`Plugin "${name}" is not installed.`)
    existing.enabled = enabled
    writeRegistry(registry)
  }

  function setSkillEnabled(name: string, skillName: string, enabled: boolean) {
    const { registry, error } = readRegistry()
    if (error) throw new Error(error)
    const existing = registry.plugins[name]
    if (!existing) throw new Error(`Plugin "${name}" is not installed.`)
    const disabled = new Set(existing.disabledSkills ?? [])
    if (enabled) disabled.delete(skillName)
    else disabled.add(skillName)
    if (disabled.size > 0) existing.disabledSkills = [...disabled].sort()
    else delete existing.disabledSkills
    writeRegistry(registry)
  }

  return {
    registryPath,
    readRegistry,
    listInstalled,
    listEnabled,
    upsert,
    remove,
    setEnabled,
    setSkillEnabled,
    /** Forgets the loaded plugins, for a caller that changed plugin files without writing the registry. */
    invalidate: () => {
      cached = null
    },
  }
}

/** Changes whenever the file or folder is written, replaced or removed (finer than `filesMark`, which truncates). */
function statMark(path: string): string {
  try {
    const stats = statSync(path)
    return `${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`
  } catch {
    return '-'
  }
}

export type PluginRegistry = ReturnType<typeof createPluginRegistry>
