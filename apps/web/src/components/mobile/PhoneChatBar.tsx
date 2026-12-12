import { ChevronLeft, Copy, Ellipsis, PanelRight, SquarePen } from 'lucide-react'
import { worktreeCopies } from '@/lib/worktree'
import { copyText } from '@/lib/clipboard'
import type { ReactNode } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { MOBILE_STACK_STATE, navigate, newChatRoutePath } from '@/hooks/use-hash-route'
import { useChat } from '@/state/chat-context'
import { ForkChatItem } from '@/components/chat/ForkChatItem'
import { PhoneCircleButton } from './phone-controls'

/**
 * The phone chat page's top bar, in the same style as the session list: a circular Back, the chat's
 * title, and a circular More with New chat, Fork chat, and Tools (the side panel). Permissions are in the composer's
 * "+" sheet, beside what else goes into a message. It floats over the transcript
 * on a translucent material, so the conversation scrolls under it; a hairline shows once there is
 * content above (DESIGN.md → Phone → Chat).
 */
export function PhoneChatBar({
  onBack,
  onOpenTools,
  children,
}: {
  onBack: () => void
  onOpenTools: () => void
  /** Rendered under the bar, still above the transcript (the offline banner). */
  children?: ReactNode
}) {
  const { activeSession, startNewChat } = useChat()

  return (
    <div data-phone-chat-bar="" className="pointer-events-none absolute inset-x-0 top-0 z-10">
      <header className="phone-bar-material pointer-events-auto flex items-center gap-1 border-b border-transparent px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))] pb-1 transition-[border-color] duration-200">
        <PhoneCircleButton label="Back" onClick={onBack}>
          <ChevronLeft className="size-5" aria-hidden="true" />
        </PhoneCircleButton>
        <h1 className="min-w-0 flex-1 truncate px-1.5 text-headline text-foreground">{activeSession?.title ?? ''}</h1>
        <DropdownMenu>
          <DropdownMenuTrigger render={<PhoneCircleButton label="More" />}>
            <Ellipsis className="size-5" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem
              className="gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70"
              onClick={() => {
                startNewChat()
                navigate(newChatRoutePath(), { state: MOBILE_STACK_STATE })
              }}
            >
              <SquarePen aria-hidden="true" />
              New chat
            </DropdownMenuItem>
            <ForkChatItem className="gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70" />
            <DropdownMenuItem className="gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70" onClick={onOpenTools}>
              <PanelRight aria-hidden="true" />
              Tools
            </DropdownMenuItem>
            {/* A chat in its own worktree: its branch and how to merge it, to paste elsewhere. */}
            {activeSession?.worktree ? (
              <>
                <DropdownMenuSeparator />
                {worktreeCopies(activeSession)
                  .slice(0, 2)
                  .map((item) => (
                    <DropdownMenuItem
                      key={item.label}
                      className="gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70"
                      onClick={() => void copyText(item.text).catch(() => {})}
                    >
                      <Copy aria-hidden="true" />
                      {item.label}
                    </DropdownMenuItem>
                  ))}
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {children ? <div className="pointer-events-auto">{children}</div> : null}
    </div>
  )
}
