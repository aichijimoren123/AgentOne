const OPEN = '<plugin_context'
const CLOSE = '</plugin_context>'

export function formatPluginContexts(contexts: { plugin: string; text: string }[]): string {
  return contexts
    .map(({ plugin, text }) => {
      const safe = plugin.replace(/["<>&\r\n]/g, '_')
      return `<plugin_context plugin="${safe}">\n${text}\n</plugin_context>`
    })
    .join('\n\n')
}

export function appendPluginContexts(text: string, contexts: { plugin: string; text: string }[]): string {
  if (contexts.length === 0) return text
  const block = formatPluginContexts(contexts)
  return text ? `${text}\n\n${block}` : block
}

/**
 * Strips trailing `<plugin_context plugin="...">...</plugin_context>` blocks appended for
 * UserPromptSubmit before handing text to pi, so transcript rebuilds preserve the user's words.
 */
export function splitPluginContext(raw: string): { text: string; hasContext: boolean } {
  let rest = raw.trimEnd()
  let stripped = false
  while (rest.endsWith(CLOSE)) {
    const closeStart = rest.length - CLOSE.length
    const openIdx = rest.lastIndexOf(OPEN, closeStart)
    if (openIdx < 0) break
    const tagEnd = rest.indexOf('>', openIdx)
    if (tagEnd < 0 || tagEnd > closeStart) break
    const tag = rest.slice(openIdx, tagEnd + 1)
    if (!/^<plugin_context plugin="[^"]+">$/.test(tag)) break
    const before = rest.slice(0, openIdx)
    if (before.length > 0 && !before.endsWith('\n\n')) break
    rest = before.slice(0, before.length >= 2 ? -2 : 0)
    stripped = true
  }
  return { text: stripped ? rest : raw, hasContext: stripped }
}
