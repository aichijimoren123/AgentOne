import { expect, test } from 'bun:test'
import { contextLevel, formatCost, formatTokenCount, formatTokens } from './tokens'

test('token counts read as plain, thousands, or millions', () => {
  expect(formatTokens(undefined)).toBeNull()
  expect(formatTokens(0)).toBeNull()
  expect(formatTokens(950)).toBe('950')
  expect(formatTokens(84_400)).toBe('84k')
  expect(formatTokens(1_000_000)).toBe('1M')
  expect(formatTokens(1_250_000)).toBe('1.3M')
  expect(formatTokenCount(0)).toBe('0')
})

test('cost shows cents, or a tenth of a cent below one cent', () => {
  expect(formatCost(0)).toBe('$0')
  expect(formatCost(0.004)).toBe('$0.004')
  expect(formatCost(1.234)).toBe('$1.23')
})

test('the context meter warns at 70% and again at 90%', () => {
  expect(contextLevel(null)).toBe('unknown')
  expect(contextLevel(42)).toBe('ok')
  expect(contextLevel(70)).toBe('high')
  expect(contextLevel(95)).toBe('full')
})
