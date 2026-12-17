import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  Unlink,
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
import { playContentEnter, useSlidingIndicator } from '@/hooks/use-sliding-indicator'
import {
  cachedPullRequests,
  primaryPullRequest,
  usePullRequestDetail,
  usePullRequestFiles,
  useSessionPullRequests,
} from '@/hooks/use-pull-request'
import { PhoneConfirmSheet } from '@/components/mobile/phone-form'
import { useMediaQuery } from '@/hooks/use-media-query'
import { navigate } from '@/hooks/use-hash-route'
import { sheetPageFor, useSettingsSheet } from '@/state/settings-sheet'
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

const TAB_ORDER: Record<Tab, number> = { overview: 0, discussion: 1, commits: 2 }

/** Past this height the description folds, with See More under it. */
const BODY_FOLD_PX = 320

/**
 * A chat's pull request on a phone (DESIGN.md → Phone → Pull request), pushed over the chat from View PR. A
 * top bar with Back, Open on GitHub and More; the state pill with the line counts and file count; the title
 * with its number; head → base; then Overview (the state card, who opened it, the description folded at
 * 320px, the files with their diffs), Discussion (comments and reviews), and Commits. Read-only on GitHub; More can
 * remove the pull request from the chat. `number` picks one of the chat's pull requests; null is its main one.
 * Without a GitHub token the page shows the number and offers Connect GitHub and Open on GitHub.
 */
export function PhonePullRequestPage({
  sessionId,
  number,
  onBack,
}: {
  sessionId: string
  number: number | null
  onBack: () => void
}) {
  const { notify } = useChat()
  const { data: fresh, unlink, refresh: refreshList } = useSessionPullRequests(sessionId)
  const data = fresh ?? cachedPullRequests(sessionId)
  const items = data?.pullRequests ?? []
  const item = (number ? items.find((entry) => entry.number === number) : primaryPullRequest(items)) ?? null
  const summary = item?.summary ?? null
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [removing, setRemoving] = useState(false)
  const { detail, error, loading, refresh } = usePullRequestDetail(sessionId, summary)
  const files = usePullRequestFiles(sessionId, summary)
  const [tab, setTab] = useState<Tab>('overview')
  const [scrolled, setScrolled] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const prevTabRef = useRef<Tab>('overview')
  const pr: PullRequestSummary | null = detail ?? summary
  const url = pr?.url ?? item?.url ?? null
  const supportsViewTransition = typeof document !== 'undefined' && 'startViewTransition' in document

  useLayoutEffect(() => {
    const prev = prevTabRef.current
    prevTabRef.current = tab
    if (prev === tab || !detail) return
    playContentEnter(panelRef.current, TAB_ORDER[tab] > TAB_ORDER[prev] ? 1 : -1)
  }, [tab, detail])

  const copy = (text: string, message: string) =>
    void copyText(text)
      .then(() => notify(message))
      .catch(() => notify('Copy is not available here.'))

  return (
    <div
      data-phone-pr=""
      className={cn(
        'fixed inset-0 z-30 flex flex-col bg-background pb-[env(safe-area-inset-bottom,0px)]',
        !supportsViewTransition &&
          'transition-[transform,opacity] duration-[450ms] ease-(--ease-continuity) starting:translate-x-full motion-reduce:duration-150 motion-reduce:starting:translate-x-0 motion-reduce:starting:opacity-0',
      )}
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
        {url ? (
          <PhoneCircleButton label="Open on GitHub" onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>
            <Link2 className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger render={<PhoneCircleButton label="More" disabled={!url} />}>
            <Ellipsis className="size-5" aria-hidden="true" />
          </DropdownMenuTrigger>
          {url ? (
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem className={MENU_ITEM} onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>
                <ExternalLink aria-hidden="true" />
                Open on GitHub
              </DropdownMenuItem>
              <DropdownMenuItem className={MENU_ITEM} onClick={() => copy(url, 'Copied the link.')}>
                <Copy aria-hidden="true" />
                Copy Link
              </DropdownMenuItem>
              {pr ? (
                <DropdownMenuItem className={MENU_ITEM} onClick={() => copy(pr.headRefName, 'Copied the branch.')}>
                  <GitBranch aria-hidden="true" />
                  Copy Branch
                </DropdownMenuItem>
              ) : null}
              {pr ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className={MENU_ITEM} onClick={refresh}>
                    <RotateCw aria-hidden="true" />
                    Refresh
                  </DropdownMenuItem>
                </>
              ) : null}
              {item ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="gap-3 [&_svg]:size-[18px]"
                    variant="destructive"
                    onClick={() => setConfirmRemove(true)}
                  >
                    <Unlink aria-hidden="true" />
                    Remove from Chat
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          ) : null}
        </DropdownMenu>
      </header>
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 72)}
      >
        {!pr ? (
          item?.blocked ? (
            <NotInstalled
              number={item.number}
              repo={item.repo}
              url={item.url}
              installUrl={item.blocked.installUrl}
              onBack={refreshList}
            />
          ) : item && data?.unavailable ? (
            <NotConnected number={item.number} repo={item.repo} url={item.url} reason={data.unavailable} />
          ) : (
            <Note>
              {data && !item ? (
                'This chat has no pull request.'
              ) : item && data && !loading ? (
                'GitHub could not show this pull request.'
              ) : (
                <LoaderCircle className="mx-auto size-5 animate-spin" aria-label="Loading" />
              )}
            </Note>
          )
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
            ) : (
              <div ref={panelRef}>
                {tab === 'overview' ? (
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
              </div>
            )}
          </>
        )}
      </div>
      {item ? (
        <PhoneConfirmSheet
          open={confirmRemove}
          onOpenChange={setConfirmRemove}
          message={`#${item.number} will no longer show in this chat. The pull request stays on GitHub.`}
          action="Remove from Chat"
          busy={removing}
          onConfirm={() => {
            setRemoving(true)
            void unlink(item)
              .then(() => {
                setConfirmRemove(false)
                onBack()
              })
              .catch(() => notify('Could not remove the pull request from this chat.'))
              .finally(() => setRemoving(false))
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * The GitHub App is not installed on the pull request's repository, so GitHub will not show it (§4.6). Install
 * opens GitHub in a new tab; coming back to the page asks again, so the pull request shows once it is installed.
 */
function NotInstalled({
  number,
  repo,
  url,
  installUrl,
  onBack,
}: {
  number: number
  repo: string
  url: string
  installUrl: string | null
  onBack: () => void
}) {
  const back = useRef(onBack)
  useLayoutEffect(() => {
    back.current = onBack
  })
  useLayoutEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') back.current()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  return (
    <div className="px-4 pt-2 pb-8">
      <h2 className="text-title-2 font-semibold text-foreground">
        Pull request <span className="font-normal text-muted-foreground">#{number}</span>
      </h2>
      <p className="mt-2 text-footnote text-muted-foreground">{repo}</p>
      <section className="mt-6 rounded-(--radius-card) border border-border bg-card px-4 py-4 shadow-(--shadow-card)">
        <p className="text-body text-foreground">Agent Desk can’t see {repo} yet.</p>
        <p className="mt-1 text-subhead text-muted-foreground">
          Install the GitHub App on this repository to see the pull request here. Choose only the repositories you want;
          this page checks again when you come back.
        </p>
        <div className="mt-4 flex flex-col gap-2">
          {installUrl ? (
            <a
              href={installUrl}
              target="_blank"
              rel="noreferrer"
              className="flex h-11 items-center justify-center rounded-full bg-accent-blue text-body font-semibold text-white transition-colors select-none active:bg-accent-blue/80 active:duration-0"
            >
              Install on {repo}
            </a>
          ) : null}
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="flex h-11 items-center justify-center rounded-full border border-border text-body text-foreground transition-colors select-none active:bg-foreground/12 active:duration-0"
          >
            Open on GitHub
          </a>
        </div>
      </section>
    </div>
  )
}

/**
 * Without a GitHub token: the number and repository the transcript gave, why the rest is missing, Connect GitHub
 * (Settings → GitHub; a sheet on a phone) and Open on GitHub.
 */
function NotConnected({ number, repo, url, reason }: { number: number; repo: string; url: string; reason: string }) {
  const isPhone = useMediaQuery('(max-width: 767px)')
  const connect = () =>
    isPhone ? useSettingsSheet.getState().show(sheetPageFor('github')) : navigate('/settings/github')
  return (
    <div className="px-4 pt-2 pb-8">
      <h2 className="text-title-2 font-semibold text-foreground">
        Pull request <span className="font-normal text-muted-foreground">#{number}</span>
      </h2>
      <p className="mt-2 text-footnote text-muted-foreground">{repo}</p>
      <section className="mt-6 rounded-(--radius-card) border border-border bg-card px-4 py-4 shadow-(--shadow-card)">
        <p className="text-body text-foreground">{reason}</p>
        <p className="mt-1 text-subhead text-muted-foreground">
          With GitHub connected, its state, description, files, discussion and commits show here.
        </p>
        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            onClick={connect}
            className="flex h-11 items-center justify-center rounded-full bg-accent-blue text-body font-semibold text-white transition-colors select-none active:bg-accent-blue/80 active:duration-0"
          >
            Connect GitHub
          </button>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="flex h-11 items-center justify-center rounded-full border border-border text-body text-foreground transition-colors select-none active:bg-foreground/12 active:duration-0"
          >
            Open on GitHub
          </a>
        </div>
      </section>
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
  const listRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useSlidingIndicator({
    containerRef: listRef,
    activeKey: tab,
    layoutKey: `${commits ?? ''}:${comments ?? ''}`,
    selector: '[role="tab"][aria-selected="true"]',
  })
  const items: { id: Tab; label: string; count: number | null }[] = [
    { id: 'overview', label: 'Overview', count: null },
    { id: 'discussion', label: 'Discussion', count: comments || null },
    { id: 'commits', label: 'Commits', count: commits },
  ]
  return (
    <div ref={listRef} role="tablist" aria-label="Pull request" className="relative mx-4 mb-4 flex rounded-full">
      <div
        ref={indicatorRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 z-0 rounded-full bg-control-fill opacity-0"
      />
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          onClick={() => onTab(item.id)}
          className={cn(
            'relative z-1 flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-body transition-colors select-none active:duration-0',
            tab === item.id ? 'text-foreground' : 'text-muted-foreground active:bg-foreground/8',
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
