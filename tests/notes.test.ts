// Footnote helpers, superscript hit targets, and outline stability while editing footnotes (#85).
import { expect, test } from 'nsh/test'
import { createDocument } from '../src/markdown'
import { findNote, findReference, inlineNodes, noteContent, plainNotes } from '../src/notes'
import { box, launch, source } from './kit'

test('inlineNodes and noteContent parse emphasis, code, links and CJK line joins', () => {
  const nodes = inlineNodes('See **bold**, *em*, `code`, ~~del~~ and [site](https://example.org)')
  expect(nodes.map(n => [n.text, n.marks?.map(m => m.type) ?? []])).toEqual([
    ['See ', []],
    ['bold', ['bold']],
    [', ', []],
    ['em', ['italic']],
    [', ', []],
    ['code', ['code']],
    [', ', []],
    ['del', ['strike']],
    [' and ', []],
    ['site', ['link']],
  ])
  // CJK lines join without a space; Latin lines join with one; blank lines insert hardBreak.
  const cjk = noteContent('第一行\n第二行\n\nNext\nline')
  expect(cjk.map(n => n.type === 'hardBreak' ? '\n' : n.text).join('')).toBe('第一行第二行\nNext line')
})

test('findNote, findReference and plainNotes locate footnotes and convert them cleanly', () => {
  const doc = createDocument('Body[^1] text.\n\n[^1]: Note text.\n')
  const found = findNote(doc.editor.doc, '1')
  expect(found?.text).toBe('Note text.')
  expect(findReference(doc.editor.doc, '1')).toBeGreaterThan(0)
  const plain = plainNotes(doc.editor.doc.content ?? [])
  expect(plain[0].content?.some(n => n.text === '[1]')).toBe(true)
  expect(plain[1].type).toBe('paragraph')
  doc.dispose()
})

test('footnote superscript uses layout alignment without translate and has a comfortable clickable target', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: 'Body[^1] here.\n\n[^1]: Footnote detail' })
  await app.waitFor('id:note-ref')
  await app.waitFor('id:note-def')
  const refBox = box(app, 'note-ref'), lineBox = app.layout('text:Body\ufffc here.')!
  // Comfortable clickable pill dimensions aligned in layout (above line bottom, no translate detachment).
  expect(refBox.width).toBeGreaterThanOrEqual(16)
  expect(refBox.height).toBeGreaterThanOrEqual(12)
  expect(refBox.y).toBeLessThan(lineBox.y + lineBox.height - refBox.height)
  // Hovering and pressing the superscript work cleanly at its layout box.
  await app.hover('id:note-ref')
  await app.press('id:note-ref')
  expect(await source(app)).toBe('Body[^1] here.\n\n[^1]: Footnote detail')
}, 22000)

test('editing a footnote at the bottom of a long document keeps the outline locked on its section', async () => {
  const app = await launch()
  const filler = (name: string) => Array.from({ length: 18 }, (_, i) => `${name} 的第 ${i + 1} 段正文。`).join('\n\n')
  const text = [
    '# 第一章', filler('一'),
    '## 第二章', filler('二'),
    '## 尾章', '引用脚注[^1]的段落。', '', '[^1]: 简短注释',
  ].join('\n\n')
  await app.paste('id:rich', { text })
  await app.waitFor('id:heading-2')
  // Navigate to the final section at the bottom of the document.
  await app.press('id:heading-2')
  await app.waitUntil(() => app.accessibility('id:heading-2')?.selected === true)
  await app.waitFor('id:note-text')
  // Open the footnote for editing and expand it with several lines so the content height grows.
  await app.press('id:note-text')
  await app.waitFor('id:note-input')
  await app.type('id:note-input', '\n第二行补充\n第三行补充\n第四行补充\n第五行补充')
  await app.wait(500)
  // The outline must stay on `heading-2` (尾章), never jumping back up to an earlier heading!
  expect(app.accessibility('id:heading-2')?.selected).toBe(true)
  expect(app.accessibility('id:heading-1')?.selected).toBe(false)
  await app.keyboard.press('escape')
  await app.waitFor('id:note-input', { state: 'gone' })
  expect(app.accessibility('id:heading-2')?.selected).toBe(true)
  expect(await source(app)).toContain('第五行补充')
}, 30000)
