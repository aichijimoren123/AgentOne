/**
 * Inline Markdown for text inside a ```ui block: `code`, **strong**, *em*, ~~del~~, and links.
 *
 * A full Markdown renderer is wrong here twice: it would read "1. Parse" in a table cell as a list, and a
 * table can have two thousand cells. `__` is not strong, so `__init__.py` keeps its name. There is no HTML and no image, so nothing here can load a URL.
 */

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong' | 'em' | 'del'; children: InlineNode[] }
  | { type: 'link'; href: string; children: InlineNode[] }

const MARKS = [
  { mark: '**', type: 'strong' },
  { mark: '~~', type: 'del' },
  { mark: '*', type: 'em' },
  { mark: '_', type: 'em' },
] as const

const WORD = /[\p{L}\p{N}_]/u
const ESCAPABLE = /[\\`*_~[\]()<>{}#+\-.!|]/
/** `[text](https://…)`, an optional title, and an optional `!` in front (an image is shown as its link). */
const LINK = /^!?\[((?:\\.|[^[\]\\])*)\]\(\s*<?((?:\\.|[^\s()<>\\]|\([^\s()]*\))*)>?(?:\s+"[^"]*")?\s*\)/

/** Only http(s): the same rule as links in replies. */
export function safeHref(href: string): string | null {
  return /^https?:\/\/[^\s]+$/i.test(href) ? href : null
}

/** With `open`, the text is still being written: an unclosed mark at the end already styles what follows it. */
export function parseInline(text: string, open = false): InlineNode[] {
  const out: InlineNode[] = []
  let plain = ''
  const flush = () => {
    if (plain) out.push({ type: 'text', value: plain })
    plain = ''
  }

  let i = 0
  while (i < text.length) {
    const char = text[i]!
    if (char === '\\' && ESCAPABLE.test(text[i + 1] ?? '')) {
      plain += text[i + 1]
      i += 2
      continue
    }
    if (char === '`') {
      const ticks = /^`+/.exec(text.slice(i))![0].length
      const end = closingTicks(text, i + ticks, ticks)
      if (end >= 0) {
        flush()
        const body = text.slice(i + ticks, end)
        // One space of padding each side is there to hold backticks apart (`` ` ``).
        out.push({ type: 'code', value: /^ .*\S.* $/s.test(body) ? body.slice(1, -1) : body })
        i = end + ticks
        continue
      }
      plain += text.slice(i, i + ticks)
      i += ticks
      continue
    }
    if (char === '[' || (char === '!' && text[i + 1] === '[')) {
      const match = LINK.exec(text.slice(i))
      if (match) {
        flush()
        const href = safeHref(match[2]!)
        const label = parseInline(match[1] || match[2]!)
        if (href) out.push({ type: 'link', href, children: label })
        else out.push(...label)
        i += match[0].length
        continue
      }
    }
    const mark = MARKS.find((entry) => text.startsWith(entry.mark, i))
    // The mark has only just arrived: what it styles comes next, so it is not shown as itself.
    if (open && mark && char !== '_' && i + mark.mark.length === text.length) break
    if (mark && opens(text, i, mark.mark)) {
      const from = i + mark.mark.length
      const end = closingMark(text, from, mark.mark)
      if (end > from || (open && end < 0)) {
        flush()
        const inside = parseInline(end < 0 ? text.slice(from) : text.slice(from, end), open && end < 0)
        if (inside.length) out.push({ type: mark.type, children: inside })
        i = end < 0 ? text.length : end + mark.mark.length
        continue
      }
      plain += mark.mark
      i = from
      continue
    }
    plain += char
    i += 1
  }
  flush()
  return out
}

function closingTicks(text: string, from: number, ticks: number): number {
  for (let at = text.indexOf('`', from); at >= 0;) {
    const run = /^`+/.exec(text.slice(at))![0].length
    if (run === ticks) return at
    at = text.indexOf('`', at + run)
  }
  return -1
}

/** A mark opens before something visible; `_` only at the edge of a word, so `snake_case` stays plain. */
function opens(text: string, at: number, mark: string): boolean {
  const after = text[at + mark.length]
  if (after === undefined || /\s/.test(after)) return false
  return mark !== '_' || (after !== '_' && (at === 0 || !WORD.test(text[at - 1]!)))
}

function closingMark(text: string, from: number, mark: string): number {
  let i = from
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (text[i] === '`') {
      const ticks = /^`+/.exec(text.slice(i))![0].length
      const end = closingTicks(text, i + ticks, ticks)
      i = end >= 0 ? end + ticks : i + ticks
      continue
    }
    if (text.startsWith(mark, i)) {
      // A single mark is not half of a double one (`*a **b** c*`).
      if (mark.length === 1 && text[i + 1] === mark) {
        i += 2
        continue
      }
      const after = text[i + mark.length]
      const atEdge = mark[0] !== '_' || after === undefined || !WORD.test(after)
      if (i > from && !/\s/.test(text[i - 1]!) && atEdge) return i
      i += mark.length
      continue
    }
    i += 1
  }
  return -1
}
