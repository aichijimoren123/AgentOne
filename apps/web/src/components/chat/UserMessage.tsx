import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { isFileAttachment } from '@/lib/attachments'
import { cn } from '@/lib/utils'
import type { Message } from '@/types'
import { SideQuestion } from './SideQuestion'
import { ExpandBody } from './ExpandBody'
import { SentFiles } from './FileAttachments'
import { SentAttachments } from './ImageAttachments'

/**
 * Your message: any attached images, then any files, above a soft gray bubble on the right. One sent while the chat
 * was answering a background event waits, dimmed, until that is done.
 */
export function UserMessage({ message }: { message: Message }) {
  const text = message.content.trim()
  const waiting = message.status === 'pending'
  const dimmed = waiting || Boolean(message.blocked)
  const files = message.attachments.filter(isFileAttachment)
  const images = files.length ? message.attachments.filter((item) => !isFileAttachment(item)) : message.attachments
  return (
    <>
      <SentAttachments attachments={images} className={cn('max-w-[85%] self-end', dimmed && 'opacity-60')} />
      <SentFiles files={files} className={cn('max-w-[85%] self-end', dimmed && 'opacity-60')} />
      {text ? (
        <div className="flex min-w-0 justify-end items-center gap-1">
          {!dimmed && (
            <SideQuestion
              message={message}
              className="hoverable:opacity-0 hoverable:group-hover/message:opacity-100 focus-visible:opacity-100"
            />
          )}
          <Bubble variant="muted" align="end" className={cn('max-w-[85%]', dimmed && 'opacity-60')}>
            <BubbleContent className="rounded-[18px] bg-bubble px-4 py-2.5 text-(length:--prose-size) leading-[1.6] whitespace-pre-wrap max-md:leading-[1.5]">
              {message.content}
            </BubbleContent>
          </Bubble>
        </div>
      ) : null}
      {waiting ? (
        <p role="status" className="self-end pr-1 text-[12px] text-muted-foreground">
          Sends when the background update finishes
        </p>
      ) : null}
      {message.blocked ? (
        <p role="status" className="self-end pr-1 text-[12px] text-destructive">
          Blocked by {message.blocked.plugin}
          {message.blocked.reason ? `: ${message.blocked.reason}` : ''}
        </p>
      ) : null}
      <ExpandBody message={message} className="-mt-1 ml-0 self-end touch:mt-0" />
    </>
  )
}
