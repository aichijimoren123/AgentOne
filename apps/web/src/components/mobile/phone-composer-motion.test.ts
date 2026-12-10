import { expect, test } from 'bun:test'
import {
  CONTEXT_RISE_PX,
  PHONE_COMPOSER_EASE,
  PHONE_COMPOSER_MS,
  PHONE_COMPOSER_REDUCED_MS,
  composerFadeAt,
  fieldOpacity,
  frameTouchesLayout,
  labelOpacity,
  phoneComposerDuration,
  phoneComposerFadeFrames,
  playPhoneComposerFade,
  type PhoneComposerFadeSpec,
} from './phone-composer-motion'

const openSpec: PhoneComposerFadeSpec = { from: 0, to: 1, reduced: false }
const closeSpec: PhoneComposerFadeSpec = { from: 1, to: 0, reduced: false }

test('the label and the field crossfade with no empty gap', () => {
  expect(PHONE_COMPOSER_EASE).toBe('cubic-bezier(0.32, 0.72, 0, 1)')
  expect(phoneComposerDuration(false)).toBe(PHONE_COMPOSER_MS)
  expect(phoneComposerDuration(true)).toBe(PHONE_COMPOSER_REDUCED_MS)
  expect(PHONE_COMPOSER_MS).toBeLessThanOrEqual(500)
  expect(PHONE_COMPOSER_REDUCED_MS).toBe(150)
  for (const step of [0, 0.2, 0.5, 0.8, 1]) {
    expect(labelOpacity(step) + fieldOpacity(step)).toBeCloseTo(1, 5)
  }
  expect(labelOpacity(0)).toBe(1)
  expect(fieldOpacity(0)).toBe(0)
  expect(labelOpacity(1)).toBe(0)
  expect(fieldOpacity(1)).toBe(1)
  // Both are visible through the middle, so the bar never goes blank.
  expect(labelOpacity(0.5)).toBeGreaterThan(0.2)
  expect(fieldOpacity(0.5)).toBeGreaterThan(0.2)
})

test('opening fades the project row in above the bar and does not scale the shell', () => {
  const start = composerFadeAt(openSpec, 0)
  const end = composerFadeAt(openSpec, 1)
  expect(start.contextOpacity).toBe(0)
  expect(start.backdropOpacity).toBe(0)
  expect(start.contextTransform).toBe(`translateY(${CONTEXT_RISE_PX}px)`)
  expect(end.contextOpacity).toBe(1)
  expect(end.contextTransform).toBe('none')
  expect(end.labelOpacity).toBe(0)
  expect(end.fieldOpacity).toBe(1)
  const frames = phoneComposerFadeFrames(openSpec)
  for (const frame of [...frames.context, ...frames.label, ...frames.field, ...frames.backdrop]) {
    expect(frameTouchesLayout(frame)).toBe(false)
    expect(String(frame.transform ?? '')).not.toContain('scale')
  }
})

test('closing returns along the same fade', () => {
  const start = composerFadeAt(closeSpec, 0)
  const end = composerFadeAt(closeSpec, 1)
  expect(start.fieldOpacity).toBe(1)
  expect(start.labelOpacity).toBe(0)
  expect(start.contextOpacity).toBe(1)
  expect(end.fieldOpacity).toBe(0)
  expect(end.labelOpacity).toBe(1)
  expect(end.contextOpacity).toBe(0)
  expect(end.contextTransform).toBe(`translateY(${CONTEXT_RISE_PX}px)`)
})

test('reduced motion fades in place, with no rise', () => {
  const spec: PhoneComposerFadeSpec = { ...openSpec, reduced: true }
  const frames = phoneComposerFadeFrames(spec)
  expect(frames.duration).toBe(PHONE_COMPOSER_REDUCED_MS)
  for (const frame of frames.context) {
    expect(frame.transform).toBeUndefined()
    expect(frameTouchesLayout(frame)).toBe(false)
  }
  expect(composerFadeAt(spec, 0).contextTransform).toBe('none')
  expect(composerFadeAt(spec, 0.5).contextTransform).toBe('none')
  expect(frames.label[0]?.opacity).toBe(1)
  expect(frames.label[1]?.opacity).toBe(0)
  expect(frames.field[0]?.opacity).toBe(0)
  expect(frames.field[1]?.opacity).toBe(1)
})

test('a timing engine that is already finished leaves no inline styles', () => {
  document.body.innerHTML =
    '<div id="context"></div><div id="label"></div><div id="field"></div><div id="backdrop"></div>'
  const context = document.getElementById('context') as HTMLElement
  const label = document.getElementById('label') as HTMLElement
  const field = document.getElementById('field') as HTMLElement
  const backdrop = document.getElementById('backdrop') as HTMLElement
  const flight = playPhoneComposerFade({ context, label, field, backdrop }, openSpec)
  expect(flight.running).toBe(false)
  expect(context.style.opacity).toBe('')
  expect(context.style.transform).toBe('')
  expect(label.style.opacity).toBe('')
  expect(field.style.opacity).toBe('')
  expect(backdrop.style.opacity).toBe('')
  context.remove()
  label.remove()
  field.remove()
  backdrop.remove()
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
    document.body.innerHTML = '<div id="context-p"></div><div id="label-p"></div>'
    const context = document.getElementById('context-p') as HTMLElement
    const label = document.getElementById('label-p') as HTMLElement
    const flight = playPhoneComposerFade({ context, label, field: null, backdrop: null }, openSpec)
    expect(flight.running).toBe(true)
    expect(context.style.opacity).toBe('0')
    flight.cancel()
    expect(context.style.opacity).toBe('')
    expect(context.style.transform).toBe('')
    context.remove()
    label.remove()
  } finally {
    Element.prototype.animate = original
  }
})
