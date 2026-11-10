import { Search, X } from 'lucide-react'

type SessionSearchProps = {
  value: string
  onChange: (value: string) => void
  onClose: () => void
}

export function SessionSearch({ value, onChange, onClose }: SessionSearchProps) {
  return (
    <div className="px-2 pt-2">
      <div className="flex h-9 items-center gap-2 rounded-lg border bg-card px-3 focus-within:border-foreground/25">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={value}
          autoFocus
          placeholder="Search chats"
          aria-label="Search chats"
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onClose()
          }}
        />
        {value ? (
          <button
            type="button"
            aria-label="Clear search"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => onChange('')}
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  )
}
