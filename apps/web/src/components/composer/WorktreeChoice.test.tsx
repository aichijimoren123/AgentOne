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
      // The menu explains each choice; the phone's sheet keeps to the titles.
      if (phone) expect(fresh?.textContent).not.toContain('Uncommitted changes in the project folder stay there')
      else expect(fresh?.textContent).toContain('Uncommitted changes in the project folder stay there')
      fireEvent.click(fresh as HTMLElement)
      expect(onChange).toHaveBeenCalledWith(true)

      rerender(<WorktreeChoice branch="main" worktree onChange={onChange} />)
      expect(screen.getByRole('button', { name: /Work in: a new worktree from main/ }).textContent).toContain(
        'New worktree',
      )
    })
  }
})

describe('a new worktree from another branch', () => {
  test('phone: a second page lists the other branches, and choosing one starts the worktree there', async () => {
    screenIs(true)
    const onChange = mock<(worktree: boolean, base?: string) => void>(() => {})
    const loadBranches = mock(async () => ['main', 'feature/login', 'fix/typo'])
    const { rerender } = render(
      <WorktreeChoice branch="main" worktree={false} onChange={onChange} loadBranches={loadBranches} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Work in: main/ }))
    const list = await screen.findByRole('list', { name: 'Work in' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual(['Work on main', 'New worktree from main', 'New worktree from…'])
    // A hairline under each row but the last.
    for (const row of rows) expect(row.querySelector('.border-b.group-last\\:border-b-0')).not.toBeNull()

    fireEvent.click(within(list).getByRole('button', { name: /New worktree from…/ }))
    const branches = await screen.findByRole('list', { name: 'Branches' })
    expect(
      within(branches)
        .getAllByRole('button')
        .map((row) => row.textContent),
    ).toEqual(['feature/login', 'fix/typo'])
    fireEvent.click(within(branches).getByRole('button', { name: 'feature/login' }))
    expect(onChange).toHaveBeenLastCalledWith(true, 'feature/login')

    rerender(
      <WorktreeChoice branch="main" worktree base="feature/login" onChange={onChange} loadBranches={loadBranches} />,
    )
    const chip = screen.getByRole('button', { name: 'Work in: a new worktree from feature/login' })
    expect(chip.querySelector('.lucide-folder-git-2')).not.toBeNull()
    expect(chip.textContent).toBe('feature/login')
    fireEvent.click(chip)
    const chosen = await screen.findByRole('button', { name: /New worktree from feature\/login/ })
    expect(chosen.querySelector('.lucide-check')).not.toBeNull()
  })

  test('phone: Back returns to the choices, and a failed load says why', async () => {
    screenIs(true)
    const loadBranches = mock(async (): Promise<string[]> => {
      throw new Error('git is not installed')
    })
    render(<WorktreeChoice branch="main" worktree={false} onChange={() => {}} loadBranches={loadBranches} />)
    fireEvent.click(screen.getByRole('button', { name: /Work in: main/ }))
    fireEvent.click(await screen.findByRole('button', { name: /New worktree from…/ }))
    expect(await screen.findByText('git is not installed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('list', { name: 'Work in' })).toBeTruthy()
  })

  test('without a way to list branches, the sheet has only the two choices', async () => {
    screenIs(true)
    render(<WorktreeChoice branch="main" worktree={false} onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /Work in: main/ }))
    const list = await screen.findByRole('list', { name: 'Work in' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
  })

  test('desktop: a submenu lists the other branches', async () => {
    screenIs(false)
    const onChange = mock<(worktree: boolean, base?: string) => void>(() => {})
    const loadBranches = mock(async () => ['main', 'feature/login'])
    render(<WorktreeChoice branch="main" worktree={false} onChange={onChange} loadBranches={loadBranches} />)
    fireEvent.click(screen.getByRole('button', { name: /Work in: main/ }))
    const trigger = await screen.findByRole('menuitem', { name: /New worktree from…/ })
    fireEvent.click(trigger)
    const item = await screen.findByRole('menuitemradio', { name: 'feature/login' })
    expect(screen.queryByRole('menuitemradio', { name: /^main$/ })).toBeNull()
    fireEvent.click(item)
    expect(onChange).toHaveBeenLastCalledWith(true, 'feature/login')
  })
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
