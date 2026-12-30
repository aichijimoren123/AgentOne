import type { Session } from '@/types'

/** Text a chat in its own worktree offers to copy (docs/plan/lody-m2.md §4.2). */

/** A path as a shell reads it: bare when it can be, else in single quotes. */
function shellWord(text: string) {
  return /^[\w@%+=:,./~-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`
}

/** What merges a chat's branch into whatever the project folder has checked out, as one squashed change. */
export function mergeCommand(projectPath: string, branch: string) {
  return `cd ${shellWord(projectPath)} && git merge --squash ${shellWord(branch)}`
}

/** What a chat in its own worktree offers to copy, in its branch's menu. A phone has these in the chat's details. */
export function worktreeCopies(session: Session) {
  const branch = session.worktree?.branch ?? ''
  return [
    { label: 'Copy branch name', text: branch },
    { label: 'Copy merge command', text: mergeCommand(session.projectPath ?? session.workspacePath, branch) },
    { label: 'Copy worktree path', text: session.workspacePath },
  ]
}
