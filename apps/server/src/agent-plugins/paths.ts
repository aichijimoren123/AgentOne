import { accessSync, constants, existsSync, lstatSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

/** Where user-level Agent Plugins live on this machine. `AGENT_PLUGINS_DIR` isolates tests. */
export function pluginsHome(): string {
  const override = process.env.AGENT_PLUGINS_DIR?.trim()
  if (override) return resolve(override)
  return join(homedir(), '.agents', 'plugins')
}

/** Persistent per-plugin data directory (`PLUGIN_DATA`), sibling to `pluginsHome()`. */
export function dataDirOf(pluginName: string, pluginsRoot = pluginsHome()): string {
  return join(dirname(resolve(pluginsRoot)), 'plugin-data', pluginName)
}

/**
 * Resolves `target` even if its leaf or trailing directories do not exist yet, by finding the
 * deepest existing ancestor and calling `realpathSync` on it.
 */
export function resolveWithNonexistent(target: string): string {
  const abs = resolve(target)
  if (existsSync(abs)) return realpathSync(abs)
  const parts: string[] = []
  let cur = abs
  while (!existsSync(cur)) {
    const parent = dirname(cur)
    if (parent === cur) return abs
    parts.unshift(basename(cur))
    cur = parent
  }
  return join(realpathSync(cur), ...parts)
}

/** True when `realTarget` stays inside `realRoot` (including equal to `realRoot`). */
export function isWithinRoot(realRoot: string, realTarget: string): boolean {
  const rel = relative(realRoot, realTarget)
  if (rel === '') return true
  return !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * Resolves a package path (which must start with `./` when `requireDotSlash` is true) against
 * `realRoot` and enforces containment after symlink resolution.
 */
export function resolveContainedPath(
  realRoot: string,
  candidate: string,
  options: { requireDotSlash?: boolean; allowNonexistent?: boolean } = {},
): { ok: true; path: string } | { ok: false; reason: string } {
  if (options.requireDotSlash && !candidate.startsWith('./')) {
    return { ok: false, reason: `Plugin-relative path "${candidate}" must begin with "./".` }
  }
  const joined = resolve(realRoot, candidate)
  if (!isWithinRoot(realRoot, joined)) {
    return { ok: false, reason: `Path "${candidate}" escapes the plugin root.` }
  }
  if (!existsSync(joined)) {
    if (!options.allowNonexistent) {
      return { ok: false, reason: `Path "${candidate}" does not exist.` }
    }
    const resolved = resolveWithNonexistent(joined)
    if (!isWithinRoot(realRoot, resolved)) {
      return { ok: false, reason: `Path "${candidate}" escapes the plugin root via symlink.` }
    }
    return { ok: true, path: resolved }
  }
  let real: string
  try {
    real = realpathSync(joined)
  } catch (error) {
    return { ok: false, reason: `Could not resolve "${candidate}": ${describe(error)}` }
  }
  if (!isWithinRoot(realRoot, real)) {
    return { ok: false, reason: `Path "${candidate}" resolves outside the plugin root.` }
  }
  return { ok: true, path: real }
}

/**
 * Resolves a fixed component location directly under `realRoot` (e.g. `plugin.json`, `mcp.json`,
 * `hooks.json`, `skills`, `assets`), checking that symlinks stay inside `realRoot` and verifying kind.
 */
export function inspectRootEntry(
  realRoot: string,
  entryName: string,
  expectedKind: 'file' | 'directory',
): { kind: 'missing' } | { kind: 'ok'; path: string } | { kind: 'invalid'; reason: string } {
  const raw = join(realRoot, entryName)
  try {
    lstatSync(raw)
  } catch {
    return { kind: 'missing' }
  }
  let real: string
  try {
    real = realpathSync(raw)
  } catch (error) {
    return { kind: 'invalid', reason: `${entryName} could not be resolved: ${describe(error)}` }
  }
  if (!isWithinRoot(realRoot, real)) {
    return { kind: 'invalid', reason: `${entryName} resolves outside the plugin root.` }
  }
  const stats = statSync(real)
  if (expectedKind === 'file' && !stats.isFile()) {
    return { kind: 'invalid', reason: `${entryName} is not a regular file.` }
  }
  if (expectedKind === 'directory' && !stats.isDirectory()) {
    return { kind: 'invalid', reason: `${entryName} is not a directory.` }
  }
  return { kind: 'ok', path: real }
}

/**
 * Single-pass, non-recursive replacement of `${PLUGIN_ROOT}` and `${PLUGIN_DATA}`.
 * Text introduced by replacement is not rescanned, and unrecognized placeholders remain literal.
 */
export function expandPlaceholders(value: string, vars: { root: string; data: string }): string {
  return value.replace(/\$\{PLUGIN_(ROOT|DATA)\}/g, (_, which: string) => (which === 'ROOT' ? vars.root : vars.data))
}

/**
 * Resolves a `command` token per Agent Plugins §7.2.1 / §7.3.1:
 * - No placeholder expansion.
 * - Either `./...` (resolved against `realRoot`, contained, regular executable file)
 * - Or a bare executable name (no `/` or `\`, resolved via platform executable search).
 */
export function resolveCommand(
  token: string,
  realRoot: string,
): { ok: true; command: string } | { ok: false; reason: string } {
  if (!token || typeof token !== 'string') {
    return { ok: false, reason: 'command must be a non-empty string.' }
  }
  if (token.includes('\0')) {
    return { ok: false, reason: 'command contains a NUL byte.' }
  }
  if (token.startsWith('./')) {
    const contained = resolveContainedPath(realRoot, token, { requireDotSlash: true })
    if (!contained.ok) return contained
    let stats
    try {
      stats = statSync(contained.path)
    } catch (error) {
      return { ok: false, reason: `command "${token}" cannot be stat'd: ${describe(error)}` }
    }
    if (!stats.isFile()) {
      return { ok: false, reason: `command "${token}" is not a regular file.` }
    }
    if (process.platform !== 'win32') {
      try {
        accessSync(contained.path, constants.X_OK)
      } catch {
        return { ok: false, reason: `command "${token}" is not executable.` }
      }
    }
    return { ok: true, command: contained.path }
  }
  if (token.includes('/') || token.includes('\\')) {
    return {
      ok: false,
      reason: `command "${token}" must be a bare executable name or a plugin-relative path starting with "./".`,
    }
  }
  if (/\s/.test(token)) {
    return { ok: false, reason: `command "${token}" must be a single executable token, not a shell string.` }
  }
  const found = Bun.which(token)
  if (!found) {
    return { ok: false, reason: `Executable "${token}" was not found on PATH.` }
  }
  return { ok: true, command: found }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
