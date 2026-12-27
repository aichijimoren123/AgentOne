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

test('a sent image is a 64px tile on a phone, the size it had in the draft, and 160px on a computer', () => {
  render(<SentAttachments attachments={[{ id: 'img1', name: 'diagram.png', mimeType: 'image/png', size: 10 }]} />)
  const classes = screen.getByRole('button', { name: 'Preview diagram.png' }).className.split(/\s+/)
  expect(classes).toContain('size-40')
  expect(classes).toContain('max-md:size-16')
})

test('stepping to another image mid-close cancels the collapse animation and keeps the lightbox open', async () => {
  // Put back exactly what was there. Reassigning the inherited method would leave an own property on
  // HTMLElement.prototype that shadows later mocks on Element.prototype (pin-scroll's geometry), in whichever
  // test file the runner happens to order after this one.
  const restoreRect = stubPrototype(HTMLElement.prototype, 'getBoundingClientRect')
  const restoreAnimate = stubPrototype(Element.prototype, 'animate')
  const cancelled: boolean[] = []
  HTMLElement.prototype.getBoundingClientRect = function () {
    return new DOMRect(40, 40, 160, 160)
  }
  Element.prototype.animate = function () {
    const idx = cancelled.length
    cancelled.push(false)
    return {
      onfinish: null,
      cancel() {
        cancelled[idx] = true
      },
    } as unknown as Animation
  }
  try {
    render(
      <SentAttachments
        attachments={[
          { id: 'img1', name: 'first.png', mimeType: 'image/png', size: 10 },
          { id: 'img2', name: 'second.png', mimeType: 'image/png', size: 10 },
        ]}
      />,
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Preview first.png' }))
    })
    const dialog = await screen.findByRole('dialog')
    // Start closing via background click, then step to the next image before the collapse finishes.
    await act(async () => {
      fireEvent.click(dialog)
      fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    })
    expect(cancelled.some(Boolean)).toBe(true)
    expect(screen.getByRole('dialog').querySelector('img')?.getAttribute('alt')).toBe('second.png')
  } finally {
    restoreRect()
    restoreAnimate()
  }
})

/** Lets a test assign `target[key]`, and afterwards restores the own property, or removes it if there was none. */
function stubPrototype<T extends object>(target: T, key: keyof T & string) {
  const own = Object.getOwnPropertyDescriptor(target, key)
  return () => {
    if (own) Object.defineProperty(target, key, own)
    else delete (target as Record<string, unknown>)[key]
  }
}
