import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AllDevicesPage } from './AllDevicesPage'
import { DeviceSheet } from './DeviceSheet'
import { DevicePicker } from './DevicePicker'
import { setTerminal } from '@/api/endpoints'
import { useHashRoute } from '@/hooks/use-hash-route'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { landingPath, rememberDevice, useDeviceSheet } from '@/state/device-choice'
import { TerminalProvider } from '@/state/TerminalProvider'
import type { Me, Terminal } from '@/types'

const DEVICE_KEY = 'agent-desk.phone.device'
const device = (id: string, label: string, online = true): Terminal => ({
  id,
  label,
  platform: 'darwin',
  version: '1',
  createdAt: 1,
  lastSeenAt: 1,
  online,
})
const studio = device('studio', 'Studio Mac')
const devBox = device('dev', 'Dev Box')
const laptop = device('laptop', 'Old Laptop', false)

const realMatchMedia = window.matchMedia
const realFetch = globalThis.fetch
const realEventSource = globalThis.EventSource
let requested: string[] = []

function setViewport(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === '(max-width: 767px)',
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia
}

beforeEach(() => {
  setViewport(true)
  requested = []
  localStorage.removeItem(DEVICE_KEY)
  window.history.pushState(null, '', 'http://localhost:3000/')
  globalThis.EventSource = class {
    addEventListener() {}
    close() {}
  } as unknown as typeof EventSource
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost:3000').pathname
    requested.push(path)
    if (path === '/api/terminals/studio/projects')
      return Response.json({ projects: [{ id: 'p1', name: 'emoji-rain', branch: 'main' }] })
    if (path === '/api/terminals/studio/sessions')
      return Response.json({ sessions: [{ projectId: 'p1' }, { projectId: 'p1' }] })
    if (path === '/api/terminals/dev/projects') return Response.json({ error: 'gone' }, { status: 502 })
    return Response.json({ sessions: [], projects: [], terminals: [] })
  }) as typeof fetch
})

afterEach(async () => {
  cleanup()
  useDeviceSheet.setState({ open: false, page: 'list' })
  // The picked device is module state: left set, the next file's requests would go to it.
  setTerminal(null)
  await new Promise((resolve) => setTimeout(resolve, 20))
  window.matchMedia = realMatchMedia
  globalThis.fetch = realFetch
  globalThis.EventSource = realEventSource
  localStorage.removeItem(DEVICE_KEY)
  window.history.pushState(null, '', '/')
})

function Page() {
  const route = useHashRoute()
  return route.name === 'hosts' ? <AllDevicesPage /> : <DevicePicker />
}

/** The real provider, so picking a device goes through the URL and what is remembered. */
function renderApp(terminals: Terminal[]) {
  const auth = {
    status: 'ready',
    me: { mode: 'hub', terminals, user: { id: 'u1', email: 'a@example.com' } } as unknown as Me,
    hubMode: true,
  } as AuthContextValue
  return render(
    <AuthContext.Provider value={auth}>
      <TerminalProvider>
        <Page />
        <DeviceSheet />
      </TerminalProvider>
    </AuthContext.Provider>,
  )
}

async function openSheet() {
  fireEvent.click(await screen.findByRole('button', { name: /^Device:/ }))
  return within(await screen.findByRole('dialog', { name: 'Devices' }))
}

test('a phone lands on the device last picked, then the first one online, or on All devices', () => {
  expect(landingPath([])).toBeNull()
  expect(landingPath([laptop, studio, devBox])).toBe('/hosts/studio')
  expect(landingPath([laptop])).toBe('/hosts/laptop')
  // The pick holds while that device is offline.
  rememberDevice('laptop')
  expect(landingPath([studio, laptop])).toBe('/hosts/laptop')
  // Gone from the account: as if nothing had been picked.
  expect(landingPath([studio])).toBe('/hosts/studio')
  rememberDevice(null)
  expect(landingPath([studio])).toBe('/hosts')
})

test('opening the app goes straight to the last device, in place of the entry it opened on', async () => {
  rememberDevice('dev')
  const entries = window.history.length
  renderApp([studio, devBox])
  expect(await screen.findByRole('button', { name: 'Device: Dev Box' })).toBeTruthy()
  expect(window.location.hash).toBe('#/hosts/dev')
  expect(window.history.length).toBe(entries)
  // All devices never mounted on the way, so nothing read every device's lists.
  expect(requested.some((path) => path.endsWith('/projects'))).toBe(false)
})

test('a computer still opens on its host list', async () => {
  setViewport(false)
  rememberDevice('dev')
  renderApp([studio, devBox])
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  expect(window.location.hash).toBe('')
})

test('the sheet groups devices by whether they are online and checks the open one', async () => {
  renderApp([studio, devBox, laptop])
  const sheet = await openSheet()
  const online = within(sheet.getByRole('list', { name: 'Online' }))
  expect(online.getByRole('button', { name: /Studio Mac/ }).getAttribute('aria-pressed')).toBe('true')
  expect(online.getByRole('button', { name: /Dev Box/ }).getAttribute('aria-pressed')).toBe('false')
  const offline = within(sheet.getByRole('list', { name: 'Offline' }))
  expect(offline.getByRole('button', { name: /Old Laptop/ }).textContent).toContain('Last seen')
  expect(sheet.getByRole('button', { name: 'All devices' })).toBeTruthy()

  const search = sheet.getByRole('searchbox', { name: 'Search devices' })
  fireEvent.change(search, { target: { value: 'dev b' } })
  expect(sheet.getByRole('button', { name: /Dev Box/ })).toBeTruthy()
  expect(sheet.queryByRole('button', { name: /Studio Mac/ })).toBeNull()
  fireEvent.change(search, { target: { value: 'nothing' } })
  expect(sheet.getByText('No matching devices')).toBeTruthy()
})

test('picking a device swaps the page in place, closes the sheet, and is remembered', async () => {
  renderApp([studio, devBox])
  const sheet = await openSheet()
  expect(window.history.state).toEqual({ deviceSheet: 1 })
  fireEvent.click(sheet.getByRole('button', { name: /Dev Box/ }))
  await waitFor(() => expect(window.location.hash).toBe('#/hosts/dev'))
  expect(window.history.state).toEqual({})
  expect(useDeviceSheet.getState().open).toBe(false)
  expect(localStorage.getItem(DEVICE_KEY)).toBe('dev')
})

test('Connect a Computer is a page of the sheet, and the system Back returns to the list', async () => {
  renderApp([studio])
  const sheet = await openSheet()
  fireEvent.click(sheet.getByRole('button', { name: 'Connect a Computer…' }))
  expect(await screen.findByRole('dialog', { name: 'Connect a Computer' })).toBeTruthy()
  expect(window.history.state).toEqual({ deviceSheet: 2 })
  expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
  act(() => {
    window.history.replaceState({ deviceSheet: 1 }, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: { deviceSheet: 1 } }))
  })
  expect(screen.getByRole('dialog', { name: 'Devices' })).toBeTruthy()
})

test('All devices lists each device’s workspaces; a workspace opens on its own device', async () => {
  rememberDevice(null)
  renderApp([studio, devBox, laptop])
  const row = await screen.findByRole('button', { name: /emoji-rain/ })
  expect(row.textContent).toContain('2')
  expect(await screen.findByText('Could not load this device’s workspaces.')).toBeTruthy()
  expect(within(screen.getByRole('region', { name: 'Old Laptop' })).getByText('Offline')).toBeTruthy()
  expect(requested.some((path) => path.includes('/laptop/'))).toBe(false)
  fireEvent.click(row)
  expect(window.location.hash).toBe('#/hosts/studio/w/p1')
  // Opening a workspace is not picking a device: next time still starts on All devices.
  expect(localStorage.getItem(DEVICE_KEY)).toBe('all')
})
