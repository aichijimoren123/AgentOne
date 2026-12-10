import { useState, type ReactNode } from 'react'
import { ArrowDownWideNarrow, Check, ChevronsUpDown, Clock, Folder, Layers, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PhoneSessionPrefs } from './phone-session-prefs'
import { PhoneSheet } from './PhoneSheet'
import type { PhoneGroupBy } from './session-list-view'

type PhoneSessionCustomizeProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  prefs: PhoneSessionPrefs
  onChange: (partial: Partial<PhoneSessionPrefs>) => void
}

const GROUP_OPTIONS: { id: PhoneGroupBy; label: string; hint?: string }[] = [
  { id: 'status', label: 'Status', hint: 'Working first' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'none', label: 'None' },
]

const SORT_OPTIONS = [{ id: 'updated', label: 'Recently updated' }]

/** Bottom sheet for the only list options the session data can back: group, sort, and row details. */
export function PhoneSessionCustomize({ open, onOpenChange, prefs, onChange }: PhoneSessionCustomizeProps) {
  const groupLabel = GROUP_OPTIONS.find((option) => option.id === prefs.groupBy)?.label ?? 'Status'
  return (
    <PhoneSheet open={open} onOpenChange={onOpenChange} title="Customize">
      <Section label="Grouping">
        <ChoiceRow
          icon={Layers}
          label="Group by"
          valueLabel={groupLabel}
          value={prefs.groupBy}
          options={GROUP_OPTIONS}
          onChange={(id) => {
            if (id === 'status' || id === 'workspace' || id === 'none') onChange({ groupBy: id })
          }}
        />
        <ChoiceRow
          icon={ArrowDownWideNarrow}
          label="Sort"
          valueLabel="Recently updated"
          value="updated"
          options={SORT_OPTIONS}
          onChange={() => {}}
        />
      </Section>
      <Section label="Show">
        <ToggleRow
          icon={Folder}
          label="Workspace"
          checked={prefs.showWorkspace}
          onChange={(showWorkspace) => onChange({ showWorkspace })}
        />
        <ToggleRow
          icon={Clock}
          label="Updated time"
          checked={prefs.showUpdated}
          onChange={(showUpdated) => onChange({ showUpdated })}
        />
      </Section>
    </PhoneSheet>
  )
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="pb-2" aria-labelledby={`phone-customize-${label}`}>
      <h3 id={`phone-customize-${label}`} className="px-4 pt-4 pb-1 text-subhead font-normal text-muted-foreground">
        {label}
      </h3>
      {children}
    </section>
  )
}

function ChoiceRow({
  icon: Icon,
  label,
  valueLabel,
  value,
  options,
  onChange,
}: {
  icon: LucideIcon
  label: string
  valueLabel: string
  value: string
  options: { id: string; label: string; hint?: string }[]
  onChange: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="border-b border-border-subtle">
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-14 w-full items-center gap-3 px-4 text-left"
        onClick={() => setOpen((current) => !current)}
      >
        <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-body text-foreground">{label}</span>
        <span className="text-subhead text-muted-foreground">{valueLabel}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-faint" aria-hidden="true" />
      </button>
      {open ? (
        <div role="radiogroup" aria-label={label} className="px-2 pb-2">
          {options.map((option) => {
            const selected = option.id === value
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  onChange(option.id)
                  setOpen(false)
                }}
                className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left transition-colors active:bg-foreground/12 active:duration-0"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-body text-foreground">{option.label}</span>
                  {option.hint ? (
                    <span className="block text-footnote text-muted-foreground">{option.hint}</span>
                  ) : null}
                </span>
                {selected ? <Check className="size-4 shrink-0 text-accent-blue" aria-hidden="true" /> : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

function ToggleRow({
  icon: Icon,
  label,
  checked,
  onChange,
}: {
  icon: LucideIcon
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="flex min-h-14 w-full items-center gap-3 border-b border-border-subtle px-4 text-left"
    >
      <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-body text-foreground">{label}</span>
      <span
        aria-hidden="true"
        className={cn(
          'relative h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors motion-reduce:transition-none',
          checked ? 'bg-accent-blue' : 'bg-control-fill',
        )}
      >
        <span
          className={cn(
            'block size-[27px] rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.2)] transition-transform motion-reduce:transition-none',
            checked && 'translate-x-5',
          )}
        />
      </span>
    </button>
  )
}
