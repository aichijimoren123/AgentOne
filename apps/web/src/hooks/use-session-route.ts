import { useEffect, useRef } from 'react'
import { currentTerminal } from '@/api/endpoints'
import { useMediaQuery } from '@/hooks/use-media-query'
import {
  MOBILE_STACK_STATE,
  navigate,
  newChatEntryOpen,
  sessionRoutePath,
  targetRoute,
  useHashRoute,
  type Route,
} from '@/hooks/use-hash-route'
import { useChat } from '@/state/chat-context'

/**
 * What the compose URL (`/new`) should do with whatever chat is already open.
 * `replace` — a session was just created from the empty composer; keep it and name it in the URL.
 * `clear` — `/new` was opened or restored while another chat was still on screen.
 */
export function composeSessionAction(
  previousId: string | null,
  activeId: string | null,
  composing: boolean,
): 'replace' | 'clear' | 'none' {
  if (!composing || !activeId) return 'none'
  if (previousId === null) return 'replace'
  if (previousId === activeId) return 'clear'
  return 'none'
}

function hashFor(path: string) {
  return path ? `#${path.replace(/^#\/?/, '')}` : ''
}

function terminalFor(route: Route) {
  return route.name === 'chat' && route.hostId ? route.hostId : currentTerminal()
}

/**
 * Opens the chat named in the URL (deep links, Back, Forward) and, on a phone, pushes that chat
 * when a session arrives while the list is showing — one just created on the New Chat page, or a
 * notification; a tap navigates itself. Desktop session clicks never write the URL, so this leaves the sidebar alone.
 */
export function useSessionRoute() {
  const route = useHashRoute()
  const isPhone = useMediaQuery('(max-width: 767px)')
  const { activeSessionId, openSession, startNewChat } = useChat()
  const seenSession = useRef<string | null>(null)
  const seenForCompose = useRef<string | null>(activeSessionId)

  useEffect(() => {
    if (route.name !== 'chat' || !route.sessionId || route.sessionId === activeSessionId) return
    openSession(route.sessionId)
  }, [route, activeSessionId, openSession])

  useEffect(() => {
    const previous = seenForCompose.current
    seenForCompose.current = activeSessionId
    const composing = route.name === 'chat' && route.compose === true
    // Already on its way to the chat just created: the URL is written once the transition has its snapshot, and
    // until then this would read that chat as one left open from before and clear it.
    const heading = targetRoute()
    if (heading.name === 'chat' && heading.sessionId && heading.sessionId === activeSessionId) return
    const action = composeSessionAction(previous, activeSessionId, composing)
    if (action === 'replace' && activeSessionId) {
      const path = sessionRoutePath(
        activeSessionId,
        terminalFor(route),
        route.name === 'chat' ? route.projectId : undefined,
      )
      if ((window.location.hash || '') === hashFor(path)) return
      navigate(path, { replace: true, state: history.state, transition: isPhone ? 'fade' : undefined })
    } else if (action === 'clear') {
      startNewChat()
    }
  }, [isPhone, route, activeSessionId, startNewChat])

  useEffect(() => {
    const previous = seenSession.current
    seenSession.current = activeSessionId
    if (!isPhone || route.name !== 'chat' || route.sessionId || route.compose) return
    if (!activeSessionId || activeSessionId === previous) return
    // A tap opens the session and navigates in the same handler, but the URL is written only once the
    // slide has snapshotted the list. Pushing it again from here would render the chat before that
    // snapshot, and the chat would slide in over itself.
    const target = targetRoute()
    if (target.name === 'chat' && target.sessionId === activeSessionId) return
    const path = sessionRoutePath(
      activeSessionId,
      terminalFor(route),
      route.name === 'chat' ? route.projectId : undefined,
    )
    if ((window.location.hash || '') === hashFor(path)) return
    // Sent from the New Chat page over the list: the chat takes that page's entry, so Back is the list.
    navigate(path, {
      state: MOBILE_STACK_STATE,
      ...(newChatEntryOpen() ? { replace: true, transition: 'fade' as const } : {}),
    })
  }, [isPhone, route, activeSessionId])
}
