import { expect, test } from 'nsh/test'
import { configure } from '../src/commands'
import { loadPele } from '../src/diagram'
import { cardPaths, exportDocument, renderHtml, snapshotNodes } from '../src/export'
import { A4, CJK_SERIF_CANDIDATES, Cancelled, LONG, SOCIAL_CARD_HEIGHT, SOCIAL_CARD_SCALE, SOCIAL_CARD_WIDTH, TEMPLATE_SANS,
  TEMPLATE_SERIF, column, colophonOf, drawCards, hasLocalCjkSerif, inInks, layout, night, paginate, paint, parseFrontMatter,
  printOf, resolvedTemplateSerif, setLocalCjkSerifForTest, sheetOf, skinOf, templateSans, templateSerif, type Assets,
  type Print } from '../src/pages'
import { alertKinds, alertTone, highlightPalettes, socialPaletteIds, socialPalettes, templateIds, templates,
  type TemplateId } from '../src/themes'
import { createTab } from '../src/workspace'

const none = (): Assets => ({ diagrams: new Map(), images: new Map(), files: [], skipped: 0 })
function recorder(width: number, height: number) {
  const calls: unknown[][] = []
  const ctx = new Proxy({ canvas: { width, height } } as Record<string, unknown>, {
    get: (own, key: string) => own[key] ?? ((...args: unknown[]) => { calls.push([key, ...args]) }),
    set: (_, key: string, value) => !!calls.push([key, value]) })
  return { ctx: ctx as never, of: (name: string) => calls.filter(c => c[0] === name).map(c => c.slice(1)), calls }
}
const figure = (code: string) => '```mermaid\n' + code + '\n```'
const sample = [
  '---\ntitle: 季度笔记 Quarterly Notes\nsubtitle: 关于印刷排版与本地优先的札记\nauthor: Dejavu\ndate: 2026-12-26\nversion: v0.2.5\ncategory: Essay\ntags: [Typography, Local-First]\n---',
  '[TOC]',
  '# 第一章 纸墨与节奏',
  '这是一份**中英混排**的示例，行内公式 $A = \\pi r^2$，脚注[^1]。',
  '## 表格 Table',
  '| 项目 | 数量 | 占比 |\n| --- | --- | --- |\n| 苹果 Apple | 3 | 20% |\n| 香蕉 Banana | 12 | 80% |',
  '> 引用一段话 A quoted line.',
  '```ts\nexport const area = (r: number) => Math.PI * r ** 2 // 面积\n```',
  '$$\n\\int_0^1 x^2\\,dx = \\tfrac13\n$$',
  figure('flowchart LR\n  A[开始] --> B[完成]'),
  '[^1]: 一条脚注 a note.',
  ...Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 段：这一段文字用来把内容推到第二页。Paragraph ${i + 1} pushes ` +
    'the content onto a second page, with enough words to wrap across the measure of an A4 page.'),
  '# 第二章 结语',
  '最后一章的正文内容。',
].join('\n\n')

// Near-black and warm neutral grays (no blue/cool bias, low RGB channel spread).
const warmNeutral = (color: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  if (!m) return false
  const [r, g, b] = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)]
  return Math.max(r, g, b) - Math.min(r, g, b) <= 18 && r >= b
}

function twoPass(print: Print, text = sample) {
  const nodes = snapshotNodes(text), { skin, sheet } = print
  if (print.format !== 'pdf') {
    const { slabs } = inInks(skin, () => layout(nodes, sheet, none(), { title: print.title }))
    return [column(slabs, sheet).placed]
  }
  const pass1 = paginate(inInks(skin, () => layout(nodes, sheet, none(),
    { title: print.title, placeholderPages: true })).slabs, sheet)
  const tocPages = new Map<string, number>()
  pass1.pages.forEach((placed, idx) => { for (const { slab } of placed)
    if (slab.anchor && !tocPages.has(slab.anchor)) tocPages.set(slab.anchor, idx + 1) })
  return paginate(inInks(skin, () => layout(nodes, sheet, none(),
    { title: print.title, tocPages })).slabs, sheet).pages
}
function drawn(print: Print, index = 0, text = sample, foot?: string) {
  const list = twoPass(print, text), { sheet } = print, height = print.format === 'pdf' ? sheet.height : 5000
  const { ctx, of } = recorder(sheet.width, height)
  const placed = list[index] ?? []
  const suppressHeader = placed.some(p => p.slab.suppressHeader)
  const suppressFooter = placed.some(p => p.slab.suppressFooter)
  const footer = suppressFooter ? undefined : { text: foot ?? (print.title ? `${index + 1} · ${print.title}` : `${index + 1} / ${list.length}`) }
  const header = print.skin.running && index > 0 && !suppressHeader ? print.title : undefined
  const meta = sheet.gallery ? { left: print.title, right: print.socialLayout === 'cards' ? '01 / 02' : '2026-12-26' } : undefined
  inInks(print.skin, () => paint(ctx, placed, sheet, footer, header, undefined, meta))
  return { pages: list.length, placed, list,
    fonts: of('font').map(c => String(c[0])), fills: of('fillStyle').map(c => String(c[0])),
    rects: of('fillRect') as number[][], texts: of('fillText').map(c => String(c[0])),
    aligns: of('textAlign').map(c => String(c[0])), round: of('roundRect'), arcs: of('arcTo') }
}

test('five templates have publication-grade Kami skins, warm neutrals, 500 weight and curated sheets', () => {
  expect(templateIds).toEqual(['editorial', 'tech', 'social', 'minimal', 'report'])
  expect(templateIds.map(id => [templates[id].zh, templates[id].en])).toEqual([
    ['纸墨长文', 'Editorial'], ['技术文档', 'Tech Spec'], ['社媒卡片', 'Social Card'],
    ['极简打印', 'Minimal Print'], ['专刊报告', 'Report']])
  // Editorial defaults to Kami warm parchment (#F5F4ED) and toggles cleanly to pure white (#FFFFFF).
  expect([skinOf('editorial', 'pdf').paper, skinOf('editorial', 'png').paper]).toEqual(['#F5F4ED', '#F5F4ED'])
  expect([skinOf('editorial', 'pdf', false, { editorialGround: 'white' }).paper,
    skinOf('editorial', 'png', false, { editorialGround: 'white' }).paper]).toEqual(['#FFFFFF', '#FFFFFF'])
  expect([skinOf('editorial', 'pdf').accent, skinOf('editorial', 'pdf').fill, skinOf('editorial', 'pdf').ink])
    .toEqual(['#1B365D', '#FAF9F5', '#141413'])
  // Weight 500 discipline, print line-height bounds, tight headline leading, CJK tracking, no decorative H1 rules.
  for (const id of templateIds) {
    const pdfSkin = skinOf(id, 'pdf')
    expect([id, pdfSkin.weight, pdfSkin.h1, pdfSkin.badge, pdfSkin.booktabs, pdfSkin.magazineToc])
      .toEqual([id, 500, 'none', 'quiet', true, true])
    expect(pdfSkin.lh).toBeGreaterThanOrEqual(1.45)
    expect(pdfSkin.lh).toBeLessThanOrEqual(1.55)
    expect(pdfSkin.hlh).toBe(1.28)
    expect(pdfSkin.cjkTrack).toBeGreaterThanOrEqual(0.25)
    expect(pdfSkin.cjkTrack).toBeLessThanOrEqual(0.3)
    for (const format of ['pdf', 'png'] as const) {
      const s = sheetOf(id, format), room = s.width - s.left - s.right
      expect([id, format, s.paper === skinOf(id, format).paper, room > 300, s.height >= 792]).toEqual([id, format, true, true, true])
    }
  }
  // Social Card uses modern flat gallery geometry (no speckled card frame) and supports 3:4 1242x1660 cards.
  expect(sheetOf('social', 'png').card).toBeUndefined()
  expect(sheetOf('social', 'png').gallery).toBeDefined()
  const cardSheet = sheetOf('social', 'png', false, 'a4', { socialLayout: 'cards' })
  expect([cardSheet.width * SOCIAL_CARD_SCALE, cardSheet.height * SOCIAL_CARD_SCALE]).toEqual([1242, 1660])
  expect([SOCIAL_CARD_WIDTH * SOCIAL_CARD_SCALE, SOCIAL_CARD_HEIGHT * SOCIAL_CARD_SCALE]).toEqual([1242, 1660])
  // Explicit dark editorial png (when editorialGround is not forced) still follows night paper.
  const dim = printOf('editorial', 'png', { dim: true })
  expect(dim.skin.paper).toBe('#F5F4ED')
  expect(skinOf('editorial', 'png', true).paper).toBe(night.paper)
  expect(colophonOf('札记', 1234)).toMatch(/^札记 · 1234 (字|words)$/)
})

test('parseFrontMatter extracts YAML and TOML metadata cleanly and falls back when unrecognized', () => {
  const yaml = parseFrontMatter('---\ntitle: "Paper & Ink"\nsubtitle: A study\nauthor: Ada\ndate: 2026-12-26\nversion: 2.0\ncategory: Monograph\ntags:\n  - print\n  - type\n---', 'yaml')
  expect(yaml).toMatchObject({ title: 'Paper & Ink', subtitle: 'A study', author: 'Ada', date: '2026-12-26',
    version: '2.0', category: 'Monograph', tags: ['print', 'type'], format: 'yaml' })
  const toml = parseFrontMatter('+++\ntitle = "TOML Spec"\ndescription = "Fast parser"\nauthor = "Bob"\ntags = ["a", "b"]\n+++', 'toml')
  expect(toml).toMatchObject({ title: 'TOML Spec', subtitle: 'Fast parser', author: 'Bob', tags: ['a', 'b'], format: 'toml' })
  expect(parseFrontMatter('---\nfoo: bar\n---')).toBeNull()
})

test('Editorial uses Kami parchment, 500 serif headings, booktabs tables, numbered TOC with real PDF page numbers, olive quotes, and calm chrome', () => {
  const print = printOf('editorial', 'pdf', { title: '季度笔记' })
  const first = drawn(print, 0), second = drawn(print, 1)
  expect(first.pages).toBeGreaterThan(1)
  // 500 weight headings in lining-figure template serif stack, never 700 bold, never Georgia and never Songti/SimSun.
  expect(first.fonts.some(f => f.startsWith('700 '))).toBe(false)
  expect(first.fonts.some(f => f.startsWith('500 ') && f.includes('Source Han Serif SC'))).toBe(true)
  expect(first.fonts.some(f => /georgia|songti|simsun/i.test(f))).toBe(false)
  // Warm paper ground, flat ivory code block, olive indented quote, ink-blue accent, no heavy quote rail.
  expect(first.fills[0]).toBe('#F5F4ED')
  expect(first.fills).toContain('#1B365D')
  expect(first.fills).toContain('#FAF9F5')
  expect(first.fills).toContain('#4E5346')
  // Magazine TOC has numbered entries 01, 02 and real PDF page numbers (chapter 2 lands on page > 1).
  expect(first.texts).toContain('01')
  expect(first.texts).toContain('02')
  expect(first.texts).toContain(String(first.pages))
  // Calm footer (`1 · 季度笔记`) on page 1 with suppressed running header; running header on page 2.
  expect(first.texts).toContain('1 · 季度笔记')
  expect(first.texts).not.toContain('季度笔记')
  expect(second.texts).toContain('季度笔记')
  expect(second.texts).toContain('2 · 季度笔记')
  expect(second.aligns).toContain('right')
  // White-paper print ground toggle switches ground to pure #FFFFFF.
  const white = drawn(printOf('editorial', 'pdf', { title: '季度笔记', editorialGround: 'white' }))
  expect(white.fills[0]).toBe('#FFFFFF')
  // Font mode 'editor' follows Preferences bodyFont(), while 'template' uses curated local serif stack.
  configure({ bodyFont: 'Lora, serif' }, false)
  try {
    const tmpl = drawn(printOf('editorial', 'pdf', { title: 'T', fontMode: 'template' }))
    const ed = drawn(printOf('editorial', 'pdf', { title: 'T', fontMode: 'editor' }))
    expect(tmpl.fonts.some(f => f.includes('Lora'))).toBe(false)
    expect(ed.fonts.some(f => f.startsWith('500 ') && f.includes('Lora'))).toBe(true)
  } finally { configure({ bodyFont: '' }, false) }
  // Footnote return arrow is drawn in strokes, never emoji ↩.
  const png = drawn(printOf('editorial', 'png', { title: 'T' }))
  expect([png.texts.some(s => s.includes('↩')), png.arcs.length]).toEqual([false, 1])
})

test('Booktabs tables have zero vertical rules, 0.6pt header rule, 0.25pt row hairlines, flush outer columns and right-aligned numbers', () => {
  const md = '| Item | Count |\n| --- | --- |\n| Alpha | 10 |\n| Beta | 250 |\n| Gamma | 4 |'
  for (const id of templateIds) {
    const print = printOf(id, 'png', { title: 'T' }), d = drawn(print, 0, md)
    // Zero vertical rules (no narrow tall 0.75px vertical rectangles in the table).
    const verticalRules = d.rects.filter(([x, , w, h]) => x > 0 && w <= 1 && h > 5)
    expect([id, verticalRules.length]).toEqual([id, 0])
    // 0.6pt header/outer rules and 0.25pt inner row hairlines exist.
    expect(d.rects.some(([, , w, h]) => w > 300 && Math.abs(h - 0.6) < 0.01)).toBe(true)
    expect(d.rects.some(([, , w, h]) => w > 300 && Math.abs(h - 0.25) < 0.01)).toBe(true)
    // First column text starts dead-flush at sheet.left.
    const full = print.sheet.width - print.sheet.left - print.sheet.right
    const tableRule = d.rects.find(([, , w, h]) => Math.abs(w - full) < 1 && Math.abs(h - 0.6) < 0.01)
    expect(tableRule?.[0]).toBe(print.sheet.left)
  }
  // Tech Spec paints subtle #FAF9F5 ivory zebra rows on even data rows.
  const tech = drawn(printOf('tech', 'png', { title: 'T' }), 0, md)
  expect(tech.fills).toContain('#FAF9F5')
})

test('Tech Spec runs dense 1.45 hierarchy on white paper with flat ivory code blocks, quiet language label and #E4ECF5 tags', () => {
  const print = printOf('tech', 'png', { title: 'Spec' }), one = drawn(print)
  expect(one.fills[0]).toBe('#FFFFFF')
  expect(one.fills).toContain('#FAF9F5')
  expect(one.fills).toContain('#E4ECF5')
  expect(one.fills).toContain('#1B365D')
  expect(one.texts).toContain('TypeScript')
  // Quiet mono language label (no clunky blue pill).
  expect(skinOf('tech', 'png').badge).toBe('quiet')
  expect(skinOf('tech', 'pdf').lh).toBe(1.45)
  expect(skinOf('tech', 'pdf').air).toBeLessThan(1)
  expect(TEMPLATE_SANS).not.toBe(TEMPLATE_SERIF)
})

test('Social Card renders flat gallery cards across all 8 palettes, with long and 3:4 paginated card layouts', () => {
  for (const palId of socialPaletteIds) {
    const pal = socialPalettes[palId]
    const print = printOf('social', 'png', { title: '周末札记', words: 321, socialPalette: palId })
    const one = drawn(print, 0, sample, print.colophon)
    expect([palId, one.fills[0]]).toEqual([palId, pal.paper])
    expect(one.fills).toContain(pal.ink)
    // Zero speckled grain (no thousands of tiny 1px rects) and zero stacked shadow roundRects.
    expect(one.rects.filter(r => r[2] < 2 && r[3] < 2).length).toBeLessThan(120)
    expect(one.texts.some(s => /^周末札记 · 321 (字|words)$/.test(s))).toBe(true)
    // Crisp 1px footer rule in palette rule color.
    expect(one.rects.some(([, , w, h]) => w > 400 && Math.abs(h - 0.75) < 0.05)).toBe(true)
    expect(print.skin.look).toBe(palId === 'parchment' ? 'kami' : 'dark')
  }
  // 3:4 card layout paginates cleanly at 621x830 logical (1242x1660 at 2x) with cardPaths sibling naming.
  const cardsPrint = printOf('social', 'png', { title: '卡片集', words: 500, socialLayout: 'cards', socialPalette: 'pine' })
  const cardPages = paginate(inInks(cardsPrint.skin, () => layout(snapshotNodes(sample), cardsPrint.sheet, none())).slabs,
    cardsPrint.sheet)
  expect(cardPages.pages.length).toBeGreaterThan(1)
  expect(cardPaths('/tmp/notes.png', 1)).toEqual(['/tmp/notes.png'])
  expect(cardPaths('/tmp/notes.png', 3)).toEqual(['/tmp/notes-1.png', '/tmp/notes-2.png', '/tmp/notes-3.png'])
  expect(cardPaths('C:\\out\\card.v1.png', 2)).toEqual(['C:\\out\\card.v1-1.png', 'C:\\out\\card.v1-2.png'])
})

test('Minimal Print uses pure white ink-saving paper, warm near-black + warm gray, and zero background fills', () => {
  for (const format of ['pdf', 'png'] as const) {
    const skin = skinOf('minimal', format)
    expect([skin.paper, skin.fill, skin.th, skin.zebra, skin.chip, skin.tagBg, skin.outline])
      .toEqual(['#FFFFFF', null, null, null, null, null, true])
    const print = printOf('minimal', format, { title: 'T' }), one = drawn(print)
    expect(one.fills[0]).toBe('#FFFFFF')
    expect(one.fills.every(color => color === '#FFFFFF' || warmNeutral(color))).toBe(true)
  }
})

test('Report generates a dedicated cover page, standalone numbered TOC page, and clean chapter page breaks', () => {
  const print = printOf('report', 'pdf', { title: '年度报告' })
  const cover = drawn(print, 0), tocPage = drawn(print, 1), ch1 = drawn(print, 2)
  // At least 4 pages: Cover (1), Standalone TOC (2), Chapter 1 (3+), Chapter 2 (last).
  expect(cover.pages).toBeGreaterThanOrEqual(4)
  // Cover page: 36pt display title, eyebrow, metadata, and suppressed running header & footer.
  expect(cover.fonts.some(f => f.startsWith('500 36px '))).toBe(true)
  expect(cover.texts.some(s => s.includes('ESSAY'))).toBe(true)
  expect(cover.texts.some(s => s.includes('Dejavu'))).toBe(true)
  expect(cover.texts.some(s => s.includes('v0.2.5'))).toBe(true)
  expect(cover.texts).not.toContain('1 · 年度报告')
  // Standalone TOC page (page 2): numbered 01, 02 with real page numbers >= 3, no running header.
  expect(tocPage.texts).toContain('01')
  expect(tocPage.texts).toContain('02')
  expect(tocPage.texts).toContain('3')
  expect(tocPage.texts).toContain(String(cover.pages))
  expect(tocPage.texts).toContain('2 · 年度报告')
  expect(tocPage.texts).not.toContain('年度报告')
  // Chapter 1 starts on page 3; Chapter 2 breaks cleanly onto its own page at the top.
  expect(ch1.texts.join('')).toContain('第一章')
  const ch2 = drawn(print, cover.pages - 1)
  expect(ch2.placed[0].slab.pageBreak).toBe(true)
  expect(ch2.texts.join('')).toContain('第二章')
})

test('each of the five templates exports offline, escaped HTML with Kami typography and zero legacy artifacts', async () => {
  await loadPele()
  const nodes = snapshotNodes(sample)
  const markers: Record<TemplateId, string[]> = {
    editorial: ['background:#F5F4ED', 'font-weight:500', 'letter-spacing:0.025em', '@top-right', '@bottom-center',
      'class="masthead"', 'class="toc-num">01</span>', 'border-bottom:.6pt solid', 'border-left:none'],
    tech: ['background:#FFFFFF', 'background:#E4ECF5', 'tr:nth-child(odd) td{background:#FAF9F5}',
      'line-height:1.45', 'class="num"', 'class="masthead"'],
    social: ['class="gallery-meta"', 'class="colophon"', 'border-top:1px solid #E8E6DC', 'background:#F5F4ED'],
    minimal: ['print-color-adjust:economy', 'background:none', 'border-bottom:.6pt solid #141413', 'background:#FFFFFF'],
    report: ['class="cover"', 'class="cover-title"', 'font-size:36pt', 'class="toc toc-standalone"',
      'class="chapter-break"', '@page cover'] }
  for (const id of templateIds) {
    const page = renderHtml(nodes, '季度 <笔记> "Q"', new Map(), id)
    for (const part of ['<!doctype html>', `<html data-template="${id}">`, `<meta name="typedown-template" content="${id}">`,
      `<body class="tpl-${id}"><main>`,
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      '@page { size: A4; margin: 18mm }', '@media print', '<td><p>苹果 Apple</p></td>',
      '<td class="num"><p>3</p></td>', '<blockquote>', '<pre data-language="TypeScript">',
      'class="math-display"', '<figure class="diagram"><svg ', 'class="footnote first" id="fn-1"',
      '一条脚注 a note.', ...markers[id]]) expect([id, part, page.includes(part)]).toEqual([id, part, true])
    for (const part of ['<script', '<img', 'var(', '<foreignObject', 'http-equiv="refresh"', 'h1::after',
      'radial-gradient', 'box-shadow:', 'border-radius:99px'])
      expect([id, 'absent:' + part, page.includes(part)]).toEqual([id, 'absent:' + part, false])
    expect(page).toContain('<title>季度 &#60;笔记&#62; &#34;Q&#34;</title>')
    expect(page.includes('</style>', page.indexOf('</style>') + 1)).toBe(false)
    expect(page.includes(id === 'social' ? 'class="colophon">季度 &lt;笔记&gt; &quot;Q&quot; · ' : 'colophon')).toBe(id === 'social')
    const found = [...page.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])
    expect(new Set(found).size).toBe(found.length)
  }
  // Editorial white-paper option & Social dark palette option reflect cleanly in HTML CSS.
  expect(renderHtml(nodes, 'T', new Map(), 'editorial', 'a4', true, { editorialGround: 'white' }))
    .toContain('background:#FFFFFF')
  expect(renderHtml(nodes, 'T', new Map(), 'social', 'a4', true, { socialPalette: 'ink' }))
    .toContain(`background:${socialPalettes.ink.paper}`)
  // Diagrams follow each template's look (Minimal stays strictly monochrome gray).
  const svg = (id: TemplateId) => renderHtml(snapshotNodes(figure('flowchart LR\n  A --> B')), 'T', new Map(), id)
  expect(svg('editorial').slice(svg('editorial').indexOf('<figure'))).toContain('#141413')
  expect(svg('editorial').slice(svg('editorial').indexOf('<figure'))).toContain('#BDB8AA')
  expect(svg('tech')).toContain('#25282D')
  expect(svg('minimal')).toContain('#111111')
  expect(/#(?!([0-9A-Fa-f]{2})\1\1\b)[0-9A-Fa-f]{6}\b/.test(svg('minimal').slice(svg('minimal').indexOf('<figure')))).toBe(false)
  expect(renderHtml(nodes, 'T')).toContain('data-template="editorial"')
})

test('an export asks for its template first, stops quietly on no answer, and works from the snapshot it began with', async () => {
  const tab = createTab('# 原文\n\n正文'), seen: string[] = []
  const asking = { overwrite: async () => { seen.push('overwrite'); return true }, embed: async () => true,
    template: async (format: string) => { seen.push('template:' + format); return undefined } }
  for (const format of ['pdf', 'png', 'html'] as const) expect(await exportDocument(tab, format, asking)).toBeUndefined()
  expect(seen).toEqual(['template:pdf', 'template:png', 'template:html'])
  const text = createTab('plain'); const plain = { overwrite: async () => { seen.push('o'); return true },
    template: async () => { seen.push('never'); return 'tech' as const } }
  text.composing = true; expect(await exportDocument(text, 'txt', plain)).toBeUndefined()
  expect(seen.includes('never')).toBe(false)
  const nodes = snapshotNodes(tab.snapshot()), page = renderHtml(nodes, '原文', new Map(), 'report')
  tab.dispose()
  expect([page.includes('原文'), page.includes('data-template="report"')]).toEqual([true, true])
  expect([A4.width, LONG.width]).toEqual([595, 780])
})

test('#117/#165 lining-figure OS+locale CJK serif stack, local CJK serif fallback to unified sans, and balanced heading spacing', () => {
  configure({ language: 'zh-Hans' }, false)
  // TEMPLATE_SERIF prioritizes host OS + locale lining-figure serifs and contains zero Georgia or banned Song faces.
  expect(TEMPLATE_SERIF).toContain('"Source Han Serif SC"')
  expect(/georgia|songti|simsun|stsong|pmingliu|mingliu/i.test(TEMPLATE_SERIF)).toBe(false)
  expect([...CJK_SERIF_CANDIDATES]).toContain('Source Han Serif SC')
  expect([...CJK_SERIF_CANDIDATES]).toContain('Noto Serif CJK SC')
  // Mock Canvas2D ruler tests: missing CJK serif -> false; installed CJK serif -> true; null or constant-width stub -> deterministic true.
  const makeProbe = (installed: string[]) => {
    let font = ''
    return {
      get font() { return font },
      set font(v: string) { font = v },
      measureText: (text: string) => {
        const hit = installed.some(name => font.includes(`"${name}"`))
        const mono = font.includes('monospace')
        if (text === 'iiii') return { width: mono ? 160 : 64, fontBoundingBoxAscent: 54, fontBoundingBoxDescent: 13 }
        if (text === 'WWWW') return { width: mono ? 160 : 256, fontBoundingBoxAscent: 54, fontBoundingBoxDescent: 13 }
        return {
          width: hit ? 912 : mono ? 960 : 880,
          fontBoundingBoxAscent: hit ? 56 : mono ? 52 : 54,
          fontBoundingBoxDescent: hit ? 14 : mono ? 12 : 13,
        }
      },
    } as never
  }
  const headlessStub = { font: '', measureText: (text: string) => ({ width: text.length * 64 * 0.55 }) } as never
  expect(hasLocalCjkSerif(null)).toBe(true)
  expect(hasLocalCjkSerif(headlessStub)).toBe(true)
  expect(hasLocalCjkSerif(makeProbe([]))).toBe(false)
  expect(hasLocalCjkSerif(makeProbe(['Source Han Serif SC']))).toBe(true)
  expect(hasLocalCjkSerif(makeProbe(['Noto Serif CJK SC']))).toBe(true)
  expect(hasLocalCjkSerif(makeProbe(['Noto Serif SC']))).toBe(true)
  // Both true & false fallback states tested across PDF/PNG layout and HTML export.
  const doc = '# 1. 浏览网页\n\n第一段正文内容。\n\n## 2. 访问统计\n\n第二段正文内容。\n\n### 3. 评论\n\n第三段正文内容。'
  const nodes = snapshotNodes(doc)
  try {
    setLocalCjkSerifForTest(true)
    expect(hasLocalCjkSerif()).toBe(true)
    expect(resolvedTemplateSerif()).toBe(TEMPLATE_SERIF)
    const withSerif = drawn(printOf('editorial', 'pdf', { title: '测试' }), 0, doc)
    expect(withSerif.fonts.some(f => f.includes('Source Han Serif SC'))).toBe(true)
    expect(withSerif.fonts.some(f => /georgia/i.test(f))).toBe(false)
    const htmlWithSerif = renderHtml(nodes, '测试', new Map(), 'editorial')
    expect(htmlWithSerif).toContain('"Source Han Serif SC"')
    expect(/georgia/i.test(htmlWithSerif)).toBe(false)
    // When local CJK serif is missing, Editorial/Report/Social fall back the ENTIRE template stack to templateSans.
    setLocalCjkSerifForTest(false)
    expect(hasLocalCjkSerif()).toBe(false)
    expect(resolvedTemplateSerif()).toBe(TEMPLATE_SANS)
    const leadSans = TEMPLATE_SANS.split(',')[0].trim().replace(/^"|"$/g, '')
    for (const id of ['editorial', 'report', 'social'] as const) {
      const noSerif = drawn(printOf(id, 'png', { title: '测试' }), 0, doc)
      expect([id, noSerif.fonts.some(f => f.includes(leadSans))]).toEqual([id, true])
      expect([id, noSerif.fonts.some(f => /Source Han Serif|Noto Serif|Cambria|Georgia/i.test(f))]).toEqual([id, false])
      const htmlNoSerif = renderHtml(nodes, '测试', new Map(), id)
      expect([id, htmlNoSerif.includes(TEMPLATE_SANS.split(',')[0].trim())]).toEqual([id, true])
      expect([id, /Source Han Serif|Noto Serif|Cambria|Georgia/i.test(htmlNoSerif)]).toEqual([id, false])
    }
    // Switching locale to Japanese resolves Japanese serif/sans stacks instead of Simplified Chinese.
    setLocalCjkSerifForTest(true)
    configure({ language: 'ja' }, false)
    expect(templateSerif()).not.toContain('Source Han Serif SC')
    expect(/Hiragino Mincho ProN|Yu Mincho|Noto Serif CJK JP/.test(templateSerif())).toBe(true)
    expect(/Hiragino Sans|Yu Gothic UI|Noto Sans CJK JP/.test(templateSans())).toBe(true)
    // Editor fontMode still respects user's configured Appearance → Fonts even when local CJK serif is absent.
    configure({ bodyFont: 'Lora, serif' }, false)
    try {
      const editorMode = drawn(printOf('editorial', 'pdf', { title: '测试', fontMode: 'editor' }), 0, doc)
      expect(editorMode.fonts.some(f => f.includes('Lora'))).toBe(true)
      expect(renderHtml(nodes, '测试', new Map(), 'editorial', 'a4', true, { fontMode: 'editor' })).toContain('Lora, serif')
    } finally { configure({ bodyFont: '' }, false) }
  } finally {
    configure({ language: 'system' }, false)
    setLocalCjkSerifForTest(undefined)
  }
  // Heading bottom clearance: H1/H2 leave S * 0.8 * air, H3+ leave S * 0.6 * air before the opening paragraph.
  const edPrint = printOf('editorial', 'pdf', { title: '测试' })
  const { slabs } = inInks(edPrint.skin, () => layout(nodes, edPrint.sheet, none()))
  // Slabs order: [0] H1, [1] p1, [2] H2, [3] p2, [4] H3, [5] p3.
  const S = edPrint.sheet.size
  expect(slabs.length).toBe(6)
  expect(Math.abs(slabs[1].gap - S * 0.8)).toBeLessThan(0.01)
  expect(Math.abs(slabs[3].gap - S * 0.8)).toBeLessThan(0.01)
  expect(Math.abs(slabs[5].gap - S * 0.6)).toBeLessThan(0.01)
  // HTML CSS heading rhythm: h1,h2,h3 share relaxed line-height:1.28 and comfortable bottom margin.
  const html = renderHtml(nodes, '测试', new Map(), 'editorial')
  expect(html).toContain('line-height:1.28;margin:1.5em 0 .72em')
  expect(html).not.toContain('h1{font-size:1.75em;line-height:1.18}')
})

test('#136/#142 headless drawCards() renders 3:4 paginated cards across all 8 palettes with alerts, Icy highlighter, progress callbacks and truncation', async () => {
  const richSample = [
    '---\ntitle: 卡片合集\ncategory: Field Notes\ndate: 2026-12-27\n---',
    '> [!NOTE]\n> 备注与 ==自然高亮== 展示。',
    '> [!WARNING] 先备份\n> 导出前请确认。',
    '居中标题段落。\n{.align-center}',
    ...Array.from({ length: 18 }, (_, i) => `第 ${i + 1} 段：足够长的文本用于触发 3:4 社媒卡片自动分页，并验证每一张卡片的页码与画廊配色。`),
  ].join('\n\n')
  const nodes = snapshotNodes(richSample)
  for (const palId of socialPaletteIds) {
    const pal = socialPalettes[palId]
    const print = printOf('social', 'png', { title: '卡片合集', words: 420, socialPalette: palId, socialLayout: 'cards' })
    const progress: [number, number][] = []
    const cardFills: string[][] = [], cardTexts: string[][] = []
    const out = await drawCards(nodes, none(), () => true, print, {
      onProgress: (done, total) => progress.push([done, total]),
      render: async (draw, width, height, scale) => {
        expect([width, height, scale]).toEqual([SOCIAL_CARD_WIDTH, SOCIAL_CARD_HEIGHT, SOCIAL_CARD_SCALE])
        const rec = recorder(width, height)
        draw(rec.ctx)
        cardFills.push(rec.of('fillStyle').map(c => String(c[0])))
        cardTexts.push(rec.of('fillText').map(c => String(c[0])))
        return new Uint8Array([width & 0xff, height & 0xff])
      },
    })
    expect([palId, out.width, out.height, out.truncated, out.omitted]).toEqual([palId, 1242, 1660, false, 0])
    expect(out.pages).toBeGreaterThan(1)
    expect(out.pictures.length).toBe(out.pages)
    expect(progress).toEqual(Array.from({ length: out.pages }, (_, i) => [i + 1, out.pages]))
    expect(cardPaths('/tmp/cards.png', out.pages)).toEqual(
      Array.from({ length: out.pages }, (_, i) => `/tmp/cards-${i + 1}.png`))
    const look = palId === 'parchment' ? 'kami' : 'dark'
    expect(cardFills[0][0]).toBe(pal.paper)
    expect(cardFills[0]).toContain(alertTone('note', look).bg)
    expect(cardFills[0]).toContain(alertTone('warning', look).bg)
    expect(cardFills[0]).toContain(highlightPalettes[look].wash)
    expect(cardTexts[0]).toContain(`01 / ${String(out.pages).padStart(2, '0')}`)
    expect(cardTexts.at(-1)!).toContain(`${String(out.pages).padStart(2, '0')} / ${String(out.pages).padStart(2, '0')}`)
  }
  // Limit truncation and cancellation checks on drawCards().
  const limited = await drawCards(nodes, none(), () => true,
    printOf('social', 'png', { title: '截断测试', socialLayout: 'cards' }), {
      limit: 1,
      render: async (draw, width, height) => { draw(recorder(width, height).ctx); return new Uint8Array([1]) },
    })
  expect([limited.pages, limited.truncated]).toEqual([1, true])
  let caught: unknown
  try {
    await drawCards(nodes, none(), () => false, printOf('social', 'png', { title: 'Cancel', socialLayout: 'cards' }))
  } catch (e) { caught = e }
  expect(caught instanceof Cancelled).toBe(true)

  // Minimal Print with all 5 alerts + Icy highlighter remains strictly warm-neutral with zero colored fills.
  const minAlerts = alertKinds.map(k => `> [!${k.toUpperCase()}]\n> ==高亮== 与正文。`).join('\n\n')
  const minDrawn = drawn(printOf('minimal', 'pdf', { title: 'Min' }), 0, minAlerts)
  expect(minDrawn.fills[0]).toBe('#FFFFFF')
  expect(minDrawn.fills.every(color => color === '#FFFFFF' || warmNeutral(color))).toBe(true)
})
