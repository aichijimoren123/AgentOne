import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, ShieldAlert } from 'lucide-react'
import { Sheet } from '@/components/common/Sheet'
import { PhoneCircleButton } from '@/components/mobile/phone-controls'
import { PhoneCheckRow, PhoneGroup, PhoneNavRow, PhonePage, PhoneSearchField } from '@/components/mobile/phone-form'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { animateSurface, EASE_BOUNCE_SOFT } from '@/lib/animate-surface'
import { thinkingDescription, thinkingLabel, thinkingLevelsOf } from '@/lib/thinking'
import { formatTokens } from '@/lib/tokens'
import { cn } from '@/lib/utils'
import { APPROVAL_MODE_OPTIONS } from './approval-modes'
import { pickerClass } from './toolbar-styles'
import type { ApprovalMode, ModelOption, ThinkingLevel } from '@/types'

type ModelPickerProps = {
  models: ModelOption[]
  value: string | null
  onChange: (model: string) => void
  /** Selected thinking level; with `onThinkingLevelChange`, reasoning models get an Effort choice. */
  thinkingLevel?: ThinkingLevel
  onThinkingLevelChange?: (level: ThinkingLevel) => void
  /** Controlled by the composer, so the `/model` command opens the same menu. */
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Phones only: /permissions opens the chat's approval choices directly. */
  initialPage?: 'models' | 'permissions'
  approvalMode?: ApprovalMode
  onApprovalModeChange?: (mode: ApprovalMode) => void
}

// Let the model name give up space before the permission state or send action does.
const triggerClass = cn(pickerClass, 'min-w-0 max-w-72 shrink')
/** On a phone it is a pill with the `+` circle's fill beside it, and presses the same way: a step past the fill, kept
    while its sheet is open. */
const phoneTriggerClass = cn(
  triggerClass,
  'press-grow rounded-full bg-control-fill px-2.5 text-foreground [--press-scale:1.05] hover:bg-control-fill active:bg-foreground/20 aria-expanded:bg-foreground/20',
)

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
  'rounded-(--radius-popover) bg-popover text-popover-foreground shadow-(--shadow-picker) ring-1 ring-border'

/**
 * Models come from pi on the server: whatever its credentials can reach.
 * Desktop: a small menu with Effort and Model rows; each opens a side panel (effort levels, or a
 * searchable model list). Models that do not reason skip the menu and show the list directly.
 * Phones keep the chat's permission choices in the same sheet as the model and effort.
 */
export function ModelPicker(props: ModelPickerProps) {
  const isPhone = useMediaQuery('(max-width: 767px)')
  if (isPhone) return <ModelSheet {...props} />
  const current = props.models.find((model) => model.id === props.value)
  return current ? <ModelPopover {...props} current={current} /> : null
}

type PickerInnerProps = {
  models: ModelOption[]
  current: ModelOption
  onChange: (model: string) => void
  thinkingLevel?: ThinkingLevel
  onThinkingLevelChange?: (level: ThinkingLevel) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}

type Panel = 'effort' | 'model' | null

function ModelPopover({
  models,
  current,
  onChange,
  thinkingLevel,
  onThinkingLevelChange,
  open,
  onOpenChange,
}: PickerInnerProps) {
  const [panel, setPanel] = useState<Panel>(null)
  const [shownPanel, setShownPanel] = useState<Panel>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  if (panel && shownPanel !== panel) setShownPanel(panel)

  useLayoutEffect(() => {
    const node = panelRef.current
    if (!node) return
    animateSurface(node, {
      open: panel !== null,
      from: 'translateX(8px) scale(0.88, 0.98)',
      to: 'translateX(3px) scale(0.96, 0.99)',
      duration: 360,
      opacityDuration: 170,
      easing: EASE_BOUNCE_SOFT,
      onClosed: () => setShownPanel(null),
    })
  }, [panel])

  const multipleProviders = useMemo(() => new Set(models.map((m) => m.provider)).size > 1, [models])
  const currentDisplay = parseModelDisplay(current, multipleProviders)
  const levels = onThinkingLevelChange ? thinkingLevelsOf(current) : []
  const effort = levels.length > 0 && thinkingLevel ? thinkingLevel : null
  // Nothing to choose besides the model: show the list directly.
  const listOnly = effort === null

  function handleOpenChange(next: boolean, nextPanel: Panel = null) {
    onOpenChange(next)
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
              'popup-motion popup-motion-soft relative flex max-w-[calc(100vw-2rem)] flex-col outline-none',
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
                      'absolute right-[calc(100%+6px)] bottom-0 flex origin-bottom-right flex-col',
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
      <span className="ml-auto min-w-0 truncate text-[13px] text-muted-foreground">{value}</span>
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
            autoFocus={selected}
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

  // Mount focus: the search field when there is one, otherwise the list itself.
  // The selected row scrolls into view when it gets the ref (first render and on every arrow move).
  const scrollActiveIntoView = useCallback((node: HTMLButtonElement | null) => {
    node?.scrollIntoView({ block: 'nearest' })
  }, [])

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
            autoFocus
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
        autoFocus={!searchable}
        role="listbox"
        aria-label="Available models"
        tabIndex={searchable ? undefined : -1}
        onKeyDown={searchable ? undefined : onKeyDown}
        className="max-h-[min(340px,calc(var(--available-height,340px)-56px))] scrollbar-thin divide-y divide-border-subtle overflow-y-auto px-1 py-1 outline-none"
      >
        {groups.map((group) => (
          <div key={group.label} className="py-1.5 first:pt-0.5 last:pb-0.5">
            <div className="px-2 py-1 text-[12px] font-medium text-muted-foreground select-none">{group.label}</div>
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
                    ref={active ? scrollActiveIntoView : undefined}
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
          <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">No models match “{query.trim()}”.</p>
        ) : null}
      </div>
    </>
  )
}

const SHEET_STATE = 'modelSheet'
type ModelPage = 'models' | 'effort' | 'permissions'

/** The phone model picker. Effort and Permissions push a second page; /permissions starts there instead. */
export function ModelSheet({
  models,
  value,
  onChange,
  thinkingLevel,
  onThinkingLevelChange,
  open,
  onOpenChange,
  initialPage = 'models',
  approvalMode,
  onApprovalModeChange,
}: ModelPickerProps) {
  const current = models.find((model) => model.id === value)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<ModelPage>(initialPage)
  const detail = useRef<'effort' | 'permissions'>('effort')
  const [wasOpen, setWasOpen] = useState(open)

  // Reset when it opens, not when it closes, so the closing animation keeps the page it was on.
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setQuery('')
      setPage(initialPage)
    }
  }

  const sheetHistory = useSheetHistory(SHEET_STATE, open, (depth) => {
    if (depth === 0) onOpenChange(false)
    else setPage(depth > 1 ? detail.current : initialPage)
  })

  const multipleProviders = useMemo(() => new Set(models.map((m) => m.provider)).size > 1, [models])
  const visible = useMemo(() => filterModels(models, query), [models, query])
  const groups = useMemo(() => groupModels(visible, multipleProviders), [visible, multipleProviders])
  // Permissions must stay reachable even before a model is configured.
  const mode = onApprovalModeChange && APPROVAL_MODE_OPTIONS.find((option) => option.value === approvalMode)
  if (!current && !mode) return null
  const modelName = current ? parseModelDisplay(current, multipleProviders).base : 'Model'
  const levels = onThinkingLevelChange ? thinkingLevelsOf(current) : []
  const effort = levels.length > 0 && thinkingLevel ? thinkingLevel : null
  const fullAccess = approvalMode === 'full'
  const onEffortPage = page === 'effort' && effort !== null
  const onPermissionsPage = page === 'permissions' && !!mode
  const subpage = onEffortPage || onPermissionsPage
  const searching = query.trim() !== ''

  function chooseModel(id: string) {
    onChange(id)
    onOpenChange(false)
  }

  function openDetail(next: 'effort' | 'permissions') {
    detail.current = next
    sheetHistory.pushPage()
    setPage(next)
  }

  function backToModels() {
    if (initialPage === 'permissions') {
      onOpenChange(false)
      return
    }
    setPage('models')
    sheetHistory.back()
  }

  function chooseEffort(level: ThinkingLevel) {
    onThinkingLevelChange?.(level)
    backToModels()
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={`Model: ${current?.name ?? 'Not selected'}${effort ? `, effort ${thinkingLabel(effort)}` : ''}${fullAccess ? ', Full access' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={phoneTriggerClass}
        onClick={() => onOpenChange(true)}
      >
        {fullAccess ? <ShieldAlert className="size-3.5 shrink-0 text-destructive" aria-hidden="true" /> : null}
        <span className="truncate">{modelName}</span>
        {/* Off is the absence of effort, so it goes without saying (the label still says it). */}
        {effort && effort !== 'off' ? (
          <span className="shrink-0 text-muted-foreground">{thinkingLabel(effort)}</span>
        ) : null}
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Button>

      <Sheet
        open={open}
        onOpenChange={onOpenChange}
        title={onPermissionsPage ? 'Permissions' : onEffortPage ? 'Effort' : 'Model'}
        surface="grouped"
        pageKey={subpage ? page : 'models'}
        pageDirection={subpage ? 'forward' : 'back'}
        leading={
          subpage && initialPage === 'models' ? (
            <PhoneCircleButton label="Back" onClick={backToModels}>
              <ChevronLeft className="size-5" aria-hidden="true" />
            </PhoneCircleButton>
          ) : undefined
        }
        header={
          !subpage && models.length > 5 ? (
            <PhoneSearchField value={query} onChange={setQuery} placeholder="Search models" />
          ) : undefined
        }
      >
        {onPermissionsPage ? (
          <PhonePage>
            <PhoneGroup label="Permissions">
              {APPROVAL_MODE_OPTIONS.map((option) => (
                <PhoneCheckRow
                  key={option.value}
                  title={option.title}
                  subtitle={option.description}
                  caution={option.caution}
                  leading={
                    <option.icon
                      className={cn('size-5', option.caution ? 'text-destructive' : 'text-foreground/60')}
                      aria-hidden="true"
                    />
                  }
                  selected={option.value === approvalMode}
                  onClick={() => {
                    onApprovalModeChange?.(option.value)
                    backToModels()
                  }}
                />
              ))}
            </PhoneGroup>
          </PhonePage>
        ) : onEffortPage ? (
          <PhonePage>
            <PhoneGroup
              label="Effort"
              footer={`The levels ${modelName} offers. Higher effort thinks longer before answering.`}
            >
              {levels.map((level) => (
                <PhoneCheckRow
                  key={level}
                  title={thinkingLabel(level)}
                  subtitle={thinkingDescription(level)}
                  selected={level === effort}
                  onClick={() => chooseEffort(level)}
                />
              ))}
            </PhoneGroup>
          </PhonePage>
        ) : (
          <PhonePage>
            {groups.map((group) => (
              <PhoneGroup
                key={group.label}
                // One group needs no name above it; with several, the names tell them apart.
                title={groups.length > 1 || searching ? group.label : undefined}
                label={group.label}
              >
                {group.items.map((model) => {
                  const display = parseModelDisplay(model, multipleProviders)
                  const detail = display.descriptor ?? formatTokens(model.contextWindow)
                  return (
                    <PhoneCheckRow
                      key={model.id}
                      title={
                        <span className="flex min-w-0 items-baseline gap-1.5">
                          <span className="truncate">{display.base}</span>
                          {detail ? (
                            <span className="shrink-0 text-footnote text-muted-foreground tabular-nums">{detail}</span>
                          ) : null}
                        </span>
                      }
                      selected={model.id === value}
                      onClick={() => chooseModel(model.id)}
                    />
                  )
                })}
              </PhoneGroup>
            ))}
            {groups.length === 0 && searching ? (
              <p className="py-8 text-center text-subhead text-muted-foreground">No models match “{query.trim()}”.</p>
            ) : null}
            {!searching && (effort || mode) ? (
              <PhoneGroup label="Chat settings">
                {effort ? (
                  <PhoneNavRow title="Effort" value={thinkingLabel(effort)} onClick={() => openDetail('effort')} />
                ) : null}
                {mode ? (
                  <PhoneNavRow
                    title="Permissions"
                    value={mode.pillLabel}
                    caution={mode.caution}
                    onClick={() => openDetail('permissions')}
                  />
                ) : null}
              </PhoneGroup>
            ) : null}
          </PhonePage>
        )}
      </Sheet>
    </>
  )
}
