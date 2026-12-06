import { expect, test } from 'bun:test'
import {
  GLYPH_ENTER_AT,
  GLYPH_ENTER_TIME,
  GLYPH_EXIT_AT,
  GLYPH_EXIT_TIME,
  GLYPH_TRAVEL_PX,
  SEND_STOP_EASE,
  SQUARE_EXIT_SCALE,
  continuityProgress,
  glyphAt,
  playSendStopMorph,
  sendStopDuration,
  sendStopFrames,
  type MorphTarget,
} from './send-stop-motion'

const LAYOUT_PROPS = ['width', 'height', 'top', 'left', 'right', 'bottom', 'margin', 'marginTop', 'marginLeft']

test('the fade windows leave a gap so the glyphs do not crossfade', () => {
  expect(GLYPH_EXIT_TIME).toBeGreaterThanOrEqual(0.25)
  expect(GLYPH_EXIT_TIME).toBeLessThanOrEqual(0.35)
  expect(GLYPH_ENTER_TIME).toBeGreaterThanOrEqual(0.45)
  expect(GLYPH_ENTER_TIME).toBeLessThanOrEqual(0.55)
  expect(GLYPH_ENTER_TIME).toBeGreaterThan(GLYPH_EXIT_TIME)
  // Offsets sit on the curve, ahead of the clock, because the easing runs before them.
  expect(GLYPH_EXIT_AT).toBeCloseTo(continuityProgress(GLYPH_EXIT_TIME), 5)
  expect(GLYPH_ENTER_AT).toBeCloseTo(continuityProgress(GLYPH_ENTER_TIME), 5)
  expect(GLYPH_ENTER_AT).toBeGreaterThan(GLYPH_EXIT_AT)
  expect(GLYPH_TRAVEL_PX).toBe(8)
  expect(SQUARE_EXIT_SCALE).toBeGreaterThanOrEqual(0.6)
  expect(SQUARE_EXIT_SCALE).toBeLessThan(1)
})

test('send to stop slides the arrow up and fades it before the square appears', () => {
  const { arrow, square } = sendStopFrames('stop', false)
  const early = glyphAt(arrow, 0.12)
  expect(early.opacity).toBeGreaterThan(0.3)
  expect(early.y).toBeLessThan(0)
  expect(early.y).toBeGreaterThan(-GLYPH_TRAVEL_PX)
  const leaving = glyphAt(arrow, 0.25)
  expect(leaving.opacity).toBeLessThan(0.15)
  expect(leaving.y).toBeLessThan(-6)
  const gone = glyphAt(arrow, GLYPH_EXIT_TIME)
  expect(gone.opacity).toBeCloseTo(0, 2)
  expect(gone.y).toBeCloseTo(-GLYPH_TRAVEL_PX, 2)
  expect(gone.scale).toBeCloseTo(1, 2)
  expect(glyphAt(square, 0.45).opacity).toBeCloseTo(0, 2)
  expect(glyphAt(square, 0.55).opacity).toBeGreaterThan(0.1)
  expect(glyphAt(square, 1).opacity).toBeCloseTo(1, 2)
  expect(glyphAt(square, 0.75).y).toBeCloseTo(0, 2)
  expect(glyphAt(square, 0.75).scale).toBeCloseTo(1, 2)
  for (const frame of square) {
    if (typeof frame.transform === 'string') expect(frame.transform).toBe('translateY(0px) scale(1)')
  }
  expect(onlyMotionProps(arrow, square)).toBe(true)
})

test('stop to send shrinks the square, then brings the arrow up from below', () => {
  const { arrow, square } = sendStopFrames('send', false)
  expect(glyphAt(square, 0).opacity).toBeCloseTo(1, 2)
  expect(glyphAt(square, 0).scale).toBeCloseTo(1, 2)
  const gone = glyphAt(square, GLYPH_EXIT_TIME)
  expect(gone.opacity).toBeCloseTo(0, 2)
  expect(gone.y).toBeCloseTo(0, 2)
  expect(gone.scale).toBeCloseTo(SQUARE_EXIT_SCALE, 2)

  expect(glyphAt(arrow, 0).y).toBeCloseTo(GLYPH_TRAVEL_PX, 2)
  expect(glyphAt(arrow, 0).opacity).toBeCloseTo(0, 2)
  const waiting = glyphAt(arrow, GLYPH_ENTER_TIME)
  expect(waiting.opacity).toBeCloseTo(0, 2)
  expect(waiting.y).toBeCloseTo(GLYPH_TRAVEL_PX / 2, 1)
  const arriving = glyphAt(arrow, 0.7)
  expect(arriving.opacity).toBeGreaterThan(0.4)
  expect(arriving.y).toBeLessThan(GLYPH_TRAVEL_PX / 2)
  expect(arriving.y).toBeGreaterThan(0)
  expect(glyphAt(arrow, 1).opacity).toBeCloseTo(1, 2)
  expect(glyphAt(arrow, 1).y).toBeCloseTo(0, 2)
  expect(onlyMotionProps(arrow, square)).toBe(true)
})

test('reduced motion fades in place, with no slide or shrink', () => {
  for (const toward of ['stop', 'send'] as const) {
    const { arrow, square } = sendStopFrames(toward, true)
    for (const frame of [...arrow, ...square]) {
      expect(Object.keys(frame).sort()).toEqual(['offset', 'opacity'])
    }
    const outgoing = toward === 'stop' ? arrow : square
    const incoming = toward === 'stop' ? square : arrow
    expect(glyphAt(outgoing, 0).opacity).toBeCloseTo(1, 2)
    expect(glyphAt(outgoing, GLYPH_EXIT_TIME).opacity).toBeCloseTo(0, 2)
    expect(glyphAt(outgoing, GLYPH_EXIT_TIME).y).toBeNull()
    expect(glyphAt(outgoing, GLYPH_EXIT_TIME).scale).toBeNull()
    expect(glyphAt(incoming, 0.45).opacity).toBeCloseTo(0, 2)
    expect(glyphAt(incoming, 0.55).opacity).toBeGreaterThan(0.1)
    expect(glyphAt(incoming, 1).opacity).toBeCloseTo(1, 2)
  }
})

test('phones take 240ms, desktops 160ms, and reduced motion 150ms', () => {
  expect(sendStopDuration(true, false)).toBe(240)
  expect(sendStopDuration(false, false)).toBe(160)
  expect(sendStopDuration(true, true)).toBe(150)
  expect(sendStopDuration(false, true)).toBe(150)
  expect(SEND_STOP_EASE).toBe('cubic-bezier(0.32, 0.72, 0, 1)')
})

test('a flip during the flight reverses it and does not start another', () => {
  const arrow = fakeGlyph()
  const square = fakeGlyph()
  const first = playSendStopMorph({
    from: 'send',
    to: 'stop',
    reduced: false,
    phone: true,
    arrow,
    square,
    current: { arrow: null, square: null },
  })
  expect(arrow.calls).toHaveLength(1)
  expect(square.calls).toHaveLength(1)
  expect(arrow.calls[0]?.options).toMatchObject({ duration: 240, easing: SEND_STOP_EASE, fill: 'both' })
  expect(arrow.calls[0]?.frames).toEqual(sendStopFrames('stop', false).arrow)
  expect(first.reversed).toBe(false)
  expect(arrow.style.opacity).toBe('1')

  const second = playSendStopMorph({
    from: 'stop',
    to: 'send',
    reduced: false,
    phone: true,
    arrow,
    square,
    current: { arrow: first.arrow, square: first.square },
  })
  expect(second.reversed).toBe(true)
  expect(second.arrow).toBe(first.arrow)
  expect(arrow.calls).toHaveLength(1)
  expect(square.calls).toHaveLength(1)
  expect(arrow.flights[0]?.reverses).toBe(1)
  expect(square.flights[0]?.reverses).toBe(1)
  expect(arrow.flights[0]?.cancels).toBe(0)

  const third = playSendStopMorph({
    from: 'send',
    to: 'stop',
    reduced: false,
    phone: false,
    arrow,
    square,
    current: { arrow: second.arrow, square: second.square },
  })
  expect(third.reversed).toBe(true)
  expect(arrow.calls).toHaveLength(1)
  expect(arrow.flights[0]?.reverses).toBe(2)
})

test('a finished flight plays the opposite direction instead of reversing', () => {
  const arrow = fakeGlyph()
  const square = fakeGlyph()
  const first = playSendStopMorph({
    from: 'send',
    to: 'stop',
    reduced: false,
    phone: false,
    arrow,
    square,
    current: { arrow: null, square: null },
  })
  const arrowFlight = arrow.flights[0]
  const squareFlight = square.flights[0]
  if (!arrowFlight || !squareFlight) throw new Error('expected a flight')
  arrowFlight.playState = 'finished'
  squareFlight.playState = 'finished'

  const next = playSendStopMorph({
    from: 'stop',
    to: 'send',
    reduced: false,
    phone: false,
    arrow,
    square,
    current: { arrow: first.arrow, square: first.square },
  })
  expect(next.reversed).toBe(false)
  expect(arrowFlight.cancels).toBe(1)
  expect(arrowFlight.reverses).toBe(0)
  expect(arrow.calls).toHaveLength(2)
  expect(arrow.calls[1]?.frames).toEqual(sendStopFrames('send', false).arrow)
  expect(arrow.calls[1]?.options?.duration).toBe(160)
  expect(square.calls[1]?.frames).toEqual(sendStopFrames('send', false).square)
  expect(arrow.style.transform).toContain(`translateY(${GLYPH_TRAVEL_PX}px)`)
  expect(arrow.style.opacity).toBe('0')
})

test('reduced motion asks for a 150ms fade with no transform', () => {
  const arrow = fakeGlyph()
  const square = fakeGlyph()
  playSendStopMorph({
    from: 'send',
    to: 'stop',
    reduced: true,
    phone: true,
    arrow,
    square,
    current: { arrow: null, square: null },
  })
  expect(arrow.calls[0]?.options?.duration).toBe(150)
  expect(arrow.calls[0]?.frames.every((frame) => frame.transform === undefined)).toBe(true)
  expect(square.calls[0]?.frames.every((frame) => frame.transform === undefined)).toBe(true)
  expect(arrow.style.transform).toBe('')
})

test('an animation that never runs leaves the resting styles', () => {
  const arrow = fakeGlyph('finished')
  const square = fakeGlyph('finished')
  const played = playSendStopMorph({
    from: 'send',
    to: 'stop',
    reduced: false,
    phone: false,
    arrow,
    square,
    current: { arrow: null, square: null },
  })
  expect(played.arrow).toBeNull()
  expect(played.square).toBeNull()
  expect(played.reversed).toBe(false)
  expect(arrow.style.opacity).toBe('')
  expect(arrow.style.transform).toBe('')
  expect(square.style.opacity).toBe('')
  expect(square.style.transform).toBe('')
  expect(arrow.flights[0]?.cancels).toBe(1)
})

test('the same phase does not animate', () => {
  const arrow = fakeGlyph()
  const square = fakeGlyph()
  arrow.style.opacity = 'kept'
  const played = playSendStopMorph({
    from: 'send',
    to: 'send',
    reduced: false,
    phone: false,
    arrow,
    square,
    current: { arrow: null, square: null },
  })
  expect(played.reversed).toBe(false)
  expect(arrow.calls).toHaveLength(0)
  expect(square.calls).toHaveLength(0)
  expect(arrow.style.opacity).toBe('kept')
})

function onlyMotionProps(...groups: Keyframe[][]) {
  for (const frames of groups) {
    for (const frame of frames) {
      for (const key of Object.keys(frame)) {
        if (LAYOUT_PROPS.includes(key)) return false
      }
    }
  }
  return true
}

function fakeGlyph(playState: AnimationPlayState = 'running') {
  const calls: { frames: Keyframe[]; options: KeyframeAnimationOptions | undefined }[] = []
  const flights: FakeFlight[] = []
  const target: MorphTarget & { calls: typeof calls; flights: FakeFlight[] } = {
    calls,
    flights,
    style: { opacity: '', transform: '' },
    animate(frames, options) {
      const flight = new FakeFlight(playState)
      calls.push({ frames, options })
      flights.push(flight)
      return flight as unknown as Animation
    },
  }
  return target
}

class FakeFlight {
  playState: AnimationPlayState
  reverses = 0
  cancels = 0
  onfinish: (() => void) | null = null

  constructor(playState: AnimationPlayState) {
    this.playState = playState
  }

  cancel() {
    this.cancels += 1
    this.playState = 'idle'
  }

  reverse() {
    this.reverses += 1
  }
}
