import { memo, useState } from 'react'
import { ArrowUp, Trash2 } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { Sheet } from '@/components/common/Sheet'
import { isFileAttachment } from '@/lib/attachments'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import type { Message, QueueDelivery } from '@/types'

/**
 * Messages sent while the agent is working (docs/plan/lody-m1.md, L1). They are not in the transcript
 * yet (a pending user row there would cut the live turn in two): a "Queued N" button above the
 * composer opens a sheet that lists them. Each one waits for the end of the turn; its up arrow sends it
 * now (it goes in once the running step's tools finish), its trash deletes it.
 */

/** A row the sheet can show. */
export type QueuedMessage = Pick<Message, 'id' | 'content'> & { queued: QueueDelivery; images: number; files?: number }

/**
 * The queue in the order pi delivers it: steers first (they go in after the running step), then
 * follow-ups, each in the order sent. The sheet reads top to bottom like the turn will.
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
        images: message.attachments.filter((item) => !isFileAttachment(item)).length,
        files: message.attachments.filter(isFileAttachment).length,
      }))
  return [...of('steer'), ...of('followUp')]
}

/** What a row says when it has no text: the pictures and files it carries. */
function labelOf(message: QueuedMessage) {
  if (message.content) return message.content
  const parts: string[] = []
  if (message.images || !message.files) parts.push(message.images === 1 ? '1 image' : `${message.images} images`)
  if (message.files) parts.push(message.files === 1 ? '1 file' : `${message.files} files`)
  return parts.join(', ')
}

const NONE: Message[] = []

/** The button and its sheet, for the chat on screen. Give it the chat's id as its key: another chat starts shut. */
export function MessageQueue({ onError }: { onError: (message: string) => void }) {
  const { messages, withdrawQueued, sendQueuedNow } = useChat()
  const queued = messages.filter((message) => message.queued)
  // The transcript changes with every token. With nothing waiting, which is nearly always, that stops here.
  return (
    <Queue
      messages={queued.length ? queued : NONE}
      onSendNow={sendQueuedNow}
      onWithdraw={withdrawQueued}
      onError={onError}
    />
  )
}

const Queue = memo(function Queue({
  messages,
  onSendNow,
  onWithdraw,
  onError,
}: {
  messages: readonly Message[]
  onSendNow: (messageId: string) => Promise<unknown>
  onWithdraw: (messageId: string) => Promise<unknown>
  onError: (message: string) => void
}) {
  const [open, setOpen] = useState(false)

  /** The up arrow: it goes in once the running step's tools finish. */
  async function sendNow(messageId: string) {
    try {
      await onSendNow(messageId)
    } catch (reason) {
      onError(errorMessage(reason, 'Could not send that message now.'))
    }
  }

  /** The trash: the message is deleted, not put back in the box. */
  async function remove(messageId: string) {
    try {
      await onWithdraw(messageId)
    } catch (reason) {
      onError(errorMessage(reason, 'Could not delete that message.'))
    }
  }

  return (
    <>
      <QueuedButton messages={messages} onOpen={() => setOpen(true)} />
      <QueueSheet
        open={open}
        onOpenChange={setOpen}
        messages={messages}
        onSendNow={(id) => void sendNow(id)}
        onDelete={(id) => void remove(id)}
      />
    </>
  )
})

/** Above the composer while anything waits. Nothing is drawn when the queue is empty. */
export function QueuedButton({ messages, onOpen }: { messages: readonly Message[]; onOpen: () => void }) {
  const count = queuedFor(messages).length
  if (count === 0) return null
  return (
    <button
      type="button"
      aria-label={`Queued, ${count} ${count === 1 ? 'message' : 'messages'}`}
      aria-haspopup="dialog"
      onClick={onOpen}
      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-subhead text-foreground shadow-(--shadow-card) transition-colors select-none active:bg-foreground/12 active:duration-0 md:h-8 md:px-3 md:text-[13px]"
    >
      <span>Queued</span>
      <span className="text-muted-foreground tabular-nums">{count}</span>
    </button>
  )
}

/** The icon buttons on a row: no border, the icon-button press wash. */
const ROW_BUTTON =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors select-none active:bg-surface-active active:text-foreground active:duration-0 disabled:opacity-35 md:size-8 [&_svg]:size-5 md:[&_svg]:size-4'

export function QueueSheet({
  open,
  onOpenChange,
  messages,
  onSendNow,
  onDelete,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  messages: readonly Message[]
  onSendNow: (messageId: string) => void
  onDelete: (messageId: string) => void
}) {
  const queue = queuedFor(messages)
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Queue"
      // On a wide screen the sheet keeps to the conversation's width instead of spanning the window.
      className="mx-auto md:max-w-[640px]"
      closeLabel="Close queue"
    >
      {queue.length === 0 ? (
        // Deleting the last one keeps the sheet open: it closes only when asked to.
        <p className="px-sheet py-6 text-center text-subhead text-muted-foreground">Nothing queued</p>
      ) : (
        <ul aria-label="Queued messages" className="px-[calc(var(--sheet-inset)-4px)]">
          {queue.map((message) => {
            const label = labelOf(message)
            const next = message.queued === 'steer'
            return (
              <li key={message.id} className="flex min-h-14 items-center gap-1 border-b border-border py-1.5">
                <div className="min-w-0 flex-1 py-1 pl-1">
                  <p data-slot="queued-text" className="line-clamp-3 text-body break-words whitespace-pre-wrap">
                    {label}
                  </p>
                  {next ? <p className="mt-0.5 text-footnote text-muted-foreground">After this step</p> : null}
                </div>
                <button
                  type="button"
                  aria-label={`Send “${label}” now`}
                  title={
                    next ? 'Goes in once the running step finishes' : 'Send now: goes in once the running step finishes'
                  }
                  disabled={next}
                  onClick={() => onSendNow(message.id)}
                  className={ROW_BUTTON}
                >
                  <ArrowUp />
                </button>
                <button
                  type="button"
                  aria-label={`Delete “${label}”`}
                  onClick={() => onDelete(message.id)}
                  className={cn(ROW_BUTTON)}
                >
                  <Trash2 />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Sheet>
  )
}
