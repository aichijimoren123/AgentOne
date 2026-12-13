import { expect, test } from 'bun:test'
import { groupByRecency } from './time'

const DAY = 24 * 60 * 60_000

test('recency buckets split at local midnight, 7 days, and 30 days, keeping input order', () => {
  const now = new Date(2026, 0, 31, 9, 30).getTime()
  const midnight = new Date(2026, 0, 31).getTime()
  const items = [
    { id: 'a', updatedAt: now },
    { id: 'b', updatedAt: midnight },
    { id: 'c', updatedAt: midnight - 1 },
    { id: 'd', updatedAt: now - 7 * DAY },
    { id: 'e', updatedAt: now - 7 * DAY - 1 },
    { id: 'f', updatedAt: now - 30 * DAY },
    { id: 'g', updatedAt: now - 30 * DAY - 1 },
  ]
  expect(groupByRecency(items, now).map((group) => [group.key, group.items.map((item) => item.id)])).toEqual([
    ['today', ['a', 'b']],
    ['week', ['c', 'd']],
    ['month', ['e', 'f']],
    ['older', ['g']],
  ])
})

test('empty recency buckets are dropped', () => {
  const now = new Date(2026, 0, 31, 9, 30).getTime()
  expect(groupByRecency([{ updatedAt: now - 40 * DAY }], now).map((group) => group.label)).toEqual(['Older'])
  expect(groupByRecency([], now)).toEqual([])
})
