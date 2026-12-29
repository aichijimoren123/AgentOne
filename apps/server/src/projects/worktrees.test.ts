import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeRepo, type TestRepo } from '../fixtures/git-repo.ts'
import {
  createWorktree,
  deleteFolder,
  folderBytes,
  listBranches,
  removeLooseWorktree,
  removeWorktree,
  restoreWorktree,
  WorktreeError,
  worktreeBranch,
} from './worktrees.ts'

/**
 * A chat's own git worktree (docs/plan/lody-m2.md §3.2): made from the project folder's latest commit
 * on a new branch, removed when the chat goes (its work saved to the branch first), and rebuilt from
 * the branch when the folder is lost. The branch is never deleted.
 */

let repo: TestRepo
let dataDir: string

beforeEach(() => {
  repo = makeRepo()
  dataDir = mkdtempSync(join(tmpdir(), 'agent-desk-worktrees-'))
})

afterEach(() => {
  repo.remove()
  rmSync(dataDir, { recursive: true, force: true })
})

const make = (sessionId = 'sess_AbCdEf123456', projectPath = repo.path) =>
  createWorktree({ projectPath, projectSlug: 'app', sessionId, dataDir })

describe('making a worktree', () => {
  test('a new branch from the project folder’s commit, in the data folder', () => {
    const made = make()
    expect(made.branch).toBe('desk/abcdef12')
    expect(made.root).toBe(join(dataDir, 'worktrees', 'app', 'abcdef12'))
    expect(made.path).toBe(made.root)
    expect(made.baseRef).toBe('main')
    expect(made.baseCommit).toBe(repo.git('rev-parse', 'HEAD'))
    expect(readFileSync(join(made.path, 'src/app.ts'), 'utf8')).toContain('42')
    expect(repo.git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(repo.git('branch', '--list', 'desk/abcdef12')).toContain('desk/abcdef12')
  })

  test('uncommitted changes in the project folder stay there', () => {
    repo.write('src/app.ts', 'export const answer = 43\n')
    repo.write('draft.md', 'not committed\n')
    const made = make()
    expect(readFileSync(join(made.path, 'src/app.ts'), 'utf8')).toContain('42')
    expect(existsSync(join(made.path, 'draft.md'))).toBe(false)
  })

  test('a branch that is taken gets a suffix', () => {
    repo.git('branch', 'desk/abcdef12')
    expect(make().branch).toBe('desk/abcdef12-2')
  })

  test('a project in a subfolder works in the same subfolder of the worktree', () => {
    repo.write('packages/web/index.ts', 'export {}\n')
    repo.git('add', '-A')
    repo.git('commit', '-q', '-m', 'web')
    const made = make('sess_sub0000001', join(repo.path, 'packages/web'))
    expect(made.path).toBe(join(made.root, 'packages/web'))
    expect(existsSync(join(made.path, 'index.ts'))).toBe(true)
  })

  test('a detached project folder still works, with no base branch', () => {
    repo.git('checkout', '-q', '--detach')
    const made = make()
    expect(made.baseRef).toBeNull()
    expect(made.baseCommit).toBe(repo.git('rev-parse', 'HEAD'))
  })

  test('not a git repository, or one with no commit yet, says so', () => {
    const plain = mkdtempSync(join(tmpdir(), 'agent-desk-plain-'))
    try {
      expect(() => make('sess_plain00001', plain)).toThrow(/not a git repository/)
      const empty = join(plain, 'empty')
      mkdirSync(empty)
      Bun.spawnSync(['git', 'init', '-q'], { cwd: empty })
      expect(() => make('sess_empty00001', empty)).toThrow(/no commit yet/)
    } finally {
      rmSync(plain, { recursive: true, force: true })
    }
    expect(WorktreeError).toBeDefined()
  })

  test('the project’s untracked .pi and .agents are linked in, and git does not list them', () => {
    mkdirSync(join(repo.path, '.pi'))
    writeFileSync(join(repo.path, '.pi', 'mcp.json'), '{"mcpServers":{}}\n')
    mkdirSync(join(repo.path, '.agents/skills/review'), { recursive: true })
    writeFileSync(join(repo.path, '.agents/skills/review/SKILL.md'), '---\nname: review\n---\n')
    const made = make()
    expect(lstatSync(join(made.path, '.pi')).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(made.path, '.pi', 'mcp.json'), 'utf8')).toContain('mcpServers')
    expect(existsSync(join(made.path, '.agents/skills/review/SKILL.md'))).toBe(true)
    const status = Bun.spawnSync(['git', 'status', '--porcelain'], { cwd: made.path }).stdout.toString()
    expect(status).toBe('')

    // Removing the worktree takes the links, never what they point at.
    removeWorktree({ ...made, projectPath: repo.path })
    expect(readFileSync(join(repo.path, '.pi', 'mcp.json'), 'utf8')).toContain('mcpServers')
    expect(existsSync(join(repo.path, '.agents/skills/review/SKILL.md'))).toBe(true)
  })

  test('from another branch: its tip, whatever the project folder has checked out', () => {
    repo.git('checkout', '-q', '-b', 'feature')
    repo.write('src/app.ts', 'export const answer = 99\n')
    repo.git('commit', '-q', '-am', 'feature')
    const tip = repo.git('rev-parse', 'HEAD')
    repo.git('checkout', '-q', 'main')
    const made = createWorktree({
      projectPath: repo.path,
      projectSlug: 'app',
      sessionId: 'sess_base00001',
      dataDir,
      base: 'feature',
    })
    expect(made.baseRef).toBe('feature')
    expect(made.baseCommit).toBe(tip)
    expect(made.branch).toBe('desk/base0000')
    expect(readFileSync(join(made.path, 'src/app.ts'), 'utf8')).toContain('99')
    expect(repo.git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
  })

  test('a base that is not a local branch is refused, and nothing is made', () => {
    for (const base of ['nope', '--help', 'HEAD~1']) {
      expect(() =>
        createWorktree({ projectPath: repo.path, projectSlug: 'app', sessionId: 'sess_nobase001', dataDir, base }),
      ).toThrow(/There is no branch/)
    }
    expect(existsSync(join(dataDir, 'worktrees'))).toBe(false)
  })

  test('the branches to start from, most recently committed first', () => {
    repo.git('branch', 'old')
    repo.git('checkout', '-q', '-b', 'fresh')
    repo.write('fresh.md', 'new\n')
    repo.git('add', '-A')
    repo.git('commit', '-q', '-m', 'fresh', '--date', '2100-01-01T00:00:00')
    Bun.spawnSync(['git', 'commit', '-q', '--amend', '--no-edit'], {
      cwd: repo.path,
      env: {
        ...process.env,
        GIT_COMMITTER_DATE: '2100-01-01T00:00:00',
        GIT_COMMITTER_NAME: 'T',
        GIT_COMMITTER_EMAIL: 't@x',
      },
    })
    const branches = listBranches(repo.path)
    expect(branches[0]).toBe('fresh')
    expect([...branches].sort()).toEqual(['fresh', 'main', 'old'])
    expect(listBranches(join(repo.path, 'missing'))).toEqual([])
  })

  test('a tracked .pi is the worktree’s own copy, not a link', () => {
    repo.write('.pi/settings.json', '{}\n')
    repo.git('add', '-A')
    repo.git('commit', '-q', '-m', 'settings')
    const made = make()
    expect(lstatSync(join(made.path, '.pi')).isSymbolicLink()).toBe(false)
  })
})

describe('removing a worktree', () => {
  test('a clean one goes; the branch stays', () => {
    const made = make()
    expect(removeWorktree({ ...made, projectPath: repo.path })).toEqual({ branch: made.branch, saved: false })
    expect(existsSync(made.root)).toBe(false)
    expect(repo.git('branch', '--list', made.branch)).toContain(made.branch)
    expect(repo.git('worktree', 'list')).not.toContain(made.root)
  })

  test('work not committed is committed to the branch first, so nothing is lost', () => {
    const made = make()
    writeFileSync(join(made.path, 'src/app.ts'), 'export const answer = 7\n')
    writeFileSync(join(made.path, 'new.txt'), 'new\n')
    expect(removeWorktree({ ...made, projectPath: repo.path })).toEqual({ branch: made.branch, saved: true })
    expect(existsSync(made.root)).toBe(false)
    expect(repo.git('show', `${made.branch}:src/app.ts`)).toContain('7')
    expect(repo.git('show', `${made.branch}:new.txt`)).toBe('new')
    expect(repo.git('log', '-1', '--format=%s', made.branch)).toBe('desk: save work before removing the worktree')
    // The project folder is untouched.
    expect(readFileSync(join(repo.path, 'src/app.ts'), 'utf8')).toContain('42')
  })

  test('a folder already gone is no error', () => {
    const made = make()
    rmSync(made.root, { recursive: true, force: true })
    expect(removeWorktree({ ...made, projectPath: repo.path })).toEqual({ branch: made.branch, saved: false })
    expect(repo.git('worktree', 'list')).not.toContain(made.root)
  })
})

describe('a worktree folder on its way out', () => {
  const trash = () => join(dataDir, 'worktrees', '.trash')

  test('it waits in the trash; deleting it takes its links, never what they point at', async () => {
    repo.write('.pi/mcp.json', '{}\n')
    const made = make()
    expect(lstatSync(join(made.path, '.pi')).isSymbolicLink()).toBe(true)
    removeWorktree({ ...made, projectPath: repo.path })
    const [name] = readdirSync(trash())
    expect(await deleteFolder(join(trash(), name!))).toBeNull()
    expect(readdirSync(trash())).toEqual([])
    expect(readFileSync(join(repo.path, '.pi/mcp.json'), 'utf8')).toBe('{}\n')
  })

  test('one that cannot be moved away stays, with the reason', () => {
    const made = make()
    writeFileSync(trash(), 'in the way')
    expect(() => removeWorktree({ ...made, projectPath: repo.path })).toThrow(/Could not move the worktree away/)
    expect(existsSync(join(made.root, 'src/app.ts'))).toBe(true)
    expect(repo.git('worktree', 'list')).toContain(made.branch)
  })

  test('commits made on no branch are put on a new one, even halfway through a rebase', () => {
    const made = make()
    const git = (...args: string[]) =>
      Bun.spawnSync(['git', '-c', 'user.name=T', '-c', 'user.email=t@x', ...args], { cwd: made.root }).stdout.toString()
    writeFileSync(join(made.path, 'src/app.ts'), 'export const answer = 1\n')
    git('commit', '-qam', 'mine')
    repo.write('src/app.ts', 'export const answer = 2\n')
    repo.git('commit', '-qam', 'theirs')
    git('rebase', 'main')
    expect(git('status')).toContain('rebase in progress')

    const removed = removeWorktree({ ...made, projectPath: repo.path })
    expect(removed).toEqual({ branch: `${made.branch}-2`, saved: true })
    expect(repo.git('show', `${removed.branch}:src/app.ts`)).toContain('answer = 1')
    // The branch it was being rebased from is as it was.
    expect(repo.git('log', '-1', '--format=%s', made.branch)).toBe('mine')
  })

  test('one git refuses to remove stays where it was', () => {
    const made = make()
    repo.git('worktree', 'lock', made.root)
    expect(() => removeWorktree({ ...made, projectPath: repo.path })).toThrow(/locked/)
    expect(existsSync(join(made.root, 'src/app.ts'))).toBe(true)
  })

  test('one whose work git cannot read is not deleted', () => {
    const made = make()
    writeFileSync(join(made.path, 'new.txt'), 'only here\n')
    const gitDir = Bun.spawnSync(['git', 'rev-parse', '--absolute-git-dir'], { cwd: made.root })
      .stdout.toString()
      .trim()
    writeFileSync(join(gitDir, 'index'), 'broken')
    expect(() => removeWorktree({ ...made, projectPath: repo.path })).toThrow(WorktreeError)
    expect(readFileSync(join(made.path, 'new.txt'), 'utf8')).toBe('only here\n')
  })
})

describe('restoring a worktree', () => {
  test('a lost folder comes back from its branch, with the work on it', () => {
    const made = make()
    writeFileSync(join(made.path, 'kept.txt'), 'kept\n')
    removeWorktree({ ...made, projectPath: repo.path })
    restoreWorktree({ ...made, projectPath: repo.path })
    expect(readFileSync(join(made.path, 'kept.txt'), 'utf8')).toBe('kept\n')
    expect(
      Bun.spawnSync(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], { cwd: made.path }).stdout.toString().trim(),
    ).toBe(made.branch)
  })

  test('a branch that is gone cannot be restored', () => {
    const made = make()
    removeWorktree({ ...made, projectPath: repo.path })
    repo.git('branch', '-D', made.branch)
    expect(() => restoreWorktree({ ...made, projectPath: repo.path })).toThrow(/no longer exists/)
  })
})

describe('a worktree no chat knows', () => {
  test('is removed through its own repository, its work saved to its branch', () => {
    const made = make()
    writeFileSync(join(made.path, 'left.txt'), 'left behind\n')
    expect(worktreeBranch(made.root)).toBe(made.branch)
    expect(removeLooseWorktree(made.root)).toEqual({ branch: made.branch, saved: true })
    expect(existsSync(made.root)).toBe(false)
    expect(repo.git('show', `${made.branch}:left.txt`)).toBe('left behind')
    expect(repo.git('worktree', 'list')).not.toContain(made.root)
  })

  test('a folder git no longer knows is only deleted when asked to discard it', () => {
    const loose = join(dataDir, 'worktrees', 'app', 'lost1234')
    mkdirSync(loose, { recursive: true })
    writeFileSync(join(loose, 'notes.txt'), 'unsaved\n')
    expect(worktreeBranch(loose)).toBeNull()
    expect(() => removeLooseWorktree(loose)).toThrow(WorktreeError)
    expect(existsSync(loose)).toBe(true)
    expect(removeLooseWorktree(loose, { discardBroken: true })).toEqual({ branch: null, saved: false })
    expect(existsSync(loose)).toBe(false)
  })
})

test('a folder’s size on disk, and none for a folder that is not there', async () => {
  const made = make()
  writeFileSync(join(made.path, 'big.bin'), Buffer.alloc(256 * 1024))
  expect((await folderBytes(made.root)) ?? 0).toBeGreaterThanOrEqual(256 * 1024)
  expect(await folderBytes(join(dataDir, 'nowhere'))).toBeNull()
})
