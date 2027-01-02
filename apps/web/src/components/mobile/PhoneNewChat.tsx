import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ChevronLeft, Monitor } from 'lucide-react'
import { Composer } from '@/components/composer/Composer'
import { browserAnimated, NEW_CHAT_STATE } from '@/hooks/use-hash-route'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { smallViewportHeight } from '@/hooks/use-keyboard-inset'
import { greetingFor } from '@/lib/greeting'
import { AuthContext } from '@/state/auth-context'
import { ChatContext, useChat } from '@/state/chat-context'
import { TerminalContext } from '@/state/terminal-context'
import { ARRIVED_MS, createPageSlide, pageSlides } from './page-slide'
import { PhoneCircleButton } from './phone-controls'
import { PhoneListDock, type ListSearch } from './PhoneListDock'

/** A viewport this much shorter than it was at rest has a keyboard on it. */
const KEYBOARD_MIN = 80
/** Longest wait for the keyboard to go before the page leaves without it. */
const KEYBOARD_AWAY_MS = 280

function viewportHeight() {
  return window.visualViewport?.height ?? window.innerHeight
}

type PhoneNewChatProps = {
  search: ListSearch
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * New Chat on the list pages (DESIGN.md → Phone → New Chat). Shut, it shows the search and new-chat controls at the bottom of
 * the list. A tap slides the page in from the right, as every chat comes in (`createPageSlide`), and once it has
 * arrived the message takes focus and the keyboard rises: one movement after the other. Closing is the reverse:
 * the keyboard goes, then the page. It is not a route of its own because iOS opens the keyboard only for a focus
 * that comes from a tap, at once or on a timer the tap set.
 *
 * The page takes a history entry, so the system Back closes it. Sending opens the chat in that entry's place
 * (`useSessionRoute`), so Back from the chat is the list. `#/new` (More → New chat) shows the same page through
 * `ChatView`, from the same parts.
 */
export function PhoneNewChat({ open, onOpenChange, search }: PhoneNewChatProps) {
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
  const rootRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const underRef = useRef<HTMLDivElement>(null)
  const overRef = useRef<HTMLDivElement>(null)
  const wasOpenedRef = useRef(open)
  const [slide] = useState(createPageSlide)
  const beforeRef = useRef<ReturnType<typeof slide.before>>(null)
  const focusTimer = useRef(0)
  /** The viewport's height with no keyboard, read as the page opens. */
  const restHeight = useRef(0)
  /** Stops waiting for the keyboard; set while the page is on its way out. */
  const stopWaiting = useRef<(() => void) | null>(null)

  useSheetHistory(NEW_CHAT_STATE, open, (depth, event) => {
    // Deeper entries belong to a sheet opened from the composer.
    if (depth > 0) return
    // After an iOS edge swipe the browser has already played the way back: just be gone.
    if (event && browserAnimated(event)) shut({ still: true })
    else closePage()
  })

  /** Snapshot the outgoing dock before swapping search and compose. */
  function prepare(opening: boolean) {
    const root = rootRef.current
    if (!root || !pageRef.current || !dockRef.current || !underRef.current || !overRef.current) return
    const layers = {
      list: root.parentElement?.querySelector<HTMLElement>('[data-phone-list-behind]') ?? null,
      page: pageRef.current,
      dock: dockRef.current,
      under: underRef.current,
      over: overRef.current,
    }
    beforeRef.current = slide.before(layers, opening)
    root.dataset.instant = ''
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.instant))
  }

  useLayoutEffect(() => {
    if (open) wasOpenedRef.current = true
    const before = beforeRef.current
    beforeRef.current = null
    if (before) slide.play(before)
  }, [open, slide])

  useEffect(
    () => () => {
      slide.stop()
      stopWaiting.current?.()
      window.clearTimeout(focusTimer.current)
    },
    [slide],
  )

  function openPage() {
    stopWaiting.current?.()
    // A search can still have the keyboard up when the pencil is tapped.
    restHeight.current = search.inset ? Math.max(smallViewportHeight(), viewportHeight()) : viewportHeight()
    prepare(true)
    flushSync(() => {
      startNewChat()
      onOpenChange(true)
    })
    focusMessage(dockRef.current?.querySelector('textarea[name="message"]') ?? null)
  }

  /**
   * Focuses the message once the page has come to rest, so the keyboard does not rise through the slide. A plain
   * timer set in the tap: iOS still counts its focus as the tap's and opens the keyboard.
   */
  function focusMessage(field: HTMLTextAreaElement | null) {
    window.clearTimeout(focusTimer.current)
    const focus = () => field?.focus({ preventScroll: true })
    if (!pageSlides(pageRef.current)) {
      focus()
      return
    }
    focusTimer.current = window.setTimeout(() => {
      // Something opened over the page in the meantime keeps the focus it took.
      if (!document.querySelector('[role="dialog"]')) focus()
    }, ARRIVED_MS)
  }

  function shut({ still = false } = {}) {
    stopWaiting.current?.()
    window.clearTimeout(focusTimer.current)
    if (still) slide.stop()
    else prepare(false)
    onOpenChange(false)
  }

  /** Puts the keyboard away first, if it is up, and then slides the page out. */
  function closePage() {
    if (stopWaiting.current) return
    window.clearTimeout(focusTimer.current)
    const active = document.activeElement
    if (active instanceof HTMLTextAreaElement && rootRef.current?.contains(active)) active.blur()
    const keyboardUp = () => restHeight.current - viewportHeight() > KEYBOARD_MIN
    const viewport = window.visualViewport
    if (!viewport || !pageSlides(pageRef.current) || !keyboardUp()) {
      shut()
      return
    }
    let frame = 0
    const onResize = () => {
      if (keyboardUp() || frame) return
      // The composer settles on the frame after the keyboard is gone.
      frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => shut())))
    }
    const timer = window.setTimeout(() => shut(), KEYBOARD_AWAY_MS)
    viewport.addEventListener('resize', onResize)
    stopWaiting.current = () => {
      stopWaiting.current = null
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      viewport.removeEventListener('resize', onResize)
    }
  }

  // Restore focus to the pencil on Close, Back or Escape.
  useEffect(() => {
    if (open || !wasOpenedRef.current) return
    const root = rootRef.current
    if (!root) return
    const active = document.activeElement
    const inside = active instanceof HTMLElement && root.contains(active)
    if (active instanceof HTMLTextAreaElement && inside) active.blur()
    if (inside || active === document.body) {
      dockRef.current?.querySelector<HTMLButtonElement>('[data-new-chat-bar]')?.focus({ preventScroll: true })
    }
  }, [open])

  const closeRef = useRef(closePage)
  useLayoutEffect(() => {
    closeRef.current = closePage
  })
  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      // The slash menu and the composer's sheets take their own Escape.
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"]')) return
      event.preventDefault()
      closeRef.current()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  return (
    <div
      ref={rootRef}
      data-phone-new-chat={open ? 'open' : 'shut'}
      className="pointer-events-none fixed inset-0 z-20 overflow-clip"
    >
      <div ref={underRef} className="absolute inset-0" />
      <div ref={pageRef} data-phone-new-chat-page="" className="absolute inset-0 flex flex-col">
        {open ? (
          <>
            <div
              aria-hidden="true"
              data-phone-composer-backdrop=""
              className="pointer-events-auto absolute inset-0 bg-background"
            />
            <div className="relative flex min-h-0 flex-1 flex-col">
              <PhoneNewChatBar onClose={closePage} />
              <PhoneNewChatGreeting />
            </div>
          </>
        ) : (
          <div className="flex-1" />
        )}
        <div
          ref={dockRef}
          data-phone-new-chat-dock=""
          className="pointer-events-auto relative shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] has-data-keyboard-open:pb-2"
        >
          {open ? (
            <ChatContext.Provider value={newChat}>
              <Composer newChatPage />
            </ChatContext.Provider>
          ) : (
            <PhoneListDock search={search} onCompose={openPage} />
          )}
        </div>
      </div>
      <div ref={overRef} className="absolute inset-0" />
    </div>
  )
}

/**
 * The page's top bar: the way back, a chevron like every pushed page's, and the computer the chat runs on beside it. It floats,
 * so the greeting has the whole height.
 */
export function PhoneNewChatBar({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  return (
    <div data-phone-new-chat-bar="" className="pointer-events-none absolute inset-x-0 top-0 z-10">
      <header className="flex items-center gap-1.5 px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))] pb-1">
        <PhoneCircleButton label="Close composer" className="pointer-events-auto" onClick={onClose}>
          <ChevronLeft className="size-5" aria-hidden="true" />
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
