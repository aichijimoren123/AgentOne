import { useState } from 'react'
import { SquareTerminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Message, ToolDecision, ToolStatus } from '@/types'

type ToolCallCardProps = {
  message: Message
  onDecide: (toolId: string, decision: ToolDecision) => Promise<void>
}

/** A shell command the agent wants to run. It waits for an explicit approve or deny. */
export function ToolCallCard({ message, onDecide }: ToolCallCardProps) {
  const [deciding, setDeciding] = useState(false)
  const status: ToolStatus = message.toolStatus ?? 'pending'
  const command = message.toolInput?.command ?? message.toolName ?? 'shell'
  const cwd = message.toolInput?.cwd

  async function decide(decision: ToolDecision) {
    setDeciding(true)
    try {
      await onDecide(message.id, decision)
    } finally {
      setDeciding(false)
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card text-sm">
      <div className="flex items-center gap-2 px-3.5 pt-3 text-xs text-muted-foreground">
        <SquareTerminal className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium text-foreground/80">Shell</span>
        {cwd ? <span className="min-w-0 truncate font-mono">{cwd}</span> : null}
        <StatusLabel status={status} />
      </div>

      <pre className="overflow-x-auto px-3.5 py-2.5 font-mono text-[13px]">
        <span className="text-muted-foreground select-none">$ </span>
        {command}
      </pre>

      {status === 'approved' && message.content ? (
        <pre className="max-h-64 overflow-auto border-t bg-muted/60 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-muted-foreground">
          {message.content}
        </pre>
      ) : null}

      {status === 'pending' ? (
        <div className="flex items-center gap-2 border-t px-3.5 py-2.5">
          <p className="flex-1 text-xs text-muted-foreground">Nothing runs until you approve.</p>
          <Button type="button" variant="outline" size="sm" disabled={deciding} onClick={() => void decide('deny')}>
            Deny
          </Button>
          <Button type="button" size="sm" disabled={deciding} onClick={() => void decide('approve')}>
            Approve
          </Button>
        </div>
      ) : null}
    </div>
  )
}

const STATUS: Record<ToolStatus, { label: string; dot: string }> = {
  pending: { label: 'Waiting for approval', dot: 'bg-amber-500' },
  approved: { label: 'Approved', dot: 'bg-emerald-500' },
  denied: { label: 'Denied', dot: 'bg-foreground/30' },
}

function StatusLabel({ status }: { status: ToolStatus }) {
  const { label, dot } = STATUS[status]
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      <span aria-hidden="true" className={cn('size-1.5 rounded-full', dot)} />
      {label}
    </span>
  )
}
