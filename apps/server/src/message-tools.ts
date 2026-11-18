import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent'

/** Per session: whether the step a call belongs to ends the turn (see `endsTurnAfter` in agent.ts). */
type TurnContext = { endsTurn: (toolCallId: string) => boolean }

// Presentation is desk metadata: official Pi 1.5.1 has no presentation flag.
const registrations = (context: TurnContext) =>
  [
    {
      presentation: 'message',
      tool: {
        name: 'send_message',
        label: 'Send message',
        description: [
          'Display one independent assistant chat line. Call once per message. Do not repeat its text in the ordinary text channel.',
          'Set last: true on the final message when you have nothing else to do this turn; the turn then ends there.',
        ].join(' '),
        promptSnippet: 'Display an independent assistant chat line',
        exposure: 'model-only',
        annotations: { readOnlyHint: true, openWorldHint: false },
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            last: { type: 'boolean', description: 'This is the final message of your reply; end the turn after it.' },
          },
          required: ['text'],
          additionalProperties: false,
        },
        async execute(toolCallId: string) {
          // A step of messages only, one marked last, is the end of the reply: no further model call
          // that could only say nothing (which some providers report as an error).
          return {
            content: [{ type: 'text', text: 'ok' }],
            details: undefined,
            terminate: context.endsTurn(toolCallId),
          }
        },
      } satisfies ToolDefinition,
    },
  ] satisfies { presentation: 'message' | 'tool'; tool: ToolDefinition }[]

const metadata = registrations({ endsTurn: () => false })

export const messageToolNames = metadata
  .filter((entry) => entry.presentation === 'message')
  .map((entry) => entry.tool.name)

export function isMessageTool(name: string) {
  return metadata.some((entry) => entry.tool.name === name && entry.presentation === 'message')
}

export function messageToolsExtension(context: TurnContext = { endsTurn: () => false }) {
  return (pi: ExtensionAPI) => {
    for (const entry of registrations(context)) pi.registerTool(entry.tool)
  }
}
