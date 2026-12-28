import { prefersReducedMotion } from '@/hooks/use-reduced-motion'

/** The phone push, as `phone-page` in index.css draws it between routes: same curve, time and parallax. */
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const SLIDE_MS = 480
const REDUCED_MS = 150
/** How far the page underneath moves while the one on top crosses the whole screen. */
const PARALLAX = 0.25
/** The curve has covered 98% of the way by now: to the eye the page has arrived, so the keyboard can follow. */
export const ARRIVED_MS = 300

/** Whether a page slides at all: not with Reduce Motion, nor where nothing is laid out (tests). */
export function pageSlides(page: HTMLElement | null) {
  return canMove(page) && !prefersReducedMotion()
}

function canMove(page: HTMLElement | null) {
  return page !== null && page.clientWidth > 0 && typeof page.animate === 'function'
}

type Layers = {
  /** The page being covered. */
  list: HTMLElement | null
  /** The New Chat page. Shut, only its composer's row is left in it, at the bottom of the list. */
  page: HTMLElement
  /** The composer inside the page. */
  dock: HTMLElement
  /** Empty layers under and over the page, for the picture of what is leaving. */
  under: HTMLElement
  over: HTMLElement
}

/** What was on screen just before React changed it. */
type Before = { layers: Layers; opening: boolean; pageX: number; listX: number }

/**
 * Slides the New Chat page over a list and back. The page and the list share one composer element, which has to be
 * in both while they move, so a still copy stands in for the one that is leaving: the row on the list as the page
 * comes in, the page as it goes. `before` takes the copy ahead of the change, `play` moves everything after it. A
 * slide that is interrupted goes on from the frame it was at.
 */
export function createPageSlide() {
  let running: Animation[] = []
  let layers: Layers | null = null

  function stop() {
    layers?.under.replaceChildren()
    layers?.over.replaceChildren()
    for (const animation of running) {
      animation.onfinish = null
      animation.cancel()
    }
    running = []
  }

  return {
    before(next: Layers, opening: boolean): Before | null {
      if (!canMove(next.page)) return null
      layers = next
      const width = next.page.clientWidth
      const moving = running.length > 0
      const leaving = next.over.firstElementChild
      const before: Before = {
        layers: next,
        opening,
        pageX: opening ? (leaving ? offsetOf(leaving) : width) : offsetOf(next.page),
        listX: moving && next.list ? offsetOf(next.list) : opening ? 0 : -width * PARALLAX,
      }
      const copy = opening ? stillOf(next.dock) : stillOf(next.page)
      if (opening) Object.assign(copy.style, { position: 'absolute', inset: 'auto 0 0' })
      stop()
      ;(opening ? next.under : next.over).append(copy)
      return before
    },

    play({ layers: { list, page, under, over }, opening, pageX, listX }: Before) {
      const width = page.clientWidth
      const reduced = prefersReducedMotion()
      const move = (element: Element | null, from: number, to: number) => {
        if (!element) return
        const frames = [{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }]
        running.push(element.animate(frames, { duration: SLIDE_MS, easing: EASE, fill: 'both' }))
      }
      if (reduced) {
        const target = opening ? page : over.firstElementChild
        const opacity = opening ? [0, 1] : [1, 0]
        if (target) running.push(target.animate({ opacity }, { duration: REDUCED_MS, easing: 'ease', fill: 'both' }))
      } else if (opening) {
        move(page, pageX, 0)
        move(list, listX, -width * PARALLAX)
        move(under.firstElementChild, listX, -width * PARALLAX)
      } else {
        move(over.firstElementChild, pageX, width)
        move(list, listX, 0)
        // The row is the list's again.
        move(page, listX, 0)
      }
      if (running[0]) running[0].onfinish = stop
    },

    stop,
  }
}

function offsetOf(element: Element) {
  const { transform } = getComputedStyle(element)
  return transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m41 : 0
}

/** A picture of an element: nothing in it can be reached, focused, or found by its id. */
function stillOf(element: HTMLElement) {
  const copy = element.cloneNode(true) as HTMLElement
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  for (const node of [copy, ...copy.querySelectorAll<HTMLElement>('[id], [name]')]) {
    node.removeAttribute('id')
    node.removeAttribute('name')
  }
  // The copy starts where the original is on screen; the slide moves it from there.
  copy.style.transform = 'none'
  return copy
}
