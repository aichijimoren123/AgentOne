import { GitFork } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useChat } from '@/state/chat-context'
import { useCan } from '@/state/runtimes'

/**
 * "Fork chat" in the phone chat bar's More menu (a desktop forks from under a reply): a new chat with this one's history up
 * to its latest finished turn, opened at once. A refusal (nothing to fork yet) shows in the toast.
 */
export function ForkChatItem({ className }: { className?: string }) {
  const { activeSession, forkChat, notify } = useChat()
  const canFork = useCan(activeSession, 'fork')
  if (!canFork) return null
  return (
    <DropdownMenuItem
      className={className}
      disabled={!activeSession}
      onClick={() => void forkChat().catch((reason) => notify(errorMessage(reason, 'Could not fork this chat.')))}
    >
      <GitFork aria-hidden="true" />
      Fork chat
    </DropdownMenuItem>
  )
}
