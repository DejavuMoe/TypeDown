import { expect, test } from 'nsh/test'
import { undo } from 'nsh/base'
import { buildIndex, findMatches, jumpTo, replaceMatches } from '../src/analysis'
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
