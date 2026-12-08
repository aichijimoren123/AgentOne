import { ArrowDownToLine, CornerDownLeft, X } from 'lucide-react'
import type { Message, QueueDelivery } from '@/types'

/**
 * Messages sent while the agent is working, above the composer (docs/plan/lody-m1.md, L1). They are
 * not in the transcript yet (a pending user row there would cut the live turn in two), and each says
 * how it will arrive: a steer goes in as soon as the running step finishes, a follow-up after the turn.
 */

/** A row the strip can show. */
export type QueuedMessage = Pick<Message, 'id' | 'content' | 'queued'> & { images: number }

const MAX_SHOWN = 3

/**
 * The strip's list: steers first (they arrive sooner), then follow-ups, each in the order sent. That is
 * also the order pi delivers them in, so the list reads top to bottom like the turn will.
 */
export function queuedFor(messages: readonly Message[]): QueuedMessage[] {
  const queued = messages.filter(
    (message): message is Message & { queued: QueueDelivery } =>
      message.queued === 'steer' || message.queued === 'followUp',
  )
  const of = (delivery: QueueDelivery) =>
    queued
      .filter((message) => message.queued === delivery)
      .map((message) => ({
        id: message.id,
        content: message.content,
        queued: delivery,
        images: message.attachments.length,
      }))
  return [...of('steer'), ...of('followUp')]
}

export function QueuedMessages({
  messages,
  onWithdraw,
}: {
  messages: readonly Message[]
  onWithdraw: (message: QueuedMessage) => void
}) {
  const queued = queuedFor(messages)
  if (queued.length === 0) return null
  const shown = queued.slice(0, MAX_SHOWN)
  const hidden = queued.length - shown.length

  return (
    <ul data-slot="queued-messages" aria-label="Messages waiting to be sent" className="mb-1.5 space-y-1">
      {shown.map((message) => (
        <li
          key={message.id}
          className="flex items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5 text-[12px] text-muted-foreground"
        >
          <span aria-hidden className="shrink-0 text-foreground/45 [&_svg]:size-3.5">
            {message.queued === 'steer' ? <CornerDownLeft /> : <ArrowDownToLine />}
          </span>
          <span className="min-w-0 flex-1 truncate">{message.content || `${message.images} images`}</span>
          {message.images > 0 && message.content ? <span className="shrink-0">+{message.images}</span> : null}
          <span className="shrink-0">{message.queued === 'steer' ? 'as soon as it can' : 'after this turn'}</span>
          <button
            type="button"
            aria-label="Take this message back"
            className="shrink-0 rounded p-0.5 text-foreground/45 hover:bg-foreground/8 hover:text-foreground [&_svg]:size-3.5"
            onClick={() => onWithdraw(message)}
          >
            <X />
          </button>
        </li>
      ))}
      {hidden > 0 ? <li className="px-2.5 text-[12px] text-muted-foreground">{hidden} more waiting</li> : null}
    </ul>
  )
}
