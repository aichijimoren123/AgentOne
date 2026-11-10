import { useMemo } from 'react'
import { useStickToBottom } from '@/hooks/use-stick-to-bottom'
import { orderMessages } from '@/lib/transcript'
import { useChat } from '@/state/chat-context'
import { ChatColumn } from './ChatColumn'
import { MessageItem } from './MessageItem'

export function MessageList() {
  const { activeSessionId, messages, messagesLoaded, decideToolCall } = useChat()
  const ordered = useMemo(() => orderMessages(messages), [messages])
  const { ref, onScroll } = useStickToBottom<HTMLDivElement>(messages, activeSessionId)

  return (
    <div ref={ref} onScroll={onScroll} aria-label="Conversation" className="min-h-0 flex-1 overflow-y-auto">
      <ChatColumn className="flex flex-col gap-7 pt-4 pb-10">
        {messagesLoaded ? (
          ordered.map((message) => <MessageItem key={message.id} message={message} onDecide={decideToolCall} />)
        ) : (
          <p className="sr-only" role="status">
            Loading conversation…
          </p>
        )}
      </ChatColumn>
    </div>
  )
}
