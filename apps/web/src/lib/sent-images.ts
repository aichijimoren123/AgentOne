/**
 * Images this browser just sent, by upload id. The transcript draws them from here: the bytes are already on this
 * device, and asking the host for them would send the picture back over the line it has just crossed.
 */
const MAX_KEPT = 24
const sent = new Map<string, { blob: Blob; url: string }>()

export function keepSentImage(id: string, blob: Blob) {
  if (sent.has(id)) return
  sent.set(id, { blob, url: URL.createObjectURL(blob) })
  // The oldest go first. A tile already drawn keeps its picture, and its next render asks the host.
  for (const [oldest, { url }] of sent) {
    if (sent.size <= MAX_KEPT) break
    URL.revokeObjectURL(url)
    sent.delete(oldest)
  }
}

export function sentImageUrl(id: string) {
  return sent.get(id)?.url ?? null
}

export function sentImageBlob(id: string) {
  return sent.get(id)?.blob ?? null
}
