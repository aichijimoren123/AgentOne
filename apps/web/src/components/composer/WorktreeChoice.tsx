import { useState } from 'react'
import { Check, ChevronDown, FolderGit2, GitBranch } from 'lucide-react'
import { BottomSheet } from '@/components/common/BottomSheet'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useMediaQuery } from '@/hooks/use-media-query'
import { copyText } from '@/lib/clipboard'
import { cn } from '@/lib/utils'
import type { Session } from '@/types'
import { worktreeCopies } from '@/lib/worktree'

/**
 * Where a chat works (docs/plan/lody-m2.md §4): in the project folder, on its checked-out branch, or
 * in a git worktree of its own, on a new branch made from it. The choice is made before the first
 * message; afterwards a worktree chat shows its branch.
 */

// A control, so it says so: a chevron after the branch, the hover wash on a fine pointer, and the press wash.
const chip =
  'relative inline-flex h-7 max-w-48 min-w-0 shrink-0 items-center gap-1 rounded-(--radius-control) pr-1.5 pl-1.5 font-mono text-[13px] text-muted-foreground transition-colors hoverable:hover:bg-surface-hover hoverable:hover:text-foreground active:bg-foreground/12 active:text-foreground active:duration-0 aria-expanded:bg-surface-active aria-expanded:text-foreground touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-2'

/** The chip's trailing chevron: the same as the project switcher's, so both read as things to press. */
function Chevron() {
  return <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
}

const UNCOMMITTED_NOTE = 'Uncommitted changes in the project folder stay there.'

/** The two places a new chat can work, as the menu and the sheet list them. */
function options(branch: string) {
  return [
    {
      worktree: false,
      icon: GitBranch,
      title: `Work on ${branch}`,
      description: 'In the project folder, with any other chat working there.',
    },
    {
      worktree: true,
      icon: FolderGit2,
      title: 'New worktree',
      description: `A branch of its own from ${branch}, in a separate folder. ${UNCOMMITTED_NOTE}`,
    },
  ]
}

/** Before a new chat's first message: the project folder's branch, or a new worktree from it. */
export function WorktreeChoice({
  branch,
  worktree,
  onChange,
}: {
  branch: string
  worktree: boolean
  onChange: (worktree: boolean) => void
}) {
  const isPhone = useMediaQuery('(max-width: 767px)')
  const [open, setOpen] = useState(false)
  const label = worktree ? `Work in: a new worktree from ${branch}` : `Work in: ${branch}`
  const face = (
    <>
      {worktree ? <FolderGit2 className="size-3.5 shrink-0" aria-hidden="true" /> : null}
      {worktree ? null : <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />}
      <span className="truncate">{worktree ? 'New worktree' : branch}</span>
      <Chevron />
    </>
  )

  if (isPhone) {
    return (
      <>
        <button
          type="button"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={chip}
          onClick={() => setOpen(true)}
        >
          {face}
        </button>
        <BottomSheet open={open} onOpenChange={setOpen} title="Work in">
          <ul className="space-y-1 py-1">
            {options(branch).map((option) => {
              const Icon = option.icon
              const selected = option.worktree === worktree
              return (
                <li key={String(option.worktree)}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setOpen(false)
                      onChange(option.worktree)
                    }}
                    className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors active:bg-foreground/12 active:duration-0"
                  >
                    <Icon className="size-[18px] shrink-0 text-foreground/70" aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-body">{option.title}</span>
                      <span className="text-footnote text-muted-foreground">{option.description}</span>
                    </span>
                    {selected ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
                  </button>
                </li>
              )
            })}
          </ul>
        </BottomSheet>
      </>
    )
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger render={<button type="button" aria-label={label} className={chip} />}>
        {face}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuRadioGroup value={worktree ? 'worktree' : 'folder'}>
          {options(branch).map((option) => {
            const Icon = option.icon
            return (
              <DropdownMenuRadioItem
                key={String(option.worktree)}
                value={option.worktree ? 'worktree' : 'folder'}
                onClick={() => onChange(option.worktree)}
                className="items-start gap-2.5 py-2"
              >
                <Icon className="mt-0.5 text-foreground/70" aria-hidden="true" />
                <span className="flex min-w-0 flex-col">
                  <span>{option.title}</span>
                  <span className="text-[12px] text-muted-foreground">{option.description}</span>
                </span>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

async function copyOrFalse(text: string) {
  try {
    await copyText(text)
    return true
  } catch {
    return false
  }
}

/** A chat in its own worktree: its branch, opening a menu of things to copy. */
export function WorktreeLabel({
  session,
  copy = copyOrFalse,
}: {
  session: Session
  copy?: (text: string) => Promise<boolean>
}) {
  const [copied, setCopied] = useState<string | null>(null)
  const branch = session.worktree?.branch
  if (!branch) return null

  async function choose(label: string, text: string) {
    const ok = await copy(text)
    setCopied(ok ? label : null)
    if (ok) window.setTimeout(() => setCopied((current) => (current === label ? null : current)), 1500)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`Worktree branch ${branch}`}
            title={`This chat works in its own worktree, on ${branch}`}
            className={chip}
          />
        }
      >
        <FolderGit2 className="size-3.5 shrink-0" aria-hidden="true" />
        <span className={cn('truncate', copied && 'text-foreground')}>{copied ? 'Copied' : branch}</span>
        <Chevron />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {worktreeCopies(session).map((item) => (
          <DropdownMenuItem key={item.label} onClick={() => void choose(item.label, item.text)}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Above the composer when the chat's worktree folder is gone. Nothing can be sent until it is back. */
export function WorktreeMissing({
  branch,
  restoring,
  onRestore,
}: {
  branch: string
  restoring: boolean
  onRestore: () => void
}) {
  return (
    <div
      role="alert"
      className="mb-2 flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-[13px] text-muted-foreground max-md:text-subhead"
    >
      <FolderGit2 className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        This chat’s worktree is gone. Restore it from <span className="font-mono">{branch}</span> to keep working.
      </span>
      <button
        type="button"
        disabled={restoring}
        onClick={onRestore}
        className="shrink-0 rounded-full bg-control-fill px-3 py-1 text-foreground transition-colors active:bg-foreground/12 active:duration-0 disabled:opacity-50"
      >
        {restoring ? 'Restoring…' : 'Restore'}
      </button>
    </div>
  )
}
