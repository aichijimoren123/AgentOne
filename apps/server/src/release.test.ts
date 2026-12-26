import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  autoNotes,
  draftNotes,
  finalNotes,
  isCalVer,
  isReleaseCommit,
  main,
  nextCalVer,
  nextVersion,
  packageVersion,
  parseCalVer,
  releaseMessage,
  setPackageVersion,
  shanghaiStamp,
  VERSION_FILES,
} from '../../../scripts/release.ts'
import { VERSION } from './types.ts'
import { packageFallbackVersion, resolveVersion, versionFromTag } from './version.ts'

/** `bun run release` (AGENTS.md → 发版): the notes, and the tag-only CalVer cut. */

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
  const fallback = packageVersion(readFileSync(join(import.meta.dir, '../package.json'), 'utf8'))
  expect(packageFallbackVersion()).toBe(fallback)
  expect(VERSION).toBe(resolveVersion())
  expect(VERSION.length).toBeGreaterThan(0)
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

test('CalVer uses Asia/Shanghai and a zero-padded MMDD', () => {
  expect(shanghaiStamp(new Date('2026-01-04T15:59:59Z'))).toBe('26.0104')
  expect(shanghaiStamp(new Date('2026-01-04T16:00:00Z'))).toBe('26.0105')
  expect(shanghaiStamp(new Date('2026-12-25T16:00:00Z'))).toBe('26.1226')
  expect(isCalVer('26.0105.1')).toBe(true)
  expect(isCalVer('26.1226.2')).toBe(true)
  expect(isCalVer('26.105.1')).toBe(false)
  expect(isCalVer('26.0105.0')).toBe(false)
  expect(isCalVer('26.0229.1')).toBe(false)
  expect(isCalVer('24.0229.1')).toBe(true)
  expect(parseCalVer('26.0105.1')).toEqual({ stamp: '26.0105', revision: 1 })
  expect(() => parseCalVer('26.105.1')).toThrow('zero-padded MMDD')
})

test('the daily CalVer sequence is max(R) + 1 for that YY.MMDD', () => {
  expect(nextCalVer('26.0105', [])).toBe('26.0105.1')
  expect(nextCalVer('26.0105', ['v0.11.5', 'v26.0104.9'])).toBe('26.0105.1')
  expect(nextCalVer('26.0105', ['v26.0105.1', 'v26.0105.2', '26.0105.1'])).toBe('26.0105.3')
  expect(nextCalVer('26.1226', ['v26.1226.1'])).toBe('26.1226.2')
  expect(() => nextCalVer('26.105', [])).toThrow('Not a CalVer date')
})

test('CalVer comparison treats zero-padded MMDD as numbers', () => {
  expect(nextVersion('26.0105.1', '26.0105.2')).toBe('26.0105.2')
  expect(() => nextVersion('26.0105.2', '26.0105.1')).toThrow('not newer')
  expect(nextVersion('0.11.6', '26.0105.1')).toBe('26.0105.1')
})

test('release commits and bot authors are skipped', () => {
  expect(isReleaseCommit('chore(release): v26.0105.1')).toBe(true)
  expect(isReleaseCommit('feat: something', 'github-actions[bot]')).toBe(true)
  expect(isReleaseCommit('feat: something', 'Test')).toBe(false)
})

test('automated notes group commits and do not leave a TODO', () => {
  const notes = autoNotes('26.0105.1', 'v0.11.5', [
    { subject: 'feat(web): attach any file in the composer' },
    { subject: 'fix: the composer flickers' },
    { subject: 'chore(release): v0.11.5' },
    { subject: 'Tidy the sidebar' },
  ])
  expect(notes).toBe(
    [
      '1 feature, 1 fix, 1 other change since v0.11.5.',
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
      '- Tidy the sidebar',
      '',
    ].join('\n'),
  )
  expect(notes.includes('TODO:')).toBe(false)
  expect(finalNotes(notes)).toBe(notes.trim())
  expect(autoNotes('26.0105.1', 'v0.11.5', [{ subject: 'chore(release): v0.11.5' }])).toBe(
    'Maintenance release v26.0105.1 since v0.11.5.\n',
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
    git(repo, 'config', 'commit.gpgsign', 'false')
    git(repo, 'config', 'tag.gpgsign', 'false')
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
    const head = git(repo, 'rev-parse', 'HEAD')
    expect(run('minor')).toBe(0)
    for (const file of VERSION_FILES) expect(versionOf(file)).toBe('0.9.1')
    const draft = readFileSync(notesFile(), 'utf8')
    expect(draft).toContain('- attach any file (web)')
    expect(draft).toContain('the commits since v0.9.1')

    // Publishing the draft as it is would ship "TODO:".
    expect(run('publish')).toBe(1)
    expect(logs.at(-1)).toContain('Replace the "TODO:" line')

    writeFileSync(notesFile(), draft.replace(/^TODO:.*$/m, 'Files in messages.'))
    expect(run('publish')).toBe(0)

    const message = 'chore(release): v0.10.0\n\nFiles in messages.\n\nFeatures\n\n- attach any file (web)'
    expect(git(origin, 'log', '-1', '--format=%H', 'main')).toBe(head)
    expect(git(origin, 'log', '-1', '--format=%s', 'main')).toBe('feat(web): attach any file')
    expect(git(origin, 'cat-file', '-t', 'v0.10.0')).toBe('tag')
    expect(git(origin, 'for-each-ref', 'refs/tags/v0.10.0', '--format=%(contents)')).toBe(message)
    expect(git(origin, 'rev-parse', 'v0.10.0^{commit}')).toBe(git(origin, 'rev-parse', 'main'))
    expect(git(origin, 'show', 'main:README.md')).toBe('# app')
    expect(git(repo, 'status', '--porcelain')).toBe('')
    expect(existsSync(notesFile())).toBe(false)
  })

  test('--no-push stops after the commit and the tag', () => {
    run('patch')
    writeFileSync(notesFile(), 'A fix.\n')
    expect(run('publish', '--no-push')).toBe(0)
    expect(git(repo, 'tag', '--list', 'v0.9.2')).toBe('v0.9.2')
    expect(git(origin, 'tag', '--list', 'v0.9.2')).toBe('')
    expect(logs.at(-1)).toBe('Tagged v0.9.2. To publish: git push origin v0.9.2')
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
    git(other, 'config', 'commit.gpgsign', 'false')
    git(other, 'config', 'tag.gpgsign', 'false')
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
    expect(logs.at(-1)).toContain('No release notes')
    expect(run()).toBe(1)
    expect(run('--help')).toBe(0)
    expect(run('patch', '--no-push')).toBe(1)
  })

  test('calver bumps to the Shanghai date and the next daily revision, including zero-padded MMDD', () => {
    process.env.RELEASE_NOW = '2026-01-04T16:00:00Z'
    try {
      expect(run('calver', '--dry-run')).toBe(0)
      expect(logs[0]).toStartWith('0.9.1 → 26.0105.1')
      expect(versionOf('package.json')).toBe('0.9.1')

      expect(run('calver')).toBe(0)
      for (const file of VERSION_FILES) expect(versionOf(file)).toBe('0.9.1')
      const draft = readFileSync(notesFile(), 'utf8')
      expect(draft).toContain('# Release notes for v26.0105.1.')
      writeFileSync(notesFile(), draft.replace(/^TODO:.*$/m, 'January release.'))
      expect(run('publish', '--no-push')).toBe(0)
      expect(git(repo, 'tag', '--list', 'v26.0105.1')).toBe('v26.0105.1')
      expect(git(repo, 'cat-file', '-t', 'v26.0105.1')).toBe('tag')
      expect(git(repo, 'log', '-1', '--format=%s')).toBe('feat(web): attach any file')
    } finally {
      delete process.env.RELEASE_NOW
    }
  })

  test('the next calver on the same day increments R from existing tags', () => {
    process.env.RELEASE_NOW = '2026-01-04T16:00:00Z'
    try {
      git(repo, 'tag', '-a', 'v26.0105.1', '-m', 'chore(release): v26.0105.1')
      git(repo, 'push', '-q', 'origin', 'v26.0105.1')
      expect(run('calver', '--dry-run')).toBe(0)
      expect(logs[0]).toStartWith('0.9.1 → 26.0105.2')
    } finally {
      delete process.env.RELEASE_NOW
    }
  })

  test('--auto writes notes without a TODO, commits, tags, and skips a release commit', () => {
    process.env.RELEASE_NOW = '2026-01-04T16:00:00Z'
    try {
      const head = git(repo, 'rev-parse', 'HEAD')
      expect(run('--auto', '--dry-run')).toBe(0)
      expect(logs[0]).toStartWith('0.9.1 → 26.0105.1')
      expect(logs.join('\n')).not.toContain('TODO:')
      expect(versionOf('package.json')).toBe('0.9.1')

      expect(run('--auto', '--no-push')).toBe(0)
      for (const file of VERSION_FILES) expect(versionOf(file)).toBe('0.9.1')
      expect(git(repo, 'rev-parse', 'HEAD')).toBe(head)
      expect(git(repo, 'log', '-1', '--format=%s')).toBe('feat(web): attach any file')
      expect(git(repo, 'cat-file', '-t', 'v26.0105.1')).toBe('tag')
      const message = git(repo, 'for-each-ref', 'refs/tags/v26.0105.1', '--format=%(contents)')
      expect(message).toContain('chore(release): v26.0105.1')
      expect(message).toContain('attach any file (web)')
      expect(message).not.toContain('TODO:')
      expect(existsSync(notesFile())).toBe(false)

      logs.length = 0
      expect(run('--auto', '--no-push')).toBe(0)
      expect(logs.at(-1)).toContain('Skipping release')
      expect(git(repo, 'tag', '--list', 'v26.0105.*')).toBe('v26.0105.1')
    } finally {
      delete process.env.RELEASE_NOW
    }
  })

  test('--auto tags HEAD, pushes only the tag, and leaves main unchanged', () => {
    process.env.RELEASE_NOW = '2026-01-04T16:00:00Z'
    try {
      const head = git(repo, 'rev-parse', 'HEAD')
      expect(run('--auto')).toBe(0)
      expect(git(repo, 'rev-parse', 'HEAD')).toBe(head)
      expect(git(origin, 'rev-parse', 'main')).toBe(head)
      expect(git(origin, 'cat-file', '-t', 'v26.0105.1')).toBe('tag')
      expect(git(origin, 'rev-parse', 'v26.0105.1^{commit}')).toBe(head)
      for (const file of VERSION_FILES) expect(versionOf(file)).toBe('0.9.1')
      expect(git(origin, 'log', '-1', '--format=%s', 'main')).toBe('feat(web): attach any file')
    } finally {
      delete process.env.RELEASE_NOW
    }
  })
})

describe('server VERSION resolution', () => {
  let dir: string

  function git(cwd: string, ...args: string[]) {
    const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
    if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`)
    return result.stdout.toString().trim()
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'agent-desk-version-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  test('strips the leading v from a release tag', () => {
    expect(versionFromTag('v26.1226.1')).toBe('26.1226.1')
    expect(versionFromTag('v0.11.5')).toBe('0.11.5')
    expect(versionFromTag('nightly')).toBe(null)
  })

  test('prefers the latest reachable v[0-9]* git tag', () => {
    git(dir, 'init', '-q', '-b', 'main')
    git(dir, 'config', 'user.email', 'test@example.com')
    git(dir, 'config', 'user.name', 'Test')
    git(dir, 'config', 'commit.gpgsign', 'false')
    git(dir, 'config', 'tag.gpgsign', 'false')
    writeFileSync(join(dir, 'README.md'), 'one\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'feat: one')
    git(dir, 'tag', '-a', 'v26.1226.1', '-m', 'v26.1226.1')
    writeFileSync(join(dir, 'README.md'), 'two\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'feat: two')
    expect(resolveVersion(dir, '0.11.6')).toBe('26.1226.1')
  })

  test('falls back to package.json when git is unavailable, not a repo, or untagged', () => {
    expect(resolveVersion(dir, '0.11.6')).toBe('0.11.6')
    git(dir, 'init', '-q', '-b', 'main')
    git(dir, 'config', 'user.email', 'test@example.com')
    git(dir, 'config', 'user.name', 'Test')
    git(dir, 'config', 'commit.gpgsign', 'false')
    writeFileSync(join(dir, 'README.md'), 'one\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'feat: one')
    expect(resolveVersion(dir, '0.11.6')).toBe('0.11.6')
    expect(resolveVersion(join(dir, 'missing'), '0.11.6')).toBe('0.11.6')
  })
})
