import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { cn } from '@/lib/utils'
import type { Message } from '@/types'
import { ExpandBody } from './ExpandBody'
import { SentAttachments } from './ImageAttachments'

/**
 * Your message: any attached images above a soft gray bubble on the right. One sent while the chat
 * was answering a background event waits, dimmed, until that is done.
 */
export function UserMessage({ message }: { message: Message }) {
  const text = message.content.trim()
  const waiting = message.status === 'pending'
  return (
    <>
      <SentAttachments
        attachments={message.attachments}
        className={cn('max-w-[85%] self-end', waiting && 'opacity-60')}
      />
      {text ? (
        <Bubble variant="muted" align="end" className={cn('max-w-[85%]', waiting && 'opacity-60')}>
          <BubbleContent className="rounded-[18px] bg-bubble px-4 py-2.5 text-[15px] leading-[24px] whitespace-pre-wrap max-md:text-body max-md:leading-[1.5]">
            {message.content}
          </BubbleContent>
        </Bubble>
      ) : null}
      {waiting ? (
        <p role="status" className="self-end pr-1 text-[12px] text-muted-foreground">
          Sends when the background update finishes
        </p>
      ) : null}
      <ExpandBody message={message} />
    </>
  )
}
