import { afterEach, expect, test } from 'bun:test'
import { cleanup, render } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PanelTab } from '@/state/side-panel-store'
import { PanelTabs } from './PanelTabs'

const realScrollIntoView = Element.prototype.scrollIntoView

afterEach(() => {
  cleanup()
  Element.prototype.scrollIntoView = realScrollIntoView
})

/**
 * On a phone the panel slides in with its tabs already there. `scrollIntoView` on the active tab scrolled the panel's
 * own frame along with the strip and left the whole page 48px off, its Back button out of sight.
 */
test('bringing the active tab into view never scrolls anything but the strip', () => {
  let calls = 0
  Element.prototype.scrollIntoView = () => {
    calls += 1
  }
  const tabs: PanelTab[] = ['a.ts', 'b.ts'].map((path) => ({
    id: path,
    tool: 'files',
    history: [{ kind: 'file', path }],
    index: 0,
  }))
  const view = (active: string) => (
    <TooltipProvider>
      <PanelTabs
        tabs={tabs}
        activeTabId={active}
        onActivate={() => {}}
        onClose={() => {}}
        onOpenTool={() => {}}
        maximized={false}
        onToggleMaximize={() => {}}
        onCollapse={() => {}}
      />
    </TooltipProvider>
  )
  const { rerender } = render(view('a.ts'))
  const strip = document.querySelector<HTMLElement>('[role="tablist"]')!
  const tab = document.querySelector<HTMLElement>('[data-tab-id="b.ts"]')!
  Object.defineProperties(strip, { clientWidth: { value: 100 } })
  Object.defineProperties(tab, { offsetLeft: { value: 80 }, offsetWidth: { value: 72 } })
  rerender(view('b.ts'))
  expect(strip.scrollLeft).toBe(52)
  expect(calls).toBe(0)
})
