import { expect, test } from 'bun:test'
import { FEATURED_PLUGINS } from '../agent-plugins/featured.ts'
import { CONNECTOR_CATEGORIES, MCP_CATALOG } from './mcp-catalog.ts'

test('every catalog entry has a category, a publisher, an icon and an auth kind', () => {
  const ids = new Set<string>()
  const known = new Set(CONNECTOR_CATEGORIES.map((category) => category.id))
  for (const entry of MCP_CATALOG) {
    expect(ids.has(entry.id)).toBe(false)
    ids.add(entry.id)
    expect(known.has(entry.category)).toBe(true)
    expect(entry.publisher).toContain('·')
    expect(entry.icon.length).toBeGreaterThan(0)
    expect(entry.url.startsWith('https://')).toBe(true)
    if (entry.oauth) expect(entry.auth).toEqual({ kind: 'oauth' })
    else if (entry.header) {
      expect(entry.auth.kind).toBe('token')
      if (entry.auth.kind === 'token') expect(entry.auth.header).toBe(entry.header.name)
    } else if (entry.id === 'exa') expect(entry.auth).toEqual({ kind: 'key', param: 'exaApiKey' })
    else expect(entry.auth).toEqual({ kind: 'none' })
  }
  const seen: string[] = MCP_CATALOG.map((entry) => entry.category)
  const expected: string[] = [
    'data',
    'design',
    'developer',
    'developer',
    'developer',
    'developer',
    'developer',
    'docs',
    'docs',
    'docs',
    'docs',
    'productivity',
    'productivity',
  ]
  expect(seen.sort()).toEqual(expected.sort())
})

test('Cloudflare offers its API server (sign in) as well as the docs server (no account)', () => {
  const api = MCP_CATALOG.find((entry) => entry.id === 'cloudflare')
  const docs = MCP_CATALOG.find((entry) => entry.id === 'cloudflare-docs')
  expect(api).toMatchObject({ url: 'https://mcp.cloudflare.com/mcp', oauth: true, auth: { kind: 'oauth' } })
  expect(docs).toMatchObject({ url: 'https://docs.mcp.cloudflare.com/mcp', oauth: false, auth: { kind: 'none' } })
  // The API server comes first, so a search for "cloudflare" leads with the one that can act on an account.
  expect(MCP_CATALOG.indexOf(api!)).toBeLessThan(MCP_CATALOG.indexOf(docs!))
})

test('a featured plugin, when one is listed, names a source and a known category', () => {
  const categories = new Set(CONNECTOR_CATEGORIES.map((category) => category.id))
  const ids = new Set<string>()
  for (const plugin of FEATURED_PLUGINS) {
    expect(ids.has(plugin.id)).toBe(false)
    ids.add(plugin.id)
    expect(plugin.id).toMatch(/^[a-z0-9-]+$/)
    expect(plugin.name.length).toBeGreaterThan(0)
    expect(plugin.description.length).toBeGreaterThan(0)
    expect(plugin.source.length).toBeGreaterThan(0)
    expect(plugin.publisher.length).toBeGreaterThan(0)
    expect(categories.has(plugin.category)).toBe(true)
  }
})
