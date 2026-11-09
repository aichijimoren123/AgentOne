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
            No messages yet. Ask the mock agent to run a check. It will pause on the shell call until you approve
            or deny it.
          </p>
        ) : (
          ordered.map((message) =>
            message.role === 'tool' ? (
              <ToolCard key={message.id} message={message} onDecide={(decision) => void decide(message.id, decision)} />
            ) : (
              <article key={message.id} className="message">
                <div className="message-meta">
                  <strong>{message.role === 'user' ? 'You' : 'Desk Mock'}</strong>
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
  const pending = message.toolStatus === 'pending'
  const state = message.toolStatus === 'approved' ? 'Approved' : message.toolStatus === 'denied' ? 'Denied' : 'Waiting'
  return (
    <article
      className={`tool-card message ${message.toolStatus === 'denied' ? 'is-denied' : ''} ${message.toolStatus === 'approved' ? 'is-approved' : ''}`}
      aria-live="polite"
    >
      <div className="tool-head">
        <span>Shell</span>
        <span className="tool-state">{state}</span>
      </div>
      <pre className="tool-command">{message.toolInput?.command ?? message.toolName ?? 'shell'}</pre>
      {message.toolInput?.cwd ? <p className="tool-cwd">{message.toolInput.cwd}</p> : null}
      {pending ? (
        <div className="tool-actions">
          <Button type="button" variant="outline" onClick={() => onDecide('deny')}>
            Deny
          </Button>
          <Button type="button" onClick={() => onDecide('approve')}>
            Approve
          </Button>
        </div>
      ) : null}
      {message.toolStatus === 'approved' && message.content ? <pre className="tool-output">{message.content}</pre> : null}
      {message.toolStatus === 'denied' ? <p className="tool-foot">The command was not run.</p> : null}
      {pending ? <p className="tool-foot">Nothing starts on this machine until you approve.</p> : null}
    </article>
  )
}
