import { useContext } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { cn } from '@/lib/utils'
import { ChatContext } from '@/state/chat-context'
import { openSideChat } from '@/state/side-chat'
import type { Message } from '@/types'

/** Available as soon as a message has text, including while the main agent is working. */
export function SideQuestion({
  message,
  className,
  leave,
}: {
  message: Message
  className?: string
  leave?: (open: () => void) => void
}) {
  const session = useContext(ChatContext)?.activeSession
  if (!session || message.sessionId !== session.id || message.blocked || message.queued || !message.content.trim())
    return null
  const open = () => openSideChat(session, message)
  return (
    <IconButton
      label="Ask in Side Chat"
      className={cn('touch:size-11', className)}
      onClick={() => (leave ? leave(open) : open())}
    >
      <MessageCircleQuestion className="size-4" />
    </IconButton>
  )
}
