/** Longer than the 200ms the steps take to fold, with room for a slow frame. */
const FOLD_MS = 400

function viewportOf(node: HTMLElement) {
  return node.closest<HTMLElement>('[data-slot="message-scroller-viewport"]')
}

/** On a phone the list runs on under the composer (index.css, `data-under-composer`); this is where that starts. */
function visibleBottom(viewport: HTMLElement) {
  const under = viewport.closest<HTMLElement>('[data-under-composer]')
  const covered = under ? -Number.parseFloat(getComputedStyle(under).marginBottom) || 0 : 0
  return viewport.getBoundingClientRect().bottom - covered
}

export type Fold = 'reveal' | 'hold' | null

/**
 * How the steps of a turn can fold without moving what is being read. `root` holds the header and the steps,
 * `reply` the text below them.
 * - `reveal`: the header is on screen and the reply below it, so folding brings the reply into view.
 * - `hold`: the reply is on screen, or above it, and the list can scroll back by as much as the steps take.
 * - `null`: folding would pull something away: the reply, the steps being read, or what follows a turn that a
 *   message cut in two (`cut`). Leave them open.
 */
export function foldFor(root: HTMLElement, reply: HTMLElement | null, cut: boolean): Fold {
  const viewport = viewportOf(root)
  // The first is the turn's own; those of its tools are inside it.
  const panel = root.querySelector<HTMLElement>('[data-slot="trace-collapsible-content"]')
  if (!viewport || !panel) return 'reveal'
  const top = viewport.getBoundingClientRect().top
  const steps = panel.getBoundingClientRect()
  const room = viewport.scrollTop >= steps.height
  if (cut) return steps.bottom <= top && room ? 'hold' : null
  if (!reply || reply.getBoundingClientRect().top >= visibleBottom(viewport)) {
    return root.getBoundingClientRect().top >= top ? 'reveal' : null
  }
  return room ? 'hold' : null
}

/** Whether the words of a reply are all on screen: they are revealed a moment after they arrive (`useSmoothStream`). */
export function writtenOut(reply: HTMLElement | null): boolean {
  return !reply?.querySelector('.markdown[data-streaming]')
}

/** Keeps what follows the steps where it is while they fold, by scrolling as they shrink. */
export function holdWhileFolding(root: HTMLElement, bottom: number): (() => void) | undefined {
  const viewport = viewportOf(root)
  if (!viewport) return
  const hold = () => {
    const moved = root.getBoundingClientRect().bottom - bottom
    if (Math.abs(moved) >= 1) viewport.scrollTop += moved
  }
  hold()
  if (typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(hold)
  observer.observe(root)
  const timer = window.setTimeout(() => observer.disconnect(), FOLD_MS)
  return () => {
    observer.disconnect()
    window.clearTimeout(timer)
  }
}
