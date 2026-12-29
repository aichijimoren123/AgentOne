import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type FauxResponseFactory,
} from '@earendil-works/pi-ai'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'

/**
 * An offline model for trying the desk without credentials (`AGENT_DESK_DEMO=1`).
 * It asks to run `ls` in the workspace, then reports how many entries came back.
 */
export function registerDemoModel(runtime: ModelRuntime) {
  const faux = fauxProvider({
    provider: 'demo',
    models: [{ id: 'offline', name: 'Demo (offline)' }],
    tokensPerSecond: 120,
  })
  const respond: FauxResponseFactory = (context, options) => {
    faux.appendResponses([respond])
    if (options?.sessionId?.startsWith('side:')) {
      return fauxAssistantMessage(
        'This is a **Side Chat** reply from the offline demo model. The main chat is still independent.',
      )
    }
    const last = context.messages.at(-1)
    if (last?.role === 'toolResult') {
      const output = last.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')
      if (last.isError) return fauxAssistantMessage(`The command did not run: ${output || 'no output'}.`)
      const entries = output.split('\n').filter(Boolean)
      return fauxAssistantMessage(
        `The workspace has **${entries.length}** entries at the top level. This reply came from the offline demo model, not a real one.`,
      )
    }
    return fauxAssistantMessage(
      [fauxText('I will list the workspace first.'), fauxToolCall('bash', { command: 'ls' })],
      { stopReason: 'toolUse' },
    )
  }
  faux.setResponses([respond])
  runtime.registerNativeProvider(faux.provider)
  return faux.models
}
