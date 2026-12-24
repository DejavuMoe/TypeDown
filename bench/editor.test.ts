import { randomUUID } from 'crypto'
import { mkdir, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { expect, test } from 'nsh/test'
import { command, setTextSelection, undo } from 'nsh/base'
import { buildIndex, findMatches, jumpTo, replaceMatches, spaceCjk } from '../src/analysis'
import { collectMarkdown, searchFolder } from '../src/disk'
import { contextBundle } from '../src/export'
import { DOCUMENT_LIMIT, TOKEN_LIMIT, createHighlighter } from '../src/highlight'
import { createDocument } from '../src/markdown'
import { weigh } from '../src/weight'
import { createTab } from '../src/workspace'

test('100k words, 10k paragraphs, 250 headings, table and code', () => {
  const lines: string[] = []
  for (let i = 0; i < 10_000; i++) {
    if (i % 40 === 0) lines.push(`## Trail ${i / 40} NEEDLE`)
    lines.push(`At station ${i} the last train rolls into the valley.`)
  }
  lines.push('| Place | Time |\n| --- | ---: |\n| Station | 19:50 |', '```ts\nconst home = true\n```\n')
  const text = lines.join('\n\n')
  const timings: Record<string, number> = {}
  function measure<T>(name: string, fn: () => T): T {
    const start = performance.now()
    const value = fn()
    timings[name] = +(performance.now() - start).toFixed(2)
    return value
  }
  const doc = measure('parse', () => createDocument(text))
  const editor = doc.editor
  const index = measure('richIndex', () => buildIndex(editor))
  expect(index.headings.length).toBe(250)
  expect(index.words >= 100_000).toBe(true)
  const hits = measure('find', () => findMatches(index, 'needle'))
  expect(hits.length).toBe(250)
  measure('jump100', () => {
    for (let i = 0; i < 100; i++) jumpTo(editor, hits[i].from)
  })
  const result = measure('replace250', () => replaceMatches(editor, hits, 'Summit'))
  expect(result.count).toBe(250)
  expect(editor.run(undo())).toBe(true)
  expect(doc.snapshot() === text).toBe(true)
  jumpTo(editor, hits[122].from)
  const edits: number[] = []
  for (let i = 0; i < 100; i++) {
    const t = performance.now()
    editor.insertContent('x')
    edits.push(performance.now() - t)
  }
  edits.sort((a, b) => a - b)
  timings.editP50 = +edits[49].toFixed(3)
  timings.editP95 = +edits[94].toFixed(3)
  const snapshot = measure('snapshot', doc.snapshot)
  expect(snapshot === text.replace('Trail 122 NEEDLE', 'Trail 122 ' + 'x'.repeat(100) + 'NEEDLE')).toBe(true)
  expect(measure('repeatSnapshot', doc.snapshot) === snapshot).toBe(true)
  measure('reindex', () => buildIndex(editor))
  const source = measure('sourceIndex', () => buildIndex(snapshot))
  expect(source.headings.length).toBe(250)
  console.log(`Native session, ${text.length} UTF-16 units, milliseconds`, timings)
}, 30000)

test('24k CJK seams, 4k styled runs and a folder of 400 documents', async () => {
  const timings: Record<string, number> = {}
  // Each phase starts in a turn of its own, so the time of one never counts against the next.
  async function measure<T>(name: string, fn: () => T | Promise<T>): Promise<T> {
    await new Promise(resolve => setTimeout(resolve, 0))
    const start = performance.now()
    const value = await fn()
    timings[name] = +(performance.now() - start).toFixed(2)
    return value
  }
  // Every seam of the document is spaced in one step, however many there are, and one undo takes them all back.
  const prose = Array.from({ length: 6000 }, (_, i) => `第${i}站的Train驶入山谷`).join('\n\n')
  const doc = createDocument(prose)
  expect(await measure('space24k', () => spaceCjk(doc.editor))).toBe(24000)
  expect(await measure('spaceAgain', () => spaceCjk(doc.editor))).toBe(0)
  expect(await measure('spacedSnapshot', doc.snapshot)).toBe(prose.replace(/第(\d+)站的Train驶/g, '第 $1 站的 Train 驶'))
  expect(await measure('spaceUndo', () => doc.editor.run(undo()))).toBe(true)
  expect(doc.snapshot() === prose).toBe(true)
  doc.dispose()
  // Highlight and underline are paired after the native parse and spelled again when a block is written.
  const styled = Array.from({ length: 2000 }, (_, i) => `段落 ${i} 有 ==高亮 **粗体**== 和 <u>下划线</u>，以及 a == b。`).join('\n\n')
  const marked = await measure('parseStyled', () => createDocument(styled))
  expect(JSON.stringify(marked.editor.doc).split('"type":"highlight"').length - 1).toBe(4000)
  marked.editor.run(command('selectAll'))
  marked.editor.run(command('toggleItalic'))
  const italic = await measure('writeStyled', marked.snapshot)
  expect(italic.startsWith('*段落 0 有 ==高亮 **粗体**== 和 <u>下划线</u>，以及 a == b。*')).toBe(true)
  expect(createDocument(italic).editor.getText() === marked.editor.getText()).toBe(true)
  marked.dispose()
  // A folder search reads at most 512 files. Here 400 notes of 4 KiB hold one match each.
  const root = resolve(`.typedown-bench-${randomUUID()}`), filler = '山谷里的列车。\n\n'.repeat(180)
  await mkdir(root, { mode: 0o700 })
  try {
    await Promise.all(Array.from({ length: 400 }, (_, i) => writeFile(join(root, `note-${i}.md`), filler + `needle ${i}\n`)))
    const hits = await measure('searchFolder400', () => searchFolder(root, 'NEEDLE'))
    expect([hits.length, hits.partial]).toEqual([200, true])
    expect((await measure('searchFolderMiss', () => searchFolder(root, 'absent'))).length).toBe(0)
    // A bundle for an assistant stops at 32 notes, however many the folder holds, and says that it is partial.
    const found = await measure('contextFolder400', () => collectMarkdown(root))
    expect([found.length, found.partial]).toEqual([32, true])
    const bundle = await measure('contextBundle32', () => contextBundle(found.map(file => ({ name: basename(file.path), text: file.text }))))
    expect([bundle.split('## File: note-').length - 1, bundle.length < 512 << 10]).toEqual([32, true])
  } finally {
    if (dirname(root) !== resolve('.') || !basename(root).startsWith('.typedown-bench-')) throw Error('Bad bench directory')
    for (const name of await readdir(root)) await unlink(join(root, name))
    await rmdir(root)
  }
  console.log('Writer commands, milliseconds', timings)
}, 60000)

test('code in 300 blocks among 100k words is colored around the view, and typing in it stays quick', () => {
  const timings: Record<string, number> = {}
  function measure<T>(name: string, fn: () => T): T {
    const start = performance.now()
    const value = fn()
    timings[name] = +(performance.now() - start).toFixed(2)
    return value
  }
  // Six languages in blocks of about 1 KiB: 300 KiB of code, past the 256 KiB a document is colored for.
  const samples: [string, string][] = [
    ['ts', 'export async function load(path: string): Promise<number> {\n  const text = await read(path) // 读取\n  return text.length * 2 + 0x1f\n}\n'],
    ['rust', 'fn total(items: &[u32]) -> u64 {\n    let mut sum: u64 = 0; // 求和\n    for i in items { sum += *i as u64 }\n    sum\n}\n'],
    ['python', 'def area(r: float) -> float:\n    """Area of a circle."""\n    return 3.14159 * r ** 2  # 面积\n\n'],
    ['json', '{ "name": "TypeDown", "version": "0.1.6", "offline": true, "count": 42, "tags": ["md", "native"] }\n'],
    ['bash', 'for f in *.md; do\n  echo "file: $f" && wc -l "$f" # 行数\ndone\n'],
    ['sql', "SELECT id, title FROM notes WHERE updated > '2026-01-01' ORDER BY updated DESC LIMIT 10; -- 最近\n"]]
  const blocks = Array.from({ length: 300 }, (_, i) => { const [language, code] = samples[i % samples.length]
    return '```' + language + '\n' + code.repeat(Math.ceil(1024 / code.length)).trimEnd() + `\n// block ${i}\n` + '```' })
  const prose = Array.from({ length: 10_000 }, (_, i) => `At station ${i} the last train rolls into the valley.`)
  const text = prose.map((line, i) => i % 33 === 0 && blocks[i / 33] ? line + '\n\n' + blocks[i / 33] : line).join('\n\n')
  const doc = createDocument(text), editor = doc.editor
  const runs = () => buildIndex(editor).runs.filter(run => run.code)
  const code = runs()
  expect(code.length).toBe(blocks.filter((_, i) => i * 33 < prose.length).length)
  expect(code.reduce((n, run) => n + run.text.length, 0)).toBeGreaterThan(DOCUMENT_LIMIT)
  // Scanning all the code there may be, up to the 256 KiB budget: what lies past it stays plain.
  const whole = measure('highlightDocument', () => createHighlighter(Infinity)(code))
  let budget = DOCUMENT_LIMIT, last = 0
  for (const run of code) { budget -= run.text.length; if (budget < 0) break; last = run.pos + run.text.length }
  expect(whole.length).toBeGreaterThan(30_000)
  expect(whole.every(d => (d.to ?? 0) <= last)).toBe(true)
  // The view wears at most 600 colored tokens, the block it shows first: each costs a little on every keystroke.
  const paint = createHighlighter(), near = [7, 6, 8, 5, 9].map(i => code[i])
  const first = measure('highlightView', () => paint(near))
  expect(first.length).toBe(TOKEN_LIMIT)
  expect(first.some(d => (d.from ?? 0) >= code[7].pos && (d.to ?? 0) <= code[7].pos + code[7].text.length)).toBe(true)
  expect(measure('highlightViewCached', () => paint(near)).length).toBe(TOKEN_LIMIT)
  measure('decorateNative', () => editor.setDecorations('code-highlight', first))
  editor.run(setTextSelection(code[7].pos + 10))
  // The first keys lay the block out with its new colors. What is measured is the typing that follows.
  for (let i = 0; i < 5; i++) editor.insertContent('x')
  const edits: number[] = []
  for (let i = 0; i < 200; i++) {
    const t = performance.now()
    editor.insertContent('x')
    edits.push(performance.now() - t)
  }
  edits.sort((a, b) => a - b)
  timings.codeEditP50 = +edits[99].toFixed(3)
  timings.codeEditP95 = +edits[189].toFixed(3)
  // Recoloring after the edit scans the one block that changed.
  const changed = runs()
  expect(changed[7].text.includes('x'.repeat(100))).toBe(true)
  const again = measure('highlightEdited', () => paint([7, 6, 8, 5, 9].map(i => changed[i])))
  expect(again.length).toBe(TOKEN_LIMIT)
  console.log(`Code highlighting, ${code.length} blocks, ${text.length} UTF-16 units, milliseconds`, timings)
}, 30000)

// What the page could show only after seconds, or not at all. Each is told by its text alone and opens in its source.
test('documents too heavy for the page are told by their text, and open in their source at once', async () => {
  const line = 'The quick brown fox jumps over the lazy dog while plain prose fills it.\n'
  const row = '| one | two words | three | 4 |\n', head = '| a | b | c | d |\n| --- | --- | --- | --- |\n'
  const docs: [string, string, string][] = [
    ['table4k', head + row.repeat(4000), 'heavy'], ['list20k', ('- ' + line).repeat(20_000), 'heavy'],
    ['paragraphs60k', (line + '\n').repeat(60_000), 'heavy'], ['code30k', '```\n' + line.repeat(30_000) + '```\n', 'heavy'],
    ['table8MiB', head + row.repeat(250_000), 'beyond'], ['short8MiB', 'a\n\n'.repeat(2_700_000), 'beyond']]
  const timings: Record<string, string> = {}
  for (const [name, text, weight] of docs) {
    // Each document has a turn of its own: the host stops one that takes two seconds, and a slow machine needs them all.
    await new Promise(resolve => setTimeout(resolve, 0))
    let start = performance.now()
    expect(weigh(text, false)).toBe(weight)
    const told = performance.now() - start
    start = performance.now()
    const tab = createTab(text)
    expect(tab.view().kind).toBe('source')
    timings[name] = `${told.toFixed(1)} told, ${(performance.now() - start).toFixed(1)} opened`
    tab.dispose()
  }
  // The usual long document is shown as a page, and is told apart in a fraction of the time that takes.
  const prose = (line + '\n').repeat(10_000), start = performance.now()
  expect(weigh(prose, false)).toBe('light')
  timings.paragraphs10k = `${(performance.now() - start).toFixed(1)} told`
  console.log('Heavy documents, milliseconds', timings)
}, 60000)

test('the Markdown at the caret shows and goes among 3k styled paragraphs, and typing in it stays quick', () => {
  const lines: string[] = []
  // Where the bold words of each paragraph start in the editor.
  const hits: { from: number }[] = []; let pos = 1
  for (let i = 0; i < 3000; i++) { const lead = `At station ${i} the `
    lines.push(`${lead}**last train** rolls into the _valley_ by [night](https://example.org/${i}).`)
    hits.push({ from: pos + lead.length }); pos += lead.length + 'last train rolls into the valley by night.'.length + 2 }
  const text = lines.join('\n\n'), timings: Record<string, number> = {}
  const doc = createDocument(text), editor = doc.editor
  expect(editor.textBetween(hits[2999].from, hits[2999].from + 10)).toBe('last train')
  // The caret goes into a run far down the page and out of it again: each move reads one paragraph.
  const moves: number[] = [], typed: number[] = []
  for (let i = 0; i < 100; i++) {
    const at = hits[1500 + i * 7].from + 2
    for (const pos of [at, at - 9]) {
      editor.run(setTextSelection(pos))
      const t = performance.now()
      doc.syntax.sync()
      moves.push(performance.now() - t)
    }
  }
  expect(doc.syntax.shown()).toBe(false)
  expect(editor.undoDepth).toBe(0)
  editor.run(setTextSelection(hits[2500].from + 2))
  doc.syntax.sync()
  expect(doc.syntax.shown()).toBe(true)
  for (let i = 0; i < 100; i++) {
    const t = performance.now()
    editor.insertContent('x')
    doc.syntax.sync()
    typed.push(performance.now() - t)
  }
  editor.run(setTextSelection(1))
  const start = performance.now()
  doc.syntax.sync()
  timings.syntaxRead = +(performance.now() - start).toFixed(3)
  moves.sort((a, b) => a - b); typed.sort((a, b) => a - b)
  Object.assign(timings, { syntaxMoveP50: +moves[99].toFixed(3), syntaxMoveP95: +moves[189].toFixed(3),
    syntaxTypeP50: +typed[49].toFixed(3), syntaxTypeP95: +typed[94].toFixed(3) })
  const saved = doc.snapshot()
  expect(saved.includes('**la' + 'x'.repeat(100) + 'st train**')).toBe(true)
  expect(saved.length).toBe(text.length + 100)
  // A move or a keystroke in an open run stays well inside a frame, however long the document is.
  expect(timings.syntaxMoveP95).toBeLessThan(8)
  expect(timings.syntaxTypeP95).toBeLessThan(8)
  console.log(`Markdown at the caret, ${text.length} UTF-16 units, milliseconds`, timings)
}, 30000)
