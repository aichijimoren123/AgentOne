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
 */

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
}

export const MCP_CATALOG: McpCatalogEntry[] = [
  {
    id: 'context7',
    name: 'Context7',
    description: 'Up-to-date library documentation for the versions a project actually uses.',
    url: 'https://mcp.context7.com/mcp',
    oauth: false,
  },
  {
    id: 'deepwiki',
    name: 'DeepWiki',
    description: 'Ask questions about any public GitHub repository.',
    url: 'https://mcp.deepwiki.com/mcp',
    oauth: false,
  },
  {
    id: 'microsoft-learn',
    name: 'Microsoft Learn',
    description: 'Search Microsoft’s documentation: Azure, .NET, Windows, Fabric.',
    url: 'https://learn.microsoft.com/api/mcp',
    oauth: false,
  },
  {
    id: 'cloudflare-docs',
    name: 'Cloudflare Docs',
    description: 'Cloudflare’s own documentation: Workers, R2, D1, DNS.',
    url: 'https://docs.mcp.cloudflare.com/mcp',
    oauth: false,
  },
  {
    id: 'exa',
    name: 'Exa',
    description: 'Web search built for agents.',
    url: 'https://mcp.exa.ai/mcp',
    oauth: false,
    hint: 'Exa may ask for an API key in the URL, such as https://mcp.exa.ai/mcp?exaApiKey=…',
  },
  {
    id: 'linear',
    name: 'Linear',
    description: 'Issues, projects and cycles from your Linear workspace.',
    url: 'https://mcp.linear.app/mcp',
    oauth: true,
  },
  {
    id: 'sentry',
    name: 'Sentry',
    description: 'Errors, issues and releases from Sentry.',
    url: 'https://mcp.sentry.dev/mcp',
    oauth: true,
  },
  {
    id: 'notion',
    name: 'Notion',
    description: 'Search and read pages and databases in Notion.',
    url: 'https://mcp.notion.com/mcp',
    oauth: true,
  },
  {
    id: 'supabase',
    name: 'Supabase',
    description: 'Projects, tables and SQL for a Supabase account.',
    url: 'https://mcp.supabase.com/mcp',
    oauth: true,
  },
  {
    id: 'figma',
    name: 'Figma',
    description: 'Read files, frames and components from Figma.',
    url: 'https://mcp.figma.com/mcp',
    oauth: true,
  },
  {
    id: 'stripe',
    name: 'Stripe',
    description: 'Documentation and account data from Stripe.',
    url: 'https://mcp.stripe.com',
    oauth: true,
  },
  {
    id: 'github',
    name: 'GitHub',
    description: 'Repositories, issues and pull requests, through GitHub’s Copilot MCP endpoint.',
    url: 'https://api.githubcopilot.com/mcp/',
    oauth: false,
    header: { name: 'Authorization', example: 'Bearer ${GITHUB_TOKEN}' },
    hint: 'Needs a GitHub token: create a fine-grained token and set GITHUB_TOKEN where the desk runs.',
  },
]
