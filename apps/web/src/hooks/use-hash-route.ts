import { useEffect, useState } from 'react'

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
    const onChange = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return parse(hash)
}

export function navigate(path: string) {
  if (!path) {
    // Drop the "#" entirely so a chat URL stays clean.
    if (window.location.hash) {
      history.pushState(null, '', window.location.pathname + window.location.search)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    }
    return
  }
  window.location.hash = path
}

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  if (parts[0] === 'review') return { name: 'review' }
  if (parts[0] === 'settings') return { name: 'settings', section: parts[1] ?? null }
  if (parts[0] === 'plugins') return { name: 'plugins', tab: parts[1] === 'skills' ? 'skills' : 'mcps' }
  return { name: 'chat' }
}
