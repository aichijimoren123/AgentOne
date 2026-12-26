import { describe, expect, test } from 'bun:test'
import { chartTicks, formatValue, niceTicks, readChart } from './chart'

describe('readChart', () => {
  test('every key but x with a number in it is a series; gaps stay gaps', () => {
    expect(
      readChart(
        [
          { x: 'v1', build: 41, test: '1,200', note: 'slow' },
          { x: 'v2', build: 38 },
        ],
        'x',
      ),
    ).toEqual({
      labels: ['v1', 'v2'],
      series: [
        { name: 'build', values: [41, 38] },
        { name: 'test', values: [1200, null] },
      ],
    })
  })

  test('without the x key, the first key that holds words is the label', () => {
    expect(readChart([{ seconds: 11, suite: 'web' }], 'x')).toEqual({
      labels: ['web'],
      series: [{ name: 'seconds', values: [11] }],
    })
    expect(readChart([{ year: 2024, users: 3 }], 'x').labels).toEqual(['2024'])
  })

  test('no numbers, no series', () => {
    expect(readChart([{ x: 'a', state: 'ok' }], 'x').series).toEqual([])
  })
})

describe('scale', () => {
  test('ticks are round, cover the data, and carry no floating point noise', () => {
    expect(niceTicks(0, 52)).toEqual([0, 20, 40, 60])
    expect(niceTicks(0, 0.3)).toEqual([0, 0.1, 0.2, 0.3])
    expect(niceTicks(-5, 12)).toEqual([-5, 0, 5, 10, 15])
    expect(niceTicks(0, 0)).toEqual([0, 1])
    expect(niceTicks(7, 7).at(0)).toBe(0)
  })

  test('bars and areas always include zero; a line only leaves it when all values are far from it', () => {
    const series = (values: (number | null)[]) => [{ name: 'a', values }]
    expect(chartTicks('bar', series([96, 98]))[0]).toBe(0)
    expect(chartTicks('area', series([96, 98]))[0]).toBe(0)
    expect(chartTicks('line', series([96, null, 98]))[0]).toBeGreaterThan(90)
    expect(chartTicks('line', series([10, 98]))[0]).toBe(0)
    expect(chartTicks('bar', series([-4, -2])).at(-1)).toBe(0)
    expect(chartTicks('line', series([5, 5]))[0]).toBe(0)
  })
})

test('formatValue groups, trims, and places the unit', () => {
  expect(formatValue(1284)).toBe('1,284')
  expect(formatValue(41.256, 's')).toBe('41.26s')
  expect(formatValue(0.0312)).toBe('0.0312')
  expect(formatValue(18, '%')).toBe('18%')
  expect(formatValue(512, 'KB')).toBe('512 KB')
  expect(formatValue(-20, '$')).toBe('-$20')
  expect(formatValue(12_400, 'ms', true)).toBe('12.4K ms')
  expect(formatValue(5000, '', true)).toBe('5K')
  expect(formatValue(0, '', true)).toBe('0')
})
