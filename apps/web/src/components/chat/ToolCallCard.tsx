import { useState, type ReactNode } from 'react'
import {
  FilePen,
  FilePlus,
  FileText,
  FolderOpen,
  LoaderCircle,
  Search,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Message, ToolDecision, ToolInput, ToolStatus } from '@/types'

type ToolCallCardProps = {
  message: Message
  onDecide: (toolId: string, decision: ToolDecision) => Promise<void>
}

/**
 * One tool call from the agent. Calls that change the machine (bash, edit, write) arrive as
 * `pending` and wait for an explicit approve or deny; read-only calls run straight away.
 */
export function ToolCallCard({ message, onDecide }: ToolCallCardProps) {
  const [deciding, setDeciding] = useState(false)
  const status: ToolStatus = message.toolStatus ?? 'running'
  const name = message.toolName ?? 'tool'
  const input = message.toolInput ?? {}
  const { icon: Icon, label } = TOOLS[name] ?? { icon: Wrench, label: name }
  const output = message.content

  async function decide(decision: ToolDecision) {
    setDeciding(true)
    try {
      await onDecide(message.id, decision)
    } finally {
      setDeciding(false)
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card text-[13px]">
      <div className="flex items-center gap-2 px-3.5 pt-3 text-xs text-muted-foreground">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium text-foreground/80">{label}</span>
        <StatusLabel status={status} />
      </div>

      <div className="px-3.5 py-2.5">
        <ToolSummary name={name} input={input} />
      </div>

      {output && status !== 'pending' && status !== 'denied' ? (
        <ToolOutput error={status === 'error'} open={name === 'bash' || status === 'error'}>
          {output}
        </ToolOutput>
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

const TOOLS: Record<string, { icon: LucideIcon; label: string }> = {
  bash: { icon: SquareTerminal, label: 'Shell' },
  read: { icon: FileText, label: 'Read' },
  edit: { icon: FilePen, label: 'Edit' },
  write: { icon: FilePlus, label: 'Write' },
  grep: { icon: Search, label: 'Search' },
  find: { icon: Search, label: 'Find files' },
  ls: { icon: FolderOpen, label: 'List' },
}

/** What the call will do, in the shape that tool's arguments make most readable. */
function ToolSummary({ name, input }: { name: string; input: ToolInput }) {
  const path = text(input.path)
  switch (name) {
    case 'bash':
      return (
        <pre className="overflow-x-auto font-mono text-[13px] whitespace-pre-wrap">
          <span className="text-muted-foreground select-none">$ </span>
          {text(input.command)}
        </pre>
      )
    case 'edit': {
      const edits = Array.isArray(input.edits) ? input.edits : []
      return (
        <div className="space-y-2">
          <Path value={path} />
          {edits.map((edit, index) => {
            const item = (edit ?? {}) as Record<string, unknown>
            return (
              <pre key={index} className="max-h-64 overflow-auto rounded-md bg-muted/60 font-mono text-xs leading-relaxed">
                <DiffLines prefix="-" className="bg-red-500/10 text-red-900" value={text(item.oldText)} />
                <DiffLines prefix="+" className="bg-emerald-500/10 text-emerald-900" value={text(item.newText)} />
              </pre>
            )
          })}
        </div>
      )
    }
    case 'write':
      return (
        <div className="space-y-2">
          <Path value={path} />
          <pre className="max-h-64 overflow-auto rounded-md bg-muted/60 px-2.5 py-2 font-mono text-xs leading-relaxed">
            {text(input.content)}
          </pre>
        </div>
      )
    case 'read':
    case 'ls':
      return <Path value={path || '.'} />
    case 'grep':
    case 'find':
      return (
        <p className="font-mono text-[13px] break-all">
          {text(input.pattern)}
          {path ? <span className="text-muted-foreground"> in {path}</span> : null}
        </p>
      )
    default:
      return (
        <pre className="max-h-40 overflow-auto font-mono text-xs text-muted-foreground">
          {JSON.stringify(input, null, 2)}
        </pre>
      )
  }
}

function Path({ value }: { value: string }) {
  return <p className="font-mono text-[13px] break-all">{value}</p>
}

function DiffLines({ prefix, value, className }: { prefix: string; value: string; className: string }) {
  return (
    <span className={cn('block px-2.5 py-1', className)}>
      {value.split('\n').map((line, index) => (
        <span key={index} className="block">
          <span className="select-none opacity-60">{prefix} </span>
          {line}
        </span>
      ))}
    </span>
  )
}

function ToolOutput({ children, open, error }: { children: ReactNode; open: boolean; error: boolean }) {
  return (
    <details open={open} className="group border-t">
      <summary className="cursor-pointer px-3.5 py-2 text-xs text-muted-foreground select-none hover:text-foreground">
        {error ? 'Error output' : 'Output'}
      </summary>
      <pre
        className={cn(
          'max-h-64 overflow-auto bg-muted/60 px-3.5 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap',
          error ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {children}
      </pre>
    </details>
  )
}

const STATUS: Record<ToolStatus, { label: string; dot: string }> = {
  pending: { label: 'Waiting for approval', dot: 'bg-amber-500' },
  running: { label: 'Running', dot: 'bg-sky-500' },
  done: { label: 'Done', dot: 'bg-emerald-500' },
  error: { label: 'Failed', dot: 'bg-destructive' },
  denied: { label: 'Denied', dot: 'bg-foreground/30' },
}

function StatusLabel({ status }: { status: ToolStatus }) {
  const { label, dot } = STATUS[status]
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      {status === 'running' ? (
        <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
      ) : (
        <span aria-hidden="true" className={cn('size-1.5 rounded-full', dot)} />
      )}
      {label}
    </span>
  )
}

function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}
