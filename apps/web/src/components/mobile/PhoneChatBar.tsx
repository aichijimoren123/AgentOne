import { useState } from 'react'
import {
  ChevronLeft,
  Copy,
  Ellipsis,
  Info,
  MessageCircleQuestion,
  PanelRight,
  Pencil,
  SquarePen,
  Trash2,
} from 'lucide-react'
import { worktreeCopies } from '@/lib/worktree'
import { copyText } from '@/lib/clipboard'
import { errorMessage } from '@/api/client'
import type { ReactNode } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { MOBILE_STACK_STATE, navigate, newChatRoutePath } from '@/hooks/use-hash-route'
import { openSideChat } from '@/state/side-chat'
import { useChat } from '@/state/chat-context'
import { ForkChatItem } from '@/components/chat/ForkChatItem'
import { PhoneCircleButton } from './phone-controls'
import { PhoneConfirmSheet } from './phone-form'
import { PhoneChatDetailsSheet, type ChatDetailsPage } from './PhoneChatDetailsSheet'

/**
 * The phone chat page's top bar, in the same style as the session list: a circular Back, the chat's
 * title, and a circular More: View details (the chat's branch, worktree and info, in a sheet), Rename, Fork chat,
 * New chat, Tools (the side panel), a worktree chat's copies, and Delete chat. Permissions are in the composer's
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
  const { activeSession, startNewChat, deleteSession, notify } = useChat()
  const [details, setDetails] = useState<ChatDetailsPage | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const item = 'gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70'

  return (
    <div data-phone-chat-bar="" className="pointer-events-none absolute inset-x-0 top-0 z-10">
      <header className="phone-bar-material pointer-events-auto flex touch-pinch-zoom items-center gap-1 border-b border-transparent px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))] pb-1 transition-[border-color] duration-200">
        <PhoneCircleButton label="Back" onClick={onBack}>
          <ChevronLeft className="size-5" aria-hidden="true" />
        </PhoneCircleButton>
        <h1 className="min-w-0 flex-1 truncate px-1.5 text-headline text-foreground">{activeSession?.title ?? ''}</h1>
        <DropdownMenu>
          <DropdownMenuTrigger render={<PhoneCircleButton label="More" />}>
            <Ellipsis className="size-5" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem className={item} disabled={!activeSession} onClick={() => setDetails('details')}>
              <Info aria-hidden="true" />
              View details
            </DropdownMenuItem>
            <DropdownMenuItem className={item} disabled={!activeSession} onClick={() => setDetails('rename')}>
              <Pencil aria-hidden="true" />
              Rename
            </DropdownMenuItem>
            <ForkChatItem className={item} />
            <DropdownMenuItem
              className={item}
              onClick={() => {
                startNewChat()
                navigate(newChatRoutePath(), { state: MOBILE_STACK_STATE })
              }}
            >
              <SquarePen aria-hidden="true" />
              New chat
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {activeSession ? (
              <DropdownMenuItem className={item} onClick={() => openSideChat(activeSession)}>
                <MessageCircleQuestion aria-hidden="true" />
                Side Chat
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem className={item} onClick={onOpenTools}>
              <PanelRight aria-hidden="true" />
              Tools
            </DropdownMenuItem>
            {/* A chat in its own worktree: its branch and how to merge it, to paste elsewhere. */}
            {activeSession?.worktree
              ? worktreeCopies(activeSession)
                  .slice(0, 2)
                  .map((copy) => (
                    <DropdownMenuItem
                      key={copy.label}
                      className={item}
                      onClick={() => void copyText(copy.text).catch(() => {})}
                    >
                      <Copy aria-hidden="true" />
                      {copy.label}
                    </DropdownMenuItem>
                  ))
              : null}
            {activeSession ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="gap-3 [&_svg]:size-[18px]"
                  variant="destructive"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 aria-hidden="true" />
                  Delete chat
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {children ? <div className="pointer-events-auto">{children}</div> : null}
      <PhoneChatDetailsSheet
        open={details !== null}
        page={details ?? 'details'}
        onOpenChange={(open) => {
          if (!open) setDetails(null)
        }}
      />
      {activeSession ? (
        <PhoneConfirmSheet
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          message={`“${activeSession.title}” and its transcript will be removed from Agent Desk. Workspace files are untouched.`}
          action="Delete Chat"
          busy={deleting}
          onConfirm={() => {
            const id = activeSession.id
            setDeleting(true)
            void deleteSession(id)
              .then(() => {
                setConfirmDelete(false)
                onBack()
              })
              .catch((reason) => notify(errorMessage(reason, 'Could not delete the chat.')))
              .finally(() => setDeleting(false))
          }}
        />
      ) : null}
    </div>
  )
}
