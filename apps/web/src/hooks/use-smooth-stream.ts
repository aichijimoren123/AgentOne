import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { heldUiReveal, safeSliceIndex } from '@/lib/markdown-slice'
import { TailFadeRegistry } from '@/lib/rehype-tail-fade'
import { useReducedMotion } from './use-reduced-motion'

/** Short initial streaming chunks (first SSE packet) reveal from 0; long mid-stream snapshots appear immediately. */
const INITIAL_REPLAY_LIMIT = 64

/** Reveal speed in characters per second: where it starts, and its bounds. */
const START_RATE = 60
const MIN_RATE = 24
const MAX_RATE = 1500

/**
 * How far behind the arriving text the reveal aims to run. The speed is the backlog divided by this,
 * so in steady state it equals the arrival rate. A larger lag absorbs burstier chunks.
 */
const STREAM_LAG_S = 0.4
/** Once the stream has ended the rest drains faster. */
const FINISH_LAG_S = 0.15

/** The speed eases toward its target over this time constant instead of jumping with each chunk. */
const RATE_TAU_MS = 300
const FINISH_TAU_MS = 90

/**
 * Text is handed to React in chunks of about this much reveal time, once the scheduled characters
 * run less than `LOOKAHEAD_MS` ahead of the clock. Characters in a chunk are born one after another,
 * so the motion stays per character while Markdown is parsed only a few times per second.
 */
const COMMIT_SPAN_MS = 110
const LOOKAHEAD_MS = 70

/** Cap per-frame delta so returning from a stalled frame never teleports wildly. */
const MAX_FRAME_MS = 50

export type SmoothStreamState = {
  /** Safe prefix of `text` to feed into `<Streamdown>`. Its tail may still be waiting to be born. */
  visibleText: string
  /** True while streaming or while the trailing characters are still fading to opacity 1. */
  tailActive: boolean
  /** Shared birth-timestamp registry consumed by `rehypeTailFade` on active blocks. */
  registry: TailFadeRegistry
}

type RenderState = {
  visibleLen: number
  tailActive: boolean
  registry: TailFadeRegistry
  prevText: string
  prevStreaming: boolean
  prevReducedMotion: boolean
}

function createRegistry(seedOpaque: boolean): TailFadeRegistry {
  const instance = new TailFadeRegistry()
  instance.setSeedOpaque(seedOpaque)
  instance.setRate(START_RATE)
  return instance
}

function initialVisibleLength(text: string, streaming: boolean, reducedMotion: boolean): number {
  if (!streaming || reducedMotion) return text.length
  return text.length <= INITIAL_REPLAY_LIMIT ? 0 : safeSliceIndex(text, text.length, true)
}

/** The next safe commit at least `chunk` characters on, or `from` when nothing more can show yet. */
function nextCommitLength(text: string, from: number, chunk: number, streaming: boolean): number {
  // A ```ui block waits for its first component, which can be thousands of characters in: go straight there.
  const reveal = heldUiReveal(text, from)
  if (streaming && reveal !== null && reveal > text.length) return from
  let target = Math.max(from + chunk, Math.min(reveal ?? 0, text.length))
  for (;;) {
    const bounded = Math.min(target, text.length)
    const safe = safeSliceIndex(text, bounded, streaming)
    if (safe > from) return safe
    if (bounded >= text.length) return from
    target += chunk
  }
}

/**
 * Smooths bursty SSE token chunks into a steady reveal. A rAF loop eases the speed toward the
 * arrival rate, hands React the next chunk of text shortly before the scheduled characters run out,
 * and advances the `--md-fade-now` clock on `containerRef` that fades each character in.
 */
export function useSmoothStream(
  text: string,
  streaming: boolean,
  containerRef: RefObject<HTMLElement | null>,
): SmoothStreamState {
  const reducedMotion = useReducedMotion()

  const [renderState, setRenderState] = useState<RenderState>(() => {
    const visibleLen = initialVisibleLength(text, streaming, reducedMotion)
    return {
      visibleLen,
      tailActive: streaming && !reducedMotion,
      registry: createRegistry(streaming && !reducedMotion && visibleLen > 0),
      prevText: text,
      prevStreaming: streaming,
      prevReducedMotion: reducedMotion,
    }
  })

  // Reconcile prop transitions (reduced-motion toggle, non-prefix snapshot replacement, stream start)
  // during render rather than triggering cascading renders inside an effect.
  let active = renderState
  if (
    text !== renderState.prevText ||
    streaming !== renderState.prevStreaming ||
    reducedMotion !== renderState.prevReducedMotion
  ) {
    if (reducedMotion) {
      active = {
        visibleLen: text.length,
        tailActive: false,
        registry: createRegistry(false),
        prevText: text,
        prevStreaming: streaming,
        prevReducedMotion: true,
      }
    } else {
      const isPrefixGrowth = text.startsWith(renderState.prevText.slice(0, renderState.visibleLen))
      if (!isPrefixGrowth) {
        const snapped = streaming ? safeSliceIndex(text, text.length, true) : text.length
        active = {
          visibleLen: snapped,
          tailActive: streaming,
          registry: createRegistry(streaming && snapped > 0),
          prevText: text,
          prevStreaming: streaming,
          prevReducedMotion: false,
        }
      } else if (streaming && !renderState.tailActive) {
        active = { ...renderState, tailActive: true, prevText: text, prevStreaming: true, prevReducedMotion: false }
      } else if (!streaming && !renderState.tailActive) {
        active = {
          ...renderState,
          visibleLen: text.length,
          prevText: text,
          prevStreaming: false,
          prevReducedMotion: false,
        }
      } else {
        active = { ...renderState, prevText: text, prevStreaming: streaming, prevReducedMotion: false }
      }
    }
    setRenderState(active)
  }

  const { visibleLen, tailActive, registry } = active

  const wakeRef = useRef<(() => void) | null>(null)
  const runtimeRef = useRef({
    text,
    streaming,
    committedLen: visibleLen,
    awaitingRender: false,
    awaitingFrames: 0,
    rate: START_RATE,
    registry,
    rafId: null as number | null,
    lastFrameTs: null as number | null,
  })

  // Keep imperative rAF state aligned with committed render state and sync `--md-fade-now` before paint.
  useLayoutEffect(() => {
    const rt = runtimeRef.current
    rt.text = text
    rt.streaming = streaming
    if (rt.registry !== registry) {
      rt.registry = registry
      rt.rate = START_RATE
    }
    rt.committedLen = visibleLen
    rt.awaitingRender = false

    // Clear initial seedOpaque once the seeded pass has committed so subsequent tokens fade in.
    if (rt.registry.seedOpaque) {
      rt.registry.setSeedOpaque(false)
    }

    const el = containerRef.current
    if (el) {
      el.style.setProperty('--md-fade-now', rt.registry.fadeNow.toFixed(1))
    }
  }, [text, streaming, reducedMotion, tailActive, visibleLen, registry, containerRef])

  // Manage the requestAnimationFrame loop lifecycle without cancelling frames on every incoming token.
  useEffect(() => {
    if (reducedMotion || !tailActive) {
      wakeRef.current = null
      return
    }

    const rt = runtimeRef.current

    const cancel = () => {
      if (rt.rafId !== null) {
        window.cancelAnimationFrame(rt.rafId)
        rt.rafId = null
        rt.lastFrameTs = null
      }
    }

    const finishTail = () => {
      setRenderState((prev) => (prev.tailActive ? { ...prev, tailActive: false } : prev))
    }

    const commit = (length: number) => {
      rt.committedLen = length
      rt.awaitingRender = true
      rt.awaitingFrames = 0
      setRenderState((prev) => (prev.visibleLen === length ? prev : { ...prev, visibleLen: length }))
    }

    /** True when more text can be handed to React now. */
    const canCommit = () =>
      !rt.awaitingRender &&
      rt.committedLen < rt.text.length &&
      nextCommitLength(rt.text, rt.committedLen, 1, rt.streaming) > rt.committedLen

    const step = (timestamp: number) => {
      rt.rafId = null
      const rawDt = rt.lastFrameTs === null ? 16 : timestamp - rt.lastFrameTs
      rt.lastFrameTs = timestamp
      const dtMs = Math.min(Math.max(rawDt, 0), MAX_FRAME_MS)
      const reg = rt.registry
      // A commit React dropped (the state was replaced meanwhile) must not hold the loop forever.
      if (rt.awaitingRender && ++rt.awaitingFrames > 3) rt.awaitingRender = false

      const fadeNow = reg.advanceFade(dtMs)
      const el = containerRef.current
      if (el) {
        el.style.setProperty('--md-fade-now', fadeNow.toFixed(1))
      }

      const targetText = rt.text
      const isStreaming = rt.streaming
      const pendingChars = targetText.length - rt.committedLen
      const aheadChars = reg.msPerUnit > 0 ? reg.scheduledAheadMs() / reg.msPerUnit : 0
      const backlog = pendingChars + aheadChars

      // Ease toward the speed that clears the backlog in one lag. A pause leaves the speed alone,
      // so the next chunk continues at the pace the reply already had.
      if (backlog > 0.5) {
        const lag = isStreaming ? STREAM_LAG_S : FINISH_LAG_S
        const tau = isStreaming ? RATE_TAU_MS : FINISH_TAU_MS
        const target = clamp(backlog / lag, MIN_RATE, MAX_RATE)
        rt.rate += (target - rt.rate) * (1 - Math.exp(-dtMs / tau))
        reg.setRate(rt.rate)
      }

      if (pendingChars > 0 && !rt.awaitingRender && reg.scheduledAheadMs() < LOOKAHEAD_MS) {
        const chunk = Math.max(2, Math.ceil((rt.rate * COMMIT_SPAN_MS) / 1000))
        const next = nextCommitLength(targetText, rt.committedLen, chunk, isStreaming)
        if (next > rt.committedLen) commit(next)
      }

      if (rt.awaitingRender || reg.hasPendingFade() || canCommit()) {
        rt.rafId = window.requestAnimationFrame(step)
        return
      }
      rt.lastFrameTs = null
      // Nothing left to show. A live stream waits for more tokens (the wake effect restarts the
      // loop); a finished one drops its tail spans.
      if (!isStreaming && rt.committedLen >= targetText.length) {
        finishTail()
      }
    }

    const startIfNeeded = () => {
      if (rt.rafId !== null) return
      if (rt.awaitingRender || rt.registry.hasPendingFade() || canCommit()) {
        rt.lastFrameTs = null
        rt.rafId = window.requestAnimationFrame(step)
      } else if (!rt.streaming && rt.committedLen >= rt.text.length) {
        finishTail()
      }
    }

    const onVisibilityChange = () => {
      if (document.hidden) return
      // Returning from a background tab: catch up immediately instead of replaying stale chunks.
      const targetText = rt.text
      if (!rt.streaming) {
        cancel()
        rt.registry.finishFade()
        rt.committedLen = targetText.length
        setRenderState((prev) => ({ ...prev, visibleLen: targetText.length, tailActive: false }))
        return
      }
      if (targetText.length - rt.committedLen > INITIAL_REPLAY_LIMIT) {
        rt.registry.finishFade()
        rt.registry.setSeedOpaque(true)
        commit(safeSliceIndex(targetText, targetText.length, true))
      }
      startIfNeeded()
    }

    wakeRef.current = startIfNeeded
    startIfNeeded()
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      wakeRef.current = null
      document.removeEventListener('visibilitychange', onVisibilityChange)
      cancel()
    }
  }, [reducedMotion, tailActive, registry, containerRef])

  // Wake an idle rAF loop (after a mid-stream pause or when `streaming` turns false) without
  // cancelling a frame that is already in flight.
  useEffect(() => {
    if (!reducedMotion && tailActive) {
      wakeRef.current?.()
    }
  }, [text, streaming, reducedMotion, tailActive])

  if (reducedMotion || (!streaming && !tailActive)) {
    return { visibleText: text, tailActive: false, registry }
  }

  return {
    visibleText: visibleLen >= text.length ? text : text.slice(0, visibleLen),
    tailActive,
    registry,
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
