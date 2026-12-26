import { Buffer } from 'buffer'; import { mkdir, readFile, stat, unlink, writeFile } from 'fs/promises'
import { isAbsolute, join } from 'path'; import process from 'process'; import { fileURLToPath } from 'url'
import { OffscreenCanvas, platform, type CanvasRenderingContext2D as Context } from 'nsh'
import type { RichNodeJSON as Node } from 'nsh/base'
import { bodyFont, headingFont, monoFont, t, type ExportPageSize } from './commands'
import { canvasFontList } from './fonts'
import { DIAGRAMS_PER_DOCUMENT, loadPele, renderMermaidSvg } from './diagram'; import { local, uniqueId } from './disk'
import { BLOCK_LIMIT, codeColors, codeInk, languageLabel, tokenize, type Kind } from './highlight'
import { drawMath, layoutMath, type MathBox } from './math'; import { plainNotes } from './notes'
import { headingOf, plainToc, titlesOf } from './toc'
import { type Look, type TemplateId } from './themes'
// A document laid out on paper and drawn on a canvas: the pages of a PDF, or one long picture. Text wraps by
// the platform's own measures, CJK at any character and other scripts at spaces, with punctuation kept off the
// edge it may not stand at. A heading stays with what follows it, and a paragraph leaves no single line alone
// at the foot of a page or the top of the next.
export type Card = { outer: string; inset: number; radius: number; band: number }
export type Sheet = { width: number; height: number; top: number; right: number; bottom: number; left: number
  size: number; paper: string; card?: Card }
export const A4: Sheet = { width: 595, height: 842, top: 62, right: 64, bottom: 64, left: 64, size: 10.5,
  paper: '#FFFFFF' }
export const LETTER: Sheet = { width: 612, height: 792, top: 62, right: 64, bottom: 64, left: 64, size: 10.5,
  paper: '#FFFFFF' }
export const LONG: Sheet = { width: 780, height: 8192, top: 54, right: 58, bottom: 54, left: 58, size: 14.5,
  paper: '#FAF9F5' }
export const PAGE_LIMIT = 60, IMAGE_LIMIT = 16 << 20, IMAGES_LIMIT = 64 << 20, IMAGES_PER_DOCUMENT = 32, CANVAS_EDGE = 16384
export const yieldTurn = () => new Promise<void>(resolve => setTimeout(resolve, 0))
// A skin is the inks a page is laid out and painted in, and a few habits of the template that wears it: whether its
// headings are serif, how they are ruled, how tight the lines run, how a code block is framed and labeled. The
// page being laid out and painted takes one skin; nothing waits between its layout and its painting.
export type Skin = { ink: string; muted: string; quiet: string; soft: string; chip: string; border: string
  rule: string; link: string; marker: string; warning: string; box: string; code: string; text: string
  check: string; tick: string; bar: string; paper: string
  // Headings' ink, the accent of rules and badges, a table head's fill, a code block's fill (none: outlined only).
  head: string; accent: string; th: string; fill: string | null
  serif: boolean; look: Look
  // Room between blocks, the lines' height as a multiple of the text, the rule under a title (a hairline, a heavy
  // accent line, or a hairline with a short accent tab), the language label (quiet or a pill), full-width tables,
  // outlined code and a running header.
  air: number; lh: number; h1: 'hair' | 'accent' | 'tab'; badge: 'quiet' | 'pill'; wide: boolean; outline: boolean
  running: boolean }
// The inks of warm paper, and of the night page a long picture may follow the editor onto.
export const day: Skin = { ink: '#25282D', muted: '#676C75', quiet: '#565B63', soft: '#F1EFE9', chip: '#ECE9E1',
  border: '#DDD9CF', rule: '#D6D2C7', link: '#3B62A3', marker: '#F3E4A4', warning: '#B86E12', box: '#A3A7AD',
  code: '#3A3F47', text: '#33383F', check: '#4A6FA5', tick: '#FFFFFF', bar: 'rgba(74, 111, 165, 0.5)',
  paper: '#FAF9F5', head: '#25282D', accent: '#4A6FA5', th: '#F1EFE9', fill: '#F1EFE9', serif: false, look: 'light',
  air: 1, lh: 1.7, h1: 'hair', badge: 'quiet', wide: false, outline: false, running: false }
export const night: Skin = { ink: '#E3E5E8', muted: '#9AA1AB', quiet: '#B9BEC6', soft: '#1F2227',
  chip: '#282C33', border: '#2F333B', rule: '#343943', link: '#7AA2F7', marker: '#5A4A20', warning: '#F0B45A',
  box: '#6B717A', code: '#D5D9DF', text: '#D0D4DA', check: '#7AA2F7', tick: '#16181C',
  bar: 'rgba(122, 162, 247, 0.5)', paper: '#16181C', head: '#E3E5E8', accent: '#7AA2F7', th: '#1F2227',
  fill: '#1F2227', serif: false, look: 'dark', air: 1, lh: 1.7, h1: 'hair', badge: 'quiet', wide: false,
  outline: false, running: false }
let skin: Skin = day
let { ink, muted, quiet, chip, border, rule, link, marker, warning, box } = day
function inks(next: Skin) { skin = next; ({ ink, muted, quiet, chip, border, rule, link, marker, warning,
  box } = next) }
const inkset = () => skin
// Lays out and paints in the skin of a template, or in the inks of the night page while `dim`, and gives the
// paper its own back after.
export function inInks<T>(dim: boolean | Skin, work: () => T) {
  inks(dim === true ? night : dim === false ? day : dim); try { return work() } finally { inks(day) } }
const os = platform.os
// The faces Preferences chose for the body, the headings and code, normalized for Canvas2D (multi-word names quoted,
// `system-ui`/`ui-monospace` expanded, and the platform's CJK/emoji fallbacks appended).
const ended = new Map<string, string>()
const ending = (list: string, mono = false) => {
  const key = (mono ? 'm:' : 's:') + list, hit = ended.get(key)
  if (hit) return hit
  if (ended.size > 24) ended.clear()
  const full = canvasFontList(list, os, mono, true)
  ended.set(key, full); return full
}
const sans = () => ending(bodyFont(), false), fixed = () => ending(monoFont(), true), roman = () => ending(headingFont(), false)
type Face = { size: number; weight?: number; italic?: boolean; mono?: boolean; serif?: boolean }
const fontOf = (f: Face) => `${f.italic ? 'italic ' : ''}${f.weight ? f.weight + ' ' : ''}${+f.size.toFixed(2)}px ` +
  (f.mono ? fixed() : f.serif ? roman() : sans())
const wide = (c: number) => c >= 0x1100 && (c <= 0x115f || c >= 0x2e80 && c <= 0xa4cf || c >= 0xac00 &&
  c <= 0xd7a3 || c >= 0xf900 && c <= 0xfaff || c >= 0xfe30 && c <= 0xfe4f || c >= 0xff00 && c <= 0xff60 ||
  c >= 0xffe0 && c <= 0xffe6 || c >= 0x1f000 && c <= 0x1faff || c >= 0x20000 && c <= 0x3fffd)
function guess(text: string, f: Face) { let w = 0
  for (const ch of text) w += f.size * (wide(ch.codePointAt(0)!) ? 1 : f.mono ? 0.55 : ch === ' ' ? 0.27 :
    /[A-Z]/.test(ch) ? 0.64 : /[mwMW]/.test(ch) ? 0.8 : /[ilj.,;:!'|]/.test(ch) ? 0.26 : 0.52)
  return w * (f.weight ? 1.04 : 1) }
let ruler: Context | null | undefined; const widths = new Map<string, number>()
// Advances come from the platform's text engine, so lines break where the drawn text ends. It answers in whole
// points, so text is measured sixteen times as large. Without one (a headless test) advances are estimated
// from the kinds of characters.
export function measure(text: string, f: Face) {
  const font = fontOf(f), key = font + '\u0000' + text, known = widths.get(key); if (known != null) return known
  if (ruler === undefined) try { ruler = new OffscreenCanvas(4, 4).getContext('2d'); ruler.font = '16px sans-serif'
    if (!(ruler.measureText('MMMM').width > 0)) ruler = null } catch { ruler = null }
  let w = 0; if (ruler) { ruler.font = fontOf({ ...f, size: f.size * 16 }); w = ruler.measureText(text).width / 16 }
  if (!(w > 0) && text) w = guess(text, f); if (widths.size > 40000) widths.clear(); widths.set(key, w); return w
}
type Style = { face: Face; color: string; back?: string; under?: boolean; strike?: boolean }
// `to` is where it leads and `at` the name it is led to by.
type Atom = { w: number; text?: string; style?: Style; math?: MathBox; ink?: string; space?: boolean; wide?: boolean
  to?: string; at?: string; brk?: boolean; hard?: boolean; lead?: number; back?: number }
type Line = { atoms: Atom[]; w: number; above: number; below: number; more?: boolean }
export type Frame = { id: number; kind: 'quote' | 'code'; left: number; width: number; label?: string }
export type Slab = { h: number; gap: number; frames: Frame[]; keep?: boolean; starts?: number[]; ends?: number[]
  header?: Slab; paint: (ctx: Context, x: number, y: number) => void }
type Marker = (ctx: Context, x: number, baseline: number) => void
type Env = { left: number; width: number; frames: Frame[]; color: string; depth: number; tight?: boolean
  marker?: Marker }
export type Figure = { path: string; width: number; height: number }
export type Picture = Figure & { mime: string; bytes: Uint8Array }
export type Assets = { diagrams: Map<string, Figure | string>; images: Map<string, Picture>; files: string[]
  skipped: number }
const noStart = new Set([...'，。、；：！？）」』》】〕〉’”…—·%,.;:!?)]}'])
const noEnd = new Set([...'（「『《【〔〈‘“([{'])
const cjk = '\\u1100-\\u115f\\u2e80-\\ua4cf\\uac00-\\ud7a3\\uf900-\\ufaff\\ufe30-\\ufe4f\\uff00-\\uff60\\uffe0-\\uffe6'
const pict = '\\u{1F000}-\\u{1FAFF}\\u2600-\\u27bf\\u2b00-\\u2bff', tone = '(?:\\ufe0f|[\\u{1F3FB}-\\u{1F3FF}])?'
const glyph = new RegExp(`(\\s+)|([${cjk}\\u{20000}-\\u{3FFFD}]|[\\u{1F1E6}-\\u{1F1FF}]{2}|[${pict}]${tone}` +
  `(?:\\u200d[${pict}]${tone})*)|([^\\s${cjk}${pict}\\u{1F1E6}-\\u{1F1FF}\\u{20000}-\\u{3FFFD}]+)|([\\s\\S])`, 'gu')
// What a page says and where it leads, noted while it is painted: a PDF carries it over the picture, unseen, so its
// text can be chosen and its links followed. A run is the text of one face on one line, in the pieces a reader takes
// it in, each with its width as a share of the size; `w` is the room the line gives it, where that is not their sum.
export type Run = { x: number; y: number; size: number; w: number; parts: [string, number][] }
export type Area = { x: number; y: number; w: number; h: number; to: string }
export type Layer = { runs: Run[]; areas: Area[]; spots: Map<string, number> }
let layer: Layer | undefined
const pieces = new RegExp(`[\\u{1F1E6}-\\u{1F1FF}]{2}|[${pict}]${tone}(?:\\u200d[${pict}]${tone})*|` +
  '[\\s\\S]\\p{M}{0,16}', 'gu')
function say(text: string, x: number, y: number, face: Face, w = 0) { if (!layer || !text) return
  const parts = (text.match(pieces) ?? []).map((c): [string, number] => [c, measure(c, face) / face.size])
  layer.runs.push({ x, y, size: face.size, w, parts }) }
const spot = (name: string, y: number) => { if (!layer?.spots.has(name)) layer?.spots.set(name, y) }
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
const kinds = Object.keys(codeColors) as Kind[]
// Where a local picture is: a path, or a file URL. Network and shared-drive places are none.
export function picturePath(src: string) {
  if (/^file:/i.test(src)) try { const path = fileURLToPath(src); return local(path) ? path : undefined } catch {
    return undefined }; return isAbsolute(src) && local(src) ? src : undefined
}
const tag = (b: Uint8Array, at: number, text: string) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0))
const le = (b: Uint8Array, at: number, n: number) => {
  let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + b[at + i]; return v }
// The kind and size of a PNG, JPEG, GIF or WebP picture, read from its header.
export function pictureSize(b: Uint8Array) {
  if (b[0] === 0x89 && b[1] === 0x50 && b.length > 24) return { mime: 'image/png',
    width: (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0,
    height: (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0 }
  if (tag(b, 0, 'GIF8') && b.length > 10) return { mime: 'image/gif', width: le(b, 6, 2), height: le(b, 8, 2) }
  if (tag(b, 0, 'RIFF') && tag(b, 8, 'WEBP') && b.length > 30) {
    if (tag(b, 12, 'VP8 ') && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a)
      return { mime: 'image/webp', width: le(b, 26, 2) & 0x3fff, height: le(b, 28, 2) & 0x3fff }
    if (tag(b, 12, 'VP8L') && b[20] === 0x2f) { const bits = le(b, 21, 4)
      return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: (bits / 0x4000 & 0x3fff) + 1 } }
    if (tag(b, 12, 'VP8X')) return { mime: 'image/webp', width: le(b, 24, 3) + 1, height: le(b, 27, 3) + 1 }
    return
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return
  for (let at = 2; at + 9 < b.length;) { if (b[at] !== 0xff) { at++; continue }; const m = b[at + 1]
    if (m === 0xff) { at++; continue }; if (m === 0xda || m === 0xd9) return
    if (m === 0xd8 || m === 0x01 || m >= 0xd0 && m <= 0xd7) { at += 2; continue }
    const size = b[at + 2] << 8 | b[at + 3]
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { mime: 'image/jpeg', height: b[at + 5] << 8 | b[at + 6], width: b[at + 7] << 8 | b[at + 8] }
    at += 2 + size }
}
function walk(nodes: Node[] | undefined, visit: (n: Node) => void) { for (const n of nodes ?? []) {
  visit(n); walk(n.content, visit) } }
// The local pictures a document shows that an export could carry, counted before anything is read.
export function localPictures(nodes: Node[]) { const found = new Set<string>()
  walk(nodes, n => { const src = String(n.attrs?.src ?? ''); if (n.type === 'image' &&
    (picturePath(src) || /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(src))) found.add(src) }); return found
}
// What the pages draw besides text: each diagram as a picture file, and the local pictures when they are to
// be carried. Files written here go when the export is done (`releaseAssets`).
export async function prepareAssets(nodes: Node[], embed: boolean, files = true,
  dim: boolean | Look = false, svgScale = 1, alive = () => true): Promise<Assets> {
  const assets: Assets = { diagrams: new Map(), images: new Map(), files: [], skipped: 0 }
  const base = process.cacheDir ?? process.dataDir, dir = files && base ? join(base, 'export') : '', run = uniqueId()
  if (dir) await mkdir(dir, { recursive: true }).catch(() => {}); let n = 0
  const keep = async (data: string | Uint8Array, kind: string) => { if (!dir) return ''
    const path = join(dir, `${run}-${n++}.${kind}`); await writeFile(path, data); assets.files.push(path); return path }
  const sources: string[] = []; walk(nodes, node => { const s = String(node.attrs?.source ?? '')
    if (node.type === 'diagram' && !sources.includes(s)) sources.push(s) })
  if (sources.length) await loadPele().catch(() => {})
  for (const [i, source] of sources.entries()) {
    if (!alive()) throw new Cancelled()
    if (i > 0) await yieldTurn()
    const drawn = i < DIAGRAMS_PER_DOCUMENT ?
      renderMermaidSvg(source, dim, 'pele', svgScale) : { ok: false as const, error: t('超出每篇 32 张图表的上限',
        'Over the 32 diagrams a document may draw') }
    if (!drawn.ok) { assets.diagrams.set(source, drawn.error); continue }
    const path = await keep(drawn.svg, 'svg').catch(() => '')
    assets.diagrams.set(source, path ? { path, width: drawn.width, height: drawn.height } :
      t('无法写入临时图片', 'Cannot write a temporary picture')) }
  if (!embed) return assets; let budget = IMAGES_LIMIT
  for (const src of localPictures(nodes)) {
    if (!alive()) throw new Cancelled()
    if (assets.images.size >= IMAGES_PER_DOCUMENT) { assets.skipped++; continue }
    try { const path = picturePath(src), data = /^data:/i.test(src) ? src.slice(src.indexOf(',') + 1) : ''
      const size = path ? (await stat(path)).size : data.length * 0.75
      if (size > IMAGE_LIMIT || size > budget) { assets.skipped++; continue }
      const bytes = path ? new Uint8Array(await readFile(path)) : new Uint8Array(Buffer.from(data, 'base64'))
      const found = pictureSize(bytes); if (!found || !found.width || !found.height) { assets.skipped++; continue }
      budget -= bytes.length; const file = path ?? await keep(bytes, found.mime.slice(6).replace('jpeg', 'jpg'))
      assets.images.set(src, { ...found, path: file, bytes })
    } catch { assets.skipped++ } }
  return assets
}
export const releaseAssets = (assets: Assets) => Promise.all(assets.files.map(path => unlink(path).catch(() => {})))
export function layout(nodes: Node[], sheet: Sheet, assets: Assets) { const titles = titlesOf(nodes)
  nodes = plainNotes(plainToc(nodes)); let headings = 0
  const S = sheet.size, room = sheet.height - sheet.top - sheet.bottom, slabs: Slab[] = []
  const air = skin.air, LH = S * skin.lh
  let pending = 0, frames = 0, omitted = 0; const styles = new Map<string, Style>()
  function add(slab: Omit<Slab, 'gap'>, top: number) {
    slabs.push({ ...slab, gap: slabs.length ? Math.max(pending, top * air) : 0 }); pending = 0; return slabs.at(-1)!
  } const after = (bottom: number) => { pending = Math.max(pending, bottom * air) }
  function styleOf(marks: Node['marks'], face: Face, color: string): Style {
    const on = (type: string) => marks?.some(m => m.type === type), code = on('code')
    const key = `${face.size}/${face.weight}/${+!!face.serif}/${color}/` + (marks ?? []).map(m => m.type).sort().join()
    let style = styles.get(key); if (style) return style
    style = { face: { size: code ? face.size * 0.88 : face.size, weight: on('bold') ? 700 : face.weight,
      italic: on('italic') || face.italic, mono: code, serif: !code && face.serif },
      color: on('link') ? link : code ? inkset().code : color,
      back: code ? chip : on('highlight') ? marker : undefined, under: on('underline') || on('link'),
      strike: on('strike') }; styles.set(key, style); return style
  }
  // Where a piece of the line leads: an address for the system's browser, or a place of these pages.
  function leads(marks: Node['marks']) { const go = marks?.find(m => m.type === 'goto')?.attrs
    const href = String(marks?.find(m => m.type === 'link')?.attrs?.href ?? '').trim()
    const found = href[0] === '#' ? headingOf(titles, href.slice(1)) : -1
    return { at: go?.at as string | undefined, to: (go?.to as string | undefined) ??
      (found >= 0 ? 'h-' + found : /^(?:https?|mailto):/i.test(href) ? href : undefined) } }
  // Inline content as atoms, each a run of text that may not be broken, with the places a line may end.
  function atoms(content: Node[], face: Face, color: string): Atom[] {
    const out: Atom[] = []
    for (let n of content) { if (n.type === 'hardBreak') { out.push({ w: 0, hard: true }); continue }
      if (n.type === 'mathInline') { const tex = String(n.attrs?.tex ?? ''), set = layoutMath(tex, false, face.size)
        if (set.ok) { out.push({ w: set.box.w + 2, math: set.box, ink: color, lead: 1, text: `$${tex}$`,
          ...leads(n.marks) }); continue }
        n = { type: 'text', text: `$${tex}$`, marks: [...n.marks ?? [], { type: 'code' }] } }
      // The way back from a note: an arrow drawn as lines, which no face has to hold.
      if (n.type === 'noteBack') { out.push({ w: face.size * 1.25, back: face.size, ink: muted, lead: face.size * 0.3,
        wide: true, to: String(n.attrs?.to ?? '') }); continue }
      if (n.type === 'image') { const alt = String(n.attrs?.alt ?? '') || t('图片', 'Image')
        const style = styleOf([], { ...face, italic: true }, muted)
        out.push({ w: measure(`▧ ${alt}`, style.face), text: `▧ ${alt}`, style, ...leads(n.marks) }); continue }
      if (n.text == null) continue; const style = styleOf(n.marks, face, color), pad = style.face.mono ? 2.2 : 0
      const first = out.length, way = n.marks?.length ? leads(n.marks) : undefined
      for (const [all, space, broad, word] of n.text.matchAll(glyph)) {
        if (space) { const text = space.replace(/[\t\r\n]/g, ' '); out.push({ w: measure(text, style.face), text,
          style, space: true, to: way?.to }); continue }
        out.push({ w: measure(all, style.face), text: all, style, wide: !!broad || !word && !space, ...way }) }
      if (pad && out.length > first) { out[first].lead = pad; out[first].w += pad; out[out.length - 1].w += pad }
    }
    for (let i = 1; i < out.length; i++) { const a = out[i], p = out[i - 1]
      a.brk = !a.space && !a.hard && (p.space || p.hard || (a.wide || p.wide || !!a.math || !!p.math) &&
        !noStart.has(a.text?.[0] ?? '') && !noEnd.has(p.text?.at(-1) ?? '')) }
    return out
  }
  // A run too wide for any line is cut where it reaches the edge.
  function fit(list: Atom[], avail: number) { return list.flatMap(a => {
    if (a.w <= avail || !a.text || a.space || a.math) return [a]; const parts: Atom[] = []; let text = '', w = 0
    for (const ch of a.text) { const step = measure(ch, a.style!.face)
      if (text && w + step > avail) {
        parts.push({ ...a, text, w, brk: parts.length ? true : a.brk }); text = ''; w = 0 }
      text += ch; w += step }; parts.push({ ...a, text, w, brk: parts.length ? true : a.brk })
    return parts }) }
  function lines(list: Atom[], avail: number, face: Face, lh: number): Line[] {
    const out: Line[] = []; let cur: Atom[] = [], x = 0
    const close = (row: Atom[], more = false) => { while (row.length && row.at(-1)!.space) row.pop()
      const above0 = lh / 2 + face.size * 0.34, below0 = lh - above0
      let above = above0, below = below0; for (const a of row) if (a.math) {
        above = Math.max(above, a.math.h + 2); below = Math.max(below, a.math.d + 2) }
      out.push({ atoms: row, w: sum(row.map(a => a.w)), above, below, more }) }
    for (const atom of fit(list, avail)) {
      if (atom.hard) { close(cur); cur = []; x = 0; continue }; if (atom.space && !cur.length) continue
      if (!atom.space && cur.length && x + atom.w > avail + 0.01) {
        let k = cur.length
        if (!atom.brk) { k = cur.length - 1; while (k > 0 && !cur[k].brk) k--; if (k <= 0) k = cur.length }
        const rest = cur.slice(k); close(cur.slice(0, k), !!cur[k - 1].space || !!rest[0]?.space); cur = rest
        while (cur[0]?.space) cur.shift()
        x = sum(cur.map(a => a.w))
      }; cur.push(atom); x += atom.w
    }; if (cur.length || !out.length) close(cur); return out
  }
  // Notes what a line says, with the space it was broken at, and the ways it leads.
  function tell(line: Line, x: number, base: number) { let at = x, area: Area | undefined, end = 0
    const all = line.atoms; for (let i = 0; i < all.length;) { const a = all[i], from = at; let j = i
      let text = '', size = S; do { const b = all[j]; text += b.text ?? ''; at += b.w
        size = b.style?.face.size ?? b.math?.h ?? S; if (b.at) spot(b.at, base - S * 1.4)
        if (!b.to) area = undefined; else if (area?.to === b.to) area.w = at - area.x
        else layer!.areas.push(area = { x: at - b.w, y: base - size * 0.95, w: b.w, h: size * 1.25, to: b.to })
      } while (++j < all.length && a.style && all[j].style === a.style && !all[j].lead)
      const face = a.style?.face ?? { size: S }; end = j === all.length && line.more ? measure(' ', face) : 0
      if (text) say(end ? text + ' ' : text, from, base, face, at - from + end); i = j }
  }
  function drawLine(ctx: Context, line: Line, x: number, base: number) { if (layer) tell(line, x, base)
    let at = x; for (let i = 0; i < line.atoms.length;) { const a = line.atoms[i]
      if (a.math) { drawMath(ctx, a.math, at + (a.lead ?? 0), base, a.ink ?? ink); at += a.w; i++; continue }
      if (a.back) { returnArrow(ctx, at + (a.lead ?? 0), base, a.back, a.ink ?? ink); at += a.w; i++; continue }
      let j = i + 1, text = a.text ?? '', w = a.w
      while (j < line.atoms.length && line.atoms[j].style === a.style && !line.atoms[j].lead) {
        text += line.atoms[j].text ?? ''; w += line.atoms[j++].w }
      const s = a.style!, z = s.face.size; if (s.back) { ctx.fillStyle = s.back; ctx.beginPath()
        ctx.roundRect(at, base - z * 0.98, w, z * 1.3, 2.5); ctx.fill() }
      ctx.font = fontOf(s.face); ctx.fillStyle = s.color; ctx.fillText(text, at + (a.lead ?? 0), base)
      if (s.under) ctx.fillRect(at, base + z * 0.14, w, Math.max(0.5, z * 0.06))
      if (s.strike) ctx.fillRect(at, base - z * 0.3, w, Math.max(0.5, z * 0.06))
      at += w; i = j }
  }
  const take = (env: Env) => { const m = env.marker; env.marker = undefined; return m }
  type TextOptions = { face: Face; color: string; lh: number; align?: unknown; top: number; bottom: number
    heading?: number; title?: string }
  function text(content: Node[] | undefined, env: Env, o: TextOptions) {
    const segments: Node[][] = [[]]
    for (const n of content ?? []) if (n.type === 'image' && assets.images.has(String(n.attrs?.src ?? '')))
      segments.push([n], []); else segments.at(-1)!.push(n)
    let first = true; for (const part of segments) {
      if (part.length === 1 && part[0].type === 'image' && assets.images.has(String(part[0].attrs?.src))) {
        picture(part[0], env, first ? o.top : S * 0.3); first = false; continue }
      // An empty line of the page is one on paper.
      const list = atoms(part, o.face, o.color), bare = !content?.length && !env.tight
      if (!list.length && (!first || !env.marker && !bare)) continue
      const rows = lines(list, env.width, o.face, o.lh), made: Slab[] = [], mark = take(env)
      const title = first ? o.title : undefined
      rows.forEach((row, i) => { const ruled = o.heading && o.heading <= 2 && i === rows.length - 1
        const offset = o.align === 'center' ? (env.width - row.w) / 2 : o.align === 'right' ? env.width - row.w : 0
        made.push(add({ h: row.above + row.below + (ruled ? S * 0.55 : 0), frames: env.frames,
          keep: !!o.heading, paint(ctx, x, y) { const base = y + row.above
            if (i === 0) { if (title) spot(title, y); mark?.(ctx, x, base) }
            drawLine(ctx, row, x + env.left + offset, base)
            if (ruled) { const at = y + row.above + row.below + S * 0.5, heavy = skin.h1 === 'accent' && o.heading === 1
              ctx.fillStyle = heavy ? skin.accent : border
              ctx.fillRect(x + env.left, at - (heavy ? 0.8 : 0.4), env.width, heavy ? 1.6 : 0.8)
              // A short ink-blue tab over the hairline, as a book's title is underscored.
              if (skin.h1 === 'tab' && o.heading === 1) { ctx.fillStyle = skin.accent
                ctx.fillRect(x + env.left, at - 0.9, S * 3.4, 1.8) } } } }, first && i === 0 ? o.top : 0)) })
      if (!o.heading && made.length >= 2) made[0].keep = true
      if (!o.heading && made.length >= 3) made[made.length - 2].keep = true; first = false }
    after(o.bottom)
  }
  function picture(n: Node, env: Env, top: number) {
    const pic = assets.images.get(String(n.attrs?.src ?? ''))!, mark = take(env), { to } = leads(n.marks)
    const k = Math.min(1, env.width / pic.width, room * 0.72 / pic.height), w = pic.width * k, h = pic.height * k
    add({ h: h + 4, frames: env.frames, paint(ctx, x, y) { if (mark) mark(ctx, x, y + S)
      const left = x + env.left + (env.width - w) / 2; ctx.drawImage(pic.path, left, y + 2, w, h)
      if (to) layer?.areas.push({ x: left, y: y + 2, w, h, to }) } }, top); after(S * 0.6)
  }
  function code(value: string, language: unknown, env: Env, label = '', note = '') {
    const face: Face = { size: S * 0.86, mono: true }, lh = face.size * 1.55, padX = S * 1.05, padY = S * 0.8
    const frame: Frame = { id: ++frames, kind: 'code', left: env.left, width: env.width, label }
    const src = value.replace(/\t/g, '    '), avail = env.width - 2 * padX, mark = take(env)
    const tone = new Uint8Array(src.length); if (src.length <= BLOCK_LIMIT)
      for (const [from, to, kind] of tokenize(src, language)) tone.fill(kinds.indexOf(kind) + 1, from, to)
    type Seg = { text: string; tone: number; x: number }; const rows: Seg[][] = []
    for (let at = 0, start = 0; at <= src.length; at++) { if (at < src.length && src[at] !== '\n') continue
      let row: Seg[] = [], x = 0
      for (let i = start; i < at;) { const c = src.codePointAt(i)!, ch = String.fromCodePoint(c)
        const w = measure(ch, face), k = tone[i]; if (x + w > avail && row.length) { rows.push(row); row = []; x = 0 }
        const last = row.at(-1); if (last && last.tone === k) last.text += ch; else row.push({ text: ch, tone: k, x })
        x += w; i += ch.length }
      rows.push(row); start = at + 1 }
    const top = label ? S * 1.35 : padY, plain = fontOf(face), slant = fontOf({ ...face, italic: true })
    rows.forEach((row, i) => { const head = i === 0, foot = i === rows.length - 1
      const slab = add({ h: lh + (head ? top : 0) + (foot ? padY : 0), frames: [...env.frames, frame],
        starts: head ? [frame.id] : [], ends: foot ? [frame.id] : [], paint(ctx, x, y) {
          const base = y + (head ? top : 0) + lh / 2 + face.size * 0.34; if (head && mark) mark(ctx, x, base)
          if (!row.length) say(' ', x + env.left + padX, base, face)
          for (const seg of row) { const kind = kinds[seg.tone - 1], left = x + env.left + padX + seg.x
            ctx.font = kind === 'comment' ? slant : plain
            ctx.fillStyle = kind ? codeInk(kind, skin.look) : inkset().text
            ctx.fillText(seg.text, left, base); say(seg.text, left, base, face) } } }, head ? S * 0.45 : 0)
      if (rows.length >= 2 && (head || i === rows.length - 2)) slab.keep = true })
    if (note) { const style = styleOf([], { size: S * 0.82 }, warning), row = lines(atoms([{ type: 'text',
      text: note }], style.face, warning), env.width, style.face, S * 1.3)
      row.forEach(line => add({ h: line.above + line.below, frames: env.frames, paint: (ctx, x, y) =>
        drawLine(ctx, line, x + env.left, y + line.above) }, S * 0.3)) }
    after(S * 0.9)
  }
  function list(n: Node, env: Env) {
    const ordered = n.type === 'orderedList', task = n.type === 'taskList', start = Number(n.attrs?.start ?? 1) || 1
    const items = n.content ?? [], number: Face = { size: S }
    const indent = task ? S * 1.7 : ordered ? Math.max(S * 1.75, measure(`${start + items.length - 1}.`, number) +
      S * 0.7) : S * 1.5, depth = env.depth
    items.forEach((item, i) => { const outer = take(env)
      const mark: Marker = (ctx, x, base) => { outer?.(ctx, x, base); const left = x + env.left
        if (task) { say(item.attrs?.checked ? '☑ ' : '☐ ', left + S * 0.1, base, number, S * 1.4)
          return checkbox(ctx, left + S * 0.1, base, !!item.attrs?.checked) }
        const sign = ordered ? `${start + i}.` : '•', wide = ordered ? measure(sign, number) : S * 0.34
        const from = left + (ordered ? indent - S * 0.5 - wide : indent * 0.42 - wide / 2)
        say(sign + ' ', from, base, number, wide + S * 0.25)
        if (ordered) { ctx.font = fontOf(number); ctx.fillStyle = muted; ctx.textAlign = 'right'
          ctx.fillText(sign, left + indent - S * 0.5, base); ctx.textAlign = 'left'; return }
        const cx = left + indent * 0.42, cy = base - S * 0.32, r = S * 0.17; ctx.beginPath()
        if (depth % 3 === 2) { ctx.fillStyle = muted; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r); return }
        ctx.arc(cx, cy, r, 0, Math.PI * 2); if (depth % 3 === 1) { ctx.strokeStyle = muted; ctx.lineWidth = 0.8
          ctx.stroke() } else { ctx.fillStyle = muted; ctx.fill() } }
      blocks(item.content, { ...env, left: env.left + indent, width: env.width - indent, depth: depth + 1,
        tight: true, marker: mark }) })
    after(env.tight ? S * 0.35 : S * 0.78)
  }
  function checkbox(ctx: Context, x: number, base: number, on: boolean) {
    const s = S * 0.9, top = base - S * 0.8; ctx.beginPath(); ctx.roundRect(x, top, s, s, 2.2)
    if (!on) { ctx.strokeStyle = box; ctx.lineWidth = 0.9; ctx.stroke(); return }
    const { check, tick } = inkset(); ctx.fillStyle = check; ctx.fill(); ctx.strokeStyle = tick
    ctx.lineWidth = S * 0.12; ctx.lineCap = 'round'
    ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(x + s * 0.24, top + s * 0.53)
    ctx.lineTo(x + s * 0.43, top + s * 0.71); ctx.lineTo(x + s * 0.77, top + s * 0.31); ctx.stroke()
  }
  function table(n: Node, env: Env) {
    const rows = (n.content ?? []).map(r => r.content ?? []), cols = Math.max(1, ...rows.map(r => r.length))
    const face: Face = { size: S * 0.94 }, lh = face.size * 1.55, padX = S * 0.7, padY = S * 0.42
    const cells = rows.map(r => r.map(cell => { const header = cell.type === 'tableHeader'
      const content = (cell.content ?? []).flatMap((p, i) => [...i ? [{ type: 'hardBreak' }] : [], ...p.content ?? []])
      return { atoms: atoms(content, header ? { ...face, weight: 600 } : face, env.color), header,
        align: cell.attrs?.textAlign } }))
    const natural = Array<number>(cols).fill(0), least = Array<number>(cols).fill(0)
    for (const r of cells) r.forEach((cell, c) => { let line = 0
      for (const a of cell.atoms) if (a.hard) { natural[c] = Math.max(natural[c], line); line = 0 } else {
        line += a.w; if (!a.space) least[c] = Math.max(least[c], Math.min(a.w, env.width / cols)) }
      natural[c] = Math.max(natural[c], line) })
    let widths = natural.map(w => w + 2 * padX + 1); if (sum(widths) > env.width) {
      const mins = least.map(w => w + 2 * padX + 1), spare = env.width - sum(mins)
      if (spare <= 0) widths = mins.map(w => w * env.width / sum(mins))
      else { const grow = widths.map((w, i) => Math.max(0, w - mins[i])), total = sum(grow)
        widths = mins.map((m, i) => m + (total ? spare * grow[i] / total : spare / cols)) } }
    // A tech table spans the whole column, its spare room shared in proportion.
    else if (skin.wide) { const k = env.width / sum(widths); widths = widths.map(w => w * k) }
    const lefts = widths.map((_, i) => sum(widths.slice(0, i))), full = sum(widths), mark = take(env)
    let header: Slab | undefined
    cells.forEach((r, ri) => { const laid = r.map((cell, c) => lines(cell.atoms, widths[c] - 2 * padX, face, lh))
      const h = Math.max(lh, ...laid.map(ls => sum(ls.map(l => l.above + l.below)))) + 2 * padY
      const shaded = r.length > 0 && r.every(cell => cell.header)
      const slab = add({ h, frames: env.frames, header, keep: shaded && ri === 0, paint(ctx, x, y) {
        const left = x + env.left; if (ri === 0 && mark) mark(ctx, x, y + padY + lh / 2 + face.size * 0.34)
        if (shaded) { ctx.fillStyle = skin.th; ctx.fillRect(left, y, full, h) }
        ctx.fillStyle = border; ctx.fillRect(left, y, full, 0.75); ctx.fillRect(left, y + h - 0.75, full, 0.75)
        for (let c = 0; c <= cols; c++)
          ctx.fillRect(left + Math.min(full - 0.75, c < cols ? lefts[c] : full), y, 0.75, h)
        laid.forEach((ls, c) => { let top = y + padY
          for (const line of ls) { const space = widths[c] - 2 * padX, align = r[c].align
            const shift = align === 'center' ? (space - line.w) / 2 : align === 'right' ? space - line.w : 0
            drawLine(ctx, line, left + lefts[c] + padX + shift, top + line.above); top += line.above + line.below } })
      } }, ri === 0 ? S * 0.45 : 0); if (ri === 0 && shaded) header = slab })
    after(S * 0.95)
  }
  function diagram(n: Node, env: Env) {
    const source = String(n.attrs?.source ?? ''), fig = assets.diagrams.get(source)
    const language = String(n.attrs?.language || 'mermaid'), name = /^pele$/i.test(language) ? 'Pele' : 'Mermaid'
    if (!fig || typeof fig === 'string') { omitted++
      return code(source, language, env, name, t('图表无法绘制：', 'The diagram cannot be drawn: ') +
        (fig ?? t('图表是空的', 'The diagram is empty'))) }
    const unit = S * 1.06 / 16, k = Math.min(unit, env.width / fig.width, room * 0.9 / fig.height)
    const w = fig.width * k, h = fig.height * k, mark = take(env)
    add({ h: h + 8, frames: env.frames, paint(ctx, x, y) { if (mark) mark(ctx, x, y + S)
      ctx.drawImage(fig.path, x + env.left + (env.width - w) / 2, y + 4, w, h) } }, S * 0.6); after(S)
  }
  function display(n: Node, env: Env) {
    const tex = String(n.attrs?.tex ?? ''), set = layoutMath(tex, true, S * 1.15)
    if (!set.ok) return code(`$$\n${tex}\n$$`, '', env, 'TeX', set.error)
    const { box: b } = set, k = Math.min(1, env.width / b.w), color = env.color, mark = take(env)
    add({ h: (b.h + b.d) * k + S * 0.7, frames: env.frames, paint(ctx, x, y) { if (mark) mark(ctx, x, y + S)
      const left = x + env.left + (env.width - b.w * k) / 2, base = y + S * 0.35 + b.h * k
      say(`$$${tex}$$`, left, base, { size: S }, b.w * k); ctx.save(); ctx.translate(left, base); ctx.scale(k, k)
      drawMath(ctx, b, 0, 0, color); ctx.restore() } }, S * 0.5); after(S * 0.8)
  }
  function block(n: Node, env: Env) {
    const level = Math.min(6, Math.max(1, Number(n.attrs?.level ?? 1) || 1))
    switch (n.type) {
      case 'paragraph': return text(n.content, env, { face: { size: S }, color: env.color, lh: LH,
        align: n.attrs?.textAlign, top: 0, bottom: env.tight ? S * 0.3 : S * 0.8 })
      case 'heading': { const z = S * [1.85, 1.5, 1.25, 1.1, 1, 0.95][level - 1]
        return text(n.content, env, { face: { size: z, weight: 700, serif: true },
          color: level === 6 ? muted : skin.head, lh: z * 1.34,
          title: titlesOf([n]).length ? 'h-' + headings++ : undefined,
          align: n.attrs?.textAlign, top: S * (level <= 2 ? 1.55 : 1.2), bottom: S * (level <= 2 ? 0.8 : 0.5),
          heading: level }) }
      case 'blockquote': { const frame: Frame = { id: ++frames, kind: 'quote', left: env.left, width: env.width }
        const from = slabs.length; after(S * 0.2)
        blocks(n.content, { ...env, left: env.left + S * 1.15, width: env.width - S * 1.15, color: quiet,
          frames: [...env.frames, frame], marker: take(env) })
        if (slabs.length > from) {
          (slabs[from].starts ??= []).push(frame.id); (slabs.at(-1)!.ends ??= []).push(frame.id) }
        return after(S * 0.8) }
      case 'bulletList': case 'orderedList': case 'taskList': return list(n, env)
      case 'codeBlock': return code((n.content ?? []).map(c => c.text ?? '').join(''), n.attrs?.language, env,
        n.attrs?.language ? languageLabel(n.attrs.language) : '')
      case 'table': return table(n, env)
      case 'horizontalRule': { const mark = take(env); add({ h: 1, frames: env.frames, paint(ctx, x, y) {
        if (mark) mark(ctx, x, y); ctx.fillStyle = rule; ctx.fillRect(x + env.left, y, env.width, 0.8) } }, S * 1.2)
        return after(S * 1.2) }
      case 'diagram': return diagram(n, env)
      case 'mathBlock': return display(n, env)
      case 'image': return assets.images.has(String(n.attrs?.src ?? '')) ? picture(n, env, S * 0.5) :
        text([n], env, { face: { size: S }, color: env.color, lh: LH, top: 0, bottom: S * 0.8 })
      default: if (n.content) blocks(n.content, env); else if (n.text) text([n], env, { face: { size: S },
        color: env.color, lh: LH, top: 0, bottom: S * 0.8 })
    }
  }
  function blocks(list: Node[] | undefined, env: Env) { for (const n of list ?? []) block(n, env)
    if (env.marker) { const mark = take(env)!; add({ h: LH, frames: env.frames, paint: (ctx, x, y) =>
      mark(ctx, x, y + S * 1.2) }, 0) } }
  blocks(nodes, { left: 0, width: sheet.width - sheet.left - sheet.right, frames: [], color: ink, depth: 0 })
  return { slabs, omitted }
}
export type Placed = { slab: Slab; y: number }
// Pages of the slabs: a heading or a line that keeps with the next moves on when the next would not fit, and
// a table carries its header row onto each page it continues on.
export function paginate(slabs: Slab[], sheet: Sheet, limit = PAGE_LIMIT) {
  const top = sheet.top, bottom = sheet.height - sheet.bottom, room = bottom - top, pages: Placed[][] = [[]]
  let y = top, truncated = false; for (let i = 0; i < slabs.length; i++) {
    const s = slabs[i]; let page = pages.at(-1)!, need = (page.length ? s.gap : 0) + s.h
    if (s.keep && page.length) { let chain = need
      for (let j = i; slabs[j].keep && j + 1 < slabs.length && j < i + 4; j++)
        chain += slabs[j + 1].gap + slabs[j + 1].h
      if (chain <= room) need = chain }
    if (page.length && y + need > bottom + 0.01) {
      if (pages.length >= limit) { truncated = true; break }; pages.push(page = []); y = top
      if (s.header) { page.push({ slab: s.header, y }); y += s.header.h } }
    if (page.length) y += s.gap; page.push({ slab: s, y }); y += s.h
  }; return { pages, truncated }
}
// One column for a long picture, cut where it would pass `limit` points.
export function column(slabs: Slab[], sheet: Sheet, limit = sheet.height) {
  const placed: Placed[] = [], note = sheet.size * 3; let y = sheet.top, truncated = false
  for (const s of slabs) { const at = placed.length ? y + s.gap : y
    if (at + s.h > limit - sheet.bottom - note) { truncated = true; break }
    placed.push({ slab: s, y: at }); y = at + s.h }
  if (!truncated) return { placed, height: Math.ceil(y + sheet.bottom), truncated }
  return { placed, height: limit, truncated }
}
function rounded(ctx: Context, x: number, y: number, w: number, h: number, r: number | number[]) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r) }
// A line of text cut with an ellipsis to fit `room` points.
function clip(text: string, face: Face, room: number) {
  if (measure(text, face) <= room) return text; let out = ''
  for (const ch of text) { if (measure(out + ch + '…', face) > room) break; out += ch }
  return out + '…'
}
function frame(ctx: Context, placed: Placed[], sheet: Sheet) {
  type Span = { frame: Frame; top: number; bottom: number; start: boolean; end: boolean; depth: number }
  const spans = new Map<number, Span>()
  for (const { slab, y } of placed) slab.frames.forEach((f, depth) => {
    const s = spans.get(f.id) ?? { frame: f, top: y, bottom: y + slab.h, start: false, end: false, depth }
    s.top = Math.min(s.top, y); s.bottom = Math.max(s.bottom, y + slab.h); s.start ||= !!slab.starts?.includes(f.id)
    s.end ||= !!slab.ends?.includes(f.id); spans.set(f.id, s) })
  for (const s of [...spans.values()].sort((a, b) => a.depth - b.depth)) {
    const x = sheet.left + s.frame.left, w = s.frame.width
    if (s.frame.kind === 'quote') { ctx.fillStyle = skin.bar
      ctx.fillRect(x, s.top, 2.6, s.bottom - s.top); continue }
    const top = s.start ? s.top : s.top - 5, bottom = s.end ? s.bottom : s.bottom + 5, r = 6
    const corners = [s.start ? r : 0, s.start ? r : 0, s.end ? r : 0, s.end ? r : 0]
    // A block of code is filled, outlined, or both, by the template; Minimal paints no background at all.
    if (skin.fill) { rounded(ctx, x, top, w, bottom - top, corners); ctx.fillStyle = skin.fill; ctx.fill() }
    if (skin.outline) { rounded(ctx, x + 0.4, top + 0.4, w - 0.8, bottom - top - 0.8, corners)
      ctx.strokeStyle = border; ctx.lineWidth = 0.8; ctx.stroke() }
    if (s.start && s.frame.label) { const label = s.frame.label
      if (skin.badge === 'pill') { const z = sheet.size * 0.7, face: Face = { size: z, weight: 600 }
        const pw = measure(label, face) + z * 1.5, ph = z * 1.62
        const px = x + sheet.size * 0.9, py = top + sheet.size * 0.34
        rounded(ctx, px, py, pw, ph, ph / 2); ctx.fillStyle = skin.accent; ctx.fill()
        ctx.font = fontOf(face); ctx.fillStyle = '#FFFFFF'; ctx.fillText(label, px + z * 0.75, py + ph * 0.72)
      } else { const face = { size: sheet.size * 0.72 }
        ctx.font = fontOf(face); ctx.fillStyle = muted
        ctx.fillText(label, x + w - measure(label, face) - sheet.size * 0.9, top + sheet.size * 1.05) } }
  }
}
// The frame a social card stands on: a warm sheet speckled like handmade paper outside the card, a soft raised shadow
// of stacked translucent rounded rectangles, and the card itself. The speckles come from a fixed seed, so the same
// document always makes the same picture, and none falls where the card is.
function backdrop(ctx: Context, width: number, height: number, card: Card, paper: string) {
  const { inset, radius, outer } = card; ctx.fillStyle = outer; ctx.fillRect(0, 0, width, height)
  let seed = 20260101; const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let i = 0, n = Math.min(24000, Math.round(width * height / 64)); i < n; i++) {
    const x = next() * width, y = next() * height, size = next() < 0.12 ? 1.6 : 0.9, alpha = 0.035 + next() * 0.07
    if (x > inset - 8 && x < width - inset + 8 && y > inset - 8 && y < height - inset + 8) continue
    ctx.fillStyle = `rgba(110, 84, 40, ${alpha.toFixed(3)})`; ctx.fillRect(x, y, size, size) }
  for (let k = 9; k >= 1; k--) { ctx.fillStyle = 'rgba(70, 50, 20, 0.03)'
    rounded(ctx, inset - k, inset - k + 5, width - 2 * inset + 2 * k, height - 2 * inset + 2 * k, radius + k)
    ctx.fill() }
  rounded(ctx, inset, inset, width - 2 * inset, height - 2 * inset, radius); ctx.fillStyle = paper; ctx.fill()
  rounded(ctx, inset + 0.4, inset + 0.4, width - 2 * inset - 0.8, height - 2 * inset - 0.8, radius)
  ctx.strokeStyle = 'rgba(120, 100, 60, 0.22)'; ctx.lineWidth = 0.8; ctx.stroke()
}
export type Footer = { text: string; warn?: boolean }
// What a page or the long picture paints: paper (or a card on its frame), the frames under the text, the text, the
// running header, and the foot: the page's number, or a card's colophon.
export function paint(ctx: Context, placed: Placed[], sheet: Sheet, footer?: Footer, header?: string,
  notes?: Layer) {
  const { width, height } = ctx.canvas, card = sheet.card
  if (card) backdrop(ctx, width, height, card, sheet.paper); else { ctx.fillStyle = sheet.paper
    ctx.fillRect(0, 0, width, height) }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; frame(ctx, placed, sheet)
  // The running header and the page's number are not of the text, so what is chosen across pages reads on.
  try { layer = notes; for (const { slab, y } of placed) slab.paint(ctx, sheet.left, y) } finally { layer = undefined }
  const span = width - sheet.left - sheet.right
  if (header) { const face: Face = { size: sheet.size * 0.78, serif: skin.serif }, base = sheet.top * 0.52
    ctx.font = fontOf(face); ctx.fillStyle = muted; ctx.textAlign = 'center'
    ctx.fillText(clip(header, face, span), width / 2, base); ctx.fillStyle = border
    ctx.fillRect(sheet.left, base + 8, span, 0.7); ctx.textAlign = 'left' }
  if (footer) { const face: Face = { size: Math.max(8, sheet.size * 0.76) }
    ctx.font = fontOf(face); ctx.fillStyle = footer.warn ? warning : muted; ctx.textAlign = 'center'
    const text = clip(footer.text, face, span)
    if (card) { const mid = height - card.inset - card.band / 2
      ctx.fillStyle = border; ctx.fillRect(sheet.left, height - card.inset - card.band, span, 0.8)
      ctx.fillStyle = footer.warn ? warning : muted; ctx.fillText(text, width / 2, mid + face.size * 0.35)
    } else ctx.fillText(text, width / 2, height - sheet.bottom / 2 + 3)
    ctx.textAlign = 'left' }
}
async function render(draw: (ctx: Context) => void, width: number, height: number, scale: number) {
  const canvas = new OffscreenCanvas(width, height); draw(canvas.getContext('2d'))
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png', scale })).arrayBuffer())
}
export class Cancelled extends Error {}
// A return arrow, a hook from the upper right that turns back to the left, drawn in strokes at a text size `z` on
// the baseline `base`.
export function returnArrow(ctx: Context, x: number, base: number, z: number, color: string) {
  const right = x + z * 0.78, left = x + z * 0.06, top = base - z * 0.7, mid = base - z * 0.3, r = z * 0.16
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = Math.max(0.7, z * 0.075); ctx.lineCap = 'round'
  ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(right, top); ctx.lineTo(right, mid - r)
  ctx.arcTo(right, mid, right - r, mid, r); ctx.lineTo(left, mid); ctx.moveTo(left + z * 0.24, mid - z * 0.21)
  ctx.lineTo(left, mid); ctx.lineTo(left + z * 0.24, mid + z * 0.21); ctx.stroke(); ctx.restore()
}
// The four print templates as pages: each is a sheet (the paper, its margins, a card to stand on) and a skin (inks,
// serif or sans headings, rules, code frames), for a PDF's A4 pages or a long picture, and the words that fill its
// running header and colophon. PDF and PNG share a template's inks; a long picture of the Editorial template
// follows the editor onto the night page when `dim`.
export type Format = 'pdf' | 'png'
export type Print = { id: TemplateId; format: Format; skin: Skin; sheet: Sheet; title: string; colophon: string }
// Editorial prints deep ink #1E2229 on near-white paper, ruled in a quiet stone #E5E3DC, with one ink-blue #2B4C7E.
const editorial: Omit<Skin, 'paper' | 'soft' | 'chip' | 'th' | 'fill' | 'running'> = { ink: '#1E2229', muted: '#696A6E',
  quiet: '#464A52', border: '#E5E3DC', rule: '#D6D3CA', link: '#2B4C7E', marker: '#F3E6A8', warning: '#A5600E',
  box: '#9A9A94', code: '#2A2E36', text: '#262A31', check: '#2B4C7E', tick: '#FFFFFF',
  bar: 'rgba(43, 76, 126, 0.85)', head: '#191D24', accent: '#2B4C7E', serif: true, look: 'kami', air: 1.06, lh: 1.74,
  h1: 'tab', badge: 'quiet', wide: false, outline: false }
const stone = { soft: '#F6F5F1', chip: '#EFEDE7', th: '#F4F3EE', fill: '#F6F5F1' }
const parchment = { paper: '#FBF8F1', soft: '#F3EDDD', chip: '#ECE5D2', th: '#F1EBDB', fill: '#F3EDDD' }
export function skinOf(id: TemplateId, format: Format, dim = false): Skin {
  switch (id) {
    case 'editorial': return dim && format === 'png' ? { ...night, serif: true, h1: 'tab', air: 1.06, lh: 1.74 } :
      format === 'pdf' ? { ...editorial, ...stone, paper: '#FFFFFF', running: true } :
        { ...editorial, ...stone, paper: '#FDFCF9', running: false }
    case 'social': return { ...editorial, ...parchment, air: 1.22, lh: 1.82, running: false }
    case 'tech': return { ink: '#15181E', muted: '#5B6370', quiet: '#3A414D', soft: '#F3F5F8', chip: '#E9EDF3',
      border: '#D5DBE3', rule: '#C5CDD8', link: '#0B5FC4', marker: '#FFF0A8', warning: '#B45309', box: '#8A93A0',
      code: '#2A303A', text: '#222833', check: '#0B5FC4', tick: '#FFFFFF', bar: 'rgba(11, 95, 196, 0.7)',
      paper: '#FFFFFF', head: '#0F1319', accent: '#0B5FC4', th: '#E8EFF9', fill: '#F3F5F8', serif: false,
      look: 'light', air: 0.86, lh: 1.55, h1: 'accent', badge: 'pill', wide: true, outline: true, running: false }
    case 'minimal': return { ink: '#111111', muted: '#555555', quiet: '#333333', soft: '#FFFFFF', chip: '#FFFFFF',
      border: '#8A8A8A', rule: '#666666', link: '#111111', marker: '#E4E4E4', warning: '#333333', box: '#555555',
      code: '#111111', text: '#111111', check: '#111111', tick: '#FFFFFF', bar: 'rgba(0, 0, 0, 0.75)',
      paper: '#FFFFFF', head: '#000000', accent: '#000000', th: '#FFFFFF', fill: null, serif: false, look: 'mono',
      air: 1, lh: 1.62, h1: 'hair', badge: 'quiet', wide: false, outline: true, running: false }
  }
}
const frame_ = '#E6DCC6'
export function sheetOf(id: TemplateId, format: Format, dim = false, pageSize: ExportPageSize = 'a4'): Sheet {
  const paper = skinOf(id, format, dim).paper, pdf = format === 'pdf', base = pageSize === 'letter' ? LETTER : A4
  switch (id) {
    case 'editorial': return pdf ? { ...base, top: 76, paper } :
      { ...LONG, top: 62, right: 64, bottom: 62, left: 64, paper }
    case 'tech': return pdf ? { ...base, top: 56, right: 52, bottom: 58, left: 52, size: 9.8, paper } :
      { width: 860, height: 8192, top: 50, right: 52, bottom: 50, left: 52, size: 13.4, paper }
    case 'social': return pdf ? { ...base, top: 74, right: 66, bottom: 80, left: 66, size: 10.8, paper,
      card: { outer: frame_, inset: 22, radius: 14, band: 34 } } : { width: 780, height: 8192, top: 96, right: 82,
      bottom: 110, left: 82, size: 15, paper, card: { outer: frame_, inset: 30, radius: 22, band: 46 } }
    case 'minimal': return pdf ? { ...base, top: 58, right: 58, bottom: 62, left: 58, paper } : { ...LONG, paper }
  }
}
// What a social card signs itself with: the title and the length of the document, in the reader's words.
export const colophonOf = (title: string, words: number) => `${title} · ${t(`${words} 字`, `${words} words`)}`
export function printOf(id: TemplateId, format: Format,
  o: { title?: string; words?: number; dim?: boolean; pageSize?: ExportPageSize } = {}): Print {
  const title = o.title ?? ''
  return { id, format, skin: skinOf(id, format, o.dim), sheet: sheetOf(id, format, o.dim, o.pageSize), title,
    colophon: id === 'social' ? colophonOf(title, o.words ?? 0) : '' }
}
export type DrawPagesOptions = { scale?: number; headerFooter?: boolean; onProgress?: (done: number, total: number) => void }
// The PNG of each page, drawn at the requested pixel scale (default 2× = 144 DPI; 3× = 216 DPI; 300/72 ≈ 4.17× =
// 300 DPI), yielding between pages so the desktop UI stays interactive and cancellable throughout export.
export async function drawPages(nodes: Node[], assets: Assets, alive = () => true, sheet = A4, limit = PAGE_LIMIT,
  print?: Print, options: DrawPagesOptions = {}) {
  const style = print?.skin ?? day, scale = options.scale ?? 2, showChrome = options.headerFooter ?? true
  if (!alive()) throw new Cancelled()
  await yieldTurn(); if (!alive()) throw new Cancelled()
  const { slabs, omitted } = inInks(style, () => layout(nodes, sheet, assets))
  const { pages, truncated } = paginate(slabs, sheet, limit), total = pages.length, pictures: Uint8Array[] = []
  const layers: Layer[] = []
  for (let n = 0; n < total; n++) {
    if (!alive()) throw new Cancelled()
    if (n > 0) await yieldTurn()
    if (!alive()) throw new Cancelled()
    const placed = pages[n], number = `${n + 1} / ${total}`
    const footText = print?.colophon ? (showChrome ? `${print.colophon} · ${number}` : print.colophon) :
      showChrome ? number : ''
    const last = truncated && n === total - 1
    const footer: Footer | undefined = last ? { text: t(`${number} · 仅导出前 ${limit} 页`,
      `${number} · first ${limit} pages only`), warn: true } : footText ? { text: footText } : undefined
    const header = showChrome && style.running && n > 0 ? print?.title : undefined
    const picture = await inInks(style, () => render(
      ctx => paint(ctx, placed, sheet, footer, header, layers[n] = { runs: [], areas: [], spots: new Map() }),
      sheet.width, sheet.height, scale))
    if (!alive()) throw new Cancelled()
    pictures.push(picture)
    options.onProgress?.(n + 1, total)
  }
  return { pictures, layers, truncated, omitted, pages: total }
}
// The document as one picture on warm paper, or on the night page with `dim`, or on a template's sheet, cut with a
// note when it is longer than a picture may be. Respects NSH's 16,384 px canvas edge limit at any scale (2× / 3×).
export async function drawLong(nodes: Node[], assets: Assets, sheet = LONG, dim = false, print?: Print, scale = 2) {
  const { drawing, truncated, omitted, height } = sketch(nodes, assets, sheet, dim, print, scale)
  return { bytes: await drawing, truncated, omitted, width: Math.round(sheet.width * scale),
    height: Math.round(height * scale) }
} const sketch = (nodes: Node[], assets: Assets, sheet: Sheet, dim: boolean, print: Print | undefined, scale: number) =>
  inInks(print?.skin ?? dim, () => {
  const maxLogical = Math.min(sheet.height, Math.floor(CANVAS_EDGE / scale))
  const { slabs, omitted } = layout(nodes, sheet, assets), { placed, height, truncated } = column(slabs, sheet, maxLogical)
  const note = truncated ? { text: t('⋯ 内容过长，长图在此截断', '⋯ Too long for one picture: cut here'),
    warn: true } : print?.colophon ? { text: print.colophon } : undefined
  const page = dim && !print ? { ...sheet, paper: night.paper } : sheet
  const drawing = render(ctx => paint(ctx, placed, page, note), sheet.width, height, scale)
  return { drawing, truncated, omitted, height }
})
