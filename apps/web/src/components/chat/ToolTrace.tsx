import { useState, type ReactNode } from 'react'
import {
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
import { Item, ItemActions, ItemContent, ItemFooter, ItemMedia, ItemTitle } from '@/components/ui/item'
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'
import type { Message, ToolDecision, ToolInput } from '@/types'

type Decide = (toolId: string, decision: ToolDecision) => Promise<void>

/**
 * A run of tool calls as one trace: a line per call ("Ran ls", "Read notes.txt"), with the output
 * folded under it. A call waiting for approval is a question, so it is a card with Approve and
 * Deny instead of a line, as in shadcn's Tool pattern.
 */
export function ToolTrace({
  tools,
  onDecide,
  workspace,
}: {
  tools: Message[]
  onDecide: Decide
  /** The project folder; titles show paths relative to it. */
  workspace?: string
}) {
  return (
    <Trace>
      {tools.map((tool) =>
        tool.toolStatus === 'pending' ? (
          <ApprovalCard key={tool.id} tool={tool} onDecide={onDecide} workspace={workspace} />
        ) : (
          <ToolLine key={tool.id} tool={tool} workspace={workspace} />
        ),
      )}
    </Trace>
  )
}

type ToolCopy = {
  icon: LucideIcon
  /** "Ran", "Read", … */
  done: string
  running: string
  failed: string
  /** The question on the approval card. */
  ask: string
}

const TOOLS: Record<string, ToolCopy> = {
  bash: { icon: SquareTerminal, done: 'Ran', running: 'Running', failed: 'Failed to run', ask: 'Run' },
  read: { icon: FileText, done: 'Read', running: 'Reading', failed: 'Failed to read', ask: 'Read' },
  edit: { icon: FilePen, done: 'Edited', running: 'Editing', failed: 'Failed to edit', ask: 'Edit' },
  write: { icon: FilePlus, done: 'Wrote', running: 'Writing', failed: 'Failed to write', ask: 'Write' },
  grep: { icon: Search, done: 'Searched for', running: 'Searching for', failed: 'Failed to search for', ask: 'Search for' },
  find: { icon: Search, done: 'Found', running: 'Finding', failed: 'Failed to find', ask: 'Find' },
  ls: { icon: FolderOpen, done: 'Listed', running: 'Listing', failed: 'Failed to list', ask: 'List' },
}

function copyFor(name: string): ToolCopy {
  return (
    TOOLS[name] ?? {
      icon: Wrench,
      done: `Used ${name}`,
      running: `Using ${name}`,
      failed: `${name} failed`,
      ask: `Use ${name}`,
    }
  )
}

/**
 * The object of the sentence: the command, the path, or the pattern. Paths inside the project are
 * shown relative to it, and a leading `cd <project> &&` is dropped, since every call runs there.
 */
function subjectOf(name: string, input: ToolInput, workspace?: string) {
  const root = workspace?.replace(/\/+$/, '')
  const relative = (value: string) => (root && value.startsWith(`${root}/`) ? value.slice(root.length + 1) : value)
  const path = relative(text(input.path))
  switch (name) {
    case 'bash': {
      let command = text(input.command).split('\n')[0] ?? ''
      if (root) {
        for (const prefix of [`cd ${root} && `, `cd "${root}" && `, `cd ${root}; `]) {
          if (command.startsWith(prefix)) command = command.slice(prefix.length)
        }
        command = command.split(`${root}/`).join('')
      }
      return command
    }
    case 'grep':
    case 'find':
      return path ? `${text(input.pattern)} in ${path}` : text(input.pattern)
    case 'ls':
      return path || '.'
    default:
      return path
  }
}

function ToolLine({ tool, workspace }: { tool: Message; workspace?: string }) {
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  const copy = copyFor(name)
  const Icon = copy.icon
  const subject = subjectOf(name, input, workspace)
  const status = tool.toolStatus
  // Read once: Base UI warns if an uncontrolled Collapsible's default changes after mount.
  const [startOpen] = useState(status === 'error')

  const verb =
    status === 'running' ? copy.running : status === 'error' ? copy.failed : status === 'denied' ? 'Denied' : copy.done
  const title = (
    <>
      {verb}{' '}
      {subject ? <span className={name === 'bash' ? 'font-mono text-[12px]' : undefined}>{subject}</span> : null}
    </>
  )
  const line = (
    <TraceLine status={status === 'running' ? 'running' : status === 'error' ? 'error' : undefined}>
      <TraceIcon>
        <Icon />
      </TraceIcon>
      <TraceTitle>{title}</TraceTitle>
    </TraceLine>
  )

  const details = status === 'denied' ? null : <ToolDetails tool={tool} />
  if (!details) return line

  return (
    // Folded by default, like the reference; a call that had already failed when it loaded starts open.
    <TraceCollapsible defaultOpen={startOpen}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>{details}</TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

/** What a finished (or running) call did: its input when that matters, then its output. */
function ToolDetails({ tool }: { tool: Message }): ReactNode {
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  const output = tool.content
  const error = tool.toolStatus === 'error'
  const parts: ReactNode[] = []

  if (name === 'bash' && text(input.command).includes('\n')) parts.push(<Command key="cmd" command={text(input.command)} />)
  if (name === 'edit') parts.push(<EditDiffs key="diff" input={input} />)
  if (name === 'write') parts.push(<FileContent key="file" path={text(input.path)} content={text(input.content)} />)
  if (!TOOLS[name]) {
    parts.push(
      <CodeBlock key="input" size="sm" className={block}>
        <CodeBlockContent className="max-h-40">{JSON.stringify(input, null, 2)}</CodeBlockContent>
      </CodeBlock>,
    )
  }
  // A successful edit or write only says "Successfully wrote…"; the diff or content above says more.
  const quietOutput = !error && (name === 'edit' || name === 'write')
  if (output && !quietOutput) {
    parts.push(
      <Output
        key="output"
        output={output}
        error={error}
        language={name === 'bash' ? 'ansi' : name === 'read' ? extensionOf(text(input.path)) : 'text'}
      />,
    )
  }
  return parts.length ? <div className="flex flex-col gap-2">{parts}</div> : null
}

/** A call waiting for the user. Nothing runs until Approve. */
function ApprovalCard({ tool, onDecide, workspace }: { tool: Message; onDecide: Decide; workspace?: string }) {
  const [deciding, setDeciding] = useState(false)
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  const copy = copyFor(name)
  const Icon = copy.icon
  const subject = subjectOf(name, input, workspace)

  async function decide(decision: ToolDecision) {
    setDeciding(true)
    try {
      await onDecide(tool.id, decision)
    } finally {
      setDeciding(false)
    }
  }

  const preview =
    name === 'bash' ? (
      <Command command={text(input.command)} />
    ) : name === 'edit' ? (
      <EditDiffs input={input} />
    ) : name === 'write' ? (
      <FileContent path={text(input.path)} content={text(input.content)} />
    ) : null

  return (
    <Item variant="outline" size="sm" className="my-1 bg-card">
      <ItemMedia variant="icon">
        <Icon />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="w-full min-w-0 font-normal">
          <span className="truncate">
            {copy.ask} {name === 'bash' ? 'this command' : subject || name}?
          </span>
        </ItemTitle>
      </ItemContent>
      <ItemActions>
        <Button type="button" variant="outline" size="sm" disabled={deciding} onClick={() => void decide('deny')}>
          Deny
        </Button>
        <Button type="button" size="sm" disabled={deciding} onClick={() => void decide('approve')}>
          Approve
        </Button>
      </ItemActions>
      {preview ? <ItemFooter className="w-full flex-col items-stretch gap-2">{preview}</ItemFooter> : null}
    </Item>
  )
}

/** Code-block styling shared by everything under a tool line. */
const block = 'border-black/[0.07] bg-muted/40'

function Command({ command }: { command: string }) {
  return (
    <CodeBlock size="sm" className={block}>
      <CodeBlockActions>
        <CodeBlockCopyButton value={command} />
      </CodeBlockActions>
      <CodeBlockContent wrap className="max-h-40">
        {command.split('\n').map((line, index) => (
          <CodeBlockLine key={index}>
            {index === 0 ? <span className="text-muted-foreground select-none">$ </span> : null}
            {line}
          </CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  )
}

function EditDiffs({ input }: { input: ToolInput }) {
  const edits = Array.isArray(input.edits) ? input.edits : []
  return (
    <>
      {edits.map((edit, index) => {
        const item = (edit ?? {}) as Record<string, unknown>
        return <EditDiff key={index} before={text(item.oldText)} after={text(item.newText)} />
      })}
    </>
  )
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
  const lines = useHighlightedCode(content, extensionOf(path))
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

function Output({ output, error, language }: { output: string; error: boolean; language: string }) {
  const lines = useHighlightedCode(output, error ? 'text' : language)
  return (
    <CodeBlock size="sm" variant={error ? 'destructive' : 'default'} className={error ? undefined : block}>
      <CodeBlockActions>
        <CodeBlockCopyButton value={output} />
      </CodeBlockActions>
      <CodeBlockContent className="max-h-64">
        {lines.map((line, index) => (
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  )
}

function extensionOf(path: string) {
  const name = path.split('/').at(-1) ?? ''
  return name.includes('.') ? (name.split('.').at(-1) ?? 'text') : 'text'
}

function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}
