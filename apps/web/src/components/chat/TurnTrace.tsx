import { useRef, useState, type RefObject } from 'react'
import { usePrefs } from '@/state/prefs'
import { Message as MessageRow, MessageContent } from '@/components/ui/message'
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import type { Message, ToolDecision, TurnChanges } from '@/types'
import { AssistantMessage } from './AssistantMessage'
import { ExpandBody } from './ExpandBody'
import { FilesChangedCard } from './FilesChangedCard'
import type { TurnRef } from './PhoneChangesSheet'
import { PhoneFilesChangedCard } from './PhoneFilesChangedCard'
import { PhoneTurnWork } from './PhoneTurnWork'
import { nowRunning } from './tool-copy'
import { ToolTrace } from './ToolTrace'
import { SideQuestion } from './SideQuestion'
import { TurnActions } from './TurnActions'
import { transcriptPill } from './transcript-pill'
import { turnActivity, useTurnWork } from './turn-work'
import { useStepsFold } from './use-steps-fold'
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
 * - On a phone the steps open in a sheet instead (`PhoneTurnWork`), and that line also names the tool running.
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
  // A phone keeps the steps in a sheet, unless Keep Steps Open asks for them in the chat.
  const isPhone = useMediaQuery('(max-width: 767px)')
  const stepsInChat = usePrefs((state) => state.steps === 'verbose')
  const inSheet = isPhone && !stepsInChat
  const working = turn.live || turn.continued === true
  const replyRef = useRef<HTMLDivElement>(null)
  const over = useTurnOver(working, replyRef)
  const hasReply = turn.finalMessages.length > 0
  const { hasPendingApproval, runningTool, thinking } = turnActivity(turn)
  const [userOpen, setUserOpen] = useState<boolean>()
  // Folded by hand, the steps take the text being written with them: until the turn ends it may be one more step.
  const tucked =
    hasWork &&
    !inSheet &&
    turn.live &&
    userOpen === false &&
    !hasPendingApproval &&
    !turn.finalMessages.some((message) => message.answer)
  const replyShown = hasReply && !tucked
  const lastReply = turn.finalMessages.at(-1)
  const activity =
    thinking || (tucked && !runningTool)
      ? workingLabel(preparingTool)
      : inSheet && turn.live && runningTool && !hasPendingApproval
        ? nowRunning(runningTool, workspace)
        : null

  return (
    <MessageRow className="group/turn">
      <MessageContent className="gap-3.5">
        {hasWork && inSheet ? (
          <PhoneTurnWork
            turn={turn}
            onDecide={onDecide}
            workspace={workspace}
            thinking={thinking ? activity : null}
            replyRef={replyRef}
            over={over}
          />
        ) : hasWork ? (
          <WorkCollapsible
            turn={turn}
            hasPendingApproval={hasPendingApproval}
            onDecide={onDecide}
            workspace={workspace}
            replyRef={replyRef}
            over={over}
            userOpen={userOpen}
            onUserOpen={setUserOpen}
          />
        ) : null}
        <ReplyChoiceContext.Provider value={choice}>
          {hasReply ? (
            <div
              ref={replyRef}
              className={inSheet ? PHONE_TEXT_GAP : cn(STEP_GAP, 'has-[.markdown]:pb-4', tucked && 'hidden')}
            >
              {turn.finalMessages.map((message) => (
                <div key={message.id} data-text={message.id} className={inSheet ? 'has-[.markdown]:pb-4' : undefined}>
                  <AssistantMessage content={message.content} streaming={message.status === 'streaming'} />
                  {/* On touch its 44px target needs the room. */}
                  <ExpandBody message={message} className="mt-2 touch:mt-4" />
                  {message !== lastReply && <SideQuestion message={message} />}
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
          <TurnActions
            text={replyText(turn)}
            forkFrom={forkRow(turn)}
            onFork={onFork}
            pinned={pinned}
            quote={lastReply}
          />
        ) : (hasWork || replyShown) && !turn.continued ? (
          // As tall as the actions that take its place, so what is above it moves for neither.
          <div className="-mt-2.5 flex h-7 items-center gap-1 touch:h-11">
            {replyShown && lastReply && <SideQuestion className="-ml-1.5" message={lastReply} />}
            {activity ? (
              // After a text, only once it lasts: the turn may be about to end.
              <TraceLine
                status="running"
                role="status"
                className={cn(
                  'max-md:text-subhead',
                  replyShown && 'animate-in delay-300 duration-200 fill-mode-both fade-in',
                )}
              >
                <TraceTitle>{activity}</TraceTitle>
              </TraceLine>
            ) : null}
          </div>
        ) : null}
      </MessageContent>
    </MessageRow>
  )
}

/**
 * The gap between steps, and between the steps and the text after them, so a text turning into a step stays put.
 * Two texts in a row are a paragraph apart.
 */
const STEP_GAP = 'flex flex-col gap-2 [&>[data-text]+[data-text]]:mt-2'
/** The same on a phone, where only the words are in the chat: the gap `PhoneTurnWork` sets them at. */
const PHONE_TEXT_GAP = 'flex flex-col gap-3.5'

function WorkCollapsible({
  turn,
  hasPendingApproval,
  onDecide,
  workspace,
  replyRef,
  over,
  userOpen,
  onUserOpen,
}: {
  turn: TurnGroup
  hasPendingApproval: boolean
  onDecide: Decide
  workspace?: string
  replyRef: RefObject<HTMLElement | null>
  /** The turn has ended and its reply is written out. */
  over: boolean
  /** What the user chose with the header, if anything. */
  userOpen: boolean | undefined
  onUserOpen: (open: boolean) => void
}) {
  const { headline, stepping } = useTurnWork(turn)
  // Settings → Appearance → Conversation steps: Verbose keeps every turn's steps open once it settles.
  const verbose = usePrefs((state) => state.steps === 'verbose')
  const rootRef = useRef<HTMLDivElement>(null)
  // Open while the agent is at work or needs approval, unless the user explicitly toggled it.
  const fold = useStepsFold({
    working: stepping || turn.continued === true,
    over,
    continued: turn.continued === true,
    keep: verbose,
    rootRef,
    replyRef,
  })
  const open = hasPendingApproval ? true : (userOpen ?? fold.open)

  return (
    // The pill is taller than its text; the margins keep the label where the bare line was and the reply 8px under it.
    <TraceCollapsible ref={rootRef} open={open} onOpenChange={onUserOpen} className="-mt-0.5 -mb-1.5">
      <TraceCollapsibleTrigger className={cn(transcriptPill, 'pr-1 touch:after:-top-3 touch:after:-bottom-2')}>
        <TraceLine status={stepping ? 'running' : undefined}>
          <TraceTitle>{headline}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      {/* No rail and no indent: a text among the steps is set exactly like the reply below them. */}
      <TraceCollapsibleContent
        keepMounted
        instant={fold.instant && userOpen === undefined}
        className={cn(STEP_GAP, 'mb-0 ml-0 border-l-0 px-0')}
      >
        {turn.work.map((step) =>
          step.kind === 'tools' ? (
            <ToolTrace key={step.tools[0].id} tools={step.tools} onDecide={onDecide} workspace={workspace} />
          ) : (
            <div key={step.message.id} data-text={step.message.id} className="group/step text-foreground">
              <SideQuestion
                message={step.message}
                className="float-right ml-1 hoverable:opacity-0 hoverable:group-hover/step:opacity-100 focus-visible:opacity-100"
              />
              <AssistantMessage content={step.message.content} streaming={step.message.status === 'streaming'} />
              <ExpandBody message={step.message} className="mt-2 touch:mt-4" />
            </div>
          ),
        )}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}
