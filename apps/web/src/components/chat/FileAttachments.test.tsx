import { afterEach, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { currentPage, panelKey, useSidePanel } from '@/state/side-panel-store'
import { fileKindLabel, formatFileSize, isComposerImage, isFileAttachment } from '@/lib/attachments'
import type { Attachment, FileDraft, Message, Session } from '@/types'
import { DraftFiles, SentFiles } from './FileAttachments'
import { UserMessage } from './UserMessage'

/** Files sent with a message and waiting in the composer (docs/plan/file-attachments.md §6). */

afterEach(() => {
  cleanup()
})

const pdf: Attachment = {
  id: 'att_pdf',
  mimeType: 'application/pdf',
  name: 'report.pdf',
  size: 1_258_291,
  path: '.agentone/attachments/att_pdf/report.pdf',
}
const png: Attachment = { id: 'att_png', mimeType: 'image/png', name: 'shot.png', size: 68 }

function session(overrides: Partial<Session> = {}) {
  return {
    id: 's-files',
    projectId: 'p-files',
    projectName: 'App',
    projectSlug: 'app',
    workspacePath: '/work/app',
    title: 'Files',
    status: 'settled',
    createdAt: 1,
    updatedAt: 2,
    wakeEnabled: true,
    approvalMode: 'ask',
    lastWakeAt: null,
    runKind: null,
    ...overrides,
  } as Session
}

function withChat(node: React.ReactNode, active: Session | null) {
  return <ChatContext.Provider value={{ activeSession: active } as ChatContextValue}>{node}</ChatContext.Provider>
}

test('a sent file shows its name, type and size, opens in Files, and downloads', () => {
  let panelOpened = false
  const onOpen = () => (panelOpened = true)
  window.addEventListener('agent-desk:open-side-panel', onOpen)
  render(withChat(<SentFiles files={[pdf]} />, session()))

  expect(screen.getByText('report.pdf')).toBeTruthy()
  expect(screen.getByText('PDF · 1.2 MB')).toBeTruthy()
  const download = screen.getByRole('link', { name: 'Download report.pdf' })
  expect(download.getAttribute('href')).toBe('/api/attachments/att_pdf')
  expect(download.getAttribute('download')).toBe('report.pdf')

  fireEvent.click(screen.getByRole('button', { name: 'Open report.pdf in Files' }))
  const panel = useSidePanel.getState().projects[panelKey(null, 'p-files')]
  const tab = panel?.tabs.find((item) => item.id === panel.activeTabId)
  expect(tab && currentPage(tab)).toEqual({ kind: 'file', path: '.agentone/attachments/att_pdf/report.pdf' })
  expect(panelOpened).toBe(true)
  window.removeEventListener('agent-desk:open-side-panel', onOpen)
})

test('a file in a worktree chat opens in that chat’s own panel', () => {
  render(
    withChat(
      <SentFiles files={[pdf]} />,
      session({ id: 's-wt', projectId: 'p-wt', worktree: { branch: 'desk/x' } as Session['worktree'] }),
    ),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open report.pdf in Files' }))
  expect(useSidePanel.getState().projects[panelKey(null, 'p-wt', 's-wt')]).toBeTruthy()
})

test('without a chat or a path, a file only downloads', () => {
  render(withChat(<SentFiles files={[{ ...pdf, path: null }]} />, session()))
  expect(screen.queryByRole('button', { name: /in Files/ })).toBeNull()
  expect(screen.getByRole('link', { name: 'Download report.pdf' })).toBeTruthy()
})

test('a message shows its images as pictures and its files as cards', () => {
  const message = {
    id: 'm1',
    sessionId: 's-files',
    role: 'user',
    content: 'Look at these',
    attachments: [png, pdf],
    toolName: null,
    toolInput: null,
    toolStatus: null,
    status: 'complete',
    createdAt: 1,
  } as Message
  render(withChat(<UserMessage message={message} />, session()))
  const images = screen.getByRole('group', { name: 'Attached images' })
  expect(images.querySelectorAll('img')).toHaveLength(1)
  const files = screen.getByRole('group', { name: 'Attached files' })
  expect(files.textContent).toContain('report.pdf')
  expect(files.textContent).not.toContain('shot.png')
  expect(screen.getByText('Look at these')).toBeTruthy()
})

test('draft files say when they upload, fail, or are ready, and × removes one', () => {
  const drafts: FileDraft[] = [
    { id: 'f1', name: 'a.pdf', size: 2048, mimeType: 'application/pdf', state: 'done', upload: null, error: null },
    { id: 'f2', name: 'b.docx', size: 10, mimeType: '', state: 'uploading', upload: null, error: null },
    {
      id: 'f3',
      name: 'c.zip',
      size: 10,
      mimeType: '',
      state: 'error',
      upload: null,
      error: 'Each file must be under 50 MB.',
    },
  ]
  const removed: string[] = []
  render(<DraftFiles files={drafts} onRemove={(id) => removed.push(id)} />)
  expect(screen.getByText('2 KB')).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe('Uploading…')
  expect(screen.getByRole('alert').textContent).toBe('Each file must be under 50 MB.')
  fireEvent.click(screen.getByRole('button', { name: 'Remove b.docx' }))
  expect(removed).toEqual(['f2'])
})

test('which attachments are pictures, and how files are labelled', () => {
  expect(isComposerImage({ type: 'image/png' })).toBe(true)
  expect(isComposerImage({ type: 'image/svg+xml' })).toBe(false)
  expect(isComposerImage({ type: 'application/pdf' })).toBe(false)
  expect(isFileAttachment(png)).toBe(false)
  expect(isFileAttachment(pdf)).toBe(true)
  // A picture sent as a file (the model could not read images) is a file.
  expect(isFileAttachment({ ...png, path: '.agentone/attachments/att_png/shot.png' })).toBe(true)
  expect(fileKindLabel('report.final.pdf')).toBe('PDF')
  expect(fileKindLabel('Makefile')).toBe('FILE')
  expect(fileKindLabel('.env')).toBe('FILE')
  expect(formatFileSize(512)).toBe('512 B')
  expect(formatFileSize(36 * 1024)).toBe('36 KB')
  expect(formatFileSize(50 * 1024 * 1024)).toBe('50 MB')
})
