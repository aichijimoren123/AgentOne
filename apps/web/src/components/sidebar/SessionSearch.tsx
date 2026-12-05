import type { Ref } from 'react'
import { Search, X } from 'lucide-react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'

type SessionSearchProps = {
  ref?: Ref<HTMLDivElement>
  value: string
  onChange: (value: string) => void
  onClose: () => void
}

export function SessionSearch({ ref, value, onChange, onClose }: SessionSearchProps) {
  return (
    <div ref={ref} className="px-2 pt-2">
      <InputGroup className="h-8 bg-card">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          value={value}
          autoFocus
          placeholder="Search chats"
          aria-label="Search chats"
          className="[&::-webkit-search-cancel-button]:hidden"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onClose()
          }}
        />
        {value ? (
          <InputGroupAddon align="inline-end">
            <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => onChange('')}>
              <X />
            </InputGroupButton>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
    </div>
  )
}
