import type { ToolInput, ToolStatus } from '../../types.ts'
import type { FileChange, ThreadItem } from './protocol.ts'

/**
 * Codex's thread items as the desk's transcript rows. Commands and file changes take the names and arguments of
 * pi's tools (`bash`, `edit`, `write`), so their cards, line counts and the turn's file list work as they are.
 */
export type ItemRow =
  | { key: string; role: 'assistant'; content: string; answer: boolean }
  | { key: string; role: 'tool'; toolName: string; toolInput: ToolInput; toolStatus: ToolStatus; content: string }

/** One row for most items, one a file for a patch, none for what the chat does not show. */
export function rowsOf(item: ThreadItem): ItemRow[] {
  const tool = (
    toolName: string,
    toolInput: ToolInput,
    toolStatus: ToolStatus,
    content = '',
    key = item.id,
  ): ItemRow => ({
    key,
    role: 'tool',
    toolName,
    toolInput,
    toolStatus,
    content,
  })
  switch (item.type) {
    case 'agentMessage':
      return [{ key: item.id, role: 'assistant', content: item.text, answer: item.phase === 'final_answer' }]
    case 'plan':
      return [{ key: item.id, role: 'assistant', content: item.text, answer: false }]
    case 'contextCompaction':
      return [{ key: item.id, role: 'assistant', content: '_Context compacted._', answer: false }]
    case 'commandExecution':
      return [tool('bash', { command: unwrapShell(item.command) }, statusOf(item.status), commandOutput(item))]
    case 'fileChange':
      return item.changes.map((change, index) => {
        const { toolName, toolInput } = fileTool(change)
        return tool(toolName, toolInput, statusOf(item.status), '', `${item.id}:${index}`)
      })
    case 'mcpToolCall':
      return [
        tool(
          `mcp__${item.server}__${item.tool}`,
          asInput(item.arguments),
          statusOf(item.status),
          item.error?.message ?? textOf(item.result?.content),
        ),
      ]
    case 'webSearch':
      return [tool('web_search', { query: item.query }, 'running')]
    case 'imageView':
      return [tool('read', { path: item.path }, 'running')]
    case 'imageGeneration':
      return [
        tool(
          'generate_image',
          { ...(item.savedPath ? { path: item.savedPath } : {}), prompt: item.revisedPrompt ?? '' },
          item.status === 'failed' ? 'error' : 'running',
        ),
      ]
    case 'collabAgentToolCall':
      return [tool(`agent_${item.tool}`, item.prompt ? { prompt: item.prompt } : {}, statusOf(item.status))]
    default:
      return []
  }
}

function statusOf(status: string): ToolStatus {
  if (status === 'completed') return 'done'
  if (status === 'failed') return 'error'
  if (status === 'declined') return 'denied'
  return 'running'
}

function commandOutput(item: Extract<ThreadItem, { type: 'commandExecution' }>) {
  const output = item.aggregatedOutput ?? ''
  if (!item.exitCode) return output
  return `${output}${output && !output.endsWith('\n') ? '\n' : ''}Exit code ${item.exitCode}`
}

/** `/bin/zsh -lc 'echo hi'` is how Codex runs `echo hi`; the card shows what the model wrote. */
export function unwrapShell(command: string) {
  const match = command.match(/^(?:\S*\/)?(?:ba|z|da)?sh -l?c ([\s\S]+)$/)
  if (!match) return command
  const script = match[1]!
  const first = script[0]
  if (first !== "'" && first !== '"') return /\s/.test(script) ? command : script
  let out = ''
  let quote: string | null = null
  for (let i = 0; i < script.length; i++) {
    const char = script[i]!
    if (quote === "'") {
      if (char === "'") quote = null
      else out += char
    } else if (char === '\\' && (quote === null || '"\\$`'.includes(script[i + 1] ?? ''))) {
      out += script[++i] ?? ''
    } else if (quote === '"') {
      if (char === '"') quote = null
      else out += char
    } else if (char === "'" || char === '"') quote = char
    // A second argument after the script: not the plain wrapper.
    else if (/\s/.test(char)) return command
    else out += char
  }
  return quote === null ? out : command
}

function fileTool({ path, kind, diff }: FileChange): { toolName: string; toolInput: ToolInput } {
  if (kind.type === 'add') return { toolName: 'write', toolInput: { path, content: diff } }
  if (kind.type === 'delete') {
    return { toolName: 'edit', toolInput: { path, edits: [{ oldText: diff, newText: '' }], deleted: true } }
  }
  return {
    toolName: 'edit',
    toolInput: { path: kind.move_path || path, edits: editsOf(diff), ...(kind.move_path ? { movedFrom: path } : {}) },
  }
}

/** Unified hunks as replacements. Unchanged lines are left out, so the counts are the lines that changed. */
export function editsOf(diff: string): { oldText: string; newText: string }[] {
  const edits: { oldText: string; newText: string }[] = []
  let removed: string[] = []
  let added: string[] = []
  const close = () => {
    if (removed.length || added.length) edits.push({ oldText: removed.join('\n'), newText: added.join('\n') })
    removed = []
    added = []
  }
  let inHunk = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) {
      close()
      inHunk = true
    } else if (!inHunk) continue
    else if (line.startsWith('-')) {
      // Lines go before the ones that replace them; a removal after an addition is another change.
      if (added.length) close()
      removed.push(line.slice(1))
    } else if (line.startsWith('+')) added.push(line.slice(1))
    else if (!line.startsWith('\\')) close()
  }
  close()
  return edits
}

function asInput(value: unknown): ToolInput {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as ToolInput) : {}
}

function textOf(content: unknown[] | undefined) {
  return (content ?? [])
    .map((part) => {
      const block = part as { type?: string; text?: unknown }
      if (block?.type === 'text' && typeof block.text === 'string') return block.text
      return block?.type ? `[${block.type}]` : ''
    })
    .filter(Boolean)
    .join('\n')
}
