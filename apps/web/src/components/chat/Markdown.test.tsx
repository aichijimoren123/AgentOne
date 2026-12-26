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

describe('Markdown ```ui blocks', () => {
  const text =
    'Tests pass.\n\n```ui\n<Row>\n  <Stat label="Tests" value="12" />\n  <Badge>ok</Badge>\n</Row>\n```\n\nDone.'
  const block = (container: HTMLElement) => container.querySelector('[data-slot="ui-block"]')

  test('render as components only where richUi is set', () => {
    const { container, rerender } = render(<Markdown text={text} richUi />)
    expect(block(container)?.textContent).toBe('Tests12ok')
    expect(container.querySelector('[data-slot="code-block"]')).toBeNull()

    rerender(<Markdown text={text} />)
    expect(block(container)).toBeNull()
    expect(container.querySelector('[data-slot="code-block"]')?.textContent).toContain('<Stat label="Tests"')
  })

  test('other languages are still code with richUi', () => {
    const { container } = render(<Markdown text={'```ts\nconst a = 1\n```'} richUi />)
    expect(container.querySelector('[data-slot="code-block"]')?.textContent).toContain('const a = 1')
  })

  test('stream in without an empty card or a flash of source, and settle clean', () => {
    const { container, rerender } = render(<Markdown text="" streaming richUi />)
    for (let end = 1; end <= text.length; end += 3) {
      rerender(<Markdown text={text.slice(0, end)} streaming richUi />)
      act(() => raf.advance(2, 16))
      expect(container.querySelector('[data-slot="code-block"]')).toBeNull()
      expect(container.textContent).not.toContain('<')
      const shown = block(container)
      if (shown) expect(shown.textContent).toStartWith('Tests12')
    }
    rerender(<Markdown text={text} streaming={false} richUi />)
    act(() => raf.advance(80, 16))
    expect(block(container)?.textContent).toBe('Tests12ok')
    expect(container.textContent).toContain('Done.')
    expect(container.querySelectorAll('[data-md-tail-char], [data-md-tail-block]')).toHaveLength(0)
  })

  test('a long block does not hold up the text after it', () => {
    const rows = Array.from({ length: 80 }, (_, i) => `["file-${i}.ts", ${i}, "note ${i}"]`).join(', ')
    const long = `\`\`\`ui\n<Table columns={["File", "Tests", "Note"]} rows={[${rows}]} />\n\`\`\`\n\nAfter the table.`
    const { container, rerender } = render(<Markdown text="Hi" streaming richUi />)
    rerender(<Markdown text={`Hi\n\n${long}`} streaming richUi />)
    act(() => raf.advance(90, 16))
    expect(container.querySelectorAll('tbody tr')).toHaveLength(80)
    expect(container.textContent).toContain('After the table.')
  })
})
