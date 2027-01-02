import type { ChatContextValue } from '@/state/chat-context'
import { Clock, Folder, ListFilter } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTouchUi } from '@/hooks/use-touch-ui'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
export function SessionListHeader({ native }: { native?: ChatContextValue['native'] }) {
  const grouping = useSidebarPrefs((state) => state.grouping)
  const setGrouping = useSidebarPrefs((state) => state.setGrouping)
  const touchUi = useTouchUi()
  const current = GROUPINGS.find((option) => option.value === grouping) ?? GROUPINGS[0]

  const options = (
    <DropdownMenuRadioGroup value={grouping} onValueChange={(value) => setGrouping(value as SessionGrouping)}>
      {GROUPINGS.map(({ value, label, icon: Icon }) => (
        <DropdownMenuRadioItem key={value} value={value} className="touch:min-h-11">
          <Icon className="text-muted-foreground" aria-hidden="true" />
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )

  return (
    <div className="mt-4 flex h-7 shrink-0 touch:h-11 items-center justify-between pr-2.5 pl-4.5">
      <h2 className="text-[15px] font-medium text-muted-foreground md:text-sm md:font-normal">
        {native?.loading ? 'Updating chats…' : 'Chats'}
      </h2>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="View options"
              title="View options"
              data-touch-icon=""
              className="size-6 touch:size-11 text-muted-foreground hover:bg-surface-hover hover:text-foreground active:bg-surface-active active:duration-0 active:text-foreground aria-expanded:bg-surface-active aria-expanded:text-foreground [&_svg]:size-3.5"
            />
          }
        >
          <ListFilter aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side={touchUi ? 'bottom' : 'right'} sideOffset={6} className="w-52">
          {touchUi ? (
            options
          ) : (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <span className="flex-1">Grouping</span>
                <span className="text-muted-foreground">{current.label}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-44">{options}</DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {native?.hidden ? (
            <DropdownMenuItem onClick={native.restore}>Restore hidden chats ({native.hidden})</DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
