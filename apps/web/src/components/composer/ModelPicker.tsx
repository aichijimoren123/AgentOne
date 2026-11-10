import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { ModelOption } from '@/types'

type ModelPickerProps = {
  models: ModelOption[]
  value: string | null
  onChange: (model: string) => void
}

/** Models come from pi on the server: whatever its credentials can reach. */
export function ModelPicker({ models, value, onChange }: ModelPickerProps) {
  const current = models.find((model) => model.id === value)
  if (!current) return null

  const providers = [...new Set(models.map((model) => model.provider))]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Model: ${current.name}`}
            className="h-8 max-w-48 gap-1 rounded-lg px-2 text-[13px] font-normal text-muted-foreground hover:bg-black/5 hover:text-foreground aria-expanded:bg-black/5 aria-expanded:text-foreground"
          />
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
