import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useState } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import {
  cancelMessagePin,
  clearMessagePinKeyboard,
  markMessagePinFromKeyboard,
  messagePinDuration,
  messagePinProgress,
  pinScrollTop,
  type MessagePinOptions,
} from './pin-scroll'

afterEach(() => {
  cleanup()
  clearMessagePinKeyboard()
  document.body.replaceChildren()
})

test('the continuity curve starts fast and finishes at rest', () => {
  expect(messagePinProgress(0)).toBe(0)
  expect(messagePinProgress(1)).toBe(1)
  expect(messagePinProgress(0.5)).toBeGreaterThan(0.7)
  expect(messagePinProgress(0.5)).toBeLessThan(1)
})

test('pin timing is shorter on desktop and from the keyboard', () => {
  expect(messagePinDuration(false, false)).toBe(260)
  expect(messagePinDuration(true, false)).toBe(200)
  expect(messagePinDuration(false, true)).toBe(380)
  expect(messagePinDuration(true, true)).toBe(300)
})

test('a pin slides from the current offset and lands on the target', () => {
  const viewport = mountViewport(20)
  const clock = createClock()
  pinScrollTop(viewport, 220, pinOptions(clock))
  expect(viewport.dataset.pinning).toBe('true')
  expect(viewport.style.overflowAnchor).toBe('none')
  clock.flush(0)
  expect(viewport.scrollTop).toBe(20)
  clock.flush(130)
  const mid = viewport.scrollTop
  expect(mid).toBeGreaterThan(20 + (220 - 20) * 0.7)
  expect(mid).toBeLessThan(220)
  clock.flush(260)
  expect(viewport.scrollTop).toBe(220)
  expect(viewport.dataset.pinning).toBeUndefined()
  expect(viewport.style.overflowAnchor).toBe('')
})

test('a second pin takes over from the current frame', () => {
  const viewport = mountViewport(0)
  const clock = createClock()
  pinScrollTop(viewport, 400, pinOptions(clock))
  clock.flush(0)
  clock.flush(130)
  const mid = viewport.scrollTop
  expect(mid).toBeGreaterThan(200)
  pinScrollTop(viewport, 800, pinOptions(clock))
  clock.flush(130)
  expect(viewport.scrollTop).toBeCloseTo(mid, 5)
  clock.flush(130 + 260)
  expect(viewport.scrollTop).toBe(800)
  expect(viewport.dataset.pinning).toBeUndefined()
})

test('cancelling leaves the offset where the slide was', () => {
  const viewport = mountViewport(0)
  const clock = createClock()
  pinScrollTop(viewport, 400, pinOptions(clock))
  clock.flush(0)
  clock.flush(80)
  const mid = viewport.scrollTop
  expect(mid).toBeGreaterThan(0)
  expect(mid).toBeLessThan(400)
  cancelMessagePin(viewport)
  clock.flush(260)
  expect(viewport.scrollTop).toBe(mid)
  expect(viewport.dataset.pinning).toBeUndefined()
})

test('reduced motion snaps and does not translate', async () => {
  const viewport = mountViewport(12)
  const clock = createClock()
  pinScrollTop(viewport, 180, { ...pinOptions(clock), reducedMotion: true })
  expect(viewport.scrollTop).toBe(180)
  expect(viewport.style.transform).toBe('')
  // Held across the spacer's resize so that pass cannot pull the snap off its target.
  expect(viewport.dataset.pinning).toBe('true')
  expect(clock.pending()).toBe(false)
  await flushFrames()
  await flushFrames()
  expect(viewport.dataset.pinning).toBeUndefined()
  expect(viewport.scrollTop).toBe(180)
})

test('the animation clock keeps requestAnimationFrame bound to window', () => {
  const viewport = mountViewport(0)
  const originalFrame = window.requestAnimationFrame
  const originalCancel = window.cancelAnimationFrame
  window.requestAnimationFrame = function requestAnimationFrame(callback) {
    if (this !== window) throw new TypeError('Illegal invocation')
    return originalFrame.call(window, callback)
  }
  window.cancelAnimationFrame = function cancelAnimationFrame(handle) {
    if (this !== window) throw new TypeError('Illegal invocation')
    originalCancel.call(window, handle)
  }
  try {
    pinScrollTop(viewport, 240, { keyboard: false, mobile: false, reducedMotion: false })
    expect(viewport.dataset.pinning).toBe('true')
    cancelMessagePin(viewport)
    expect(viewport.dataset.pinning).toBeUndefined()
    expect(viewport.scrollTop).toBe(0)
  } finally {
    window.requestAnimationFrame = originalFrame
    window.cancelAnimationFrame = originalCancel
  }
})

test('a keyboard send uses the shorter duration', () => {
  const viewport = mountViewport(0)
  const clock = createClock()
  markMessagePinFromKeyboard()
  pinScrollTop(viewport, 100, {
    mobile: false,
    now: () => clock.time,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
  })
  clock.flush(0)
  clock.flush(199)
  expect(viewport.scrollTop).not.toBe(100)
  clock.flush(200)
  expect(viewport.scrollTop).toBe(100)
})

test('wheel, touch, scroll keys, and a scrollbar press cancel the pin', () => {
  const { viewport } = renderViewport()
  viewport.scrollTop = 0
  viewport.scrollTo({ top: 160, behavior: 'pin' } as ScrollToOptions)
  expect(viewport.dataset.pinning).toBe('true')
  viewport.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
  expect(viewport.dataset.pinning).toBeUndefined()
  expect(viewport.scrollTop).toBe(0)

  viewport.scrollTo({ top: 160, behavior: 'pin' } as ScrollToOptions)
  viewport.dispatchEvent(new Event('touchmove', { bubbles: true }))
  expect(viewport.dataset.pinning).toBeUndefined()

  viewport.scrollTo({ top: 160, behavior: 'pin' } as ScrollToOptions)
  viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
  expect(viewport.dataset.pinning).toBe('true')
  viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))
  expect(viewport.dataset.pinning).toBeUndefined()

  viewport.scrollTo({ top: 160, behavior: 'pin' } as ScrollToOptions)
  const child = document.createElement('div')
  viewport.appendChild(child)
  child.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  expect(viewport.dataset.pinning).toBe('true')
  viewport.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  expect(viewport.dataset.pinning).toBeUndefined()
})

test('another programmatic scroll takes over instead of queueing the pin', () => {
  const { viewport } = renderViewport()
  viewport.scrollTop = 0
  viewport.scrollTo({ top: 160, behavior: 'pin' } as ScrollToOptions)
  viewport.scrollTo({ top: 48, behavior: 'auto' })
  expect(viewport.dataset.pinning).toBeUndefined()
  expect(viewport.scrollTop).toBe(48)
})

test('a new question in an existing transcript slides instead of jumping', async () => {
  const restoreGeometry = mockTranscriptGeometry()
  const restoreFrames = queueAnimationFrames()
  try {
    const view = render(<GrowingTranscript />)
    await flushFrames()
    const viewport = view.container.querySelector('[data-slot="message-scroller-viewport"]')
    if (!(viewport instanceof HTMLElement)) throw new Error('viewport missing')
    viewport.scrollTop = 0
    restoreFrames.hold()
    fireEvent.click(view.getByRole('button', { name: 'Send next' }))
    // The anchor is pinned, but the offset has not jumped to the resting scroll.
    expect(viewport.dataset.pinning).toBe('true')
    expect(viewport.scrollTop).toBe(0)
    restoreFrames.run(performance.now() + 130)
    const mid = viewport.scrollTop
    expect(mid).toBeGreaterThan(80)
    expect(viewport.dataset.pinning).toBe('true')
    viewport.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    expect(viewport.dataset.pinning).toBeUndefined()
    restoreFrames.run(performance.now() + 1000)
    expect(viewport.scrollTop).toBeCloseTo(mid, 4)
  } finally {
    restoreFrames.restore()
    restoreGeometry()
  }
})

test('the first message pins in place instead of following the bottom', async () => {
  const restoreGeometry = mockTranscriptGeometry()
  try {
    const view = render(<OpeningTranscript />)
    await flushFrames()
    const viewport = view.container.querySelector('[data-slot="message-scroller-viewport"]')
    if (!(viewport instanceof HTMLElement)) throw new Error('viewport missing')
    expect(viewport.hasAttribute('data-anchored')).toBe(true)
    expect(viewport.scrollTop).toBeGreaterThan(100)
    expect(viewport.dataset.pinning).toBeUndefined()
  } finally {
    restoreGeometry()
  }
})

test('growth under a pinned question does not jump to the end, and a wheel stays free', async () => {
  const restoreGeometry = mockTranscriptGeometry()
  const restoreMotion = forceReducedMotion()
  const resizes = installFlushableResizeObserver()
  try {
    const view = render(<GrowingTranscript />)
    await flushFrames()
    const viewport = view.container.querySelector('[data-slot="message-scroller-viewport"]')
    if (!(viewport instanceof HTMLElement)) throw new Error('viewport missing')
    viewport.scrollTop = 0
    fireEvent.click(view.getByRole('button', { name: 'Send next' }))
    await flushFrames()
    await flushFrames()
    const pinned = viewport.scrollTop
    expect(pinned).toBeGreaterThan(300)
    expect(viewport.hasAttribute('data-anchored')).toBe(true)
    lastItemExtra = 900
    resizes.flush()
    await flushFrames()
    expect(viewport.scrollTop).toBeCloseTo(pinned, 0)
    fireEvent.wheel(viewport)
    expect(viewport.hasAttribute('data-anchored')).toBe(false)
    viewport.scrollTop = 40
    lastItemExtra = 1200
    resizes.flush()
    await flushFrames()
    expect(viewport.scrollTop).toBe(40)
  } finally {
    lastItemExtra = 0
    resizes.restore()
    restoreMotion()
    restoreGeometry()
  }
})

test('the scroller patch pins a new anchor and ignores reanchor while that slide runs', () => {
  const source = readFileSync(
    join(import.meta.dir, '../../../node_modules/@shadcn/react/dist/message-scroller/index.js'),
    'utf8',
  )
  expect(source).toContain('se(na[0],{align:"start",behavior:"pin"},{keepPreviousPeek:true})')
  expect(source).toContain('w.dataset.pinning==="true"')
  expect(source).not.toContain('se(na[0],{align:"start"},{keepPreviousPeek:true})')
  // Opening a transcript still jumps to the last anchor. Only a newly sent question slides.
  expect(source).toContain('se(H,{align:"start"},{keepPreviousPeek:true})')
  // A reply that fills the screen stays pinned. It does not hand off to scroll-to-end.
  expect(source).not.toContain('z.current===0&&D')
  expect(source).toContain('data-anchored')
  expect(source).toContain('data-opening-settle')
  expect(source).toContain('dataset.openingMotion')
  expect(source).toContain('releaseFollowBottom')
})

test('expanding a work trace inside a following-bottom transcript releases auto-scroll instead of jumping to the end', async () => {
  const restoreGeometry = mockTranscriptGeometry()
  const resizes = installFlushableResizeObserver()
  try {
    const view = render(<ExpandableTranscript />)
    await flushFrames()
    const viewport = view.container.querySelector('[data-slot="message-scroller-viewport"]')
    if (!(viewport instanceof HTMLElement)) throw new Error('viewport missing')

    // Starts at the bottom in following-bottom mode.
    const beforeExpand = viewport.scrollTop
    const trigger = view.getByRole('button', { name: 'Worked for 12s' })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)

    // Work trace grew in height: ResizeObserver fires on content. The viewport must stay where
    // the reader clicked instead of jumping to scrollHeight - clientHeight.
    lastItemExtra = 400
    resizes.flush()
    await flushFrames()
    expect(viewport.scrollTop).toBe(beforeExpand)
  } finally {
    lastItemExtra = 0
    resizes.restore()
    restoreGeometry()
  }
})

test('shrinking the viewport in free-scrolling mode does not shrink the bottom spacer', async () => {
  const restoreGeometry = mockTranscriptGeometry()
  const resizes = installFlushableResizeObserver()
  try {
    render(<OpeningTranscript />)
    const viewport = document.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')!
    const spacer = document.querySelector<HTMLElement>('[data-message-scroller-spacer]')!
    expect(Number.parseInt(spacer.style.height || '0', 10)).toBeGreaterThan(0)

    fireEvent.wheel(viewport)
    const spacerBefore = spacer.style.height
    const scrollTopBefore = viewport.scrollTop

    viewportHeight = 320
    resizes.flush((el) => (el as HTMLElement).dataset?.slot === 'message-scroller-viewport')
    await flushFrames()

    expect(spacer.style.height).toBe(spacerBefore)
    expect(viewport.scrollTop).toBe(scrollTopBefore)
  } finally {
    viewportHeight = 640
    resizes.restore()
    restoreGeometry()
  }
})

test('typing on a phone at the end keeps the last line over the keyboard, then follows the end again', async () => {
  const restoreGeometry = mockTranscriptGeometry()
  const resizes = installFlushableResizeObserver()
  const end = mockScrollEnd()
  const isViewport = (el: Element) => (el as HTMLElement).dataset?.slot === 'message-scroller-viewport'
  const resizeTo = async (height: number) => {
    viewportHeight = height
    resizes.flush(isViewport)
    await flushFrames()
  }
  try {
    const view = render(<TypingTranscript hold />)
    await resizeTo(640)
    const viewport = document.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')!
    expect(viewport.scrollTop).toBe(end.height - 640)
    view.getByLabelText('Message').focus()

    await resizeTo(584)
    expect(viewport.scrollTop).toBe(end.height - 584)
    await resizeTo(253)
    expect(viewport.scrollTop).toBe(end.height - 253)
    // On the way back too: the end stays at the card's edge all along.
    await resizeTo(635)
    expect(viewport.scrollTop).toBe(end.height - 635)
    await resizeTo(640)
    expect(viewport.scrollTop).toBe(end.height - 640)

    // At rest at the end, a longer reply is followed as before.
    end.height += 300
    resizes.flush()
    await flushFrames()
    expect(viewport.scrollTop).toBe(end.height - 640)
  } finally {
    viewportHeight = 640
    end.restore()
    resizes.restore()
    restoreGeometry()
  }
})

test('without the hold, or with no field focused, the end is followed when the viewport shrinks', async () => {
  const restoreGeometry = mockTranscriptGeometry()
  const resizes = installFlushableResizeObserver()
  const end = mockScrollEnd()
  try {
    for (const { hold, focus } of [
      { hold: false, focus: true },
      { hold: true, focus: false },
    ]) {
      viewportHeight = 640
      const view = render(<TypingTranscript hold={hold} />)
      resizes.flush()
      await flushFrames()
      if (focus) view.getByLabelText('Message').focus()
      viewportHeight = 400
      resizes.flush()
      await flushFrames()
      const viewport = view.container.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')!
      expect(viewport.scrollTop).toBe(end.height - 400)
      cleanup()
    }
  } finally {
    viewportHeight = 640
    end.restore()
    resizes.restore()
    restoreGeometry()
  }
})

test('typing on a phone keeps the room under a pinned question, so putting the keyboard away moves nothing', async () => {
  const restoreGeometry = mockTranscriptGeometry()
  const resizes = installFlushableResizeObserver()
  const field = document.body.appendChild(document.createElement('textarea'))
  const isViewport = (el: Element) => (el as HTMLElement).dataset?.slot === 'message-scroller-viewport'
  try {
    render(<OpeningTranscript />)
    const viewport = document.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')!
    viewport.dataset.holdWhileTyping = ''
    resizes.flush(isViewport)
    await flushFrames()
    const spacer = document.querySelector<HTMLElement>('[data-message-scroller-spacer]')!
    const roomNow = () => Number.parseInt(spacer.style.height, 10)
    const room = roomNow()
    const top = viewport.scrollTop
    expect(room).toBeGreaterThan(0)
    expect(viewport.hasAttribute('data-anchored')).toBe(true)

    field.focus()
    // The card settles in steps under a pixel, and a reply can grow while you type (every observer runs).
    for (const height of [584, 253.4, 253.1, 253, 630.6, 640]) {
      viewportHeight = height
      resizes.flush(isViewport)
      await flushFrames()
      resizes.flush()
      await flushFrames()
      // Never less, or iOS clamps the scroll for a frame; rounding may add a pixel.
      expect(roomNow()).toBeGreaterThanOrEqual(room)
      expect(roomNow()).toBeLessThanOrEqual(room + 1)
      expect(viewport.scrollTop).toBe(top)
    }
    expect(viewport.hasAttribute('data-anchored')).toBe(true)
  } finally {
    viewportHeight = 640
    field.remove()
    resizes.restore()
    restoreGeometry()
  }
})

test('typing on a phone lifts a short reply by what the keyboard covers of it, and puts it back', async () => {
  const typing = await typeUnderPinnedQuestion()
  const { viewport, resizeTo, restore } = typing
  try {
    const top = viewport.scrollTop
    const last = 2 * ITEM_HEIGHT + ITEM_GAP
    expect(last - top).toBeLessThan(640)

    // Still room under the reply: nothing moves until the card reaches it.
    await resizeTo(last - top + 10)
    expect(viewport.scrollTop).toBe(top)
    await resizeTo(200)
    expect(viewport.scrollTop).toBe(last - 200)
    // The reply grows while you type: its last line stays over the card.
    lastItemExtra = 100
    await typing.contentResized()
    expect(viewport.scrollTop).toBe(last + 100 - 200)
    // But no further than what the screen showed before the keyboard came up.
    lastItemExtra = 2000
    await typing.contentResized()
    expect(viewport.scrollTop).toBe(top + 640 - 200)

    await resizeTo(500)
    expect(viewport.scrollTop).toBe(top + 640 - 500)
    await resizeTo(640)
    expect(viewport.scrollTop).toBe(top)
    expect(viewport.hasAttribute('data-anchored')).toBe(true)
  } finally {
    restore()
  }
})

test('typing on a phone moves nothing for a reader whose reply goes on below the screen', async () => {
  lastItemExtra = 900
  const { viewport, resizeTo, restore } = await typeUnderPinnedQuestion()
  try {
    const top = viewport.scrollTop
    for (const height of [584, 253, 635, 640]) {
      await resizeTo(height)
      expect(viewport.scrollTop).toBe(top)
    }
  } finally {
    restore()
  }
})

test('scrolling with the keyboard up leaves the messages where the finger put them', async () => {
  const { viewport, resizeTo, restore } = await typeUnderPinnedQuestion()
  try {
    await resizeTo(200)
    fireEvent.touchMove(viewport)
    viewport.scrollTop = 40
    fireEvent.scroll(viewport)
    // The card grows by a line, then the keyboard goes.
    for (const height of [180, 500, 640]) {
      await resizeTo(height)
      expect(viewport.scrollTop).toBe(40)
    }
  } finally {
    restore()
  }
})

/** A chat at rest with its last question pinned at the top, and the message field focused. */
async function typeUnderPinnedQuestion() {
  const restoreGeometry = mockTranscriptGeometry()
  const resizes = installFlushableResizeObserver()
  const field = document.body.appendChild(document.createElement('textarea'))
  const isViewport = (el: Element) => (el as HTMLElement).dataset?.slot === 'message-scroller-viewport'
  render(<OpeningTranscript />)
  const viewport = document.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')!
  viewport.dataset.holdWhileTyping = ''
  const resizeTo = async (height: number) => {
    viewportHeight = height
    resizes.flush(isViewport)
    await flushFrames()
  }
  await resizeTo(640)
  field.focus()
  return {
    viewport,
    resizeTo,
    async contentResized() {
      resizes.flush((el) => !isViewport(el))
      await flushFrames()
    },
    restore() {
      viewportHeight = 640
      lastItemExtra = 0
      field.remove()
      resizes.restore()
      restoreGeometry()
    },
  }
}

function TypingTranscript({ hold }: { hold: boolean }) {
  return (
    <>
      <MessageScrollerProvider autoScroll defaultScrollPosition="end" scrollPreviousItemPeek={64}>
        <MessageScroller>
          <MessageScrollerViewport data-hold-while-typing={hold ? '' : undefined}>
            <MessageScrollerContent>
              <MessageScrollerItem messageId="a" scrollAnchor>
                Question
              </MessageScrollerItem>
              <MessageScrollerItem messageId="b">Reply</MessageScrollerItem>
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
      <textarea aria-label="Message" />
    </>
  )
}

/** Gives the viewport a scroll height the test can grow; happy-dom has no layout. */
function mockScrollEnd() {
  const owner = HTMLElement.prototype
  const original = Object.getOwnPropertyDescriptor(owner, 'scrollHeight')
  const end = {
    height: 2000,
    restore() {
      if (original) Object.defineProperty(owner, 'scrollHeight', original)
      else Reflect.deleteProperty(owner, 'scrollHeight')
    },
  }
  Object.defineProperty(owner, 'scrollHeight', { configurable: true, get: () => end.height })
  return end
}

function ExpandableTranscript() {
  const [open, setOpen] = useState(false)
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end" scrollPreviousItemPeek={64}>
      <MessageScroller>
        <MessageScrollerViewport>
          <MessageScrollerContent>
            <MessageScrollerItem messageId="a" scrollAnchor>
              Question
            </MessageScrollerItem>
            <MessageScrollerItem messageId="b">
              <button
                type="button"
                data-slot="trace-collapsible-trigger"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
              >
                Worked for 12s
              </button>
              {open ? <div>Expanded work steps</div> : null}
            </MessageScrollerItem>
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  )
}

const ITEM_HEIGHT = 180
const ITEM_GAP = 40
let lastItemExtra = 0
let viewportHeight = 640

function OpeningTranscript() {
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="last-anchor" scrollPreviousItemPeek={64}>
      <MessageScroller>
        <MessageScrollerViewport>
          <MessageScrollerContent data-opening-settle="">
            <MessageScrollerItem messageId="a" scrollAnchor>
              a
            </MessageScrollerItem>
            <MessageScrollerItem messageId="b" scrollAnchor>
              b
            </MessageScrollerItem>
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  )
}

function GrowingTranscript() {
  const [ids, setIds] = useState(['a', 'b'])
  return (
    <>
      <button type="button" onClick={() => setIds((current) => [...current, 'c'])}>
        Send next
      </button>
      <MessageScrollerProvider autoScroll defaultScrollPosition="end" scrollPreviousItemPeek={64}>
        <MessageScroller>
          <MessageScrollerViewport>
            <MessageScrollerContent>
              {ids.map((id) => (
                <MessageScrollerItem key={id} messageId={id} scrollAnchor>
                  {id}
                </MessageScrollerItem>
              ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
    </>
  )
}

function mockTranscriptGeometry() {
  const originalRect = Element.prototype.getBoundingClientRect
  const owner = HTMLElement.prototype
  const originalHeight = Object.getOwnPropertyDescriptor(owner, 'clientHeight')
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
    if (!(this instanceof HTMLElement)) return new DOMRect()
    const viewport = this.closest('[data-slot="message-scroller-viewport"]')
    const scrollTop = viewport instanceof HTMLElement ? viewport.scrollTop : 0
    if (this.dataset.slot === 'message-scroller-viewport') return new DOMRect(0, 0, 400, viewportHeight)
    if (this.dataset.messageId && this.parentElement) {
      const items = [...this.parentElement.querySelectorAll('[data-message-id]')]
      const index = items.indexOf(this)
      const contentY = index * (ITEM_HEIGHT + ITEM_GAP)
      const height = ITEM_HEIGHT + (index === items.length - 1 ? lastItemExtra : 0)
      return new DOMRect(0, contentY - scrollTop, 400, height)
    }
    return new DOMRect(0, 0, 0, 0)
  }
  Object.defineProperty(owner, 'clientHeight', {
    configurable: true,
    get() {
      if (this.dataset?.slot === 'message-scroller-viewport') return Math.round(viewportHeight)
      if (originalHeight?.get) return originalHeight.get.call(this) as number
      return 0
    },
  })
  return () => {
    Element.prototype.getBoundingClientRect = originalRect
    if (originalHeight) Object.defineProperty(owner, 'clientHeight', originalHeight)
    else delete owner.clientHeight
  }
}

function queueAnimationFrames() {
  const originalFrame = window.requestAnimationFrame
  const originalCancel = window.cancelAnimationFrame
  let frames: Array<FrameRequestCallback | null> = []
  return {
    hold() {
      frames = []
      window.requestAnimationFrame = (callback) => {
        frames.push(callback)
        return frames.length
      }
      window.cancelAnimationFrame = (id) => {
        const index = id - 1
        if (index >= 0 && index < frames.length) frames[index] = null
      }
    },
    run(time: number) {
      const queued = frames.filter((frame): frame is FrameRequestCallback => frame !== null)
      frames = []
      for (const frame of queued) frame(time)
    },
    restore() {
      window.requestAnimationFrame = originalFrame
      window.cancelAnimationFrame = originalCancel
    },
  }
}

function forceReducedMotion() {
  const original = window.matchMedia
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent() {
        return false
      },
    }) as MediaQueryList
  return () => {
    window.matchMedia = original
  }
}

class FlushableResizeObserver {
  static entries: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = []
  private entry: { callback: ResizeObserverCallback; targets: Element[] }
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, targets: [] }
    FlushableResizeObserver.entries.push(this.entry)
  }
  observe(target: Element) {
    this.entry.targets.push(target)
  }
  unobserve() {}
  disconnect() {}
  static flush(filter?: (target: Element) => boolean) {
    for (const entry of FlushableResizeObserver.entries) {
      if (!filter || entry.targets.some(filter)) {
        entry.callback([], this as unknown as ResizeObserver)
      }
    }
  }
}

function installFlushableResizeObserver() {
  const original = globalThis.ResizeObserver
  FlushableResizeObserver.entries = []
  globalThis.ResizeObserver = FlushableResizeObserver as unknown as typeof ResizeObserver
  return {
    flush: (filter?: (target: Element) => boolean) => FlushableResizeObserver.flush(filter),
    restore() {
      globalThis.ResizeObserver = original
      FlushableResizeObserver.entries = []
    },
  }
}

function flushFrames() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

function mountViewport(scrollTop: number) {
  const viewport = document.createElement('div')
  document.body.appendChild(viewport)
  viewport.scrollTop = scrollTop
  return viewport
}

function renderViewport() {
  render(
    <MessageScrollerProvider autoScroll={false} defaultScrollPosition="start">
      <MessageScroller>
        <MessageScrollerViewport />
      </MessageScroller>
    </MessageScrollerProvider>,
  )
  const viewport = document.querySelector('[data-slot="message-scroller-viewport"]')
  if (!(viewport instanceof HTMLElement)) throw new Error('viewport missing')
  return { viewport }
}

function pinOptions(clock: TestClock): MessagePinOptions {
  return {
    keyboard: false,
    mobile: false,
    reducedMotion: false,
    now: () => clock.time,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
  }
}

type TestClock = ReturnType<typeof createClock>

function createClock() {
  let time = 0
  let nextId = 1
  let queued: { id: number; callback: (time: number) => void } | null = null
  return {
    get time() {
      return time
    },
    requestFrame(callback: (time: number) => void) {
      const id = nextId++
      queued = { id, callback }
      return id
    },
    cancelFrame(id: number) {
      if (queued?.id === id) queued = null
    },
    flush(at: number) {
      time = at
      const job = queued
      queued = null
      job?.callback(at)
    },
    pending() {
      return queued !== null
    },
  }
}
