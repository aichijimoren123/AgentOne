import { useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { BottomSheet } from '@/components/common/BottomSheet'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import type { ModelOption } from '@/types'

type ModelPickerProps = {
  models: ModelOption[]
  value: string | null
  onChange: (model: string) => void
}

const triggerClass =
  'h-8 max-w-48 gap-1 rounded-lg px-2 text-[13px] font-normal text-muted-foreground hover:bg-black/5 hover:text-foreground aria-expanded:bg-black/5 aria-expanded:text-foreground'

/**
 * Models come from pi on the server: whatever its credentials can reach. A dropdown on wide
 * screens; on phones a bottom sheet with search, so a long list stays easy to thumb through.
 */
export function ModelPicker({ models, value, onChange }: ModelPickerProps) {
  const isPhone = useMediaQuery('(max-width: 767px)')
  const current = models.find((model) => model.id === value)
  if (!current) return null

  if (isPhone) return <ModelSheet models={models} current={current} onChange={onChange} />

  const providers = [...new Set(models.map((model) => model.provider))]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button type="button" variant="ghost" size="sm" aria-label={`Model: ${current.name}`} className={triggerClass} />
        }
      >
        <span className="truncate">{current.name}</span>
        <ChevronDown className="size-3.5 shrink-0 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="max-h-80 w-72 overflow-y-auto">
        <DropdownMenuRadioGroup
          value={current.id}
          onValueChange={(next: unknown) => {
            if (typeof next === 'string') onChange(next)
          }}
        >
          {providers.map((provider) => (
            <DropdownMenuGroup key={provider}>
              <DropdownMenuLabel>{provider}</DropdownMenuLabel>
              {models
                .filter((model) => model.provider === provider)
                .map((model) => (
                  <DropdownMenuRadioItem key={model.id} value={model.id} closeOnClick className="py-1.5">
                    <span className="truncate">{model.name}</span>
                  </DropdownMenuRadioItem>
                ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ModelSheet({
  models,
  current,
  onChange,
}: {
  models: ModelOption[]
  current: ModelOption
  onChange: (model: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const needle = query.trim().toLowerCase()
  const visible = needle
    ? models.filter((model) => `${model.name} ${model.id}`.toLowerCase().includes(needle))
    : models
  const providers = [...new Set(visible.map((model) => model.provider))]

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
        <span className="truncate">{current.name}</span>
        <ChevronDown className="size-3.5 shrink-0 opacity-70" />
      </Button>

      <BottomSheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setQuery('')
        }}
        title="Model"
        header={
          models.length > 8 ? (
            <InputGroup className="h-10 rounded-xl border-transparent bg-black/[0.045]">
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
        {providers.map((provider) => (
          <section key={provider} aria-label={provider}>
            <h3 className="sticky top-0 z-1 bg-card px-3 pt-3 pb-1.5 text-[12px] text-muted-foreground">{provider}</h3>
            <ul>
              {visible
                .filter((model) => model.provider === provider)
                .map((model) => {
                  const selected = model.id === current.id
                  return (
                    <li key={model.id}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => choose(model.id)}
                        className={cn(
                          'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors active:bg-black/[0.06]',
                          selected ? 'bg-black/[0.04]' : undefined,
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">{model.name}</span>
                        {model.reasoning ? (
                          <span className="shrink-0 text-[12px] text-muted-foreground">Thinking</span>
                        ) : null}
                        {selected ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
                      </button>
                    </li>
                  )
                })}
            </ul>
          </section>
        ))}
        {visible.length === 0 ? (
          <p className="px-3 py-8 text-center text-[13px] text-muted-foreground">No models match “{query.trim()}”.</p>
        ) : null}
      </BottomSheet>
    </>
  )
}
