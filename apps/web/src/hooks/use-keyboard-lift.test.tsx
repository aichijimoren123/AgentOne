import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { liftFrames, springLeft, useKeyboardLift } from './use-keyboard-lift'

const realAnimate = Element.prototype.animate
const realMatchMedia = window.matchMedia
let bottom = 800
let reduced = false
let played: { element: Element; frames: Keyframe[]; cancelled: boolean }[] = []

beforeEach(() => {
  bottom = 800
  reduced = false
  played = []
  window.matchMedia = ((query: string) => ({ matches: reduced && query.includes('reduced-motion') })) as never
  Element.prototype.animate = function (this: Element, frames: Keyframe[]) {
    const entry = { element: this, frames, cancelled: false }
    played.push(entry)
    return { onfinish: null, cancel: () => (entry.cancelled = true) } as unknown as Animation
  } as typeof Element.prototype.animate
})

afterEach(() => {
  cleanup()
  Element.prototype.animate = realAnimate
  window.matchMedia = realMatchMedia
})

function Card({ active = true, inset = 0 }: { active?: boolean; inset?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useKeyboardLift(ref, active, inset)
  return (
    <div data-keyboard-dock="">
      <div
        ref={(node) => {
          ref.current = node
          if (node) node.getBoundingClientRect = () => ({ bottom }) as DOMRect
        }}
      />
    </div>
  )
}

const resize = () => act(() => void window.dispatchEvent(new Event('resize')))

test('the spring starts at the whole offset, never passes rest, and ends on it', () => {
  expect(springLeft(0)).toBe(1)
  const offsets = liftFrames(300).map((frame) => Number.parseFloat(String(frame.translate).split(' ')[1]))
  expect(offsets[0]).toBe(300)
  expect(offsets.at(-1)).toBe(0)
  for (let i = 1; i < offsets.length; i++) expect(offsets[i]).toBeLessThan(offsets[i - 1])
})

test('a shorter window slides the dock up from where the card was, and back down', () => {
  const { container } = render(<Card />)
  expect(played).toHaveLength(0)
  bottom = 500
  resize()
  expect(played[0].element).toBe(container.querySelector('[data-keyboard-dock]')!)
  expect(played[0].frames[0]).toEqual({ translate: '0 300px' })
  bottom = 800
  resize()
  expect(played[0].cancelled).toBe(true)
  expect(played[1].frames[0]).toEqual({ translate: '0 -300px' })
})

test('padding from the keyboard inset slides it the same way', () => {
  const { rerender } = render(<Card />)
  bottom = 440
  rerender(<Card inset={360} />)
  expect(played[0].frames[0]).toEqual({ translate: '0 360px' })
})

test('browser chrome, Reduce Motion and an inactive composer do not slide', () => {
  const { rerender } = render(<Card />)
  bottom = 790
  resize()
  reduced = true
  bottom = 500
  resize()
  reduced = false
  rerender(<Card active={false} />)
  bottom = 800
  resize()
  expect(played).toHaveLength(0)
})
