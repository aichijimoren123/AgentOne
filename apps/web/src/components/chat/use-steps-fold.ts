import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { foldFor, holdWhileFolding } from './fold-steps'

type StepsFold = {
  /** The agent is still at its steps, or a message cut this turn and it goes on below. */
  working: boolean
  /** The turn has ended and its reply is written out (`useTurnOver`). */
  over: boolean
  /** The agent goes on below a message that cut this turn in two. */
  continued: boolean
  /** Keep Steps Open: never fold. */
  keep: boolean
  /** The header, and what folds under it. */
  rootRef: RefObject<HTMLElement | null>
  replyRef: RefObject<HTMLElement | null>
}

/**
 * Whether what a turn showed on the way is still open. When the turn ends on screen it folds only where nothing
 * being read moves (`foldFor`); otherwise it stays until the chat is opened again. A turn that had already ended
 * starts folded. `instant`: the fold is hidden from the reader by scrolling, so it takes no time.
 */
export function useStepsFold({ working, over, continued, keep, rootRef, replyRef }: StepsFold) {
  const [fold, setFold] = useState<'open' | 'reveal' | 'hold'>(over ? 'reveal' : 'open')
  if (working && fold !== 'open') setFold('open')
  const wasOver = useRef(over)
  const cut = useRef(false)
  const bottom = useRef(0)
  useLayoutEffect(() => {
    const ended = over && !wasOver.current
    wasOver.current = over
    if (continued) cut.current = true
    if (working || keep || fold !== 'open' || (over && !ended) || !rootRef.current) return
    const next = foldFor(rootRef.current, replyRef.current, cut.current)
    // The provider marked a reply still being written: fold early only to bring it into view.
    if (!next || (next === 'hold' && !over)) return
    bottom.current = rootRef.current.getBoundingClientRect().bottom
    setFold(next)
  }, [working, over, keep, fold, continued, rootRef, replyRef])
  useLayoutEffect(() => {
    if (fold === 'hold' && rootRef.current) return holdWhileFolding(rootRef.current, bottom.current)
  }, [fold, rootRef])
  return { open: keep || fold === 'open', instant: fold === 'hold' }
}
