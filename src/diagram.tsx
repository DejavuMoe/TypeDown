import { Canvas, Image, Text, View, cleanup, computed, effect, keymap, platform, signal,
  untracked, type InputRef, type JSX } from 'nsh'
import { Collapsible, Input, Popover, insertContentAt, setTextSelection, type RichEditorSession as Editor,
  type RichNodeViewProps } from 'nsh/base'
import { windowState } from 'nsh/desktop'
import { activeLocale, bodyFont, look, mono, monoFont, prefs, t } from './commands'
import { canvasFontList } from './fonts'
import { canvasRuler, measureRaw } from './measure'
import { lookName, type Look } from './themes'
import { alive, holdKeys } from './live'; import { SPRING } from './motion'
import type { MathBox } from './math'
import type { TextMeasurer } from './vendor/pele.js'
// Diagrams fenced as `mermaid` or `pele` are drawn by pele as SVG and made concrete here: every CSS variable
// becomes the paper's own color, and nothing that could load, link or run stays in the picture. The editor and
// the exports show the same picture of the same source.
export type Drawn = { ok: true; svg: string; width: number; height: number; kind: string } |
  { ok: false; error: string; waiting?: boolean }
export const DIAGRAM_SOURCE_LIMIT = 32 << 10, DIAGRAM_SIZE_LIMIT = 4096, DIAGRAMS_PER_DOCUMENT = 32
// Recent drawings, the one used longest ago let go first, within a count and a budget of bytes.
export class Recent<V> {
  private map = new Map<string, [V, number]>(); private used = 0
  constructor(readonly count: number, readonly budget: number, private weigh: (value: V) => number) {}
  get(key: string) { const hit = this.map.get(key); if (!hit) return
    this.map.delete(key); this.map.set(key, hit); return hit[0] }
  set(key: string, value: V) { const cost = this.weigh(value); this.drop(key); if (cost > this.budget) return value
    this.map.set(key, [value, cost]); this.used += cost
    for (const [old] of this.map) if (this.map.size > this.count || this.used > this.budget) this.drop(old); else break
    return value }
  private drop(key: string) { const hit = this.map.get(key); if (hit) { this.used -= hit[1]; this.map.delete(key) } }
  get size() { return this.map.size } get bytes() { return this.used }
  clear() { this.map.clear(); this.used = 0 }
}
// Strings are weighed at two bytes a character, as the engine may keep them.
const weight = (d: { ok: boolean; svg?: string }) => 64 + (d.ok ? d.svg!.length * 2 : 0)
// pele is some 700 KB of script, read the first time a diagram is drawn and not at launch. A drawing asked for
// before it is ready waits for it, and its card draws again once it is.
type Pele = typeof import('./vendor/pele.js')
type MathModule = typeof import('./math')
let pele: Pele | undefined, loading: Promise<Pele> | undefined; const arrived = signal(0)
let mathMod: MathModule | undefined, loadingMath: Promise<MathModule> | undefined; const mathArrived = signal(0)
export function loadMath() {
  return loadingMath ??= import('./math').then(module => { mathMod = module; mathArrived.set(1); return module },
    e => { loadingMath = undefined; mathArrived.set(-1); throw e })
}
export function loadPele() {
  return loading ??= Promise.all([import('./vendor/pele.js'), loadMath().catch(() => undefined)])
    .then(([module]) => { pele = module; arrived.set(1); return module },
      e => { loading = undefined; arrived.set(-1); throw e })
}
// Labels follow the editor's configured body and code faces (with OS CJK fallbacks), never hardcoding a separate
// diagram font list. Single-quoted family names avoid XML `&quot;` semicolons inside SVG inline styles.
const os = platform.os
const svgFamily = () => canvasFontList(bodyFont(), os, false, false, activeLocale()).replace(/"/g, "'")
const svgMono = () => canvasFontList(monoFont(), os, true, false, activeLocale()).replace(/"/g, "'")
const weights = { '--pele-title-weight': '600', '--pele-heading-weight': '600', '--pele-bold-weight': '700',
  '--pele-radius': '6px' }
// Paper and ink of the two themes, with muted hues for the series a chart cycles through.
export const diagramPalettes = {
  light: { ...weights, '--pele-bg': '#FAF9F5', '--pele-fg': '#25282D', '--pele-muted': '#676C75',
    '--pele-line': '#4E5560', '--pele-surface': '#FFFFFF', '--pele-surface-alt': '#E8E5DC',
    '--pele-border': '#C4BFB3', '--pele-accent': '#4A6FA5', '--pele-critical': '#C0533F', '--pele-error': '#C0533F',
    '--pele-fg-on-light': '#25282D', '--pele-fg-on-dark': '#FFFFFF', ...series(['#5B7FB0', '#C98B4A', '#6A9F72',
      '#C46A6A', '#8C74B8', '#4E9AA3', '#B08A63', '#8E9196']) },
  dark: { ...weights, '--pele-bg': '#16181C', '--pele-fg': '#E3E5E8', '--pele-muted': '#9AA1AB',
    '--pele-line': '#A6AEBA', '--pele-surface': '#1F2329', '--pele-surface-alt': '#262A31',
    '--pele-border': '#464D5B', '--pele-accent': '#7AA2F7', '--pele-critical': '#E07A66', '--pele-error': '#E07A66',
    '--pele-fg-on-light': '#16181C', '--pele-fg-on-dark': '#F4F5F7', ...series(['#7FA3D6', '#E0A869', '#86BC8E',
      '#E08A8A', '#A994D6', '#6FBAC2', '#CBA67F', '#A9ACB2']) },
  // Kami Editorial's drawings sit on warm parchment (#F5F4ED) in deep ink (#141413), with one ink-blue accent (#1B365D)
  // and ivory/sand surfaces harmonized with built-in parchment exports; Minimal keeps to black, white and grays.
  kami: { ...weights, '--pele-bg': '#F5F4ED', '--pele-fg': '#141413', '--pele-muted': '#5E5D57',
    '--pele-line': '#45433E', '--pele-surface': '#FCFBF7', '--pele-surface-alt': '#ECEAE0',
    '--pele-border': '#BDB8AA', '--pele-accent': '#1B365D', '--pele-critical': '#B83A2E', '--pele-error': '#B83A2E',
    '--pele-fg-on-light': '#141413', '--pele-fg-on-dark': '#FFFFFF', ...series(['#4F6D9C', '#B98544', '#6E9A78',
      '#B96A62', '#8672A8', '#4E8D96', '#A38662', '#8A8C90']) },
  mono: { ...weights, '--pele-bg': '#FFFFFF', '--pele-fg': '#111111', '--pele-muted': '#555555',
    '--pele-line': '#333333', '--pele-surface': '#FFFFFF', '--pele-surface-alt': '#F0F0F0',
    '--pele-border': '#888888', '--pele-accent': '#222222', '--pele-critical': '#111111', '--pele-error': '#111111',
    '--pele-fg-on-light': '#111111', '--pele-fg-on-dark': '#FFFFFF', ...series(['#333333', '#666666', '#999999',
      '#4D4D4D', '#808080', '#B3B3B3', '#262626', '#737373']) } } satisfies Record<Look, Record<string, string>>
function series(hues: string[]) { return Object.fromEntries(hues.map((hue, i) => [`--pele-series-${i + 1}`, hue])) }
const inks: Record<Look, string> = { light: '#25282D', dark: '#E3E5E8', kami: '#141413', mono: '#111111' }
const ink = (look: Look | boolean) => inks[lookName(look)]
// Labels are measured by the platform's text engine in the family the picture names, so boxes fit their words.
function measurer(family: string, fixed: string): TextMeasurer | undefined {
  if (!canvasRuler()) return undefined
  return {
    width(text, size, style) {
      const z = style & 24 ? size * 0.75 : size, face = style & 4 ? fixed : family
      return measureRaw(text, z, face, { italic: !!(style & 2), weight: style & 1 ? 700 : undefined }) ?? 0
    },
  }
}
const bytes = (s: string) => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i)
  n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xdc00 ? (i++, 4) : 3 }; return n }
function topLevel(text: string) { const parts: string[] = []; let depth = 0, from = 0
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (c === '(') depth++; else if (c === ')') depth--
    else if (c === ',' && !depth) { parts.push(text.slice(from, i)); from = i + 1 } }
  parts.push(text.slice(from)); return parts.map(part => part.trim())
}
const hex = (c: string) => { const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim()); if (!m) return
  const h = m[1].length === 3 ? [...m[1]].map(d => d + d).join('') : m[1]
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) }
function mix(args: string[]) { // color-mix(in srgb, A p%, B q%)
  const [a, b] = args.slice(1).map(arg => /^(\S+)(?:\s+([\d.]+)%)?$/.exec(arg))
  const ca = a && hex(a[1]), cb = b && hex(b[1])
  if (!ca || !cb) return a?.[1] ?? ''; const p = a[2] != null ? +a[2] / 100 : b[2] != null ? 1 - +b[2] / 100 : 0.5
  return '#' + ca.map((v, i) => Math.round(v * p + cb[i] * (1 - p)).toString(16).padStart(2, '0')).join('')
}
// CSS functions in a value, resolved: var() to the palette, light-dark() to the theme, color-mix() to a color.
function expand(text: string, vars: Map<string, string>, dark: boolean, depth = 0): string {
  const call = /\b(var|color-mix|light-dark)\(/g; let out = '', at = 0
  for (let m = call.exec(text); m; m = call.exec(text)) {
    let end = call.lastIndex, level = 1; while (end < text.length && level) { const c = text[end++]
      if (c === '(') level++; else if (c === ')') level-- }
    const args = topLevel(text.slice(call.lastIndex, end - 1)), deeper = (s: string) =>
      depth > 8 ? '' : expand(s, vars, dark, depth + 1); out += text.slice(at, m.index)
    out += m[1] === 'var' ? vars.get(args[0]) ?? deeper(args.slice(1).join(',')) : m[1] === 'light-dark' ?
      deeper(args[dark ? 1 : 0] ?? '') : mix(args.map(deeper)); at = call.lastIndex = end
  }; return out + text.slice(at)
}
// The picture pele drew, with concrete colors and nothing in it that loads, links or runs. Given a size, the
// root is that many points wide and high (scaled by `pixelScale` when rasterizing for high-DPI exports), over the
// original viewBox it was drawn in.
export function concreteSvg(svg: string, paper: Look | boolean, size?: { width: number; height: number }, pixelScale = 1) {
  const name = lookName(paper), dark = name === 'dark', close = svg.indexOf('>')
  if (!svg.startsWith('<svg') || close < 0) return
  const head = svg.slice(0, close + 1), vars = new Map<string, string>(Object.entries(diagramPalettes[name]))
  const declared = (/ style="([^"]*)"/.exec(head)?.[1] ?? '').replace(/&quot;/g, "'").replace(/&#39;/g, "'"), own: Record<string, string> = {}
  for (const decl of declared.split(';')) { const at = decl.indexOf(':'); if (at < 0) continue
    const key = decl.slice(0, at).trim(), value = decl.slice(at + 1).trim()
    if (key.startsWith('--')) vars.set(key, expand(value, vars, dark)); else own[key] = value }
  const family = expand(own['font-family'] ?? '', vars, dark) || svgFamily()
  const px = /([\d.]+)px/.exec(own.font ?? '')?.[1] ?? '16', color = expand(own.color ?? '', vars, dark) || ink(name)
  let root = expand(head.replace(/ style="[^"]*"/, ''), vars, dark).replace(/\s(on[\w-]*)="[^"]*"/gi, '')
    .replace(/>$/, ` font-family="${family.replace(/"/g, "'")}" font-size="${px}" color="${color}">`)
  if (size) {
    const box = /\sviewBox="[^"]*"/.test(root) ? '' : ` viewBox="0 0 ${size.width} ${size.height}"`
    const k = pixelScale > 1 ? Math.min(pixelScale, DIAGRAM_SIZE_LIMIT / Math.max(size.width, size.height)) : 1
    const rw = Math.max(size.width, Math.round(size.width * k)), rh = Math.max(size.height, Math.round(size.height * k))
    root = root.replace(/\s(?:width|height)="[^"]*"/g, '').replace(/^<svg\b/,
      `<svg width="${rw}" height="${rh}"${box}`)
  }
  let body = expand(svg.slice(close + 1), vars, dark)
    .replace(/<(script|style|foreignObject|iframe|image|video|audio)\b[\s\S]*?(?:\/>|<\/\1\s*>)/gi, '')
    .replace(/<a\b[^>]*>/gi, '<g>').replace(/<\/a\s*>/gi, '</g>')
  // Attribute values only: text in labels is escaped by pele, so `="` never starts inside one.
  body = body.replace(/\s([\w:-]+)="([^"]*)"/g, (all, name: string, value: string) => {
    if (/^on/i.test(name) || /href$/i.test(name) && !value.startsWith('#')) return ''
    if (/url\(\s*(?!#)/i.test(value)) value = value.replace(/url\(\s*(?!#)[^)]*\)/gi, 'none')
    if (name !== 'style') return value === '' ? '' : ` ${name}="${value}"`
    const corners: string[] = [], rest = value.split(';').filter(decl => {
      const m = /^\s*(rx|ry)\s*:\s*([\d.]+)(?:px)?\s*$/.exec(decl); if (m) corners.push(` ${m[1]}="${m[2]}"`)
      return !m && decl.trim() !== '' })
    return corners.join('') + (rest.length ? ` style="${rest.join(';')}"` : '')
  })
  const result = root + body; return /\bvar\(|<script|<foreignObject/i.test(result) ? undefined : result
}
// Why a source was not drawn, in a line: the parser's own report names the line and what it met there.
function problem(e: unknown) {
  if (!pele || !(e instanceof pele.PeleError)) return t('图表无法绘制', 'The diagram cannot be drawn')
  if (e.code === 'unsupported-diagram') return t('不支持的图表类型', 'Unsupported diagram type')
  if (e.code === 'limit') return t('图表超过了绘制上限', 'The diagram is over the drawing limits')
  const first = e.message.split('\n')[0].trim(), got = /got '([^']+)'/.exec(e.message)?.[1] ?? ''
  const near = /^(?:EOF|\$end)$/.test(got) ? t('：源码没有写完', ': the source ends too early') :
    /^(?:NEWLINE|NL|SPACELINE)$/.test(got) ? t('：这一行没有写完', ': the line is incomplete') : ''
  const what = /^Lexical error/i.test(first) ? t('无法识别的写法', 'Unrecognized text') :
    /^Parse error/i.test(first) ? t('语法错误', 'Syntax error') + near : first
  return e.line > 0 ? t(`第 ${e.line} 行：${what}`, `Line ${e.line}: ${what}`) : what
}
export const DIAGRAM_CACHE = 12, DIAGRAM_CACHE_BYTES = 8 << 20
export const drawings = new Recent<Drawn>(DIAGRAM_CACHE, DIAGRAM_CACHE_BYTES, weight)
// The diagram of a source for the light or dark paper, or why there is none. Recent ones are kept.
export function renderMermaidSvg(source: string, paper: Look | boolean = false, idPrefix = 'pele', pixelScale = 1): Drawn {
  const dark = lookName(paper), family = svgFamily(), fixed = svgMono()
  const key = `${dark}/${idPrefix}/${pixelScale}/${family}/${fixed}\n${source}`, known = drawings.get(key)
  if (known) return known
  const result = drawDiagram(source, dark, idPrefix, family, fixed, pixelScale)
  return result.ok === false && result.waiting ? result : drawings.set(key, result)
}
function drawDiagram(source: string, dark: Look, idPrefix: string, family: string, fixed: string, pixelScale: number): Drawn {
  if (!source.trim()) return { ok: false, error: t('图表是空的', 'The diagram is empty') }
  if (bytes(source) > DIAGRAM_SOURCE_LIMIT)
    return { ok: false, error: t('图表源码超过 32 KiB', 'The diagram source is over 32 KiB') }
  if (!pele) { const state = arrived(); if (state >= 0) loadPele().catch(() => {})
    return state < 0 ? { ok: false, error: t('图表引擎无法载入', 'The diagram engine cannot be loaded') } :
      { ok: false, waiting: true, error: t('正在准备图表…', 'Preparing the diagram…') } }
  try { const out = pele.render(source, { measurer: measurer(family, fixed), fontFamily: family, fontFamilyMono: fixed,
      idPrefix, images: false, links: false, responsive: false, limit: DIAGRAM_SOURCE_LIMIT, outputLimit: 4 << 20 })
    if (!(out.width > 0 && out.height > 0) || out.width > DIAGRAM_SIZE_LIMIT || out.height > DIAGRAM_SIZE_LIMIT)
      return { ok: false, error: t('图表超过 4096 × 4096', 'The diagram is larger than 4096 × 4096') }
    const width = Math.ceil(out.width), height = Math.ceil(out.height)
    const svg = concreteSvg(out.svg, dark, { width, height }, pixelScale)
    return svg ? { ok: true, svg, width, height, kind: out.type } :
      { ok: false, error: t('图表无法绘制', 'The diagram cannot be drawn') }
  } catch (e) { return { ok: false, error: problem(e) } }
}
const kinds: Record<string, [string, string]> = { flowchart: ['流程图', 'Flowchart'], sequence: ['时序图', 'Sequence'],
  class: ['类图', 'Class'], state: ['状态图', 'State'], er: ['实体关系图', 'ER'], pie: ['饼图', 'Pie'],
  gantt: ['甘特图', 'Gantt'], gitGraph: ['Git 图', 'Git graph'], mindmap: ['思维导图', 'Mind map'],
  timeline: ['时间线', 'Timeline'], journey: ['用户旅程', 'Journey'], xychart: ['XY 图表', 'XY chart'],
  quadrantChart: ['象限图', 'Quadrant'], requirement: ['需求图', 'Requirement'], c4: ['C4 图', 'C4'],
  sankey: ['桑基图', 'Sankey'], block: ['块图', 'Block'], packet: ['数据包图', 'Packet'], kanban: ['看板', 'Kanban'],
  architecture: ['架构图', 'Architecture'], radar: ['雷达图', 'Radar'], treemap: ['矩形树图', 'Treemap'] }
export const kindLabel = (kind: string) => kinds[kind] ? t(...kinds[kind]) : 'Mermaid'
export const svgUrl = (svg: string) => 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
// Formulas for the page: the paper's ink at the size of the text around them. Recent ones are kept, with the
// layout AST (`box: MathBox`) stripped so retained memory matches `weight()`. `src/math.ts` is loaded on demand on
// the first formula render.
export type FormulaDrawn =
  | { ok: true; svg: string; width: number; height: number; baseline: number }
  | { ok: false; error: string; waiting?: boolean }
const FORMULA_SOURCE_LIMIT = 8192
export const FORMULA_CACHE = 96, FORMULA_CACHE_BYTES = 2 << 20
export const formulas = new Recent<FormulaDrawn>(FORMULA_CACHE, FORMULA_CACHE_BYTES, weight)
export function formula(tex: string, display: boolean, paper: Look | boolean, size: number): FormulaDrawn {
  const dark = lookName(paper), key = `${+display}${dark}/${size}\n${tex}`, known = formulas.get(key)
  if (known) return known
  if (!tex.trim()) return formulas.set(key, { ok: false, error: t('公式为空', 'The formula is empty') })
  if (tex.length > FORMULA_SOURCE_LIMIT)
    return formulas.set(key, { ok: false, error: t('公式超过 8 KiB', 'The formula is longer than 8 KiB') })
  if (!mathMod) {
    const state = mathArrived()
    if (state >= 0) loadMath().catch(() => {})
    return state < 0
      ? { ok: false, error: t('公式引擎无法载入', 'The math engine cannot be loaded') }
      : { ok: false, waiting: true, error: t('正在准备公式…', 'Preparing the formula…') }
  }
  const raw = mathMod.renderMathSvg(tex, display, { ink: ink(dark) }, size)
  const result: FormulaDrawn = raw.ok
    ? { ok: true, svg: raw.svg, width: raw.width, height: raw.height, baseline: raw.baseline }
    : { ok: false, error: raw.error }
  return formulas.set(key, result)
}
// Theme-independent Canvas layout frames for interactive editor rendering: repeated formulas parse and lay out
// once, memory stays bounded by count and estimated MathBox bytes, and theme switches repaint in place with zero
// TeX re-layouts.
export type FormulaFrame =
  | { ok: true; box: MathBox; px: number; width: number; height: number; baseline: number }
  | { ok: false; error: string; waiting?: boolean }
const frameWeight = (f: FormulaFrame) => {
  if (!f.ok) return 96 + f.error.length * 2
  let n = 96
  for (const it of f.box.items) n += 64 + (it.k === 'g' ? it.s.length * 2 : it.k === 'p' ? it.d.length * 2 : 0)
  return n
}
export const FORMULA_FRAME_CACHE = 192, FORMULA_FRAME_BYTES = 2 << 20
export const formulaFrames = new Recent<FormulaFrame>(FORMULA_FRAME_CACHE, FORMULA_FRAME_BYTES, frameWeight)
let frameLayouts = 0
export const formulaFrameLayouts = () => frameLayouts
export function formulaFrame(tex: string, display: boolean, size: number): FormulaFrame {
  const key = `${+display}/${size}\n${tex}`, known = formulaFrames.get(key)
  if (known) return known
  if (!tex.trim()) return formulaFrames.set(key, { ok: false, error: t('公式为空', 'The formula is empty') })
  if (tex.length > FORMULA_SOURCE_LIMIT)
    return formulaFrames.set(key, { ok: false, error: t('公式超过 8 KiB', 'The formula is longer than 8 KiB') })
  if (!mathMod) {
    const state = mathArrived()
    if (state >= 0) loadMath().catch(() => {})
    return state < 0
      ? { ok: false, error: t('公式引擎无法载入', 'The math engine cannot be loaded') }
      : { ok: false, waiting: true, error: t('正在准备公式…', 'Preparing the formula…') }
  }
  frameLayouts++
  const raw = mathMod.frameMath(tex, display, size)
  const result: FormulaFrame = raw.ok
    ? { ok: true, box: raw.box, px: raw.px, width: raw.width, height: raw.height, baseline: raw.baseline }
    : { ok: false, error: raw.error }
  return formulaFrames.set(key, result)
}
// Display pixel scale for SVG diagram previews in the editor: half-step ceiling clamped to 1..3 so fractional
// scales (125%, 150%) and Retina screens (200%) stay sharp without upscaling or excessive cache keys.
export function displayScale(factor = windowState()?.scaleFactor ?? 1) {
  return Number.isFinite(factor) && factor > 1 ? Math.min(3, Math.ceil(factor * 2) / 2) : 1
}
// A node view is given an editor object of its own, so a document is known by a key: its session is bound to
// it, and its cards' extensions carry it in their options.
const keys = new WeakMap<Editor, string>(); let made = 0
export const documentKey = () => `doc-${++made}`
export const bindDocument = (editor: Editor, key: string) => { keys.set(editor, key) }
export const editorKey = (editor?: Editor | null) => editor ? keys.get(editor) ?? '' : ''
export const keyOf = (props: RichNodeViewProps) => String((props.extension.options as { doc?: unknown })?.doc ?? '')
// What a node view asks of the page it is on: to glide to a place of its document, to follow a link. The
// workspace answers; until it does, nothing happens.
// It also tells whether the page is only read, and nothing on it opens to be written.
export const pageHooks = { reading: () => false, jump: (_key: string, _pos: number, _select?: boolean) => {},
  openLink: (_href: string) => {}, toHeading: (_key: string, _index: number) => {},
  holdOutline: (_key: string, _pos: number | null) => {},
  headings: (_key: string): { level: number; title: string; pos: number }[] => [] }
// What is typed in an open card goes into the document a moment later. A snapshot (saving, switching to the
// source, exporting) takes what was typed since in first, and so does a card that goes away while it is open,
// so nothing typed there is ever left behind.
const drafts = new Map<string, Set<() => void>>()
export function flushDrafts(editor: Editor) { for (const flush of drafts.get(keys.get(editor) ?? '') ?? []) flush() }
function holdDraft(key: string, flush: () => void) {
  let held = drafts.get(key); if (!held) drafts.set(key, held = new Set()); held.add(flush)
  cleanup(() => { try { flush() } catch { /* The document is gone with it. */ }
    held.delete(flush); if (!held.size && drafts.get(key) === held) drafts.delete(key) })
}
// A node the app just inserted opens its editor as it appears.
let opening: { key: string; type: string; value: string; until: number } | undefined
export function openNext(editor: Editor, type: string, value: string) {
  opening = { key: keys.get(editor) ?? '', type, value, until: Date.now() + 2000 } }
function claim(props: RichNodeViewProps, value: string) { const o = opening
  if (!o?.key || o.key !== keyOf(props) || o.type !== props.node.type || o.value !== value || Date.now() > o.until)
    return false; opening = undefined; return true
}
// The attribute as the document holds it now. A node view's props follow an update a moment later, so a second
// commit in the same turn (the field's blur, then Escape) would otherwise put the same text in again, as a change.
function stored(props: RichNodeViewProps, attr: string) {
  if (!alive(props.editor)) return; try { const pos = props.getPos()
    return pos == null ? undefined : String(props.editor.nodeAt(pos)?.attrs?.[attr] ?? '') } catch { return }
}
// How long typing rests before it goes into the document, and how long after opening a field ignores losing the
// focus: the palette or the list that inserted the node gives the focus back to the page as it closes.
export const LIVE_DELAY = 150, OPEN_GRACE = 600
// The caret put beside a node whose source closed by the keyboard: before it, or after it in the next line, made
// when the node ends the document. An inline node puts it right before or after itself.
// Where the caret goes as a source closes: before or after the node, and below it on a new line when the down arrow
// leaves the last block. Escape after the last block leaves the document as it is.
type Exit = 'before' | 'after' | 'below'
function leave(editor: Editor, pos: number, exit: Exit, gone: boolean, inline: boolean) { if (!alive(editor)) return
  try { if (inline) editor.run(setTextSelection(exit === 'before' || gone ? pos : pos + 1))
    else if (exit === 'before') editor.run(setTextSelection(Math.max(0, pos - 1)))
    else { const after = gone ? pos : pos + 1
      if (editor.nodeAt(after)) editor.run(setTextSelection(after + 1))
      else if (exit === 'below') { editor.run(insertContentAt(after, { type: 'paragraph' }))
        editor.run(setTextSelection(after + 1)) } }
  } catch { /* The document changed under it. */ }
  try { editor.focus() } catch { /* Gone. */ }
}
type LiveOptions = { attr: string; clean?: (draft: string) => string; toDraft?: (value: string) => string
  keepEmpty?: boolean; inline?: boolean; freeOutline?: boolean }
// A node's source edited in place, as Typora edits a formula. What is typed goes into the document a moment later
// as the node's attribute, so the page is never behind its source and a save takes what shows; leaving the
// field, Escape or Mod+Enter show the node again. A node the keyboard selects (an arrow from the line beside it,
// Backspace after it) opens, and the arrows leave it again from its first or last line.
export function useLiveSource(props: RichNodeViewProps, o: LiveOptions) {
  const value = () => String(props.node.attrs[o.attr] ?? '')
  const clean = o.clean ?? ((s: string) => s.replace(/\s+$/, '')), toDraft = o.toDraft ?? ((s: string) => s)
  const open = signal(claim(props, value())), draft = signal(toDraft(value()))
  let caret = 0, opened = open() ? Date.now() : 0, timer: ReturnType<typeof setTimeout> | undefined
  // A card that left the page (its node deleted, its document closed or resting) changes nothing any more: a timer
  // or a draft flushed late finds it gone.
  let unmounted = false; cleanup(() => { unmounted = true; clearTimeout(timer) })
  // A source opened and closed again unchanged stays the bytes it was read from.
  function keep() { clearTimeout(timer); const next = clean(draft()), now = stored(props, o.attr)
    if (!open() || now == null || draft() === toDraft(now) || !next && !o.keepEmpty || next === now) return
    try { props.updateAttributes({ [o.attr]: next }) } catch { /* The node is gone. */ } }
  effect(() => { draft(); if (!untracked(open)) return; clearTimeout(timer)
    timer = setTimeout(() => unmounted || keep(), LIVE_DELAY) })
  // Undone, or changed in any other way than by what is typed here, the document has another source than the draft
  // was read from or written to. An open card takes it over, or it would put back what was undone.
  let known = value()
  effect(() => { const now = value(), old = known; known = now
    if (now !== old) untracked(() => {
      if (open() && clean(draft()) === clean(toDraft(old))) draft.set(toDraft(now)) }) })
  function begin() { if (open() || pageHooks.reading()) return; draft.set(toDraft(value())); caret = 0; opened = Date.now(); open.set(true) }
  function done(exit?: Exit) { if (!open()) return
    const pos = !unmounted && alive(props.editor) ? props.getPos() : null
    const gone = pos != null && !clean(draft()) && !o.keepEmpty
    if (pos != null) { if (gone) try { props.deleteNode() } catch { /* Already gone. */ } else keep() }
    open.set(false); if (exit && pos != null) leave(props.editor, pos, exit, gone, !!o.inline)
  } // The field lost the focus: the source closes, unless it has only just opened and nothing is typed yet.
  function blurred(refocus?: () => void) { if (!open()) return
    if (Date.now() - opened < OPEN_GRACE && draft() === toDraft(value()) && refocus) setTimeout(refocus, 0)
    else done() }
  let was = props.selected
  effect(() => { const now = props.selected; if (now && !was && !untracked(open)) begin(); was = now })
  effect(() => { if (pageHooks.reading()) untracked(() => done()) })
  holdDraft(keyOf(props), keep); holdKeys(open)
  if (!o.freeOutline) effect(() => {
    if (!open() || !alive(props.editor)) return
    const key = keyOf(props), pos = props.getPos()
    if (key && pos != null) {
      pageHooks.holdOutline(key, pos)
      cleanup(() => { pageHooks.holdOutline(key, null) })
    }
  })
  // Bound while the source shows: the keys that close it, and the arrows that leave it from its edges.
  function bindKeys() { const options = { scope: 'app' as const, when: 'always' as const, overFocused: true }
    keymap.bind({ escape: () => done('after'), 'mod+enter': () => done('after') }, options)
    if (o.inline) return
    keymap.bind({ up: () => { if (!draft().slice(0, caret).includes('\n')) done('before') },
      down: () => { if (!draft().slice(caret).includes('\n')) done('below') } }, { ...options, passThrough: true })
  }
  return { open, draft, value, begin, done, keep, blurred, bindKeys, caretAt: (at: number) => { caret = at } }
}
type MathFrame = Extract<FormulaFrame, { ok: true }>
type Picture = { ok: true; url: string; width: number; height: number; label: string } |
  (MathFrame & { label: string }) |
  { ok: false; error: string; waiting?: boolean }
type Card = { id: 'diagram' | 'math'; attr: 'source' | 'tex'; title: () => string; empty: () => string
  draw: (source: string) => Picture }
const diagramCard: Card = { id: 'diagram', attr: 'source', title: () => t('图表', 'Diagram'),
  empty: () => t('输入 Mermaid 或 Pele 源码，例如 flowchart LR', 'Type Mermaid or Pele source, such as flowchart LR'),
  draw(source) { const d = renderMermaidSvg(source, look(), 'pele', displayScale())
    return d.ok ? { ok: true, url: svgUrl(d.svg), width: d.width, height: d.height, label: kindLabel(d.kind) } : d } }
const mathCard: Card = { id: 'math', attr: 'tex', title: () => t('公式', 'Formula'),
  empty: () => t('输入 TeX 公式，例如 E = mc^2', 'Type a TeX formula, such as E = mc^2'),
  draw(tex) {
    const frame = formulaFrame(tex, true, Math.round(prefs().fontSize * 1.12))
    return frame.ok ? { ...frame, label: 'TeX' } : frame
  } }
function Figure(p: { picture: Picture; room: number; id: string; dim?: boolean }) {
  const scale = () => p.picture?.ok ? Math.min(1, Math.max(40, p.room) / p.picture.width) : 1
  const bounds = () => p.picture?.ok ? { width: p.picture.width * scale(), height: p.picture.height * scale(),
    opacity: p.dim ? 0.45 : 1 } : {}
  return <If when={p.picture?.ok && 'box' in p.picture} else={
    <Image testID={p.id} src={p.picture?.ok && 'url' in p.picture ? p.picture.url : ''}
      accessibilityLabel={p.picture?.ok ? p.picture.label : undefined} style={bounds()} />}>
    <Canvas testID={p.id} accessibilityLabel="TeX" style={bounds()} draw={ctx => {
      const m = p.picture
      if (!m?.ok || !('box' in m)) return
      // Fit wide equations in layout coordinates before painting the glyphs and rules.
      const k = scale()
      ctx.save(); ctx.scale(k, k)
      mathMod!.drawMath(ctx, m.box, m.px, m.baseline, ink(look()))
      ctx.restore()
    }} />
  </If>
}
// A card that can be opened answers the pointer and wears an edge while it is chosen. One that is only read does neither.
export const cardLook = (open: boolean, selected: boolean) => open ? 'border-foreground/15 bg-card/70' :
  pageHooks.reading() ? 'border-transparent' : selected ? 'border-foreground/15 bg-card/45' :
  'border-transparent hover:bg-muted/25'
// A diagram or a display formula as a quiet figure of the page. Pressing it, or reaching it with the arrows,
// opens its source over it and moves it down, where it follows the typing. It is one picture all the way.
function SourceCard(props: RichNodeViewProps, card: Card) {
  const live = useLiveSource(props, { attr: card.attr }), source = live.value
  const room = signal(0)
  const shown = computed(() => card.draw(source()))
  const waiting = () => { const now = shown(); return !now.ok && !!now.waiting }
  const preview = signal<Picture>(shown()), good = signal<Picture | undefined>(shown().ok ? shown() : undefined)
  let timer: ReturnType<typeof setTimeout> | undefined, fine = true, input: InputRef | undefined
  cleanup(() => clearTimeout(timer))
  // A source that opens starts from the picture the page shows.
  effect(() => { if (live.open()) untracked(() => { const now = shown(); preview.set(now)
    good.set(now.ok ? now : undefined) }) })
  // The preview follows the typing a moment later; while the source is broken it checks again sooner.
  // Math cards paint cached frames on Canvas with reactive `ink(look())`, so theme switches never re-layout TeX.
  effect(() => { const text = live.draft()
    if (card.id === 'diagram') { look(); displayScale(); arrived() } else { prefs().fontSize; mathArrived() }
    if (!live.open()) return; clearTimeout(timer)
    timer = setTimeout(() => { const next = card.draw(text); fine = next.ok; preview.set(next)
      if (next.ok) good.set(next) }, fine ? 160 : 100) })
  // Each opening makes a field of its own, which is drawn until the source has closed again. Its keys go at once.
  const times = signal(0); let shut = 0, held = false
  effect(() => { if (live.open()) untracked(() => times.update(n => n + 1)); else if (untracked(times)) shut = Date.now() })
  const drawn = () => !live.open() ? shown() : preview().ok ? preview() : good()
  function Field() { effect(() => { if (live.open()) live.bindKeys() })
    return <View class={`gap-2.5 px-3 pt-3 ${card.id === 'math' ? 'pb-1.5' : ''}`}
      style={{ pointerEvents: live.open() ? 'auto' : 'none' }} accessibilityElementsHidden={!live.open()}>
      <Input testID={card.id + '-input'} ref={ref => { input = ref }} multiline scrollbar={false}
        autoFocus autoCorrect={false}
        autoCapitalize="none" value={live.draft()} placeholder={card.empty()} accessibilityLabel={card.title()}
        onChange={e => live.draft.set(e.value)} onSelectionChange={e => live.caretAt(e.start)}
        onBlur={() => live.blurred(() => input?.focus())}
        class="min-h-[88px] rounded-md border border-foreground/18 bg-muted/55 px-3 py-2 text-[13px] text-foreground focus:border-primary/50"
        style={{ fontFamily: mono, lineHeight: 20 }} />
      <If when={!preview().ok && live.draft().trim()}>
        <Text testID={card.id + '-problem'} role="alert"
          class="rounded-lg bg-warning/10 px-2.5 py-1.5 text-xs leading-5 text-warning">
          {(preview() as { error: string }).error}</Text>
      </If>
    </View>
  }
  // A press on the picture opens the source, or closes it: the field loses the keys as the button goes down.
  const press = () => { if (live.open()) live.done(); else if (!held) live.begin() }
  return <View testID={card.id + '-card'} onLayout={e => room.set(e.bounds.size.width)}
    class={`group my-2.5 rounded-lg border transition duration-150
      motion-reduce:transition-none ${cardLook(live.open(), props.selected)}`}>
    <Collapsible open={live.open()} reveal revealSpring={SPRING}
      content={<Each of={[times()].filter(Boolean)}>{() => <Field />}</Each>} />
    <View testID={card.id + '-view'} role={pageHooks.reading() || live.open() ? 'image' : 'button'}
      accessibilityLabel={drawn()?.ok ? (drawn() as { label: string }).label : card.title()}
      accessibilityHint={pageHooks.reading() || live.open() ? undefined : t('编辑源码', 'Edit source')}
      onTouchStart={() => { held = live.open() || Date.now() - shut < 100 }} onPress={press}
      class={`${pageHooks.reading() || live.open() ? '' : 'cursor-pointer'} items-center justify-center px-4 ${
        !live.open() ? `min-h-[44px] ${card.id === 'math' ? 'py-2' : 'py-4'}` : card.id === 'math' ?
        drawn()?.ok ? 'pt-2 pb-4' : 'h-1.5' : drawn()?.ok ? 'pt-3.5 pb-4' : 'h-3'}`}>
      <If when={drawn()?.ok} else={<If when={!live.open()}><If when={!waiting()} else={<Text testID={card.id + '-waiting'}
        class="text-xs text-muted-foreground">{(shown() as { error: string }).error}</Text>}>
        <Text testID={card.id + '-problem'} class="self-stretch rounded-lg bg-warning/10 px-2.5 py-1.5 text-xs
          leading-5 text-warning">{source().trim() ? (shown() as { error: string }).error : card.empty()}</Text>
      </If></If>}>
        <Figure id={card.id + (live.open() ? '-preview' : '-image')} picture={drawn()!} room={room() - 34}
          dim={live.open() && !preview().ok} />
      </If>
    </View>
    <If when={!live.open() && !shown().ok && !waiting() && source().trim()}>
      <Text testID={card.id + '-source'} class="mx-3 mb-3 rounded-lg bg-muted px-3 py-2 text-[13px]
        text-foreground" style={{ fontFamily: mono, lineHeight: 20 }}>{source()}</Text>
    </If>
  </View>
}
export const DiagramCard = (props: RichNodeViewProps) => SourceCard(props, diagramCard)
export const MathCard = (props: RichNodeViewProps) => SourceCard(props, mathCard)
// Paint inline formulas directly on native Canvas from the theme-independent frame cache on all desktop platforms,
// keeping fractional-DPI Windows/Linux and macOS Retina glyphs crisp without 1× SVG resampling.
function InlinePicture(p: { drawing: FormulaFrame }) {
  const bounds = () => p.drawing.ok ? { width: p.drawing.width, height: p.drawing.height } : {}
  return <Canvas style={bounds()} draw={ctx => {
    const m = p.drawing
    if (m.ok) mathMod!.drawMath(ctx, m.box, m.px, m.baseline, ink(look()))
  }} />
}
// A formula in a line of text, standing on the line's baseline. Pressing it opens a small editor beside it,
// whose typing goes into the formula as it is typed; Return, Escape or a press elsewhere close it.
export function MathInline(props: RichNodeViewProps): JSX.Element {
  const live = useLiveSource(props, { attr: 'tex', inline: true, clean: s => s.replace(/\s*\n\s*/g, ' ').trim() })
  const tex = live.value, size = () => prefs().fontSize
  const shown = computed(() => formulaFrame(tex(), false, size())); let input: InputRef | undefined
  const preview = computed(() => formulaFrame(live.draft(), false, size()))
  const chip = <View testID="math-inline" role={pageHooks.reading() ? 'image' : 'button'}
    accessibilityLabel={tex() || t('公式', 'Formula')}
    class={`rounded ${pageHooks.reading() ? '' : 'cursor-text'} ${props.selected || live.open() ? 'bg-primary/15' : ''}`}
    style={{ marginBottom: shown().ok ? -((shown() as { height: number }).height -
      (shown() as { baseline: number }).baseline) : 0 }}>
    <If when={shown().ok} else={<Text class={!shown().ok && (shown() as { waiting?: boolean }).waiting ? 'text-muted-foreground' : 'text-warning'} style={{ fontFamily: mono, fontSize: size() - 2 }}>
      {tex() ? `$${tex()}$` : t('公式', 'Formula')}</Text>}>
      <InlinePicture drawing={shown()} />
    </If>
  </View>
  function Keys() { live.bindKeys(); return <View /> }
  return <Popover open={live.open()} trigger={chip} placement="bottom" align="start" offset={6}
    onOpenChange={e => { if (e.open) live.begin(); else live.done() }}
    popupClass="w-[340px] gap-2 rounded-lg border border-border bg-popover p-2.5 shadow-lg"
    popupStartingClass="translate-y-1 opacity-0">
    <Keys />
    <Input testID="math-inline-input" ref={ref => { input = ref }} autoFocus autoCorrect={false}
      autoCapitalize="none" value={live.draft()} accessibilityLabel={t('行内公式', 'Inline formula')}
      placeholder={t('TeX 公式', 'TeX formula')} onChange={e => live.draft.set(e.value)}
      onSubmit={() => live.done('after')} onBlur={() => live.blurred(() => input?.focus())}
      class="h-8 rounded-md border border-foreground/18 bg-muted/55 px-2.5 text-[13px] text-foreground focus:border-primary/50"
      style={{ fontFamily: mono }} />
    <View class="min-h-[44px] items-center justify-center rounded-lg bg-muted/60 px-2 py-2">
      <If when={preview().ok} else={<Text testID="math-inline-problem" class="text-xs text-warning">
        {live.draft().trim() ? (preview() as { error: string }).error : t('输入 TeX 公式', 'Type a TeX formula')}</Text>}>
        <InlinePicture drawing={preview()} />
      </If>
    </View>
  </Popover>
}
