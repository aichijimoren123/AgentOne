import type { ContextUsage } from '@/types'

/** A token count the way the model picker and the context meter show it: `950`, `84k`, `1.2M`. `null` for nothing. */
export function formatTokens(count: number | null | undefined): string | null {
  if (!count || count <= 0) return null
  if (count >= 1_000_000) {
    const millions = Math.round((count / 1_000_000) * 10) / 10
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`
  }
  if (count >= 1_000) {
    return `${Math.round(count / 1_000)}k`
  }
  return String(count)
}

/** A count for a detail row, where `0` is a value to show rather than nothing. */
export function formatTokenCount(count: number): string {
  return formatTokens(count) ?? '0'
}

/** Dollars at the precision a chat's spend needs: cents, or a tenth of a cent under a cent. */
export function formatCost(cost: number): string {
  if (cost <= 0) return '$0'
  if (cost < 0.01) return `$${cost.toFixed(3)}`
  return `$${cost.toFixed(2)}`
}

/** Fill levels for the context meter: calm, getting full (compact soon), nearly out. */
export function contextLevel(percent: number | null): 'unknown' | 'ok' | 'high' | 'full' {
  if (percent === null) return 'unknown'
  if (percent >= 90) return 'full'
  if (percent >= 70) return 'high'
  return 'ok'
}

/** What the button says to assistive tech and in its tooltip. */
export function contextSummary(usage: ContextUsage) {
  const window = formatTokens(usage.contextWindow) ?? '?'
  if (usage.tokens === null || usage.percent === null)
    return `Context: size unknown until the next reply, ${window} window`
  return `Context: ${Math.round(usage.percent)}% full, ${formatTokenCount(usage.tokens)} of ${window} tokens`
}
