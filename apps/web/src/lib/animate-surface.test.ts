import { afterEach, beforeEach, expect, test } from 'bun:test'
import { animateSurface } from './animate-surface'

type Played = {
  frames: Keyframe[]
  options: KeyframeAnimationOptions
  cancelled: boolean
  onfinish: (() => void) | null
  cancel: () => void
}

const originalAnimate = Element.prototype.animate
const originalMatchMedia = window.matchMedia
let played: Played[] = []

beforeEach(() => {
  played = []
  Element.prototype.animate = function (frames, options) {
    const animation: Played = {
      frames: frames as Keyframe[],
      options: options as KeyframeAnimationOptions,
      cancelled: false,
      onfinish: null,
      cancel: () => {
        animation.cancelled = true
      },
    }
    played.push(animation)
    return animation as unknown as Animation
  }
})

afterEach(() => {
  Element.prototype.animate = originalAnimate
  window.matchMedia = originalMatchMedia
  document.body.replaceChildren()
})

function surface() {
  const node = document.createElement('div')
  document.body.append(node)
  return node
}

function motion(open: boolean, onClosed = () => {}) {
  return {
    open,
    from: 'translateY(6px) scale(1, 0.94)',
    to: 'translateY(3px) scale(1, 0.98)',
    duration: 220,
    opacityDuration: 110,
    easing: 'ease-out',
    onClosed,
  }
}

test('opens from its trigger, fully shown before it settles, and leaves no animation behind', () => {
  animateSurface(surface(), motion(true))
  const [fade, move] = played
  expect(fade.frames).toEqual([{ opacity: '0' }, { opacity: 1 }])
  expect(move.frames).toEqual([{ transform: 'translateY(6px) scale(1, 0.94)' }, { transform: 'none' }])
  expect(Number(fade.options.duration)).toBeLessThan(Number(move.options.duration))
  move.onfinish?.()
  expect(played.every((animation) => animation.cancelled)).toBe(true)
})

test('closing halfway carries on from the frame on screen and reports only its own end', () => {
  const node = surface()
  let closed = 0
  animateSurface(node, motion(true))
  const opening = played[1]
  // What the browser would compute halfway through the opening.
  node.style.opacity = '0.4'
  node.style.transform = 'matrix(1, 0, 0, 0.97, 0, 3)'
  animateSurface(
    node,
    motion(false, () => (closed += 1)),
  )
  const [, , fade, move] = played
  expect(opening.cancelled).toBe(true)
  expect(fade.frames[0]).toEqual({ opacity: '0.4' })
  expect(move.frames[0]).toEqual({ transform: 'matrix(1, 0, 0, 0.97, 0, 3)' })
  opening.onfinish?.()
  expect(closed).toBe(0)
  move.onfinish?.()
  expect(closed).toBe(1)
})

test('reopening while it closes does not report a close', () => {
  const node = surface()
  let closed = 0
  animateSurface(
    node,
    motion(false, () => (closed += 1)),
  )
  const closing = played[1]
  animateSurface(node, motion(true))
  closing.onfinish?.()
  expect(closed).toBe(0)
})

test('with Reduce Motion it only fades', () => {
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce') })) as typeof window.matchMedia
  animateSurface(surface(), motion(true))
  const [fade, move] = played
  expect(fade.frames).toEqual([{ opacity: '0' }, { opacity: 1 }])
  expect(move.frames).toEqual([{ transform: 'none' }, { transform: 'none' }])
  expect(fade.options.duration).toBe(150)
})
