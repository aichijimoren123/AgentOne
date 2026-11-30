import type { ChangedFile, ChangeMode, ChangeStatus } from '@/types'

/** Names for the mode menu and the bar. */
export const MODE_LABELS: Record<ChangeMode, string> = {
  turn: 'Last Turn',
  uncommitted: 'Uncommitted',
  unstaged: 'Unstaged',
  staged: 'Staged',
  branch: 'Branch',
}

/** `a/b/c.ts` → `['a/b/', 'c.ts']`; a root file has no folder part. */
export function splitPath(path: string): [folder: string, name: string] {
  const at = path.lastIndexOf('/')
  return at < 0 ? ['', path] : [path.slice(0, at + 1), path.slice(at + 1)]
}

/** Text colour for a file's name by what happened to it (the tree's convention). */
export function statusTone(status: ChangeStatus) {
  if (status === 'added') return 'text-success'
  if (status === 'deleted') return 'text-destructive'
  if (status === 'renamed') return 'text-muted-foreground'
  return 'text-accent-blue'
}

export function statusLabel(status: ChangeStatus) {
  return status === 'added' ? 'Created' : status === 'deleted' ? 'Deleted' : status === 'renamed' ? 'Renamed' : null
}

export function formatCount(value: number) {
  return value.toLocaleString('en-US')
}

export type TreeFolder = { kind: 'dir'; name: string; path: string; children: TreeNode[] }
export type TreeFile = { kind: 'file'; name: string; file: ChangedFile }
export type TreeNode = TreeFolder | TreeFile

/** The changed files as nested folders, folders first, each level sorted by name. */
export function buildTree(files: ChangedFile[]): TreeFolder {
  const root: TreeFolder = { kind: 'dir', name: '', path: '', children: [] }
  for (const file of files) {
    const parts = file.path.split('/')
    let folder = root
    for (const [index, part] of parts.slice(0, -1).entries()) {
      const path = parts.slice(0, index + 1).join('/')
      let next = folder.children.find((child): child is TreeFolder => child.kind === 'dir' && child.name === part)
      if (!next) {
        next = { kind: 'dir', name: part, path, children: [] }
        folder.children.push(next)
      }
      folder = next
    }
    folder.children.push({ kind: 'file', name: parts.at(-1) ?? file.path, file })
  }
  const sort = (folder: TreeFolder) => {
    folder.children.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const child of folder.children) if (child.kind === 'dir') sort(child)
  }
  sort(root)
  return root
}

/** The id a file's item has in the diff view. */
export const itemId = (path: string) => `diff:${path}`
