import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'

/**
 * A new chat's page on desktop: the composer waits at the bottom, where it stays once the chat starts, and the
 * space above it asks one question, naming the project the chat will start in. The project is switched on the
 * composer's tab. Phones do not show it: their new chat lifts the composer instead (DESIGN.md → Phone).
 */
export function NewChatGreeting({ className }: { className?: string }) {
  const { newChatProject } = useChat()
  return (
    <div
      data-slot="new-chat-greeting"
      className={cn('flex min-h-0 flex-1 flex-col items-center justify-center px-6 pt-[12vh]', className)}
    >
      <h1 className="max-w-full text-center text-[24px] leading-[1.35] font-normal tracking-[-0.01em] font-stretch-normal text-balance">
        What should we work on
        {newChatProject ? (
          <>
            {' in '}
            <span className="font-medium" title={newChatProject.workspacePath}>
              {newChatProject.name}
            </span>
          </>
        ) : null}
        ?
      </h1>
    </div>
  )
}
