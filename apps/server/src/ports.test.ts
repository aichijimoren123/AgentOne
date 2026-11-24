import { describe, expect, test } from 'bun:test'
import { allowedOrigins, serverPort, webPort } from './ports.ts'

describe('ports', () => {
  test('defaults when nothing is set', () => {
    expect(serverPort({})).toBe(3110)
    expect(webPort({})).toBe(3100)
    expect(allowedOrigins({})).toEqual(['http://127.0.0.1:3100', 'http://localhost:3100'])
  })

  test('reads the shared .env names', () => {
    const env = { AGENT_DESK_SERVER_PORT: '4110', AGENT_DESK_WEB_PORT: '4100' }
    expect(serverPort(env)).toBe(4110)
    expect(webPort(env)).toBe(4100)
    expect(allowedOrigins(env)).toEqual(['http://127.0.0.1:4100', 'http://localhost:4100'])
  })

  test('PORT still works for the server, but the named variable wins', () => {
    expect(serverPort({ PORT: '5000' })).toBe(5000)
    expect(serverPort({ PORT: '5000', AGENT_DESK_SERVER_PORT: '5001' })).toBe(5001)
  })

  test('explicit origins win over the web port', () => {
    expect(
      allowedOrigins({ AGENT_DESK_WEB_PORT: '4100', AGENT_DESK_ORIGINS: 'https://a.test, https://b.test' }),
    ).toEqual(['https://a.test', 'https://b.test'])
  })

  test('rejects bad ports', () => {
    expect(() => serverPort({ AGENT_DESK_SERVER_PORT: 'abc' })).toThrow('AGENT_DESK_SERVER_PORT')
    expect(() => webPort({ AGENT_DESK_WEB_PORT: '70000' })).toThrow('AGENT_DESK_WEB_PORT')
  })
})
