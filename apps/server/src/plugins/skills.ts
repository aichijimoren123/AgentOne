import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import {
  DefaultPackageManager,
  DefaultResourceLoader,
  parseFrontmatter,
  SettingsManager,
  type PathMetadata,
} from '@earendil-works/pi-coding-agent'
import type { PluginRegistry } from '../agent-plugins/registry.ts'
import type { SkillDTO, SkillIssueDTO } from '../types.ts'

/**
 * Skills, both the ones pi loads and the ones it was told to skip.
 *
 * The list comes from pi's own resolution (`DefaultPackageManager.resolve`): the same folders,
 * packages, and `-path` filter entries the sessions use, with the `enabled` flag attached. Names and
 * descriptions come from each `SKILL.md`, and the switch writes the filter entry pi's `/resources`
 * screen writes. See docs/plan/plugins-and-models.md.
 */

type Resource = { path: string; enabled: boolean; metadata: PathMetadata }

type Resolved = { skills: Resource[]; issues: SkillIssueDTO[] }

export type SkillServiceOptions = {
  /** pi's config directory: user skills, packages and `settings.json` live here. */
  agentDir: string
  /** Installed Agent Plugins on this machine, whose skills also appear here. */
  pluginRegistry?: PluginRegistry
}

/** One `SKILL.md`, as the tab needs it. A bad frontmatter is not fatal: pi warns and skips only what it must. */
function readSkill(path: string) {
  let text = ''
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return { name: basename(dirname(path)), description: '', manualOnly: false }
  }
  const { frontmatter } = parseFrontmatter<{
    name?: unknown
    description?: unknown
    'disable-model-invocation'?: unknown
  }>(text)
  return {
    name:
      typeof frontmatter.name === 'string' && frontmatter.name.trim()
        ? frontmatter.name.trim()
        : basename(dirname(path)),
    description: typeof frontmatter.description === 'string' ? frontmatter.description.trim() : '',
    manualOnly: frontmatter['disable-model-invocation'] === true,
  }
}

const posix = (path: string) => path.split(sep).join('/')

export function createSkillService({ agentDir, pluginRegistry }: SkillServiceOptions) {
  /** pi's settings for this project and this machine, shared with the `pi` command line. */
  function settingsFor(cwd: string) {
    return SettingsManager.create(cwd, agentDir)
  }

  async function resolve(cwd: string): Promise<Resolved> {
    const settings = settingsFor(cwd)
    await settings.reload()
    const manager = new DefaultPackageManager({ cwd, agentDir, settingsManager: settings })
    const resolved = await manager.resolve(async () => 'skip')
    // Diagnostics (name collisions, bad frontmatter) come from the loader that actually reads them.
    const loader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager: settings,
      noExtensions: true,
      noThemes: true,
      noContextFiles: true,
    })
    await loader.reload()
    const issues = loader.getSkills().diagnostics.map((diagnostic): SkillIssueDTO => ({
      type: diagnostic.type,
      message: diagnostic.message,
      path: diagnostic.path ?? diagnostic.collision?.loserPath ?? null,
    }))
    return { skills: resolved.skills, issues }
  }

  function toDTO(resource: Resource): SkillDTO {
    const skill = readSkill(resource.path)
    const scope =
      resource.metadata.scope === 'project' ? 'project' : resource.metadata.scope === 'user' ? 'user' : 'other'
    return {
      name: skill.name,
      description: skill.description,
      path: resource.path,
      baseDir: dirname(resource.path),
      scope,
      origin: resource.metadata.origin === 'package' ? 'package' : 'top-level',
      source: resource.metadata.source,
      manualOnly: skill.manualOnly,
      enabled: resource.enabled,
    }
  }

  /** Where a filter entry's path is relative to: pi matches relative to `baseDir`, else the scope's root. */
  function baseDirOf(cwd: string, resource: Resource) {
    if (resource.metadata.baseDir) return resource.metadata.baseDir
    return resource.metadata.scope === 'project' ? join(cwd, '.pi') : agentDir
  }

  /** The entry pi's `/resources` screen would write for this file, e.g. `skills/mine/SKILL.md`. */
  function patternOf(cwd: string, resource: Resource) {
    return posix(relative(baseDirOf(cwd, resource), resource.path))
  }

  function withoutEntry(entries: unknown[], pattern: string) {
    const bare = (entry: string) =>
      entry.startsWith('!') || entry.startsWith('+') || entry.startsWith('-') ? entry.slice(1) : entry
    return (entries.filter((entry) => typeof entry !== 'string' || bare(entry) !== pattern) as string[]).concat([])
  }

  async function list(cwd: string): Promise<{ skills: SkillDTO[]; issues: SkillIssueDTO[] }> {
    const { skills, issues } = await resolve(cwd)
    const seen = new Set<string>()
    const out: SkillDTO[] = []
    for (const resource of skills) {
      const dto = toDTO(resource)
      // Two skills with one name: pi loads the first and warns; the list shows the same one.
      const key = `${dto.name}:${dto.enabled}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(dto)
    }
    const allIssues: SkillIssueDTO[] = [...issues]
    if (pluginRegistry) {
      const { records } = pluginRegistry.listInstalled()
      for (const record of records) {
        if (!record.entry.enabled || record.pendingApproval || !record.plugin.ok) continue
        const disabled = new Set(record.entry.disabledSkills ?? [])
        for (const diag of record.plugin.diagnostics) {
          if (diag.scope === 'skills') {
            allIssues.push({
              type: diag.level === 'warning' ? 'warning' : 'error',
              message: `[${record.name}] ${diag.message}`,
              path: diag.where ? join(record.plugin.root, diag.where) : record.plugin.root,
            })
          }
        }
        for (const skill of record.plugin.skills) {
          const enabled = !disabled.has(skill.name)
          const key = `${skill.name}:${enabled}`
          if (seen.has(key)) continue
          seen.add(key)
          out.push({
            name: skill.name,
            description: skill.description,
            path: skill.file,
            baseDir: skill.dir,
            scope: 'user',
            origin: 'plugin',
            source: record.name,
            manualOnly: skill.manualOnly,
            enabled,
          })
        }
      }
    }
    out.sort(
      (a, b) =>
        Number(b.enabled) - Number(a.enabled) || a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name, 'en'),
    )
    return { skills: out, issues: allIssues }
  }

  /**
   * Turns one skill on or off by writing what pi's resource filter understands: `+path` loads it,
   * `-path` skips it. Top-level skills go in the `skills` list (global or project settings); a
   * package's skill goes in that package's `skills` list; an Agent Plugin skill goes in `agent-plugins.json`.
   */
  async function setEnabled(cwd: string, path: string, enabled: boolean) {
    if (pluginRegistry) {
      for (const record of pluginRegistry.listInstalled().records) {
        if (!record.entry.enabled || record.pendingApproval || !record.plugin.ok) continue
        const hit = record.plugin.skills.find((item) => item.file === path)
        if (hit) {
          pluginRegistry.setSkillEnabled(record.name, hit.name, enabled)
          return
        }
      }
    }
    const { skills } = await resolve(cwd)
    const resource = skills.find((item) => item.path === path)
    if (!resource) throw new Error(`pi does not see a skill at ${path}. Reload the list and try again.`)
    const pattern = patternOf(cwd, resource)
    const settings = settingsFor(cwd)
    await settings.reload()
    const entry = `${enabled ? '+' : '-'}${pattern}`

    if (resource.metadata.origin === 'package') {
      const key = resource.metadata.scope === 'project' ? 'project' : 'user'
      const packages = structuredClone(
        (key === 'project' ? settings.getProjectSettings() : settings.getGlobalSettings()).packages ?? [],
      ) as (string | Record<string, unknown>)[]
      const index = packages.findIndex(
        (item) => (typeof item === 'string' ? item : String(item.source ?? '')) === resource.metadata.source,
      )
      if (index < 0) throw new Error('That skill comes from a package that is no longer configured.')
      const current = packages[index]
      const packageEntry: Record<string, unknown> = typeof current === 'string' ? { source: current } : { ...current }
      const entries = withoutEntry(
        Array.isArray(packageEntry.skills) ? (packageEntry.skills as unknown[]) : [],
        pattern,
      )
      packageEntry.skills = [...entries, entry]
      packages[index] = packageEntry
      if (key === 'project') settings.setProjectPackages(packages as never)
      else settings.setPackages(packages as never)
    } else {
      const key = resource.metadata.scope === 'project' ? 'project' : 'user'
      const current = key === 'project' ? settings.getProjectSettings().skills : settings.getGlobalSettings().skills
      const paths = withoutEntry(Array.isArray(current) ? current : [], pattern)
      const next = [...paths, entry]
      if (key === 'project') settings.setProjectSkillPaths(next)
      else settings.setSkillPaths(next)
    }
    await settings.flush()
  }

  /** Whether the folder has skills pi would read only after project trust. */
  function projectSkills(cwd: string) {
    return existsSync(join(cwd, '.pi', 'skills')) || existsSync(join(cwd, '.agents', 'skills'))
  }

  return { list, setEnabled, projectSkills }
}

export type SkillService = ReturnType<typeof createSkillService>
