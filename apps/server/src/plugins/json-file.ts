import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Config files the desk edits for the user: `mcp.json`, and anything else shaped like it.
 * A read never throws for a missing file; a write keeps one `.bak` of the file it replaces and
 * swaps the new one in with a rename, so an interrupted write cannot leave half a file behind.
 */

/** The file as a JSON object. A missing or empty file is `{}`; malformed JSON throws. */
export function readJsonObject(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {}
  const text = readFileSync(path, 'utf8').trim()
  if (!text) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new Error(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${path} does not hold a JSON object.`)
  }
  return parsed as Record<string, unknown>
}

/** Writes the object, keeping one backup of what was there. */
export function writeJsonObject(path: string, data: Record<string, unknown>) {
  mkdirSync(dirname(path), { recursive: true })
  if (existsSync(path)) copyFileSync(path, `${path}.bak`)
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`)
  renameSync(temporary, path)
}

/** `(size, mtimeMs)` of a file or folder, or `-` when there is none: it changes when the file is written. */
export function pathMark(path: string): string {
  try {
    const stats = statSync(path)
    return `${stats.size}:${Math.trunc(stats.mtimeMs)}`
  } catch {
    return '-'
  }
}

export function filesMark(paths: string[]): string {
  return paths.map(pathMark).join('|')
}
