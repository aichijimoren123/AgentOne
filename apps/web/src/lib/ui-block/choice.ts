/**
 * An option as it is shown on its button and as it is sent: the same string, so a tap can only say what the reader
 * saw. Line breaks become spaces, and characters that draw nothing (control and format characters, the tag block and
 * supplementary variation selectors that can carry hidden text) are taken out. U+200D stays: it joins emoji.
 */
export function choiceText(text: string): string {
  return text
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .replace(/(?!\u200d)\p{Cf}|[\u{e0100}-\u{e01ef}\u115f\u1160\u3164\uffa0]/gu, '')
    .trim()
}
