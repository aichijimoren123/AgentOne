import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, cleanup, render } from '@testing-library/react'
import { Markdown } from './Markdown'

type FrameController = {
  advance: (frames: number, stepMs?: number) => void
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
    restore() {
      window.requestAnimationFrame = originalRaf
      window.cancelAnimationFrame = originalCancel
    },
  }
}

let raf: FrameController

beforeEach(() => {
  raf = installManualRaf()
})

afterEach(() => {
  cleanup()
  raf.restore()
})

describe('Markdown smooth streaming', () => {
  test('renders static Markdown cleanly without tail-fade spans', () => {
    const { container } = render(<Markdown text={'Hello `code` **world**'} />)
    expect(container.textContent).toBe('Hello code world')
    expect(container.querySelectorAll('[data-md-tail-char]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-md-tail-code]')).toHaveLength(0)
  })

  test('fades streaming characters in and strips all tail-fade spans once settled', () => {
    const text = 'Run `bun test` now.'
    const { container, rerender } = render(<Markdown text={text} streaming />)

    // Advance partway through the sentence: tail spans exist and inline code pill syncs when reached.
    act(() => raf.advance(10, 16))
    expect(container.querySelectorAll('[data-md-tail-char]').length).toBeGreaterThan(0)
    const inlineCode = container.querySelector('code[data-md-tail-code]')
    expect(inlineCode).not.toBeNull()

    // Finish streaming and drain the remaining characters + 220ms fade window.
    rerender(<Markdown text={text} streaming={false} />)
    act(() => raf.advance(45, 16))

    expect(container.textContent).toBe('Run bun test now.')
    expect(container.querySelectorAll('[data-md-tail-char]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-md-tail-code]')).toHaveLength(0)
    expect(container.querySelector('.markdown')?.hasAttribute('data-streaming')).toBe(false)
  })

  test('does not mount a fenced code block early while prose before it is still revealing', () => {
    const text = 'Intro text here.\n\n```ts\nconst answer = 42\n```'
    const { container, rerender } = render(<Markdown text={text} streaming />)

    // After a couple of frames, only part of "Intro text here." is visible — no code card yet.
    act(() => raf.advance(3, 16))
    expect(container.querySelector('[data-slot="code-block"]')).toBeNull()

    // Once the stream reaches the code body, the code block mounts with its language and code.
    act(() => raf.advance(30, 16))
    const codeBlock = container.querySelector('[data-slot="code-block"]')
    expect(codeBlock).not.toBeNull()
    expect(codeBlock?.textContent).toContain('ts')
    expect(codeBlock?.textContent).toContain('const answer = 42')

    rerender(<Markdown text={text} streaming={false} />)
    act(() => raf.advance(30, 16))
    expect(container.querySelectorAll('[data-md-tail-char]')).toHaveLength(0)
  })
})
