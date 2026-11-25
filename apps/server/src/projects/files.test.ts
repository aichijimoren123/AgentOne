import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  FileAccessError,
  MAX_FILE_BYTES,
  compareEntries,
  listProjectFiles,
  readProjectFile,
  refreshProjectFiles,
  resolveInProject,
  scoreMatch,
  searchProjectFiles,
} from './files.ts'

let dir: string
let root: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-desk-files-')))
  root = join(dir, 'project')
  mkdirSync(root)
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function git(...args: string[]) {
  const result = Bun.spawnSync(['git', ...args], { cwd: root, stdout: 'ignore', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
}

function refusal(run: () => unknown) {
  try {
    run()
  } catch (error) {
    if (error instanceof FileAccessError) return error.status
    throw error
  }
  return null
}

test('a folder lists folders first, dot names first, then by name ignoring case, and never .git', () => {
  for (const name of ['apps', '.claude', 'Docs', 'node_modules', '.git']) mkdirSync(join(root, name))
  for (const name of ['README.md', '.gitignore', 'bun.lock', 'bunfig.toml', 'AGENTS.md', '.env', '.env.example']) {
    writeFileSync(join(root, name), 'x')
  }
  writeFileSync(join(root, 'file10.txt'), 'x')
  writeFileSync(join(root, 'file9.txt'), 'x')

  const listing = listProjectFiles(root, '')
  expect(listing.path).toBe('')
  expect(listing.truncated).toBe(false)
  expect(listing.entries.map((entry) => entry.name)).toEqual([
    '.claude',
    'apps',
    'Docs',
    'node_modules',
    '.env',
    '.env.example',
    '.gitignore',
    'AGENTS.md',
    'bun.lock',
    'bunfig.toml',
    'file9.txt',
    'file10.txt',
    'README.md',
  ])
  expect(listing.entries.find((entry) => entry.name === 'apps')).toEqual({ name: 'apps', kind: 'dir', ignored: false })
  expect(listing.entries.find((entry) => entry.name === '.env')).toEqual({
    name: '.env',
    kind: 'file',
    size: 1,
    ignored: false,
  })
  expect(
    [
      { name: 'b', kind: 'file' },
      { name: 'a', kind: 'dir' },
    ].sort(compareEntries)[0]!.name,
  ).toBe('a')
})

test('git-ignored entries are marked, and so is everything inside an ignored folder', () => {
  git('init', '-q')
  writeFileSync(join(root, '.gitignore'), 'node_modules/\ndist\n.env\n')
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true })
  mkdirSync(join(root, 'dist'))
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, '.env'), 'SECRET=1\n')
  writeFileSync(join(root, 'src', 'index.ts'), 'export {}\n')
  writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), '')

  const ignored = Object.fromEntries(listProjectFiles(root, '').entries.map((entry) => [entry.name, entry.ignored]))
  expect(ignored).toEqual({ dist: true, node_modules: true, src: false, '.env': true, '.gitignore': false })
  expect(listProjectFiles(root, 'node_modules').entries).toEqual([{ name: 'pkg', kind: 'dir', ignored: true }])
  expect(listProjectFiles(root, 'node_modules/pkg').entries[0]!.ignored).toBe(true)
  expect(listProjectFiles(root, 'src').entries).toEqual([{ name: 'index.ts', kind: 'file', size: 10, ignored: false }])
})

test('outside a git repository nothing is marked ignored', () => {
  mkdirSync(join(root, 'node_modules'))
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n')
  expect(listProjectFiles(root, '').entries.every((entry) => !entry.ignored)).toBe(true)
})

test('paths that leave the project, or reach into .git, are refused', () => {
  mkdirSync(join(root, '.git'))
  writeFileSync(join(root, '.git', 'config'), '[core]\n')
  writeFileSync(join(dir, 'outside.txt'), 'secret\n')
  mkdirSync(join(dir, 'elsewhere'))
  symlinkSync(join(dir, 'outside.txt'), join(root, 'link-out.txt'))
  symlinkSync(join(dir, 'elsewhere'), join(root, 'link-out'))

  expect(refusal(() => readProjectFile(root, '../outside.txt'))).toBe(400)
  expect(refusal(() => readProjectFile(root, 'a/../../outside.txt'))).toBe(400)
  expect(refusal(() => readProjectFile(root, join(dir, 'outside.txt')))).toBe(400)
  expect(refusal(() => readProjectFile(root, 'link-out.txt'))).toBe(400)
  expect(refusal(() => listProjectFiles(root, 'link-out'))).toBe(400)
  expect(refusal(() => readProjectFile(root, '.git/config'))).toBe(400)
  expect(refusal(() => listProjectFiles(root, '.git'))).toBe(400)
  expect(refusal(() => readProjectFile(root, 'missing.txt'))).toBe(404)
  expect(refusal(() => listProjectFiles(join(dir, 'gone'), ''))).toBe(404)
  expect(resolveInProject(root, 'a/../').rel).toBe('')
})

test('links that stay inside the project work like what they point at', () => {
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'a.ts'), 'a\n')
  symlinkSync(join(root, 'src'), join(root, 'src-link'))
  symlinkSync(join(root, 'src', 'a.ts'), join(root, 'a-link.ts'))
  symlinkSync(join(root, 'nowhere'), join(root, 'broken'))

  const entries = listProjectFiles(root, '').entries
  expect(entries.map((entry) => [entry.name, entry.kind])).toEqual([
    ['src', 'dir'],
    ['src-link', 'dir'],
    ['a-link.ts', 'file'],
  ])
  expect(listProjectFiles(root, 'src-link').path).toBe('src-link')
  expect(readProjectFile(root, 'a-link.ts')).toEqual({ path: 'a-link.ts', size: 2, content: 'a\n' })
})

test('a file reads as text; binary and very large files only report their size', () => {
  writeFileSync(join(root, 'notes.md'), '# Notes\nhello\n')
  writeFileSync(join(root, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))
  writeFileSync(join(root, 'big.log'), 'x'.repeat(MAX_FILE_BYTES + 1))
  mkdirSync(join(root, 'src'))

  expect(readProjectFile(root, 'notes.md')).toEqual({ path: 'notes.md', size: 14, content: '# Notes\nhello\n' })
  expect(readProjectFile(root, './notes.md').path).toBe('notes.md')
  expect(readProjectFile(root, 'image.png')).toEqual({ path: 'image.png', size: 6, binary: true })
  expect(readProjectFile(root, 'big.log')).toEqual({ path: 'big.log', size: MAX_FILE_BYTES + 1, tooLarge: true })
  expect(refusal(() => readProjectFile(root, 'src'))).toBe(400)
  expect(refusal(() => listProjectFiles(root, 'notes.md'))).toBe(400)
})

test('search finds files and folders by name, best match first, and skips ignored files', () => {
  git('init', '-q')
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n')
  mkdirSync(join(root, 'apps/web/src/components/composer'), { recursive: true })
  mkdirSync(join(root, 'node_modules/pkg'), { recursive: true })
  writeFileSync(join(root, 'apps/web/src/components/composer/ProjectPicker.tsx'), '')
  writeFileSync(join(root, 'apps/web/src/components/composer/Composer.tsx'), '')
  writeFileSync(join(root, 'apps/web/package.json'), '{}')
  writeFileSync(join(root, 'package.json'), '{}')
  writeFileSync(join(root, 'node_modules/pkg/package.json'), '{}')

  expect(searchProjectFiles(root, 'package.json')).toEqual([
    { path: 'package.json', kind: 'file' },
    { path: 'apps/web/package.json', kind: 'file' },
  ])
  expect(searchProjectFiles(root, 'ppick')[0]).toEqual({
    path: 'apps/web/src/components/composer/ProjectPicker.tsx',
    kind: 'file',
  })
  expect(searchProjectFiles(root, 'composer')[0]).toEqual({ path: 'apps/web/src/components/composer', kind: 'dir' })
  expect(searchProjectFiles(root, 'web/src').map((result) => result.path)).toContain('apps/web/src')
  expect(searchProjectFiles(root, '   ')).toEqual([])
  expect(searchProjectFiles(root, 'zzz')).toEqual([])
})

test('search is cached until the explorer is refreshed', () => {
  writeFileSync(join(root, 'first.txt'), '')
  expect(searchProjectFiles(root, 'second')).toEqual([])
  writeFileSync(join(root, 'second.txt'), '')
  expect(searchProjectFiles(root, 'second')).toEqual([])
  refreshProjectFiles(root)
  expect(searchProjectFiles(root, 'second')).toEqual([{ path: 'second.txt', kind: 'file' }])
})

test('outside git, search walks the folder and skips generated ones', () => {
  mkdirSync(join(root, 'node_modules/pkg'), { recursive: true })
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'node_modules/pkg/index.ts'), '')
  writeFileSync(join(root, 'src/index.ts'), '')
  expect(searchProjectFiles(root, 'index')).toEqual([{ path: 'src/index.ts', kind: 'file' }])
})

test('a name match beats a path match, and an exact name beats a prefix', () => {
  expect(scoreMatch('src/app.ts', 'app.ts')).toBeGreaterThan(scoreMatch('src/app.tsx', 'app.ts'))
  expect(scoreMatch('src/app.tsx', 'app')).toBeGreaterThan(scoreMatch('app/index.ts', 'app'))
  expect(scoreMatch('a/b.ts', 'zz')).toBe(0)
})
