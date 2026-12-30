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

/** The thread as the host has it: a full snapshot at each (re)connect, then only the active turn changes. */
export function useSideThread(sessionId: string) {
  const [turns, setTurns] = useState<SideTurn[] | null>(null)
  const [connected, setConnected] = useState(true)

  useEffect(
    () =>
      openEventStream(
        api.sideChatStreamUrl(sessionId),
        ['snapshot', 'turn', 'delta'],
        (type, data) => {
          if (type === 'snapshot') {
            setConnected(true)
            setTurns((data as { turns: SideTurn[] }).turns)
          } else setTurns((before) => update(before ?? [], data as Update))
        },
        () => setConnected(false),
      ),
    [sessionId],
  )
  return { turns, connected }
}

/** The unsent question, and sending or stopping. What the host is doing comes from the thread, never from here. */
export function useSideComposer({
  sessionId,
  draftKey,
  model,
  ready,
  connected,
  runningId,
}: {
  sessionId: string
  draftKey: string
  model: string | null
  /** The first snapshot is in. */
  ready: boolean
  connected: boolean
  /** The question being answered: the button stops it. */
  runningId: string | null
}) {
  /** A send or a stop is on its way to the host. */
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draft = useSideDrafts((state) => state.drafts[draftKey]) ?? EMPTY_SIDE_DRAFT
  const edit = useSideDrafts((state) => state.edit)
  const canSend = ready && connected && !busy && runningId === null && model !== null && draft.text.trim() !== ''

  async function request(run: () => Promise<unknown>, failed: string) {
    setBusy(true)
    setError(null)
    try {
      await run()
    } catch (reason) {
      setError(errorMessage(reason, failed))
    } finally {
      setBusy(false)
    }
  }

  const send = () =>
    request(async () => {
      await api.askSideChat(sessionId, draft.text.trim(), model!, draft.quote?.id)
      // Another message may have been quoted, or more typed, while the host was answering.
      const now = useSideDrafts.getState().drafts[draftKey]
      if (now)
        edit(draftKey, {
          text: now.text === draft.text ? '' : now.text,
          quote: now.quote === draft.quote ? undefined : now.quote,
        })
    }, 'Could not send your question.')

  return {
    draft,
    busy,
    canSend,
    problem: !connected
      ? 'Side Chat disconnected. Reconnecting…'
      : (error ?? (model ? null : 'Select a model in the main chat first.')),
    send,
    stop: () => request(() => api.stopSideChat(sessionId, runningId!), 'Could not stop Side Chat.'),
    setText: (text: string) => edit(draftKey, { text }),
    removeQuote: () => edit(draftKey, { quote: undefined }),
  }
}
