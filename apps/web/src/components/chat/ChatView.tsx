import { Composer } from '@/components/composer/Composer'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { ChatColumn } from './ChatColumn'
import { MessageList } from './MessageList'

/**
 * An empty chat shows the composer centered on the page; once there are messages it docks at the bottom.
 * The composer keeps the same position in the tree so the draft survives that switch.
 */
export function ChatView() {
  const { activeSessionId, messages, messagesLoaded } = useChat()
  const isEmpty = messagesLoaded && messages.length === 0

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {isEmpty ? null : <MessageList key={activeSessionId ?? 'new'} />}
      {/* A new chat's composer sits in a narrower column, like a search box; in a thread it spans the reading column. */}
      <ChatColumn className={cn('shrink-0', isEmpty ? 'my-auto max-w-[640px] pb-[10vh]' : 'pt-1 pb-1.5')}>
        <Composer />
      </ChatColumn>
    </div>
  )
}
