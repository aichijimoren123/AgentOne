import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ChangesError,
  changesPatch,
  changesPatchAsync,
  listChanges,
  listChangesAsync,
  parseNameStatus,
  parseNumstat,
  readChangedFile,
  readChangedFileAsync,
  repoRelative,
  type ChangeList,
} from './git-changes.ts'

let dir: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-desk-changes-')))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function sh(...args: string[]) {
  const result = Bun.spawnSync(['git', ...args], {
    cwd: dir,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`)
  return result.stdout.toString()
}

function write(path: string, text: string | Uint8Array) {
  const file = join(dir, path)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
}

function repo() {
  sh('init', '-q', '-b', 'main')
  sh('config', 'commit.gpgsign', 'false')
  write('keep.txt', 'one\ntwo\nthree\n')
  write('edit.ts', 'const a = 1\nconst b = 2\n')
  write('gone.md', 'bye\n')
  write('old-name.txt', 'same contents\nfor a rename\nthat git can match\n')
  write('.gitignore', 'ignored/\n')
  sh('add', '-A')
  sh('commit', '-q', '-m', 'first')
}

function files(list: ChangeList) {
  if (!list.git) throw new Error('not a repository')
  return list.files.map(({ path, status, additions, deletions, oldPath, binary }) => ({
    path,
    status,
    additions,
    deletions,
    ...(oldPath ? { oldPath } : {}),
    ...(binary ? { binary } : {}),
  }))
}

test('name-status and numstat output parse, renames included', () => {
  expect(parseNameStatus('M\0a.ts\0R097\0old.txt\0new.txt\0A\0b.ts\0D\0c.ts\0')).toEqual([
    { status: 'modified', path: 'a.ts' },
    { status: 'renamed', path: 'new.txt', oldPath: 'old.txt' },
    { status: 'added', path: 'b.ts' },
    { status: 'deleted', path: 'c.ts' },
  ])
  const counts = parseNumstat('3\t1\ta.ts\0' + '0\t0\t\0old.txt\0new.txt\0' + '-\t-\timg.png\0')
  expect(counts.get('a.ts')).toEqual({ additions: 3, deletions: 1, binary: false })
  expect(counts.get('new.txt')).toEqual({ additions: 0, deletions: 0, binary: false })
  expect(counts.get('img.png')).toEqual({ additions: 0, deletions: 0, binary: true })
})

test('a folder outside git has no changes to list', () => {
  expect(listChanges(dir, 'uncommitted')).toEqual({ git: false })
  expect(() => readChangedFile(dir, 'uncommitted', 'a.txt')).toThrow(ChangesError)
})

test('uncommitted lists modified, added, deleted, renamed and untracked files with line counts', () => {
  repo()
  write('edit.ts', 'const a = 1\nconst b = 3\nconst c = 4\n')
  rmSync(join(dir, 'gone.md'))
  sh('mv', 'old-name.txt', 'new-name.txt')
  write('src/new.ts', 'export {}\nexport const x = 1\n')
  write('ignored/cache.txt', 'not listed\n')
  write('pic.bin', new Uint8Array([0, 1, 2, 0, 3]))

  const list = listChanges(dir, 'uncommitted')
  expect(files(list)).toEqual([
    { path: 'edit.ts', status: 'modified', additions: 2, deletions: 1 },
    { path: 'gone.md', status: 'deleted', additions: 0, deletions: 1 },
    { path: 'new-name.txt', status: 'renamed', additions: 0, deletions: 0, oldPath: 'old-name.txt' },
    { path: 'pic.bin', status: 'added', additions: 0, deletions: 0, binary: true },
    { path: 'src/new.ts', status: 'added', additions: 2, deletions: 0 },
  ])
  expect(list).toMatchObject({ git: true, branch: 'main', additions: 4, deletions: 2, truncated: false, prefix: '' })
})

test('staged and unstaged split what is in the index from what is only on disk', () => {
  repo()
  write('edit.ts', 'const a = 10\nconst b = 2\n')
  sh('add', 'edit.ts')
  write('edit.ts', 'const a = 10\nconst b = 20\n')
  write('keep.txt', 'one\ntwo\nthree\nfour\n')
  write('fresh.txt', 'new\n')

  expect(files(listChanges(dir, 'staged'))).toEqual([
    { path: 'edit.ts', status: 'modified', additions: 1, deletions: 1 },
  ])
  expect(files(listChanges(dir, 'unstaged'))).toEqual([
    { path: 'edit.ts', status: 'modified', additions: 1, deletions: 1 },
    { path: 'fresh.txt', status: 'added', additions: 1, deletions: 0 },
    { path: 'keep.txt', status: 'modified', additions: 1, deletions: 0 },
  ])
  expect(files(listChanges(dir, 'uncommitted')).map((file) => file.path)).toEqual(['edit.ts', 'fresh.txt', 'keep.txt'])

  expect(readChangedFile(dir, 'staged', 'edit.ts')).toEqual({
    path: 'edit.ts',
    oldFile: { name: 'edit.ts', contents: 'const a = 1\nconst b = 2\n' },
    newFile: { name: 'edit.ts', contents: 'const a = 10\nconst b = 2\n' },
  })
  expect(readChangedFile(dir, 'unstaged', 'edit.ts')).toMatchObject({
    oldFile: { contents: 'const a = 10\nconst b = 2\n' },
    newFile: { contents: 'const a = 10\nconst b = 20\n' },
  })
})

test('branch compares the work tree with where it left the base branch', () => {
  repo()
  sh('checkout', '-q', '-b', 'feature')
  write('feature.ts', 'export const feature = true\n')
  sh('add', '-A')
  sh('commit', '-q', '-m', 'feature work')
  // The base moves on; its new commit is not part of this branch's changes.
  sh('checkout', '-q', 'main')
  write('main-only.txt', 'main\n')
  sh('add', '-A')
  sh('commit', '-q', '-m', 'main moves')
  sh('checkout', '-q', 'feature')
  write('keep.txt', 'one\ntwo\nthree\nmore\n')

  const list = listChanges(dir, 'branch')
  expect(list).toMatchObject({ git: true, branch: 'feature', base: 'main' })
  expect(files(list)).toEqual([
    { path: 'feature.ts', status: 'added', additions: 1, deletions: 0 },
    { path: 'keep.txt', status: 'modified', additions: 1, deletions: 0 },
  ])
  // Uncommitted only has the edit not yet committed.
  expect(files(listChanges(dir, 'uncommitted')).map((file) => file.path)).toEqual(['keep.txt'])
})

test('branch can be told its base: a worktree branch compares with the commit it started from', () => {
  // A chat's worktree branch has no upstream, so the guess (origin/HEAD, main, master) could be wrong
  // (docs/plan/lody-m2.md §3.3). Given the commit it started from, that is the comparison.
  repo()
  sh('checkout', '-q', '-b', 'release')
  write('release.txt', 'release\n')
  sh('add', '-A')
  sh('commit', '-q', '-m', 'release only')
  const started = sh('rev-parse', 'HEAD').trim()
  sh('checkout', '-q', '-b', 'desk/abc12345')
  write('work.ts', 'export const work = 1\n')
  sh('add', '-A')
  sh('commit', '-q', '-m', 'chat work')
  write('keep.txt', 'one\ntwo\nthree\nmore\n')

  const base = { commit: started, label: 'release' }
  const list = listChanges(dir, 'branch', { base })
  expect(list).toMatchObject({ git: true, branch: 'desk/abc12345', base: 'release' })
  // Not release.txt: that was on the branch it started from.
  expect(files(list).map((file) => file.path)).toEqual(['keep.txt', 'work.ts'])

  const patch = changesPatch(dir, 'branch', { base })
  expect(patch?.patch).toContain('work.ts')
  expect(patch?.patch).not.toContain('release.txt')
  expect(readChangedFile(dir, 'branch', 'work.ts', undefined, { base }).oldFile).toBeNull()

  // Without it, the guess is main, and release's own commit shows up as this branch's change.
  expect(files(listChanges(dir, 'branch')).map((file) => file.path)).toContain('release.txt')
})

test('file contents for added, deleted and renamed files, and refused paths', () => {
  repo()
  write('src/new.ts', 'export {}\n')
  rmSync(join(dir, 'gone.md'))
  sh('mv', 'old-name.txt', 'new-name.txt')
  write('pic.bin', new Uint8Array([0, 1, 2]))

  expect(readChangedFile(dir, 'uncommitted', 'src/new.ts')).toEqual({
    path: 'src/new.ts',
    oldFile: null,
    newFile: { name: 'src/new.ts', contents: 'export {}\n' },
  })
  expect(readChangedFile(dir, 'uncommitted', 'gone.md')).toEqual({
    path: 'gone.md',
    oldFile: { name: 'gone.md', contents: 'bye\n' },
    newFile: null,
  })
  expect(readChangedFile(dir, 'uncommitted', 'new-name.txt', 'old-name.txt')).toMatchObject({
    oldFile: { name: 'old-name.txt' },
    newFile: { name: 'new-name.txt' },
  })
  expect(readChangedFile(dir, 'uncommitted', 'pic.bin')).toEqual({
    path: 'pic.bin',
    oldFile: null,
    newFile: null,
    binary: true,
  })
  for (const bad of ['../outside.txt', '/etc/passwd', '.git/config', 'a//b']) {
    expect(() => readChangedFile(dir, 'uncommitted', bad)).toThrow('Use a path inside the project.')
  }
  expect(() => readChangedFile(dir, 'uncommitted', 'never-existed.txt')).toThrow('no changes')
})

test('a repository with no commits yet shows everything as added', () => {
  sh('init', '-q', '-b', 'main')
  write('first.txt', 'a\nb\n')
  const list = listChanges(dir, 'uncommitted')
  expect(files(list)).toEqual([{ path: 'first.txt', status: 'added', additions: 2, deletions: 0 }])
  expect(readChangedFile(dir, 'uncommitted', 'first.txt')).toMatchObject({
    oldFile: null,
    newFile: { contents: 'a\nb\n' },
  })
})

test('a project in a subfolder lists the whole repository and says where it sits', () => {
  repo()
  write('apps/web/a.ts', 'x\n')
  expect(listChanges(join(dir, 'apps'), 'uncommitted')).toMatchObject({ git: true, prefix: 'apps' })
})

test('tool paths map into the repository: relative, absolute, home, and outside', () => {
  repo()
  const root = dir
  expect(repoRelative(root, root, 'src/a.ts')).toBe('src/a.ts')
  expect(repoRelative(root, join(root, 'src'), '../edit.ts')).toBe('edit.ts')
  expect(repoRelative(root, '/elsewhere', join(root, 'deep/x.ts'))).toBe('deep/x.ts')
  expect(repoRelative(root, root, '/tmp/elsewhere.txt')).toBeNull()
  expect(repoRelative(root, root, '../sibling/file.ts')).toBeNull()
  expect(repoRelative(root, root, '~/notes.md')).toBeNull()
})

test('the patch has a section per changed file, untracked ones as added, and can be cut to some paths', () => {
  repo()
  write('edit.ts', 'const a = 1\nconst   b = 2\n')
  write('keep.txt', 'one\ntwo\nthree\nfour\n')
  write('src/new.ts', 'export {}\n')

  const all = changesPatch(dir, 'uncommitted')
  expect(all?.truncated).toBe(false)
  const sections = all?.patch.split('\ndiff --git ').length
  expect(sections).toBe(3)
  expect(all?.patch).toContain('+++ b/src/new.ts')
  expect(all?.patch).toContain('-const b = 2')

  // Whitespace only: gone with -w.
  const quiet = changesPatch(dir, 'uncommitted', { ignoreWhitespace: true })
  expect(quiet?.patch).not.toContain('edit.ts')
  expect(quiet?.patch).toContain('keep.txt')

  const some = changesPatch(dir, 'uncommitted', { paths: ['keep.txt', 'src/new.ts'] })
  expect(some?.patch).toContain('keep.txt')
  expect(some?.patch).toContain('src/new.ts')
  expect(some?.patch).not.toContain('edit.ts')
  expect(changesPatch(dir, 'uncommitted', { paths: [] })).toEqual({ patch: '', truncated: false })
  expect(changesPatch(dir, 'staged')?.patch).toBe('')
  rmSync(join(dir, '.git'), { recursive: true, force: true })
  expect(changesPatch(dir, 'uncommitted')).toBeNull()
})

test('a list cut to some paths counts only those: a rename by either name, untracked files only when named', () => {
  repo()
  write('edit.ts', 'const a = 1\nconst b = 3\nconst c = 4\n')
  write('keep.txt', 'one\n')
  sh('mv', 'old-name.txt', 'new-name.txt')
  write('src/new.ts', 'export {}\nexport const x = 1\n')
  write('src/other.ts', 'not asked for\n')

  const list = listChanges(dir, 'uncommitted', { paths: ['old-name.txt', 'src/new.ts', 'edit.ts', 'never.txt'] })
  expect(files(list)).toEqual([
    { path: 'edit.ts', status: 'modified', additions: 2, deletions: 1 },
    { path: 'new-name.txt', status: 'renamed', additions: 0, deletions: 0, oldPath: 'old-name.txt' },
    { path: 'src/new.ts', status: 'added', additions: 2, deletions: 0 },
  ])
  expect(list).toMatchObject({ git: true, branch: 'main', additions: 4, deletions: 1, truncated: false })
  // The same file found under its new name, and nothing at all when no path is asked about.
  expect(files(listChanges(dir, 'uncommitted', { paths: ['new-name.txt'] })).map((file) => file.path)).toEqual([
    'new-name.txt',
  ])
  expect(listChanges(dir, 'uncommitted', { paths: [] })).toMatchObject({ git: true, files: [], additions: 0 })
})

test('the async readers the routes use answer exactly what the sync ones do', async () => {
  expect(await listChangesAsync(dir, 'uncommitted')).toEqual({ git: false })
  await expect(readChangedFileAsync(dir, 'uncommitted', 'a.txt')).rejects.toBeInstanceOf(ChangesError)

  repo()
  write('edit.ts', 'const a = 1\nconst b = 3\n')
  sh('mv', 'old-name.txt', 'new-name.txt')
  write('src/new.ts', 'export {}\n')
  sh('add', 'edit.ts')
  write('keep.txt', 'one\nTWO\nthree\n')

  for (const mode of ['uncommitted', 'unstaged', 'staged', 'branch'] as const) {
    expect(await listChangesAsync(dir, mode)).toEqual(listChanges(dir, mode))
    expect(await changesPatchAsync(dir, mode)).toEqual(changesPatch(dir, mode))
  }
  const paths = ['keep.txt', 'src/new.ts']
  expect(await listChangesAsync(dir, 'uncommitted', { paths })).toEqual(listChanges(dir, 'uncommitted', { paths }))
  expect(await changesPatchAsync(dir, 'uncommitted', { paths, ignoreWhitespace: true })).toEqual(
    changesPatch(dir, 'uncommitted', { paths, ignoreWhitespace: true }),
  )
  expect(await readChangedFileAsync(dir, 'uncommitted', 'new-name.txt', 'old-name.txt')).toEqual(
    readChangedFile(dir, 'uncommitted', 'new-name.txt', 'old-name.txt'),
  )
  expect(await readChangedFileAsync(dir, 'staged', 'edit.ts')).toEqual(readChangedFile(dir, 'staged', 'edit.ts'))
  await expect(readChangedFileAsync(dir, 'uncommitted', '../out.txt')).rejects.toThrow('Use a path inside the project.')
})

test('many async reads at once all finish, a few git processes at a time', async () => {
  repo()
  write('edit.ts', 'changed\n')
  const lists = await Promise.all(Array.from({ length: 20 }, () => listChangesAsync(dir, 'uncommitted')))
  for (const list of lists) expect(files(list).map((file) => file.path)).toEqual(['edit.ts'])
})
