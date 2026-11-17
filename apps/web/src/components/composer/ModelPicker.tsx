import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { Check, ChevronDown, Search } from 'lucide-react'
import { BottomSheet } from '@/components/common/BottomSheet'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import type { ModelOption } from '@/types'

type ModelPickerProps = {
  models: ModelOption[]
  value: string | null
  onChange: (model: string) => void
  /** Bump to open the picker from elsewhere (the `/model` command). */
  openRequest?: number
}

const triggerClass =
  'h-6 max-w-64 gap-1 rounded-full bg-secondary/80 px-2.5 text-[12px] font-normal text-foreground/80 hover:bg-surface-active hover:text-foreground aria-expanded:bg-surface-active aria-expanded:text-foreground'

type ModelDisplay = {
  /** Base model title, rendered dark (e.g. "Claude Opus 4.7", "Grok 4.7", "GPT-5.6 Sol"). */
  base: string
  /** Optional variant/effort/context suffix, rendered muted inline (e.g. "300k", "latest", "High"). */
  descriptor: string | null
  /** Human-readable group header (e.g. "Auto", "Cursor Models", "Proxy Models", "Anthropic"). */
  group: string
  /** Source qualifier from the raw name, when present (e.g. "routing group", "Cursor"). */
  sourceLabel: string | null
}

const KNOWN_SUBGROUP_LABELS: Record<string, string> = {
  auto: 'Auto',
  cursor: 'Cursor Models',
  codex: 'Codex Models',
  proxy: 'Proxy Models',
  workbuddy: 'WorkBuddy Models',
}

function titleCase(slug: string) {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(' ')
}

/**
 * Parses a gateway or provider model into clean display parts:
 * - Groups multi-namespace providers (`magpie/auto/...`, `magpie/cursor/...`) into clean sections
 *   ("Auto", "Cursor Models", "Codex Models", "Proxy Models") so redundant `· Cursor` / `· routing group`
 *   noise disappears from every single row.
 * - Splits `@ 300k`, `(latest)`, or effort suffixes into a subtle secondary inline descriptor,
 *   matching the reference IDE model selector.
 */
function parseModelDisplay(model: ModelOption, multipleProviders: boolean): ModelDisplay {
  const dotIndex = model.name.indexOf(' · ')
  let title = dotIndex > 0 ? model.name.slice(0, dotIndex).trim() : model.name.trim()
  const sourceLabel = dotIndex > 0 ? model.name.slice(dotIndex + 3).trim() || null : null

  // Determine section group from `provider/namespace/model` when present.
  const idParts = model.id.split('/')
  let group = titleCase(model.provider)
  if (idParts.length >= 3) {
    const sub = idParts[1]?.toLowerCase() ?? ''
    const subTitle = KNOWN_SUBGROUP_LABELS[sub] ?? `${titleCase(sub)} Models`
    group = multipleProviders ? `${titleCase(model.provider)} · ${subTitle}` : subTitle
  }

  // Extract `@ 300k` / `@ 1m` or trailing `(latest)` / `(fast)` into a quiet inline descriptor.
  const descriptors: string[] = []
  const atMatch = title.match(/^(.*?)\s*@\s*(\S+)$/)
  if (atMatch) {
    title = atMatch[1].trim()
    descriptors.push(atMatch[2].toUpperCase())
  }
  const parenMatch = title.match(/^(.*?)\s*\(([^)]+)\)$/)
  if (parenMatch) {
    title = parenMatch[1].trim()
    descriptors.unshift(parenMatch[2].trim())
  }

  return {
    base: title || model.name,
    descriptor: descriptors.length > 0 ? descriptors.join(' · ') : null,
    group,
    sourceLabel,
  }
}

function formatTokens(count: number | undefined): string | null {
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

function filterModels(models: ModelOption[], query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return models
  const terms = needle.split(/\s+/)
  return models.filter((model) => {
    const haystack = `${model.name} ${model.id} ${model.provider}`.toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
}

type GroupBucket = {
  label: string
  items: ModelOption[]
}

function groupModels(models: ModelOption[], multipleProviders: boolean): GroupBucket[] {
  const map = new Map<string, ModelOption[]>()
  for (const model of models) {
    const { group } = parseModelDisplay(model, multipleProviders)
    const bucket = map.get(group)
    if (bucket) bucket.push(model)
    else map.set(group, [model])
  }
  return [...map.entries()].map(([label, items]) => ({ label, items }))
}

/**
 * Models come from pi on the server: whatever its credentials can reach.
 * Desktop uses a clean searchable list with a side detail card on hover/keyboard focus;
 * phones use a bottom sheet with search.
 */
export function ModelPicker({ models, value, onChange, openRequest = 0 }: ModelPickerProps) {
  const isPhone = useMediaQuery('(max-width: 767px)')
  const current = models.find((model) => model.id === value)
  if (!current) return null

  if (isPhone) return <ModelSheet models={models} current={current} onChange={onChange} openRequest={openRequest} />
  return <ModelPopover models={models} current={current} onChange={onChange} openRequest={openRequest} />
}

function ModelPopover({
  models,
  current,
  onChange,
  openRequest,
}: {
  models: ModelOption[]
  current: ModelOption
  onChange: (model: string) => void
  openRequest: number
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [pointerDetail, setPointerDetail] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const multipleProviders = useMemo(() => new Set(models.map((m) => m.provider)).size > 1, [models])
  const visible = useMemo(() => filterModels(models, query), [models, query])
  const groups = useMemo(() => groupModels(visible, multipleProviders), [visible, multipleProviders])
  const flatVisible = useMemo(() => groups.flatMap((group) => group.items), [groups])

  const currentDisplay = parseModelDisplay(current, multipleProviders)
  const clampedIndex = flatVisible.length === 0 ? -1 : Math.min(activeIndex, flatVisible.length - 1)
  const activeModel = clampedIndex >= 0 ? flatVisible[clampedIndex] : null

  useEffect(() => {
    if (!open || clampedIndex < 0) return
    const item = listRef.current?.querySelector<HTMLElement>(`[data-index="${clampedIndex}"]`)
    item?.scrollIntoView({ block: 'nearest' })
  }, [open, clampedIndex])

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (next) {
      const initialGroups = groupModels(models, multipleProviders).flatMap((g) => g.items)
      const selectedIdx = initialGroups.findIndex((model) => model.id === current.id)
      setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0)
      setPointerDetail(false)
      requestAnimationFrame(() => inputRef.current?.focus())
    } else {
      setQuery('')
      setPointerDetail(false)
    }
  }

  function choose(id: string) {
    onChange(id)
    setOpen(false)
    setQuery('')
  }

  const handledRequest = useRef(openRequest)
  useEffect(() => {
    if (openRequest === handledRequest.current) return
    handledRequest.current = openRequest
    handleOpenChange(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new request should open it
  }, [openRequest])

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setPointerDetail(true)
      if (flatVisible.length > 0) setActiveIndex((i) => (i + 1) % flatVisible.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setPointerDetail(true)
      if (flatVisible.length > 0) setActiveIndex((i) => (i - 1 + flatVisible.length) % flatVisible.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const target = flatVisible[clampedIndex]
      if (target) choose(target.id)
    }
  }

  const indexById = useMemo(() => {
    const map = new Map<string, number>()
    flatVisible.forEach((model, idx) => map.set(model.id, idx))
    return map
  }, [flatVisible])

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Model: ${current.name}`}
            className={triggerClass}
          />
        }
      >
        <span className="flex min-w-0 items-baseline gap-1">
          <span className="truncate">{currentDisplay.base}</span>
          {currentDisplay.descriptor ? (
            <span className="shrink-0 text-[11.5px] text-muted-foreground">{currentDisplay.descriptor}</span>
          ) : null}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner side="top" align="end" sideOffset={8} className="isolate z-50 outline-none">
          <PopoverPrimitive.Popup
            aria-label="Choose a model"
            className="relative flex w-[280px] max-w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col rounded-(--radius-popover) bg-popover text-popover-foreground shadow-[0_10px_30px_-6px_rgb(0_0_0/0.12),0_2px_8px_-2px_rgb(0_0_0/0.05)] ring-1 ring-border duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          >
            {/* Flush, borderless search header matching the reference IDE menu */}
            {models.length > 5 ? (
              <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2">
                <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <input
                  ref={inputRef}
                  type="search"
                  value={query}
                  placeholder="Search models"
                  aria-label="Search models"
                  className="w-full min-w-0 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
                  onChange={(event) => {
                    setQuery(event.target.value)
                    setActiveIndex(0)
                    setPointerDetail(true)
                  }}
                  onKeyDown={onInputKeyDown}
                />
              </div>
            ) : null}

            <div
              ref={listRef}
              role="listbox"
              aria-label="Available models"
              onMouseLeave={() => setPointerDetail(false)}
              className="max-h-[340px] divide-y divide-border-subtle overflow-y-auto px-1.5 py-1"
            >
              {groups.map((group) => (
                <div key={group.label} className="py-1.5 first:pt-0.5 last:pb-0.5">
                  <div className="px-2 py-1 text-[11.5px] font-medium text-muted-foreground select-none">
                    {group.label}
                  </div>
                  <div className="flex flex-col gap-px">
                    {group.items.map((model) => {
                      const selected = model.id === current.id
                      const idx = indexById.get(model.id) ?? -1
                      const active = idx === clampedIndex
                      const display = parseModelDisplay(model, multipleProviders)

                      return (
                        <button
                          key={model.id}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          data-index={idx}
                          onMouseEnter={() => {
                            setActiveIndex(idx)
                            setPointerDetail(true)
                          }}
                          onClick={() => choose(model.id)}
                          className={cn(
                            'flex min-h-[30px] w-full items-center justify-between gap-2 rounded-(--radius-popover-item) px-2 py-1 text-left text-[13px] transition-colors outline-none',
                            active ? 'bg-accent text-foreground' : 'text-foreground/90',
                          )}
                        >
                          <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                            <span className={cn('truncate', selected ? 'font-medium text-foreground' : undefined)}>
                              {display.base}
                            </span>
                            {display.descriptor ? (
                              <span className="shrink-0 text-[12px] font-normal text-muted-foreground">
                                {display.descriptor}
                              </span>
                            ) : null}
                          </span>

                          {selected ? (
                            <Check className="size-3.5 shrink-0 text-foreground" strokeWidth={2} aria-hidden="true" />
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
              {flatVisible.length === 0 ? (
                <p className="px-3 py-6 text-center text-[12.5px] text-muted-foreground">
                  No models match “{query.trim()}”.
                </p>
              ) : null}
            </div>

            {/* Companion detail card beside the menu on hover/keyboard navigation (wide screens) */}
            {pointerDetail && activeModel ? (
              <ModelDetailCard model={activeModel} multipleProviders={multipleProviders} />
            ) : null}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

function ModelDetailCard({
  model,
  multipleProviders,
}: {
  model: ModelOption
  multipleProviders: boolean
}) {
  const display = parseModelDisplay(model, multipleProviders)
  const ctx = formatTokens(model.contextWindow)
  const maxOut = formatTokens(model.maxTokens)

  const capabilities = [
    model.reasoning ? 'Reasoning' : null,
    model.images ? 'Vision' : null,
  ].filter(Boolean)

  return (
    <aside
      aria-hidden="true"
      className="pointer-events-none absolute top-2 right-[calc(100%+8px)] hidden w-56 flex-col gap-1.5 rounded-(--radius-popover) bg-popover p-3.5 text-[12.5px] leading-relaxed text-popover-foreground shadow-[0_10px_30px_-6px_rgb(0_0_0/0.12),0_2px_8px_-2px_rgb(0_0_0/0.05)] ring-1 ring-border lg:flex"
    >
      <div className="font-medium text-foreground">
        {display.base}
        {display.descriptor ? (
          <span className="ml-1 font-normal text-muted-foreground">({display.descriptor.toLowerCase()})</span>
        ) : null}
      </div>

      <div className="text-[12px] text-muted-foreground">
        {capabilities.length > 0 ? capabilities.join(' · ') : 'Standard text generation'}
        {display.sourceLabel ? ` via ${display.sourceLabel}` : ''}
      </div>

      {ctx ? (
        <div className="pt-0.5 text-[12px] text-muted-foreground tabular-nums">
          {ctx} context window{maxOut ? ` · ${maxOut} max output` : ''}
        </div>
      ) : null}

      <div className="truncate pt-0.5 font-mono text-[11px] text-muted-foreground/75">{model.id}</div>
    </aside>
  )
}

function ModelSheet({
  models,
  current,
  onChange,
  openRequest,
}: {
  models: ModelOption[]
  current: ModelOption
  onChange: (model: string) => void
  openRequest: number
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const handledRequest = useRef(openRequest)
  useEffect(() => {
    if (openRequest === handledRequest.current) return
    handledRequest.current = openRequest
    setOpen(true)
  }, [openRequest])

  const multipleProviders = useMemo(() => new Set(models.map((m) => m.provider)).size > 1, [models])
  const visible = useMemo(() => filterModels(models, query), [models, query])
  const groups = useMemo(() => groupModels(visible, multipleProviders), [visible, multipleProviders])
  const currentDisplay = parseModelDisplay(current, multipleProviders)

  function choose(id: string) {
    onChange(id)
    setOpen(false)
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={`Model: ${current.name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={triggerClass}
        onClick={() => setOpen(true)}
      >
        <span className="truncate">{currentDisplay.base}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </Button>

      <BottomSheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setQuery('')
        }}
        title="Model"
        header={
          models.length > 5 ? (
            <InputGroup className="h-10 border-transparent bg-surface-subtle">
              <InputGroupAddon className="pl-3">
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                value={query}
                placeholder="Search models"
                aria-label="Search models"
                className="[&::-webkit-search-cancel-button]:hidden"
                onChange={(event) => setQuery(event.target.value)}
              />
            </InputGroup>
          ) : null
        }
      >
        {groups.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h3 className="sticky top-0 z-1 bg-card px-3 pt-3 pb-1.5 text-[11.5px] font-medium text-muted-foreground">
              {group.label}
            </h3>
            <ul>
              {group.items.map((model) => {
                const selected = model.id === current.id
                const display = parseModelDisplay(model, multipleProviders)
                const ctx = formatTokens(model.contextWindow)

                return (
                  <li key={model.id}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => choose(model.id)}
                      className={cn(
                        'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-[15px] transition-colors active:bg-surface-active',
                        selected ? 'bg-surface-subtle font-medium' : undefined,
                      )}
                    >
                      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                        <span className="truncate">{display.base}</span>
                        {display.descriptor ? (
                          <span className="shrink-0 text-[13px] font-normal text-muted-foreground">
                            {display.descriptor}
                          </span>
                        ) : ctx ? (
                          <span className="shrink-0 text-[12px] font-normal text-muted-foreground tabular-nums">
                            {ctx}
                          </span>
                        ) : null}
                      </span>
                      {selected ? <Check className="size-4 shrink-0 text-foreground" aria-hidden="true" /> : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {groups.length === 0 ? (
          <p className="px-3 py-8 text-center text-[13px] text-muted-foreground">No models match “{query.trim()}”.</p>
        ) : null}
      </BottomSheet>
    </>
  )
}
