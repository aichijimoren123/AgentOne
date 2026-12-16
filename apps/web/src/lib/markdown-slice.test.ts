import { describe, expect, test } from 'bun:test'
import { safeSliceIndex } from './markdown-slice'

describe('safeSliceIndex', () => {
  test('returns 0 for non-positive targets and full length when settled', () => {
    expect(safeSliceIndex('hello', 0, true)).toBe(0)
    expect(safeSliceIndex('hello', -5, true)).toBe(0)
    expect(safeSliceIndex('hello ```ts\n', 999, false)).toBe('hello ```ts\n'.length)
  })

  test('holds back a fenced code block until its language line and first code char arrive', () => {
    const text = 'Intro\n\n```ts\n  const x = 1\n```\nAfter'
    const fenceStart = text.indexOf('```ts')

    // `, ``, ```, ```t, ```ts, ```ts\n, ```ts\n  all stay before the opening fence.
    for (let i = fenceStart + 1; i <= text.indexOf('const'); i += 1) {
      expect(text.slice(0, safeSliceIndex(text, i, true))).toBe('Intro\n\n')
    }

    // As soon as the first visible code character `c` is included, the block enters.
    const firstCodeChar = text.indexOf('const') + 1
    expect(text.slice(0, safeSliceIndex(text, firstCodeChar, true))).toBe('Intro\n\n```ts\n  c')
  })

  test('holds back a partial closing fence line inside a code block', () => {
    const text = '```js\nlet a = 1\n```\nDone'
    const closingLineStart = text.lastIndexOf('```')

    expect(safeSliceIndex(text, closingLineStart + 1, true)).toBe(closingLineStart)
    expect(safeSliceIndex(text, closingLineStart + 2, true)).toBe(closingLineStart)
    expect(safeSliceIndex(text, closingLineStart + 3, true)).toBe(closingLineStart + 3)
  })

  test('holds back tilde fences just like backtick fences', () => {
    const text = 'Before\n~~~python\nprint(1)\n~~~'
    const fenceStart = text.indexOf('~~~')
    expect(safeSliceIndex(text, text.indexOf('\nprint') + 1, true)).toBe(fenceStart)
    expect(safeSliceIndex(text, text.indexOf('print') + 1, true)).toBe(text.indexOf('print') + 1)
  })

  test('holds back a bare inline-code backtick so no empty gray pill flashes', () => {
    const text = 'Call `foo()` now'
    const tick = text.indexOf('`')
    expect(safeSliceIndex(text, tick + 1, true)).toBe(tick)
    expect(safeSliceIndex(text, tick + 2, true)).toBe(tick + 2)
  })

  test('avoids splitting double emphasis delimiters and holds back bare openers', () => {
    const text = 'This is **bold** and ~~old~~.'
    const openStar = text.indexOf('**')
    const closeStar = text.lastIndexOf('**')

    // First `*` of opening `**` and bare `**` with no content yet both step back.
    expect(safeSliceIndex(text, openStar + 1, true)).toBe(openStar)
    expect(safeSliceIndex(text, openStar + 2, true)).toBe(openStar)
    // First char inside bold passes through.
    expect(safeSliceIndex(text, openStar + 3, true)).toBe(openStar + 3)
    // Half of closing `**` steps back so stray `*` does not flash.
    expect(safeSliceIndex(text, closeStar + 1, true)).toBe(closeStar)
    // Completed closing `**` passes through.
    expect(safeSliceIndex(text, closeStar + 2, true)).toBe(closeStar + 2)
  })

  test('holds back empty heading and list prefixes at the start of a line', () => {
    const heading = 'First\n\n### Title'
    const headingStart = heading.indexOf('###')
    expect(safeSliceIndex(heading, headingStart + 2, true)).toBe(headingStart)
    expect(safeSliceIndex(heading, headingStart + 4, true)).toBe(headingStart)
    expect(safeSliceIndex(heading, headingStart + 5, true)).toBe(headingStart + 5)

    const list = 'Items:\n- First'
    const listStart = list.indexOf('- ')
    expect(safeSliceIndex(list, listStart + 2, true)).toBe(listStart)
    expect(safeSliceIndex(list, listStart + 3, true)).toBe(listStart + 3)
  })

  test('never splits UTF-16 surrogate pairs', () => {
    const text = 'Hi 🚀 ok'
    const emojiStart = text.indexOf('🚀')
    expect(safeSliceIndex(text, emojiStart + 1, true)).toBe(emojiStart)
    expect(safeSliceIndex(text, emojiStart + 2, true)).toBe(emojiStart + 2)
  })

  test('respects escaped characters and never holds back a closing bracket or literal backslash-star', () => {
    const text = 'Use \\* literal and [link](https://example.com)'
    const openBracket = text.indexOf('[')
    expect(safeSliceIndex(text, openBracket + 1, true)).toBe(openBracket)
    expect(safeSliceIndex(text, openBracket + 2, true)).toBe(openBracket + 2)
    const escapedStar = text.indexOf('\\*') + 2
    expect(safeSliceIndex(text, escapedStar, true)).toBe(escapedStar)
  })
})
