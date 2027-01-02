import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
  useMessageScrollerScrollable,
} from '@/components/ui/message-scroller'
import { openFileInPanel } from '@/lib/open-file'
import { openTurnReview } from '@/lib/open-turn-review'
import { plainText } from '@/lib/plain-text'
import { orderMessages } from '@/lib/transcript'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useTurnChanges } from '@/hooks/use-turn-changes'
import { useChat } from '@/state/chat-context'
import { useCan } from '@/state/runtimes'
import { useTerminals } from '@/state/terminal-context'
import type { Message, WakeTag } from '@/types'
import { MessageItem } from './MessageItem'
import { releaseOpeningMotion } from './opening-motion'
import { TranscriptOutline, type OutlineEntry } from './TranscriptOutline'
import { TurnView, type TurnGroup, type TurnStep } from './TurnTrace'
import { ReplyFilesContext, type ReplyChoice, type ReplyFiles } from './ui-block/reply-context'
import { WakeMarker } from './WakeMarker'
import { ReleaseFollowContext } from './use-turn-over'
import { WorkingStatus } from './WorkingStatus'

/**
 * The transcript. Each user message anchors a turn. Sending one slides the history and the new
 * question up together until that question sits near the top; the reply then streams in under it.
 * While that question stays pinned, growth below only nudges the pin. Scrolling away leaves the
 * list where you put it.
 * The latest turn sent here always has at least a screen below its question (the scroller's spacer,
 * patched in patches/@shadcn%2Freact@0.3.1.patch), so it stays in focus even after scrolling away and
 * back, or when its work trace folds up. A chat opens on its last question (`last-anchor`), or at the
 * end when that last turn fits on screen.
 * On a phone, tapping the message field leaves the list exactly where it is: the composer and the keyboard rise over
 * it, even at the end, where the list would otherwise follow its shrinking bottom edge. Back at rest, it follows again.
 * All intermediate work within a turn folds into a Whole Turn `Trace` ("Worked for …"), with the
 * final reply prose below it. While the turn runs nobody knows which text is the reply, so its steps
 * stay open; they fold once, when it ends (docs/plan/turn-text-phase.md).
 */
export function MessageList({ openingSettle = false }: { openingSettle?: boolean }) {
  const {
    activeSessionId,
    activeSession,
    messages,
    messagesLoaded,
    decideToolCall,
    forkChat,
    sendMessage,
    isWorking,
    isStreaming,
    preparingTool,
  } = useChat()
  const canFork = useCan(activeSession, 'fork')
  /** The turns this run has shown at work: more than one once a message sent meanwhile has cut it in two. */
  const [run, setRun] = useState<string[]>([])
  /** The turn at the end when the chat last stood idle, and its last row: it is over, whatever runs next. */
  const [ended, setEnded] = useState<string | null>(null)
  // A compaction works on the chat, not on a turn.
  const inTurn = isWorking && activeSession?.runKind !== 'compaction'
  const rows = useMemo(
    () => groupRows(orderMessages(messages.filter((message) => !isQueued(message))), inTurn, run, ended),
    [messages, inTurn, run, ended],
  )
  const outline = useMemo(() => buildOutline(rows), [rows])
  const turnChanges = useTurnChanges(activeSession?.external ? null : activeSessionId)
  const changesByTurn = useMemo(() => new Map(turnChanges.map((turn) => [turn.id, turn])), [turnChanges])
  const { current: terminal } = useTerminals()
  // A phone opens a turn's changes in a sheet over the chat, not the side panel.
  const isPhone = useMediaQuery('(max-width: 767px)')

  /** "Review" or a file on a turn's card: the Changes tab on that turn, scrolled to the file. */
  function review(turnId: string, path?: string) {
    if (!activeSession) return
    openTurnReview({
      terminalId: terminal?.id ?? null,
      projectId: activeSession.projectId,
      sessionId: activeSession.id,
      chatId: activeSession.worktree ? activeSession.id : null,
      turnId,
      path,
    })
  }

  // File links in replies. Rebuilt only for another chat, so replies do not draw again while one streams.
  const terminalId = terminal?.id ?? null
  const ownFolder = activeSession?.worktree ? activeSession.id : null
  const projectId = activeSession?.projectId
  const workspace = activeSession?.external ? undefined : activeSession?.workspacePath
  const files = useMemo<ReplyFiles | null>(
    () =>
      projectId && workspace
        ? {
            workspace,
            open: (path, line) => openFileInPanel(terminalId, { projectId, chatId: ownFolder }, path, line),
          }
        : null,
    [ownFolder, projectId, workspace, terminalId],
  )

  /** A choice works in the last reply while the agent is idle; the message under a reply is its answer. */
  function choiceFor(index: number): ReplyChoice {
    const next = rows[index + 1]
    return {
      open: !activeSession?.external && index === rows.length - 1 && !isWorking,
      answer: next?.kind === 'user' ? next.message.content : null,
      send: (text) => sendMessage(text),
    }
  }

  const lastRow = rows.at(-1)
  const liveTurn = lastRow?.kind === 'turn' && lastRow.turn.live ? lastRow.turn.id : null
  const lastTurn = lastRow?.kind === 'turn' ? endOf(lastRow.turn) : null
  if (!isWorking && ended !== lastTurn) setEnded(lastTurn)
  if (!isWorking && run.length > 0) setRun([])
  else if (liveTurn && !run.includes(liveTurn)) setRun([...run, liveTurn])
  // A live turn with steps shows its own "Working for …" header and a "Thinking" line at its end, so the
  // bottom WorkingStatus row would only repeat it.
  const turnShowsWorking = lastRow?.kind === 'turn' && lastRow.turn.live && lastRow.turn.work.length > 0
  // Inside the last row, not its own scroller item: a separate row adds a gap and a content-visibility
  // box, and that insert shoves the pinned question. Streaming prose already shows in the turn.
  const showStatus = isWorking && !isStreaming && !turnShowsWorking

  return (
    <ReplyFilesContext.Provider value={files}>
      <MessageScrollerProvider
        key={activeSessionId ?? 'new'}
        autoScroll
        defaultScrollPosition="last-anchor"
        scrollPreviousItemPeek={64}
      >
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport
            aria-label="Conversation"
            // On a phone the keyboard lifts the end of the chat, and moves nothing for someone reading above it
            // (scroller patch).
            data-hold-while-typing={isPhone ? '' : undefined}
          >
            <MessageScrollerContent
              aria-busy={isWorking}
              data-opening-settle={openingSettle ? '' : undefined}
              className="mx-auto w-full max-w-chat gap-7 px-4 pt-6 pb-6"
            >
              <OpeningHandoff />
              {messagesLoaded ? <EarlierHistory /> : null}
              {messagesLoaded
                ? rows.map((row, index) => {
                    const status =
                      showStatus && index === rows.length - 1 ? (
                        <div className="mt-7">
                          <WorkingStatus />
                        </div>
                      ) : null
                    return row.kind === 'wake' ? (
                      <MessageScrollerItem
                        key={`wake:${row.tag.batchId}`}
                        messageId={`wake:${row.tag.batchId}`}
                        scrollAnchor
                      >
                        <WakeMarker tag={row.tag} />
                        {status}
                      </MessageScrollerItem>
                    ) : row.kind === 'user' ? (
                      <MessageScrollerItem key={row.message.id} messageId={row.message.id} scrollAnchor>
                        <MessageItem message={row.message} />
                        {status}
                      </MessageScrollerItem>
                    ) : (
                      <MessageScrollerItem key={row.turn.id} messageId={row.turn.id}>
                        <FollowUntilOver>
                          <TurnView
                            turn={row.turn}
                            onDecide={decideToolCall}
                            workspace={activeSession?.workspacePath}
                            changes={row.turn.userMessageId ? changesByTurn.get(row.turn.userMessageId) : undefined}
                            onReview={(path) => row.turn.userMessageId && review(row.turn.userMessageId, path)}
                            phoneTurn={
                              isPhone && activeSession && !activeSession.external && row.turn.userMessageId
                                ? {
                                    projectId: activeSession.projectId,
                                    sessionId: activeSession.id,
                                    turnId: row.turn.userMessageId,
                                  }
                                : null
                            }
                            onFork={canFork ? forkChat : undefined}
                            pinned={index === rows.length - 1}
                            preparingTool={preparingTool}
                            choice={choiceFor(index)}
                          />
                        </FollowUntilOver>
                        {status}
                      </MessageScrollerItem>
                    )
                  })
                : null}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          {/* Not a scroller item: the rows that replace it must count as the opening transcript, not new turns. */}
          {messagesLoaded ? null : (
            <p className="sr-only" role="status">
              Loading conversation…
            </p>
          )}
          <TranscriptOutline entries={outline.entries} ownerOf={outline.ownerOf} />
          <MessageScrollerButton
            // On a phone the message keeps focus: iOS would move it here, and the keyboard would go mid-scroll.
            onMouseDown={isPhone ? (event) => event.preventDefault() : undefined}
            className="size-8 rounded-full touch:after:absolute touch:after:-inset-1.5 border border-border-strong bg-card shadow-(--shadow-card) hover:bg-surface-subtle"
          />
        </MessageScroller>
      </MessageScrollerProvider>
    </ReplyFilesContext.Provider>
  )
}

/** Lets a turn stop the list following its end, once the turn is over. */
function FollowUntilOver({ children }: { children: ReactNode }) {
  const { releaseFollowBottom } = useMessageScroller()
  return <ReleaseFollowContext.Provider value={releaseFollowBottom}>{children}</ReleaseFollowContext.Provider>
}

/**
 * Runs before the scroller measures a new row. A second send during the opening travel drops that
 * transform first, so the pin slide starts from the frame on screen instead of queueing behind it.
 */
function OpeningHandoff() {
  const { messages } = useChat()
  const userCount = messages.reduce((count, message) => count + (message.role === 'user' ? 1 : 0), 0)
  const previous = useRef(userCount)
  useLayoutEffect(() => {
    const grew = previous.current > 0 && userCount > previous.current
    previous.current = userCount
    if (grew) releaseOpeningMotion(true)
  }, [userCount])
  return null
}

/**
 * One outline entry per user message, with the start of the reply that follows it. Every scroll anchor
 * (user messages and wake markers) maps to the question it sits under.
 */
function buildOutline(rows: Row[]): { entries: OutlineEntry[]; ownerOf: Map<string, string> } {
  const entries: OutlineEntry[] = []
  const ownerOf = new Map<string, string>()
  let owner: OutlineEntry | null = null
  for (const row of rows) {
    if (row.kind === 'user') {
      owner = { id: row.message.id, title: plainText(row.message.content, 400) || 'Image', excerpt: '' }
      entries.push(owner)
      ownerOf.set(owner.id, owner.id)
    } else if (row.kind === 'wake') {
      if (owner) ownerOf.set(`wake:${row.tag.batchId}`, owner.id)
    } else if (owner && !owner.excerpt) {
      const reply = row.turn.finalMessages.at(-1) ?? null
      if (reply) owner.excerpt = plainText(reply.content, 400)
    }
  }
  return { entries, ownerOf }
}

/**
 * Sits at the top of the transcript. Reaching it, or pressing it, loads the next older page.
 * The scroller keeps the reader's place when those rows are prepended.
 */
function EarlierHistory() {
  const { hasOlder, loadingOlder, loadOlder } = useChat()
  const scrollable = useMessageScrollerScrollable()
  const primed = useRef(false)

  useEffect(() => {
    if (scrollable.start || scrollable.end) primed.current = true
  }, [scrollable.end, scrollable.start])

  useEffect(() => {
    if (!hasOlder || loadingOlder || !primed.current || scrollable.start) return
    primed.current = false
    void loadOlder()
  }, [hasOlder, loadOlder, loadingOlder, scrollable.start])

  if (!hasOlder && !loadingOlder) return null
  return (
    <div className="flex justify-center">
      <button
        type="button"
        disabled={loadingOlder || !hasOlder}
        onClick={() => void loadOlder()}
        className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-60"
      >
        {loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}
      </button>
    </div>
  )
}

type Row = { kind: 'user'; message: Message } | { kind: 'wake'; tag: WakeTag } | { kind: 'turn'; turn: TurnGroup }

/**
 * Groups ordered messages into user bubbles, wake markers, and assistant `TurnGroup`s.
 * Within each assistant turn:
 * - Everything up to and including the last tool call is intermediate `work` (rendered inside the
 *   collapsible `Worked for …` trace, interleaving `ToolTrace` runs and intermediate commentary).
 * - Assistant text rows after the last tool call become `finalMessages` (rendered directly below
 *   the trace, full width). If a turn never called any tools, all its text is `finalMessages`.
 *   While the turn is live that text may still be a word before the next tool, which then makes it `work`.
 * - An error the model was asked again after is `work` too: what the turn came to is the attempt after it.
 */
/**
 * A message queued while the agent works is not part of the turn yet: it shows above the composer
 * until pi delivers it, so it does not cut the live turn in two.
 */
export function isQueued(message: Message) {
  return message.queued === 'steer' || message.queued === 'followUp'
}

function groupRows(messages: Message[], isWorking: boolean, run: string[], ended: string | null): Row[] {
  const rows: Row[] = []
  let activeWakeBatch: string | null = null
  let pendingAnchorTime: number | null = null
  let turnItems: Message[] = []
  let userMessageId: string | null = null

  function flushTurn(live: boolean) {
    if (turnItems.length === 0) return
    const turn = buildTurnGroup(turnItems, pendingAnchorTime, live, userMessageId)
    turnItems = []
    if (!turn) return
    // Over before this run began, which has written nothing yet: a wake run, or a message still on its way.
    if (live && endOf(turn) === ended) turn.live = false
    // Cut by a message that went in between two tools: the run goes on below it, so this is no end yet. One that
    // was cut after a text had answered, and the message starts what comes next.
    if (!live && isWorking && turn.finalMessages.length === 0 && run.includes(turn.id)) turn.continued = true
    rows.push({ kind: 'turn', turn })
  }

  for (const message of messages) {
    if (!hasDisplayBody(message)) continue

    const wakeBatch = message.wake?.batchId ?? null
    if (wakeBatch && wakeBatch !== activeWakeBatch) {
      flushTurn(false)
      userMessageId = null
      rows.push({ kind: 'wake', tag: message.wake! })
      pendingAnchorTime = message.createdAt
    } else if (!wakeBatch && activeWakeBatch) {
      flushTurn(false)
    }
    activeWakeBatch = wakeBatch

    if (message.role === 'user') {
      // A user message waiting on a running background turn sits at the bottom as pending; flush prior turn first.
      flushTurn(false)
      rows.push({ kind: 'user', message })
      userMessageId = message.id
      pendingAnchorTime = message.status === 'pending' ? null : message.createdAt
      continue
    }

    turnItems.push(message)
  }

  // The trailing turn (if any items are left) is live while the session is working. A pending user
  // message at the bottom has already flushed the turn above it as settled, leaving nothing here.
  flushTurn(isWorking)

  return rows
}

function buildTurnGroup(
  items: Message[],
  anchorTime: number | null,
  live: boolean,
  userMessageId: string | null,
): TurnGroup | null {
  let lastToolIdx = -1
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].role === 'tool') {
      lastToolIdx = i
      break
    }
  }

  const workSlice = items.slice(0, lastToolIdx + 1)
  const finalSlice = items.slice(lastToolIdx + 1)

  const work: TurnStep[] = []
  for (const item of workSlice) {
    if (item.role === 'tool') {
      const prev = work.at(-1)
      if (prev?.kind === 'tools') prev.tools.push(item)
      else work.push({ kind: 'tools', tools: [item] })
    } else if (item.role === 'assistant' && hasAssistantBody(item)) {
      work.push({ kind: 'text', message: item })
    }
  }

  const finalMessages = finalSlice.filter((m) => m.role === 'assistant' && hasAssistantBody(m))
  while (isFailedAttempt(finalMessages[0]) && finalMessages.slice(1).some((m) => !isNote(m))) {
    work.push({ kind: 'text', message: finalMessages.shift()! })
  }
  if (work.length === 0 && finalMessages.length === 0) return null

  const firstTime = items[0].createdAt
  const startedAt = anchorTime !== null && anchorTime <= firstTime ? anchorTime : firstTime
  let endedAt = startedAt
  for (const item of items) {
    if (item.createdAt > endedAt) endedAt = item.createdAt
  }

  return {
    id: userMessageId ? `turn:${userMessageId}` : `turn:${items[0].id}`,
    userMessageId,
    work,
    finalMessages,
    startedAt,
    endedAt,
    live,
  }
}

/** A turn and the last row it has, so a turn that goes on after all is told from one that is over. */
function endOf(turn: TurnGroup): string {
  const lastStep = turn.work.at(-1)
  const last = turn.finalMessages.at(-1) ?? (lastStep?.kind === 'tools' ? lastStep.tools.at(-1) : lastStep?.message)
  return `${turn.id}:${last?.id}`
}

function isFailedAttempt(message: Message | undefined): boolean {
  return message?.content.startsWith('**The model returned an error.**') ?? false
}

/** A line the server adds itself, such as `_Stopped._` or `_Context compacted · …_`. */
function isNote(message: Message): boolean {
  return /^_[^_\n]+_$/.test(message.content.trim())
}

function hasAssistantBody(message: Message): boolean {
  return Boolean(message.content.trim()) || message.body === 'notLoaded' || message.truncated === true
}

function hasDisplayBody(message: Message): boolean {
  return message.role === 'tool' || message.role === 'user' || hasAssistantBody(message)
}
