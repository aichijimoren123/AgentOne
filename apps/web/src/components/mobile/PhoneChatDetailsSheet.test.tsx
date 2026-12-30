import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Project, Session } from '@/types'
import { PhoneChatBar } from './PhoneChatBar'

/*
 * The phone chat page's More (DESIGN.md → Phone → Chat details): View details opens a sheet with where the chat
 * works (branch, worktree folder, merge command) and its info; Rename, Fork chat and Delete chat sit beside it.
 */

const project: Project = {
  id: 'p1',
  name: 'AgentOne',
  slug: 'agentone',
  workspacePath: '/work/agentone',
  createdAt: 1,
  branch: 'main',
}

const inFolder: Session = {
  id: 's1',
  projectId: 'p1',
  projectName: 'AgentOne',
  projectSlug: 'agentone',
  workspacePath: '/work/agentone',
  projectPath: '/work/agentone',
  title: 'Phone composer motion',
  status: 'settled',
  createdAt: Date.now() - 2 * 86_400_000,
  updatedAt: Date.now() - 41 * 60_000,
  wakeEnabled: true,
  approvalMode: 'auto',
  lastWakeAt: null,
  runKind: null,
}

const inWorktree: Session = {
  ...inFolder,
  workspacePath: '/data/worktrees/agentone/cwbw2yi6',
  worktree: { branch: 'desk/cwbw2yi6', baseRef: 'main', baseCommit: '0ff5f55abc', missing: false },
}

let writes: string[] = []

beforeEach(() => {
  writes = []
  window.history.pushState(null, '', 'http://localhost:3000/#/w/p1/s/s1')
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => void writes.push(text) },
  })
})

afterEach(async () => {
  cleanup()
  await new Promise((resolve) => setTimeout(resolve, 20))
})

function renderBar(session: Session, overrides: Partial<ChatContextValue> = {}) {
  const renameSession = mock(async (_id: string, _title: string) => {})
  const deleteSession = mock(async (_id: string) => {})
  const forkChat = mock(async () => {})
  const onBack = mock(() => {})
  const chat = {
    projects: [project],
    activeSession: session,
    activeSessionId: session.id,
    startNewChat: () => {},
    renameSession,
    deleteSession,
    forkChat,
    notify: () => {},
    ...overrides,
  } as unknown as ChatContextValue
  const terminals = {
    hub: true,
    current: { id: 'host-1', label: 'Studio Mac', online: true },
    terminals: [],
  } as unknown as TerminalContextValue
  render(
    <TerminalContext.Provider value={terminals}>
      <ChatContext.Provider value={chat}>
        <PhoneChatBar onBack={onBack} onOpenTools={() => {}} />
      </ChatContext.Provider>
    </TerminalContext.Provider>,
  )
  return { renameSession, deleteSession, forkChat, onBack }
}

async function openMore(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  fireEvent.click(await screen.findByRole('menuitem', { name }))
}

/** The browser's Back to an entry: the state below, then popstate (happy-dom's history.back() does neither). */
function systemBackTo(state: Record<string, unknown> | null) {
  act(() => {
    window.history.replaceState(state, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })
}

test('More lists View details first, then Fork chat, New chat, Tools, and Delete chat', async () => {
  renderBar(inFolder)
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  await screen.findByRole('menuitem', { name: 'View details' })
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    'View details',
    'Fork chat',
    'New chat',
    'Tools',
    'Delete chat',
  ])
})

test('View details of a worktree chat shows its branch, worktree folder and merge command, each copyable', async () => {
  renderBar(inWorktree)
  await openMore('View details')
  const sheet = await screen.findByRole('dialog', { name: 'Details' })
  expect(within(sheet).getByRole('heading', { name: 'Phone composer motion' })).toBeTruthy()
  await waitFor(() => expect(window.history.state).toMatchObject({ chatDetailsSheet: 1 }))

  const where = within(sheet).getByRole('list', { name: 'Where It Works' })
  expect(where.textContent).toContain('desk/cwbw2yi6')
  expect(where.textContent).toContain('Source · Worktree')
  expect(where.textContent).toContain('/data/worktrees/agentone/cwbw2yi6')
  expect(where.textContent).toContain('cd /work/agentone && git merge --squash desk/cwbw2yi6')

  fireEvent.click(within(where).getByRole('button', { name: 'Copy branch' }))
  await act(async () => {})
  fireEvent.click(within(where).getByRole('button', { name: /^Copy source/ }))
  await act(async () => {})
  expect(writes).toEqual(['desk/cwbw2yi6', '/data/worktrees/agentone/cwbw2yi6'])
  expect(within(sheet).getByText('Copied the path.')).toBeTruthy()

  const info = within(sheet).getByRole('list', { name: 'Info' })
  expect(info.textContent).toContain('AgentOne')
  expect(info.textContent).toContain('main · 0ff5f55')
  expect(info.textContent).toContain('Approve for me')
  expect(info.textContent).toContain('Studio Mac')
  expect(info.textContent).toContain('2 days ago')
  expect(info.textContent).toContain('41 minutes ago')

  // The system Back closes it, leaving the chat.
  systemBackTo(null)
  await waitFor(() => expect(screen.queryAllByRole('dialog')).toHaveLength(0))
})

test('a chat in the project folder shows the folder’s branch and the folder as its source, no merge command', async () => {
  renderBar(inFolder)
  await openMore('View details')
  const sheet = await screen.findByRole('dialog', { name: 'Details' })
  const where = within(sheet).getByRole('list', { name: 'Where It Works' })
  expect(where.textContent).toContain('main')
  expect(where.textContent).toContain('Source · Project Folder')
  expect(where.textContent).toContain('/work/agentone')
  expect(where.textContent).not.toContain('Merge Command')
  expect(within(sheet).getByRole('list', { name: 'Info' }).textContent).not.toContain('Based On')
})

test('Rename from the details is a page with Back; Save renames and returns to the details', async () => {
  const { renameSession } = renderBar(inWorktree)
  await openMore('View details')
  const sheet = await screen.findByRole('dialog', { name: 'Details' })
  fireEvent.click(within(sheet).getByRole('button', { name: 'Rename' }))
  const page = screen.getByRole('dialog', { name: 'Rename' })
  expect(window.history.state).toMatchObject({ chatDetailsSheet: 2 })
  expect(within(page).getByRole('button', { name: 'Back' })).toBeTruthy()
  const field = within(page).getByRole('textbox', { name: 'Chat name' }) as HTMLInputElement
  expect(field.value).toBe('Phone composer motion')
  expect(field.getAttribute('enterkeyhint')).toBe('done')

  fireEvent.change(field, { target: { value: '  Grow the composer  ' } })
  fireEvent.click(within(page).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(renameSession).toHaveBeenCalledWith('s1', 'Grow the composer'))
  // Back through history to the details page.
  systemBackTo({ chatDetailsSheet: 1 })
  expect(await screen.findByRole('dialog', { name: 'Details' })).toBeTruthy()
})

test('Rename is reached through the details, not More; an empty name is refused under the field', async () => {
  const { renameSession } = renderBar(inFolder)
  await openMore('View details')
  expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull()
  const sheet = await screen.findByRole('dialog', { name: 'Details' })
  fireEvent.click(within(sheet).getByRole('button', { name: 'Rename' }))
  const page = await screen.findByRole('dialog', { name: 'Rename' })
  fireEvent.change(within(page).getByRole('textbox', { name: 'Chat name' }), { target: { value: '   ' } })
  fireEvent.click(within(page).getByRole('button', { name: 'Save' }))
  expect(await within(page).findByText('Give the chat a name.')).toBeTruthy()
  expect(renameSession).not.toHaveBeenCalled()
})

test('Delete chat confirms in an action sheet, deletes, and goes back to the list', async () => {
  const { deleteSession, onBack } = renderBar(inFolder)
  await openMore('Delete chat')
  const confirm = await screen.findByRole('alertdialog')
  expect(confirm.textContent).toContain('“Phone composer motion” and its transcript will be removed')
  fireEvent.click(within(confirm).getByRole('button', { name: 'Delete Chat' }))
  await waitFor(() => expect(deleteSession).toHaveBeenCalledWith('s1'))
  await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1))
})

test('Fork chat in the details forks and closes the sheet', async () => {
  const { forkChat } = renderBar(inFolder)
  await openMore('View details')
  const sheet = await screen.findByRole('dialog', { name: 'Details' })
  fireEvent.click(within(sheet).getByRole('button', { name: 'Fork chat' }))
  await waitFor(() => expect(forkChat).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Details' })).toBeNull())
})
