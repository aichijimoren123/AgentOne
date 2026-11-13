import { useMemo } from 'react'
import { Trace, TraceDescription, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { Spinner } from '@/components/ui/spinner'
import { useNow } from '@/hooks/use-now'
import { useChat } from '@/state/chat-context'

/**
 * Shown at the end of the transcript while the agent is thinking before any tool call or reply row
 * has appeared (or while streaming after pure prose), using `Trace` so its typography, shimmer, and
 * alignment match `Worked for …` seamlessly.
 */
export function WorkingStatus() {
  const { messages, isStreaming, activeSession } = useChat()
  const now = useNow(1000)

  const runStartedAt = activeSession?.status === 'working' ? activeSession.updatedAt : 0
  const startedAt = useMemo(() => {
    let lastUser = 0
    for (const message of messages) if (message.role === 'user') lastUser = Math.max(lastUser, message.createdAt)
    return Math.max(lastUser, runStartedAt)
  }, [messages, runStartedAt])

  const elapsedMs = startedAt ? Math.max(0, now - startedAt) : 0
  const elapsed = elapsedMs >= 1000 ? formatElapsed(elapsedMs) : null

  if (isStreaming) return null

  const label = activeSession?.runKind === 'wake' ? 'Checking background update' : 'Thinking'

  return (
    <Trace role="status">
      <TraceLine status="running">
        <TraceIcon>
          <Spinner className="size-3.5" aria-hidden="true" />
        </TraceIcon>
        <TraceTitle>{label}</TraceTitle>
        {elapsed ? <TraceDescription>{elapsed}</TraceDescription> : null}
      </TraceLine>
    </Trace>
  )
}

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
}
