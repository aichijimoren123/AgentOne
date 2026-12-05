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
   * One SSE response: `subscribe` runs before `initial` (in the same tick) so nothing slips between
   * attaching and snapshotting, while buffering any early events so `initial` is always frame #1
   * and every write (including 15s pings) is strictly serialized.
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
      const write = (event: string, data: unknown) => {
        chain = chain
          .then(async () => {
            if (aborted) return
            await stream.writeSSE({ event, data: JSON.stringify(data) })
          })
          .catch(() => {
            aborted = true
          })
        return chain
      }

      const buffered: Array<{ event: string; data: unknown }> = []
      let ready = false
      const unsubscribe = source.subscribe((event, data) => {
        if (ready) void write(event, data)
        else buffered.push({ event, data })
      })

      try {
        const first = source.initial()
        ready = true
        const firstWrite = write(first.event, first.data)
        for (const item of buffered) void write(item.event, item.data)
        buffered.length = 0
        await firstWrite
        while (!aborted) {
          await Promise.race([
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 15_000)
            }),
            abort,
          ])
          if (timer) clearTimeout(timer)
          if (aborted) break
          await write('ping', {})
        }
      } finally {
        if (timer) clearTimeout(timer)
        unsubscribe()
        mine.delete(close)
        if (mine.size === 0) streams.delete(deviceId)
      }
    })
  }

  return { open, closeDevice }
}
