/**
 * MCP servers many people use, offered as one click instead of pasting JSON.
 *
 * Each entry is an ordinary HTTP server entry; adding one writes it to `mcp.json` exactly as if it
 * had been typed there, and those that answer with an OAuth challenge sign in from the same page.
 * Kept short on purpose: a server nobody can check is worse than a blank form. Lody ships a similar
 * list (docs/plan/plugins-and-models.md §4, P2b).
 *
 * `oauth` says what a fresh entry answers today. It is a hint for the UI — the sign-in itself asks
 * the server — so an entry that started accepting anonymous calls only loses a button.
 *
 * `category`, `publisher`, `icon` and `auth` are what Settings → Apps groups and connects by
 * (docs/plan/settings-apps.md). `oauth` and `header` stay so the Plugins page can keep offering the
 * same one-click add.
 */

export const CONNECTOR_CATEGORIES = [
  { id: 'developer', label: 'Developer' },
  { id: 'docs', label: 'Docs & Search' },
  { id: 'productivity', label: 'Productivity' },
  { id: 'design', label: 'Design' },
  { id: 'data', label: 'Data' },
] as const

export type ConnectorCategory = (typeof CONNECTOR_CATEGORIES)[number]['id']

/** How Apps asks for a credential. `none` and `oauth` need nothing typed; the others open a field. */
export type McpCatalogAuth =
  | { kind: 'none' }
  | { kind: 'oauth' }
  | { kind: 'token'; header: string; prefix: string }
  | { kind: 'key'; param: string }

export type McpCatalogEntry = {
  /** Also the default server name; a second copy gets a suffix. */
  id: string
  name: string
  description: string
  url: string
  /** The server answers 401 with an OAuth challenge and has nothing to configure. */
  oauth: boolean
  /** Set when the server wants a token in a header instead of OAuth. */
  header?: { name: string; example: string }
  /** How to get a token, when one is needed. */
  hint?: string
  category: ConnectorCategory
  /** Shown under the name, for example "Notion · mcp.notion.com". */
  publisher: string
  /** A bundled SVG in `apps/web/src/assets/apps/<icon>.svg`. */
  icon: string
  auth: McpCatalogAuth
}

export const MCP_CATALOG: McpCatalogEntry[] = [
  {
    id: 'context7',
    name: 'Context7',
    description: 'Up-to-date library documentation for the versions a project actually uses.',
    url: 'https://mcp.context7.com/mcp',
    oauth: false,
    category: 'docs',
    publisher: 'Context7 · mcp.context7.com',
    icon: 'context7',
    auth: { kind: 'none' },
  },
  {
    id: 'deepwiki',
    name: 'DeepWiki',
    description: 'Ask questions about any public GitHub repository.',
    url: 'https://mcp.deepwiki.com/mcp',
    oauth: false,
    category: 'docs',
    publisher: 'DeepWiki · mcp.deepwiki.com',
    icon: 'deepwiki',
    auth: { kind: 'none' },
  },
  {
    id: 'microsoft-learn',
    name: 'Microsoft Learn',
    description: 'Search Microsoft’s documentation: Azure, .NET, Windows, Fabric.',
    url: 'https://learn.microsoft.com/api/mcp',
    oauth: false,
    category: 'docs',
    publisher: 'Microsoft · learn.microsoft.com',
    icon: 'microsoft',
    auth: { kind: 'none' },
  },
  {
    // Cloudflare's own "the only MCP server you need": the whole API in Code Mode (search / execute), plus docs.
    id: 'cloudflare',
    name: 'Cloudflare',
    description: 'The whole Cloudflare API — DNS, Workers, R2, Zero Trust — and its documentation, for your account.',
    url: 'https://mcp.cloudflare.com/mcp',
    oauth: true,
    category: 'developer',
    publisher: 'Cloudflare · mcp.cloudflare.com',
    icon: 'cloudflare',
    auth: { kind: 'oauth' },
  },
  {
    id: 'cloudflare-docs',
    name: 'Cloudflare Docs',
    description: 'Cloudflare’s own documentation: Workers, R2, D1, DNS.',
    url: 'https://docs.mcp.cloudflare.com/mcp',
    oauth: false,
    category: 'developer',
    publisher: 'Cloudflare · docs.mcp.cloudflare.com',
    icon: 'cloudflare',
    auth: { kind: 'none' },
  },
  {
    id: 'exa',
    name: 'Exa',
    description: 'Web search built for agents.',
    url: 'https://mcp.exa.ai/mcp',
    oauth: false,
    hint: 'Exa may ask for an API key in the URL, such as https://mcp.exa.ai/mcp?exaApiKey=…',
    category: 'docs',
    publisher: 'Exa · mcp.exa.ai',
    icon: 'exa',
    auth: { kind: 'key', param: 'exaApiKey' },
  },
  {
    id: 'linear',
    name: 'Linear',
    description: 'Issues, projects and cycles from your Linear workspace.',
    url: 'https://mcp.linear.app/mcp',
    oauth: true,
    category: 'productivity',
    publisher: 'Linear · mcp.linear.app',
    icon: 'linear',
    auth: { kind: 'oauth' },
  },
  {
    id: 'sentry',
    name: 'Sentry',
    description: 'Errors, issues and releases from Sentry.',
    url: 'https://mcp.sentry.dev/mcp',
    oauth: true,
    category: 'developer',
    publisher: 'Sentry · mcp.sentry.dev',
    icon: 'sentry',
    auth: { kind: 'oauth' },
  },
  {
    id: 'notion',
    name: 'Notion',
    description: 'Search and read pages and databases in Notion.',
    url: 'https://mcp.notion.com/mcp',
    oauth: true,
    category: 'productivity',
    publisher: 'Notion · mcp.notion.com',
    icon: 'notion',
    auth: { kind: 'oauth' },
  },
  {
    id: 'supabase',
    name: 'Supabase',
    description: 'Projects, tables and SQL for a Supabase account.',
    url: 'https://mcp.supabase.com/mcp',
    oauth: true,
    category: 'developer',
    publisher: 'Supabase · mcp.supabase.com',
    icon: 'supabase',
    auth: { kind: 'oauth' },
  },
  {
    id: 'figma',
    name: 'Figma',
    description: 'Read files, frames and components from Figma.',
    url: 'https://mcp.figma.com/mcp',
    oauth: true,
    category: 'design',
    publisher: 'Figma · mcp.figma.com',
    icon: 'figma',
    auth: { kind: 'oauth' },
  },
  {
    id: 'stripe',
    name: 'Stripe',
    description: 'Documentation and account data from Stripe.',
    url: 'https://mcp.stripe.com',
    oauth: true,
    category: 'data',
    publisher: 'Stripe · mcp.stripe.com',
    icon: 'stripe',
    auth: { kind: 'oauth' },
  },
  {
    id: 'github',
    name: 'GitHub',
    description: 'Repositories, issues and pull requests, through GitHub’s Copilot MCP endpoint.',
    url: 'https://api.githubcopilot.com/mcp/',
    oauth: false,
    header: { name: 'Authorization', example: 'Bearer ${GITHUB_TOKEN}' },
    hint: 'Create a fine-grained personal access token, then paste it here. It is stored on this host.',
    category: 'developer',
    publisher: 'GitHub · api.githubcopilot.com',
    icon: 'github',
    auth: { kind: 'token', header: 'Authorization', prefix: 'Bearer ' },
  },
]
