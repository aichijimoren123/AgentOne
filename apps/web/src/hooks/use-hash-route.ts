import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { currentTerminal } from '@/api/endpoints'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'

/**
 * Hash routes. Desktop keeps one workspace per host (sidebar + the open chat) and ignores a
 * workspace segment. On a phone the stack is one device's workspaces (or All devices), one workspace's
 * sessions, then a chat:
 * - `` (no hash): standalone workspaces, or the hub host list; a phone on a hub goes on to the device last
 *   picked (`landingPath`)
 * - `#/hosts`: hub host list (a phone: All devices)
 * - `#/hosts/<id>`: that host's workspaces on a phone (desktop: the host workspace)
 * - `#/hosts/<id>/w/<projectId>` and `#/w/<projectId>`: that workspace's sessions
 * - `#/hosts/<id>/s/<sessionId>` and `#/s/<sessionId>`: one chat
 * - `#/hosts/<id>/w/<projectId>/s/<sessionId>`: a chat opened from that workspace
 * - `…/s/<sessionId>/pr` and `…/s/<sessionId>/pr/<number>`: that chat's (main or numbered) pull request, a page
 *   pushed over the chat on a phone
 * - `#/hosts/<id>/new` and `#/new`: a new chat
 * - `#/review`: code review
 * - `#/plugins/<tab>`: Agent plugins, MCP servers & skills
 * - `#/settings/<section>`: settings (a dialog over the page on desktop, a sheet on a phone)
 */
export type PluginTab = 'agent' | 'mcps' | 'skills'

export type Route =
  | {
      name: 'chat'
      hostId?: string
      projectId?: string
      sessionId?: string
      compose?: boolean
      pr?: boolean
      prNumber?: number
    }
  | { name: 'hosts' }
  | { name: 'review' }
  | { name: 'plugins'; tab: PluginTab; pluginName?: string }
  | { name: 'settings'; section: string | null }

/** History state set when mobile pushes a page on top of the session list, so Back can pop it. */
export const MOBILE_STACK_STATE = { mobileStack: 'thread' } as const

/** History state set when a phone pushes a chat's pull request page on top of the chat. */
export const MOBILE_PR_STATE = { mobileStack: 'pr' } as const

/** History state set when a phone pushes a host's workspaces page on top of the page showing (a notification). */
export const MOBILE_HOST_STATE = { mobileStack: 'host' } as const

/** History state set when a phone pushes one workspace's sessions on top of the workspaces page. */
export const MOBILE_SESSIONS_STATE = { mobileStack: 'sessions' } as const

/** History state key of the entry the phone's New Chat page takes over a list page (`PhoneNewChat`). */
export const NEW_CHAT_STATE = 'newChat'

/** Whether this history entry is an open New Chat page: a reload, or Back from a page opened over it, restores it. */
export function newChatEntryOpen() {
  return Boolean((history.state as Record<string, unknown> | null)?.[NEW_CHAT_STATE])
}

/** Phones show the settings list and each settings page as pages of their own; wider screens show both at once. */
function phoneViewport() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(max-width: 767px)').matches
    : false
}

/**
 * `fade`: a phone's New Chat page becoming its chat; the composer stays put, so the pages cross-fade, not slide.
 * `none`: the page is swapped in place (another device picked in the sheet over it, the first page on opening).
 */
type NavigateOptions = { replace?: boolean; state?: unknown; transition?: 'fade' | 'none' }

/** Returns the workspace path for the current context (standalone vs inside a hub host). */
export function chatRoutePath(terminalId = currentTerminal()) {
  return terminalId ? `/hosts/${encodeURIComponent(terminalId)}` : ''
}

/** One workspace's sessions, under the host when this browser is on a hub. */
export function workspaceSessionsPath(projectId: string, terminalId = currentTerminal()) {
  const segment = `w/${encodeURIComponent(projectId)}`
  const base = terminalId ? `/hosts/${encodeURIComponent(terminalId)}` : ''
  return base ? `${base}/${segment}` : `/${segment}`
}

/** A single chat. Pass `projectId` when the chat was opened from that workspace's list. */
export function sessionRoutePath(sessionId: string, terminalId = currentTerminal(), projectId?: string | null) {
  const segment = `s/${encodeURIComponent(sessionId)}`
  if (projectId) return `${workspaceSessionsPath(projectId, terminalId)}/${segment}`
  const base = terminalId ? `/hosts/${encodeURIComponent(terminalId)}` : ''
  return base ? `${base}/${segment}` : `/${segment}`
}

/** A chat's pull request page: its main one, or the one numbered. */
export function pullRequestRoutePath(
  sessionId: string,
  terminalId = currentTerminal(),
  projectId?: string | null,
  number?: number,
) {
  return `${sessionRoutePath(sessionId, terminalId, projectId)}/pr${number ? `/${number}` : ''}`
}

/** An empty composer, pushed above the session list on mobile. */
export function newChatRoutePath(terminalId = currentTerminal()) {
  const base = terminalId ? `/hosts/${encodeURIComponent(terminalId)}` : ''
  return base ? `${base}/new` : '/new'
}

export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    routeSetters.add(setHash)
    const onChange = (event: Event) => {
      const next = parseHashRoute(window.location.hash)
      const overlay = settingsOverlayToggle(currentRoute, next)
      const changedPane = paneKey(next) !== paneKey(currentRoute)
      currentRoute = next
      // A slide has started but not yet snapshotted the page it leaves. Each hook listens for itself, so
      // only the first one sees the pane change; the others (and a popstate's trailing hashchange) wait
      // for the transition to render the URL. Rendering now would put the new page in the "before"
      // snapshot, and the slide would show the new page sliding in over itself.
      if (transitionPending && transitionDepth === 0 && !changedPane) return
      const update = () => flushSync(() => setHash(window.location.hash))
      // `navigate` dispatches this event itself, inside the transition it already started. After an iOS
      // edge swipe (or Android's predictive Back) the browser has already animated the page away, so a
      // second slide would play the same move twice.
      // Desktop Settings is a dialog over the page: it fades in and out on its own, so nothing slides.
      if (transitionDepth > 0 || !changedPane || overlay || browserAnimated(event)) {
        update()
        return
      }
      document.documentElement.dataset.nav = 'back'
      runViewTransition(renderRoute)
    }
    // pushState does not emit hashchange; Back/Forward emit popstate, and browsers also emit
    // hashchange when the fragment changes. Either one is enough — the second sees the same pane.
    window.addEventListener('hashchange', onChange)
    window.addEventListener('popstate', onChange)
    return () => {
      routeSetters.delete(setHash)
      window.removeEventListener('hashchange', onChange)
      window.removeEventListener('popstate', onChange)
    }
  }, [])
  return parseHashRoute(hash)
}

let transitionDepth = 0
/** A view transition has started and its update has not run yet. */
let transitionPending = false
let currentRoute: Route = typeof window === 'undefined' ? { name: 'chat' } : parseHashRoute(window.location.hash)
/** Every mounted `useHashRoute`, so a transition's update renders the URL in all of them at once. */
const routeSetters = new Set<(hash: string) => void>()

function renderRoute() {
  flushSync(() => {
    for (const setHash of routeSetters) setHash(window.location.hash)
  })
}

/**
 * The route the app is on or is heading to. During a page slide the URL is written only when the
 * transition runs its update, so this can be ahead of what `useHashRoute` has rendered.
 */
export function targetRoute(): Route {
  return currentRoute
}

/** True when the browser played its own Back/Forward animation for this history change (`hasUAVisualTransition`). */
export function browserAnimated(event: Event) {
  return 'hasUAVisualTransition' in event && event.hasUAVisualTransition === true
}

export function navigate(path: string, options?: NavigateOptions) {
  const next = parseHashRoute(path ? `#${path.replace(/^#/, '')}` : '')
  // Section and plugin-tab changes stay in the same pane; the pill handles those.
  const samePane = paneKey(next) === paneKey(currentRoute)
  const overlay = settingsOverlayToggle(currentRoute, next)
  // Opening the Settings dialog marks its history entry, so closing it can go Back to the page it covers.
  if (overlay && next.name === 'settings' && !options?.replace) {
    options = { ...options, state: { ...(options?.state as object | undefined), [SETTINGS_OVERLAY_STATE]: true } }
  }
  document.documentElement.dataset.nav = options?.transition ?? stackDirection(currentRoute, next)
  currentRoute = next
  // `pushState` plus a synchronous event. Assigning `location.hash` fires `hashchange`
  // on a later task, which would start a second transition and abort the first.
  const apply = () => writeHash(path, options)
  if (samePane || overlay || options?.transition === 'none') {
    apply()
    return
  }
  runViewTransition(() => {
    transitionDepth += 1
    try {
      flushSync(apply)
    } finally {
      transitionDepth -= 1
    }
    // A same-pane navigate while this slide was pending may have written the URL already, so `apply`
    // found nothing to change and sent no event. Render it either way.
    renderRoute()
  })
}

/** History state on the entry that opened the desktop Settings dialog from a page in the app. */
export const SETTINGS_OVERLAY_STATE = 'settingsOverlay'

/** Desktop Settings opening over a page, or closing back to it: a dialog, not a page change. */
export function settingsOverlayToggle(from: Route, to: Route) {
  return !phoneViewport() && (from.name === 'settings') !== (to.name === 'settings')
}

/**
 * Closes the desktop Settings dialog. Opened from a page in the app, it goes Back to that page, so the
 * history has no Settings entry left behind; opened from a link or a reload, it replaces the URL.
 */
export function closeSettings(fallback = chatRoutePath()) {
  const state = history.state as Record<string, unknown> | null
  if (state?.[SETTINGS_OVERLAY_STATE]) {
    history.back()
    return
  }
  navigate(fallback, { replace: true })
}

/**
 * Leaves a mobile page that was pushed on the session list. Browser Back does the same when the
 * visit pushed a history entry; a deep link replaces the URL so Back does not leave the app.
 */
export function backToMobileList() {
  const state = history.state as { mobileStack?: string } | null
  if (state?.mobileStack === 'thread') {
    history.back()
    return
  }
  const route = parseHashRoute(window.location.hash)
  const hostId = route.name === 'chat' ? route.hostId : undefined
  if (route.name === 'chat' && route.projectId) {
    navigate(workspaceSessionsPath(route.projectId, hostId), { replace: true })
    return
  }
  navigate(chatRoutePath(hostId), { replace: true })
}

/**
 * Leaves a chat's pull request page for the chat. Browser Back does the same when the visit pushed a history
 * entry; a deep link replaces the URL.
 */
export function backFromPullRequest() {
  const state = history.state as { mobileStack?: string } | null
  if (state?.mobileStack === 'pr') {
    history.back()
    return
  }
  const route = parseHashRoute(window.location.hash)
  if (route.name !== 'chat' || !route.sessionId) {
    navigate(chatRoutePath(), { replace: true })
    return
  }
  navigate(sessionRoutePath(route.sessionId, route.hostId ?? currentTerminal(), route.projectId), { replace: true })
}

/**
 * Leaves one workspace's sessions for the workspaces page. Browser Back does the same when the
 * visit pushed a history entry; a deep link replaces the URL.
 */
export function backToWorkspaces() {
  const state = history.state as { mobileStack?: string } | null
  if (state?.mobileStack === 'sessions') {
    history.back()
    return
  }
  const route = parseHashRoute(window.location.hash)
  const hostId = route.name === 'chat' ? route.hostId : undefined
  navigate(chatRoutePath(hostId), { replace: true })
}

/**
 * Leaves a host's workspaces page for the host list. Browser Back does the same when the visit
 * pushed a history entry; a deep link replaces the URL so Back does not return to that host.
 */
export function backToHostList() {
  const state = history.state as { mobileStack?: string } | null
  if (state?.mobileStack === 'host') {
    history.back()
    return
  }
  navigate('', { replace: true })
}

/** List → chat is forward; chat → list, and returning from settings or review, is back. */
export function stackDirection(from: Route, to: Route): 'back' | 'forward' {
  return depth(to) < depth(from) ? 'back' : 'forward'
}

export function paneKey(route: Route) {
  if (route.name === 'settings') return phoneViewport() && route.section ? 'settings:page' : 'settings'
  if (route.name !== 'chat') return route.name
  const thread = route.sessionId
    ? `s:${route.sessionId}${route.pr ? `:pr${route.prNumber ? `:${route.prNumber}` : ''}` : ''}`
    : route.compose
      ? 'new'
      : route.projectId
        ? `w:${route.projectId}`
        : 'list'
  return `chat:${route.hostId ?? ''}:${thread}`
}

function depth(route: Route) {
  if (route.name === 'hosts') return 0
  if (route.name === 'chat') {
    if (route.sessionId && route.pr) return 4
    if (route.sessionId || route.compose) return 3
    if (route.projectId) return 2
    return 1
  }
  // A settings page sits one step deeper than the settings list, so leaving it slides back.
  if (route.name === 'settings') return route.section ? 4 : 3
  return 3
}

function writeHash(path: string, options?: NavigateOptions) {
  const nextHash = path ? `#${path.replace(/^#\/?/, '')}` : ''
  const same = (window.location.hash || '') === nextHash
  if (same && !options?.replace) return
  const url = window.location.pathname + window.location.search + nextHash
  if (options?.replace) history.replaceState(options.state ?? history.state, '', url)
  else history.pushState(options?.state ?? null, '', url)
  if (!same) window.dispatchEvent(new HashChangeEvent('hashchange'))
}

function runViewTransition(update: () => void) {
  const start = (
    document as Document & { startViewTransition?: (callback: () => void) => unknown }
  ).startViewTransition?.bind(document)
  if (!start) {
    update()
    return
  }
  if (prefersReducedMotion()) document.documentElement.dataset.nav = 'reduced'
  transitionPending = true
  start(() => {
    transitionPending = false
    update()
  })
}

export function parseHashRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  if (parts[0] === 'hosts') {
    if (!parts[1]) return { name: 'hosts' }
    return parseThread({ hostId: decodeURIComponent(parts[1]) }, parts.slice(2))
  }
  if (parts[0] === 'review') return { name: 'review' }
  if (parts[0] === 'settings') {
    // A section can carry a subpath (`apps/mcp:notion`) so a link opens one of its pages.
    const section = parts.slice(1).map(decodeURIComponent).join('/') || null
    return { name: 'settings', section }
  }
  if (parts[0] === 'plugins') {
    const tab: PluginTab = parts[1] === 'mcps' ? 'mcps' : parts[1] === 'skills' ? 'skills' : 'agent'
    const pluginName = tab === 'agent' && parts[2] ? decodeURIComponent(parts[2]) : undefined
    return pluginName ? { name: 'plugins', tab, pluginName } : { name: 'plugins', tab }
  }
  if (parts[0] === 's' || parts[0] === 'new' || parts[0] === 'w') return parseThread({}, parts)
  return { name: 'chat' }
}

function parseThread(base: { hostId?: string; projectId?: string }, rest: string[]): Route {
  if (rest[0] === 'w' && rest[1]) return parseThread({ ...base, projectId: decodeURIComponent(rest[1]) }, rest.slice(2))
  if (rest[0] === 's' && rest[1]) {
    const sessionId = decodeURIComponent(rest[1])
    if (rest[2] !== 'pr') return { name: 'chat', ...base, sessionId }
    const number = Number(rest[3])
    return Number.isInteger(number) && number > 0
      ? { name: 'chat', ...base, sessionId, pr: true, prNumber: number }
      : { name: 'chat', ...base, sessionId, pr: true }
  }
  if (rest[0] === 'new') return { name: 'chat', ...base, compose: true }
  return { name: 'chat', ...base }
}
