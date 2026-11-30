import type { MessageDTO } from '../types.ts'
import { repoRelative, type ChangedFile, type ChangeList } from './git-changes.ts'

/**
 * Which files each turn of a chat wrote, from its `edit` / `write` tool calls. A turn starts at a user
 * message and runs to the next one. Changes are not snapshotted (docs/plan/changes.md §2): a turn's
 * changes are the files it wrote, as they differ from HEAD now.
 */

export type TurnFiles = {
  /** The user message the turn starts with. */
  id: string
  /** The start of what the user asked, for menus. */
  prompt: string
  createdAt: number
  /** Inside the repository, `/`-separated, in the order first written. */
  paths: string[]
  /** Written outside the repository (or with no repository): git cannot show them. */
  outside: string[]
}

export type TurnFileChange =
  | (ChangedFile & { state: 'changed' })
  /** Written in this turn, but no different from HEAD now: committed or reverted since. */
  | { path: string; state: 'committed' }
  | { path: string; state: 'outside' }

export type TurnChanges = {
  id: string
  prompt: string
  createdAt: number
  files: TurnFileChange[]
  additions: number
  deletions: number
}

const WRITING_TOOLS = new Set(['edit', 'write'])

function promptOf(message: MessageDTO) {
  const text = message.content.replace(/\s+/g, ' ').trim()
  return text.length > 60 ? `${text.slice(0, 59)}…` : text || 'Untitled turn'
}

/** The turns that wrote files, oldest first. `root` null: not a git repository, so all is outside. */
export function turnFiles(messages: MessageDTO[], root: string | null, cwd: string): TurnFiles[] {
  const turns: TurnFiles[] = []
  let current: TurnFiles | null = null
  for (const message of messages) {
    if (message.role === 'user') {
      current = { id: message.id, prompt: promptOf(message), createdAt: message.createdAt, paths: [], outside: [] }
      turns.push(current)
      continue
    }
    if (!current || message.role !== 'tool' || !message.toolName || !WRITING_TOOLS.has(message.toolName)) continue
    if (message.toolStatus !== 'done') continue
    const path = message.toolInput?.path
    if (typeof path !== 'string' || !path.trim()) continue
    const inside = root ? repoRelative(root, cwd, path) : null
    if (inside) {
      // `''` would be the repository itself, which no tool writes.
      if (!current.paths.includes(inside)) current.paths.push(inside)
    } else if (!current.outside.includes(path)) {
      current.outside.push(path)
    }
  }
  return turns.filter((turn) => turn.paths.length > 0 || turn.outside.length > 0)
}

/** Each turn's files against the uncommitted changes listed now. */
export function turnChanges(turns: TurnFiles[], uncommitted: ChangeList): TurnChanges[] {
  const byPath = new Map<string, ChangedFile>()
  if (uncommitted.git) {
    for (const file of uncommitted.files) {
      byPath.set(file.path, file)
      // A file the turn wrote and then renamed is found under either name.
      if (file.oldPath) byPath.set(file.oldPath, file)
    }
  }
  return turns.map((turn) => {
    const files: TurnFileChange[] = turn.paths.map((path) => {
      const change = byPath.get(path)
      return change ? { ...change, state: 'changed' as const } : { path, state: 'committed' as const }
    })
    for (const path of turn.outside) files.push({ path, state: 'outside' })
    const changed = files.filter((file): file is ChangedFile & { state: 'changed' } => file.state === 'changed')
    return {
      id: turn.id,
      prompt: turn.prompt,
      createdAt: turn.createdAt,
      files,
      additions: changed.reduce((sum, file) => sum + file.additions, 0),
      deletions: changed.reduce((sum, file) => sum + file.deletions, 0),
    }
  })
}
