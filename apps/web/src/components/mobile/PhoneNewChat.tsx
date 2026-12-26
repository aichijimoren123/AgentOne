import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { Monitor, X } from 'lucide-react'
import { Composer } from '@/components/composer/Composer'
import { browserAnimated, NEW_CHAT_STATE } from '@/hooks/use-hash-route'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { greetingFor } from '@/lib/greeting'
import { cn } from '@/lib/utils'
import { AuthContext } from '@/state/auth-context'
import { ChatContext, useChat } from '@/state/chat-context'
import { TerminalContext } from '@/state/terminal-context'
import { PhoneCircleButton } from './phone-controls'

/** Same curve as `--ease-continuity`: fast out, slow settle. */
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
/** Full-screen expansion and contraction durations (450–700ms on phones). */
const OPEN_MS = 460
const CLOSE_MS = 440
const REDUCED_MS = 150
/** Fallback unmount delay when WAAPI is absent (e.g. happy-dom tests). */
const CLOSE_FALLBACK_MS = 500
const FULL_CLIP = 'inset(0% 0px 0px 0px round 0px)'

type PillMetrics = {
  height: number
  left: number
  right: number
  bottom: number
}

const DEFAULT_PILL: PillMetrics = { height: 50, left: 12, right: 12, bottom: 12 }

function measureShutPill(root: HTMLElement | null): PillMetrics {
  const pill = root?.querySelector<HTMLElement>('[data-phone-composer]')?.getBoundingClientRect()
  const dock = root?.querySelector<HTMLElement>('[data-phone-new-chat-dock]')
  const style = dock ? getComputedStyle(dock) : null
  return {
    height: pill && pill.height > 0 ? pill.height : DEFAULT_PILL.height,
    left: Math.max(0, Math.floor(parseFloat(style?.paddingLeft ?? '') || DEFAULT_PILL.left)),
    right: Math.max(0, Math.floor(parseFloat(style?.paddingRight ?? '') || DEFAULT_PILL.right)),
    bottom: Math.max(0, Math.floor(parseFloat(style?.paddingBottom ?? '') || DEFAULT_PILL.bottom)),
  }
}

/**
 * Percentage-based top inset so the clip-path follows the bottom of the surface even when the iOS software
 * keyboard resizes the viewport mid-transition, while preserving the resting safe-area bottom inset captured
 * before the keyboard opened.
 */
function clipForPill(metrics: PillMetrics): string {
  const topOffset = Math.max(0, Math.ceil(metrics.height + metrics.bottom))
  return `inset(calc(100% - ${topOffset}px) ${metrics.right}px ${metrics.bottom}px ${metrics.left}px round 25px)`
}

function readRunningOpacity(element: HTMLElement | null, anim: Animation | null, fallback: number): number {
  if (!element || anim?.playState !== 'running') return fallback
  const value = Number(getComputedStyle(element).opacity)
  return Number.isFinite(value) ? value : fallback
}

function readRunningTransform(element: HTMLElement | null, anim: Animation | null, fallback: string): string {
  if (!element || anim?.playState !== 'running') return fallback
  const value = getComputedStyle(element).transform
  return value && value !== 'none' ? value : 'none'
}

function readRunningClip(element: HTMLElement | null, anim: Animation | null, fallback: string): string {
  if (!element || anim?.playState !== 'running') return fallback
  const value = getComputedStyle(element).clipPath
  return value && value.startsWith('inset(') ? value : fallback
}

function cancelAnim(anim: Animation | null) {
  if (!anim) return
  anim.onfinish = null
  anim.cancel()
}

type ActiveAnims = {
  surface: Animation | null
  scrim: Animation | null
  closeBtn: Animation | null
  greeting: Animation | null
}

function clearAnims(anims: ActiveAnims) {
  cancelAnim(anims.surface)
  cancelAnim(anims.scrim)
  cancelAnim(anims.closeBtn)
  cancelAnim(anims.greeting)
  anims.surface = null
  anims.scrim = null
  anims.closeBtn = null
  anims.greeting = null
}

type PhoneNewChatProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * New Chat on the list pages (DESIGN.md → Phone → New Chat). Shut, it is only the composer's row at the bottom of
 * the list. A tap expands an opaque page surface directly out of that pill's rect and 25px corners to fill the
 * screen while the list behind recedes (scale 0.94, 30% scrim) and the same composer grows into its card; the
 * greeting and Close button fade in once the expanding surface sweeps past them, and the composer itself stays
 * outside the clipped surface so lifting with the iOS keyboard never clips it. It is not a route of its own
 * because iOS opens the keyboard only for a field that is already on the page and focused inside the tap; the
 * message here is one element throughout.
 *
 * The page takes a history entry, so the system Back closes it. Sending opens the chat in that entry's place
 * (`useSessionRoute`), so Back from the chat is the list. `#/new` (More → New chat) shows the same page through
 * `ChatView`, from the same parts.
 */
export function PhoneNewChat({ open, onOpenChange }: PhoneNewChatProps) {
  const chat = useChat()
  const { startNewChat } = chat
  // The list can still have a chat active behind it; this composer is always the new chat's.
  const newChat = useMemo(
    () => ({
      ...chat,
      activeSessionId: null,
      activeSession: null,
      messages: [],
      pendingToolCall: null,
      isWorking: false,
      isStreaming: false,
    }),
    [chat],
  )
  const [shown, setShown] = useState(open)
  // After an iOS edge swipe the browser has already played the way back: just be gone.
  const [instant, setInstant] = useState(false)
  const instantRef = useRef(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const greetingRef = useRef<HTMLDivElement>(null)
  const pillMetricsRef = useRef<PillMetrics>(DEFAULT_PILL)
  const prevOpenRef = useRef(open)
  const wasOpenedRef = useRef(open)
  const animsRef = useRef<ActiveAnims>({ surface: null, scrim: null, closeBtn: null, greeting: null })
  if (open && !shown) setShown(true)

  useSheetHistory(NEW_CHAT_STATE, open, (depth, event) => {
    // Deeper entries belong to a sheet opened from the composer.
    if (depth > 0) return
    if (event && browserAnimated(event)) {
      instantRef.current = true
      setInstant(true)
      setShown(false)
    }
    onOpenChange(false)
  })

  // Drive the continuous open/close choreography via WAAPI so the opaque page surface expands from the exact
  // shut pill bounds behind the composer, supports mid-flight interruption from the current frame, and respects
  // reduced motion.
  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current
    prevOpenRef.current = open
    if (wasOpen === open) return
    if (open) wasOpenedRef.current = true

    const anims = animsRef.current
    const surface = surfaceRef.current
    const scrim = scrimRef.current
    // Close and the computer beside it move as one.
    const closeBtn = barRef.current?.querySelector<HTMLElement>('header') ?? null
    const greeting = greetingRef.current

    if (instantRef.current) {
      clearAnims(anims)
      return
    }

    const canAnimate = typeof surface?.animate === 'function'
    const reduced = prefersReducedMotion()

    if (open) {
      const fromClip = readRunningClip(surface, anims.surface, clipForPill(pillMetricsRef.current))
      const fromSurfaceOpacity = readRunningOpacity(surface, anims.surface, 0)
      const fromScrim = readRunningOpacity(scrim, anims.scrim, 0)
      const fromCloseOpacity = readRunningOpacity(closeBtn, anims.closeBtn, 0)
      const fromCloseTransform = readRunningTransform(closeBtn, anims.closeBtn, 'translate3d(0, 12px, 0) scale(0.94)')
      const fromGreetOpacity = readRunningOpacity(greeting, anims.greeting, 0)
      const fromGreetTransform = readRunningTransform(greeting, anims.greeting, 'translate3d(0, 16px, 0)')
      clearAnims(anims)
      if (!canAnimate) return

      if (reduced) {
        const opts: KeyframeAnimationOptions = { duration: REDUCED_MS, easing: 'ease', fill: 'both' }
        if (surface) {
          const anim = surface.animate([{ opacity: fromSurfaceOpacity }, { opacity: 1 }], opts)
          anims.surface = anim
          anim.onfinish = () => {
            if (anims.surface === anim) anims.surface = null
            anim.cancel()
          }
        }
        if (closeBtn) {
          const anim = closeBtn.animate([{ opacity: fromCloseOpacity }, { opacity: 1 }], opts)
          anims.closeBtn = anim
          anim.onfinish = () => {
            if (anims.closeBtn === anim) anims.closeBtn = null
            anim.cancel()
          }
        }
        if (greeting) {
          const anim = greeting.animate([{ opacity: fromGreetOpacity }, { opacity: 1 }], opts)
          anims.greeting = anim
          anim.onfinish = () => {
            if (anims.greeting === anim) anims.greeting = null
            anim.cancel()
          }
        }
        return
      }

      if (scrim) {
        const anim = scrim.animate([{ opacity: fromScrim }, { opacity: 1 }], {
          duration: 440,
          easing: EASE,
          fill: 'both',
        })
        anims.scrim = anim
        anim.onfinish = () => {
          if (anims.scrim === anim) anims.scrim = null
          anim.cancel()
        }
      }
      if (surface) {
        const anim = surface.animate([{ clipPath: fromClip }, { clipPath: FULL_CLIP }], {
          duration: OPEN_MS,
          easing: EASE,
          fill: 'both',
        })
        anims.surface = anim
        anim.onfinish = () => {
          if (anims.surface === anim) anims.surface = null
          anim.cancel()
        }
      }
      if (greeting) {
        // Wait until the rising opaque surface has swept past the greeting (even when lifted by the keyboard),
        // unless reversing a close while the greeting is still visible.
        const anim = greeting.animate(
          [
            { opacity: fromGreetOpacity, transform: fromGreetTransform },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          {
            delay: fromGreetOpacity > 0.02 ? 0 : 140,
            duration: 320,
            easing: EASE,
            fill: 'both',
          },
        )
        anims.greeting = anim
        anim.onfinish = () => {
          if (anims.greeting === anim) anims.greeting = null
          anim.cancel()
        }
      }
      if (closeBtn) {
        // Wait until the opaque surface covers the top bar so Close never overlaps the list's Back button.
        const anim = closeBtn.animate(
          [
            { opacity: fromCloseOpacity, transform: fromCloseTransform },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          {
            delay: fromCloseOpacity > 0.02 ? 0 : 240,
            duration: 220,
            easing: 'ease-out',
            fill: 'both',
          },
        )
        anims.closeBtn = anim
        anim.onfinish = () => {
          if (anims.closeBtn === anim) anims.closeBtn = null
          anim.cancel()
        }
      }
      return
    }

    // Closed by Close/Back: drop textarea focus immediately inside the tap/popstate rather than waiting for
    // a post-paint effect, so iOS starts dismissing the keyboard on the same frame as the close animation.
    const active = document.activeElement
    if (active instanceof HTMLTextAreaElement && rootRef.current?.contains(active)) active.blur()

    // Closing: capture any in-flight frame first so reversing mid-open never jumps.
    const shutClip = clipForPill(pillMetricsRef.current)
    const fromClip = readRunningClip(surface, anims.surface, FULL_CLIP)
    const fromSurfaceOpacity = readRunningOpacity(surface, anims.surface, 1)
    const fromScrim = readRunningOpacity(scrim, anims.scrim, 1)
    const fromCloseOpacity = readRunningOpacity(closeBtn, anims.closeBtn, 1)
    const fromCloseTransform = readRunningTransform(closeBtn, anims.closeBtn, 'translate3d(0, 0, 0) scale(1)')
    const fromGreetOpacity = readRunningOpacity(greeting, anims.greeting, 1)
    const fromGreetTransform = readRunningTransform(greeting, anims.greeting, 'translate3d(0, 0, 0)')
    clearAnims(anims)
    if (!canAnimate) return

    // Unmount `shown` synchronously BEFORE cancelling the forwards-filled close animations. Cancelling first
    // lets the browser paint one frame of the unclipped full-screen New Chat page before React removes it.
    const finishClose = (owner: Animation) => {
      if (anims.surface !== owner) return
      flushSync(() => setShown(false))
      clearAnims(anims)
    }

    if (reduced) {
      const opts: KeyframeAnimationOptions = { duration: REDUCED_MS, easing: 'ease', fill: 'both' }
      if (closeBtn) anims.closeBtn = closeBtn.animate([{ opacity: fromCloseOpacity }, { opacity: 0 }], opts)
      if (greeting) anims.greeting = greeting.animate([{ opacity: fromGreetOpacity }, { opacity: 0 }], opts)
      if (surface) {
        const anim = surface.animate([{ opacity: fromSurfaceOpacity }, { opacity: 0 }], opts)
        anims.surface = anim
        anim.onfinish = () => finishClose(anim)
      }
      return
    }

    // Give Close a brief head-start to fade out before the top edge drops past the list's top bar, so Close
    // never sits over the list's Back button (0ms when reversing mid-open before Close appeared).
    const surfaceDelay = fromCloseOpacity > 0.05 ? 45 : 0
    if (closeBtn) {
      anims.closeBtn = closeBtn.animate(
        [
          { opacity: fromCloseOpacity, transform: fromCloseTransform },
          { opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.92)' },
        ],
        { duration: 60, easing: 'ease-out', fill: 'both' },
      )
    }
    if (greeting) {
      anims.greeting = greeting.animate(
        [
          { opacity: fromGreetOpacity, transform: fromGreetTransform },
          { opacity: 0, transform: 'translate3d(0, 10px, 0)' },
        ],
        { duration: 85, easing: 'ease-out', fill: 'both' },
      )
    }
    if (scrim) {
      anims.scrim = scrim.animate([{ opacity: fromScrim }, { opacity: 0 }], {
        delay: surfaceDelay,
        duration: 400,
        easing: EASE,
        fill: 'both',
      })
    }
    if (surface) {
      const anim = surface.animate([{ clipPath: fromClip }, { clipPath: shutClip }], {
        delay: surfaceDelay,
        duration: CLOSE_MS,
        easing: EASE,
        fill: 'both',
      })
      anims.surface = anim
      anim.onfinish = () => finishClose(anim)
    }
  }, [open])

  // Fallback unmount timer only when WAAPI did not take ownership of the close animation (e.g. happy-dom).
  useEffect(() => {
    if (open || !shown) return
    if (animsRef.current.surface) return
    const delay = prefersReducedMotion() ? REDUCED_MS + 50 : CLOSE_FALLBACK_MS
    const timer = window.setTimeout(() => {
      flushSync(() => setShown(false))
      clearAnims(animsRef.current)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [open, shown])

  // Cancel any in-flight WAAPI animations if the screen unmounts mid-transition.
  useEffect(() => {
    const anims = animsRef.current
    return () => clearAnims(anims)
  }, [])

  // Closed by Close, Back, or Escape: drop textarea focus (and the iOS keyboard), and return focus to the shut
  // pill trigger so keyboard / screen-reader users land back on the control they opened from.
  useEffect(() => {
    if (open || !wasOpenedRef.current) return
    const root = rootRef.current
    if (!root) return
    const active = document.activeElement
    const inside = active instanceof HTMLElement && root.contains(active)
    if (active instanceof HTMLTextAreaElement && inside) active.blur()
    if (inside || active === document.body) {
      root.querySelector<HTMLButtonElement>('[data-new-chat-bar]')?.focus({ preventScroll: true })
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      // The slash menu and the composer's sheets take their own Escape.
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"]')) return
      event.preventDefault()
      onOpenChange(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onOpenChange])

  function openPage() {
    // Capture the resting shut pill rect (including safe-area bottom inset) before the keyboard opens; keep it
    // across mid-close reversals so closing returns to the same resting spot.
    if (!shown) pillMetricsRef.current = measureShutPill(rootRef.current)
    instantRef.current = false
    setInstant(false)
    startNewChat()
    onOpenChange(true)
  }

  return (
    <div
      ref={rootRef}
      data-phone-new-chat={open ? 'open' : 'shut'}
      data-instant={instant ? '' : undefined}
      className="pointer-events-none fixed inset-0 z-20 flex flex-col"
    >
      {shown ? (
        <div
          ref={scrimRef}
          aria-hidden="true"
          data-phone-new-chat-scrim=""
          className="pointer-events-none absolute inset-0 bg-black/30 motion-reduce:hidden"
        />
      ) : null}
      {shown ? (
        <div
          ref={surfaceRef}
          aria-hidden="true"
          data-phone-new-chat-surface=""
          data-phone-composer-backdrop={open ? '' : undefined}
          className={cn('absolute inset-0 bg-background', open ? 'pointer-events-auto' : 'pointer-events-none')}
        />
      ) : null}
      {shown ? (
        <div inert={open ? undefined : true} className="pointer-events-none relative flex min-h-0 flex-1 flex-col">
          <div ref={barRef}>
            <PhoneNewChatBar onClose={() => onOpenChange(false)} />
          </div>
          <div ref={greetingRef} className="flex min-h-0 flex-1 flex-col">
            <PhoneNewChatGreeting />
          </div>
        </div>
      ) : (
        <div className="flex-1" />
      )}
      <div
        data-phone-new-chat-dock=""
        style={{ '--composer-expand-ms': open ? '420ms' : '360ms' } as CSSProperties}
        className="pointer-events-auto relative shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] has-data-keyboard-open:pb-2"
      >
        <ChatContext.Provider value={newChat}>
          <Composer newChatPage={{ open, shown, onOpen: openPage }} />
        </ChatContext.Provider>
      </div>
    </div>
  )
}

/**
 * The page's top bar: Close, on the left like every sheet's, and the computer the chat runs on beside it. It floats,
 * so the greeting has the whole height.
 */
export function PhoneNewChatBar({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  return (
    <div data-phone-new-chat-bar="" className="pointer-events-none absolute inset-x-0 top-0 z-10">
      <header className="flex items-center gap-1.5 px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))] pb-1">
        <PhoneCircleButton label="Close composer" className="pointer-events-auto" onClick={onClose}>
          <X className="size-5" aria-hidden="true" />
        </PhoneCircleButton>
        <PhoneHostPill />
      </header>
      {children ? <div className="pointer-events-auto">{children}</div> : null}
    </div>
  )
}

/** "Morning, Albert" over "What should we work on?", centered in what the composer and the keyboard leave. */
export function PhoneNewChatGreeting() {
  // Optional: a chat page rendered without an account (tests) greets no one by name.
  const name = useContext(AuthContext)?.me?.user.displayName ?? null
  const [now] = useState(() => new Date())
  return (
    <div
      data-slot="phone-new-chat-greeting"
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 overflow-hidden px-6 pt-[calc(3.25rem+env(safe-area-inset-top,0px))] text-center"
    >
      <h1 className="line-clamp-2 max-w-full text-title-1 font-semibold break-words text-foreground">
        {greetingFor(now, name)}
      </h1>
      <p className="text-body text-muted-foreground">What should we work on?</p>
    </div>
  )
}

/**
 * The computer a new chat runs on, beside Close and as tall as its circle; nothing on a standalone desk, which has
 * only itself. It names the open host and does not switch it, so it has no chevron and is not a button.
 */
function PhoneHostPill() {
  const terminals = useContext(TerminalContext)
  if (!terminals?.hub || !terminals.current) return null
  return (
    <span
      data-slot="new-chat-host"
      className="inline-flex h-10 max-w-60 min-w-0 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-subhead text-muted-foreground"
    >
      <Monitor className="size-4 shrink-0" aria-hidden="true" />
      <span className="truncate">{terminals.current.label}</span>
    </span>
  )
}
