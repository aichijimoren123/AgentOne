import { join } from 'node:path'
import { SettingsManager, type ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { readJsonBody as readJson } from '../../http/body.ts'
import type { App, Services } from '../../http/context.ts'

/**
 * Rich replies (docs/plan/intelligent-ui.md §7): the model learns about ```ui blocks from a skill, so a chat only
 * carries the skill's name and description until a reply needs one. The browser draws the blocks either way; this
 * decides whether the model is told.
 *
 * It is a built-in extension, so the switch is pi's own: `-builtin:intelligent-ui` in the `extensions` list of
 * `settings.json`. A project's settings can override it. The pi command line does not have this extension and
 * ignores the entry, and its chats never learn a format a terminal cannot draw.
 */
export const INTELLIGENT_UI = 'intelligent-ui'

/** Generated from the component catalog: `bun run ui-skill`. */
export const INTELLIGENT_UI_SKILL = join(import.meta.dir, '../../../skills/intelligent-ui/SKILL.md')

export function intelligentUiExtension() {
  return (pi: ExtensionAPI) => {
    pi.on('resources_discover', () => ({ skillPaths: [INTELLIGENT_UI_SKILL] }))
  }
}

const PATH = `builtin:${INTELLIGENT_UI}`

/** This host's switch. pi reads the entries the same way: `-` wins over `+`, which wins over `!`. */
export function richRepliesEnabled(agentDir: string): boolean {
  const entries = SettingsManager.create(agentDir, agentDir).getGlobalSettings().extensions ?? []
  if (entries.includes(`-${PATH}`)) return false
  return entries.includes(`+${PATH}`) || !entries.includes(`!${PATH}`)
}

export async function setRichReplies(agentDir: string, enabled: boolean) {
  const settings = SettingsManager.create(agentDir, agentDir)
  const others = (settings.getGlobalSettings().extensions ?? []).filter(
    (entry) => !['-', '+', '!'].some((sign) => entry === `${sign}${PATH}`),
  )
  settings.setExtensionPaths(enabled ? others : [...others, `-${PATH}`])
  await settings.flush()
  // The settings manager keeps a failed write to itself; a switch that did not take must say so.
  const [failure] = settings.drainErrors()
  if (failure) throw failure.error
}

/** Settings → Rich replies. Open chats pick a change up before their next turn (`configFiles` in agent.ts). */
export function mountRichReplyRoutes(app: App, { hub, agentDir }: Services) {
  app.get('/api/rich-replies', (c) => c.json({ enabled: richRepliesEnabled(agentDir) }))

  app.put('/api/rich-replies', async (c) => {
    const body = await readJson(c)
    if (typeof body?.enabled !== 'boolean') return c.json({ error: 'Send whether rich replies are on.' }, 400)
    await setRichReplies(agentDir, body.enabled)
    hub.broadcast({ type: 'plugins' })
    return c.json({ enabled: richRepliesEnabled(agentDir) })
  })
}
