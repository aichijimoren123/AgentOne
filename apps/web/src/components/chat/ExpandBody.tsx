import { useState } from 'react'
import { useChat } from '@/state/chat-context'
import { cn } from '@/lib/utils'
import type { Message } from '@/types'
import { transcriptPill } from './transcript-pill'

/** Asks for the stored body when this row is a summary or was left out of the page. */
export function ExpandBody({ message, className }: { message: Message; className?: string }) {
  const { expandMessage } = useChat()
  const [loading, setLoading] = useState(false)
  const partial = message.body === 'notLoaded' || message.truncated === true
  if (!partial) return null

  return (
    <button
      type="button"
      disabled={loading}
      onClick={() => {
        setLoading(true)
        void expandMessage(message.id).finally(() => setLoading(false))
      }}
      className={cn(
        transcriptPill,
        'self-start disabled:pointer-events-none disabled:opacity-60 touch:after:-top-4 touch:after:-bottom-1',
        className,
      )}
    >
      {loading ? 'Loading…' : message.body === 'notLoaded' ? 'Load message' : 'Show full message'}
    </button>
  )
}
