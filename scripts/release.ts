/**
 * Cuts a release (AGENTS.md → 发版). Versions are CalVer `YY.MMDD.R` in Asia/Shanghai:
 *
 *   bun run release calver                      bumps the three package.json files to today's next `YY.MMDD.R`
 *                                               and drafts the notes from the commits since the last tag, in
 *                                               .git/RELEASE_NOTES.md
 *   bun run release publish                     commits `chore(release): vYY.MMDD.R` with those notes, tags it
 *                                               with the same message, and pushes main and the tag together
 *   bun run release --auto                      CI: bump, write the notes, commit, tag and push in one step
 *
 * Legacy `patch|minor|major|x.y.z` still bumps a three-part version so older tags and tests keep working.
 * `--dry-run` on prepare or `--auto` prints the version and the notes and writes nothing; `--no-push` on
 * publish or `--auto` stops after the commit and the tag.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Every file that carries the version. The server reads its own (`apps/server/src/types.ts`). */
export const VERSION_FILES = ['package.json', 'apps/server/package.json', 'apps/web/package.json']

export type Bump = 'patch' | 'minor' | 'major'
export type Commit = { subject: string }

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/
/** `YY.MMDD.R` with a zero-padded month and day, including 01–09. `R` is 1, 2, 3, … */
const CALVER = /^(\d{2})\.(\d{2})(\d{2})\.([1-9]\d*)$/
/** Marks the line the notes must replace before publishing. */
export const NOTES_TODO = 'TODO:'
export const RELEASE_TZ = 'Asia/Shanghai'
const BOT_AUTHORS = new Set(['github-actions[bot]', 'github-actions'])

export function parseVersion(version: string): [number, number, number] {
  const match = SEMVER.exec(version)
  if (!match) throw new Error(`Not a version: ${version}. Use x.y.z.`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function isCalVer(version: string): boolean {
  const match = CALVER.exec(version)
  if (!match) return false
  const year = 2000 + Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function parseCalVer(version: string): { stamp: string; revision: number } {
  if (!isCalVer(version)) throw new Error(`Not a CalVer version: ${version}. Use YY.MMDD.R with a zero-padded MMDD.`)
  const match = CALVER.exec(version)!
  return { stamp: `${match[1]}.${match[2]}${match[3]}`, revision: Number(match[4]) }
}

export function compareVersions(a: string, b: string) {
  const [x, y] = [parseVersion(a), parseVersion(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}

/** The version after `current`: a bump, or an explicit `x.y.z` that must be newer. */
export function nextVersion(current: string, bump: string): string {
  const [major, minor, patch] = parseVersion(current)
  if (bump === 'major') return `${major + 1}.0.0`
  if (bump === 'minor') return `${major}.${minor + 1}.0`
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`
  parseVersion(bump)
  if (compareVersions(bump, current) <= 0) throw new Error(`${bump} is not newer than ${current}.`)
  return bump
}

/** `YY.MMDD` for `now` in Asia/Shanghai. January 5 is `0105`, not `15`. */
export function shanghaiStamp(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: RELEASE_TZ,
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)!.value
  return `${value('year')}.${value('month')}${value('day')}`
}

/** Next `YY.MMDD.R` for `stamp`, from existing tags (`vYY.MMDD.R` or `YY.MMDD.R`). */
export function nextCalVer(stamp: string, existing: string[]): string {
  if (!/^\d{2}\.\d{4}$/.test(stamp) || !isCalVer(`${stamp}.1`)) {
    throw new Error(`Not a CalVer date: ${stamp}. Use YY.MMDD.`)
  }
  let max = 0
  const prefix = `${stamp}.`
  for (const raw of existing) {
    const version = raw.startsWith('v') ? raw.slice(1) : raw
    if (!version.startsWith(prefix) || !isCalVer(version)) continue
    max = Math.max(max, parseCalVer(version).revision)
  }
  return `${stamp}.${max + 1}`
}

export function isReleaseCommit(subject: string, author = ''): boolean {
  return subject.startsWith('chore(release):') || BOT_AUTHORS.has(author)
}

/** Rewrites the first `"version": "…"` in a package.json, keeping everything else byte for byte. */
export function setPackageVersion(text: string, version: string): string {
  const pattern = /^(\s*"version"\s*:\s*")[^"]*(")/m
  if (!pattern.test(text)) throw new Error('No "version" field.')
  return text.replace(pattern, `$1${version}$2`)
}

export function packageVersion(text: string): string {
  const version = (JSON.parse(text) as { version?: unknown }).version
  if (typeof version !== 'string') throw new Error('No "version" field.')
  return version
}

const GROUPS: { title: string; types: string[] }[] = [
  { title: 'Features', types: ['feat'] },
  { title: 'Fixes', types: ['fix'] },
  { title: 'Other', types: ['design', 'perf', 'refactor', ''] },
]
/** Left out of the notes: they change nothing a user sees. */
const SKIPPED = new Set(['chore', 'ci', 'test', 'tests', 'docs', 'style', 'build'])
const CONVENTIONAL = /^(\w+)(?:\(([^)]*)\))?!?:\s*(.+)$/

function groupedCommits(commits: Commit[]): Map<string, string[]> {
  const grouped = new Map<string, string[]>()
  for (const { subject } of commits) {
    const match = CONVENTIONAL.exec(subject)
    const type = match ? match[1]!.toLowerCase() : ''
    if (SKIPPED.has(type)) continue
    const group = GROUPS.find((item) => item.types.includes(type)) ?? GROUPS.at(-1)!
    const text = match ? `${match[3]!.trim()}${match[2] ? ` (${match[2]})` : ''}` : subject.trim()
    grouped.set(group.title, [...(grouped.get(group.title) ?? []), `- ${text}`])
  }
  return grouped
}

function appendGroups(lines: string[], grouped: Map<string, string[]>) {
  for (const { title } of GROUPS) {
    const items = grouped.get(title)
    if (items?.length) lines.push('', title, '', ...items)
  }
}

/**
 * The draft the release notes start from: a paragraph to write, then the commits since the last tag by kind.
 * Lines starting with `#` are guidance and are dropped when publishing.
 */
export function draftNotes(version: string, since: string | null, commits: Commit[]): string {
  const lines = [
    `# Release notes for v${version}. Lines starting with # are dropped.`,
    `# Say what this release is about first; the lists below are the commits since ${since ?? 'the start'}.`,
    '# Edit freely, then run: bun run release publish',
    '',
    `${NOTES_TODO} one paragraph on what this release is about.`,
  ]
  appendGroups(lines, groupedCommits(commits))
  return `${lines.join('\n')}\n`
}

/** Notes for an automated release: a generated paragraph, then the same grouped commit lists. No TODO. */
export function autoNotes(version: string, since: string | null, commits: Commit[]): string {
  const grouped = groupedCommits(commits)
  const features = grouped.get('Features')?.length ?? 0
  const fixes = grouped.get('Fixes')?.length ?? 0
  const other = grouped.get('Other')?.length ?? 0
  const parts = [
    features ? `${features} feature${features === 1 ? '' : 's'}` : '',
    fixes ? `${fixes} fix${fixes === 1 ? '' : 'es'}` : '',
    other ? `${other} other change${other === 1 ? '' : 's'}` : '',
  ].filter(Boolean)
  const summary =
    parts.length === 0
      ? `Maintenance release v${version} since ${since ?? 'the start'}.`
      : `${parts.join(', ')} since ${since ?? 'the start'}.`
  const lines = [summary]
  appendGroups(lines, grouped)
  return `${lines.join('\n')}\n`
}

/** The notes as they go into the commit, the tag and the Release: guidance dropped, the TODO replaced. */
export function finalNotes(draft: string): string {
  const notes = draft
    .split('\n')
    .filter((line) => !line.startsWith('#'))
    .join('\n')
    .trim()
  if (!notes) throw new Error('The release notes are empty.')
  if (notes.includes(NOTES_TODO)) throw new Error(`Replace the "${NOTES_TODO}" line in the release notes first.`)
  return notes
}

export function releaseMessage(version: string, notes: string) {
  return `chore(release): v${version}\n\n${notes}\n`
}

// --- git and the command line ---------------------------------------------------------------------------------

/** The two steps, run in the repository at `root` (tests point it at a scratch clone). */
function releaser(root: string, now: Date) {
  function git(args: string[], options: { allowFail?: boolean; input?: string } = {}) {
    const result = Bun.spawnSync(['git', ...args], {
      cwd: root,
      stdin: options.input === undefined ? 'ignore' : Buffer.from(options.input),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    })
    const out = result.stdout.toString().trim()
    if (result.exitCode !== 0 && !options.allowFail) {
      throw new Error(`git ${args.join(' ')} failed:\n${result.stderr.toString().trim() || out}`)
    }
    return { ok: result.exitCode === 0, out }
  }

  function notesPath() {
    return resolve(root, git(['rev-parse', '--git-path', 'RELEASE_NOTES.md']).out)
  }

  function readVersions() {
    return VERSION_FILES.map((file) => ({ file, version: packageVersion(readFileSync(join(root, file), 'utf8')) }))
  }

  /** One version across the three files, or an error naming the odd one out. */
  function currentVersion() {
    const versions = readVersions()
    const first = versions[0]!.version
    const odd = versions.find((item) => item.version !== first)
    if (odd) {
      throw new Error(`The versions disagree: ${versions.map((item) => `${item.file} ${item.version}`).join(', ')}.`)
    }
    return first
  }

  function lastTag() {
    const found = git(['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], { allowFail: true })
    return found.ok ? found.out : null
  }

  function allTags() {
    const local = git(['tag', '--list', 'v[0-9]*'], { allowFail: true }).out
    const remote = git(['ls-remote', '--tags', 'origin'], { allowFail: true }).out
    const tags = new Set<string>()
    for (const line of local.split('\n')) if (line) tags.add(line)
    for (const line of remote.split('\n')) {
      const match = /refs\/tags\/(v[0-9][^\s^]*)$/.exec(line)
      if (match) tags.add(match[1]!)
    }
    return [...tags]
  }

  function commitsSince(since: string | null) {
    const range = since ? `${since}..HEAD` : 'HEAD'
    return git(['log', '--no-merges', '--format=%s', range])
      .out.split('\n')
      .filter(Boolean)
      .map((subject) => ({ subject }))
  }

  function headSubject() {
    return git(['log', '-1', '--format=%s']).out
  }

  function headAuthor() {
    return git(['log', '-1', '--format=%an']).out
  }

  function exactTag() {
    const found = git(['describe', '--tags', '--exact-match', '--match', 'v[0-9]*'], { allowFail: true })
    return found.ok ? found.out : null
  }

  /** On main, nothing uncommitted, and exactly where origin/main is. */
  function assertReadyOnMain() {
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).out
    if (branch !== 'main') throw new Error(`Releases are cut from main; this is ${branch}.`)
    git(['fetch', '--quiet', 'origin', 'main', '--tags'])
    const head = git(['rev-parse', 'HEAD']).out
    const remote = git(['rev-parse', 'origin/main']).out
    if (head !== remote) throw new Error('main is not where origin/main is. Pull (or push) first.')
  }

  function assertTagFree(tag: string) {
    if (git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { allowFail: true }).ok) {
      throw new Error(`The tag ${tag} already exists.`)
    }
    if (git(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).out) {
      throw new Error(`The tag ${tag} already exists on origin.`)
    }
  }

  function writeVersions(version: string) {
    for (const file of VERSION_FILES) {
      const path = join(root, file)
      writeFileSync(path, setPackageVersion(readFileSync(path, 'utf8'), version))
    }
  }

  function resolvePrepareVersion(current: string, bump: string) {
    if (bump === 'calver') return nextCalVer(shanghaiStamp(now), allTags())
    if (isCalVer(bump)) {
      parseVersion(bump)
      if (compareVersions(bump, current) <= 0 && current !== bump) {
        throw new Error(`${bump} is not newer than ${current}.`)
      }
      return bump
    }
    if (/^\d{2}\.\d+\.\d+$/.test(bump) && Number(bump.split('.')[0]) >= 10) {
      throw new Error(`Not a CalVer version: ${bump}. Use YY.MMDD.R with a zero-padded MMDD.`)
    }
    return nextVersion(current, bump)
  }

  function prepare(bump: string, dryRun: boolean) {
    git(['fetch', '--quiet', 'origin', '--tags'], { allowFail: true })
    const current = currentVersion()
    const version = resolvePrepareVersion(current, bump)
    const since = lastTag()
    const draft = draftNotes(version, since, commitsSince(since))
    if (dryRun) {
      console.log(`${current} → ${version}\n\n${draft}`)
      return
    }
    assertReadyOnMain()
    if (git(['status', '--porcelain', '--untracked-files=no']).out) {
      throw new Error('There are uncommitted changes. Commit or stash them first.')
    }
    assertTagFree(`v${version}`)
    writeVersions(version)
    const notes = notesPath()
    writeFileSync(notes, draft)
    console.log(`Version ${current} → ${version} in ${VERSION_FILES.join(', ')}.

Next:
  1. Write the release notes in ${notes}
     (other release edits, such as the README, can be made now too)
  2. bun run release publish`)
  }

  function commitAndTag(version: string, notes: string, push: boolean) {
    const tag = `v${version}`
    const message = releaseMessage(version, notes)
    git(['add', '--update'])
    git(['commit', '--quiet', '--cleanup=whitespace', '--file=-'], { input: message })
    git(['tag', '--annotate', tag, '--cleanup=whitespace', '--file=-'], { input: message })
    if (!push) {
      console.log(`Committed and tagged ${tag}. To publish: git push --atomic origin main ${tag}`)
      return tag
    }
    // Both or neither: a tag on GitHub without its commit on main would release something main does not have.
    git(['push', '--atomic', 'origin', 'main', tag])
    console.log(`Pushed main and ${tag}.`)
    return tag
  }

  function publish(push: boolean) {
    const version = currentVersion()
    const tag = `v${version}`
    const since = lastTag()
    if (since && compareVersions(version, since.slice(1)) <= 0) {
      throw new Error(`The version is still ${version}. Run \`bun run release <patch|minor|major>\` first.`)
    }
    const path = notesPath()
    if (!existsSync(path)) throw new Error(`No release notes at ${path}. Run \`bun run release <bump>\` first.`)
    const notes = finalNotes(readFileSync(path, 'utf8'))
    assertReadyOnMain()
    assertTagFree(tag)
    commitAndTag(version, notes, push)
    rmSync(path, { force: true })
  }

  function skipReason() {
    if (isReleaseCommit(headSubject(), headAuthor())) return `Skipping release: HEAD is ${headSubject()}.`
    const tagged = exactTag()
    if (tagged) return `Skipping release: HEAD is already ${tagged}.`
    return null
  }

  function auto(dryRun: boolean, push: boolean) {
    git(['fetch', '--quiet', 'origin', 'main', '--tags'])
    const skip = skipReason()
    if (skip) {
      console.log(skip)
      return
    }
    const current = currentVersion()
    const version = nextCalVer(shanghaiStamp(now), allTags())
    const since = lastTag()
    const notes = autoNotes(version, since, commitsSince(since)).trim()
    if (dryRun) {
      console.log(`${current} → ${version}\n\n${notes}\n`)
      return
    }
    assertReadyOnMain()
    if (git(['status', '--porcelain', '--untracked-files=no']).out) {
      throw new Error('There are uncommitted changes. Commit or stash them first.')
    }
    assertTagFree(`v${version}`)
    writeVersions(version)
    commitAndTag(version, notes, push)
  }

  return { prepare, publish, auto }
}

const USAGE = `Usage:
  bun run release calver [--dry-run]
  bun run release <patch|minor|major|x.y.z|YY.MMDD.R> [--dry-run]
  bun run release publish [--no-push]
  bun run release --auto [--dry-run] [--no-push]`

export function main(argv: string[], root = repoRoot, now = releaseNow()) {
  const flags = new Set(argv.filter((arg) => arg.startsWith('--')))
  const [command, ...rest] = argv.filter((arg) => !arg.startsWith('--'))
  const auto = flags.has('--auto')
  const known = auto ? ['--auto', '--dry-run', '--no-push'] : command === 'publish' ? ['--no-push'] : ['--dry-run']
  const unknown = [...flags].filter((flag) => !known.includes(flag))
  const badArgs = auto
    ? Boolean(command || rest.length || unknown.length)
    : !command || rest.length > 0 || unknown.length > 0
  if (flags.has('--help') || badArgs) {
    console.log(USAGE)
    return flags.has('--help') ? 0 : 1
  }
  try {
    const release = releaser(root, now)
    if (auto) release.auto(flags.has('--dry-run'), !flags.has('--no-push'))
    else if (command === 'publish') release.publish(!flags.has('--no-push'))
    else release.prepare(command!, flags.has('--dry-run'))
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  }
}

function releaseNow() {
  return process.env.RELEASE_NOW ? new Date(process.env.RELEASE_NOW) : new Date()
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
