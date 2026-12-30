import { afterEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import type { Session } from '@/types'
import { MobileSessionRow } from './MobileSessionRow'

const session: Session = {
  id: 's1',
  projectId: 'p1',
  projectName: 'App',
  projectSlug: 'app',
  workspacePath: '/work/app',
  title: 'Rename me',
  status: 'settled',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
  wakeEnabled: true,
  approvalMode: 'ask',
  lastWakeAt: null,
  runKind: null,
}

afterEach(() => cleanup())

test('a phone session row keeps a 44px actions button and still opens on long-press', async () => {
  const onSelect = mock(() => {})
  const { container } = render(
    <ChatContext.Provider
      value={
        {
          unreadIds: new Set<string>(),
          renameSession: async () => {},
          deleteSession: async () => {},
          setSessionWake: async () => {},
        } as ChatContextValue
      }
    >
      <MobileSessionRow session={session} now={session.updatedAt + 60_000} active={false} onSelect={onSelect} />
    </ChatContext.Provider>,
  )

  const actions = screen.getByRole('button', { name: 'Actions for Rename me' })
  expect(actions.className.split(/\s+/)).toContain('size-11')
  fireEvent.click(actions)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy()
  expect(onSelect).not.toHaveBeenCalled()

  const row = container.querySelector('[data-session-row]')
  if (!row) throw new Error('missing session row')
  const touch = new Touch({
    identifier: 1,
    target: row,
    clientX: 8,
    clientY: 12,
    pageX: 8,
    pageY: 12,
    screenX: 8,
    screenY: 12,
    radiusX: 1,
    radiusY: 1,
    rotationAngle: 0,
    force: 1,
  })
  row.dispatchEvent(
    new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [touch], changedTouches: [touch] }),
  )
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 560))
  })
  expect(screen.getByRole('menuitem', { name: 'Delete chat' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: /background updates/ })).toBeNull()
})

test('a chat muted earlier can still allow background updates', async () => {
  const setSessionWake = mock(async (_id: string, _enabled: boolean) => {})
  render(
    <ChatContext.Provider value={{ unreadIds: new Set<string>(), setSessionWake } as unknown as ChatContextValue}>
      <MobileSessionRow
        session={{ ...session, wakeEnabled: false }}
        now={session.updatedAt + 60_000}
        active={false}
        onSelect={() => {}}
      />
    </ChatContext.Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Actions for Rename me' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Allow background updates' }))
  expect(setSessionWake).toHaveBeenCalledWith('s1', true)
})
