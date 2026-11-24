import type { Context } from 'hono'
import { streamSSE, type SSEStreamingApi } from 'hono/streaming'
import type { AppEnv } from './context.ts'

export type StreamSource = {
  initial: () => { event: string; data: unknown }
  subscribe: (send: (event: string, data: unknown) => void) => () => void
}

export type Streams = ReturnType<typeof createStreams>

/** Server-sent event streams, tracked per device so revoking a device also cuts its live connections. */
export function createStreams() {
  const streams = new Map<string, Set<() => void>>()

  function closeDevice(deviceId: string) {
    for (const close of streams.get(deviceId) ?? []) close()
  }

  /**
   * One SSE response: an initial event, then whatever `subscribe` forwards, with a ping every 15s.
   * Writes are chained so events keep their order.
   */
  function open(c: Context<AppEnv>, source: StreamSource) {
    const deviceId = c.get('device').id
    return streamSSE(c, async (stream: SSEStreamingApi) => {
      let aborted = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const abort = new Promise<void>((resolve) => {
        stream.onAbort(() => {
          aborted = true
          if (timer) clearTimeout(timer)
          resolve()
        })
      })

      const close = () => stream.abort()
      let mine = streams.get(deviceId)
      if (!mine) streams.set(deviceId, (mine = new Set()))
      mine.add(close)

      let chain = Promise.resolve()
      const unsubscribe = source.subscribe((event, data) => {
        chain = chain
          .then(async () => {
            if (aborted) return
            await stream.writeSSE({ event, data: JSON.stringify(data) })
          })
          .catch(() => {
            aborted = true
          })
      })

      const sleepOrAbort = (ms: number) => {
        const timeout = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, ms)
        })
        return Promise.race([timeout, abort]).finally(() => {
          if (timer) clearTimeout(timer)
        })
      }

      try {
        const first = source.initial()
        await stream.writeSSE({ event: first.event, data: JSON.stringify(first.data) })
        while (!aborted) {
          await sleepOrAbort(15_000)
          if (aborted) break
          await stream.writeSSE({ event: 'ping', data: '{}' })
        }
      } finally {
        unsubscribe()
        mine.delete(close)
        if (mine.size === 0) streams.delete(deviceId)
      }
    })
  }

  return { open, closeDevice }
}
