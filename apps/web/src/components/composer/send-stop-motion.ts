/**
 * Glyph flight for the composer's one send/stop circle.
 *
 * Toward stop, the arrow slides up and fades; the square then fades in where it stood.
 * Toward send, the square shrinks away; the arrow then slides up into place from below.
 * The outgoing glyph is gone by 30% of the clock (inside the first 25–35%), and the incoming
 * glyph stays hidden until halfway (inside 45–55%).
 * A second change while that flight is running reverses it from the current frame.
 * Reduced motion keeps the same fade and drops the slide and the shrink.
 *
 * `element.animate` applies the easing to the whole iteration before it reads keyframe offsets,
 * so those offsets are the curve's progress at 30% and 50% of the duration, not the times themselves.
 */

/** Same curve as `--ease-continuity`. Fast out, slow settle. */
export const SEND_STOP_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'

export const GLYPH_TRAVEL_PX = 8
/** Clock time when the outgoing glyph has finished fading. */
export const GLYPH_EXIT_TIME = 0.3
/** Clock time when the incoming glyph is allowed to appear. */
export const GLYPH_ENTER_TIME = 0.5
/** Stop square shrinks in place as it leaves, still inside the circle. */
export const SQUARE_EXIT_SCALE = 0.75

const PHONE_MS = 240
const DESKTOP_MS = 160
const REDUCED_MS = 150
const REST = 'translateY(0px) scale(1)'

export type SendStopPhase = 'send' | 'stop'

export type MorphTarget = {
  animate: (keyframes: Keyframe[], options?: KeyframeAnimationOptions) => Animation
  style: { opacity: string; transform: string }
}

export type SendStopPlayback = {
  arrow: Animation | null
  square: Animation | null
  reversed: boolean
}

export function sendStopDuration(phone: boolean, reduced: boolean) {
  if (reduced) return REDUCED_MS
  return phone ? PHONE_MS : DESKTOP_MS
}

export function sendStopFrames(toward: SendStopPhase, reduced: boolean) {
  if (toward === 'stop') {
    return {
      arrow: exitFrames(`translateY(-${GLYPH_TRAVEL_PX}px) scale(1)`, reduced),
      square: enterFrames(REST, REST, reduced),
    }
  }
  return {
    arrow: enterFrames(`translateY(${GLYPH_TRAVEL_PX}px) scale(1)`, REST, reduced),
    square: exitFrames(`translateY(0px) scale(${SQUARE_EXIT_SCALE})`, reduced),
  }
}

/**
 * Plays the flight from `from` to `to`, or reverses the one already running.
 * An animation that is already finished when created (no timing engine) is dropped so the
 * button's own styles show the new glyph instead of freezing the outgoing frame.
 */
export function playSendStopMorph(input: {
  from: SendStopPhase
  to: SendStopPhase
  reduced: boolean
  phone: boolean
  arrow: MorphTarget
  square: MorphTarget
  current: { arrow: Animation | null; square: Animation | null }
}): SendStopPlayback {
  const { from, to, reduced, phone, arrow, square, current } = input
  if (from === to) return { arrow: current.arrow, square: current.square, reversed: false }

  if (isInFlight(current.arrow) || isInFlight(current.square)) {
    if (isInFlight(current.arrow)) current.arrow.reverse()
    if (isInFlight(current.square)) current.square.reverse()
    return { arrow: current.arrow, square: current.square, reversed: true }
  }

  // A finished flight is not in the air, but its fill is still applied. Drop it before the next one.
  current.arrow?.cancel()
  current.square?.cancel()

  const frames = sendStopFrames(to, reduced)
  // Paint the outgoing frame before the animation's first sample, so the new classes
  // (already the destination) cannot flash for a frame.
  holdFrame(arrow, frames.arrow[0])
  holdFrame(square, frames.square[0])
  const options: KeyframeAnimationOptions = {
    duration: sendStopDuration(phone, reduced),
    easing: SEND_STOP_EASE,
    fill: 'both',
  }
  const arrowFlight = arrow.animate(frames.arrow, options)
  const squareFlight = square.animate(frames.square, options)
  if (arrowFlight.playState !== 'running' || squareFlight.playState !== 'running') {
    releaseSendStopMorph(arrow, square, { arrow: arrowFlight, square: squareFlight })
    return { arrow: null, square: null, reversed: false }
  }
  return { arrow: arrowFlight, square: squareFlight, reversed: false }
}

/** Drops the flight's fill and the held frame so the resting classes show through. */
export function releaseSendStopMorph(
  arrow: MorphTarget,
  square: MorphTarget,
  current: { arrow: Animation | null; square: Animation | null },
) {
  current.arrow?.cancel()
  current.square?.cancel()
  arrow.style.opacity = ''
  arrow.style.transform = ''
  square.style.opacity = ''
  square.style.transform = ''
}

function isInFlight(animation: Animation | null): animation is Animation & { playState: 'running' } {
  return animation?.playState === 'running'
}

function exitFrames(transform: string, reduced: boolean): Keyframe[] {
  if (reduced) {
    return [
      { opacity: 1, offset: 0 },
      { opacity: 0, offset: GLYPH_EXIT_AT },
      { opacity: 0, offset: 1 },
    ]
  }
  return [
    { opacity: 1, transform: REST, offset: 0 },
    { opacity: 0, transform, offset: GLYPH_EXIT_AT },
    { opacity: 0, transform, offset: 1 },
  ]
}

function enterFrames(from: string, to: string, reduced: boolean): Keyframe[] {
  if (reduced) {
    return [
      { opacity: 0, offset: 0 },
      { opacity: 0, offset: GLYPH_ENTER_AT },
      { opacity: 1, offset: 1 },
    ]
  }
  // Opacity stays 0 until the glyph is halfway along its travel, then fades in over the
  // rest of the slide. A single eased segment would spend the 8px before the fade began.
  return [
    { opacity: 0, transform: from, offset: 0 },
    { opacity: 0, transform: halfwayTransform(from, to), offset: GLYPH_ENTER_AT },
    { opacity: 1, transform: to, offset: 1 },
  ]
}

export type GlyphSample = { opacity: number; y: number | null; scale: number | null }

/** Where a glyph is at `time` (0–1 of the duration) once the continuity curve has been applied. */
export function glyphAt(frames: Keyframe[], time: number): GlyphSample {
  const progress = continuityProgress(time)
  return {
    opacity: interpolate(frames, progress, (frame) => (typeof frame.opacity === 'number' ? frame.opacity : null)) ?? 0,
    y: interpolate(frames, progress, (frame) => componentOf(frame.transform, 'y')),
    scale: interpolate(frames, progress, (frame) => componentOf(frame.transform, 'scale')),
  }
}

/** Progress of `--ease-continuity` at a clock fraction. 0 and 1 stay put. */
export function continuityProgress(time: number) {
  if (time <= 0) return 0
  if (time >= 1) return 1
  return continuityEase(time)
}

const continuityEase = createBezier(0.32, 0.72, 0, 1)

/**
 * Keyframe offsets are this progress, not the clock time. The animation easing runs first,
 * and these are where 30% and 50% of the duration land on that curve.
 */
export const GLYPH_EXIT_AT = continuityProgress(GLYPH_EXIT_TIME)
export const GLYPH_ENTER_AT = continuityProgress(GLYPH_ENTER_TIME)

function createBezier(x1: number, y1: number, x2: number, y2: number) {
  const sampleCount = 11
  const step = 1 / (sampleCount - 1)
  const samples = new Float32Array(sampleCount)
  for (let i = 0; i < sampleCount; i++) samples[i] = bezierComponent(i * step, x1, x2)

  return (x: number) => bezierComponent(progressForX(x), y1, y2)

  function progressForX(x: number) {
    let intervalStart = 0
    let sample = 1
    const last = sampleCount - 1
    for (; sample !== last && samples[sample] <= x; sample++) intervalStart += step
    sample -= 1
    const span = samples[sample + 1] - samples[sample]
    const distance = span === 0 ? 0 : (x - samples[sample]) / span
    const guess = intervalStart + distance * step
    const slope = bezierSlope(guess, x1, x2)
    if (slope >= 0.001) {
      let t = guess
      for (let i = 0; i < 4; i++) {
        const currentSlope = bezierSlope(t, x1, x2)
        if (currentSlope === 0) return t
        t -= (bezierComponent(t, x1, x2) - x) / currentSlope
      }
      return t
    }
    return guess
  }
}

function bezierComponent(t: number, p1: number, p2: number) {
  const one = 1 - t
  return 3 * one * one * t * p1 + 3 * one * t * t * p2 + t * t * t
}

function bezierSlope(t: number, p1: number, p2: number) {
  return 3 * (1 - 3 * p2 + 3 * p1) * t * t + 2 * (3 * p2 - 6 * p1) * t + 3 * p1
}

function interpolate(frames: Keyframe[], progress: number, read: (frame: Keyframe) => number | null) {
  let prev: { offset: number; value: number } | null = null
  let next: { offset: number; value: number } | null = null
  for (const frame of frames) {
    const value = read(frame)
    if (value == null || typeof frame.offset !== 'number') continue
    if (frame.offset <= progress) prev = { offset: frame.offset, value }
    if (frame.offset >= progress && !next) next = { offset: frame.offset, value }
  }
  if (!prev) return next?.value ?? null
  if (!next || next.offset === prev.offset) return prev.value
  const t = (progress - prev.offset) / (next.offset - prev.offset)
  return prev.value + (next.value - prev.value) * t
}

function componentOf(transform: Keyframe['transform'], part: 'y' | 'scale') {
  if (typeof transform !== 'string') return null
  const match =
    part === 'y' ? /translateY\((-?\d+(?:\.\d+)?)px\)/.exec(transform) : /scale\((-?\d+(?:\.\d+)?)\)/.exec(transform)
  return match ? Number(match[1]) : null
}

function halfwayTransform(from: string, to: string) {
  if (from === to) return to
  const y = (translateYOf(from) + translateYOf(to)) / 2
  return `translateY(${y}px) scale(1)`
}

function translateYOf(transform: string) {
  const match = /translateY\((-?\d+(?:\.\d+)?)px\)/.exec(transform)
  return match ? Number(match[1]) : 0
}

function holdFrame(target: MorphTarget, frame: Keyframe | undefined) {
  if (!frame) return
  const opacity = frame.opacity
  target.style.opacity = opacity == null || opacity === '' ? '' : String(opacity)
  target.style.transform = typeof frame.transform === 'string' ? frame.transform : ''
}
