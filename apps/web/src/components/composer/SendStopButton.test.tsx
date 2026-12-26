import { afterEach, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SEND_STOP_EASE, sendStopFrames } from './send-stop-motion'
import { SendStopButton } from './SendStopButton'

const originalAnimate = Element.prototype.animate
const originalMatchMedia = window.matchMedia

afterEach(() => {
  cleanup()
  Element.prototype.animate = originalAnimate
  window.matchMedia = originalMatchMedia
})

test('send and stop are one button, and the label, type, and disabled style update immediately', () => {
  installFlight()
  let stops = 0
  const { rerender } = render(
    <SendStopButton
      showStop={false}
      canSend={false}
      stopping={false}
      onStop={() => {
        stops += 1
      }}
      className="size-8 rounded-full"
    />,
  )
  const button = screen.getByRole('button', { name: 'Send message' })
  expect(button.getAttribute('type')).toBe('submit')
  expect(button.getAttribute('data-slot')).toBe('composer-action')
  expect((button as HTMLButtonElement).disabled).toBe(true)
  expect(button.className).toContain('size-8')
  expect(button.className).toContain('rounded-full')
  expect(button.className).toContain('overflow-hidden')
  expect(button.className).toContain('disabled:bg-ink/15')
  expect(button.className).toContain('disabled:opacity-100')
  expect(button.className).not.toContain('disabled:opacity-40')
  expect(document.querySelector('[data-glyph="send"]')).toBeTruthy()
  expect(document.querySelector('[data-glyph="stop"]')).toBeTruthy()
  expect(document.querySelector('[data-glyph="send"]')?.getAttribute('stroke-width')).toBe('2.25')
  expect(document.querySelector('[data-glyph="stop"]')?.getAttribute('stroke-width')).toBe('0')

  const arrow = document.querySelector('[data-glyph="send"]')
  const square = document.querySelector('[data-glyph="stop"]')
  rerender(
    <SendStopButton
      showStop
      canSend
      stopping={false}
      onStop={() => {
        stops += 1
      }}
      className="size-8 rounded-full"
    />,
  )
  const stop = screen.getByRole('button', { name: 'Stop the agent' })
  expect(stop).toBe(button)
  expect(stop.getAttribute('type')).toBe('button')
  expect((stop as HTMLButtonElement).disabled).toBe(false)
  expect(stop.className).toContain('disabled:opacity-40')
  expect(stop.className).not.toContain('disabled:bg-ink/15')
  expect(document.querySelector('[data-glyph="send"]')).toBe(arrow)
  expect(document.querySelector('[data-glyph="stop"]')).toBe(square)
  expect(flights).toHaveLength(2)
  expect(flights.map((flight) => flight.glyph).sort()).toEqual(['send', 'stop'])
  expect(flights.find((flight) => flight.glyph === 'send')?.frames).toEqual(sendStopFrames('stop', false).arrow)
  expect(flights.find((flight) => flight.glyph === 'stop')?.frames).toEqual(sendStopFrames('stop', false).square)
  expect(flights[0]?.options).toMatchObject({ duration: 160, easing: SEND_STOP_EASE, fill: 'both' })
  expect(flights.every((flight) => flight.element !== button)).toBe(true)

  fireEvent.click(stop)
  expect(stops).toBe(1)

  rerender(
    <SendStopButton
      showStop
      canSend
      stopping
      onStop={() => {
        stops += 1
      }}
      className="size-8 rounded-full"
    />,
  )
  expect(screen.getByRole('button')).toBe(button)
  expect((button as HTMLButtonElement).disabled).toBe(true)
  expect(button.getAttribute('aria-label')).toBe('Stop the agent')
})

test('focus stays on that button when the glyph changes', () => {
  installFlight()
  const { rerender } = render(<SendStopButton showStop={false} canSend stopping={false} onStop={() => {}} />)
  const button = screen.getByRole('button', { name: 'Send message' })
  button.focus()
  expect(document.activeElement).toBe(button)

  rerender(<SendStopButton showStop canSend stopping={false} onStop={() => {}} />)
  const stop = screen.getByRole('button', { name: 'Stop the agent' })
  expect(stop).toBe(button)
  expect(document.activeElement).toBe(button)

  rerender(<SendStopButton showStop={false} canSend stopping={false} onStop={() => {}} />)
  expect(screen.getByRole('button', { name: 'Send message' })).toBe(button)
  expect(document.activeElement).toBe(button)
})

test('a short turn reverses the flight from the current frame', () => {
  installFlight()
  const { rerender } = render(<SendStopButton showStop={false} canSend stopping={false} onStop={() => {}} />)
  expect(flights).toHaveLength(0)

  rerender(<SendStopButton showStop canSend stopping={false} onStop={() => {}} />)
  expect(flights).toHaveLength(2)
  const started = flights.slice()

  rerender(<SendStopButton showStop={false} canSend stopping={false} onStop={() => {}} />)
  expect(flights).toHaveLength(2)
  expect(started.every((flight) => flight.reverses === 1)).toBe(true)
  expect(started.every((flight) => flight.cancels === 0)).toBe(true)

  rerender(<SendStopButton showStop canSend stopping={false} onStop={() => {}} />)
  expect(flights).toHaveLength(2)
  expect(started.every((flight) => flight.reverses === 2)).toBe(true)

  started[0]?.finish()
  rerender(<SendStopButton showStop={false} canSend stopping={false} onStop={() => {}} />)
  expect(flights).toHaveLength(4)
  const arrow = flights.filter((flight) => flight.glyph === 'send').at(-1)
  expect(arrow?.frames).toEqual(sendStopFrames('send', false).arrow)
  expect(arrow?.options?.duration).toBe(160)
})

test('reduced motion fades the same button without a slide', () => {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
  installFlight()
  const { rerender } = render(<SendStopButton showStop={false} canSend stopping={false} onStop={() => {}} />)
  rerender(<SendStopButton showStop canSend stopping={false} onStop={() => {}} />)
  expect(flights).toHaveLength(2)
  for (const flight of flights) {
    expect(flight.options?.duration).toBe(150)
    expect(flight.frames.every((frame) => frame.transform === undefined)).toBe(true)
  }
  expect(flights[0]?.element.tagName).toBe('svg')
})

test('on a phone the circle is blue in every state, and the same blue at half with nothing to send', () => {
  installFlight()
  window.matchMedia = ((query: string) => ({
    matches: query === '(max-width: 767px)',
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
  const { rerender } = render(<SendStopButton showStop={false} canSend={false} stopping={false} onStop={() => {}} />)
  const button = screen.getByRole('button', { name: 'Send message' })
  expect(button.className.split(/\s+/)).toContain('bg-send')
  expect(button.className).not.toContain('bg-primary')
  expect(button.className).toContain('disabled:bg-send/50')
  expect(button.className).not.toContain('disabled:bg-ink/15')
  rerender(<SendStopButton showStop canSend={false} stopping={false} onStop={() => {}} />)
  expect(button.getAttribute('aria-label')).toBe('Stop the agent')
  expect(button.className.split(/\s+/)).toContain('bg-send')
})

type Flight = {
  glyph: string | null
  element: Element
  frames: Keyframe[]
  options: KeyframeAnimationOptions | undefined
  reverses: number
  cancels: number
  playState: AnimationPlayState
  onfinish: (() => void) | null
  finish: () => void
}

let flights: Flight[] = []

function installFlight() {
  flights = []
  Element.prototype.animate = function (frames, options) {
    const flight: Flight = {
      glyph: this.getAttribute('data-glyph'),
      element: this,
      frames: frames as Keyframe[],
      options: typeof options === 'number' ? { duration: options } : options,
      reverses: 0,
      cancels: 0,
      playState: 'running',
      onfinish: null,
      finish() {
        this.playState = 'finished'
        this.onfinish?.()
      },
    }
    flights.push(flight)
    return {
      get playState() {
        return flight.playState
      },
      set onfinish(handler: (() => void) | null) {
        flight.onfinish = handler
      },
      get onfinish() {
        return flight.onfinish
      },
      cancel() {
        flight.cancels += 1
        flight.playState = 'idle'
      },
      reverse() {
        flight.reverses += 1
      },
      finish() {
        flight.finish()
      },
    } as unknown as Animation
  }
}
