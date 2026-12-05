import { useState } from 'react'
import { useChat } from '@/state/chat-context'
import type { Message } from '@/types'

/** Asks for the stored body when this row is a summary or was left out of the page. */
export function ExpandBody({ message }: { message: Message }) {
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
      className="self-start text-[12.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
    >
      {loading ? 'Loading…' : message.body === 'notLoaded' ? 'Load message' : 'Show full message'}
    </button>
  )
}
