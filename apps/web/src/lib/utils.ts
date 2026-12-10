import { createCn } from 'cn/config'

/**
 * The phone text styles (DESIGN.md → Typography → Phone), Apple's iOS text styles at the default size.
 * Defined as `--text-*` in index.css; registered here so `cn` treats `text-body` as a size and keeps the
 * color beside it, instead of reading it as a color and dropping one of the two.
 */
export const TEXT_STYLES = [
  'large-title',
  'title-1',
  'title-2',
  'title-3',
  'headline',
  'body',
  'callout',
  'subhead',
  'footnote',
  'caption-1',
  'caption-2',
] as const

export const cn = createCn({
  extend: { classGroups: { 'font-size': [{ text: [...TEXT_STYLES] }] } },
})
