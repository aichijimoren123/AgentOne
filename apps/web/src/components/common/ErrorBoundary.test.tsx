import { afterEach, expect, spyOn, test } from 'bun:test'
import { Suspense } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { lazyNamed } from '@/lib/lazy'
import { ErrorBoundary } from './ErrorBoundary'

afterEach(() => {
  cleanup()
})

/** React reports caught errors on the console; keep the test output clean. */
function quietConsole() {
  return spyOn(console, 'error').mockImplementation(() => {})
}

test('a chunk that fails to download shows the update notice in its place, not a blank page', async () => {
  const quiet = quietConsole()
  try {
    const Missing = lazyNamed(
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/ChangesTab-old.js')),
      'Tab' as never,
    )
    render(
      <div>
        <p>Chat stays</p>
        <ErrorBoundary>
          <Suspense fallback={null}>
            <Missing />
          </Suspense>
        </ErrorBoundary>
      </div>,
    )
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('Agent Desk was updated')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    // Only the failed part is replaced.
    expect(screen.getByText('Chat stays')).toBeTruthy()
  } finally {
    quiet.mockRestore()
  }
})

test('any other render error gets the generic notice', () => {
  const quiet = quietConsole()
  function Broken(): never {
    throw new Error('boom')
  }
  try {
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Something went wrong')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
  } finally {
    quiet.mockRestore()
  }
})

test('a new key starts over', () => {
  const quiet = quietConsole()
  function Maybe({ fail }: { fail: boolean }) {
    if (fail) throw new Error('boom')
    return <p>Loaded</p>
  }
  try {
    const { rerender } = render(
      <ErrorBoundary key="a">
        <Maybe fail />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toBeTruthy()
    rerender(
      <ErrorBoundary key="b">
        <Maybe fail={false} />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Loaded')).toBeTruthy()
  } finally {
    quiet.mockRestore()
  }
})
