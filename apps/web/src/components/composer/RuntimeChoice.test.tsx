import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { copyFor } from '@/components/chat/tool-copy'
import { newChatRuntime, useCan, useRuntimes } from '@/state/runtimes'
import type { AgentRuntime } from '@/types'
import { RuntimeChoice } from './RuntimeChoice'

/** Which agent a new chat runs on, and what the chosen one can do (docs/plan/codex-runtime.md). */

const realMatchMedia = window.matchMedia
const realFetch = globalThis.fetch
const every = { fork: true, compact: true, wake: true, commands: true, sideChat: true }
const none = { fork: false, compact: false, wake: false, commands: false, sideChat: false }
const pi: AgentRuntime = { id: 'pi', name: 'pi', available: true, version: '1', reason: null, supports: every }
const codex: AgentRuntime = {
  id: 'codex',
  name: 'Codex',
  available: true,
  version: '0.179.0',
  reason: null,
  supports: none,
}

function screenIs(phone: boolean) {
  window.matchMedia = (query: string) =>
    ({
      matches: phone && query.includes('max-width: 767px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList
}

beforeEach(() => {
  window.localStorage.removeItem('agent-desk.runtime')
  useRuntimes.setState({ runtimes: [pi, codex], chosen: 'pi' })
})
afterEach(() => {
  cleanup()
  window.matchMedia = realMatchMedia
  globalThis.fetch = realFetch
  useRuntimes.setState({ runtimes: [], chosen: 'pi' })
})

describe('choosing the agent of a new chat', () => {
  test('desktop: a menu, and the choice is remembered', async () => {
    screenIs(false)
    render(<RuntimeChoice />)
    fireEvent.click(screen.getByRole('button', { name: 'Agent: Default' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Codex/ }))
    expect(useRuntimes.getState().chosen).toBe('codex')
    expect(screen.getByLabelText('Agent: Codex').getAttribute('aria-expanded')).toBe('false')
    expect(window.localStorage.getItem('agent-desk.runtime')).toBe('codex')
  })

  test('phone: a picker sheet with a check on the one in use', async () => {
    screenIs(true)
    render(<RuntimeChoice />)
    fireEvent.click(screen.getByRole('button', { name: 'Agent: Default' }))
    const list = await screen.findByRole('list', { name: 'Agent' })
    expect(within(list).getByRole('button', { name: 'Default' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(list).getByRole('button', { name: 'Codex' }))
    expect(useRuntimes.getState().chosen).toBe('codex')
  })

  test('a host with pi alone has nothing to choose, and starts pi chats whatever was chosen elsewhere', () => {
    useRuntimes.setState({ runtimes: [pi, { ...codex, available: false }], chosen: 'codex' })
    const { container } = render(<RuntimeChoice />)
    expect(container.innerHTML).toBe('')
    expect(newChatRuntime(useRuntimes.getState())).toBe('pi')
  })

  test('a host from before Codex chats answers 404: pi only', async () => {
    globalThis.fetch = (async () => Response.json({ error: 'Not found.' }, { status: 404 })) as unknown as typeof fetch
    await useRuntimes.getState().load()
    expect(useRuntimes.getState().runtimes).toEqual([])
  })
})

test('controls follow what the chat’s agent can do; an older host’s chats are pi’s', () => {
  const can = (session: { runtime?: 'pi' | 'codex' }) => renderHook(() => useCan(session, 'fork')).result.current
  expect(can({ runtime: 'codex' })).toBe(false)
  expect(can({ runtime: 'pi' })).toBe(true)
  expect(can({})).toBe(true)
  useRuntimes.setState({ runtimes: [] })
  expect(can({ runtime: 'codex' })).toBe(false)
  expect(can({})).toBe(true)
})

test('an approval says why Codex asks', () => {
  expect(copyFor('bash', { command: 'curl x', reason: 'Needs the network.' }).effect).toBe('Needs the network.')
  expect(copyFor('bash', { command: 'ls' }).effect).toBe('The command runs in this project.')
})
