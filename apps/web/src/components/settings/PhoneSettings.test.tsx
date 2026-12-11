import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { paneKey, stackDirection } from '@/hooks/use-hash-route'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Me } from '@/types'
import { SettingsPage } from './SettingsPage'

const me: Me = {
  user: { id: 'user-1', email: 'owner@example.com', role: 'owner', createdAt: 1 },
  session: {
    id: 's',
    userId: 'user-1',
    label: 'Phone',
    userAgent: 'test',
    createdAt: 1,
    expiresAt: 2,
    lastSeenAt: null,
  },
  device: { id: 'd', label: 'Phone', pairedAt: 1, lastSeenAt: null },
  version: '0.9.1',
  local: true,
  mode: 'standalone',
} as Me

const auth = { status: 'ready', me, registrationOpen: false, hubMode: false } as unknown as AuthContextValue
const terminals = {
  hub: false,
  terminals: [],
  current: null,
  requestedId: null,
  profile: null,
  select: () => {},
  refresh: async () => {},
  subscribeHub: () => () => {},
} as unknown as TerminalContextValue

const realMatchMedia = window.matchMedia

beforeEach(() => {
  window.matchMedia = ((query: string) =>
    ({
      matches: query === '(max-width: 767px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }) as unknown as MediaQueryList) as typeof matchMedia
})

afterEach(() => {
  cleanup()
  window.matchMedia = realMatchMedia
  window.history.pushState(null, '', '/')
})

function renderSettings(section: string | null) {
  return render(
    <TooltipProvider>
      <AuthContext.Provider value={auth}>
        <TerminalContext.Provider value={terminals}>
          <SettingsPage section={section} />
        </TerminalContext.Provider>
      </AuthContext.Provider>
    </TooltipProvider>,
  )
}

test('on a phone, Settings is a list of sections under a large title, grouped like iOS Settings', () => {
  renderSettings(null)
  expect(screen.getByRole('heading', { name: 'Settings', level: 1 })).toBeTruthy()
  expect(document.querySelector('[data-phone-screen="settings"]')).toBeTruthy()
  const rows = screen.getAllByRole('button').map((button) => button.textContent ?? '')
  for (const label of ['General', 'Application', 'Appearance', 'Models', 'Account']) {
    expect(rows.some((text) => text.startsWith(label))).toBe(true)
  }
  // The account row carries who is signed in.
  expect(screen.getByRole('button', { name: /^Account/ }).textContent).toContain('owner@example.com')
})

test('a section row pushes its page, which has a circular Back and the section’s title', () => {
  window.history.pushState(null, '', '/#/settings')
  renderSettings(null)
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: /^General/ }))
  })
  expect(window.location.hash).toBe('#/settings/general')
  expect(window.history.state).toEqual({ mobileStack: 'settings-page' })
})

test('a settings page shows its title, description, and controls', () => {
  renderSettings('appearance')
  expect(document.querySelector('[data-phone-screen="settings-page"]')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Appearance', level: 1 })).toBeTruthy()
  expect(screen.getByText('How the desk looks in this browser.')).toBeTruthy()
  expect(within(screen.getByRole('radiogroup', { name: 'Theme' })).getAllByRole('radio')).toHaveLength(3)
  expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
})

test('search narrows the list by what each section holds', () => {
  renderSettings(null)
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search settings' }), { target: { value: 'contrast' } })
  const rows = screen.getAllByRole('button').filter((button) => button.getAttribute('aria-label') !== 'Back')
  expect(rows.map((button) => button.textContent)).toEqual(['Appearance'])
})

test('on a phone the settings list and a settings page are panes of their own, a page one step deeper', () => {
  expect(paneKey({ name: 'settings', section: null })).toBe('settings')
  expect(paneKey({ name: 'settings', section: 'general' })).toBe('settings:page')
  expect(stackDirection({ name: 'settings', section: null }, { name: 'settings', section: 'general' })).toBe('forward')
  expect(stackDirection({ name: 'settings', section: 'general' }, { name: 'settings', section: null })).toBe('back')
})
