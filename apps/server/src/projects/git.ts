import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { expandHome } from './folders.ts'

/**
 * The checked-out branch of a workspace, for the composer's context line. `null` when the folder
 * is missing or not a git repository; a short commit hash when HEAD is detached.
 * Reads `.git/HEAD` directly (~0.02ms) instead of spawning a `git` subprocess per project.
 */
export function gitBranch(workspacePath: string): string | null {
  const cwd = expandHome(workspacePath)
  if (!existsSync(cwd)) return null
  const head = readGitHead(cwd)
  if (head === null) return null
  if (head.startsWith('ref: refs/heads/')) return head.slice('ref: refs/heads/'.length).trim() || null
  if (head.startsWith('ref: ')) return head.slice('ref: '.length).trim() || null
  if (/^[0-9a-f]{7,64}$/i.test(head)) return head.slice(0, 7)
  return null
}

function readGitHead(startDir: string): string | null {
  let dir = resolve(startDir)
  for (;;) {
    const dotGit = join(dir, '.git')
    try {
      const stat = statSync(dotGit)
      let gitDir: string | null = null
      if (stat.isDirectory()) {
        gitDir = dotGit
      } else if (stat.isFile()) {
        const line = readFileSync(dotGit, 'utf8').trim()
        if (line.startsWith('gitdir:')) gitDir = resolve(dir, line.slice('gitdir:'.length).trim())
      }
      if (gitDir) return readFileSync(join(gitDir, 'HEAD'), 'utf8').trim()
    } catch {
      // Not at this directory level; walk up.
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}
