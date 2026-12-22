import { expect, test } from 'bun:test'
import { greetingFor } from './greeting'

const at = (hour: number) => new Date(2026, 0, 5, hour)

test('the greeting follows the clock and uses the name when there is one', () => {
  expect(greetingFor(at(5), 'Albert')).toBe('Morning, Albert')
  expect(greetingFor(at(12), 'Albert')).toBe('Afternoon, Albert')
  expect(greetingFor(at(18), 'Albert')).toBe('Evening, Albert')
  expect(greetingFor(at(4), 'Albert')).toBe('Evening, Albert')
  expect(greetingFor(at(9))).toBe('Good morning')
  expect(greetingFor(at(9), '  ')).toBe('Good morning')
})
