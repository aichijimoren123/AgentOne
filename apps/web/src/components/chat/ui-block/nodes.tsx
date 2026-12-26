import { memo, useContext, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import { Circle, CircleAlert, CircleCheck, CircleDot, CircleMinus, CircleX, Info, TriangleAlert } from 'lucide-react'
import { formatValue, readChart, type ChartRow } from '@/lib/ui-block/chart'
import { parseInline, type InlineNode } from '@/lib/ui-block/inline'
import type { UiResolved } from '@/lib/ui-block/registry'
import { textWidth } from '@/lib/ui-block/text-width'
import { cn } from '@/lib/utils'
import { workspaceFile } from '@/lib/ui-block/file-path'
import { FileIcon } from '@/lib/file-icons'
import { Chart } from './Chart'
import { Choice } from './Choice'
import { ReplyFilesContext } from './reply-context'
import { UiStreamingContext } from './streaming-context'
import { Tabs } from './Tabs'

type UiComponent = Extract<UiResolved, { kind: 'component' }>

/**
 * What every component puts on its root element: its name and the entrance. Its min-width and a divider's height
 * belong to `.ui-block` in index.css, which changes them inside a Row; a utility here would win over that.
 */
type RootProps = { 'data-ui': string; 'data-ui-enter'?: true }

type ViewProps = {
  node: UiComponent
  root: RootProps
  /** At the top of the block, outside any frame: a Card there is the frame. */
  outer: boolean
}

/** A block's content. It sits in one card, unless it starts with cards of its own. */
export function UiNodes({ nodes }: { nodes: UiResolved[] }) {
  const first = nodes[0]
  // The first node never changes while the rest streams in, so neither does this choice.
  const ownFrame = first?.kind === 'component' && first.name === 'Card'
  return (
    <div className={cn('flex flex-col gap-3', !ownFrame && FRAME)}>
      <Children nodes={nodes} outer={ownFrame} />
    </div>
  )
}

/** The other cards' continuous corners (smooth-corners.css); the 17px is their 16px and the edge's 1px. */
const FRAME = 'smooth-surface rounded-(--radius-card) p-[17px] shadow-(--shadow-card)'

/** Text and the file links that follow it are one paragraph: `Fixed in <FileLink … />, see the test.` */
function Children({ nodes, outer = false }: { nodes: readonly UiResolved[]; outer?: boolean }) {
  const out: ReactNode[] = []
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!
    if (node.kind !== 'text') {
      out.push(<NodeView key={node.key} node={node} outer={outer} />)
      continue
    }
    const run: UiResolved[] = [node]
    while (nodes[index + 1] && isInline(nodes[index + 1]!)) run.push(nodes[++index]!)
    out.push(<Paragraph key={node.key} nodes={run} />)
  }
  return out
}

const isInline = (node: UiResolved) => node.kind === 'text' || (node.kind === 'component' && node.name === 'FileLink')

function Paragraph({ nodes }: { nodes: UiResolved[] }) {
  const streaming = useContext(UiStreamingContext)
  const [enter] = useState(streaming)
  return (
    <div data-ui="Text" data-ui-enter={enter || undefined}>
      <InlineNodes nodes={nodes} open={streaming} />
    </div>
  )
}

/** Memoized on the node: `reuseNodes` hands finished ones over unchanged while the block grows. */
const NodeView = memo(function NodeView({ node, outer }: { node: UiResolved; outer: boolean }) {
  const streaming = useContext(UiStreamingContext)
  // Decided once, as it appears, so the end of the stream does not cut the fade short.
  const [enter] = useState(streaming)
  const root = (name: string): RootProps => ({ 'data-ui': name, ...(enter ? { 'data-ui-enter': true } : {}) })

  // Text goes through `Paragraph`.
  if (node.kind === 'text') return null
  const View = node.kind === 'component' ? VIEWS[node.name] : undefined
  if (node.kind === 'component' && View) return <View node={node} root={root(node.name)} outer={outer} />
  return (
    <div {...root('Unknown')} className="flex flex-col gap-2">
      <span className="text-(length:--ui-label) text-muted-foreground">
        Unsupported: <code>{`<${node.name}>`}</code>
      </span>
      <Children nodes={node.children} />
    </div>
  )
})

// ── text ──────────────────────────────────────────────────────

function Inline({ text, open = false }: { text: string; open?: boolean }) {
  const nodes = useMemo(() => parseInline(text, open), [text, open])
  return renderInline(nodes)
}

function renderInline(nodes: InlineNode[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return node.value
      case 'code':
        return <code key={index}>{node.value}</code>
      case 'link':
        return (
          <a key={index} href={node.href} target="_blank" rel="noreferrer">
            {renderInline(node.children)}
          </a>
        )
      default: {
        const Tag = node.type
        return <Tag key={index}>{renderInline(node.children)}</Tag>
      }
    }
  })
}

/** Text with file links in it. */
function InlineNodes({ nodes, open }: { nodes: readonly UiResolved[]; open: boolean }) {
  return nodes.map((child, index) =>
    child.kind === 'text' ? (
      <Inline key={child.key} text={child.value} open={open && index === nodes.length - 1} />
    ) : (
      <NodeView key={child.key} node={child} outer={false} />
    ),
  )
}

function InlineChildren({ node }: { node: UiComponent }) {
  return <InlineNodes nodes={node.children} open={!node.closed} />
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

// ── layout ────────────────────────────────────────────────────

const GAP: Record<string, string> = { sm: 'gap-2', md: 'gap-3', lg: 'gap-5' }

function Card({ node, root, outer }: ViewProps) {
  const title = str(node.props.title)
  const subtitle = str(node.props.subtitle)
  return (
    <section
      {...root}
      className={cn('flex flex-col gap-3', outer ? FRAME : 'rounded-(--radius-block) bg-surface-subtle p-3')}
    >
      {title || subtitle ? (
        <header className="min-w-0">
          {title ? (
            <div role="heading" aria-level={3} className="font-semibold font-stretch-normal">
              <Inline text={title} />
            </div>
          ) : null}
          {subtitle ? (
            <div className="text-(length:--ui-text-sm) text-muted-foreground">
              <Inline text={subtitle} />
            </div>
          ) : null}
        </header>
      ) : null}
      <Children nodes={node.children} />
    </section>
  )
}

function Stack({ node, root }: ViewProps) {
  return (
    <div {...root} className={cn('flex flex-col', GAP[str(node.props.gap)])}>
      <Children nodes={node.children} />
    </div>
  )
}

function Row({ node, root }: ViewProps) {
  return (
    <div {...root} className={cn('ui-row flex', GAP[str(node.props.gap)], node.props.wrap !== false && 'flex-wrap')}>
      <Children nodes={node.children} />
    </div>
  )
}

/** By the block's own width, not the window's: a side panel can leave a desktop column as narrow as a phone. */
const COLUMNS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-2 @lg:grid-cols-3',
  4: 'grid-cols-2 @lg:grid-cols-4',
}

function Grid({ node, root }: ViewProps) {
  const columns = COLUMNS[Math.round(Number(node.props.cols))] ?? COLUMNS[2]
  return (
    <div {...root} className={cn('grid', columns, GAP[str(node.props.gap)])}>
      <Children nodes={node.children} />
    </div>
  )
}

function Divider({ root }: ViewProps) {
  return <div {...root} role="separator" className="bg-border-subtle" />
}

// ── content ───────────────────────────────────────────────────

const HEADING: Record<number, string> = {
  1: 'text-[calc(var(--ui-text)+2px)]',
  2: '',
  3: 'text-(length:--ui-text-sm) text-muted-foreground',
}

function Heading({ node, root }: ViewProps) {
  const level = Math.round(Number(node.props.level))
  return (
    <div
      {...root}
      role="heading"
      aria-level={level + 2}
      className={cn('font-semibold font-stretch-normal', HEADING[level])}
    >
      <InlineChildren node={node} />
    </div>
  )
}

function Text({ node, root }: ViewProps) {
  return (
    <div
      {...root}
      className={cn(
        node.props.tone === 'muted' && 'text-muted-foreground',
        node.props.size === 'sm' && 'text-(length:--ui-text-sm)',
      )}
    >
      <InlineChildren node={node} />
    </div>
  )
}

const DELTA: Record<string, string> = {
  good: 'text-success',
  bad: 'text-destructive',
  neutral: 'text-muted-foreground',
}

function Stat({ node, root }: ViewProps) {
  const delta = str(node.props.delta)
  return (
    <div {...root}>
      <div className="text-(length:--ui-label) text-muted-foreground">{str(node.props.label)}</div>
      <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <span className="text-(length:--ui-number) leading-[1.3] font-semibold font-stretch-normal">
          {str(node.props.value) || '–'}
        </span>
        {delta ? <span className={cn('text-(length:--ui-text-sm)', DELTA[str(node.props.tone)])}>{delta}</span> : null}
      </div>
    </div>
  )
}

/** The word stays in ink on every tone: colored text on its own wash is too faint to read at this size. */
const BADGE: Record<string, { fill: string; dot: string | null }> = {
  neutral: { fill: 'bg-secondary', dot: null },
  good: { fill: 'bg-success-subtle', dot: 'bg-success' },
  warn: { fill: 'bg-warning-subtle', dot: 'bg-warning' },
  bad: { fill: 'bg-destructive-subtle', dot: 'bg-destructive' },
  info: { fill: 'bg-accent-blue-subtle', dot: 'bg-accent-blue' },
}

function Badge({ node, root }: ViewProps) {
  const tone = BADGE[str(node.props.tone)] ?? BADGE.neutral
  return (
    <span
      {...root}
      className={cn(
        'inline-flex w-fit max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-(length:--ui-label) font-medium',
        tone.fill,
      )}
    >
      {tone.dot ? <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', tone.dot)} /> : null}
      <span className="min-w-0">
        <InlineChildren node={node} />
      </span>
    </span>
  )
}

const CALLOUT: Record<string, { fill: string; color: string; Icon: typeof Info; label: string }> = {
  info: { fill: 'bg-accent-blue-subtle', color: 'text-accent-blue', Icon: Info, label: 'Note' },
  good: { fill: 'bg-success-subtle', color: 'text-success', Icon: CircleCheck, label: 'Good' },
  warn: { fill: 'bg-warning-subtle', color: 'text-warning', Icon: TriangleAlert, label: 'Warning' },
  bad: { fill: 'bg-destructive-subtle', color: 'text-destructive', Icon: CircleAlert, label: 'Problem' },
}

function Callout({ node, root }: ViewProps) {
  const tone = CALLOUT[str(node.props.tone)] ?? CALLOUT.info
  const title = str(node.props.title)
  return (
    <div {...root} role="note" className={cn('flex gap-2.5 rounded-(--radius-block) p-3', tone.fill)}>
      {/* As tall as the first line, so the mark centers on it at any text size. */}
      <span className="flex h-[1.5em] shrink-0 items-center">
        <tone.Icon role="img" aria-label={tone.label} className={cn('size-4', tone.color)} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {title ? (
          <div className="font-semibold">
            <Inline text={title} />
          </div>
        ) : null}
        <Children nodes={node.children} />
      </div>
    </div>
  )
}

/** `401`, `1,284`, `-18%`, `$20`, `11s`, `4.2 MB`; and an empty or dashed cell says nothing either way. */
const NUMERIC = /^[+\-−~≈<>]?\s?[$€£¥]?\d[\d,.]*\s?(%|×|x|[a-zµ]{1,3}|[KMGT]i?B?)?$/i
const BLANK = /^[-–—]?$/

function Table({ node, root }: ViewProps) {
  const columns = Array.isArray(node.props.columns) ? (node.props.columns as string[]) : []
  const rows = Array.isArray(node.props.rows) ? (node.props.rows as string[][]) : []
  const align = Array.isArray(node.props.align) ? (node.props.align as string[]) : []
  const width = Math.max(columns.length, ...rows.map((row) => row.length))
  // Numbers line up on the right unless the reply says otherwise.
  const sides = Array.from({ length: width }, (_, index) => {
    if (align[index]) return align[index]
    const cells = rows.map((row) => row[index]?.trim() ?? '').filter((cell) => !BLANK.test(cell))
    return cells.length > 0 && cells.every((cell) => NUMERIC.test(cell)) ? 'right' : 'left'
  })
  const side = (index: number) => SIDES[sides[index]]
  // A column of words scrolls sideways before it is squeezed to a word a line; one of numbers never wraps.
  const least = sides.map((_, index) => {
    const longest = Math.max(...[columns, ...rows].map((row) => textWidth(row[index] ?? '')))
    return { minWidth: `calc(${Math.min(longest, 8).toFixed(1)}em + 1.5rem)` }
  })
  // `.markdown table` draws a grid with its own frame; in a card, hairlines between rows are enough.
  const cell = 'border-r-0 border-border-subtle px-3 py-2 first:pl-0 last:pr-0 wrap-break-word'
  return (
    <div {...root} className="scroll-fade-x scrollbar-thin overflow-x-auto">
      <table className="w-full text-(length:--ui-text-sm)">
        {columns.length > 0 ? (
          <thead>
            <tr>
              {sides.map((_, index) => (
                <th
                  key={index}
                  scope="col"
                  style={least[index]}
                  className={cn(cell, 'bg-transparent pt-0 whitespace-nowrap text-muted-foreground', side(index))}
                >
                  <Inline text={columns[index] ?? ''} />
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {sides.map((_, index) => (
                <td key={index} className={cn(cell, 'in-[tr:last-child]:pb-0 tabular-nums', side(index))}>
                  <Inline text={row[index] ?? ''} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const SIDES: Record<string, string> = { left: 'text-left', right: 'text-right', center: 'text-center' }

// ── data ──────────────────────────────────────────────────────

function ChartView({ node, root }: ViewProps) {
  const data = useMemo(() => {
    const rows = Array.isArray(node.props.data) ? (node.props.data as ChartRow[]) : []
    return readChart(rows, str(node.props.x))
  }, [node.props])
  const title = str(node.props.title)
  return (
    <figure {...root} className="flex flex-col gap-2 not-first:pt-1 in-[.ui-row]:pt-0">
      {title ? (
        <figcaption className="font-semibold font-stretch-normal">
          <Inline text={title} />
        </figcaption>
      ) : null}
      {data.series.length > 0 ? (
        <Chart type={str(node.props.type)} data={data} unit={str(node.props.unit)} label={title || 'Chart'} />
      ) : (
        <span className="text-(length:--ui-label) text-muted-foreground">No numbers to chart</span>
      )}
    </figure>
  )
}

function Progress({ node, root }: ViewProps) {
  const value = typeof node.props.value === 'number' ? node.props.value : 0
  const max = Number(node.props.max)
  const label = str(node.props.label)
  const percent = max > 0 ? Math.min(100, (value / max) * 100) : 0
  const written = max === 100 ? formatValue(value, '%') : `${formatValue(value)} / ${formatValue(max)}`
  return (
    <div {...root} className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-(length:--ui-text-sm)">
        <span className="min-w-0">
          <Inline text={label} />
        </span>
        <span className="shrink-0 text-muted-foreground tabular-nums">{written}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label || 'Progress'}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(value, max)}
        aria-valuetext={written}
        className="h-1.5 overflow-hidden rounded-full bg-control-fill"
      >
        <div className="h-full rounded-full bg-accent-blue" style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}

const STEP: Record<string, { Icon: typeof Info; color: string; label: string; title?: string }> = {
  done: { Icon: CircleCheck, color: 'text-success', label: 'Done' },
  active: { Icon: CircleDot, color: 'text-accent-blue', label: 'In progress', title: 'font-medium' },
  todo: { Icon: Circle, color: 'text-muted-foreground', label: 'To do', title: 'text-muted-foreground' },
  failed: { Icon: CircleX, color: 'text-destructive', label: 'Failed' },
  skipped: { Icon: CircleMinus, color: 'text-muted-foreground', label: 'Skipped', title: 'text-muted-foreground' },
}

function Steps({ node, root }: ViewProps) {
  const items = Array.isArray(node.props.items) ? (node.props.items as Record<string, unknown>[]) : []
  return (
    <ol {...root} className="m-0 list-none p-0">
      {items.map((item, index) => {
        const step = STEP[str(item.status)] ?? STEP.todo
        const last = index === items.length - 1
        return (
          <li key={index} className="mt-0! flex gap-2.5">
            <span className="flex shrink-0 flex-col items-center">
              <span className="flex h-[1.5em] items-center">
                <step.Icon role="img" aria-label={step.label} className={cn('size-4', step.color)} />
              </span>
              {last ? null : <span aria-hidden="true" className="w-px flex-1 bg-border" />}
            </span>
            <div className={cn('min-w-0', !last && 'pb-2.5')}>
              <div className={step.title}>
                <Inline text={str(item.title)} />
              </div>
              {str(item.note) ? (
                <div className="text-(length:--ui-text-sm) text-muted-foreground">
                  <Inline text={str(item.note)} />
                </div>
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

// ── views and options ─────────────────────────────────────────

function TabsView({ node, root }: ViewProps) {
  const items = node.children.flatMap((child) =>
    child.kind === 'component'
      ? [
          {
            key: child.key,
            label: <Inline text={str(child.props.label) || '–'} />,
            panel: <Children nodes={child.children} />,
          },
        ]
      : [],
  )
  return (
    <div {...root} className="flex flex-col gap-3">
      <Tabs items={items} />
    </div>
  )
}

/** Only reached outside Tabs, where its label becomes a heading over what it holds. */
function Tab({ node, root }: ViewProps) {
  return (
    <div {...root} className="flex flex-col gap-3">
      <div className="font-semibold">
        <Inline text={str(node.props.label)} />
      </div>
      <Children nodes={node.children} />
    </div>
  )
}

function Compare({ node, root }: ViewProps) {
  return (
    <div {...root} className="ui-row flex flex-wrap gap-3">
      <Children nodes={node.children} />
    </div>
  )
}

/** The suggested one has a mark rather than a word, so it reads the same in a reply in any language. */
function Option({ node, root }: ViewProps) {
  const recommended = node.props.recommended === true
  return (
    <section
      {...root}
      className={cn(
        'flex flex-col gap-3 rounded-(--radius-block) bg-surface-subtle p-3',
        recommended && 'ring-1 ring-success/50 ring-inset',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div role="heading" aria-level={3} className="min-w-0 font-semibold font-stretch-normal">
          <Inline text={str(node.props.title)} />
        </div>
        {recommended ? (
          <span className="flex h-[1.5em] shrink-0 items-center" title="Recommended">
            <CircleCheck role="img" aria-label="Recommended" className="size-4 text-success" />
          </span>
        ) : null}
      </div>
      <Children nodes={node.children} />
    </section>
  )
}

// ── actions ───────────────────────────────────────────────────

function ChoiceView({ node, root }: ViewProps) {
  const options = Array.isArray(node.props.options) ? (node.props.options as string[]) : []
  const prompt = str(node.props.prompt)
  return (
    <div {...root} className="flex flex-col gap-2">
      {prompt ? (
        <div className="font-medium">
          <Inline text={prompt} />
        </div>
      ) : null}
      <Choice options={options} prompt={prompt} />
    </div>
  )
}

/** A file in the chat's folder. One outside it, or shown outside a chat, is its name and nothing to press. */
function FileLink({ node, root }: ViewProps) {
  const files = useContext(ReplyFilesContext)
  const given = str(node.props.path)
  const line = typeof node.props.line === 'number' ? Math.round(node.props.line) : undefined
  const path = files ? workspaceFile(given, files.workspace) : null
  const name = given.split('/').filter(Boolean).at(-1) ?? given
  const label = (
    <>
      <span className="mr-1 inline-flex align-middle whitespace-nowrap">
        <FileIcon name={name} />
      </span>
      <span className="wrap-anywhere">
        {node.children.length > 0 ? <InlineChildren node={node} /> : `${name}${line ? `:${line}` : ''}`}
      </span>
    </>
  )
  // Inline boxes, so its words sit on the line of text around it whatever the icon is.
  const chip =
    'relative inline-block w-fit max-w-full rounded-md bg-muted px-1.5 align-baseline text-(length:--ui-text-sm) leading-[1.45]'
  const title = `${given}${line ? `:${line}` : ''}`
  if (!files || !path) {
    return (
      <span {...root} title={title} className={chip}>
        {label}
      </span>
    )
  }
  return (
    <button
      {...root}
      type="button"
      title={`Open ${title}`}
      onClick={() => files.open(path, line)}
      className={cn(
        chip,
        'text-left text-accent-blue transition-colors outline-none hoverable:hover:bg-surface-active focus-visible:ring-2 focus-visible:ring-ring/50 active:bg-foreground/12 active:duration-0 touch:after:absolute touch:after:-inset-x-1 touch:after:-inset-y-2.5',
      )}
    >
      {label}
    </button>
  )
}

/** One view per component in the catalog; a name without one shows as unsupported. */
const VIEWS: Record<string, ComponentType<ViewProps> | undefined> = {
  Card,
  Stack,
  Row,
  Grid,
  Divider,
  Heading,
  Text,
  Stat,
  Badge,
  Callout,
  Table,
  Chart: ChartView,
  Progress,
  Steps,
  Tabs: TabsView,
  Tab,
  Compare,
  Option,
  Choice: ChoiceView,
  FileLink,
}
