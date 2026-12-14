import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, appendFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { HttpError } from '../agent/agent.ts'
import { ATTACHMENTS_DIR, attachmentPath } from './attachment-footer.ts'

/** What `.git/info/exclude` gets, so a chat's files never show up as changes or get committed. */
export const EXCLUDE_ENTRY = '.agentone/'
const EXCLUDE_COMMENT = '# Added by Agent Desk: files attached to chats (do not commit).'

/**
 * Copies uploads into a chat's working folder, at `.agentone/attachments/<id>/<name>`, for the agent to read
 * by path (docs/plan/file-attachments.md §4). A copy, not a link: the agent may edit it in place, and the
 * uploaded original stays as sent. A file already there is overwritten (the same upload sent again).
 *
 * Throws an HttpError when the folder is missing. On any failure, what this call copied is removed again.
 */
export function placeInWorkspace(
  workspacePath: string,
  files: { id: string; name: string; source: string }[],
): { id: string; path: string }[] {
  if (files.length === 0) return []
  if (!existsSync(workspacePath) || !statSync(workspacePath).isDirectory()) {
    throw new HttpError(400, "This chat's folder is missing, so files cannot be attached.")
  }
  const placed: { id: string; path: string }[] = []
  try {
    for (const file of files) {
      const path = attachmentPath(file.id, file.name)
      const target = join(workspacePath, path)
      placed.push({ id: file.id, path })
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(file.source, target)
    }
  } catch (error) {
    for (const item of placed) rmSync(join(workspacePath, ATTACHMENTS_DIR, item.id), { recursive: true, force: true })
    console.error('could not copy attachments into the workspace', error)
    throw new HttpError(500, 'Could not copy the files into the chat folder.')
  }
  try {
    excludeFromGit(workspacePath)
  } catch (error) {
    console.error('could not update .git/info/exclude for attachments', error)
  }
  return placed
}

/**
 * Adds `.agentone/` to the repository's `info/exclude` once. `--git-path` finds the right file in a worktree
 * too. Not a git repository: nothing to do.
 */
export function excludeFromGit(workspacePath: string) {
  const result = Bun.spawnSync(['git', 'rev-parse', '--git-path', 'info/exclude'], {
    cwd: workspacePath,
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 10_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  })
  const output = result.exitCode === 0 ? result.stdout.toString().trim() : ''
  if (!output) return
  const file = resolve(workspacePath, output)
  const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const lines = current.split(/\r?\n/).map((line) => line.trim())
  if (lines.includes(EXCLUDE_ENTRY) || lines.includes('.agentone') || lines.includes('/.agentone/')) return
  mkdirSync(dirname(file), { recursive: true })
  const lead = current === '' || current.endsWith('\n') ? '' : '\n'
  appendFileSync(file, `${lead}${EXCLUDE_COMMENT}\n${EXCLUDE_ENTRY}\n`)
}
