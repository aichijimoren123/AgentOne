import { currentTerminal } from '@/api/endpoints'
import { MOBILE_PR_STATE, navigate, parseHashRoute, pullRequestRoutePath } from '@/hooks/use-hash-route'
import { useSessionPullRequest } from '@/hooks/use-pull-request'
import { cn } from '@/lib/utils'
import { pullRequestLook } from './pr-look'

/**
 * Above the phone chat's composer, once the chat's branch has a pull request (DESIGN.md → Phone → Pull
 * request): a pill with the pull request's state icon and "View PR". A tap pushes the PR page over the chat,
 * with a history entry, so the system Back returns to the chat. Nothing shows while there is no pull request.
 */
export function ViewPrButton({ sessionId, className }: { sessionId: string; className?: string }) {
  const pr = useSessionPullRequest(sessionId)
  if (!pr) return null
  const { Icon, tone, label } = pullRequestLook(pr)

  function open() {
    const route = parseHashRoute(window.location.hash)
    const hostId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
    const projectId = route.name === 'chat' ? route.projectId : undefined
    navigate(pullRequestRoutePath(sessionId, hostId, projectId), { state: MOBILE_PR_STATE })
  }

  return (
    <button
      type="button"
      onClick={open}
      aria-label={`View pull request #${pr.number}, ${label.toLowerCase()}`}
      data-view-pr=""
      className={cn(
        'flex h-11 w-fit items-center gap-2 rounded-full border border-border bg-card pr-4 pl-3.5 text-body text-foreground shadow-(--shadow-card) transition-colors select-none active:bg-foreground/12 active:duration-0',
        className,
      )}
    >
      <Icon className={cn('size-5 shrink-0', tone)} strokeWidth={1.75} aria-hidden="true" />
      View PR
    </button>
  )
}
