import { expect, test } from 'bun:test'
import {
  attachmentPath,
  formatAttachmentSize,
  formatFooter,
  normalizeMimeType,
  sanitizeAttachmentName,
  splitFooter,
} from './attachment-footer.ts'

const pdf = { id: 'att_x1y2z3', name: 'report.pdf', size: 1_258_291, mimeType: 'application/pdf' }
const docx = {
  id: 'att_a9-b_8c7',
  name: 'notes (final).docx',
  size: 36 * 1024,
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

test('the footer lists each file under the text', () => {
  expect(formatFooter('Summarize these', [pdf, docx])).toBe(
    [
      'Summarize these',
      '',
      '<attachments>',
      '- .agentone/attachments/att_x1y2z3/report.pdf (1.2 MB, application/pdf)',
      '- .agentone/attachments/att_a9-b_8c7/notes (final).docx (36 KB, application/vnd.openxmlformats-officedocument.wordprocessingml.document)',
      '</attachments>',
    ].join('\n'),
  )
})

test('no files means no footer, and files alone need no text', () => {
  expect(formatFooter('Just words  ', [])).toBe('Just words')
  expect(formatFooter('', [pdf])).toBe(
    '<attachments>\n- .agentone/attachments/att_x1y2z3/report.pdf (1.2 MB, application/pdf)\n</attachments>',
  )
})

test('splitting gives back the text and the files', () => {
  const split = splitFooter(formatFooter('Line one\nLine two', [pdf, docx]))
  expect(split.text).toBe('Line one\nLine two')
  expect(split.files).toEqual([
    { ...pdf, path: attachmentPath(pdf.id, pdf.name), size: Math.round(1.2 * 1024 ** 2) },
    { ...docx, path: attachmentPath(docx.id, docx.name) },
  ])
  expect(splitFooter(formatFooter('', [pdf])).text).toBe('')
})

test('the original of an image in the message says how it is shown there, and is marked when read back', () => {
  const shot = { id: 'att_s1', name: 'shot.png', size: 2048, mimeType: 'image/png' }
  const scaled = { width: 2000, height: 1389, originalWidth: 2880, originalHeight: 2000 }
  const whole = { width: 800, height: 600, originalWidth: 800, originalHeight: 600 }
  const text = formatFooter('Look', [{ ...shot, shown: scaled }, { ...shot, id: 'att_s2', shown: whole }, docx])
  expect(text.split('\n').slice(3, 5)).toEqual([
    '- .agentone/attachments/att_s1/shot.png (2 KB, image/png, shown in this message at 2000x1389 of 2880x2000)',
    '- .agentone/attachments/att_s2/shot.png (2 KB, image/png, shown in this message)',
  ])
  const split = splitFooter(text)
  expect(split.text).toBe('Look')
  expect(split.files.map((file) => [file.id, file.shown])).toEqual([
    ['att_s1', true],
    ['att_s2', true],
    [docx.id, undefined],
  ])
})

test('only a well-formed block at the very end is split', () => {
  const footer = formatFooter('', [pdf])
  const cases = [
    'no footer here',
    `${footer}\n\nand then more words`,
    `${footer.replace('(1.2 MB', '(lots')}`,
    `${footer.replace('</attachments>', '- something I typed\n</attachments>')}`,
    'what is <attachments>\n- .agentone/attachments/att_x/a.txt (1 B, text/plain)\n</attachments>',
    '<attachments>\n</attachments>',
    '<attachments>junk\n- .agentone/attachments/att_x/a.txt (1 B, text/plain)\n</attachments>',
    '<attachments>\n- ../../etc/passwd (1 B, text/plain)\n</attachments>',
  ]
  for (const text of cases) expect(splitFooter(text)).toEqual({ text, files: [] })
})

test('the last block wins when the text quotes an earlier one', () => {
  const quoted = formatFooter('', [docx])
  const split = splitFooter(formatFooter(`Earlier I sent:\n${quoted}`, [pdf]))
  expect(split.text).toBe(`Earlier I sent:\n${quoted}`)
  expect(split.files.map((file) => file.id)).toEqual([pdf.id])
})

test('file names become one safe path segment', () => {
  expect(sanitizeAttachmentName('report.pdf')).toBe('report.pdf')
  expect(sanitizeAttachmentName('../../etc/passwd')).toBe('passwd')
  expect(sanitizeAttachmentName('C:\\Users\\me\\a:b.txt')).toBe('a_b.txt')
  expect(sanitizeAttachmentName('line\nbreak\u0000.txt')).toBe('line_break_.txt')
  expect(sanitizeAttachmentName('..')).toBe('file')
  expect(sanitizeAttachmentName('  .hidden ')).toBe('hidden')
  expect(sanitizeAttachmentName('dir/')).toBe('file')
  expect(sanitizeAttachmentName('报告 v2.docx')).toBe('报告 v2.docx')
  expect(Array.from(sanitizeAttachmentName('长'.repeat(300))).length).toBe(200)
})

test('odd MIME types fall back to octet-stream', () => {
  expect(normalizeMimeType('application/pdf')).toBe('application/pdf')
  expect(normalizeMimeType('Text/HTML; charset=utf-8')).toBe('text/html')
  expect(normalizeMimeType('image/svg+xml')).toBe('image/svg+xml')
  expect(normalizeMimeType('')).toBe('application/octet-stream')
  expect(normalizeMimeType(null)).toBe('application/octet-stream')
  expect(normalizeMimeType('not a type')).toBe('application/octet-stream')
  expect(normalizeMimeType('text/plain, evil)')).toBe('application/octet-stream')
})

test('sizes read like a file browser', () => {
  expect(formatAttachmentSize(0)).toBe('0 B')
  expect(formatAttachmentSize(512)).toBe('512 B')
  expect(formatAttachmentSize(1536)).toBe('1.5 KB')
  expect(formatAttachmentSize(36 * 1024)).toBe('36 KB')
  expect(formatAttachmentSize(50 * 1024 ** 2)).toBe('50 MB')
  expect(formatAttachmentSize(1023.9 * 1024)).toBe('1 MB')
})
