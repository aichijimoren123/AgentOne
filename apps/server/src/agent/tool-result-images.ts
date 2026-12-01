import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'

/**
 * Images a tool returned (a `read` of a screenshot) move out of their Anthropic `tool_result` block
 * and follow the tool results as ordinary image blocks in the same user message.
 *
 * Some Anthropic-compatible gateways (LLMToken-Code behind Magpie) count an image inside a
 * `tool_result` as text: a 320 KB screenshot became 222,791 input tokens instead of about 700. Four
 * screenshots filled a 1M window, while pi, which counts an image as about 1,200 tokens, saw 25k and
 * found nothing to compact. As separate blocks the same images cost a few hundred tokens each.
 *
 * pi-ai already does this for error results. Every other provider API is left alone.
 */
export const MOVED_IMAGE_PLACEHOLDER = '(image attached after the tool results)'

type Block = { type?: unknown; [key: string]: unknown }
type Payload = { messages?: unknown }

export function moveToolResultImages(payload: unknown): unknown {
  const messages = (payload as Payload | null)?.messages
  if (!Array.isArray(messages)) return undefined
  let changed = false
  const next = messages.map((message) => {
    const moved = moveInMessage(message)
    if (moved !== message) changed = true
    return moved
  })
  return changed ? { ...(payload as object), messages: next } : undefined
}

function moveInMessage(message: unknown) {
  const { role, content } = (message ?? {}) as { role?: unknown; content?: unknown }
  if (role !== 'user' || !Array.isArray(content)) return message
  const results: Block[] = []
  const rest: Block[] = []
  const images: Block[] = []
  let cache: unknown
  for (const block of content as Block[]) {
    if (block?.type !== 'tool_result' || !Array.isArray(block.content)) {
      ;(block?.type === 'tool_result' ? results : rest).push(block)
      continue
    }
    const inner = block.content as Block[]
    const found = inner.filter((item) => item?.type === 'image')
    if (found.length === 0) {
      results.push(block)
      continue
    }
    const { cache_control: control, ...result } = block
    if (control !== undefined) cache = control
    results.push({ ...result, content: withPlaceholder(inner) })
    images.push({ type: 'text', text: `Images from tool call ${String(block.tool_use_id)}:` }, ...found)
  }
  if (images.length === 0) return message
  // The cache breakpoint belongs on the last block, which is now the last image.
  if (cache !== undefined) images[images.length - 1] = { ...images[images.length - 1], cache_control: cache }
  // Anthropic wants tool results first in the message; other blocks keep their order after them.
  return { ...(message as object), content: [...results, ...images, ...rest] }
}

/** One placeholder for each run of images, so the model sees where they were. */
function withPlaceholder(content: Block[]) {
  const out: Block[] = []
  for (const block of content) {
    if (block?.type !== 'image') out.push(block)
    else if (out.at(-1)?.text !== MOVED_IMAGE_PLACEHOLDER) out.push({ type: 'text', text: MOVED_IMAGE_PLACEHOLDER })
  }
  return out
}

/** Applies `moveToolResultImages` to every Anthropic Messages request a session sends. */
export function toolResultImagesExtension() {
  return (pi: ExtensionAPI) => {
    pi.on('before_provider_request', (event, ctx) => {
      if (ctx.model?.api !== 'anthropic-messages') return undefined
      return moveToolResultImages(event.payload)
    })
  }
}
