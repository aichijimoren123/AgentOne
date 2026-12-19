import type { ConnectorState } from '@/types'

/** Plain helpers for an app's page (`app-detail-parts.tsx`), kept apart so that file only exports components. */

/** "1 MCP server · 25 skills · 2 hooks", leaving out what it does not bring. */
export function contentsLine(counts: { mcpServers: number; skills: number; hooks: number }) {
  const parts = [
    counts.mcpServers ? plural(counts.mcpServers, 'MCP server') : null,
    counts.skills ? plural(counts.skills, 'skill') : null,
    counts.hooks ? plural(counts.hooks, 'hook') : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function stateDot(state: ConnectorState) {
  switch (state) {
    case 'connected':
      return 'bg-success'
    case 'needs-auth':
    case 'failed':
      return 'bg-destructive'
    case 'pending-approval':
      return 'bg-warning'
    default:
      return 'bg-muted-foreground'
  }
}

export function stateLabel(state: ConnectorState) {
  switch (state) {
    case 'connected':
      return 'Connected'
    case 'needs-auth':
      return 'Needs Sign-In'
    case 'failed':
      return 'Failed'
    case 'disabled':
      return 'Off'
    case 'pending-approval':
      return 'Needs Review'
    case 'checking':
      return 'Checking'
    case 'available':
      return 'Not Connected'
  }
}

/** pi's name for a plugin's MCP server (`sanitizePiServerName` on the server), to find its probe result. */
export function piServerName(pluginName: string, serverName: string) {
  return `${pluginName}-${serverName}`.replace(/[^A-Za-z0-9_-]/g, '_') || 'plugin_server'
}
