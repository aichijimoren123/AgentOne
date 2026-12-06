import { useEffect, useLayoutEffect, useRef } from 'react'
import { ServerOff } from 'lucide-react'
import { Composer } from '@/components/composer/Composer'
import { Button } from '@/components/ui/button'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { formatRelative } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { useTerminals } from '@/state/terminal-context'
import { ChatColumn } from './ChatColumn'
import { MessageList } from './MessageList'
import { foldTranslateIntoScroll, nudgeOpeningShift, registerOpeningRelease } from './opening-motion'

/** Same curve as `--ease-continuity`. Fast out, slow settle. */
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'

/**
 * Shown inside the main vessel when the selected hub host is offline, so users clearly see why
 * chats/tools are unavailable and never see a sendable composer that would fail.
 */
export function HostOfflineNotice({ compact = false }: { compact?: boolean }) {
  const { current, select } = useTerminals()
  if (!current) return null
  const lastSeen = current.lastSeenAt ? `Last seen ${formatRelative(current.lastSeenAt)}` : 'Never connected'

  if (compact) {
    return (
      <div className="mx-auto w-full max-w-[760px] px-3 pb-3 sm:px-6">
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/25 bg-warning-subtle px-4 py-3 text-[13px] text-warning"
        >
          <span className="flex items-center gap-2">
            <ServerOff className="size-4 shrink-0" aria-hidden="true" />
            <span>{current.label} is offline. Messages cannot be sent until it reconnects.</span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 bg-card text-foreground"
            onClick={() => select(null)}
          >
            Back to hosts
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-[440px] rounded-2xl border bg-card p-6 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
        <div className="flex size-10 items-center justify-center rounded-xl bg-warning-subtle text-warning ring-1 ring-inset ring-warning/20">
          <ServerOff className="size-5" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-semibold tracking-tight">{current.label} is offline</h2>
        <p className="mt-1 text-[12.5px] text-muted-foreground tabular-nums">
          {[lastSeen, current.platform, current.version ? `v${current.version}` : ''].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-3 text-[13.5px] leading-relaxed text-muted-foreground">
          Chats, files, and models live on that host machine. It cannot be reached right now, so history cannot be read
          and messages cannot be sent until it reconnects.
        </p>
        <div className="mt-4 rounded-xl border bg-shell p-3">
          <span className="block text-[11.5px] font-medium text-muted-foreground">
            On {current.label}, make sure the agent is running
          </span>
          <code className="mt-1 block font-mono text-[12px] text-foreground select-all">
            bun apps/server/src/index.ts terminal
          </code>
        </div>
        <div className="mt-5 flex items-center gap-2">
          <Button type="button" onClick={() => select(null)}>
            Back to hosts
          </Button>
        </div>
      </div>
    </div>
  )
}

/**
 * An empty chat shows the composer centered on the page; once there are messages it docks at the bottom.
 * The composer keeps the same position in the tree so the draft survives that switch.
 * The column flips between those two spots with a transform, so the frame itself never jumps.
 * The first message rides that same motion up to the pin, instead of fading in and jumping afterward.
 */
export function ChatView() {
  const { activeSessionId, messages, messagesLoaded } = useChat()
  const { hub, current } = useTerminals()
  const hostOffline = hub && current !== null && !current.online
  const isEmpty = messagesLoaded && messages.length === 0
  const columnRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const dockAnimation = useRef<Animation | null>(null)
  // Resting top of the composer frame from the previous layout. Resize keeps it current; an in-flight
  // dock reads the painted position instead, so a reverse starts from the frame on screen.
  const prevRef = useRef<{ isEmpty: boolean; top: number } | null>(null)
  // The render that leaves the empty composer on this same chat. The flags are updated in the effect
  // below, so this render still sees the previous chat. The scroller pins in that same commit.
  const openingSettle = openingWasEmpty && !isEmpty && messages.length > 0 && openingSession === activeSessionId

  useLayoutEffect(() => {
    const column = columnRef.current
    if (!column) return
    openingSession = activeSessionId
    openingWasEmpty = isEmpty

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
      if (openingSettle) playOpeningTravel(list, prev.top, reduced, duration)
      else fadeListIn(list, reduced, duration)
    }
  }, [activeSessionId, isEmpty, messages.length, openingSettle])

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
  }, [])

  if (hostOffline && messages.length === 0) {
    return <HostOfflineNotice />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {isEmpty ? null : (
        <div ref={listRef} className="flex min-h-0 flex-1 flex-col">
          <MessageList key={activeSessionId ?? 'new'} openingSettle={openingSettle} />
        </div>
      )}
      {hostOffline ? (
        <HostOfflineNotice compact />
      ) : (
        /* Same column in both states, so the composer keeps its width when the first message docks it. */
        <ChatColumn ref={columnRef} className={cn('shrink-0', isEmpty ? 'my-auto pb-[10vh]' : 'pt-1 pb-1.5')}>
          <Composer />
        </ChatColumn>
      )}
    </div>
  )
}

let openingWasEmpty = true
let openingSession: string | null = null
let releaseActiveOpening: ((force: boolean) => void) | null = null

function playOpeningTravel(list: HTMLElement, composerTop: number, reduced: boolean, duration: number) {
  releaseActiveOpening?.(true)
  const question = list.querySelector<HTMLElement>('[data-scroll-anchor="true"]')
  const questionTop = (question ?? list).getBoundingClientRect().top
  const delta = composerTop - questionTop
  const viewport = list.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')
  if (reduced || Math.abs(delta) < 1) {
    fadeListIn(list, true, reduced ? 150 : duration)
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

/** The card the eye follows. The project row and the footer mount on either side of it and must not shift the measured edge. */
function frameTop(column: HTMLElement) {
  const frame = column.querySelector<HTMLElement>('[data-slot="composer-frame"]')
  return (frame ?? column).getBoundingClientRect().top
}
