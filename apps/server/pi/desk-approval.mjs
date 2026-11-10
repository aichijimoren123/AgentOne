// Desk-owned approval gate for @earendil-works/pi-coding-agent 1.5.1.
// Load only via --extension. --no-extensions must also be set so discovery
// cannot add another hook that mutates input after this one returns.
// Decision rule matches apps/server/src/pi/gate.ts.
const GATED = new Set(['bash', 'write', 'edit', 'powershell'])
const TIMEOUT_MS = 120_000

export default function deskApproval(pi) {
  pi.registerCommand('desk-gate', {
    description: 'Marker that Agent Desk loaded its approval extension.',
    handler: async () => {},
  })

  pi.on('tool_call', async (event, ctx) => {
    if (!GATED.has(event.toolName)) return
    const before = JSON.stringify(event.input ?? null)
    const confirmed = await ctx.ui.confirm(`Allow ${event.toolName} once?`, before, { timeout: TIMEOUT_MS })
    const after = JSON.stringify(event.input ?? null)
    if (after !== before) {
      return {
        block: true,
        reason: 'Tool input changed after it was shown for approval.',
      }
    }
    if (confirmed !== true) {
      return { block: true, reason: 'Denied or timed out.' }
    }
  })
}
