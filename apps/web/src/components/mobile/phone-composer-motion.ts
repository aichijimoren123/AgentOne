/**
 * Phone composer: the bottom bar becomes a one-line field.
 *
 * The shell does not grow, so nothing scales and the corners cannot turn into an ellipse.
 * The placeholder and the field crossfade in the same slot (their opacities sum to 1), and the
 * project row fades in above the border, outside the shell, so the shell cannot clip it.
 * Reduced motion keeps the fade and drops the 6px rise.
 */

export const PHONE_COMPOSER_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
export const PHONE_COMPOSER_MS = 320
export const PHONE_COMPOSER_REDUCED_MS = 150
/** How far the project row rises into place, in px. The shell itself does not move. */
export const CONTEXT_RISE_PX = 6

export type PhoneComposerFadeSpec = {
  /** 0 is the pill, 1 is the one-line field. */
  from: number
  to: number
  reduced: boolean
}

export type PhoneComposerFadeSample = {
  progress: number
  labelOpacity: number
  fieldOpacity: number
  contextOpacity: number
  backdropOpacity: number
  contextTransform: string
}

export type PhoneComposerFadeNodes = {
  context: HTMLElement | null
  label: HTMLElement | null
  field: HTMLElement | null
  backdrop: HTMLElement | null
}

export type ComposerFlight = {
  running: boolean
  cancel: () => void
  finished: Promise<void>
}

export function phoneComposerDuration(reduced: boolean) {
  return reduced ? PHONE_COMPOSER_REDUCED_MS : PHONE_COMPOSER_MS
}

/** Placeholder in the bar. Complement of the field, so the slot is never empty. */
export function labelOpacity(progress: number) {
  return 1 - clamp(progress, 0, 1)
}

/** The one-line field and the controls that arrive with it. */
export function fieldOpacity(progress: number) {
  return clamp(progress, 0, 1)
}

export function composerFadeAt(spec: PhoneComposerFadeSpec, p: number): PhoneComposerFadeSample {
  const progress = clamp(lerp(spec.from, spec.to, clamp(p, 0, 1)), 0, 1)
  const rise = spec.reduced ? 0 : lerp(CONTEXT_RISE_PX, 0, progress)
  return {
    progress,
    labelOpacity: labelOpacity(progress),
    fieldOpacity: fieldOpacity(progress),
    contextOpacity: progress,
    backdropOpacity: progress,
    contextTransform: rise === 0 ? 'none' : `translateY(${px(rise)}px)`,
  }
}

export function phoneComposerFadeFrames(spec: PhoneComposerFadeSpec) {
  const steps = [0, 1]
  return {
    duration: phoneComposerDuration(spec.reduced),
    easing: PHONE_COMPOSER_EASE,
    context: steps.map((p) => contextKeyframe(spec, p)),
    label: steps.map((p) => opacityKeyframe(composerFadeAt(spec, p).labelOpacity, p)),
    field: steps.map((p) => opacityKeyframe(composerFadeAt(spec, p).fieldOpacity, p)),
    backdrop: steps.map((p) => opacityKeyframe(composerFadeAt(spec, p).backdropOpacity, p)),
  }
}

/**
 * Plays the fade. A timing engine that finishes immediately (unit tests) is not running and
 * leaves no inline styles. A real browser reports `pending` until the next frame.
 */
export function playPhoneComposerFade(nodes: PhoneComposerFadeNodes, spec: PhoneComposerFadeSpec): ComposerFlight {
  const built = phoneComposerFadeFrames(spec)
  holdFrame(nodes.context, built.context[0])
  holdFrame(nodes.label, built.label[0])
  holdFrame(nodes.field, built.field[0])
  holdFrame(nodes.backdrop, built.backdrop[0])

  const options: KeyframeAnimationOptions = { duration: built.duration, easing: built.easing, fill: 'both' }
  const animations: Animation[] = []
  if (nodes.context) animations.push(nodes.context.animate(built.context, options))
  if (nodes.label) animations.push(nodes.label.animate(built.label, options))
  if (nodes.field) animations.push(nodes.field.animate(built.field, options))
  if (nodes.backdrop) animations.push(nodes.backdrop.animate(built.backdrop, options))

  const running =
    animations.length > 0 &&
    animations.every((animation) => {
      // Chrome reports `pending` until the next frame. This lib's play-state union omits it.
      const state = animation.playState as string
      return state === 'running' || state === 'pending'
    })
  const cancel = () => {
    for (const animation of animations) animation.cancel()
    clearPhoneComposerFade(nodes)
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

export function clearPhoneComposerFade(nodes: PhoneComposerFadeNodes) {
  clearInline(nodes.context, ['opacity', 'transform'])
  clearInline(nodes.label, ['opacity'])
  clearInline(nodes.field, ['opacity'])
  clearInline(nodes.backdrop, ['opacity'])
}

const LAYOUT_PROPS = ['width', 'height', 'top', 'left', 'right', 'bottom', 'margin', 'marginTop', 'marginLeft'] as const

export function frameTouchesLayout(frame: Keyframe) {
  return LAYOUT_PROPS.some((prop) => prop in frame && frame[prop] != null && frame[prop] !== '')
}

function contextKeyframe(spec: PhoneComposerFadeSpec, p: number): Keyframe {
  const sample = composerFadeAt(spec, p)
  if (spec.reduced || sample.contextTransform === 'none') {
    return { offset: p, opacity: sample.contextOpacity }
  }
  return { offset: p, opacity: sample.contextOpacity, transform: sample.contextTransform }
}

function opacityKeyframe(opacity: number, p: number): Keyframe {
  return { offset: p, opacity }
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
  for (const prop of props) node.style.removeProperty(cssName(prop))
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
  return String(Math.round(value * 1000) / 1000)
}
