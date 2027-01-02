import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, FolderGit2, GitBranch, GitBranchPlus } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { Sheet } from '@/components/common/Sheet'
import { PhoneCircleButton } from '@/components/mobile/phone-controls'
import { PhoneSearchField } from '@/components/mobile/phone-form'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useMediaQuery } from '@/hooks/use-media-query'
import { copyText } from '@/lib/clipboard'
import { cn } from '@/lib/utils'
import type { Session } from '@/types'
import { worktreeCopies } from '@/lib/worktree'
import { PhoneRow } from './PhoneRow'
import { contextChip } from './context-chip'

/**
 * Where a chat works (docs/plan/lody-m2.md §4): in the project folder, on its checked-out branch, or
 * in a git worktree of its own, on a new branch made from that branch or from another local one. The
 * choice is made before the first message; afterwards a worktree chat shows its branch.
 */

/** The chip's trailing chevron: the same as the project switcher's, so both read as things to press. */
function Chevron() {
  return <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
}

const UNCOMMITTED_NOTE = 'Uncommitted changes in the project folder stay there.'

/** The two places a new chat can work, as the menu and the sheet list them. The menu adds the descriptions. */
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

/** Past this many branches the phone's list gets a search field. */
const SEARCH_AFTER = 6

/**
 * The project's other local branches, loaded each time the choice opens (they change outside the app).
 * `null` while loading. A newer load wins over one still on its way.
 */
function useOtherBranches(load: (() => Promise<string[]>) | undefined, current: string) {
  const [branches, setBranches] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  useEffect(
    () => () => {
      latest.current++
    },
    [],
  )
  const refresh = useCallback(() => {
    if (!load) return
    const request = ++latest.current
    setBranches(null)
    setError(null)
    load()
      .then((list) => {
        if (request === latest.current) setBranches(list.filter((name) => name !== current))
      })
      .catch((reason: unknown) => {
        if (request !== latest.current) return
        setBranches([])
        setError(errorMessage(reason, 'Could not list the branches.'))
      })
  }, [load, current])
  return { branches, error, refresh }
}

/**
 * Before a new chat's first message: the project folder's branch, a new worktree from it, or — with
 * `loadBranches` — a new worktree from another local branch (`base`).
 */
export function WorktreeChoice({
  branch,
  worktree,
  base = null,
  onChange,
  loadBranches,
}: {
  branch: string
  worktree: boolean
  /** The branch the new worktree starts from when it is not `branch`. */
  base?: string | null
  onChange: (worktree: boolean, base?: string) => void
  loadBranches?: () => Promise<string[]>
}) {
  const isPhone = useMediaQuery('(max-width: 767px)')
  const [open, setOpen] = useState(false)
  // The phone sheet's page and search: each opening starts on the first page.
  const [page, setPage] = useState<'choice' | 'branches'>('choice')
  const [query, setQuery] = useState('')
  const from = worktree ? (base ?? branch) : null
  const { branches, error, refresh } = useOtherBranches(loadBranches, branch)
  function changeOpen(next: boolean) {
    if (next) {
      setPage('choice')
      setQuery('')
      refresh()
    }
    setOpen(next)
  }
  const label = from ? `Work in: a new worktree from ${from}` : `Work in: ${branch}`
  const face = (
    <>
      {worktree ? <FolderGit2 className="size-3.5 shrink-0" aria-hidden="true" /> : null}
      {worktree ? null : <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />}
      {/* From another branch: that branch's name after the worktree icon, as a worktree chat shows its own. */}
      <span className="truncate">{worktree ? (base ?? 'New worktree') : branch}</span>
      <Chevron />
    </>
  )

  if (isPhone) {
    return (
      <>
        <button
          type="button"
          aria-label={label}
          title={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={cn(contextChip, 'font-mono')}
          onClick={() => changeOpen(true)}
        >
          {face}
        </button>
        <PhoneWorktreeSheet
          open={open}
          onOpenChange={setOpen}
          page={page}
          onPageChange={setPage}
          query={query}
          onQueryChange={setQuery}
          branch={branch}
          worktree={worktree}
          base={base}
          branches={loadBranches ? branches : undefined}
          error={error}
          onChange={onChange}
        />
      </>
    )
  }

  const value = !worktree ? 'folder' : base ? 'base' : 'worktree'
  return (
    <DropdownMenu open={open} onOpenChange={changeOpen}>
      <DropdownMenuTrigger
        render={<button type="button" aria-label={label} title={label} className={cn(contextChip, 'font-mono')} />}
      >
        {face}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuRadioGroup value={value}>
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
        {loadBranches ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="gap-2.5 py-2">
                <GitBranchPlus className="text-foreground/70" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">New worktree from…</span>
                {base && worktree ? (
                  <span className="max-w-28 truncate font-mono text-[12px] text-muted-foreground">{base}</span>
                ) : null}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-80 w-64 overflow-y-auto">
                {branches === null ? (
                  <p className="px-2 py-1.5 text-sm text-muted-foreground">Loading branches…</p>
                ) : branches.length === 0 ? (
                  <p className="px-2 py-1.5 text-sm text-muted-foreground">{error ?? 'No other branches.'}</p>
                ) : (
                  <DropdownMenuRadioGroup value={worktree && base ? base : ''}>
                    {branches.map((name) => (
                      <DropdownMenuRadioItem
                        key={name}
                        value={name}
                        onClick={() => onChange(true, name)}
                        className="font-mono text-[13px]"
                      >
                        <GitBranch className="text-foreground/70" aria-hidden="true" />
                        <span className="truncate">{name}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The phone's Work in sheet (DESIGN.md → Phone → Composer): plain rows with a hairline under each but the
 * last, no descriptions. "New worktree from…" pushes a second page in the same sheet listing the other
 * local branches, with Back; past six of them a search field sits on top.
 */
function PhoneWorktreeSheet({
  open,
  onOpenChange,
  page,
  onPageChange: setPage,
  query,
  onQueryChange: setQuery,
  branch,
  worktree,
  base,
  branches,
  error,
  onChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  page: 'choice' | 'branches'
  onPageChange: (page: 'choice' | 'branches') => void
  query: string
  onQueryChange: (query: string) => void
  branch: string
  worktree: boolean
  base: string | null
  /** Absent when this project cannot list branches; `null` while they load. */
  branches: string[] | null | undefined
  error: string | null
  onChange: (worktree: boolean, base?: string) => void
}) {
  const needle = query.trim().toLowerCase()
  const visible = useMemo(
    () => (branches ?? []).filter((name) => !needle || name.toLowerCase().includes(needle)),
    [branches, needle],
  )

  function choose(nextWorktree: boolean, nextBase?: string) {
    onOpenChange(false)
    if (nextBase) onChange(nextWorktree, nextBase)
    else onChange(nextWorktree)
  }

  if (page === 'branches') {
    const searchable = (branches?.length ?? 0) > SEARCH_AFTER
    return (
      <Sheet
        open={open}
        onOpenChange={onOpenChange}
        title="New Worktree From"
        leading={
          <PhoneCircleButton label="Back" onClick={() => setPage('choice')}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
        }
        header={
          searchable ? (
            <PhoneSearchField value={query} onChange={setQuery} placeholder="Search" label="Search branches" />
          ) : undefined
        }
      >
        {branches === null ? (
          <p className="px-sheet py-6 text-center text-subhead text-muted-foreground">Loading branches…</p>
        ) : visible.length === 0 ? (
          <p className="px-sheet py-6 text-center text-subhead text-muted-foreground">
            {error ?? (needle ? `No branches match “${query.trim()}”.` : 'No other branches.')}
          </p>
        ) : (
          <ul aria-label="Branches" className="px-sheet-list py-1">
            {visible.map((name) => (
              <PhoneRow
                key={name}
                icon={GitBranch}
                title={name}
                mono
                selected={worktree && base === name}
                onClick={() => choose(true, name)}
              />
            ))}
          </ul>
        )}
      </Sheet>
    )
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Work in">
      <ul aria-label="Work in" className="px-sheet-list py-1">
        {options(branch).map((option) => (
          <PhoneRow
            key={String(option.worktree)}
            icon={option.icon}
            title={option.worktree ? `New worktree from ${branch}` : option.title}
            selected={option.worktree === worktree && !base}
            onClick={() => choose(option.worktree)}
          />
        ))}
        {branches === undefined ? null : (
          <PhoneRow
            icon={GitBranchPlus}
            title={worktree && base ? 'New worktree from' : 'New worktree from…'}
            value={worktree && base ? base : undefined}
            selected={worktree && base ? true : undefined}
            opensPage
            onClick={() => setPage('branches')}
          />
        )}
      </ul>
    </Sheet>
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
            className={cn(contextChip, 'font-mono')}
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

/** Above the composer when the chat's worktree folder is gone. The next message brings it back; Restore does it now. */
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
        This chat’s worktree is gone. Your next message checks it out again from{' '}
        <span className="font-mono">{branch}</span>.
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
