import { afterEach, expect, test } from 'bun:test'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { AgentRuntime, Project } from '@/types'
import { useNativeSessions } from './native-sessions'
import { useRuntimes } from './runtimes'

const originalFetch = globalThis.fetch
const media = window.matchMedia
const original = useRuntimes.getState()
afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
  window.matchMedia = media
  useRuntimes.setState(original)
})

const project: Project = { id: 'p1', name: 'Project', workspacePath: '/work', slug: 'work', createdAt: 1, branch: null }
const runtime: AgentRuntime = {
  id: 'codex',
  available: true,
  nativeSessions: true,
  version: '0.179.0',
  name: 'Codex',
  reason: null,
  supports: { fork: false, compact: false, wake: false, commands: false, sideChat: false },
}
const nothing = () => {}
function mount() {
  window.matchMedia = () =>
    ({ matches: false, addEventListener: nothing, removeEventListener: nothing }) as unknown as MediaQueryList
  return renderHook(() => useNativeSessions([project], true, nothing, nothing, null))
}

test('legacy hosts never request native history; capable hosts page the index and deduplicate overlapping rows', async () => {
  const requests: URL[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://test')
    requests.push(url)
    const cursor = url.searchParams.get('cursor')
    return Response.json({
      sessions: (cursor ? ['native_1', 'native_2'] : ['native_1']).map((id) => ({ id })),
      hidden: [],
      scope: 'one',
      nextCursor: cursor ? null : 'x+/=',
    })
  }) as typeof fetch
  useRuntimes.setState({ runtimes: [{ ...runtime, nativeSessions: undefined }] })
  const { result, rerender } = mount()
  expect(requests).toHaveLength(0)
  act(() => useRuntimes.setState({ runtimes: [runtime] }))
  await waitFor(() => expect(result.current.external.map((row) => row.id)).toEqual(['native_1', 'native_2']))
  rerender()
  expect(requests).toHaveLength(2)
  expect(requests[0]!.pathname).toEndWith('/projects/p1/native-sessions/codex')
  expect(requests[1]!.searchParams.get('cursor')).toBe('x+/=')
})

test('an account change between pages discards the partial result rather than mixing accounts', async () => {
  useRuntimes.setState({ runtimes: [runtime] })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const cursor = new URL(String(input), 'http://test').searchParams.get('cursor')
    return Response.json({
      sessions: [{ id: cursor ? 'native_b' : 'native_a' }],
      hidden: [],
      scope: cursor ? 'two' : 'one',
      nextCursor: cursor ? null : 'next',
    })
  }) as typeof fetch
  const { result } = mount()
  await waitFor(() => expect(result.current.native?.error).toBe(true))
  expect(result.current.external).toEqual([])
})
