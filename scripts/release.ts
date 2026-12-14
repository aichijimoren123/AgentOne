/**
 * Cuts a release (AGENTS.md → 发版). Two steps, so the notes can be written by hand in between:
 *
 *   bun run release <patch|minor|major|x.y.z>   bumps the three package.json files and drafts the notes from the
 *                                               commits since the last tag, in .git/RELEASE_NOTES.md
 *   bun run release publish                     commits `chore(release): vX.Y.Z` with those notes, tags it with the
 *                                               same message, and pushes main and the tag together
 *
 * The pushed tag starts `.github/workflows/release.yml`: the CI checks run on it, then a GitHub Release is made
 * from the tag's notes. `--dry-run` on the first step prints the version and the draft and writes nothing;
 * `--no-push` on the second stops after the commit and the tag.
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
/** Marks the line the notes must replace before publishing. */
export const NOTES_TODO = 'TODO:'

export function parseVersion(version: string): [number, number, number] {
  const match = SEMVER.exec(version)
  if (!match) throw new Error(`Not a version: ${version}. Use x.y.z.`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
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
  const grouped = new Map<string, string[]>()
  for (const { subject } of commits) {
    const match = CONVENTIONAL.exec(subject)
    const type = match ? match[1]!.toLowerCase() : ''
    if (SKIPPED.has(type)) continue
    const group = GROUPS.find((item) => item.types.includes(type)) ?? GROUPS.at(-1)!
    const text = match ? `${match[3]!.trim()}${match[2] ? ` (${match[2]})` : ''}` : subject.trim()
    grouped.set(group.title, [...(grouped.get(group.title) ?? []), `- ${text}`])
  }
  for (const { title } of GROUPS) {
    const items = grouped.get(title)
    if (items?.length) lines.push('', title, '', ...items)
  }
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
function releaser(root: string) {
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

  function prepare(bump: string, dryRun: boolean) {
    const current = currentVersion()
    const version = nextVersion(current, bump)
    const since = lastTag()
    const range = since ? `${since}..HEAD` : 'HEAD'
    const commits = git(['log', '--no-merges', '--format=%s', range])
      .out.split('\n')
      .filter(Boolean)
      .map((subject) => ({ subject }))
    const draft = draftNotes(version, since, commits)
    if (dryRun) {
      console.log(`${current} → ${version}\n\n${draft}`)
      return
    }
    assertReadyOnMain()
    if (git(['status', '--porcelain', '--untracked-files=no']).out) {
      throw new Error('There are uncommitted changes. Commit or stash them first.')
    }
    assertTagFree(`v${version}`)
    for (const file of VERSION_FILES) {
      const path = join(root, file)
      writeFileSync(path, setPackageVersion(readFileSync(path, 'utf8'), version))
    }
    const notes = notesPath()
    writeFileSync(notes, draft)
    console.log(`Version ${current} → ${version} in ${VERSION_FILES.join(', ')}.

Next:
  1. Write the release notes in ${notes}
     (other release edits, such as the README, can be made now too)
  2. bun run release publish`)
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
    const message = releaseMessage(version, finalNotes(readFileSync(path, 'utf8')))
    assertReadyOnMain()
    assertTagFree(tag)
    // The version files and any other release edits to tracked files.
    git(['add', '--update'])
    git(['commit', '--quiet', '--cleanup=whitespace', '--file=-'], { input: message })
    git(['tag', '--annotate', tag, '--cleanup=whitespace', '--file=-'], { input: message })
    rmSync(path, { force: true })
    if (!push) {
      console.log(`Committed and tagged ${tag}. To publish: git push --atomic origin main ${tag}`)
      return
    }
    // Both or neither: a tag on GitHub without its commit on main would release something main does not have.
    git(['push', '--atomic', 'origin', 'main', tag])
    console.log(`Pushed main and ${tag}. The Release workflow checks it and publishes the GitHub Release.`)
  }

  return { prepare, publish }
}

const USAGE = `Usage:
  bun run release <patch|minor|major|x.y.z> [--dry-run]
  bun run release publish [--no-push]`

export function main(argv: string[], root = repoRoot) {
  const flags = new Set(argv.filter((arg) => arg.startsWith('--')))
  const [command, ...rest] = argv.filter((arg) => !arg.startsWith('--'))
  const known = command === 'publish' ? ['--no-push'] : ['--dry-run']
  const unknown = [...flags].filter((flag) => !known.includes(flag))
  if (!command || rest.length || unknown.length || flags.has('--help')) {
    console.log(USAGE)
    return flags.has('--help') ? 0 : 1
  }
  try {
    const { prepare, publish } = releaser(root)
    if (command === 'publish') publish(!flags.has('--no-push'))
    else prepare(command, flags.has('--dry-run'))
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
