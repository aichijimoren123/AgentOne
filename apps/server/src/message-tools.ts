import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent'

// Presentation is desk metadata: official Pi 1.5.1 has no presentation flag.
const registrations = [{
  presentation: 'message',
  tool: {
    name: 'send_message',
    label: 'Send message',
    description: 'Display one independent assistant chat line. Call once per message. Do not repeat its text in the ordinary text channel.',
    promptSnippet: 'Display an independent assistant chat line',
    exposure: 'model-only',
    annotations: { readOnlyHint: true, openWorldHint: false },
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
    async execute() {
      return { content: [{ type: 'text', text: 'ok' }], details: undefined }
    },
  } satisfies ToolDefinition,
}] satisfies { presentation: 'message' | 'tool'; tool: ToolDefinition }[]

export const messageToolNames = registrations.filter((entry) => entry.presentation === 'message').map((entry) => entry.tool.name)

export function isMessageTool(name: string) {
  return registrations.some((entry) => entry.tool.name === name && entry.presentation === 'message')
}

export function messageToolsExtension(pi: ExtensionAPI) {
  for (const entry of registrations) pi.registerTool(entry.tool)
}
