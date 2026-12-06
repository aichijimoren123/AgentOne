import { afterEach, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { openTurnReview } from '@/lib/open-turn-review'
import { panelKey, useSidePanel } from '@/state/side-panel-store'
import { FilesChangedCard } from './FilesChangedCard'

afterEach(() => {
  cleanup()
})

test('Review and a filename open Changes on that turn', () => {
  const opened: (string | undefined)[] = []
  render(
    <FilesChangedCard
      changes={{
        id: 'turn-1',
        prompt: 'Edit notes',
        createdAt: 1,
        files: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }],
      }}
      onReview={(path) => opened.push(path)}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  fireEvent.click(screen.getByRole('button', { name: 'a.ts' }))
  expect(opened).toEqual([undefined, 'src/a.ts'])

  let panelOpened = false
  window.addEventListener('agent-desk:open-side-panel', () => {
    panelOpened = true
  })
  openTurnReview({
    terminalId: null,
    projectId: 'project-review',
    sessionId: 'sess-1',
    turnId: 'turn-1',
    path: 'src/a.ts',
  })
  const tab = useSidePanel
    .getState()
    .projects[panelKey(null, 'project-review')]?.tabs.find((item) => item.tool === 'changes')
  expect(tab?.changes).toMatchObject({
    mode: 'turn',
    sessionId: 'sess-1',
    turnId: 'turn-1',
    focus: { path: 'src/a.ts' },
  })
  expect(panelOpened).toBe(true)
})
