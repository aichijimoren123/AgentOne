import { afterEach, describe, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { Session } from '@/types'
import { mergeCommand } from '@/lib/worktree'
import { WorktreeChoice, WorktreeLabel, WorktreeMissing } from './WorktreeChoice'

/**
 * A chat in a git worktree of its own (docs/plan/lody-m2.md §4). A new chat chooses between the
 * project folder's branch and a new worktree; a chat that has one shows its branch, with its name, a
 * merge command and its folder to copy; a worktree that is gone says so and can be restored.
 */

const realMatchMedia = window.matchMedia

function screenIs(phone: boolean) {
  window.matchMedia = (query: string) =>
    ({
      matches: phone && (query.includes('max-width: 767px') || query.includes('coarse')),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

afterEach(() => {
  cleanup()
  window.matchMedia = realMatchMedia
})

const session = {
  id: 's1',
  projectId: 'p1',
  projectName: 'App',
  projectSlug: 'app',
  workspacePath: '/Users/me/.agentone/worktrees/app/abcdef12',
  projectPath: '/Users/me/code/my app',
  title: 'Fix it',
  status: 'settled',
  createdAt: 1,
  updatedAt: 1,
  wakeEnabled: true,
  approvalMode: 'ask',
  lastWakeAt: null,
  runKind: null,
  preview: null,
  worktree: { branch: 'desk/abcdef12', baseRef: 'main', baseCommit: 'abc1234', missing: false },
} as Session

describe('choosing where a new chat works', () => {
  for (const phone of [false, true]) {
    test(`${phone ? 'phone' : 'desktop'}: the project folder’s branch, or a new worktree from it`, async () => {
      screenIs(phone)
      const onChange = mock<(worktree: boolean) => void>(() => {})
      const { rerender } = render(<WorktreeChoice branch="main" worktree={false} onChange={onChange} />)
      const button = screen.getByRole('button', { name: /Work in: main/ })
      expect(button.textContent).toContain('main')
      fireEvent.click(button)

      const options = await screen.findAllByRole(phone ? 'button' : 'menuitemradio', { name: /main|worktree/i })
      const current = options.find((option) => /Work on main/.test(option.textContent ?? ''))
      const fresh = options.find((option) => /New worktree/.test(option.textContent ?? ''))
      expect(current?.getAttribute(phone ? 'aria-pressed' : 'aria-checked')).toBe('true')
      expect(fresh?.textContent).toContain('Uncommitted changes in the project folder stay there')
      fireEvent.click(fresh as HTMLElement)
      expect(onChange).toHaveBeenCalledWith(true)

      rerender(<WorktreeChoice branch="main" worktree onChange={onChange} />)
      expect(screen.getByRole('button', { name: /Work in: a new worktree from main/ }).textContent).toContain(
        'New worktree',
      )
    })
  }
})

describe('the branch chip reads as a control', () => {
  for (const phone of [false, true]) {
    test(`${phone ? 'phone' : 'desktop'}: a chevron after the branch, and a press wash`, () => {
      screenIs(phone)
      render(<WorktreeChoice branch="main" worktree={false} onChange={() => {}} />)
      const button = screen.getByRole('button', { name: /Work in: main/ })
      expect(button.querySelector('.lucide-chevron-down')).not.toBeNull()
      expect(button.className).toContain('active:bg-foreground/12')
    })
  }
})

describe('a chat in its own worktree', () => {
  test('shows its branch, and copies its name, a merge command and its folder', async () => {
    screenIs(false)
    const copy = mock<(text: string) => Promise<boolean>>(async () => true)
    render(<WorktreeLabel session={session} copy={copy} />)
    fireEvent.click(screen.getByRole('button', { name: /Worktree branch desk\/abcdef12/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy branch name' }))
    expect(copy).toHaveBeenLastCalledWith('desk/abcdef12')

    fireEvent.click(screen.getByRole('button', { name: /Worktree branch desk\/abcdef12/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy merge command' }))
    expect(copy).toHaveBeenLastCalledWith("cd '/Users/me/code/my app' && git merge --squash desk/abcdef12")

    fireEvent.click(screen.getByRole('button', { name: /Worktree branch desk\/abcdef12/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy worktree path' }))
    expect(copy).toHaveBeenLastCalledWith('/Users/me/.agentone/worktrees/app/abcdef12')
  })

  test('the merge command quotes only a path that needs it', () => {
    expect(mergeCommand('/Users/me/code/app', 'desk/abcdef12')).toBe(
      'cd /Users/me/code/app && git merge --squash desk/abcdef12',
    )
    expect(mergeCommand("/tmp/it's here", 'desk/x')).toBe("cd '/tmp/it'\\''s here' && git merge --squash desk/x")
  })

  test('a worktree that is gone says so, and Restore brings it back', () => {
    const onRestore = mock(() => {})
    render(<WorktreeMissing branch="desk/abcdef12" restoring={false} onRestore={onRestore} />)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('This chat’s worktree is gone')
    fireEvent.click(within(alert).getByRole('button', { name: 'Restore' }))
    expect(onRestore).toHaveBeenCalledTimes(1)
  })
})
