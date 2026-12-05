import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'

/**
 * The app has four places: chats (no hash), code review (`#/review`), plugins (`#/plugins/<tab>`),
 * and settings (`#/settings/<section>`). A hash keeps the back button and reloads working without a
 * router or server-side routes.
 */
export type PluginTab = 'mcps' | 'skills'

export type Route =
  | { name: 'chat' }
  | { name: 'review' }
  | { name: 'plugins'; tab: PluginTab }
  | { name: 'settings'; section: string | null }

export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const onChange = () => {
      const next = parse(window.location.hash)
      const changedPane = next.name !== currentRoute.name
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
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return parse(hash)
}

let transitionDepth = 0
let currentRoute: Route = typeof window === 'undefined' ? { name: 'chat' } : parse(window.location.hash)

export function navigate(path: string) {
  const next = parse(path ? `#${path.replace(/^#/, '')}` : '')
  // Section and plugin-tab changes stay in the same pane; the pill handles those.
  const samePane = next.name === currentRoute.name
  currentRoute = next
  document.documentElement.dataset.nav = next.name === 'chat' ? 'back' : 'forward'
  // `pushState` plus a synchronous event. Assigning `location.hash` fires `hashchange`
  // on a later task, which would start a second transition and abort the first.
  const apply = () => writeHash(path)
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

function writeHash(path: string) {
  const nextHash = path ? `#${path.replace(/^#\/?/, '')}` : ''
  if ((window.location.hash || '') === nextHash) return
  history.pushState(null, '', window.location.pathname + window.location.search + nextHash)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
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

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  if (parts[0] === 'review') return { name: 'review' }
  if (parts[0] === 'settings') return { name: 'settings', section: parts[1] ?? null }
  if (parts[0] === 'plugins') return { name: 'plugins', tab: parts[1] === 'skills' ? 'skills' : 'mcps' }
  return { name: 'chat' }
}
