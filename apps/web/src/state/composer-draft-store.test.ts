import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  composerDraftKey,
  DRAFT_STORAGE_PREFIX,
  DRAFT_WRITE_DELAY_MS,
  flushComposerDrafts,
  MAX_STORED_DRAFT_CHARS,
  useComposerDrafts,
} from './composer-draft-store'
import type { FileDraft, ImageDraft } from '@/types'

const stored = (key: string) => localStorage.getItem(DRAFT_STORAGE_PREFIX + key)

async function wait(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

beforeEach(() => {
  localStorage.clear()
  useComposerDrafts.getState().resetAll()
})

afterEach(() => {
  useComposerDrafts.getState().resetAll()
  localStorage.clear()
})

test('composerDraftKey scopes sessions and new chats by host id', () => {
  expect(composerDraftKey(null, 's1')).toBe('local:s1')
  expect(composerDraftKey(null, null)).toBe('local:new')
  expect(composerDraftKey('mac-mini', 's1')).toBe('mac-mini:s1')
  expect(composerDraftKey('mac-mini', null)).toBe('mac-mini:new')
})

test('text drafts persist in localStorage and rehydrate cleanly', () => {
  const store = useComposerDrafts.getState()
  store.setText('local:s1', 'hello session 1')
  store.setText('local:s2', 'hello session 2')
  flushComposerDrafts()
  // One entry per draft.
  expect(stored('local:s1')).toBe('hello session 1')
  expect(stored('local:s2')).toBe('hello session 2')

  // Clearing one removes only its entry from storage.
  store.setText('local:s1', '')
  expect(stored('local:s1')).toBeNull()
  expect(stored('local:s2')).toBe('hello session 2')

  // Clearing the last removes its entry too.
  store.setText('local:s2', '')
  expect(stored('local:s2')).toBeNull()

  // Hydrate reads stored values back; an empty entry is no draft.
  localStorage.setItem(DRAFT_STORAGE_PREFIX + 'local:s9', 'after reload')
  localStorage.setItem(DRAFT_STORAGE_PREFIX + 'local:empty', '')
  useComposerDrafts.getState().hydrate()
  expect(useComposerDrafts.getState().texts).toEqual({ 'local:s9': 'after reload' })
})

test('corrupted localStorage draft data falls back to empty', () => {
  // An old single-blob entry that does not parse, and an empty per-draft entry: neither is a draft.
  localStorage.setItem('agent-desk.composer-drafts.v1', '{not valid json')
  localStorage.setItem(DRAFT_STORAGE_PREFIX + 'local:s1', '')
  useComposerDrafts.getState().hydrate()
  expect(useComposerDrafts.getState().texts).toEqual({})
})

test('other localStorage keys are not read as drafts', () => {
  localStorage.setItem('agent-desk.model', 'm1')
  localStorage.setItem(`${DRAFT_STORAGE_PREFIX}local:s1`, 'mine')
  useComposerDrafts.getState().hydrate()
  expect(useComposerDrafts.getState().texts).toEqual({ 'local:s1': 'mine' })
})

test('typing is written after a pause, not on every keystroke; clearing is written at once', async () => {
  const store = useComposerDrafts.getState()
  store.setText('local:s1', 'h')
  store.setText('local:s1', 'he')
  store.setText('local:s1', 'hel')
  expect(stored('local:s1')).toBeNull()
  await wait(DRAFT_WRITE_DELAY_MS + 50)
  expect(stored('local:s1')).toBe('hel')

  store.setText('local:s1', 'hello')
  // A send clears the box: the stored copy goes now, and the pending write does not bring it back.
  store.setText('local:s1', '')
  expect(stored('local:s1')).toBeNull()
  await wait(DRAFT_WRITE_DELAY_MS + 50)
  expect(stored('local:s1')).toBeNull()
})

test('a draft longer than the cap stays in memory but is not stored', () => {
  const store = useComposerDrafts.getState()
  store.setText('local:s1', 'short')
  flushComposerDrafts()
  expect(stored('local:s1')).toBe('short')

  const huge = 'x'.repeat(MAX_STORED_DRAFT_CHARS + 1)
  store.setText('local:s1', huge)
  flushComposerDrafts()
  expect(useComposerDrafts.getState().texts['local:s1']).toBe(huge)
  // The old short copy does not linger either: a reload would bring back the wrong text.
  expect(stored('local:s1')).toBeNull()
})

test('two tabs editing different chats do not overwrite each other', () => {
  const store = useComposerDrafts.getState()
  store.setText('local:s1', 'tab A')
  flushComposerDrafts()
  // Tab B writes its own chat's draft; tab A's entry is untouched.
  localStorage.setItem(DRAFT_STORAGE_PREFIX + 'local:s2', 'tab B')
  window.dispatchEvent(
    new StorageEvent('storage', { key: DRAFT_STORAGE_PREFIX + 'local:s2', newValue: 'tab B', oldValue: null }),
  )
  expect(useComposerDrafts.getState().texts).toEqual({ 'local:s1': 'tab A', 'local:s2': 'tab B' })
  expect(stored('local:s1')).toBe('tab A')

  // Another tab clearing a draft (it sent it) clears it here.
  window.dispatchEvent(
    new StorageEvent('storage', { key: DRAFT_STORAGE_PREFIX + 'local:s2', newValue: null, oldValue: 'tab B' }),
  )
  expect(useComposerDrafts.getState().texts).toEqual({ 'local:s1': 'tab A' })
})

test('another tab does not overwrite the draft this tab is typing', () => {
  useComposerDrafts.getState().setText('local:s1', 'typing here')
  window.dispatchEvent(
    new StorageEvent('storage', { key: DRAFT_STORAGE_PREFIX + 'local:s1', newValue: 'from elsewhere', oldValue: null }),
  )
  expect(useComposerDrafts.getState().texts['local:s1']).toBe('typing here')
  flushComposerDrafts()
  expect(stored('local:s1')).toBe('typing here')
})

test('prune forgets drafts of this host’s chats that are gone, and keeps the rest', () => {
  const store = useComposerDrafts.getState()
  store.setText('local:s1', 'kept')
  store.setText('local:gone', 'deleted elsewhere')
  store.setText('local:new', 'new chat')
  store.setText('host-b:gone', 'other host')
  flushComposerDrafts()
  // A chat deleted while this browser was closed: only in storage.
  localStorage.setItem(DRAFT_STORAGE_PREFIX + 'local:old', 'stale')

  store.prune(null, ['s1'])
  expect(useComposerDrafts.getState().texts).toEqual({
    'local:s1': 'kept',
    'local:new': 'new chat',
    'host-b:gone': 'other host',
  })
  expect(stored('local:gone')).toBeNull()
  expect(stored('local:old')).toBeNull()
  expect(stored('host-b:gone')).toBe('other host')
})

test('image and file drafts stay in memory only and removeDraft revokes blob URLs', () => {
  const revoked: string[] = []
  const realRevoke = URL.revokeObjectURL
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url)
  }
  try {
    const image: ImageDraft = {
      id: 'img1',
      name: 'pic.png',
      preview: 'blob:test-preview-1',
      state: 'done',
      mimeType: 'image/png',
      data: 'abc',
      size: 3,
      error: null,
    }
    const file: FileDraft = {
      id: 'file1',
      name: 'notes.txt',
      size: 10,
      mimeType: 'text/plain',
      state: 'done',
      upload: { id: 'u1', name: 'notes.txt', size: 10, mimeType: 'text/plain' },
      error: null,
    }
    const store = useComposerDrafts.getState()
    store.setText('local:s1', 'with attachments')
    store.setImages('local:s1', () => [image])
    store.setFiles('local:s1', () => [file])
    flushComposerDrafts()

    // Only text is written to localStorage.
    const names = Object.keys(localStorage).filter((name) => name.startsWith(DRAFT_STORAGE_PREFIX))
    expect(names).toEqual([DRAFT_STORAGE_PREFIX + 'local:s1'])
    expect(stored('local:s1')).toBe('with attachments')

    store.removeDraft('local:s1')
    expect(useComposerDrafts.getState().texts['local:s1']).toBeUndefined()
    expect(useComposerDrafts.getState().images['local:s1']).toBeUndefined()
    expect(useComposerDrafts.getState().files['local:s1']).toBeUndefined()
    expect(stored('local:s1')).toBeNull()
    expect(revoked).toEqual(['blob:test-preview-1'])
  } finally {
    URL.revokeObjectURL = realRevoke
  }
})
