import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { currentTerminal } from '@/api/endpoints'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'

/**
 * Hash routes. Desktop keeps one workspace per host (sidebar + the open chat). Mobile treats the
 * host URL as the session list and pushes a chat on top of it:
 * - `` (no hash): standalone workspace, or the hub host list
 * - `#/hosts`: hub host list
 * - `#/hosts/<id>`: that host's workspace (mobile: its session list)
 * - `#/hosts/<id>/s/<sessionId>` and `#/s/<sessionId>`: one chat
 * - `#/hosts/<id>/new` and `#/new`: a new chat
 * - `#/review`: code review
 * - `#/plugins/<tab>`: MCP servers & skills
 * - `#/settings/<section>`: settings
 */
export type PluginTab = 'mcps' | 'skills'

export type Route =
  | { name: 'chat'; hostId?: string; sessionId?: string; compose?: boolean }
  | { name: 'hosts' }
  | { name: 'review' }
  | { name: 'plugins'; tab: PluginTab }
  | { name: 'settings'; section: string | null }

/** History state set when mobile pushes a page on top of the session list, so Back can pop it. */
export const MOBILE_STACK_STATE = { mobileStack: 'thread' } as const

/** History state set when a phone pushes a host's session list on top of Remote Control. */
export const MOBILE_HOST_STATE = { mobileStack: 'host' } as const

type NavigateOptions = { replace?: boolean; state?: unknown }

/** Returns the workspace path for the current context (standalone vs inside a hub host). */
export function chatRoutePath(terminalId = currentTerminal()) {
  return terminalId ? `/hosts/${encodeURIComponent(terminalId)}` : ''
}

/** A single chat. Omit `terminalId` only on a standalone desk. */
export function sessionRoutePath(sessionId: string, terminalId = currentTerminal()) {
  const segment = `s/${encodeURIComponent(sessionId)}`
  const base = terminalId ? `/hosts/${encodeURIComponent(terminalId)}` : ''
  return base ? `${base}/${segment}` : `/${segment}`
}

/** An empty composer, pushed above the session list on mobile. */
export function newChatRoutePath(terminalId = currentTerminal()) {
  const base = terminalId ? `/hosts/${encodeURIComponent(terminalId)}` : ''
  return base ? `${base}/new` : '/new'
}

export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const onChange = () => {
      const next = parseHashRoute(window.location.hash)
      const changedPane = paneKey(next) !== paneKey(currentRoute)
      currentRoute = next
      const update = () => flushSync(() => setHash(window.location.hash))
      // `navigate` dispatches this event itself, inside the transition it already started.
      if (transitionDepth > 0 || !changedPane) {
        update()
        return
      }
      document.documentElement.dataset.nav = 'back'
      runViewTransition(update)
    }
    // pushState does not emit hashchange; Back/Forward emit popstate, and browsers also emit
    // hashchange when the fragment changes. Either one is enough — the second sees the same pane.
    window.addEventListener('hashchange', onChange)
    window.addEventListener('popstate', onChange)
    return () => {
      window.removeEventListener('hashchange', onChange)
      window.removeEventListener('popstate', onChange)
    }
  }, [])
  return parseHashRoute(hash)
}

let transitionDepth = 0
let currentRoute: Route = typeof window === 'undefined' ? { name: 'chat' } : parseHashRoute(window.location.hash)

export function navigate(path: string, options?: NavigateOptions) {
  const next = parseHashRoute(path ? `#${path.replace(/^#/, '')}` : '')
  // Section and plugin-tab changes stay in the same pane; the pill handles those.
  const samePane = paneKey(next) === paneKey(currentRoute)
  document.documentElement.dataset.nav = stackDirection(currentRoute, next)
  currentRoute = next
  // `pushState` plus a synchronous event. Assigning `location.hash` fires `hashchange`
  // on a later task, which would start a second transition and abort the first.
  const apply = () => writeHash(path, options)
  if (samePane) {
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
  })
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
  navigate(chatRoutePath(), { replace: true })
}

/**
 * Leaves a host's session list for Remote Control. Browser Back does the same when the visit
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
  if (route.name !== 'chat') return route.name
  const thread = route.sessionId ? `s:${route.sessionId}` : route.compose ? 'new' : 'list'
  return `chat:${route.hostId ?? ''}:${thread}`
}

function depth(route: Route) {
  if (route.name === 'hosts') return 0
  if (route.name === 'chat') return route.sessionId || route.compose ? 2 : 1
  return 2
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
  start(update)
}

export function parseHashRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  if (parts[0] === 'hosts') {
    if (!parts[1]) return { name: 'hosts' }
    return parseThread({ hostId: decodeURIComponent(parts[1]) }, parts.slice(2))
  }
  if (parts[0] === 'review') return { name: 'review' }
  if (parts[0] === 'settings') return { name: 'settings', section: parts[1] ?? null }
  if (parts[0] === 'plugins') return { name: 'plugins', tab: parts[1] === 'skills' ? 'skills' : 'mcps' }
  if (parts[0] === 's' || parts[0] === 'new') return parseThread({}, parts)
  return { name: 'chat' }
}

function parseThread(base: { hostId?: string }, rest: string[]): Route {
  if (rest[0] === 's' && rest[1]) return { name: 'chat', ...base, sessionId: decodeURIComponent(rest[1]) }
  if (rest[0] === 'new') return { name: 'chat', ...base, compose: true }
  return { name: 'chat', ...base }
}
