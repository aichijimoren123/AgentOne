import { afterEach, expect, mock, test } from 'bun:test'
import { act, renderHook } from '@testing-library/react'
import { createElement, useState, type ReactNode } from 'react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { composeSessionAction, useSessionRoute } from './use-session-route'
import {
  backFromPullRequest,
  backToHostList,
  browserAnimated,
  closeSettings,
  MOBILE_STACK_STATE,
  navigate,
  newChatRoutePath,
  paneKey,
  parseHashRoute,
  pullRequestRoutePath,
  sessionRoutePath,
  SETTINGS_OVERLAY_STATE,
  settingsOverlayToggle,
  stackDirection,
  useHashRoute,
  workspaceSessionsPath,
} from './use-hash-route'

test('hash routes keep the workspace and add a mobile thread on top', () => {
  expect(parseHashRoute('')).toEqual({ name: 'chat' })
  expect(parseHashRoute('#/hosts')).toEqual({ name: 'hosts' })
  expect(parseHashRoute('#/hosts/abc')).toEqual({ name: 'chat', hostId: 'abc' })
  expect(parseHashRoute('#/hosts/abc/s/sess%2F1')).toEqual({ name: 'chat', hostId: 'abc', sessionId: 'sess/1' })
  expect(parseHashRoute('#/hosts/abc/new')).toEqual({ name: 'chat', hostId: 'abc', compose: true })
  expect(parseHashRoute('#/hosts/abc/w/proj%201')).toEqual({ name: 'chat', hostId: 'abc', projectId: 'proj 1' })
  expect(parseHashRoute('#/hosts/abc/w/proj/s/sess')).toEqual({
    name: 'chat',
    hostId: 'abc',
    projectId: 'proj',
    sessionId: 'sess',
  })
  expect(parseHashRoute(`#${workspaceSessionsPath('proj', 'host')}`)).toEqual({
    name: 'chat',
    hostId: 'host',
    projectId: 'proj',
  })
  expect(parseHashRoute('#/s/sess')).toEqual({ name: 'chat', sessionId: 'sess' })
  expect(parseHashRoute('#/new')).toEqual({ name: 'chat', compose: true })
  expect(parseHashRoute('#/review')).toEqual({ name: 'review' })
  expect(parseHashRoute('#/settings/models')).toEqual({ name: 'settings', section: 'models' })
  expect(parseHashRoute('#/settings/apps/mcp%3Anotion')).toEqual({ name: 'settings', section: 'apps/mcp:notion' })
  expect(parseHashRoute('#/plugins/skills')).toEqual({ name: 'plugins', tab: 'skills' })
})

test('thread paths round-trip through the parser', () => {
  expect(parseHashRoute(`#${sessionRoutePath('sess 1', 'host 1')}`)).toEqual({
    name: 'chat',
    hostId: 'host 1',
    sessionId: 'sess 1',
  })
  expect(parseHashRoute(`#${newChatRoutePath('host')}`)).toEqual({ name: 'chat', hostId: 'host', compose: true })
  expect(parseHashRoute(`#${sessionRoutePath('sess', null)}`)).toEqual({ name: 'chat', sessionId: 'sess' })
  expect(newChatRoutePath(null)).toBe('/new')
})

test('list to chat is a forward pane change and chat to list is back', () => {
  const list = { name: 'chat' as const, hostId: 'h' }
  const thread = { name: 'chat' as const, hostId: 'h', sessionId: 's' }
  expect(paneKey(list)).toBe('chat:h:list')
  expect(paneKey({ name: 'chat', hostId: 'h', projectId: 'p' })).toBe('chat:h:w:p')
  expect(paneKey(thread)).toBe('chat:h:s:s')
  expect(paneKey(list)).not.toBe(paneKey(thread))
  const sessions = { name: 'chat' as const, hostId: 'h', projectId: 'p' }
  expect(stackDirection(list, sessions)).toBe('forward')
  expect(stackDirection(sessions, thread)).toBe('forward')
  expect(stackDirection(thread, sessions)).toBe('back')
  expect(stackDirection(sessions, list)).toBe('back')
  expect(stackDirection(list, thread)).toBe('forward')
  expect(stackDirection(thread, list)).toBe('back')
  expect(stackDirection({ name: 'settings', section: null }, list)).toBe('back')
  expect(stackDirection(list, { name: 'review' })).toBe('forward')
})

test('backToHostList pops a phone host push and replaces a deep link', () => {
  window.history.pushState(null, '', '/#/hosts')
  window.history.pushState({ mobileStack: 'host' }, '', '/#/hosts/abc')
  backToHostList()
  expect(window.location.hash).toBe('#/hosts')

  window.history.replaceState(null, '', '/#/hosts/abc')
  backToHostList()
  expect(window.location.hash).toBe('')
  window.history.pushState(null, '', '/')
})

test("a chat's pull request is a page one step past the chat", () => {
  expect(parseHashRoute('#/hosts/abc/w/proj/s/sess/pr')).toEqual({
    name: 'chat',
    hostId: 'abc',
    projectId: 'proj',
    sessionId: 'sess',
    pr: true,
  })
  expect(parseHashRoute(`#${pullRequestRoutePath('sess 1', 'host')}`)).toEqual({
    name: 'chat',
    hostId: 'host',
    sessionId: 'sess 1',
    pr: true,
  })
  expect(pullRequestRoutePath('sess', null, 'proj')).toBe('/w/proj/s/sess/pr')
  const thread = { name: 'chat' as const, hostId: 'h', sessionId: 's' }
  const pr = { ...thread, pr: true }
  expect(paneKey(pr)).toBe('chat:h:s:s:pr')
  expect(stackDirection(thread, pr)).toBe('forward')
  expect(stackDirection(pr, thread)).toBe('back')
})

test('a numbered pull request page is its own pane, one step past the chat', () => {
  expect(parseHashRoute('#/hosts/abc/w/proj/s/sess/pr/64')).toEqual({
    name: 'chat',
    hostId: 'abc',
    projectId: 'proj',
    sessionId: 'sess',
    pr: true,
    prNumber: 64,
  })
  expect(pullRequestRoutePath('sess', null, 'proj', 64)).toBe('/w/proj/s/sess/pr/64')
  expect(parseHashRoute('#/s/sess/pr/nope')).toEqual({ name: 'chat', sessionId: 'sess', pr: true })
  const thread = { name: 'chat' as const, hostId: 'h', sessionId: 's' }
  expect(paneKey({ ...thread, pr: true, prNumber: 64 })).toBe('chat:h:s:s:pr:64')
  expect(paneKey({ ...thread, pr: true, prNumber: 64 })).not.toBe(paneKey({ ...thread, pr: true, prNumber: 57 }))
  expect(stackDirection(thread, { ...thread, pr: true, prNumber: 64 })).toBe('forward')
})

test('backFromPullRequest replaces a deep link with its chat', () => {
  window.history.replaceState(null, '', '/#/hosts/abc/w/proj/s/sess/pr')
  backFromPullRequest()
  expect(window.location.hash).toBe('#/hosts/abc/w/proj/s/sess')
  window.history.pushState(null, '', '/')
})

test('composing replaces the URL only after a session is created from an empty chat', () => {
  expect(composeSessionAction(null, null, true)).toBe('none')
  expect(composeSessionAction(null, 'created', true)).toBe('replace')
  expect(composeSessionAction('open', 'open', true)).toBe('clear')
  expect(composeSessionAction('open', 'other', true)).toBe('none')
  expect(composeSessionAction(null, 'created', false)).toBe('none')
})

afterEach(() => {
  delete (document as { startViewTransition?: unknown }).startViewTransition
  window.history.replaceState(null, '', '/')
})

/** A popstate as the browser sends it, with or without its own Back animation. */
function popstate(hasUAVisualTransition: boolean) {
  const event = new PopStateEvent('popstate', { state: null })
  Object.defineProperty(event, 'hasUAVisualTransition', { value: hasUAVisualTransition })
  return event
}

test('browserAnimated reads hasUAVisualTransition, and is false where browsers do not send it', () => {
  expect(browserAnimated(popstate(true))).toBe(true)
  expect(browserAnimated(popstate(false))).toBe(false)
  expect(browserAnimated(new PopStateEvent('popstate'))).toBe(false)
  expect(browserAnimated(new HashChangeEvent('hashchange'))).toBe(false)
})

test('a Back the browser already animated (iOS edge swipe) changes the page without a second slide', () => {
  const start = mock((update: () => void) => update())
  ;(document as { startViewTransition?: unknown }).startViewTransition = start
  window.history.replaceState(null, '', '/')
  const { result } = renderHook(() => useHashRoute())

  // Forward into a chat with no browser animation: our slide plays.
  act(() => {
    window.history.replaceState(null, '', '/#/s/s1')
    window.dispatchEvent(popstate(false))
  })
  expect(result.current).toEqual({ name: 'chat', sessionId: 's1' })
  expect(start).toHaveBeenCalledTimes(1)

  // Back to the list after an edge swipe the browser animated: the page changes, no second slide.
  act(() => {
    window.history.replaceState(null, '', '/')
    window.dispatchEvent(popstate(true))
  })
  expect(result.current).toEqual({ name: 'chat' })
  expect(start).toHaveBeenCalledTimes(1)
})

/** startViewTransition as browsers run it: the update waits until the old page has been captured. */
function deferredViewTransition() {
  const pending: (() => void)[] = []
  const start = mock((update: () => void) => {
    pending.push(update)
  })
  ;(document as { startViewTransition?: unknown }).startViewTransition = start
  return {
    start,
    /** Captures the old page (returns which route was on screen), then runs the update. */
    capture(read: () => unknown) {
      const update = pending.shift()
      const old = read()
      act(() => update?.())
      return old
    },
  }
}

test('a Back renders the list only when the slide has captured the chat, in every route hook', () => {
  window.history.replaceState(null, '', '/#/w/p1')
  window.history.pushState(null, '', '/#/w/p1/s/s1')
  const first = renderHook(() => useHashRoute())
  const second = renderHook(() => useHashRoute())
  // Bring the module's current route to the chat, without a slide.
  act(() => {
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(first.result.current).toEqual({ name: 'chat', projectId: 'p1', sessionId: 's1' })
  const vt = deferredViewTransition()

  // A browser Back: popstate, then the hashchange the browser queues after it.
  act(() => {
    window.history.replaceState(null, '', '/#/w/p1')
    window.dispatchEvent(popstate(false))
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(vt.start).toHaveBeenCalledTimes(1)
  const old = vt.capture(() => [first.result.current, second.result.current])
  expect(old).toEqual([
    { name: 'chat', projectId: 'p1', sessionId: 's1' },
    { name: 'chat', projectId: 'p1', sessionId: 's1' },
  ])
  expect(first.result.current).toEqual({ name: 'chat', projectId: 'p1' })
  expect(second.result.current).toEqual({ name: 'chat', projectId: 'p1' })
  first.unmount()
  second.unmount()
})

test('tapping a second chat after Back slides once, from the list to that chat', () => {
  const phone = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: query === '(max-width: 767px)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  window.history.replaceState(null, '', '/#/w/p1')

  let open: (id: string) => void = () => {}
  function Chat({ children }: { children: ReactNode }) {
    const [activeSessionId, setActive] = useState<string | null>(null)
    open = setActive
    const value = { activeSessionId, openSession: setActive, startNewChat: () => setActive(null) }
    return createElement(ChatContext.Provider, { value: value as unknown as ChatContextValue }, children)
  }
  const { result, unmount } = renderHook(
    () => {
      useSessionRoute()
      return useHashRoute()
    },
    { wrapper: Chat },
  )
  act(() => {
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  const vt = deferredViewTransition()
  const list = { name: 'chat', projectId: 'p1' }
  /** A row tap: MobileSessionList opens the session and navigates in one handler. */
  function tap(id: string) {
    act(() => {
      open(id)
      navigate(sessionRoutePath(id, null, 'p1'), { state: MOBILE_STACK_STATE })
    })
  }

  tap('s1')
  expect(vt.start).toHaveBeenCalledTimes(1)
  expect(vt.capture(() => result.current)).toEqual(list)
  expect(result.current).toEqual({ ...list, sessionId: 's1' })

  act(() => {
    window.history.back()
    window.dispatchEvent(popstate(false))
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(vt.start).toHaveBeenCalledTimes(2)
  expect(vt.capture(() => result.current)).toEqual({ ...list, sessionId: 's1' })
  expect(result.current).toEqual(list)

  // The chat opened before stays active on the list, so this tap changes it from s1 to s2.
  tap('s2')
  expect(vt.start).toHaveBeenCalledTimes(3)
  expect(vt.capture(() => result.current)).toEqual(list)
  expect(result.current).toEqual({ ...list, sessionId: 's2' })
  expect(window.location.hash).toBe('#/w/p1/s/s2')
  expect(window.history.state).toEqual(MOBILE_STACK_STATE)
  unmount()
  window.matchMedia = phone
})

test('a chat sent from the New Chat page takes that page’s history entry and cross-fades', () => {
  const phone = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: query === '(max-width: 767px)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  window.history.replaceState({ mobileStack: 'sessions', newChat: 1 }, '', '/#/w/p1')
  const entries = window.history.length

  let create: (id: string) => void = () => {}
  function Chat({ children }: { children: ReactNode }) {
    const [activeSessionId, setActive] = useState<string | null>(null)
    create = setActive
    const value = { activeSessionId, openSession: setActive, startNewChat: () => setActive(null) }
    return createElement(ChatContext.Provider, { value: value as unknown as ChatContextValue }, children)
  }
  const { unmount } = renderHook(() => useSessionRoute(), { wrapper: Chat })
  act(() => {
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  act(() => create('s1'))

  expect(window.location.hash).toBe('#/w/p1/s/s1')
  expect(window.history.length).toBe(entries)
  expect(window.history.state).toEqual(MOBILE_STACK_STATE)
  expect(document.documentElement.dataset.nav).toBe('fade')
  unmount()
  window.matchMedia = phone
})

test('a chat created on #/new stays open while its URL waits for the transition', () => {
  window.history.replaceState(null, '', '/#/new')
  const cleared = mock(() => {})
  let create: (id: string) => void = () => {}
  function Chat({ children }: { children: ReactNode }) {
    const [activeSessionId, setActive] = useState<string | null>(null)
    create = setActive
    const value = { activeSessionId, openSession: setActive, startNewChat: cleared }
    return createElement(ChatContext.Provider, { value: value as unknown as ChatContextValue }, children)
  }
  const { rerender, unmount } = renderHook(() => useSessionRoute(), { wrapper: Chat })
  act(() => {
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  const vt = deferredViewTransition()
  act(() => create('s1'))
  // The first message arrives: another render before the browser has its snapshot.
  rerender()
  expect(window.location.hash).toBe('#/new')
  vt.capture(() => null)
  expect(window.location.hash).toBe('#/s/s1')
  expect(cleared).not.toHaveBeenCalled()
  unmount()
})

test('desktop Settings opens over the page without a slide, and closing goes Back to it', () => {
  const start = mock((update: () => void) => update())
  ;(document as { startViewTransition?: unknown }).startViewTransition = start
  window.history.replaceState(null, '', '/#/s/s1')
  const { result } = renderHook(() => useHashRoute())

  act(() => navigate('/settings/appearance'))
  expect(result.current).toEqual({ name: 'settings', section: 'appearance' })
  expect(start).not.toHaveBeenCalled()
  expect((history.state as Record<string, unknown>)[SETTINGS_OVERLAY_STATE]).toBe(true)

  // Changing section replaces the entry and keeps the mark, so one Back still closes the dialog.
  act(() => navigate('/settings/models', { replace: true }))
  expect((history.state as Record<string, unknown>)[SETTINGS_OVERLAY_STATE]).toBe(true)

  closeSettings()
  expect(window.location.hash).toBe('#/s/s1')
  expect(start).not.toHaveBeenCalled()
})

test('closing desktop Settings opened from a link replaces the URL with the workspace', () => {
  window.history.replaceState(null, '', '/#/settings/models')
  closeSettings('/new')
  expect(window.location.hash).toBe('#/new')
})

test('Settings is an overlay on desktop only, when one side of the change is Settings', () => {
  const settings = { name: 'settings', section: null } as const
  expect(settingsOverlayToggle({ name: 'chat' }, settings)).toBe(true)
  expect(settingsOverlayToggle(settings, { name: 'review' })).toBe(true)
  expect(settingsOverlayToggle(settings, { name: 'settings', section: 'models' })).toBe(false)
  expect(settingsOverlayToggle({ name: 'chat' }, { name: 'review' })).toBe(false)
})
