import { useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockLine,
} from '@/components/ui/code-block'
import { Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemMedia, ItemTitle } from '@/components/ui/item'
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'
import type { Message, ToolDecision, ToolInput } from '@/types'
import { ExpandBody } from './ExpandBody'
import { Markdown } from './Markdown'
import {
  SCHEDULED_CHECK,
  TOOLS,
  clusterGroupOf,
  copyFor,
  diffCountsOf,
  formatDiffCounts,
  subjectOf,
  text,
  type ClusterGroup,
} from './tool-copy'

type Decide = (toolId: string, decision: ToolDecision) => Promise<void>

/**
 * A run of tool calls as one trace. Follows shadcn's Whole Turn three-level composition:
 * - Consecutive calls of the same kind (e.g. 3 `read`s, 2 `bash` commands, 4 searches) fold under a
 *   middle-level summary row (`Read 3 files`, `Ran 2 commands`), unless one is running or needs approval.
 * - Single calls and calls inside a summary render as individual `TraceLine` / `TraceCollapsible` rows
 *   with diff line counts (`+N −M`) or output line counts in `TraceDescription`.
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
  const clusters = clusterTools(tools)

  return (
    <Trace>
      {clusters.map((cluster) =>
        cluster.kind === 'pending' ? (
          <ApprovalCard key={cluster.tool.id} tool={cluster.tool} onDecide={onDecide} workspace={workspace} />
        ) : cluster.tools.length === 1 ? (
          <ToolLine key={cluster.tools[0].id} tool={cluster.tools[0]} workspace={workspace} />
        ) : (
          <ToolGroupRow
            key={cluster.tools[0].id}
            groupKey={cluster.groupKey}
            tools={cluster.tools}
            workspace={workspace}
          />
        ),
      )}
    </Trace>
  )
}

type ToolCluster =
  { kind: 'pending'; tool: Message } | { kind: 'group'; groupKey: ClusterGroup | null; tools: Message[] }

function clusterTools(tools: Message[]): ToolCluster[] {
  const out: ToolCluster[] = []
  for (const tool of tools) {
    if (tool.toolStatus === 'pending') {
      out.push({ kind: 'pending', tool })
      continue
    }
    const groupKey = clusterGroupOf(tool.toolName)
    const last = out.at(-1)
    if (groupKey && last?.kind === 'group' && last.groupKey === groupKey) {
      last.tools.push(tool)
    } else {
      out.push({ kind: 'group', groupKey, tools: [tool] })
    }
  }
  return out
}

function ToolGroupRow({
  groupKey,
  tools,
  workspace,
}: {
  groupKey: ClusterGroup | null
  tools: Message[]
  workspace?: string
}) {
  const running = tools.some((t) => t.toolStatus === 'running')
  const [userOpen, setUserOpen] = useState<boolean>()
  const open = userOpen ?? running

  const title = summarizeCluster(groupKey, tools.length, running)
  const status: 'running' | undefined = running ? 'running' : undefined
  const totalStat = groupKey === 'edit' ? sumDiffStats(tools) : null

  return (
    <TraceCollapsible open={open} onOpenChange={setUserOpen}>
      <TraceCollapsibleTrigger>
        <TraceLine status={status}>
          <TraceTitle>{title}</TraceTitle>
          {totalStat ? <TraceDescription className="font-mono text-[12px]">{totalStat}</TraceDescription> : null}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent keepMounted>
        <Trace>
          {tools.map((tool) => (
            <ToolLine key={tool.id} tool={tool} workspace={workspace} />
          ))}
        </Trace>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

function summarizeCluster(groupKey: ClusterGroup | null, count: number, running: boolean): string {
  switch (groupKey) {
    case 'bash':
      return running ? `Running ${count} commands` : `Ran ${count} commands`
    case 'read':
      return running ? `Reading ${count} files` : `Read ${count} files`
    case 'edit':
      return running ? `Editing ${count} files` : `Edited ${count} files`
    case 'search':
      return running ? `Exploring ${count} paths` : `Explored ${count} paths`
    default:
      return running ? `Running ${count} tools` : `Used ${count} tools`
  }
}

function sumDiffStats(tools: Message[]): string | null {
  let added = 0
  let removed = 0
  for (const tool of tools) {
    const counts = diffCountsOf(tool)
    if (counts) {
      added += counts.added
      removed += counts.removed
    }
  }
  if (added === 0 && removed === 0) return null
  return formatDiffCounts({ added, removed })
}

function ToolLine({ tool, workspace }: { tool: Message; workspace?: string }) {
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  const copy = copyFor(name, input)
  const subject = subjectOf(name, input, workspace)
  const status = tool.toolStatus

  const verb =
    status === 'running' ? copy.running : status === 'error' ? copy.failed : status === 'denied' ? 'Denied' : copy.done
  const title = (
    <>
      {verb}{' '}
      {subject ? (
        <span
          className={
            name === 'bash' || name === 'start_background_task' || copy === SCHEDULED_CHECK
              ? 'font-mono text-[12px]'
              : undefined
          }
        >
          {subject}
        </span>
      ) : null}
    </>
  )
  const diffCounts = diffCountsOf(tool)
  const line = (
    <TraceLine status={status === 'running' ? 'running' : undefined}>
      <TraceTitle>{title}</TraceTitle>
      {diffCounts ? (
        <TraceDescription className="font-mono text-[12px]">{formatDiffCounts(diffCounts)}</TraceDescription>
      ) : null}
    </TraceLine>
  )

  const details = status === 'denied' && !tool.content ? null : buildToolDetails(tool)
  if (!details) return line

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>{details}</TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

const PLUGIN_CONTEXT_RE = /\n*<plugin_context(?:\s+plugin="([^"]*)")?>\n?([\s\S]*?)\n?<\/plugin_context>/g

function splitPluginContext(raw: string): { clean: string; feedback: { plugin: string; text: string }[] } {
  const feedback: { plugin: string; text: string }[] = []
  const clean = raw
    .replace(PLUGIN_CONTEXT_RE, (_m, plugin: string | undefined, body: string) => {
      const trimmed = body.trim()
      if (trimmed) feedback.push({ plugin: plugin || 'plugin', text: trimmed })
      return ''
    })
    .trimEnd()
  return { clean, feedback }
}

/** Everything a call did, for a row that only names it (the phone's activity sheet): a command is given in full too. */
export function ToolDetails({ tool }: { tool: Message }) {
  const details = buildToolDetails(tool, true)
  if (details) return details
  return (
    <p className="text-subhead text-muted-foreground">
      {tool.toolStatus === 'running'
        ? 'No output yet.'
        : tool.toolStatus === 'denied'
          ? 'It did not run.'
          : 'No output.'}
    </p>
  )
}

/** What a finished (or running) call did: its input when that matters, then its output. */
function buildToolDetails(tool: Message, wholeCommand = false): ReactNode {
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  const { clean: output, feedback } = splitPluginContext(tool.content)
  const error = tool.toolStatus === 'error'
  const denied = tool.toolStatus === 'denied'
  const parts: ReactNode[] = []

  const command = TOOLS[name] ? text(input.command) : ''
  if (command && wholeCommand) parts.push(<Command key="cmd" command={command} />)
  if (denied && output) {
    parts.push(
      <p key="denied" className="rounded-lg bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
        {output}
      </p>,
    )
    return <div className="flex flex-col gap-2">{parts}</div>
  }

  if (!wholeCommand && name === 'bash' && command.includes('\n')) parts.push(<Command key="cmd" command={command} />)
  if (name === 'edit') parts.push(<EditDiffs key="diff" input={input} />)
  if (name === 'write') parts.push(<FileContent key="file" path={text(input.path)} content={text(input.content)} />)
  if (!TOOLS[name]) {
    parts.push(
      <CodeBlock key="input" size="sm" className={block}>
        <CodeBlockContent className="max-h-40">{JSON.stringify(input, null, 2)}</CodeBlockContent>
      </CodeBlock>,
    )
  }
  if (name === 'watch_video') {
    parts.push(<VideoQuestion key="question" question={text(input.question)} />)
    if (output && !error) {
      parts.push(
        <div key="answer" className="text-foreground/85">
          <Markdown text={output} streaming={false} />
        </div>,
      )
    }
  }
  // A successful edit or write only says "Successfully wrote…"; the diff or content above says more.
  const quietOutput = !error && (name === 'edit' || name === 'write' || name === 'watch_video')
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
  if (feedback.length > 0) {
    parts.push(
      <div
        key="plugin-feedback"
        className="flex flex-col gap-1 rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-[12px]"
      >
        <span className="font-medium text-muted-foreground">Plugin feedback</span>
        {feedback.map((item, idx) => (
          <p key={idx} className="whitespace-pre-wrap text-foreground/90">
            <span className="font-medium">{item.plugin}:</span> {item.text}
          </p>
        ))}
      </div>,
    )
  }
  if (tool.truncated || tool.body === 'notLoaded') parts.push(<ExpandBody key="expand" message={tool} />)
  return parts.length ? <div className="flex flex-col gap-2">{parts}</div> : null
}

/**
 * A call waiting for the user, as shadcn's Confirmation: an outline Item with the question, what
 * approving does, and Deny / Approve. The full command or diff folds under "Details". Nothing runs
 * until Approve.
 */
export function ApprovalCard({ tool, onDecide, workspace }: { tool: Message; onDecide: Decide; workspace?: string }) {
  const [deciding, setDeciding] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  const copy = copyFor(name, input)
  const Icon = copy.icon
  const subject = subjectOf(name, input, workspace)
  const commandLike = name === 'bash' || name === 'start_background_task' || copy === SCHEDULED_CHECK
  const allowedBy = Array.isArray(input.allowedBy)
    ? input.allowedBy.filter((item): item is string => typeof item === 'string')
    : []

  async function decide(decision: ToolDecision) {
    setDeciding(true)
    try {
      await onDecide(tool.id, decision)
    } finally {
      setDeciding(false)
    }
  }

  const preview = commandLike ? (
    <Command command={text(input.command)} />
  ) : name === 'edit' ? (
    <EditDiffs input={input} />
  ) : name === 'write' ? (
    <FileContent path={text(input.path)} content={text(input.content)} />
  ) : name === 'watch_video' ? (
    <VideoQuestion question={text(input.question)} />
  ) : null

  return (
    <Item
      variant="outline"
      size="sm"
      className="smooth-surface my-1 rounded-(--radius-card) border-0 px-[13px] py-[11px] shadow-(--shadow-card)"
    >
      <ItemMedia variant="icon" className="text-muted-foreground">
        <Icon />
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="w-full min-w-0" title={subject || undefined}>
          <span className="min-w-0 truncate">
            {copy.ask}{' '}
            {subject ? <span className={commandLike ? 'font-mono text-[13px]' : undefined}>{subject}</span> : name}?
          </span>
        </ItemTitle>
        <ItemDescription className="flex flex-wrap items-center gap-x-1.5 text-[13px] md:flex-nowrap">
          <span className="md:truncate">
            {copy.effect}
            {allowedBy.length > 0 ? ` · Allowed by ${allowedBy.join(', ')}` : ''}
          </span>
          {preview ? (
            <button
              type="button"
              aria-expanded={showDetails}
              onClick={() => setShowDetails((open) => !open)}
              className="relative inline-flex shrink-0 items-center gap-0.5 rounded-sm text-foreground/70 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 touch:after:absolute touch:after:-inset-x-2 touch:after:-inset-y-3"
            >
              Details
              <ChevronRight
                className={`size-3 transition-transform ${showDetails ? 'rotate-90' : ''}`}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </ItemDescription>
      </ItemContent>
      {/* Phones: the decision gets its own row, two 44px buttons that split the card's width (Approve trailing). */}
      <ItemActions className="max-md:basis-full max-md:[&>button]:h-11 max-md:[&>button]:flex-1 max-md:[&>button]:text-body">
        <Button type="button" variant="outline" size="sm" disabled={deciding} onClick={() => void decide('deny')}>
          Deny
        </Button>
        <Button type="button" size="sm" disabled={deciding} onClick={() => void decide('approve')}>
          Approve
        </Button>
      </ItemActions>
      {preview && showDetails ? (
        <ItemFooter className="w-full flex-col items-stretch gap-2">{preview}</ItemFooter>
      ) : null}
    </Item>
  )
}

/** Code-block styling shared by everything under a tool line. */
const block = 'border-border-subtle bg-surface-subtle'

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

/** What the agent wants to know about a video. */
function VideoQuestion({ question }: { question: string }) {
  if (!question) return null
  return (
    <p className="rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-[13px] whitespace-pre-wrap text-foreground/85">
      {question}
    </p>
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

function Output({ output, language }: { output: string; error?: boolean; language: string }) {
  const lines = useHighlightedCode(output, language)
  return (
    <CodeBlock size="sm" className={block}>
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
