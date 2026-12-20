import { Image, OffscreenCanvas, Text, View, cleanup, colorScheme, computed, effect, keymap, platform, signal,
  type CanvasRenderingContext2D as Context, type JSX } from 'nsh'
import { Input, Popover, type RichEditorSession as Editor, type RichNodeViewProps } from 'nsh/base'
import { mono, prefs, t } from './commands'; import { icons, type IconName } from './icons'
import { cjkFaces, renderMathSvg } from './math'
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
let pele: Pele | undefined, loading: Promise<Pele> | undefined; const arrived = signal(0)
export function loadPele() {
  return loading ??= import('./vendor/pele.js').then(module => { pele = module; arrived.set(1); return module },
    e => { loading = undefined; arrived.set(-1); throw e })
}
// Labels are set in a face with Chinese and Latin alike, the system's own first; one without any draws in its sans.
// The list is made when it is first needed: the formulas' module, which names those faces, may still be loading.
const os = platform.os; let faces: string | undefined
const svgFamily = () => faces ??= [...cjkFaces, os === 'windows' ? 'Segoe UI' : os === 'macos' ? 'Helvetica Neue' :
  'DejaVu Sans', 'sans-serif'].join(', ')
const svgMono = os === 'windows' ? 'Consolas, Microsoft YaHei UI, monospace' : os === 'macos' ?
  'Menlo, PingFang SC, monospace' : 'DejaVu Sans Mono, Noto Sans CJK SC, monospace'
const weights = { '--pele-title-weight': '600', '--pele-heading-weight': '600', '--pele-bold-weight': '700',
  '--pele-radius': '6px' }
// Paper and ink of the two themes, with muted hues for the series a chart cycles through.
export const diagramPalettes = {
  light: { ...weights, '--pele-bg': '#FAF9F5', '--pele-fg': '#25282D', '--pele-muted': '#676C75',
    '--pele-line': '#5C626B', '--pele-surface': '#F1EFE9', '--pele-surface-alt': '#E8E5DC',
    '--pele-border': '#E4E1D8', '--pele-accent': '#4A6FA5', '--pele-critical': '#C0533F', '--pele-error': '#C0533F',
    '--pele-fg-on-light': '#25282D', '--pele-fg-on-dark': '#FFFFFF', ...series(['#5B7FB0', '#C98B4A', '#6A9F72',
      '#C46A6A', '#8C74B8', '#4E9AA3', '#B08A63', '#8E9196']) },
  dark: { ...weights, '--pele-bg': '#16181C', '--pele-fg': '#E3E5E8', '--pele-muted': '#9AA1AB',
    '--pele-line': '#9AA1AB', '--pele-surface': '#1E2126', '--pele-surface-alt': '#262A31',
    '--pele-border': '#2C3038', '--pele-accent': '#7AA2F7', '--pele-critical': '#E07A66', '--pele-error': '#E07A66',
    '--pele-fg-on-light': '#16181C', '--pele-fg-on-dark': '#F4F5F7', ...series(['#7FA3D6', '#E0A869', '#86BC8E',
      '#E08A8A', '#A994D6', '#6FBAC2', '#CBA67F', '#A9ACB2']) } }
function series(hues: string[]) { return Object.fromEntries(hues.map((hue, i) => [`--pele-series-${i + 1}`, hue])) }
const ink = (dark: boolean) => dark ? '#E3E5E8' : '#25282D'
const quoted = (family: string) => family.split(',').map(name => name.trim()).map(name =>
  /\s/.test(name) ? `"${name}"` : name).join(', ')
let ruler: Context | null | undefined; const widths = new Map<string, number>()
// Labels are measured by the platform's text engine in the family the picture names, so boxes fit their words.
function measurer(): TextMeasurer | undefined {
  if (ruler === undefined) try { ruler = new OffscreenCanvas(4, 4).getContext('2d'); ruler.font = '16px sans-serif'
    if (!(ruler.measureText('MMMM').width > 0)) ruler = null } catch { ruler = null }
  const ctx = ruler; return ctx ? { width(text, size, style) {
    const z = style & 24 ? size * 0.75 : size, key = `${style}/${z}/${text}`, known = widths.get(key)
    // Measured sixteen times as large: the text engine answers in whole points.
    if (known != null) return known; ctx.font = `${style & 2 ? 'italic ' : ''}${style & 1 ? '700 ' : ''}${z * 16}px ` +
      quoted(style & 4 ? svgMono : svgFamily()); const width = ctx.measureText(text).width / 16
    if (widths.size > 8192) widths.clear(); widths.set(key, width); return width
  } } : undefined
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
// root is that many points wide and high, over the view box it was drawn in.
export function concreteSvg(svg: string, dark: boolean, size?: { width: number; height: number }) {
  const close = svg.indexOf('>'); if (!svg.startsWith('<svg') || close < 0) return
  const head = svg.slice(0, close + 1), vars = new Map<string, string>(Object.entries(diagramPalettes[dark ?
    'dark' : 'light'])), declared = / style="([^"]*)"/.exec(head)?.[1] ?? '', own: Record<string, string> = {}
  for (const decl of declared.split(';')) { const at = decl.indexOf(':'); if (at < 0) continue
    const name = decl.slice(0, at).trim(), value = decl.slice(at + 1).trim()
    if (name.startsWith('--')) vars.set(name, expand(value, vars, dark)); else own[name] = value }
  const family = expand(own['font-family'] ?? '', vars, dark) || svgFamily()
  const px = /([\d.]+)px/.exec(own.font ?? '')?.[1] ?? '16', color = expand(own.color ?? '', vars, dark) || ink(dark)
  let root = expand(head.replace(/ style="[^"]*"/, ''), vars, dark).replace(/\s(on[\w-]*)="[^"]*"/gi, '')
    .replace(/>$/, ` font-family="${family.replace(/"/g, "'")}" font-size="${px}" color="${color}">`)
  if (size) { const box = /\sviewBox="[^"]*"/.test(root) ? '' : ` viewBox="0 0 ${size.width} ${size.height}"`
    root = root.replace(/\s(?:width|height)="[^"]*"/g, '').replace(/^<svg\b/,
      `<svg width="${size.width}" height="${size.height}"${box}`) }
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
export function renderMermaidSvg(source: string, dark = false, idPrefix = 'pele'): Drawn {
  const key = `${+dark}${idPrefix}\n${source}`, known = drawings.get(key); if (known) return known
  const result = drawDiagram(source, dark, idPrefix); return result.ok === false && result.waiting ? result :
    drawings.set(key, result)
}
function drawDiagram(source: string, dark: boolean, idPrefix: string): Drawn {
  if (!source.trim()) return { ok: false, error: t('图表是空的', 'The diagram is empty') }
  if (bytes(source) > DIAGRAM_SOURCE_LIMIT)
    return { ok: false, error: t('图表源码超过 32 KiB', 'The diagram source is over 32 KiB') }
  if (!pele) { const state = arrived(); if (state >= 0) loadPele().catch(() => {})
    return state < 0 ? { ok: false, error: t('图表引擎无法载入', 'The diagram engine cannot be loaded') } :
      { ok: false, waiting: true, error: t('正在准备图表…', 'Preparing the diagram…') } }
  try { const out = pele.render(source, { measurer: measurer(), fontFamily: svgFamily(), fontFamilyMono: svgMono,
      idPrefix, images: false, links: false, responsive: false, limit: DIAGRAM_SOURCE_LIMIT, outputLimit: 4 << 20 })
    if (!(out.width > 0 && out.height > 0) || out.width > DIAGRAM_SIZE_LIMIT || out.height > DIAGRAM_SIZE_LIMIT)
      return { ok: false, error: t('图表超过 4096 × 4096', 'The diagram is larger than 4096 × 4096') }
    const width = Math.ceil(out.width), height = Math.ceil(out.height)
    const svg = concreteSvg(out.svg, dark, { width, height })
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
// Formulas for the page: the paper's ink at the size of the text around them. Recent ones are kept.
export const FORMULA_CACHE = 96, FORMULA_CACHE_BYTES = 2 << 20
export const formulas = new Recent<ReturnType<typeof renderMathSvg>>(FORMULA_CACHE, FORMULA_CACHE_BYTES, weight)
export function formula(tex: string, display: boolean, dark: boolean, size: number) {
  const key = `${+display}${+dark}${size}\n${tex}`
  return formulas.get(key) ?? formulas.set(key, renderMathSvg(tex, display, { ink: ink(dark) }, size))
}
// A node view is given an editor object of its own, so a document is known by a key: its session is bound to
// it, and its cards' extensions carry it in their options.
const keys = new WeakMap<Editor, string>(); let made = 0
export const documentKey = () => `doc-${++made}`
export const bindDocument = (editor: Editor, key: string) => { keys.set(editor, key) }
const keyOf = (props: RichNodeViewProps) => String((props.extension.options as { doc?: unknown })?.doc ?? '')
// A card that is open keeps its text out of the document until it is done. A snapshot (saving, switching to
// the source, exporting) takes that text in first, and so does a card that goes away while it is open, so
// nothing typed there is ever left behind.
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
// commit in the same turn (a field's blur, then Done) would otherwise put the same text in again, as a change.
function stored(props: RichNodeViewProps, attr: string) {
  const pos = props.getPos(); return pos == null ? undefined : String(props.editor.nodeAt(pos)?.attrs?.[attr] ?? '')
}
const press = 'cursor-pointer rounded-lg transition duration-[130ms] focus-visible:ring-2 focus-visible:ring-primary/45'
function Button(p: { id: string; label: string; icon?: IconName; primary?: boolean; onPress: () => void }) {
  return <View testID={p.id} role="button" accessibilityLabel={p.label} onPress={() => p.onPress()}
    class={`h-7 flex-row items-center gap-1.5 px-2.5 active:scale-[0.96] ${press}
      ${p.primary ? 'bg-foreground hover:opacity-90' : 'hover:bg-accent'}`}>
    <If when={p.icon}><Image src={icons[p.icon!]} class={`size-3.5 ${p.primary ? 'tint-background' :
      'tint-muted-foreground'}`} /></If>
    <Text class={`text-xs font-medium ${p.primary ? 'text-background' : 'text-muted-foreground'}`}>{p.label}</Text>
  </View>
}
type Picture = { ok: true; url: string; width: number; height: number; label: string; baseline?: number } |
  { ok: false; error: string; waiting?: boolean }
type Card = { id: 'diagram' | 'math'; attr: 'source' | 'tex'; title: () => string; empty: () => string
  draw: (source: string, dark: boolean) => Picture }
const diagramCard: Card = { id: 'diagram', attr: 'source', title: () => t('图表', 'Diagram'),
  empty: () => t('输入 Mermaid 或 Pele 源码，例如 flowchart LR', 'Type Mermaid or Pele source, such as flowchart LR'),
  draw(source, dark) { const d = renderMermaidSvg(source, dark)
    return d.ok ? { ok: true, url: svgUrl(d.svg), width: d.width, height: d.height, label: kindLabel(d.kind) } : d } }
const mathCard: Card = { id: 'math', attr: 'tex', title: () => t('公式', 'Formula'),
  empty: () => t('输入 TeX 公式，例如 E = mc^2', 'Type a TeX formula, such as E = mc^2'),
  draw(tex, dark) { const m = formula(tex, true, dark, Math.round(prefs().fontSize * 1.12))
    return m.ok ? { ok: true, url: svgUrl(m.svg), width: m.width, height: m.height, label: 'TeX' } : m } }
function Figure(p: { picture: Picture; room: number; id: string; dim?: boolean }) {
  const scale = () => p.picture.ok ? Math.min(1, Math.max(40, p.room) / p.picture.width) : 1
  return <If when={p.picture.ok}>
    <Image testID={p.id} src={(p.picture as { url: string }).url}
      accessibilityLabel={(p.picture as { label: string }).label}
      style={{ width: (p.picture as { width: number }).width * scale(),
        height: (p.picture as { height: number }).height * scale(), opacity: p.dim ? 0.45 : 1 }} />
  </If>
}
// A diagram or a display formula as a card of the page. Pressing it opens its source in place with a preview
// that follows the typing; Done, Escape or Mod+Enter put the source back into the document as one change.
function SourceCard(props: RichNodeViewProps, card: Card) {
  const source = () => String(props.node.attrs[card.attr] ?? '')
  const dark = () => colorScheme() === 'dark', open = signal(claim(props, source()))
  const draft = signal(source()), room = signal(0)
  const shown = computed(() => card.draw(source(), dark()))
  const waiting = () => { const now = shown(); return !now.ok && !!now.waiting }
  const preview = signal<Picture>(shown()), good = signal<Picture | undefined>(shown().ok ? shown() : undefined)
  let timer: ReturnType<typeof setTimeout> | undefined, fine = true; cleanup(() => clearTimeout(timer))
  // The preview follows the typing a moment later; while the source is broken it checks again sooner.
  effect(() => { const text = draft(), theme = dark(); if (!open()) return; clearTimeout(timer)
    timer = setTimeout(() => { const next = card.draw(text, theme); fine = next.ok; preview.set(next)
      if (next.ok) good.set(next) }, fine ? 220 : 120) })
  const clean = (text: string) => text.replace(/\s+$/, '')
  // What is typed goes in while the card is open: on Done, and before anything reads the document.
  function keep() { const next = clean(draft()), now = stored(props, card.attr)
    if (open() && next && now != null && next !== now) props.updateAttributes({ [card.attr]: next }) }
  function begin() {
    draft.set(source()); preview.set(shown()); good.set(shown().ok ? shown() : undefined); open.set(true) }
  function done() { if (!open()) return; const next = clean(draft())
    if (props.getPos() != null) { if (next) keep(); else props.deleteNode() }
    open.set(false); props.editor.focus()
  } holdDraft(keyOf(props), keep)
  function Editing() {
    keymap.bind({ escape: done, 'mod+enter': done }, { scope: 'app', when: 'always', overFocused: true })
    const picture = () => preview().ok ? preview() : good()
    return <View class="gap-2.5 p-3">
      <View class="flex-row items-center justify-between px-0.5">
        <Text class="text-[11px] text-muted-foreground">{card.title()} · {t('编辑源码', 'Source')}</Text>
        <Text class="text-[11px] text-muted-foreground">{keymap.label('mod+enter')} {t('完成', 'Done')}</Text>
      </View>
      <Input testID={card.id + '-input'} multiline autoFocus autoCorrect={false} autoCapitalize="none"
        value={draft()} placeholder={card.empty()} accessibilityLabel={card.title()}
        onChange={e => draft.set(e.value)} onBlur={keep}
        class="min-h-[88px] rounded-lg border border-input bg-card px-3 py-2 text-[13px] text-foreground"
        style={{ fontFamily: mono, lineHeight: 20 }} />
      <If when={!preview().ok && draft().trim()}>
        <Text testID={card.id + '-problem'} role="alert"
          class="rounded-lg bg-warning/10 px-2.5 py-1.5 text-xs leading-5 text-warning">
          {(preview() as { error: string }).error}</Text>
      </If>
      <If when={picture()}>
        <View class="items-center py-1"><Figure id={card.id + '-preview'} picture={picture()!}
          room={room() - 32} dim={!preview().ok} /></View>
      </If>
      <View class="flex-row justify-end">
        <Button id={card.id + '-done'} primary label={t('完成', 'Done')} onPress={done} />
      </View>
    </View>
  }
  return <View testID={card.id + '-card'} onLayout={e => room.set(e.bounds.size.width)}
    class={`group my-2.5 rounded-lg border transition duration-150 ${open() ? 'border-primary/50 bg-card' :
      props.selected ? 'border-primary/40' : card.id === 'math' ? 'border-transparent hover:border-border' :
      'border-border'}`}>
    <If when={open()} else={<View>
      <View testID={card.id + '-view'} role="button"
        accessibilityLabel={shown().ok ? (shown() as { label: string }).label : card.title()} onPress={begin}
        class={`min-h-[44px] cursor-pointer items-center justify-center px-4
          ${card.id === 'math' ? 'py-2' : 'py-4'}`}>
        <If when={shown().ok} else={<If when={!waiting()} else={<Text testID={card.id + '-waiting'}
          class="text-xs text-muted-foreground">{(shown() as { error: string }).error}</Text>}>
          <Text testID={card.id + '-problem'} class="self-stretch rounded-lg bg-warning/10 px-2.5 py-1.5 text-xs
            leading-5 text-warning">{source().trim() ? (shown() as { error: string }).error : card.empty()}</Text>
        </If>}>
          <Figure id={card.id + '-image'} picture={shown()} room={room() - 34} />
        </If>
      </View>
      <If when={!shown().ok && !waiting() && source().trim()}>
        <Text testID={card.id + '-source'} class="mx-3 mb-3 rounded-lg bg-muted px-3 py-2 text-[13px]
          text-foreground" style={{ fontFamily: mono, lineHeight: 20 }}>{source()}</Text>
      </If>
      <View class={`absolute right-2 top-2 flex-row items-center gap-0.5 rounded-lg border border-border
        bg-popover/90 pl-2 transition duration-150 ${props.selected ? 'opacity-100' :
        'opacity-0 group-hover:opacity-100'}`}>
        <Text class="text-[11px] text-muted-foreground">{shown().ok ? (shown() as { label: string }).label :
          card.title()}</Text>
        <Button id={card.id + '-edit'} icon="pencil" label={t('编辑', 'Edit')} onPress={begin} />
      </View>
    </View>}><Editing /></If>
  </View>
}
export const DiagramCard = (props: RichNodeViewProps) => SourceCard(props, diagramCard)
export const MathCard = (props: RichNodeViewProps) => SourceCard(props, mathCard)
// A formula in a line of text, standing on the line's baseline. Pressing it opens a small editor beside it.
export function MathInline(props: RichNodeViewProps): JSX.Element {
  const tex = () => String(props.node.attrs.tex ?? '')
  const dark = () => colorScheme() === 'dark', size = () => prefs().fontSize
  const shown = computed(() => formula(tex(), false, dark(), size()))
  const open = signal(claim(props, tex())), draft = signal(tex())
  const preview = computed(() => formula(draft(), false, dark(), size()))
  const clean = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim()
  function keep() { const next = clean(draft()), now = stored(props, 'tex')
    if (open() && next && now != null && next !== now) props.updateAttributes({ tex: next }) }
  function done() { if (!open()) return; const next = clean(draft())
    if (props.getPos() != null) { if (next) keep(); else props.deleteNode() }
    open.set(false); props.editor.focus()
  } holdDraft(keyOf(props), keep)
  const chip = <View testID="math-inline" role="button" accessibilityLabel={tex() || t('公式', 'Formula')}
    class={`cursor-pointer rounded ${props.selected || open() ? 'bg-primary/15' : ''}`}
    style={{ marginBottom: shown().ok ? -((shown() as { height: number }).height -
      (shown() as { baseline: number }).baseline) : 0 }}>
    <If when={shown().ok} else={<Text class="text-warning" style={{ fontFamily: mono, fontSize: size() - 2 }}>
      {tex() ? `$${tex()}$` : t('公式', 'Formula')}</Text>}>
      <Image src={shown().ok ? svgUrl((shown() as { svg: string }).svg) : ''} style={{
        width: (shown() as { width: number }).width, height: (shown() as { height: number }).height }} />
    </If>
  </View>
  return <Popover open={open()} trigger={chip} placement="bottom" align="start" offset={6}
    onOpenChange={e => { if (e.open) { draft.set(tex()); open.set(true) } else done() }}
    popupClass="w-[340px] gap-2 rounded-lg border border-border bg-popover p-2.5 shadow-lg"
    popupStartingClass="translate-y-1 opacity-0">
    <Input testID="math-inline-input" autoFocus autoCorrect={false} autoCapitalize="none" value={draft()}
      accessibilityLabel={t('行内公式', 'Inline formula')} placeholder={t('TeX 公式', 'TeX formula')}
      onChange={e => draft.set(e.value)} onSubmit={done} onBlur={keep}
      class="h-8 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground"
      style={{ fontFamily: mono }} />
    <View class="min-h-[44px] items-center justify-center rounded-lg bg-muted/60 px-2 py-2">
      <If when={preview().ok} else={<Text testID="math-inline-problem" class="text-xs text-warning">
        {draft().trim() ? (preview() as { error: string }).error : t('输入 TeX 公式', 'Type a TeX formula')}</Text>}>
        <Image src={preview().ok ? svgUrl((preview() as { svg: string }).svg) : ''} style={{
          width: (preview() as { width: number }).width, height: (preview() as { height: number }).height }} />
      </If>
    </View>
    <View class="flex-row items-center justify-between">
      <Text class="text-[11px] text-muted-foreground">{t('回车完成', 'Enter to finish')}</Text>
      <Button id="math-inline-done" primary label={t('完成', 'Done')} onPress={done} />
    </View>
  </Popover>
}
