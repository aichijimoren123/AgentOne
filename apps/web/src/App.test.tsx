import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { cleanup, render, screen, within } from '@testing-library/react'
import { Workspace } from './App'
import { AuthGate } from '@/components/auth/AuthGate'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { EventsContext, type EventsContextValue } from '@/state/events-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Me, Terminal } from '@/types'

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
}

const offlineHost: Terminal = {
  id: 'host-offline',
  label: 'Studio Mac',
  platform: 'darwin',
  version: '0.9.1',
  createdAt: 1_700_000_000_000,
  lastSeenAt: 1_700_000_100_000,
  online: false,
}

const onlineHost: Terminal = { ...offlineHost, id: 'host-online', label: 'Dev Box', online: true }

const authValue: AuthContextValue = {
  status: 'ready',
  me,
  registrationOpen: false,
  hubMode: true,
  login: async () => {},
  register: async () => {},
  retry: () => {},
  logout: async () => {},
  setDisplayName: async () => {},
}

const eventsValue: EventsContextValue = { subscribe: () => () => {} }

function hubTerminals(terminals: Terminal[], requestedId: string | null = null): TerminalContextValue {
  return {
    hub: true,
    terminals,
    current: null,
    requestedId,
    profile: null,
    select: () => {},
    refresh: async () => {},
    subscribeHub: () => () => {},
  }
}

/** The logged-in hub shell exactly as App mounts it without a host open: no ChatProvider anywhere. */
function renderHubShell(hash: string, terminals: Terminal[], requestedId: string | null = null) {
  // useHashRoute reads window.location.hash; keep pathname clean.
  window.history.pushState(null, '', hash ? `/${hash.startsWith('#') ? hash : `#${hash}`}` : '/')
  return render(
    <AuthContext.Provider value={authValue}>
      <TerminalContext.Provider value={hubTerminals(terminals, requestedId)}>
        <EventsContext.Provider value={eventsValue}>
          <Workspace />
        </EventsContext.Provider>
      </TerminalContext.Provider>
    </AuthContext.Provider>,
  )
}

beforeEach(() => {
  // No live server in these tests: every API read fails fast instead of reaching the network.
  globalThis.fetch = () => Promise.reject(new Error('offline in test'))
})

const originalMatchMedia = window.matchMedia

function installPhone() {
  window.matchMedia = (query: string) =>
    ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

afterEach(() => {
  cleanup()
  window.history.pushState(null, '', '/')
  window.matchMedia = originalMatchMedia
})

describe('hub shell without ChatProvider', () => {
  test('host list (hub, no current host) renders HostsPage without a chat session', () => {
    renderHubShell('', [offlineHost, onlineHost])

    expect(screen.getByRole('heading', { name: 'Hosts' })).toBeTruthy()
    expect(screen.getByText('Studio Mac')).toBeTruthy()
    expect(screen.getByText('Dev Box')).toBeTruthy()
    expect(screen.getByText('Offline')).toBeTruthy()
    expect(document.querySelector('[data-hosts-layout="phone"]')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Pair a machine' })).toBeNull()
  })

  test('add-host empty state renders without a chat session', () => {
    renderHubShell('#/hosts', [])

    expect(screen.getByRole('heading', { name: 'Hosts' })).toBeTruthy()
    expect(screen.getByText('No hosts bound yet')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add your first host' })).toBeTruthy()
  })

  test('hub settings with no host renders host/account sections without a chat session', () => {
    renderHubShell('#/settings', [offlineHost])

    expect(
      screen.getByText(
        'Machines bound to your account. Chats and their history live on each host; the hub only relays them.',
      ),
    ).toBeTruthy()
    // Settings is a dialog over the host list, which shows the email too: look inside the dialog.
    expect(within(screen.getByRole('dialog', { name: 'Settings' })).getByText('owner@example.com')).toBeTruthy()
    // Host-scoped sections (General/Models/Background/Activity) stay filtered out with no host open.
    expect(screen.queryByText('Background updates')).toBeNull()
  })

  test('mobile hub with no hosts offers to connect a computer instead of the desktop empty state', async () => {
    installPhone()
    renderHubShell('#/hosts', [])

    expect(await screen.findByRole('heading', { name: 'No devices yet' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect a Computer…' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Device:/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Hosts' })).toBeNull()
    expect(screen.queryByText('No hosts bound yet')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open sidebar' })).toBeNull()
  })

  test('mobile hub with hosts lists every device by name', () => {
    installPhone()
    renderHubShell('#/hosts', [offlineHost, onlineHost])

    expect(screen.getByRole('heading', { name: 'Workspaces' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Device: All devices' })).toBeTruthy()
    expect(document.querySelector('[data-hosts-layout="phone"]')).toBeTruthy()
    expect(screen.getByText('Dev Box')).toBeTruthy()
    expect(screen.getByText('Studio Mac')).toBeTruthy()
    expect(screen.getByText('Offline')).toBeTruthy()
    expect(screen.queryByText('Pair a machine')).toBeNull()
    expect(screen.queryByText('In Review')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Dev Box' }).querySelectorAll('svg')).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: 'Connect a machine' })).toBeNull()
    expect(screen.queryByText('No hosts bound yet')).toBeNull()
  })

  test('the phone host list transitions as one full screen, account button included', () => {
    installPhone()
    renderHubShell('', [offlineHost, onlineHost])

    const page = document.querySelector('[data-hosts-layout="phone"]') as HTMLElement
    expect(page.style.viewTransitionName).toBe('phone-page')
    expect(page.querySelector('header')).toBeTruthy()
    expect((page.querySelector('main') as HTMLElement).style.viewTransitionName ?? '').toBe('')
  })

  test('phone missing-host banner uses darker amber text', () => {
    installPhone()
    renderHubShell('', [offlineHost], 'missing-host')

    const message = screen.getByText('That host is no longer on this account.')
    expect(message.className.split(/\s+/)).toContain('text-warning-strong')
    expect(message.className.split(/\s+/)).not.toContain('text-warning')
    const icon = message.parentElement?.querySelector('svg')
    expect(icon?.getAttribute('class')?.split(/\s+/)).toContain('text-warning')
    expect(screen.getByRole('heading', { name: 'Workspaces' })).toBeTruthy()
  })

  test('desktop missing-host banner keeps the original warning color', () => {
    renderHubShell('', [offlineHost], 'missing-host')

    const message = screen.getByText('That host is no longer on this account.')
    const banner = message.closest('div')
    expect(banner?.className.split(/\s+/)).toContain('text-warning')
    expect(banner?.className).not.toContain('text-warning-strong')
  })

  test('hub account settings with no host renders without a chat session', async () => {
    renderHubShell('#/settings/account', [offlineHost])

    expect(screen.getByText('Signed-in account')).toBeTruthy()
    expect(await screen.findByText('The local server is not responding.')).toBeTruthy()
  })
})

describe('login without ChatProvider', () => {
  test('unauthenticated AuthGate renders the sign-in form', () => {
    window.history.pushState(null, '', '/')
    render(
      <AuthContext.Provider value={{ ...authValue, status: 'unauthenticated', me: null }}>
        <AuthGate>
          <div>must not render before sign-in</div>
        </AuthGate>
      </AuthContext.Provider>,
    )

    expect(screen.getByLabelText('Email')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
    expect(screen.queryByText('must not render before sign-in')).toBeNull()
  })

  test('unauthenticated AuthGate renders the register form when registration is open', () => {
    window.history.pushState(null, '', '/')
    render(
      <AuthContext.Provider value={{ ...authValue, status: 'unauthenticated', me: null, registrationOpen: true }}>
        <AuthGate>
          <div>must not render before sign-in</div>
        </AuthGate>
      </AuthContext.Provider>,
    )

    expect(screen.getByLabelText('Confirm password')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create owner account' })).toBeTruthy()
  })
})
