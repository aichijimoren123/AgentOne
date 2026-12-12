import { useState, type ReactNode } from 'react'
import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { FoldVertical } from 'lucide-react'
import { BottomSheet } from '@/components/common/BottomSheet'
import { contextLevel, contextSummary, formatCost, formatTokenCount } from '@/lib/tokens'
import { POPOVER_RADIUS } from '@/lib/squircle'
import { cn } from '@/lib/utils'
import { Squircle } from '@/components/ui/squircle'
import type { ContextUsage } from '@/types'

type ContextMeterProps = {
  usage: ContextUsage
  /** The composer's model name, for the window's caption when the usage does not name one. */
  modelName?: string | null
  /** Why Compact cannot run now (the agent is working), or `null`. */
  compactDisabledReason: string | null
  onCompact: () => void
  /** The details opened: a chance to fetch fresh numbers. */
  onOpen?: () => void
  phone?: boolean
}

const RING = 14
const STROKE = 2
const RADIUS = (RING - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

const levelColor = {
  unknown: 'text-faint',
  ok: 'text-foreground/55',
  high: 'text-warning',
  full: 'text-destructive',
} as const

/** A ring that fills with the context, like a battery read sideways. Decorative: the button carries the words. */
function Ring({ percent }: { percent: number | null }) {
  const level = contextLevel(percent)
  const fill = percent === null ? 0 : Math.min(Math.max(percent, 0), 100) / 100
  return (
    <svg width={RING} height={RING} viewBox={`0 0 ${RING} ${RING}`} aria-hidden="true" className="shrink-0 -rotate-90">
      <circle cx={RING / 2} cy={RING / 2} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-ink/12" />
      <circle
        cx={RING / 2}
        cy={RING / 2}
        r={RADIUS}
        fill="none"
        strokeWidth={STROKE}
        strokeLinecap="round"
        stroke="currentColor"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - fill)}
        className={cn('transition-[stroke-dashoffset] duration-300 ease-(--ease-continuity)', levelColor[level])}
        opacity={fill > 0 ? 1 : 0}
      />
    </svg>
  )
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right text-foreground tabular-nums">{value}</dd>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground max-md:text-footnote">{title}</h3>
      <dl className="flex flex-col gap-0.5">{children}</dl>
    </section>
  )
}

/** The details: the fill as a bar, the last request's split, the chat's spend, and Compact. */
export function ContextDetails({
  usage,
  modelName,
  compactDisabledReason,
  onCompact,
}: Omit<ContextMeterProps, 'onOpen' | 'phone'>) {
  const level = contextLevel(usage.percent)
  const percent = usage.percent === null ? null : Math.min(Math.max(usage.percent, 0), 100)
  const window = formatTokenCount(usage.contextWindow)
  const last = usage.lastResponse
  const totals = usage.totals

  return (
    <div className="flex flex-col gap-3 text-[13px] max-md:text-subhead">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-medium text-foreground">Context window</span>
          <span className="text-foreground tabular-nums">{percent === null ? '—' : `${Math.round(percent)}%`}</span>
        </div>
        <div
          role="meter"
          aria-label="Context used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
          aria-valuetext={contextSummary(usage)}
          className="h-1.5 overflow-hidden rounded-full bg-ink/8"
        >
          <div
            className={cn(
              'h-full rounded-full transition-[width] duration-300 ease-(--ease-continuity)',
              level === 'full' ? 'bg-destructive' : level === 'high' ? 'bg-warning' : 'bg-foreground/55',
            )}
            style={{ width: `${percent ?? 0}%` }}
          />
        </div>
        <p className="text-muted-foreground tabular-nums">
          {usage.tokens === null
            ? `Size unknown until the next reply · ${window} window`
            : `${formatTokenCount(usage.tokens)} of ${window} tokens`}
          {modelName ? (
            <span className="block truncate">{modelName}</span>
          ) : usage.model ? (
            <span className="block truncate font-mono text-[12px]">{usage.model}</span>
          ) : null}
        </p>
      </div>

      {last ? (
        <Section title="Last request">
          <Row label="Input" value={formatTokenCount(last.input)} />
          {last.cacheRead > 0 ? <Row label="Cache read" value={formatTokenCount(last.cacheRead)} /> : null}
          {last.cacheWrite > 0 ? <Row label="Cache write" value={formatTokenCount(last.cacheWrite)} /> : null}
          <Row label="Output" value={formatTokenCount(last.output)} />
        </Section>
      ) : null}

      {totals ? (
        <Section title="This chat">
          <Row
            label="Tokens"
            value={formatTokenCount(totals.input + totals.output + totals.cacheRead + totals.cacheWrite)}
          />
          {totals.cost > 0 ? <Row label="Cost" value={formatCost(totals.cost)} /> : null}
          {usage.compactions ? <Row label="Compactions" value={usage.compactions} /> : null}
        </Section>
      ) : null}

      <div className="flex flex-col gap-1 border-t border-border-subtle pt-3">
        <button
          type="button"
          disabled={compactDisabledReason !== null}
          onClick={onCompact}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-secondary px-2.5 text-sm text-foreground transition-colors hover:bg-surface-active active:bg-foreground/12 active:duration-0 disabled:pointer-events-none disabled:opacity-50 max-md:h-11 max-md:text-body"
        >
          <FoldVertical className="size-4 text-foreground/70" aria-hidden="true" />
          Compact now
        </button>
        <p className="text-xs text-muted-foreground max-md:text-footnote">
          {compactDisabledReason ?? 'Summarizes earlier turns to free up room.'}
        </p>
      </div>
    </div>
  )
}

/**
 * How full this chat's context is, beside the model it belongs to: a ring that opens the details. On a desktop
 * the details are a popover that opens on hover or click; on a phone they are a sheet.
 */
export function ContextMeter({ usage, modelName, compactDisabledReason, onCompact, onOpen, phone }: ContextMeterProps) {
  const [open, setOpen] = useState(false)
  const label = contextSummary(usage)
  const level = contextLevel(usage.percent)
  const percentText = usage.percent === null ? null : `${Math.round(Math.min(usage.percent, 100))}%`

  function change(next: boolean) {
    setOpen(next)
    if (next) onOpen?.()
  }

  function compact() {
    setOpen(false)
    onCompact()
  }

  const face = (
    <>
      <Ring percent={usage.percent} />
      {/* The number stays out of the way until the context is filling up. */}
      {percentText && level !== 'ok' ? <span className="tabular-nums">{percentText}</span> : null}
    </>
  )
  const trigger = cn(
    'relative inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-(--radius-control) px-1.5 text-subhead text-foreground/75 transition-colors md:h-6 md:min-w-6 md:text-[13px]',
    'hover:bg-surface-hover hover:text-foreground aria-expanded:bg-surface-hover aria-expanded:text-foreground',
    'active:bg-foreground/12 active:duration-0 after:absolute after:-inset-1.5 md:after:hidden',
    level === 'high' && 'text-warning-strong',
    level === 'full' && 'text-destructive',
  )
  const details = (
    <ContextDetails
      usage={usage}
      modelName={modelName}
      compactDisabledReason={compactDisabledReason}
      onCompact={compact}
    />
  )

  if (phone) {
    return (
      <>
        <button
          type="button"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-slot="context-meter"
          className={trigger}
          onClick={() => change(true)}
        >
          {face}
        </button>
        <BottomSheet open={open} onOpenChange={change} title="Context">
          <div className="px-1 pt-1 pb-3">{details}</div>
        </BottomSheet>
      </>
    )
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={change}>
      <PopoverPrimitive.Trigger
        openOnHover
        delay={250}
        render={<button type="button" aria-label={label} data-slot="context-meter" className={trigger} />}
      >
        {face}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner side="top" align="end" sideOffset={8} className="isolate z-50 outline-none">
          <PopoverPrimitive.Popup
            aria-label="Context"
            className="relative w-64 origin-(--transform-origin) text-popover-foreground duration-150 ease-(--ease-continuity) outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          >
            <Squircle
              radius={POPOVER_RADIUS}
              edge={{ token: '--border', outside: true }}
              shadow="--shadow-popover"
              className="bg-popover p-3"
            >
              {details}
            </Squircle>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
