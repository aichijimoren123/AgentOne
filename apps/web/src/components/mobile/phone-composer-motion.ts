/**
 * Phone composer pill ↔ card flight.
 *
 * View Transitions is the wrong tool here. Starting one while another is running skips the
 * old flight to its end, so a tap halfway cannot take over from the current frame. The
 * group's default animation also stretches the pill snapshot by width and height, which is
 * the tall ellipse this replaces.
 *
 * The shell stays one element. Its layout box stays the card for the whole flight (so we
 * scale down toward the pill and never scale a 1px border up into a thick one). A transform
 * maps that box onto the measured visual rect. The inner wrapper carries the inverse scale,
 * so type does not squash, and overflow clips it to the shell. Border radius is written in
 * the shell's local space (`visual / scale`) so the corners stay circular after the
 * non-uniform scale: half the pill height at the capsule, 20px at the card.
 */

export const PHONE_COMPOSER_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
export const PHONE_COMPOSER_MS = 450
export const PHONE_COMPOSER_REDUCED_MS = 150
/** Resting card corner, in px. */
export const PHONE_COMPOSER_RADIUS = 20
/** Pill chrome is gone by this fraction of the morph (inside the first 25–35%). */
export const PILL_CONTENT_FADE_END = 0.3
/** Card chrome stays hidden until the move is this far (inside 45–55%). */
export const CARD_CONTENT_FADE_START = 0.5

const SAMPLES = 21
/** Shell border width. The inner scale pivots on the shell's outer bottom, one pixel below its own. */
const STROKE_PX = 1

export type Box = { left: number; top: number; width: number; height: number }

export type PhoneComposerMotionSpec = {
  /** Shell border box during the flight, measured with transform cleared. */
  layout: Box
  /** Visual border box at the first frame. */
  from: Box
  /** Visual border box at the last frame. */
  to: Box
  /** 0 is the pill, 1 is the card. */
  fromMorph: number
  toMorph: number
  /** Resting pill border-box height. The capsule radius is half of this. */
  pillHeight: number
  reduced: boolean
}

export type ComposerMotionSample = {
  morph: number
  sx: number
  sy: number
  tx: number
  ty: number
  aligned: boolean
  shellTransform: string
  innerTransform: string
  /** Local radii on the scaled shell, so the painted corners stay circular. */
  shellRadiusX: number
  shellRadiusY: number
  /** Radius on the counter-scaled stroke. It already is the visual radius. */
  strokeRadius: number
  visualRadius: number
  visualWidth: number
  visualHeight: number
  pillOpacity: number
  cardOpacity: number
  backdropOpacity: number
  shadow: string
}

export type ComposerMotionNodes = {
  shell: HTMLElement
  inner: HTMLElement
  pill: HTMLElement | null
  card: HTMLElement | null
  backdrop: HTMLElement | null
  stroke: HTMLElement | null
}

export type ComposerFlight = {
  running: boolean
  cancel: () => void
  finished: Promise<void>
}

export function phoneComposerDuration(reduced: boolean) {
  return reduced ? PHONE_COMPOSER_REDUCED_MS : PHONE_COMPOSER_MS
}

/** Pill icons and placeholder. Gone across the first 30% of the morph. */
export function pillContentOpacity(morph: number) {
  if (morph <= 0) return 1
  if (morph >= PILL_CONTENT_FADE_END) return 0
  return 1 - morph / PILL_CONTENT_FADE_END
}

/** Project row, field, and toolbar. Hidden until the move is halfway, then fades in. */
export function cardContentOpacity(morph: number) {
  if (morph <= CARD_CONTENT_FADE_START) return 0
  if (morph >= 1) return 1
  return (morph - CARD_CONTENT_FADE_START) / (1 - CARD_CONTENT_FADE_START)
}

export function composerMotionAt(spec: PhoneComposerMotionSpec, p: number): ComposerMotionSample {
  const clamped = clamp(p, 0, 1)
  const morph = lerp(spec.fromMorph, spec.toMorph, clamped)
  const visual = mixBox(spec.from, spec.to, clamped)
  const aligned = boxesAlign(spec.from, spec.to, spec.layout)
  const sx = visual.width / spec.layout.width
  const sy = visual.height / spec.layout.height
  const tx = visual.left - spec.layout.left
  const ty = visual.top - spec.layout.top
  const visualRadius = lerp(spec.pillHeight / 2, PHONE_COMPOSER_RADIUS, clamp(morph, 0, 1))
  const reduced = spec.reduced
  return {
    morph,
    sx: reduced ? 1 : sx,
    sy: reduced ? 1 : sy,
    tx: reduced ? 0 : tx,
    ty: reduced ? 0 : ty,
    aligned,
    shellTransform: reduced ? 'none' : transformOf(sx, sy, tx, ty, aligned),
    innerTransform: reduced ? 'none' : inverseTransform(sx, sy, tx, ty, aligned),
    shellRadiusX: reduced ? visualRadius : visualRadius / sx,
    shellRadiusY: reduced ? visualRadius : visualRadius / sy,
    strokeRadius: visualRadius,
    visualRadius,
    visualWidth: reduced ? spec.layout.width : visual.width,
    visualHeight: reduced ? spec.layout.height : visual.height,
    pillOpacity: pillContentOpacity(morph),
    cardOpacity: cardContentOpacity(morph),
    backdropOpacity: clamp(morph, 0, 1),
    shadow: composerShadow(morph),
  }
}

export function phoneComposerFrames(spec: PhoneComposerMotionSpec) {
  const steps = spec.reduced ? [0, 1] : samples()
  return {
    duration: phoneComposerDuration(spec.reduced),
    easing: PHONE_COMPOSER_EASE,
    shell: steps.map((p) => shellKeyframe(spec, p)),
    inner: steps.map((p) => innerKeyframe(spec, p)),
    pill: steps.map((p) => opacityKeyframe(spec, p, 'pill')),
    card: steps.map((p) => opacityKeyframe(spec, p, 'card')),
    backdrop: steps.map((p) => opacityKeyframe(spec, p, 'backdrop')),
    stroke: steps.map((p) => strokeKeyframe(spec, p)),
  }
}

/** Where the morph is between the pill height and the card height. */
export function morphFromHeights(visualHeight: number, pillHeight: number, cardHeight: number) {
  const span = cardHeight - pillHeight
  if (span < 1) return visualHeight >= cardHeight - 0.5 ? 1 : 0
  return clamp((visualHeight - pillHeight) / span, 0, 1)
}

/**
 * Plays the flight. A timing engine that finishes the animation immediately (unit tests, or a
 * browser with animations disabled) is treated as "not running" and leaves no inline styles.
 */
export function playPhoneComposerMotion(nodes: ComposerMotionNodes, spec: PhoneComposerMotionSpec): ComposerFlight {
  const built = phoneComposerFrames(spec)
  holdFrame(nodes.shell, built.shell[0])
  holdFrame(nodes.inner, built.inner[0])
  holdFrame(nodes.pill, built.pill[0])
  holdFrame(nodes.card, built.card[0])
  holdFrame(nodes.backdrop, built.backdrop[0])
  holdFrame(nodes.stroke, built.stroke[0])
  if (!spec.reduced) nodes.shell.style.borderColor = 'transparent'

  const options: KeyframeAnimationOptions = { duration: built.duration, easing: built.easing, fill: 'both' }
  const animations: Animation[] = []
  if (!spec.reduced) {
    animations.push(nodes.shell.animate(built.shell, options))
    animations.push(nodes.inner.animate(built.inner, options))
    if (nodes.stroke) animations.push(nodes.stroke.animate(built.stroke, options))
  }
  if (nodes.pill) animations.push(nodes.pill.animate(built.pill, options))
  if (nodes.card) animations.push(nodes.card.animate(built.card, options))
  if (nodes.backdrop) animations.push(nodes.backdrop.animate(built.backdrop, options))

  // A new animation stays `pending` until the next frame, then `running`. The unit-test
  // stub is already `finished`, which is the only state that means "this will not play".
  const running =
    animations.length > 0 &&
    animations.every((animation) => animation.playState === 'running' || animation.playState === 'pending')
  const cancel = () => {
    for (const animation of animations) animation.cancel()
    clearComposerMotion(nodes)
  }
  if (!running) {
    cancel()
    return { running: false, cancel() {}, finished: Promise.resolve() }
  }
  const finished = Promise.all(
    animations.map((animation) =>
      animation.finished.then(
        () => undefined,
        () => undefined,
      ),
    ),
  ).then(() => undefined)
  return { running: true, cancel, finished }
}

export function clearComposerMotion(nodes: ComposerMotionNodes) {
  clearInline(nodes.shell, SHELL_INLINE)
  clearInline(nodes.inner, INNER_INLINE)
  clearInline(nodes.pill, PILL_INLINE)
  clearInline(nodes.card, OPACITY_INLINE)
  clearInline(nodes.backdrop, OPACITY_INLINE)
  clearInline(nodes.stroke, STROKE_INLINE)
}

const SHELL_INLINE = [
  'transform',
  'transformOrigin',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
  'boxShadow',
  'borderColor',
] as const

const INNER_INLINE = ['transform', 'transformOrigin'] as const
const OPACITY_INLINE = ['opacity'] as const
const PILL_INLINE = ['opacity', 'pointerEvents'] as const
const STROKE_INLINE = [
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
] as const

const LAYOUT_PROPS = ['width', 'height', 'top', 'left', 'right', 'bottom', 'margin', 'marginTop', 'marginLeft'] as const

/** Keyframes move the shell with transform only. Layout props would reflow the page every frame. */
export function frameTouchesLayout(frame: Keyframe) {
  return LAYOUT_PROPS.some((prop) => prop in frame && frame[prop] != null && frame[prop] !== '')
}

function shellKeyframe(spec: PhoneComposerMotionSpec, p: number): Keyframe {
  const sample = composerMotionAt(spec, p)
  if (spec.reduced) return { offset: p }
  return {
    offset: p,
    transform: sample.shellTransform,
    transformOrigin: sample.aligned ? 'center bottom' : '0px 0px',
    ...cornerRadii(sample.shellRadiusX, sample.shellRadiusY),
    boxShadow: sample.shadow,
    borderColor: 'transparent',
  }
}

function innerKeyframe(spec: PhoneComposerMotionSpec, p: number): Keyframe {
  const sample = composerMotionAt(spec, p)
  if (spec.reduced) return { offset: p }
  // The inner's own bottom is the shell's padding edge. Shift the pivot down by the border
  // so it shares the shell's outer bottom and the counter-scale stays put.
  const origin = sample.aligned ? `center calc(100% + ${STROKE_PX}px)` : '0px 0px'
  return {
    offset: p,
    transform: sample.innerTransform,
    transformOrigin: origin,
  }
}

function strokeKeyframe(spec: PhoneComposerMotionSpec, p: number): Keyframe {
  const sample = composerMotionAt(spec, p)
  if (spec.reduced) return { offset: p }
  return { offset: p, ...cornerRadii(sample.strokeRadius, sample.strokeRadius) }
}

function opacityKeyframe(spec: PhoneComposerMotionSpec, p: number, layer: 'pill' | 'card' | 'backdrop'): Keyframe {
  const sample = composerMotionAt(spec, p)
  const opacity = layer === 'pill' ? sample.pillOpacity : layer === 'card' ? sample.cardOpacity : sample.backdropOpacity
  if (layer !== 'pill') return { offset: p, opacity }
  // Opening: the pill sits on the toolbar, so clicks pass through to the card.
  // Closing: it only takes hits once it is actually visible, so a reverse can grab it.
  const opening = spec.toMorph > spec.fromMorph
  const pointerEvents = opening || opacity <= 0.05 ? 'none' : 'auto'
  return { offset: p, opacity, pointerEvents }
}

function cornerRadii(x: number, y: number): Keyframe {
  const value = `${px(x)}px ${px(y)}px`
  return {
    borderTopLeftRadius: value,
    borderTopRightRadius: value,
    borderBottomRightRadius: value,
    borderBottomLeftRadius: value,
  }
}

function composerShadow(morph: number) {
  const t = clamp(morph, 0, 1)
  // Same two layers as `--shadow-composer`. Alpha tracks the morph so the list can interpolate.
  return `0 2px 6px -1px rgb(10 10 12 / ${px(0.05 * t)}), 0 12px 28px -10px rgb(10 10 12 / ${px(0.12 * t)})`
}

function transformOf(sx: number, sy: number, tx: number, ty: number, aligned: boolean) {
  if (aligned) return `scale(${px(sx)}, ${px(sy)})`
  return `translate(${px(tx)}px, ${px(ty)}px) scale(${px(sx)}, ${px(sy)})`
}

function inverseTransform(sx: number, sy: number, tx: number, ty: number, aligned: boolean) {
  const isx = 1 / sx
  const isy = 1 / sy
  if (aligned) return `scale(${px(isx)}, ${px(isy)})`
  // Parent applies scale, then translate. Undo translate first, then un-scale.
  return `scale(${px(isx)}, ${px(isy)}) translate(${px(-tx)}px, ${px(-ty)}px)`
}

/** Pill and card share a bottom edge and a width, so the shell can scale from that edge. */
function boxesAlign(from: Box, to: Box, layout: Box) {
  const sameWidth = Math.abs(from.width - to.width) <= 0.5 && Math.abs(from.width - layout.width) <= 0.5
  const sameLeft = Math.abs(from.left - to.left) <= 0.5 && Math.abs(from.left - layout.left) <= 0.5
  const sameBottom = Math.abs(bottom(from) - bottom(to)) <= 0.5 && Math.abs(bottom(from) - bottom(layout)) <= 0.5
  return sameWidth && sameLeft && sameBottom
}

function mixBox(from: Box, to: Box, p: number): Box {
  return {
    left: lerp(from.left, to.left, p),
    top: lerp(from.top, to.top, p),
    width: lerp(from.width, to.width, p),
    height: lerp(from.height, to.height, p),
  }
}

function bottom(box: Box) {
  return box.top + box.height
}

function samples() {
  return Array.from({ length: SAMPLES }, (_, index) => index / (SAMPLES - 1))
}

function holdFrame(node: HTMLElement | null, frame: Keyframe | undefined) {
  if (!node || !frame) return
  for (const [key, value] of Object.entries(frame)) {
    if (key === 'offset' || value == null || value === '') continue
    node.style.setProperty(cssName(key), String(value))
  }
}

function clearInline(node: HTMLElement | null, props: readonly string[]) {
  if (!node) return
  for (const prop of props) node.style.setProperty(cssName(prop), '')
  node.style.borderColor = ''
}

function cssName(prop: string) {
  return prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
}

function lerp(from: number, to: number, t: number) {
  return from + (to - from) * t
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function px(value: number) {
  return String(Math.round(value * 1e6) / 1e6)
}
