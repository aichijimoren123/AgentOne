import { useMemo } from 'react'
import { ArrowDown } from 'lucide-react'
import { useStickToBottom } from '@/hooks/use-stick-to-bottom'
import { orderMessages } from '@/lib/transcript'
import { useChat } from '@/state/chat-context'
import { ChatColumn } from './ChatColumn'
import { MessageItem } from './MessageItem'

/** Text fades out under the header and above the composer instead of being cut off. */
const EDGE_FADE =
  '[mask-image:linear-gradient(to_bottom,transparent,#000_24px,#000_calc(100%-40px),transparent)]'

export function MessageList() {
  const { activeSessionId, messages, messagesLoaded, decideToolCall } = useChat()
  const ordered = useMemo(() => orderMessages(messages), [messages])
  const { ref, onScroll, atBottom, scrollToBottom } = useStickToBottom<HTMLDivElement>(messages, activeSessionId)

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={ref} onScroll={onScroll} aria-label="Conversation" className={`min-h-0 flex-1 overflow-y-auto ${EDGE_FADE}`}>
        <ChatColumn className="flex flex-col gap-7 pt-6 pb-12">
          {messagesLoaded ? (
            ordered.map((message) => <MessageItem key={message.id} message={message} onDecide={decideToolCall} />)
          ) : (
            <p className="sr-only" role="status">
              Loading conversation…
            </p>
          )}
        </ChatColumn>
      </div>
      {atBottom ? null : (
        <button
          type="button"
          aria-label="Jump to latest"
          onClick={scrollToBottom}
          className="absolute bottom-2 left-1/2 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border bg-card text-foreground/70 shadow-[0_1px_4px_rgb(0_0_0/0.08)] transition-colors hover:text-foreground"
        >
          <ArrowDown className="size-4" />
        </button>
      )}
    </div>
  )
}
