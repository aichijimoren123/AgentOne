import { useMemo } from 'react'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { orderMessages } from '@/lib/transcript'
import { useChat } from '@/state/chat-context'
import type { Message } from '@/types'
import { MessageItem } from './MessageItem'
import { ToolTrace } from './ToolTrace'
import { WorkingStatus } from './WorkingStatus'

/**
 * The transcript. Each user message anchors a turn, so a new question settles near the top and the
 * reply streams in under it; the view follows the reply while the reader stays at the bottom.
 * While the agent works, a status row sits at the end of the transcript, just above the composer.
 */
export function MessageList() {
  const { activeSessionId, activeSession, messages, messagesLoaded, decideToolCall, isWorking } = useChat()
  const rows = useMemo(() => groupRows(orderMessages(messages)), [messages])

  return (
    <MessageScrollerProvider key={activeSessionId ?? 'new'} autoScroll defaultScrollPosition="end" scrollPreviousItemPeek={48}>
      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport aria-label="Conversation">
          <MessageScrollerContent
            aria-busy={isWorking}
            className="mx-auto w-full max-w-[768px] gap-7 px-4 pt-6 pb-6"
          >
            {messagesLoaded ? (
              rows.map((row) =>
                row.kind === 'tools' ? (
                  <MessageScrollerItem key={row.tools[0].id} messageId={row.tools[0].id}>
                    <ToolTrace tools={row.tools} onDecide={decideToolCall} workspace={activeSession?.workspacePath} />
                  </MessageScrollerItem>
                ) : (
                  <MessageScrollerItem
                    key={row.message.id}
                    messageId={row.message.id}
                    scrollAnchor={row.message.role === 'user'}
                  >
                    <MessageItem message={row.message} />
                  </MessageScrollerItem>
                ),
              )
            ) : (
              <MessageScrollerItem>
                <p className="sr-only" role="status">
                  Loading conversation…
                </p>
              </MessageScrollerItem>
            )}
            {isWorking ? (
              <MessageScrollerItem messageId="working-status">
                <WorkingStatus />
              </MessageScrollerItem>
            ) : null}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton className="size-8 rounded-full border border-border-strong bg-card shadow-[0_2px_8px_rgb(0_0_0/0.06)] hover:bg-surface-subtle" />
      </MessageScroller>
    </MessageScrollerProvider>
  )
}

type Row = { kind: 'message'; message: Message } | { kind: 'tools'; tools: Message[] }

/** Back-to-back tool calls read as one trace; empty replies (text still to come) are skipped. */
function groupRows(messages: Message[]): Row[] {
  const rows: Row[] = []
  for (const message of messages) {
    if (message.role === 'tool') {
      const last = rows.at(-1)
      if (last?.kind === 'tools') last.tools.push(message)
      else rows.push({ kind: 'tools', tools: [message] })
      continue
    }
    if (message.role === 'assistant' && !message.content.trim()) continue
    rows.push({ kind: 'message', message })
  }
  return rows
}
