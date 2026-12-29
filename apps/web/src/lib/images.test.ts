import { afterEach, beforeEach, expect, test } from 'bun:test'
import { shrinkImage, startImage } from './images'

const realBitmap = globalThis.createImageBitmap
const realToBlob = HTMLCanvasElement.prototype.toBlob
const realGetContext = HTMLCanvasElement.prototype.getContext
let asked: { type?: string; quality?: number; width: number; height: number }[]
/** What this browser can write; anything else comes out as PNG, as canvas does. */
let writes: string[]
let size: { width: number; height: number }

beforeEach(() => {
  asked = []
  writes = ['image/png', 'image/jpeg', 'image/webp']
  size = { width: 3200, height: 1600 }
  globalThis.createImageBitmap = (async () => ({ ...size, close() {} })) as typeof createImageBitmap
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage() {} })) as never
  HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
    asked.push({ type, quality, width: this.width, height: this.height })
    done(new Blob(['small'], { type: type && writes.includes(type) ? type : 'image/png' }))
  }
})

afterEach(() => {
  globalThis.createImageBitmap = realBitmap
  HTMLCanvasElement.prototype.toBlob = realToBlob
  HTMLCanvasElement.prototype.getContext = realGetContext
})

const image = (type: string, bytes = 10) => new File([new Uint8Array(bytes)], 'shot', { type })

test('a picked image goes as it is, whatever its size, up to the upload limit', () => {
  const file = image('image/png', 9 * 1024 * 1024)
  const draft = startImage(file)
  expect(draft).toMatchObject({ state: 'uploading', progress: 0, mimeType: 'image/png', size: file.size, data: '' })
  expect(draft.blob).toBe(file)
  expect(asked).toEqual([])

  const huge = image('image/png')
  Object.defineProperty(huge, 'size', { value: 50 * 1024 * 1024 + 1 })
  expect(startImage(huge)).toMatchObject({ state: 'error', error: 'Each image must be under 50 MB.', blob: null })
})

test('for an older host a big PNG is scaled down and written as WebP, a big photo as JPEG', async () => {
  expect((await shrinkImage(image('image/png'))).type).toBe('image/webp')
  expect(asked).toEqual([{ type: 'image/webp', quality: 0.9, width: 1600, height: 800 }])
  expect((await shrinkImage(image('image/jpeg'))).type).toBe('image/jpeg')
})

test('a browser that cannot write WebP sends the PNG it wrote, under its real type', async () => {
  writes = ['image/png', 'image/jpeg']
  expect((await shrinkImage(image('image/png'))).type).toBe('image/png')
})

test('for an older host a small image and a GIF stay as they are; a GIF over 8 MB is refused', async () => {
  size = { width: 800, height: 600 }
  const small = image('image/png')
  expect(await shrinkImage(small)).toBe(small)
  const gif = image('image/gif')
  expect(await shrinkImage(gif)).toBe(gif)
  expect(asked).toEqual([])
  await expect(shrinkImage(image('image/gif', 8 * 1024 * 1024 + 1))).rejects.toThrow('Each image must be under 8 MB')
})
