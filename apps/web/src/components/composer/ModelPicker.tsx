import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { Check, ChevronDown, ChevronRight, Search, ShieldAlert } from 'lucide-react'
import { BottomSheet } from '@/components/common/BottomSheet'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useMediaQuery } from '@/hooks/use-media-query'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { thinkingLabel, thinkingLevelsOf } from '@/lib/thinking'
import { cn } from '@/lib/utils'
import { pickerClass } from './toolbar-styles'
import type { ApprovalMode, ModelOption, ThinkingLevel } from '@/types'
import { APPROVAL_MODE_OPTIONS } from './approval-modes'

type ModelPickerProps = {
  models: ModelOption[]
  value: string | null
  onChange: (model: string) => void
  /** Selected thinking level; with `onThinkingLevelChange`, reasoning models get an Effort choice. */
  thinkingLevel?: ThinkingLevel
  onThinkingLevelChange?: (level: ThinkingLevel) => void
  /** Bump to open the picker from elsewhere (the `/model` command). */
  openRequest?: number
  /**
   * Phones only: permissions live in the model sheet instead of their own control, so the composer keeps
   * one picker. Full access still marks the trigger.
   */
  approval?: { value: ApprovalMode; onChange: (mode: ApprovalMode) => void }
}

// Let the model name give up space before the permission state or send action does.
const triggerClass = cn(pickerClass, 'min-w-0 max-w-72 shrink')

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

const popupSurface =
  'rounded-(--radius-popover) bg-popover text-popover-foreground shadow-[0_10px_30px_-6px_rgb(0_0_0/0.12),0_2px_8px_-2px_rgb(0_0_0/0.05)] ring-1 ring-border'

/**
 * Models come from pi on the server: whatever its credentials can reach.
 * Desktop: a small menu with Effort and Model rows; each opens a side panel (effort levels, or a
 * searchable model list). Models that do not reason skip the menu and show the list directly.
 * Phones use a bottom sheet with effort chips and search.
 */
export function ModelPicker({
  models,
  value,
  onChange,
  thinkingLevel,
  onThinkingLevelChange,
  openRequest = 0,
  approval,
}: ModelPickerProps) {
  const isPhone = useMediaQuery('(max-width: 767px)')
  const current = models.find((model) => model.id === value)
  if (!current) return null

  const props = { models, current, onChange, thinkingLevel, onThinkingLevelChange, openRequest }
  if (isPhone) return <ModelSheet {...props} approval={approval} />
  return <ModelPopover {...props} />
}

type PickerInnerProps = {
  models: ModelOption[]
  current: ModelOption
  onChange: (model: string) => void
  thinkingLevel?: ThinkingLevel
  onThinkingLevelChange?: (level: ThinkingLevel) => void
  openRequest: number
}

type Panel = 'effort' | 'model' | null

function ModelPopover({
  models,
  current,
  onChange,
  thinkingLevel,
  onThinkingLevelChange,
  openRequest,
}: PickerInnerProps) {
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<Panel>(null)
  const [shownPanel, setShownPanel] = useState<Panel>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelExit = useRef<Animation | null>(null)
  if (panel && shownPanel !== panel) setShownPanel(panel)

  useLayoutEffect(() => {
    panelExit.current?.cancel()
    panelExit.current = null
    const node = panelRef.current
    if (!node) return
    const reduced = prefersReducedMotion()
    if (panel) {
      const animation = node.animate(
        reduced
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              { opacity: 0, transform: 'translateX(10px)' },
              { opacity: 1, transform: 'none' },
            ],
        { duration: reduced ? 150 : 220, easing: reduced ? 'ease' : 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'both' },
      )
      animation.onfinish = () => animation.cancel()
      return
    }
    const animation = node.animate(
      reduced
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: 'translateX(10px)' },
          ],
      { duration: reduced ? 150 : 180, easing: reduced ? 'ease' : 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'both' },
    )
    panelExit.current = animation
    animation.onfinish = () => {
      if (panelExit.current === animation) setShownPanel(null)
    }
  }, [panel])

  const multipleProviders = useMemo(() => new Set(models.map((m) => m.provider)).size > 1, [models])
  const currentDisplay = parseModelDisplay(current, multipleProviders)
  const levels = onThinkingLevelChange ? thinkingLevelsOf(current) : []
  const effort = levels.length > 0 && thinkingLevel ? thinkingLevel : null
  // Nothing to choose besides the model: show the list directly.
  const listOnly = effort === null

  function handleOpenChange(next: boolean, nextPanel: Panel = null) {
    setOpen(next)
    setPanel(next ? nextPanel : null)
    if (next && !listOnly && nextPanel === null) {
      requestAnimationFrame(() => menuRef.current?.querySelector<HTMLElement>('[data-menu-row]')?.focus())
    }
  }

  function chooseModel(id: string) {
    onChange(id)
    handleOpenChange(false)
  }

  function chooseEffort(level: ThinkingLevel) {
    onThinkingLevelChange?.(level)
    handleOpenChange(false)
  }

  const handledRequest = useRef(openRequest)
  useEffect(() => {
    if (openRequest === handledRequest.current) return
    handledRequest.current = openRequest
    handleOpenChange(true, 'model')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new request should open it
  }, [openRequest])

  /** Back from a side panel to its row in the menu. */
  function backToMenu(from: Exclude<Panel, null>) {
    setPanel(null)
    menuRef.current?.querySelector<HTMLElement>(`[data-menu-row="${from}"]`)?.focus()
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const rows = [...(menuRef.current?.querySelectorAll<HTMLElement>('[data-menu-row]') ?? [])]
    const index = rows.indexOf(document.activeElement as HTMLElement)
    if (index < 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      rows[(index + step + rows.length) % rows.length]?.focus()
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setPanel(rows[index].dataset.menuRow as Panel)
    }
  }

  const modelList = (
    <ModelListPanel
      models={models}
      current={current}
      multipleProviders={multipleProviders}
      onChoose={chooseModel}
      onBack={listOnly ? undefined : () => backToMenu('model')}
    />
  )

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={(next) => handleOpenChange(next)}>
      <PopoverPrimitive.Trigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={`Model: ${current.name}${effort ? `, effort ${thinkingLabel(effort)}` : ''}`}
            className={triggerClass}
          />
        }
      >
        <span className="flex min-w-0 items-baseline gap-1">
          <span className="truncate">{currentDisplay.base}</span>
          {currentDisplay.descriptor ? (
            <span className="shrink-0 text-xs text-muted-foreground">{currentDisplay.descriptor}</span>
          ) : null}
          {effort ? <span className="shrink-0 text-xs text-muted-foreground">{thinkingLabel(effort)}</span> : null}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner side="top" align="end" sideOffset={8} className="isolate z-50 outline-none">
          <PopoverPrimitive.Popup
            aria-label={listOnly ? 'Choose a model' : 'Model and effort'}
            className={cn(
              'relative flex max-w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col duration-240 ease-(--ease-continuity) outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
              popupSurface,
              listOnly ? 'w-60' : 'w-56',
            )}
          >
            {effort === null ? (
              modelList
            ) : (
              <>
                <div ref={menuRef} role="menu" aria-label="Model and effort" className="p-1" onKeyDown={onMenuKeyDown}>
                  <MenuRow
                    id="effort"
                    label="Effort"
                    value={thinkingLabel(effort)}
                    active={panel === 'effort'}
                    onOpen={() => setPanel('effort')}
                  />
                  <div role="separator" className="mx-2 my-1 h-px bg-border-subtle" />
                  <MenuRow
                    id="model"
                    label="Model"
                    value={currentDisplay.base}
                    active={panel === 'model'}
                    onOpen={() => setPanel('model')}
                  />
                </div>

                {/* Side panel: to the left of the menu, bottom-aligned since the menu opens upward. */}
                {shownPanel ? (
                  <div
                    ref={panelRef}
                    className={cn(
                      'absolute right-[calc(100%+6px)] bottom-0 flex flex-col',
                      popupSurface,
                      shownPanel === 'model' ? 'w-60' : 'w-44',
                    )}
                  >
                    {shownPanel === 'model' ? (
                      modelList
                    ) : (
                      <EffortPanel
                        levels={levels}
                        value={effort}
                        onChoose={chooseEffort}
                        onBack={() => backToMenu('effort')}
                      />
                    )}
                  </div>
                ) : null}
              </>
            )}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

function MenuRow({
  id,
  label,
  value,
  active,
  onOpen,
}: {
  id: Exclude<Panel, null>
  label: string
  value: string
  active: boolean
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup="true"
      aria-expanded={active}
      data-menu-row={id}
      onMouseEnter={onOpen}
      onClick={onOpen}
      className={cn(
        'flex h-8 w-full items-center gap-2 rounded-(--radius-popover-item) px-2 text-left text-[13px] text-foreground/90 transition-colors outline-none hover:bg-accent focus-visible:bg-accent',
        active ? 'bg-accent text-foreground' : undefined,
      )}
    >
      <span className="shrink-0">{label}</span>
      <span className="ml-auto min-w-0 truncate text-[12.5px] text-muted-foreground">{value}</span>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  )
}

function EffortPanel({
  levels,
  value,
  onChoose,
  onBack,
}: {
  levels: ThinkingLevel[]
  value: ThinkingLevel
  onChoose: (level: ThinkingLevel) => void
  onBack: () => void
}) {
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true })
  }, [])

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
    const index = items.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      items[(index + step + items.length) % items.length]?.focus()
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      onBack()
    }
  }

  return (
    <div ref={listRef} role="menu" aria-label="Effort" className="flex flex-col gap-px p-1" onKeyDown={onKeyDown}>
      {levels.map((level) => {
        const selected = level === value
        return (
          <button
            key={level}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            onClick={() => onChoose(level)}
            className="flex h-8 w-full items-center justify-between gap-2 rounded-(--radius-popover-item) px-2 text-left text-[13px] text-foreground/90 transition-colors outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <span className={cn('truncate', selected ? 'font-medium text-foreground' : undefined)}>
              {thinkingLabel(level)}
            </span>
            {selected ? (
              <Check className="size-3.5 shrink-0 text-foreground" strokeWidth={2} aria-hidden="true" />
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

function ModelListPanel({
  models,
  current,
  multipleProviders,
  onChoose,
  onBack,
}: {
  models: ModelOption[]
  current: ModelOption
  multipleProviders: boolean
  onChoose: (id: string) => void
  /** Present when the list is a side panel: ArrowRight returns to the menu. */
  onBack?: () => void
}) {
  const [query, setQuery] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const visible = useMemo(() => filterModels(models, query), [models, query])
  const groups = useMemo(() => groupModels(visible, multipleProviders), [visible, multipleProviders])
  const flatVisible = useMemo(() => groups.flatMap((group) => group.items), [groups])
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(
      0,
      flatVisible.findIndex((m) => m.id === current.id),
    ),
  )
  const clampedIndex = flatVisible.length === 0 ? -1 : Math.min(activeIndex, flatVisible.length - 1)
  const searchable = models.length > 5

  useEffect(() => {
    const id = requestAnimationFrame(() => (searchable ? inputRef.current : listRef.current)?.focus())
    return () => cancelAnimationFrame(id)
  }, [searchable])

  useEffect(() => {
    if (clampedIndex < 0) return
    const item = listRef.current?.querySelector<HTMLElement>(`[data-index="${clampedIndex}"]`)
    item?.scrollIntoView({ block: 'nearest' })
  }, [clampedIndex])

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (flatVisible.length > 0) setActiveIndex((i) => (i + 1) % flatVisible.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (flatVisible.length > 0) setActiveIndex((i) => (i - 1 + flatVisible.length) % flatVisible.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const target = flatVisible[clampedIndex]
      if (target) onChoose(target.id)
    } else if (event.key === 'ArrowRight' && onBack) {
      const input = inputRef.current
      // In the search field, ArrowRight moves the caret until it reaches the end.
      if (event.target === input && input && input.selectionEnd !== input.value.length) return
      event.preventDefault()
      onBack()
    }
  }

  const indexById = useMemo(() => {
    const map = new Map<string, number>()
    flatVisible.forEach((model, idx) => map.set(model.id, idx))
    return map
  }, [flatVisible])

  return (
    <>
      {searchable ? (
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
            }}
            onKeyDown={onKeyDown}
          />
        </div>
      ) : null}

      <div
        ref={listRef}
        role="listbox"
        aria-label="Available models"
        tabIndex={searchable ? undefined : -1}
        onKeyDown={searchable ? undefined : onKeyDown}
        className="max-h-[min(340px,calc(var(--available-height,340px)-56px))] scrollbar-thin divide-y divide-border-subtle overflow-y-auto px-1 py-1 outline-none"
      >
        {groups.map((group) => (
          <div key={group.label} className="py-1.5 first:pt-0.5 last:pb-0.5">
            <div className="px-2 py-1 text-[11.5px] font-medium text-muted-foreground select-none">{group.label}</div>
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
                    tabIndex={-1}
                    data-index={idx}
                    title={model.id}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => onChoose(model.id)}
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
          <p className="px-3 py-6 text-center text-[12.5px] text-muted-foreground">No models match “{query.trim()}”.</p>
        ) : null}
      </div>
    </>
  )
}

function ModelSheet({
  models,
  current,
  onChange,
  thinkingLevel,
  onThinkingLevelChange,
  openRequest,
  approval,
}: PickerInnerProps & { approval?: ModelPickerProps['approval'] }) {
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
  const levels = onThinkingLevelChange ? thinkingLevelsOf(current) : []
  const effort = levels.length > 0 && thinkingLevel ? thinkingLevel : null
  const fullAccess = approval?.value === 'full'

  function choose(id: string) {
    onChange(id)
    setOpen(false)
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={`Model: ${current.name}${effort ? `, effort ${thinkingLabel(effort)}` : ''}${fullAccess ? ', Full access' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={triggerClass}
        onClick={() => setOpen(true)}
      >
        {fullAccess ? <ShieldAlert className="size-3.5 shrink-0 text-destructive" aria-hidden="true" /> : null}
        <span className="truncate">
          {currentDisplay.base}
          {effort ? <span className="ml-1 text-xs text-muted-foreground">{thinkingLabel(effort)}</span> : null}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Button>

      <BottomSheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setQuery('')
        }}
        title="Model"
        header={
          approval || effort || models.length > 5 ? (
            <div className="flex flex-col gap-3">
              {approval ? (
                <div>
                  <p id="model-sheet-permissions" className="px-1 pb-1.5 text-subhead text-muted-foreground">
                    Permissions
                  </p>
                  <div
                    role="radiogroup"
                    aria-labelledby="model-sheet-permissions"
                    className="flex scrollbar-none gap-1.5 overflow-x-auto"
                  >
                    {APPROVAL_MODE_OPTIONS.map((option) => {
                      const selected = option.value === approval.value
                      const Icon = option.icon
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          aria-label={option.title}
                          onClick={() => approval.onChange(option.value)}
                          className={cn(
                            'flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-footnote transition-colors [&_svg]:size-3.5',
                            selected
                              ? option.caution
                                ? 'bg-destructive-subtle text-destructive ring-1 ring-destructive/30'
                                : 'bg-foreground text-background'
                              : 'bg-surface-subtle text-foreground/80 active:bg-foreground/12 active:duration-0',
                          )}
                        >
                          <Icon aria-hidden="true" />
                          {option.pillLabel}
                        </button>
                      )
                    })}
                  </div>
                  <p className="px-1 pt-1.5 text-footnote text-muted-foreground">
                    {APPROVAL_MODE_OPTIONS.find((option) => option.value === approval.value)?.description}
                  </p>
                </div>
              ) : null}
              {effort ? (
                <div role="radiogroup" aria-label="Effort" className="flex scrollbar-none gap-1.5 overflow-x-auto">
                  {levels.map((level) => (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={level === effort}
                      onClick={() => onThinkingLevelChange?.(level)}
                      className={cn(
                        'h-8 shrink-0 rounded-full px-3 text-footnote transition-colors',
                        level === effort
                          ? 'bg-foreground text-background'
                          : 'bg-surface-subtle text-foreground/80 transition-colors active:duration-0 active:bg-foreground/12',
                      )}
                    >
                      {thinkingLabel(level)}
                    </button>
                  ))}
                </div>
              ) : null}
              {models.length > 5 ? (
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
              ) : null}
            </div>
          ) : null
        }
      >
        {groups.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h3 className="sticky top-0 z-1 bg-card px-3 pt-3 pb-1.5 text-subhead text-muted-foreground">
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
                        'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-body transition-colors active:duration-0 active:bg-foreground/12',
                        selected ? 'bg-surface-subtle' : undefined,
                      )}
                    >
                      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                        <span className="truncate">{display.base}</span>
                        {display.descriptor ? (
                          <span className="shrink-0 text-footnote text-muted-foreground">{display.descriptor}</span>
                        ) : ctx ? (
                          <span className="shrink-0 text-footnote text-muted-foreground tabular-nums">{ctx}</span>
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
          <p className="px-3 py-8 text-center text-subhead text-muted-foreground">No models match “{query.trim()}”.</p>
        ) : null}
      </BottomSheet>
    </>
  )
}
