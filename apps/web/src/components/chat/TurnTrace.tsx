import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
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
import { foldFor, holdWhileFolding } from './fold-steps'
import { ToolTrace } from './ToolTrace'
import { TurnActions } from './TurnActions'
import { transcriptPill } from './transcript-pill'
import { useTurnOver } from './use-turn-over'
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
  /** The assistant message(s) after the last tool, under the steps. While the turn is live, one may still turn out to be a step. */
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
 *   collapsed once settled).
 * - The text after the last tool sits below the steps from its first word, so the reply is written where it
 *   stays. Texts among the steps have the same measure, size and gaps: one that a tool turns into a step does
 *   not move either (docs/plan/turn-text-phase.md).
 * - While live and between steps, a `Thinking` line closes the turn, or what tool the model is writing out.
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
  const hasWork = turn.work.length > 0
  const working = turn.live || turn.continued === true
  const replyRef = useRef<HTMLDivElement>(null)
  const over = useTurnOver(working, replyRef)
  const hasReply = turn.finalMessages.length > 0
  const hasPendingApproval = turn.work.some(
    (step) => step.kind === 'tools' && step.tools.some((tool) => tool.toolStatus === 'pending'),
  )
  // Between steps (no tool running, nothing streaming, no approval asked) the agent is thinking.
  const lastStep = turn.work.at(-1)
  const busy =
    hasPendingApproval ||
    (lastStep?.kind === 'tools' && lastStep.tools.some((tool) => tool.toolStatus === 'running')) ||
    turn.finalMessages.some((message) => message.status === 'streaming')

  return (
    <MessageRow className="group/turn">
      <MessageContent className="gap-3.5">
        {hasWork ? (
          <WorkCollapsible
            turn={turn}
            hasPendingApproval={hasPendingApproval}
            onDecide={onDecide}
            workspace={workspace}
            replyRef={replyRef}
            over={over}
          />
        ) : null}
        <ReplyChoiceContext.Provider value={choice}>
          {hasReply ? (
            <div ref={replyRef} className={STEP_GAP}>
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
            </div>
          ) : null}
        </ReplyChoiceContext.Provider>
        {changes && over && changes.files.length > 0 ? (
          phoneTurn ? (
            <PhoneFilesChangedCard changes={changes} turn={phoneTurn} />
          ) : onReview ? (
            <FilesChangedCard changes={changes} onReview={onReview} />
          ) : null
        ) : null}
        {over ? (
          <TurnActions text={replyText(turn)} forkFrom={forkRow(turn)} onFork={onFork} pinned={pinned} />
        ) : hasWork && !turn.continued ? (
          // As tall as the actions that take its place, so what is above it moves for neither.
          <div className="-mt-2.5 flex h-7 items-center">
            {turn.live && !busy ? (
              // After a text, only once it lasts: the turn may be about to end.
              <TraceLine
                status="running"
                role="status"
                className={cn(hasReply && 'animate-in delay-300 duration-200 fill-mode-both fade-in')}
              >
                <TraceTitle>{workingLabel(preparingTool)}</TraceTitle>
              </TraceLine>
            ) : null}
          </div>
        ) : null}
      </MessageContent>
    </MessageRow>
  )
}

/** The gap between steps, and between the steps and the text after them, so a text turning into a step stays put. */
const STEP_GAP = 'flex flex-col gap-2'

function WorkCollapsible({
  turn,
  hasPendingApproval,
  onDecide,
  workspace,
  replyRef,
  over,
}: {
  turn: TurnGroup
  hasPendingApproval: boolean
  onDecide: Decide
  workspace?: string
  replyRef: RefObject<HTMLElement | null>
  /** The turn has ended and its reply is written out. */
  over: boolean
}) {
  const [userOpen, setUserOpen] = useState<boolean>()
  const now = useNow(1000)

  // While the agent is at work or needs approval, keep the trace open unless the user explicitly toggled it.
  // A text on its own is no sign that the work is over: that is when the turn ends, or when the provider says
  // the reply has begun.
  const activelyStepping = turn.live && !turn.finalMessages.some((message) => message.answer)
  const working = activelyStepping || turn.continued === true
  // Settings → Appearance → Conversation steps: Verbose keeps every turn's steps open once it settles.
  const verbose = usePrefs((state) => state.steps === 'verbose')

  // Steps that end on screen fold only where nothing being read moves (`foldFor`); otherwise they stay open until
  // the chat is opened again, or a tap folds them. A turn that had already ended starts folded.
  const [fold, setFold] = useState<'open' | 'reveal' | 'hold'>(over ? 'reveal' : 'open')
  if (working && fold !== 'open') setFold('open')
  const rootRef = useRef<HTMLDivElement>(null)
  const wasOver = useRef(over)
  const cut = useRef(false)
  const bottom = useRef(0)
  useLayoutEffect(() => {
    const ended = over && !wasOver.current
    wasOver.current = over
    if (turn.continued) cut.current = true
    if (working || verbose || fold !== 'open' || (over && !ended) || !rootRef.current) return
    const next = foldFor(rootRef.current, replyRef.current, cut.current)
    // The provider marked a reply still being written: fold early only to bring it into view.
    if (!next || (next === 'hold' && !over)) return
    bottom.current = rootRef.current.getBoundingClientRect().bottom
    setFold(next)
  }, [working, over, verbose, fold, turn.continued, replyRef])
  useLayoutEffect(() => {
    if (fold === 'hold' && rootRef.current) return holdWhileFolding(rootRef.current, bottom.current)
  }, [fold])
  const autoOpen = verbose || fold === 'open'
  const open = hasPendingApproval ? true : (userOpen ?? autoOpen)

  const allTools = turn.work.flatMap((step) => (step.kind === 'tools' ? step.tools : []))

  const measuredMs = Math.max(0, (activelyStepping ? now : turn.endedAt) - turn.startedAt)
  // `endedAt` is when the last row began, so a long reply would turn the clock back as the turn ends.
  const [shownMs, setShownMs] = useState(0)
  if (activelyStepping && measuredMs > shownMs) setShownMs(measuredMs)
  const durationMs = Math.max(measuredMs, shownMs)
  const durationLabel = formatDuration(durationMs)

  const status: 'running' | undefined = activelyStepping ? 'running' : undefined

  let headline: string
  if (hasPendingApproval) {
    headline = 'Waiting for approval'
  } else if (working) {
    headline = durationMs >= 1000 ? `Working for ${durationLabel}` : 'Working'
  } else {
    headline = durationMs >= 1000 ? `Worked for ${durationLabel}` : buildStepCountSummary(allTools.length)
  }

  return (
    // The pill is taller than its text; the margins keep the label where the bare line was and the reply 8px under it.
    <TraceCollapsible ref={rootRef} open={open} onOpenChange={setUserOpen} className="-mt-0.5 -mb-1.5">
      <TraceCollapsibleTrigger className={cn(transcriptPill, 'pr-1 touch:after:-top-3 touch:after:-bottom-2')}>
        <TraceLine status={status}>
          <TraceTitle>{headline}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      {/* No rail and no indent: a text among the steps is set exactly like the reply below them. */}
      <TraceCollapsibleContent
        keepMounted
        instant={fold === 'hold' && userOpen === undefined}
        className={cn(STEP_GAP, 'mb-0 ml-0 border-l-0 px-0')}
      >
        {turn.work.map((step) =>
          step.kind === 'tools' ? (
            <ToolTrace key={step.tools[0].id} tools={step.tools} onDecide={onDecide} workspace={workspace} />
          ) : (
            <div key={step.message.id} data-text={step.message.id} className="text-foreground">
              <AssistantMessage content={step.message.content} streaming={step.message.status === 'streaming'} />
              <ExpandBody message={step.message} className="mt-1" />
            </div>
          ),
        )}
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
