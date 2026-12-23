import { memo, useContext, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import { parseInline, type InlineNode } from '@/lib/ui-block/inline'
import type { UiResolved } from '@/lib/ui-block/registry'
import { cn } from '@/lib/utils'
import { UiStreamingContext } from './streaming-context'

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

const FRAME = 'rounded-(--radius-card) border border-border bg-card p-4 shadow-(--shadow-card)'

function Children({ nodes, outer = false }: { nodes: readonly UiResolved[]; outer?: boolean }) {
  return nodes.map((node) => <NodeView key={node.key} node={node} outer={outer} />)
}

/** Memoized on the node: `reuseNodes` hands finished ones over unchanged while the block grows. */
const NodeView = memo(function NodeView({ node, outer }: { node: UiResolved; outer: boolean }) {
  const streaming = useContext(UiStreamingContext)
  // Decided once, as it appears, so the end of the stream does not cut the fade short.
  const [enter] = useState(streaming)
  const root = (name: string): RootProps => ({ 'data-ui': name, ...(enter ? { 'data-ui-enter': true } : {}) })

  if (node.kind === 'text') {
    return (
      <div {...root('Text')}>
        <Inline text={node.value} open={streaming} />
      </div>
    )
  }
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

/** The text of a component that holds only text. */
function InlineChildren({ node }: { node: UiComponent }) {
  const text = node.children.map((child) => (child.kind === 'text' ? child.value : '')).join('')
  return <Inline text={text} open={!node.closed} />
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
  1: 'text-[1.15em]',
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

/** Roughly how wide a line of text is, in em: Chinese, Japanese and Korean characters are a full one. */
function textWidth(text: string): number {
  let width = 0
  for (const char of text) width += /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(char) ? 1 : 0.55
  return width
}

const SIDES: Record<string, string> = { left: 'text-left', right: 'text-right', center: 'text-center' }

/** The catalog's components that can be drawn so far; the rest show as unsupported (docs/plan §11). */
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
}
