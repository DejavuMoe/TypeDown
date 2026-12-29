import { Path2D, platform, type CanvasRenderingContext2D as Context } from 'nsh'
import { activeLocale, t } from './commands'
import { cjkSansFor } from './fonts'
import { measureRaw } from './measure'
// TeX set in TypeScript: a formula is parsed into atoms, laid out in boxes as TeX lays them out (styles, classes and
// their spacing, scripts, fractions, radicals, delimiters, arrays), and drawn either as an SVG with nothing but
// shapes, text and concrete colors, or on a canvas for the exported pages. Nothing here throws to its caller.
type Face = 'it' | 'rm' | 'bf' | 'bi' | 'sf' | 'tt' | 'sym' | 'cjk'
type Cls = 'ord' | 'op' | 'bin' | 'rel' | 'open' | 'close' | 'punct' | 'inner'
type Glyph = { k: 'g'; x: number; y: number; s: string; face: Face; z: number }
type Shape = { k: 'p'; x: number; y: number; d: string; sw: number; fill?: boolean }
type Rule = { k: 'r'; x: number; y: number; w: number; h: number }
type Item = Glyph | Shape | Rule
export type MathBox = { w: number; h: number; d: number; items: Item[] }
export type MathPalette = { ink: string; muted?: string }
export type MathResult = { ok: true; svg: string; width: number; height: number; baseline: number; box: MathBox }
  | { ok: false; error: string }
type Atom = { c: Cls } & (
  | { t: 'sym'; s: string; face: Face; big?: 'sum' | 'int'; limits?: boolean }
  | { t: 'list'; body: Atom[] }
  | { t: 'frac'; num: Atom[]; den: Atom[]; bar: boolean; lv?: 0 | 1; open?: string; close?: string }
  | { t: 'sqrt'; body: Atom[]; index?: Atom[] }
  | { t: 'delim'; open: string; close: string; body: Atom[]; size?: number }
  | { t: 'accent'; a: string; body: Atom[]; under?: boolean }
  | { t: 'text'; s: string; face: Face }
  | { t: 'space'; w: number }
  | { t: 'style'; lv: 0 | 1 }
  | { t: 'box'; body: Atom[]; mode: 'boxed' | 'phantom' | 'hphantom' | 'vphantom' }
  | { t: 'stack'; base: Atom[]; over?: Atom[]; under?: Atom[] }
  | { t: 'array'; rows: Atom[][][]; cols: string; open: string; close: string; lv: 0 | 1 | 2; gap: number }
  | { t: 'scripts'; base: Atom | null; sup?: Atom[]; sub?: Atom[] })
type St = { lv: 0 | 1 | 2 | 3; cr: boolean }
type Tok = { k: 'cmd' | 'ch' | '{' | '}' | '^' | '_' | '&' | 'nl' | 'sp'; v: string }
export const MATH_LIMIT = 8192
class Problem extends Error {}
const fail = (zh: string, en: string): never => { throw new Problem(t(zh, en)) }
const os = platform.os, quote = (name: string) => name.includes(' ') ? `'${name}'` : name
// A face names the fonts of its own system first and then those of the others, before a generic family: a
// glyph one of them lacks is found in a font that is there, wherever the formula is drawn.
const own: Record<Face, string[]> = os === 'windows' ? { it: ['Cambria'], rm: ['Cambria'], bf: ['Cambria'],
  bi: ['Cambria'], sym: ['Cambria Math', 'Segoe UI Symbol'], sf: ['Segoe UI'], tt: ['Consolas'],
  cjk: ['Microsoft YaHei UI'] } : os === 'macos' ? { it: ['Times New Roman', 'STIX Two Text'],
  rm: ['Times New Roman'], bf: ['Times New Roman'], bi: ['Times New Roman'], sym: ['STIX Two Math', 'Apple Symbols'],
  sf: ['Helvetica Neue'], tt: ['Menlo'], cjk: ['PingFang SC', 'Hiragino Sans GB'] } : {
  it: ['DejaVu Serif', 'Liberation Serif'], rm: ['DejaVu Serif', 'Liberation Serif'], bf: ['DejaVu Serif'],
  bi: ['DejaVu Serif'], sym: ['STIX Two Math', 'DejaVu Sans'], sf: ['DejaVu Sans'], tt: ['DejaVu Sans Mono'],
  cjk: ['Noto Sans CJK SC', 'Noto Sans SC', 'WenQuanYi Micro Hei'] }
const serif = ['Cambria', 'Times New Roman', 'STIX Two Text', 'DejaVu Serif', 'Liberation Serif', 'serif']
const shared: Record<Face, string[]> = { it: serif, rm: serif, bf: serif, bi: serif,
  sym: ['Cambria Math', 'STIX Two Math', 'Segoe UI Symbol', 'Apple Symbols', 'DejaVu Sans', 'Noto Sans Math', 'serif'],
  sf: ['Segoe UI', 'Helvetica Neue', 'DejaVu Sans', 'sans-serif'],
  tt: ['Consolas', 'Menlo', 'DejaVu Sans Mono', 'monospace'], cjk: ['Microsoft YaHei UI', 'PingFang SC',
    'Hiragino Sans GB', 'Noto Sans CJK SC', 'Noto Sans SC', 'WenQuanYi Micro Hei', 'Arial Unicode MS', 'sans-serif'] }
const families = Object.fromEntries((Object.keys(shared) as Face[]).map(face =>
  [face, [...new Set([...own[face], ...shared[face]])]])) as Record<Face, string[]>
// The faces with Chinese in them have Latin too. Text set in the first of them that is there keeps that face
// throughout, so the SVG renderer never falls back to another face, which it reports glyph run by glyph run.
export const cjkFaces = families.cjk.filter(name => name !== 'sans-serif')
const italic = (f: Face) => f === 'it' || f === 'bi', bold = (f: Face) => f === 'bf' || f === 'bi'
const faceFamilies = Object.fromEntries((Object.keys(families) as Face[]).map(face =>
  [face, families[face].map(n => n.includes(' ') ? `"${n}"` : n).join(', ')])) as Record<Face, string>
const familiesFor = (face: Face) => {
  if (face !== 'cjk') return families[face]
  return [...new Set([...cjkSansFor(os, activeLocale()), ...families.cjk])]
}
const faceFamilyCss = (face: Face) =>
  face === 'cjk' ? familiesFor('cjk').map(n => n.includes(' ') ? `"${n}"` : n).join(', ') : faceFamilies[face]
// What a canvas is told to draw a face in: `italic 700 17px Cambria, "Times New Roman", serif`.
export const canvasFont = (face: Face, z: number) => `${italic(face) ? 'italic ' : ''}${bold(face) ? '700 ' : ''}` +
  `${+z.toFixed(2)}px ${faceFamilyCss(face)}`
function guessMathWidth(s: string, z: number) {
  let w = 0
  for (const ch of s) w += z * (/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 1 :
    /[A-Z]/.test(ch) ? 0.68 : /[mw]/.test(ch) ? 0.75 : /[a-z0-9]/.test(ch) ? 0.5 : / /.test(ch) ? 0.25 :
    /[il.,;:!'|]/.test(ch) ? 0.28 : 0.78)
  return w
}
// Advances come from the platform's text engine where there is one, so the layout matches what is drawn. Without
// one (a headless test) they are estimated from the shapes of the characters.
function measure(s: string, face: Face, z: number) {
  return measureRaw(s, z, faceFamilyCss(face), {
    italic: italic(face),
    weight: bold(face) ? 700 : undefined,
    fallback: () => guessMathWidth(s, z),
  }) ?? 0
}
// How far a string of glyphs reaches above and below its baseline, in ems.
function extent(s: string, face: Face): [number, number] {
  if (/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(s)) return [0.86, 0.14]
  const tall = /[()[\]{}|‖⟨⟩⌊⌋⌈⌉∫∬∭∮∑∏∐⋃⋂⨁⨂⋁⋀\/\\↑↓↕⇑⇓†‡§¶]/.test(s)
  const high = tall || /[A-Zbdfhklt0-9!?#%&@βδζθλξϑϕφψΓΔΘΛΞΠΣΥΦΨΩ∂ℓ∀∃∄∇ℏℜℑℵ∞√′″⊤⊥⊢⊣⊨∅∠△▽□■◊★✓©®♭♮♯°¬∖℧∁℘ℶð⋮⋱↗↘↙↖♣♢♡♠\u2100-\u214f]/.test(s) ||
    /\ud835[\udc00-\udfff]/.test(s)
  const low = tall || /[gjpqyβγζημξρφχψςϕϱ,;℘ℶ♭♮♯]/.test(s) || face === 'it' && s.includes('f')
  if (!high && /^[+\-−=<>±∓×÷⋅∗∘∙≤≥≠≈≡∼≃≅∝≪≫⊂⊃⊆⊇∈∉∋→←↔⇒⇐⇔⟶⟵⟷⟹⟸⟺↦⟼∪∩∧∨⊕⊗⊖⊙]+$/.test(s))
    return [0.6, 0.1]
  return [tall ? 0.78 : high ? 0.74 : /[ij]/.test(s) ? 0.68 : 0.46, tall ? 0.25 : low ? 0.21 : 0]
}
const greek: Record<string, string> = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', varkappa: 'ϰ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ',
  upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ',
  Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', digamma: 'ϝ' }
const symbols: Record<string, [Cls, string]> = {}
const add = (cls: Cls, list: string) => { for (const pair of list.trim().split(/\s+/)) {
  const at = pair.indexOf('='); symbols[pair.slice(0, at)] = [cls, pair.slice(at + 1)] } }
add('bin', 'pm=± mp=∓ times=× div=÷ cdot=⋅ ast=∗ star=⋆ circ=∘ bullet=∙ oplus=⊕ ominus=⊖ otimes=⊗ oslash=⊘ ' +
  'odot=⊙ cup=∪ cap=∩ sqcup=⊔ sqcap=⊓ vee=∨ lor=∨ wedge=∧ land=∧ setminus=∖ wr=≀ diamond=⋄ amalg=⨿ dagger=† ' +
  'ddagger=‡ bigtriangleup=△ bigtriangledown=▽ triangleleft=◃ triangleright=▹ uplus=⊎ cdotp=⋅ smallsetminus=∖')
add('rel', 'leq=≤ le=≤ geq=≥ ge=≥ neq=≠ ne=≠ approx=≈ equiv=≡ sim=∼ simeq=≃ cong=≅ propto=∝ ll=≪ gg=≫ ' +
  'subset=⊂ supset=⊃ subseteq=⊆ supseteq=⊇ subsetneq=⊊ supsetneq=⊋ in=∈ notin=∉ ni=∋ perp=⊥ parallel=∥ ' +
  'mid=∣ vdash=⊢ dashv=⊣ models=⊨ prec=≺ succ=≻ preceq=⪯ succeq=⪰ doteq=≐ asymp=≍ bowtie=⋈ smile=⌣ ' +
  'frown=⌢ coloneqq=≔ leqslant=⩽ geqslant=⩾ nless=≮ ngtr=≯ nleq=≰ ngeq=≱ sqsubseteq=⊑ sqsupseteq=⊒ ' +
  'approxeq=≊ lesssim=≲ gtrsim=≳ triangleq=≜ to=→ rightarrow=→ leftarrow=← gets=← leftrightarrow=↔ ' +
  'Rightarrow=⇒ Leftarrow=⇐ Leftrightarrow=⇔ iff=⟺ implies=⟹ impliedby=⟸ longrightarrow=⟶ ' +
  'longleftarrow=⟵ longleftrightarrow=⟷ Longrightarrow=⟹ Longleftarrow=⟸ Longleftrightarrow=⟺ mapsto=↦ ' +
  'longmapsto=⟼ uparrow=↑ downarrow=↓ updownarrow=↕ Uparrow=⇑ Downarrow=⇓ nearrow=↗ searrow=↘ swarrow=↙ ' +
  'nwarrow=↖ hookrightarrow=↪ hookleftarrow=↩ rightharpoonup=⇀ leftharpoonup=↼ rightleftharpoons=⇌ ' +
  'leadsto=⇝ nrightarrow=↛ nleftarrow=↚ nsubseteq=⊈ nsupseteq=⊉ nmid=∤ nparallel=∦ nsim=≁ ncong=≇')
add('ord', 'infty=∞ partial=∂ nabla=∇ forall=∀ exists=∃ nexists=∄ emptyset=∅ varnothing=∅ neg=¬ lnot=¬ ' +
  'angle=∠ triangle=△ square=□ Box=□ clubsuit=♣ diamondsuit=♢ heartsuit=♡ spadesuit=♠ hbar=ℏ hslash=ℏ ell=ℓ ' +
  'wp=℘ Re=ℜ Im=ℑ aleph=ℵ beth=ℶ prime=′ degree=° top=⊤ bot=⊥ flat=♭ natural=♮ sharp=♯ surd=√ ' +
  'checkmark=✓ S=§ P=¶ copyright=© backslash=∖ vert=| Vert=‖ imath=ı jmath=ȷ mho=℧ eth=ð complement=∁ ' +
  'ldots=… dots=… cdots=⋯ vdots=⋮ ddots=⋱ dotsc=… dotsb=⋯ because=∵ therefore=∴ circledR=® ' +
  'blacksquare=■ lozenge=◊ bigstar=★ varkappa=ϰ')
add('open', 'langle=⟨ lfloor=⌊ lceil=⌈ lvert=| lVert=‖ lbrace={ lbrack=[')
add('close', 'rangle=⟩ rfloor=⌋ rceil=⌉ rvert=| rVert=‖ rbrace=} rbrack=]')
add('punct', 'colon=:')
const bigOps: Record<string, [string, 'sum' | 'int']> = { sum: ['∑', 'sum'], prod: ['∏', 'sum'], coprod: ['∐', 'sum'],
  bigcup: ['⋃', 'sum'], bigcap: ['⋂', 'sum'], bigoplus: ['⨁', 'sum'], bigotimes: ['⨂', 'sum'],
  bigodot: ['⨀', 'sum'], bigvee: ['⋁', 'sum'], bigwedge: ['⋀', 'sum'], bigsqcup: ['⨆', 'sum'],
  biguplus: ['⨄', 'sum'], int: ['∫', 'int'], iint: ['∬', 'int'], iiint: ['∭', 'int'], oint: ['∮', 'int'],
  oiint: ['∯', 'int'] }
const functions = new Set(('sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp det dim ' +
  'ker deg gcd arg hom min max sup inf lim liminf limsup Pr').split(' '))
const limited = new Set('det gcd min max sup inf lim liminf limsup Pr'.split(' '))
const accents: Record<string, string> = { hat: 'hat', widehat: 'hat', check: 'check', bar: 'bar', overline: 'line',
  vec: 'vec', overrightarrow: 'vec', tilde: 'tilde', widetilde: 'tilde', dot: 'dot', ddot: 'ddot', breve: 'breve',
  acute: 'acute', grave: 'grave', underline: 'under', mathring: 'ring', overleftarrow: 'lvec' }
const spaces: Record<string, number> = { ',': 3 / 18, thinspace: 3 / 18, ':': 4 / 18, '>': 4 / 18, medspace: 4 / 18,
  ';': 5 / 18, thickspace: 5 / 18, '!': -3 / 18, negthinspace: -3 / 18, quad: 1, qquad: 2, ' ': 0.25,
  enspace: 0.5, nobreakspace: 0.25 }
const fonts: Record<string, Face | 'bb' | 'cal' | 'frak'> = { mathrm: 'rm', mathbf: 'bf', mathit: 'it', mathsf: 'sf',
  mathtt: 'tt', mathbb: 'bb', mathcal: 'cal', mathscr: 'cal', mathfrak: 'frak', bm: 'bi', boldsymbol: 'bi',
  mathnormal: 'it', operatorname: 'rm', mathbfit: 'bi' }
const textFonts: Record<string, Face> = { text: 'rm', textrm: 'rm', textnormal: 'rm', mbox: 'rm', textbf: 'bf',
  textit: 'it', textsf: 'sf', texttt: 'tt', textup: 'rm', textmd: 'rm' }
// The letters of the double-struck and script alphabets that Unicode keeps outside the mathematical block.
const struck: Record<string, string> = { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' }
const script: Record<string, string> = { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ',
  g: 'ℊ', o: 'ℴ' }
const fraktur: Record<string, string> = { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' }
function styled(ch: string, font: Face | 'bb' | 'cal' | 'frak'): [string, Face] {
  const upper = ch >= 'A' && ch <= 'Z', lower = ch >= 'a' && ch <= 'z', digit = ch >= '0' && ch <= '9'
  const at = (base: number) => String.fromCodePoint(base + (upper ? ch.charCodeAt(0) - 65 : ch.charCodeAt(0) - 71))
  if (font === 'bb') return [struck[ch] ?? (digit ? String.fromCodePoint(0x1d7d8 + +ch) : upper || lower ?
    at(0x1d538) : ch), 'sym']
  if (font === 'cal') return [script[ch] ?? (upper || lower ? at(0x1d49c) : ch), 'sym']
  if (font === 'frak') return [fraktur[ch] ?? (upper || lower ? at(0x1d504) : ch), 'sym']
  return [ch, font]
}
const delimiters: Record<string, string> = { '(': '(', ')': ')', '[': '[', ']': ']', '\\{': '{', '\\}': '}',
  '\\lbrace': '{', '\\rbrace': '}', '|': '|', '\\|': '‖', '\\vert': '|', '\\Vert': '‖', '\\lvert': '|',
  '\\rvert': '|', '\\lVert': '‖', '\\rVert': '‖', '\\langle': '⟨', '\\rangle': '⟩', '<': '⟨', '>': '⟩',
  '\\lfloor': '⌊', '\\rfloor': '⌋', '\\lceil': '⌈', '\\rceil': '⌉', '.': '', '/': '/', '\\backslash': '\\',
  '\\lbrack': '[', '\\rbrack': ']', '\\uparrow': '↑', '\\downarrow': '↓' }
const sized: Record<string, number> = { big: 1.2, Big: 1.8, bigg: 2.4, Bigg: 3 }
const envs: Record<string, [cols: string, open: string, close: string, lv: 0 | 1 | 2, gap: number]> = {
  matrix: ['c', '', '', 1, 1], pmatrix: ['c', '(', ')', 1, 1], bmatrix: ['c', '[', ']', 1, 1],
  Bmatrix: ['c', '{', '}', 1, 1], vmatrix: ['c', '|', '|', 1, 1], Vmatrix: ['c', '‖', '‖', 1, 1],
  smallmatrix: ['c', '', '', 2, 0.6], cases: ['ll', '{', '', 1, 1], dcases: ['ll', '{', '', 0, 1],
  rcases: ['ll', '', '}', 1, 1], aligned: ['rl', '', '', 0, 0], align: ['rl', '', '', 0, 0],
  'align*': ['rl', '', '', 0, 0], split: ['rl', '', '', 0, 0], alignat: ['rl', '', '', 0, 0],
  'alignat*': ['rl', '', '', 0, 0], gathered: ['c', '', '', 0, 0], gather: ['c', '', '', 0, 0],
  'gather*': ['c', '', '', 0, 0], array: ['c', '', '', 1, 1], equation: ['c', '', '', 0, 0],
  'equation*': ['c', '', '', 0, 0] }
function tokenize(tex: string): Tok[] {
  const out: Tok[] = [], chars = Array.from(tex)
  for (let i = 0; i < chars.length; i++) { const c = chars[i]
    if (c === '\\') { const next = chars[i + 1]
      if (next === undefined) fail('公式以反斜杠结尾', 'The formula ends with a backslash')
      if (/[a-zA-Z]/.test(next)) { let j = i + 1; while (j < chars.length && /[a-zA-Z]/.test(chars[j])) j++
        // A starred name such as align* belongs to \begin and \end, which read it from their braces.
        out.push({ k: 'cmd', v: chars.slice(i + 1, j).join('') }); i = j - 1
        while (chars[i + 1] === ' ' || chars[i + 1] === '\t') i++
      } else if (next === '\\') { out.push({ k: 'nl', v: '' }); i++ } else { out.push({ k: 'cmd', v: next }); i++ }
    } else if (c === '%') { while (i + 1 < chars.length && chars[i + 1] !== '\n') i++ }
    else if (c === '{' || c === '}' || c === '^' || c === '_' || c === '&') out.push({ k: c, v: c })
    else if (/\s/.test(c)) { if (out.at(-1)?.k !== 'sp') out.push({ k: 'sp', v: ' ' }) }
    else if (c === '~') out.push({ k: 'cmd', v: ' ' }); else out.push({ k: 'ch', v: c })
  }; return out
}
function parse(tex: string): Atom[] {
  const toks = tokenize(tex); let at = 0, depth = 0
  const peek = (skip = true) => { if (skip) while (toks[at]?.k === 'sp') at++; return toks[at] }
  const take = () => { const tok = peek(); at++; return tok }
  const expect = (k: Tok['k'], zh: string, en: string) => take()?.k === k || fail(zh, en)
  function group(): Tok[] { expect('{', '缺少 {', 'Missing {'); const start = at; let level = 1
    while (at < toks.length) { const k = toks[at++].k; if (k === '{') level++; else if (k === '}' && !--level)
      return toks.slice(start, at - 1) }; return fail('缺少 }', 'Missing }') }
  const word = () => group().map(tok => tok.k === 'cmd' ? '\\' + tok.v : tok.v).join('').trim()
  function list(stop: (tok: Tok) => boolean, font?: Face | 'bb' | 'cal' | 'frak'): Atom[] {
    if (++depth > 48) fail('公式嵌套过深', 'The formula is nested too deeply'); const out: Atom[] = []
    for (let tok = peek(); tok && !stop(tok); tok = peek()) {
      if (tok.k === '}') fail('多余的 }', 'Unexpected }')
      if (tok.k === '^' || tok.k === '_' || tok.k === 'ch' && tok.v === "'") { scripts(out, null, font); continue }
      const atom = one(font); if (!atom) continue
      if (atom.t === 'sym' && atom.c === 'op' && (peek()?.v === 'limits' || peek()?.v === 'nolimits'))
        atom.limits = take().v === 'limits'
      scripts(out, atom, font)
    }; depth--; return out
  }
  function scripts(out: Atom[], base: Atom | null, font?: Face | 'bb' | 'cal' | 'frak') {
    let sup: Atom[] | undefined, sub: Atom[] | undefined
    for (let tok = peek(); tok && (tok.k === '^' || tok.k === '_' || tok.k === 'ch' && tok.v === "'"); tok = peek()) {
      take(); if (tok.k === 'ch') { (sup ??= []).push({ t: 'sym', c: 'ord', s: '′', face: 'sym' }); continue }
      if (tok.k === '^' ? sup && sup.some(a => !(a.t === 'sym' && a.s === '′')) : sub)
        fail('重复的上标或下标', 'Double superscript or subscript')
      const arg = argument(font); if (tok.k === '^') (sup ??= []).push(...arg); else sub = arg
    }; if (sup || sub) out.push({ t: 'scripts', c: base?.c === 'op' ? 'op' : 'ord', base, sup, sub })
    else if (base) out.push(base)
  }
  const closing = () => take()?.k === '}' || fail('缺少 }', 'Missing }')
  function argument(font?: Face | 'bb' | 'cal' | 'frak'): Atom[] { const tok = peek()
    if (!tok || /^[}&^_]$|^nl$/.test(tok.k)) return fail('缺少参数', 'Missing argument')
    if (tok.k === '{') { take(); const body = list(tok => tok.k === '}', font); closing(); return body }
    const atom = one(font); return atom ? [atom] : []
  }
  function optional(): Atom[] | undefined { if (peek()?.v !== '[') return; take()
    let level = 0; const body = list(tok => tok.k === 'ch' && tok.v === ']' && !level || (tok.k === '{' ?
      (level++, false) : tok.k === '}' ? (level--, false) : false))
    if (take()?.v !== ']') fail('缺少 ]', 'Missing ]'); return body
  }
  function delimiter(): string { const tok = take(); if (!tok) return fail('缺少定界符', 'Missing delimiter')
    const key = tok.k === 'cmd' ? '\\' + tok.v : tok.v, found = delimiters[key]
    return found ?? fail(`无法作为定界符：${key}`, `Not a delimiter: ${key}`)
  }
  function text(face: Face): Atom { const body = group().map(tok => tok.k === 'sp' ? ' ' : tok.k === 'cmd' ?
    (/^[{}$%&#_ ]$/.test(tok.v) ? tok.v : tok.v === ',' ? ' ' : fail(`文本中不支持 \\${tok.v}`,
      `\\${tok.v} is not supported in text`)) : tok.v).join('')
    return { t: 'text', c: 'ord', s: body, face }
  }
  function array(env: string): Atom { const [cols, open, close, lv, gap] = envs[env]
    let spec = cols; if (env === 'array') spec = word().replace(/[^lcr]/g, '') || 'c'
    if (env.startsWith('alignat')) word(); const rows: Atom[][][] = [[]]
    for (;;) { const tok = peek(); if (!tok) fail(`缺少 \\end{${env}}`, `Missing \\end{${env}}`)
      if (tok.k === 'cmd' && tok.v === 'end') { take(); if (word() !== env) fail(`环境 ${env} 未正确结束`,
        `The ${env} environment is not closed`); break }
      if (tok.k === '&') { take(); const row = rows.at(-1)!; if (!row.length) row.push([]); row.push([]); continue }
      if (tok.k === 'nl') { take(); optional(); rows.push([]); continue }
      if (tok.k === 'cmd' && tok.v === 'hline') { take(); continue }
      const row = rows.at(-1)!; if (!row.length) row.push([])
      row[row.length - 1].push(...list(tok => tok.k === '&' || tok.k === 'nl' || tok.k === 'cmd' &&
        (tok.v === 'end' || tok.v === 'hline')))
    }; if (!rows.at(-1)!.length) rows.pop()
    return { t: 'array', c: open || close ? 'inner' : 'ord', rows, cols: spec, open, close, lv, gap }
  }
  function one(font?: Face | 'bb' | 'cal' | 'frak'): Atom | undefined { const tok = take()!
    if (tok.k === '{') {
      const body = list(tok => tok.k === '}', font); closing(); return { t: 'list', c: 'ord', body } }
    if (tok.k === '&' || tok.k === 'nl') fail('& 和 \\\\ 只能用在环境中', '& and \\\\ belong in an environment')
    if (tok.k === 'ch') { const ch = tok.v
      if (/[a-zA-Z0-9]/.test(ch)) { const [s, face] = styled(ch, font ?? (/[0-9]/.test(ch) ? 'rm' : 'it'))
        return { t: 'sym', c: 'ord', s, face } }
      if (ch === '+' || ch === '-' || ch === '*') return { t: 'sym', c: 'bin', s: ch === '-' ? '−' : ch === '*' ?
        '∗' : '+', face: 'sym' }
      if (/[=<>:]/.test(ch)) return { t: 'sym', c: 'rel', s: ch, face: 'sym' }
      if (/[,;]/.test(ch)) return { t: 'sym', c: 'punct', s: ch, face: 'rm' }
      if (ch === '(' || ch === '[') return { t: 'sym', c: 'open', s: ch, face: 'rm' }
      if (ch === ')' || ch === ']' || ch === '!' || ch === '?') return { t: 'sym', c: 'close', s: ch, face: 'rm' }
      const wide = /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch)
      return { t: 'sym', c: 'ord', s: ch, face: wide ? 'cjk' : /[α-ωϑϕϖϱϵ]/.test(ch) ? 'it' : 'rm' }
    }; if (tok.k === 'sp') return; const name = tok.v
    if (greek[name]) { const s = greek[name], upper = s >= 'Α' && s <= 'Ω'
      return { t: 'sym', c: 'ord', s, face: font === 'bf' || font === 'bi' ? font : upper ? 'rm' : 'it' } }
    if (symbols[name]) {
      const [c, s] = symbols[name]; return { t: 'sym', c, s, face: /[a-z]/i.test(s) ? 'rm' : 'sym' } }
    if (bigOps[name]) { const [s, big] = bigOps[name]; return { t: 'sym', c: 'op', s, face: 'sym', big } }
    if (functions.has(name)) return { t: 'sym', c: 'op', s: name.replace('liminf', 'lim inf')
      .replace('limsup', 'lim sup'), face: 'rm', limits: limited.has(name) ? undefined : false }
    if (name in spaces) return { t: 'space', c: 'ord', w: spaces[name] }
    if (name === '{' || name === '}') return { t: 'sym', c: name === '{' ? 'open' : 'close', s: name, face: 'rm' }
    if (/^[$%&#_]$/.test(name)) return { t: 'sym', c: 'ord', s: name, face: 'rm' }
    if (name === '|') return { t: 'sym', c: 'ord', s: '‖', face: 'sym' }
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac' || name === 'binom' ||
        name === 'dbinom' || name === 'tbinom') {
      const num = argument(), den = argument(), binom = name.endsWith('binom')
      const lv = name[0] === 'd' || name === 'cfrac' ? 0 : name[0] === 't' ? 1 : undefined
      return { t: 'frac', c: binom ? 'inner' : 'ord', num, den, bar: !binom, lv, open: binom ? '(' : undefined,
        close: binom ? ')' : undefined }
    }
    if (name === 'sqrt') { const index = optional(); return { t: 'sqrt', c: 'ord', body: argument(), index } }
    if (name === 'left') { const open = delimiter(), body = list(tok => tok.k === 'cmd' && tok.v === 'right')
      if (take()?.v !== 'right') fail('\\left 缺少对应的 \\right', '\\left has no \\right')
      return { t: 'delim', c: 'inner', open, close: delimiter(), body } }
    if (name === 'right') fail('\\right 缺少对应的 \\left', '\\right has no \\left')
    if (name === 'middle') { const s = delimiter(); return { t: 'sym', c: 'rel', s: s || '|', face: 'sym' } }
    const size = /^(big|Big|bigg|Bigg)([lrm]?)$/.exec(name)
    if (size) { const s = delimiter(), side = size[2] || (/[([{⟨⌊⌈]/.test(s) ? 'l' : /[)\]}⟩⌋⌉]/.test(s) ? 'r' : 'm')
      return { t: 'delim', c: side === 'l' ? 'open' : side === 'r' ? 'close' : 'rel', open: side === 'r' ? '' : s,
        close: side === 'r' ? s : '', body: [], size: sized[size[1]] } }
    if (name === 'begin') { const env = word(); if (!envs[env]) fail(`不支持的环境 ${env}`, `Unsupported environment ${env}`)
      return array(env) }
    if (name === 'end') fail('多余的 \\end', 'Unexpected \\end')
    if (fonts[name]) { const body = argument(fonts[name])
      return { t: 'list', c: name === 'operatorname' ? 'op' : 'ord', body } }
    if (textFonts[name]) return text(textFonts[name])
    if (accents[name]) { const a = accents[name]; return { t: 'accent', c: 'ord', a, body: argument(font),
      under: a === 'under' } }
    if (name === 'displaystyle' || name === 'textstyle') return { t: 'style', c: 'ord', lv: name[0] === 'd' ? 0 : 1 }
    if (name === 'scriptstyle' || name === 'limits' || name === 'nolimits' || name === 'nonumber' ||
      name === 'notag') return
    if (name === 'boxed' || name.endsWith('phantom')) return { t: 'box', c: 'ord', body: argument(font),
      mode: name as 'boxed' }
    if (name === 'overset' || name === 'stackrel' || name === 'underset') { const mark = argument(), base = argument()
      return { t: 'stack', c: name === 'underset' ? 'ord' : 'rel', base, over: name !== 'underset' ? mark : undefined,
        under: name === 'underset' ? mark : undefined } }
    if (name === 'mathrel' || name === 'mathbin' || name === 'mathord' || name === 'mathop' || name === 'mathopen' ||
      name === 'mathclose' || name === 'mathpunct' || name === 'mathinner') {
      const c = ({ mathrel: 'rel', mathbin: 'bin', mathop: 'op', mathopen: 'open', mathclose: 'close',
        mathpunct: 'punct', mathinner: 'inner' } as Record<string, Cls>)[name] ?? 'ord'
      return { t: 'list', c, body: argument(font) } }
    if (name === 'not') { const next = argument()[0], negated: Record<string, string> = { '=': '≠', '<': '≮',
        '>': '≯', '≤': '≰', '≥': '≱', '∈': '∉', '⊂': '⊄', '⊃': '⊅', '⊆': '⊈', '⊇': '⊉', '∼': '≁', '≅': '≇',
        '≡': '≢', '∣': '∤', '∥': '∦', '→': '↛', '←': '↚' }
      const s = next?.t === 'sym' ? negated[next.s] ?? next.s + '\u0338' : '/'
      return { t: 'sym', c: 'rel', s, face: 'sym' } }
    if (name === 'color') { word(); return }
    if (name === 'textcolor' || name === 'colorbox') { word(); return { t: 'list', c: 'ord', body: argument(font) } }
    if (name === 'bmod' || name === 'mod') return { t: 'sym', c: name === 'mod' ? 'rel' : 'bin', s: 'mod', face: 'rm' }
    if (name === 'pmod') { const body = argument(); return { t: 'list', c: 'ord', body: [{ t: 'space', c: 'ord',
      w: 1 }, { t: 'sym', c: 'open', s: '(', face: 'rm' }, { t: 'sym', c: 'ord', s: 'mod', face: 'rm' },
      { t: 'space', c: 'ord', w: 1 / 3 }, ...body, { t: 'sym', c: 'close', s: ')', face: 'rm' }] } }
    return fail(`未知命令 \\${name}`, `Unknown command \\${name}`)
  }
  // Rows written without an environment are set as `gathered`, and with & as `aligned`.
  const atoms = list(tok => tok.k === '&' || tok.k === 'nl')
  if (at < toks.length) { const rows: Atom[][][] = [[atoms]]; let aligned = false
    while (at < toks.length) { const tok = take()!; if (tok.k === '&') { aligned = true; rows.at(-1)!.push([]) }
      else if (tok.k === 'nl') { optional(); rows.push([[]]) } else fail('多余的 }', 'Unexpected }')
      const cells = rows.at(-1)!; cells[cells.length - 1].push(...list(tok => tok.k === '&' || tok.k === 'nl'))
    }; while (rows.length > 1 && rows.at(-1)!.every(cell => !cell.length)) rows.pop()
    return [{ t: 'array', c: 'ord', rows, cols: aligned ? 'rl' : 'c', open: '', close: '', lv: 0, gap: 0 }]
  }; return atoms
}
const scales = [1, 1, 0.7, 0.5], axis = 0.25, rule = 0.045
const up = (st: St): St => ({ lv: st.lv < 2 ? 2 : 3, cr: st.cr }), down = (st: St): St => ({ ...up(st), cr: true })
const num = (st: St): St => ({ lv: st.lv === 0 ? 1 : st.lv === 1 ? 2 : 3, cr: st.cr })
const empty = (w = 0): MathBox => ({ w, h: 0, d: 0, items: [] })
function put(into: MathBox, box: MathBox, x: number, y = 0) {
  for (const it of box.items) into.items.push({ ...it, x: it.x + x, y: it.y + y })
  into.h = Math.max(into.h, box.h - y); into.d = Math.max(into.d, box.d + y)
}
// TeX's spacing between atoms in thin (1), medium (2) and thick (3) spaces; negative entries only apply in the
// display and text styles.
const table: Record<Cls, number[]> = { ord: [0, 1, -2, -3, 0, 0, 0, -1], op: [1, 1, 0, -3, 0, 0, 0, -1],
  bin: [-2, -2, 0, 0, -2, 0, 0, -2], rel: [-3, -3, 0, 0, -3, 0, 0, -3], open: [0, 0, 0, 0, 0, 0, 0, 0],
  close: [0, 1, -2, -3, 0, 0, 0, -1], punct: [-1, -1, 0, -1, -1, -1, -1, -1],
  inner: [-1, 1, -2, -3, -1, 0, -1, -1] }
const order: Cls[] = ['ord', 'op', 'bin', 'rel', 'open', 'close', 'punct', 'inner'], mu = [0, 3, 4, 5]
function gap(a: Cls, b: Cls, st: St) { const n = table[a][order.indexOf(b)]
  return n < 0 && st.lv > 1 ? 0 : mu[Math.abs(n)] / 18 }
function layout(atoms: Atom[], st: St, base: number): MathBox {
  const box = empty(), classes = atoms.map(a => a.c), kinds = atoms.map(a => a.t)
  for (let i = 0; i < atoms.length; i++) if (classes[i] === 'bin') {
    let j = i - 1; while (j >= 0 && (kinds[j] === 'space' || kinds[j] === 'style')) j--
    let k = i + 1; while (k < atoms.length && (kinds[k] === 'space' || kinds[k] === 'style')) k++
    if (j < 0 || /^(?:bin|op|rel|open|punct)$/.test(classes[j]) || k >= atoms.length ||
      /^(?:rel|close|punct)$/.test(classes[k])) classes[i] = 'ord'
  }; let prev: Cls | undefined; for (const [i, atom] of atoms.entries()) {
    if (atom.t === 'style') { st = { lv: atom.lv, cr: st.cr }; continue }
    const em = base * scales[st.lv]; if (atom.t === 'space') { box.w += atom.w * em; continue }
    const cls = classes[i]; if (prev) box.w += gap(prev, cls, st) * em
    const part = single(atom, st, base); put(box, part, box.w); box.w += part.w; prev = cls
  }; return box
}
function glyph(s: string, face: Face, z: number): MathBox {
  const [h, d] = extent(s, face); return { w: measure(s, face, z), h: h * z, d: d * z,
    items: [{ k: 'g', x: 0, y: 0, s, face, z }] }
}
function shape(d: string, w: number, h: number, depth: number, sw: number, fill = false): MathBox {
  return { w, h, d: depth, items: [{ k: 'p', x: 0, y: 0, d, sw, fill }] }
}
const f = (n: number) => +n.toFixed(2)
// A delimiter drawn to reach from `top` to `bottom` (below the baseline is positive), its width proportioned to
// its height so a tall one stays as elegant as a short one.
function delim(ch: string, top: number, bottom: number, em: number): MathBox {
  const height = bottom - top, mid = (top + bottom) / 2, sw = Math.max(0.05 * em, 0.6), side = 0.06 * em
  const box = (w: number, d: string, fill = false) => shape(d, w, -top, bottom, sw, fill)
  const flip = (w: number, d: string) => d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${f(w - +x)} ${y}`)
  if (!ch) return empty(0.12 * em)
  if (ch === '(' || ch === ')') { const w = Math.min(0.32 * em + 0.06 * height, 0.75 * em), end = w - side
    const thick = 0.065 * em + 0.012 * height, outer = 3 * side - end, inner = outer + 2 * thick
    const d = `M ${f(end)} ${f(top)} Q ${f(outer)} ${f(mid)} ${f(end)} ${f(bottom)} Q ${f(inner)} ${f(mid)} ` +
      `${f(end)} ${f(top)} Z`; return box(w, ch === '(' ? d : flip(w, d), true) }
  if (ch === '[' || ch === ']' || ch === '⌊' || ch === '⌋' || ch === '⌈' || ch === '⌉') {
    const w = 0.34 * em, x = side + sw / 2, end = w - side, hasTop = ch !== '⌊' && ch !== '⌋'
    const hasBottom = ch !== '⌈' && ch !== '⌉'
    const d = `M ${f(end)} ${f(top + sw / 2)} ${hasTop ? `L ${f(x)} ${f(top + sw / 2)}` : `M ${f(x)} ${f(top)}`} ` +
      `L ${f(x)} ${f(bottom - sw / 2)}${hasBottom ? ` L ${f(end)} ${f(bottom - sw / 2)}` : ''}`
    return box(w, /[\[⌊⌈]/.test(ch) ? d : flip(w, d)) }
  if (ch === '{' || ch === '}') { const w = 0.48 * em, x = w / 2, r = Math.min(0.22 * em, height / 6), end = w - side
    const d = `M ${f(end)} ${f(top)} C ${f(x)} ${f(top)} ${f(x)} ${f(top)} ${f(x)} ${f(top + r)} ` +
      `L ${f(x)} ${f(mid - r)} C ${f(x)} ${f(mid)} ${f(x)} ${f(mid)} ${f(side)} ${f(mid)} ` +
      `C ${f(x)} ${f(mid)} ${f(x)} ${f(mid)} ${f(x)} ${f(mid + r)} L ${f(x)} ${f(bottom - r)} ` +
      `C ${f(x)} ${f(bottom)} ${f(x)} ${f(bottom)} ${f(end)} ${f(bottom)}`
    return box(w, ch === '{' ? d : flip(w, d)) }
  if (ch === '⟨' || ch === '⟩') { const w = Math.min(0.3 * em + 0.08 * height, 0.7 * em), end = w - side
    const d = `M ${f(end)} ${f(top)} L ${f(side + sw)} ${f(mid)} L ${f(end)} ${f(bottom)}`
    return box(w, ch === '⟨' ? d : flip(w, d)) }
  if (ch === '|' || ch === '‖') { const w = ch === '|' ? 0.28 * em : 0.42 * em
    const lines = ch === '|' ? [w / 2] : [w / 2 - 0.07 * em, w / 2 + 0.07 * em]
    return box(w, lines.map(x => `M ${f(x)} ${f(top)} L ${f(x)} ${f(bottom)}`).join(' ')) }
  if (ch === '/' || ch === '\\') { const w = Math.min(0.5 * em, 0.15 * em + 0.3 * height)
    return box(w, ch === '/' ? `M ${f(w - side)} ${f(top)} L ${f(side)} ${f(bottom)}` :
      `M ${f(side)} ${f(top)} L ${f(w - side)} ${f(bottom)}`) }
  const g = glyph(ch, 'sym', em); return g
}
// A delimiter as tall as `body`, centered on the math axis as TeX centers it.
function around(body: MathBox, ch: string, em: number, least = 1.05) {
  const reach = Math.max(body.h - axis * em, body.d + axis * em), half = Math.max(reach + 0.08 * em, least * em / 2)
  return delim(ch, -axis * em - half, -axis * em + half, em)
}
// Text in a formula is set in runs: those of wide characters in the CJK face, spaces as advances, the rest.
const wide = '\\u2e80-\\u9fff\\uac00-\\ud7af\\uff00-\\uffef', wideText = new RegExp(`[${wide}]`)
const textRuns = new RegExp(`[${wide}]+|\\s+|[^\\s${wide}]+`, 'g')
function single(atom: Atom, st: St, base: number): MathBox {
  const em = base * scales[st.lv]
  switch (atom.t) {
    case 'sym': { if (!atom.big) return glyph(atom.s, atom.face, em)
      const display = st.lv === 0, z = em * (atom.big === 'int' ? display ? 1.85 : 1.25 : display ? 1.45 : 1.1)
      const op = glyph(atom.s, atom.face, z), center = (op.h - op.d) / 2, shift = center - axis * em
      return { ...op, h: op.h - shift, d: op.d + shift, items: op.items.map(it => ({ ...it, y: it.y + shift })) } }
    case 'list': return layout(atom.body, st, base)
    case 'text': { const box = empty()
      // SVG drops spaces at the ends of a text, so they are advances here rather than characters.
      for (const part of atom.s.match(textRuns) ?? []) {
        if (!part.trim()) { box.w += measure(' ', atom.face, em) * part.length; continue }
        const wide = wideText.test(part), g = glyph(part, wide ? 'cjk' : atom.face, em)
        if (!wide) g.h = Math.max(g.h, 0.7 * em); put(box, g, box.w); box.w += g.w }; return box }
    case 'frac': { const lv = atom.lv ?? st.lv, outer: St = { lv: lv as St['lv'], cr: st.cr }
      const size = base * scales[outer.lv], display = outer.lv === 0
      const top = layout(atom.num, num(outer), base), bottom = layout(atom.den, { ...num(outer), cr: true }, base)
      const t = atom.bar ? Math.max(rule * size, 0.6) : 0, clear = display ? 3 * t || 0.2 * size : t || 0.1 * size
      const a = axis * size, u = Math.max(display ? 0.68 * size : 0.4 * size, a + t / 2 + clear + top.d)
      const v = Math.max(display ? 0.69 * size : 0.35 * size, bottom.h + clear - a + t / 2)
      const pad = 0.12 * size, w = Math.max(top.w, bottom.w) + 2 * pad, box = empty(w)
      put(box, top, (w - top.w) / 2, -u); put(box, bottom, (w - bottom.w) / 2, v)
      if (t) box.items.push({ k: 'r', x: pad / 2, y: -a - t / 2, w: w - pad, h: t })
      if (!atom.open) return box; const result = empty(), left = around(box, atom.open, size)
      put(result, left, 0); put(result, box, left.w); const right = around(box, atom.close!, size)
      put(result, right, left.w + box.w); result.w = left.w + box.w + right.w; return result }
    case 'sqrt': { const body = layout(atom.body, { ...st, cr: true }, base), t = Math.max(rule * em, 0.6)
      const clear = st.lv === 0 ? t + 0.25 * 0.45 * em : t + 0.12 * em, top = -(body.h + clear + t / 2)
      const bottom = Math.max(body.d, 0.05 * em) + 0.02 * em, height = bottom - top
      const sw = 0.5 * em + Math.min(0.12 * height, 0.4 * em), tick = top + height * 0.58
      const d = `M ${f(0.05 * em)} ${f(tick + 0.06 * em)} L ${f(0.17 * em)} ${f(tick - 0.02 * em)} ` +
        `L ${f(sw * 0.52)} ${f(bottom)} L ${f(sw)} ${f(top)} L ${f(sw + body.w + 0.1 * em)} ${f(top)}`
      const box = shape(d, sw + body.w + 0.14 * em, -top + t, bottom, t * 1.15); put(box, body, sw + 0.04 * em)
      if (!atom.index) return box
      const index = layout(atom.index, { lv: 3, cr: false }, base), out = empty(), lift = top + height * 0.42
      const shift = Math.max(0, index.w - sw * 0.45); put(out, index, Math.max(0, sw * 0.45 - index.w), lift - index.d)
      put(out, box, shift); out.w = box.w + shift; return out }
    case 'delim': { const size = atom.size; let body = layout(atom.body, st, base)
      if (size) body = { w: 0, h: size * em / 2 + axis * em - 0.08 * em, d: size * em / 2 - axis * em - 0.08 * em,
        items: [] }; const box = empty(), left = around(body, atom.open, em)
      put(box, left, 0); put(box, body, left.w); const right = around(body, atom.close, em)
      put(box, right, left.w + body.w); box.w = left.w + body.w + right.w; return box }
    case 'accent': { const body = layout(atom.body, { ...st, cr: true }, base), sw = Math.max(0.045 * em, 0.6)
      const box = empty(body.w); put(box, body, 0); const single = atom.body.length === 1 && atom.body[0].t === 'sym'
      const skew = single && (atom.body[0] as { face?: Face }).face === 'it' ? 0.08 * em : 0
      if (atom.a === 'under') { const y = body.d + 0.1 * em; box.items.push({ k: 'r', x: 0, y, w: body.w, h: sw })
        box.d = Math.max(box.d, y + sw); return box }
      const top = -Math.max(body.h, 0.45 * em) - 0.1 * em, mid = body.w / 2 + skew
      const width = atom.a === 'line' || single ? Math.min(Math.max(body.w, 0.36 * em), atom.a === 'line' ?
        Infinity : 0.5 * em) : body.w, l = mid - width / 2, r = mid + width / 2, k = 0.16 * em
      const paths: Record<string, string> = { hat: `M ${f(l)} ${f(top)} L ${f(mid)} ${f(top - k)} L ${f(r)} ${f(top)}`,
        check: `M ${f(l)} ${f(top - k)} L ${f(mid)} ${f(top)} L ${f(r)} ${f(top - k)}`,
        bar: `M ${f(l)} ${f(top - k / 2)} L ${f(r)} ${f(top - k / 2)}`,
        line: `M ${f(atom.body.length ? 0 : l)} ${f(top - k / 2)} ` +
          `L ${f(atom.body.length ? body.w : r)} ${f(top - k / 2)}`,
        vec: `M ${f(l)} ${f(top - k / 2)} L ${f(r)} ${f(top - k / 2)} M ${f(r - k * 0.7)} ${f(top - k)} ` +
          `L ${f(r)} ${f(top - k / 2)} L ${f(r - k * 0.7)} ${f(top)}`,
        lvec: `M ${f(r)} ${f(top - k / 2)} L ${f(l)} ${f(top - k / 2)} M ${f(l + k * 0.7)} ${f(top - k)} ` +
          `L ${f(l)} ${f(top - k / 2)} L ${f(l + k * 0.7)} ${f(top)}`,
        tilde: `M ${f(l)} ${f(top - k * 0.3)} C ${f(l + width * 0.3)} ${f(top - k * 1.3)} ${f(r - width * 0.3)} ` +
          `${f(top + k * 0.3)} ${f(r)} ${f(top - k * 0.7)}`,
        breve: `M ${f(l)} ${f(top - k)} Q ${f(mid)} ${f(top + k * 0.4)} ${f(r)} ${f(top - k)}`,
        acute: `M ${f(mid - k * 0.3)} ${f(top)} L ${f(mid + k * 0.5)} ${f(top - k)}`,
        grave: `M ${f(mid + k * 0.3)} ${f(top)} L ${f(mid - k * 0.5)} ${f(top - k)}` }
      const dot = (x: number) => `M ${f(x - 0.05 * em)} ${f(top - k / 2)} a ${f(0.05 * em)} ${f(0.05 * em)} 0 1 0 ` +
        `${f(0.1 * em)} 0 a ${f(0.05 * em)} ${f(0.05 * em)} 0 1 0 ${f(-0.1 * em)} 0`
      const fill = atom.a === 'dot' || atom.a === 'ddot' || atom.a === 'ring'
      const d = atom.a === 'dot' ? dot(mid) : atom.a === 'ddot' ? dot(mid - 0.12 * em) + ' ' + dot(mid + 0.12 * em) :
        atom.a === 'ring' ? dot(mid) : paths[atom.a]
      box.items.push({ k: 'p', x: 0, y: 0, d, sw, fill }); box.h = Math.max(box.h, -top + k + sw); return box }
    case 'box': { const body = layout(atom.body, st, base)
      if (atom.mode === 'phantom') return { ...body, items: [] }
      if (atom.mode === 'hphantom') return { w: body.w, h: 0, d: 0, items: [] }
      if (atom.mode === 'vphantom') return { w: 0, h: body.h, d: body.d, items: [] }
      const pad = 0.2 * em, sw = Math.max(0.04 * em, 0.6), box = empty(body.w + 2 * pad); put(box, body, pad)
      const top = -body.h - pad, bottom = body.d + pad
      box.items.push({ k: 'p', x: 0, y: 0, sw, d: `M 0 ${f(top)} H ${f(box.w)} V ${f(bottom)} H 0 Z` })
      box.h = -top + sw; box.d = bottom + sw; return box }
    case 'stack': { const core = layout(atom.base, st, base), mark = atom.over ?? atom.under!
      const small = layout(mark, up(st), base), w = Math.max(core.w, small.w), box = empty(w)
      put(box, core, (w - core.w) / 2)
      put(box, small, (w - small.w) / 2, atom.over ? -core.h - 0.12 * em - small.d : core.d + 0.12 * em + small.h)
      return box }
    case 'array': { const lv = Math.max(atom.lv, st.lv === 3 ? 3 : atom.lv === 2 ? 2 : st.lv > 1 ? st.lv : atom.lv)
      const cell: St = { lv: lv as St['lv'], cr: false }, size = base * scales[cell.lv]
      // In aligned rows the second column of each pair starts as if after an empty atom, so `&=` keeps the space
      // a relation has on its left.
      const aligned = atom.cols === 'rl', rows = atom.rows.map(row => row.map((cells, j) => layout(aligned && j % 2 &&
        cells.length ? [{ t: 'list', c: 'ord', body: [] }, ...cells] : cells, cell, base)))
      const columns = Math.max(...rows.map(row => row.length)), widths: number[] = []
      for (let j = 0; j < columns; j++) widths[j] = Math.max(0, ...rows.map(row => row[j]?.w ?? 0))
      const align = (j: number) => aligned ? (j % 2 ? 'l' : 'r') :
        atom.cols[Math.min(j, atom.cols.length - 1)] ?? 'c'
      const space = (j: number) => aligned ? (j % 2 ? 2 * size : 0) : atom.gap * size
      const box = empty(), strut = [0.72 * size, 0.28 * size]; let y = 0
      for (const [i, row] of rows.entries()) { const h = Math.max(strut[0], ...row.map(b => b.h))
        const d = Math.max(strut[1], ...row.map(b => b.d)); y += i ? h + (atom.lv === 2 ? 0.1 : 0.22) * size : h
        let x = 0; for (let j = 0; j < columns; j++) { const b = row[j]; if (b) {
            const a = align(j)
            put(box, b, a === 'l' ? x : a === 'r' ? x + widths[j] - b.w : x + (widths[j] - b.w) / 2, y)
          }; x += widths[j] + (j < columns - 1 ? space(j) : 0) }
        box.w = Math.max(box.w, x); y += d }
      const shift = y / 2 + axis * size, centered = empty(box.w); put(centered, { ...box, h: 0, d: 0 }, 0, -shift)
      centered.h = shift; centered.d = y - shift; if (!atom.open && !atom.close) return centered
      const out = empty(), left = atom.open ? around(centered, atom.open, size) : empty(0.1 * size)
      put(out, left, 0); put(out, centered, left.w + 0.08 * size)
      const right = atom.close ? around(centered, atom.close, size) : empty(0.1 * size)
      put(out, right, left.w + centered.w + 0.16 * size); out.w = left.w + centered.w + 0.16 * size + right.w
      return out }
    case 'scripts': { const core = atom.base ? single(atom.base, st, base) : empty()
      const big = atom.base?.t === 'sym' && atom.base.c === 'op' ? atom.base : undefined
      const stacked = big && (big.limits ?? (big.big !== 'int' && st.lv === 0))
      const sup = atom.sup && layout(atom.sup, up(st), base), sub = atom.sub && layout(atom.sub, down(st), base)
      if (stacked) { const w = Math.max(core.w, sup?.w ?? 0, sub?.w ?? 0), box = empty(w), gap = 0.12 * em
        put(box, core, (w - core.w) / 2)
        if (sup) put(box, sup, (w - sup.w) / 2, -core.h - gap - sup.d)
        if (sub) put(box, sub, (w - sub.w) / 2, core.d + gap + sub.h); return box }
      const small = base * scales[up(st).lv], char = atom.base?.t === 'sym' && !atom.base.big
      const int = big?.big === 'int', box = empty(); put(box, core, 0)
      let u = char || !atom.base ? 0 : core.h - 0.39 * small, v = char || !atom.base ? 0 : core.d + 0.05 * small
      if (sup) u = Math.max(u, st.lv === 0 ? 0.413 * em : st.cr ? 0.289 * em : 0.363 * em, sup.d + 0.11 * em)
      if (sub && !sup) v = Math.max(v, 0.15 * em, sub.h - 0.36 * em)
      if (sub && sup) { v = Math.max(v, 0.247 * em); const clash = 4 * rule * em - (u - sup.d - (sub.h - v))
        if (clash > 0) { v += clash / 2; u += clash / 2 } }
      if (int) { u = Math.max(u, core.h - 0.35 * small); v = Math.max(v, core.d - 0.1 * small) }
      const kern = int ? 0.14 * core.h : 0, after = 0.05 * em
      if (sup) put(box, sup, core.w + kern * 0.6, -u); if (sub) put(box, sub, core.w - kern * 0.6, v)
      box.w = core.w + Math.max(sup ? sup.w + kern * 0.6 : 0, sub ? sub.w - kern * 0.6 : 0) + after; return box }
    default: return empty()
  }
}
const escape = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
// The formula as a box at `size` pixels a em, or why it cannot be set.
export function layoutMath(tex: string, display: boolean, size = 16): { ok: true; box: MathBox } |
  { ok: false; error: string } {
  if (!tex.trim()) return { ok: false, error: t('公式为空', 'The formula is empty') }
  if (tex.length > MATH_LIMIT) return { ok: false, error: t('公式超过 8 KiB', 'The formula is longer than 8 KiB') }
  try { const box = layout(parse(tex), { lv: display ? 0 : 1, cr: false }, size)
    if (!(box.w > 0) || !Number.isFinite(box.w + box.h + box.d))
      return { ok: false, error: t('公式为空', 'The formula is empty') }
    return { ok: true, box } } catch (e) {
    return { ok: false, error: e instanceof Problem ? e.message : t('公式无法排版', 'The formula cannot be set') } }
}
// Keep the same insets and baseline when a line paints the glyphs directly instead of placing the SVG.
export function frameMath(tex: string, display: boolean, size: number) {
  const set = layoutMath(tex, display, size); if (!set.ok) return set
  const { box } = set, px = (display ? 0.2 : 0.06) * size, py = 0.16 * size
  const width = Math.ceil(box.w + 2 * px), height = Math.ceil(box.h + box.d + 2 * py), baseline = box.h + py
  return { ok: true as const, box, px, width, height, baseline }
}
// An SVG of nothing but text, rules and paths in concrete colors: `baseline` is where the formula's baseline lies
// from the top, so a line of text can stand the image on it.
export function renderMathSvg(tex: string, display: boolean, palette: MathPalette, size = 16): MathResult {
  const frame = frameMath(tex, display, size); if (!frame.ok) return frame
  const { box, px, width, height, baseline } = frame
  const parts = box.items.map(it => it.k === 'g' ? `<text x="${f(it.x)}" y="${f(it.y)}" font-family="` +
    `${familiesFor(it.face).map(quote).join(', ')}" font-size="${f(it.z)}"${italic(it.face) ? ' font-style="italic"' :
    ''}${bold(it.face) ? ' font-weight="bold"' : ''}>${escape(it.s)}</text>` : it.k === 'r' ?
    `<rect x="${f(it.x)}" y="${f(it.y)}" width="${f(it.w)}" height="${f(it.h)}"/>` :
    `<path${it.x || it.y ? ` transform="translate(${f(it.x)} ${f(it.y)})"` : ''} d="${it.d}" ${it.fill ?
      `stroke="none"` : `fill="none" stroke="${palette.ink}" stroke-width="${f(it.sw)}" stroke-linecap="round" ` +
      'stroke-linejoin="round"'}/>`)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ` +
    `${height}" role="img"><title>${escape(tex)}</title><g transform="translate(${f(px)} ${f(baseline)})" ` +
    `fill="${palette.ink}">${parts.join('')}</g></svg>`
  return { ok: true, svg, width, height, baseline, box }
}
// Draws a laid out formula on a canvas with its baseline at `y`.
export function drawMath(ctx: Context, box: MathBox, x: number, y: number, ink: string) {
  ctx.save(); ctx.fillStyle = ink; ctx.strokeStyle = ink; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  for (const it of box.items)
    if (it.k === 'g') { ctx.font = canvasFont(it.face, it.z); ctx.fillText(it.s, x + it.x, y + it.y) }
    else if (it.k === 'r') ctx.fillRect(x + it.x, y + it.y, it.w, it.h)
    else { ctx.save(); ctx.translate(x + it.x, y + it.y); const path = new Path2D(it.d)
      if (it.fill) ctx.fill(path); else { ctx.lineWidth = it.sw; ctx.stroke(path) }; ctx.restore() }
  ctx.restore()
}
