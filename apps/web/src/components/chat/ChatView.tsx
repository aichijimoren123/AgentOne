import { useEffect, useLayoutEffect, useRef } from 'react'
import { Composer } from '@/components/composer/Composer'
import { PhoneNewChatGreeting } from '@/components/mobile/PhoneNewChat'
import { ViewPrButton } from '@/components/pull-request/ViewPrButton'
import { liftOffset } from '@/hooks/use-keyboard-lift'
import { useMediaQuery } from '@/hooks/use-media-query'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { useTerminals } from '@/state/terminal-context'
import { ChatColumn } from './ChatColumn'
import { HostOfflineNotice } from './HostOfflineNotice'
import { MessageList } from './MessageList'
import { NewChatGreeting } from './NewChatGreeting'
import { foldTranslateIntoScroll, nudgeOpeningShift, registerOpeningRelease } from './opening-motion'

/** Same curve as `--ease-continuity`. Fast out, slow settle. */
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'

/**
 * An empty chat: a question (on desktop) or a greeting (on phones) fills the page and the composer waits at the
 * bottom, where it stays once there are messages.
 * The composer keeps the same position in the tree so the draft survives that switch.
 * The column flips between those two spots with a transform, so the frame itself never jumps.
 * The first message rides that same motion up to the pin, instead of fading in and jumping afterward.
 */
export function ChatView() {
  const {
    activeSessionId,
    activeSession,
    native,
    nativeReadError,
    openingSessionId,
    finishOpening,
    messages,
    messagesLoaded,
  } = useChat()
  const readOnly = activeSessionId?.startsWith('native_')
  const unavailable = readOnly && (nativeReadError || (!activeSession && !native?.loading))
  const { hub, current } = useTerminals()
  const hostOffline = hub && current !== null && !current.online
  const isEmpty = messagesLoaded && messages.length === 0
  const isPhone = useMediaQuery('(max-width: 767px)')
  const columnRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const dockAnimation = useRef<Animation | null>(null)
  // Resting top of the composer frame from the previous layout. Resize keeps it current; an in-flight
  // dock reads the painted position instead, so a reverse starts from the frame on screen.
  const prevRef = useRef<{ isEmpty: boolean; top: number } | null>(null)
  // The first message of a chat just created from the new-chat page (recorded by the provider when it sent).
  const openingSettle = openingSessionId !== null && openingSessionId === activeSessionId && messages.length > 0

  useLayoutEffect(() => {
    const column = columnRef.current
    if (!column) return

    const nextTop = frameTop(column)
    const prev = prevRef.current
    if (!prev || prev.isEmpty === isEmpty) {
      if (dockAnimation.current?.playState !== 'running') prevRef.current = { isEmpty, top: nextTop }
      return
    }

    const running = dockAnimation.current
    let visualTop: number | null = null
    if (running && running.playState === 'running') {
      visualTop = frameTop(column)
      running.cancel()
      dockAnimation.current = null
    }
    prevRef.current = { isEmpty, top: nextTop }

    const reduced = prefersReducedMotion()
    const deltaY = (visualTop ?? prev.top) - nextTop
    const duration = dockMs()
    if (!reduced && Math.abs(deltaY) >= 1) {
      const animation = column.animate([{ transform: `translateY(${deltaY}px)` }, { transform: 'translateY(0)' }], {
        duration,
        easing: EASE,
        fill: 'both',
      })
      dockAnimation.current = animation
      animation.onfinish = () => {
        animation.cancel()
        if (dockAnimation.current === animation) dockAnimation.current = null
      }
    }

    const list = listRef.current
    if (!isEmpty && prev.isEmpty && list) {
      if (openingSettle) playOpeningTravel(list, prev.top, reduced, duration, finishOpening)
      else fadeListIn(list, reduced, duration)
    } else if (!isEmpty && prev.isEmpty && openingSettle) finishOpening()
  }, [activeSessionId, finishOpening, isEmpty, messages.length, openingSettle])

  useEffect(() => {
    const column = columnRef.current
    if (!column) return
    // The frame also moves when the textarea grows or the project row changes height. Remember that
    // resting top, but never while a dock is playing: the dock's own padding change resizes the
    // column, and cancelling here would eat the flip before the first paint.
    const rememberRestingTop = () => {
      if (!columnRef.current || !prevRef.current) return
      if (dockAnimation.current?.playState === 'running') return
      prevRef.current.top = frameTop(columnRef.current)
    }
    // Window resizes and the 768px breakpoint are not transitions.
    const onWindowResize = () => {
      if (dockAnimation.current?.playState === 'running') {
        dockAnimation.current.cancel()
        dockAnimation.current = null
      }
      releaseActiveOpening?.(true)
      rememberRestingTop()
    }
    const observer = new ResizeObserver(rememberRestingTop)
    observer.observe(column)
    window.addEventListener('resize', onWindowResize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onWindowResize)
    }
  }, [readOnly])

  if (hostOffline && messages.length === 0) {
    return <HostOfflineNotice />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {readOnly && (unavailable || isEmpty || !messagesLoaded) ? (
        <div
          role="status"
          className="flex flex-1 flex-col items-center justify-center px-5 text-center text-subhead text-muted-foreground"
        >
          {unavailable ? 'Codex history is unavailable.' : isEmpty ? 'No messages in this chat.' : 'Loading history…'}
          {unavailable && native ? (
            <button type="button" className="min-h-11 text-accent-blue" onClick={native.refresh}>
              Try again
            </button>
          ) : null}
        </div>
      ) : isEmpty ? (
        !isPhone ? (
          <NewChatGreeting />
        ) : activeSessionId === null ? (
          <PhoneNewChatGreeting />
        ) : (
          <div className="flex-1" />
        )
      ) : (
        // Phones: the list runs on under the composer's glass (index.css). An offline host has a notice there instead.
        <div
          ref={listRef}
          data-under-composer={isPhone && !readOnly && !hostOffline ? '' : undefined}
          className="flex min-h-0 flex-1 flex-col"
        >
          <MessageList key={activeSessionId ?? 'new'} openingSettle={openingSettle} />
        </div>
      )}
      {hostOffline ? (
        <HostOfflineNotice compact />
      ) : readOnly ? (
        <div className="shrink-0 border-t border-border-subtle px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] text-center text-subhead text-muted-foreground">
          Codex · Read-only
        </div>
      ) : (
        /* Same column in both states, so the composer keeps its width when the first message docks it. */
        <ChatColumn
          ref={columnRef}
          data-keyboard-dock=""
          className={cn(
            // Phones: 12px either side, the same as the list pages' composer; the messages keep the column's 16px.
            // Drop safe-area bottom padding while the software keyboard is open so it does not stack above keyboardInset.
            'shrink-0 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] max-md:px-3 has-data-keyboard-open:max-md:pb-2',
            // Over the end of the list on phones; beside the pills above the card, the messages still take the touch.
            'max-md:pointer-events-none max-md:relative max-md:*:pointer-events-auto',
            // The bottom of the page in both states, so the first message does not move the composer.
          )}
        >
          {/* A phone chat whose branch has a pull request: View PR above the composer (DESIGN.md → Phone → Pull request). */}
          {isPhone && !isEmpty && activeSessionId ? (
            <ViewPrButton sessionId={activeSessionId} className="mb-2" />
          ) : null}
          <Composer />
        </ChatColumn>
      )}
    </div>
  )
}

let releaseActiveOpening: ((force: boolean) => void) | null = null

/**
 * The first message rises from the composer to its pin. `onDone` clears the provider's opening marker once
 * the travel ends (or is taken over), so the transcript keeps `data-opening-settle` while the scroller measures.
 */
function playOpeningTravel(
  list: HTMLElement,
  composerTop: number,
  reduced: boolean,
  duration: number,
  onDone: () => void,
) {
  releaseActiveOpening?.(true)
  const question = list.querySelector<HTMLElement>('[data-scroll-anchor="true"]')
  const questionTop = (question ?? list).getBoundingClientRect().top
  const delta = composerTop - questionTop
  const viewport = list.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')
  if (reduced || Math.abs(delta) < 1) {
    fadeListIn(list, true, reduced ? 150 : duration)
    onDone()
    return
  }
  viewport?.setAttribute('data-opening-motion', 'true')
  const animation = list.animate(
    [
      { transform: `translateY(${delta}px)`, opacity: 0 },
      { offset: 0.45, opacity: 1 },
      { transform: 'translateY(0)', opacity: 1 },
    ],
    { duration, easing: EASE, fill: 'both' },
  )
  let detach = () => {}
  let unregister = () => {}
  const stop = (force: boolean) => {
    detach()
    unregister()
    if (releaseActiveOpening === stop) releaseActiveOpening = null
    stopOpeningTravel(list, animation, force)
    onDone()
  }
  detach = attachOpeningInput(list, animation, viewport, () => stop(false))
  releaseActiveOpening = stop
  unregister = registerOpeningRelease(stop)
  animation.onfinish = () => {
    if (releaseActiveOpening !== stop) return
    animation.cancel()
    viewport?.removeAttribute('data-opening-motion')
    list.style.transform = ''
    list.style.opacity = ''
    detach()
    unregister()
    releaseActiveOpening = null
    onDone()
  }
}

function stopOpeningTravel(list: HTMLElement, animation: Animation, force: boolean) {
  const translateY = readTranslateY(list)
  if (animation.playState === 'running') {
    list.style.transform = `translateY(${translateY}px)`
    animation.cancel()
  }
  const viewport = list.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')
  viewport?.removeAttribute('data-opening-motion')
  list.style.opacity = ''
  if (!viewport || force) {
    list.style.transform = ''
    return
  }
  const folded = foldTranslateIntoScroll(viewport.scrollTop, translateY)
  viewport.scrollTop = folded.scrollTop
  list.style.transform = folded.translateY > 0.5 ? `translateY(${folded.translateY}px)` : ''
}

function attachOpeningInput(list: HTMLElement, animation: Animation, viewport: HTMLElement | null, onDone: () => void) {
  const nudge = (deltaY: number, event: Event) => {
    event.preventDefault()
    const translateY = readTranslateY(list)
    if (animation.playState === 'running') {
      list.style.transform = `translateY(${translateY}px)`
      animation.cancel()
    }
    const step = nudgeOpeningShift(translateY, deltaY)
    if (!step.done) {
      list.style.transform = `translateY(${step.translateY}px)`
      return
    }
    list.style.transform = ''
    if (viewport) viewport.scrollTop += step.scrollDelta
    onDone()
  }
  const onWheel = (event: WheelEvent) => nudge(event.deltaY, event)
  const onTouchStart = (event: TouchEvent) => {
    lastTouchY = event.touches[0]?.clientY ?? lastTouchY
  }
  const onTouchMove = (event: TouchEvent) => {
    const y = event.touches[0]?.clientY
    if (y == null) return
    const delta = lastTouchY - y
    lastTouchY = y
    nudge(delta, event)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const delta = SCROLL_DELTA[event.key]
    if (delta == null) return
    nudge(delta, event)
  }
  list.addEventListener('wheel', onWheel, { capture: true, passive: false })
  list.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
  list.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
  list.addEventListener('keydown', onKeyDown, { capture: true })
  let detached = false
  function detach() {
    if (detached) return
    detached = true
    list.removeEventListener('wheel', onWheel, true)
    list.removeEventListener('touchstart', onTouchStart, true)
    list.removeEventListener('touchmove', onTouchMove, true)
    list.removeEventListener('keydown', onKeyDown, true)
  }
  return detach
}

let lastTouchY = 0

const SCROLL_DELTA: Record<string, number> = {
  ArrowDown: 48,
  ArrowUp: -48,
  PageDown: 240,
  PageUp: -240,
  ' ': 240,
  End: 800,
  Home: -800,
}

function readTranslateY(element: HTMLElement) {
  const transform = getComputedStyle(element).transform
  if (!transform || transform === 'none') return 0
  return new DOMMatrix(transform).m42
}

function fadeListIn(list: HTMLElement, reduced: boolean, duration: number) {
  list.style.pointerEvents = 'none'
  const fade = list.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: reduced ? 150 : 160,
    delay: reduced ? 0 : Math.round(duration * 0.45),
    easing: reduced ? 'ease' : EASE,
    fill: 'backwards',
  })
  fade.onfinish = () => {
    fade.cancel()
    list.style.pointerEvents = ''
  }
}

function dockMs() {
  return window.matchMedia('(max-width: 767px)').matches ? 380 : 260
}

/** The composer frame the eye follows: on desktop the tab and the card, on phones the card. */
function frameTop(column: HTMLElement) {
  const frame = column.querySelector<HTMLElement>('[data-slot="composer-frame"]')
  // Where it rests: not where a lift with the keyboard has it on the way.
  return (frame ?? column).getBoundingClientRect().top - liftOffset(column)
}
