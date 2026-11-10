export const GATED_TOOLS = new Set(['bash', 'write', 'edit', 'powershell'])

export const APPROVAL_TIMEOUT_MS = 120_000

export function approvalDecision(before: string, after: string, confirmed: boolean) {
  if (before !== after) {
    return { allow: false as const, reason: 'Tool input changed after it was shown for approval.' }
  }
  if (confirmed !== true) {
    return { allow: false as const, reason: 'Denied or timed out.' }
  }
  return { allow: true as const, reason: '' }
}

const SECRET =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{16}|(?:api[_-]?key|token|secret|password)\s*[:=]\s*)\S+/gi

export function redactSecrets(text: string) {
  return text.replace(SECRET, (match) => {
    const label = match.split(/[:=]/)[0]
    if (label && label !== match) return `${label}=[redacted]`
    return '[redacted]'
  })
}
