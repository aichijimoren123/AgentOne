import type { ConnectorCategory } from '../plugins/mcp-catalog.ts'

/**
 * Agent Plugins offered from Settings → Apps (docs/plan/settings-apps.md).
 *
 * Empty on purpose. An entry belongs here only after someone has loaded that repo with `loadPlugin`
 * on this version of the desk and written the commit they checked in a comment above the entry.
 * A Claude Code or Cursor plugin is not an Agent Plugin until it has `plugin.json` in the 1.1 shape.
 */
export type FeaturedPlugin = {
  id: string
  name: string
  description: string
  category: ConnectorCategory
  publisher: string
  /** What `POST /api/plugins/agent/preview` accepts: `github:owner/repo`, a git URL, or a folder. */
  source: string
  /** A bundled SVG key, when the plugin has no icon of its own yet. */
  icon?: string
}

export const FEATURED_PLUGINS: FeaturedPlugin[] = []
