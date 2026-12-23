import { describe, expect, test } from 'bun:test'
import { parseInline, type InlineNode } from './inline'

/** `text`, `<code>x</code>`, `<strong>…</strong>`, `<a href>…</a>`: enough to read a result at a glance. */
function html(nodes: InlineNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return node.value
      if (node.type === 'code') return `<code>${node.value}</code>`
      if (node.type === 'link') return `<a ${node.href}>${html(node.children)}</a>`
      return `<${node.type}>${html(node.children)}</${node.type}>`
    })
    .join('')
}

describe('parseInline', () => {
  test.each([
    ['plain text', 'plain text'],
    ['**bold** and *em* and ~~gone~~', '<strong>bold</strong> and <em>em</em> and <del>gone</del>'],
    ['_em_ (_too_)', '<em>em</em> (<em>too</em>)'],
    ['*a **b** c*', '<em>a <strong>b</strong> c</em>'],
    ['run `bun test` now', 'run <code>bun test</code> now'],
    ['``a ` b``', '<code>a ` b</code>'],
    ['`**not bold**`', '<code>**not bold**</code>'],
    ['**`a*b`**', '<strong><code>a*b</code></strong>'],
    ['[docs](https://a.dev/x_(y)) here', '<a https://a.dev/x_(y)>docs</a> here'],
    ['[**b**](https://a.dev "t")', '<a https://a.dev><strong>b</strong></a>'],
  ])('%s', (source, expected) => {
    expect(html(parseInline(source))).toBe(expected)
  })

  test.each([
    ['snake_case_name and __init__.py and x_y_'],
    ['2 * 3 * 4'],
    ['a ** b'],
    ['**never closed'],
    ['one ` tick'],
    ['1. Parse'],
    ['# not a heading'],
    ['- not a list'],
    ['<b>not html</b>'],
    ['[brackets] only'],
  ])('leaves %s alone', (source) => {
    expect(html(parseInline(source))).toBe(source)
  })

  test('backslash escapes a mark', () => {
    expect(html(parseInline('\\*literal\\* \\`x\\`'))).toBe('*literal* `x`')
  })

  test('only http(s) links are links; an image becomes a link', () => {
    expect(html(parseInline('[x](javascript:alert)'))).toBe('x')
    expect(html(parseInline('[x](data:text/html,1) [y](/etc/passwd)'))).toBe('x y')
    expect(html(parseInline('![alt](https://a.dev/p.png)'))).toBe('<a https://a.dev/p.png>alt</a>')
  })

  test('while open, an unclosed mark styles what follows and never shows as itself', () => {
    expect(html(parseInline('so **fa', true))).toBe('so <strong>fa</strong>')
    expect(html(parseInline('so **', true))).toBe('so ')
    expect(html(parseInline('a **b *c', true))).toBe('a <strong>b <em>c</em></strong>')
  })

  test('long runs of marks stay fast', () => {
    const started = performance.now()
    parseInline('*a '.repeat(3000))
    parseInline('['.repeat(5000))
    parseInline('`a``'.repeat(3000))
    expect(performance.now() - started).toBeLessThan(1500)
  })
})
