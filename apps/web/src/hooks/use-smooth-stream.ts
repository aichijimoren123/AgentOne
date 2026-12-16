import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { safeSliceIndex } from '@/lib/markdown-slice'
import { TailFadeRegistry } from '@/lib/rehype-tail-fade'
import { useReducedMotion } from './use-reduced-motion'

/** Short initial streaming chunks (first SSE packet) reveal from 0; long mid-stream snapshots appear immediately. */
const INITIAL_REPLAY_LIMIT = 64

/** Adaptive reveal speed (chars/sec) while tokens are still arriving. */
const BASE_RATE = 48
const CATCHUP_GAIN = 4.5
const MAX_RATE = 900

/** Faster drain speed (chars/sec) once the stream has ended so prose settles within ~250ms. */
const FINISH_MIN_RATE = 140
const FINISH_GAIN = 9
const FINISH_MAX_RATE = 1200

/** Cap per-frame delta so returning from a stalled frame never teleports wildly. */
const MAX_FRAME_MS = 50

export type SmoothStreamState = {
  /** Safe prefix of `text` to feed into `<Streamdown>`. */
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
  return instance
}

function initialVisibleLength(text: string, streaming: boolean, reducedMotion: boolean): number {
  if (!streaming || reducedMotion) return text.length
  return text.length <= INITIAL_REPLAY_LIMIT ? 0 : safeSliceIndex(text, text.length, true)
}

/**
 * Smooths bursty SSE token chunks into a steady `requestAnimationFrame` reveal while driving a
 * monotonic `--md-fade-now` CSS variable on `containerRef` for continuous per-character tail fade.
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
        active = {
          ...renderState,
          tailActive: true,
          prevText: text,
          prevStreaming: true,
          prevReducedMotion: false,
        }
      } else if (!streaming && !renderState.tailActive) {
        active = {
          ...renderState,
          visibleLen: text.length,
          prevText: text,
          prevStreaming: false,
          prevReducedMotion: false,
        }
      } else {
        active = {
          ...renderState,
          prevText: text,
          prevStreaming: streaming,
          prevReducedMotion: false,
        }
      }
    }
    setRenderState(active)
  }

  const { visibleLen, tailActive, registry } = active

  const wakeRef = useRef<(() => void) | null>(null)
  const runtimeRef = useRef({
    text,
    streaming,
    revealed: visibleLen,
    visibleLen,
    registry,
    rafId: null as number | null,
    lastFrameTs: null as number | null,
  })

  // Keep imperative rAF state aligned with committed render state and sync `--md-fade-now` before paint.
  useLayoutEffect(() => {
    const rt = runtimeRef.current
    const registryReplaced = rt.registry !== registry
    rt.text = text
    rt.streaming = streaming
    rt.registry = registry
    if (registryReplaced || reducedMotion || (!streaming && !tailActive)) {
      rt.revealed = visibleLen
      rt.visibleLen = visibleLen
    } else if (visibleLen > rt.revealed) {
      rt.revealed = visibleLen
      rt.visibleLen = visibleLen
    }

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

    const step = (timestamp: number) => {
      rt.rafId = null
      const rawDt = rt.lastFrameTs === null ? 16 : timestamp - rt.lastFrameTs
      rt.lastFrameTs = timestamp
      const dtMs = Math.min(Math.max(rawDt, 0), MAX_FRAME_MS)

      const fadeNow = rt.registry.advanceFade(dtMs)
      const el = containerRef.current
      if (el) {
        el.style.setProperty('--md-fade-now', fadeNow.toFixed(1))
      }

      const targetText = rt.text
      const isStreaming = rt.streaming
      const backlog = targetText.length - rt.revealed

      if (backlog > 0) {
        const rate = isStreaming
          ? clamp(BASE_RATE + backlog * CATCHUP_GAIN, BASE_RATE, MAX_RATE)
          : clamp(FINISH_MIN_RATE + backlog * FINISH_GAIN, FINISH_MIN_RATE, FINISH_MAX_RATE)
        rt.revealed = Math.min(targetText.length, rt.revealed + (rate * dtMs) / 1000)
      }

      const candidate = safeSliceIndex(targetText, Math.floor(rt.revealed), isStreaming)
      const nextLen =
        !isStreaming && rt.revealed >= targetText.length ? targetText.length : Math.max(rt.visibleLen, candidate)

      if (nextLen !== rt.visibleLen) {
        rt.visibleLen = nextLen
        // Reserve fade duration for the chars React is about to mount so the loop never stops
        // before `rehypeTailFade` records their exact birth timestamps.
        rt.registry.markRevealed()
        setRenderState((prev) => (prev.visibleLen === nextLen ? prev : { ...prev, visibleLen: nextLen }))
      }

      const hasMoreChars = rt.revealed < targetText.length || (!isStreaming && rt.visibleLen < targetText.length)
      if (hasMoreChars || rt.registry.hasPendingFade()) {
        rt.rafId = window.requestAnimationFrame(step)
      } else {
        rt.lastFrameTs = null
        if (!isStreaming) {
          finishTail()
        }
      }
    }

    const startIfNeeded = () => {
      if (rt.rafId !== null) return
      const needsChars = rt.revealed < rt.text.length || (!rt.streaming && rt.visibleLen < rt.text.length)
      if (needsChars || rt.registry.hasPendingFade()) {
        rt.lastFrameTs = null
        rt.rafId = window.requestAnimationFrame(step)
      } else if (!rt.streaming) {
        finishTail()
      }
    }

    const onVisibilityChange = () => {
      if (document.hidden) return
      // Returning from a background tab: catch up immediately instead of replaying stale chunks.
      const targetText = rt.text
      if (!rt.streaming) {
        cancel()
        rt.revealed = targetText.length
        rt.visibleLen = targetText.length
        rt.registry.finishFade()
        setRenderState((prev) => ({ ...prev, visibleLen: targetText.length, tailActive: false }))
        return
      }
      if (targetText.length - rt.revealed > INITIAL_REPLAY_LIMIT) {
        rt.registry.setSeedOpaque(true)
        const snapped = safeSliceIndex(targetText, targetText.length, true)
        rt.revealed = snapped
        rt.visibleLen = snapped
        setRenderState((prev) => ({ ...prev, visibleLen: snapped }))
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
