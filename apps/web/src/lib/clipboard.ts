/**
 * Copies text. `navigator.clipboard` only exists on secure origins (https or localhost), so a
 * phone opening the desk at http://<lan-ip> falls back to the older selection-based copy.
 */
export async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.append(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  if (!ok) throw new Error('Copy is not available here.')
}
