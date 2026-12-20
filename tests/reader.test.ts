import { setTextSelection } from 'nsh/base'
import { expect, test } from 'nsh/test'
import { buildIndex, jumpTo } from '../src/analysis'
import { activePreview, createDocument } from '../src/markdown'

const figure = '```mermaid\ngraph LR\nA-->B\n```'
// The preview under a caret placed at `pos`.
function previewAt(source: string, pos: number) {
  const { editor, dispose } = createDocument(source)
  editor.run(setTextSelection(pos))
  try { return activePreview(editor) } finally { dispose() }
}

test('the reading copy is read-only, and jumps in it leave the document, its selection and its undo alone', () => {
  const source = '# 春天\n\n[TOC]\n\n## Second\n\n$x^2$[^x]\n\n## Second\n\n[^x]: 说明'
  const d = createDocument(source), selection = d.editor.selection, copy = createDocument(d.snapshot(), '', true)
  const { headings, runs } = buildIndex(copy.editor)
  expect(copy.editor.isEditable).toBe(false)
  expect(headings.map(h => h.title)).toEqual(['春天', 'Second', 'Second'])
  for (const pos of [headings[2].pos, runs.at(-1)!.pos]) {
    jumpTo(copy.editor, pos)
    expect(copy.editor.selection.head).toBe(pos)
  }
  expect(copy.editor.getText()).toContain('$x^2$[^x]')
  expect(d.editor.selection).toEqual(selection)
  expect(d.editor.undoDepth).toBe(0)
  expect([d.snapshot(), copy.snapshot()]).toEqual([source, source])
  copy.dispose()
  d.dispose()
})

test('a diagram stands where its code was, so the reading copy finds a heading by its own index', () => {
  const source = `# 湖\n\n${figure}\n\n## 岸\n\n文`
  const d = createDocument(source), copy = createDocument(d.snapshot(), '', true)
  const [written, read] = [d, copy].map(doc => buildIndex(doc.editor).headings)
  // The outline lists the same headings for both, and the one after the diagram is at another place in each.
  expect(read.map(h => [h.level, h.title])).toEqual(written.map(h => [h.level, h.title]))
  expect([read[0].pos, read[1].pos < written[1].pos]).toEqual([written[0].pos, true])
  jumpTo(copy.editor, read[1].pos)
  expect(copy.editor.selection.head).toBe(read[1].pos)
  expect(copy.editor.getText().slice(-3)).toBe(d.editor.getText().slice(-3))
  copy.dispose()
  d.dispose()
})

test('reading draws up to 16 diagrams, and no view ever gets a remote image to load', () => {
  const images = '![remote](https://example.com/r.png)\n\n![good](pic.png)\n\n> ![share](//server/x.jpg)\n\n' +
    '| A |\n| --- |\n| ![host](file://server/r.png) |\n\n![data](data:image/png;base64,AAAA) ![ftp](ftp://example.com/a.png)'
  // A block that cannot be drawn stays code and takes no place among the sixteen.
  const source = images + '\n\n```mermaid\nunknownKind\n```\n\n' + Array(18).fill(figure).join('\n\n')
  for (const reading of [false, true]) {
    const d = createDocument(source, '/book/doc.md', reading), blocks = d.editor.doc.content!, found: string[] = []
    const visit = (n: (typeof blocks)[number]): unknown => n.type === 'image' ? found.push(String(n.attrs!.src)) :
      n.content?.forEach(visit)
    blocks.forEach(visit)
    expect(found).toEqual(['', '/book/pic.png', '', '', 'data:image/png;base64,AAAA', ''])
    expect(blocks.filter(n => n.type === 'diagram').length).toBe(reading ? 16 : 0)
    expect(blocks.filter(n => n.attrs?.language === 'mermaid').length).toBe(reading ? 3 : 19)
    if (reading) expect(blocks.find(n => n.type === 'diagram')!.attrs!.source).toBe('graph LR\nA-->B')
    expect(d.snapshot()).toBe(source)
    d.dispose()
  }
})

test('the formula under the caret is previewed, while prices, code and other text are not', () => {
  expect(previewAt('甲 $x+y$ 乙', 5)).toEqual({ kind: 'math', text: 'x+y' })
  expect(previewAt('甲 $x+y$ 乙', 2)).toBe(null)
  expect(previewAt('甲 $x+y$ 乙', 9)).toBe(null)
  expect(previewAt('Let $ x $ be a variable.', 7)).toEqual({ kind: 'math', text: 'x' })
  expect(previewAt('a $x$ and $y_1$ b', 13)).toEqual({ kind: 'math', text: 'y_1' })
  expect(previewAt('# Title $E=mc^2$', 12)).toEqual({ kind: 'math', text: 'E=mc^2' })
  for (const [source, pos] of [['From $5 to $10', 9], ['`$a$` code', 3], ['plain text', 4],
    ['$' + 'x'.repeat(8192) + '$', 5], ['```js\n$x$\n```', 3]] as const) expect(previewAt(source, pos)).toBe(null)
})

test('a Mermaid block under the caret is previewed from its own text, up to a bounded size', () => {
  expect(previewAt('Intro\n\n' + figure, 10)).toEqual({ kind: 'diagram', text: 'graph LR\nA-->B' })
  expect(previewAt('Intro\n\n' + figure, 3)).toBe(null)
  expect(previewAt('```mermaid\n' + 'A-->B\n'.repeat(2731) + '```', 3)).toBe(null)
  const d = createDocument(figure)
  d.editor.run(setTextSelection(3))
  d.editor.insertContent('X')
  expect(activePreview(d.editor)).toEqual({ kind: 'diagram', text: 'grXaph LR\nA-->B' })
  expect(d.snapshot()).toBe('```mermaid\ngrXaph LR\nA-->B\n```')
  d.dispose()
})
