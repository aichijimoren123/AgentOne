import { Clock, Folder, ListFilter } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useSidebarPrefs, type SessionGrouping } from '@/state/sidebar-prefs'

const GROUPINGS: { value: SessionGrouping; label: string; icon: typeof Clock }[] = [
  { value: 'date', label: 'Date', icon: Clock },
  { value: 'project', label: 'Project', icon: Folder },
]

/** "Chats" heading above the list, with the menu that picks how chats are grouped. */
export function SessionListHeader() {
  const grouping = useSidebarPrefs((state) => state.grouping)
  const setGrouping = useSidebarPrefs((state) => state.setGrouping)
  const current = GROUPINGS.find((option) => option.value === grouping) ?? GROUPINGS[0]

  return (
    <div className="mt-4 flex h-7 shrink-0 items-center justify-between pr-2.5 pl-5">
      <h2 className="text-[11.5px] font-medium tracking-[0.01em] text-muted-foreground">Chats</h2>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="View options"
              title="View options"
              className="size-6 text-muted-foreground hover:bg-surface-hover hover:text-foreground aria-expanded:bg-surface-active aria-expanded:text-foreground [&_svg]:size-3.5"
            />
          }
        >
          <ListFilter aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="right" sideOffset={6} className="w-52">
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <span className="flex-1">Grouping</span>
              <span className="text-muted-foreground">{current.label}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-44">
              <DropdownMenuRadioGroup value={grouping} onValueChange={(value) => setGrouping(value as SessionGrouping)}>
                {GROUPINGS.map(({ value, label, icon: Icon }) => (
                  <DropdownMenuRadioItem key={value} value={value}>
                    <Icon className="text-muted-foreground" aria-hidden="true" />
                    {label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
