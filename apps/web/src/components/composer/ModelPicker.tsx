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
import { getModel, isModelId, MODELS, type ModelId } from '@/config/models'

type ModelPickerProps = {
  value: ModelId
  onChange: (model: ModelId) => void
}

export function ModelPicker({ value, onChange }: ModelPickerProps) {
  const current = getModel(value)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Model: ${current.label}`}
            className="h-8 gap-1 rounded-lg px-2 text-[13px] font-normal text-muted-foreground hover:bg-black/5 hover:text-foreground aria-expanded:bg-black/5 aria-expanded:text-foreground"
          />
        }
      >
        {current.label}
        <ChevronDown className="size-3.5 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Model</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={value}
            onValueChange={(next: unknown) => {
              if (isModelId(next)) onChange(next)
            }}
          >
            {MODELS.map((model) => (
              <DropdownMenuRadioItem key={model.id} value={model.id} closeOnClick className="py-1.5">
                <span className="flex flex-col">
                  <span>{model.label}</span>
                  <span className="text-xs text-muted-foreground">{model.description}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
