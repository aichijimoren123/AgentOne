import { useEffect, useRef, useState } from 'react'
import { GitPullRequestArrow } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { navigate } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { sheetPageFor, useSettingsSheet } from '@/state/settings-sheet'

const GLYPHS =
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン0123456789ABCDEFHIMNTUVWXYZ*+=.:'

/** Faint, slowly falling glyph columns behind the empty state. Respects reduced motion. */
function GlyphRain() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const cell = 18
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let width = 0
    let height = 0
    let columns: { y: number; speed: number; length: number }[] = []
    let grid: string[][] = []
    let frame = 0
    let raf = 0

    const pick = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]

    function resize() {
      const dpr = window.devicePixelRatio || 1
      const rect = canvas!.getBoundingClientRect()
      width = rect.width
      height = rect.height
      canvas!.width = Math.round(width * dpr)
      canvas!.height = Math.round(height * dpr)
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0)
      const cols = Math.ceil(width / cell)
      const rows = Math.ceil(height / cell)
      grid = Array.from({ length: cols }, () => Array.from({ length: rows }, pick))
      columns = Array.from({ length: cols }, () => ({
        y: Math.random() * rows * 2 - rows,
        speed: 0.05 + Math.random() * 0.12,
        length: 6 + Math.random() * 18,
      }))
    }

    function draw() {
      const color = getComputedStyle(canvas!).color
      ctx!.clearRect(0, 0, width, height)
      ctx!.font = `13px ui-monospace, SFMono-Regular, Menlo, monospace`
      ctx!.textAlign = 'center'
      ctx!.textBaseline = 'middle'
      ctx!.fillStyle = color
      const rows = Math.ceil(height / cell)
      columns.forEach((col, x) => {
        for (let row = 0; row < rows; row++) {
          const dist = col.y - row
          if (dist < 0 || dist > col.length) continue
          const alpha = dist < 1 ? 0.55 : 0.32 * (1 - dist / col.length)
          if (alpha <= 0.02) continue
          ctx!.globalAlpha = alpha
          // Mirrored glyphs read as "code" without being legible text.
          ctx!.save()
          ctx!.translate(x * cell + cell / 2, row * cell + cell / 2)
          ctx!.scale(-1, 1)
          ctx!.fillText(grid[x][row], 0, 0)
          ctx!.restore()
        }
        if (!reduceMotion) {
          col.y += col.speed
          if (col.y - col.length > rows) {
            col.y = -Math.random() * rows * 0.5
            col.speed = 0.05 + Math.random() * 0.12
          }
          if (Math.random() < 0.02) grid[x][Math.floor(Math.random() * rows)] = pick()
        }
      })
      ctx!.globalAlpha = 1
    }

    function loop() {
      frame++
      if (frame % 2 === 0) draw()
      raf = requestAnimationFrame(loop)
    }

    resize()
    draw()
    if (!reduceMotion) raf = requestAnimationFrame(loop)
    const observer = new ResizeObserver(() => {
      resize()
      draw()
    })
    observer.observe(canvas)
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full text-foreground/60 [mask-image:radial-gradient(ellipse_at_center,transparent_18%,black_60%)]"
    />
  )
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

function GitLabMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#E24329" d="m12 22.1 4.4-13.6H7.6z" />
      <path fill="#FC6D26" d="M12 22.1 7.6 8.5H1.4z" />
      <path fill="#FCA326" d="M1.4 8.5.1 12.6c-.1.4 0 .8.3 1L12 22.1z" />
      <path fill="#E24329" d="M1.4 8.5h6.2L4.9.3c-.1-.4-.7-.4-.9 0z" />
      <path fill="#FC6D26" d="m12 22.1 4.4-13.6h6.2z" />
      <path fill="#FCA326" d="m22.6 8.5 1.3 4.1c.1.4 0 .8-.3 1L12 22.1z" />
      <path fill="#E24329" d="M22.6 8.5h-6.2L19.1.3c.1-.4.7-.4.9 0z" />
    </svg>
  )
}

/** Code review landing page: connect a Git host before reviews can run. GitHub opens Settings → GitHub. */
export function CodeReviewView() {
  const [pending, setPending] = useState<string | null>(null)
  const isPhone = useMediaQuery('(max-width: 767px)')
  const comingSoon = (host: string) => setPending(host)
  // On a phone Settings is a sheet over this page; on a computer it is a page of its own.
  const setUpGitHub = () =>
    isPhone ? useSettingsSheet.getState().show(sheetPageFor('github')) : navigate('/settings/github')

  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
      <GlyphRain />
      <div className="relative flex flex-col items-center px-6 text-center">
        <div className="mb-6 flex size-16 items-center justify-center rounded-2xl bg-background shadow-(--shadow-card) ring-1 ring-border/60">
          <GitPullRequestArrow className="size-8" strokeWidth={2.25} />
        </div>
        <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-foreground font-stretch-normal">
          Code review
        </h1>
        <p className="mt-3 text-[15px] text-foreground/80">Review code, catch issues, and make fixes with your agent</p>
        <div className="mt-6 flex w-[220px] flex-col gap-2.5">
          <Button size="lg" className="h-11 rounded-full text-[15px] [&_svg]:size-4" onClick={setUpGitHub}>
            <GitHubMark />
            Set up GitHub
          </Button>
          <Button
            size="lg"
            variant="secondary"
            className="h-11 rounded-full text-[15px] [&_svg]:size-4"
            onClick={() => comingSoon('GitLab')}
          >
            <GitLabMark />
            Set up GitLab (beta)
          </Button>
        </div>
        <p aria-live="polite" className="mt-4 h-5 text-[13px] text-muted-foreground">
          {pending ? `${pending} integration is coming soon.` : null}
        </p>
      </div>
    </div>
  )
}
