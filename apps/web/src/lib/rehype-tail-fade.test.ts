import { describe, expect, test } from 'bun:test'
import {
  createTailFadePlugin,
  TAIL_FADE_MS,
  TailFadeRegistry,
  type HastElement,
  type HastNode,
  type HastRoot,
} from './rehype-tail-fade'

function paragraph(text: string): HastRoot {
  return {
    type: 'root',
    children: [{ type: 'element', tagName: 'p', children: [{ type: 'text', value: text }] }],
  }
}

function tailSpans(node: HastNode): HastElement[] {
  const result: HastElement[] = []
  const walk = (current: HastNode) => {
    if (current.type === 'element' && 'tagName' in current) {
      const el = current as HastElement
      if (el.properties?.['data-md-tail-char']) result.push(el)
      for (const child of el.children) walk(child)
      return
    }
    if ('children' in current && Array.isArray(current.children)) {
      for (const child of current.children) walk(child)
    }
  }
  walk(node)
  return result
}

function styleVar(el: HastElement, name: string): string | undefined {
  const style = el.properties?.style
  if (!style || typeof style !== 'object') return undefined
  return (style as Record<string, string>)[name]
}

describe('rehypeTailFade', () => {
  test('wraps only newly revealed characters in the fade window and leaves older text unwrapped', () => {
    const registry = new TailFadeRegistry()
    const plugin = createTailFadePlugin(registry, 0)()

    // Frame 1 at t=100: "Hello" arrives.
    registry.fadeNow = 100
    const first = paragraph('Hello')
    plugin(first)
    expect(tailSpans(first)).toHaveLength(5)

    // Frame 2 at t=100 + TAIL_FADE_MS + 60: "Hello world" — "Hello" is now opaque, only "world" fades.
    registry.fadeNow = 100 + TAIL_FADE_MS + 60
    const second = paragraph('Hello world')
    plugin(second)

    const p = second.children[0] as HastElement
    expect(p.children[0]).toEqual({ type: 'text', value: 'Hello ' })
    const spans = tailSpans(second)
    expect(spans.map((span) => (span.children[0] as { value: string }).value).join('')).toBe('world')
  })

  test('preserves birth timestamps when inline formatting restructures the HAST tree', () => {
    const registry = new TailFadeRegistry()
    const plugin = createTailFadePlugin(registry, 0)()

    registry.fadeNow = 200
    const plain = paragraph('bold')
    plugin(plain)
    const initialBirths = tailSpans(plain).map((el) => styleVar(el, '--md-char-birth'))

    // 50ms later, `**` closes and the same characters are now inside <strong>.
    registry.fadeNow = 250
    const formatted: HastRoot = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          children: [{ type: 'element', tagName: 'strong', children: [{ type: 'text', value: 'bold' }] }],
        },
      ],
    }
    plugin(formatted)
    const afterBirths = tailSpans(formatted).map((el) => styleVar(el, '--md-char-birth'))
    expect(afterBirths).toEqual(initialBirths)
  })

  test('skips fenced code blocks (<pre>) completely', () => {
    const registry = new TailFadeRegistry()
    registry.fadeNow = 100
    const tree: HastRoot = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'pre',
          children: [{ type: 'element', tagName: 'code', children: [{ type: 'text', value: 'const x = 1' }] }],
        },
      ],
    }

    createTailFadePlugin(registry, 0)()(tree)
    expect(tailSpans(tree)).toHaveLength(0)
    expect(registry.hasPendingFade()).toBe(false)
  })

  test('marks fresh inline <code> pills and <li> markers to fade in with their first character', () => {
    const registry = new TailFadeRegistry()
    registry.fadeNow = 300
    const tree: HastRoot = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'ul',
          children: [
            {
              type: 'element',
              tagName: 'li',
              children: [
                { type: 'text', value: 'Run ' },
                { type: 'element', tagName: 'code', children: [{ type: 'text', value: 'bun test' }] },
              ],
            },
          ],
        },
      ],
    }

    createTailFadePlugin(registry, 0)()(tree)
    const ul = tree.children[0] as HastElement
    const li = ul.children[0] as HastElement
    const code = li.children.find(
      (child) => child.type === 'element' && 'tagName' in child && child.tagName === 'code',
    ) as HastElement

    expect(li.properties?.['data-md-tail-marker']).toBe(true)
    expect(styleVar(li, '--md-marker-birth')).toBeDefined()
    expect(code.properties?.['data-md-tail-code']).toBe(true)
    expect(styleVar(code, '--md-code-birth')).toBeDefined()
  })

  test('seedOpaque records existing characters without wrapping them so only subsequent tokens fade', () => {
    const registry = new TailFadeRegistry()
    registry.fadeNow = 50
    registry.seedOpaque = true
    const plugin = createTailFadePlugin(registry, 0)()

    const initial = paragraph('Existing prefix')
    plugin(initial)
    expect(tailSpans(initial)).toHaveLength(0)

    registry.seedOpaque = false
    registry.fadeNow = 90
    const next = paragraph('Existing prefix!')
    plugin(next)
    const spans = tailSpans(next)
    expect(spans).toHaveLength(1)
    expect((spans[0].children[0] as { value: string }).value).toBe('!')
  })

  test('never splits surrogate-pair emojis across spans', () => {
    const registry = new TailFadeRegistry()
    registry.fadeNow = 100
    const tree = paragraph('Hi🚀')
    createTailFadePlugin(registry, 0)()(tree)
    const chars = tailSpans(tree).map((el) => (el.children[0] as { value: string }).value)
    expect(chars).toEqual(['H', 'i', '🚀'])
  })
})
