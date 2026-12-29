import { useEffect, useState } from 'react'
import * as api from '@/api/endpoints'
import { errorMessage } from '@/api/client'
import { openEventStream } from '@/lib/event-stream'
import { EMPTY_SIDE_DRAFT, useSideDrafts, type SideQuote } from '@/state/side-chat'

export type SideTurn = {
  id: string
  question: string
  quote: SideQuote | null
  answer: string
  running: boolean
  error: string | null
}

type Update = { type: 'turn'; turn: SideTurn } | { type: 'delta'; id: string; text: string }

function update(turns: SideTurn[], event: Update) {
  const last = turns.at(-1)
  if (event.type === 'delta') {
    if (!last?.running || last.id !== event.id) return turns
    return [...turns.slice(0, -1), { ...last, answer: last.answer + event.text }]
  }
  return [...(last?.id === event.turn.id ? turns.slice(0, -1) : turns), event.turn]
}

/** The server sends a full snapshot at each (re)connect, then only the active turn changes. */
export function useSideChat(sessionId: string, key: string, model: string | null) {
  const [turns, setTurns] = useState<SideTurn[] | null>(null)
  const [pending, setPending] = useState(false)
  const [disconnected, setDisconnected] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draft = useSideDrafts((state) => state.drafts[key]) ?? EMPTY_SIDE_DRAFT
  const edit = useSideDrafts((state) => state.edit)
  const last = turns?.at(-1)
  const current = last?.running ? last : null
  const canSend = !disconnected && !!turns && !!model && !!draft.text.trim() && !current && !pending

  useEffect(
    () =>
      openEventStream(
        api.sideChatStreamUrl(sessionId),
        ['snapshot', 'turn', 'delta'],
        (type, data) => {
          if (type === 'snapshot') {
            setDisconnected(false)
            setTurns((data as { turns: SideTurn[] }).turns)
          } else setTurns((before) => update(before ?? [], data as Update))
        },
        () => setDisconnected(true),
      ),
    [sessionId],
  )

  async function send() {
    if (!canSend || !model) return
    setPending(true)
    setError(null)
    try {
      await api.askSideChat(sessionId, draft.text.trim(), model, draft.quote?.id)
      // Another message may have been quoted while the host was answering.
      const now = useSideDrafts.getState().drafts[key]
      if (now)
        edit(key, {
          text: now.text === draft.text ? '' : now.text,
          quote: now.quote === draft.quote ? undefined : now.quote,
        })
    } catch (reason) {
      setError(errorMessage(reason, 'Could not send your question.'))
    } finally {
      setPending(false)
    }
  }

  async function stop() {
    if (!current || pending) return
    setPending(true)
    setError(null)
    try {
      await api.stopSideChat(sessionId, current.id)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not stop Side Chat.'))
    } finally {
      setPending(false)
    }
  }

  return {
    turns,
    current,
    error: disconnected ? 'Side Chat disconnected. Reconnecting…' : error,
    draft,
    pending,
    canSend,
    send,
    stop,
    setText: (text: string) => edit(key, { text }),
    removeQuote: () => edit(key, { quote: undefined }),
  }
}
