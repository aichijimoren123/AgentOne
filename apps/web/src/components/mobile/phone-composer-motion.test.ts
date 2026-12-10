import { expect, test } from 'bun:test'
import {
  CARD_CONTENT_FADE_START,
  PHONE_COMPOSER_EASE,
  PHONE_COMPOSER_MS,
  PHONE_COMPOSER_RADIUS,
  PHONE_COMPOSER_REDUCED_MS,
  PILL_CONTENT_FADE_END,
  cardContentOpacity,
  composerMotionAt,
  frameTouchesLayout,
  morphFromHeights,
  phoneComposerDuration,
  phoneComposerFrames,
  pillContentOpacity,
  playPhoneComposerMotion,
  type Box,
  type PhoneComposerMotionSpec,
} from './phone-composer-motion'

const PILL_H = 54
const CARD_H = 220
const WIDTH = 360
const LEFT = 12
const BOTTOM = 754

const pill: Box = { left: LEFT, top: BOTTOM - PILL_H, width: WIDTH, height: PILL_H }
const card: Box = { left: LEFT, top: BOTTOM - CARD_H, width: WIDTH, height: CARD_H }

/** Open: the layout is already the card, and the shell scales up from the pill. */
const openSpec: PhoneComposerMotionSpec = {
  layout: card,
  from: pill,
  to: card,
  fromMorph: 0,
  toMorph: 1,
  pillHeight: PILL_H,
  reduced: false,
}

/** Close: the layout stays the card and the shell scales down to the pill. */
const closeSpec: PhoneComposerMotionSpec = {
  layout: card,
  from: card,
  to: pill,
  fromMorph: 1,
  toMorph: 0,
  pillHeight: PILL_H,
  reduced: false,
}

test('the fade windows leave a gap and the flight uses the continuity curve', () => {
  expect(PILL_CONTENT_FADE_END).toBeGreaterThanOrEqual(0.25)
  expect(PILL_CONTENT_FADE_END).toBeLessThanOrEqual(0.35)
  expect(CARD_CONTENT_FADE_START).toBeGreaterThanOrEqual(0.45)
  expect(CARD_CONTENT_FADE_START).toBeLessThanOrEqual(0.55)
  expect(CARD_CONTENT_FADE_START).toBeGreaterThan(PILL_CONTENT_FADE_END)
  expect(PHONE_COMPOSER_EASE).toBe('cubic-bezier(0.32, 0.72, 0, 1)')
  expect(phoneComposerDuration(false)).toBe(PHONE_COMPOSER_MS)
  expect(phoneComposerDuration(true)).toBe(PHONE_COMPOSER_REDUCED_MS)
  expect(PHONE_COMPOSER_MS).toBeGreaterThanOrEqual(350)
  expect(PHONE_COMPOSER_MS).toBeLessThanOrEqual(500)
  expect(PHONE_COMPOSER_RADIUS).toBe(20)
})

test('pill content is gone by 30% of the morph and card content waits until halfway', () => {
  expect(pillContentOpacity(0)).toBe(1)
  expect(pillContentOpacity(0.25)).toBeGreaterThan(0)
  expect(pillContentOpacity(0.25)).toBeLessThan(1)
  expect(pillContentOpacity(PILL_CONTENT_FADE_END)).toBe(0)
  expect(pillContentOpacity(0.35)).toBe(0)
  expect(cardContentOpacity(0)).toBe(0)
  expect(cardContentOpacity(CARD_CONTENT_FADE_START)).toBe(0)
  expect(cardContentOpacity(0.55)).toBeGreaterThan(0)
  expect(cardContentOpacity(0.55)).toBeLessThan(1)
  expect(cardContentOpacity(1)).toBe(1)
  // The backdrop tracks the morph instead of popping in.
  expect(composerMotionAt(openSpec, 0).backdropOpacity).toBe(0)
  expect(composerMotionAt(openSpec, 0.4).backdropOpacity).toBeCloseTo(0.4, 5)
  expect(composerMotionAt(openSpec, 1).backdropOpacity).toBe(1)
})

test('opening scales the card shell up from the pill without an elliptical corner', () => {
  const start = composerMotionAt(openSpec, 0)
  const end = composerMotionAt(openSpec, 1)
  expect(String(phoneComposerFrames(openSpec).shell[0]?.borderTopLeftRadius)).toContain('px')
  expect(start.aligned).toBe(true)
  expect(start.visualWidth).toBeCloseTo(pill.width, 3)
  expect(start.visualHeight).toBeCloseTo(pill.height, 3)
  expect(start.visualRadius).toBeCloseTo(PILL_H / 2, 3)
  expect(start.pillOpacity).toBe(1)
  expect(start.cardOpacity).toBe(0)
  expect(start.sy).toBeLessThan(1)
  expect(end.shellTransform).toBe('scale(1, 1)')
  expect(end.visualWidth).toBeCloseTo(card.width, 3)
  expect(end.visualHeight).toBeCloseTo(card.height, 3)
  expect(end.visualRadius).toBe(PHONE_COMPOSER_RADIUS)
  expect(end.pillOpacity).toBe(0)
  expect(end.cardOpacity).toBe(1)
  expect(cornersStayRound(openSpec)).toBe(true)
  expect(onlyTransforms(openSpec)).toBe(true)
})

test('closing scales back down to the pill and never thickens the border by scaling up', () => {
  const start = composerMotionAt(closeSpec, 0)
  const end = composerMotionAt(closeSpec, 1)
  expect(start.shellTransform).toBe('scale(1, 1)')
  expect(start.visualHeight).toBeCloseTo(card.height, 3)
  expect(start.visualRadius).toBe(PHONE_COMPOSER_RADIUS)
  expect(start.cardOpacity).toBe(1)
  expect(start.pillOpacity).toBe(0)
  expect(end.visualHeight).toBeCloseTo(pill.height, 3)
  expect(end.visualRadius).toBeCloseTo(PILL_H / 2, 3)
  expect(end.pillOpacity).toBe(1)
  expect(end.cardOpacity).toBe(0)
  for (const frame of phoneComposerFrames(closeSpec).shell) {
    const sy = scaleY(String(frame.transform))
    expect(sy).toBeLessThanOrEqual(1)
  }
  expect(cornersStayRound(closeSpec)).toBe(true)
})

test('a reverse from partway fades from the current morph instead of jumping', () => {
  const morph = 0.4
  const height = PILL_H + morph * (CARD_H - PILL_H)
  expect(morphFromHeights(height, PILL_H, CARD_H)).toBeCloseTo(morph, 5)
  const spec: PhoneComposerMotionSpec = {
    ...closeSpec,
    from: { ...card, top: BOTTOM - height, height },
    fromMorph: morph,
  }
  const start = composerMotionAt(spec, 0)
  expect(start.visualHeight).toBeCloseTo(height, 3)
  expect(start.pillOpacity).toBe(0)
  expect(start.cardOpacity).toBe(0)
  expect(composerMotionAt(spec, 1).pillOpacity).toBe(1)
  expect(composerMotionAt(spec, 1).visualHeight).toBeCloseTo(PILL_H, 3)
})

test('reduced motion drops the move and the scale and keeps a 150ms fade', () => {
  const spec: PhoneComposerMotionSpec = { ...openSpec, reduced: true }
  const frames = phoneComposerFrames(spec)
  expect(frames.duration).toBe(PHONE_COMPOSER_REDUCED_MS)
  for (const frame of [...frames.shell, ...frames.inner, ...frames.stroke]) {
    expect(frame.transform).toBeUndefined()
    expect(frameTouchesLayout(frame)).toBe(false)
  }
  expect(frames.pill[0]?.opacity).toBe(1)
  expect(frames.pill[1]?.opacity).toBe(0)
  expect(frames.card[0]?.opacity).toBe(0)
  expect(frames.card[1]?.opacity).toBe(1)
  expect(frames.backdrop[0]?.opacity).toBe(0)
  expect(frames.backdrop[1]?.opacity).toBe(1)
  expect(composerMotionAt(spec, 0).shellTransform).toBe('none')
  expect(composerMotionAt(spec, 0.4).shellTransform).toBe('none')
})

test('opening keeps the pill from stealing taps, and closing only after it is visible', () => {
  const opening = phoneComposerFrames(openSpec).pill
  for (const frame of opening) expect(frame.pointerEvents).toBe('none')
  const closing = phoneComposerFrames(closeSpec).pill
  expect(closing[0]?.pointerEvents).toBe('none')
  const visible = closing.find((frame) => typeof frame.opacity === 'number' && frame.opacity > 0.2)
  expect(visible?.pointerEvents).toBe('auto')
})

test('a timing engine that is already finished leaves no inline styles', () => {
  document.body.innerHTML = '<div id="shell"><div id="inner"></div></div>'
  const shell = document.getElementById('shell') as HTMLElement
  const inner = document.getElementById('inner') as HTMLElement
  const flight = playPhoneComposerMotion(
    { shell, inner, pill: null, card: null, backdrop: null, stroke: null },
    openSpec,
  )
  expect(flight.running).toBe(false)
  expect(shell.style.transform).toBe('')
  expect(shell.style.borderTopLeftRadius).toBe('')
  expect(shell.style.boxShadow).toBe('')
  expect(shell.style.borderColor).toBe('')
  expect(inner.style.transform).toBe('')
  shell.remove()
})

test('a pending animation is kept so the browser can start it on the next frame', () => {
  const original = Element.prototype.animate
  Element.prototype.animate = () =>
    ({
      cancel() {},
      playState: 'pending',
      finished: new Promise(() => {}),
    }) as unknown as Animation
  try {
    document.body.innerHTML = '<div id="shell-pending"><div id="inner-pending"></div></div>'
    const shell = document.getElementById('shell-pending') as HTMLElement
    const inner = document.getElementById('inner-pending') as HTMLElement
    const flight = playPhoneComposerMotion(
      { shell, inner, pill: null, card: null, backdrop: null, stroke: null },
      openSpec,
    )
    expect(flight.running).toBe(true)
    expect(shell.style.transform.startsWith('scale(')).toBe(true)
    flight.cancel()
    expect(shell.style.transform).toBe('')
    shell.remove()
  } finally {
    Element.prototype.animate = original
  }
})

function cornersStayRound(spec: PhoneComposerMotionSpec) {
  const frames = phoneComposerFrames(spec)
  for (let index = 0; index < frames.shell.length; index += 1) {
    const shell = frames.shell[index]
    const inner = frames.inner[index]
    const stroke = frames.stroke[index]
    if (!shell || !inner || !stroke) return false
    const p = Number(shell.offset)
    const sample = composerMotionAt(spec, p)
    const sy = scaleY(String(shell.transform))
    const radius = radiusOf(shell)
    const visualX = radius.x * scaleX(String(shell.transform))
    const visualY = radius.y * sy
    if (Math.abs(visualX - visualY) > 0.05) return false
    if (Math.abs(visualY - sample.visualRadius) > 0.05) return false
    if (visualY > sample.visualHeight / 2 + 0.05) return false
    const innerSy = scaleY(String(inner.transform))
    if (Math.abs(sy * innerSy - 1) > 0.02) return false
    const strokeRadius = radiusOf(stroke)
    if (Math.abs(strokeRadius.x - sample.visualRadius) > 0.05) return false
    if (Math.abs(strokeRadius.y - sample.visualRadius) > 0.05) return false
  }
  // Linear interpolation between keyframes must not push the corner past a capsule.
  for (let index = 0; index < frames.shell.length - 1; index += 1) {
    const a = frames.shell[index]
    const b = frames.shell[index + 1]
    if (!a || !b) return false
    const p = (Number(a.offset) + Number(b.offset)) / 2
    const sample = composerMotionAt(spec, p)
    const sy = (scaleY(String(a.transform)) + scaleY(String(b.transform))) / 2
    const sx = (scaleX(String(a.transform)) + scaleX(String(b.transform))) / 2
    const radiusA = radiusOf(a)
    const radiusB = radiusOf(b)
    const visualY = ((radiusA.y + radiusB.y) / 2) * sy
    const visualX = ((radiusA.x + radiusB.x) / 2) * sx
    if (Math.abs(visualX - visualY) > 0.75) return false
    if (visualY > sample.visualHeight / 2 + 0.75) return false
  }
  return true
}

function onlyTransforms(spec: PhoneComposerMotionSpec) {
  const frames = phoneComposerFrames(spec)
  for (const frame of [
    ...frames.shell,
    ...frames.inner,
    ...frames.pill,
    ...frames.card,
    ...frames.backdrop,
    ...frames.stroke,
  ]) {
    if (frameTouchesLayout(frame)) return false
  }
  return true
}

function scaleX(transform: string) {
  return scalePart(transform, 1)
}

function scaleY(transform: string) {
  return scalePart(transform, 2)
}

function scalePart(transform: string, group: 1 | 2) {
  const match = /scale\(([-0-9.]+),\s*([-0-9.]+)\)/.exec(transform)
  return match ? Number(match[group]) : 1
}

function radiusOf(frame: Keyframe) {
  const raw = String(frame.borderTopLeftRadius ?? '0')
  const [x, y] = raw.split(' ').map((part) => Number.parseFloat(part))
  return { x: x ?? 0, y: y ?? x ?? 0 }
}
