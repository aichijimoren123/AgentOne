import { useMemo } from 'react'
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker'
import { Spinner } from '@/components/ui/spinner'
import { useNow } from '@/hooks/use-now'
import { useChat } from '@/state/chat-context'

const TOOL_NAMES: Record<string, string> = {
  bash: 'a shell command',
  read: 'a file',
  edit: 'an edit',
  write: 'a file write',
  grep: 'a search',
  find: 'a file search',
  ls: 'a folder listing',
  create_schedule: 'a schedule',
  cancel_schedule: 'a schedule change',
  start_background_task: 'a background task',
}

const READING: Record<string, string> = {
  bash: 'Running a command',
  read: 'Reading a file',
  edit: 'Editing a file',
  write: 'Writing a file',
  grep: 'Searching',
  find: 'Finding files',
  ls: 'Listing a folder',
  create_schedule: 'Scheduling',
  list_schedules: 'Checking schedules',
  cancel_schedule: 'Cancelling a schedule',
  start_background_task: 'Starting a background task',
}

/**
 * What the agent is doing right now, in one line at the end of the transcript, like a
 * "typing…" line in a messenger: waiting on you, running a tool, writing, or thinking.
 */
export function WorkingStatus() {
  const { messages, pendingToolCall, isStreaming, activeSession } = useChat()
  const now = useNow(1000)

  // A run started by a background event has no user message; the session turned "working" when it began.
  const runStartedAt = activeSession?.status === 'working' ? activeSession.updatedAt : 0
  const { startedAt, runningTool } = useMemo(() => {
    let lastUser = 0
    for (const message of messages) if (message.role === 'user') lastUser = Math.max(lastUser, message.createdAt)
    const running = messages.find((message) => message.role === 'tool' && message.toolStatus === 'running')
    return { startedAt: Math.max(lastUser, runStartedAt), runningTool: running?.toolName ?? null }
  }, [messages, runStartedAt])

  const elapsed = startedAt ? formatElapsed(now - startedAt) : null

  if (pendingToolCall) {
    const what = TOOL_NAMES[pendingToolCall.toolName ?? ''] ?? pendingToolCall.toolName ?? 'a tool call'
    return (
      <Marker role="status" className="text-[13px]">
        <MarkerIcon className="flex items-center justify-center">
          <span className="size-1.5 rounded-full bg-warning" />
        </MarkerIcon>
        <MarkerContent>
          <span className="text-foreground/80">Waiting for you</span> to approve {what}
        </MarkerContent>
      </Marker>
    )
  }

  const label = runningTool
    ? (READING[runningTool] ?? `Running ${runningTool}`)
    : isStreaming
      ? 'Writing'
      : activeSession?.runKind === 'wake'
        ? 'Looking at a background update'
        : 'Thinking'

  return (
    <Marker role="status" className="text-[13px]">
      <MarkerIcon>
        <Spinner className="size-4" aria-hidden="true" />
      </MarkerIcon>
      <MarkerContent>
        <span className="text-foreground/80">Agent</span> {label.toLowerCase()}…
        {elapsed ? <span className="ml-1.5 tabular-nums text-muted-foreground/70">{elapsed}</span> : null}
      </MarkerContent>
    </Marker>
  )
}

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
}
