/**
 * Per-character tail-fade rehype plugin for streaming Markdown.
 *
 * Each newly committed character gets a birth time (`--md-char-birth`) on one shared clock. Births
 * are spaced `msPerUnit` apart and may lie in the future, so a chunk of text committed in one React
 * render still appears character by character as the clock (`--md-fade-now`, a CSS variable on the
 * Markdown wrapper) passes each birth. React renders only a few times per second; the per-frame
 * motion is all CSS. A character keeps its birth when inline syntax closes and the tree is rebuilt,
 * so nothing restarts or flashes.
 */

export const TAIL_FADE_MS = 200
/** Spans in flight at once: future births plus those still fading. Covers fast catch-up rates. */
const MAX_TAIL_SPANS = 512
const PRUNE_BUFFER_MS = 40
/**
 * Code text spends half a prose character's time: it shows a commit at a time rather than one
 * character at a time, and its indentation would otherwise read as a stall.
 */
const CODE_TIME_WEIGHT = 0.5
/**
 * The source of a ```ui block is not read at all: thousands of characters may stand for one table. It spends
 * next to nothing, so components show as soon as they are complete.
 */
const UI_TIME_WEIGHT = 0.05

/** What a character spends on the timeline, and whether it fades in by itself. */
type Unit = 'prose' | 'code' | 'ui'
const TIME_WEIGHT: Record<Unit, number> = { prose: 1, code: CODE_TIME_WEIGHT, ui: UI_TIME_WEIGHT }

/** Not counted at all: their text is not prose and has no place on the reveal timeline. */
const SKIP_TAGS = new Set(['svg', 'math', 'annotation'])

export type HastText = {
  type: 'text'
  value: string
}

export type HastElement = {
  type: 'element'
  tagName: string
  properties?: Record<string, unknown>
  children: HastNode[]
}

export type HastRoot = {
  type: 'root'
  children: HastNode[]
}

export type HastNode = HastText | HastElement | HastRoot | { type: string; children?: HastNode[] }

type BlockFadeState = {
  seenCount: number
  births: Map<number, number>
}

export class TailFadeRegistry {
  /** Monotonic animation clock in ms, mirrored to `--md-fade-now` on the Markdown wrapper. */
  fadeNow = 0
  /** Latest birth of a fading prose character. The rAF loop runs until it has faded in. */
  latestBirth = Number.NEGATIVE_INFINITY
  /** When the next new character is born. Ahead of `fadeNow` while committed text waits its turn. */
  cursor = Number.NEGATIVE_INFINITY
  /** Spacing between births. 0 puts a whole render's new characters at the same moment. */
  msPerUnit = 0
  /**
   * When true, newly encountered characters are recorded as already opaque (used when mounting on
   * an in-progress reply that already has a long prefix, so only subsequent tokens fade in).
   */
  seedOpaque = false

  private blocks = new Map<number, BlockFadeState>()

  getBlock(index: number): BlockFadeState {
    let state = this.blocks.get(index)
    if (!state) {
      state = { seenCount: 0, births: new Map() }
      this.blocks.set(index, state)
    }
    return state
  }

  advanceFade(dtMs: number): number {
    this.fadeNow += dtMs
    return this.fadeNow
  }

  setRate(unitsPerSecond: number): void {
    this.msPerUnit = unitsPerSecond > 0 ? 1000 / unitsPerSecond : 0
  }

  /** Takes the next slot on the timeline. Code and ```ui text only spend time, and less of it. */
  nextBirth(unit: Unit): number {
    const birth = Math.max(this.cursor, this.fadeNow)
    this.cursor = birth + this.msPerUnit * TIME_WEIGHT[unit]
    if (unit === 'prose' && birth > this.latestBirth) this.latestBirth = birth
    return birth
  }

  /** How far the scheduled characters run ahead of the clock. */
  scheduledAheadMs(): number {
    return Math.max(0, this.cursor - this.fadeNow)
  }

  setSeedOpaque(value: boolean): void {
    this.seedOpaque = value
  }

  /** Jumps the clock past every scheduled character (a background tab coming back). */
  finishFade(): void {
    const end = Math.max(this.latestBirth, this.cursor) + TAIL_FADE_MS
    if (end > this.fadeNow) this.fadeNow = end
  }

  hasPendingFade(): boolean {
    return (
      this.cursor > this.fadeNow ||
      (this.latestBirth > Number.NEGATIVE_INFINITY && this.fadeNow < this.latestBirth + TAIL_FADE_MS)
    )
  }

  reset(now = 0): void {
    this.fadeNow = now
    this.latestBirth = Number.NEGATIVE_INFINITY
    this.cursor = Number.NEGATIVE_INFINITY
    this.seedOpaque = false
    this.blocks.clear()
  }
}

/** Elements that draw something of their own (a fill, a marker, a border, a card) before their text. */
type Tracked = { attr: string; cssVar: string }

function trackedFor(element: HastElement, inPre: boolean): Tracked | null {
  switch (element.tagName) {
    case 'code':
      return inPre
        ? { attr: 'data-md-tail-block', cssVar: '--md-block-birth' }
        : { attr: 'data-md-tail-code', cssVar: '--md-code-birth' }
    case 'li':
      return { attr: 'data-md-tail-marker', cssVar: '--md-marker-birth' }
    case 'blockquote':
      return { attr: 'data-md-tail-quote', cssVar: '--md-quote-birth' }
    case 'table':
      return { attr: 'data-md-tail-block', cssVar: '--md-block-birth' }
    default:
      return null
  }
}

export function createTailFadePlugin(registry: TailFadeRegistry, blockIndex: number) {
  return function rehypeTailFade() {
    return (tree: HastNode) => {
      const state = registry.getBlock(blockIndex)
      const units: Unit[] = []
      collectUnits(tree, 'prose', units)
      const totalUnits = units.length

      // A block can shrink for a moment (a table row before its separator, a link before its URL).
      // Births are kept by position and never handed out again, so no character fades twice.
      if (totalUnits > state.seenCount) {
        if (registry.seedOpaque) {
          state.seenCount = totalUnits
        } else {
          for (let k = state.seenCount; k < totalUnits; k += 1) {
            state.births.set(k, registry.nextBirth(units[k]))
          }
          state.seenCount = totalUnits
        }
      }

      const pruneBefore = registry.fadeNow - TAIL_FADE_MS - PRUNE_BUFFER_MS
      for (const [idx, birth] of state.births) {
        if (birth < pruneBefore) state.births.delete(idx)
      }

      if (state.births.size === 0) return

      transform(tree, registry, state, {
        index: 0,
        inPre: false,
        awaiting: [],
        minWrapIndex: Math.max(0, totalUnits - MAX_TAIL_SPANS),
      })
    }
  }
}

function isElement(node: HastNode): node is HastElement {
  return node.type === 'element' && 'tagName' in node
}

function isText(node: HastNode): node is HastText {
  return node.type === 'text' && 'value' in node
}

function isUiCode(element: HastElement): boolean {
  const names = element.properties?.className
  return Array.isArray(names) ? names.includes('language-ui') : names === 'language-ui'
}

function collectUnits(node: HastNode, unit: Unit, out: Unit[]): void {
  if (isText(node)) {
    const count = Array.from(node.value).length
    for (let k = 0; k < count; k += 1) out.push(unit)
    return
  }
  if (isElement(node) && SKIP_TAGS.has(node.tagName)) return
  if (!('children' in node) || !Array.isArray(node.children)) return
  let inside = unit
  if (isElement(node) && node.tagName === 'pre') inside = 'code'
  else if (unit === 'code' && isElement(node) && node.tagName === 'code' && isUiCode(node)) inside = 'ui'
  for (const child of node.children) collectUnits(child, inside, out)
}

type WalkContext = {
  index: number
  inPre: boolean
  /** Tracked elements whose first character has not been reached yet. */
  awaiting: { element: HastElement; tracked: Tracked }[]
  minWrapIndex: number
}

function transform(parent: HastNode, registry: TailFadeRegistry, state: BlockFadeState, ctx: WalkContext): void {
  if (!('children' in parent) || !Array.isArray(parent.children)) return

  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i]
    if (isElement(child)) {
      if (SKIP_TAGS.has(child.tagName)) continue
      const tracked = trackedFor(child, ctx.inPre)
      if (tracked) ctx.awaiting.push({ element: child, tracked })
      const wasInPre = ctx.inPre
      if (child.tagName === 'pre') ctx.inPre = true
      transform(child, registry, state, ctx)
      ctx.inPre = wasInPre
      continue
    }

    if (!isText(child)) continue

    const units = Array.from(child.value)
    const startIdx = ctx.index
    ctx.index += units.length

    const replacement: HastNode[] = []
    let plainBuffer = ''
    let wrappedAny = false

    for (let j = 0; j < units.length; j += 1) {
      const unit = units[j]
      const idx = startIdx + j
      const birth = state.births.get(idx)
      const isWhitespace = /^\s+$/.test(unit)
      const pending = birth !== undefined && registry.fadeNow - birth < TAIL_FADE_MS

      if (!isWhitespace && ctx.awaiting.length > 0) {
        if (pending && birth !== undefined) {
          for (const { element, tracked } of ctx.awaiting) {
            attachStyleVar(element, tracked.attr, tracked.cssVar, birth)
          }
        }
        ctx.awaiting.length = 0
      }

      if (pending && birth !== undefined && !ctx.inPre && !isWhitespace && idx >= ctx.minWrapIndex) {
        if (plainBuffer) {
          replacement.push({ type: 'text', value: plainBuffer })
          plainBuffer = ''
        }
        wrappedAny = true
        replacement.push({
          type: 'element',
          tagName: 'span',
          properties: {
            'data-md-tail-char': true,
            style: { '--md-char-birth': formatBirth(birth) },
          },
          children: [{ type: 'text', value: unit }],
        })
      } else {
        plainBuffer += unit
      }
    }

    if (wrappedAny) {
      if (plainBuffer) {
        replacement.push({ type: 'text', value: plainBuffer })
      }
      parent.children.splice(i, 1, ...replacement)
      i += replacement.length - 1
    }
  }
}

function attachStyleVar(element: HastElement, dataAttr: string, cssVar: string, birth: number): void {
  const properties = element.properties ?? (element.properties = {})
  properties[dataAttr] = true
  const value = formatBirth(birth)
  const existing = properties.style
  if (typeof existing === 'string') {
    properties.style = `${existing.replace(/;?\s*$/, ';')}${cssVar}:${value}`
  } else if (existing && typeof existing === 'object') {
    properties.style = { ...(existing as Record<string, string>), [cssVar]: value }
  } else {
    properties.style = { [cssVar]: value }
  }
}

function formatBirth(birth: number): string {
  return birth.toFixed(1)
}
