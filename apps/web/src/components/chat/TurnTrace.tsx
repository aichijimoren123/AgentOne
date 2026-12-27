import { useRef, useState } from 'react'
import { usePrefs } from '@/state/prefs'
import { Message as MessageRow, MessageContent } from '@/components/ui/message'
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace'
import { useNow } from '@/hooks/use-now'
import { cn } from '@/lib/utils'
import type { Message, ToolDecision, TurnChanges } from '@/types'
import { AssistantMessage } from './AssistantMessage'
import { ExpandBody } from './ExpandBody'
import { FilesChangedCard } from './FilesChangedCard'
import type { TurnRef } from './PhoneChangesSheet'
import { PhoneFilesChangedCard } from './PhoneFilesChangedCard'
import { ReadingHold } from './ReadingHold'
import { ToolTrace } from './ToolTrace'
import { TurnActions } from './TurnActions'
import { transcriptPill } from './transcript-pill'
import { workingLabel } from './working-label'
import { ReplyChoiceContext, type ReplyChoice } from './ui-block/reply-context'
import { forkRow, replyText } from './turn-reply'

type Decide = (toolId: string, decision: ToolDecision) => Promise<void>

export type TurnStep = { kind: 'tools'; tools: Message[] } | { kind: 'text'; message: Message }

export type TurnGroup = {
  id: string
  /** The user message that started the turn: the server's id for the turn. Null for wake turns. */
  userMessageId: string | null
  /** Intermediate work (tool calls and commentary before the final answer) that folds under "Worked for …". */
  work: TurnStep[]
  /** The concluding assistant message(s) shown directly under the collapsed/expanded work trace. */
  finalMessages: Message[]
  /** When the turn started (`user.createdAt`, or the first item's `createdAt` for wake turns). */
  startedAt: number
  /** Latest timestamp across items in the turn, used to compute settled duration. */
  endedAt: number
  /** Whether this is the active turn at the bottom of a currently working session. */
  live: boolean
  /** A message sent meanwhile cut this turn between two tools, and the agent is still at work below it. */
  continued?: boolean
}

/**
 * Renders one assistant turn using shadcn's Whole Turn `Trace` composition:
 * - Intermediate steps (grouped tool runs + intermediate commentary) fold under a Cursor-style
 *   `Working for …` / `Worked for …` `TraceCollapsible` trigger (open while live or awaiting approval,
 *   collapsed once settled). While live and between steps, a `Thinking` line closes the trace, or what
 *   tool the model is writing out.
 * - Final reply prose sits below the `TraceCollapsible` in full document measure.
 */
export function TurnView({
  turn,
  onDecide,
  workspace,
  changes,
  onReview,
  phoneTurn,
  onFork,
  pinned = false,
  choice = null,
  preparingTool = null,
}: {
  turn: TurnGroup
  onDecide: Decide
  workspace?: string
  /** The files this turn wrote, once it has ended. */
  changes?: TurnChanges
  onReview?: (path?: string) => void
  /**
   * On a phone: the turn to open in the changes sheet. The phone card shows line counts and opens a sheet over
   * the chat instead of the side panel (DESIGN.md → Phone → Changes).
   */
  phoneTurn?: TurnRef | null
  /** Forks the chat from one of this turn's rows (see `TurnActions`). */
  onFork?: (messageId: string) => Promise<void>
  /** The latest turn: its actions stay in view. */
  pinned?: boolean
  /** What a `Choice` in the reply can do. The steps above the reply never get one. */
  choice?: ReplyChoice | null
  /** The tool the model is writing out right now. */
  preparingTool?: string | null
}) {
  const turnRef = useRef<HTMLDivElement>(null)
  const hasWork = turn.work.length > 0
  const working = turn.live || turn.continued === true
  const hasPendingApproval = turn.work.some(
    (step) => step.kind === 'tools' && step.tools.some((tool) => tool.toolStatus === 'pending'),
  )

  return (
    <ReadingHold turnRef={turnRef} replyOut={hasWork && turn.finalMessages.length > 0}>
      <MessageRow ref={turnRef} className="group/turn">
        <MessageContent className="gap-3.5">
          {hasWork ? (
            <WorkCollapsible
              turn={turn}
              hasPendingApproval={hasPendingApproval}
              onDecide={onDecide}
              workspace={workspace}
              preparingTool={preparingTool}
            />
          ) : null}
          <ReplyChoiceContext.Provider value={choice}>
            {turn.finalMessages.map((message) => (
              <div key={message.id} data-text={message.id}>
                <AssistantMessage content={message.content} streaming={message.status === 'streaming'} />
                {/* Markdown ends with a 1em margin: pull the pill up into it, except on touch, where a 44px target needs it. */}
                <ExpandBody
                  message={message}
                  className="mt-1 [:has(>.markdown)+&]:-mt-2 touch:[:has(>.markdown)+&]:mt-0"
                />
              </div>
            ))}
          </ReplyChoiceContext.Provider>
          {changes && !working && changes.files.length > 0 ? (
            phoneTurn ? (
              <PhoneFilesChangedCard changes={changes} turn={phoneTurn} />
            ) : onReview ? (
              <FilesChangedCard changes={changes} onReview={onReview} />
            ) : null
          ) : null}
          {working ? null : (
            <TurnActions text={replyText(turn)} forkFrom={forkRow(turn)} onFork={onFork} pinned={pinned} />
          )}
        </MessageContent>
      </MessageRow>
    </ReadingHold>
  )
}

function WorkCollapsible({
  turn,
  hasPendingApproval,
  onDecide,
  workspace,
  preparingTool,
}: {
  turn: TurnGroup
  hasPendingApproval: boolean
  onDecide: Decide
  workspace?: string
  preparingTool: string | null
}) {
  const [userOpen, setUserOpen] = useState<boolean>()
  const now = useNow(1000)

  // While the agent is at work or needs approval, keep the trace open unless the user explicitly toggled it.
  // It folds into "Worked for …" once, when the turn ends or the provider says the reply has begun: a text on
  // its own is no sign of that.
  const activelyStepping = turn.live && turn.finalMessages.length === 0
  // Settings → Appearance → Conversation steps: Verbose keeps every turn's steps open once it settles.
  const verbose = usePrefs((state) => state.steps === 'verbose')
  const autoOpen = verbose || hasPendingApproval || activelyStepping || turn.continued === true
  const open = hasPendingApproval ? true : (userOpen ?? autoOpen)

  const allTools = turn.work.flatMap((step) => (step.kind === 'tools' ? step.tools : []))
  const runningTool = allTools.find((tool) => tool.toolStatus === 'running')

  const measuredMs = Math.max(0, (activelyStepping ? now : turn.endedAt) - turn.startedAt)
  // `endedAt` is when the last row began, so a long reply would turn the clock back as the trace folds.
  const [shownMs, setShownMs] = useState(0)
  if (activelyStepping && measuredMs > shownMs) setShownMs(measuredMs)
  const durationMs = Math.max(measuredMs, shownMs)
  const durationLabel = formatDuration(durationMs)

  const status: 'running' | undefined = activelyStepping ? 'running' : undefined

  // Between steps (no tool running, nothing streaming, no approval asked) the agent is thinking;
  // say so as the last line inside the trace rather than as a separate row under it.
  const lastStep = turn.work.at(-1)
  const lastStepStreaming = lastStep?.kind === 'text' && lastStep.message.status === 'streaming'
  const thinking = activelyStepping && !hasPendingApproval && !runningTool && !lastStepStreaming

  let headline: string
  if (hasPendingApproval) {
    headline = 'Waiting for approval'
  } else if (activelyStepping || turn.continued) {
    headline = durationMs >= 1000 ? `Working for ${durationLabel}` : 'Working'
  } else {
    headline = durationMs >= 1000 ? `Worked for ${durationLabel}` : buildStepCountSummary(allTools.length)
  }

  return (
    // The pill is taller than its text; the margins keep the label where the bare line was and the reply 8px under it.
    <TraceCollapsible open={open} onOpenChange={setUserOpen} className="-mt-0.5 -mb-1.5">
      <TraceCollapsibleTrigger className={cn(transcriptPill, 'pr-1 touch:after:-top-3 touch:after:-bottom-2')}>
        <TraceLine status={status}>
          <TraceTitle>{headline}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent keepMounted className="flex flex-col gap-2.5">
        {turn.work.map((step) =>
          step.kind === 'tools' ? (
            <ToolTrace key={step.tools[0].id} tools={step.tools} onDecide={onDecide} workspace={workspace} />
          ) : (
            <div key={step.message.id} data-text={step.message.id} className="text-foreground/85 [&_p:last-child]:mb-0">
              <AssistantMessage content={step.message.content} streaming={step.message.status === 'streaming'} />
              <ExpandBody message={step.message} className="mt-1" />
            </div>
          ),
        )}
        {thinking ? (
          <TraceLine status="running" role="status">
            <TraceTitle>{workingLabel(preparingTool)}</TraceTitle>
          </TraceLine>
        ) : null}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

function buildStepCountSummary(toolCount: number): string {
  if (toolCount <= 0) return 'Worked'
  return toolCount === 1 ? 'Completed 1 step' : `Completed ${toolCount} steps`
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000))
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes < 60) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remMinutes = minutes % 60
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`
}
