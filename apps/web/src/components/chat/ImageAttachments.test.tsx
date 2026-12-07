import { afterEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ImageDraft } from '@/types'
import { DraftAttachments, SentAttachments } from './ImageAttachments'

afterEach(() => {
  cleanup()
})

function draft(overrides: Partial<ImageDraft> = {}): ImageDraft {
  return {
    id: 'a',
    name: 'screenshot.png',
    preview: 'blob:http://localhost/a',
    state: 'done',
    mimeType: 'image/png',
    data: '',
    size: 2048,
    error: null,
    ...overrides,
  }
}

test('a draft image shows only the picture: no name or size beside it', () => {
  render(<DraftAttachments images={[draft()]} onRemove={() => {}} />)
  const group = screen.getByRole('group', { name: 'Attached images' })
  expect(group.querySelector('img')?.getAttribute('src')).toBe('blob:http://localhost/a')
  expect(group.textContent).not.toContain('screenshot.png')
  expect(group.textContent).not.toContain('KB')
  expect(group.querySelector('[data-state]')!.className).toContain('size-16')
})

test('the × removes the draft image', () => {
  const onRemove = mock(() => {})
  render(<DraftAttachments images={[draft()]} onRemove={onRemove} />)
  fireEvent.click(screen.getByRole('button', { name: 'Remove screenshot.png' }))
  expect(onRemove).toHaveBeenCalledWith('a')
})

test('a failed image keeps its reason for screen readers and on hover', () => {
  render(<DraftAttachments images={[draft({ state: 'error', error: 'Too large' })]} onRemove={() => {}} />)
  expect(screen.getByRole('alert').textContent).toContain('Too large')
  expect(screen.getByRole('button', { name: 'Preview screenshot.png' }).getAttribute('title')).toBe('Too large')
})

test('a sent image previews in place instead of opening a new tab', async () => {
  render(<SentAttachments attachments={[{ id: 'img1', name: 'diagram.png', mimeType: 'image/png', size: 10 }]} />)
  expect(document.querySelector('a[target="_blank"]')).toBeNull()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Preview diagram.png' }))
  })
  const dialog = await screen.findByRole('dialog')
  expect(dialog.querySelector('img')?.getAttribute('alt')).toBe('diagram.png')
})
