import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, render, screen } from '@testing-library/react'
import type { Me } from '@/types'
import { AuthProvider } from './AuthProvider'
import { useAuth } from './auth-context'

const me: Me = {
  user: { id: 'user-1', email: 'owner@example.com', role: 'owner', createdAt: 1_700_000_000_000 },
  session: {
    id: 'session-1',
    userId: 'user-1',
    label: 'This browser',
    userAgent: 'test',
    createdAt: 1_700_000_000_000,
    expiresAt: 1_800_000_000_000,
    lastSeenAt: null,
  },
  device: { id: 'device-1', label: 'This browser', pairedAt: 1_700_000_000_000, lastSeenAt: null },
  version: '0.9.1',
  local: false,
  mode: 'hub',
  terminals: [],
}

/** Answers each path from `routes` and records what was asked for. */
function serve(routes: Record<string, unknown>) {
  const requested: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost:3000').pathname
    requested.push(path)
    if (!(path in routes)) return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404 })
    return new Response(JSON.stringify(routes[path]), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return requested
}

function Probe() {
  const { status, me } = useAuth()
  return <p>{status === 'ready' ? `ready as ${me?.user.email}` : status}</p>
}

afterEach(() => cleanup())

describe('AuthProvider startup', () => {
  test('a signed-in status that carries the profile is ready without asking /auth/me', async () => {
    const requested = serve({ '/auth/status': { authenticated: true, registrationOpen: false, mode: 'hub', me } })
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )

    expect(await screen.findByText('ready as owner@example.com')).toBeTruthy()
    expect(requested).toEqual(['/auth/status'])
  })

  test('an older server without the profile in status still loads it from /auth/me', async () => {
    const requested = serve({
      '/auth/status': { authenticated: true, registrationOpen: false, mode: 'hub' },
      '/auth/me': me,
    })
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )

    expect(await screen.findByText('ready as owner@example.com')).toBeTruthy()
    expect(requested).toEqual(['/auth/status', '/auth/me'])
  })
})
