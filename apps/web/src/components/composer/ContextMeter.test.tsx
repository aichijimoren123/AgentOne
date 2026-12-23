import { afterEach, describe, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ContextUsage } from '@/types'
import { contextSummary } from '@/lib/tokens'
import { ContextDetails, ContextMeter } from './ContextMeter'

/**
 * The context meter beside the model picker: a ring for how full the chat's context is, opening the details
 * (the fill, the last request's split, the chat's spend) and Compact.
 */

const usage: ContextUsage = {
  tokens: 84_000,
  contextWindow: 200_000,
  percent: 42,
  model: 'anthropic/claude-sonnet',
  lastResponse: { input: 1_200, output: 900, cacheRead: 80_000, cacheWrite: 0 },
  totals: { input: 5_000, output: 4_000, cacheRead: 300_000, cacheWrite: 20_000, cost: 0.84 },
  compactions: 1,
}

afterEach(() => {
  cleanup()
})

describe('the context meter', () => {
  test('says how full the context is, and keeps the number off the ring while there is room', () => {
    render(<ContextMeter usage={usage} compactDisabledReason={null} onCompact={() => {}} />)
    const button = screen.getByRole('button', { name: 'Context: 42% full, 84k of 200k tokens' })
    expect(button.textContent).toBe('')
  })

  test('shows the percentage once the context is filling up', () => {
    render(<ContextMeter usage={{ ...usage, percent: 81 }} compactDisabledReason={null} onCompact={() => {}} />)
    expect(screen.getByRole('button').textContent).toBe('81%')
  })

  test('an unknown size after a compaction says so', () => {
    expect(contextSummary({ ...usage, tokens: null, percent: null })).toBe(
      'Context: size unknown until the next reply, 200k window',
    )
  })

  test('on a phone the details open in a sheet', () => {
    const onOpen = mock(() => {})
    render(<ContextMeter phone usage={usage} compactDisabledReason={null} onCompact={() => {}} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: /Context: 42% full/ }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('meter', { name: 'Context used' }).getAttribute('aria-valuenow')).toBe('42')
  })
})

describe('the context details', () => {
  test('list the fill, the last request, and what the chat has spent', () => {
    render(<ContextDetails usage={usage} compactDisabledReason={null} onCompact={() => {}} />)
    const text = document.body.textContent ?? ''
    expect(text).toContain('84k of 200k tokens')
    expect(text).toContain('anthropic/claude-sonnet')
    expect(text).toContain('Cache read80k')
    expect(text).not.toContain('Cache write')
    expect(text).toContain('Tokens329k')
    expect(text).toContain('Cost$0.84')
    expect(text).toContain('Compactions1')
  })

  test('Compact runs, or says why it cannot', () => {
    const onCompact = mock(() => {})
    const { rerender } = render(<ContextDetails usage={usage} compactDisabledReason={null} onCompact={onCompact} />)
    fireEvent.click(screen.getByRole('button', { name: 'Compact now' }))
    expect(onCompact).toHaveBeenCalledTimes(1)

    rerender(
      <ContextDetails usage={usage} compactDisabledReason="Wait for the agent to finish" onCompact={onCompact} />,
    )
    expect((screen.getByRole('button', { name: 'Compact now' }) as HTMLButtonElement).disabled).toBe(true)
    expect(document.body.textContent).toContain('Wait for the agent to finish')
  })
})

test('the details say what rich replies take, once there are any', () => {
  const { rerender } = render(<ContextDetails usage={usage} compactDisabledReason={null} onCompact={() => {}} />)
  expect(document.body.textContent).not.toContain('Rich replies')
  const withBlocks = { ...usage, richReplies: { blocks: 3, tokens: 640 } }
  rerender(<ContextDetails usage={withBlocks} compactDisabledReason={null} onCompact={() => {}} />)
  expect(document.body.textContent).toContain('Rich replies~640 in context')
})
