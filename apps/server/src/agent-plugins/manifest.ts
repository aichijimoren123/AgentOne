import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { inspectRootEntry, isWithinRoot } from './paths.ts'
import {
  isPlainObject,
  PLUGIN_SCHEMA_1_1,
  specVersionOfPluginSchema,
  type Diagnostic,
  type SpecVersion,
} from './spec.ts'

export type PluginAuthor = {
  name?: string
  email?: string
  url?: string
}

export type PluginManifest = {
  name: string
  displayName?: string
  version?: string
  description?: string
  author?: PluginAuthor
  homepage?: string
  repository?: string
  license?: string
  privacyPolicyUrl?: string
  termsOfServiceUrl?: string
  keywords?: string[]
  extensions?: Record<string, Record<string, unknown>>
}

const KNOWN_FIELDS = new Set([
  '$schema',
  'name',
  'displayName',
  'version',
  'description',
  'author',
  'homepage',
  'repository',
  'license',
  'privacyPolicyUrl',
  'termsOfServiceUrl',
  'keywords',
  'extensions',
])

const STRING_METADATA_FIELDS = [
  'displayName',
  'version',
  'description',
  'homepage',
  'repository',
  'license',
  'privacyPolicyUrl',
  'termsOfServiceUrl',
] as const

const AUTHOR_FIELDS = new Set(['name', 'email', 'url'])

export function isValidPluginName(name: string): boolean {
  if (name.length < 1 || name.length > 64) return false
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(name)) return false
  if (name.includes('--') || name.includes('..')) return false
  return true
}

export function validateExtensionsObject(
  value: unknown,
  where: string,
): { ok: true; data: Record<string, Record<string, unknown>> } | { ok: false; error: string } {
  if (!isPlainObject(value)) {
    return { ok: false, error: `${where} must be an object keyed by extension namespace.` }
  }
  const out: Record<string, Record<string, unknown>> = {}
  for (const [namespace, data] of Object.entries(value)) {
    if (!isPlainObject(data)) {
      return { ok: false, error: `${where}.${namespace} must be an object.` }
    }
    out[namespace] = data
  }
  return { ok: true, data: out }
}

export function loadManifest(
  realRoot: string,
):
  | { ok: true; manifest: PluginManifest; specVersion: SpecVersion; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = []
  const entry = inspectRootEntry(realRoot, 'plugin.json', 'file')
  if (entry.kind === 'missing') {
    diagnostics.push({ level: 'error', scope: 'plugin', where: 'plugin.json', message: 'plugin.json is missing.' })
    return { ok: false, diagnostics }
  }
  if (entry.kind === 'invalid') {
    diagnostics.push({ level: 'error', scope: 'plugin', where: 'plugin.json', message: entry.reason })
    return { ok: false, diagnostics }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(entry.path, 'utf8'))
  } catch (error) {
    diagnostics.push({
      level: 'error',
      scope: 'plugin',
      where: 'plugin.json',
      message: `plugin.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    })
    return { ok: false, diagnostics }
  }

  if (!isPlainObject(parsed)) {
    diagnostics.push({
      level: 'error',
      scope: 'plugin',
      where: 'plugin.json',
      message: 'plugin.json must contain a top-level JSON object.',
    })
    return { ok: false, diagnostics }
  }

  for (const key of Object.keys(parsed)) {
    if (!KNOWN_FIELDS.has(key)) {
      diagnostics.push({
        level: 'warning',
        scope: 'plugin',
        where: key,
        message: `Unknown top-level field "${key}" in plugin.json was ignored.`,
      })
    }
  }

  if (typeof parsed.$schema !== 'string' || !parsed.$schema) {
    diagnostics.push({
      level: 'error',
      scope: 'plugin',
      where: '$schema',
      message: 'plugin.json requires a non-empty string $schema field.',
    })
    return { ok: false, diagnostics }
  }
  const specVersion = specVersionOfPluginSchema(parsed.$schema)
  if (!specVersion) {
    diagnostics.push({
      level: 'error',
      scope: 'plugin',
      where: '$schema',
      message: `Unsupported plugin.json $schema "${parsed.$schema}". Expected Agent Plugins 1.1.0 ("${PLUGIN_SCHEMA_1_1}") or 1.0.0.`,
    })
    return { ok: false, diagnostics }
  }

  if (typeof parsed.name !== 'string' || !isValidPluginName(parsed.name)) {
    diagnostics.push({
      level: 'error',
      scope: 'plugin',
      where: 'name',
      message:
        'plugin.json "name" must be 1–64 lowercase alphanumeric characters, hyphens, or periods, starting and ending with alphanumeric, with no "--" or "..".',
    })
    return { ok: false, diagnostics }
  }

  const manifest: PluginManifest = { name: parsed.name }

  for (const field of STRING_METADATA_FIELDS) {
    const val = parsed[field]
    if (val === undefined) continue
    if (typeof val !== 'string') {
      diagnostics.push({
        level: 'error',
        scope: 'plugin',
        where: field,
        message: `plugin.json "${field}" must be a string.`,
      })
      return { ok: false, diagnostics }
    }
    manifest[field] = val
  }

  if (parsed.author !== undefined) {
    if (!isPlainObject(parsed.author)) {
      diagnostics.push({
        level: 'error',
        scope: 'plugin',
        where: 'author',
        message: 'plugin.json "author" must be an object.',
      })
      return { ok: false, diagnostics }
    }
    const author: PluginAuthor = {}
    for (const [key, val] of Object.entries(parsed.author)) {
      if (!AUTHOR_FIELDS.has(key)) {
        diagnostics.push({
          level: 'error',
          scope: 'plugin',
          where: `author.${key}`,
          message: `Unknown field "author.${key}" in plugin.json.`,
        })
        return { ok: false, diagnostics }
      }
      if (typeof val !== 'string') {
        diagnostics.push({
          level: 'error',
          scope: 'plugin',
          where: `author.${key}`,
          message: `plugin.json "author.${key}" must be a string.`,
        })
        return { ok: false, diagnostics }
      }
      author[key as keyof PluginAuthor] = val
    }
    manifest.author = author
  }

  if (parsed.keywords !== undefined) {
    if (!Array.isArray(parsed.keywords) || parsed.keywords.some((item) => typeof item !== 'string')) {
      diagnostics.push({
        level: 'error',
        scope: 'plugin',
        where: 'keywords',
        message: 'plugin.json "keywords" must be an array of strings.',
      })
      return { ok: false, diagnostics }
    }
    manifest.keywords = parsed.keywords
  }

  if (parsed.extensions !== undefined) {
    const checked = validateExtensionsObject(parsed.extensions, 'extensions')
    if (!checked.ok) {
      diagnostics.push({ level: 'error', scope: 'plugin', where: 'extensions', message: checked.error })
      return { ok: false, diagnostics }
    }
    manifest.extensions = checked.data
  }

  return { ok: true, manifest, specVersion, diagnostics }
}

const ICON_EXT_PRIORITY = ['png', 'svg', 'webp'] as const

/**
 * Discovers an icon candidate in `assets/` per §4.3.1:
 * regular file directly inside `assets/`, strictly lowercase filename `icon.<ext>`.
 * Failures never invalidate the plugin.
 */
export function discoverIcon(realRoot: string): string | null {
  const assets = inspectRootEntry(realRoot, 'assets', 'directory')
  if (assets.kind !== 'ok') return null
  let entries: string[]
  try {
    entries = readdirSync(assets.path)
  } catch {
    return null
  }
  const byExt = new Map<string, string>()
  for (const name of entries) {
    if (name !== name.toLowerCase()) continue
    const match = /^icon\.(png|svg|webp)$/.exec(name)
    if (!match) continue
    try {
      const real = realpathSync(join(assets.path, name))
      if (!isWithinRoot(realRoot, real)) continue
      if (!statSync(real).isFile()) continue
      byExt.set(match[1]!, real)
    } catch {
      continue
    }
  }
  for (const ext of ICON_EXT_PRIORITY) {
    const hit = byExt.get(ext)
    if (hit) return hit
  }
  return null
}
