import { Bubble, BubbleContent } from '@/components/ui/bubble'
import type { Message } from '@/types'
import { SentAttachments } from './ImageAttachments'

/** Your message: any attached images above a soft gray bubble on the right. */
export function UserMessage({ message }: { message: Message }) {
  const text = message.content.trim()
  return (
    <>
      <SentAttachments attachments={message.attachments} className="max-w-[85%] self-end" />
      {text ? (
        <Bubble variant="muted" align="end" className="max-w-[85%]">
          <BubbleContent className="rounded-[18px] bg-bubble px-4 py-2.5 text-[14px] leading-[22px] whitespace-pre-wrap">
            {message.content}
          </BubbleContent>
        </Bubble>
      ) : null}
    </>
  )
}
