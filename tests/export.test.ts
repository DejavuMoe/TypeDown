import { lstat, readFile, readdir, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import { deflateSync, gzipSync, inflateSync } from 'zlib'
import { expect, test } from 'nsh/test'
import { loadPele, renderMermaidSvg } from '../src/diagram'
import { contextBundle, exportDocument, renderHtml, renderText, snapshotNodes, type Asking } from '../src/export'
import { configure } from '../src/commands'
import { codeColors, codeInk } from '../src/highlight'; import { noteContent } from '../src/notes'
import { A4, Cancelled, LETTER, LONG, PAGE_LIMIT, column, inInks, layout, localPictures, night, paginate, paint, pictureSize,
  prepareAssets, printOf, releaseAssets, setExportImageProbeForTest, type Assets, type Layer } from '../src/pages'
import { alertKinds, alertTone, highlightPalettes } from '../src/themes'
import { boxFont, buildPdf, buildPdfAsync, compactPngAsync, pdfJpegInfo, preparePdfImage, preparePdfImageAsync,
  readPng } from '../src/pdf'
import { plainToc } from '../src/toc'
import { createTab } from '../src/workspace'
import { inFolder, makeIsoImage, makeJpeg, solidApng, solidIco, solidPng } from './kit'

const figure = (code: string) => '```mermaid\n' + code + '\n```'
const source = '# A & B\n\n![local <b>picture</b>](https://invalid.test/a.png) and ![](b.png)\n\n- [x] done\n\n' +
  '| a | b |\n| --- | --- |\n| 1 | 2 |\n\n$$\nx^2\n$$\n\n```js\n<script>evil()</script>\n```'
const none = (): Assets => ({ diagrams: new Map(), images: new Map(), files: [], skipped: 0 })
test('a table of contents is magazine-numbered links in a page, titles in plain text and a list on paper', () => {
  const nodes = snapshotNodes('# 春 & A\n\n[TOC]\n\n### *Deep*\n\n## Mid\n\n# 夏')
  const page = renderHtml(nodes, 't')
  expect(page).toContain('<nav class="toc"><div class="toc-title">')
  expect(page).toContain('<a class="toc-item toc-d0" href="#h-1"><span class="toc-num">01</span>' +
    '<span class="toc-label">春 &amp; A</span><span class="toc-leader"></span></a>')
  expect(page).toContain('<a class="toc-item toc-sub" href="#h-2" style="padding-left:2.35em">' +
    '<span class="toc-label">Deep</span><span class="toc-leader"></span></a>')
  expect(page).toContain('<a class="toc-item toc-d0" href="#h-4"><span class="toc-num">02</span>' +
    '<span class="toc-label">夏</span><span class="toc-leader"></span></a>')
  for (const [id, title] of [[1, '春'], [3, 'Mid'], [4, '夏']]) expect(page).toContain(` id="h-${id}">${title}`)
  expect(renderText(nodes)).toBe('春 & A\n春 & A\n  Deep\n  Mid\n夏\nDeep\nMid\n夏')
  expect(plainToc(nodes)[1]).toMatchObject({ type: 'bulletList', content: [{ content: [{}, { type: 'bulletList',
    content: [{}, {}] }] }, { content: [{ content: [{ text: '夏' }] }] }] })
  expect(renderHtml(snapshotNodes('# 春'), 't')).not.toContain('id="h-')
  expect(plainToc(snapshotNodes('[TOC]\n\n文')).map(n => n.type)).toEqual(['paragraph'])
})
const gone = (path: string) => lstat(path).then(() => false, () => true)
// A small PNG with stored (uncompressed) rows, as any reader takes it.
const table = Array.from({ length: 256 }, (_, n) => { let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0 }
// `filtered` gives its rows PNG's five filters in turn, over bytes that then stand for filtered ones.
function png(width: number, height: number, kind: number,
  { depth = 8, laced = 0, pixels = true, filtered = false } = {}) {
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[kind], row = 1 + width * channels
  const raw = Uint8Array.from({ length: row * height }, (_, i) => i % row ? i * 37 & 0xff :
    filtered ? i / row % 5 : 0)
  let a = 1, b = 0; for (const x of raw) { a = (a + x) % 65521; b = (b + a) % 65521 }
  const zlib = [0x78, 0x01, 1, raw.length & 0xff, raw.length >> 8, ~raw.length & 0xff, ~raw.length >> 8 & 0xff, ...raw,
    b >> 8, b & 0xff, a >> 8, a & 0xff]
  const u32 = (n: number) => [n >>> 24, n >> 16 & 0xff, n >> 8 & 0xff, n & 0xff]
  const chunk = (type: string, data: number[]) => { const body = Uint8Array.from([...type].map(c => c.charCodeAt(0))
    .concat(data)); return [...u32(data.length), ...body, ...u32(crc(body))] }
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...u32(width), ...u32(height), depth, kind, 0, 0, laced]),
    ...pixels ? chunk('IDAT', zlib) : [], ...chunk('IEND', [])])
}
// The pixels of filtered rows of `channels` bytes a pixel, as PNG and PDF's predictor read them.
function unfilter(rows: Uint8Array, width: number, height: number, channels: number) {
  const stride = 1 + width * channels, out: number[] = []
  const px = (y: number, i: number) => y < 0 || i < 0 ? 0 : out[y * width * channels + i]
  for (let y = 0; y < height; y++) for (let i = 0; i < width * channels; i++) {
    const kind = rows[y * stride], a = px(y, i - channels), b = px(y - 1, i), c = px(y - 1, i - channels)
    const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c)
    const guess = [0, a, b, a + b >> 1, da <= db && da <= dc ? a : db <= dc ? b : c][kind]
    out.push(rows[y * stride + 1 + i] + guess & 0xff)
  }
  return out
}
const latin = (bytes: Uint8Array) => Array.from(bytes, b => String.fromCharCode(b)).join('')
// Paints on a context that records every call and every property it is given, in order.
function recorder(width: number, height: number) {
  const calls: unknown[][] = []
  const ctx = new Proxy({ canvas: { width, height } } as Record<string, unknown>, {
    get: (own, key: string) => own[key] ?? ((...args: unknown[]) => { calls.push([key, ...args]) }),
    set: (_, key: string, value) => !!calls.push([key, value]),
  })
  return { ctx: ctx as never, of: (name: string) => calls.filter(c => c[0] === name).map(c => c.slice(1)) }
}

test('print HTML is offline, escaped and made for A4 paper', () => {
  const text = renderHtml(snapshotNodes(source), '</title><script>')
  for (const part of ['<!doctype html>', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; " +
    "form-action 'none'", '@media print', '@page { size: A4; margin: 18mm }', '<h1>A &amp; B</h1>',
    'local &lt;b&gt;picture&lt;/b&gt; and', '<th class="num"><p>a</p></th>', '<title>x^2</title>', 'evil',
    '<title>&#60;/title&#62;&#60;script&#62;</title>', '<ul class="tasks"><li><input type="checkbox" disabled checked>'])
    expect(text).toContain(part)
  for (const part of ['<script', '<img', 'invalid.test', 'b.png', 'http-equiv="refresh"', 'var(', '<foreignObject'])
    expect(text.includes(part)).toBe(false)
})

test('HTML carries each diagram and formula as SVG in the page, and colors code with the editor\'s scanner', async () => {
  await loadPele()
  const page = renderHtml(snapshotNodes(['Area $A = \\pi r^2$ m²', figure('flowchart LR\n  A --> B'),
    figure('sequenceDiagram\n  A->>B: hi'), figure('not a diagram <b>'), '$$\n\\sqrt{x}\n$$', '$$\n\\frac{a\n$$',
    '```ts\nconst a = 1\n```', '[site](https://example.org) [bad](javascript:alert(1))',
    '```pele\nnot one either\n```'].join('\n\n')), 'T')
  // A diagram that cannot be drawn is its source, under the word its fence was opened with.
  expect(page).toContain('<code class="language-pele">not one either</code>')
  expect(page).toContain('<p>Area <span class="math"><svg style="vertical-align:-')
  expect(page).toContain('<div class="math-display"><svg style="vertical-align:middle" ')
  expect(page.split('<figure class="diagram"><svg ').length - 1).toBe(2)
  // Two drawings never share an id, so the markers of one never point into the other.
  const ids = [...page.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])
  expect(new Set(ids).size).toBe(ids.length)
  expect(ids.every(id => /^d[01]-/.test(id))).toBe(true)
  expect(page).toContain('<pre data-language="mermaid"><code class="language-mermaid">not a diagram &lt;b&gt;</code></pre>')
  expect(page).toContain('<code class="failed" title="')
  expect(page).toContain('$$\\frac{a$$</code>')
  expect(page).toContain('<pre data-language="TypeScript"><code class="language-ts"><span class="tk-keyword">const</span> a ' +
    '<span class="tk-operator">=</span> <span class="tk-number">1</span></code></pre>')
  // The Editorial template, the default, colors code in the ink of the Kami paper.
  expect(page).toContain(`.tk-keyword{color:${codeInk('keyword', 'kami')}}`)
  expect(page).toContain('<a href="https://example.org" rel="noopener noreferrer">site</a> <a>bad</a>')
})

test('underline and highlight are exported as their HTML elements, and as plain words in text', () => {
  const nodes = snapshotNodes('甲 ==高 *亮*== 与 <u>下划线</u>，\\==字面\\== 和 <mark>原样</mark>')
  expect(renderHtml(nodes, 'T')).toContain(
    '<p>甲 <mark>高 </mark><em><mark>亮</mark></em> 与 <u>下划线</u>，==字面== 和 <mark>原样</mark></p>')
  expect(renderText(nodes)).toBe('甲 高 亮 与 下划线，==字面== 和 原样')
  // A pair of tags in a line is its element with no attribute but a title; one the page has no use for is text.
  const pairs = snapshotNodes('<abbr title="a &quot;b" onclick="x()">**名**</abbr> <kbd>Ctrl</kbd> <a href="javascript:x">链</a><br>')
  expect(renderHtml(pairs, 'T')).toContain('<p><strong><abbr title="a &quot;b">名</abbr></strong> <kbd>Ctrl</kbd> ' +
    '&lt;a href=&quot;javascript:x&quot;&gt;链&lt;/a&gt;&lt;br&gt;</p>')
  expect(renderText(pairs)).toBe('名 Ctrl 链<br>')
})

test('plain text keeps image labels, code examples, formulas, diagram sources and table text', () => {
  expect(renderText(snapshotNodes(source + '\n\n' + figure('graph LR\nA-->B') + '\n\nArea $r^2$ here  \nnext'))).toBe(
    'A & B\nlocal <b>picture</b> and\ndone\na\tb\n1\t2\n$$\nx^2\n$$\n<script>evil()</script>\ngraph LR\nA-->B\nArea $r^2$ here\nnext')
})

test('a single line break is a line of what is exported where Return writes one, and a space elsewhere', () => {
  const text = '一\n**二\n三**\n\n```\nx\ny\n```\n'
  const page = () => renderHtml(snapshotNodes(text), '页')
  try {
    expect(page()).toContain('<p>一\n<strong>二\n三</strong></p>')
    configure({ returnKey: 'line' }, false)
    expect(page()).toContain('<p>一<br><strong>二</strong><br><strong>三</strong></p>')
    expect(renderText(snapshotNodes(text))).toBe('一\n二\n三\nx\ny')
  } finally { configure({ returnKey: 'paragraph' }, false) }
})

test('footnotes export as linked raised labels and notes with a way back, and metadata renders as an editorial masthead', () => {
  const text = '---\ntitle: 札记\ntags: [a]\n---\n\n正文[^1]与旁注[^note]。\n\n' +
    '[^1]: 见 [PC 版](https://example.org/pc) 与 **粗体**\n    第二行\n[^note]: `代码` <b>'
  const nodes = snapshotNodes(text), page = renderHtml(nodes, 'T')
  expect(page).toContain('<p>正文<sup class="fn"><a href="#fn-1" id="fnref-1">1</a></sup>与旁注' +
    '<sup class="fn"><a href="#fn-note" id="fnref-note">note</a></sup>。</p>')
  expect(page).toContain('<div class="footnote first" id="fn-1"><b>1.</b>见 <a href="https://example.org/pc" ' +
    'rel="noopener noreferrer">PC 版</a> 与 <strong>粗体</strong> 第二行<a class="back" href="#fnref-1">↩</a></div>')
  expect(page).toContain('<div class="footnote" id="fn-note"><b>note.</b><code>代码</code> &lt;b&gt;')
  // Recognized YAML front matter renders as a typographic masthead instead of raw YAML code.
  expect(page).toContain('<header class="masthead"><div class="masthead-title">札记</div><div class="tags"><span class="tag">a</span></div></header>')
  expect(page).not.toContain('<pre class="frontmatter"')
  // Unrecognized custom-only front matter gracefully falls back to its highlighted source block.
  const custom = renderHtml(snapshotNodes('---\ncustom_key: 42\n---\n\n正文'), 'T')
  expect(custom).toContain('<pre class="frontmatter" data-language="YAML"><code class="language-yaml">')
  expect(renderText(nodes)).toBe('---\ntitle: 札记\ntags: [a]\n---\n正文[^1]与旁注[^note]。\n' +
    '[^1]: 见 [PC 版](https://example.org/pc) 与 **粗体**\n    第二行\n[^note]: `代码` <b>')
  // A page to print or a long picture shows a reference as its label and a note as a row led by its label.
  const { slabs } = layout(nodes, A4, none()), { pages } = paginate(slabs, A4)
  const { ctx, of } = recorder(A4.width, A4.height); paint(ctx, pages[0], A4)
  const drawn = of('fillText').map(call => String(call[0])).join('')
  for (const part of ['title: 札记', '[1]', '[note]', '1.', 'PC 版', '粗体', '第二行', 'note.', '代码'])
    expect(drawn.includes(part)).toBe(true)
  expect(drawn.includes('[^1]')).toBe(false)
  // A note inside a quote is a row of the quote, and the line above the notes of the page is not its.
  const quoted = renderHtml(snapshotNodes('> A[^1]\n>\n> [^1]: b\n\n[^2]: c'), 'T')
  expect(quoted).toMatch(/<blockquote>.*<div class="footnote" id="fn-1">.*<\/blockquote>\s*<div class="footnote first" id="fn-2">/s)
  // Lines of a note run together, with no space where Chinese meets Chinese.
  expect(noteContent('半径，\n    误差 and\n    more').map(n => n.text).join('')).toBe('半径，误差 and more')
})

test('a PDF holds one page a picture, as plain gray or RGB with no alpha left, and an index to follow', () => {
  const pictures = [png(4, 7, 6, { filtered: true }), png(2, 2, 2), png(3, 1, 0), png(5, 6, 4, { filtered: true })]
  const bytes = buildPdf(pictures, { title: 'TypeDown 展示稿', width: A4.width, height: A4.height,
    date: new Date(Date.UTC(2026, 11, 20, 8, 5, 9)) }), text = latin(bytes)
  expect(text.startsWith('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')).toBe(true)
  const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1])
  expect(text.slice(xref, xref + 5)).toBe('xref\n')
  const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]))
  expect(offsets.length).toBe(3 + 3 * pictures.length)
  offsets.forEach((offset, i) => expect(text.startsWith(`${i + 1} 0 obj\n`, offset)).toBe(true))
  expect(text).toContain(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info 3 0 R >>`)
  expect(text).toContain('<< /Type /Pages /Kids [4 0 R 7 0 R 10 0 R 13 0 R] /Count 4 >>')
  expect(text.split('/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842]').length - 1).toBe(4)
  expect(text).toContain('<< /Title <FEFF00540079007000650044006F0077006E00205C55793A7A3F> /Creator (TypeDown) ' +
    '/Producer (TypeDown) /CreationDate (D:20261220080509Z) >>')
  expect(text).toContain('q 595 0 0 842 0 0 cm /P Do Q')
  // No picture keeps an alpha channel, a mask or a color space that converts: the pages are plain 8-bit gray or RGB.
  for (const bad of ['/DeviceN', '/SMask', '/Mask', '/FunctionType', '/Indexed', '/ICCBased'])
    expect(text).not.toContain(bad)
  const image = (size: string) => { const head = text.indexOf(`/Width ${size} `)
    const at = text.indexOf('stream\n', head) + 7
    const length = Number(/\/Length (\d+) >>\nstream\n/.exec(text.slice(head))?.[1])
    return { dict: text.slice(head, at), data: bytes.subarray(at, at + length) } }
  const through = (colors: number, columns: number) => '/BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << ' +
    `/Predictor 15 /Colors ${colors} /BitsPerComponent 8 /Columns ${columns} >>`
  // With alpha, the rows keep their filters and lose the alpha's bytes: read through the predictor, the pixels
  // are the picture's own, whichever filter a row has.
  const rgba = image('4 /Height 7'), raw = unfilter(inflateSync(readPng(pictures[0]).data), 4, 7, 4)
  expect(rgba.dict).toBe(`/Width 4 /Height 7 /ColorSpace /DeviceRGB ${through(3, 4)} /Length ${rgba.data.length} >>\n` +
    'stream\n')
  const rows = inflateSync(rgba.data)
  expect(rows.length).toBe((1 + 4 * 3) * 7)
  expect(Array.from({ length: 7 }, (_, y) => rows[y * 13])).toEqual([0, 1, 2, 3, 4, 0, 1])
  expect(unfilter(rows, 4, 7, 3)).toEqual(raw.filter((_, i) => i % 4 < 3))
  const gray = image('5 /Height 6'), ga = unfilter(inflateSync(readPng(pictures[3]).data), 5, 6, 2)
  expect(gray.dict).toContain(`/ColorSpace /DeviceGray ${through(1, 5)}`)
  expect(unfilter(inflateSync(gray.data), 5, 6, 1)).toEqual(ga.filter((_, i) => i % 2 < 1))
  // A picture that has no alpha goes in as it is: its compressed rows, read through the PNG predictor.
  const plain = image('2 /Height 2')
  expect(plain.dict).toContain(`/ColorSpace /DeviceRGB ${through(3, 2)}`)
  expect(Array.from(plain.data)).toEqual(Array.from(readPng(pictures[1]).data))
  expect(image('3 /Height 1').dict).toContain(`/ColorSpace /DeviceGray ${through(1, 3)}`)
  // Every stream is as long as it says.
  for (const m of text.matchAll(/\/Length (\d+) >>\nstream\n/g)) expect(text.startsWith('\nendstream\nendobj\n',
    m.index! + m[0].length + Number(m[1]))).toBe(true)
  expect(latin(buildPdf([png(1, 1, 6)], { title: 'Plain (1)', width: 10, height: 20 })))
    .toContain('/Title (Plain \\(1\\))')
})

// A document as a PDF, read as a reader does: the text of each page with where and how wide its runs are, and the links.
function read(markdown: string) {
  const { slabs } = layout(snapshotNodes(markdown), A4, none()), { pages } = paginate(slabs, A4), layers: Layer[] = []
  pages.forEach((placed, i) => paint(recorder(A4.width, A4.height).ctx, placed, A4, { text: `${i + 1} / 9` }, 'Header',
    layers[i] = { runs: [], areas: [], spots: new Map() }))
  const bytes = buildPdf(pages.map(() => png(1, 1, 2)), { title: 'T', width: A4.width, height: A4.height }, layers)
  const all = latin(bytes), xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(all)![1])
  const offsets = [...all.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]))
  offsets.forEach((at, i) => expect(all.startsWith(`${i + 1} 0 obj\n`, at)).toBe(true))
  const body = (id: number) => all.slice(offsets[id - 1], all.indexOf('\nendobj', offsets[id - 1]))
  const stream = (id: number) => { const from = all.indexOf('stream\n', offsets[id - 1]) + 7
    const length = Number(/\/Length (\d+) >>/.exec(body(id))![1]); return inflateSync(bytes.subarray(from, from + length)) }
  const face = 4 + 3 * pages.length, said = new Map([...latin(stream(face + 5)).matchAll(/^<(\w{4})> <(\w+)>$/gm)]
    .map(m => [m[1], m[2].match(/.{4}/g)!.map(h => String.fromCharCode(parseInt(h, 16))).join('')]))
  const wide = [0, .../\/W \[1 \[([\d ]+)\]\]/.exec(body(face + 1))![1].split(' ').map(Number)]
  return { layers, stream, body, face, wide, pages: pages.map((_, i) => { let size = 0, scale = 100
    const shown = latin(stream(5 + 3 * i)); expect(shown.startsWith('q 595 0 0 842 0 0 cm /P Do Q\nBT 3 Tr\n')).toBe(true)
    const runs = [...shown.matchAll(/([\d.]+) Tf|([\d.]+) Tz|1 0 0 1 ([\d.]+) ([\d.]+) Tm <(\w+)> Tj/g)].flatMap(m => {
      if (m[1]) size = +m[1]; if (m[2]) scale = +m[2]; if (!m[5]) return []
      const codes = m[5].match(/.{4}/g)!; return [{ x: +m[3], y: +m[4], text: codes.map(c => said.get(c)).join(''),
        width: codes.reduce((w, c) => w + wide[parseInt(c, 16)], 0) / 1000 * size * scale / 100 }] })
    const links = (/\/Annots \[([^\]]*)\]/.exec(body(4 + 3 * i))?.[1].match(/\d+(?= 0 R)/g) ?? []).map(id =>
      /\/URI \((.*)\) >>|\/Dest \[(.*)\]/.exec(body(+id))!.slice(1).find(Boolean)!)
    return { runs, links, text: [...new Set(runs.map(r => r.y))].map(y =>
      runs.filter(r => r.y === y).map(r => r.text).join('')) } }) }
}
test('a PDF says over each picture what is in it, in the order it is read, unseen and where it is drawn', () => {
  const words = 'The quick brown fox jumps over the lazy dog and walks along the river until the evening comes. '.repeat(2)
  const { pages: [page], layers } = read(['# 山行 Notes', '**雪**落在`松枝 pine`上，公式 $E = mc^2$，👩‍👩‍👧🇨🇳𠮷e\u0301。', words.trim(),
    '- 一\n  - nested\n- [x] done\n- [ ] not yet', '9. nine\n10. ten', '| 名称 | Price |\n| --- | --- |\n| 梨 | 8 |',
    '```ts\nif (a) {\n\n  b() // 注释\n}\n```', '$$\nx^2\n$$'].join('\n\n'))
  expect(page.text.slice(0, 2)).toEqual(['山行 Notes', '雪落在松枝 pine上，公式 $E = mc^2$，👩‍👩‍👧🇨🇳𠮷e\u0301。'])
  // A line broken at a space keeps it, so what runs on over two lines is one text.
  const at = page.text.findIndex(l => l.startsWith('The quick')), rest = page.text.findIndex(l => l.startsWith('• 一'))
  expect(page.text.slice(at, rest).join('')).toBe(words.trim())
  expect(page.text.slice(rest)).toEqual(['• 一', '• nested', '☑ done', '☐ not yet', '9. nine', '10. ten',
    '名称Price', '梨8', 'if (a) {', ' ', '  b() // 注释', '}', '$$x^2$$'])
  // Each run is as wide as the line has it drawn, to a fraction of a point, and inside the text of the page.
  layers[0].runs.forEach((run, i) => { const drawn = page.runs[i]
    expect([drawn.x, drawn.y].map(Math.round)).toEqual([run.x, A4.height - run.y].map(Math.round))
    if (run.w) expect(Math.abs(drawn.width - run.w)).toBeLessThan(0.4)
    expect(drawn.x + drawn.width).toBeLessThan(A4.width - A4.right + 4) })
})
test('links of a PDF go to the web, to a heading and to a note and back, and nothing else is one', () => {
  const { pages, body, layers } = read(['[TOC]', '[a](https://e.com/雪?q=(1)&r=%20) [b](mailto:a@e.com) [c](other.md) ' +
    '[d](javascript:x) [e](#第二-节) [f](#none) 注[^n] 又[^n]', ...Array.from({ length: 60 }, () => '段落'), '## 第二 节',
    '## 第二 节', '[^n]: 见 <https://n.org>'].join('\n\n'))
  const last = 4 + 3 * (pages.length - 1), tops = [...layers.at(-1)!.spots.values()].map(y => +(A4.height - y).toFixed(2))
  const to = (page: number, y: number) => `${page} 0 R /XYZ null ${y} null`
  expect(pages.length).toBeGreaterThan(1)
  expect(layers.at(-1)!.spots.size).toBe(3)
  expect(pages[0].links).toEqual([to(last, tops[0]), to(last, tops[1]),
    'https://e.com/%E9%9B%AA?q=\\(1\\)&r=%20', 'mailto:a@e.com', to(last, tops[0]), to(last, tops[2]), to(last, tops[2])])
  // The note leads to its page and back to the first place that names it.
  expect(pages.at(-1)!.links).toEqual(['https://n.org', to(4, +(A4.height - layers[0].spots.get('fnref-n')!).toFixed(2))])
  // What a link covers is the line it stands on, in the points of the page.
  const [left, bottom, right, top] = /\/Rect \[([^\]]*)\]/.exec(body(Number(/\/Annots \[(\d+)/.exec(body(last))![1])))![1]
    .split(' ').map(Number), note = pages.at(-1)!.runs.find(r => r.text === 'https://n.org')!
  expect([Math.abs(left - note.x) < 0.1, Math.abs(right - note.x - note.width) < 0.5, bottom < note.y, top > note.y + 8])
    .toEqual([true, true, true, true])
})
test('a PDF heading link reaches C++ even when C# comes first', () => {
  const { pages: [page] } = read('[TOC]\n\n[Go to C++](#C%2B%2B)\n\n## C#\n\n## C++')
  const [sharp, plus, link] = page.links
  expect(page.links.length).toBe(3)
  expect(sharp).not.toBe(plus)
  expect(link).toBe(plus)
})
test('the face of the unseen text is a font whose tables are where they say and add up', () => {
  const font = boxFont(), view = new DataView(font.buffer), count = view.getUint16(4), tables = new Map<string, number[]>()
  const total = (from: number, size: number) => { let sum = 0
    for (let i = from; i < from + size; i += 4) sum = (sum + view.getUint32(i)) >>> 0; return sum }
  expect([view.getUint32(0), font.length % 4, total(0, font.length)]).toEqual([0x10000, 0, 0xb1b0afba])
  for (let i = 0; i < count; i++) { const at = 12 + 16 * i, tag = latin(font.subarray(at, at + 4))
    const [sum, from, size] = [4, 8, 12].map(d => view.getUint32(at + d)); tables.set(tag, [from, size])
    if (tag !== 'head') expect(total(from, size + 3 & ~3)).toBe(sum) }
  expect([...tables.keys()]).toEqual(['OS/2', 'cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'post'])
  const glyphs = view.getUint16(tables.get('maxp')![0] + 4), [loca, places] = tables.get('loca')!
  expect([places, tables.get('hmtx')![1]]).toEqual([2 * glyphs + 2, 4 * glyphs])
  expect(2 * view.getUint16(loca + 2 * glyphs)).toBe(tables.get('glyf')![1])
})

test('a page is only taken from an 8-bit, non-interlaced PNG with pixels', () => {
  const cut = png(2, 2, 6).subarray(0, 50)
  for (const [bytes, message] of [[new Uint8Array([1, 2, 3]), 'Not a PNG image.'], [png(2, 2, 6, { depth: 16 }),
    'Unsupported PNG layout.'], [png(2, 2, 6, { laced: 1 }), 'Unsupported PNG layout.'], [png(2, 2, 3),
    'Unsupported PNG layout.'], [cut, 'The PNG image is cut short.'], [png(2, 2, 6, { pixels: false }),
    'The PNG image has no pixels.']] as const) expect(() => readPng(bytes)).toThrow(message)
  expect(readPng(png(5, 4, 2))).toMatchObject({ width: 5, height: 4, colors: 3 })
})

test('pages keep a heading with what follows, leave no line alone, and stop at 60', () => {
  const words = '春江潮水连海平，海上明月共潮生。滟滟随波千万里，何处春江无月明！'.repeat(6)
  const text = Array.from({ length: 90 }, (_, i) => `## 第 ${i + 1} 节\n\n${words}\n\nShort line ${i}.`).join('\n\n')
  const { pages, truncated } = paginate(layout(snapshotNodes(text), A4, none()).slabs, A4)
  expect([pages.length > 10, truncated]).toEqual([true, false])
  for (const [i, page] of pages.entries()) {
    const last = page.at(-1)!
    // A heading, a first line or the line before a last one never ends a page: what keeps with it moves on too.
    if (i < pages.length - 1) expect(last.slab.keep ?? false).toBe(false)
    expect([page[0].y, last.y + last.slab.h <= A4.height - A4.bottom + 0.01]).toEqual([A4.top, true])
  }
  const many = paginate(layout(snapshotNodes(Array.from({ length: 3000 }, (_, i) => `Paragraph ${i}`).join('\n\n')),
    A4, none()).slabs, A4)
  expect([many.pages.length, many.truncated]).toEqual([PAGE_LIMIT, true])
})

test('a long table carries its header row onto each page it continues on', () => {
  const rows = Array.from({ length: 150 }, (_, i) => `| ${i} | 第 ${i} 行 |`).join('\n')
  const { slabs } = layout(snapshotNodes(`| 编号 | 内容 |\n| --- | --- |\n${rows}`), A4, none())
  const { pages } = paginate(slabs, A4)
  expect([pages.length > 2, slabs[0].keep]).toEqual([true, true])
  for (const page of pages) expect(page[0].slab).toBe(slabs[0])
})

test('the long picture is one column, cut with room for its note where it would pass 8192 points', () => {
  const one = column(layout(snapshotNodes('# 标题\n\n一段文字。'), LONG, none()).slabs, LONG)
  expect([one.truncated, one.height < 400, one.placed.length]).toEqual([false, true, 2])
  const cut = column(layout(snapshotNodes(Array.from({ length: 900 }, (_, i) => `段落 ${i}`).join('\n\n')), LONG,
    none()).slabs, LONG)
  expect([cut.truncated, cut.height, cut.height * 2]).toEqual([true, LONG.height, 16384])
  const last = cut.placed.at(-1)!
  expect(last.y + last.slab.h <= LONG.height - LONG.bottom - LONG.size * 3).toBe(true)
})

test('a page paints its paper, the frames under its text, colored code, checkboxes and its number', () => {
  const text = '# 标题\n\n> 引用的话\n\n- [x] 完成\n- [ ] 待办\n\n1. 一\n2. 二\n\n```ts\nconst a = 1 // 注释\n```\n\n' +
    '中文标点不在行首，也不在行尾（括号）。'.repeat(30) + '\n\n**粗体** *斜体* `代码` ==高亮== ~~删除~~ [链接](https://example.org)'
  const { slabs } = layout(snapshotNodes(text), A4, none()), { pages } = paginate(slabs, A4)
  const { ctx, of } = recorder(A4.width, A4.height)
  paint(ctx, pages[0], A4, { text: '1 / 1' })
  expect(of('fillRect')[0]).toEqual([0, 0, A4.width, A4.height])
  const texts = of('fillText').map(call => String(call[0])), fills = of('fillStyle').map(call => call[0])
  for (const part of ['1 / 1', 'TypeScript', '标题', 'const', '// 注释', '1.', '2.', '粗体', '代码'])
    expect(texts.some(s => s.includes(part))).toBe(true)
  // No drawn line starts with closing punctuation or ends with an opening one.
  expect(texts.filter(s => /^[，。、；：！？）」』》】]|[（「『《【]$/.test(s))).toEqual([])
  for (const color of [codeColors.keyword[0], codeColors.comment[0], '#4A6FA5', 'rgba(74, 111, 165, 0.5)',
    highlightPalettes.light.base, highlightPalettes.light.wash, '#3B62A3', '#FFFFFF']) expect(fills).toContain(color)
})

test('a long picture follows a dark editor onto the night page, and leaves the paper’s inks as they were', () => {
  const nodes = snapshotNodes('# 夜\n\n> 引用\n\n- [x] 完成\n\n```ts\nconst a = 1\n```')
  const draw = (dim: boolean) => { const { ctx, of } = recorder(LONG.width, 600)
    const work = () => paint(ctx, column(layout(nodes, LONG, none()).slabs, LONG).placed,
      dim ? { ...LONG, paper: night.paper } : LONG)
    if (dim) inInks(true, work); else work()
    return of('fillStyle').map(call => call[0]) }
  const dark = draw(true), light = draw(false)
  expect([dark[0], light[0]]).toEqual([night.paper, LONG.paper])
  expect([dark.includes(night.ink), dark.includes(codeColors.keyword[1]), dark.includes(codeColors.keyword[0])])
    .toEqual([true, true, false])
  // What is drawn next is on paper again, in its own inks, even after a page that failed.
  expect([light.includes(night.ink), light.includes(codeColors.keyword[0])]).toEqual([false, true])
  expect(() => inInks(true, () => { throw Error('lost') })).toThrow('lost')
  expect(draw(false)).toEqual(light)
})

test('local pictures are carried only when asked, within their limits, and temporary files go when done', async () => {
  await inFolder(async root => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...Array(14).fill(0), 0xff, 0xc0, 0, 17, 8, 0, 5, 0, 7, 3,
      ...Array(9).fill(0), 0xff, 0xd9])
    await writeFile(join(root, 'a.png'), png(3, 2, 6))
    await writeFile(join(root, 'b.jpg'), jpeg)
    await writeFile(join(root, 'c.png'), new Uint8Array([1, 2, 3]))
    const nodes = snapshotNodes('![A](a.png) ![B](b.jpg) ![C](c.png) ![R](https://invalid.test/r.png) ![S](//server/s.png) ' +
      '![D](missing.png)\n\n' + figure('flowchart LR\n  A --> B'), join(root, 'doc.md'))
    expect([...localPictures(nodes)].map(path => basename(path))).toEqual(['a.png', 'b.jpg', 'c.png', 'missing.png'])
    const plain = await prepareAssets(nodes, false), carried = await prepareAssets(nodes, true)
    expect([plain.images.size, plain.diagrams.size, plain.skipped]).toEqual([0, 1, 0])
    expect([...carried.images.values()].map(p => [p.mime, p.width, p.height])).toEqual([['image/png', 3, 2],
      ['image/jpeg', 7, 5]])
    expect(carried.skipped).toBe(2)
    const page = renderHtml(nodes, 'T', carried.images)
    expect([page.split('<img ').length - 1, page.includes('src="data:image/png;base64,iVBORw0KGgo'),
      page.includes('src="data:image/jpeg;base64,/9j/'), page.includes('invalid.test')]).toEqual([2, true, true, false])
    expect(renderHtml(nodes, 'T').includes('<img')).toBe(false)
    await Promise.all([releaseAssets(plain), releaseAssets(carried)])
    for (const path of [...plain.files, ...carried.files]) expect(await gone(path)).toBe(true)
    expect((await readdir(root)).sort()).toEqual(['a.png', 'b.jpg', 'c.png'])
  })
})

test('GIF and WebP pictures are carried with the kind and size their headers give', async () => {
  await inFolder(async root => {
    const bytes = (...parts: (string | number[])[]) => Uint8Array.from([...parts.flatMap(part =>
      typeof part === 'string' ? [...part].map(c => c.charCodeAt(0)) : part), ...Array(12).fill(0)])
    const webp = (chunk: string, ...rest: number[]) => bytes('RIFF', [0, 0, 0, 0], 'WEBP' + chunk, rest)
    await writeFile(join(root, 'a.gif'), bytes('GIF89a', [0x2c, 0x01, 0xc8, 0x00, 0, 0, 0, 0, 0, 0]))
    await writeFile(join(root, 'b.webp'), webp('VP8 ', 0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01))
    await writeFile(join(root, 'c.webp'), webp('VP8L', 0, 0, 0, 0, 0x2f, 0x63, 0x40, 0x0c, 0x00))
    await writeFile(join(root, 'd.webp'), webp('VP8X', 0, 0, 0, 0, 0, 0, 0, 0, 0x7f, 0x07, 0, 0x37, 0x04, 0))
    const nodes = snapshotNodes('![A](a.gif) ![B](b.webp) ![C](c.webp) ![D](d.webp)', join(root, 'doc.md'))
    const carried = await prepareAssets(nodes, true)
    expect([...carried.images.values()].map(p => [p.mime, p.width, p.height])).toEqual([['image/gif', 300, 200],
      ['image/webp', 640, 480], ['image/webp', 100, 50], ['image/webp', 1920, 1080]])
    expect(renderHtml(nodes, 'T', carried.images).split('src="data:image/webp;base64,').length).toBe(4)
    await releaseAssets(carried)
  })
})

test('#177 BMP, local SVG, and TIFF pictures export with exact intrinsic sizes and base64 <img> data URIs (never raw inline <svg> DOM injection)', async () => {
  await inFolder(async root => {
    const makeBmp = (w: number, h: number) => {
      const row = Math.ceil((w * 3) / 4) * 4, pix = row * Math.abs(h)
      const buf = new Uint8Array(54 + pix), dv = new DataView(buf.buffer)
      buf[0] = 0x42; buf[1] = 0x4d
      dv.setUint32(2, buf.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true)
      dv.setInt32(18, w, true); dv.setInt32(22, h, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true)
      return buf
    }
    const svgRaw = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><script>evilSvg()</script><rect width="120" height="60" fill="#10b981"/></svg>'
    const svgSized = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24" viewBox="0 0 24 12"><circle cx="6" cy="6" r="5"/></svg>'
    await writeFile(join(root, 'up.bmp'), makeBmp(16, 9))
    await writeFile(join(root, 'down.bmp'), makeBmp(20, -10))
    await writeFile(join(root, 'chart.svg'), svgRaw)
    await writeFile(join(root, 'icon.svg'), svgSized)

    const nodes = snapshotNodes('![U](up.bmp) ![D](down.bmp) ![C](chart.svg) and inline ![I](icon.svg) text', join(root, 'doc.md'))
    expect([...localPictures(nodes)].map(p => basename(p))).toEqual(['up.bmp', 'down.bmp', 'chart.svg', 'icon.svg'])
    const carried = await prepareAssets(nodes, true)
    try {
      expect([...carried.images.values()].map(p => [p.mime, p.width, p.height])).toEqual([
        ['image/bmp', 16, 9],
        ['image/bmp', 20, 10],
        ['image/svg+xml', 120, 60],
        ['image/svg+xml', 48, 24],
      ])
      const page = renderHtml(nodes, 'T', carried.images)
      expect(page).toContain(`src="data:image/svg+xml;base64,${Buffer.from(svgRaw).toString('base64')}"`)
      expect(page).toContain(`class="inline-img" alt="I" src="data:image/svg+xml;base64,${Buffer.from(svgSized).toString('base64')}"`)
      expect(page).toContain('src="data:image/bmp;base64,Qk')
      // User SVG markup/scripts must NEVER be injected inline into the HTML DOM, and original file on disk is untouched.
      expect(page).not.toContain('evilSvg()')
      expect(page).not.toContain('<script')
    } finally {
      await releaseAssets(carried)
    }
  })
})

test('a context bundle names each file over its Markdown, in a fence that its own backticks cannot close', () => {
  expect(contextBundle([{ name: '周报.md', text: '# 周报\n\n本周完成。\n' }])).toBe(
    '# Context Bundle\n\n## File: 周报.md\n```markdown\n# 周报\n\n本周完成。\n```\n')
  // A BOM, Windows line endings and trailing space go, so the bundle reads the same from any disk.
  expect(contextBundle([{ name: 'a.md', text: '\ufeffone\r\ntwo  \r\n\r\n' }, { name: 'sub/b.md', text: 'B' }])).toBe(
    '# Context Bundle\n\n## File: a.md\n```markdown\none\ntwo\n```\n\n## File: sub/b.md\n```markdown\nB\n```\n')
  expect(contextBundle([{ name: 'code.md', text: '```js\nlet a\n```\n\n`````\nfive\n`````' }])).toBe(
    '# Context Bundle\n\n## File: code.md\n``````markdown\n```js\nlet a\n```\n\n`````\nfive\n`````\n``````\n')
  expect(contextBundle([])).toBe('# Context Bundle\n\n')
})

test('a closed or composing tab is not exported and asks for no path', async () => {
  const tab = createTab('text'), asking = { overwrite: async () => true, embed: async () => true }
  tab.composing = true
  expect(await exportDocument(tab, 'pdf', asking)).toBeUndefined()
  tab.composing = false
  tab.dispose()
  for (const format of ['png', 'html', 'txt'] as const) expect(await exportDocument(tab, format, asking)).toBeUndefined()
})

test('an empty line of the page is one in every format', () => {
  const nodes = (gap: number) => snapshotNodes('甲' + '\n'.repeat(gap) + '乙'), tall = (gap: number) => column(layout(nodes(gap), A4, none()).slabs, A4).height
  expect([2, 3, 4, 6].map(gap => renderText(nodes(gap)))).toEqual(['甲\n乙', '甲\n\n乙', '甲\n\n乙', '甲\n\n\n乙'])
  expect(renderHtml(nodes(4), 't')).toContain('<p>甲</p><p><br></p><p>乙</p>')
  const line = tall(4) - tall(2); expect([line > 20, tall(3) - tall(2), tall(6) - tall(4)]).toEqual([true, line, line])
})

test('#99 buildPdfAsync produces RGB/Gray PDFs equivalent to buildPdf, yields to timers, and supports cancellation', async () => {
  const pictures = [png(4, 7, 6, { filtered: true }), png(2, 2, 2), png(3, 1, 0), png(5, 6, 4, { filtered: true })]
  const meta = { title: 'TypeDown 异步导出', width: A4.width, height: A4.height, date: new Date(Date.UTC(2026, 11, 20, 8, 5, 9)) }
  const syncBytes = buildPdf(pictures, meta)
  const progress: [number, number][] = []
  const asyncBytes = await buildPdfAsync(pictures, meta, undefined, { onProgress: (done, total) => progress.push([done, total]) })
  const text = latin(asyncBytes)
  expect(text.startsWith('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')).toBe(true)
  expect(text.endsWith('%%EOF\n')).toBe(true)
  for (const bad of ['/DeviceN', '/SMask', '/Mask', '/Indexed']) expect(text).not.toContain(bad)
  expect(progress).toEqual([[1, 4], [2, 4], [3, 4], [4, 4]])
  // Decoded RGB pixels of page 1 match sync buildPdf byte for byte.
  const extractImg = (bytes: Uint8Array, size: string) => {
    const s = latin(bytes), head = s.indexOf(`/Width ${size} `), at = s.indexOf('stream\n', head) + 7
    const length = Number(/\/Length (\d+) >>\nstream\n/.exec(s.slice(head))?.[1])
    return inflateSync(bytes.subarray(at, at + length))
  }
  expect(unfilter(extractImg(asyncBytes, '4 /Height 7'), 4, 7, 3))
    .toEqual(unfilter(extractImg(syncBytes, '4 /Height 7'), 4, 7, 3))
  expect(unfilter(extractImg(asyncBytes, '5 /Height 6'), 5, 6, 1))
    .toEqual(unfilter(extractImg(syncBytes, '5 /Height 6'), 5, 6, 1))
  // Event loop stays responsive while packing multi-page RGBA images: timer callbacks fire during the build.
  const large = Array.from({ length: 6 }, () => png(96, 128, 6))
  let ticks = 0, running = true
  const pump = () => { if (!running) return; ticks++; setTimeout(pump, 0) }
  setTimeout(pump, 0)
  try {
    const packed = await buildPdfAsync(large, { title: 'Yield', width: A4.width, height: A4.height })
    expect(latin(packed).includes('/Count 6 >>')).toBe(true)
  } finally { running = false }
  expect(ticks).toBeGreaterThanOrEqual(3)
  // Cancellation midway rejects cleanly with Cancelled.
  let count = 0, caught: unknown
  try {
    await buildPdfAsync(large, { title: 'Cancel', width: A4.width, height: A4.height }, undefined, {
      alive: () => ++count <= 2,
    })
  } catch (e) { caught = e }
  expect(caught instanceof Cancelled).toBe(true)
})

test('#100 export settings support Letter size, header/footer toggle, 3x long-image cap, and editor font following in diagrams', async () => {
  await loadPele()
  // Letter page size dimensions (612 x 792 pt) and HTML @page rule.
  const printLetter = printOf('editorial', 'pdf', { title: 'Doc', words: 40, pageSize: 'letter' })
  expect([printLetter.sheet.width, printLetter.sheet.height]).toEqual([LETTER.width, LETTER.height])
  const htmlLetter = renderHtml(snapshotNodes('# Heading\n\nBody'), 'Doc', new Map(), 'editorial', 'letter', false)
  expect(htmlLetter).toContain('@page { size: letter;')
  // 3x long image caps logical height so pixel height stays <= 16384.
  const many = snapshotNodes(Array.from({ length: 900 }, (_, i) => `段落 ${i}`).join('\n\n'))
  const sheet3x = { ...LONG, height: Math.floor(16384 / 3) }
  const cut3x = column(layout(many, sheet3x, none()).slabs, sheet3x)
  expect([cut3x.truncated, cut3x.height * 3 <= 16384]).toEqual([true, true])
  // Diagrams dynamically follow configured editor body/mono fonts and scale SVG raster width/height at high DPI.
  try {
    configure({ bodyFont: 'Lora, serif', monoFont: '"Fira Code", monospace' }, false)
    const low = renderMermaidSvg('flowchart LR\n  A[Alpha] --> B[Beta]', 'light', 'dpi1-', 1)
    const hi = renderMermaidSvg('flowchart LR\n  A[Alpha] --> B[Beta]', 'light', 'dpi3-', 3)
    expect([low.ok, hi.ok]).toEqual([true, true])
    if (low.ok && hi.ok) {
      expect(low.svg).toContain('font-family="Lora,')
      expect(low.svg).not.toContain('&quo')
      const w1 = Number(/<svg[^>]*\bwidth="([\d.]+)"/.exec(low.svg)?.[1])
      const w3 = Number(/<svg[^>]*\bwidth="([\d.]+)"/.exec(hi.svg)?.[1])
      expect(w3).toBeGreaterThan(w1 * 2.5)
      expect(w3).toBeLessThanOrEqual(4096)
    }
  } finally {
    configure({ bodyFont: '', monoFont: '' }, false)
  }
})

test('#105 CJK letter tracking keeps kinsoku punctuation off line edges and magazine TOC links resolve in PDF layers', () => {
  const md = ['[TOC]', '# 第一章 开篇', '中文标点不在行首，也不在行尾（括号）。'.repeat(28),
    ...Array.from({ length: 40 }, (_, i) => `段落 ${i + 1}：推动章节进入下一页。`),
    '# 第二章 延续', '第二章正文内容。'].join('\n\n')
  const nodes = snapshotNodes(md), print = printOf('editorial', 'pdf', { title: '测试' })
  const pass1 = paginate(inInks(print.skin, () => layout(nodes, print.sheet, none(),
    { title: print.title, placeholderPages: true })).slabs, print.sheet)
  const tocPages = new Map<string, number>()
  pass1.pages.forEach((placed, idx) => { for (const { slab } of placed)
    if (slab.anchor && !tocPages.has(slab.anchor)) tocPages.set(slab.anchor, idx + 1) })
  const pass2 = paginate(inInks(print.skin, () => layout(nodes, print.sheet, none(),
    { title: print.title, tocPages })).slabs, print.sheet)
  const layers: Layer[] = [], texts: string[] = []
  pass2.pages.forEach((placed, idx) => {
    const { ctx, of } = recorder(print.sheet.width, print.sheet.height)
    inInks(print.skin, () => paint(ctx, placed, print.sheet, { text: `${idx + 1} · 测试` },
      idx > 0 ? print.title : undefined, layers[idx] = { runs: [], areas: [], spots: new Map() }))
    texts.push(...of('fillText').map(c => String(c[0])))
  })
  // Even with 0.28pt CJK tracking enabled, no fillText run starts with closing punctuation or ends with opening punctuation.
  expect(texts.filter(s => /^[，。、；：！？）」』》】]|[（「『《【]$/.test(s))).toEqual([])
  // TOC links on page 1 target h-0 and h-1, and chapter 2 spot lives on a later page matching tocPages.
  expect(layers[0].areas.map(a => a.to)).toContain('h-0')
  expect(layers[0].areas.map(a => a.to)).toContain('h-1')
  const ch2Page = layers.findIndex(l => l.spots.has('h-1')) + 1
  expect(ch2Page).toBeGreaterThan(1)
  expect(ch2Page).toBe(tocPages.get('h-1'))
})

test('#116/#117 Asking.busy accepts determinate progress ratio and HTML export omits Georgia with relaxed heading leading', async () => {
  const reports: [string, boolean, number | undefined][] = []
  const asking: Asking = {
    overwrite: async () => true,
    busy: (text, cancel, progress) => { reports.push([text, typeof cancel === 'function', progress]) },
    clearBusy: () => {},
  }
  asking.busy?.('Rendering PDF (1 / 4)…', () => {}, (1 / 4) * 0.6)
  asking.busy?.('Building PDF (4 / 4)…', () => {}, 0.6 + (4 / 4) * 0.4)
  expect(reports).toEqual([['Rendering PDF (1 / 4)…', true, 0.15], ['Building PDF (4 / 4)…', true, 1]])
  const page = renderHtml(snapshotNodes('# 1. 浏览网页\n\n第一段文字。'), 'T', new Map(), 'editorial')
  expect(/georgia/i.test(page)).toBe(false)
  expect(page).toContain('line-height:1.28')
})

test('#136/#142/#143/#141 exports render GFM alerts, Icy highlighter, 4 alignments, nested quotes, and inline-with-text images', async () => {
  await inFolder(async root => {
    await writeFile(join(root, 'sticker.png'), png(64, 64, 6))
    await writeFile(join(root, 'hero.png'), png(200, 120, 6))
    const md = [
      '> [!NOTE]\n> 第一条备注，包含 ==自然高亮 *混合*== 文字。',
      '> [!TIP]\n> 提示信息。\n>\n> > 内层普通引用。',
      '> [!IMPORTANT]\n> 重要事项。',
      '> [!WARNING] 先备份\n>\n> 操作前请先备份数据。',
      '> [!CAUTION]\n> 谨慎操作。',
      '左对齐段落。\n{.align-left}',
      '居中对齐段落。\n{.align-center}',
      '右对齐段落。\n{.align-right}',
      '这是一段需要两端对齐的长段落，包含足够多的中文汉字与 English words so that the first line wraps cleanly across the measure of the page and justifies flush to the right edge.\n{.align-justify}',
      '喜欢 Ecoku ![smoji](sticker.png) 贴纸。',
      '![hero](hero.png)',
      '![b1](sticker.png) ![b2](hero.png)',
    ].join('\n\n')
    const nodes = snapshotNodes(md, join(root, 'doc.md'))
    const carried = await prepareAssets(nodes, true)
    try {
      // 1. HTML export checks (Editorial & Minimal Print).
      const htmlEd = renderHtml(nodes, 'Rich', carried.images, 'editorial')
      for (const kind of alertKinds) {
        expect(htmlEd).toContain(`class="alert alert-${kind}"`)
        expect(htmlEd).toContain(alertTone(kind, 'kami').title)
      }
      expect(htmlEd).toContain('<span>先备份</span>')
      expect(htmlEd).toContain('<blockquote><p>内层普通引用。</p></blockquote>')
      // Natural Icy slanted dual-layer watercolor highlighter CSS.
      expect(htmlEd).toContain('linear-gradient(104deg,')
      expect(htmlEd).toContain(highlightPalettes.kami.wash)
      // All 4 block alignments emitted cleanly.
      expect(htmlEd).toContain('<p style="text-align:left">左对齐段落。</p>')
      expect(htmlEd).toContain('<p style="text-align:center">居中对齐段落。</p>')
      expect(htmlEd).toContain('<p style="text-align:right">右对齐段落。</p>')
      expect(htmlEd).toContain('<p style="text-align:justify;text-justify:inter-ideograph">')
      // Inline-with-text image gets .inline-img, while standalone and badge-only row images do NOT.
      expect(htmlEd).toContain('<img class="inline-img" alt="smoji"')
      expect(htmlEd).toContain('<p><img alt="hero"')
      expect(htmlEd).toContain('<img alt="b1"')
      expect(htmlEd).toContain('<img alt="b2"')
      expect(htmlEd).not.toContain('class="inline-img" alt="hero"')
      expect(htmlEd).not.toContain('class="inline-img" alt="b1"')
      // Pure Icy borderless rounded tinted cards in non-mono templates (zero left bar / border).
      expect(htmlEd).toContain('.alert{margin:1.25em 0;padding:.85em 1.15em;border-radius:8px;border:none;')
      expect(htmlEd).not.toContain('border-left:2.5px')
      // Minimal Print uses ink-saving uniform rounded hairline border (no thick left bar) + underline highlight.
      const htmlMin = renderHtml(nodes, 'Rich', carried.images, 'minimal')
      expect(htmlMin).toContain('border:0.75pt solid')
      expect(htmlMin).not.toContain('border-left:2.5px')
      expect(htmlMin).toContain(`border-bottom:0.8pt solid ${highlightPalettes.mono.monoRule}`)
      expect(htmlMin).not.toContain('linear-gradient(104deg,')

      // 2. Plain text export preserves custom alert titles & default alert labels.
      const txt = renderText(nodes)
      expect(txt).toContain('[先备份]')
      expect(txt).toContain('操作前请先备份数据。')

      // 3. Canvas2D PDF layout & painting: alerts, multi-page alert continuation, highlighter polygons,
      //    4 alignments (including justify), and inline-with-text image drawn at ~1.45em height.
      const edPrint = printOf('editorial', 'pdf', { title: 'Rich' })
      const laid = inInks(edPrint.skin, () => layout(nodes, edPrint.sheet, carried))
      const paged = paginate(laid.slabs, edPrint.sheet)
      const rec = recorder(edPrint.sheet.width, edPrint.sheet.height)
      inInks(edPrint.skin, () => paint(rec.ctx, paged.pages[0], edPrint.sheet))
      const fills = rec.of('fillStyle').map(c => String(c[0]))
      const drawnImgs = rec.of('drawImage') as [string, number, number, number, number][]
      for (const kind of alertKinds) expect(fills).toContain(alertTone(kind, 'kami').bg)
      expect(fills).toContain(highlightPalettes.kami.base)
      expect(fills).toContain(highlightPalettes.kami.wash)
      // Inline sticker image drawn at ~1.45 * S height (~14.8pt), standalone hero drawn much taller.
      const stickerDraw = drawnImgs.find(([p, , , , h]) => p.endsWith('sticker.png') && h < edPrint.sheet.size * 2)
      const heroDraw = drawnImgs.find(([p, , , , h]) => p.endsWith('hero.png') && h > edPrint.sheet.size * 4)
      expect(stickerDraw).toBeDefined()
      expect(Math.abs(stickerDraw![4] - edPrint.sheet.size * 1.45)).toBeLessThan(0.5)
      expect(heroDraw).toBeDefined()

      // Verify alignment geometry on Canvas2D (left < center < right, and justified wrapped line spans full width).
      const alignDoc = [
        'Short\n{.align-left}',
        'Short\n{.align-center}',
        'Short\n{.align-right}',
        'The quick brown fox jumps over the lazy dog again and again across the entire measure of the printed editorial page so that line one wraps and justifies cleanly.\n{.align-justify}',
        '春江潮水连海平海上明月共潮生滟滟随波千万里何处春江无月明江流宛转绕芳甸月照花林皆似霰空里流霜不觉飞汀上白沙看不见。'.repeat(3) + '\n{.align-justify}',
      ].join('\n\n')
      const alignPrint = printOf('editorial', 'pdf', { title: 'Align' })
      const aLaid = inInks(alignPrint.skin, () => layout(snapshotNodes(alignDoc), alignPrint.sheet, none()))
      const aRec = recorder(alignPrint.sheet.width, alignPrint.sheet.height)
      inInks(alignPrint.skin, () => paint(aRec.ctx, paginate(aLaid.slabs, alignPrint.sheet).pages[0], alignPrint.sheet))
      const shorts = aRec.of('fillText').filter(c => String(c[0]) === 'Short').map(c => Number(c[1]))
      expect(shorts.length).toBe(3)
      expect(shorts[0]).toBeLessThan(shorts[1])
      expect(shorts[1]).toBeLessThan(shorts[2])
      // Justified English & CJK wrapped lines push their last glyph near the right margin (width - right).
      const rightEdge = alignPrint.sheet.width - alignPrint.sheet.right
      const foxRuns = aRec.of('fillText').filter(c => Math.abs(Number(c[2]) - Number(aRec.of('fillText').find(r => String(r[0]).includes('quick'))?.[2])) < 1)
      expect(Number(foxRuns.at(-1)![1])).toBeGreaterThan(rightEdge - 80)
      const cjkLineY = Number(aRec.of('fillText').find(r => String(r[0]) === '春')?.[2])
      const cjkRuns = aRec.of('fillText').filter(c => Math.abs(Number(c[2]) - cjkLineY) < 1)
      expect(Number(cjkRuns.at(-1)![1])).toBeGreaterThan(rightEdge - alignPrint.sheet.size * 2)

      // Multi-page alert continuation: a tall alert spanning 2 PDF pages keeps open bottom on page 1 and open top on page 2.
      const tallAlert = '> [!WARNING] 长警告\n>\n' + Array.from({ length: 42 }, (_, i) =>
        `> 第 ${i + 1} 段：这段很长的警告内容用来测试跨页渲染时的边框延续与标题不孤立规则。`).join('\n>\n')
      const tLaid = inInks(edPrint.skin, () => layout(snapshotNodes(tallAlert), edPrint.sheet, none()))
      const tPages = paginate(tLaid.slabs, edPrint.sheet).pages
      expect(tPages.length).toBeGreaterThanOrEqual(2)
      const r1 = recorder(edPrint.sheet.width, edPrint.sheet.height)
      const r2 = recorder(edPrint.sheet.width, edPrint.sheet.height)
      inInks(edPrint.skin, () => paint(r1.ctx, tPages[0], edPrint.sheet))
      inInks(edPrint.skin, () => paint(r2.ctx, tPages[1], edPrint.sheet))
      expect(r1.of('roundRect').some(c => JSON.stringify(c[4]) === '[6,6,0,0]')).toBe(true)
      expect(r2.of('roundRect').some(c => JSON.stringify(c[4]) === '[0,0,6,6]')).toBe(true)
      // Alert title slab has keep: true so it never orphans at page bottom.
      expect(tLaid.slabs[0].keep).toBe(true)
    } finally {
      await releaseAssets(carried)
    }
  })
})

function sampleJpeg(width: number, height: number, { colors = 3, sof = 0xc0, exifOrientation, endian = 'II', payloadBytes = 512 }: {
  colors?: number; sof?: number; exifOrientation?: number; endian?: 'II' | 'MM'; payloadBytes?: number
} = {}): Uint8Array {
  const chunks: number[] = [0xff, 0xd8]
  if (exifOrientation != null) {
    const le = endian === 'II'
    const u16e = (v: number) => le ? [v & 0xff, v >> 8 & 0xff] : [v >> 8 & 0xff, v & 0xff]
    const u32e = (v: number) => le
      ? [v & 0xff, v >> 8 & 0xff, v >> 16 & 0xff, v >> 24 & 0xff]
      : [v >> 24 & 0xff, v >> 16 & 0xff, v >> 8 & 0xff, v & 0xff]
    const tiff = [
      endian.charCodeAt(0), endian.charCodeAt(1), ...u16e(0x002a), ...u32e(8),
      ...u16e(1), ...u16e(0x0112), ...u16e(3), ...u32e(1), ...u16e(exifOrientation), 0, 0, ...u32e(0),
    ]
    const app1Body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
    const len = app1Body.length + 2
    chunks.push(0xff, 0xe1, len >> 8 & 0xff, len & 0xff, ...app1Body)
  }
  const comps = Array.from({ length: colors }, (_, i) => [i + 1, 0x11, 0]).flat()
  const sofLen = 8 + comps.length
  chunks.push(0xff, sof, sofLen >> 8 & 0xff, sofLen & 0xff, 8, height >> 8 & 0xff, height & 0xff,
    width >> 8 & 0xff, width & 0xff, colors, ...comps)
  const sosComps = Array.from({ length: colors }, (_, i) => [i + 1, 0]).flat()
  const sosLen = 6 + sosComps.length
  chunks.push(0xff, 0xda, sosLen >> 8 & 0xff, sosLen & 0xff, colors, ...sosComps, 0, 63, 0)
  for (let i = 0; i < payloadBytes; i++) chunks.push((i * 73 + 19) & 0x7f)
  chunks.push(0xff, 0xd9)
  return Uint8Array.from(chunks)
}

function opaqueRgbaPng(width: number, height: number, alphaAt?: (x: number, y: number) => number): Uint8Array {
  const row = 1 + width * 4
  const raw = new Uint8Array(row * height)
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0 // Filter 0 (None) so raw pixel alpha values are exact.
    for (let x = 0; x < width; x++) {
      const o = y * row + 1 + x * 4
      raw[o] = (x * 13 + y * 7) & 0xff
      raw[o + 1] = (x * 29 + y * 3) & 0xff
      raw[o + 2] = (x * 5 + y * 19) & 0xff
      raw[o + 3] = alphaAt ? alphaAt(x, y) : 255
    }
  }
  let a = 1, b = 0; for (const v of raw) { a = (a + v) % 65521; b = (b + a) % 65521 }
  const zlib = [0x78, 0x01, 1, raw.length & 0xff, raw.length >> 8, ~raw.length & 0xff, ~raw.length >> 8 & 0xff,
    ...raw, b >> 8, b & 0xff, a >> 8, a & 0xff]
  const u32b = (n: number) => [n >>> 24, n >> 16 & 0xff, n >> 8 & 0xff, n & 0xff]
  const chunk = (type: string, data: number[]) => {
    const body = Uint8Array.from([...type].map(c => c.charCodeAt(0)).concat(data))
    return [...u32b(data.length), ...body, ...u32b(crc(body))]
  }
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...u32b(width), ...u32b(height), 8, 6, 0, 0, 0]),
    ...chunk('IDAT', zlib),
    ...chunk('IEND', []),
  ])
}

test('#168 embeds JPEG photos directly as /DCTDecode XObjects (deduplicated across pages), skips rotated/CMYK JPEGs and transparent PNGs, and keeps image-heavy PDFs compact', async () => {
  // 1. JPEG header & EXIF orientation validation.
  const rgbJpg = sampleJpeg(1200, 800, { colors: 3, exifOrientation: 1, payloadBytes: 40_000 })
  const progGrayJpg = sampleJpeg(640, 480, { colors: 1, sof: 0xc2, payloadBytes: 12_000 })
  expect(pdfJpegInfo(rgbJpg)).toEqual({ width: 1200, height: 800, colors: 3 })
  expect(pdfJpegInfo(progGrayJpg)).toEqual({ width: 640, height: 480, colors: 1 })
  expect(pdfJpegInfo(sampleJpeg(800, 600, { exifOrientation: 6, endian: 'II' }))).toBeUndefined()
  expect(pdfJpegInfo(sampleJpeg(800, 600, { exifOrientation: 3, endian: 'MM' }))).toBeUndefined()
  expect(pdfJpegInfo(sampleJpeg(800, 600, { colors: 4 }))).toBeUndefined()
  expect(pdfJpegInfo(sampleJpeg(800, 600, { sof: 0xc3 }))).toBeUndefined()

  // 2. Opaque vs semi-transparent PNG XObject detection & compactPngAsync lossless RGB compaction.
  const opaqueShot = opaqueRgbaPng(48, 32)
  const semiTransparent = opaqueRgbaPng(16, 16, (x, y) => x === 8 && y === 8 ? 128 : 255)
  expect(preparePdfImage('image/png', opaqueShot)).toMatchObject({ kind: 'png', width: 48, height: 32, colors: 3 })
  expect(await preparePdfImageAsync('image/png', semiTransparent)).toBeUndefined()

  const compacted = await compactPngAsync(opaqueShot)
  expect(compacted.length).toBeLessThan(opaqueShot.length)
  const parsedCompact = readPng(compacted), parsedOrig = readPng(opaqueShot)
  expect([parsedCompact.width, parsedCompact.height, parsedCompact.colors]).toEqual([48, 32, 3])
  expect(unfilter(inflateSync(parsedCompact.data), 48, 32, 3))
    .toEqual(unfilter(inflateSync(parsedOrig.data), 48, 32, 4).filter((_, i) => i % 4 < 3))

  // 3. End-to-end PDF layout + assembly with multiple JPEG photos and opaque PNG screenshots stays compact (< 512 KiB).
  await inFolder(async root => {
    const photoA = sampleJpeg(1600, 1000, { payloadBytes: 90_000 })
    const photoB = sampleJpeg(1400, 900, { payloadBytes: 85_000 })
    const rotated = sampleJpeg(600, 400, { exifOrientation: 6, payloadBytes: 8_000 })
    await writeFile(join(root, 'a.jpg'), photoA)
    await writeFile(join(root, 'b.jpg'), photoB)
    await writeFile(join(root, 'rot.jpg'), rotated)
    await writeFile(join(root, 'shot.png'), opaqueShot)
    await writeFile(join(root, 'alpha.png'), semiTransparent)

    const md = [
      '# 图文报告 Image-Heavy Report',
      '![A1](a.jpg)',
      '![B1](b.jpg)',
      '![A2](a.jpg)', // Repeated JPEG is deduplicated into a single XObject.
      '![Shot](shot.png)',
      '![Rotated](rot.jpg)',
      '![Alpha](alpha.png)',
    ].join('\n\n')
    const nodes = snapshotNodes(md, join(root, 'post.md'))
    const carried = await prepareAssets(nodes, true)
    try {
      const pdfMap = new Map<string, NonNullable<Awaited<ReturnType<typeof preparePdfImageAsync>>>>()
      for (const [src, pic] of carried.images) {
        const prepared = await preparePdfImageAsync(pic.mime, pic.bytes)
        if (prepared) pdfMap.set(src, prepared)
      }
      // Valid JPEGs and opaque PNG are eligible; EXIF-rotated JPEG and semi-transparent PNG fall back to Canvas.
      expect(pdfMap.size).toBe(3)

      const print = printOf('editorial', 'pdf', { title: 'Image-Heavy' })
      const laid = inInks(print.skin, () => layout(nodes, print.sheet, carried))
      const paged = paginate(laid.slabs, print.sheet)
      const layers: Layer[] = []
      const fallbackDraws: string[] = []
      paged.pages.forEach((placed, idx) => {
        const rec = recorder(print.sheet.width, print.sheet.height)
        inInks(print.skin, () => paint(rec.ctx, placed, print.sheet, { text: `${idx + 1}` }, undefined,
          layers[idx] = { runs: [], areas: [], spots: new Map() }, undefined, { map: pdfMap, scale: 3 }))
        fallbackDraws.push(...rec.of('drawImage').map(c => basename(String(c[0]))))
      })
      // Only rot.jpg and alpha.png drew onto the page canvas; a.jpg (x2), b.jpg, and shot.png became PDF XObjects.
      expect(fallbackDraws.sort()).toEqual(['alpha.png', 'rot.jpg'])
      expect(layers.reduce((n, l) => n + (l.images?.length ?? 0), 0)).toBe(4)

      const blankPages = paged.pages.map(() => png(16, 24, 6))
      const pdfBytes = await buildPdfAsync(blankPages,
        { title: 'Image-Heavy', width: print.sheet.width, height: print.sheet.height }, layers)
      const pdfText = latin(pdfBytes)
      // Verify /DCTDecode XObjects exist and repeated a.jpg was stored only once (2 /DCTDecode objects total: a.jpg + b.jpg).
      expect(pdfText.match(/\/Filter \/DCTDecode\b/g)?.length).toBe(2)
      expect(pdfBytes.length).toBeLessThan(250_000)
      // Cross-reference table remains strictly valid, and inflated page content streams place I0 twice, I1 once, and I2 once.
      const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdfText)?.[1])
      const offsets = [...pdfText.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]))
      offsets.forEach((offset, i) => expect(pdfText.startsWith(`${i + 1} 0 obj\n`, offset)).toBe(true))
      const pageContents = paged.pages.map((_, i) => {
        const objStart = offsets[4 + 3 * i] // 1-based id = 5 + 3 * i -> index 4 + 3 * i
        const streamStart = pdfText.indexOf('stream\n', objStart) + 7
        const len = Number(/\/Length (\d+) >>/.exec(pdfText.slice(objStart, streamStart))![1])
        return latin(inflateSync(pdfBytes.subarray(streamStart, streamStart + len)))
      }).join('\n')
      expect(pageContents.match(/\/I0 Do\b/g)?.length).toBe(2)
      expect(pageContents.match(/\/I1 Do\b/g)?.length).toBe(1)
      expect(pageContents.match(/\/I2 Do\b/g)?.length).toBe(1)
    } finally {
      await releaseAssets(carried)
    }
  })
})

test('#183 exports handle .jfif/.dib/.svgz/.apng/.ico/.avif/.heic/.heif, direct PDF XObjects, inflated svgz HTML data URI, and graceful missing-codec degradation', async () => {
  await inFolder(async root => {
    const jfif = makeJpeg(320, 200)
    const apng = solidApng(48, 32, 2)
    const svgRaw = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60"><script>badSvgz()</script><rect width="120" height="60" fill="#1b365d"/></svg>'
    const svgz = new Uint8Array(gzipSync(new TextEncoder().encode(svgRaw)))
    const svgzBomb = new Uint8Array(gzipSync(new Uint8Array(17 << 20)))
    const ico = solidIco([
      { kind: 'dib', w: 16, h: 16 },
      { kind: 'png', png: new Uint8Array(solidPng(300, 300)), dirW: 0, dirH: 0 },
    ])
    const avif = makeIsoImage('avif', ['avif', 'mif1'], { width: 800, height: 450 })
    const heic = makeIsoImage('heic', ['mif1', 'heic'], { width: 1600, height: 900, irot: 1 })
    const heif = makeIsoImage('mif1', ['mif1', 'miaf'], { width: 640, height: 480 })

    // Direct intrinsic size parsing without pixel decode.
    expect(pictureSize(jfif)).toEqual({ mime: 'image/jpeg', width: 320, height: 200 })
    expect(pictureSize(apng)).toEqual({ mime: 'image/apng', width: 48, height: 32 })
    expect(pictureSize(svgz)).toEqual({ mime: 'image/svg+xml', width: 120, height: 60 })
    expect(pictureSize(svgzBomb)).toBeUndefined()
    expect(pictureSize(ico)).toEqual({ mime: 'image/x-icon', width: 300, height: 300 })
    expect(pictureSize(avif)).toEqual({ mime: 'image/avif', width: 800, height: 450 })
    expect(pictureSize(heic)).toEqual({ mime: 'image/heic', width: 900, height: 1600 })
    expect(pictureSize(heif)).toEqual({ mime: 'image/heif', width: 640, height: 480 })

    // Direct PDF XObject fast paths stay active for .jfif JPEG (/DCTDecode) and opaque APNG (/FlateDecode).
    expect(preparePdfImage('image/jpeg', jfif)).toMatchObject({ kind: 'jpeg', width: 320, height: 200, colors: 3 })
    expect(await preparePdfImageAsync('image/apng', apng)).toMatchObject({ kind: 'png', width: 48, height: 32, colors: 3 })

    await writeFile(join(root, 'photo.jfif'), jfif)
    await writeFile(join(root, 'anim.apng'), apng)
    await writeFile(join(root, 'chart.svgz'), svgz)
    await writeFile(join(root, 'bomb.svgz'), svgzBomb)
    await writeFile(join(root, 'site.ico'), ico)
    await writeFile(join(root, 'hero.avif'), avif)
    await writeFile(join(root, 'apple.heic'), heic)
    await writeFile(join(root, 'still.heif'), heif)

    const md = [
      '![J](photo.jfif)',
      '![A](anim.apng)',
      '![Z](chart.svgz)',
      '![B](bomb.svgz)',
      '![I](site.ico)',
      '![V](hero.avif)',
      '![H](apple.heic)',
      '![F](still.heif)',
    ].join('\n\n')
    const nodes = snapshotNodes(md, join(root, 'doc.md'))
    expect(localPictures(nodes).size).toBe(8)

    // 1. Standalone HTML export (`files = false`) embeds exact `data:<mime>;base64,...` (inflated SVG for .svgz without mutating disk) and skips svgz bomb.
    const htmlAssets = await prepareAssets(nodes, true, false)
    try {
      expect(htmlAssets.skipped).toBe(1) // bomb.svgz
      expect(htmlAssets.images.size).toBe(7)
      const page = renderHtml(nodes, 'T', htmlAssets.images)
      expect(page).toContain(`src="data:image/jpeg;base64,${Buffer.from(jfif).toString('base64')}"`)
      expect(page).toContain(`src="data:image/apng;base64,${Buffer.from(apng).toString('base64')}"`)
      expect(page).toContain(`src="data:image/svg+xml;base64,${Buffer.from(svgRaw).toString('base64')}"`)
      expect(page).toContain(`src="data:image/x-icon;base64,${Buffer.from(ico).toString('base64')}"`)
      expect(page).toContain(`src="data:image/avif;base64,${Buffer.from(avif).toString('base64')}"`)
      expect(page).toContain(`src="data:image/heic;base64,${Buffer.from(heic).toString('base64')}"`)
      expect(page).toContain(`src="data:image/heif;base64,${Buffer.from(heif).toString('base64')}"`)
      expect(page).not.toContain('badSvgz()')
      // Original .svgz on disk remains untouched gzip bytes.
      expect(await readFile(join(root, 'chart.svgz'))).toEqual(Buffer.from(svgz))
    } finally {
      await releaseAssets(htmlAssets)
    }

    // 2. Canvas-backed PDF/PNG export (`files = true`) degrades gracefully when OS lacks HEIC/AVIF/ICO codecs:
    //    increments `assets.skipped` and lays out calm `▧ alt` placeholders instead of throwing or hanging.
    setExportImageProbeForTest((_p, mime) => mime !== 'image/heic' && mime !== 'image/heif' && mime !== 'image/avif')
    let canvasAssets: Assets | undefined
    try {
      canvasAssets = await prepareAssets(nodes, true, true)
      expect(canvasAssets.skipped).toBe(4) // bomb.svgz + avif + heic + heif
      expect([...canvasAssets.images.values()].map(p => p.mime).sort()).toEqual([
        'image/apng', 'image/jpeg', 'image/svg+xml', 'image/x-icon',
      ])
      const print = printOf('editorial', 'pdf', { title: 'Codec Fallback' })
      const laid = inInks(print.skin, () => layout(nodes, print.sheet, canvasAssets!))
      const paged = paginate(laid.slabs, print.sheet)
      const rec = recorder(print.sheet.width, print.sheet.height)
      inInks(print.skin, () => {
        for (const page of paged.pages) paint(rec.ctx, page, print.sheet)
      })
      const drawnTexts = rec.of('fillText').map(c => String(c[0])).join('\n')
      expect(drawnTexts).toContain('▧ B')
      expect(drawnTexts).toContain('▧ V')
      expect(drawnTexts).toContain('▧ H')
      expect(drawnTexts).toContain('▧ F')
    } finally {
      setExportImageProbeForTest(undefined)
      if (canvasAssets) await releaseAssets(canvasAssets)
    }
  })
})

function filteredRgbaPng(width: number, height: number,
  pixelAt: (x: number, y: number) => [number, number, number, number]) {
  const bpp = 4, stride = width * bpp, raw = new Uint8Array(height * (1 + stride))
  const plain = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelAt(x, y), o = y * stride + x * bpp
      plain[o] = r; plain[o + 1] = g; plain[o + 2] = b; plain[o + 3] = a
    }
  }
  const px = (y: number, i: number) => y < 0 || i < 0 ? 0 : plain[y * stride + i]
  for (let y = 0; y < height; y++) {
    const kind = y % 5, rowAt = y * (1 + stride)
    raw[rowAt] = kind
    for (let i = 0; i < stride; i++) {
      const a = px(y, i - bpp), b = px(y - 1, i), c = px(y - 1, i - bpp)
      const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c)
      const guess = [0, a, b, (a + b) >> 1, da <= db && da <= dc ? a : db <= dc ? b : c][kind]
      raw[rowAt + 1 + i] = (plain[y * stride + i] - guess) & 0xff
    }
  }
  const idat = new Uint8Array(deflateSync(raw, { level: 6 }))
  const u32b = (n: number) => [n >>> 24, n >> 16 & 0xff, n >> 8 & 0xff, n & 0xff]
  const chunk = (type: string, data: Uint8Array | number[]) => {
    const body = new Uint8Array(4 + data.length)
    for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i)
    body.set(data, 4)
    const out = new Uint8Array(12 + data.length)
    out.set(u32b(data.length), 0); out.set(body, 4); out.set(u32b(crc(body)), 4 + body.length)
    return out
  }
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = chunk('IHDR', [...u32b(width), ...u32b(height), 8, 6, 0, 0, 0])
  const dataChunk = chunk('IDAT', idat)
  const iend = chunk('IEND', [])
  const bytes = new Uint8Array(sig.length + ihdr.length + dataChunk.length + iend.length)
  bytes.set(sig, 0); bytes.set(ihdr, sig.length)
  bytes.set(dataChunk, sig.length + ihdr.length)
  bytes.set(iend, sig.length + ihdr.length + dataChunk.length)
  return { bytes, plain }
}

test('#178 grayscale RGBA PNGs collapse losslessly in-place to DeviceGray across all 5 filters while non-gray and semi-transparent RGBA stay safe', async () => {
  const width = 48, height = 300 // > STRIP_ROWS (256) so async paths exercise mid-strip yields & cancellation.
  const gray = filteredRgbaPng(width, height, (x, y) => {
    const v = (x * 7 + y * 13) & 0xff
    return [v, v, v, 255]
  })
  const expectedGray = Array.from({ length: width * height }, (_, i) => gray.plain[i * 4])

  // 1. buildPdf and buildPdfAsync collapse neutral-gray RGBA to 1-channel DeviceGray losslessly with identical size.
  const meta = { title: 'Gray', width: A4.width, height: A4.height, date: new Date(Date.UTC(2026, 11, 20, 0, 0, 0)) }
  const syncPdf = buildPdf([gray.bytes], meta)
  const asyncPdf = await buildPdfAsync([gray.bytes], meta)
  for (const pdf of [syncPdf, asyncPdf]) {
    const text = latin(pdf)
    expect(text).toContain(`/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 8 /Columns ${width} >>`)
    expect(text).not.toContain('/ColorSpace /DeviceRGB')
    const head = text.indexOf(`/Width ${width} /Height ${height} `)
    const at = text.indexOf('stream\n', head) + 7
    const length = Number(/\/Length (\d+) >>\nstream\n/.exec(text.slice(head))?.[1])
    const rows = inflateSync(pdf.subarray(at, at + length))
    expect(rows.length).toBe((1 + width) * height)
    expect(unfilter(rows, width, height, 1)).toEqual(expectedGray)
  }
  expect(asyncPdf.length).toBe(syncPdf.length)

  // 2. compactPngAsync emits a valid 1-channel grayscale PNG (color type 0) with pixel-exact reconstruction.
  const compactedGray = await compactPngAsync(gray.bytes)
  const parsedGray = readPng(compactedGray)
  expect([parsedGray.width, parsedGray.height, parsedGray.colors]).toEqual([width, height, 1])
  expect(unfilter(inflateSync(parsedGray.data), width, height, 1)).toEqual(expectedGray)

  // 3. preparePdfImage & preparePdfImageAsync collapse opaque grayscale RGBA XObjects after isAlphaAllOpaque.
  const prepSync = preparePdfImage('image/png', gray.bytes)
  const prepAsync = await preparePdfImageAsync('image/png', gray.bytes)
  for (const prep of [prepSync, prepAsync]) {
    expect(prep).toMatchObject({ kind: 'png', width, height, colors: 1 })
    const rows = inflateSync(prep!.data)
    expect(rows.length).toBe((1 + width) * height)
    expect(unfilter(rows, width, height, 1)).toEqual(expectedGray)
  }
  expect(prepAsync!.data.length).toBe(prepSync!.data.length)

  // 4. Async grayscale collapse respects alive() cancellation mid-collapse (> STRIP_ROWS) in both paths.
  for (const run of [
    (alive: () => boolean) => preparePdfImageAsync('image/png', gray.bytes, alive),
    (alive: () => boolean) => buildPdfAsync([gray.bytes], meta, undefined, { alive }),
  ]) {
    let checks = 0, cancelled: unknown
    try {
      await run(() => ++checks <= 4)
    } catch (e) { cancelled = e }
    expect(cancelled instanceof Cancelled).toBe(true)
    expect(checks).toBe(5)
  }

  // 5. Negative test: even a 1-LSB color tint on the very last pixel keeps /DeviceRGB /Colors 3 everywhere.
  const tinted = filteredRgbaPng(width, height, (x, y) => {
    const v = (x * 7 + y * 13) & 0xff
    const b = x === width - 1 && y === height - 1 ? (v + 1) & 0xff : v
    return [v, v, b, 255]
  })
  const expectedRgb = Array.from({ length: width * height * 3 }, (_, i) => {
    const px = Math.floor(i / 3), ch = i % 3
    return tinted.plain[px * 4 + ch]
  })
  for (const pdf of [buildPdf([tinted.bytes], meta), await buildPdfAsync([tinted.bytes], meta)]) {
    const text = latin(pdf)
    expect(text).toContain(`/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${width} >>`)
    expect(text).not.toContain('/ColorSpace /DeviceGray')
    const head = text.indexOf(`/Width ${width} /Height ${height} `)
    const at = text.indexOf('stream\n', head) + 7
    const length = Number(/\/Length (\d+) >>\nstream\n/.exec(text.slice(head))?.[1])
    const rows = inflateSync(pdf.subarray(at, at + length))
    expect(rows.length).toBe((1 + width * 3) * height)
    expect(unfilter(rows, width, height, 3)).toEqual(expectedRgb)
  }
  const compactedRgb = await compactPngAsync(tinted.bytes)
  const parsedRgb = readPng(compactedRgb)
  expect(parsedRgb.colors).toBe(3)
  expect(unfilter(inflateSync(parsedRgb.data), width, height, 3)).toEqual(expectedRgb)
  for (const prep of [preparePdfImage('image/png', tinted.bytes), await preparePdfImageAsync('image/png', tinted.bytes)]) {
    expect(prep).toMatchObject({ kind: 'png', width, height, colors: 3 })
    expect(unfilter(inflateSync(prep!.data), width, height, 3)).toEqual(expectedRgb)
  }

  // 6. Semi-transparent neutral-gray RGBA still fails isAlphaAllOpaque and never drops transparency.
  const semiGray = filteredRgbaPng(16, 16, (x, y) => {
    const v = (x * 11 + y * 5) & 0xff
    return [v, v, v, x === 7 && y === 7 ? 254 : 255]
  })
  expect(preparePdfImage('image/png', semiGray.bytes)).toBeUndefined()
  expect(await preparePdfImageAsync('image/png', semiGray.bytes)).toBeUndefined()
})
