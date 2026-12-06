import { prefersReducedMotion } from '@/hooks/use-reduced-motion'

/**
 * Same curve as `--ease-continuity`. Fast out, slow settle.
 * Scroll position cannot be a WAAPI keyframe, so each frame samples this curve and writes `scrollTop`.
 * A transform on the transcript would be included in the scroller's `getBoundingClientRect` math and
 * the spacer reanchor would jump. The bubbles stay mounted; only the scroll offset moves.
 */
export const MESSAGE_PIN_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'

const DESKTOP_MS = 260
const MOBILE_MS = 380
const DESKTOP_KEYBOARD_MS = 200
const MOBILE_KEYBOARD_MS = 300

/** The patched scroller reads this so a spacer resize does not snap an in-flight pin. */
const PINNING_ATTR = 'pinning'

const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp', ' '])

const ease = createBezier(0.32, 0.72, 0, 1)

let keyboardPin = false

/** The next pin was started from the keyboard, so it runs a little shorter. */
export function markMessagePinFromKeyboard() {
  keyboardPin = true
}

export function clearMessagePinKeyboard() {
  keyboardPin = false
}

function consumeKeyboardPin() {
  const keyboard = keyboardPin
  keyboardPin = false
  return keyboard
}

export function messagePinDuration(keyboard: boolean, mobile = isMobileViewport()) {
  if (mobile) return keyboard ? MOBILE_KEYBOARD_MS : MOBILE_MS
  return keyboard ? DESKTOP_KEYBOARD_MS : DESKTOP_MS
}

/** Unit progress along `--ease-continuity`. 0 and 1 stay put; the middle is already most of the way. */
export function messagePinProgress(unit: number) {
  if (unit <= 0) return 0
  if (unit >= 1) return 1
  return ease(unit)
}

function isMobileViewport() {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
}

type Frame = (time: number) => void

export type MessagePinOptions = {
  keyboard?: boolean
  reducedMotion?: boolean
  mobile?: boolean
  now?: () => number
  requestFrame?: (callback: Frame) => number
  cancelFrame?: (handle: number) => void
}

type Run = {
  stopped: boolean
  frame: number
  previousAnchor: string
  previousScrollBehavior: string
  cancelFrame: (handle: number) => void
}

const runs = new WeakMap<HTMLElement, Run>()

export function cancelMessagePin(viewport: HTMLElement) {
  const run = runs.get(viewport)
  if (!run || run.stopped) return
  run.stopped = true
  runs.delete(viewport)
  delete viewport.dataset[PINNING_ATTR]
  viewport.style.overflowAnchor = run.previousAnchor
  viewport.style.scrollBehavior = run.previousScrollBehavior
  run.cancelFrame(run.frame)
}

/**
 * Slide `viewport.scrollTop` to `top`. A second call takes over from the current offset.
 * Reduced motion snaps. Wheel, touch, scroll keys, and a scrollbar press cancel and leave
 * the offset where the slide was.
 */
export function pinScrollTop(viewport: HTMLElement, top: number, options: MessagePinOptions = {}) {
  const keyboard = options.keyboard !== undefined ? options.keyboard : consumeKeyboardPin()
  const reduced = options.reducedMotion ?? prefersReducedMotion()
  const from = viewport.scrollTop
  const target = Math.max(0, top)
  cancelMessagePin(viewport)
  if (reduced || Math.abs(target - from) <= 0.5) {
    viewport.scrollTop = target
    // The spacer resize reanchors on the next frame. Hold the pin until that pass
    // so the snap does not flicker, then let later streaming resizes adjust again.
    holdPinThroughResize(viewport)
    return
  }

  // Chrome throws Illegal invocation if these are detached from window.
  const requestFrame = options.requestFrame ?? requestAnimationFrameOnWindow
  const cancelFrame = options.cancelFrame ?? cancelAnimationFrameOnWindow
  const now = options.now ?? (() => performance.now())
  const duration = messagePinDuration(keyboard, options.mobile ?? isMobileViewport())
  const start = now()
  const run: Run = {
    stopped: false,
    frame: 0,
    previousAnchor: viewport.style.overflowAnchor,
    previousScrollBehavior: viewport.style.scrollBehavior,
    cancelFrame,
  }
  runs.set(viewport, run)
  viewport.dataset[PINNING_ATTR] = 'true'
  // Keep each write instant, and stop scroll anchoring from fighting the interpolation.
  viewport.style.overflowAnchor = 'none'
  viewport.style.scrollBehavior = 'auto'

  const step: Frame = (time) => {
    if (run.stopped || runs.get(viewport) !== run) return
    if (!viewport.isConnected) {
      cancelMessagePin(viewport)
      return
    }
    const unit = duration <= 0 ? 1 : Math.min(1, Math.max(0, (time - start) / duration))
    viewport.scrollTop = unit >= 1 ? target : from + (target - from) * messagePinProgress(unit)
    if (unit >= 1) {
      cancelMessagePin(viewport)
      return
    }
    run.frame = requestFrame(step)
  }
  try {
    run.frame = requestFrame(step)
  } catch (error) {
    cancelMessagePin(viewport)
    throw error
  }
}

const installed = new WeakSet<HTMLElement>()

/** `scrollTo({ behavior: 'pin' })` is the scroller patch's hook for a sent question. */
export function installMessagePinScroll(viewport: HTMLElement) {
  if (installed.has(viewport)) return
  installed.add(viewport)
  const native = viewport.scrollTo.bind(viewport)
  viewport.scrollTo = function scrollTo(this: HTMLElement, ...args: Parameters<HTMLElement['scrollTo']>) {
    const options = args[0]
    if (isPinScroll(options)) {
      pinScrollTop(viewport, options.top ?? viewport.scrollTop)
      return
    }
    // Outline jumps and scroll-to-end take over immediately. The in-flight pin must not write again.
    if (runs.has(viewport)) cancelMessagePin(viewport)
    native(...args)
  } as HTMLElement['scrollTo']

  viewport.addEventListener('wheel', () => cancelMessagePin(viewport), { capture: true, passive: true })
  viewport.addEventListener('touchmove', () => cancelMessagePin(viewport), { capture: true, passive: true })
  viewport.addEventListener(
    'keydown',
    (event) => {
      if (SCROLL_KEYS.has(event.key)) cancelMessagePin(viewport)
    },
    { capture: true },
  )
  viewport.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target === viewport) cancelMessagePin(viewport)
    },
    { capture: true },
  )
}

const pinHolds = new WeakMap<HTMLElement, number>()

function holdPinThroughResize(viewport: HTMLElement) {
  const token = (pinHolds.get(viewport) ?? 0) + 1
  pinHolds.set(viewport, token)
  viewport.dataset[PINNING_ATTR] = 'true'
  // Two frames: the spacer's resize can land in the frame after the snap.
  // A newer snap or a real slide replaces the token, so this clear cannot cut them short.
  requestAnimationFrameOnWindow(() => {
    requestAnimationFrameOnWindow(() => {
      if (runs.has(viewport) || pinHolds.get(viewport) !== token) return
      pinHolds.delete(viewport)
      if (viewport.dataset[PINNING_ATTR] === 'true') delete viewport.dataset[PINNING_ATTR]
    })
  })
}

function requestAnimationFrameOnWindow(callback: Frame) {
  return window.requestAnimationFrame(callback)
}

function cancelAnimationFrameOnWindow(handle: number) {
  window.cancelAnimationFrame(handle)
}

function isPinScroll(value: unknown): value is { top?: number; behavior: 'pin' } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'behavior' in value &&
    (value as { behavior?: unknown }).behavior === 'pin'
  )
}

/**
 * Solves a cubic-bezier easing. `x1`/`x2` stay monotonic for `--ease-continuity`, so each
 * time maps to one progress value. Newton, then a binary split when the slope is flat.
 */
function createBezier(x1: number, y1: number, x2: number, y2: number) {
  const sampleCount = 11
  const step = 1 / (sampleCount - 1)
  const samples = new Float32Array(sampleCount)
  for (let i = 0; i < sampleCount; i++) samples[i] = bezierComponent(i * step, x1, x2)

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
    if (slope === 0) return guess
    let lo = intervalStart
    let hi = intervalStart + step
    let t = guess
    for (let i = 0; i < 10; i++) {
      t = (lo + hi) / 2
      const delta = bezierComponent(t, x1, x2) - x
      if (Math.abs(delta) < 1e-7) break
      if (delta > 0) hi = t
      else lo = t
    }
    return t
  }

  return (x: number) => bezierComponent(progressForX(x), y1, y2)
}

function bezierComponent(t: number, p1: number, p2: number) {
  const one = 1 - t
  return 3 * one * one * t * p1 + 3 * one * t * t * p2 + t * t * t
}

function bezierSlope(t: number, p1: number, p2: number) {
  return 3 * (1 - 3 * p2 + 3 * p1) * t * t + 2 * (3 * p2 - 6 * p1) * t + 3 * p1
}
