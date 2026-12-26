/** The arithmetic behind `Chart` in a ```ui block: reading rows, choosing a scale, and writing numbers. */

export type ChartRow = Record<string, string | number>

export type ChartSeries = { name: string; values: (number | null)[] }

export type ChartData = { labels: string[]; series: ChartSeries[] }

/** `41`, `"41"`, `"1,284"`: anything else is not a point. */
function toNumber(value: string | number | undefined): number | null {
  if (typeof value === 'number') return value
  if (value === undefined || value.trim() === '') return null
  const parsed = Number(value.replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Rows to labels and series. The label key is `x`, or when no row has it, the first key that holds words
 * (`{ suite: "web", seconds: 11 }`), so a reply that forgot to name it still draws. A key without a single number
 * is not a series.
 */
export function readChart(rows: readonly ChartRow[], x: string): ChartData {
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  const wordy = (key: string) => rows.some((row) => row[key] !== undefined && toNumber(row[key]) === null)
  const labelKey = keys.includes(x) ? x : (keys.find(wordy) ?? keys[0])
  const series = keys
    .filter((key) => key !== labelKey)
    .map((name) => ({ name, values: rows.map((row) => toNumber(row[name])) }))
    .filter((item) => item.values.some((value) => value !== null))
  return { labels: rows.map((row) => String((labelKey && row[labelKey]) ?? '')), series }
}

/** Round steps (1, 2, 2.5, 5 × a power of ten) that cover min to max in about `count` parts. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!(max > min)) return min === 0 ? [0, 1] : niceTicks(Math.min(0, min), Math.max(0, max), count)
  const rough = (max - min) / count
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * power >= rough * 0.999) ?? 10) * power
  const first = Math.floor(min / step + 1e-9)
  const last = Math.ceil(max / step - 1e-9)
  // Multiplying, then rounding, keeps 0.1 + 0.2 off the axis.
  return Array.from({ length: last - first + 1 }, (_, index) => Number(((first + index) * step).toPrecision(12)))
}

/**
 * The scale's ticks. Bars and areas are read by their size, so they start at zero. A line is read by its shape: it
 * starts at zero too unless every value is in the upper half, where that would flatten it.
 */
export function chartTicks(type: string, series: readonly ChartSeries[]): number[] {
  const values = series.flatMap((item) => item.values.filter((value) => value !== null))
  const min = Math.min(...values)
  const max = Math.max(...values)
  const awayFromZero = type === 'line' && (min > max / 2 || max < min / 2) && min !== max
  return awayFromZero ? niceTicks(min, max) : niceTicks(Math.min(0, min), Math.max(0, max))
}

/** `1,284`, `0.35`, `41s`, `512 KB`, `$20`. `short` is for an axis of thousands: `5K`, `12.5K`. */
export function formatValue(value: number, unit = '', short = false): string {
  const digits = Math.abs(value) >= 100 ? 1 : Math.abs(value) >= 1 ? 2 : 4
  const number = new Intl.NumberFormat(
    'en-US',
    short ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: digits },
  ).format(value)
  const suffix = unit.trim()
  if (/^[$€£¥]$/.test(suffix)) return value < 0 ? `-${suffix}${number.slice(1)}` : `${suffix}${number}`
  // One mark sits on the number (41s, 18%, 3x); a longer unit is a word of its own (512 KB, 84 ms).
  return `${number}${suffix.length > 1 ? ' ' : ''}${suffix}`
}
