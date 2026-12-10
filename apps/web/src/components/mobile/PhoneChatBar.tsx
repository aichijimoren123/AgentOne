import { ChevronLeft, Ellipsis, PanelRight, SquarePen } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { ApprovalModeSheet } from '@/components/composer/ApprovalModePicker'
import { APPROVAL_MODE_OPTIONS } from '@/components/composer/approval-modes'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { MOBILE_STACK_STATE, navigate, newChatRoutePath } from '@/hooks/use-hash-route'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { PhoneCircleButton } from './phone-controls'

/**
 * The phone chat page's top bar, in the same style as the session list: a circular Back, the chat's
 * title, and a circular More with New chat, Tools (the side panel), and this chat's Permissions. It floats over the transcript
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
  const { activeSession, startNewChat, approvalMode, setApprovalMode } = useChat()
  const [permissionsOpen, setPermissionsOpen] = useState(false)
  const mode = APPROVAL_MODE_OPTIONS.find((option) => option.value === approvalMode) ?? APPROVAL_MODE_OPTIONS[0]
  const ModeIcon = mode.icon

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
            <DropdownMenuItem className="gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70" onClick={onOpenTools}>
              <PanelRight aria-hidden="true" />
              Tools
            </DropdownMenuItem>
            {/* Permissions belong to this chat, so they live here rather than in the composer. */}
            <DropdownMenuItem
              className="gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70"
              onClick={() => setPermissionsOpen(true)}
            >
              <ModeIcon aria-hidden="true" className={cn(mode.caution && 'text-destructive!')} />
              <span className="min-w-0 flex-1">Permissions</span>
              <span
                className={cn('shrink-0 text-subhead', mode.caution ? 'text-destructive' : 'text-muted-foreground')}
              >
                {mode.pillLabel}
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {children ? <div className="pointer-events-auto">{children}</div> : null}
      <ApprovalModeSheet
        open={permissionsOpen}
        onOpenChange={setPermissionsOpen}
        value={approvalMode}
        // If the change fails, the menu keeps showing the mode actually in effect.
        onChange={(next) => setApprovalMode(next).catch(() => {})}
      />
    </div>
  )
}
