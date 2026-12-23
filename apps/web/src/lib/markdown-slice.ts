import { parseUi } from '@/lib/ui-block/parse'
import { firstVisibleOffset, resolveUi } from '@/lib/ui-block/registry'

/**
 * Adjusts a streaming reveal index so the partial Markdown passed to Streamdown never lands on
 * an empty fenced code block header, a bare inline-code backtick, an empty heading/list prefix,
 * a split delimiter (`**`, `~~`), or half of a UTF-16 surrogate pair.
 *
 * When `streaming` is false and `targetLen` reaches the end of `text`, the full text is always
 * returned so a genuinely unclosed token from the model can never stall or be truncated.
 */
export function safeSliceIndex(text: string, targetLen: number, streaming: boolean): number {
  if (targetLen <= 0) return 0
  if (!streaming && targetLen >= text.length) return text.length

  let len = Math.min(targetLen, text.length)
  len = avoidSplitSurrogate(text, len)

  const scan = scanFences(text, len)

  if (scan.fence) {
    const { fence, lastLineStart } = scan
    // Hold back the entire opening fence until its language line is complete and at least one
    // visible code character is ready — prevents empty gray code cards from popping in early.
    if (fence.headerNewline === -1 || fence.headerNewline >= len) {
      return fence.lineStart
    }
    const body = text.slice(fence.headerNewline + 1, len)
    if (!/\S/.test(body)) {
      return fence.lineStart
    }
    // A ```ui block waits for something to show, so an empty card never appears first.
    if (fence.isUi && len < uiRevealIndex(text, fence.headerNewline + 1)) {
      return fence.lineStart
    }
    // Avoid flashing a partial closing fence (` or ``) as a stray line of code.
    const partialLine = text.slice(lastLineStart, len)
    const trimmed = partialLine.replace(/^ {0,3}/, '')
    if (trimmed.length > 0 && trimmed.length < fence.count && isRepeated(trimmed, fence.char)) {
      const lookaheadEnd = text.indexOf('\n', lastLineStart)
      const fullLine = text.slice(lastLineStart, lookaheadEnd === -1 ? text.length : lookaheadEnd)
      const looksLikeClosing = isClosingFenceLine(fullLine, fence.char, fence.count)
      if (looksLikeClosing || (streaming && len === text.length)) {
        return lastLineStart
      }
    }
    return len
  }

  if (scan.closedOnLastLine) {
    return len
  }

  const { lastLineStart } = scan
  const partialLine = text.slice(lastLineStart, len)

  // Hold back a potential opening code fence (` `` ` or `~~`) at the start of a line.
  const fenceLead = /^ {0,3}(`{1,2}|~{1,2})$/.exec(partialLine)
  if (fenceLead) {
    const ch = fenceLead[1][0]
    const restOfLineEnd = text.indexOf('\n', lastLineStart)
    const fullLine = text.slice(lastLineStart, restOfLineEnd === -1 ? text.length : restOfLineEnd)
    const isRealFenceAhead = ch === '`' ? /^ {0,3}`{3,}[^`]*$/.test(fullLine) : /^ {0,3}~{3,}/.test(fullLine)
    if (isRealFenceAhead || (fenceLead[1].length >= 2 && streaming && len === text.length)) {
      return lastLineStart
    }
  }

  // Hold back empty structural prefixes at the start of a line (`### `, `- `, `1. `).
  if (/^ {0,3}#{1,6}[ \t]*$/.test(partialLine) || /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]*$/.test(partialLine)) {
    return lastLineStart
  }

  return trimIncompleteInlineTail(text, lastLineStart, len)
}

/** The last answer of `uiRevealIndex`: the reveal loop asks about the same text many times a frame. */
let lastReveal = { text: '', bodyStart: -1, index: 0 }

/**
 * Where the first visible component (or the first error, which shows the block as code) of the ```ui body at
 * `bodyStart` is complete, as an index into `text`; Infinity when `text` does not reach it yet.
 */
function uiRevealIndex(text: string, bodyStart: number): number {
  if (lastReveal.text === text && lastReveal.bodyStart === bodyStart) return lastReveal.index
  const parsed = parseUi(text.slice(bodyStart), { partial: true })
  const offset = firstVisibleOffset(resolveUi(parsed.nodes)) ?? (parsed.error ? parsed.error.offset + 1 : Infinity)
  lastReveal = { text, bodyStart, index: bodyStart + offset }
  return lastReveal.index
}

/**
 * The reveal held at `from` by a ```ui block: how far it has to jump to show the block's first component
 * (Infinity: not streamed yet), or null when no such block starts there. Lets the caller skip trying every
 * length in between.
 */
export function heldUiReveal(text: string, from: number): number | null {
  if (from > 0 && text[from - 1] !== '\n') return null
  const newline = text.indexOf('\n', from)
  const open = matchOpeningFence(text.slice(from, newline < 0 ? text.length : newline))
  if (!open?.isUi) return null
  return newline < 0 ? Infinity : uiRevealIndex(text, newline + 1)
}

type OpenFence = {
  char: '`' | '~'
  count: number
  lineStart: number
  headerNewline: number
  /** A ```ui block (docs/plan/intelligent-ui.md). */
  isUi: boolean
}

function scanFences(
  text: string,
  len: number,
): { fence: OpenFence | null; lastLineStart: number; closedOnLastLine: boolean } {
  let fence: OpenFence | null = null
  let pos = 0

  while (pos < len) {
    const nl = text.indexOf('\n', pos)
    const hasNewline = nl !== -1 && nl < len
    const lineEnd = hasNewline ? nl : len
    const line = text.slice(pos, lineEnd)
    let closedHere = false

    if (!fence) {
      const open = matchOpeningFence(line)
      if (open) {
        fence = {
          char: open.char,
          count: open.count,
          lineStart: pos,
          headerNewline: hasNewline ? nl : -1,
          isUi: open.isUi,
        }
      }
    } else if (isClosingFenceLine(line, fence.char, fence.count)) {
      // Only treat the final partial line as closing if the full text actually ends or breaks here.
      if (hasNewline || len === text.length || text[len] === '\n') {
        fence = null
        closedHere = true
      }
    }

    if (!hasNewline) {
      return { fence, lastLineStart: pos, closedOnLastLine: closedHere }
    }
    pos = nl + 1
  }

  return { fence, lastLineStart: len, closedOnLastLine: false }
}

function matchOpeningFence(line: string): { char: '`' | '~'; count: number; isUi: boolean } | null {
  const match = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line)
  if (!match) return null
  const marker = match[1]
  const info = match[2]
  const char = marker[0] as '`' | '~'
  // CommonMark: backtick fence info strings cannot contain backticks (that's inline code).
  if (char === '`' && info.includes('`')) return null
  return { char, count: marker.length, isUi: /^[ \t]*ui(?![\w-])/.test(info) }
}

function isClosingFenceLine(line: string, char: '`' | '~', minCount: number): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  return Boolean(match && match[1][0] === char && match[1].length >= minCount)
}

function isRepeated(str: string, ch: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] !== ch) return false
  }
  return true
}

function avoidSplitSurrogate(text: string, len: number): number {
  if (len <= 0 || len >= text.length) return len
  const code = text.charCodeAt(len - 1)
  if (code >= 0xd800 && code <= 0xdbff) return len - 1
  return len
}

/**
 * Steps back past incomplete inline syntax at the end of the active line so empty inline-code
 * pills, half-sliced `**`/`~~`, or bare `[` openers never flash on screen.
 */
function trimIncompleteInlineTail(text: string, lineStart: number, len: number): number {
  const line = text.slice(lineStart, len)
  if (!line) return len

  // Walk the current line to detect inline code spans and count double emphasis markers outside them.
  let inCode: { ticks: number; start: number } | null = null
  let doubleStar = 0
  let doubleTilde = 0
  let doubleUnder = 0
  let singleStar = 0

  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (!inCode && ch === '\\' && i + 1 < line.length) {
      i += 2
      continue
    }
    if (ch === '`') {
      let end = i + 1
      while (end < line.length && line[end] === '`') end += 1
      const count = end - i
      if (!inCode) {
        inCode = { ticks: count, start: i }
      } else if (count === inCode.ticks) {
        inCode = null
      }
      i = end
      continue
    }
    if (!inCode) {
      if (ch === '*') {
        if (line[i + 1] === '*') {
          doubleStar += 1
          i += 2
          continue
        }
        singleStar += 1
      } else if (ch === '~' && line[i + 1] === '~') {
        doubleTilde += 1
        i += 2
        continue
      } else if (ch === '_' && line[i + 1] === '_') {
        doubleUnder += 1
        i += 2
        continue
      }
    }
    i += 1
  }

  // Inside an unclosed inline code span.
  if (inCode) {
    const contentStart = inCode.start + inCode.ticks
    if (contentStart >= line.length) {
      // Stopped right on the opening backtick(s) with no characters inside yet.
      return lineStart + inCode.start
    }
    // Avoid splitting a multi-backtick closing delimiter (e.g., 1 of 2 closing ticks).
    if (inCode.ticks > 1 && line.endsWith('`') && len < text.length && text[len] === '`') {
      let back = len
      while (back > lineStart + contentStart && text[back - 1] === '`') back -= 1
      return back
    }
    return len
  }

  // Outside inline code: check if we split a repeated delimiter (`**`, `~~`, `__`) in half.
  const last = line[line.length - 1]
  if (len < text.length && !isEscaped(line, line.length - 1)) {
    if ((last === '*' || last === '~' || last === '_') && text[len] === last) {
      return len - 1
    }
  }

  // Bare opening double marker with no content after it yet (`foo **`, `foo ~~`, `foo __`).
  if (line.length >= 2 && !isEscaped(line, line.length - 2)) {
    const tail2 = line.slice(-2)
    if (
      (tail2 === '**' && doubleStar % 2 === 1) ||
      (tail2 === '~~' && doubleTilde % 2 === 1) ||
      (tail2 === '__' && doubleUnder % 2 === 1)
    ) {
      return len - 2
    }
    if (tail2 === '![') {
      return len - 2
    }
  }

  // Bare opening `[` or single `*` preceded by whitespace / line start.
  if (!isEscaped(line, line.length - 1)) {
    if (last === '[') {
      return len - 1
    }
    if (last === '*' && singleStar % 2 === 1) {
      const before = line.length >= 2 ? line[line.length - 2] : ''
      if (!before || /\s/.test(before)) {
        return len - 1
      }
    }
  }

  return len
}

function isEscaped(line: string, index: number): boolean {
  let slashes = 0
  for (let i = index - 1; i >= 0 && line[i] === '\\'; i -= 1) {
    slashes += 1
  }
  return slashes % 2 === 1
}
