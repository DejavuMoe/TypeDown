import { setNodeAttribute, undo } from 'nsh/base'
import { expect, test } from 'nsh/test'
import { DIAGRAM_CACHE, DIAGRAM_CACHE_BYTES, DIAGRAM_SOURCE_LIMIT, DIAGRAMS_PER_DOCUMENT, FORMULA_CACHE, Recent,
  cardLook, concreteSvg, diagramPalettes, drawings, formula, formulas, kindLabel, loadPele, pageHooks,
  renderMermaidSvg, svgUrl } from '../src/diagram'
import { createDocument, sizeOf, type MarkdownDocument } from '../src/markdown'

// One source of each kind of diagram people write most, and the kind pele reports for it.
const kinds: Record<string, string> = {
  flowchart: 'flowchart LR\n  A[开始] --> B{检查}\n  B -->|是| C[完成]',
  sequence: 'sequenceDiagram\n  Alice->>Bob: Hi\n  Bob-->>Alice: Hello',
  class: 'classDiagram\n  class Animal {\n    +name: string\n    +eat()\n  }\n  Animal <|-- Dog',
  state: 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy\n  Busy --> [*]',
  er: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places',
  pie: 'pie title Pets\n  "Dogs" : 386\n  "Cats" : 85',
  gantt: 'gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section A\n  Task one :a1, 2024-01-01, 30d',
  mindmap: 'mindmap\n  root((TypeDown))\n    Editor\n    Export',
  timeline: 'timeline\n  title History\n  2023 : Start\n  2024 : Ship',
  journey: 'journey\n  title Day\n  section Work\n    Write: 5: Me',
  gitGraph: 'gitGraph\n  commit\n  branch dev\n  commit\n  checkout main\n  merge dev',
  quadrantChart: 'quadrantChart\n  title Reach\n  x-axis Low --> High\n  y-axis Low --> High\n  A: [0.3, 0.6]',
  xychart: 'xychart-beta\n  title "Sales"\n  x-axis [jan, feb]\n  y-axis "Revenue" 0 --> 100\n  bar [50, 60]',
}
// What a drawing may never carry: a CSS variable or sheet, script, foreign HTML, or a link or picture to load.
const unsafe = /var\(|<style|style="|<script|<foreignObject|<iframe|<image|<a[\s>]|\son[\w-]*=|href="(?!#)|url\((?!#)/i
const at = (d: MarkdownDocument, type: string) => {
  let pos = 0; for (const n of d.editor.doc.content!) { if (n.type === type) return pos; pos += sizeOf(n) }; return -1
}

test('pele is read when the first diagram asks for it, and that diagram waits for it quietly', async () => {
  const early = renderMermaidSvg(kinds.pie)
  expect(early.ok ? 'drawn' : early.waiting).toBe(true)
  // An empty source needs no pele to say so.
  const empty = renderMermaidSvg('  ')
  expect(empty.ok || !!empty.waiting).toBe(false)
  await loadPele()
  expect(renderMermaidSvg(kinds.pie).ok).toBe(true)
})

test('pele draws each kind as a concrete SVG for the light paper and the dark one', async () => {
  await loadPele()
  for (const [kind, source] of Object.entries(kinds)) {
    const light = renderMermaidSvg(source), dark = renderMermaidSvg(source, true)
    if (!light.ok || !dark.ok) throw Error(`${kind}: ${light.ok ? '' : light.error}${dark.ok ? '' : dark.error}`)
    expect([light.kind, dark.kind]).toEqual([kind, kind])
    for (const drawn of [light, dark]) {
      expect(unsafe.test(drawn.svg)).toBe(false)
      // The root is as large as the drawing in whole points, over the view box it was drawn in.
      const root = /^<svg\b[^>]*>/.exec(drawn.svg)![0]
      expect(root.startsWith(`<svg width="${drawn.width}" height="${drawn.height}" `)).toBe(true)
      expect(root).toMatch(/ viewBox="[-\d.]+ [-\d.]+ [\d.]+ [\d.]+"/)
      expect([drawn.width > 0, drawn.height > 0, drawn.width <= 4096, drawn.height <= 4096]).toEqual([true, true, true, true])
    }
    // Each paper's own ink, and none of the other's.
    expect([light.svg.includes('#25282D'), light.svg.includes('#E3E5E8')]).toEqual([true, false])
    expect([dark.svg.includes('#E3E5E8'), dark.svg.includes('#25282D')]).toEqual([true, false])
  }
  expect(renderMermaidSvg(kinds.pie)).toBe(renderMermaidSvg(kinds.pie))
  expect(kindLabel('notAKind')).toBe('Mermaid')
  expect(svgUrl('<svg a="1"/>')).toBe('data:image/svg+xml;utf8,%3Csvg%20a%3D%221%22%2F%3E')
})

test('a source that cannot be drawn says why, within the limits, and nothing throws', async () => {
  await loadPele()
  const reasons = ['', ' \n ', 'notADiagram\n  A --> B', 'sequenceDiagram\n  Alice->>', 'pie\n  "A" : x',
    'flowchart LR\n  A --> B\n  subgraph S\n  C --> D', 'erDiagram\n  A ||--o{', 'pie\n  "A" : -1'].map(source => {
    const drawn = renderMermaidSvg(source); return drawn.ok ? 'drawn' : drawn.error })
  // One line each, naming the line of the source where the parser stopped.
  expect(reasons.map(reason => reason.replace(/^(?:第 \d+ 行：|Line \d+: )/, '').length > 0)).toEqual(Array(8).fill(true))
  expect(reasons.some(reason => reason.includes('\n'))).toBe(false)
  expect(reasons.slice(3, 7).every(reason => /^(?:第 [2-4] 行：|Line [2-4]: )/.test(reason))).toBe(true)
  const long = renderMermaidSvg('flowchart LR\n' + '  A --> B\n'.repeat(DIAGRAM_SOURCE_LIMIT / 10 + 1))
  expect(long.ok ? '' : long.error).toContain('32 KiB')
  // A chart may not be larger than 4096 points either way.
  const wide = 'flowchart LR\n  ' + Array.from({ length: 160 }, (_, i) => `n${i}[第 ${i} 个节点的名字]`).join(' --> ')
  const huge = renderMermaidSvg(wide)
  expect(huge.ok ? huge.width : huge.error).toContain('4096')
})

test('nothing in a drawing loads, links or runs, and every color is a concrete one', async () => {
  await loadPele()
  const raw = '<svg xmlns="http://www.w3.org/2000/svg" style="--a:#123456;color:var(--pele-fg)" onload="evil()" ' +
    'width="10.5" height="10"><script>evil()</script><style>*{fill:red}</style><foreignObject><p>x</p></foreignObject>' +
    '<a href="https://invalid.test"><rect fill="var(--a)" onclick="evil()" style="fill:url(https://invalid.test/x);rx:4px"/>' +
    '</a><image href="https://invalid.test/i.png"/><use href="#mark"/><rect fill="url(#grad)" stroke="var(--none, #0a0b0c)"/>' +
    '<rect fill="color-mix(in srgb, #000000 50%, #ffffff)"/><rect fill="light-dark(#111111, #222222)"/></svg>'
  for (const dark of [false, true]) {
    const svg = concreteSvg(raw, dark, { width: 11, height: 10 })!
    for (const bad of ['evil', 'invalid.test', '<script', '<style', 'foreignObject', 'var(', '<image', '<a ', 'red'])
      expect(svg.includes(bad)).toBe(false)
    for (const kept of ['<svg width="11" height="10" viewBox="0 0 11 10" ', 'fill="#123456"', 'rx="4"', 'href="#mark"',
      'url(#grad)', 'stroke="#0a0b0c"', 'fill="#808080"', `fill="${dark ? '#222222' : '#111111'}"`,
      `color="${dark ? '#E3E5E8' : '#25282D'}"`]) expect(svg).toContain(kept)
  }
  // A link in the chart's own syntax draws the chart without it.
  const clicked = renderMermaidSvg('flowchart LR\n  A --> B\n  click A "https://invalid.test" "tip"')
  expect(clicked.ok && !clicked.svg.includes('invalid.test')).toBe(true)
  expect(concreteSvg('<p>not a picture</p>', false)).toBeUndefined()
})

test('Mermaid fences are diagrams in a document and its export copy, and an untouched one is written back as it was', () => {
  const fences = ['```mermaid\nflowchart LR\n  A --> B\n```', '~~~ mermaid\nsequenceDiagram\n  A->>B: hi\n~~~',
    '````Mermaid\npie\n  "a" : 1\n````']
  for (const eol of ['\n', '\r\n']) {
    const source = ('\ufeff# 图\n\n' + fences.join('\n\n') + '\n\n```js\nlet a\n```\n').replace(/\n/g, eol)
    for (const readOnly of [false, true]) {
      const d = createDocument(source, '', readOnly), nodes = d.editor.doc.content!
      expect(nodes.filter(n => n.type === 'diagram').map(n => n.attrs!.source)).toEqual(['flowchart LR\n  A --> B',
        'sequenceDiagram\n  A->>B: hi', 'pie\n  "a" : 1'])
      expect(nodes.filter(n => n.type === 'codeBlock').map(n => n.attrs!.language)).toEqual(['js'])
      expect(d.snapshot()).toBe(source)
      d.dispose()
    }
  }
})

test('a diagram edited in its card is one change, written with the fence it was read with', () => {
  const source = 'Intro\n\n~~~mermaid\nflowchart LR\n  A --> B\n~~~\n\nEnd', d = createDocument(source)
  const pos = at(d, 'diagram')
  expect(d.editor.run(setNodeAttribute(pos, 'source', 'flowchart TD\n  A --> C'))).toBe(true)
  expect(d.snapshot()).toBe('Intro\n\n~~~mermaid\nflowchart TD\n  A --> C\n~~~\n\nEnd')
  expect(d.editor.run(undo())).toBe(true)
  expect(d.snapshot()).toBe(source)
  // A fence inside the source makes the one around it longer, so the block still ends where it should.
  d.editor.run(setNodeAttribute(pos, 'source', 'flowchart LR\n~~~~\n  A --> B'))
  expect(d.snapshot()).toBe('Intro\n\n~~~~~mermaid\nflowchart LR\n~~~~\n  A --> B\n~~~~~\n\nEnd')
  expect(createDocument(d.snapshot()).editor.doc.content![1].attrs!.source).toBe('flowchart LR\n~~~~\n  A --> B')
  d.dispose()
  // Inside a list a Mermaid block stays the code it is.
  const nested = createDocument('- item\n\n  ```mermaid\n  flowchart LR\n    A --> B\n  ```')
  expect(nested.snapshot()).toBe('- item\n\n  ```mermaid\n  flowchart LR\n    A --> B\n  ```')
  nested.dispose()
})

test(`a document draws up to ${DIAGRAMS_PER_DOCUMENT} diagrams and keeps the rest as code`, () => {
  const source = Array.from({ length: DIAGRAMS_PER_DOCUMENT + 2 }, (_, i) =>
    '```mermaid\nflowchart LR\n  A' + i + ' --> B\n```').join('\n\n')
  for (const readOnly of [false, true]) {
    const d = createDocument(source, '', readOnly), nodes = d.editor.doc.content!
    expect(nodes.filter(n => n.type === 'diagram').length).toBe(DIAGRAMS_PER_DOCUMENT)
    expect(nodes.filter(n => n.type === 'codeBlock' && n.attrs!.language === 'mermaid').length).toBe(2)
    expect(d.snapshot()).toBe(source)
    d.dispose()
  }
})

test('pele fences, in any case, are diagrams too, and keep the word they were opened with', async () => {
  await loadPele()
  const source = '```pele\nflowchart LR\n  A --> B\n```\n\n~~~PELE\npie\n  "a" : 1\n~~~\n\n' +
    '```Pele\nsequenceDiagram\n  A->>B: hi\n```\n\n```Mermaid\nflowchart TD\n  C --> D\n```\n'
  for (const readOnly of [false, true]) {
    const d = createDocument(source, '', readOnly), nodes = d.editor.doc.content!
    expect(nodes.filter(n => n.type === 'diagram').map(n => n.attrs!.language))
      .toEqual(['pele', 'PELE', 'Pele', 'Mermaid'])
    expect(d.snapshot()).toBe(source)
    d.dispose()
  }
  // An edited one is written back with its own word, not Mermaid's.
  const d = createDocument('Intro\n\n```pele\nflowchart LR\n  A --> B\n```\n'), pos = at(d, 'diagram')
  expect(d.editor.run(setNodeAttribute(pos, 'source', 'flowchart TD\n  A --> C'))).toBe(true)
  expect(d.snapshot()).toBe('Intro\n\n```pele\nflowchart TD\n  A --> C\n```\n')
  d.dispose()
  // Any other word, or one with more after it, is code as before.
  const other = createDocument('```peles\nA\n```\n\n```pele x\nB\n```\n')
  expect(other.editor.doc.content!.map(n => n.type)).toEqual(['codeBlock', 'codeBlock'])
  other.dispose()
})

test('accessible titles, descriptions and line breaks in labels draw as the picture\'s own text', async () => {
  await loadPele()
  const flow = renderMermaidSvg('flowchart LR\n  accTitle: 订单流程\n  accDescr {\n    从下单\n    到发货\n  }\n' +
    '  A["下单<br/>付款"] --> B[发货<br>签收]', false, 'd0')
  const sequence = renderMermaidSvg('sequenceDiagram\n  accTitle: Login\n  accDescr: The login flow\n' +
    '  Alice->>Bob: Hi<br/>there')
  if (!flow.ok || !sequence.ok) throw Error(`${flow.ok ? '' : flow.error}${sequence.ok ? '' : sequence.error}`)
  expect(flow.svg).toContain('<title id="d0-title">订单流程</title>')
  expect(flow.svg).toContain('<desc id="d0-desc">从下单\n到发货</desc>')
  expect(sequence.svg).toContain('>Login</title>')
  // A break in a label is a line of its own, never the words `<br>`.
  for (const drawn of [flow, sequence]) {
    expect(/&lt;br|<br/i.test(drawn.svg)).toBe(false)
    expect((drawn.svg.match(/<tspan\b/g) ?? []).length >= 2).toBe(true)
  }
  for (const text of ['下单', '付款', '发货', '签收']) expect(flow.svg).toContain(text)
  expect(/accTitle|accDescr/.test(flow.svg + sequence.svg)).toBe(false)
})

test('drawings and formulas kept for reuse stay within their count and their bytes', async () => {
  await loadPele()
  drawings.clear(); formulas.clear()
  for (let i = 0; i < DIAGRAM_CACHE + 8; i++) renderMermaidSvg(`flowchart LR\n  A${i} --> B${i}`)
  expect(drawings.size).toBe(DIAGRAM_CACHE)
  expect(drawings.bytes > 0 && drawings.bytes <= DIAGRAM_CACHE_BYTES).toBe(true)
  // The one used last is kept, the oldest one let go.
  const last = renderMermaidSvg(`flowchart LR\n  A${DIAGRAM_CACHE + 7} --> B${DIAGRAM_CACHE + 7}`)
  expect(renderMermaidSvg(`flowchart LR\n  A${DIAGRAM_CACHE + 7} --> B${DIAGRAM_CACHE + 7}`)).toBe(last)
  for (let i = 0; i < FORMULA_CACHE + 30; i++) formula(`x^{${i}}`, false, false, 16)
  expect(formulas.size).toBe(FORMULA_CACHE)
  // A budget holds by bytes too, and something larger than all of it is never kept.
  const small = new Recent<string>(10, 100, text => text.length)
  for (const text of ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)]) small.set(text[0], text)
  expect([small.size, small.bytes, small.get('a'), small.get('c')?.length]).toEqual([2, 80, undefined, 40])
  small.set('huge', 'h'.repeat(500))
  expect([small.get('huge'), small.size]).toEqual([undefined, 2])
})

test('diagram palettes and card borders stay legible across kami, light and dark papers', async () => {
  await loadPele()
  expect(diagramPalettes.kami).toMatchObject({ '--pele-surface': '#FCFBF7', '--pele-border': '#BDB8AA', '--pele-line': '#45433E' })
  expect(diagramPalettes.light).toMatchObject({ '--pele-surface': '#FFFFFF', '--pele-border': '#C4BFB3', '--pele-line': '#4E5560' })
  expect(diagramPalettes.dark).toMatchObject({ '--pele-surface': '#1F2329', '--pele-border': '#464D5B', '--pele-line': '#A6AEBA' })
  for (const paper of ['kami', 'light', 'dark'] as const) {
    const drawn = renderMermaidSvg(kinds.flowchart, paper)
    if (!drawn.ok) throw Error(`${paper}: ${drawn.error}`)
    expect(drawn.svg.toUpperCase()).toContain(diagramPalettes[paper]['--pele-border'].toUpperCase())
    expect(drawn.svg.toUpperCase()).toContain(diagramPalettes[paper]['--pele-line'].toUpperCase())
  }
  const prevReading = pageHooks.reading
  try {
    pageHooks.reading = () => false
    expect(cardLook(true, false)).toBe('border-foreground/15 bg-card/70')
    expect(cardLook(false, true)).toBe('border-foreground/15 bg-card/45')
    expect(cardLook(false, false)).toBe('border-transparent hover:bg-muted/25')
    pageHooks.reading = () => true
    expect(cardLook(false, true)).toBe('border-transparent')
    expect(cardLook(true, true)).toBe('border-foreground/15 bg-card/70')
  } finally {
    pageHooks.reading = prevReading
  }
})
