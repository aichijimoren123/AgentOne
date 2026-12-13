import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EXCLUDE_ENTRY, excludeFromGit, placeInWorkspace } from './workspace-attachments.ts'

/** Files copied into a chat's folder for the agent (docs/plan/file-attachments.md §4). */

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-place-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}

function repo(name: string) {
  const root = join(dir, name)
  mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.email', 'test@example.com')
  git(root, 'config', 'user.name', 'Test')
  writeFileSync(join(root, 'README.md'), 'hi\n')
  git(root, 'add', '.')
  git(root, 'commit', '-q', '-m', 'init')
  return root
}

function source(name: string, contents: string) {
  const path = join(dir, `src-${name}`)
  writeFileSync(path, contents)
  return path
}

const excludeLines = (root: string) =>
  readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8')
    .split('\n')
    .filter((line) => line === EXCLUDE_ENTRY)

test('files land under .agentone/attachments and git never sees them', () => {
  const root = repo('project')
  const placed = placeInWorkspace(root, [
    { id: 'att_a', name: 'report.pdf', source: source('a', '%PDF') },
    { id: 'att_b', name: '笔记.docx', source: source('b', 'docx') },
  ])
  expect(placed).toEqual([
    { id: 'att_a', path: '.agentone/attachments/att_a/report.pdf' },
    { id: 'att_b', path: '.agentone/attachments/att_b/笔记.docx' },
  ])
  expect(readFileSync(join(root, '.agentone/attachments/att_a/report.pdf'), 'utf8')).toBe('%PDF')
  expect(git(root, 'status', '--porcelain')).toBe('')
  expect(excludeLines(root)).toHaveLength(1)

  // Sending again writes the entry once and overwrites the copy.
  placeInWorkspace(root, [{ id: 'att_a', name: 'report.pdf', source: source('a2', '%PDF-2') }])
  expect(readFileSync(join(root, '.agentone/attachments/att_a/report.pdf'), 'utf8')).toBe('%PDF-2')
  expect(excludeLines(root)).toHaveLength(1)
})

test('a project in a subfolder of a repository is excluded too', () => {
  const root = repo('mono')
  const project = join(root, 'apps', 'web')
  mkdirSync(project, { recursive: true })
  placeInWorkspace(project, [{ id: 'att_a', name: 'a.txt', source: source('a', 'a') }])
  expect(existsSync(join(project, '.agentone/attachments/att_a/a.txt'))).toBe(true)
  expect(git(root, 'status', '--porcelain')).toBe('')
})

test('a worktree writes the exclude file git reads for it', () => {
  const root = repo('main')
  const tree = join(dir, 'tree')
  git(root, 'worktree', 'add', '-q', '-b', 'desk/abc', tree)
  placeInWorkspace(tree, [{ id: 'att_a', name: 'a.txt', source: source('a', 'a') }])
  expect(git(tree, 'status', '--porcelain')).toBe('')
  expect(git(tree, 'check-ignore', '.agentone/attachments/att_a/a.txt')).toBe('.agentone/attachments/att_a/a.txt')
})

test('an existing exclude file keeps its lines', () => {
  const root = repo('project')
  writeFileSync(join(root, '.git', 'info', 'exclude'), '# mine\n*.log')
  excludeFromGit(root)
  expect(readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8')).toBe(
    '# mine\n*.log\n# Added by Agent Desk: files attached to chats (do not commit).\n.agentone/\n',
  )
  writeFileSync(join(root, '.git', 'info', 'exclude'), '.agentone\n')
  excludeFromGit(root)
  expect(readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8')).toBe('.agentone\n')
})

test('a plain folder works without git, and a missing one is refused', () => {
  const plain = join(dir, 'plain')
  mkdirSync(plain)
  placeInWorkspace(plain, [{ id: 'att_a', name: 'a.txt', source: source('a', 'a') }])
  expect(readFileSync(join(plain, '.agentone/attachments/att_a/a.txt'), 'utf8')).toBe('a')
  expect(existsSync(join(plain, '.git'))).toBe(false)

  expect(() => placeInWorkspace(join(dir, 'gone'), [{ id: 'att_a', name: 'a.txt', source: source('a', 'a') }])).toThrow(
    "This chat's folder is missing, so files cannot be attached.",
  )
  expect(placeInWorkspace(join(dir, 'gone'), [])).toEqual([])
})

test('a failed copy removes what it already copied', () => {
  const plain = join(dir, 'plain')
  mkdirSync(plain)
  expect(() =>
    placeInWorkspace(plain, [
      { id: 'att_a', name: 'a.txt', source: source('a', 'a') },
      { id: 'att_b', name: 'b.txt', source: join(dir, 'no-such-file') },
    ]),
  ).toThrow('Could not copy the files into the chat folder.')
  expect(existsSync(join(plain, '.agentone/attachments/att_a'))).toBe(false)
  expect(existsSync(join(plain, '.agentone/attachments/att_b'))).toBe(false)
})
