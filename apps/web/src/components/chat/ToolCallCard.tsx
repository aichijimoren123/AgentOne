import { useState } from 'react'
import {
  ChevronRight,
  FilePen,
  FilePlus,
  FileText,
  FolderOpen,
  Search,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockLine,
} from '@/components/ui/code-block'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Spinner } from '@/components/ui/spinner'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'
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
        <ToolOutput
          output={output}
          error={status === 'error'}
          defaultOpen={name === 'bash' || status === 'error'}
          ansi={name === 'bash'}
        />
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

/** Code-block styling shared by everything inside a tool card. */
const block = 'border-black/[0.07] bg-muted/40'

/** What the call will do, in the shape that tool's arguments make most readable. */
function ToolSummary({ name, input }: { name: string; input: ToolInput }) {
  const path = text(input.path)
  switch (name) {
    case 'bash': {
      const command = text(input.command)
      return (
        <CodeBlock size="sm" className={block}>
          <CodeBlockActions>
            <CodeBlockCopyButton value={command} />
          </CodeBlockActions>
          <CodeBlockContent wrap>
            <CodeBlockLine>
              <span className="text-muted-foreground select-none">$ </span>
              {command}
            </CodeBlockLine>
          </CodeBlockContent>
        </CodeBlock>
      )
    }
    case 'edit': {
      const edits = Array.isArray(input.edits) ? input.edits : []
      return (
        <div className="space-y-2">
          <Path value={path} />
          {edits.map((edit, index) => {
            const item = (edit ?? {}) as Record<string, unknown>
            return <EditDiff key={index} before={text(item.oldText)} after={text(item.newText)} />
          })}
        </div>
      )
    }
    case 'write':
      return (
        <div className="space-y-2">
          <Path value={path} />
          <FileContent path={path} content={text(input.content)} />
        </div>
      )
    case 'read':
    case 'ls':
      return <Path value={path || '.'} />
    case 'grep':
    case 'find':
      return (
        <p className="font-mono text-[12px] break-all">
          {text(input.pattern)}
          {path ? <span className="text-muted-foreground"> in {path}</span> : null}
        </p>
      )
    default:
      return (
        <CodeBlock size="sm" className={block}>
          <CodeBlockContent className="max-h-40">{JSON.stringify(input, null, 2)}</CodeBlockContent>
        </CodeBlock>
      )
  }
}

function Path({ value }: { value: string }) {
  return <p className="font-mono text-[12px] break-all">{value}</p>
}

/** An edit's replacement as removed and added lines. */
function EditDiff({ before, after }: { before: string; after: string }) {
  return (
    <CodeBlock size="sm" className={block}>
      <CodeBlockContent className="max-h-64">
        {before.split('\n').map((line, index) => (
          <CodeBlockLine key={`-${index}`} variant="removed">
            {line}
          </CodeBlockLine>
        ))}
        {after.split('\n').map((line, index) => (
          <CodeBlockLine key={`+${index}`} variant="added">
            {line}
          </CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  )
}

/** A file about to be written, highlighted by its extension when the language is known. */
function FileContent({ path, content }: { path: string; content: string }) {
  const lines = useHighlightedCode(content, path.split('.').at(-1) ?? 'text')
  return (
    <CodeBlock size="sm" className={block}>
      <CodeBlockActions>
        <CodeBlockCopyButton value={content} />
      </CodeBlockActions>
      <CodeBlockContent className="max-h-64">
        {lines.map((line, index) => (
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  )
}

function ToolOutput({
  output,
  defaultOpen,
  error,
  ansi,
}: {
  output: string
  defaultOpen: boolean
  error: boolean
  /** Shell output may carry terminal colors. */
  ansi: boolean
}) {
  const lines = useHighlightedCode(output, ansi ? 'ansi' : 'text')
  return (
    <Collapsible defaultOpen={defaultOpen} className="border-t">
      <CollapsibleTrigger className="group/trigger flex w-full items-center gap-1 px-3.5 py-2 text-left text-xs text-muted-foreground select-none hover:text-foreground">
        <ChevronRight
          className="size-3.5 transition-transform group-data-[panel-open]/trigger:rotate-90"
          aria-hidden="true"
        />
        {error ? 'Error output' : 'Output'}
      </CollapsibleTrigger>
      <CollapsibleContent className="px-3.5 pb-3">
        <CodeBlock size="sm" variant={error ? 'destructive' : 'default'} className={cn(!error && block)}>
          <CodeBlockActions>
            <CodeBlockCopyButton value={output} />
          </CodeBlockActions>
          <CodeBlockContent className={cn('max-h-64', error ? undefined : 'text-muted-foreground')}>
            {lines.map((line, index) => (
              <CodeBlockLine key={index}>{line}</CodeBlockLine>
            ))}
          </CodeBlockContent>
        </CodeBlock>
      </CollapsibleContent>
    </Collapsible>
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
        <Spinner className="size-3" aria-hidden="true" />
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
