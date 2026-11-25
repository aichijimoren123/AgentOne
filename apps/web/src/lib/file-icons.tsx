import type { ReactNode } from 'react'
import { Atom, Braces, CodeXml, Cog, File, Folder, FolderOpen, GitFork, Hash, Image, Lock, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Small file-type icons for the side panel's file tree, tabs and lists. Hand-made so they need no
 * icon theme: lucide glyphs in the colours editors use, and a few text badges.
 */

const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif'])

function Badge({ text, className }: { text: string; className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-flex w-4 shrink-0 justify-center font-sans text-[9px] font-bold tracking-tight', className)}
    >
      {text}
    </span>
  )
}

function Npm() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0">
      <path d="M2.5 2.5h11v11h-3v-8h-2.5v8h-5.5z" fill="#cb3837" />
    </svg>
  )
}

function Bun() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0">
      <ellipse cx="8" cy="8.6" rx="6" ry="5.2" fill="#f2a83b" />
      <circle cx="6" cy="8.4" r="0.9" fill="#3b2a1a" />
      <circle cx="10" cy="8.4" r="0.9" fill="#3b2a1a" />
      <path d="M7 10.2q1 .8 2 0" stroke="#3b2a1a" strokeWidth="0.8" fill="none" strokeLinecap="round" />
    </svg>
  )
}

function Prettier() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0" fill="#ea5e9a">
      <rect x="3" y="2.5" width="6" height="1.6" rx="0.8" />
      <rect x="3" y="5.5" width="8" height="1.6" rx="0.8" />
      <rect x="3" y="8.5" width="4" height="1.6" rx="0.8" />
      <rect x="3" y="11.5" width="2" height="1.6" rx="0.8" />
      <rect x="9" y="8.5" width="3" height="1.6" rx="0.8" opacity="0.6" />
    </svg>
  )
}

function iconFor(name: string): ReactNode {
  const lower = name.toLowerCase()
  const dot = lower.lastIndexOf('.')
  const ext = dot > 0 ? lower.slice(dot + 1) : ''

  if (lower === 'package.json' || lower === 'package-lock.json' || lower === '.npmrc') return <Npm />
  if (lower === 'bun.lock' || lower === 'bun.lockb' || lower === 'bunfig.toml') return <Bun />
  if (lower.startsWith('.prettier')) return <Prettier />
  if (lower === '.gitignore' || lower === '.gitattributes' || lower === '.gitmodules') {
    return <GitFork className="text-[#f05133]" />
  }
  if (lower === '.env' || lower.startsWith('.env.') || lower === '.editorconfig') {
    return <Cog className="text-foreground/60" />
  }
  if (/^vite(st)?\.config\./.test(lower)) return <Zap className="fill-[#a855f7] text-[#a855f7]" />
  if (ext === 'tsx' || ext === 'jsx') return <Atom className="text-[#0ea5a4]" />
  if (ext === 'ts' || ext === 'mts' || ext === 'cts') return <Badge text="TS" className="text-[#3178c6]" />
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return <Badge text="JS" className="text-[#c9a400]" />
  if (ext === 'md' || ext === 'mdx') return <Badge text="M↓" className="text-foreground/55" />
  if (ext === 'json' || ext === 'jsonc' || ext === 'json5') return <Braces className="text-[#e8a33d]" />
  if (ext === 'css' || ext === 'scss' || ext === 'less') return <Hash className="text-[#3b82f6]" />
  if (ext === 'html' || ext === 'htm' || ext === 'xml' || ext === 'svg' || ext === 'vue' || ext === 'svelte') {
    return <CodeXml className="text-[#3b82f6]" />
  }
  if (ext === 'py') return <Badge text="PY" className="text-[#3776ab]" />
  if (ext === 'rs') return <Badge text="RS" className="text-[#b7410e]" />
  if (ext === 'go') return <Badge text="GO" className="text-[#00add8]" />
  if (ext === 'sh' || ext === 'bash' || ext === 'zsh') return <Badge text="$_" className="text-foreground/55" />
  if (ext === 'yml' || ext === 'yaml' || ext === 'toml' || ext === 'ini') return <Cog className="text-foreground/45" />
  if (ext === 'lock') return <Lock className="text-foreground/45" />
  if (IMAGE.has(ext)) return <Image className="text-[#a855f7]" />
  return <File className="text-foreground/55" />
}

/** A file's icon by name; folders get an open or closed folder. */
export function FileIcon({
  name,
  kind = 'file',
  open = false,
}: {
  name: string
  kind?: 'dir' | 'file'
  open?: boolean
}) {
  const icon =
    kind === 'dir' ? (
      open ? (
        <FolderOpen className="text-foreground/60" />
      ) : (
        <Folder className="text-foreground/60" />
      )
    ) : (
      iconFor(name)
    )
  return (
    <span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center [&>svg]:size-[15px]">
      {icon}
    </span>
  )
}
