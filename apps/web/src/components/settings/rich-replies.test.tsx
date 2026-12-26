import { afterEach, beforeEach, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { useSettingsSheet } from '@/state/settings-sheet'
import { PhoneSettingsSheet } from './PhoneSettings'
import { resetRichRepliesCache } from './rich-replies-data'
import { RichRepliesGroup } from './RichRepliesGroup'

const realFetch = globalThis.fetch
let puts: { url: string; body: unknown }[]
let answer: { get: () => Response; put: (enabled: boolean) => Response }

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  resetRichRepliesCache()
  puts = []
  answer = { get: () => json({ enabled: true }), put: (enabled) => json({ enabled }) }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.includes('/api/rich-replies')) return json({ error: 'Not in this test.' }, 404)
    if (init?.method !== 'PUT') return answer.get()
    const body = JSON.parse(String(init.body)) as { enabled: boolean }
    puts.push({ url, body })
    return answer.put(body.enabled)
  }) as typeof fetch
})

afterEach(async () => {
  cleanup()
  useSettingsSheet.setState({ open: false, page: 'root' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  globalThis.fetch = realFetch
  window.history.pushState(null, '', '/')
})

const terminals = (over: Partial<TerminalContextValue> = {}) =>
  ({ hub: false, terminals: [], current: null, ...over }) as unknown as TerminalContextValue

const desktop = (value = terminals()) =>
  render(
    <TerminalContext.Provider value={value}>
      <RichRepliesGroup />
    </TerminalContext.Provider>,
  )

test('the switch shows what the host says and writes the change', async () => {
  desktop()
  const toggle = await screen.findByRole('switch', { name: 'Rich replies' })
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  await waitFor(() => expect(puts.map((put) => put.body)).toEqual([{ enabled: false }]))
  expect(toggle.getAttribute('aria-checked')).toBe('false')
})

test('a refused change moves the switch back and says why', async () => {
  answer.put = () => json({ error: 'settings.json is not writable.' }, 500)
  desktop()
  fireEvent.click(await screen.findByRole('switch', { name: 'Rich replies' }))
  expect(await screen.findByText('settings.json is not writable.')).toBeTruthy()
  expect(screen.getByRole('switch', { name: 'Rich replies' }).getAttribute('aria-checked')).toBe('true')
})

test('there is no switch on a host without the setting, or on a hub with no host open', async () => {
  answer.get = () => json({ error: 'Not found.' }, 404)
  desktop()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(screen.queryByRole('switch')).toBeNull()
  cleanup()

  let asked = 0
  answer.get = () => {
    asked += 1
    return json({ enabled: true })
  }
  desktop(terminals({ hub: true }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(screen.queryByRole('switch')).toBeNull()
  expect(asked).toBe(0)
})

test('on a phone it is a switch in the Agent group', async () => {
  const auth = { status: 'ready', me: null } as unknown as AuthContextValue
  useSettingsSheet.setState({ open: true, page: 'root' })
  render(
    <AuthContext.Provider value={auth}>
      <TerminalContext.Provider value={terminals()}>
        <PhoneSettingsSheet />
      </TerminalContext.Provider>
    </AuthContext.Provider>,
  )
  const toggle = await screen.findByRole('switch', { name: 'Rich Replies' })
  expect(toggle.closest('ul')?.getAttribute('aria-label')).toBe('Agent')
  fireEvent.click(toggle)
  await waitFor(() => expect(puts.map((put) => put.body)).toEqual([{ enabled: false }]))
})
