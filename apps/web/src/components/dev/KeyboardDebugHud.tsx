import { useEffect, useRef, useState } from 'react'
import { computeKeyboardInset, smallViewportHeight } from '@/hooks/use-keyboard-inset'

const LOG_SIZE = 10

type Sample = {
  /** innerHeight: the layout viewport. */
  ih: number
  /** visualViewport.height and offsetTop. */
  vh: number
  ot: number
  /** window.scrollY. */
  sy: number
  /** What `useKeyboardInset` actually computes via `computeKeyboardInset`. */
  inset: number
  /** 100svh / 100dvh / 100lvh, measured with fixed probes. */
  svh: number
  dvh: number
  lvh: number
  /** The phone composer card's bottom edge, in the layout viewport (null when there is none). */
  card: number | null
  /** MessageScroller viewport height / scrollTop / spacer height. */
  vpH: number | null
  st: number | null
  sp: number | null
  focus: string
}

type Entry = { t: number; type: string; sample: Sample }

function probe(unit: 'svh' | 'dvh' | 'lvh') {
  const node = document.createElement('div')
  node.style.cssText = `position:fixed;top:0;left:0;width:0;height:100${unit};visibility:hidden;pointer-events:none`
  node.dataset.kbdebugProbe = unit
  document.body.appendChild(node)
  return node
}

function describeFocus() {
  const active = document.activeElement as HTMLElement | null
  if (!active || active === document.body) return 'body'
  const label = active.getAttribute('aria-label') ?? active.getAttribute('name') ?? ''
  return `${active.tagName.toLowerCase()}${label ? `[${label}]` : ''}`
}

/**
 * A live readout of the numbers the phone composer positions itself by, with the last events that changed them,
 * so a screenshot from a real iPhone shows what Safari reports while the keyboard is up (white strip, jitter, the
 * send button under the accessory bar). It follows the visual viewport so it stays on screen.
 */
export function KeyboardDebugHud() {
  const [sample, setSample] = useState<Sample | null>(null)
  const [log, setLog] = useState<Entry[]>([])
  const start = useRef(0)

  useEffect(() => {
    start.current = performance.now()
    const viewport = window.visualViewport
    const probes = { svh: probe('svh'), dvh: probe('dvh'), lvh: probe('lvh') }
    const read = (): Sample => {
      const vh = viewport?.height ?? window.innerHeight
      const ot = viewport?.offsetTop ?? 0
      const svh = probes.svh.offsetHeight
      const card = document.querySelector('[data-phone-composer]')
      const vp = document.querySelector('[data-slot="message-scroller-viewport"]')
      const sp = document.querySelector<HTMLElement>('[data-message-scroller-spacer]')
      return {
        ih: window.innerHeight,
        vh: Math.round(vh * 10) / 10,
        ot: Math.round(ot * 10) / 10,
        sy: Math.round(window.scrollY * 10) / 10,
        inset: computeKeyboardInset(
          { innerHeight: window.innerHeight, height: vh, offsetTop: ot },
          svh || smallViewportHeight(),
        ),
        svh,
        dvh: probes.dvh.offsetHeight,
        lvh: probes.lvh.offsetHeight,
        card: card ? Math.round(card.getBoundingClientRect().bottom) : null,
        vpH: vp ? vp.clientHeight : null,
        st: vp ? Math.round(vp.scrollTop) : null,
        sp: sp ? sp.offsetHeight : null,
        focus: describeFocus(),
      }
    }
    let frame = 0
    const record = (type: string) => {
      const next = read()
      const entry = { t: Math.round(performance.now() - start.current), type, sample: next }
      setLog((current) => [entry, ...current].slice(0, LOG_SIZE))
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setSample(read()))
    }
    const listeners: [EventTarget, string][] = [
      [window, 'scroll'],
      [window, 'resize'],
      [document, 'focusin'],
      [document, 'focusout'],
      [document, 'input'],
    ]
    if (viewport) listeners.push([viewport, 'resize'], [viewport, 'scroll'])
    const handlers = listeners.map(([target, type]) => {
      const name = target === viewport ? `vv.${type}` : type
      const handler = () => record(name)
      target.addEventListener(type, handler, { passive: true, capture: true })
      return () => target.removeEventListener(type, handler, { capture: true })
    })
    record('start')
    return () => {
      cancelAnimationFrame(frame)
      for (const remove of handlers) remove()
      for (const node of Object.values(probes)) node.remove()
    }
  }, [])

  if (!sample) return null
  const row = (s: Sample) =>
    `ih ${s.ih} vh ${s.vh} ot ${s.ot} sy ${s.sy} inset ${s.inset} card ${s.card ?? '-'} vpH ${s.vpH ?? '-'} st ${s.st ?? '-'} sp ${s.sp ?? '-'}`

  return (
    <div
      data-kbdebug=""
      aria-hidden="true"
      className="pointer-events-none fixed top-0 left-0 z-[9999] max-w-full bg-black/75 px-1.5 py-1 font-mono text-[10px] leading-[1.35] whitespace-pre text-white"
      // Fixed elements belong to the layout viewport; follow the visual one so the HUD stays in view.
      style={{ transform: `translateY(${sample.ot}px)` }}
    >
      {`${row(sample)}\nsvh ${sample.svh} dvh ${sample.dvh} lvh ${sample.lvh} vvBottom ${Math.round(sample.ot + sample.vh)} focus ${sample.focus}\n`}
      {log.map((entry) => `${String(entry.t).padStart(6)} ${entry.type.padEnd(9)} ${row(entry.sample)}`).join('\n')}
    </div>
  )
}
