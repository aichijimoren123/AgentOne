import { useState, type ReactNode } from 'react'
import {
  Timer,
  Video,
  CalendarClock,
  CalendarX,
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

type ClusterGroup = 'bash' | 'read' | 'edit' | 'search'

type ToolCluster =
  { kind: 'pending'; tool: Message } | { kind: 'group'; groupKey: ClusterGroup | null; tools: Message[] }

function clusterGroupOf(name: string | null): ClusterGroup | null {
  switch (name) {
    case 'bash':
      return 'bash'
    case 'read':
      return 'read'
    case 'edit':
    case 'write':
      return 'edit'
    case 'grep':
    case 'find':
    case 'ls':
      return 'search'
    default:
      return null
  }
}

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

type ToolCopy = {
  /** Only the approval card shows it; trace lines are text-only. */
  icon: LucideIcon
  /** "Ran", "Read", … */
  done: string
  running: string
  failed: string
  /** The question on the approval card. */
  ask: string
  /** The line under the question: what approving does. */
  effect: string
}

const TOOLS: Record<string, ToolCopy> = {
  bash: {
    icon: SquareTerminal,
    done: 'Ran',
    running: 'Running',
    failed: 'Failed to run',
    ask: 'Run',
    effect: 'The command runs in this project.',
  },
  read: {
    icon: FileText,
    done: 'Read',
    running: 'Reading',
    failed: 'Failed to read',
    ask: 'Read',
    effect: 'The agent reads this file.',
  },
  edit: {
    icon: FilePen,
    done: 'Edited',
    running: 'Editing',
    failed: 'Failed to edit',
    ask: 'Edit',
    effect: 'The file changes in this project.',
  },
  write: {
    icon: FilePlus,
    done: 'Wrote',
    running: 'Writing',
    failed: 'Failed to write',
    ask: 'Write',
    effect: 'The file is created or replaced.',
  },
  grep: {
    icon: Search,
    done: 'Searched for',
    running: 'Searching for',
    failed: 'Failed to search for',
    ask: 'Search for',
    effect: 'The agent searches this project.',
  },
  find: {
    icon: Search,
    done: 'Found',
    running: 'Finding',
    failed: 'Failed to find',
    ask: 'Find',
    effect: 'The agent searches this project.',
  },
  ls: {
    icon: FolderOpen,
    done: 'Listed',
    running: 'Listing',
    failed: 'Failed to list',
    ask: 'List',
    effect: 'The agent lists this folder.',
  },
  create_schedule: {
    icon: CalendarClock,
    done: 'Scheduled',
    running: 'Scheduling',
    failed: 'Could not schedule',
    ask: 'Schedule',
    effect: 'The chat will wake up for it.',
  },
  list_schedules: {
    icon: CalendarClock,
    done: 'Checked schedules',
    running: 'Checking schedules',
    failed: 'Could not check schedules',
    ask: 'Check schedules',
    effect: "The agent reads this chat's schedules.",
  },
  start_background_task: {
    icon: Timer,
    done: 'Started in the background',
    running: 'Starting',
    failed: 'Could not start',
    ask: 'Run in the background',
    effect: 'It runs in this project; the chat wakes up when it ends.',
  },
  watch_video: {
    icon: Video,
    done: 'Watched',
    running: 'Watching',
    failed: 'Failed to watch',
    ask: 'Watch',
    effect: 'Sends the video and its sound to a model that takes video.',
  },
  cancel_schedule: {
    icon: CalendarX,
    done: 'Cancelled schedule',
    running: 'Cancelling schedule',
    failed: 'Could not cancel schedule',
    ask: 'Cancel schedule',
    effect: 'The schedule is removed.',
  },
}

/** A schedule with a command is a check that runs unattended, so it reads (and is approved) like one. */
const SCHEDULED_CHECK: ToolCopy = {
  icon: CalendarClock,
  done: 'Scheduled a check:',
  running: 'Scheduling a check:',
  failed: 'Could not schedule',
  ask: 'Run on a schedule',
  effect: 'It runs on its schedule in this project without asking again; you hear about the result.',
}

function copyFor(name: string, input: ToolInput = {}): ToolCopy {
  if (name === 'create_schedule' && text(input.command)) return SCHEDULED_CHECK
  if (name === 'watch_video' && text(input.sentTo)) {
    return { ...TOOLS.watch_video!, effect: `Sends it, with sound, to ${text(input.sentTo)}.` }
  }
  return (
    TOOLS[name] ?? {
      icon: Wrench,
      done: `Used ${name}`,
      running: `Using ${name}`,
      failed: `${name} failed`,
      ask: `Use ${name}`,
      effect: 'The tool runs in this project.',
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
    case 'create_schedule':
      return text(input.command) || text(input.note)
    case 'start_background_task':
      return text(input.command).split('\n')[0] ?? ''
    case 'cancel_schedule':
      return text(input.id)
    case 'list_schedules':
      return ''
    case 'watch_video':
      return videoSubject(input)
    default:
      return path
  }
}

/** `demo.mp4`, or `demo.mp4, 0:10–0:16` when only a part is watched. */
function videoSubject(input: ToolInput) {
  const name = text(input.path).split('/').at(-1) ?? ''
  const start = typeof input.start === 'number' ? input.start : null
  const end = typeof input.end === 'number' ? input.end : null
  if (start === null && end === null) return name
  return `${name}, ${clock(start ?? 0)}–${end === null ? 'end' : clock(end)}`
}

function clock(seconds: number) {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

function diffCountsOf(tool: Message): { added: number; removed: number } | null {
  if (tool.toolStatus === 'error' || tool.toolStatus === 'denied') return null
  const input = tool.toolInput ?? {}
  if (tool.toolName === 'edit' && Array.isArray(input.edits)) {
    let added = 0
    let removed = 0
    for (const raw of input.edits) {
      const edit = (raw ?? {}) as Record<string, unknown>
      const before = text(edit.oldText)
      const after = text(edit.newText)
      if (before) removed += before.split('\n').length
      if (after) added += after.split('\n').length
    }
    if (added > 0 || removed > 0) return { added, removed }
  }
  if (tool.toolName === 'write') {
    const content = text(input.content)
    if (content) return { added: content.split('\n').length, removed: 0 }
  }
  return null
}

function formatDiffCounts(counts: { added: number; removed: number }): string {
  const parts: string[] = []
  if (counts.added > 0) parts.push(`+${counts.added}`)
  if (counts.removed > 0) parts.push(`−${counts.removed}`)
  return parts.join(' ')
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

/** What a finished (or running) call did: its input when that matters, then its output. */
function buildToolDetails(tool: Message): ReactNode {
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  const { clean: output, feedback } = splitPluginContext(tool.content)
  const error = tool.toolStatus === 'error'
  const denied = tool.toolStatus === 'denied'
  const parts: ReactNode[] = []

  if (denied && output) {
    parts.push(
      <p key="denied" className="rounded-lg bg-destructive/5 px-3 py-2 text-[12.5px] text-destructive">
        {output}
      </p>,
    )
    return <div className="flex flex-col gap-2">{parts}</div>
  }

  if (name === 'bash' && text(input.command).includes('\n'))
    parts.push(<Command key="cmd" command={text(input.command)} />)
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
function ApprovalCard({ tool, onDecide, workspace }: { tool: Message; onDecide: Decide; workspace?: string }) {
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
            {subject ? <span className={commandLike ? 'font-mono text-[12.5px]' : undefined}>{subject}</span> : name}?
          </span>
        </ItemTitle>
        <ItemDescription className="flex flex-wrap items-center gap-x-1.5 text-[12.5px] md:flex-nowrap">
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
    <p className="rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-[12.5px] whitespace-pre-wrap text-foreground/85">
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

function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}
