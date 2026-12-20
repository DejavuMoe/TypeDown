import { randomUUID } from 'crypto'
import { mkdir, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { expect, test } from 'nsh/test'
import { command, undo } from 'nsh/base'
import { buildIndex, findMatches, jumpTo, replaceMatches, spaceCjk } from '../src/analysis'
import { collectMarkdown, searchFolder } from '../src/disk'
import { contextBundle } from '../src/export'
import { createDocument } from '../src/markdown'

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
