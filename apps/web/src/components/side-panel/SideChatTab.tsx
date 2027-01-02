import { memo, useCallback, useEffect, useLayoutEffect, useRef, type FormEvent, type MouseEvent } from 'react'
import { MessageCircleQuestion, Quote, X } from 'lucide-react'
import { Markdown } from '@/components/chat/Markdown'
import { IconButton } from '@/components/common/IconButton'
import { COMPOSER_ACTION_CLASS, COMPOSER_MESSAGE_CLASS, focusFromGap } from '@/components/composer/composer-card'
import { enterSends, TOUCH_KEYBOARD_QUERY } from '@/components/composer/composer-keys'
import { ComposerCard } from '@/components/composer/ComposerCard'
import { PHONE_MESSAGE_CLASS } from '@/components/composer/phone-composer'
import { PhoneComposerSurface } from '@/components/composer/PhoneComposerSurface'
import { SendStopButton } from '@/components/composer/SendStopButton'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { useKeyboardDismissed, useKeyboardInset } from '@/hooks/use-keyboard-inset'
import { useStillFocus } from '@/hooks/use-still-focus'
import { useMediaQuery } from '@/hooks/use-media-query'
import { plainText } from '@/lib/plain-text'
import { composerDraftKey } from '@/state/composer-draft-store'
import { usePrefs } from '@/state/prefs'
import { useSideDrafts, type SideQuote } from '@/state/side-chat'
import type { Session } from '@/types'
import { useSideComposer, useSideThread, type SideTurn } from './side-chat-data'

/** Quoted text is a snapshot: a live reply can grow or be folded away after the question is sent. */
function QuotedMessage({ quote, remove }: { quote: SideQuote; remove?: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground max-md:text-subhead">
      <Quote className="size-3.5 shrink-0" aria-hidden="true" />
      <blockquote className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" title={quote.text}>
        <span className="font-medium">{quote.role === 'user' ? 'You' : 'Agent'}: </span>
        {plainText(quote.text, 240) || quote.text}
      </blockquote>
      {remove && (
        <IconButton className="touch:size-11" label="Remove quote" onClick={remove}>
          <X />
        </IconButton>
      )}
    </div>
  )
}

const Exchange = memo(function Exchange({ turn }: { turn: SideTurn }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Bubble variant="muted" align="end" className="max-w-[90%]">
        <BubbleContent className="rounded-[18px] bg-bubble px-4 py-2.5 text-(length:--prose-size) leading-[1.6] wrap-anywhere max-md:text-body">
          {turn.quote && (
            <div className="mb-2 border-b border-border pb-2">
              <QuotedMessage quote={turn.quote} />
            </div>
          )}
          <span className="whitespace-pre-wrap">{turn.question}</span>
        </BubbleContent>
      </Bubble>
      {turn.answer ? (
        <Markdown text={turn.answer} streaming={turn.running} />
      ) : turn.running ? (
        <p role="status" className="text-sm text-muted-foreground max-md:text-subhead">
          Thinking…
        </p>
      ) : null}
      {turn.error && (
        <p role="status" className="text-sm text-muted-foreground max-md:text-subhead">
          {turn.error}
        </p>
      )}
    </div>
  )
})

/**
 * The active chat owns the thread, including in a panel shared by several chats in the same project. The thread and
 * the box are drawn apart: a letter typed leaves the answers alone, and an answer being written leaves the box alone.
 */
export const SideChatTab = memo(function SideChatTab({
  session,
  terminalId,
  isDesktop,
  model,
}: {
  session: Session
  terminalId: string | null
  isDesktop: boolean
  /** The main chat's model, which answers here too. */
  model: string | null
}) {
  const { turns, connected } = useSideThread(session.id)
  const last = turns?.at(-1)
  const draftKey = composerDraftKey(terminalId, session.id)
  const viewport = useRef<HTMLDivElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const keyboard = useKeyboardInset(!isDesktop)
  const followEnd = useCallback(() => {
    follow.current = true
  }, [])

  // Markdown grows after the tokens arrive. Leave someone reading earlier answers alone.
  useLayoutEffect(() => {
    const node = viewport.current!
    const observer = new ResizeObserver(() => {
      if (follow.current) node.scrollTop = node.scrollHeight
    })
    observer.observe(node)
    observer.observe(feed.current!)
    return () => observer.disconnect()
  }, [])

  return (
    <section
      aria-label="Side Chat"
      className="flex min-h-0 flex-1 flex-col"
      style={keyboard ? { paddingBottom: keyboard } : undefined}
    >
      <div
        ref={viewport}
        className="scrollbar-thin min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48
        }}
      >
        <div ref={feed} className="mx-auto flex min-h-full max-w-chat flex-col gap-7 px-4 py-5">
          {!turns ? (
            <p role="status" className="text-sm text-muted-foreground max-md:text-subhead">
              Connecting…
            </p>
          ) : turns.length ? (
            <div role="log" aria-label="Side conversation" className="flex flex-col gap-7" aria-busy={last?.running}>
              {turns.map((turn) => (
                <Exchange key={turn.id} turn={turn} />
              ))}
            </div>
          ) : (
            <EmptyThread draftKey={draftKey} />
          )}
        </div>
      </div>
      <SideComposer
        sessionId={session.id}
        draftKey={draftKey}
        model={model}
        isDesktop={isDesktop}
        ready={turns !== null}
        connected={connected}
        runningId={last?.running ? last.id : null}
        onSend={followEnd}
      />
    </section>
  )
})

function EmptyThread({ draftKey }: { draftKey: string }) {
  const quoting = useSideDrafts((state) => state.drafts[draftKey]?.quote !== undefined)
  return (
    <div className="m-auto flex max-w-72 flex-col items-center gap-2 text-center text-sm text-muted-foreground max-md:text-subhead">
      <MessageCircleQuestion aria-hidden="true" className="mb-1 size-6" strokeWidth={1.6} />
      <h2 className="text-base font-medium text-foreground max-md:text-headline">
        {quoting ? 'What would you like to clarify?' : 'Ask a side question'}
      </h2>
      <p>Side Chat can see recent messages. It won’t interrupt the main chat or change your files.</p>
    </div>
  )
}

/** The chat's own composer card, with only what a side question has: the message, a quote, and send or stop. */
const SideComposer = memo(function SideComposer({
  isDesktop,
  onSend,
  ...thread
}: Parameters<typeof useSideComposer>[0] & { isDesktop: boolean; onSend: () => void }) {
  const { draft, problem, busy, canSend, send, stop, setText, removeQuote } = useSideComposer(thread)
  const input = useRef<HTMLTextAreaElement>(null)
  const sendKey = usePrefs((state) => state.sendKey)
  const touch = useMediaQuery(TOUCH_KEYBOARD_QUERY)
  useAutosizeTextarea(input, draft.text)
  useKeyboardDismissed(!isDesktop, () => input.current?.blur())
  const stillFocus = useStillFocus()

  useEffect(() => {
    if (isDesktop) input.current?.focus({ preventScroll: true })
  }, [isDesktop, draft.quote])

  const placeholder = draft.quote ? 'Ask about this message…' : 'Ask in Side Chat…'
  const quote = draft.quote ? (
    <div className="mb-2 border-b border-border-subtle pb-1">
      <QuotedMessage quote={draft.quote} remove={removeQuote} />
    </div>
  ) : null
  const field = (
    <textarea
      data-slot="composer-input"
      ref={input}
      aria-label="Side Chat message"
      placeholder={placeholder}
      value={draft.text}
      onChange={(e) => setText(e.target.value)}
      rows={2}
      maxLength={8000}
      enterKeyHint={touch ? 'enter' : 'send'}
      onKeyDown={(e) => {
        if (enterSends(e.nativeEvent, touch, sendKey)) {
          e.preventDefault()
          e.currentTarget.form?.requestSubmit()
        }
      }}
      {...(isDesktop ? {} : stillFocus)}
      className={isDesktop ? COMPOSER_MESSAGE_CLASS : PHONE_MESSAGE_CLASS}
    />
  )
  const button = (
    <SendStopButton
      className={isDesktop ? COMPOSER_ACTION_CLASS : 'size-8 rounded-full border-0'}
      canSend={canSend}
      showStop={thread.runningId !== null}
      stopping={busy}
      onStop={() => void stop()}
      sendLabel="Send side question"
      stopLabel="Stop Side Chat"
    />
  )
  const form = {
    'aria-label': 'Side question',
    onClick: (event: MouseEvent<HTMLFormElement>) => focusFromGap(event, input.current),
    onSubmit: (event: FormEvent) => {
      event.preventDefault()
      if (!canSend) return
      onSend()
      input.current?.focus({ preventScroll: true })
      void send()
    },
  }
  return (
    <div className="mx-auto w-full max-w-chat px-3 pb-3">
      {problem && (
        <p role="alert" className="mb-2 px-1 text-sm text-destructive max-md:text-subhead">
          {problem}
        </p>
      )}
      {isDesktop ? (
        <ComposerCard
          {...form}
          message={
            <>
              {quote}
              {field}
            </>
          }
          toolbar={
            <>
              <div data-focus-text className="min-w-0 flex-1" />
              {button}
            </>
          }
        />
      ) : (
        <PhoneComposerSurface
          {...form}
          expanded
          placeholder={placeholder}
          onOpen={() => input.current?.focus({ preventScroll: true })}
          top={quote}
          message={field}
          sendButton={button}
        />
      )}
    </div>
  )
})
