import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { PanelImperativeHandle } from 'react-resizable-panels'
import { ArrowLeft, ArrowRight, ChevronRight, Ellipsis, PanelRightClose, PanelRightOpen, Search } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { copyText } from '@/lib/clipboard'
import { useFileTree } from '@/state/file-tree-store'
import { currentPage, useSidePanel, type PanelTab, type ProjectPanel } from '@/state/side-panel-store'
import { useContainerWidth } from '@/hooks/use-container-width'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import type { PanelScope } from '@/api/endpoints'
import type { Project } from '@/types'
import { FileTree } from './FileTree'
import { FileViewer } from './FileViewer'
import { FilesHome } from './FilesHome'

const TREE_DEFAULT = 260
/** Page and tree floors that still fit side by side in the narrowest side panel (320px). */
const TREE_MIN = 140
const PAGE_MIN = 160
/** Below this the tab has no room for the tree beside the page, so it shows one at a time. */
const SIDE_BY_SIDE = 460

type FilesTabProps = {
  panelKey: string
  project: Project
  /** The project folder, or the worktree of the chat the panel follows (docs/plan/lody-m2.md). */
  scope: PanelScope
  /** That folder's path, for copying a file's full path. */
  rootPath: string
  panel: ProjectPanel
  tab: PanelTab
  /** Wide screens show the tree beside the page; narrow ones show one or the other. */
  isDesktop: boolean
}

/** A Files tab: back / forward and the path on top, the home or a file in the middle, the tree on the right. */
export function FilesTab({ panelKey, project, scope, rootPath, panel, tab, isDesktop }: FilesTabProps) {
  const store = useSidePanel()
  const scrollTo = useFileTree((state) => state.scrollTo)
  const [focusToken, setFocusToken] = useState(0)
  const [reloadToken, setReloadToken] = useState(0)
  const page = currentPage(tab)
  const filePath = page.kind === 'file' ? page.path : null
  // Phones, and a panel too narrow for two columns, have no room for both: the tree replaces the
  // page while it is open, and starts closed.
  const [panelWidth, panelRef] = useContainerWidth<HTMLDivElement>()
  const narrow = !isDesktop || panelWidth < SIDE_BY_SIDE
  const [phoneTree, setPhoneTree] = useState(false)
  const showTree = narrow ? phoneTree : panel.treeVisible
  const treeOnly = narrow && showTree
  const setShowTree = (visible: boolean) => (narrow ? setPhoneTree(visible) : store.setTreeVisible(panelKey, visible))

  function openFile(path: string, newTab: boolean) {
    store.openFile(panelKey, path, { newTab })
    if (narrow) setPhoneTree(false)
  }

  function revealFolder(path: string) {
    store.reveal(panelKey, path, true)
    if (narrow) setPhoneTree(true)
    scrollTo(panelKey, path)
  }

  function search() {
    store.goHome(panelKey)
    if (narrow) setPhoneTree(false)
    setFocusToken((n) => n + 1)
  }

  const absolute = (path: string) => `${rootPath.replace(/\/+$/, '')}/${path}`

  const main = treeOnly ? null : filePath ? (
    <FileViewer
      key={filePath}
      scope={scope}
      path={filePath}
      reloadToken={reloadToken}
      focus={page.kind === 'file' ? page.focus : undefined}
    />
  ) : (
    <FilesHome
      scope={scope}
      recents={panel.recents}
      focusToken={focusToken}
      onOpenFile={openFile}
      onRevealFolder={revealFolder}
    />
  )

  const tree = (
    <FileTree
      panelKey={panelKey}
      scope={scope}
      projectName={project.name}
      expanded={panel.expanded}
      activePath={filePath}
      onOpenFile={openFile}
      onToggleFolder={(path) => store.toggleFolder(panelKey, path)}
    />
  )

  return (
    <div ref={panelRef} className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-border-subtle px-2">
        <IconButton label="Back" disabled={tab.index === 0} onClick={() => store.back(panelKey)}>
          <ArrowLeft />
        </IconButton>
        <IconButton
          label="Forward"
          disabled={tab.index >= tab.history.length - 1}
          onClick={() => store.forward(panelKey)}
        >
          <ArrowRight />
        </IconButton>
        <div className="min-w-0 flex-1 pl-1">
          {filePath ? <Breadcrumbs path={filePath} onFolder={revealFolder} /> : null}
        </div>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger
              render={
                <DropdownMenuTrigger
                  render={
                    <button
                      type="button"
                      aria-label="More"
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground aria-expanded:bg-surface-hover [&_svg]:size-4"
                    />
                  }
                />
              }
            >
              <Ellipsis />
            </TooltipTrigger>
            <TooltipContent side="bottom">More</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem disabled={!filePath} onClick={() => filePath && void copyText(absolute(filePath))}>
              Copy Path
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!filePath} onClick={() => filePath && void copyText(filePath)}>
              Copy Relative Path
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!filePath} onClick={() => setReloadToken((n) => n + 1)}>
              Reload File
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconButton label="Search files" onClick={search}>
          <Search />
        </IconButton>
        <IconButton label={showTree ? 'Hide file tree' : 'Show file tree'} onClick={() => setShowTree(!showTree)}>
          {showTree ? <PanelRightClose /> : <PanelRightOpen />}
        </IconButton>
      </div>

      <div className="flex min-h-0 flex-1">
        {narrow ? (
          <NarrowPane showTree={showTree} tree={tree} main={main} />
        ) : (
          <TreeSplit main={main} tree={tree} visible={showTree} />
        )}
      </div>
    </div>
  )
}

/** Narrow layout: the file pushes in from the right; Back sends it back out to the right. */
function NarrowPane({ showTree, tree, main }: { showTree: boolean; tree: ReactNode; main: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const prev = useRef(showTree)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    if (prev.current === showTree) return
    const openingFile = prev.current && !showTree
    prev.current = showTree
    const reduced = prefersReducedMotion()
    const animation = node.animate(
      reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0.65, transform: openingFile ? 'translateX(28px)' : 'translateX(-28px)' },
            { opacity: 1, transform: 'none' },
          ],
      { duration: reduced ? 150 : 220, easing: reduced ? 'ease' : 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'both' },
    )
    animation.onfinish = () => animation.cancel()
  }, [showTree])
  return (
    <div ref={ref} className="min-w-0 flex-1">
      {showTree ? tree : main}
    </div>
  )
}

/** The page and the tree side by side, the tree's width dragged and remembered. */
function TreeSplit({ main, tree, visible }: { main: ReactNode; tree: ReactNode; visible: boolean }) {
  const treeRef = useRef<PanelImperativeHandle | null>(null)
  const treeWidth = useSidePanel((state) => state.treeWidth)
  const setTreeWidth = useSidePanel((state) => state.setTreeWidth)
  const [animating, setAnimating] = useState(false)
  const seen = useRef(false)
  const widthRef = useRef(treeWidth)
  useLayoutEffect(() => {
    widthRef.current = treeWidth
  }, [treeWidth])

  useLayoutEffect(() => {
    if (!seen.current) {
      seen.current = true
      if (!visible) treeRef.current?.collapse()
      return
    }
    const reduced = prefersReducedMotion()
    if (!reduced) setAnimating(true)
    const px = widthRef.current ?? TREE_DEFAULT
    const frame = requestAnimationFrame(() => {
      if (visible) treeRef.current?.resize(px)
      else treeRef.current?.collapse()
    })
    if (reduced) return () => cancelAnimationFrame(frame)
    const timer = window.setTimeout(() => setAnimating(false), 240)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [visible])

  return (
    <ResizablePanelGroup
      orientation="horizontal"
      data-tree-animating={animating ? 'true' : undefined}
      className="min-w-0 flex-1"
    >
      <ResizablePanel id="page" minSize={PAGE_MIN} style={{ overflow: 'hidden' }}>
        {main}
      </ResizablePanel>
      <ResizableHandle
        className="bg-border-subtle transition-colors after:w-2 data-[separator=active]:bg-ring/50 data-[separator=hover]:bg-border-strong"
        onDoubleClick={() => {
          treeRef.current?.resize(TREE_DEFAULT)
          setTreeWidth(null)
        }}
      />
      <ResizablePanel
        id="tree"
        collapsible
        collapsedSize={0}
        panelRef={treeRef}
        defaultSize={visible ? (treeWidth ?? TREE_DEFAULT) : 0}
        minSize={TREE_MIN}
        maxSize="50%"
        groupResizeBehavior="preserve-pixel-size"
        style={{ overflow: 'hidden' }}
        className="bg-background"
        onResize={(size, _id, previous) => {
          if (animating) return
          // Remember widths the user dragged to, not the first layout.
          if (previous && size.inPixels > 0) setTreeWidth(Math.round(size.inPixels))
        }}
      >
        <div className="h-full" style={{ width: treeWidth ?? TREE_DEFAULT }}>
          {tree}
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}

function Breadcrumbs({ path, onFolder }: { path: string; onFolder: (path: string) => void }) {
  const parts = path.split('/')
  const navRef = useRef<HTMLElement>(null)
  // A long path keeps the file name in view; the folders scroll off to the left.
  useEffect(() => {
    const nav = navRef.current
    if (nav) nav.scrollLeft = nav.scrollWidth
  }, [path])
  return (
    <nav
      ref={navRef}
      aria-label="File path"
      className="scrollbar-none flex min-w-0 items-center overflow-x-auto text-[13px]"
    >
      {parts.map((part, index) => {
        const last = index === parts.length - 1
        const folder = parts.slice(0, index + 1).join('/')
        return (
          <span key={folder} className="flex shrink-0 items-center">
            {last ? (
              <span className="px-1 text-foreground" aria-current="page">
                {part}
              </span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onFolder(folder)}
                  className="rounded px-1 text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
                >
                  {part}
                </button>
                <ChevronRight className="size-3 text-muted-foreground/60" />
              </>
            )}
          </span>
        )
      })}
    </nav>
  )
}
