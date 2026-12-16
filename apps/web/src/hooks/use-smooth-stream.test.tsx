import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { useSmoothStream } from './use-smooth-stream'

type FrameController = {
  advance: (frames: number, stepMs?: number) => void
  pendingCount: () => number
  restore: () => void
}

function installManualRaf(): FrameController {
  const originalRaf = window.requestAnimationFrame
  const originalCancel = window.cancelAnimationFrame
  let nextId = 1
  let now = 0
  const queue = new Map<number, FrameRequestCallback>()

  window.requestAnimationFrame = (cb: FrameRequestCallback) => {
    const id = nextId++
    queue.set(id, cb)
    return id
  }
  window.cancelAnimationFrame = (id: number) => {
    queue.delete(id)
  }

  return {
    advance(frames: number, stepMs = 16) {
      for (let i = 0; i < frames; i += 1) {
        now += stepMs
        const batch = Array.from(queue.entries())
        queue.clear()
        for (const [, cb] of batch) {
          cb(now)
        }
      }
    },
    pendingCount: () => queue.size,
    restore() {
      window.requestAnimationFrame = originalRaf
      window.cancelAnimationFrame = originalCancel
    },
  }
}

function Harness({ text, streaming }: { text: string; streaming: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const { visibleText, tailActive } = useSmoothStream(text, streaming, ref)
  return (
    <div ref={ref} data-testid="root" data-tail-active={String(tailActive)}>
      {visibleText}
    </div>
  )
}

let raf: FrameController
const originalMatchMedia = window.matchMedia

beforeEach(() => {
  raf = installManualRaf()
})

afterEach(() => {
  cleanup()
  raf.restore()
  window.matchMedia = originalMatchMedia
})

describe('useSmoothStream', () => {
  test('renders static messages immediately without scheduling animation frames', () => {
    const { getByTestId } = render(<Harness text="Static history message." streaming={false} />)
    expect(getByTestId('root').textContent).toBe('Static history message.')
    expect(getByTestId('root').getAttribute('data-tail-active')).toBe('false')
    expect(raf.pendingCount()).toBe(0)
  })

  test('reveals a short initial streaming packet smoothly frame by frame and writes --md-fade-now', () => {
    const { getByTestId } = render(<Harness text="Hello smooth world" streaming />)
    const root = getByTestId('root')
    expect(root.textContent).toBe('')
    expect(root.getAttribute('data-tail-active')).toBe('true')
    expect(raf.pendingCount()).toBe(1)

    act(() => raf.advance(3, 16))
    const midLength = (root.textContent ?? '').length
    expect(midLength).toBeGreaterThan(0)
    expect(midLength).toBeLessThan('Hello smooth world'.length)
    expect(Number.parseFloat(root.style.getPropertyValue('--md-fade-now'))).toBeGreaterThan(0)

    act(() => raf.advance(25, 16))
    expect(root.textContent).toBe('Hello smooth world')
    // Once caught up and faded out while still streaming, rAF pauses cleanly until more tokens arrive.
    act(() => raf.advance(20, 16))
    expect(raf.pendingCount()).toBe(0)
  })

  test('mounts a long mid-stream snapshot immediately without replaying the prefix', () => {
    const prefix = 'A'.repeat(120)
    const { getByTestId, rerender } = render(<Harness text={prefix} streaming />)
    const root = getByTestId('root')
    expect(root.textContent).toBe(prefix)

    rerender(<Harness text={`${prefix} new tail`} streaming />)
    act(() => raf.advance(1, 16))
    expect((root.textContent ?? '').length).toBeGreaterThan(prefix.length)
    expect((root.textContent ?? '').length).toBeLessThan(prefix.length + ' new tail'.length)
  })

  test('drains quickly and turns off tailActive once streaming ends and fade finishes', () => {
    const text = 'Finishing a reply cleanly after tokens stop.'
    const { getByTestId, rerender } = render(<Harness text={text} streaming />)
    const root = getByTestId('root')

    act(() => raf.advance(2, 16))
    expect((root.textContent ?? '').length).toBeLessThan(text.length)

    rerender(<Harness text={text} streaming={false} />)
    act(() => raf.advance(40, 16))

    expect(root.textContent).toBe(text)
    expect(root.getAttribute('data-tail-active')).toBe('false')
    expect(raf.pendingCount()).toBe(0)
  })

  test('respects prefers-reduced-motion by showing full text immediately', () => {
    window.matchMedia = (query: string) =>
      ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList

    const { getByTestId } = render(<Harness text="Instant text" streaming />)
    expect(getByTestId('root').textContent).toBe('Instant text')
    expect(getByTestId('root').getAttribute('data-tail-active')).toBe('false')
    expect(raf.pendingCount()).toBe(0)
  })
})
