import { closeSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync, type Dirent } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { expandHome } from './folders.ts'

/**
 * Read-only browsing of a project's files for the side panel: one folder at a time, one file's
 * text, and a name search. Every path is relative to the project folder and must stay inside it.
 */

export type FileEntry = {
  name: string
  kind: 'dir' | 'file'
  /** Bytes, for files. */
  size?: number
  /** Left out by `.gitignore` (or inside a folder that is). */
  ignored: boolean
}

export type FileListing = {
  /** The folder, relative to the project; `''` is the project folder itself. */
  path: string
  entries: FileEntry[]
  truncated: boolean
}

export type FileContent =
  | { path: string; size: number; content: string }
  | { path: string; size: number; binary: true }
  | { path: string; size: number; tooLarge: true }

export type FileSearchResult = { path: string; kind: 'dir' | 'file' }

/** A request the files API refuses, with the status to answer it with. */
export class FileAccessError extends Error {
  readonly status: 400 | 404

  constructor(message: string, status: 400 | 404) {
    super(message)
    this.status = status
  }
}

export const MAX_ENTRIES = 2000
export const MAX_FILE_BYTES = 1024 * 1024
const MAX_INDEX = 50_000
const INDEX_TTL_MS = 30_000
const BINARY_SNIFF_BYTES = 8000
/** Folders a walk without git skips: generated, vendored, or version control. */
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.turbo', '.cache', 'coverage'])

function projectRoot(workspacePath: string) {
  try {
    const root = realpathSync(expandHome(workspacePath))
    if (statSync(root).isDirectory()) return root
  } catch {
    // reported below
  }
  throw new FileAccessError(`There is no folder at ${workspacePath} on this machine.`, 404)
}

function isInside(root: string, path: string) {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

/** `.git` is never shown or read. */
function inGitFolder(rel: string) {
  return rel.split(/[\\/]/).includes('.git')
}

/**
 * The real path of `rel` inside the project, refusing anything that leaves it: `..`, absolute
 * paths, and links that point outside. Returns the project root too, and `rel` cleaned up.
 */
export function resolveInProject(workspacePath: string, rel: string) {
  const root = projectRoot(workspacePath)
  const raw = (rel ?? '').trim()
  if (raw.includes('\0') || isAbsolute(raw) || raw.length > 1024) {
    throw new FileAccessError('Use a path inside the project.', 400)
  }
  const target = resolve(root, raw)
  if (!isInside(root, target)) throw new FileAccessError('Use a path inside the project.', 400)
  let real: string
  try {
    real = realpathSync(target)
  } catch {
    throw new FileAccessError(`There is no ${raw || 'folder'} in this project.`, 404)
  }
  if (!isInside(root, real)) throw new FileAccessError('That path leads outside the project.', 400)
  const cleaned = relative(root, target).split(sep).join('/')
  if (inGitFolder(cleaned) || inGitFolder(relative(root, real))) {
    throw new FileAccessError('The .git folder is not shown.', 400)
  }
  return { root, abs: real, rel: cleaned }
}

/** Folders first, then files; names starting with a dot first, then case-insensitive and numeric. */
export function compareEntries(a: { name: string; kind: string }, b: { name: string; kind: string }) {
  if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
  const aDot = a.name.startsWith('.')
  const bDot = b.name.startsWith('.')
  if (aDot !== bDot) return aDot ? -1 : 1
  return a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) || (a.name < b.name ? -1 : 1)
}

function entryKind(dir: string, entry: Dirent): { kind: 'dir' | 'file'; size?: number } | null {
  if (entry.isDirectory()) return { kind: 'dir' }
  if (entry.isFile() || entry.isSymbolicLink()) {
    try {
      const stat = statSync(join(dir, entry.name))
      if (stat.isDirectory()) return { kind: 'dir' }
      if (stat.isFile()) return { kind: 'file', size: stat.size }
    } catch {
      // a broken link: leave it out
    }
  }
  return null
}

/** Which of `paths` (relative to `root`, folders ending in `/`) git ignores. Empty outside a repository. */
function gitIgnored(root: string, paths: string[]): Set<string> {
  if (!paths.length) return new Set()
  try {
    const result = Bun.spawnSync(['git', 'check-ignore', '--stdin', '-z'], {
      cwd: root,
      stdin: new TextEncoder().encode(paths.join('\0') + '\0'),
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: 3000,
    })
    // 0: some are ignored, 1: none are, 128: not a repository.
    if (result.exitCode !== 0) return new Set()
    return new Set(result.stdout.toString().split('\0').filter(Boolean))
  } catch {
    return new Set()
  }
}

/** The entries of one folder in the project, `.git` left out. */
export function listProjectFiles(workspacePath: string, rel: string): FileListing {
  const { root, abs, rel: path } = resolveInProject(workspacePath, rel)
  if (!statSync(abs).isDirectory()) throw new FileAccessError(`${path} is not a folder.`, 400)

  const all: Omit<FileEntry, 'ignored'>[] = []
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (entry.name === '.git') continue
    const kind = entryKind(abs, entry)
    if (kind) all.push({ name: entry.name, ...kind })
  }
  all.sort(compareEntries)
  const shown = all.slice(0, MAX_ENTRIES)

  const prefix = path ? `${path}/` : ''
  const asked = shown.map((entry) => `${prefix}${entry.name}${entry.kind === 'dir' ? '/' : ''}`)
  const ignored = gitIgnored(root, path ? [`${path}/`, ...asked] : asked)
  const folderIgnored = path ? ignored.has(`${path}/`) || ignored.has(path) : false
  const entries = shown.map((entry, i) => ({
    ...entry,
    ignored: folderIgnored || ignored.has(asked[i]!) || ignored.has(asked[i]!.replace(/\/$/, '')),
  }))
  return { path, entries, truncated: all.length > MAX_ENTRIES }
}

function looksBinary(abs: string) {
  const fd = openSync(abs, 'r')
  try {
    const buffer = Buffer.alloc(BINARY_SNIFF_BYTES)
    const read = readSync(fd, buffer, 0, BINARY_SNIFF_BYTES, 0)
    return buffer.subarray(0, read).includes(0)
  } finally {
    closeSync(fd)
  }
}

/** One file's text; binary and very large files only report their size. */
export function readProjectFile(workspacePath: string, rel: string): FileContent {
  const { abs, rel: path } = resolveInProject(workspacePath, rel)
  const stat = statSync(abs)
  if (!stat.isFile()) throw new FileAccessError(`${path || 'That'} is not a file.`, 400)
  if (stat.size > MAX_FILE_BYTES) return { path, size: stat.size, tooLarge: true }
  if (looksBinary(abs)) return { path, size: stat.size, binary: true }
  return { path, size: stat.size, content: readFileSync(abs, 'utf8') }
}

// --- search ---

type Index = { at: number; entries: FileSearchResult[] }
const indexes = new Map<string, Index>()

function gitFiles(root: string): string[] | null {
  try {
    const result = Bun.spawnSync(['git', 'ls-files', '-co', '--exclude-standard', '-z'], {
      cwd: root,
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: 5000,
    })
    if (result.exitCode !== 0) return null
    return result.stdout.toString().split('\0').filter(Boolean)
  } catch {
    return null
  }
}

function walkFiles(root: string): string[] {
  const files: string[] = []
  const queue = ['']
  while (queue.length && files.length < MAX_INDEX) {
    const rel = queue.shift()!
    let entries: Dirent[]
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const path = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) queue.push(path)
      } else if (entry.isFile()) {
        files.push(path)
        if (files.length >= MAX_INDEX) break
      }
    }
  }
  return files
}

/** Every file in the project and the folders that hold them, cached for a short while. */
function projectIndex(root: string): FileSearchResult[] {
  const cached = indexes.get(root)
  if (cached && Date.now() - cached.at < INDEX_TTL_MS) return cached.entries
  const files = (gitFiles(root) ?? walkFiles(root)).filter((path) => !inGitFolder(path)).slice(0, MAX_INDEX)
  const dirs = new Set<string>()
  for (const file of files) {
    let slash = file.lastIndexOf('/')
    while (slash > 0) {
      const dir = file.slice(0, slash)
      if (dirs.has(dir)) break
      dirs.add(dir)
      slash = dir.lastIndexOf('/')
    }
  }
  const entries: FileSearchResult[] = [
    ...[...dirs].map((path) => ({ path, kind: 'dir' as const })),
    ...files.map((path) => ({ path, kind: 'file' as const })),
  ]
  indexes.set(root, { at: Date.now(), entries })
  return entries
}

/** Forgets the cached search index, so the next search sees new and removed files. */
export function refreshProjectFiles(workspacePath: string) {
  indexes.delete(projectRoot(workspacePath))
}

/** How many characters `query` skips over when read as a subsequence of `text`, or -1 if it is not one. */
function subsequenceGaps(text: string, query: string) {
  let gaps = 0
  let at = -1
  for (const ch of query) {
    const next = text.indexOf(ch, at + 1)
    if (next < 0) return -1
    if (at >= 0) gaps += next - at - 1
    at = next
  }
  return gaps
}

/** Higher is better; 0 means no match. */
export function scoreMatch(path: string, query: string) {
  const lowerPath = path.toLowerCase()
  const name = lowerPath.slice(lowerPath.lastIndexOf('/') + 1)
  const tidy = -path.length / 100
  if (query.includes('/')) {
    if (lowerPath.includes(query)) return 500 + tidy
    const gaps = subsequenceGaps(lowerPath, query)
    return gaps < 0 ? 0 : 100 - Math.min(gaps, 90) + tidy
  }
  if (name === query) return 1000 + tidy
  if (name.startsWith(query)) return 800 + tidy
  const at = name.indexOf(query)
  if (at >= 0) return 600 - Math.min(at, 50) + tidy
  const nameGaps = subsequenceGaps(name, query)
  if (nameGaps >= 0) return 400 - Math.min(nameGaps, 90) + tidy
  if (lowerPath.includes(query)) return 200 + tidy
  const pathGaps = subsequenceGaps(lowerPath, query)
  return pathGaps < 0 ? 0 : 100 - Math.min(pathGaps, 90) + tidy
}

/** Files and folders whose name matches `query`, best first. */
export function searchProjectFiles(workspacePath: string, query: string, limit = 50): FileSearchResult[] {
  const root = projectRoot(workspacePath)
  const q = query.trim().toLowerCase().replace(/\s+/g, '')
  if (!q) return []
  const scored: { entry: FileSearchResult; score: number }[] = []
  for (const entry of projectIndex(root)) {
    const score = scoreMatch(entry.path, q)
    if (score > 0) scored.push({ entry, score })
  }
  scored.sort((a, b) => b.score - a.score || a.entry.path.localeCompare(b.entry.path))
  return scored.slice(0, limit).map((item) => item.entry)
}
