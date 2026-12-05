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

  useLayoutEffect(() => {
    const column = columnRef.current
    if (!column) return

    const running = dockAnimation.current
    let visualTop: number | null = null
    if (running && running.playState === 'running') {
      visualTop = frameTop(column)
      running.cancel()
      dockAnimation.current = null
    }

    const nextTop = frameTop(column)
    const prev = prevRef.current
    prevRef.current = { isEmpty, top: nextTop }
    if (!prev || prev.isEmpty === isEmpty) return

    const reduced = prefersReducedMotion()
    const deltaY = (visualTop ?? prev.top) - nextTop
    if (!reduced && Math.abs(deltaY) >= 1) {
      const animation = column.animate([{ transform: `translateY(${deltaY}px)` }, { transform: 'translateY(0)' }], {
        duration: dockMs(),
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
    // Messages exist only in the docked state. Hold them back until the frame is about halfway down
    // so the first line does not flash in while the composer is still in the middle of the page.
    if (!isEmpty && prev.isEmpty && list) {
      const duration = reduced ? 150 : dockMs()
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
  }, [isEmpty])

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
          <MessageList key={activeSessionId ?? 'new'} />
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

function dockMs() {
  return window.matchMedia('(max-width: 767px)').matches ? 380 : 260
}

/** The card the eye follows. The project row and the footer mount on either side of it and must not shift the measured edge. */
function frameTop(column: HTMLElement) {
  const frame = column.querySelector<HTMLElement>('[data-slot="composer-frame"]')
  return (frame ?? column).getBoundingClientRect().top
}
