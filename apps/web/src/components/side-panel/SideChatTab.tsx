import { memo, useEffect, useLayoutEffect, useRef } from 'react'
import { MessageCircleQuestion, Quote, X } from 'lucide-react'
import { Markdown } from '@/components/chat/Markdown'
import { IconButton } from '@/components/common/IconButton'
import { enterSends, TOUCH_KEYBOARD_QUERY } from '@/components/composer/composer-keys'
import { SendStopButton } from '@/components/composer/SendStopButton'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { useKeyboardDismissed, useKeyboardInset } from '@/hooks/use-keyboard-inset'
import { useMediaQuery } from '@/hooks/use-media-query'
import { plainText } from '@/lib/plain-text'
import { useChat } from '@/state/chat-context'
import { composerDraftKey } from '@/state/composer-draft-store'
import { usePrefs } from '@/state/prefs'
import type { SideQuote } from '@/state/side-chat'
import type { Session } from '@/types'
import { useSideChat, type SideTurn } from './side-chat-data'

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

/** The active chat owns the thread, including in a panel shared by several chats in the same project. */
export function SideChatTab({
  session,
  terminalId,
  isDesktop,
}: {
  session: Session
  terminalId: string | null
  isDesktop: boolean
}) {
  const { model } = useChat()
  const chat = useSideChat(session.id, composerDraftKey(terminalId, session.id), model)
  const { draft, turns, current } = chat
  const input = useRef<HTMLTextAreaElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const sendKey = usePrefs((state) => state.sendKey)
  const touch = useMediaQuery(TOUCH_KEYBOARD_QUERY)
  const keyboard = useKeyboardInset(!isDesktop)
  useKeyboardDismissed(!isDesktop, () => input.current?.blur())

  useEffect(() => {
    if (isDesktop) input.current?.focus({ preventScroll: true })
  }, [isDesktop, draft.quote])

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

  const problem = chat.error ?? (!model ? 'Select a model in the main chat first.' : null)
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
            <div role="log" aria-label="Side conversation" className="flex flex-col gap-7" aria-busy={!!current}>
              {turns.map((turn) => (
                <Exchange key={turn.id} turn={turn} />
              ))}
            </div>
          ) : (
            <div className="m-auto flex max-w-72 flex-col items-center gap-2 text-center text-sm text-muted-foreground max-md:text-subhead">
              <MessageCircleQuestion aria-hidden="true" className="mb-1 size-6" strokeWidth={1.6} />
              <h2 className="text-base font-medium text-foreground max-md:text-headline">
                {draft.quote ? 'What would you like to clarify?' : 'Ask a side question'}
              </h2>
              <p>Side Chat can see recent messages. It won’t interrupt the main chat or change your files.</p>
            </div>
          )}
        </div>
      </div>
      <div className="mx-auto w-full max-w-chat px-3 pb-3">
        {problem && (
          <p role="alert" className="mb-2 px-1 text-sm text-destructive max-md:text-subhead">
            {problem}
          </p>
        )}
        <form
          aria-label="Side question"
          className="rounded-[22px] border border-border-strong bg-card px-3 py-2 focus-within:border-ring"
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            if (!chat.canSend) return
            follow.current = true
            input.current?.focus({ preventScroll: true })
            void chat.send()
          }}
        >
          {draft.quote && (
            <div className="mb-1 border-b border-border-subtle pb-1">
              <QuotedMessage quote={draft.quote} remove={chat.removeQuote} />
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              data-slot="composer-input"
              ref={input}
              aria-label="Side Chat message"
              placeholder={draft.quote ? 'Ask about this message…' : 'Ask in Side Chat…'}
              value={draft.text}
              onChange={(e) => chat.setText(e.target.value)}
              rows={1}
              maxLength={8000}
              enterKeyHint={touch ? 'enter' : 'send'}
              onKeyDown={(e) => {
                if (enterSends(e.nativeEvent, touch, sendKey)) {
                  e.preventDefault()
                  e.currentTarget.form?.requestSubmit()
                }
              }}
              className="field-sizing-content max-h-40 min-h-8 min-w-0 flex-1 resize-none bg-transparent py-1 pl-1 text-(length:--prose-size) leading-6 outline-none placeholder:text-muted-foreground max-md:min-h-11 max-md:py-2.5 max-md:text-body"
            />
            <SendStopButton
              className="size-8 rounded-full touch:size-11"
              canSend={chat.canSend}
              showStop={!!current}
              stopping={chat.pending}
              onStop={() => void chat.stop()}
              sendLabel="Send side question"
              stopLabel="Stop Side Chat"
            />
          </div>
        </form>
      </div>
    </section>
  )
}
