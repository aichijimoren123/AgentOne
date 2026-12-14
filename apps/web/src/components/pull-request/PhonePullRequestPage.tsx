import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  Copy,
  Ellipsis,
  ExternalLink,
  GitBranch,
  Link2,
  LoaderCircle,
  RotateCw,
} from 'lucide-react'
import { Markdown } from '@/components/chat/Markdown'
import { PhoneCircleButton } from '@/components/mobile/phone-controls'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useNow } from '@/hooks/use-now'
import {
  cachedPullRequest,
  usePullRequestDetail,
  usePullRequestFiles,
  useSessionPullRequest,
} from '@/hooks/use-pull-request'
import { formatCount } from '@/lib/changes'
import { copyText } from '@/lib/clipboard'
import { formatAge } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import type { PullRequestComment, PullRequestDetail, PullRequestSummary } from '@/types'
import { GitHubAvatar } from './GitHubAvatar'
import { middleTruncate, pullRequestLook, userName } from './pr-look'
import { PullRequestFileList } from './PullRequestFileList'

type Tab = 'overview' | 'discussion' | 'commits'

/** Past this height the description folds, with See More under it. */
const BODY_FOLD_PX = 320

/**
 * A chat's pull request on a phone (DESIGN.md → Phone → Pull request), pushed over the chat from View PR. A
 * top bar with Back, Open on GitHub and More; the state pill with the line counts and file count; the title
 * with its number; head → base; then Overview (the state card, who opened it, the description folded at
 * 320px, the files with their diffs), Discussion (comments and reviews), and Commits. Read-only.
 */
export function PhonePullRequestPage({ sessionId, onBack }: { sessionId: string; onBack: () => void }) {
  const { notify } = useChat()
  const summary = useSessionPullRequest(sessionId) ?? cachedPullRequest(sessionId) ?? null
  const number = summary?.number ?? null
  const { detail, error, loading, refresh } = usePullRequestDetail(sessionId, number)
  const files = usePullRequestFiles(sessionId, number)
  const [tab, setTab] = useState<Tab>('overview')
  const [scrolled, setScrolled] = useState(false)
  const pr: PullRequestSummary | null = detail ?? summary

  const copy = (text: string, message: string) =>
    void copyText(text)
      .then(() => notify(message))
      .catch(() => notify('Copy is not available here.'))

  return (
    <div
      data-phone-pr=""
      className="fixed inset-0 z-30 flex flex-col bg-background pb-[env(safe-area-inset-bottom,0px)]"
      role="region"
      aria-label={pr ? `Pull request #${pr.number}` : 'Pull request'}
    >
      <header
        className={cn(
          'flex shrink-0 items-center gap-1 border-b px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))] pb-1 transition-[border-color] duration-200',
          scrolled ? 'border-border-subtle' : 'border-transparent',
        )}
      >
        <PhoneCircleButton label="Back" onClick={onBack}>
          <ChevronLeft className="size-5" aria-hidden="true" />
        </PhoneCircleButton>
        <h1
          className={cn(
            'min-w-0 flex-1 truncate px-1.5 text-center text-headline text-foreground transition-opacity duration-200',
            scrolled ? 'opacity-100' : 'opacity-0',
          )}
          aria-hidden={!scrolled}
        >
          {pr ? `#${pr.number}` : ''}
        </h1>
        {pr ? (
          <PhoneCircleButton
            label="Open on GitHub"
            onClick={() => window.open(pr.url, '_blank', 'noopener,noreferrer')}
          >
            <Link2 className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger render={<PhoneCircleButton label="More" disabled={!pr} />}>
            <Ellipsis className="size-5" aria-hidden="true" />
          </DropdownMenuTrigger>
          {pr ? (
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem
                className={MENU_ITEM}
                onClick={() => window.open(pr.url, '_blank', 'noopener,noreferrer')}
              >
                <ExternalLink aria-hidden="true" />
                Open on GitHub
              </DropdownMenuItem>
              <DropdownMenuItem className={MENU_ITEM} onClick={() => copy(pr.url, 'Copied the link.')}>
                <Copy aria-hidden="true" />
                Copy Link
              </DropdownMenuItem>
              <DropdownMenuItem className={MENU_ITEM} onClick={() => copy(pr.headRefName, 'Copied the branch.')}>
                <GitBranch aria-hidden="true" />
                Copy Branch
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className={MENU_ITEM} onClick={refresh}>
                <RotateCw aria-hidden="true" />
                Refresh
              </DropdownMenuItem>
            </DropdownMenuContent>
          ) : null}
        </DropdownMenu>
      </header>
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 72)}
      >
        {!pr ? (
          <Note>
            {summary === null && !loading ? (
              'This chat’s branch has no pull request.'
            ) : (
              <LoaderCircle className="mx-auto size-5 animate-spin" aria-label="Loading" />
            )}
          </Note>
        ) : (
          <>
            <Header pr={pr} detail={detail} />
            <Tabs
              tab={tab}
              onTab={setTab}
              commits={detail?.commits.length ?? null}
              comments={detail?.discussion.length ?? null}
            />
            {!detail ? (
              <Note>
                {error ?? (
                  <LoaderCircle className="mx-auto size-5 animate-spin" aria-label="Loading the pull request" />
                )}
              </Note>
            ) : tab === 'overview' ? (
              <div role="tabpanel" aria-label="Overview">
                <div className="px-4">
                  <StateCard detail={detail} />
                  <Opener detail={detail} />
                  <Description body={detail.body} />
                </div>
                <div className="mx-4 mt-6 border-t border-border-subtle" />
                <div className="pt-4 pb-8">
                  <PullRequestFileList
                    files={files.files}
                    error={files.error}
                    count={detail.changedFiles}
                    url={detail.url}
                    onCopied={notify}
                  />
                </div>
              </div>
            ) : tab === 'discussion' ? (
              <Discussion detail={detail} />
            ) : (
              <Commits detail={detail} />
            )}
          </>
        )}
      </div>
    </div>
  )
}

const MENU_ITEM = 'gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70'

/** State pill, line counts and file count; the title with its number; head → base. */
function Header({ pr, detail }: { pr: PullRequestSummary; detail: PullRequestDetail | null }) {
  const look = pullRequestLook(pr)
  return (
    <div className="px-4 pt-2 pb-4">
      <div className="flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1 text-subhead">
        <span className={cn('rounded-full px-3 py-1', look.pill)}>{look.label}</span>
        {detail ? (
          <>
            <span className="tabular-nums">
              <span className="text-success">+{formatCount(detail.additions)}</span>
              <span className="text-destructive">−{formatCount(detail.deletions)}</span>
            </span>
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
            <span className="text-muted-foreground">
              {formatCount(detail.changedFiles)} {detail.changedFiles === 1 ? 'File' : 'Files'}
            </span>
          </>
        ) : null}
      </div>
      <h2 className="mt-3 text-title-2 font-semibold text-foreground [overflow-wrap:anywhere]">
        {pr.title} <span className="font-normal text-muted-foreground">#{pr.number}</span>
      </h2>
      <p className="mt-2 flex min-w-0 items-center gap-2 text-footnote text-muted-foreground">
        <span className="min-w-0 truncate" title={pr.headRefName}>
          {middleTruncate(pr.headRefName, 30)}
        </span>
        <ArrowRight className="size-3.5 shrink-0" aria-label="into" />
        <span className="shrink-0">{pr.baseRefName}</span>
      </p>
    </div>
  )
}

/** A segmented control: Overview, Discussion, Commits with their counts. */
function Tabs({
  tab,
  onTab,
  commits,
  comments,
}: {
  tab: Tab
  onTab: (tab: Tab) => void
  commits: number | null
  comments: number | null
}) {
  const items: { id: Tab; label: string; count: number | null }[] = [
    { id: 'overview', label: 'Overview', count: null },
    { id: 'discussion', label: 'Discussion', count: comments || null },
    { id: 'commits', label: 'Commits', count: commits },
  ]
  return (
    <div role="tablist" aria-label="Pull request" className="mx-4 mb-4 flex rounded-full">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          onClick={() => onTab(item.id)}
          className={cn(
            'flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-body transition-colors select-none active:duration-0',
            tab === item.id ? 'bg-control-fill text-foreground' : 'text-muted-foreground active:bg-foreground/8',
          )}
        >
          {item.label}
          {item.count !== null ? <span className="text-muted-foreground tabular-nums">{item.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

/** Where the pull request stands: merged by whom and when, closed, or open into its base. */
function StateCard({ detail }: { detail: PullRequestDetail }) {
  const now = useNow()
  let title: string
  let who: ReactNode = null
  let at: number | null = null
  let user = detail.author
  if (detail.state === 'merged') {
    title = 'PR Merged and Closed'
    user = detail.mergedBy ?? detail.author
    who = `Merged by ${userName(user)}`
    at = detail.mergedAt
  } else if (detail.state === 'closed') {
    title = 'PR Closed'
    who = 'Closed without merging'
    at = detail.closedAt
  } else {
    title = detail.draft ? 'Draft' : 'Open'
    who = detail.draft ? 'Not ready for review yet' : `Waiting to be merged into ${detail.baseRefName}`
    at = detail.createdAt
  }
  return (
    <section
      aria-label="Status"
      className="rounded-(--radius-card) border border-border bg-card px-4 py-3.5 shadow-(--shadow-card)"
    >
      <h3 className="text-body font-medium text-foreground">{title}</h3>
      <div className="mt-2.5 flex items-center gap-3">
        <GitHubAvatar user={user} size={28} />
        <div className="min-w-0">
          <p className="truncate text-subhead text-foreground">{who}</p>
          {at ? <p className="truncate text-footnote text-muted-foreground">{when(at, now)}</p> : null}
        </div>
      </div>
    </section>
  )
}

function Opener({ detail }: { detail: PullRequestDetail }) {
  return (
    <p className="mt-5 flex items-center gap-2.5 text-subhead text-muted-foreground">
      <GitHubAvatar user={detail.author} size={24} />
      <span className="min-w-0 truncate">
        <span className="text-foreground">{userName(detail.author)}</span> opened this PR
      </span>
    </p>
  )
}

/** The description as Markdown, folded at 320px with See More / See Less when it is longer. */
function Description({ body }: { body: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setLong(node.scrollHeight > BODY_FOLD_PX + 24)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [body])

  if (!body) return <p className="mt-4 text-body text-muted-foreground italic">No description provided.</p>
  const folded = long && !open
  return (
    <div className="mt-4">
      <div
        className={cn(
          'relative overflow-hidden',
          folded && '[mask-image:linear-gradient(to_bottom,black_70%,transparent)]',
        )}
        style={folded ? { maxHeight: BODY_FOLD_PX } : undefined}
      >
        <div ref={ref}>
          <Markdown text={body} />
        </div>
      </div>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="mt-2 flex min-h-11 items-center text-body text-muted-foreground transition-opacity select-none active:opacity-50 active:duration-0"
        >
          {open ? 'See Less' : 'See More'}
        </button>
      ) : null}
    </div>
  )
}

function Discussion({ detail }: { detail: PullRequestDetail }) {
  const now = useNow()
  if (detail.discussion.length === 0) {
    return (
      <div role="tabpanel" aria-label="Discussion">
        <Note>No comments yet.</Note>
        <GitHubFootnote url={detail.url} />
      </div>
    )
  }
  return (
    <div role="tabpanel" aria-label="Discussion" className="pb-8">
      <ol className="px-4">
        {detail.discussion.map((item) => (
          <li key={item.id} className="border-b border-border-subtle py-4 last:border-b-0">
            <p className="flex items-center gap-2.5 text-subhead text-muted-foreground">
              <GitHubAvatar user={item.author} size={24} />
              <span className="min-w-0 flex-1 truncate">
                <span className="text-foreground">{userName(item.author)}</span> {verdict(item)}
              </span>
              <span className="shrink-0 text-footnote">{age(item.createdAt, now)}</span>
            </p>
            {item.body ? (
              <div className="mt-2.5">
                <Markdown text={item.body} />
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      <GitHubFootnote url={detail.url} />
    </div>
  )
}

function verdict(item: PullRequestComment): ReactNode {
  if (item.kind === 'comment') return 'commented'
  if (item.reviewState === 'approved') return <span className="text-success">approved these changes</span>
  if (item.reviewState === 'changes_requested') return <span className="text-destructive">requested changes</span>
  if (item.reviewState === 'dismissed') return 'reviewed (dismissed)'
  return 'reviewed'
}

function GitHubFootnote({ url }: { url: string }) {
  return (
    <p className="px-4 pt-2 pb-8 text-center text-footnote text-muted-foreground">
      Comments on lines of code are on{' '}
      <a href={`${url}/files`} target="_blank" rel="noreferrer" className="text-accent-blue">
        GitHub
      </a>
      .
    </p>
  )
}

/** One row per commit, oldest first: the headline, then author, short hash and age; a tap opens it on GitHub. */
function Commits({ detail }: { detail: PullRequestDetail }) {
  const now = useNow()
  if (detail.commits.length === 0) {
    return (
      <div role="tabpanel" aria-label="Commits">
        <Note>No commits.</Note>
      </div>
    )
  }
  return (
    <div role="tabpanel" aria-label="Commits" className="px-4 pb-8">
      <ul className="overflow-hidden rounded-(--radius-card) border border-border bg-card">
        {detail.commits.map((commit) => (
          <li key={commit.oid} className="group">
            <a
              href={`${detail.url}/commits/${commit.oid}`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-3 pl-4 transition-colors select-none active:bg-foreground/12 active:duration-0"
            >
              <GitHubAvatar user={commit.author} size={28} />
              <span className="flex min-h-14 min-w-0 flex-1 flex-col justify-center border-b border-border-subtle py-2.5 pr-4 group-last:border-b-0">
                <span className="line-clamp-2 text-body text-foreground">{commit.headline}</span>
                <span className="truncate text-footnote text-muted-foreground">
                  {userName(commit.author)} · <span className="font-mono">{commit.oid.slice(0, 7)}</span> ·{' '}
                  {age(commit.authoredAt, now)}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <div className="px-6 py-12 text-center text-subhead text-muted-foreground">{children}</div>
}

/** "9h ago" */
function age(at: number, now: number) {
  const short = formatAge(at, now)
  return short === 'now' ? 'just now' : `${short} ago`
}

/** "9h ago · Dec 14, 2026, 3:51 PM" */
function when(at: number, now: number) {
  const date = new Date(at).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
  return `${age(at, now)} · ${date}`
}
