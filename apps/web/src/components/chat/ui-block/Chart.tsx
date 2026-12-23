import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { chartTicks, formatValue, type ChartData } from '@/lib/ui-block/chart'
import { textWidth } from '@/lib/ui-block/text-width'

/** Px per em of the chart's small text, a little generous, to reserve room for it before it is drawn. */
const LABEL_EM = 13
const PLOT_HEIGHT = 168
/** Room over the tallest point for its value or half a tick label. */
const TOP = 10
const AXIS_HEIGHT = 24
const PALETTE = 5
const color = (index: number) => `var(--chart-${(index % PALETTE) + 1})`
const labelPx = (text: string) => textWidth(text) * LABEL_EM

type Props = { type: string; data: ChartData; unit: string; label: string }

/**
 * A bar, line, or area chart, drawn at the block's own width so its text stays the size of other small text. A bar
 * chart whose labels do not fit under their bars lies on its side instead, with every label and value written out.
 */
export function Chart(props: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [measured, setMeasured] = useState(0)
  // Before the first paint, so the chart never shows at a wrong width or changes sides.
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const read = () => setMeasured(Math.round(element.clientWidth))
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const width = measured || 320
  const { type, data } = props
  const negative = data.series.some((item) => item.values.some((value) => value !== null && value < 0))
  const widest = Math.max(...data.labels.map(labelPx))
  const sideways = type === 'bar' && !negative && data.labels.length <= 24 && widest + 8 > width / data.labels.length

  return (
    <div ref={box} className="min-w-0">
      {data.series.length > 1 ? (
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-(length:--ui-label) text-muted-foreground">
          {data.series.map((item, index) => (
            <span key={item.name} className="inline-flex items-center gap-1.5">
              <Swatch index={index} />
              {item.name}
            </span>
          ))}
        </div>
      ) : null}
      {sideways ? <SidewaysBars {...props} /> : <Plot {...props} width={width} />}
    </div>
  )
}

function Swatch({ index }: { index: number }) {
  return <span aria-hidden="true" className="size-2 shrink-0 rounded-[2px]" style={{ background: color(index) }} />
}

function SidewaysBars({ data, unit, label }: Props) {
  const max = Math.max(...data.series.flatMap((item) => item.values.map((value) => value ?? 0))) || 1
  return (
    <div
      role="list"
      aria-label={label}
      className="grid grid-cols-[fit-content(50%)_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 text-(length:--ui-text-sm)"
    >
      {data.labels.map((name, row) => (
        <div key={row} role="listitem" className="contents">
          <span className="min-w-0 wrap-break-word">
            {/* A long path breaks after a slash or a dash rather than inside a name. */}
            {name.split(/(?<=[/_-])/).map((part, index) => (
              <Fragment key={index}>
                {index > 0 ? <wbr /> : null}
                {part}
              </Fragment>
            ))}
          </span>
          <span aria-hidden="true" className="flex flex-col gap-0.5">
            {data.series.map((item, index) => (
              <span
                key={item.name}
                className="h-3 min-w-0.5 rounded-[3px]"
                style={{ width: `${((item.values[row] ?? 0) / max) * 100}%`, background: color(index) }}
              />
            ))}
          </span>
          <span className="flex flex-col text-right text-muted-foreground tabular-nums">
            {data.series.map((item) => (
              <span key={item.name} className="leading-tight">
                {data.series.length > 1 ? <span className="sr-only">{item.name} </span> : null}
                {valueText(item.values[row], unit)}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

const valueText = (value: number | null | undefined, unit: string) =>
  value === null || value === undefined ? '–' : formatValue(value, unit)

function Plot({ type, data, unit, label, width }: Props & { width: number }) {
  const [active, setActive] = useState<number | null>(null)
  const { labels, series } = data
  const count = labels.length
  const ticks = chartTicks(type, series)
  const [low, high] = [ticks[0]!, ticks.at(-1)!]

  // One series of bars with room for its numbers says them itself, and then needs no scale beside it.
  const values = series[0]!.values
  const written =
    type === 'bar' &&
    series.length === 1 &&
    low === 0 &&
    values.every((value) => labelPx(valueText(value, unit)) + 6 < width / count)
  const tickText = ticks.map((tick) => formatValue(tick, unit, Math.max(high, -low) >= 10_000))
  const left = written ? 0 : Math.ceil(Math.max(...tickText.map(labelPx))) + 8
  const top = written ? TOP + 12 : TOP
  const plotWidth = Math.max(width - left, 1)
  const height = top + PLOT_HEIGHT + AXIS_HEIGHT

  const band = plotWidth / count
  const centered = type === 'bar' || count === 1
  // Lines and areas run edge to edge, less room for the first dot and for half of the last label.
  const end = Math.min(Math.max(4, labelPx(labels.at(-1) ?? '') / 2), 32)
  const run = plotWidth - 4 - end
  const px = (index: number) => left + (centered ? band * (index + 0.5) : 4 + (run * index) / Math.max(count - 1, 1))
  const py = (value: number) => top + PLOT_HEIGHT * (1 - (value - low) / (high - low))
  const base = py(Math.max(low, 0))

  const nearest = (clientX: number, box: DOMRect) => {
    const at = clientX - box.left - left
    const index = centered ? Math.floor(at / band) : Math.round(((at - 4) / run) * (count - 1))
    return Math.min(count - 1, Math.max(0, index))
  }
  const onPointer = (event: PointerEvent<HTMLDivElement>) =>
    setActive(nearest(event.clientX, event.currentTarget.getBoundingClientRect()))
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = active ?? count - 1
    const to = { ArrowRight: from + 1, ArrowLeft: from - 1, Home: 0, End: count - 1 }[event.key]
    if (event.key === 'Escape') setActive(null)
    if (to === undefined) return
    event.preventDefault()
    setActive(Math.min(count - 1, Math.max(0, to)))
  }

  const at = active !== null && active < count ? active : null
  const read = (index: number) =>
    `${labels[index]}: ${series.map((item) => `${item.name} ${valueText(item.values[index], unit)}`).join(', ')}`

  return (
    // A slider over the points: arrow keys step through them and a screen reader says each one.
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={(at ?? count - 1) + 1}
      aria-valuetext={read(at ?? count - 1)}
      onKeyDown={onKeyDown}
      onPointerDown={onPointer}
      onPointerMove={onPointer}
      onPointerLeave={(event) => event.pointerType === 'mouse' && setActive(null)}
      onBlur={() => setActive(null)}
      className="relative touch-pan-y rounded-md outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <svg
        width={width}
        height={height}
        aria-hidden="true"
        className="block max-w-full overflow-visible fill-muted-foreground text-(length:--ui-label) tabular-nums"
      >
        {ticks.map((tick, index) =>
          written && tick !== 0 ? null : (
            <g key={tick}>
              <line
                x1={left}
                x2={width}
                y1={py(tick)}
                y2={py(tick)}
                stroke={tick === 0 ? 'var(--border-strong)' : 'var(--border-subtle)'}
              />
              {written ? null : (
                <text x={left - 8} y={py(tick)} dy="0.35em" textAnchor="end">
                  {tickText[index]}
                </text>
              )}
            </g>
          ),
        )}

        {at === null ? null : centered ? (
          <rect x={left + band * at} y={top} width={band} height={PLOT_HEIGHT} rx={4} fill="var(--surface-hover)" />
        ) : (
          <line x1={px(at)} x2={px(at)} y1={top} y2={top + PLOT_HEIGHT} stroke="var(--border-strong)" />
        )}

        {type === 'bar'
          ? series.map((item, index) => {
              const group = Math.min(band * 0.72, 56 * series.length)
              const bar = group / series.length
              const gap = bar > 6 ? 2 : 0
              return item.values.map((value, point) => {
                if (value === null) return null
                const y = Math.min(py(value), base)
                const size = Math.max(Math.abs(py(value) - base), value === 0 ? 0 : 1)
                const x = px(point) - group / 2 + bar * index + gap / 2
                return (
                  <rect
                    key={`${index}-${point}`}
                    data-point=""
                    x={x}
                    y={y}
                    width={Math.max(bar - gap, 0.5)}
                    height={size}
                    rx={Math.min(3, bar / 4, size / 2)}
                    fill={color(index)}
                  />
                )
              })
            })
          : series.map((item, index) => (
              <g key={item.name} stroke={color(index)} fill={color(index)}>
                {runs(item.values).map((stretch) => {
                  const line = stretch.map((point) => `${px(point)},${py(item.values[point]!)}`).join('L')
                  return (
                    <g key={stretch[0]}>
                      {type === 'area' ? (
                        <path
                          d={`M${px(stretch[0]!)},${base}L${line}L${px(stretch.at(-1)!)},${base}Z`}
                          stroke="none"
                          fillOpacity={0.12}
                        />
                      ) : null}
                      <path d={`M${line}`} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                    </g>
                  )
                })}
                {/* A dot per point while they are few; a lone point between gaps has no line to show it. */}
                {item.values.map((value, point) =>
                  value !== null && (count <= 12 || point === at || isLone(item.values, point)) ? (
                    <circle
                      key={point}
                      data-point=""
                      cx={px(point)}
                      cy={py(value)}
                      r={point === at ? 4 : 3}
                      stroke="var(--card)"
                      strokeWidth={1.5}
                    />
                  ) : null,
                )}
              </g>
            ))}

        {written
          ? values.map((value, point) => (
              <text key={point} x={px(point)} y={py(value ?? 0) - 6} textAnchor="middle" className="fill-foreground">
                {valueText(value, unit)}
              </text>
            ))
          : null}
        <AxisLabels
          labels={labels}
          px={px}
          spacing={count > 1 ? px(1) - px(0) : plotWidth}
          width={width}
          y={height - 4}
        />
      </svg>
      {at === null || written ? null : (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 z-1 max-w-[60%] rounded-lg bg-popover px-2.5 py-1.5 text-(length:--ui-label) whitespace-nowrap shadow-(--shadow-popover) ring-1 ring-hairline-popover"
          style={px(at) > width / 2 ? { right: width - px(at) + 10 } : { left: px(at) + 10 }}
        >
          <div className="truncate text-muted-foreground">{labels[at]}</div>
          {series.map((item, index) => (
            <div key={item.name} className="flex items-center gap-1.5">
              <Swatch index={index} />
              <span className="min-w-0 truncate">{item.name}</span>
              <span className="ml-auto pl-3 font-medium tabular-nums">{valueText(item.values[at], unit)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** As many labels as fit, evenly spaced from the first, kept inside the chart at both ends. */
function AxisLabels({
  labels,
  px,
  spacing,
  width,
  y,
}: {
  labels: string[]
  px: (index: number) => number
  spacing: number
  width: number
  y: number
}) {
  const most = width / 3 / LABEL_EM
  const shown = labels.map((text) => shorten(text, most))
  const every = Math.max(1, Math.ceil((Math.max(...shown.map(labelPx)) + 10) / spacing))
  return shown.map((text, index) => {
    if (index % every !== 0) return null
    const half = labelPx(text) / 2
    return (
      <text key={index} x={Math.min(width - half, Math.max(half, px(index)))} y={y} textAnchor="middle">
        {text}
      </text>
    )
  })
}

function shorten(text: string, most: number): string {
  if (textWidth(text) <= most) return text
  let kept = ''
  for (const char of text) {
    if (textWidth(kept + char) + 1 > most) break
    kept += char
  }
  return `${kept}…`
}

/** Stretches of points with no gap between them, as indexes: a missing value breaks the line. */
function runs(values: (number | null)[]): number[][] {
  const out: number[][] = []
  values.forEach((value, index) => {
    if (value === null) return
    const last = out.at(-1)
    if (last && last.at(-1) === index - 1) last.push(index)
    else out.push([index])
  })
  return out
}

const isLone = (values: (number | null)[], index: number) =>
  (values[index - 1] ?? null) === null && (values[index + 1] ?? null) === null
