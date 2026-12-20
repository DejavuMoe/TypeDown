import { expect, test } from 'nsh/test'
import { buildIndex, jumpTo } from '../src/analysis'
import { DIAGRAMS_PER_DOCUMENT } from '../src/diagram'
import { createDocument } from '../src/markdown'

const figure = '```mermaid\ngraph LR\nA-->B\n```'

test('the copy an export reads is read-only, and jumps in it leave the document, its selection and its undo alone', () => {
  const source = '# 春天\n\n[TOC]\n\n## Second\n\n$x^2$[^x]\n\n## Second\n\n[^x]: 说明'
  const d = createDocument(source), selection = d.editor.selection, copy = createDocument(d.snapshot(), '', true)
  const { headings, runs } = buildIndex(copy.editor)
  expect(copy.editor.isEditable).toBe(false)
  expect(headings.map(h => h.title)).toEqual(['春天', 'Second', 'Second'])
  for (const pos of [headings[2].pos, runs.at(-1)!.pos]) {
    jumpTo(copy.editor, pos)
    expect(copy.editor.selection.head).toBe(pos)
  }
  expect(copy.editor.getText()).toContain('[^x]')
  expect(d.editor.selection).toEqual(selection)
  expect(d.editor.undoDepth).toBe(0)
  expect([d.snapshot(), copy.snapshot()]).toEqual([source, source])
  copy.dispose()
  d.dispose()
})

test('a diagram is one atom in a document and in its copy, so both find a heading at the same place', () => {
  const source = `# 湖\n\n${figure}\n\n## 岸\n\n$$\nx^2\n$$\n\n### 底\n\n文`
  const d = createDocument(source), copy = createDocument(d.snapshot(), '', true)
  const [written, read] = [d, copy].map(doc => buildIndex(doc.editor).headings)
  expect(read.map(h => [h.level, h.title])).toEqual([[1, '湖'], [2, '岸'], [3, '底']])
  expect(read.map(h => h.pos)).toEqual(written.map(h => h.pos))
  jumpTo(copy.editor, read[2].pos)
  expect(copy.editor.selection.head).toBe(read[2].pos)
  expect(copy.editor.getText().slice(-1)).toBe('文')
  copy.dispose()
  d.dispose()
})

test(`a document and its copy draw up to ${DIAGRAMS_PER_DOCUMENT} diagrams, and only web pictures leave the disk`, () => {
  const images = '![remote](https://example.com/r.png)\n\n![good](pic.png)\n\n> ![share](//server/x.jpg)\n\n' +
    '| A |\n| --- |\n| ![host](file://server/r.png) |\n\n![data](data:image/png;base64,AAAA) ![ftp](ftp://example.com/a.png)'
  // A block that cannot be drawn is still a diagram: its card says why and shows its source.
  const source = images + '\n\n```mermaid\nunknownKind\n```\n\n' + Array(DIAGRAMS_PER_DOCUMENT + 2).fill(figure).join('\n\n')
  for (const readOnly of [false, true]) {
    const d = createDocument(source, '/book/doc.md', readOnly), blocks = d.editor.doc.content!, found: string[] = []
    const visit = (n: (typeof blocks)[number]): unknown => n.type === 'image' ? found.push(String(n.attrs!.src)) :
      n.content?.forEach(visit)
    blocks.forEach(visit)
    // An http(s) picture keeps its address for Preferences to allow; shared drives and other schemes have none.
    expect(found).toEqual(['https://example.com/r.png', '/book/pic.png', '', '', 'data:image/png;base64,AAAA', ''])
    expect(blocks.filter(n => n.type === 'diagram').length).toBe(DIAGRAMS_PER_DOCUMENT)
    expect(blocks.find(n => n.type === 'diagram')!.attrs!.source).toBe('unknownKind')
    // A diagram keeps the word of its fence; past the limit the rest stay code blocks.
    expect(blocks.filter(n => n.type === 'diagram' && n.attrs?.language === 'mermaid').length)
      .toBe(DIAGRAMS_PER_DOCUMENT)
    expect(blocks.filter(n => n.type === 'codeBlock' && n.attrs?.language === 'mermaid').length).toBe(3)
    expect(d.snapshot()).toBe(source)
    d.dispose()
  }
})
