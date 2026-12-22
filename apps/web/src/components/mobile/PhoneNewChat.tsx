import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Monitor, X } from 'lucide-react'
import { Composer } from '@/components/composer/Composer'
import { browserAnimated, NEW_CHAT_STATE } from '@/hooks/use-hash-route'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { greetingFor } from '@/lib/greeting'
import { cn } from '@/lib/utils'
import { AuthContext } from '@/state/auth-context'
import { ChatContext, useChat } from '@/state/chat-context'
import { TerminalContext } from '@/state/terminal-context'
import { PhoneCircleButton } from './phone-controls'

/** How long the page takes to leave, with a little to spare: then its background and greeting unmount. */
const CLOSE_MS = 350

type PhoneNewChatProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * New Chat on the list pages (DESIGN.md → Phone → New Chat). Shut, it is only the composer's row at the bottom of
 * the list. A tap on it grows that same composer into its card while the page fades in behind it: Close, the
 * greeting, and where the chat runs. It is not a route of its own because iOS opens the keyboard only for a field
 * that is already on the page and focused inside the tap; the message here is one element throughout.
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
  if (open && !shown) setShown(true)

  useSheetHistory(NEW_CHAT_STATE, open, (depth, event) => {
    // Deeper entries belong to a sheet opened from the composer.
    if (depth > 0) return
    if (event && browserAnimated(event)) {
      setInstant(true)
      setShown(false)
    }
    onOpenChange(false)
  })

  useEffect(() => {
    if (open || !shown) return
    const timer = window.setTimeout(() => setShown(false), CLOSE_MS)
    return () => window.clearTimeout(timer)
  }, [open, shown])

  // Closed by Back or Escape the message still has focus, and with it the keyboard.
  useEffect(() => {
    if (open) return
    const active = document.activeElement
    if (active instanceof HTMLTextAreaElement && active.closest('[data-phone-new-chat]')) active.blur()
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
    setInstant(false)
    startNewChat()
    onOpenChange(true)
  }

  return (
    <div
      data-phone-new-chat={open ? 'open' : 'shut'}
      className={cn('pointer-events-none fixed inset-0 z-20 flex flex-col', instant && '[&_*]:transition-none!')}
    >
      {shown ? (
        <div
          aria-hidden="true"
          data-phone-composer-backdrop={open ? '' : undefined}
          className={cn(
            'absolute inset-0 bg-background transition-opacity duration-300 ease-(--ease-continuity) motion-reduce:duration-150 starting:opacity-0',
            open ? 'pointer-events-auto opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
      {shown ? (
        <div
          inert={open ? undefined : true}
          className={cn(
            'relative flex min-h-0 flex-1 flex-col transition-[opacity,translate] duration-300 ease-(--ease-continuity) motion-reduce:translate-y-0 motion-reduce:duration-150 starting:translate-y-3 starting:opacity-0',
            open ? 'translate-y-0 opacity-100 delay-75' : 'translate-y-3 opacity-0',
          )}
        >
          <PhoneNewChatBar onClose={() => onOpenChange(false)} />
          <PhoneNewChatGreeting />
        </div>
      ) : (
        <div className="flex-1" />
      )}
      <div className="pointer-events-auto relative shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] has-data-keyboard-open:pb-2">
        <ChatContext.Provider value={newChat}>
          <Composer newChatPage={{ open, shown, onOpen: openPage }} />
        </ChatContext.Provider>
      </div>
    </div>
  )
}

/** The page's top bar: Close, on the left like every sheet's. It floats, so the greeting has the whole height. */
export function PhoneNewChatBar({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  return (
    <div data-phone-new-chat-bar="" className="pointer-events-none absolute inset-x-0 top-0 z-10">
      <header className="flex px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))] pb-1">
        <PhoneCircleButton label="Close composer" className="pointer-events-auto" onClick={onClose}>
          <X className="size-5" aria-hidden="true" />
        </PhoneCircleButton>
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
 * The computer a new chat runs on, as the first pill above the composer; nothing on a standalone desk, which has
 * only itself. It names the open host and does not switch it, so it has no chevron and is not a button.
 */
export function PhoneHostPill() {
  const terminals = useContext(TerminalContext)
  if (!terminals?.hub || !terminals.current) return null
  return (
    <span className="inline-flex h-9 max-w-40 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-subhead text-muted-foreground">
      <Monitor className="size-4 shrink-0" aria-hidden="true" />
      <span className="truncate">{terminals.current.label}</span>
    </span>
  )
}
