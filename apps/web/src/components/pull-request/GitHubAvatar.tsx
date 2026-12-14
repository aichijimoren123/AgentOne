import { useState } from 'react'
import { cn } from '@/lib/utils'
import type { GitHubUser } from '@/types'

/**
 * A GitHub account's picture, from github.com (`<login>.png`), in a circle; the first letter on Control Fill
 * when there is no picture (a bot, no network).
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
  const [failed, setFailed] = useState<string | null>(null)
  const style = { width: size, height: size }
  const showImage = login && failed !== login && /^[\w-]+$/.test(login)
  if (showImage) {
    return (
      <img
        src={`https://github.com/${encodeURIComponent(login)}.png?size=${size * 3}`}
        alt=""
        aria-hidden="true"
        loading="lazy"
        style={style}
        onError={() => setFailed(login)}
        className={cn('shrink-0 rounded-full bg-control-fill object-cover ring-1 ring-border', className)}
      />
    )
  }
  const letter = (user?.name || login || '?').slice(0, 1).toUpperCase()
  return (
    <span
      aria-hidden="true"
      style={{ ...style, fontSize: Math.round(size * 0.45) }}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full bg-control-fill font-medium text-muted-foreground',
        className,
      )}
    >
      {letter}
    </span>
  )
}
