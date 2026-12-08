import type { ReactNode } from 'react'
import { File, FileText, GitCompareArrows, SquareTerminal } from 'lucide-react'
import { baseName } from '@/lib/file-language'
import { FileIcon } from '@/lib/file-icons'
import { currentPage, type PanelTab, type PanelTool } from '@/state/side-panel-store'

/**
 * What the panel's "+" offers, in order. `PANEL_TOOLS` is the same list of ids, and the store drops
 * a stored tab whose tool is not in it: a tool taken out here cannot come back on a reload.
 * Side Chat joins both when it exists.
 */
export const TOOLS: { id: PanelTool; label: string; icon: ReactNode }[] = [
  { id: 'files', label: 'File', icon: <FileText /> },
  { id: 'terminal', label: 'Terminal', icon: <SquareTerminal /> },
  { id: 'changes', label: 'Changes', icon: <GitCompareArrows /> },
]

/** A tab's title and icon: the file it shows, "Files" on the Files home, or the tool's name. */
export function tabLabel(tab: PanelTab): { title: string; icon: ReactNode } {
  if (tab.tool === 'files') {
    const page = currentPage(tab)
    if (page.kind === 'file') return { title: baseName(page.path), icon: <FileIcon name={baseName(page.path)} /> }
    return { title: 'Files', icon: <File /> }
  }
  const tool = TOOLS.find((item) => item.id === tab.tool)
  return { title: tool?.label ?? 'Tab', icon: tool?.icon }
}
