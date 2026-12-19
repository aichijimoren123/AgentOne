import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseFrontmatter } from '@earendil-works/pi-coding-agent'
import { loadHooks, type HookHandler } from './hooks-config.ts'
import { discoverIcon, loadManifest, type PluginManifest } from './manifest.ts'
import { loadMcpServers, type PluginMcpServer } from './mcp-config.ts'
import { inspectRootEntry, isWithinRoot, resolveWithNonexistent } from './paths.ts'
import type { Diagnostic, SpecVersion } from './spec.ts'

export type PluginSkill = {
  name: string
  description: string
  manualOnly: boolean
  dir: string
  file: string
}

export type LoadedPluginOk = {
  ok: true
  root: string
  dataDir: string
  specVersion: SpecVersion
  manifest: PluginManifest
  icon: string | null
  skills: PluginSkill[]
  mcpServers: PluginMcpServer[]
  hooks: HookHandler[]
  diagnostics: Diagnostic[]
}

export type LoadedPluginFailed = {
  ok: false
  root: string
  diagnostics: Diagnostic[]
}

export type LoadedPlugin = LoadedPluginOk | LoadedPluginFailed

function discoverSkills(realRoot: string): { skills: PluginSkill[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = []
  const entry = inspectRootEntry(realRoot, 'skills', 'directory')
  if (entry.kind === 'missing') return { skills: [], diagnostics }
  if (entry.kind === 'invalid') {
    diagnostics.push({ level: 'error', scope: 'skills', where: 'skills', message: entry.reason })
    return { skills: [], diagnostics }
  }

  let children: string[]
  try {
    children = readdirSync(entry.path)
  } catch (error) {
    diagnostics.push({
      level: 'error',
      scope: 'skills',
      where: 'skills',
      message: `Could not read skills directory: ${error instanceof Error ? error.message : String(error)}`,
    })
    return { skills: [], diagnostics }
  }

  const skills: PluginSkill[] = []
  for (const child of children.sort()) {
    const rawChild = join(entry.path, child)
    let realChild: string
    try {
      realChild = realpathSync(rawChild)
    } catch {
      continue
    }
    if (!isWithinRoot(realRoot, realChild)) {
      diagnostics.push({
        level: 'error',
        scope: 'skills',
        where: `skills/${child}`,
        message: `Skill directory "skills/${child}" resolves outside the plugin root.`,
      })
      continue
    }
    let childStats
    try {
      childStats = statSync(realChild)
    } catch {
      continue
    }
    if (!childStats.isDirectory()) continue

    const rawSkillMd = join(realChild, 'SKILL.md')
    if (!existsSync(rawSkillMd)) continue

    let realSkillMd: string
    try {
      realSkillMd = realpathSync(rawSkillMd)
    } catch (error) {
      diagnostics.push({
        level: 'error',
        scope: 'skills',
        where: `skills/${child}/SKILL.md`,
        message: `Could not resolve SKILL.md: ${error instanceof Error ? error.message : String(error)}`,
      })
      continue
    }
    if (!isWithinRoot(realRoot, realSkillMd)) {
      diagnostics.push({
        level: 'error',
        scope: 'skills',
        where: `skills/${child}/SKILL.md`,
        message: `SKILL.md in "skills/${child}" resolves outside the plugin root.`,
      })
      continue
    }
    if (!statSync(realSkillMd).isFile()) {
      diagnostics.push({
        level: 'error',
        scope: 'skills',
        where: `skills/${child}/SKILL.md`,
        message: `SKILL.md in "skills/${child}" is not a regular file.`,
      })
      continue
    }

    let text: string
    try {
      text = readFileSync(realSkillMd, 'utf8')
    } catch (error) {
      diagnostics.push({
        level: 'error',
        scope: 'skills',
        where: `skills/${child}/SKILL.md`,
        message: `Could not read SKILL.md: ${error instanceof Error ? error.message : String(error)}`,
      })
      continue
    }

    const { frontmatter } = parseFrontmatter<{
      name?: unknown
      description?: unknown
      'disable-model-invocation'?: unknown
    }>(text)
    const name = typeof frontmatter.name === 'string' ? frontmatter.name.trim() : ''
    const description = typeof frontmatter.description === 'string' ? frontmatter.description.trim() : ''
    if (!name || !description) {
      diagnostics.push({
        level: 'error',
        scope: 'skills',
        where: `skills/${child}/SKILL.md`,
        message: `Skill "skills/${child}" SKILL.md requires non-empty frontmatter "name" and "description".`,
      })
      continue
    }

    skills.push({
      name,
      description,
      manualOnly: frontmatter['disable-model-invocation'] === true,
      dir: realChild,
      file: realSkillMd,
    })
  }

  return { skills, diagnostics }
}

/** Loads and validates an Agent Plugin directory: Agent Plugins 1.1.0, or 1.0.0 read by the same rules. */
export function loadPlugin(root: string, options: { dataDir: string }): LoadedPlugin {
  if (!existsSync(root)) {
    return {
      ok: false,
      root,
      diagnostics: [{ level: 'error', scope: 'plugin', message: `Plugin directory "${root}" does not exist.` }],
    }
  }
  let realRoot: string
  try {
    realRoot = realpathSync(root)
  } catch (error) {
    return {
      ok: false,
      root,
      diagnostics: [
        {
          level: 'error',
          scope: 'plugin',
          message: `Could not resolve plugin root: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    }
  }
  if (!statSync(realRoot).isDirectory()) {
    return {
      ok: false,
      root: realRoot,
      diagnostics: [{ level: 'error', scope: 'plugin', message: `Plugin root "${root}" is not a directory.` }],
    }
  }

  const manifestResult = loadManifest(realRoot)
  if (!manifestResult.ok) {
    return { ok: false, root: realRoot, diagnostics: manifestResult.diagnostics }
  }

  const realDataDir = resolveWithNonexistent(options.dataDir)
  const icon = discoverIcon(realRoot)
  const skillsResult = discoverSkills(realRoot)
  const mcpResult = loadMcpServers(realRoot, realDataDir, manifestResult.specVersion)
  const hooksResult = loadHooks(realRoot, realDataDir, manifestResult.specVersion)

  return {
    ok: true,
    root: realRoot,
    dataDir: realDataDir,
    specVersion: manifestResult.specVersion,
    manifest: manifestResult.manifest,
    icon,
    skills: skillsResult.skills,
    mcpServers: mcpResult.servers,
    hooks: hooksResult.hooks,
    diagnostics: [
      ...manifestResult.diagnostics,
      ...skillsResult.diagnostics,
      ...mcpResult.diagnostics,
      ...hooksResult.diagnostics,
    ],
  }
}
