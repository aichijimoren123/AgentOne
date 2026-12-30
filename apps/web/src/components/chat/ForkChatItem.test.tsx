import { afterEach, describe, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import type { Session } from '@/types'
import { PhoneChatBar } from '@/components/mobile/PhoneChatBar'
import { ChatHeader } from './ChatHeader'

/** Fork chat in the phone bar's More menu. It forks up to the latest finished turn. The desktop header has no menu. */

const session = {
  id: 's1',
  projectId: 'p1',
  projectName: 'App',
  projectSlug: 'app',
  workspacePath: '/code/app',
  title: 'Fix it',
  status: 'settled',
  createdAt: 1,
  updatedAt: 1,
  wakeEnabled: true,
  approvalMode: 'ask',
  lastWakeAt: null,
  runKind: null,
} as Session

function renderWith(ui: React.ReactNode, forkChat: ChatContextValue['forkChat']) {
  const notify = mock((_message: string) => {})
  const chat = {
    activeSession: session,
    activeSessionId: session.id,
    startNewChat: () => {},
    forkChat,
    notify,
  } as unknown as ChatContextValue
  render(<ChatContext.Provider value={chat}>{ui}</ChatContext.Provider>)
  return { notify }
}

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

describe('Fork chat in the More menu', () => {
  test('phone bar: forks the whole chat', async () => {
    const forkChat = mock(async (_messageId?: string) => {})
    renderWith(<PhoneChatBar onBack={() => {}} onOpenTools={() => {}} />, forkChat)
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Fork chat' }))
    expect(forkChat).toHaveBeenCalledTimes(1)
    expect(forkChat.mock.calls[0]).toEqual([])
  })

  test('desktop header: the title and the panel toggle, no More and no Side Chat', () => {
    window.location.hash = '#/chat/s1'
    renderWith(
      <ChatHeader sidebarOpen panelOpen={false} onOpenSidebar={() => {}} onTogglePanel={() => {}} />,
      async () => {},
    )
    expect(screen.getByRole('heading', { name: 'Fix it' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open side panel' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Side Chat' })).toBeNull()
  })

  test('phone bar: a refusal shows in the toast', async () => {
    const forkChat = mock(async () => {
      throw new Error('There is nothing to fork yet.')
    })
    const { notify } = renderWith(<PhoneChatBar onBack={() => {}} onOpenTools={() => {}} />, forkChat)
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Fork chat' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('There is nothing to fork yet.'))
  })
})
