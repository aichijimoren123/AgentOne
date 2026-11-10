import type { Message, ToolDecision } from '@/types'
import { AssistantMessage } from './AssistantMessage'
import { ToolCallCard } from './ToolCallCard'
import { UserMessage } from './UserMessage'

type MessageItemProps = {
  message: Message
  onDecide: (toolId: string, decision: ToolDecision) => Promise<void>
}

/** Picks the renderer for a message by role. */
export function MessageItem({ message, onDecide }: MessageItemProps) {
  switch (message.role) {
    case 'user':
      return <UserMessage content={message.content} />
    case 'assistant':
      return <AssistantMessage content={message.content} streaming={message.status === 'streaming'} />
    case 'tool':
      return <ToolCallCard message={message} onDecide={onDecide} />
  }
}
