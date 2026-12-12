/** `~/code/app` when the folder is under the home folder, so long paths stay readable. */
export function tildePath(path: string, home: string) {
  if (!home || home === '/') return path
  if (path === home) return '~'
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

export function joinPath(parent: string, name: string) {
  return parent === '/' ? `/${name}` : `${parent}/${name}`
}

/** The folder's own name, the last part of its path. */
export function folderName(path: string) {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed.split('/').at(-1) || path
}
