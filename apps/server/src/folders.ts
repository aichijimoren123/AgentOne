import { existsSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { RemoteError, shq, type Transport } from './remote.ts'

/**
 * Folder browsing for the project picker: list the subfolders of one folder, on this machine or on
 * an SSH host. Both run the same POSIX `sh` script through a `Transport`, like the remote tools.
 */

export type FolderListing = {
  /** The folder, as the machine resolves it (`pwd -P`). */
  path: string
  /** Its parent, or null at `/`. */
  parent: string | null
  /** The user's home folder there, so the client can show `~` paths. */
  home: string
  /** Subfolder names, sorted; hidden ones are left out. */
  folders: string[]
  /** More subfolders than were returned. */
  truncated: boolean
}

const MAX_FOLDERS = 500

/** Quotes a path for `sh`, keeping a leading `~` outside the quotes so it still means home. */
function shellPath(path: string) {
  if (!path || path === '~') return '"$HOME"'
  if (path.startsWith('~/')) return `"$HOME"/${shq(path.slice(2))}`
  return shq(path)
}

export async function listFolders(transport: Transport, path: string): Promise<FolderListing> {
  const script = [
    `cd -- ${shellPath(path)} 2>/dev/null || { echo "no folder" >&2; exit 3; }`,
    `printf '%s\\n' "$HOME"`,
    'pwd -P',
    `for d in *; do [ -d "$d" ] && printf '%s\\n' "$d"; done`,
    'exit 0',
  ].join('\n')
  const result = await transport.run(script)
  const where = transport.label === 'local' ? 'the server machine' : transport.label
  if (result.code === 3) throw new RemoteError(`There is no folder at ${path || '~'} on ${where}.`)
  if (result.code !== 0) {
    const detail = result.stderr.toString('utf8').trim()
    throw new RemoteError(detail || `Could not list folders on ${where}.`)
  }
  const [home = '', resolved = '', ...names] = result.stdout.toString('utf8').split('\n')
  if (!resolved.startsWith('/')) throw new RemoteError(`${where} did not return a full path for ${path}.`)
  const folders = names
    .filter((name) => name && name !== '*')
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))
  return {
    path: resolved,
    parent: resolved === '/' ? null : posix.dirname(resolved),
    home,
    folders: folders.slice(0, MAX_FOLDERS),
    truncated: folders.length > MAX_FOLDERS,
  }
}

/** Concrete `Host` aliases in an OpenSSH config, skipping patterns like `*` or `*.example.com`. */
export function parseSshHosts(config: string) {
  const hosts = new Set<string>()
  for (const raw of config.split('\n')) {
    const line = raw.trim()
    const match = /^host\s+(.+)$/i.exec(line) ?? /^host\s*=\s*(.+)$/i.exec(line)
    if (!match) continue
    for (const name of match[1]!.split(/\s+/)) {
      if (!name || /[*?!]/.test(name)) continue
      hosts.add(name)
    }
  }
  return [...hosts]
}

export function readSshHosts(configPath: string) {
  if (!existsSync(configPath)) return []
  try {
    return parseSshHosts(readFileSync(configPath, 'utf8'))
  } catch {
    return []
  }
}
