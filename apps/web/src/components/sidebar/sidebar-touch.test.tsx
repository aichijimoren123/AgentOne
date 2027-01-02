import { readFileSync } from 'node:fs'
import { afterEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TOUCH_UI_QUERY } from '@/hooks/use-touch-ui'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { useSidebarPrefs } from '@/state/sidebar-prefs'
import type { Project, Session } from '@/types'
import { SessionItem } from './SessionItem'
import { SessionList } from './SessionList'
import { SessionListHeader } from './SessionListHeader'
import { SidebarHeader } from './SidebarHeader'
import { SidebarNavItem } from './SidebarNavItem'

const originalMatchMedia = window.matchMedia

afterEach(() => {
  cleanup()
  window.matchMedia = originalMatchMedia
  useSidebarPrefs.setState({ grouping: 'date', collapsedProjects: new Set() })
})

const session: Session = {
  id: 's1',
  projectId: 'p1',
  projectName: 'App',
  projectSlug: 'app',
  workspacePath: '/work/app',
  title: 'Rename me',
  status: 'settled',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
  wakeEnabled: true,
  approvalMode: 'ask',
  lastWakeAt: null,
  runKind: null,
}

const project: Project = {
  id: 'p1',
  name: 'App',
  slug: 'app',
  workspacePath: '/work/app',
  createdAt: 1,
  branch: 'main',
}

function installMedia(touch: boolean) {
  window.matchMedia = (query: string) =>
    ({
      matches: touch && query === TOUCH_UI_QUERY,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

function tokens(className: string | null | undefined) {
  return new Set((className ?? '').split(/\s+/).filter(Boolean))
}

test('read-only history exposes hide and restore, never rename or delete', async () => {
  installMedia(false)
  const hide = mock(() => {}),
    restore = mock(() => {})
  const native = { loading: false, error: false, hidden: 1, hide, restore, refresh: () => {} }
  const external: Session = { ...session, id: 'native_one', runtime: 'codex', external: true }
  render(
    <ChatContext.Provider value={{ unreadIds: new Set<string>(), native } as ChatContextValue}>
      <SessionListHeader native={native} />
      <SessionItem session={external} now={session.updatedAt} active={false} onSelect={() => {}} />
    </ChatContext.Provider>,
  )
  fireEvent.click(screen.getByLabelText('Actions for Rename me'))
  const action = await screen.findByRole('menuitem', { name: 'Hide from AgentOne' })
  expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull()
  expect(screen.queryByRole('menuitem', { name: 'Delete chat' })).toBeNull()
  fireEvent.click(action)
  expect(hide).toHaveBeenCalledWith(external.id)
  fireEvent.click(screen.getByLabelText('View options'))
  fireEvent.click(await screen.findByRole('menuitem', { name: /Restore hidden chats/ }))
  expect(restore).toHaveBeenCalledTimes(1)
})

function renderSession(touch: boolean) {
  installMedia(touch)
  const onSelect = mock(() => {})
  const view = render(
    <ChatContext.Provider
      value={
        {
          unreadIds: new Set<string>(),
          renameSession: async () => {},
          deleteSession: async () => {},
          setSessionWake: async () => {},
        } as ChatContextValue
      }
    >
      <SessionItem session={session} now={session.updatedAt + 60_000} active={false} onSelect={onSelect} />
    </ChatContext.Provider>,
  )
  return { ...view, onSelect }
}

function rowTokens(container: HTMLElement) {
  return tokens(container.querySelector('[data-session-row]')?.className)
}

test('session rows press on tap and only hover when a fine pointer can', () => {
  const { container } = renderSession(false)
  const classes = rowTokens(container)
  expect(classes.has('active:bg-foreground/12')).toBe(true)
  expect(classes.has('data-[popup-open]:bg-foreground/12')).toBe(true)
  expect(classes.has('hoverable:hover:bg-surface-hover')).toBe(true)
  expect(classes.has('touch:h-11')).toBe(true)
  expect(classes.has('h-8')).toBe(true)
  expect(classes.has('hover:bg-surface-hover')).toBe(false)
})

test('a fine pointer keeps the session overflow menu', () => {
  renderSession(false)
  expect(screen.getByRole('button', { name: 'Actions for Rename me' }).hasAttribute('data-session-overflow')).toBe(true)
  expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull()
})

test('touch hides the overflow menu and a long-press opens the same actions without selecting', async () => {
  const { container, onSelect } = renderSession(true)
  expect(screen.queryByRole('button', { name: 'Actions for Rename me' })).toBeNull()
  expect(container.querySelector('[data-session-overflow]')).toBeNull()

  const row = container.querySelector('[data-session-row]')
  if (!row) throw new Error('missing session row')
  dispatchTouch(row, 'touchstart', 8, 12)
  await actWait(560)
  expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: /background updates/ })).toBeNull()
  expect(screen.getByRole('menuitem', { name: 'Delete chat' })).toBeTruthy()

  const select = row.querySelector('button')
  if (!select) throw new Error('missing session button')
  fireEvent.click(select)
  expect(onSelect).not.toHaveBeenCalled()
})

test('a touch that moves, or lifts early, does not open actions and still selects', async () => {
  const { container, onSelect } = renderSession(true)
  const row = container.querySelector('[data-session-row]')
  if (!row) throw new Error('missing session row')

  dispatchTouch(row, 'touchstart', 8, 12)
  dispatchTouch(row, 'touchmove', 40, 12)
  await actWait(560)
  expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull()

  dispatchTouch(row, 'touchstart', 8, 12)
  dispatchTouch(row, 'touchend', 8, 12)
  await actWait(560)
  expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Rename me' }))
  expect(onSelect).toHaveBeenCalledTimes(1)
})

test('a context menu on a touch row opens actions and rename', () => {
  const { container } = renderSession(true)
  const row = container.querySelector('[data-session-row]')
  if (!row) throw new Error('missing session row')
  fireEvent.contextMenu(row, { clientX: 20, clientY: 24 })
  fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
  expect(screen.getByRole('textbox', { name: 'Session title' })).toBeTruthy()
})

test('sidebar list rows and header controls use the touch press and target classes', () => {
  installMedia(false)
  useSidebarPrefs.setState({ grouping: 'project', collapsedProjects: new Set() })
  const sessions = Array.from({ length: 6 }, (_, index) => ({
    ...session,
    id: `s${index}`,
    title: `Chat ${index}`,
    updatedAt: session.updatedAt - index,
  }))
  const { container } = render(
    <ChatContext.Provider
      value={
        {
          sessions,
          sessionsLoaded: true,
          projects: [project],
          activeSessionId: null,
          unreadIds: new Set<string>(),
          renameSession: async () => {},
          deleteSession: async () => {},
          setSessionWake: async () => {},
        } as ChatContextValue
      }
    >
      <SessionList query="" onSelect={() => {}} onNewChat={() => {}} />
    </ChatContext.Provider>,
  )

  const rows = [...container.querySelectorAll('[data-sidebar-row]')]
  expect(rows.length).toBeGreaterThan(1)
  for (const row of rows) {
    const classes = tokens(row.className)
    expect(classes.has('active:bg-foreground/12')).toBe(true)
    expect(classes.has('hover:bg-surface-hover')).toBe(false)
  }
  const pen = screen.getByRole('button', { name: 'New chat in App' })
  const penClasses = tokens(pen.className)
  expect(penClasses.has('touch:size-11')).toBe(true)
  expect(penClasses.has('touch:opacity-100')).toBe(true)
  expect(penClasses.has('hover:bg-surface-active')).toBe(false)
  expect(screen.getByRole('button', { name: /Show \d+ more/ })).toBeTruthy()
})

test('nav rows press without a sticky hover, and header icons request a 44px touch target', () => {
  const { container } = render(
    <TooltipProvider>
      <>
        <SidebarNavItem icon={<span />} label="Code review" onClick={() => {}} />
        <SidebarHeader searchOpen={false} onCollapse={() => {}} onToggleSearch={() => {}} />
      </>
    </TooltipProvider>,
  )
  const nav = tokens(container.querySelector('[data-sidebar-row]')?.className)
  expect(nav.has('touch:h-11')).toBe(true)
  expect(nav.has('active:bg-foreground/12')).toBe(true)
  expect(nav.has('hover:bg-surface-hover')).toBe(false)
  const icons = container.querySelectorAll('[data-touch-icon]')
  expect(icons.length).toBe(2)
  for (const icon of icons) expect(tokens(icon.className).has('touch:size-11')).toBe(true)
})

test('view options on touch lists grouping in the menu instead of a flyout', async () => {
  installMedia(true)
  render(<SessionListHeader />)
  const trigger = screen.getByRole('button', { name: 'View options' })
  expect(trigger.hasAttribute('data-touch-icon')).toBe(true)
  expect(tokens(trigger.className).has('touch:size-11')).toBe(true)
  expect(tokens(trigger.className).has('active:bg-surface-active')).toBe(true)
  fireEvent.click(trigger)
  await actWait(0)
  expect(screen.getByRole('menuitemradio', { name: 'Date' })).toBeTruthy()
  expect(screen.getByRole('menuitemradio', { name: 'Project' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: /Grouping/ })).toBeNull()
})

test('the touch query matches the stylesheet variant', () => {
  const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8')
  expect(TOUCH_UI_QUERY).toBe('(max-width: 767px), (pointer: coarse)')
  expect(css).toContain('@media (max-width: 767px), (pointer: coarse)')
  expect(css).toContain('[data-touch-icon]:active')
  expect(css).toContain('[data-touch-icon]:hover:not(:active)')
})

function actWait(ms: number) {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

function dispatchTouch(target: Element, type: 'touchstart' | 'touchmove' | 'touchend', x: number, y: number) {
  const touch = new Touch({
    identifier: 1,
    target,
    clientX: x,
    clientY: y,
    pageX: x,
    pageY: y,
    screenX: x,
    screenY: y,
    radiusX: 1,
    radiusY: 1,
    rotationAngle: 0,
    force: 1,
  })
  target.dispatchEvent(
    new TouchEvent(type, {
      bubbles: true,
      cancelable: true,
      touches: type === 'touchend' ? [] : [touch],
      changedTouches: [touch],
    }),
  )
}
