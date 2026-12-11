import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * A throwaway git repository for tests: `main` with two committed files. Commits never sign and never
 * read the user's identity, so a test machine's git config does not change the outcome.
 */
export type TestRepo = {
  path: string
  git: (...args: string[]) => string
  write: (relative: string, text: string) => void
  remove: () => void
}

export const TEST_GIT_ENV = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 't@example.com',
  // A user's global hooks or templates must not run inside a test.
  GIT_CONFIG_NOSYSTEM: '1',
}

export function makeRepo(path = mkdtempSync(join(tmpdir(), 'agent-desk-repo-'))): TestRepo {
  mkdirSync(path, { recursive: true })
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(['git', ...args], {
      cwd: path,
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, ...TEST_GIT_ENV },
    })
    if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`)
    return result.stdout.toString().trim()
  }
  const write = (relative: string, text: string) => {
    const file = join(path, relative)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  git('init', '-q', '-b', 'main')
  git('config', 'commit.gpgsign', 'false')
  write('README.md', '# app\n')
  write('src/app.ts', 'export const answer = 42\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
  return { path, git, write, remove: () => rmSync(path, { recursive: true, force: true }) }
}
