import { useState } from 'react'
import { cn } from '@/lib/utils'
import type { GitHubUser } from '@/types'

/**
 * A GitHub account's picture in a circle, from the avatar URL GitHub gave; the first letter on Control Fill when
 * there is none (a commit author with no GitHub account) or it does not load.
 */
export function GitHubAvatar({
  user,
  size = 24,
  className,
}: {
  user: GitHubUser | null
  size?: number
  className?: string
}) {
  const login = user?.login ?? ''
  const src = avatarSource(user, size)
  const [failed, setFailed] = useState<string | null>(null)
  const style = { width: size, height: size }
  if (src && failed !== src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        loading="lazy"
        style={style}
        onError={() => setFailed(src)}
        className={cn('shrink-0 rounded-full bg-control-fill object-cover ring-1 ring-border', className)}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      style={{ ...style, fontSize: Math.round(size * 0.45) }}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full bg-control-fill font-medium text-muted-foreground',
        className,
      )}
    >
      {(login || '?').slice(0, 1).toUpperCase()}
    </span>
  )
}

function avatarSource(user: GitHubUser | null, size: number) {
  if (!user?.avatarUrl) return null
  try {
    const url = new URL(user.avatarUrl)
    url.searchParams.set('s', String(size * 3))
    return url.toString()
  } catch {
    return null
  }
}
