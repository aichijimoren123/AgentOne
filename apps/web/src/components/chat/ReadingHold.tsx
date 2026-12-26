import { Component, type ReactNode, type RefObject } from 'react'

type ReadingHoldProps = {
  /** The turn whose reply is being read. Its texts carry `data-text`, the message id, wherever they are. */
  turnRef: RefObject<HTMLElement | null>
  /** The reply has left the steps, which fold in the same update. */
  replyOut: boolean
  children: ReactNode
}

/** A block of text on screen: the message, which of its blocks, and where its top was. */
type Spot = { text: string; index: number; top: number }

const BLOCKS = ':is(p, li, pre, table, h1, h2, h3, h4, h5, h6)'
/** Longer than the steps' 200ms fold, with room for a slow frame. */
const FOLD_MS = 400

/**
 * Keeps the paragraph being read where it is when a turn ends. The reply moves from among the steps to below them,
 * where its lines are longer, and the steps above it fold away; both would pull it out from under the reader. With
 * the steps' header in view the fold is what they are looking at, and nothing is held.
 *
 * A class, because only `getSnapshotBeforeUpdate` can measure the page React is about to change.
 */
export class ReadingHold extends Component<ReadingHoldProps> {
  private observer: ResizeObserver | null = null
  private timer = 0

  getSnapshotBeforeUpdate(previous: ReadingHoldProps): Spot | null {
    return !previous.replyOut && this.props.replyOut ? readingSpot(this.props.turnRef.current) : null
  }

  componentDidUpdate(_props: ReadingHoldProps, _state: unknown, spot: Spot | null) {
    const turn = this.props.turnRef.current
    const viewport = viewportOf(turn)
    if (!spot || !turn || !viewport) return
    const hold = () => {
      const block = blocksOf(turn, spot.text)[spot.index]
      const moved = block ? block.getBoundingClientRect().top - spot.top : 0
      if (Math.abs(moved) >= 1) viewport.scrollTop += moved
    }
    hold()
    this.release()
    if (typeof ResizeObserver === 'undefined') return
    this.observer = new ResizeObserver(hold)
    this.observer.observe(turn)
    this.timer = window.setTimeout(() => this.release(), FOLD_MS)
  }

  componentWillUnmount() {
    this.release()
  }

  private release() {
    this.observer?.disconnect()
    this.observer = null
    window.clearTimeout(this.timer)
  }

  render() {
    return this.props.children
  }
}

function viewportOf(turn: HTMLElement | null) {
  return turn?.closest<HTMLElement>('[data-slot="message-scroller-viewport"]') ?? null
}

function blocksOf(turn: HTMLElement, text: string) {
  return [...turn.querySelectorAll<HTMLElement>(`[data-text="${CSS.escape(text)}"] ${BLOCKS}`)]
}

/** The block about where the eye rests, a third of the way down, once the steps' header has scrolled off the top. */
function readingSpot(turn: HTMLElement | null): Spot | null {
  const viewport = viewportOf(turn)
  if (!turn || !viewport) return null
  const { top, bottom, height } = viewport.getBoundingClientRect()
  if (turn.getBoundingClientRect().top >= top) return null
  const text = [...turn.querySelectorAll<HTMLElement>('[data-text]')].at(-1)?.dataset.text
  if (!text) return null
  const tops = blocksOf(turn, text).map((block) => block.getBoundingClientRect().top)
  const eye = top + height / 3
  let index = -1
  tops.forEach((value, at) => {
    if (value < top || value > bottom) return
    if (index === -1 || Math.abs(value - eye) < Math.abs(tops[index] - eye)) index = at
  })
  return index === -1 ? null : { text, index, top: tops[index] }
}
