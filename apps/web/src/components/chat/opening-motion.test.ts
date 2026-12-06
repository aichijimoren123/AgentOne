import { expect, test } from 'bun:test'
import { foldTranslateIntoScroll, nudgeOpeningShift } from './opening-motion'

test('an opening shift folds into scroll while the viewport can move up', () => {
  expect(foldTranslateIntoScroll(80, 30)).toEqual({ scrollTop: 50, translateY: 0 })
})

test('an opening shift that would scroll past the top stays on screen', () => {
  expect(foldTranslateIntoScroll(0, 120)).toEqual({ scrollTop: 0, translateY: 120 })
})

test('a scroll gesture finishes the opening shift and then scrolls', () => {
  expect(nudgeOpeningShift(40, 15)).toEqual({ translateY: 25, scrollDelta: 0, done: false })
  expect(nudgeOpeningShift(40, 55)).toEqual({ translateY: 0, scrollDelta: 15, done: true })
})
