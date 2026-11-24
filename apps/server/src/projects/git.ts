import { existsSync } from 'node:fs'
import { expandHome } from './folders.ts'

/**
 * The checked-out branch of a workspace, for the composer's context line. `null` when the folder
 * is missing or not a git repository; a short commit hash when HEAD is detached.
 */
export function gitBranch(workspacePath: string): string | null {
  const cwd = expandHome(workspacePath)
  if (!existsSync(cwd)) return null
  const branch = git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  return branch ?? git(cwd, ['rev-parse', '--short', 'HEAD'])
}

function git(cwd: string, args: string[]) {
  try {
    const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'ignore', timeout: 2000 })
    if (result.exitCode !== 0) return null
    return result.stdout.toString().trim() || null
  } catch {
    return null
  }
}
