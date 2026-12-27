import { useState } from 'react'
import { ChevronRight, Layers } from 'lucide-react'
import { TraceCollapsible, TraceCollapsibleContent, TraceLine, TraceTitle } from '@/components/ui/trace'
import type { Message, ToolDecision } from '@/types'
import { AssistantMessage } from './AssistantMessage'
import { ExpandBody } from './ExpandBody'
import { PhoneActivitySheet } from './PhoneActivitySheet'
import { copyFor, subjectOf } from './tool-copy'
import { ApprovalCard } from './ToolTrace'
import type { TurnGroup } from './TurnTrace'
import { tallyTools, turnTools, useTurnWork } from './turn-work'
import { workingLabel } from './working-label'

/**
 * A turn's steps on a phone (DESIGN.md → Phone → Turn activity): two quiet lines, the clock and what the steps add
 * up to, that open every step in a sheet over the chat. The tool calls never unfold in the chat itself.
 *
 * What must not hide behind a tap stays in the chat: a call waiting for approval, and while the turn runs, the
 * agent's own words, since any of them may turn out to be the reply (docs/plan/turn-text-phase.md). Under them one
 * line says what is running now. Once the turn ends the words above the reply go to the sheet with the rest.
 */
export function PhoneTurnWork({
  turn,
  onDecide,
  workspace,
  preparingTool,
}: {
  turn: TurnGroup
  onDecide: (toolId: string, decision: ToolDecision) => Promise<void>
  workspace?: string
  preparingTool: string | null
}) {
  const [open, setOpen] = useState(false)
  const { headline, stepping, thinking, runningTool } = useTurnWork(turn)
  const tools = turnTools(turn)
  const pending = tools.filter((tool) => tool.toolStatus === 'pending')
  const words = turn.work.flatMap((step) => (step.kind === 'text' ? [step.message] : []))
  const working = stepping || turn.continued === true
  const activity = thinking
    ? workingLabel(preparingTool)
    : working && runningTool
      ? nowRunning(runningTool, workspace)
      : null

  return (
    <div className="flex min-w-0 flex-col">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="-mx-2 -my-1 flex min-h-11 w-fit max-w-[calc(100%+1rem)] flex-col justify-center gap-1 rounded-xl px-2 py-1 text-left text-muted-foreground transition-colors outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-foreground/12 active:duration-0"
      >
        <TraceLine status={stepping ? 'running' : undefined} className="text-footnote">
          <TraceTitle>{headline}</TraceTitle>
        </TraceLine>{' '}
        <span className="flex max-w-full min-w-0 items-center gap-2 text-subhead">
          <Layers className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="min-w-0 truncate">{tallyTools(tools) ?? 'Activity'}</span>
          <ChevronRight className="-ml-0.5 size-4 shrink-0 text-faint" strokeWidth={2} aria-hidden="true" />
        </span>
      </button>

      {/* The words fold away as the turn ends, at the pace of the desktop trace, and `ReadingHold` keeps the reply still. */}
      <TraceCollapsible open={words.length > 0 && working} onOpenChange={() => {}}>
        <TraceCollapsibleContent className="mt-3.5 mb-0 ml-0 flex flex-col gap-3.5 border-l-0 pr-0 pl-0 text-foreground">
          {words.map((message) => (
            <div key={message.id} data-text={message.id} className="[&_p:last-child]:mb-0">
              <AssistantMessage content={message.content} streaming={message.status === 'streaming'} />
              <ExpandBody message={message} className="mt-1" />
            </div>
          ))}
        </TraceCollapsibleContent>
      </TraceCollapsible>

      {pending.length > 0 ? (
        <div className="mt-3 flex flex-col gap-2">
          {pending.map((tool) => (
            <ApprovalCard key={tool.id} tool={tool} onDecide={onDecide} workspace={workspace} />
          ))}
        </div>
      ) : null}

      {activity ? (
        <TraceLine status="running" role="status" className="mt-3 text-subhead">
          <TraceTitle>{activity}</TraceTitle>
        </TraceLine>
      ) : null}

      <PhoneActivitySheet
        turn={turn}
        open={open}
        onOpenChange={setOpen}
        onDecide={onDecide}
        workspace={workspace}
        thinking={thinking ? workingLabel(preparingTool) : null}
      />
    </div>
  )
}

/** `Running npm test`, `Reading src/app.ts`. */
function nowRunning(tool: Message, workspace?: string) {
  const name = tool.toolName ?? 'tool'
  const input = tool.toolInput ?? {}
  return `${copyFor(name, input).running} ${subjectOf(name, input, workspace)}`.trim()
}
