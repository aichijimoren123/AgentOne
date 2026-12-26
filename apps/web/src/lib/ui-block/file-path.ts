/**
 * A path from a reply as the Files tab wants it: relative to the chat's folder, or null when it points outside. The
 * server checks again when it reads; this only decides whether to offer a link.
 */
export function workspaceFile(path: string, workspace: string): string | null {
  let rest = path.trim()
  if (rest.startsWith('/')) {
    const root = `${workspace.replace(/\/+$/, '')}/`
    if (!root.startsWith('/') || root === '/' || !rest.startsWith(root)) return null
    rest = rest.slice(root.length)
  }
  if (/^(~|[a-z][a-z\d+.-]*:)/i.test(rest) || rest.includes('\\')) return null
  const parts = rest.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..')) return null
  return parts.join('/')
}
