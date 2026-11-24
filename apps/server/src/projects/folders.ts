import { readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Folder browsing for the project picker: the subfolders of one folder on this machine. */

export type FolderListing = {
  /** The folder, with links resolved. */
  path: string
  /** Its parent, or null at `/`. */
  parent: string | null
  /** The user's home folder, so the client can show `~` paths. */
  home: string
  /** Subfolder names, sorted; hidden ones are left out. */
  folders: string[]
  /** More subfolders than were returned. */
  truncated: boolean
}

const MAX_FOLDERS = 500

/** `~` and `~/…` are the server user's home folder. */
export function expandHome(path: string) {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return path
}

function isFolder(path: string) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

export function listFolders(path: string): FolderListing {
  const home = process.env.HOME || homedir()
  const expanded = !path || path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path
  let resolved: string
  try {
    resolved = realpathSync(expanded)
  } catch {
    resolved = ''
  }
  if (!resolved.startsWith('/') || !isFolder(resolved)) {
    throw new Error(`There is no folder at ${path || '~'} on the server machine.`)
  }
  const folders = readdirSync(resolved, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.'))
    .filter((entry) => entry.isDirectory() || (entry.isSymbolicLink() && isFolder(join(resolved, entry.name))))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))
  return {
    path: resolved,
    parent: resolved === '/' ? null : dirname(resolved),
    home,
    folders: folders.slice(0, MAX_FOLDERS),
    truncated: folders.length > MAX_FOLDERS,
  }
}
