import { useState } from 'react'
import { flushSync } from 'react-dom'
import { ChevronRight, GitPullRequestArrow } from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import { BottomSheet } from '@/components/common/BottomSheet'
import { MOBILE_PR_STATE, navigate, parseHashRoute, pullRequestRoutePath } from '@/hooks/use-hash-route'
import { primaryPullRequest, useSessionPullRequests } from '@/hooks/use-pull-request'
import { cn } from '@/lib/utils'
import type { SessionPullRequest } from '@/types'
import { SOURCE_LABEL, pullRequestLook } from './pr-look'

/**
 * Above the phone chat's composer, once the chat has a pull request (DESIGN.md → Phone → Pull request): the ones it
 * created, opened from a branch it pushed, on its branch, or linked by hand. One pull request: "View PR" with its
 * state's icon, and a tap pushes its page. Several: "N PRs", and a tap lists them in a picker sheet. Shown without a
 * GitHub token too (the page then offers to connect); nothing shows while there is none.
 */
export function ViewPrButton({ sessionId, className }: { sessionId: string; className?: string }) {
  const { data } = useSessionPullRequests(sessionId)
  const [picking, setPicking] = useState(false)
  const [sheetKey, setSheetKey] = useState(0)
  const items = data?.pullRequests ?? []
  if (items.length === 0) return null
  const primary = primaryPullRequest(items) as SessionPullRequest
  const many = items.length > 1
  const look = primary.summary ? pullRequestLook(primary.summary) : null
  const Icon = look?.Icon ?? GitPullRequestArrow

  function open(item: SessionPullRequest) {
    const route = parseHashRoute(window.location.hash)
    const hostId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
    const projectId = route.name === 'chat' ? route.projectId : undefined
    navigate(pullRequestRoutePath(sessionId, hostId, projectId, item.number), { state: MOBILE_PR_STATE })
  }

  return (
    <>
      <button
        type="button"
        onClick={() => (many ? setPicking(true) : open(primary))}
        aria-label={
          many
            ? `View ${items.length} pull requests`
            : `View pull request #${primary.number}${look ? `, ${look.label.toLowerCase()}` : ''}`
        }
        data-view-pr=""
        className={cn(
          'flex h-11 w-fit items-center gap-2 rounded-full border border-border bg-card pr-4 pl-3.5 text-body text-foreground shadow-(--shadow-card) transition-colors select-none active:bg-foreground/12 active:duration-0',
          className,
        )}
      >
        <Icon
          className={cn('size-5 shrink-0', look?.tone ?? 'text-muted-foreground')}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        {many ? `${items.length} PRs` : 'View PR'}
      </button>
      {many ? (
        <BottomSheet key={sheetKey} open={picking} onOpenChange={setPicking} title="Pull Requests">
          <ul aria-label="Pull requests of this chat" className="pb-2">
            {[...items].reverse().map((item) => (
              <PickerRow
                key={`${item.repo}#${item.number}`}
                item={item}
                onClick={() => {
                  // Remount closed synchronously so Base UI's 400ms backdrop exit does not sit in the View Transition snapshot.
                  flushSync(() => {
                    setPicking(false)
                    setSheetKey((n) => n + 1)
                  })
                  open(item)
                }}
              />
            ))}
          </ul>
        </BottomSheet>
      ) : null}
    </>
  )
}

/** A 56px row: the state's icon, the title (or the number without a token), and number · state · where it came from. */
function PickerRow({ item, onClick }: { item: SessionPullRequest; onClick: () => void }) {
  const look = item.summary ? pullRequestLook(item.summary) : null
  const Icon = look?.Icon ?? GitPullRequestArrow
  return (
    <li className="group">
      <button
        type="button"
        onClick={onClick}
        className="flex w-full items-center gap-3 pl-4 text-left transition-colors select-none active:bg-foreground/12 active:duration-0"
      >
        <Icon
          className={cn('size-5 shrink-0', look?.tone ?? 'text-muted-foreground')}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <span className="flex min-h-14 min-w-0 flex-1 items-center gap-2 border-b border-border-subtle py-2 pr-4 group-last:border-b-0">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body">{item.summary?.title ?? `Pull request #${item.number}`}</span>
            <span className="truncate text-footnote text-muted-foreground">
              #{item.number}
              {look ? ` · ${look.label}` : ''}
              {item.blocked ? ' · App not installed' : ''} · {SOURCE_LABEL[item.source]}
            </span>
          </span>
          <ChevronRight className="size-[18px] shrink-0 text-faint" strokeWidth={1.75} aria-hidden="true" />
        </span>
      </button>
    </li>
  )
}
