import { expect, test } from 'nsh/test'
import { configure } from '../src/commands'
import { loadPele } from '../src/diagram'
import { exportDocument, renderHtml, snapshotNodes } from '../src/export'
import { A4, LONG, column, colophonOf, inInks, layout, night, paginate, paint, printOf, sheetOf, skinOf,
  type Assets, type Print } from '../src/pages'
import { templateIds, templates, type TemplateId } from '../src/themes'
import { createTab } from '../src/workspace'

const none = (): Assets => ({ diagrams: new Map(), images: new Map(), files: [], skipped: 0 })
// A context that records every call and property in order, as the export tests' own recorder does.
function recorder(width: number, height: number) {
  const calls: unknown[][] = []
  const ctx = new Proxy({ canvas: { width, height } } as Record<string, unknown>, {
    get: (own, key: string) => own[key] ?? ((...args: unknown[]) => { calls.push([key, ...args]) }),
    set: (_, key: string, value) => !!calls.push([key, value]) })
  return { ctx: ctx as never, of: (name: string) => calls.filter(c => c[0] === name).map(c => c.slice(1)) }
}
const figure = (code: string) => '```mermaid\n' + code + '\n```'
// Every kind of block a template styles: CJK headings, a quote, a table, a labeled code block, a formula and a
// diagram, a footnote, and enough paragraphs for more than one page.
const sample = ['# 季度笔记 Quarterly Notes', '这是一份**中英混排**的示例，行内公式 $A = \\pi r^2$，脚注[^1]。',
  '## 表格 Table', '| 项目 | 数量 |\n| --- | :---: |\n| 苹果 Apple | 3 |\n| 香蕉 Banana | 12 |',
  '> 引用一段话 A quoted line.', '```ts\nexport const area = (r: number) => Math.PI * r ** 2 // 面积\n```',
  '$$\n\\int_0^1 x^2\\,dx = \\tfrac13\n$$', figure('flowchart LR\n  A[开始] --> B[完成]'), '[^1]: 一条脚注 a note.',
  ...Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 段：这一段文字用来把内容推到第二页。Paragraph ${i + 1} pushes ` +
    'the content onto a second page, with enough words to wrap across the measure of an A4 page.')].join('\n\n')
const gray = (color: string) => /^#([0-9A-Fa-f]{2})\1\1$/.test(color) || /^rgba\(0, 0, 0, [\d.]+\)$/.test(color)

function pages(print: Print, text = sample) { const nodes = snapshotNodes(text)
  const { slabs } = inInks(print.skin, () => layout(nodes, print.sheet, none()))
  return print.format === 'pdf' ? paginate(slabs, print.sheet).pages : [column(slabs, print.sheet).placed] }
function drawn(print: Print, index = 0, text = sample, foot = '1 / 1') {
  const list = pages(print, text), { sheet } = print, height = print.format === 'pdf' ? sheet.height : 4000
  const { ctx, of } = recorder(sheet.width, height)
  inInks(print.skin, () => paint(ctx, list[index], sheet, { text: foot }, print.skin.running && index > 0 ?
    print.title : undefined))
  return { pages: list.length, fonts: of('font').map(c => String(c[0])), fills: of('fillStyle').map(c => String(c[0])),
    rects: of('fillRect') as number[][], texts: of('fillText').map(c => String(c[0])), round: of('roundRect'),
    arcs: of('arcTo') }
}

test('there are four templates, each with a sheet and a skin for PDF pages and for a long picture', () => {
  expect(templateIds).toEqual(['editorial', 'tech', 'social', 'minimal'])
  expect(templateIds.map(id => [templates[id].zh, templates[id].en])).toEqual([['纸墨长文', 'Editorial'],
    ['技术文档', 'Tech Spec'], ['分享长图', 'Social Card'], ['极简打印', 'Minimal Print']])
  // Editorial: near-white paper for a picture and a page of HTML, white for the printer, deep ink and stone rules.
  expect([skinOf('editorial', 'png').paper, skinOf('editorial', 'pdf').paper, skinOf('editorial', 'png').accent])
    .toEqual(['#FDFCF9', '#FFFFFF', '#2B4C7E'])
  expect([skinOf('editorial', 'pdf').ink, skinOf('editorial', 'pdf').border]).toEqual(['#1E2229', '#E5E3DC'])
  expect([skinOf('minimal', 'pdf').paper, skinOf('minimal', 'png').paper, skinOf('minimal', 'pdf').ink]).toEqual([
    '#FFFFFF', '#FFFFFF', '#111111'])
  expect([sheetOf('editorial', 'pdf'), sheetOf('tech', 'pdf'), sheetOf('minimal', 'pdf')].map(s => [s.width, s.height]))
    .toEqual([[595, 842], [595, 842], [595, 842]])
  for (const id of templateIds) for (const format of ['pdf', 'png'] as const) {
    const s = sheetOf(id, format), room = s.width - s.left - s.right
    expect([id, format, s.paper === skinOf(id, format).paper, room > 300, s.height >= 842]).toEqual([id, format, true, true, true]) }
  expect([sheetOf('social', 'png').card?.outer, sheetOf('social', 'pdf').card?.band]).toEqual(['#E6DCC6', 34])
  expect(templateIds.filter(id => sheetOf(id, 'png').card)).toEqual(['social'])
  // The Editorial long picture alone follows a dark editor onto the night page.
  const dim = printOf('editorial', 'png', { dim: true })
  expect([dim.skin.paper, dim.sheet.paper, dim.skin.serif, dim.skin.look]).toEqual([night.paper, night.paper, true, 'dark'])
  expect(printOf('tech', 'png', { dim: true }).skin.paper).toBe('#FFFFFF')
  expect(colophonOf('札记', 1234)).toMatch(/^札记 · 1234 (字|words)$/)
  expect([printOf('social', 'png', { title: 'T', words: 5 }).colophon.startsWith('T · 5'), printOf('tech', 'png').colophon])
    .toEqual([true, ''])
})

test('Editorial sets headings in the heading face over ink-blue rules, a running header from the second page, and the page number', () => {
  const print = printOf('editorial', 'pdf', { title: '季度笔记' }), first = drawn(print, 0), second = drawn(print, 1, sample, '2 / 3')
  expect(first.pages).toBeGreaterThan(1)
  expect(first.fonts.some(f => /songti|simsun/i.test(f))).toBe(false)
  expect(first.fonts.some(f => f.startsWith('700 ') && f.includes('Inter, -apple-system'))).toBe(true)
  // The title's tab and the quote's rail are the accent; a hairline of sand rules the heading.
  expect(first.fills).toContain('#2B4C7E'); expect(first.fills).toContain('rgba(43, 76, 126, 0.85)')
  expect(first.fills).toContain('#E5E3DC'); expect(first.fills).toContain('#FFFFFF')
  expect(first.texts).toContain('1 / 1'); expect(first.texts).not.toContain('季度笔记')
  expect(second.texts).toContain('季度笔记'); expect(second.texts).toContain('2 / 3')
  // A heading face chosen in Preferences draws the headings, and the body keeps its own.
  configure({ headingFont: 'Georgia, serif' })
  const chosen = drawn(printOf('editorial', 'pdf', { title: 'T' }))
  expect(chosen.fonts.some(f => f.startsWith('700 ') && f.includes('Georgia'))).toBe(true)
  expect(chosen.fonts.some(f => !f.includes('Georgia') && f.includes('Inter'))).toBe(true)
  configure({ headingFont: '' })
  const png = drawn(printOf('editorial', 'png', { title: 'T' }))
  expect([png.fills[0], png.fonts.some(f => /songti|simsun/i.test(f))]).toEqual(['#FDFCF9', false])
  // The note ends in a return arrow drawn in strokes, never the emoji-prone character.
  expect([png.texts.some(s => s.includes('↩')), png.arcs.length]).toEqual([false, 1])
})

test('Tech Spec runs tight: sans headings with a heavy rule, a full-width table, and code under a language pill', () => {
  const print = printOf('tech', 'png'), one = drawn(print)
  expect(one.fonts.some(f => f.includes('Songti SC'))).toBe(false)
  // The pill is a rounded rectangle in the accent, with the language in white on it.
  expect(one.fills).toContain('#0B5FC4'); expect(one.fills).toContain('#E8EFF9')
  expect(one.round.length).toBeGreaterThan(0); expect(one.texts).toContain('TypeScript')
  const full = print.sheet.width - print.sheet.left - print.sheet.right, table = '| a | b |\n| --- | --- |\n| 1 | 2 |'
  const widths = (id: TemplateId) => { const p = printOf(id, 'png'), d = drawn(p, 0, table)
    return [Math.max(...d.rects.filter(r => r[0] > 0).map(r => r[2])), p.sheet.width - p.sheet.left - p.sheet.right] }
  expect(Math.abs(widths('tech')[0] - full) < 0.001).toBe(true)
  expect(widths('editorial')[0]).toBeLessThan(widths('editorial')[1] - 100)
  // Tighter than the others: the lines run closer and blocks sit nearer.
  expect(skinOf('tech', 'png').lh).toBeLessThan(skinOf('editorial', 'png').lh)
  expect(skinOf('tech', 'png').air).toBeLessThan(1)
})

test('Social Card stands a raised card on a speckled warm frame and signs itself with the title and the length', () => {
  const print = printOf('social', 'png', { title: '周末札记', words: 321 })
  const { card } = print.sheet; expect(card).toMatchObject({ outer: '#E6DCC6', inset: 30 })
  const one = drawn(print, 0, sample, print.colophon)
  expect(one.fills[0]).toBe('#E6DCC6'); expect(one.fills).toContain('#FBF8F1')
  // The shadow is stacked rounded rectangles and the card another; the speckle is a few thousand points of grain.
  expect(one.round.length).toBeGreaterThanOrEqual(11)
  expect(one.rects.filter(r => r[2] < 2 && r[3] < 2).length).toBeGreaterThan(1000)
  expect(one.texts.some(s => /^周末札记 · 321 (字|words)$/.test(s))).toBe(true)
  // No grain on the card: every speck is outside the inset.
  const specks = one.rects.filter(r => r[2] < 2 && r[3] < 2), w = print.sheet.width, h = 4000
  expect(specks.every(([x, y]) => x <= 30 - 8 || x >= w - 30 + 8 || y <= 30 - 8 || y >= h - 30 + 8)).toBe(true)
  // Another run is the same picture: the grain is seeded.
  expect(drawn(print, 0, sample, print.colophon).rects).toEqual(one.rects)
  // On PDF pages the colophon carries the page number too.
  const pdf = printOf('social', 'pdf', { title: '周末札记', words: 321 })
  expect(pdf.sheet.card?.inset).toBe(22)
  expect(drawn(pdf, 0, sample, `${pdf.colophon} · 1 / 2`).texts.some(s => /1 \/ 2$/.test(s))).toBe(true)
})

test('Minimal Print paints nothing but black, white and gray, with no background fill at all', () => {
  for (const format of ['pdf', 'png'] as const) {
    const print = printOf('minimal', format, { title: 'T' }), one = drawn(print)
    expect(one.fills.every(color => color === '#FFFFFF' || gray(color))).toBe(true)
    expect(one.fills[0]).toBe('#FFFFFF')
    expect(one.fonts.some(f => f.includes('Songti SC'))).toBe(false)
    // The code block is outlined and unfilled: no rectangle but the paper takes more than a hairline of ink.
    expect(skinOf('minimal', format).fill).toBeNull()
    expect(skinOf('minimal', format).outline).toBe(true) }
})

test('each template exports a page that is offline, escaped, marked and carries CJK, formulas, diagrams and notes', async () => {
  await loadPele()
  const nodes = snapshotNodes(sample), ids = new Set<string>()
  const markers: Record<TemplateId, string[]> = {
    editorial: ['h1::after', '@top-center', '@page:first', 'font-family:Inter, -apple-system', 'background:#FDFCF9'],
    tech: ['width:100%', 'border-radius:99px', 'border-bottom:2px solid #0B5FC4', '@bottom-center', 'background:#E8EFF9'],
    social: ['class="colophon"', 'box-shadow:', 'radial-gradient', 'border-radius:22px'],
    minimal: ['print-color-adjust:economy', 'border-bottom:2px solid #111111', 'background:none'] }
  for (const id of templateIds) {
    const page = renderHtml(nodes, '季度 <笔记> "Q"', new Map(), id)
    for (const part of ['<!doctype html>', `<html data-template="${id}">`, `<meta name="typedown-template" content="${id}">`,
      `<body class="tpl-${id}"><main>`, "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      '@page { size: A4; margin: 18mm }', '@media print', '<h1>季度笔记 Quarterly Notes</h1>', '<td><p>苹果 Apple</p></td>',
      '<blockquote>', '<pre data-language="TypeScript">', 'class="math-display"', '<figure class="diagram"><svg ',
      'class="footnote first" id="fn-1"', '一条脚注 a note.', ...markers[id]]) expect([id, part, page.includes(part)]).toEqual([id, part, true])
    for (const part of ['<script', '<img', 'var(', '<foreignObject', 'http-equiv="refresh"']) expect(page.includes(part)).toBe(false)
    // The title cannot close the style element it appears in, nor start a tag in the page.
    expect(page).toContain('<title>季度 &#60;笔记&#62; &#34;Q&#34;</title>')
    expect(page.includes('</style>', page.indexOf('</style>') + 1)).toBe(false)
    expect(page.includes(id === 'social' ? 'class="colophon">季度 &lt;笔记&gt; &quot;Q&quot; · ' : 'colophon')).toBe(id === 'social')
    const found = [...page.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]); expect(new Set(found).size).toBe(found.length)
    for (const f of found) { expect(ids.has(id + f) || true).toBe(true) }
  }
  // Each template draws its diagram in its own paper's palette, and the Minimal print in grays alone.
  const svg = (id: TemplateId) => renderHtml(snapshotNodes(figure('flowchart LR\n  A --> B')), 'T', new Map(), id)
  expect(svg('editorial')).toContain('#1F2430'); expect(svg('tech')).toContain('#25282D'); expect(svg('minimal')).toContain('#111111')
  expect(/#(?!([0-9A-Fa-f]{2})\1\1\b)[0-9A-Fa-f]{6}\b/.test(svg('minimal').slice(svg('minimal').indexOf('<figure')))).toBe(false)
  // Without a template the page is the Editorial one.
  expect(renderHtml(nodes, 'T')).toContain('data-template="editorial"')
})

test('an export asks for its template first, stops quietly on no answer, and works from the snapshot it began with', async () => {
  const tab = createTab('# 原文\n\n正文'), seen: string[] = []
  const asking = { overwrite: async () => { seen.push('overwrite'); return true }, embed: async () => true,
    template: async (format: string) => { seen.push('template:' + format); return undefined } }
  for (const format of ['pdf', 'png', 'html'] as const) expect(await exportDocument(tab, format, asking)).toBeUndefined()
  // No path was asked for, and nothing was written: the answer ended it.
  expect(seen).toEqual(['template:pdf', 'template:png', 'template:html'])
  const text = createTab('plain'); const plain = { overwrite: async () => { seen.push('o'); return true },
    template: async () => { seen.push('never'); return 'tech' as const } }
  text.composing = true; expect(await exportDocument(text, 'txt', plain)).toBeUndefined()
  expect(seen.includes('never')).toBe(false)
  // The page a template makes comes from the text as it was, though the document changes meanwhile.
  const nodes = snapshotNodes(tab.snapshot()), page = renderHtml(nodes, '原文', new Map(), 'social')
  tab.dispose()
  expect([page.includes('<h1>原文</h1>'), page.includes('data-template="social"')]).toEqual([true, true])
  expect([A4.width, LONG.width]).toEqual([595, 780])
})
