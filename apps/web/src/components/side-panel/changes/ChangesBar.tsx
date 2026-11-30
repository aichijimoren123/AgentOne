import type { ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  Columns2,
  Ellipsis,
  FileSearch,
  GitBranch,
  ArrowRight,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Rows3,
  Space,
  WrapText,
} from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { formatCount, MODE_LABELS } from '@/lib/changes'
import { cn } from '@/lib/utils'
import { useChangesPrefs } from '@/state/changes-prefs'
import type { ChangesView } from '@/state/side-panel-store'
import type { ChangeList, TurnChanges } from '@/types'

type ChangesBarProps = {
  view: ChangesView
  list: ChangeList | null
  /** The chat's turns that wrote files, newest first, for the Turns submenu. Empty without a chat. */
  turns: TurnChanges[]
  /** `turn` mode needs a chat; without one the turn entries are disabled. */
  hasChat: boolean
  onView: (view: ChangesView) => void
  onRefresh: () => void
  onFind: () => void
  onExpandAll: (expanded: boolean) => void
  allExpanded: boolean
}

/**
 * The Changes tab's top bar: which changes (Last Turn, a turn, Uncommitted, Unstaged, Staged, Branch),
 * their line totals, the branch, and the view's tools on the right ending with Show / Hide files.
 */
export function ChangesBar({
  view,
  list,
  turns,
  hasChat,
  onView,
  onRefresh,
  onFind,
  onExpandAll,
  allExpanded,
}: ChangesBarProps) {
  const prefs = useChangesPrefs()
  const git = list?.git ? list : null
  const latestTurn = turns[0]?.id
  const showingTurn = view.mode === 'turn' ? (view.turnId && view.turnId !== 'last' ? view.turnId : latestTurn) : null
  const modeLabel =
    view.mode === 'turn' && showingTurn && showingTurn !== latestTurn
      ? `Turn ${turns.length - turns.findIndex((turn) => turn.id === showingTurn)}`
      : MODE_LABELS[view.mode]

  return (
    <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border-subtle pr-2 pl-2">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] text-foreground transition-colors hover:bg-surface-hover aria-expanded:bg-surface-hover"
            />
          }
        >
          {modeLabel}
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          <ModeItem
            label="Last Turn"
            checked={view.mode === 'turn' && showingTurn === latestTurn}
            disabled={!hasChat}
            onClick={() => onView({ mode: 'turn', sessionId: view.sessionId, turnId: 'last' })}
          />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={turns.length === 0} className="h-8">
              Turns
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-80 w-72 overflow-y-auto">
              {turns.map((turn, index) => (
                <DropdownMenuItem
                  key={turn.id}
                  className="h-8 gap-2"
                  onClick={() => onView({ mode: 'turn', sessionId: view.sessionId, turnId: turn.id })}
                >
                  <span className="w-5 shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
                    {turns.length - index}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{turn.prompt}</span>
                  {showingTurn === turn.id ? <Check className="size-3.5" /> : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          {(['uncommitted', 'unstaged', 'staged'] as const).map((mode) => (
            <ModeItem
              key={mode}
              label={MODE_LABELS[mode]}
              checked={view.mode === mode}
              onClick={() => onView({ mode, sessionId: view.sessionId })}
            />
          ))}
          <DropdownMenuSeparator />
          <ModeItem
            label="Branch"
            checked={view.mode === 'branch'}
            onClick={() => onView({ mode: 'branch', sessionId: view.sessionId })}
          />
        </DropdownMenuContent>
      </DropdownMenu>

      {git ? (
        <span className="shrink-0 text-[12.5px] tabular-nums">
          <span className="text-success">+{formatCount(git.additions)}</span>{' '}
          <span className="text-destructive">−{formatCount(git.deletions)}</span>
        </span>
      ) : null}

      {git?.branch ? (
        <span
          className="ml-1 flex h-7 min-w-0 items-center gap-1.5 rounded-full border border-border px-2.5 text-[12px] text-foreground/80"
          title={view.mode === 'branch' && git.base ? `${git.branch} compared with ${git.base}` : git.branch}
        >
          <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{git.branch}</span>
          {view.mode === 'branch' && git.base ? (
            <>
              <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">{git.base}</span>
            </>
          ) : null}
        </span>
      ) : null}

      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label="More"
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground aria-expanded:bg-surface-hover [&_svg]:size-4"
              />
            }
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="h-8">
                Layout
                <span className="ml-auto pl-3 text-[12px] text-muted-foreground">
                  {prefs.layout === 'split' ? 'Split' : 'Unified'}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-36">
                <ModeItem
                  label="Unified"
                  checked={prefs.layout === 'unified'}
                  onClick={() => prefs.set({ layout: 'unified' })}
                />
                <ModeItem
                  label="Split"
                  checked={prefs.layout === 'split'}
                  onClick={() => prefs.set({ layout: 'split' })}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <ToggleItem
              label="Ignore Whitespace"
              checked={prefs.ignoreWhitespace}
              onChange={(ignoreWhitespace) => prefs.set({ ignoreWhitespace })}
            />
            <ToggleItem label="Word Wrap" checked={prefs.wordWrap} onChange={(wordWrap) => prefs.set({ wordWrap })} />
            <DropdownMenuSeparator />
            <DropdownMenuItem className="h-8" onClick={onFind}>
              Find in Changes
              <DropdownMenuShortcut>⌘F</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem className="h-8" onClick={() => onExpandAll(!allExpanded)}>
              {allExpanded ? 'Collapse All' : 'Expand All'}
            </DropdownMenuItem>
            <DropdownMenuItem className="h-8" onClick={onRefresh}>
              Refresh Changes
              <DropdownMenuShortcut>⌘R</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconButton label="Find in Changes" shortcut="⌘F" onClick={onFind}>
          <FileSearch />
        </IconButton>
        <IconButton label="Refresh Changes" shortcut="⌘R" onClick={onRefresh}>
          <RefreshCw />
        </IconButton>
        <Toggle
          label={prefs.wordWrap ? 'Word wrap is on' : 'Word wrap is off'}
          active={prefs.wordWrap}
          onClick={() => prefs.set({ wordWrap: !prefs.wordWrap })}
        >
          <WrapText />
        </Toggle>
        <Toggle
          label={prefs.ignoreWhitespace ? 'Whitespace changes hidden' : 'Whitespace changes shown'}
          active={prefs.ignoreWhitespace}
          onClick={() => prefs.set({ ignoreWhitespace: !prefs.ignoreWhitespace })}
        >
          <Space />
        </Toggle>
        <IconButton
          label={prefs.layout === 'split' ? 'Split view (switch to unified)' : 'Unified view (switch to split)'}
          onClick={() => prefs.set({ layout: prefs.layout === 'split' ? 'unified' : 'split' })}
        >
          {prefs.layout === 'split' ? <Columns2 /> : <Rows3 />}
        </IconButton>
        <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
        <Toggle
          label={prefs.treeVisible ? 'Hide files' : 'Show files'}
          active={prefs.treeVisible}
          onClick={() => prefs.set({ treeVisible: !prefs.treeVisible })}
        >
          {prefs.treeVisible ? <PanelRightClose /> : <PanelRightOpen />}
        </Toggle>
      </div>
    </div>
  )
}

function ModeItem({
  label,
  checked,
  disabled,
  onClick,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <DropdownMenuItem className="h-8" disabled={disabled} onClick={onClick}>
      {label}
      {checked ? <Check className="ml-auto size-3.5" /> : null}
    </DropdownMenuItem>
  )
}

function ToggleItem({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <DropdownMenuItem className="h-8" closeOnClick={false} onClick={() => onChange(!checked)}>
      {label}
      <Switch checked={checked} className="pointer-events-none ml-auto" tabIndex={-1} aria-hidden="true" />
    </DropdownMenuItem>
  )
}

/** An icon button that stays highlighted while its setting is on. */
function Toggle({
  label,
  active,
  onClick,
  children,
}: {
  label: string
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <IconButton
      label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(active && 'bg-surface-active text-foreground hover:bg-surface-active')}
    >
      {children}
    </IconButton>
  )
}
