import { useRef, useState, type RefObject } from 'react'
import { ChevronRight, Layers } from 'lucide-react'
import { TraceCollapsible, TraceCollapsibleContent, TraceLine, TraceTitle } from '@/components/ui/trace'
import type { ToolDecision } from '@/types'
import { SideQuestion } from './SideQuestion'
import { AssistantMessage } from './AssistantMessage'
import { ExpandBody } from './ExpandBody'
import { PhoneActivitySheet } from './PhoneActivitySheet'
import { ApprovalCard } from './ToolTrace'
import type { TurnGroup } from './TurnTrace'
import { tallyTools, turnTools, useTurnWork } from './turn-work'
import { useStepsFold } from './use-steps-fold'

/**
 * A turn's steps on a phone (DESIGN.md → Phone → Turn activity): two quiet lines, the clock and what the steps add
 * up to, that open every step in a sheet over the chat. The tool calls never unfold in the chat itself.
 *
 * What must not hide behind a tap stays in the chat: a call waiting for approval, and while the turn runs, the
 * agent's own words, since any of them may turn out to be the reply (docs/plan/turn-text-phase.md). The latest is
 * written below these, where a reply stays, by `TurnView`, with the line that says what is running now. Once the turn
 * ends the words above the reply go to the sheet with the rest, if the reply can stay where it is.
 */
export function PhoneTurnWork({
  turn,
  onDecide,
  workspace,
  thinking,
  replyRef,
  over,
}: {
  turn: TurnGroup
  onDecide: (toolId: string, decision: ToolDecision) => Promise<void>
  workspace?: string
  /** What the agent is doing between two steps, as the sheet's last line. */
  thinking: string | null
  replyRef: RefObject<HTMLElement | null>
  /** The turn has ended and its reply is written out. */
  over: boolean
}) {
  const [open, setOpen] = useState(false)
  const { headline, stepping } = useTurnWork(turn)
  const rootRef = useRef<HTMLDivElement>(null)
  const fold = useStepsFold({
    working: stepping || turn.continued === true,
    over,
    continued: turn.continued === true,
    keep: false,
    rootRef,
    replyRef,
  })
  const tools = turnTools(turn)
  const pending = tools.filter((tool) => tool.toolStatus === 'pending')
  const words = turn.work.flatMap((step) => (step.kind === 'text' ? [step.message] : []))

  return (
    <div ref={rootRef} className="flex min-w-0 flex-col">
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

      <TraceCollapsible open={words.length > 0 && fold.open} onOpenChange={() => {}}>
        <TraceCollapsibleContent
          instant={fold.instant}
          className="mt-3.5 mb-0 ml-0 flex flex-col gap-3.5 border-l-0 pr-0 pl-0 text-foreground"
        >
          {words.map((message) => (
            <div key={message.id} data-text={message.id} className="has-[.markdown]:pb-4">
              <SideQuestion message={message} className="float-right ml-1" />
              <AssistantMessage content={message.content} streaming={message.status === 'streaming'} />
              <ExpandBody message={message} className="mt-2 touch:mt-4" />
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

      <PhoneActivitySheet
        turn={turn}
        open={open}
        onOpenChange={setOpen}
        onDecide={onDecide}
        workspace={workspace}
        thinking={thinking}
      />
    </div>
  )
}
