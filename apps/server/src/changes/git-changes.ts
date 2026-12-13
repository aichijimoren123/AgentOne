import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { expandHome } from '../projects/folders.ts'

/**
 * What changed in a project's git working tree, for the side panel's Changes tab. Read-only: every
 * command here inspects; none touches the index or the working tree. See docs/plan/changes.md.
 */

export type ChangeMode = 'uncommitted' | 'unstaged' | 'staged' | 'branch'
export const CHANGE_MODES: readonly ChangeMode[] = ['uncommitted', 'unstaged', 'staged', 'branch']

export type ChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed'

export type ChangedFile = {
  /** Relative to the repository root, `/`-separated. */
  path: string
  /** Where a renamed file came from. */
  oldPath?: string
  status: ChangeStatus
  additions: number
  deletions: number
  binary: boolean
}

export type ChangeList =
  | { git: false }
  | {
      git: true
      /** The checked-out branch, or a short commit hash when detached; null before the first commit. */
      branch: string | null
      /** What `branch` mode compares against (`origin/main`), when there is one. */
      base: string | null
      /** The project folder inside the repository (`''` when it is the repository), for opening files. */
      prefix: string
      files: ChangedFile[]
      additions: number
      deletions: number
      truncated: boolean
    }

export type ChangedFileSide = { name: string; contents: string } | null

export type ChangedFileContents = {
  path: string
  oldFile: ChangedFileSide
  newFile: ChangedFileSide
  /** Either side is binary or too large to show; the sides are then null. */
  binary?: true
  tooLarge?: true
}

/** A request the changes API refuses, with the status to answer it with. */
export class ChangesError extends Error {
  readonly status: 400 | 404

  constructor(message: string, status: 400 | 404) {
    super(message)
    this.status = status
  }
}

const MAX_FILES = 2000
/** Past this a file is not read for a diff or counted line by line. */
export const MAX_FILE_BYTES = 1024 * 1024
const GIT_TIMEOUT_MS = 10_000
/** The tree of a repository with nothing in it: what `HEAD` means before the first commit. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

type GitResult = { ok: boolean; stdout: Buffer }

/** One git process a reader asks for. `plain` runs `argv` as given (no quoting config, the caller's env). */
type GitCall = { cwd: string; argv: string[]; plain?: true }

/**
 * A reader written once as a generator that yields each git process it needs and is handed back the result.
 * `runSync` answers with `Bun.spawnSync` (the exported functions, as before); `runAsync` with `Bun.spawn`, so
 * the HTTP routes never block the server while git works (`…Async` exports).
 */
type GitSteps<T> = Generator<GitCall, T, GitResult>

/** Never wait on a pager or a credential prompt. */
const GIT_ENV = { GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }

function spawnArgs(call: GitCall) {
  const argv = call.plain ? call.argv : ['git', '-c', 'core.quotepath=off', ...call.argv]
  const env = call.plain ? undefined : { ...process.env, ...GIT_ENV }
  return { argv, options: { cwd: call.cwd, stdout: 'pipe', stderr: 'ignore', timeout: GIT_TIMEOUT_MS, env } as const }
}

function spawnGitSync(call: GitCall): GitResult {
  try {
    const { argv, options } = spawnArgs(call)
    const result = Bun.spawnSync(argv, options)
    return { ok: result.exitCode === 0, stdout: result.stdout ?? Buffer.alloc(0) }
  } catch {
    return { ok: false, stdout: Buffer.alloc(0) }
  }
}

/** Git processes running at once for the async readers; the rest wait their turn. */
const MAX_GIT_PROCESSES = 6
let running = 0
const waiting: (() => void)[] = []

async function spawnGitAsync(call: GitCall): Promise<GitResult> {
  if (running >= MAX_GIT_PROCESSES) await new Promise<void>((resolve) => waiting.push(resolve))
  running++
  try {
    const { argv, options } = spawnArgs(call)
    const child = Bun.spawn(argv, options)
    const [stdout, exitCode] = await Promise.all([new Response(child.stdout).arrayBuffer(), child.exited])
    return { ok: exitCode === 0, stdout: Buffer.from(stdout) }
  } catch {
    return { ok: false, stdout: Buffer.alloc(0) }
  } finally {
    running--
    waiting.shift()?.()
  }
}

function runSync<T>(steps: GitSteps<T>): T {
  let step = steps.next()
  while (!step.done) step = steps.next(spawnGitSync(step.value))
  return step.value
}

async function runAsync<T>(steps: GitSteps<T>): Promise<T> {
  let step = steps.next()
  while (!step.done) step = steps.next(await spawnGitAsync(step.value))
  return step.value
}

function* git(cwd: string, args: string[]): GitSteps<GitResult> {
  return yield { cwd, argv: args }
}

function* gitText(cwd: string, args: string[]): GitSteps<string | null> {
  const result = yield* git(cwd, args)
  return result.ok ? result.stdout.toString().trim() || null : null
}

/** The repository's top folder, when `folder` is inside a git work tree. */
export function repoRoot(workspacePath: string): string | null {
  return runSync(repoRootSteps(workspacePath))
}

export function repoRootAsync(workspacePath: string): Promise<string | null> {
  return runAsync(repoRootSteps(workspacePath))
}

function* repoRootSteps(workspacePath: string): GitSteps<string | null> {
  const folder = expandHome(workspacePath)
  if (!existsSync(folder)) return null
  return yield* gitText(folder, ['rev-parse', '--show-toplevel'])
}

function* headCommit(root: string) {
  return yield* gitText(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
}

function* currentBranch(root: string) {
  return (
    (yield* gitText(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])) ??
    (yield* gitText(root, ['rev-parse', '--short', 'HEAD']))
  )
}

/** What `branch` mode compares against: the upstream, else the remote's default, else main/master. */
export function branchBase(root: string): string | null {
  return runSync(branchBaseSteps(root))
}

function* branchBaseSteps(root: string): GitSteps<string | null> {
  const upstream = yield* gitText(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])
  if (upstream) return upstream
  const remoteHead = yield* gitText(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  if (remoteHead) return remoteHead
  for (const candidate of ['origin/main', 'origin/master', 'main', 'master']) {
    if (yield* gitText(root, ['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`])) {
      if (candidate !== (yield* currentBranch(root))) return candidate
    }
  }
  return null
}

/**
 * What `branch` mode compares with when the caller knows: a chat's worktree branch started from
 * `commit` on the branch called `label` (docs/plan/lody-m2.md §3.3). It has no upstream, so guessing
 * the base from origin/HEAD or main could compare it with the wrong branch.
 */
export type BranchBase = { commit: string; label: string }

/** The commit or tree a mode's "before" side is, and whether its "after" side is the work tree. */
function* sides(
  root: string,
  mode: ChangeMode,
  known?: BranchBase,
): GitSteps<{ before: string | null; worktree: boolean; base: string | null }> {
  const head = (yield* headCommit(root)) ?? EMPTY_TREE
  switch (mode) {
    case 'uncommitted':
      return { before: head, worktree: true, base: null }
    case 'unstaged':
      // `null`: the index.
      return { before: null, worktree: true, base: null }
    case 'staged':
      return { before: head, worktree: false, base: null }
    case 'branch': {
      if (known) {
        const mergeBase = yield* gitText(root, ['merge-base', 'HEAD', known.commit])
        return { before: mergeBase ?? known.commit, worktree: true, base: known.label }
      }
      const base = yield* branchBaseSteps(root)
      const mergeBase = base ? yield* gitText(root, ['merge-base', 'HEAD', base]) : null
      return { before: mergeBase ?? head, worktree: true, base }
    }
  }
}

function diffArgs(mode: ChangeMode, before: string | null) {
  if (mode === 'staged') return ['diff', '--cached', '-M', before ?? EMPTY_TREE]
  if (before === null) return ['diff', '-M']
  return ['diff', '-M', before]
}

/** `git diff --name-status -z`: `M\0path\0`, `R100\0old\0new\0`. */
export function parseNameStatus(output: string) {
  const parts = output.split('\0')
  const entries: { status: ChangeStatus; path: string; oldPath?: string }[] = []
  for (let i = 0; i < parts.length;) {
    const code = parts[i++]
    if (!code) continue
    const letter = code[0]
    if (letter === 'R' || letter === 'C') {
      const oldPath = parts[i++] ?? ''
      const path = parts[i++] ?? ''
      entries.push(letter === 'R' ? { status: 'renamed', path, oldPath } : { status: 'added', path })
    } else {
      const path = parts[i++] ?? ''
      entries.push({ status: letter === 'A' ? 'added' : letter === 'D' ? 'deleted' : 'modified', path })
    }
  }
  return entries
}

/** `git diff --numstat -z`: `adds\tdels\tpath\0`, renames as `adds\tdels\t\0old\0new\0`; `-` for binary. */
export function parseNumstat(output: string) {
  const parts = output.split('\0')
  const counts = new Map<string, { additions: number; deletions: number; binary: boolean }>()
  for (let i = 0; i < parts.length;) {
    const head = parts[i++]
    if (!head) continue
    const [adds = '', dels = '', inlinePath = ''] = head.split('\t')
    let path = inlinePath
    if (!inlinePath) {
      i++ // the old path of a rename
      path = parts[i++] ?? ''
    }
    const binary = adds === '-' || dels === '-'
    counts.set(path, { additions: binary ? 0 : Number(adds) || 0, deletions: binary ? 0 : Number(dels) || 0, binary })
  }
  return counts
}

function looksBinary(bytes: Uint8Array) {
  const length = Math.min(bytes.length, 8000)
  for (let i = 0; i < length; i++) if (bytes[i] === 0) return true
  return false
}

function countLines(text: string) {
  if (!text) return 0
  const lines = text.split('\n').length
  return text.endsWith('\n') ? lines - 1 : lines
}

/** An untracked file counted as added: every line, unless it is binary or too large to read. */
function untrackedEntry(root: string, path: string): ChangedFile {
  const file = resolve(root, path)
  try {
    const size = statSync(file).size
    if (size > MAX_FILE_BYTES) return { path, status: 'added', additions: 0, deletions: 0, binary: true }
    const bytes = readFileSync(file)
    if (looksBinary(bytes)) return { path, status: 'added', additions: 0, deletions: 0, binary: true }
    return { path, status: 'added', additions: countLines(bytes.toString('utf8')), deletions: 0, binary: false }
  } catch {
    return { path, status: 'added', additions: 0, deletions: 0, binary: false }
  }
}

export type ListOptions = {
  base?: BranchBase
  /**
   * Only these repository paths (a turn's files): line counts and untracked files are read for them alone, so a
   * busy repository costs no more than the few files asked about. A renamed file is kept under either name.
   */
  paths?: string[]
}

/** Everything that differs in `mode`, sorted by path. `null` when `workspacePath` is not in a git repository. */
export function listChanges(workspacePath: string, mode: ChangeMode, options: ListOptions = {}): ChangeList {
  return runSync(listChangesSteps(workspacePath, mode, options))
}

/** `listChanges` without blocking the server while git runs. */
export function listChangesAsync(workspacePath: string, mode: ChangeMode, options: ListOptions = {}) {
  return runAsync(listChangesSteps(workspacePath, mode, options))
}

/** `-- :(literal)a :(literal)b`: paths exactly as given, no globbing. */
function literalPathspec(paths: Iterable<string>) {
  return ['--', ...[...paths].map((path) => `:(literal)${path}`)]
}

function* listChangesSteps(workspacePath: string, mode: ChangeMode, options: ListOptions): GitSteps<ChangeList> {
  const root = yield* repoRootSteps(workspacePath)
  if (!root) return { git: false }
  const { before, worktree, base } = yield* sides(root, mode, options.base)
  const args = diffArgs(mode, before)
  const wanted = options.paths ? new Set(options.paths) : null

  // Every changed path (cheap: no contents), so a rename is still matched by either of its names.
  let statuses = parseNameStatus((yield* git(root, [...args, '--name-status', '-z'])).stdout.toString())
  if (wanted) {
    statuses = statuses.filter((entry) => wanted.has(entry.path) || (entry.oldPath && wanted.has(entry.oldPath)))
  }
  // Line counts read the contents, so only for the files kept.
  const counted = new Set(statuses.flatMap((entry) => (entry.oldPath ? [entry.path, entry.oldPath] : [entry.path])))
  const counts =
    wanted && counted.size === 0
      ? new Map<string, { additions: number; deletions: number; binary: boolean }>()
      : parseNumstat(
          (yield* git(root, [
            ...args,
            '--numstat',
            '-z',
            ...(wanted ? literalPathspec(counted) : []),
          ])).stdout.toString(),
        )
  const files: ChangedFile[] = statuses.map((entry) => ({
    ...entry,
    ...(counts.get(entry.path) ?? { additions: 0, deletions: 0, binary: false }),
  }))

  if (worktree && (!wanted || wanted.size > 0)) {
    const untracked = (yield* git(root, [
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
      ...(wanted ? literalPathspec(wanted) : []),
    ])).stdout
      .toString()
      .split('\0')
    for (const path of untracked) if (path && (!wanted || wanted.has(path))) files.push(untrackedEntry(root, path))
  }

  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const truncated = files.length > MAX_FILES
  const shown = truncated ? files.slice(0, MAX_FILES) : files
  return {
    git: true,
    branch: yield* currentBranch(root),
    base,
    prefix: repoRelative(root, root, expandHome(workspacePath)) ?? '',
    files: shown,
    additions: shown.reduce((sum, file) => sum + file.additions, 0),
    deletions: shown.reduce((sum, file) => sum + file.deletions, 0),
    truncated,
  }
}

export type ChangePatch = {
  /** Unified diff text, one `diff --git` section per file, for `parsePatchFiles`. */
  patch: string
  /** Some files were left out to keep the patch under `MAX_PATCH_BYTES`. */
  truncated: boolean
}

/** Past this the patch stops at a file boundary: the list still names every file. */
export const MAX_PATCH_BYTES = 8 * 1024 * 1024
/** Untracked files get a patch each (a process per file), so only this many. */
const MAX_UNTRACKED_PATCHES = 300

/**
 * The patch for `mode`: what `git diff` prints, plus untracked files shown as added. `paths` limits
 * it to those files (a turn's share); `ignoreWhitespace` is `git diff -w`.
 */
export function changesPatch(workspacePath: string, mode: ChangeMode, options: PatchOptions = {}): ChangePatch | null {
  return runSync(changesPatchSteps(workspacePath, mode, options))
}

/** `changesPatch` without blocking the server while git runs. */
export function changesPatchAsync(workspacePath: string, mode: ChangeMode, options: PatchOptions = {}) {
  return runAsync(changesPatchSteps(workspacePath, mode, options))
}

type PatchOptions = { paths?: string[]; ignoreWhitespace?: boolean; base?: BranchBase }

function* changesPatchSteps(
  workspacePath: string,
  mode: ChangeMode,
  options: PatchOptions,
): GitSteps<ChangePatch | null> {
  const root = yield* repoRootSteps(workspacePath)
  if (!root) return null
  if (options.paths && options.paths.length === 0) return { patch: '', truncated: false }
  const { before, worktree } = yield* sides(root, mode, options.base)
  const flags = ['--no-color', '--no-ext-diff', '--patch', '-U3', ...(options.ignoreWhitespace ? ['-w'] : [])]
  const pathspec = options.paths ? literalPathspec(options.paths) : []

  let patch = (yield* git(root, [...diffArgs(mode, before), ...flags, ...pathspec])).stdout.toString()
  let truncated = false
  if (patch.length > MAX_PATCH_BYTES) {
    patch = cutAtFile(patch, MAX_PATCH_BYTES)
    truncated = true
  }

  if (worktree && !truncated) {
    const wanted = options.paths ? new Set(options.paths) : null
    const untracked = (yield* git(root, ['ls-files', '--others', '--exclude-standard', '-z', ...pathspec])).stdout
      .toString()
      .split('\0')
      .filter((path) => path && (!wanted || wanted.has(path)))
    for (const [index, path] of untracked.entries()) {
      if (index >= MAX_UNTRACKED_PATCHES) {
        truncated = true
        break
      }
      try {
        if (statSync(resolve(root, path)).size > MAX_FILE_BYTES) continue
      } catch {
        continue
      }
      // Exit status 1 means "they differ", which is the point; read the output either way.
      const added = (yield {
        cwd: root,
        argv: ['git', 'diff', '--no-index', ...flags, '--', '/dev/null', path],
        plain: true,
      }).stdout.toString()
      if (patch.length + added.length > MAX_PATCH_BYTES) {
        truncated = true
        break
      }
      patch += added
    }
  }
  return { patch, truncated }
}

/** The patch up to the last whole file section before `limit` characters. */
function cutAtFile(patch: string, limit: number) {
  const cut = patch.lastIndexOf('\ndiff --git ', limit)
  return cut > 0 ? patch.slice(0, cut + 1) : ''
}

/** A `/`-separated path inside the repository, or an error: no `..`, no absolute paths, no `.git`. */
function checkedPath(root: string, path: string) {
  const clean = path.replaceAll('\\', '/').replace(/^\.\/+/, '')
  if (!clean || isAbsolute(clean) || clean.split('/').some((part) => part === '..' || part === '')) {
    throw new ChangesError('Use a path inside the project.', 400)
  }
  if (clean === '.git' || clean.startsWith('.git/')) throw new ChangesError('Use a path inside the project.', 400)
  const full = resolve(root, clean)
  if (full !== root && !full.startsWith(root + sep)) throw new ChangesError('Use a path inside the project.', 400)
  return { clean, full }
}

/** A side of the diff as text, or a marker when it is binary or too large. */
function side(bytes: Buffer | null, name: string): ChangedFileSide | 'binary' | 'tooLarge' {
  if (bytes === null) return null
  if (bytes.length > MAX_FILE_BYTES) return 'tooLarge'
  if (looksBinary(bytes)) return 'binary'
  return { name, contents: bytes.toString('utf8') }
}

/** A blob at `ref:path` (`:path` is the index), or null when it is not there. */
function* blob(root: string, spec: string) {
  const result = yield* git(root, ['show', spec])
  return result.ok ? result.stdout : null
}

function workTreeFile(full: string, root: string) {
  if (!existsSync(full)) return null
  // A symlink out of the repository is shown as missing rather than followed.
  try {
    const real = realpathSync(full)
    const realRoot = realpathSync(root)
    if (real !== realRoot && !real.startsWith(realRoot + sep)) return null
    if (!statSync(real).isFile()) return null
    if (statSync(real).size > MAX_FILE_BYTES) return Buffer.alloc(MAX_FILE_BYTES + 1)
    return readFileSync(real)
  } catch {
    return null
  }
}

/**
 * Both sides of one file in `mode`: before from git (`HEAD`, the index, or the merge base), after
 * from the work tree (the index for `staged`). `oldPath` is where a renamed file was before.
 */
export function readChangedFile(
  workspacePath: string,
  mode: ChangeMode,
  path: string,
  oldPath?: string,
  options: { base?: BranchBase } = {},
): ChangedFileContents {
  return runSync(readChangedFileSteps(workspacePath, mode, path, oldPath, options))
}

/** `readChangedFile` without blocking the server while git runs. */
export function readChangedFileAsync(
  workspacePath: string,
  mode: ChangeMode,
  path: string,
  oldPath?: string,
  options: { base?: BranchBase } = {},
) {
  return runAsync(readChangedFileSteps(workspacePath, mode, path, oldPath, options))
}

function* readChangedFileSteps(
  workspacePath: string,
  mode: ChangeMode,
  path: string,
  oldPath: string | undefined,
  options: { base?: BranchBase },
): GitSteps<ChangedFileContents> {
  const root = yield* repoRootSteps(workspacePath)
  if (!root) throw new ChangesError('This project is not a git repository.', 404)
  const { clean, full } = checkedPath(root, path)
  const before = oldPath ? checkedPath(root, oldPath).clean : clean
  const { before: ref, worktree } = yield* sides(root, mode, options.base)

  const oldBytes =
    ref === null ? yield* blob(root, `:${before}`) : ref === EMPTY_TREE ? null : yield* blob(root, `${ref}:${before}`)
  const newBytes = worktree ? workTreeFile(full, root) : yield* blob(root, `:${clean}`)

  const oldSide = side(oldBytes, before)
  const newSide = side(newBytes, clean)
  if (oldSide === 'tooLarge' || newSide === 'tooLarge')
    return { path: clean, oldFile: null, newFile: null, tooLarge: true }
  if (oldSide === 'binary' || newSide === 'binary') return { path: clean, oldFile: null, newFile: null, binary: true }
  if (oldSide === null && newSide === null) throw new ChangesError('That file has no changes here.', 404)
  return { path: clean, oldFile: oldSide, newFile: newSide }
}

/**
 * A path a tool was given (absolute, `~/…`, or relative to the session's folder) as a path inside
 * the repository, or null when it is outside it.
 */
export function repoRelative(root: string, cwd: string, toolPath: string): string | null {
  const absolute = resolve(cwd, expandHome(toolPath.trim()))
  const roots = new Set([root, realOrSelf(root)])
  // `/var/…` and `/private/var/…` are one folder on macOS; compare real paths as well.
  for (const target of new Set([absolute, realOfExisting(absolute)])) {
    for (const base of roots) {
      if (target === base) return ''
      const inside = relative(base, target)
      if (inside && !inside.startsWith('..') && !isAbsolute(inside)) return inside.split(sep).join('/')
    }
  }
  return null
}

function realOrSelf(path: string) {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** The real path of `path`, resolving its nearest folder that exists (the file may be deleted). */
function realOfExisting(path: string): string {
  let dir = path
  const rest: string[] = []
  while (!existsSync(dir)) {
    const parent = dirname(dir)
    if (parent === dir) return path
    rest.unshift(basename(dir))
    dir = parent
  }
  return join(realOrSelf(dir), ...rest)
}
