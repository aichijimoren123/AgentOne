/**
 * Per-character tail-fade rehype plugin for streaming Markdown.
 *
 * Instead of animating every word in the document with CSS `@keyframes` (which bloats the DOM and
 * restarts animations when inline syntax like `**bold**` or `[link](url)` closes), each newly
 * revealed character receives a fixed birth timestamp (`--md-char-birth`). A single monotonic CSS
 * variable (`--md-fade-now`) on the `.markdown` container drives smooth per-frame opacity without
 * React re-renders or layout reads.
 */

export const TAIL_FADE_MS = 220
const MAX_TAIL_SPANS = 32
const FRAME_STAGGER_MS = 16
const PRUNE_BUFFER_MS = 40

const SKIP_TAGS = new Set(['pre', 'svg', 'math', 'annotation'])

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
  /** Monotonic animation clock in ms, mirrored to `--md-fade-now` on the `.markdown` root. */
  fadeNow = 0
  /** Highest birth timestamp assigned to any revealed character. */
  latestBirth = Number.NEGATIVE_INFINITY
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

  markRevealed(): void {
    if (this.fadeNow > this.latestBirth) {
      this.latestBirth = this.fadeNow
    }
  }

  setSeedOpaque(value: boolean): void {
    this.seedOpaque = value
  }

  finishFade(): void {
    if (this.latestBirth > Number.NEGATIVE_INFINITY) {
      this.fadeNow = Math.max(this.fadeNow, this.latestBirth + TAIL_FADE_MS)
    }
  }

  hasPendingFade(): boolean {
    return this.latestBirth > Number.NEGATIVE_INFINITY && this.fadeNow < this.latestBirth + TAIL_FADE_MS
  }

  reset(now = 0): void {
    this.fadeNow = now
    this.latestBirth = Number.NEGATIVE_INFINITY
    this.seedOpaque = false
    this.blocks.clear()
  }
}

export function createTailFadePlugin(registry: TailFadeRegistry, blockIndex: number) {
  return function rehypeTailFade() {
    return (tree: HastNode) => {
      const totalUnits = countEligibleUnits(tree)
      const state = registry.getBlock(blockIndex)

      if (totalUnits < state.seenCount) {
        for (const key of state.births.keys()) {
          if (key >= totalUnits) state.births.delete(key)
        }
        state.seenCount = totalUnits
      }

      const newCount = totalUnits - state.seenCount
      if (newCount > 0) {
        if (registry.seedOpaque) {
          state.seenCount = totalUnits
        } else {
          const spanWindow = newCount === 1 ? 0 : Math.min(FRAME_STAGGER_MS, newCount * 4)
          for (let k = 0; k < newCount; k += 1) {
            const birth =
              newCount === 1 ? registry.fadeNow : registry.fadeNow - spanWindow + ((k + 1) / newCount) * spanWindow
            state.births.set(state.seenCount + k, birth)
            if (birth > registry.latestBirth) {
              registry.latestBirth = birth
            }
          }
          state.seenCount = totalUnits
        }
      }

      // Prune entries that have long since reached full opacity.
      const pruneBefore = registry.fadeNow - TAIL_FADE_MS - PRUNE_BUFFER_MS
      for (const [idx, birth] of state.births) {
        if (birth < pruneBefore) state.births.delete(idx)
      }

      if (state.births.size === 0) return

      const minWrapIndex = Math.max(0, totalUnits - MAX_TAIL_SPANS)
      const cursor = { index: 0 }
      const taggedCodes = new WeakSet<HastElement>()
      const taggedItems = new WeakSet<HastElement>()

      transformChildren(tree, registry, state, minWrapIndex, cursor, null, null, taggedCodes, taggedItems)
    }
  }
}

function isElement(node: HastNode): node is HastElement {
  return node.type === 'element' && 'tagName' in node
}

function isText(node: HastNode): node is HastText {
  return node.type === 'text' && 'value' in node
}

function countEligibleUnits(node: HastNode): number {
  if (isText(node)) return Array.from(node.value).length
  if (isElement(node) && SKIP_TAGS.has(node.tagName)) return 0
  if (!('children' in node) || !Array.isArray(node.children)) return 0
  let total = 0
  for (const child of node.children) {
    total += countEligibleUnits(child)
  }
  return total
}

function transformChildren(
  parent: HastNode,
  registry: TailFadeRegistry,
  state: BlockFadeState,
  minWrapIndex: number,
  cursor: { index: number },
  inlineCode: HastElement | null,
  listItem: HastElement | null,
  taggedCodes: WeakSet<HastElement>,
  taggedItems: WeakSet<HastElement>,
): void {
  if (!('children' in parent) || !Array.isArray(parent.children)) return

  const nextInlineCode = isElement(parent) && parent.tagName === 'code' ? parent : inlineCode
  const nextListItem = isElement(parent) && parent.tagName === 'li' ? parent : listItem

  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i]
    if (isElement(child)) {
      if (SKIP_TAGS.has(child.tagName)) continue
      transformChildren(
        child,
        registry,
        state,
        minWrapIndex,
        cursor,
        nextInlineCode,
        nextListItem,
        taggedCodes,
        taggedItems,
      )
      continue
    }

    if (!isText(child)) continue

    const units = Array.from(child.value)
    const startIdx = cursor.index
    cursor.index += units.length

    const replacement: HastNode[] = []
    let plainBuffer = ''
    let wrappedAny = false

    for (let j = 0; j < units.length; j += 1) {
      const unit = units[j]
      const idx = startIdx + j
      const birth = state.births.get(idx)
      const isWhitespace = /^\s+$/.test(unit)
      const isFading =
        !isWhitespace && idx >= minWrapIndex && birth !== undefined && registry.fadeNow - birth < TAIL_FADE_MS

      if (!isWhitespace) {
        if (nextInlineCode && !taggedCodes.has(nextInlineCode)) {
          taggedCodes.add(nextInlineCode)
          if (isFading && birth !== undefined) {
            attachStyleVar(nextInlineCode, 'data-md-tail-code', '--md-code-birth', birth)
          }
        }
        if (nextListItem && !taggedItems.has(nextListItem)) {
          taggedItems.add(nextListItem)
          if (isFading && birth !== undefined) {
            attachStyleVar(nextListItem, 'data-md-tail-marker', '--md-marker-birth', birth)
          }
        }
      }

      if (isFading && birth !== undefined) {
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
