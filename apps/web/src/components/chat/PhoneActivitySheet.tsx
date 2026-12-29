import { useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Sheet } from '@/components/common/Sheet'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { TraceTitle } from '@/components/ui/trace'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { plainText } from '@/lib/plain-text'
import { cn } from '@/lib/utils'
import type { Message, ToolDecision } from '@/types'
import { AssistantMessage } from './AssistantMessage'
import { SideQuestion } from './SideQuestion'
import { ExpandBody } from './ExpandBody'
import { copyFor, diffCountsOf, subjectOf, text } from './tool-copy'
import { ApprovalCard, ToolDetails } from './ToolTrace'
import type { TurnGroup } from './TurnTrace'
import { ReplyFilesContext } from './ui-block/reply-context'

const SHEET_STATE = 'activitySheet'
/** Words up to this long, without Markdown, are shown whole on their row: opening it would only repeat them. */
const SHORT_TEXT = 80
/** This close to the end of a running turn's steps, the list follows new ones. */
const FOLLOW_PX = 48

type SheetProps = {
  turn: TurnGroup
  open: boolean
  onOpenChange: (open: boolean) => void
  onDecide: (toolId: string, decision: ToolDecision) => Promise<void>
  workspace?: string
  /** What the agent is doing between two steps, as the last line. */
  thinking: string | null
}

/**
 * Every step of a turn, in order, in a sheet over the chat (DESIGN.md → Phone → Turn activity): a timeline with a
 * row per tool call and per thing the agent said on the way. A tap opens the step's details in place under its row.
 * It opens at the top for a finished turn, and at the latest step for a running one, which it follows.
 */
export function PhoneActivitySheet({ turn, open, onOpenChange, onDecide, workspace, thinking }: SheetProps) {
  // Kept while the chat is on screen, so reopening the sheet finds the steps as they were left.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const history = useSheetHistory(SHEET_STATE, open, (depth) => {
    if (depth === 0) onOpenChange(false)
  })

  // A file link in a step opens the file on a page under the sheet, so the sheet goes first.
  const chatFiles = useContext(ReplyFilesContext)
  const leave = useRef(history.leave)
  useLayoutEffect(() => {
    leave.current = history.leave
  })
  const files = useMemo(
    () =>
      chatFiles && {
        ...chatFiles,
        open: (path: string, line?: number) => leave.current(() => chatFiles.open(path, line)),
      },
    [chatFiles],
  )

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Turn Activity">
      <ReplyFilesContext.Provider value={files}>
        <Steps
          turn={turn}
          expanded={expanded}
          leave={history.leave}
          onToggle={(id, next) => setExpanded((current) => ({ ...current, [id]: next }))}
          onDecide={onDecide}
          workspace={workspace}
          thinking={thinking}
        />
      </ReplyFilesContext.Provider>
    </Sheet>
  )
}

function Steps({
  turn,
  leave,
  expanded,
  onToggle,
  onDecide,
  workspace,
  thinking,
}: Pick<SheetProps, 'turn' | 'onDecide' | 'workspace' | 'thinking'> & {
  leave: (open: () => void) => void
  expanded: Record<string, boolean>
  onToggle: (id: string, open: boolean) => void
}) {
  const listRef = useRef<HTMLOListElement>(null)
  const following = useRef(turn.live)

  useLayoutEffect(() => {
    const scroller = listRef.current?.closest<HTMLElement>('[data-slot="sheet-body"]')
    if (!scroller) return
    const onScroll = () => {
      following.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < FOLLOW_PX
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [])

  useLayoutEffect(() => {
    if (!turn.live || !following.current) return
    const scroller = listRef.current?.closest<HTMLElement>('[data-slot="sheet-body"]')
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }, [turn.live, turn.work, thinking])

  function toggle(id: string, next: boolean) {
    // Reading a step: new ones must not pull it away.
    following.current = false
    onToggle(id, next)
  }

  const rows = turn.work.flatMap((step) => (step.kind === 'tools' ? step.tools : [step.message]))

  return (
    <ol ref={listRef} aria-label="Steps" className="pb-6">
      {rows.map((message) => {
        const row = { open: expanded[message.id] ?? false, onToggle: (next: boolean) => toggle(message.id, next) }
        if (message.role !== 'tool')
          return (
            <TextStep
              key={message.id}
              message={message}
              {...row}
              question={<SideQuestion message={message} leave={leave} className="-my-2.5" />}
            />
          )
        if (message.toolStatus === 'pending') {
          return (
            <li key={message.id} className="px-sheet py-1">
              <ApprovalCard tool={message} onDecide={onDecide} workspace={workspace} />
            </li>
          )
        }
        return <ToolStep key={message.id} tool={message} workspace={workspace} {...row} />
      })}
      {thinking ? <StepRow mark={<Dot />} title={thinking} running /> : null}
    </ol>
  )
}

type Disclosure = { open: boolean; onToggle: (open: boolean) => void }

function ToolStep({ tool, workspace, open, onToggle }: { tool: Message; workspace?: string } & Disclosure) {
  const Icon = copyFor(tool.toolName ?? 'tool', tool.toolInput ?? {}).icon
  const { title, detail, mono, command } = describe(tool, workspace)
  const counts = diffCountsOf(tool)
  return (
    <StepRow
      mark={<Icon className="size-4" strokeWidth={1.75} />}
      title={title}
      detail={detail}
      mono={mono}
      command={command}
      running={tool.toolStatus === 'running'}
      failed={tool.toolStatus === 'error' || tool.toolStatus === 'denied'}
      trailing={
        counts ? (
          <>
            {counts.added > 0 ? <span className="text-success">+{counts.added}</span> : null}{' '}
            {counts.removed > 0 ? <span className="text-destructive">−{counts.removed}</span> : null}
          </>
        ) : null
      }
      open={open}
      onToggle={onToggle}
    >
      <ToolDetails tool={tool} />
    </StepRow>
  )
}

/** Something the agent said on the way: its first words, or all of it when it is short. */
function TextStep({ message, open, onToggle, question }: { message: Message; question: ReactNode } & Disclosure) {
  const words = plainText(message.content)
  const partial = message.body === 'notLoaded' || message.truncated === true
  if (!partial && words.length <= SHORT_TEXT && words === message.content.trim()) {
    return <StepRow mark={<Dot />} title={words} wrap trailing={question} />
  }
  return (
    <StepRow
      mark={<Dot />}
      // Open, the words are right below; the row does not say their start twice.
      title={open || !words ? 'Message' : words}
      quiet={open}
      open={open}
      onToggle={onToggle}
    >
      <div className="[&_p:last-child]:mb-0">
        <AssistantMessage content={message.content} streaming={message.status === 'streaming'} />
        <ExpandBody message={message} className="mt-1" />
        <div className="mt-3">{question}</div>
      </div>
    </StepRow>
  )
}

/**
 * One step: its mark on the timeline, a Body title, what it was about in Footnote, and a chevron that turns down
 * while its details show under it (`disclosure-controls.md`). Without `onToggle` there is nothing more to open.
 */
function StepRow({
  mark,
  title,
  detail,
  mono = false,
  command = false,
  trailing,
  running = false,
  failed = false,
  quiet = false,
  wrap = false,
  open = false,
  onToggle,
  children,
}: {
  mark: ReactNode
  title: string
  detail?: string
  mono?: boolean
  /** The detail is a command, which the details give in full; it stays on one line. */
  command?: boolean
  trailing?: ReactNode
  running?: boolean
  failed?: boolean
  quiet?: boolean
  wrap?: boolean
  open?: boolean
  onToggle?: (open: boolean) => void
  children?: ReactNode
}) {
  const row = 'flex min-h-12 w-full items-start gap-3 px-sheet py-[13px] text-left'
  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'flex h-[22px] w-5 shrink-0 items-center justify-center text-muted-foreground',
          failed && 'text-destructive',
        )}
      >
        {mark}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          data-slot="trace-line"
          data-status={running ? 'running' : undefined}
          className={cn(
            'flex min-w-0 text-body data-[status=running]:*:data-[slot=trace-title]:shimmer',
            (quiet || running) && 'text-muted-foreground',
          )}
        >
          <TraceTitle className={wrap ? 'overflow-visible whitespace-normal' : undefined}>{title}</TraceTitle>
        </span>
        {detail ? (
          <span
            className={cn(
              'text-footnote text-muted-foreground',
              mono && 'font-mono',
              open && !command ? 'break-all' : 'truncate',
            )}
          >
            {detail}
          </span>
        ) : null}
      </span>
      {trailing ? <span className="shrink-0 text-subhead leading-[22px] tabular-nums">{trailing}</span> : null}
      {onToggle ? (
        <span className="flex h-[22px] shrink-0 items-center">
          <ChevronRight
            aria-hidden="true"
            strokeWidth={2}
            className={cn(
              'size-4 text-faint transition-transform duration-200 ease-(--ease-continuity) motion-reduce:transition-none',
              open && 'rotate-90',
            )}
          />
        </span>
      ) : null}
    </>
  )

  return (
    // The hairline from this mark to the next one, past whatever is open between them.
    <li className="relative before:pointer-events-none before:absolute before:top-[39px] before:-bottom-[9px] before:left-[calc(var(--sheet-inset)+10px)] before:w-px before:-translate-x-1/2 before:bg-border last:before:hidden">
      {onToggle ? (
        <Collapsible open={open} onOpenChange={onToggle}>
          <CollapsibleTrigger
            className={cn(row, 'transition-colors select-none active:bg-foreground/12 active:duration-0')}
          >
            {content}
          </CollapsibleTrigger>
          <CollapsibleContent className="h-(--collapsible-panel-height) overflow-clip transition-[height,opacity] duration-200 ease-(--ease-continuity) data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
            {/* On touch a code block's Copy is always there: its lines wrap short of the button. */}
            <div className="min-w-0 pr-sheet pb-3 pl-[calc(var(--sheet-inset)+2rem)] wrap-break-word [&_[data-slot=code-block-actions]~[data-slot=code-block-content]]:pr-10">
              {children}
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : (
        <div className={row}>{content}</div>
      )}
    </li>
  )
}

function Dot() {
  return <span className="size-1.5 rounded-full bg-current" />
}

/** A call in two lines: what it did (`Edited task.md`), and to what exactly (its path, the command). */
function describe(
  tool: Message,
  workspace?: string,
): { title: string; detail?: string; mono?: boolean; command?: boolean } {
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  const copy = copyFor(name, input)
  const subject = subjectOf(name, input, workspace)
  const status = tool.toolStatus
  const verb =
    status === 'running' ? copy.running : status === 'error' ? copy.failed : status === 'denied' ? 'Denied' : copy.done
  switch (name) {
    case 'bash': {
      const what =
        status === 'running'
          ? 'Running a command'
          : status === 'error'
            ? 'Command failed'
            : status === 'denied'
              ? 'Denied a command'
              : 'Ran a command'
      return { title: what, detail: subject, mono: true, command: true }
    }
    case 'read':
    case 'edit':
    case 'write': {
      const file = subject.split('/').at(-1) ?? ''
      return { title: `${verb} ${file}`.trim(), detail: file === subject ? undefined : subject, mono: true }
    }
    case 'grep':
    case 'find': {
      const pattern = text(input.pattern)
      return {
        title: `${verb} ${pattern}`,
        detail: subject === pattern ? undefined : subject.slice(pattern.length + 1),
      }
    }
    case 'ls':
      return { title: `${verb} ${subject}` }
    default:
      return { title: verb.replace(/:$/, ''), detail: subject || undefined, command: Boolean(text(input.command)) }
  }
}
