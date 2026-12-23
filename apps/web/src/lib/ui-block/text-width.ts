/** Roughly how wide a line of text is, in em: Chinese, Japanese and Korean characters are a full one. */
export function textWidth(text: string): number {
  let width = 0
  for (const char of text) width += /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(char) ? 1 : 0.55
  return width
}
