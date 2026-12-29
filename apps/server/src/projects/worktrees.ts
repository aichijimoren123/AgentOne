import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { expandHome } from './folders.ts'

/**
 * A chat's own git worktree (docs/plan/lody-m2.md §3.2). The agent, Files, Changes and terminals of
 * that chat work there, on a branch of its own, so two chats in one project never edit the same
 * files. Plain `git` calls, synchronous: a worktree takes well under a second for an ordinary repo.
 *
 * The branch is never deleted here. Removing a worktree first commits whatever was left in it, so the
 * user's work is always on the branch.
 */

export class WorktreeError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 | 500 = 400,
  ) {
    super(message)
    this.name = 'WorktreeError'
  }
}

export type Worktree = {
  /** What `git worktree remove` takes. */
  root: string
  /** Where the chat works: `root`, or the project's subfolder inside it. */
  path: string
  branch: string
  /** The branch the project folder was on; null on a detached HEAD. */
  baseRef: string | null
  baseCommit: string
}

/** pi's project configuration. Often not committed, so a fresh worktree would not have it. */
const PROJECT_CONFIG = ['.pi', '.agents']
const GIT_TIMEOUT_MS = 60_000
const SAVE_MESSAGE = 'desk: save work before removing the worktree'

function run(cwd: string, args: string[]) {
  const result = Bun.spawnSync(['git', ...args], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: GIT_TIMEOUT_MS,
    // Never wait on a credential or editor prompt nobody can answer.
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' },
  })
  return { ok: result.exitCode === 0, stdout: result.stdout.toString().trim(), stderr: result.stderr.toString().trim() }
}

function must(cwd: string, args: string[], what: string) {
  const result = run(cwd, args)
  if (!result.ok) throw new WorktreeError(`${what}: ${result.stderr || `git ${args[0]} failed`}`, 500)
  return result.stdout
}

/** The repository's top folder and the project's place in it. */
function repositoryOf(projectPath: string) {
  const folder = expandHome(projectPath)
  if (!existsSync(folder)) throw new WorktreeError(`There is no folder at ${projectPath} on this machine.`)
  const top = run(folder, ['rev-parse', '--show-toplevel'])
  if (!top.ok || !top.stdout) {
    throw new WorktreeError('This project is not a git repository, so it cannot have a worktree of its own.')
  }
  // Compare real paths: a temp or symlinked folder is reported by git with its links resolved.
  const sub = relative(top.stdout, realpathSync(folder))
  return { folder, top: top.stdout, sub: sub.startsWith('..') || isAbsolute(sub) ? '' : sub }
}

/** `sess_AbCdEf123…` → `abcdef12`. Lower case: on macOS branch names that differ in case collide. */
function shortId(sessionId: string) {
  return (
    sessionId
      .replace(/^[a-z]+_/, '')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 8)
      .toLowerCase() || 'chat'
  )
}

function branchExists(top: string, branch: string) {
  return run(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).ok
}

/**
 * The repository's local branches, most recently committed first, for choosing what a new worktree
 * starts from. Empty when the folder is missing or not a git repository.
 */
export function listBranches(projectPath: string): string[] {
  const folder = expandHome(projectPath)
  if (!existsSync(folder)) return []
  const result = run(folder, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads'])
  if (!result.ok) return []
  return result.stdout.split('\n').filter(Boolean)
}

/**
 * Makes the chat's worktree on a new branch. It starts from the project folder's checked-out commit,
 * or from the tip of `base` (a local branch) when one is given.
 */
export function createWorktree(input: {
  projectPath: string
  projectSlug: string
  sessionId: string
  dataDir: string
  base?: string
}): Worktree {
  const { folder, top, sub } = repositoryOf(input.projectPath)
  const head = input.base ? baseOf(top, input.base) : run(folder, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  if (!head.ok || !head.stdout) {
    throw new WorktreeError('This repository has no commit yet. Commit once, then start a chat in a worktree.')
  }
  const symbolic = input.base
    ? { ok: true, stdout: input.base }
    : run(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const id = shortId(input.sessionId)

  let n = 1
  const suffix = () => (n === 1 ? '' : `-${n}`)
  const place = () => join(input.dataDir, 'worktrees', input.projectSlug, `${id}${suffix()}`)
  while (branchExists(top, `desk/${id}${suffix()}`) || existsSync(place())) n++
  const branch = `desk/${id}${suffix()}`
  const root = place()

  mkdirSync(dirname(root), { recursive: true })
  must(top, ['worktree', 'add', '-q', '-b', branch, root, head.stdout], 'Could not make the worktree')
  const path = sub ? join(root, sub) : root
  linkProjectConfig(folder, path, sub)
  return {
    root,
    path,
    branch,
    baseRef: symbolic.ok && symbolic.stdout ? symbolic.stdout : null,
    baseCommit: head.stdout,
  }
}

/** The tip of a local branch a worktree starts from; a name that is not one is refused. */
function baseOf(top: string, base: string) {
  if (base.startsWith('-') || !branchExists(top, base)) {
    throw new WorktreeError(`There is no branch ${base} in this repository.`)
  }
  return run(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${base}^{commit}`])
}

/**
 * Links the project folder's `.pi` and `.agents` into the worktree when git does not track them (a
 * tracked one is already there, at the branch's version), so the chat keeps the project's skills and
 * MCP servers. The links go into the repository's exclude file, which every worktree shares, so they
 * never show up as changes.
 */
function linkProjectConfig(projectFolder: string, worktreePath: string, sub: string) {
  const common = run(worktreePath, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  for (const name of PROJECT_CONFIG) {
    const source = join(projectFolder, name)
    const target = join(worktreePath, name)
    if (!existsSync(source) || existsSync(target)) continue
    if (run(projectFolder, ['ls-files', '--', name]).stdout) continue
    symlinkSync(source, target)
    if (!common.ok) continue
    // No trailing slash: to git the link is a file, and `name/` would only match a folder.
    const pattern = `/${[...(sub ? sub.split(sep) : []), name].join('/')}`
    const exclude = join(common.stdout, 'info', 'exclude')
    mkdirSync(dirname(exclude), { recursive: true })
    const current = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
    if (!current.split('\n').includes(pattern)) {
      appendFileSync(exclude, `${current && !current.endsWith('\n') ? '\n' : ''}${pattern}\n`)
    }
  }
}

/** Released folders, beside the projects' folders, until their files are deleted. */
export const TRASH = '.trash'

/** A place in the trash for the worktree at `root`. */
export function trashPath(root: string) {
  return join(dirname(dirname(root)), TRASH, `${basename(root)}.${crypto.randomUUID()}`)
}

/**
 * Takes a worktree away at once: its folder moves to the trash and `repo` forgets it. Deleting the files, which
 * takes seconds with dependencies installed, is `deleteFolder`'s. Back in place when git refuses (a locked worktree).
 */
function moveToTrash(root: string, moved: string, repo?: string) {
  try {
    mkdirSync(dirname(moved), { recursive: true })
    renameSync(root, moved)
  } catch (error) {
    throw new WorktreeError(`Could not move the worktree away: ${(error as Error).message}`, 500)
  }
  try {
    if (repo) must(repo, ['worktree', 'remove', '--force', root], 'Could not remove the worktree')
  } catch (error) {
    renameSync(moved, root)
    throw error
  }
}

/** Deletes a folder as far as it can. Null once it is gone, else the first reason it is not. */
export async function deleteFolder(path: string): Promise<string | null> {
  const child = Bun.spawn(['rm', '-rf', path], { stdout: 'ignore', stderr: 'pipe' })
  const [problems, code] = await Promise.all([new Response(child.stderr).text(), child.exited])
  if (code === 0) return null
  return (problems.split('\n')[0] || `rm exited with ${code}`).replace(/^rm: /, '').replace(`${path}/`, '')
}

/** Where a removed worktree's work is, and whether what was not committed yet was committed there now. */
type SavedWork = { branch: string; saved: boolean }

/**
 * Removes the worktree, its folder left in the trash. Anything left in it is committed to its branch first (hooks
 * skipped, unsigned, with a fallback identity when git has none), so nothing is lost; the branch stays.
 */
export function removeWorktree(input: Worktree & { projectPath: string }): SavedWork {
  const { top } = repositoryOf(input.projectPath)
  let work: SavedWork = { branch: input.branch, saved: false }
  if (existsSync(input.root)) {
    work = saveWork(input.root)
    moveToTrash(input.root, trashPath(input.root), top)
  }
  run(top, ['worktree', 'prune'])
  return work
}

/** Commits whatever is left in the worktree to the branch it is on, which the agent may have switched. */
function saveWork(root: string): SavedWork {
  const left = must(root, ['status', '--porcelain'], 'Could not read the work in the worktree')
  const branch = worktreeBranch(root) ?? branchOff(root)
  if (!left) return { branch, saved: false }
  must(root, ['add', '-A'], 'Could not save the work in the worktree')
  const identity = run(root, ['config', 'user.email']).stdout
    ? []
    : ['-c', 'user.name=Agent Desk', '-c', 'user.email=desk@localhost']
  must(
    root,
    [...identity, '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', SAVE_MESSAGE],
    'Could not save the work in the worktree',
  )
  return { branch, saved: true }
}

/**
 * Puts a worktree that is on no branch (a detached HEAD) on a new one: no name would lead to the commits made
 * there once the folder is gone. Not `git switch`, which refuses in the middle of a rebase.
 */
function branchOff(root: string) {
  const name = `desk/${basename(root)}`
  let n = 2
  while (branchExists(root, `${name}-${n}`)) n++
  const branch = `${name}-${n}`
  must(root, ['branch', branch], 'Could not save the work in the worktree')
  must(root, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`], 'Could not save the work in the worktree')
  return branch
}

/**
 * Removes a worktree folder without its project: the repository is found from the worktree itself, so it
 * also works when no chat knows the folder (its chat was deleted while the removal failed, or the desk's
 * database was reset). Same as `removeWorktree`: work left in it goes to its branch first. When git no
 * longer knows the folder (its repository was moved or deleted) nothing can be saved; the folder is deleted
 * only with `discardBroken`.
 */
export function removeLooseWorktree(
  root: string,
  { discardBroken = false, moveTo = trashPath(root) } = {},
): { branch: string | null; saved: boolean } {
  if (!existsSync(root)) return { branch: null, saved: false }
  const common = run(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const inside = run(root, ['rev-parse', '--show-toplevel'])
  if (!common.ok || !inside.ok || realpathSync(inside.stdout) !== realpathSync(root)) {
    if (!discardBroken) {
      throw new WorktreeError('Git no longer knows this folder, so its work cannot be saved to a branch.', 409)
    }
    moveToTrash(root, moveTo)
    return { branch: null, saved: false }
  }
  const work = saveWork(root)
  moveToTrash(root, moveTo, common.stdout)
  return work
}

/** The branch a worktree folder is on, or null (detached, or not a worktree). */
export function worktreeBranch(root: string) {
  if (!existsSync(root)) return null
  const symbolic = run(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  return symbolic.ok && symbolic.stdout ? symbolic.stdout : null
}

/** What a folder takes on disk, in bytes (`du`, so hard links and sparse files count as the disk sees them). */
export async function folderBytes(path: string): Promise<number | null> {
  if (!existsSync(path)) return null
  try {
    const child = Bun.spawn(['du', '-sk', path], { stdout: 'pipe', stderr: 'ignore' })
    const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    const kib = Number.parseInt(text.trim().split(/\s+/)[0] ?? '', 10)
    // du exits 1 when a few files could not be read; the total is still worth showing.
    if (!Number.isFinite(kib) || (code !== 0 && code !== 1)) return null
    return kib * 1024
  } catch {
    return null
  }
}

/** Makes the worktree folder again from its branch, after it was removed or lost. */
export function restoreWorktree(input: Worktree & { projectPath: string }) {
  const { folder, top, sub } = repositoryOf(input.projectPath)
  if (existsSync(input.root)) return
  if (!branchExists(top, input.branch)) {
    throw new WorktreeError(`The branch ${input.branch} no longer exists, so its worktree cannot come back.`, 409)
  }
  // A worktree removed by hand is still registered until pruned, and git would refuse the path.
  run(top, ['worktree', 'prune'])
  mkdirSync(dirname(input.root), { recursive: true })
  must(top, ['worktree', 'add', '-q', input.root, input.branch], 'Could not restore the worktree')
  linkProjectConfig(folder, sub ? join(input.root, sub) : input.root, sub)
}
