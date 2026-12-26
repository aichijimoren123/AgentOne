import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { paneKey, stackDirection } from '@/hooks/use-hash-route'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Me } from '@/types'
import { readPrefs, usePrefs } from '@/state/prefs'
import { useSettingsSheet } from '@/state/settings-sheet'
import { PhoneSettingsSheet } from './PhoneSettings'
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
  useSettingsSheet.setState({ open: false, page: 'root' })
  localStorage.clear()
  usePrefs.setState(readPrefs())
  window.history.pushState(null, '', '/')
})

function renderSettings(section: string | null) {
  return render(
    <TooltipProvider>
      <AuthContext.Provider value={auth}>
        <TerminalContext.Provider value={terminals}>
          <SettingsPage section={section} />
          <PhoneSettingsSheet />
        </TerminalContext.Provider>
      </AuthContext.Provider>
    </TooltipProvider>,
  )
}

function sheet() {
  return screen.getByRole('dialog')
}

test('on a phone, Settings is a sheet over the page: the account, then groups of settings with their values', async () => {
  window.history.pushState(null, '', '/#/settings')
  renderSettings(null)
  // The route opens the sheet (one tick later) and puts the workspace back in the URL.
  const dialog = await screen.findByRole('dialog')
  expect(window.location.hash).toBe('')
  expect(within(dialog).getByText('Settings')).toBeTruthy()
  expect(within(dialog).getByRole('button', { name: /owner@example\.com/ })).toBeTruthy()
  for (const group of ['Chat', 'Appearance', 'Agent', 'About']) {
    expect(within(dialog).getByRole('list', { name: group })).toBeTruthy()
  }
  // A value row shows the current choice; a switch row is a switch.
  expect(within(dialog).getByRole('button', { name: /^Permission Preset/ }).textContent).toContain('Ask')
  expect(within(dialog).getByRole('button', { name: /^Theme/ }).textContent).toContain('System')
  expect(within(dialog).getByRole('switch', { name: 'Increase Contrast' })).toBeTruthy()
  // The sheet took a history entry, so the system Back closes it.
  expect(window.history.state).toMatchObject({ settingsSheet: 1 })
})

test('a row opens its page inside the sheet, with Back and Done', async () => {
  renderSettings(null)
  await screen.findByRole('dialog')
  // A value row opens its choice page. (Section pages render the desktop sections, which need the app's
  // providers; the next case covers one that does not.)
  act(() => {
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Theme/ }))
  })
  expect(useSettingsSheet.getState().page).toBe('option:theme')
  expect(window.history.state).toMatchObject({ settingsSheet: 2 })
  expect(within(sheet()).getByRole('button', { name: 'Back' })).toBeTruthy()
  expect(within(sheet()).getByRole('button', { name: 'Done' })).toBeTruthy()
})

test('a settings page shows its title, description, and controls; a choice page sets a value and goes back', async () => {
  renderSettings('appearance')
  await screen.findByRole('dialog')
  expect(screen.getByRole('dialog', { name: 'Appearance' })).toBeTruthy()
  expect(within(sheet()).getByText('How the desk looks in this browser.')).toBeTruthy()
  expect(within(within(sheet()).getByRole('radiogroup', { name: 'Theme' })).getAllByRole('radio')).toHaveLength(3)

  act(() => useSettingsSheet.getState().setPage('root'))
  act(() => {
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Theme/ }))
  })
  act(() => {
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Dark/ }))
  })
  expect(usePrefs.getState().theme).toBe('dark')
  // Choosing goes back one entry. happy-dom's history.back() neither restores the entry nor fires popstate, so
  // do what the browser does: the sheet's own entry, then popstate.
  act(() => {
    window.history.replaceState({ settingsSheet: 1 }, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  })
  expect(useSettingsSheet.getState().page).toBe('root')
})

test('search narrows the list by what each setting holds', async () => {
  renderSettings(null)
  await screen.findByRole('dialog')
  fireEvent.change(within(sheet()).getByRole('searchbox', { name: 'Search settings' }), {
    target: { value: 'contrast' },
  })
  const rows = within(sheet()).getAllByRole('switch')
  expect(rows.map((row) => row.textContent)).toEqual(['Increase Contrast'])
  expect(within(sheet()).queryByRole('button', { name: /^Theme/ })).toBeNull()
})

test('on a phone the settings list and a settings page are panes of their own, a page one step deeper', () => {
  expect(paneKey({ name: 'settings', section: null })).toBe('settings')
  expect(paneKey({ name: 'settings', section: 'general' })).toBe('settings:page')
  expect(stackDirection({ name: 'settings', section: null }, { name: 'settings', section: 'general' })).toBe('forward')
  expect(stackDirection({ name: 'settings', section: 'general' }, { name: 'settings', section: null })).toBe('back')
})

test('Settings has no pi docs link, on the phone sheet or anywhere in its list', async () => {
  renderSettings(null)
  await screen.findByRole('dialog')
  expect(within(sheet()).queryByText('pi docs')).toBeNull()
  expect(within(sheet()).getByRole('list', { name: 'About' }).textContent).toBe('Application')
})

test('Agent group puts Apps above Models and searching for an app finds it', async () => {
  renderSettings(null)
  await screen.findByRole('dialog')
  const agent = within(sheet()).getByRole('list', { name: 'Agent' })
  const rows = within(agent).getAllByRole('button')
  expect(rows[0]?.textContent).toContain('Apps')
  fireEvent.change(within(sheet()).getByRole('searchbox', { name: 'Search settings' }), {
    target: { value: 'notion' },
  })
  expect(within(sheet()).getByRole('button', { name: /^Apps/ })).toBeTruthy()
})

test('opening another device from Hosts closes Settings first, then switches', async () => {
  const picked: { id: string | null; settingsOpen: boolean }[] = []
  const host = { id: 'dev', label: 'Dev Box', platform: 'darwin', version: '1', createdAt: 1, lastSeenAt: 1 }
  const hub = {
    ...terminals,
    hub: true,
    terminals: [{ ...host, online: true }],
    select: (id: string | null) => picked.push({ id, settingsOpen: useSettingsSheet.getState().open }),
  } as unknown as TerminalContextValue
  render(
    <TooltipProvider>
      <AuthContext.Provider value={auth}>
        <TerminalContext.Provider value={hub}>
          <PhoneSettingsSheet />
        </TerminalContext.Provider>
      </AuthContext.Provider>
    </TooltipProvider>,
  )
  act(() => useSettingsSheet.getState().show('section:hosts'))
  await act(async () => {
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Open' }))
    // What unwinding the sheet's entries leaves behind; happy-dom does not fire popstate for it.
    window.history.replaceState(null, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
  })
  expect(picked).toEqual([{ id: 'dev', settingsOpen: false }])
})
