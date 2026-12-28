import { command, insertText, setNodeAttribute, undo } from 'nsh/base'
import { expect, test } from 'nsh/test'
import { renderText } from '../src/export'
import { MATH_LIMIT, frameMath, layoutMath, renderMathSvg } from '../src/math'
import { createDocument, sizeOf, type MarkdownDocument } from '../src/markdown'

const ink = { ink: '#25282D' }
const formulas = ['A = \\pi r^2', '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}', '\\frac{a+b}{c} + \\tfrac12',
  '\\sqrt[3]{x} + \\sqrt{\\frac{1}{2}}', '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}', '\\prod_{k} a_k \\le \\oint_C f',
  '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', '\\begin{bmatrix}1&0\\\\0&1\\end{bmatrix} \\begin{vmatrix}x\\end{vmatrix}',
  'f(x) = \\begin{cases} x & x \\ge 0 \\\\ -x & x < 0 \\end{cases}', '\\begin{aligned} a &= b + c \\\\ d &= e \\end{aligned}',
  '\\left( \\frac{1}{2} \\right) \\left[ x \\right] \\left\\{ y \\right\\} \\left| z \\right|', '\\Big( \\bigl[ x \\bigr] \\Big)',
  '\\hat{x} + \\vec{v} + \\bar{y} + \\tilde{z} + \\dot{a} + \\ddot{b} + \\overline{AB} + \\underline{c}',
  '\\mathbb{R}^n \\to \\mathcal{L} \\subseteq \\mathfrak{g}', '\\text{面积 } S = \\pi r^2', '\\binom{n}{k} = \\dbinom{n}{n-k}',
  '\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1', '\\alpha\\beta\\gamma \\Gamma\\Delta\\Omega', '\\overset{!}{=} \\underset{x}{\\min}',
  '\\operatorname{rank} A + \\mathrm{d}x', 'x_{i}^{2} + y_i^2 + z^{a^b}', "f'(x) + g''", '\\boxed{E = mc^2}', 'a \\equiv b \\pmod{n}',
  'x \\not\\in A, \\; y \\neq z', '\\forall \\epsilon > 0 \\, \\exists \\delta', '\\nabla \\cdot \\vec{E} = \\frac{\\rho}{\\varepsilon_0}',
  'a \\\\ b', 'x &= 1 \\\\ y &= 2', '\\{ x \\mid x > 0 \\}', '\\mathbf{v} \\times \\boldsymbol{w}', '\\phantom{x} y \\quad z \\qquad w']
const at = (d: MarkdownDocument, type: string) => { let pos = -1
  const visit = (nodes: typeof d.editor.doc.content, start: number) => { let p = start
    for (const n of nodes ?? []) { if (n.type === type && pos < 0) pos = p
      if (n.content) visit(n.content, p + 1); p += sizeOf(n) } }
  visit(d.editor.doc.content, 0); return pos }

test('TeX is set as an SVG of nothing but text, rules and paths in the ink it is given', () => {
  for (const tex of formulas) for (const display of [false, true]) {
    const m = renderMathSvg(tex, display, ink)
    if (!m.ok) throw Error(`${tex}: ${m.error}`)
    expect(m.svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="\d+" viewBox="0 0 \d+ \d+" role="img">/)
    expect(/<foreignObject|<style|\sstyle=|var\(|<script|<image|href/.test(m.svg)).toBe(false)
    expect([m.width > 0, m.height > 0, m.baseline > 0, m.baseline < m.height]).toEqual([true, true, true, true])
    expect([...m.svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)].every(c => c[1] === '#25282D' || c[1] === 'none')).toBe(true)
  }
  // A display formula stands taller than the same one in a line, and a larger size scales it.
  const [inline, display] = [false, true].map(d => renderMathSvg('\\sum_{i=1}^n \\frac{1}{i}', d, ink))
  expect(inline.ok && display.ok && display.height > inline.height).toBe(true)
  const big = renderMathSvg('x^2', false, ink, 32), small = renderMathSvg('x^2', false, ink, 16)
  expect(big.ok && small.ok && big.width > small.width * 1.6).toBe(true)
  // The title carries the source for assistive technology, escaped.
  const titled = renderMathSvg('a < b & c', false, ink)
  expect(titled.ok && titled.svg.includes('<title>a &#60; b &#38; c</title>')).toBe(true)
})

test('a formula that cannot be set says why, and nothing throws', () => {
  for (const tex of ['', '   ', '\\frac{a}', '\\left( x', 'x \\right)', '\\foo', 'x^^2', 'x_1_2', '}', '{x', '\\begin{pmatrix} a',
    '\\begin{nope} a \\end{nope}', '\\sqrt', 'a \\', '\\text{\\frac{}}', '\\begin{matrix} a \\end{pmatrix}']) {
    const m = renderMathSvg(tex, true, ink)
    expect(m.ok).toBe(false)
    expect(m.ok ? '' : m.error.length > 0).toBe(true)
  }
  const long = renderMathSvg('x'.repeat(MATH_LIMIT + 1), false, ink)
  expect(long.ok ? '' : long.error).toContain('8 KiB')
  expect(renderMathSvg('x'.repeat(MATH_LIMIT), false, ink).ok).toBe(true)
  // Whatever is typed, the answer is a picture or a reason.
  const parts = ['\\frac', '{', '}', '^', '_', '&', '\\\\', '\\left(', '\\right)', 'x', '1', '\\sqrt', '[', ']', '\\begin{cases}',
    '\\end{cases}', '\\text{', '%', '\\', ' ', '\\alpha', "'", '\\not', '\\overset', '\\mathbb{', '\\color{red}']
  let seed = 7; const next = () => (seed = seed * 48271 % 2147483647) / 2147483647
  for (let i = 0; i < 800; i++) {
    const tex = Array.from({ length: 1 + Math.floor(next() * 12) }, () => parts[Math.floor(next() * parts.length)]).join('')
    const m = renderMathSvg(tex, next() > 0.5, ink)
    expect(m.ok ? m.width > 0 : m.error.length > 0).toBe(true)
  }
  // Nesting is bounded rather than taking the stack.
  expect(layoutMath('{'.repeat(400) + 'x' + '}'.repeat(400), true).ok).toBe(false)
})

test('$...$ in a line is a formula, while prices, code and escapes stay text', () => {
  const read = (source: string) => {
    const d = createDocument(source), found: string[] = []
    const visit = (nodes: typeof d.editor.doc.content) => { for (const n of nodes ?? []) {
      if (n.type === 'mathInline') found.push(String(n.attrs!.tex)); visit(n.content) } }
    visit(d.editor.doc.content); const snapshot = d.snapshot(); d.dispose(); return { found, snapshot }
  }
  for (const [source, tex] of [['面积 $A = \\pi r^2$ 平方米', ['A = \\pi r^2']], ['Let $ x $ be $y_1$.', [' x ', 'y_1']],
    ['# Title $E=mc^2$', ['E=mc^2']], ['- item $a+b$', ['a+b']], ['> quote $\\alpha$', ['\\alpha']],
    ['| a | b |\n| --- | --- |\n| $x$ | 2 |', ['x']], ['**bold $z$**', ['z']],
    ['It costs $10 and $20 today.', []], ['From $5 to $10', []], ['Pay $3.50, or $4.', []], ['`$a$` code', []],
    ['\\$x\\$ escaped', []], ['$$ display alone', []], ['a $ b', []], ['```js\n$x$\n```', []],
    ['$' + 'x'.repeat(30) + '$', ['x'.repeat(30)]]] as const) {
    const { found, snapshot } = read(source)
    expect(found).toEqual([...tex])
    expect(snapshot).toBe(source)
  }
})

test('$$ blocks are display formulas in a document and its export copy, written back byte for byte until edited', () => {
  for (const eol of ['\n', '\r\n']) {
    const source = ('Intro\n\n$$\n\\int_0^1 x\\,dx = \\frac12\n$$\n\n$$  \nE = mc^2\n  $$\n\nEnd\n').replace(/\n/g, eol)
    for (const readOnly of [false, true]) {
      const d = createDocument(source, '', readOnly)
      expect(d.editor.doc.content!.filter(n => n.type === 'mathBlock').map(n => n.attrs!.tex))
        .toEqual(['\\int_0^1 x\\,dx = \\frac12', 'E = mc^2'])
      expect(d.snapshot()).toBe(source)
      d.dispose()
    }
  }
  const d = createDocument('A\n\n$$\nx^2\n$$\n\nB'), pos = at(d, 'mathBlock')
  expect(d.editor.run(setNodeAttribute(pos, 'tex', '\\sqrt{x}\n'))).toBe(true)
  expect(d.snapshot()).toBe('A\n\n$$\n\\sqrt{x}\n$$\n\nB')
  expect(d.editor.run(undo())).toBe(true)
  expect(d.snapshot()).toBe('A\n\n$$\nx^2\n$$\n\nB')
  d.dispose()
})

test('a single line enclosed by $$ is a display even between lines of prose', () => {
  const tex = '\\frac{\\mathbf{b}^\\top\\mathbf{x}}{\\mathbf{b}^\\top\\mathbf{b}}'
  for (const eol of ['\n', '\r\n']) for (const readOnly of [false, true]) {
    const source = ['Before', '  $$ ' + tex + ' $$  ', '$$x_1 * y_2$$', 'After'].join(eol)
    const d = createDocument(source, '', readOnly)
    expect(d.editor.doc.content!.map(n => n.type)).toEqual(['paragraph', 'mathBlock', 'mathBlock', 'paragraph'])
    expect(d.editor.doc.content!.slice(1, 3).map(n => n.attrs!.tex)).toEqual([tex, 'x_1 * y_2'])
    expect(d.snapshot()).toBe(source)
    d.dispose()
  }
  const d = createDocument('$$a$$')
  expect(d.editor.run(setNodeAttribute(at(d, 'mathBlock'), 'tex', 'b'))).toBe(true)
  expect(d.snapshot()).toBe('$$\nb\n$$')
  expect(d.editor.run(undo())).toBe(true)
  expect(d.snapshot()).toBe('$$a$$')
  d.dispose()
})

test('compact displays leave code, prose, escaped and unmatched delimiters alone', () => {
  for (const source of ['cost $$x$$', '$$x$$ more', '$$a$$ and $$b$$', '$$  $$', '$$$x$$$', '$$x', '\\$$x$$',
    '$$x\\$$', '    $$x$$', '`$$x$$`', '```tex\n$$x$$\n```']) {
    const d = createDocument(source)
    expect(at(d, 'mathBlock')).toBe(-1)
    expect(d.snapshot()).toBe(source)
    d.dispose()
  }
})

test('an inline formula edited in its popover is one change, and a broken one keeps its source', () => {
  const source = 'Area $r^2$ and $\\frac{a$ here', d = createDocument(source), pos = at(d, 'mathInline')
  expect(pos).toBe(6)
  expect(d.editor.run(setNodeAttribute(pos, 'tex', 'A = \\pi r^2'))).toBe(true)
  expect(d.snapshot()).toBe('Area $A = \\pi r^2$ and $\\frac{a$ here')
  expect(d.editor.run(undo())).toBe(true)
  expect(d.snapshot()).toBe(source)
  // TeX is not Markdown: what it holds is written back as it is, never escaped.
  d.editor.run(setNodeAttribute(pos, 'tex', 'a_1 * b_2 = [x]'))
  expect(d.snapshot()).toBe('Area $a_1 * b_2 = [x]$ and $\\frac{a$ here')
  const again = createDocument(d.snapshot())
  expect(again.editor.doc.content![0].content!.filter(n => n.type === 'mathInline').map(n => n.attrs!.tex))
    .toEqual(['a_1 * b_2 = [x]', '\\frac{a'])
  // The broken one is still a formula of the document, drawn as its source until it is fixed.
  expect(renderMathSvg('\\frac{a', false, ink).ok).toBe(false)
  expect(renderText(again.editor.doc.content!)).toBe('Area $a_1 * b_2 = [x]$ and $\\frac{a$ here')
  again.dispose()
  d.dispose()
})

test('#154 pressing Enter after standalone single-line $$...$$ converts to mathBlock with one-step undo', async () => {
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  const d = createDocument('')
  d.editor.run(insertText('  $$ E = mc^2 $$  '))
  d.editor.run(command('splitBlock'))
  await wait(50)
  expect(d.editor.doc.content!.map(n => n.type)).toEqual(['mathBlock', 'paragraph'])
  expect(d.editor.doc.content![0].attrs!.tex).toBe('E = mc^2')
  // Caret remains on the new empty paragraph below the display equation.
  expect(d.editor.selection.head).toBe(2)
  // One-step undo restores the raw single-line $$...$$ text without re-triggering conversion.
  expect(d.editor.run(undo())).toBe(true)
  await wait(50)
  expect(d.editor.doc.content!.map(n => n.type)).toEqual(['paragraph', 'paragraph'])
  expect(d.editor.doc.content![0].content?.[0]?.text).toBe('  $$ E = mc^2 $$  ')
  d.dispose()

  // Invalid / non-standalone lines must never convert on Enter.
  for (const line of ['$$  $$', 'cost $$x$$', '$$a$$ and $$b$$', '$$x\\$$', '    $$x$$']) {
    const g = createDocument('')
    g.editor.run(insertText(line))
    g.editor.run(command('splitBlock'))
    await wait(40)
    expect(at(g, 'mathBlock')).toBe(-1)
    g.dispose()
  }
})

test('#155 superscript symbols and accents reserve vertical headroom in frameMath and renderMathSvg', () => {
  const base = frameMath('\\mathbf{b}', false, 19)
  const transpose = frameMath('\\mathbf{b}^\\top(\\mathbf{x}-c\\mathbf{b})=0', false, 19)
  if (!base.ok || !transpose.ok) throw Error('expected valid frames')
  // `^\top` must lift the frame above plain `\mathbf{b}` instead of using x-height (0.46em) and clipping at y=0.
  expect(transpose.baseline).toBeGreaterThan(base.baseline + 2)
  expect(transpose.height).toBeGreaterThan(base.height + 2)
  for (const tex of ['\\mathbf{b}^\\top(\\mathbf{x}-c\\mathbf{b})=0', '\\hat{y}', '\\vec{a}', '\\overline{x}',
    '\\tilde{x}', '\\sqrt{\\frac{1}{2}}', 'x^{\\mathbb{R}}', 'x^\\dagger']) {
    for (const size of [13, 19, 28]) {
      const f = frameMath(tex, false, size), s = renderMathSvg(tex, false, ink, size)
      if (!f.ok || !s.ok) throw Error(`${tex}: failed`)
      expect([f.width, f.height, f.baseline]).toEqual([s.width, s.height, s.baseline])
      expect(f.baseline - f.box.h).toBeGreaterThanOrEqual(0.15 * size)
    }
  }
})
