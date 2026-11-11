import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Message as MessageRow, MessageContent } from '@/components/ui/message'
import type { Message } from '@/types'
import { AssistantMessage } from './AssistantMessage'
import { UserMessage } from './UserMessage'

type MessageItemProps = {
  message: Message
}

/**
 * One transcript row for a user message or a reply. Your messages are bubbles on the right; replies
 * run full width on the left, without a bubble, so long Markdown and code read like a document.
 * Tool calls are grouped into a trace by the list (see ToolTrace).
 */
export function MessageItem({ message }: MessageItemProps) {
  switch (message.role) {
    case 'user':
      return (
        <MessageRow align="end">
          <MessageContent>
            <UserMessage message={message} />
          </MessageContent>
        </MessageRow>
      )
    case 'assistant':
      if (!message.content.trim()) return null
      return (
        <MessageRow>
          <MessageContent>
            <Bubble variant="ghost" className="w-full">
              <BubbleContent className="w-full overflow-visible">
                <AssistantMessage content={message.content} streaming={message.status === 'streaming'} />
              </BubbleContent>
            </Bubble>
          </MessageContent>
        </MessageRow>
      )
    case 'tool':
      return null
  }
}
