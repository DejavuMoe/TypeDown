import { expect, test } from 'nsh/test'
import { createRichEditor, RichEditorPlugin, StarterKit, TableKit, undo, type EditorRef, type EditorSelection,
  type RichNodeJSON } from 'nsh/base'
import { activeHeading, buildIndex, count, findMatches, highlightMatches, jumpTo, replaceMatches } from '../src/analysis'
import { createDocument } from '../src/markdown'

const editorFor = (doc: RichNodeJSON) => createRichEditor({ doc,
  extensions: [StarterKit.configure({ trailingNode: false }), TableKit], plugins: [new RichEditorPlugin('typedown-find')] })
const found = (doc: ReturnType<typeof createDocument>, query: string) =>
  findMatches(buildIndex(doc.editor), query).map(hit => doc.editor.textBetween(hit.from, hit.to))

test('source outline reads ATX and setext headings outside fences with UTF-16 offsets', () => {
  const source = '# Title 😀 ##\n\n~~~md\n# skip\n~~\n## skip\n~~~~\n\nName 李\n---\n\n   ###  End   here\n' +
    '    ## indented\n```\n# skip'
  const index = buildIndex(source)
  expect(index.headings).toEqual([
    { level: 1, title: 'Title 😀', pos: 0 },
    { level: 2, title: 'Name 李', pos: source.indexOf('Name') },
    { level: 3, title: 'End here', pos: source.indexOf('   ###') },
  ])
  expect(index.lines).toBe(source.split('\n').length)
  expect(index.lineStarts![2]).toBe(source.indexOf('~~~md'))
  expect(activeHeading(index.headings, -1)).toBe(-1)
  expect(activeHeading(index.headings, source.indexOf('Name'))).toBe(1)
  expect(activeHeading(index.headings, source.length)).toBe(2)
  expect(buildIndex('#NoSpace\n#\n####### too many\nText\n\n===').headings).toEqual([])
})

test('words and code points are counted alike in source and rich text, apart from UTF-16 match ranges', () => {
  const text = 'abc_123中文😀あア한𠀀 café e\u0301'
  const editor = editorFor({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  const rich = buildIndex(editor), source = buildIndex(text)
  expect(rich.words).toBe(source.words)
  expect(source.words).toBe(count(text).words)
  expect(rich.words).toBeGreaterThan(6)
  for (const index of [rich, source]) expect(index.characters).toBe(Array.from(text).length)
  expect([...findMatches(source, '𠀀')]).toEqual([{ from: text.indexOf('𠀀'), to: text.indexOf('𠀀') + 2 }])
  expect([...findMatches(rich, '𠀀')]).toEqual([{ from: text.indexOf('𠀀') + 1, to: text.indexOf('𠀀') + 3 }])
  expect(count('')).toEqual({ words: 0, characters: 0 })
  editor.dispose()
})

test('rich text spans cross marks and stop at images, breaks and blocks', () => {
  const editor = editorFor({ type: 'doc', content: [
    { type: 'paragraph' }, { type: 'horizontalRule' },
    { type: 'blockquote', content: [{ type: 'heading', attrs: { level: 2 }, content: [
      { type: 'text', text: '😀Al' }, { type: 'text', text: 'pha', marks: [{ type: 'bold' }] },
    ] }] },
    { type: 'paragraph', content: [
      { type: 'text', text: 'first' }, { type: 'image', attrs: { src: 'a.png', alt: 'a' } },
      { type: 'text', text: 'second' }, { type: 'hardBreak' }, { type: 'text', text: 'third' },
    ] },
  ] })
  const index = buildIndex(editor)
  expect(index.headings).toEqual([{ level: 2, title: '😀Alpha', pos: 5 }])
  expect(index.lines).toBe(3)
  expect([...findMatches(index, 'alpha')]).toEqual([{ from: 7, to: 12 }])
  for (const query of ['firstsecond', 'secondthird', 'Alphafirst', 'pha\nfirst']) expect(findMatches(index, query).length).toBe(0)
  for (const query of ['first', 'second', 'third']) {
    const [hit] = findMatches(index, query)
    expect(editor.textBetween(hit.from, hit.to)).toBe(query)
  }
  editor.dispose()
})

test('a literal is found whatever its case, in Chinese, across surrogate pairs and after a longer lowercase', () => {
  const doc = createDocument('Some **snow**, SOME rain. İstanbul some\n\n雪山和雪山😀雪')
  expect(found(doc, 'some')).toEqual(['Some', 'SOME', 'some'])
  expect(found(doc, 'SNOW')).toEqual(['snow'])
  expect(found(doc, '雪山')).toEqual(['雪山', '雪山'])
  expect(found(doc, '😀雪')).toEqual(['😀雪'])
  for (const query of ['', '\ud83d', 'x'.repeat(1025), 'rain. İstanbul some\n\n雪山']) expect(found(doc, query)).toEqual([])
  const many = createDocument('a '.repeat(10001))
  const hits = findMatches(buildIndex(many.editor), 'a')
  expect([hits.length, hits.truncated]).toEqual([10000, true])
  expect(replaceMatches(many.editor, hits, 'b').count).toBe(0)
  expect(many.snapshot()).toBe('a '.repeat(10001))
})

test('find options filter case, whole-word, regular-expression and selection matches', () => {
  const doc = createDocument('Alpha alpha alphabet ALPHA\n\nalpha'), index = buildIndex(doc.editor)
  const text = (options = {}) => findMatches(index, 'alpha', options).map(hit => doc.editor.textBetween(hit.from, hit.to))
  expect(text()).toEqual(['Alpha', 'alpha', 'alpha', 'ALPHA', 'alpha'])
  expect(text({ caseSensitive: true })).toEqual(['alpha', 'alpha', 'alpha'])
  expect(text({ wholeWord: true })).toEqual(['Alpha', 'alpha', 'ALPHA', 'alpha'])
  expect(text({ caseSensitive: true, wholeWord: true })).toEqual(['alpha', 'alpha'])
  expect(findMatches(index, 'ALPHA|alphabet', { regex: true, caseSensitive: true }).map(hit =>
    doc.editor.textBetween(hit.from, hit.to))).toEqual(['alphabet', 'ALPHA'])
  expect(text({ scope: { from: 1, to: 17 } })).toEqual(['Alpha', 'alpha'])
  doc.dispose()
})

test('jumps select without touching the history and ignore positions that do not exist', () => {
  const doc = createDocument('Alpha beta'), calls: EditorSelection[][] = []
  doc.editor.insertContent('x')
  jumpTo(doc.editor, 3, 6)
  expect(doc.editor.selection).toMatchObject({ anchor: 3, head: 6 })
  for (const bad of [-1, 1.5, 1e9]) jumpTo(doc.editor, bad)
  expect(doc.editor.selection).toMatchObject({ anchor: 3, head: 6 })
  doc.editor.run(undo())
  expect(doc.snapshot()).toBe('Alpha beta')
  const ref = { setSelections: (list: EditorSelection[]) => calls.push(list) } as unknown as EditorRef
  jumpTo(buildIndex('ab\ncd\n\nef'), 4, 7, ref)
  jumpTo(buildIndex('ab'), 3, 3, ref)
  expect(calls).toEqual([[{ anchor: { line: 1, column: 1 }, head: { line: 3, column: 0 } }]])
})

test('one replacement keeps the marks of its text, and all of them are one undo step', () => {
  const source = 'Some **snow**, some rain.\n\n> Some more *snow*.', doc = createDocument(source)
  const some = findMatches(buildIndex(doc.editor), 'some')
  expect(replaceMatches(doc.editor, some, 'Any', 1)).toMatchObject({ count: 1 })
  expect(doc.snapshot()).toBe(source.replace('some rain', 'Any rain'))
  expect(replaceMatches(doc.editor, findMatches(buildIndex(doc.editor), 'snow'), '冰').count).toBe(2)
  expect(doc.snapshot()).toBe('Some **冰**, Any rain.\n\n> Some more *冰*.')
  expect(replaceMatches(doc.editor, findMatches(buildIndex(doc.editor), '冰'), '').count).toBe(2)
  doc.editor.run(undo())
  expect(doc.snapshot()).toBe('Some **冰**, Any rain.\n\n> Some more *冰*.')
  doc.editor.run(undo())
  doc.editor.run(undo())
  expect(doc.snapshot()).toBe(source)
})

test('highlights and read-only copies never change the text', () => {
  const source = 'Title\n=====\n\nsome *some* text', doc = createDocument(source), copy = createDocument(source, '', true)
  const hits = findMatches(buildIndex(doc.editor), 'some')
  highlightMatches(doc.editor, hits, 1)
  highlightMatches(doc.editor, [], -1)
  expect(doc.snapshot()).toBe(source)
  expect(replaceMatches(copy.editor, findMatches(buildIndex(copy.editor), 'some'), 'none').count).toBe(0)
  expect(copy.snapshot()).toBe(source)
  expect(replaceMatches(doc.editor, [], 'none').count).toBe(0)
})
