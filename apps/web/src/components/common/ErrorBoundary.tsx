import { Component, type ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isChunkLoadError } from '@/lib/lazy'
import { cn } from '@/lib/utils'

type ErrorBoundaryProps = {
  children: ReactNode
  /** Classes for the failure notice, so it fills the same box `children` would have. */
  className?: string
}

type ErrorBoundaryState = { failed: false } | { failed: true; error: unknown }

/**
 * Catches a render or load failure below it and shows {@link LoadFailed} in its place. Without one, React
 * unmounts the whole app and a single failed chunk leaves a white page. Once failed it stays failed: give it
 * a `key` (e.g. the tab id) so a different subject starts over, or reload.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { failed: true, error }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <LoadFailed error={this.state.error} className={this.props.className} />
  }
}

/**
 * What a failed part of the page shows. A chunk that failed to download almost always means the hub was
 * updated while the page was open, so it says that; either way Reload is what fixes it.
 */
export function LoadFailed({ error, className }: { error: unknown; className?: string }) {
  const updated = isChunkLoadError(error)
  return (
    <div
      role="alert"
      className={cn('flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center', className)}
    >
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground max-md:text-body">
          {updated ? 'Agent Desk was updated' : 'Something went wrong'}
        </p>
        <p className="text-sm text-muted-foreground max-md:text-subhead">
          {updated
            ? 'Reload to get the new version.'
            : 'This part of the page stopped working. Reloading usually fixes it.'}
        </p>
      </div>
      {/* 44pt touch target on phones (HIG). */}
      <Button
        variant="outline"
        className="max-md:h-11 max-md:px-4 max-md:text-body"
        onClick={() => window.location.reload()}
      >
        <RotateCw />
        Reload
      </Button>
    </div>
  )
}
