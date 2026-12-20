import { expect, test } from 'bun:test'
import { mcpOAuthCallbackUrl } from './terminal-link.ts'

test('the MCP sign-in redirect goes through the hub only where providers accept it: https, or loopback for development', () => {
  expect(mcpOAuthCallbackUrl({ hub: 'https://xbots.now', terminalId: 'term_1' })).toBe(
    'https://xbots.now/api/terminals/term_1/plugins/mcp/oauth/callback',
  )
  expect(mcpOAuthCallbackUrl({ hub: 'https://hub.example.com/', terminalId: 'a b' })).toBe(
    'https://hub.example.com/api/terminals/a%20b/plugins/mcp/oauth/callback',
  )
  expect(mcpOAuthCallbackUrl({ hub: 'http://127.0.0.1:3110', terminalId: 't' })).toBe(
    'http://127.0.0.1:3110/api/terminals/t/plugins/mcp/oauth/callback',
  )
  expect(mcpOAuthCallbackUrl({ hub: 'http://localhost:3110', terminalId: 't' })).toContain('/api/terminals/t/')
  // Plain http on a LAN address: providers refuse such redirects, so the sign-in keeps the paste-back flow.
  expect(mcpOAuthCallbackUrl({ hub: 'http://192.168.1.10:3110', terminalId: 't' })).toBeNull()
  expect(mcpOAuthCallbackUrl({ hub: 'not a url', terminalId: 't' })).toBeNull()
})
