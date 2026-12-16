import type { ComponentType, SVGProps } from 'react'
import { GitMerge, GitPullRequestArrow, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import type { GitHubUser, PullRequestFile, PullRequestSource, PullRequestSummary } from '@/types'

type Icon = ComponentType<SVGProps<SVGSVGElement> & { strokeWidth?: number }>

/** How a pull request's state reads: GitHub's icon and color for it, and its name. */
export function pullRequestLook(pr: Pick<PullRequestSummary, 'state' | 'draft'>): {
  label: string
  Icon: Icon
  /** Text color of the icon and the label. */
  tone: string
  /** The pill behind the label on the PR page. */
  pill: string
} {
  if (pr.state === 'merged') {
    return { label: 'Merged', Icon: GitMerge, tone: 'text-merged', pill: 'bg-merged-subtle text-merged' }
  }
  if (pr.state === 'closed') {
    return {
      label: 'Closed',
      Icon: GitPullRequestClosed,
      tone: 'text-destructive',
      pill: 'bg-destructive-subtle text-destructive',
    }
  }
  if (pr.draft) {
    return {
      label: 'Draft',
      Icon: GitPullRequestDraft,
      tone: 'text-muted-foreground',
      pill: 'bg-control-fill text-muted-foreground',
    }
  }
  return { label: 'Open', Icon: GitPullRequestArrow, tone: 'text-success', pill: 'bg-success-subtle text-success' }
}

/** `cursor/vendor-pstack-skills-31cd` → `cursor/vendor…skills-31cd`: both ends of a long branch name matter. */
export function middleTruncate(text: string, max: number) {
  if (text.length <= max) return text
  const keep = max - 1
  const head = Math.ceil(keep / 2)
  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`
}

/** The name GitHub shows for an account: the login. */
export function userName(user: GitHubUser | null) {
  return user?.login || 'Someone'
}

/** A unified diff for one file, from GitHub's hunks. */
export function patchText(file: PullRequestFile) {
  const before = file.oldPath ?? file.path
  const from = file.status === 'added' ? '/dev/null' : `a/${before}`
  const to = file.status === 'deleted' ? '/dev/null' : `b/${file.path}`
  return `diff --git a/${before} b/${file.path}\n--- ${from}\n+++ ${to}\n${file.patch ?? ''}\n`
}

/** Where a chat's pull request came from, for the picker. */
export const SOURCE_LABEL: Record<PullRequestSource, string> = {
  created: 'Opened in this chat',
  pushed: 'From a branch this chat pushed',
  branch: 'On this chat’s branch',
  manual: 'Linked by hand',
}
