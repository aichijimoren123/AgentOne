import { useMemo } from 'react'
import { FileDiff } from '@pierre/diffs/react'
import type { FileDiffMetadata } from '@pierre/diffs'
import { useColorScheme } from '@/lib/color-scheme'

/**
 * One file's diff on a phone: unified (one column), lines wrapping, no header of its own (the page's title is
 * the file), at 13px so a phone line holds enough code. Loaded with the diff library on first use.
 */
export function PhoneDiffView({ fileDiff }: { fileDiff: FileDiffMetadata }) {
  const scheme = useColorScheme()
  const options = useMemo(
    () => ({
      theme: { dark: 'pierre-dark', light: 'pierre-light' } as const,
      themeType: scheme,
      diffStyle: 'unified' as const,
      overflow: 'wrap' as const,
      disableFileHeader: true,
      hunkSeparators: 'line-info' as const,
    }),
    [scheme],
  )
  return (
    <FileDiff
      fileDiff={fileDiff}
      options={options}
      style={{ ['--diffs-font-size' as string]: '13px', ['--diffs-line-height' as string]: '20px' }}
    />
  )
}
