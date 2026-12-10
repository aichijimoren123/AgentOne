import { expect, test } from 'bun:test'
import { cn, TEXT_STYLES } from './utils'

test('the phone text styles merge as sizes, so the color beside them survives', () => {
  expect(cn('text-body text-muted-foreground')).toBe('text-body text-muted-foreground')
  expect(cn('text-muted-foreground', 'text-footnote')).toBe('text-muted-foreground text-footnote')
  expect(cn('text-sm text-foreground', 'text-body')).toBe('text-foreground text-body')
  expect(cn('text-[15px]', 'max-md:text-subhead', 'text-headline')).toBe('max-md:text-subhead text-headline')
  for (const style of TEXT_STYLES) expect(cn('text-xs', `text-${style}`)).toBe(`text-${style}`)
})
