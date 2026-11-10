import { useEffect, useRef, type ReactNode } from 'react'
import { Folder, GitCompare, SquareTerminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatClock } from '@/lib/format'
import { useDesk } from '@/state/desk'
import type { Message, SurfaceId } from '@/types'
import { Markdown } from './Markdown'

const roleOrder = { user: 0, assistant: 1, tool: 2 } as const

export function Transcript() {
  const { messages, selected, decide } = useDesk()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)

  useEffect(() => {
    const node = scrollerRef.current
    if (!node || !stickRef.current) return
    node.scrollTop = node.scrollHeight
  }, [messages])

  const ordered = [...messages].sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
    return roleOrder[a.role] - roleOrder[b.role]
  })

  if (!selected) {
    return (
      <div className="transcript-scroll">
        <div className="transcript">
          <p className="empty-note">No session is selected.</p>
        </div>
      </div>
    )
  }

  return (
    <div
      className="transcript-scroll"
      ref={scrollerRef}
      onScroll={(event) => {
        const node = event.currentTarget
        stickRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80
      }}
    >
      <div className="transcript">
        {messages.length === 0 ? (
          <p className="empty-note">
            {selected.engine === 'pi'
              ? 'No messages yet. Pi can read the workspace without asking. bash, write, and edit stay blocked until you approve that exact call. The working directory does not confine the process.'
              : 'No messages yet. This is the mock agent, not Pi. It will pause on a simulated shell call until you approve or deny it.'}
          </p>
        ) : (
          ordered.map((message) =>
            message.role === 'tool' ? (
              <ToolCard key={message.id} message={message} onDecide={(decision) => void decide(message.id, decision)} />
            ) : (
              <article key={message.id} className="message">
                <div className="message-meta">
                  <strong>{message.role === 'user' ? 'You' : selected.engine === 'pi' ? 'Pi' : 'Desk Mock'}</strong>
                  <time dateTime={new Date(message.createdAt).toISOString()}>{formatClock(message.createdAt)}</time>
                </div>
                {message.role === 'user' ? (
                  <p className="user-copy">{message.content}</p>
                ) : (
                  <Markdown text={message.content || ' '} streaming={message.status === 'streaming'} />
                )}
              </article>
            ),
          )
        )}
      </div>
      <div className="float-actions" role="toolbar" aria-label="Project actions">
        <FloatButton surface="files" label="Files">
          <Folder />
        </FloatButton>
        <FloatButton surface="terminal" label="Terminal">
          <SquareTerminal />
        </FloatButton>
        <FloatButton surface="diff" label="Diff">
          <GitCompare />
        </FloatButton>
      </div>
    </div>
  )
}

function FloatButton({
  surface,
  label,
  children,
}: {
  surface: SurfaceId
  label: string
  children: ReactNode
}) {
  const { openSurface, surface: current } = useDesk()
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            className={current === surface ? 'float-btn is-on' : 'float-btn'}
            aria-label={label}
            onClick={() => openSurface(surface)}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function ToolCard({
  message,
  onDecide,
}: {
  message: Message
  onDecide: (decision: 'approve' | 'deny') => void
}) {
  const awaiting = message.toolStatus === 'pending' && message.toolPhase !== 'executing'
  const executing = message.toolStatus === 'pending' && message.toolPhase === 'executing'
  const state = message.toolStatus === 'approved'
    ? 'Approved'
    : message.toolStatus === 'denied'
      ? 'Denied'
      : executing
        ? 'Running'
        : 'Waiting for approval'
  const exact = message.toolInput ? JSON.stringify(message.toolInput, null, 2) : message.toolName ?? 'tool'
  return (
    <article
      className={`tool-card message ${message.toolStatus === 'denied' ? 'is-denied' : ''} ${message.toolStatus === 'approved' ? 'is-approved' : ''} ${executing ? 'is-running' : ''}`}
      aria-live="polite"
    >
      <div className="tool-head">
        <span>{message.toolName ?? 'Tool'}</span>
        <span className="tool-state">{state}</span>
      </div>
      <pre className="tool-command">{exact}</pre>
      {awaiting ? (
        <div className="tool-actions">
          <Button type="button" variant="outline" onClick={() => onDecide('deny')}>
            Deny
          </Button>
          <Button type="button" onClick={() => onDecide('approve')}>
            Approve once
          </Button>
        </div>
      ) : null}
      {executing ? <p className="tool-foot">This call was approved and is running. Approval does not cover a later call.</p> : null}
      {message.toolStatus === 'approved' && message.content ? <pre className="tool-output">{message.content}</pre> : null}
      {message.toolStatus === 'denied' ? <p className="tool-foot">{message.content || 'The tool was not run.'}</p> : null}
      {awaiting ? <p className="tool-foot">Nothing starts until you approve this exact invocation.</p> : null}
    </article>
  )
}
