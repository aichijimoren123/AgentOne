/**
 * Parser for the body of a ```ui fence (docs/plan/intelligent-ui.md §3).
 *
 * The language is a JSX subset: elements, string attributes, and `{…}` holding a literal (JSON with
 * single quotes, unquoted keys, trailing commas, and plain backtick strings allowed). No identifiers,
 * expressions, or functions: nothing the model writes is ever run.
 *
 * It is built for streaming. With `partial: true` the end of the input is not an error: open elements are
 * closed for it, and a start tag, attribute, or `{…}` that is still being written is left out until it is
 * complete. Every node gets a key that does not change as more of the source arrives, so React keeps the
 * components (and their local state) that are already on screen. An error never goes away as more source
 * arrives, so the caller can fall back at the first one.
 *
 * Two things are looser than JSX, because replies are prose: a `<` that does not start a tag (`a < b`) is
 * text, and so is everything inside an inline code span (`<Row>` or `{ a: 1 }` in backticks).
 */

export type UiValue = string | number | boolean | null | UiValue[] | { [key: string]: UiValue }

export type UiElement = {
  type: 'element'
  name: string
  props: Record<string, UiValue>
  children: UiNode[]
  /** Unique among its siblings and stable while the source grows: `Name#n`, `#text#n`. */
  key: string
  /** False when the source ended before the closing tag (filled in for streaming). */
  closed: boolean
  /** Where the source first had this node: the end of its start tag, or of a text's first visible character. */
  offset: number
}

export type UiText = { type: 'text'; value: string; key: string; offset: number }

export type UiNode = UiElement | UiText

export type UiParseError = {
  message: string
  /** Offset in the source where parsing stopped. */
  offset: number
  /** The source was over one of the limits; the caller shows the fence as code. */
  limit?: boolean
}

export type UiParseResult = {
  nodes: UiNode[]
  /** Every element was closed and nothing was left unfinished. */
  complete: boolean
  error: UiParseError | null
}

export type UiLimits = {
  maxSource: number
  maxNodes: number
  maxDepth: number
  maxArray: number
}

export const UI_LIMITS: UiLimits = {
  maxSource: 20_000,
  maxNodes: 400,
  maxDepth: 12,
  maxArray: 500,
}

export type UiParseOptions = {
  /** The source is still streaming: its end is not an error. */
  partial?: boolean
  limits?: Partial<UiLimits>
}

type KeyFor = (name: string) => string

/** Keys for one list of siblings: `Stat#0`, `Stat#1`, `#text#0`… in source order. */
function siblingKeys(): KeyFor {
  const counts = new Map<string, number>()
  return (name) => {
    const n = counts.get(name) ?? 0
    counts.set(name, n + 1)
    return `${name}#${n}`
  }
}

/** The source ended in the middle of something. */
class EndOfInput extends Error {}

class SyntaxProblem extends Error {
  offset: number
  limit: boolean
  constructor(message: string, offset: number, limit = false) {
    super(message)
    this.offset = offset
    this.limit = limit
  }
}

const NAME_START = /[A-Za-z_]/
/** Tag names may hold `.` and `-` (`<Chart.Bar>`, `<my-tag>`), attributes `-`, keys and words neither. */
const TAG_PART = /[\w.-]/
const ATTR_PART = /[\w-]/
/** Keys are JavaScript names, which may be in any script: `{ x: "Mon", 请求量: 12 }`. */
const WORD_START = /[\p{L}_$]/u
const WORD_PART = /[\p{L}\p{M}\p{N}_$]/u
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
}

/** Decodes the HTML entities JSX text understands (`&lt;`, `&#123;`, `&#x7b;`). Unknown ones stay as written. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[body.toLowerCase()] ?? whole
  })
}

/**
 * JSX's whitespace rule for text children: lines are trimmed (the first keeps its leading space, the last its
 * trailing space), blank lines go, and the rest join with one space. Text on one line is kept as written.
 */
function cleanJsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/)
  if (lines.length === 1) return raw
  const kept: string[] = []
  lines.forEach((line, index) => {
    let text = line.replace(/\t/g, ' ')
    if (index !== 0) text = text.replace(/^ +/, '')
    if (index !== lines.length - 1) text = text.replace(/ +$/, '')
    if (text) kept.push(text)
  })
  return kept.join(' ')
}

class Parser {
  private pos = 0
  private nodeCount = 0
  private readonly open: UiElement[] = []
  private readonly src: string
  private readonly limits: UiLimits
  private readonly partial: boolean

  constructor(src: string, limits: UiLimits, partial: boolean) {
    this.src = src
    this.limits = limits
    this.partial = partial
  }

  /** Parses everything; nodes attached before a stop stay in `root`. */
  run(root: UiNode[]): void {
    this.parseChildren(root, null)
  }

  /** The elements still open when parsing stopped, outermost first. */
  openElements(): readonly UiElement[] {
    return this.open
  }

  // ── characters ──────────────────────────────────────────────

  private peek(ahead = 0): string {
    return this.src[this.pos + ahead] ?? ''
  }

  private atEnd(): boolean {
    return this.pos >= this.src.length
  }

  /** The next character; the end of the source here means something is unfinished. */
  private need(): string {
    if (this.atEnd()) throw new EndOfInput()
    return this.src[this.pos]!
  }

  private expect(char: string): void {
    const got = this.need()
    if (got !== char) throw new SyntaxProblem(`Expected "${char}" but found "${got}".`, this.pos)
    this.pos += 1
  }

  private skipSpace(): void {
    while (!this.atEnd()) {
      const char = this.src[this.pos]!
      if (/\s/.test(char)) {
        this.pos += 1
      } else if (char === '/' && this.peek(1) === '*') {
        this.skipBlockComment()
      } else if (char === '/' && this.peek(1) === '/') {
        while (!this.atEnd() && this.src[this.pos] !== '\n') this.pos += 1
      } else {
        return
      }
    }
  }

  private skipBlockComment(): void {
    const end = this.src.indexOf('*/', this.pos + 2)
    if (end < 0) {
      this.pos = this.src.length
      throw new EndOfInput()
    }
    this.pos = end + 2
  }

  private readName(what: string, part: RegExp, first = NAME_START): string {
    const start = this.pos
    if (!first.test(this.need())) {
      throw new SyntaxProblem(`Expected ${what} but found "${this.src[this.pos]}".`, this.pos)
    }
    while (!this.atEnd() && part.test(this.src[this.pos]!)) this.pos += 1
    // A name that runs into the end may still be growing.
    if (this.atEnd()) throw new EndOfInput()
    return this.src.slice(start, this.pos)
  }

  // ── children ────────────────────────────────────────────────

  /** Children until `</parent>` (or the end of the source for the top level). */
  private parseChildren(into: UiNode[], parent: UiElement | null, keyFor: KeyFor = siblingKeys()): void {
    let text = ''
    let textStart = this.pos
    /** The end of the first visible character of `text`. */
    let shownAt = -1
    const append = (part: string, end: number) => {
      if (shownAt < 0 && /\S/.test(part)) shownAt = end
      text += part
    }
    const flushText = () => {
      // An entity still being written (`&am`) would flash as itself.
      const raw = this.partial && this.atEnd() ? text.replace(/&#?\w{0,8}$/, '') : text
      const value = decodeEntities(cleanJsxText(raw))
      const offset = shownAt
      text = ''
      shownAt = -1
      if (!value.trim()) return
      this.count(textStart)
      into.push({ type: 'text', value, key: keyFor('#text'), offset })
    }

    while (true) {
      if (this.atEnd()) {
        flushText()
        if (parent) throw new EndOfInput()
        return
      }
      const char = this.src[this.pos]!
      if (char === '<' && this.startsComment()) {
        // `<!-- … -->` is not JSX, but nobody means it as text.
        const end = this.src.indexOf('-->', this.pos)
        if (end < 0) {
          flushText()
          throw new EndOfInput()
        }
        this.pos = end + 3
        continue
      }
      if (char === '<' && /^$|[A-Za-z_/>]/.test(this.peek(1))) {
        flushText()
        if (this.peek(1) === '/') {
          if (this.parseClosingTag(parent)) return
          textStart = this.pos
          continue
        }
        this.parseElement(into, keyFor)
        textStart = this.pos
        continue
      }
      if (!text) textStart = this.pos
      if (char === '{') {
        let value: string | undefined
        try {
          value = this.parseExpressionChild()
        } catch (problem) {
          // Keep the text before a `{…}` that is still being written.
          if (problem instanceof EndOfInput) flushText()
          throw problem
        }
        // `{"text"}` and `{42}` read as text; `{/* … */}` reads as nothing.
        if (value !== undefined) append(value, this.pos)
        continue
      }
      if (char === '`') {
        let span: string
        try {
          span = this.readCodeSpan(parent)
        } catch (problem) {
          if (problem instanceof EndOfInput) flushText()
          throw problem
        }
        append(span, this.pos)
        continue
      }
      this.pos += 1
      append(char, this.pos)
    }
  }

  /** At `<!--`, or at the end of the source with only part of it written. */
  private startsComment(): boolean {
    const ahead = this.src.slice(this.pos, this.pos + 4)
    return (
      ahead === '<!--' || (ahead.length > 1 && this.pos + ahead.length === this.src.length && '<!--'.startsWith(ahead))
    )
  }

  /**
   * An inline code span, backticks included, taken as written. It has to close on its line and before the
   * parent's closing tag; otherwise the backticks are ordinary characters.
   */
  private readCodeSpan(parent: UiElement | null): string {
    const start = this.pos
    const run = (from: number) => {
      let end = from
      while (this.src[end] === '`') end += 1
      return end - from
    }
    const ticks = run(start)
    const lineEnd = this.src.indexOf('\n', start)
    const tagEnd = parent ? this.src.indexOf(`</${parent.name}`, start) : -1
    const limits = [lineEnd, tagEnd].filter((index) => index >= 0)
    const limit = limits.length ? Math.min(...limits) : this.src.length
    let at = start + ticks
    while (at < limit) {
      const next = this.src.indexOf('`', at)
      if (next < 0 || next >= limit) break
      const count = run(next)
      if (count === ticks && next + count < this.src.length) {
        this.pos = next + count
        return this.src.slice(start, this.pos)
      }
      at = next + count
    }
    // Nothing closed it yet, but more of the line may still come.
    if (limits.length === 0) throw new EndOfInput()
    this.pos = start + ticks
    return this.src.slice(start, this.pos)
  }

  /** True when it closed `parent`; false for a stray tag that was skipped. */
  private parseClosingTag(parent: UiElement | null): boolean {
    const start = this.pos
    this.pos += 2 // </
    this.skipSpace()
    if (this.need() === '>') {
      // `</>` closes a fragment.
      this.pos += 1
      if (parent && parent.name !== '') {
        throw new SyntaxProblem(`Expected </${parent.name}> but found </>.`, start)
      }
      if (!parent) throw new SyntaxProblem('Found </> with nothing open.', start)
      return true
    }
    const name = this.readName('a closing tag name', TAG_PART)
    this.skipSpace()
    this.expect('>')
    // A model sometimes leaves a tag of its own tool syntax at the end (`</parameter>`). Nothing is open and no
    // component has such a name, so it closes nothing and costs nothing to skip.
    if (!parent && /^[a-z]/.test(name)) return false
    if (!parent) throw new SyntaxProblem(`Found </${name}> with nothing open.`, start)
    if (parent.name !== name) {
      throw new SyntaxProblem(`Expected </${parent.name || ''}> but found </${name}>.`, start)
    }
    return true
  }

  private parseElement(into: UiNode[], keyFor: KeyFor): void {
    const start = this.pos
    this.pos += 1 // <
    this.skipSpace()
    let name = ''
    if (this.need() !== '>') name = this.readName('a tag name', TAG_PART)

    const props: Record<string, UiValue> = {}
    let selfClosing = false
    while (true) {
      this.skipSpace()
      const char = this.need()
      if (char === '>') {
        this.pos += 1
        break
      }
      if (char === '/') {
        this.pos += 1
        this.expect('>')
        selfClosing = true
        break
      }
      if (char === '{' && this.peek(1) === '.') {
        throw new SyntaxProblem('Spread attributes are not supported.', this.pos)
      }
      const attr = this.readName('an attribute name', ATTR_PART)
      this.skipSpace()
      if (this.need() === '=') {
        this.pos += 1
        this.skipSpace()
        props[attr] = this.parseAttributeValue()
      } else {
        props[attr] = true
      }
    }

    if (this.open.length + 1 > this.limits.maxDepth) {
      throw new SyntaxProblem(`Nested deeper than ${this.limits.maxDepth} elements.`, start, true)
    }
    this.count(start)

    if (name === '') {
      // A fragment adds its children to the parent.
      if (selfClosing) return
      const fragment: UiElement = {
        type: 'element',
        name: '',
        props,
        children: into,
        key: '',
        closed: false,
        offset: this.pos,
      }
      this.open.push(fragment)
      // Its children are the parent's siblings, so they share the parent's keys.
      this.parseChildren(into, fragment, keyFor)
      this.open.pop()
      return
    }

    // The element goes into the tree as soon as its start tag is complete, so it can show while its
    // children are still streaming.
    const element: UiElement = {
      type: 'element',
      name,
      props,
      children: [],
      key: keyFor(name),
      closed: selfClosing,
      offset: this.pos,
    }
    into.push(element)
    if (selfClosing) return
    this.open.push(element)
    this.parseChildren(element.children, element)
    element.closed = true
    this.open.pop()
  }

  private parseAttributeValue(): UiValue {
    const char = this.need()
    if (char === '"' || char === "'") return this.readString(char, false)
    if (char === '{') {
      this.pos += 1
      this.skipSpace()
      const value = this.parseLiteral(0)
      this.skipSpace()
      this.expect('}')
      return value
    }
    throw new SyntaxProblem(`Expected a quoted value or {…} but found "${char}".`, this.pos)
  }

  /** `{…}` among children: a literal reads as text; a comment reads as nothing (`undefined`). */
  private parseExpressionChild(): string | undefined {
    this.pos += 1 // {
    this.skipSpace()
    if (this.need() === '}') {
      this.pos += 1
      return undefined
    }
    const value = this.parseLiteral(0)
    this.skipSpace()
    this.expect('}')
    if (value === null || typeof value === 'boolean') return undefined
    if (typeof value === 'object') {
      throw new SyntaxProblem('Only text and numbers can be children; pass lists and objects as attributes.', this.pos)
    }
    return String(value)
  }

  // ── literals ────────────────────────────────────────────────

  private parseLiteral(depth: number): UiValue {
    if (depth > this.limits.maxDepth) {
      throw new SyntaxProblem(`A value nested deeper than ${this.limits.maxDepth} levels.`, this.pos, true)
    }
    const char = this.need()
    if (char === '"' || char === "'") return this.readString(char, true)
    if (char === '`') return this.readTemplate()
    if (char === '[') return this.readArray(depth)
    if (char === '{') return this.readObject(depth)
    if (char === '-' || char === '+' || char === '.' || /\d/.test(char)) return this.readNumber()
    if (WORD_START.test(char)) {
      const start = this.pos
      const word = this.readName('a value', WORD_PART, WORD_START)
      if (word === 'true') return true
      if (word === 'false') return false
      if (word === 'null') return null
      if (word === 'undefined') return null
      throw new SyntaxProblem(
        `"${word}" is not a value: write literals only (text, numbers, true/false, null, [ ], { }).`,
        start,
      )
    }
    throw new SyntaxProblem(`Unexpected "${char}" in a value.`, this.pos)
  }

  /** A quoted string. In attribute strings backslashes are literal, as in JSX; in `{…}` they escape. */
  private readString(quote: string, escapes: boolean): string {
    this.pos += 1
    let out = ''
    while (true) {
      const char = this.need()
      this.pos += 1
      if (char === quote) return escapes ? out : decodeEntities(out)
      if (char === '\\' && escapes) {
        out += this.readEscape()
        continue
      }
      out += char
    }
  }

  private readEscape(): string {
    const char = this.need()
    this.pos += 1
    switch (char) {
      case 'n':
        return '\n'
      case 't':
        return '\t'
      case 'r':
        return '\r'
      case 'b':
        return '\b'
      case 'f':
        return '\f'
      case 'v':
        return '\v'
      case '0':
        return '\0'
      case 'u': {
        if (this.need() === '{') {
          const end = this.src.indexOf('}', this.pos)
          if (end < 0) throw new EndOfInput()
          const code = parseInt(this.src.slice(this.pos + 1, end), 16)
          this.pos = end + 1
          return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : ''
        }
        const hex = this.src.slice(this.pos, this.pos + 4)
        if (hex.length < 4) throw new EndOfInput()
        this.pos += 4
        const code = parseInt(hex, 16)
        return Number.isFinite(code) ? String.fromCharCode(code) : ''
      }
      case 'x': {
        const hex = this.src.slice(this.pos, this.pos + 2)
        if (hex.length < 2) throw new EndOfInput()
        this.pos += 2
        const code = parseInt(hex, 16)
        return Number.isFinite(code) ? String.fromCharCode(code) : ''
      }
      case '\n':
        return ''
      default:
        return char
    }
  }

  /** A backtick string without `${…}`. */
  private readTemplate(): string {
    this.pos += 1
    let out = ''
    while (true) {
      const char = this.need()
      this.pos += 1
      if (char === '`') return out
      if (char === '$' && this.peek() === '{') {
        throw new SyntaxProblem('Template strings cannot hold ${…}: write the text out.', this.pos - 1)
      }
      if (char === '\\') {
        out += this.readEscape()
        continue
      }
      out += char
    }
  }

  private readNumber(): number {
    const start = this.pos
    while (!this.atEnd() && /[\d.eE+\-_xXa-fA-F]/.test(this.src[this.pos]!)) this.pos += 1
    if (this.atEnd()) throw new EndOfInput()
    const raw = this.src.slice(start, this.pos).replace(/_/g, '')
    const value = Number(raw.startsWith('+') ? raw.slice(1) : raw)
    if (!Number.isFinite(value)) throw new SyntaxProblem(`"${raw}" is not a number.`, start)
    return value
  }

  private readArray(depth: number): UiValue[] {
    const start = this.pos
    this.pos += 1
    const items: UiValue[] = []
    while (true) {
      this.skipSpace()
      if (this.need() === ']') {
        this.pos += 1
        return items
      }
      items.push(this.parseLiteral(depth + 1))
      if (items.length > this.limits.maxArray) {
        throw new SyntaxProblem(`A list longer than ${this.limits.maxArray} items.`, start, true)
      }
      this.skipSpace()
      const char = this.need()
      if (char === ',') {
        this.pos += 1
      } else if (char !== ']') {
        throw new SyntaxProblem(`Expected "," or "]" but found "${char}".`, this.pos)
      }
    }
  }

  private readObject(depth: number): { [key: string]: UiValue } {
    this.pos += 1
    const out: { [key: string]: UiValue } = {}
    while (true) {
      this.skipSpace()
      const char = this.need()
      if (char === '}') {
        this.pos += 1
        return out
      }
      let key: string
      if (char === '"' || char === "'") key = this.readString(char, true)
      else if (/[\d]/.test(char)) key = String(this.readNumber())
      else key = this.readName('a key', WORD_PART, WORD_START)
      this.skipSpace()
      this.expect(':')
      this.skipSpace()
      const value = this.parseLiteral(depth + 1)
      // `__proto__` would change the object's prototype instead of adding a key.
      if (key !== '__proto__') out[key] = value
      this.skipSpace()
      const next = this.need()
      if (next === ',') {
        this.pos += 1
      } else if (next !== '}') {
        throw new SyntaxProblem(`Expected "," or "}" but found "${next}".`, this.pos)
      }
    }
  }

  // ── limits ──────────────────────────────────────────────────

  private count(offset: number): void {
    this.nodeCount += 1
    if (this.nodeCount > this.limits.maxNodes) {
      throw new SyntaxProblem(`More than ${this.limits.maxNodes} nodes.`, offset, true)
    }
  }
}

/** Parses the body of a ```ui fence. Never throws: problems come back as `error` next to what was read. */
export function parseUi(source: string, options: UiParseOptions = {}): UiParseResult {
  const limits = { ...UI_LIMITS, ...options.limits }
  const partial = options.partial ?? false
  if (source.length > limits.maxSource) {
    return {
      nodes: [],
      complete: false,
      error: { message: `Longer than ${limits.maxSource} characters.`, offset: limits.maxSource, limit: true },
    }
  }

  const nodes: UiNode[] = []
  const parser = new Parser(source, limits, partial)
  try {
    parser.run(nodes)
    return { nodes, complete: true, error: null }
  } catch (problem) {
    for (const element of parser.openElements()) element.closed = false
    if (problem instanceof EndOfInput) {
      return {
        nodes,
        complete: false,
        error: partial ? null : { message: 'The block ended before everything was closed.', offset: source.length },
      }
    }
    if (problem instanceof SyntaxProblem) {
      return {
        nodes: problem.limit ? [] : nodes,
        complete: false,
        error: { message: problem.message, offset: problem.offset, ...(problem.limit ? { limit: true } : {}) },
      }
    }
    throw problem
  }
}
