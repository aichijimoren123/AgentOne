import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  draftNotes,
  finalNotes,
  main,
  nextVersion,
  packageVersion,
  releaseMessage,
  setPackageVersion,
  VERSION_FILES,
} from '../../../scripts/release.ts'
import { VERSION } from './types.ts'

/** `bun run release` (AGENTS.md → 发版): the version bump, the notes, and the commit, tag and push. */

test('the next version: a bump, or an explicit newer one', () => {
  expect(nextVersion('0.9.1', 'patch')).toBe('0.9.2')
  expect(nextVersion('0.9.1', 'minor')).toBe('0.10.0')
  expect(nextVersion('0.9.1', 'major')).toBe('1.0.0')
  expect(nextVersion('0.9.1', '0.12.0')).toBe('0.12.0')
  expect(() => nextVersion('0.9.1', '0.9.1')).toThrow('0.9.1 is not newer than 0.9.1.')
  expect(() => nextVersion('0.9.1', '0.9.0')).toThrow('not newer')
  expect(() => nextVersion('0.9.1', 'v1.0.0')).toThrow('Not a version: v1.0.0.')
  expect(() => nextVersion('0.9.1', 'huge')).toThrow('Not a version')
})

test('only the version field changes in a package.json', () => {
  const text = '{\n  "name": "x",\n  "version": "0.9.1",\n  "dependencies": { "y": "0.9.1" }\n}\n'
  const next = setPackageVersion(text, '0.10.0')
  expect(next).toBe('{\n  "name": "x",\n  "version": "0.10.0",\n  "dependencies": { "y": "0.9.1" }\n}\n')
  expect(packageVersion(next)).toBe('0.10.0')
  expect(() => setPackageVersion('{}', '1.0.0')).toThrow('No "version" field.')
})

test('the server reports the version in its package.json', () => {
  expect(VERSION).toBe(packageVersion(readFileSync(join(import.meta.dir, '../package.json'), 'utf8')))
})

test('the draft groups the commits by kind and leaves out what users do not see', () => {
  const draft = draftNotes('0.10.0', 'v0.9.1', [
    { subject: 'feat(web): attach any file in the composer' },
    { subject: 'fix: the composer flickers' },
    { subject: 'refactor(web)!: hairlines are tokens' },
    { subject: 'chore(release): v0.9.1' },
    { subject: 'ci: run the checks' },
    { subject: 'docs: plan for files' },
    { subject: 'Tidy the sidebar' },
  ])
  expect(draft).toBe(
    [
      '# Release notes for v0.10.0. Lines starting with # are dropped.',
      '# Say what this release is about first; the lists below are the commits since v0.9.1.',
      '# Edit freely, then run: bun run release publish',
      '',
      'TODO: one paragraph on what this release is about.',
      '',
      'Features',
      '',
      '- attach any file in the composer (web)',
      '',
      'Fixes',
      '',
      '- the composer flickers',
      '',
      'Other',
      '',
      '- hairlines are tokens (web)',
      '- Tidy the sidebar',
      '',
    ].join('\n'),
  )
})

test('the notes must be written before they are published', () => {
  const draft = draftNotes('1.0.0', null, [{ subject: 'feat: one' }])
  expect(() => finalNotes(draft)).toThrow('Replace the "TODO:" line')
  expect(() => finalNotes('# only guidance\n\n')).toThrow('The release notes are empty.')
  const written = draft.replace('TODO: one paragraph on what this release is about.', 'Files in messages.')
  expect(finalNotes(written)).toBe('Files in messages.\n\nFeatures\n\n- one')
  expect(releaseMessage('1.0.0', 'Files in messages.')).toBe('chore(release): v1.0.0\n\nFiles in messages.\n')
})

// --- the whole release in a scratch repository, pushing to a scratch origin ---------------------------------
describe('in a scratch repository', () => {
  let dir: string
  let repo: string
  let origin: string
  let logs: string[]

  function git(cwd: string, ...args: string[]) {
    const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
    if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`)
    return result.stdout.toString().trim()
  }

  function run(...argv: string[]) {
    return main(argv, repo)
  }

  const versionOf = (file: string) => packageVersion(readFileSync(join(repo, file), 'utf8'))
  const notesFile = () => join(repo, '.git', 'RELEASE_NOTES.md')

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'agent-desk-release-'))
    origin = join(dir, 'origin.git')
    repo = join(dir, 'repo')
    git(dir, 'init', '-q', '--bare', '-b', 'main', origin)
    git(dir, 'clone', '-q', origin, repo)
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    for (const file of VERSION_FILES) {
      mkdirSync(join(repo, file, '..'), { recursive: true })
      writeFileSync(join(repo, file), `{\n  "name": "${file}",\n  "version": "0.9.1"\n}\n`)
    }
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'chore(release): v0.9.1')
    git(repo, 'tag', '-a', 'v0.9.1', '-m', 'chore(release): v0.9.1')
    writeFileSync(join(repo, 'README.md'), '# app\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'feat(web): attach any file')
    git(repo, 'push', '-q', 'origin', 'main', 'v0.9.1')
    logs = []
    spyOn(console, 'log').mockImplementation((...args: unknown[]) => void logs.push(args.join(' ')))
    spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logs.push(args.join(' ')))
  })

  afterEach(() => {
    ;(console.log as unknown as { mockRestore(): void }).mockRestore()
    ;(console.error as unknown as { mockRestore(): void }).mockRestore()
    rmSync(dir, { recursive: true, force: true })
  })

  test('a release: bump, write the notes, publish; origin gets the commit and an annotated tag', () => {
    expect(run('minor')).toBe(0)
    for (const file of VERSION_FILES) expect(versionOf(file)).toBe('0.10.0')
    const draft = readFileSync(notesFile(), 'utf8')
    expect(draft).toContain('- attach any file (web)')
    expect(draft).toContain('the commits since v0.9.1')

    // Publishing the draft as it is would ship "TODO:".
    expect(run('publish')).toBe(1)
    expect(logs.at(-1)).toContain('Replace the "TODO:" line')

    writeFileSync(notesFile(), draft.replace(/^TODO:.*$/m, 'Files in messages.'))
    // A release edit beside the version: it goes in the same commit.
    writeFileSync(join(repo, 'README.md'), '# app\n\nNow with files.\n')
    expect(run('publish')).toBe(0)

    const message = 'chore(release): v0.10.0\n\nFiles in messages.\n\nFeatures\n\n- attach any file (web)'
    expect(git(origin, 'log', '-1', '--format=%B', 'main')).toBe(message)
    expect(git(origin, 'cat-file', '-t', 'v0.10.0')).toBe('tag')
    expect(git(origin, 'for-each-ref', 'refs/tags/v0.10.0', '--format=%(contents)')).toBe(message)
    expect(git(origin, 'rev-parse', 'v0.10.0^{commit}')).toBe(git(origin, 'rev-parse', 'main'))
    expect(git(origin, 'show', 'main:README.md')).toBe('# app\n\nNow with files.')
    expect(git(repo, 'status', '--porcelain')).toBe('')
    expect(existsSync(notesFile())).toBe(false)
  })

  test('--no-push stops after the commit and the tag', () => {
    run('patch')
    writeFileSync(notesFile(), 'A fix.\n')
    expect(run('publish', '--no-push')).toBe(0)
    expect(git(repo, 'tag', '--list', 'v0.9.2')).toBe('v0.9.2')
    expect(git(origin, 'tag', '--list', 'v0.9.2')).toBe('')
    expect(logs.at(-1)).toBe('Committed and tagged v0.9.2. To publish: git push --atomic origin main v0.9.2')
  })

  test('a dry run writes nothing', () => {
    expect(run('major', '--dry-run')).toBe(0)
    expect(logs[0]).toStartWith('0.9.1 → 1.0.0')
    expect(versionOf('package.json')).toBe('0.9.1')
    expect(existsSync(notesFile())).toBe(false)
  })

  test('a release is refused off main, with changes, behind origin, or onto a tag that exists', () => {
    git(repo, 'checkout', '-q', '-b', 'feature')
    expect(run('patch')).toBe(1)
    expect(logs.at(-1)).toBe('Releases are cut from main; this is feature.')
    git(repo, 'checkout', '-q', 'main')

    writeFileSync(join(repo, 'README.md'), 'edited\n')
    expect(run('patch')).toBe(1)
    expect(logs.at(-1)).toBe('There are uncommitted changes. Commit or stash them first.')
    git(repo, 'checkout', '-q', '--', 'README.md')

    // Someone else pushed to main.
    const other = join(dir, 'other')
    git(dir, 'clone', '-q', origin, other)
    git(other, 'config', 'user.email', 'o@example.com')
    git(other, 'config', 'user.name', 'O')
    writeFileSync(join(other, 'x.txt'), 'x')
    git(other, 'add', '.')
    git(other, 'commit', '-q', '-m', 'fix: x')
    git(other, 'push', '-q', 'origin', 'main')
    expect(run('patch')).toBe(1)
    expect(logs.at(-1)).toBe('main is not where origin/main is. Pull (or push) first.')
    git(repo, 'pull', '-q', '--ff-only')

    git(other, 'tag', 'v0.9.2')
    git(other, 'push', '-q', 'origin', 'v0.9.2')
    expect(run('patch')).toBe(1)
    expect(logs.at(-1)).toContain('The tag v0.9.2 already exists')
    expect(versionOf('package.json')).toBe('0.9.1')
  })

  test('versions that disagree, and publishing before bumping, say what to do', () => {
    writeFileSync(join(repo, 'apps/web/package.json'), '{\n  "version": "0.9.0"\n}\n')
    expect(run('patch')).toBe(1)
    expect(logs.at(-1)).toBe(
      'The versions disagree: package.json 0.9.1, apps/server/package.json 0.9.1, apps/web/package.json 0.9.0.',
    )
    git(repo, 'checkout', '-q', '--', '.')
    expect(run('publish')).toBe(1)
    expect(logs.at(-1)).toBe('The version is still 0.9.1. Run `bun run release <patch|minor|major>` first.')
    expect(run()).toBe(1)
    expect(run('--help')).toBe(0)
    expect(run('patch', '--no-push')).toBe(1)
  })
})
