import { expect, test } from 'nsh/test'
import { createRichEditor, RichEditorPlugin, StarterKit, TableKit, undo, type EditorRef, type EditorSelection,
  type RichNodeJSON } from 'nsh/base'
import { activeHeading, activeRichHeading, activeSourceHeading, buildIndex, cancelReach, count, findMatches, gliding, highlightMatches, jumpTo,
  recount, replaceMatches, restoreScroll, sourceOffset, spaceCjk, type Tally, wordsIn } from '../src/analysis'
import { contentSize, createDocument } from '../src/markdown'

const editorFor = (doc: RichNodeJSON) => createRichEditor({ doc,
  extensions: [StarterKit.configure({ image: { inline: true }, trailingNode: false }), TableKit],
  plugins: [new RichEditorPlugin('typedown-find')] })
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

test('front matter at the head of a file, YAML or TOML, holds no heading in either outline', () => {
  const yaml = '---\ntitle: 湖\ntags: [a]\n---\n\n# 正文\n\nText\n---\n'
  const titles = (source: string) => buildIndex(source).headings.map(h => [h.level, h.title])
  expect(buildIndex(yaml).headings).toEqual([{ level: 1, title: '正文', pos: yaml.indexOf('# 正文') },
    { level: 2, title: 'Text', pos: yaml.indexOf('Text') }])
  expect(buildIndex(createDocument(yaml).editor).headings.map(h => [h.level, h.title])).toEqual([[1, '正文'],
    [2, 'Text']])
  expect([titles('+++\ntitle = "湖"\n+++\n## 二\n'), titles('---\na: 1\n...\n# 一'), titles('Intro\n---\n')])
    .toEqual([[[2, '二']], [[1, '一']], [[2, 'Intro']]])
  // Rules around a heading after a blank line are rules, not front matter.
  expect(titles('---\n\n# 一\n\n---\n')).toEqual([[1, '一']])
})

test('the source counts what the page counts, and an edit reads again only what it changed', () => {
  const text = '---\ntitle: 山\n---\n\n# 春 *spring*\n\n[TOC]\n\nA **bold** [link](https://example.org/a/b) 和 `code`。\n\n' +
    '- one\n- two\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```ts\nconst a = 1\n```\n\n$$\nx^2\n$$\n\n---\n\n[^1]: 注 note\n\n末尾 end'
  const page = (source: string) => { const { words, characters } = buildIndex(createDocument(source).editor)
    return { words, characters } }
  let was: Tally = { text, ...page(text) }
  const edits: ((s: string) => string)[] = [s => s.replace('bold', 'very bold'), s => s.replace('- two', '- two\n- three 三'),
    s => s.replace('---\n\n[^1]', '---\n\n新的一段 with words\n\n[^1]'), s => s.replace('```ts', '```'), s => 'New **first**\n\n' + s,
    s => s + '\n\nmore _words_', s => s.replace('# 春 *spring*\n\n', ''), s => s.replace(/^New.*\n\n/, ''), () => '', () => text]
  for (const edit of edits) { const next = edit(was.text); was = recount(next, was)
    expect([next, was.words, was.characters]).toEqual([next, ...Object.values(page(next))]) }
  expect(buildIndex(text, was).words).toBe(was.words)
  expect(buildIndex(text).words).toBeGreaterThan(was.words)
})

test('a selection has the words of its text and of the formulas in it, and all of the text as many as the document', () => {
  const text = '春天 one two $r^2$ three\n\n| a b | c |\n| --- | --- |\n| d | e |\n\n$$\nx + y\n$$\n\nlast words'
  const doc = createDocument(text), index = buildIndex(doc.editor), end = contentSize(doc.editor), { pos } = index.runs[0]
  expect(wordsIn(index, 0, end)).toBe(index.words)
  // From the start to any place and from there to the end: together as many as there are, but for a word cut in two.
  expect(wordsIn(index, 0, pos + 2)).toBe(2)
  expect(wordsIn(index, pos + 3, pos + 6)).toBe(1)
  const formula = index.atoms!.find(a => a.text === 'r^2')!.pos
  expect(wordsIn(index, formula, formula + 1)).toBe(count('r^2').words)
  expect(wordsIn(index, 0, formula) + wordsIn(index, formula, end)).toBe(index.words)
  expect([wordsIn(index, pos, pos), wordsIn(buildIndex(''), 0, 0)]).toEqual([0, 0])
  doc.dispose()
  // In the source the words are those written there; all of it still has as many as the page.
  const written = buildIndex(text, { words: 9, characters: 1 })
  expect([wordsIn(written, 0, text.length), wordsIn(written, 0, 2), wordsIn(written, 3, 10)]).toEqual([9, 2, 2])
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

// A model of the native view: a screen of 600 points that has measured only the blocks within two screens of what
// it shows. The others are guessed at 30 points each, and it can neither place them nor scroll to them.
function lazyView(heights: number[], sizes: number[]) {
  const known = heights.map(() => false), starts = [0]
  for (const size of sizes.slice(0, -1)) starts.push(starts.at(-1)! + size)
  const total = starts.at(-1)! + sizes.at(-1)!, screen = 600, moves: number[] = []
  let top = 0, selection = { anchor: 0, head: 0 }
  const tall = (i: number) => known[i] ? heights[i] : 30
  const tops = () => {
    const list = [0]
    for (let i = 1; i < heights.length; i++) list.push(list[i - 1] + tall(i - 1))
    return list
  }
  const content = () => tops().at(-1)! + tall(heights.length - 1)
  const block = (pos: number) => Math.max(0, starts.findLastIndex(start => start <= pos))
  function scroll(y: number) {
    top = Math.max(0, Math.min(y, content() - screen))
    moves.push(top)
    tops().forEach((at, i) => { if (at + tall(i) > top - 2 * screen && at < top + 3 * screen) known[i] = true })
  }
  scroll(0)
  moves.length = 0
  const editor = { dispatch: (tr: { selection: typeof selection }) => { selection = tr.selection },
    get selection() { return selection }, resolve: () => ({ end: total }),
    coordsAtPos: (pos: number) => known[block(pos)] ? { x: 0, y: tops()[block(pos)], width: 0, height: 20 } : null,
    posAtCoords: ({ y }: { y: number }) => {
      const i = tops().findLastIndex(at => at <= y)
      return known[i] ? starts[i] + 1 : null
    } }
  // The view brings a place it has measured to its middle, or to its top when asked to. `lands` keeps what it was asked.
  const lands: [number, { block?: string; animated?: boolean } | undefined][] = []
  const ref = { scrollToPosition: (pos: number, options?: { block?: string; animated?: boolean }) => {
      lands.push([pos, options])
      if (known[block(pos)]) scroll(tops()[block(pos)] - (options?.block === 'start' ? 0 : screen / 2)) },
    setScrollOffset: ({ y }: { y: number }) => scroll(y), scrollOffset: async () => ({ x: 0, y: top }) }
  // A place is shown once it stands near the middle of the screen, or as near as the ends of the document allow.
  const shows = (pos: number) => known[block(pos)] && (Math.abs(tops()[block(pos)] - top - screen / 2) < screen * 0.3 ||
    tops()[block(pos)] >= top && tops()[block(pos)] < top + screen && (!top || top >= content() - screen))
  // How far below the top of the view a measured place stands.
  const offset = (pos: number) => known[block(pos)] ? tops()[block(pos)] - top : null
  return { editor: editor as never, ref: ref as never, total, shows, moves, lands, offset, get selection() { return selection },
    extent: () => ({ content: content(), height: screen, top }) }
}
test('returning from source brings an unmeasured paragraph back into view without moving the caret', async () => {
  const view = lazyView(Array(300).fill(40), Array(300).fill(12)), middle = 2400, caret = middle + 15
  jumpTo(view.editor, caret)
  expect(view.offset(middle)).toBe(null)
  restoreScroll(view.editor, view.ref, middle, view.extent)
  for (let i = 0; i < 60 && !view.shows(middle); i++) await new Promise(resolve => setTimeout(resolve, 20))
  expect(view.shows(middle)).toBe(true)
  expect(view.shows(caret)).toBe(true)
  expect(view.selection).toMatchObject({ anchor: caret, head: caret })
})

test('a jump reaches a block the view has not measured, however unevenly the document is laid out', async () => {
  const short = (n: number) => Array.from({ length: n }, () => [20, 6]), long = (n: number) =>
    Array.from({ length: n }, () => [900, 4000])
  for (const blocks of [short(900), [...long(12), ...short(900)], [...short(900), ...long(12)],
    [...short(300), ...long(6), ...short(300), ...long(6), ...short(300)]]) {
    const view = lazyView(blocks.map(b => b[0]), blocks.map(b => b[1]))
    for (const part of [0.97, 0.5, 0.02, 0.8]) {
      const pos = Math.round(view.total * part), before = view.moves.length
      jumpTo(view.editor, pos, pos, view.ref, view.extent)
      // A jump takes its steps 50 ms apart. Once it has arrived, the steps that are left must not move it away.
      for (let i = 0; i < 150 && !view.shows(pos); i++) await new Promise(resolve => setTimeout(resolve, 20))
      await new Promise(resolve => setTimeout(resolve, 200))
      expect(view.shows(pos)).toBe(true)
      expect(view.moves.length - before).toBeLessThan(14)
    }
  }
  // A place already measured is shown at once, and without what the view reports of itself nothing is guessed.
  const near = lazyView([20, 20, 20], [6, 6, 6])
  jumpTo(near.editor, 8, 8, near.ref, near.extent)
  expect(near.shows(8)).toBe(true)
  const blind = lazyView(short(900).map(b => b[0]), short(900).map(b => b[1]))
  jumpTo(blind.editor, 5000, 5000, blind.ref)
  await new Promise(resolve => setTimeout(resolve, 150))
  expect(blind.moves).toEqual([])
}, 30000)

test('a match that was found is glided to like a heading, and leaves the page where it is while it is near the middle', async () => {
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  const view = lazyView([20, 20, 20, 900, 900], [6, 6, 6, 6, 6])
  jumpTo(view.editor, 26, 26, view.ref, view.extent, 'found')
  expect([view.lands, view.offset(26), gliding()]).toEqual([[[26, { block: 'center', animated: true }]], 300, true])
  await pause(760)
  expect([view.lands.length, gliding()]).toEqual([1, false])
  // A little above or below the middle it is seen well enough, where a heading would be moved to its place.
  const { setScrollOffset } = view.ref as { setScrollOffset: (at: { x: number; y: number }) => void }
  setScrollOffset({ x: 0, y: view.extent().top + 100 }); const at = view.offset(26)
  jumpTo(view.editor, 26, 26, view.ref, view.extent, 'found')
  await pause(120)
  expect([view.lands.length, view.offset(26), gliding()]).toEqual([1, at, false])
  jumpTo(view.editor, 26, 26, view.ref, view.extent, 'center')
  expect([view.lands.length, view.offset(26)]).toEqual([2, 300])
  cancelReach()
})

test('a jump from the outline glides its heading to the top of the view, and reaches one not yet measured without motion', async () => {
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  const near = lazyView([20, 20, 20, 900, 900], [6, 6, 6, 6, 6])
  expect(gliding()).toBe(false)
  jumpTo(near.editor, 8, 8, near.ref, near.extent, 'start')
  expect(near.lands).toEqual([[8, { block: 'start', animated: true }]])
  expect([near.offset(8), gliding()]).toEqual([0, true])
  // The glide is left the time to land, and what has landed is not moved again.
  await pause(760)
  expect([near.lands.length, near.offset(8), gliding()]).toEqual([1, 0, false])
  // With the typewriter on the heading glides to the middle instead.
  jumpTo(near.editor, 20, 20, near.ref, near.extent, 'center')
  expect(near.lands.at(-1)).toEqual([20, { block: 'center', animated: true }])
  expect(gliding()).toBe(true)
  // A jump of any other kind ends the glide. It is shown at once, in the middle and without motion.
  jumpTo(near.editor, 26, 26, near.ref, near.extent)
  expect(gliding()).toBe(false)
  await pause(260)
  expect([near.lands.slice(2), near.offset(26)]).toEqual([[[26, { block: 'center', animated: false }]], 300])
  // Nothing is asked of the view, and nothing is watched, when the place already is where it belongs.
  jumpTo(near.editor, 26, 26, near.ref, near.extent)
  jumpTo(near.editor, 26, 26, near.ref, near.extent, 'center')
  await pause(120)
  expect([near.lands.length, near.offset(26), gliding()]).toEqual([3, 300, false])
  jumpTo(near.editor, 26, 26, near.ref, near.extent, 'start')
  expect([near.lands.at(-1), near.offset(26), gliding()]).toEqual([[26, { block: 'start', animated: true }], 0, true])
  cancelReach()
  expect(gliding()).toBe(false)
  jumpTo(near.editor, 26, 26, near.ref, near.extent, 'start')
  expect([near.lands.length, gliding()]).toEqual([4, false])
  // Nor when the ends of the document keep it away: its first lines cannot leave the top, and a document
  // shorter than the view does not scroll at all.
  jumpTo(near.editor, 2, 2, near.ref, near.extent, 'start')
  await pause(760)
  expect(near.offset(2)).toBe(0)
  const asked = near.lands.length
  jumpTo(near.editor, 8, 8, near.ref, near.extent)
  jumpTo(near.editor, 2, 2, near.ref, near.extent, 'start')
  const brief = lazyView([20, 20, 20], [6, 6, 6])
  jumpTo(brief.editor, 8, 8, brief.ref, brief.extent, 'start')
  jumpTo(brief.editor, 14, 14, brief.ref, brief.extent)
  await pause(120)
  expect([near.lands.length - asked, brief.lands, brief.moves, gliding()]).toEqual([0, [], [], false])
  // A heading the view has yet to measure is closed in on first. The heights guessed on the way change as they
  // are measured, so it is put at the top without motion, and again until it rests there.
  const short = Array.from({ length: 900 }, () => [20, 6])
  const far = lazyView(short.map(b => b[0]), short.map(b => b[1])), pos = Math.round(far.total * 0.9)
  jumpTo(far.editor, pos, pos, far.ref, far.extent, 'start')
  expect([far.lands, gliding()]).toEqual([[], false])
  const rests = () => Math.abs(far.offset(pos) ?? 99) < 4
  for (let i = 0; i < 150 && !rests(); i++) await pause(20)
  await pause(400)
  expect(rests()).toBe(true)
  expect(far.lands.length).toBeGreaterThan(0)
  expect(far.lands.length).toBeLessThan(7)
  expect(far.lands.every(([at, o]) => at === pos && o?.block === 'start' && o.animated === false)).toBe(true)
  expect(gliding()).toBe(false)
}, 30000)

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

test('CJK and Latin text are spaced at their seams, beside code, formulas and addresses and never inside them', () => {
  const source = '---\ntitle: 标题Title\n---\n\n中文English混排123数字，こんにちはWorld，カタカナOK，Ελληνικά和кириллица。\n\n' +
    '使用`npm`安装，公式$E=mc^2$成立，邮件a@b.co联系，访问https://example.com/路径a了解。\n\n' +
    '**粗体Bold**与*斜体*Text，[链接Link](https://example.com/中文a)后，脚注[^n1]后<br>标签[参考Ref][引用ref1]。\n\n' +
    '```js\nconst 变量a = 1\n```\n\n| 表头A | B列 |\n| --- | --- |\n| 值1 | x |\n\n' +
    '> 引用Quote\n\n- 列表Item\n\n**中文*English***与<https://例子.com/a文>后\n'
  const doc = createDocument(source)
  expect(spaceCjk(doc.editor)).toBe(28)
  expect(doc.snapshot()).toBe('---\ntitle: 标题Title\n---\n\n中文 English 混排 123 数字，こんにちは World，カタカナ OK，Ελληνικά 和 кириллица。\n\n' +
    '使用 `npm` 安装，公式 $E=mc^2$ 成立，邮件 a@b.co 联系，访问 https://example.com/路径a了解。\n\n' +
    '**粗体 Bold** 与*斜体* Text，[链接 Link](https://example.com/中文a) 后，脚注[^n1]后<br>标签[参考Ref][引用ref1]。\n\n' +
    '```js\nconst 变量a = 1\n```\n\n| 表头 A | B 列 |\n| --- | --- |\n| 值 1 | x |\n\n' +
    '> 引用 Quote\n\n- 列表 Item\n\n**中文 *English*** 与 <https://例子.com/a文>后\n')
  // Spaced text has no seam left, and the whole pass is one step of the history.
  expect(spaceCjk(doc.editor)).toBe(0)
  expect(createDocument(doc.snapshot()).editor.doc.content).toEqual(doc.editor.doc.content)
  doc.editor.run(undo())
  expect(doc.snapshot()).toBe(source)
  expect(doc.editor.undoDepth).toBe(0)
})

test('spacing keeps to a selection, and leaves a read-only copy and text without a seam alone', () => {
  const doc = createDocument('中文English和中文Latin，第3章')
  const { from } = findMatches(buildIndex(doc.editor), '和')[0]
  expect(spaceCjk(doc.editor, { from, to: from + 5 })).toBe(1)
  expect(doc.snapshot()).toBe('中文English和中文 Latin，第3章')
  // A seam on the edge of the selection is outside it.
  expect(spaceCjk(doc.editor, { from: 3, to: 3 + 7 })).toBe(0)
  expect(spaceCjk(doc.editor, { from: 1, to: 11 })).toBe(2)
  expect(doc.snapshot()).toBe('中文 English 和中文 Latin，第3章')
  // A selected picture stays selected, and a block between two spaced ones keeps its own spelling.
  const mixed = createDocument('中文A\n\nTitle\n=====\n\n* item  \n\n![图](a.png)\n\n中文B尾\n')
  mixed.editor.dispatch({ steps: [], selection: { type: 'node', anchor: 23 } })
  expect(spaceCjk(mixed.editor)).toBe(3)
  expect(mixed.editor.selection).toEqual({ type: 'node', anchor: 24 })
  expect(mixed.snapshot()).toBe('中文 A\n\nTitle\n=====\n\n* item  \n\n![图](a.png)\n\n中文 B 尾\n')
  // A formula reads as Latin text wherever it stands, and a space beside it keeps the marks around both.
  const formulas = createDocument('$x$开头，**粗$y$体**，两式$a$$b$之间，`c`$d$，$e$。\n')
  expect(formulas.editor.doc.content?.[0].content?.filter(n => n.type === 'mathInline')).toHaveLength(6)
  expect(spaceCjk(formulas.editor)).toBe(5)
  expect(formulas.snapshot()).toBe('$x$ 开头，**粗 $y$ 体**，两式 $a$$b$ 之间，`c`$d$，$e$。\n')
  expect(spaceCjk(formulas.editor)).toBe(0)
  const copy = createDocument('中文English', '', true)
  expect(spaceCjk(copy.editor)).toBe(0)
  expect(copy.snapshot()).toBe('中文English')
  for (const plain of ['', 'Latin only, 123.', '只有中文，没有西文。', '中文 English 已有 123 空格', '100%完成（English）', '한글Latin'])
    expect(spaceCjk(createDocument(plain).editor)).toBe(0)
})

test('richIndex strips inline MARKER nodes from heading titles so revealed # prefixes never pollute the outline', () => {
  const doc = createDocument('## **Bold** title\n\n### Plain')
  doc.editor.dispatch({
    steps: [{ stepType: 'replace', from: 1, to: 1, slice: { content: [{ type: 'text', text: '## ', marks: [{ type: 'mdMarker' }] }] } }],
    meta: { addToHistory: false },
  } as never)
  const index = buildIndex(doc.editor)
  expect(index.headings.map(h => [h.level, h.title])).toEqual([[2, 'Bold title'], [3, 'Plain']])
  doc.dispose()
})

test('findMatches wholeWord handles surrogate pairs and monotonic multi-run jumps accurately', () => {
  const doc = createDocument('😀word😀 word a\\_word\\_b word😀\n\n' + Array.from({ length: 80 }, (_, i) => `para ${i} word`).join('\n\n'))
  const index = buildIndex(doc.editor)
  const all = findMatches(index, 'word')
  const whole = findMatches(index, 'word', { wholeWord: true })
  expect(all.length).toBe(84)
  expect(whole.length).toBe(83)
  expect(whole.every(h => doc.editor.textBetween(h.from, h.to) === 'word')).toBe(true)
  doc.dispose()
})

test('#145 activeRichHeading and activeSourceHeading resolve live positions before index rebuilds', () => {
  const md = '---\ntitle: Test\n---\n\nIntro\n\n# Pail\n\nSection one\n\n## Next\n\nEnd\n'
  const doc = createDocument(md), editor = doc.editor
  const idx = buildIndex(editor), indexedSize = contentSize(editor)
  expect(idx.headings.map(h => h.title)).toEqual(['Pail', 'Next'])
  // Typing in intro paragraph pushes caret past stale # Pail offset: active heading stays -1.
  const introEnd = idx.runs[0].pos + idx.runs[0].text.length
  editor.dispatch({ steps: [{ stepType: 'replace', from: introEnd, to: introEnd,
    slice: { content: [{ type: 'text', text: ' added words before heading' }] } }] })
  const afterIntro = introEnd + ' added words before heading'.length
  expect(afterIntro).toBeGreaterThan(idx.headings[0].pos)
  expect(activeRichHeading(editor, idx.headings, indexedSize, afterIntro)).toBe(-1)
  // Deleting before # Pail shifts # Pail left: moving into shifted # Pail immediately resolves to 0.
  const idx2 = buildIndex(editor), size2 = contentSize(editor)
  const delFrom = idx2.runs[0].pos + 5, delTo = idx2.runs[0].pos + idx2.runs[0].text.length
  editor.dispatch({ steps: [{ stepType: 'replace', from: delFrom, to: delTo }] })
  const shiftedPail = idx2.headings[0].pos - (delTo - delFrom)
  expect(activeRichHeading(editor, idx2.headings, size2, delFrom)).toBe(-1)
  expect(activeRichHeading(editor, idx2.headings, size2, shiftedPail)).toBe(0)
  // Typing inside # Pail keeps row 0 active; typing near ## Next boundary stays on row 0.
  const idx3 = buildIndex(editor), size3 = contentSize(editor)
  editor.dispatch({ steps: [{ stepType: 'replace', from: idx3.headings[0].pos + 4, to: idx3.headings[0].pos + 4,
    slice: { content: [{ type: 'text', text: ' extended' }] } }] })
  expect(activeRichHeading(editor, idx3.headings, size3, idx3.headings[0].pos + 13)).toBe(0)
  // Duplicate identical headings shifted by exact gap fall back cleanly to live scan.
  const dup = createDocument('x\n\n# A\n\n# A\n'), dupIdx = buildIndex(dup.editor), dupSize = contentSize(dup.editor)
  const gap = dupIdx.headings[1].pos - dupIdx.headings[0].pos
  dup.editor.dispatch({ steps: [{ stepType: 'replace', from: 2, to: 2,
    slice: { content: [{ type: 'text', text: 'z'.repeat(gap) }] } }] })
  expect(activeRichHeading(dup.editor, dupIdx.headings, dupSize, 2 + gap)).toBe(-1)
  expect(activeRichHeading(dup.editor, dupIdx.headings, dupSize, dupIdx.headings[0].pos + gap)).toBe(0)
  expect(activeRichHeading(dup.editor, dupIdx.headings, dupSize, dupIdx.headings[1].pos + gap)).toBe(1)
  dup.dispose(); doc.dispose()

  // Source mode: activeSourceHeading + sourceOffset across insertions, newlines and deletions.
  const srcIdx = buildIndex(md)
  const inserted = md.replace('Intro', 'Intro with lots of extra text before heading')
  const caretPos = inserted.indexOf('\n\n# Pail')
  expect(caretPos).toBeGreaterThan(srcIdx.headings[0].pos)
  expect(activeSourceHeading(inserted, srcIdx.headings, md.length, caretPos)).toBe(-1)
  expect(activeSourceHeading(inserted, srcIdx.headings, md.length, inserted.indexOf('# Pail'))).toBe(0)
  // Deleting text before # Pail shifts # Pail earlier; stepping into # Pail resolves to 0 immediately.
  const shorter = inserted.replace(' with lots of extra text before heading', '')
  const insIdx = buildIndex(inserted)
  expect(activeSourceHeading(shorter, insIdx.headings, inserted.length, shorter.indexOf('# Pail'))).toBe(0)
  expect(activeSourceHeading(shorter, insIdx.headings, inserted.length, shorter.indexOf('Intro') + 5)).toBe(-1)
  // Creating a new heading above # Pail does not falsely highlight # Pail before refresh.
  const withNew = md.replace('Intro', '# Brand New')
  expect(activeSourceHeading(withNew, srcIdx.headings, md.length, withNew.indexOf('# Brand New') + 4)).toBe(-1)
  expect(activeSourceHeading(withNew, srcIdx.headings, md.length, withNew.indexOf('# Pail'))).toBe(0)
  // sourceOffset uses live newlines when text is ahead of index and clamps column to line end.
  const multiline = md.replace('Intro', 'Intro\nLine two\nLine three')
  expect(sourceOffset(multiline, 5, 4, srcIdx)).toBe(multiline.indexOf('Line two') + 4)
  expect(sourceOffset(multiline, 4, 999, srcIdx)).toBe(multiline.indexOf('Intro') + 5)
})
