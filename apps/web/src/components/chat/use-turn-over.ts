import { createContext, useContext, useLayoutEffect, useState, type RefObject } from 'react'
import { writtenOut } from './fold-steps'

/** Stops the list following its end. Nothing to stop outside a scroller (tests). */
export const ReleaseFollowContext = createContext<() => void>(() => {})

/** A reply that is never written out does not keep the turn open. */
const GIVE_UP_MS = 2000

/**
 * True once a turn is over for the reader: the agent is done and the reply's last words are on screen. Until then
 * the list follows them; from here on nothing moves the reply, whatever is added below it.
 */
export function useTurnOver(working: boolean, replyRef: RefObject<HTMLElement | null>): boolean {
  const release = useContext(ReleaseFollowContext)
  const [over, setOver] = useState(!working)
  if (working && over) setOver(false)
  useLayoutEffect(() => {
    if (working || over) return
    const started = performance.now()
    let frame = 0
    const check = () => {
      if (!writtenOut(replyRef.current) && performance.now() - started < GIVE_UP_MS) {
        frame = requestAnimationFrame(check)
        return
      }
      release()
      setOver(true)
    }
    check()
    return () => cancelAnimationFrame(frame)
  }, [working, over, replyRef, release])
  return over && !working
}
