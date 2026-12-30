import { Buffer } from 'buffer'; import { mkdir, readFile, stat, unlink, writeFile } from 'fs/promises'
import { isAbsolute, join } from 'path'; import process from 'process'; import { fileURLToPath } from 'url'
import { inflateSync } from 'zlib'
import { OffscreenCanvas, platform, type CanvasRenderingContext2D as Context } from 'nsh'
import type { RichNodeJSON as Node } from 'nsh/base'
import { activeLocale, bodyFont, headingFont, monoFont, t, type ExportPageSize } from './commands'
import { canvasFontList, cjkSerifCandidatesFor, monoStackFor, sansStackFor, serifStackFor } from './fonts'
import type { Locale } from './i18n'
import { DIAGRAMS_PER_DOCUMENT, loadPele, renderMermaidSvg } from './diagram'
import { PICTURE_LIMIT, icoSize, inflateSvgz, isApng, isobmffImageInfo, local, pictureKind, uniqueId } from './disk'
import { BLOCK_LIMIT, codeColors, codeInk, languageLabel, tokenize, type Kind } from './highlight'
import { drawMath, layoutMath, type MathBox } from './math'; import { canvasRuler, guessTextWidth, measureRaw } from './measure'
import { plainNotes } from './notes'; import { isInlineWithText } from './picture'
import { depths, hasToc, headingOf, plainToc, titlesOf } from './toc'
import { compactPngAsync, preparePdfImageAsync, readPng, type PdfImage } from './pdf'
import { alertMeta, alertTone, highlightTone, isAlertKind, socialPalettes, type AlertKind, type EditorialGround,
  type ExportFontMode, type Look, type SocialLayout, type SocialPaletteId, type TemplateId } from './themes'
// A document laid out on paper and drawn on a canvas: the pages of a PDF, a long picture, or 3:4 social cards.
// Text wraps by the platform's own measures, CJK at any character and other scripts at spaces, with punctuation
// kept off the edge it may not stand at. Headings stay with what follows, and no single line is left orphaned.
export type Card = { outer: string; inset: number; radius: number; band: number }
export type Gallery = { metaTop: number; footRule: number }
export type Sheet = { width: number; height: number; top: number; right: number; bottom: number; left: number
  size: number; paper: string; card?: Card; gallery?: Gallery }
export const A4: Sheet = { width: 595, height: 842, top: 62, right: 64, bottom: 64, left: 64, size: 10.5,
  paper: '#FFFFFF' }
export const LETTER: Sheet = { width: 612, height: 792, top: 62, right: 64, bottom: 64, left: 64, size: 10.5,
  paper: '#FFFFFF' }
export const LONG: Sheet = { width: 780, height: 8192, top: 54, right: 58, bottom: 54, left: 58, size: 14.5,
  paper: '#FAF9F5' }
// 3:4 social card logical dimensions (rendered at 2x = 1242 x 1660 px).
export const SOCIAL_CARD_WIDTH = 621, SOCIAL_CARD_HEIGHT = 830, SOCIAL_CARD_SCALE = 2
export const PAGE_LIMIT = 60, CARD_LIMIT = 40, IMAGE_LIMIT = PICTURE_LIMIT, IMAGES_LIMIT = 64 << 20
export const IMAGES_PER_DOCUMENT = 32, CANVAS_EDGE = 16384
export const yieldTurn = () => new Promise<void>(resolve => setTimeout(resolve, 0))
// Curated local OS + locale font stacks for Template Recommended mode (strictly zero bundled fonts, zero bitmap Song,
// and lining-figure CJK/Latin serifs first — never Georgia oldstyle descending figures).
export const templateSerif = (hostOs: string = platform.os, loc: Locale = activeLocale()) => serifStackFor(hostOs, loc)
export const templateSans = (hostOs: string = platform.os, loc: Locale = activeLocale()) => sansStackFor(hostOs, loc)
export const templateMono = (hostOs: string = platform.os, loc: Locale = activeLocale()) => monoStackFor(hostOs, loc)
export const TEMPLATE_SERIF = serifStackFor(platform.os, 'zh-Hans')
export const TEMPLATE_SANS = sansStackFor(platform.os, 'zh-Hans')
export const TEMPLATE_MONO = monoStackFor(platform.os, 'zh-Hans')
// Local CJK serif families carried in templateSerif; probed via OffscreenCanvas.measureText so systems
// without a quality CJK serif cleanly fall back the whole template to templateSans (avoiding serif Latin + sans CJK).
export const CJK_SERIF_CANDIDATES = cjkSerifCandidatesFor(platform.os, 'zh-Hans')
const CJK_SERIF_PROBE = '永国酬墨排版测试123WMilj'
const CJK_SERIF_ABSENT = '__TypeDown_Absent_Font_Probe__'
// Parsed YAML/TOML front matter metadata rendered as an editorial masthead or a Report cover page.
export type FrontMatterMeta = { title?: string; subtitle?: string; author?: string; date?: string; version?: string
  category?: string; tags: string[]; raw: string; format: 'yaml' | 'toml' }
const unquote = (raw: string) => { const s = raw.trim()
  if (s.length >= 2 && (s[0] === '"' && s.at(-1) === '"' || s[0] === "'" && s.at(-1) === "'"))
    return s.slice(1, -1).replace(/\\(["'\\])/g, '$1').trim()
  return s }
const parseInlineList = (raw: string) => {
  const inner = raw.trim().replace(/^\[/, '').replace(/\]$/, ''), out: string[] = []
  let cur = '', quote = ''
  for (let i = 0; i < inner.length; i++) { const c = inner[i]
    if (quote) { if (c === '\\' && i + 1 < inner.length) { cur += inner[++i]; continue }
      if (c === quote) quote = ''; else cur += c; continue }
    if (c === '"' || c === "'") { quote = c; continue }
    if (c === ',') { const v = cur.trim(); if (v) out.push(v); cur = ''; continue }
    cur += c }
  const last = cur.trim(); if (last) out.push(last); return out
}
export function parseFrontMatter(source: string, formatHint?: unknown): FrontMatterMeta | null {
  const raw = String(source ?? ''), lines = raw.replace(/\r\n?/g, '\n').split('\n')
  const format: 'yaml' | 'toml' = formatHint === 'toml' || lines[0]?.trim() === '+++' ? 'toml' : 'yaml'
  const start = lines[0]?.trim() === '---' || lines[0]?.trim() === '+++' ? 1 : 0
  const end = lines.length > start && /^(?:---|\.\.\.|\+\+\+)$/.test(lines.at(-1)!.trim()) ? lines.length - 1 : lines.length
  const body = lines.slice(start, end).slice(0, 160), map = new Map<string, string | string[]>()
  for (let i = 0; i < body.length; i++) { const line = body[i]
    if (!line.trim() || /^\s*#/.test(line)) continue
    const match = format === 'toml' ? /^([A-Za-z_][\w-]*)\s*=\s*(.*)$/.exec(line) : /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (!match) continue
    const key = match[1].toLowerCase(), rest = match[2].trim()
    if (rest.startsWith('[')) {
      let buf = rest
      while (!buf.includes(']') && i + 1 < body.length) buf += ' ' + body[++i].trim()
      map.set(key, parseInlineList(buf)); continue
    }
    if (!rest && format === 'yaml') { const list: string[] = []
      while (i + 1 < body.length) { const next = body[i + 1], item = /^\s+-\s+(.*)$/.exec(next)
        if (!item) break; i++; const v = unquote(item[1]); if (v) list.push(v) }
      if (list.length) { map.set(key, list); continue }
    }
    const val = unquote(rest.replace(/\s+#[^"']*$/, ''))
    if (val) map.set(key, val)
  }
  const str = (...keys: string[]) => { for (const k of keys) { const v = map.get(k)
    if (typeof v === 'string' && v) return v
    if (Array.isArray(v) && v.length) return v.join(' · ') } }
  const arr = (...keys: string[]) => { const out: string[] = []
    for (const k of keys) { const v = map.get(k)
      if (Array.isArray(v)) out.push(...v); else if (typeof v === 'string' && v) out.push(...v.split(/[,，]/).map(s => s.trim())) }
    return [...new Set(out.filter(Boolean))].slice(0, 12) }
  const title = str('title'), subtitle = str('subtitle', 'description', 'summary')
  const author = str('author', 'authors'), date = str('date', 'updated')
  const version = str('version', 'rev', 'edition'), category = str('category', 'eyebrow', 'series', 'type')
  const tags = arr('tags', 'keywords')
  if (!title && !subtitle && !author && !date && !version && !category && !tags.length) return null
  return { title, subtitle, author, date, version, category, tags, raw, format }
}
// A skin is the inks and typographic habits of a template: warm neutrals, ink-blue accent, medium 500 weight,
// booktabs tables, magazine TOC, calm chrome, masthead/cover behavior and font mode.
export type Skin = { ink: string; muted: string; quiet: string; soft: string; chip: string | null; border: string
  rule: string; link: string; marker: string; warning: string; box: string; code: string; text: string
  check: string; tick: string; bar: string; paper: string
  head: string; accent: string; th: string | null; fill: string | null; zebra: string | null
  tagBg: string | null; tagInk: string; tableHeadRule: string
  serif: boolean; bodySerif: boolean; look: Look; fontMode: ExportFontMode
  weight: number; air: number; lh: number; hlh: number; cjkTrack: number
  h1: 'none' | 'hair' | 'accent' | 'tab'; badge: 'quiet' | 'pill'; wide: boolean; outline: boolean
  running: boolean; booktabs: boolean; quoteRail: boolean; quoteRailWidth: number
  magazineToc: boolean; masthead: boolean; cover: boolean; calmChrome: boolean }
// Legacy editor skins kept for headless layout tests and dark-mode fallback.
export const day: Skin = { ink: '#25282D', muted: '#676C75', quiet: '#565B63', soft: '#F1EFE9', chip: '#ECE9E1',
  border: '#DDD9CF', rule: '#D6D2C7', link: '#3B62A3', marker: '#F3E4A4', warning: '#B86E12', box: '#A3A7AD',
  code: '#3A3F47', text: '#33383F', check: '#4A6FA5', tick: '#FFFFFF', bar: 'rgba(74, 111, 165, 0.5)',
  paper: '#FAF9F5', head: '#25282D', accent: '#4A6FA5', th: '#F1EFE9', fill: '#F1EFE9', zebra: null,
  tagBg: '#ECE9E1', tagInk: '#3A3F47', tableHeadRule: '#DDD9CF',
  serif: false, bodySerif: false, look: 'light', fontMode: 'editor', weight: 700, air: 1, lh: 1.7, hlh: 1.34,
  cjkTrack: 0, h1: 'hair', badge: 'quiet', wide: false, outline: false, running: false, booktabs: false,
  quoteRail: true, quoteRailWidth: 2.6, magazineToc: false, masthead: false, cover: false, calmChrome: false }
export const night: Skin = { ink: '#E3E5E8', muted: '#9AA1AB', quiet: '#B9BEC6', soft: '#1F2227',
  chip: '#282C33', border: '#2F333B', rule: '#343943', link: '#7AA2F7', marker: '#5A4A20', warning: '#F0B45A',
  box: '#6B717A', code: '#D5D9DF', text: '#D0D4DA', check: '#7AA2F7', tick: '#16181C',
  bar: 'rgba(122, 162, 247, 0.5)', paper: '#16181C', head: '#E3E5E8', accent: '#7AA2F7', th: '#1F2227',
  fill: '#1F2227', zebra: null, tagBg: '#282C33', tagInk: '#D5D9DF', tableHeadRule: '#2F333B',
  serif: false, bodySerif: false, look: 'dark', fontMode: 'editor', weight: 700, air: 1, lh: 1.7, hlh: 1.34,
  cjkTrack: 0, h1: 'hair', badge: 'quiet', wide: false, outline: false, running: false, booktabs: false,
  quoteRail: true, quoteRailWidth: 2.6, magazineToc: false, masthead: false, cover: false, calmChrome: false }
let skin: Skin = day
let { ink, muted, quiet, chip, border, rule, link, warning, box } = day
function inks(next: Skin) { skin = next; ({ ink, muted, quiet, chip, border, rule, link, warning,
  box } = next) }
const inkset = () => skin
export function inInks<T>(dim: boolean | Skin, work: () => T) {
  inks(dim === true ? night : dim === false ? day : dim); try { return work() } finally { inks(day) } }
const os = platform.os
const ended = new Map<string, string>()
const ending = (list: string, mono = false) => {
  const loc = activeLocale(), key = (mono ? 'm:' : 's:') + loc + ':' + list, hit = ended.get(key)
  if (hit) return hit
  if (ended.size > 32) ended.clear()
  const full = canvasFontList(list, os, mono, true, loc)
  ended.set(key, full); return full
}
const activeBody = () => skin.fontMode === 'editor' ? ending(bodyFont(), false) :
  ending(skin.bodySerif ? resolvedTemplateSerif() : templateSans(), false)
const activeMono = () => skin.fontMode === 'editor' ? ending(monoFont(), true) : ending(templateMono(), true)
const activeHead = () => skin.fontMode === 'editor' ? ending(headingFont(), false) :
  ending(skin.serif ? resolvedTemplateSerif() : templateSans(), false)
type Face = { size: number; weight?: number; italic?: boolean; mono?: boolean; serif?: boolean }
const familyOf = (f: Face) => f.mono ? activeMono() : f.serif ? activeHead() : activeBody()
const fontOf = (f: Face) => `${f.italic ? 'italic ' : ''}${f.weight ? f.weight + ' ' : ''}${+f.size.toFixed(2)}px ` + familyOf(f)
const isHan = (c: number) => c >= 0x2e80 && c <= 0x2eff || c >= 0x3040 && c <= 0x30ff || c >= 0x3400 && c <= 0x9fff ||
  c >= 0xac00 && c <= 0xd7af || c >= 0xf900 && c <= 0xfaff || c >= 0x20000 && c <= 0x3fffd
const cjkSerifCache = new Map<string, boolean>(); let cjkSerifOverride: boolean | undefined
const probeMetrics = (ctx: Context, font: string) => {
  ctx.font = font; const m = ctx.measureText(CJK_SERIF_PROBE)
  return [m.width, Number.isFinite(m.fontBoundingBoxAscent) ? m.fontBoundingBoxAscent : 0,
    Number.isFinite(m.fontBoundingBoxDescent) ? m.fontBoundingBoxDescent : 0] as const
}
const metricsDiffer = (a: readonly [number, number, number], b: readonly [number, number, number]) =>
  Math.abs(a[0] - b[0]) > 0.05 || Math.abs(a[1] - b[1]) > 0.05 || Math.abs(a[2] - b[2]) > 0.05
function detectLocalCjkSerif(ctx: Context, hostOs: string = os, loc: Locale = activeLocale()): boolean {
  const realSans = probeMetrics(ctx, '64px sans-serif')
  const realMono = probeMetrics(ctx, '64px monospace')
  ctx.font = '64px sans-serif'
  const narrow = ctx.measureText('iiii').width, broad = ctx.measureText('WWWW').width
  // Headless test hosts return a synthetic constant-per-char width that ignores font family names completely;
  // when neither sans/mono nor narrow/wide glyphs differ, treat the ruler as headless and keep deterministic serif.
  if (!(realSans[0] > 0) || !(broad > narrow + 1) && !metricsDiffer(realSans, realMono)) return true
  const missSans = probeMetrics(ctx, `64px "${CJK_SERIF_ABSENT}", sans-serif`)
  const missMono = probeMetrics(ctx, `64px "${CJK_SERIF_ABSENT}", monospace`)
  for (const family of cjkSerifCandidatesFor(hostOs, loc)) {
    const withSans = probeMetrics(ctx, `64px "${family}", sans-serif`)
    const withMono = probeMetrics(ctx, `64px "${family}", monospace`)
    if (metricsDiffer(withSans, missSans) || metricsDiffer(withMono, missMono)) return true
  }
  return false
}
// Injectable test hook: pass `true` or `false` to pin detection, or `undefined` to restore automatic probing.
export function setLocalCjkSerifForTest(value: boolean | undefined) {
  cjkSerifOverride = value; cjkSerifCache.clear()
}
// Cached zero-permission probe for local CJK serif availability via OffscreenCanvas.measureText.
// In headless test hosts without a native text engine (`ruler === null`), returns `true` deterministically.
export function hasLocalCjkSerif(probeCtx?: Context | null, hostOs: string = os, loc: Locale = activeLocale()): boolean {
  if (cjkSerifOverride !== undefined) return cjkSerifOverride
  const key = `${hostOs}:${loc}`
  if (probeCtx === undefined && cjkSerifCache.has(key)) return cjkSerifCache.get(key)!
  const ctx = probeCtx !== undefined ? probeCtx : canvasRuler()
  if (!ctx) return true
  const found = detectLocalCjkSerif(ctx, hostOs, loc)
  if (probeCtx === undefined) cjkSerifCache.set(key, found)
  return found
}
export const resolvedTemplateSerif = (hostOs: string = os, loc: Locale = activeLocale()) =>
  hasLocalCjkSerif(undefined, hostOs, loc) ? templateSerif(hostOs, loc) : templateSans(hostOs, loc)
export function measure(text: string, f: Face) {
  if (!text) return 0
  return measureRaw(text, f.size, familyOf(f), {
    weight: f.weight, italic: f.italic, fallback: () => guessTextWidth(text, f),
  }) ?? guessTextWidth(text, f)
}
type Style = { face: Face; color: string; back?: string; highlight?: boolean; under?: boolean; strike?: boolean; outline?: boolean }
type Atom = { w: number; text?: string; style?: Style; math?: MathBox; pic?: { path: string; w: number; h: number }
  ink?: string; space?: boolean; wide?: boolean; han?: boolean; track?: number; to?: string; at?: string
  brk?: boolean; hard?: boolean; lead?: number; back?: number }
type Line = { atoms: Atom[]; w: number; above: number; below: number; more?: boolean; wrapped?: boolean }
export type Frame = { id: number; kind: 'quote' | 'code' | 'alert'; left: number; width: number; label?: string; alert?: AlertKind }
export type Slab = { h: number; gap: number; frames: Frame[]; keep?: boolean; starts?: number[]; ends?: number[]
  header?: Slab; pageBreak?: boolean; anchor?: string; section?: string
  suppressHeader?: boolean; suppressFooter?: boolean
  paint: (ctx: Context, x: number, y: number) => void }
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
// Numeric cell detector for right-aligned booktabs table columns.
export const numericCell = /^[+\-\u2212]?(?:[$€£¥₩])?\d[\d,._ ]*(?:\.\d+)?(?:%|‰|\s*(?:ms|s|px|pt|em|KB|MB|GB|KiB|MiB|GiB|×|x))?$/i
export type Run = { x: number; y: number; size: number; w: number; parts: [string, number][] }
export type Area = { x: number; y: number; w: number; h: number; to: string }
export type PlacedPdfImage = { x: number; y: number; w: number; h: number; key: string; image: PdfImage }
export type Layer = { runs: Run[]; areas: Area[]; spots: Map<string, number>; images?: PlacedPdfImage[] }
let layer: Layer | undefined
let pdfEmbed: { map: ReadonlyMap<string, PdfImage>; scale: number } | undefined
const pieces = new RegExp(`[\\u{1F1E6}-\\u{1F1FF}]{2}|[${pict}]${tone}(?:\\u200d[${pict}]${tone})*|` +
  '[\\s\\S]\\p{M}{0,16}', 'gu')
function say(text: string, x: number, y: number, face: Face, w = 0) { if (!layer || !text) return
  const parts = (text.match(pieces) ?? []).map((c): [string, number] => [c, measure(c, face) / face.size])
  layer.runs.push({ x, y, size: face.size, w, parts }) }
const spot = (name: string, y: number) => { if (!layer?.spots.has(name)) layer?.spots.set(name, y) }
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
const kinds = Object.keys(codeColors) as Kind[]
export function picturePath(src: string) {
  if (/^file:/i.test(src)) try { const path = fileURLToPath(src); return local(path) ? path : undefined } catch {
    return undefined }; return isAbsolute(src) && local(src) ? src : undefined
}
const tag = (b: Uint8Array, at: number, text: string) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0))
const le = (b: Uint8Array, at: number, n: number) => {
  let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + b[at + i]; return v }
const be = (b: Uint8Array, at: number, n: number) => {
  let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[at + i]; return v }
const i32 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)
const svgUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
function svgLength(raw: string | undefined): number | undefined {
  if (!raw) return
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*(px|pt|pc|in|cm|mm|em|rem)?\s*$/i.exec(raw)
  if (!m) return
  const n = Number(m[1]), unit = (m[2] ?? 'px').toLowerCase()
  if (!(n > 0 && Number.isFinite(n))) return
  const scale: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, em: 16, rem: 16 }
  return n * (scale[unit] ?? 1)
}
function svgSize(b: Uint8Array) {
  let text: string
  try { text = svgUtf8.decode(b) } catch { return }
  const open = /<svg(?=[\s>/])((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(text)
  if (!open) return
  const attrs: Record<string, string> = {}
  for (const m of open[1].matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const k = m[1].toLowerCase()
    if (!(k in attrs)) attrs[k] = m[2] ?? m[3] ?? ''
  }
  const w = svgLength(attrs.width), h = svgLength(attrs.height)
  const vbParts = (attrs.viewbox ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number)
  const vbW = vbParts.length === 4 && vbParts[2] > 0 && Number.isFinite(vbParts[2]) ? vbParts[2] : undefined
  const vbH = vbParts.length === 4 && vbParts[3] > 0 && Number.isFinite(vbParts[3]) ? vbParts[3] : undefined
  const width = w && h ? w : w && vbW && vbH ? w : h && vbW && vbH ? h * (vbW / vbH) : vbW ?? w ?? 300
  const height = w && h ? h : h && vbW && vbH ? h : w && vbW && vbH ? w * (vbH / vbW) : vbH ?? h ?? 150
  return width > 0 && height > 0 ? { mime: 'image/svg+xml', width, height } : undefined
}
function tiffSize(b: Uint8Array) {
  const little = b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00
  const u16 = (at: number) => little ? le(b, at, 2) : be(b, at, 2)
  const u32 = (at: number) => little ? le(b, at, 4) : be(b, at, 4)
  const ifd = u32(4)
  if (ifd < 8 || ifd + 2 > b.length) return
  const count = Math.min(u16(ifd), 256)
  let width = 0, height = 0
  for (let i = 0; i < count && ifd + 2 + (i + 1) * 12 <= b.length; i++) {
    const o = ifd + 2 + i * 12, id = u16(o), type = u16(o + 2), n = u32(o + 4)
    if (n !== 1 || id !== 256 && id !== 257) continue
    const val = type === 3 ? u16(o + 8) : type === 4 ? u32(o + 8) : type === 1 ? b[o + 8] : 0
    if (id === 256) width = val; else height = val
  }
  return width > 0 && height > 0 ? { mime: 'image/tiff', width, height } : undefined
}
export function pictureSize(b: Uint8Array) {
  if (b[0] === 0x89 && b[1] === 0x50 && b.length > 24) {
    const width = (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0
    const height = (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0
    return width > 0 && height > 0 ? { mime: isApng(b) ? 'image/apng' : 'image/png', width, height } : undefined
  }
  if (tag(b, 0, 'GIF8') && b.length > 10) return { mime: 'image/gif', width: le(b, 6, 2), height: le(b, 8, 2) }
  if (tag(b, 0, 'RIFF') && tag(b, 8, 'WEBP') && b.length > 30) {
    if (tag(b, 12, 'VP8 ') && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a)
      return { mime: 'image/webp', width: le(b, 26, 2) & 0x3fff, height: le(b, 28, 2) & 0x3fff }
    if (tag(b, 12, 'VP8L') && b[20] === 0x2f) { const bits = le(b, 21, 4)
      return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: (bits / 0x4000 & 0x3fff) + 1 } }
    if (tag(b, 12, 'VP8X')) return { mime: 'image/webp', width: le(b, 24, 3) + 1, height: le(b, 27, 3) + 1 }
    return
  }
  if (b[0] === 0x1f && b[1] === 0x8b) {
    const inflated = inflateSvgz(b)
    return inflated ? svgSize(inflated) : undefined
  }
  const ico = icoSize(b)
  if (ico) return { mime: 'image/x-icon', width: ico.width, height: ico.height }
  const iso = isobmffImageInfo(b)
  if (iso) return { mime: iso.mime, width: iso.width, height: iso.height }
  const kind = b[0] === 0xff && b[1] === 0xd8 ? '.jpg' : pictureKind(b)
  if (kind === '.bmp') {
    const dib = le(b, 14, 4)
    const width = dib === 12 ? le(b, 18, 2) : i32(b, 18)
    const height = dib === 12 ? le(b, 20, 2) : Math.abs(i32(b, 22))
    return width > 0 && height > 0 ? { mime: 'image/bmp', width, height } : undefined
  }
  if (kind === '.tif') return tiffSize(b)
  if (kind === '.svg') return svgSize(b)
  if (b[0] !== 0xff || b[1] !== 0xd8) return
  for (let at = 2; at + 9 < b.length;) { if (b[at] !== 0xff) { at++; continue }; const m = b[at + 1]
    if (m === 0xff) { at++; continue }; if (m === 0xda || m === 0xd9) return
    if (m === 0xd8 || m === 0x01 || m >= 0xd0 && m <= 0xd7) { at += 2; continue }
    const size = b[at + 2] << 8 | b[at + 3]
    if (size < 2) return
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { mime: 'image/jpeg', height: b[at + 5] << 8 | b[at + 6], width: b[at + 7] << 8 | b[at + 8] }
    at += 2 + size }
}
const CODEC_GATED_MIMES = new Set(['image/avif', 'image/heic', 'image/heif', 'image/x-icon'])
let exportImageProbeOverride: ((path: string, mime: string) => Promise<boolean> | boolean) | undefined
// Injectable test hook to simulate host OS codec availability during canvas-backed PDF/PNG export preparation.
export function setExportImageProbeForTest(fn: ((path: string, mime: string) => Promise<boolean> | boolean) | undefined) {
  exportImageProbeOverride = fn
}
function pngHasDrawnPixels(bytes: Uint8Array): boolean {
  const png = readPng(bytes), rows = inflateSync(png.data), stride = 1 + png.width * png.colors
  if (rows.length !== stride * png.height) return false
  // For an all-transparent (0,0,0,0) RGBA surface, every PNG filter (0..4) produces 0 for every channel byte.
  for (let y = 0; y < png.height; y++) {
    const start = y * stride + 1, end = start + png.width * png.colors
    for (let i = start; i < end; i++) if (rows[i] !== 0) return true
  }
  return false
}
async function canDecodeForExport(filePath: string, mime: string): Promise<boolean> {
  if (exportImageProbeOverride) return !!(await exportImageProbeOverride(filePath, mime))
  if (!filePath) return true
  try {
    const canvas = new OffscreenCanvas(8, 8)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(filePath, 0, 0, 8, 8)
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png', scale: 1 })).arrayBuffer())
    return pngHasDrawnPixels(bytes)
  } catch (e) {
    // Headless test engines report ERR_FEATURE_UNAVAILABLE_ON_PLATFORM for OffscreenCanvas; keep unit tests deterministic.
    if ((e as { code?: string } | null)?.code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM') return true
    return false
  }
}
function walk(nodes: Node[] | undefined, visit: (n: Node) => void) { for (const n of nodes ?? []) {
  visit(n); walk(n.content, visit) } }
export function localPictures(nodes: Node[]) { const found = new Set<string>()
  walk(nodes, n => { const src = String(n.attrs?.src ?? ''); if (n.type === 'image' &&
    (picturePath(src) || /^data:image\/(?:png|apng|jpe?g|pjpeg|gif|webp|bmp|svg\+xml|tiff|x-icon|vnd\.microsoft\.icon|avif|heic|heif);base64,/i.test(src))) found.add(src) }); return found
}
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
      const rawBytes = path ? new Uint8Array(await readFile(path)) : new Uint8Array(Buffer.from(data, 'base64'))
      const inflated = rawBytes[0] === 0x1f && rawBytes[1] === 0x8b ? inflateSvgz(rawBytes) : undefined
      if (rawBytes[0] === 0x1f && rawBytes[1] === 0x8b && !inflated) { assets.skipped++; continue }
      const bytes = inflated ?? rawBytes
      if (bytes.length > IMAGE_LIMIT || bytes.length > budget) { assets.skipped++; continue }
      const found = inflated ? svgSize(inflated) : pictureSize(bytes)
      if (!found || !found.width || !found.height) { assets.skipped++; continue }
      const ext = found.mime === 'image/svg+xml' ? 'svg' : found.mime === 'image/tiff' ? 'tif' :
        found.mime === 'image/x-icon' ? 'ico' : found.mime === 'image/jpeg' ? 'jpg' : found.mime.slice(6)
      const file = path ?? await keep(bytes, ext)
      if (files && CODEC_GATED_MIMES.has(found.mime) && !(await canDecodeForExport(file, found.mime))) {
        assets.skipped++; continue
      }
      budget -= bytes.length
      assets.images.set(src, { ...found, path: file, bytes })
    } catch { assets.skipped++ } }
  return assets
}
export const releaseAssets = (assets: Assets) => Promise.all(assets.files.map(path => unlink(path).catch(() => {})))
export type LayoutOptions = { title?: string; tocPages?: Map<string, number>; placeholderPages?: boolean }
const plainTextOf = (nodes?: Node[]): string => (nodes ?? []).map(n =>
  n.text ?? (n.type === 'hardBreak' ? ' ' : plainTextOf(n.content))).join('').trim()
export function layout(nodes: Node[], sheet: Sheet, assets: Assets, options: LayoutOptions = {}) {
  const titles = titlesOf(nodes), deep = depths(titles)
  const leading = nodes[0]?.type === 'frontmatter' ? parseFrontMatter(String(nodes[0].attrs?.source ?? ''),
    nodes[0].attrs?.format) : null
  const consumeFront = !!(leading && (skin.masthead || skin.cover))
  const bodySource = consumeFront ? nodes.slice(1) : nodes
  const prepared = skin.magazineToc ? plainNotes(bodySource) : plainNotes(plainToc(bodySource))
  let headings = 0, bodySlabs = 0, nextBreak = false
  const S = sheet.size, room = sheet.height - sheet.top - sheet.bottom, slabs: Slab[] = []
  const air = skin.air, LH = S * skin.lh, colW = sheet.width - sheet.left - sheet.right
  let pending = 0, frames = 0, omitted = 0; const styles = new Map<string, Style>()
  function add(slab: Omit<Slab, 'gap'>, top: number) {
    const brk = nextBreak || !!slab.pageBreak; nextBreak = false
    const gap = slabs.length && !brk ? Math.max(pending, top * air) : 0
    slabs.push({ ...slab, gap, ...brk ? { pageBreak: true } : {} }); pending = 0; return slabs.at(-1)!
  }
  const after = (bottom: number) => { pending = Math.max(pending, bottom * air) }
  function styleOf(marks: Node['marks'], face: Face, color: string): Style {
    const on = (type: string) => marks?.some(m => m.type === type), code = on('code')
    const key = `${face.size}/${face.weight}/${+!!face.serif}/${color}/` + (marks ?? []).map(m => m.type).sort().join()
    let style = styles.get(key); if (style) return style
    style = { face: { size: code ? face.size * 0.88 : face.size, weight: on('bold') ? skin.weight : face.weight,
      italic: on('italic') || face.italic, mono: code, serif: !code && face.serif },
      color: on('link') ? link : code ? inkset().code : color,
      back: code ? (chip ?? undefined) : undefined,
      highlight: !code && on('highlight'),
      outline: code && chip === null && skin.outline,
      under: on('underline') || on('link'), strike: on('strike') }
    styles.set(key, style); return style
  }
  function leads(marks: Node['marks']) { const go = marks?.find(m => m.type === 'goto')?.attrs
    const href = String(marks?.find(m => m.type === 'link')?.attrs?.href ?? '').trim()
    const found = href[0] === '#' ? headingOf(titles, href.slice(1)) : -1
    return { at: go?.at as string | undefined, to: (go?.to as string | undefined) ??
      (found >= 0 ? 'h-' + found : /^(?:https?|mailto):/i.test(href) ? href : undefined) } }
  function atoms(content: Node[], face: Face, color: string, inlineImg = false): Atom[] {
    const out: Atom[] = []
    for (let n of content) { if (n.type === 'hardBreak') { out.push({ w: 0, hard: true }); continue }
      if (n.type === 'mathInline') { const tex = String(n.attrs?.tex ?? ''), set = layoutMath(tex, false, face.size)
        if (set.ok) { out.push({ w: set.box.w + 2, math: set.box, ink: color, lead: 1, text: `$${tex}$`,
          ...leads(n.marks) }); continue }
        n = { type: 'text', text: `$${tex}$`, marks: [...n.marks ?? [], { type: 'code' }] } }
      if (n.type === 'noteBack') { out.push({ w: face.size * 1.25, back: face.size, ink: muted, lead: face.size * 0.3,
        wide: true, to: String(n.attrs?.to ?? '') }); continue }
      if (n.type === 'image') {
        const src = String(n.attrs?.src ?? ''), pic = inlineImg ? assets.images.get(src) : undefined
        if (pic) {
          const maxW = face.size * 6
          let ih = face.size * 1.45, iw = ih * (pic.width / pic.height)
          if (iw > maxW) { iw = maxW; ih = iw * (pic.height / pic.width) }
          out.push({ w: iw + 2, pic: { path: pic.path, w: iw, h: ih }, lead: 1, wide: true,
            text: String(n.attrs?.alt ?? ''), ...leads(n.marks) }); continue
        }
        const alt = String(n.attrs?.alt ?? '') || t('图片', 'Image')
        const style = styleOf([], { ...face, italic: true }, muted)
        out.push({ w: measure(`▧ ${alt}`, style.face), text: `▧ ${alt}`, style, ...leads(n.marks) }); continue }
      if (n.text == null) continue; const style = styleOf(n.marks, face, color), pad = style.face.mono ? 2.2 : 0
      const first = out.length, way = n.marks?.length ? leads(n.marks) : undefined
      for (const [all, space, broad, word] of n.text.matchAll(glyph)) {
        if (space) { const text = space.replace(/[\t\r\n]/g, ' '); out.push({ w: measure(text, style.face), text,
          style, space: true, to: way?.to }); continue }
        const cp = all.codePointAt(0) ?? 0
        out.push({ w: measure(all, style.face), text: all, style, wide: !!broad || !word && !space,
          han: !style.face.mono && !!broad && isHan(cp), ...way }) }
      if (pad && out.length > first) { out[first].lead = pad; out[first].w += pad; out[out.length - 1].w += pad }
    }
    // Subtle CJK letter tracking (0.25-0.3pt) between ideographs, kept tight before closing punctuation.
    if (skin.cjkTrack > 0) for (let i = 0; i < out.length - 1; i++) { const a = out[i], next = out[i + 1]
      if (a.han && a.style && !next.space && !next.hard && !noStart.has(next.text?.[0] ?? '')) {
        const tr = skin.cjkTrack * (a.style.face.size / S); a.track = tr; a.w += tr } }
    for (let i = 1; i < out.length; i++) { const a = out[i], p = out[i - 1]
      a.brk = !a.space && !a.hard && (p.space || p.hard || (a.wide || p.wide || !!a.math || !!p.math) &&
        !noStart.has(a.text?.[0] ?? '') && !noEnd.has(p.text?.at(-1) ?? '')) }
    return out
  }
  function fit(list: Atom[], avail: number) { return list.flatMap(a => {
    if (a.w <= avail || !a.text || a.space || a.math) return [a]; const parts: Atom[] = []; let text = '', w = 0
    for (const ch of a.text) { const step = measure(ch, a.style!.face)
      if (text && w + step > avail) {
        parts.push({ ...a, text, w, brk: parts.length ? true : a.brk }); text = ''; w = 0 }
      text += ch; w += step }; parts.push({ ...a, text, w, brk: parts.length ? true : a.brk })
    return parts }) }
  function lines(list: Atom[], avail: number, face: Face, lh: number): Line[] {
    const out: Line[] = []; let cur: Atom[] = [], x = 0
    const close = (row: Atom[], more = false, wrapped = false) => { while (row.length && row.at(-1)!.space) row.pop()
      const above0 = lh / 2 + face.size * 0.34, below0 = lh - above0
      let above = above0, below = below0; for (const a of row) if (a.math) {
        above = Math.max(above, a.math.h + 2); below = Math.max(below, a.math.d + 2) }
      const trail = row.at(-1)?.track ?? 0
      out.push({ atoms: row, w: sum(row.map(a => a.w)) - trail, above, below, more, wrapped }) }
    for (const atom of fit(list, avail)) {
      if (atom.hard) { close(cur); cur = []; x = 0; continue }; if (atom.space && !cur.length) continue
      if (!atom.space && cur.length && x + atom.w > avail + 0.01) {
        let k = cur.length
        if (!atom.brk) { k = cur.length - 1; while (k > 0 && !cur[k].brk) k--; if (k <= 0) k = cur.length }
        const rest = cur.slice(k); close(cur.slice(0, k), !!cur[k - 1].space || !!rest[0]?.space, true); cur = rest
        while (cur[0]?.space) cur.shift()
        x = sum(cur.map(a => a.w))
      }; cur.push(atom); x += atom.w
    }; if (cur.length || !out.length) close(cur); return out
  }
  // Distributes remaining line measure across word spaces and CJK/wide inter-character gaps on soft-wrapped lines.
  function justifyLine(row: Line, avail: number): Line {
    if (!row.wrapped || row.atoms.length < 2) return row
    const extra = avail - row.w
    if (extra <= 0.5 || extra > avail * 0.48) return row
    const slots = new Float64Array(row.atoms.length - 1); let total = 0
    for (let i = 0; i < row.atoms.length - 1; i++) {
      const a = row.atoms[i], b = row.atoms[i + 1]
      if (a.space) { slots[i] = 2; total += 2; continue }
      if (b.space) continue
      const expandable = (a.wide || b.wide || !!a.pic || !!b.pic || !!a.math || !!b.math) &&
        !noEnd.has(a.text?.at(-1) ?? '') && !noStart.has(b.text?.[0] ?? '')
      if (expandable) { slots[i] = 1; total += 1 }
    }
    if (!total) return row
    const atoms = row.atoms.map((a, i) => {
      const w = i < slots.length ? slots[i] : 0
      if (!w) return a
      const add = extra * (w / total)
      return { ...a, w: a.w + add, track: (a.track ?? 0) + add }
    })
    return { ...row, atoms, w: avail }
  }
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
    // Pre-pass: paint continuous natural Icy dual-layer watercolor highlighter brush strokes across contiguous runs.
    let hx = x
    for (let i = 0; i < line.atoms.length;) {
      const a = line.atoms[i]
      if (!a.style?.highlight) { hx += a.w; i++; continue }
      const startX = hx; let spanW = 0, maxZ = a.style.face.size, j = i
      while (j < line.atoms.length && line.atoms[j].style?.highlight) {
        const b = line.atoms[j]; spanW += b.w; maxZ = Math.max(maxZ, b.style!.face.size); j++ }
      const trail = line.atoms[j - 1].track ?? 0
      drawHighlight(ctx, startX, base, Math.max(0, spanW - trail), maxZ, skin.look)
      hx += spanW; i = j
    }
    let at = x; for (let i = 0; i < line.atoms.length;) { const a = line.atoms[i]
      if (a.math) { drawMath(ctx, a.math, at + (a.lead ?? 0), base, a.ink ?? ink); at += a.w; i++; continue }
      if (a.back) { returnArrow(ctx, at + (a.lead ?? 0), base, a.back, a.ink ?? ink); at += a.w; i++; continue }
      if (a.pic) { ctx.drawImage(a.pic.path, at + (a.lead ?? 0), base - a.pic.h * 0.78, a.pic.w, a.pic.h); at += a.w; i++; continue }
      let j = i + 1, text = a.text ?? '', w = a.w
      while (j < line.atoms.length && line.atoms[j].style === a.style && !line.atoms[j].lead && !line.atoms[j - 1].track) {
        text += line.atoms[j].text ?? ''; w += line.atoms[j++].w }
      const s = a.style!, z = s.face.size
      if (s.back) { ctx.fillStyle = s.back; ctx.beginPath()
        ctx.roundRect(at, base - z * 0.96, w, z * 1.28, 2.5); ctx.fill() }
      else if (s.outline) { ctx.strokeStyle = border; ctx.lineWidth = 0.5; ctx.beginPath()
        ctx.roundRect(at + 0.25, base - z * 0.94, w - 0.5, z * 1.24, 2.5); ctx.stroke() }
      ctx.font = fontOf(s.face); ctx.fillStyle = s.color; ctx.fillText(text, at + (a.lead ?? 0), base)
      if (s.under) ctx.fillRect(at, base + z * 0.14, w, Math.max(0.5, z * 0.055))
      if (s.strike) ctx.fillRect(at, base - z * 0.3, w, Math.max(0.5, z * 0.055))
      at += w; i = j }
  }
  const take = (env: Env) => { const m = env.marker; env.marker = undefined; return m }
  type TextOptions = { face: Face; color: string; lh: number; align?: unknown; top: number; bottom: number
    heading?: number; title?: string; section?: string; pageBreak?: boolean }
  function text(content: Node[] | undefined, env: Env, o: TextOptions) {
    const inlineImg = isInlineWithText(content)
    const segments: Node[][] = [[]]
    for (const n of content ?? []) if (!inlineImg && n.type === 'image' && assets.images.has(String(n.attrs?.src ?? '')))
      segments.push([n], []); else segments.at(-1)!.push(n)
    let first = true; for (const part of segments) {
      if (!inlineImg && part.length === 1 && part[0].type === 'image' && assets.images.has(String(part[0].attrs?.src))) {
        picture(part[0], env, first ? o.top : S * 0.3); first = false; continue }
      const list = atoms(part, o.face, o.color, inlineImg), bare = !content?.length && !env.tight
      if (!list.length && (!first || !env.marker && !bare)) continue
      const rawRows = lines(list, env.width, o.face, o.lh)
      const rows = o.align === 'justify' ? rawRows.map(r => justifyLine(r, env.width)) : rawRows
      const made: Slab[] = [], mark = take(env)
      const title = first ? o.title : undefined
      rows.forEach((row, i) => {
        const ruled = skin.h1 !== 'none' && !!o.heading && o.heading <= 2 && i === rows.length - 1
        const offset = o.align === 'center' ? (env.width - row.w) / 2 : o.align === 'right' ? env.width - row.w : 0
        made.push(add({ h: row.above + row.below + (ruled ? S * 0.55 : 0), frames: env.frames,
          keep: !!o.heading, anchor: first && i === 0 ? title : undefined,
          section: first && i === 0 ? o.section : undefined,
          pageBreak: first && i === 0 && o.pageBreak,
          paint(ctx, x, y) { const base = y + row.above
            if (i === 0) { if (title) spot(title, y); mark?.(ctx, x, base) }
            drawLine(ctx, row, x + env.left + offset, base)
            if (ruled) { const at = y + row.above + row.below + S * 0.5, heavy = skin.h1 === 'accent' && o.heading === 1
              ctx.fillStyle = heavy ? skin.accent : border
              ctx.fillRect(x + env.left, at - (heavy ? 0.8 : 0.4), env.width, heavy ? 1.6 : 0.8)
              if (skin.h1 === 'tab' && o.heading === 1) { ctx.fillStyle = skin.accent
                ctx.fillRect(x + env.left, at - 0.9, S * 3.4, 1.8) } } } }, first && i === 0 ? o.top : 0)) })
      if (!o.heading && made.length >= 2) made[0].keep = true
      if (!o.heading && made.length >= 3) made[made.length - 2].keep = true; first = false }
    after(o.bottom)
  }
  function drawTags(ctx: Context, tagList: string[], left: number, y: number, width: number, face: Face) {
    let cx = left, cy = y; const padX = face.size * 0.65, h = face.size * 1.68, gapX = face.size * 0.55, gapY = face.size * 0.5
    for (const item of tagList) {
      const tw = measure(item, face), pw = Math.min(width, tw + 2 * padX)
      if (cx > left && cx + pw > left + width) { cx = left; cy += h + gapY }
      if (skin.tagBg) { rounded(ctx, cx, cy, pw, h, 3); ctx.fillStyle = skin.tagBg; ctx.fill() }
      else { rounded(ctx, cx + 0.25, cy + 0.25, pw - 0.5, h - 0.5, 3); ctx.strokeStyle = border; ctx.lineWidth = 0.5; ctx.stroke() }
      ctx.font = fontOf(face); ctx.fillStyle = skin.tagInk
      const shown = clip(item, face, pw - 2 * padX), base = cy + h / 2 + face.size * 0.34
      ctx.fillText(shown, cx + padX, base); say(shown + ' ', cx + padX, base, face, tw)
      cx += pw + gapX
    }
    return cy - y + h
  }
  function measureTagsHeight(tagList: string[], width: number, face: Face) {
    if (!tagList.length) return 0
    let cx = 0, rows = 1; const padX = face.size * 0.65, h = face.size * 1.68, gapX = face.size * 0.55, gapY = face.size * 0.5
    for (const item of tagList) { const pw = Math.min(width, measure(item, face) + 2 * padX)
      if (cx > 0 && cx + pw > width) { cx = 0; rows++ }; cx += pw + gapX }
    return rows * h + (rows - 1) * gapY
  }
  // Typographic masthead for Editorial / Tech / Social / Minimal from parsed YAML/TOML front matter.
  function emitMasthead(meta: FrontMatterMeta) {
    if (meta.category) {
      const face: Face = { size: S * 0.8, weight: skin.weight }
      const label = meta.category.toUpperCase()
      add({ h: face.size * 1.45, frames: [], keep: true, paint(ctx, x, y) {
        const base = y + face.size * 1.05; ctx.font = fontOf(face); ctx.fillStyle = skin.accent
        ctx.fillText(clip(label, face, colW), x, base); say(label, x, base, face) } }, 0)
      after(S * 0.45)
    }
    if (meta.title) {
      const z = S * 1.9, face: Face = { size: z, weight: skin.weight, serif: skin.serif }
      const rows = lines(atoms([{ type: 'text', text: meta.title }], face, skin.head), colW, face, z * 1.18)
      rows.forEach((row, i) => add({ h: row.above + row.below, frames: [], keep: true,
        paint: (ctx, x, y) => drawLine(ctx, row, x, y + row.above) }, i === 0 ? 0 : 0))
      after(S * 0.55)
    }
    if (meta.subtitle) {
      const z = S * 1.08, face: Face = { size: z }
      const rows = lines(atoms([{ type: 'text', text: meta.subtitle }], face, quiet), colW, face, z * 1.5)
      rows.forEach((row, i) => add({ h: row.above + row.below, frames: [], keep: i === 0,
        paint: (ctx, x, y) => drawLine(ctx, row, x, y + row.above) }, i === 0 ? S * 0.25 : 0))
      after(S * 0.65)
    }
    const info = [meta.author, meta.date, meta.version].filter(Boolean).join('  ·  ')
    if (info) {
      const face: Face = { size: S * 0.86 }
      const rows = lines(atoms([{ type: 'text', text: info }], face, muted), colW, face, face.size * 1.45)
      rows.forEach((row, i) => add({ h: row.above + row.below, frames: [], keep: true,
        paint: (ctx, x, y) => drawLine(ctx, row, x, y + row.above) }, i === 0 ? S * 0.25 : 0))
      after(S * 0.55)
    }
    if (meta.tags.length) {
      const face: Face = { size: S * 0.78, weight: skin.weight }, th = measureTagsHeight(meta.tags, colW, face)
      add({ h: th + 2, frames: [], keep: true, paint(ctx, x, y) { drawTags(ctx, meta.tags, x, y + 1, colW, face) } }, S * 0.35)
      after(S * 0.6)
    }
    add({ h: 1, frames: [], paint(ctx, x, y) { ctx.fillStyle = border; ctx.fillRect(x, y, colW, 0.6) } }, S * 0.55)
    after(S * 1.35)
  }
  // Dedicated cover page for Report template (full cover page on finite PDF sheets; hero cover on long PNG).
  function emitCover(meta: FrontMatterMeta | null) {
    const finite = sheet.height <= 2000
    const title = meta?.title || titles[0]?.title || options.title || t('未命名文稿', 'Untitled')
    const eyebrow = (meta?.category || t('专刊报告', 'REPORT')).toUpperCase()
    const subtitle = meta?.subtitle ?? ''
    const titleSize = finite ? 36 : 34, subSize = finite ? 13 : 16, eyeSize = finite ? 9.5 : 12
    const metaSize = finite ? 9.5 : 12.5, tagSize = finite ? 8.5 : 11
    const titleFace: Face = { size: titleSize, weight: skin.weight, serif: skin.serif }
    const subFace: Face = { size: subSize }, eyeFace: Face = { size: eyeSize, weight: skin.weight }
    const metaFace: Face = { size: metaSize }, tagFace: Face = { size: tagSize, weight: skin.weight }
    const titleRows = lines(atoms([{ type: 'text', text: title }], titleFace, skin.head), colW, titleFace, titleSize * 1.16)
    const subRows = subtitle ? lines(atoms([{ type: 'text', text: subtitle }], subFace, quiet), colW, subFace, subSize * 1.52) : []
    const metaPairs: [string, string][] = []
    if (meta?.author) metaPairs.push([t('作者', 'Author'), meta.author])
    if (meta?.date) metaPairs.push([t('日期', 'Date'), meta.date])
    if (meta?.version) metaPairs.push([t('版本', 'Version'), meta.version])
    const tagsH = meta?.tags.length ? measureTagsHeight(meta.tags, colW, tagFace) : 0
    const metaBlockH = (metaPairs.length ? metaPairs.length * metaSize * 1.9 + 14 : 0) + (tagsH ? tagsH + 14 : 0)
    const titleH = sum(titleRows.map(r => r.above + r.below)), subH = sum(subRows.map(r => r.above + r.below))
    const heroH = eyeSize * 1.8 + 18 + titleH + (subH ? 18 + subH : 0) + (metaBlockH ? 34 + metaBlockH : 0) + 28
    const coverH = finite ? room : heroH
    add({ h: coverH, frames: [], suppressHeader: true, suppressFooter: true, paint(ctx, x, y) {
      let at = finite ? y + Math.min(room * 0.14, 96) : y + 12
      ctx.font = fontOf(eyeFace); ctx.fillStyle = skin.accent
      ctx.fillText(clip(eyebrow, eyeFace, colW), x, at + eyeSize); say(eyebrow, x, at + eyeSize, eyeFace)
      at += eyeSize * 1.6
      ctx.fillStyle = skin.accent; ctx.fillRect(x, at, 28, 1.5)
      at += finite ? 30 : 20
      for (const row of titleRows) { drawLine(ctx, row, x, at + row.above); at += row.above + row.below }
      if (subRows.length) { at += finite ? 20 : 14
        for (const row of subRows) { drawLine(ctx, row, x, at + row.above); at += row.above + row.below } }
      if (metaPairs.length || meta?.tags.length) {
        let foot = finite ? Math.max(at + 36, y + coverH - metaBlockH - 12) : at + 26
        ctx.fillStyle = border; ctx.fillRect(x, foot, colW, 0.6); foot += 14
        for (const [k, v] of metaPairs) {
          const base = foot + metaSize * 1.05
          ctx.font = fontOf(metaFace); ctx.fillStyle = muted; ctx.fillText(k, x, base); say(k + ' ', x, base, metaFace)
          ctx.fillStyle = ink; const vx = x + (finite ? 64 : 84)
          ctx.fillText(clip(v, metaFace, colW - (vx - x)), vx, base); say(v, vx, base, metaFace)
          foot += metaSize * 1.9
        }
        if (meta?.tags.length) { foot += 6; drawTags(ctx, meta.tags, x, foot, colW, tagFace) }
      }
      if (!finite) { ctx.fillStyle = border; ctx.fillRect(x, y + coverH - 2, colW, 0.6) }
    } }, 0)
    if (finite) nextBreak = true; else after(S * 1.8)
  }
  // Magazine-style numbered [TOC] with ink-blue numbers, dotted warm leaders and right-aligned PDF page numbers.
  function emitMagazineToc(env: Env, standalone = false) {
    if (!titles.length) return
    const headFace: Face = { size: S * 0.82, weight: skin.weight }
    const label = t('目录', 'CONTENTS')
    add({ h: headFace.size * 2.1, frames: env.frames, keep: true, suppressHeader: standalone, paint(ctx, x, y) {
      const base = y + headFace.size * 1.1; ctx.font = fontOf(headFace); ctx.fillStyle = muted
      ctx.fillText(label, x + env.left, base); say(label, x + env.left, base, headFace)
      ctx.fillStyle = border; ctx.fillRect(x + env.left, base + headFace.size * 0.65, env.width, 0.6) } },
      standalone ? 0 : S * 0.6)
    after(S * 0.5)
    let major = 0
    titles.forEach((h, i) => {
      const d = deep[i] ?? 0, isMajor = d === 0
      if (isMajor) major++
      const num = isMajor ? String(major).padStart(2, '0') : ''
      const numFace: Face = { size: S * 0.9, weight: skin.weight }
      const titleFace: Face = { size: isMajor ? S : S * 0.92, weight: isMajor ? skin.weight : 400,
        serif: isMajor && skin.serif }
      const pageFace: Face = { size: S * 0.88 }
      const pageStr = options.tocPages ? String(options.tocPages.get('h-' + i) ?? '') :
        options.placeholderPages ? '99' : ''
      const rowH = isMajor ? S * 2.05 : S * 1.72
      const numCol = S * 2.1, indent = isMajor ? 0 : numCol + Math.max(0, d - 1) * S * 1.15
      const pageW = pageStr ? measure(pageStr, pageFace) : 0
      const maxTitleW = Math.max(40, env.width - (isMajor ? numCol : indent) - (pageW ? pageW + S * 1.6 : 0))
      const shown = clip(h.title, titleFace, maxTitleW), titleW = measure(shown, titleFace)
      add({ h: rowH, frames: env.frames, keep: i === 0 && titles.length > 1, suppressHeader: standalone, paint(ctx, x, y) {
        const left = x + env.left, base = y + rowH / 2 + titleFace.size * 0.34
        if (num) { ctx.font = fontOf(numFace); ctx.fillStyle = skin.accent; ctx.fillText(num, left, base)
          say(num + ' ', left, base, numFace, numCol) }
        const tx = left + (isMajor ? numCol : indent)
        ctx.font = fontOf(titleFace); ctx.fillStyle = isMajor ? ink : quiet; ctx.fillText(shown, tx, base)
        say(shown, tx, base, titleFace, titleW)
        if (pageStr) {
          const dotFrom = tx + titleW + S * 0.55, dotTo = left + env.width - pageW - S * 0.55
          if (dotTo > dotFrom + 4) { ctx.fillStyle = rule
            for (let dx = dotFrom; dx < dotTo; dx += 4.2) ctx.fillRect(dx, base - 1.2, 0.9, 0.9) }
          ctx.font = fontOf(pageFace); ctx.fillStyle = muted; ctx.textAlign = 'right'
          ctx.fillText(pageStr, left + env.width, base); ctx.textAlign = 'left'
          say(' ' + pageStr, left + env.width - pageW, base, pageFace, pageW)
        }
        layer?.areas.push({ x: left, y: y + 1, w: env.width, h: rowH - 2, to: 'h-' + i })
      } }, isMajor && i > 0 ? S * 0.16 : 0)
    })
    if (standalone && sheet.height <= 2000) nextBreak = true
    else after(S * 1.2)
  }
  function picture(n: Node, env: Env, top: number) {
    const src = String(n.attrs?.src ?? ''), pic = assets.images.get(src)!, mark = take(env), { to } = leads(n.marks)
    const k = Math.min(1, env.width / pic.width, room * 0.72 / pic.height), w = pic.width * k, h = pic.height * k
    add({ h: h + 4, frames: env.frames, paint(ctx, x, y) { if (mark) mark(ctx, x, y + S)
      const left = x + env.left + (env.width - w) / 2, candidate = layer && pdfEmbed?.map.get(src)
      const s = pdfEmbed?.scale ?? 1, rasterPixels = w * s * h * s
      const embedDirect = candidate && (candidate.kind === 'jpeg'
        ? candidate.data.length <= Math.max(64 * 1024, rasterPixels * 1.5)
        : candidate.width * candidate.height <= rasterPixels * 1.15 ||
          candidate.data.length <= Math.max(64 * 1024, rasterPixels * 0.6))
      if (embedDirect) (layer!.images ??= []).push({ x: left, y: y + 2, w, h, key: src, image: candidate })
      else ctx.drawImage(pic.path, left, y + 2, w, h)
      if (to) layer?.areas.push({ x: left, y: y + 2, w, h, to }) } }, top); after(S * 0.6)
  }
  function code(value: string, language: unknown, env: Env, label = '', note = '') {
    const face: Face = { size: S * 0.85, mono: true }, lh = face.size * 1.52, padX = S * 1.05, padY = S * 0.8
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
    const top = label ? S * 1.45 : padY, plain = fontOf(face), slant = fontOf({ ...face, italic: true })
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
    const face: Face = { size: S * 0.92 }, lh = face.size * 1.5, padX = S * 0.7, padY = S * 0.45
    const books = skin.booktabs
    const padL = (c: number) => books && c === 0 ? 0 : padX
    const padR = (c: number) => books && c === cols - 1 ? 0 : padX
    const rawCells = rows.map(r => r.map(cell => { const header = cell.type === 'tableHeader'
      const content = (cell.content ?? []).flatMap((p, i) => [...i ? [{ type: 'hardBreak' }] : [], ...p.content ?? []])
      const explicit = cell.attrs?.textAlign ?? cell.content?.[0]?.attrs?.textAlign
      const rawText = plainTextOf(cell.content)
      return { atoms: atoms(content, header ? { ...face, weight: skin.weight } : face, header ? skin.head : env.color),
        header, explicit, rawText } }))
    // Auto-detect numeric columns for tabular right-alignment when no explicit Markdown alignment is given.
    const numericCol = Array<boolean>(cols).fill(false)
    if (books) for (let c = 0; c < cols; c++) { let seen = 0, allNum = true
      for (const r of rawCells) { const cell = r[c]; if (!cell || cell.header || !cell.rawText) continue
        seen++; if (!numericCell.test(cell.rawText)) { allNum = false; break } }
      numericCol[c] = seen > 0 && allNum }
    const cells = rawCells.map(r => r.map((cell, c) => ({ ...cell,
      align: cell.explicit || (numericCol[c] ? 'right' : undefined) })))
    const natural = Array<number>(cols).fill(0), least = Array<number>(cols).fill(0)
    for (const r of cells) r.forEach((cell, c) => { let line = 0
      for (const a of cell.atoms) if (a.hard) { natural[c] = Math.max(natural[c], line); line = 0 } else {
        line += a.w; if (!a.space) least[c] = Math.max(least[c], Math.min(a.w, env.width / cols)) }
      natural[c] = Math.max(natural[c], line) })
    let widths = natural.map((w, c) => w + padL(c) + padR(c) + 1)
    if (sum(widths) > env.width) {
      const mins = least.map((w, c) => w + padL(c) + padR(c) + 1), spare = env.width - sum(mins)
      if (spare <= 0) widths = mins.map(w => w * env.width / sum(mins))
      else { const grow = widths.map((w, i) => Math.max(0, w - mins[i])), total = sum(grow)
        widths = mins.map((m, i) => m + (total ? spare * grow[i] / total : spare / cols)) } }
    else if (skin.wide) { const k = env.width / sum(widths); widths = widths.map(w => w * k) }
    const lefts = widths.map((_, i) => sum(widths.slice(0, i))), full = sum(widths), mark = take(env)
    let header: Slab | undefined, dataRow = 0
    cells.forEach((r, ri) => {
      const laid = r.map((cell, c) => lines(cell.atoms, Math.max(12, widths[c] - padL(c) - padR(c)), face, lh))
      const h = Math.max(lh, ...laid.map(ls => sum(ls.map(l => l.above + l.below)))) + 2 * padY
      const shaded = r.length > 0 && r.every(cell => cell.header), isLast = ri === cells.length - 1
      const zebra = !shaded && ++dataRow % 2 === 0 && skin.zebra
      const slab = add({ h, frames: env.frames, header, keep: shaded && ri === 0, paint(ctx, x, y) {
        const left = x + env.left; if (ri === 0 && mark) mark(ctx, x, y + padY + lh / 2 + face.size * 0.34)
        if (shaded && skin.th) { ctx.fillStyle = skin.th; ctx.fillRect(left, y, full, h) }
        else if (zebra) { ctx.fillStyle = zebra; ctx.fillRect(left, y, full, h) }
        if (books) {
          // Booktabs: zero vertical rules, 0.6pt header midrule & outer rules, 0.25pt warm row hairlines.
          if (ri === 0) { ctx.fillStyle = skin.tableHeadRule; ctx.fillRect(left, y, full, 0.6) }
          if (shaded) { ctx.fillStyle = skin.tableHeadRule; ctx.fillRect(left, y + h - 0.6, full, 0.6) }
          else if (isLast) { ctx.fillStyle = skin.tableHeadRule; ctx.fillRect(left, y + h - 0.6, full, 0.6) }
          else { ctx.fillStyle = border; ctx.fillRect(left, y + h - 0.25, full, 0.25) }
        } else {
          ctx.fillStyle = border; ctx.fillRect(left, y, full, 0.75); ctx.fillRect(left, y + h - 0.75, full, 0.75)
          for (let c = 0; c <= cols; c++)
            ctx.fillRect(left + Math.min(full - 0.75, c < cols ? lefts[c] : full), y, 0.75, h)
        }
        laid.forEach((ls, c) => { let top = y + padY, pL = padL(c), pR = padR(c)
          for (const line of ls) { const space = widths[c] - pL - pR, align = r[c].align
            const shift = align === 'center' ? (space - line.w) / 2 : align === 'right' ? space - line.w : 0
            drawLine(ctx, line, left + lefts[c] + pL + shift, top + line.above); top += line.above + line.below } })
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
        align: n.attrs?.textAlign, top: 0, bottom: env.tight ? S * 0.3 : S * 0.78 })
      case 'heading': {
        const z = S * [1.75, 1.38, 1.18, 1.06, 1, 0.94][level - 1]
        const headingText = plainTextOf(n.content)
        const hlh = z * skin.hlh
        const chapterBreak = skin.cover && level === 1 && bodySlabs > 0 && sheet.height <= 2000
        return text(n.content, env, { face: { size: z, weight: skin.weight, serif: skin.serif },
          color: level === 6 ? muted : skin.head, lh: hlh,
          title: titlesOf([n]).length ? 'h-' + headings++ : undefined,
          section: level <= 2 && headingText ? headingText : undefined,
          pageBreak: chapterBreak,
          align: n.attrs?.textAlign, top: S * (level <= 2 ? 1.5 : 1.15), bottom: S * (level <= 2 ? 0.8 : 0.6),
          heading: level }) }
      case 'toc': if (skin.cover) return; return emitMagazineToc(env, false)
      case 'blockquote': {
        const kind = isAlertKind(n.attrs?.alert) ? n.attrs!.alert : null
        if (kind) {
          const tone = alertTone(kind, skin.look)
          const title = typeof n.attrs?.alertTitle === 'string' && n.attrs.alertTitle.trim() ?
            n.attrs.alertTitle.trim() : t(alertMeta[kind].zh, alertMeta[kind].en)
          const frame: Frame = { id: ++frames, kind: 'alert', alert: kind, left: env.left, width: env.width }
          const padX = S * 1.1, padTop = S * 0.78, padBot = S * 0.68, from = slabs.length
          const titleSize = S * 0.94, titleFace: Face = { size: titleSize, weight: skin.weight }
          const iconSize = S * 1.08, iconGap = S * 0.45
          const titleAvail = Math.max(40, env.width - 2 * padX - iconSize - iconGap)
          const titleRows = lines(atoms([{ type: 'text', text: title }], titleFace, tone.title),
            titleAvail, titleFace, titleSize * 1.38)
          const mark = take(env)
          titleRows.forEach((row, i) => add({
            h: (i === 0 ? padTop : 0) + row.above + row.below + (i === titleRows.length - 1 ? S * 0.25 : 0),
            frames: [...env.frames, frame], keep: true,
            paint(ctx, x, y) {
              const base = y + (i === 0 ? padTop : 0) + row.above
              if (i === 0) {
                mark?.(ctx, x, base)
                drawAlertIcon(ctx, kind, x + env.left + padX, base - iconSize * 0.82, iconSize, tone.icon)
              }
              drawLine(ctx, row, x + env.left + padX + iconSize + iconGap, base)
            },
          }, i === 0 ? S * 0.45 : 0))
          blocks(n.content, { ...env, left: env.left + padX, width: env.width - 2 * padX, color: skin.ink,
            frames: [...env.frames, frame] })
          if (slabs.length > from) {
            (slabs[from].starts ??= []).push(frame.id)
            const tailSlab = slabs.at(-1)!
            ;(tailSlab.ends ??= []).push(frame.id)
            tailSlab.h += padBot
          }
          return after(S * 0.9)
        }
        const frame: Frame = { id: ++frames, kind: 'quote', left: env.left, width: env.width }
        const from = slabs.length, indent = skin.quoteRail ? S * 1.15 : S * 1.5; after(S * 0.25)
        blocks(n.content, { ...env, left: env.left + indent, width: env.width - indent, color: quiet,
          frames: [...env.frames, frame], marker: take(env) })
        if (slabs.length > from) {
          (slabs[from].starts ??= []).push(frame.id); (slabs.at(-1)!.ends ??= []).push(frame.id) }
        return after(S * 0.8) }
      case 'bulletList': case 'orderedList': case 'taskList': return list(n, env)
      case 'codeBlock': return code((n.content ?? []).map(c => c.text ?? '').join(''), n.attrs?.language, env,
        n.attrs?.language ? languageLabel(n.attrs.language) : '')
      case 'table': return table(n, env)
      case 'horizontalRule': { const mark = take(env); add({ h: 1, frames: env.frames, paint(ctx, x, y) {
        if (mark) mark(ctx, x, y); ctx.fillStyle = rule; ctx.fillRect(x + env.left, y, env.width, 0.6) } }, S * 1.15)
        return after(S * 1.15) }
      case 'diagram': return diagram(n, env)
      case 'mathBlock': return display(n, env)
      case 'image': return assets.images.has(String(n.attrs?.src ?? '')) ? picture(n, env, S * 0.5) :
        text([n], env, { face: { size: S }, color: env.color, lh: LH, top: 0, bottom: S * 0.8 })
      default: if (n.content) blocks(n.content, env); else if (n.text) text([n], env, { face: { size: S },
        color: env.color, lh: LH, top: 0, bottom: S * 0.8 })
    }
  }
  function blocks(list: Node[] | undefined, env: Env) { for (const n of list ?? []) {
      const before = slabs.length; block(n, env); if (env.depth === 0 && slabs.length > before) bodySlabs++ }
    if (env.marker) { const mark = take(env)!; add({ h: LH, frames: env.frames, paint: (ctx, x, y) =>
      mark(ctx, x, y + S * 1.2) }, 0) } }
  const rootEnv: Env = { left: 0, width: colW, frames: [], color: ink, depth: 0 }
  if (skin.cover) {
    emitCover(leading)
    if (titles.length) emitMagazineToc(rootEnv, true)
  } else if (consumeFront && leading) {
    emitMasthead(leading)
  }
  blocks(prepared, rootEnv)
  return { slabs, omitted }
}
export type Placed = { slab: Slab; y: number }
// Paginates slabs with strict widow/orphan keeping, table header repetition, and explicit chapter/cover breaks.
export function paginate(slabs: Slab[], sheet: Sheet, limit = PAGE_LIMIT) {
  const top = sheet.top, bottom = sheet.height - sheet.bottom, room = bottom - top, pages: Placed[][] = [[]]
  let y = top, truncated = false; for (let i = 0; i < slabs.length; i++) {
    const s = slabs[i]; let page = pages.at(-1)!
    if (s.pageBreak && page.length) {
      if (pages.length >= limit) { truncated = true; break }
      pages.push(page = []); y = top
    }
    let need = (page.length ? s.gap : 0) + s.h
    if (s.keep && page.length) { let chain = need
      for (let j = i; slabs[j].keep && j + 1 < slabs.length && j < i + 6 && !slabs[j + 1].pageBreak; j++)
        chain += slabs[j + 1].gap + slabs[j + 1].h
      if (chain <= room) need = chain }
    if (page.length && y + need > bottom + 0.01) {
      if (pages.length >= limit) { truncated = true; break }; pages.push(page = []); y = top
      if (s.header) { page.push({ slab: s.header, y }); y += s.header.h } }
    if (page.length) y += s.gap; page.push({ slab: s, y }); y += s.h
  }; return { pages, truncated }
}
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
    if (s.frame.kind === 'quote') {
      if (skin.quoteRail) { ctx.fillStyle = skin.bar; ctx.fillRect(x, s.top, skin.quoteRailWidth, s.bottom - s.top) }
      continue
    }
    if (s.frame.kind === 'alert' && s.frame.alert) {
      const tone = alertTone(s.frame.alert, skin.look)
      const top = s.start ? s.top : s.top - 4, bottom = s.end ? s.bottom : s.bottom + 4, r = 6
      const corners = [s.start ? r : 0, s.start ? r : 0, s.end ? r : 0, s.end ? r : 0]
      if (tone.bg) {
        rounded(ctx, x, top, w, bottom - top, corners); ctx.fillStyle = tone.bg; ctx.fill()
      } else {
        rounded(ctx, x + 0.35, top + 0.35, w - 0.7, bottom - top - 0.7, corners)
        ctx.strokeStyle = tone.border; ctx.lineWidth = 0.65; ctx.stroke()
      }
      continue
    }
    const top = s.start ? s.top : s.top - 5, bottom = s.end ? s.bottom : s.bottom + 5, r = 4
    const corners = [s.start ? r : 0, s.start ? r : 0, s.end ? r : 0, s.end ? r : 0]
    if (skin.fill) { rounded(ctx, x, top, w, bottom - top, corners); ctx.fillStyle = skin.fill; ctx.fill() }
    if (skin.outline) { rounded(ctx, x + 0.3, top + 0.3, w - 0.6, bottom - top - 0.6, corners)
      ctx.strokeStyle = border; ctx.lineWidth = 0.6; ctx.stroke() }
    if (s.start && s.frame.label) { const label = s.frame.label
      if (skin.badge === 'pill') { const z = sheet.size * 0.7, face: Face = { size: z, weight: 500 }
        const pw = measure(label, face) + z * 1.5, ph = z * 1.62
        const px = x + sheet.size * 0.9, py = top + sheet.size * 0.34
        rounded(ctx, px, py, pw, ph, ph / 2); ctx.fillStyle = skin.accent; ctx.fill()
        ctx.font = fontOf(face); ctx.fillStyle = '#FFFFFF'; ctx.fillText(label, px + z * 0.75, py + ph * 0.72)
      } else { const face: Face = { size: sheet.size * 0.7, mono: true }
        ctx.font = fontOf(face); ctx.fillStyle = muted
        ctx.fillText(label, x + w - measure(label, face) - sheet.size * 0.95, top + sheet.size * 1.05) } }
  }
}
export type Footer = { text: string; right?: string; warn?: boolean }
export type GalleryMeta = { left?: string; right?: string }
export function paint(ctx: Context, placed: Placed[], sheet: Sheet, footer?: Footer, header?: string,
  notes?: Layer, meta?: GalleryMeta, embed?: { map: ReadonlyMap<string, PdfImage>; scale: number }) {
  const { width, height } = ctx.canvas, gallery = sheet.gallery
  ctx.fillStyle = sheet.paper; ctx.fillRect(0, 0, width, height)
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; frame(ctx, placed, sheet)
  try { layer = notes; pdfEmbed = embed; for (const { slab, y } of placed) slab.paint(ctx, sheet.left, y) }
  finally { layer = undefined; pdfEmbed = undefined }
  const span = width - sheet.left - sheet.right
  // Flat gallery card top meta bar (Social Card).
  if (gallery && (meta?.left || meta?.right)) {
    const face: Face = { size: Math.max(9, sheet.size * 0.72), weight: 400 }, base = gallery.metaTop
    ctx.font = fontOf(face)
    if (meta.left) { ctx.fillStyle = muted; ctx.textAlign = 'left'
      ctx.fillText(clip(meta.left, face, span * (meta.right ? 0.72 : 1)), sheet.left, base) }
    if (meta.right) { ctx.fillStyle = skin.accent; ctx.textAlign = 'right'
      ctx.fillText(meta.right, width - sheet.right, base); ctx.textAlign = 'left' }
  }
  // Calm running header: top-right current section/title in warm stone, no synthetic italic.
  if (header) {
    const face: Face = skin.calmChrome ? { size: sheet.size * 0.76 } : { size: sheet.size * 0.78, serif: skin.serif }
    const base = sheet.top * 0.54
    ctx.font = fontOf(face); ctx.fillStyle = muted
    if (skin.calmChrome) {
      ctx.textAlign = 'right'; ctx.fillText(clip(header, face, span * 0.78), width - sheet.right, base)
      ctx.fillStyle = border; ctx.fillRect(sheet.left, base + 7, span, 0.45)
    } else {
      ctx.textAlign = 'center'; ctx.fillText(clip(header, face, span), width / 2, base)
      ctx.fillStyle = border; ctx.fillRect(sheet.left, base + 8, span, 0.7)
    }
    ctx.textAlign = 'left'
  }
  if (footer) {
    const face: Face = { size: Math.max(8, sheet.size * 0.75) }
    ctx.font = fontOf(face); ctx.fillStyle = footer.warn ? warning : muted
    if (gallery) {
      const ruleY = height - gallery.footRule, mid = ruleY + (gallery.footRule / 2) + face.size * 0.3
      ctx.fillStyle = border; ctx.fillRect(sheet.left, ruleY, span, 0.75)
      ctx.fillStyle = footer.warn ? warning : muted
      if (footer.right) {
        ctx.textAlign = 'left'; ctx.fillText(clip(footer.text, face, span * 0.75), sheet.left, mid)
        ctx.textAlign = 'right'; ctx.fillStyle = skin.accent; ctx.fillText(footer.right, width - sheet.right, mid)
      } else { ctx.textAlign = 'center'; ctx.fillText(clip(footer.text, face, span), width / 2, mid) }
    } else {
      ctx.textAlign = 'center'
      ctx.fillText(clip(footer.text, face, span), width / 2, height - sheet.bottom / 2 + 3)
    }
    ctx.textAlign = 'left'
  }
}
async function render(draw: (ctx: Context) => void, width: number, height: number, scale: number) {
  const canvas = new OffscreenCanvas(width, height); draw(canvas.getContext('2d'))
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png', scale })).arrayBuffer())
}
export class Cancelled extends Error {}
export function drawHighlight(ctx: Context, x: number, base: number, w: number, z: number, look: Look) {
  if (!(w > 0)) return
  const hl = highlightTone(look)
  if (look === 'mono') {
    ctx.fillStyle = hl.base
    ctx.fillRect(x, base - z * 0.28, w, z * 0.42)
    ctx.fillStyle = hl.monoRule ?? hl.edge
    ctx.fillRect(x, base + z * 0.14, w, Math.max(0.65, z * 0.06))
    return
  }
  const pad = Math.min(2.2, z * 0.16), skew = Math.min(2.4, z * 0.15)
  const x0 = x - pad, x1 = x + w + pad
  ctx.fillStyle = hl.base
  ctx.beginPath()
  ctx.moveTo(x0 + skew, base - z * 0.84)
  ctx.lineTo(x1 + skew * 0.6, base - z * 0.80)
  ctx.lineTo(x1 - skew * 0.5, base + z * 0.18)
  ctx.lineTo(x0 - skew * 0.8, base + z * 0.21)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = hl.wash
  ctx.beginPath()
  ctx.moveTo(x0 + skew * 0.4, base - z * 0.46)
  ctx.lineTo(x1 + skew * 0.2, base - z * 0.42)
  ctx.lineTo(x1 - skew * 0.7, base + z * 0.16)
  ctx.lineTo(x0 - skew * 0.4, base + z * 0.19)
  ctx.closePath()
  ctx.fill()
}
export function drawAlertIcon(ctx: Context, kind: AlertKind, x: number, y: number, size: number, color: string) {
  const s = size / 24
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s)
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.9; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  if (kind === 'note') {
    ctx.beginPath(); ctx.arc(12, 12, 9.5, 0, Math.PI * 2); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(12, 16); ctx.lineTo(12, 12); ctx.stroke()
    ctx.beginPath(); ctx.arc(12, 8, 0.9, 0, Math.PI * 2); ctx.fill()
  } else if (kind === 'tip') {
    ctx.beginPath(); ctx.arc(12, 9.5, 5.5, Math.PI * 0.78, Math.PI * 2.22); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(8.5, 13.8); ctx.lineTo(9.4, 16.5); ctx.lineTo(14.6, 16.5); ctx.lineTo(15.5, 13.8); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(9.5, 19); ctx.lineTo(14.5, 19); ctx.moveTo(10.5, 21.5); ctx.lineTo(13.5, 21.5); ctx.stroke()
  } else if (kind === 'important') {
    ctx.beginPath(); ctx.moveTo(4, 4.5); ctx.lineTo(20, 4.5); ctx.lineTo(20, 17); ctx.lineTo(8.5, 17)
    ctx.lineTo(4, 21); ctx.closePath(); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(12, 8); ctx.lineTo(12, 12); ctx.stroke()
    ctx.beginPath(); ctx.arc(12, 14.6, 0.9, 0, Math.PI * 2); ctx.fill()
  } else if (kind === 'warning') {
    ctx.beginPath(); ctx.moveTo(12, 3.2); ctx.lineTo(21.4, 19.8); ctx.lineTo(2.6, 19.8); ctx.closePath(); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(12, 9.4); ctx.lineTo(12, 13.8); ctx.stroke()
    ctx.beginPath(); ctx.arc(12, 16.9, 0.9, 0, Math.PI * 2); ctx.fill()
  } else {
    ctx.beginPath()
    ctx.moveTo(8.5, 2.8); ctx.lineTo(15.5, 2.8); ctx.lineTo(21.2, 8.5); ctx.lineTo(21.2, 15.5)
    ctx.lineTo(15.5, 21.2); ctx.lineTo(8.5, 21.2); ctx.lineTo(2.8, 15.5); ctx.lineTo(2.8, 8.5); ctx.closePath(); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(12, 8.2); ctx.lineTo(12, 12.8); ctx.stroke()
    ctx.beginPath(); ctx.arc(12, 16.2, 0.9, 0, Math.PI * 2); ctx.fill()
  }
  ctx.restore()
}
export function returnArrow(ctx: Context, x: number, base: number, z: number, color: string) {
  const right = x + z * 0.78, left = x + z * 0.06, top = base - z * 0.7, mid = base - z * 0.3, r = z * 0.16
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = Math.max(0.7, z * 0.075); ctx.lineCap = 'round'
  ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(right, top); ctx.lineTo(right, mid - r)
  ctx.arcTo(right, mid, right - r, mid, r); ctx.lineTo(left, mid); ctx.moveTo(left + z * 0.24, mid - z * 0.21)
  ctx.lineTo(left, mid); ctx.lineTo(left + z * 0.24, mid + z * 0.21); ctx.stroke(); ctx.restore()
}
export type Format = 'pdf' | 'png'
export type PrintOptions = { title?: string; words?: number; dim?: boolean; pageSize?: ExportPageSize
  fontMode?: ExportFontMode; editorialGround?: EditorialGround; socialPalette?: SocialPaletteId
  socialLayout?: SocialLayout }
export type Print = { id: TemplateId; format: Format; skin: Skin; sheet: Sheet; title: string; colophon: string
  editorialGround: EditorialGround; socialPalette: SocialPaletteId; socialLayout: SocialLayout; fontMode: ExportFontMode }
// Kami warm neutrals and single ink-blue accent (#1B365D): no cool grays, no heavy 700 bold, no decorative H1 rules.
const kamiBase: Omit<Skin, 'paper' | 'running' | 'lh' | 'cover' | 'fontMode'> = {
  ink: '#141413', muted: '#6B6A64', quiet: '#4E5346', soft: '#FAF9F5', chip: '#EDEBE2',
  border: '#E8E6DC', rule: '#D6D3C7', link: '#1B365D', marker: '#F3E7B8', warning: '#9E5A14',
  box: '#9C9A91', code: '#2C2B28', text: '#3D3D3A', check: '#1B365D', tick: '#FFFFFF',
  bar: '#D6D3C7', head: '#141413', accent: '#1B365D', th: null, fill: '#FAF9F5', zebra: null,
  tagBg: '#FAF9F5', tagInk: '#3D3D3A', tableHeadRule: '#504E49',
  serif: true, bodySerif: true, look: 'kami', weight: 500, air: 1, hlh: 1.28, cjkTrack: 0.28,
  h1: 'none', badge: 'quiet', wide: true, outline: false, booktabs: true, quoteRail: false, quoteRailWidth: 1,
  magazineToc: true, masthead: true, calmChrome: true }
export type SkinOptions = { editorialGround?: EditorialGround; socialPalette?: SocialPaletteId; fontMode?: ExportFontMode }
export function skinOf(id: TemplateId, format: Format, dim = false, o: SkinOptions = {}): Skin {
  const fontMode: ExportFontMode = o.fontMode === 'editor' ? 'editor' : 'template'
  const ground: EditorialGround = o.editorialGround === 'white' ? 'white' : 'parchment'
  const pal = socialPalettes[o.socialPalette && o.socialPalette in socialPalettes ? o.socialPalette : 'parchment']
  const socialDark = (o.socialPalette ?? 'parchment') !== 'parchment'
  switch (id) {
    case 'editorial':
      if (dim && format === 'png' && !o.editorialGround) return { ...night, fontMode, weight: 500, serif: true,
        bodySerif: true, h1: 'none', hlh: 1.28, lh: 1.62, cjkTrack: 0.28, booktabs: true, wide: true,
        quoteRail: false, magazineToc: true, masthead: true, calmChrome: true }
      return { ...kamiBase, fontMode, paper: ground === 'white' ? '#FFFFFF' : '#F5F4ED',
        lh: format === 'pdf' ? 1.54 : 1.62, running: format === 'pdf', cover: false }
    case 'report':
      return { ...kamiBase, fontMode, paper: '#F5F4ED', lh: format === 'pdf' ? 1.54 : 1.62,
        running: format === 'pdf', cover: true }
    case 'tech':
      return { ink: '#141413', muted: '#6B6A64', quiet: '#504E49', soft: '#FAF9F5', chip: '#E4ECF5',
        border: '#E8E6DC', rule: '#D6D3C7', link: '#1B365D', marker: '#F3E7B8', warning: '#9E5A14',
        box: '#9C9A91', code: '#1B365D', text: '#2C2B28', check: '#1B365D', tick: '#FFFFFF',
        bar: '#D6D3C7', paper: '#FFFFFF', head: '#141413', accent: '#1B365D', th: '#FAF9F5', fill: '#FAF9F5',
        zebra: '#FAF9F5', tagBg: '#E4ECF5', tagInk: '#1B365D', tableHeadRule: '#504E49',
        serif: false, bodySerif: false, look: 'light', fontMode, weight: 500, air: 0.86,
        lh: format === 'pdf' ? 1.45 : 1.48, hlh: 1.28, cjkTrack: 0.25, h1: 'none', badge: 'quiet', wide: true,
        outline: false, running: format === 'pdf', booktabs: true, quoteRail: true, quoteRailWidth: 1.4,
        magazineToc: true, masthead: true, cover: false, calmChrome: true }
    case 'social':
      return { ink: pal.ink, muted: pal.muted, quiet: pal.muted, soft: pal.surface, chip: pal.surface,
        border: pal.rule, rule: pal.rule, link: pal.accent, marker: socialDark ? '#4B3E1E' : '#F3E7B8',
        warning: socialDark ? '#E8AE68' : '#9E5A14', box: pal.muted, code: pal.ink, text: pal.ink,
        check: pal.accent, tick: pal.paper, bar: pal.rule, paper: pal.paper, head: pal.ink, accent: pal.accent,
        th: null, fill: pal.surface, zebra: null, tagBg: pal.surface, tagInk: pal.accent, tableHeadRule: pal.muted,
        serif: true, bodySerif: false, look: socialDark ? 'dark' : 'kami', fontMode, weight: 500, air: 1.14,
        lh: format === 'pdf' ? 1.54 : 1.66, hlh: 1.28, cjkTrack: 0.28, h1: 'none', badge: 'quiet', wide: true,
        outline: false, running: false, booktabs: true, quoteRail: false, quoteRailWidth: 1,
        magazineToc: true, masthead: true, cover: false, calmChrome: true }
    case 'minimal':
      return { ink: '#141413', muted: '#6B6A64', quiet: '#504E49', soft: '#FFFFFF', chip: null,
        border: '#D9D7CE', rule: '#6B6A64', link: '#141413', marker: '#E8E6DC', warning: '#3D3D3A',
        box: '#6B6A64', code: '#141413', text: '#262624', check: '#141413', tick: '#FFFFFF',
        bar: '#B8B5AA', paper: '#FFFFFF', head: '#141413', accent: '#141413', th: null, fill: null, zebra: null,
        tagBg: null, tagInk: '#3D3D3A', tableHeadRule: '#141413',
        serif: false, bodySerif: false, look: 'mono', fontMode, weight: 500, air: 0.96,
        lh: format === 'pdf' ? 1.52 : 1.55, hlh: 1.28, cjkTrack: 0.25, h1: 'none', badge: 'quiet', wide: true,
        outline: true, running: false, booktabs: true, quoteRail: true, quoteRailWidth: 1,
        magazineToc: true, masthead: true, cover: false, calmChrome: true }
  }
}
export type SheetOptions = { editorialGround?: EditorialGround; socialPalette?: SocialPaletteId; socialLayout?: SocialLayout }
export function sheetOf(id: TemplateId, format: Format, dim = false, pageSize: ExportPageSize = 'a4',
  o: SheetOptions = {}): Sheet {
  const paper = skinOf(id, format, dim, o).paper, pdf = format === 'pdf', base = pageSize === 'letter' ? LETTER : A4
  switch (id) {
    case 'editorial': return pdf ? { ...base, top: 72, right: 64, bottom: 64, left: 64, size: 10.2, paper } :
      { ...LONG, top: 60, right: 64, bottom: 60, left: 64, size: 14.5, paper }
    case 'report': return pdf ? { ...base, top: 72, right: 64, bottom: 64, left: 64, size: 10.2, paper } :
      { ...LONG, top: 60, right: 64, bottom: 60, left: 64, size: 14.5, paper }
    case 'tech': return pdf ? { ...base, top: 62, right: 54, bottom: 58, left: 54, size: 10, paper } :
      { width: 860, height: 8192, top: 50, right: 54, bottom: 50, left: 54, size: 13.8, paper }
    case 'social':
      if (pdf) return { ...base, top: 74, right: 64, bottom: 78, left: 64, size: 10.5, paper,
        gallery: { metaTop: 34, footRule: 42 } }
      if (o.socialLayout === 'cards') return { width: SOCIAL_CARD_WIDTH, height: SOCIAL_CARD_HEIGHT,
        top: 76, right: 56, bottom: 78, left: 56, size: 14.5, paper, gallery: { metaTop: 34, footRule: 46 } }
      return { width: 780, height: 8192, top: 88, right: 76, bottom: 96, left: 76, size: 15.5, paper,
        gallery: { metaTop: 38, footRule: 52 } }
    case 'minimal': return pdf ? { ...base, top: 58, right: 58, bottom: 60, left: 58, size: 10, paper } :
      { ...LONG, top: 54, right: 58, bottom: 54, left: 58, size: 14.5, paper }
  }
}
export const colophonOf = (title: string, words: number) => `${title} · ${t(`${words} 字`, `${words} words`)}`
export function printOf(id: TemplateId, format: Format, o: PrintOptions = {}): Print {
  const title = o.title ?? '', fontMode: ExportFontMode = o.fontMode === 'editor' ? 'editor' : 'template'
  const editorialGround: EditorialGround = o.editorialGround === 'white' ? 'white' : 'parchment'
  const socialPalette: SocialPaletteId = o.socialPalette && o.socialPalette in socialPalettes ? o.socialPalette : 'parchment'
  const socialLayout: SocialLayout = o.socialLayout === 'cards' ? 'cards' : 'long'
  const skin = skinOf(id, format, o.dim, { editorialGround, socialPalette, fontMode })
  const sheet = sheetOf(id, format, o.dim, o.pageSize, { editorialGround, socialPalette, socialLayout })
  return { id, format, skin, sheet, title, colophon: id === 'social' ? colophonOf(title, o.words ?? 0) : '',
    editorialGround, socialPalette, socialLayout, fontMode }
}
export type DrawPagesOptions = { scale?: number; headerFooter?: boolean; onProgress?: (done: number, total: number) => void }
// Renders PDF pages with two-pass pagination for real TOC page numbers and section-aware calm running headers.
export async function drawPages(nodes: Node[], assets: Assets, alive = () => true, sheet = A4, limit = PAGE_LIMIT,
  print?: Print, options: DrawPagesOptions = {}) {
  const style = print?.skin ?? day, scale = options.scale ?? 2, showChrome = options.headerFooter ?? true
  if (!alive()) throw new Cancelled()
  await yieldTurn(); if (!alive()) throw new Cancelled()
  const needsToc = style.magazineToc && (style.cover && titlesOf(nodes).length > 0 || hasToc(nodes))
  let laid = inInks(style, () => layout(nodes, sheet, assets, { title: print?.title, placeholderPages: needsToc }))
  let paged = paginate(laid.slabs, sheet, limit)
  if (needsToc) {
    const tocPages = new Map<string, number>()
    paged.pages.forEach((placed, idx) => { for (const { slab } of placed)
      if (slab.anchor && !tocPages.has(slab.anchor)) tocPages.set(slab.anchor, idx + 1) })
    laid = inInks(style, () => layout(nodes, sheet, assets, { title: print?.title, tocPages }))
    paged = paginate(laid.slabs, sheet, limit)
  }
  const { pages, truncated } = paged, { omitted } = laid, total = pages.length, pictures: Uint8Array[] = []
  const layers: Layer[] = []
  const pdfImages = new Map<string, PdfImage>()
  for (const [src, pic] of assets.images) {
    if (!alive()) throw new Cancelled()
    const prepared = await preparePdfImageAsync(pic.mime, pic.bytes, alive)
    if (prepared) pdfImages.set(src, prepared)
  }
  const embed = pdfImages.size ? { map: pdfImages, scale } : undefined
  let currentSection = ''
  for (let n = 0; n < total; n++) {
    if (!alive()) throw new Cancelled()
    if (n > 0) await yieldTurn()
    if (!alive()) throw new Cancelled()
    const placed = pages[n], suppressHeader = placed.some(p => p.slab.suppressHeader)
    const suppressFooter = placed.some(p => p.slab.suppressFooter)
    const sectionsOnPage = placed.map(p => p.slab.section).filter((s): s is string => !!s)
    const pageSection = sectionsOnPage[0] || currentSection
    if (sectionsOnPage.length) currentSection = sectionsOnPage.at(-1)!
    const number = `${n + 1} / ${total}`
    const calmFoot = print?.title ? `${n + 1} · ${print.title}` : number
    const footText = suppressFooter ? '' : print?.colophon ? (showChrome ? `${print.colophon} · ${number}` : print.colophon) :
      showChrome ? (style.calmChrome ? calmFoot : number) : ''
    const last = truncated && n === total - 1
    const footer: Footer | undefined = last ? { text: t(`${number} · 仅导出前 ${limit} 页`,
      `${number} · first ${limit} pages only`), warn: true } : footText ? { text: footText } : undefined
    const header = showChrome && style.running && n > 0 && !suppressHeader ? (pageSection || print?.title || undefined) : undefined
    const meta: GalleryMeta | undefined = sheet.gallery ? { left: print?.title, right: showChrome ? `${String(n + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}` : undefined } : undefined
    const picture = await inInks(style, () => render(
      ctx => paint(ctx, placed, sheet, footer, header, layers[n] = { runs: [], areas: [], spots: new Map() }, meta, embed),
      sheet.width, sheet.height, scale))
    if (!alive()) throw new Cancelled()
    pictures.push(picture)
    options.onProgress?.(n + 1, total)
  }
  return { pictures, layers, truncated, omitted, pages: total }
}
// Renders 3:4 paginated social gallery cards at exact 1242 x 1660 pixels each.
export async function drawCards(nodes: Node[], assets: Assets, alive = () => true, print?: Print,
  options: { limit?: number; onProgress?: (done: number, total: number) => void
    render?: (draw: (ctx: Context) => void, width: number, height: number, scale: number) => Promise<Uint8Array> } = {}) {
  const activePrint = print ?? printOf('social', 'png', { socialLayout: 'cards' })
  const style = activePrint.skin, sheet = activePrint.sheet, limit = options.limit ?? CARD_LIMIT
  const paintCard = options.render ?? render
  if (!alive()) throw new Cancelled()
  await yieldTurn(); if (!alive()) throw new Cancelled()
  const { slabs, omitted } = inInks(style, () => layout(nodes, sheet, assets, { title: activePrint.title }))
  const { pages, truncated } = paginate(slabs, sheet, limit), total = pages.length, pictures: Uint8Array[] = []
  const leading = nodes[0]?.type === 'frontmatter' ? parseFrontMatter(String(nodes[0].attrs?.source ?? ''),
    nodes[0].attrs?.format) : null
  const topLeft = leading?.category || activePrint.title
  for (let n = 0; n < total; n++) {
    if (!alive()) throw new Cancelled()
    if (n > 0) await yieldTurn()
    if (!alive()) throw new Cancelled()
    const tag = `${String(n + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`
    const last = truncated && n === total - 1
    const footer: Footer = last ? { text: t(`仅导出前 ${limit} 张卡片`, `First ${limit} cards only`), right: tag, warn: true } :
      { text: activePrint.colophon || activePrint.title, right: tag }
    const meta: GalleryMeta = { left: topLeft, right: tag }
    const rawPicture = await inInks(style, () => paintCard(
      ctx => paint(ctx, pages[n], sheet, footer, undefined, undefined, meta),
      sheet.width, sheet.height, SOCIAL_CARD_SCALE))
    const picture = await compactPngAsync(rawPicture, alive)
    if (!alive()) throw new Cancelled()
    pictures.push(picture)
    options.onProgress?.(n + 1, total)
  }
  return { pictures, truncated, omitted, pages: total, width: Math.round(sheet.width * SOCIAL_CARD_SCALE),
    height: Math.round(sheet.height * SOCIAL_CARD_SCALE) }
}
export async function drawLong(nodes: Node[], assets: Assets, sheet = LONG, dim = false, print?: Print, scale = 2) {
  const { drawing, truncated, omitted, height } = sketch(nodes, assets, sheet, dim, print, scale)
  return { bytes: await compactPngAsync(await drawing), truncated, omitted, width: Math.round(sheet.width * scale),
    height: Math.round(height * scale) }
}
const sketch = (nodes: Node[], assets: Assets, sheet: Sheet, dim: boolean, print: Print | undefined, scale: number) =>
  inInks(print?.skin ?? dim, () => {
    const maxLogical = Math.min(sheet.height, Math.floor(CANVAS_EDGE / scale))
    const { slabs, omitted } = layout(nodes, sheet, assets, { title: print?.title })
    const { placed, height, truncated } = column(slabs, sheet, maxLogical)
    const note = truncated ? { text: t('⋯ 内容过长，长图在此截断', '⋯ Too long for one picture: cut here'),
      warn: true } : print?.colophon ? { text: print.colophon } : undefined
    const page = dim && !print ? { ...sheet, paper: night.paper } : sheet
    const leading = nodes[0]?.type === 'frontmatter' ? parseFrontMatter(String(nodes[0].attrs?.source ?? ''),
      nodes[0].attrs?.format) : null
    const meta: GalleryMeta | undefined = page.gallery ? { left: leading?.category || print?.title,
      right: leading?.date || undefined } : undefined
    const drawing = render(ctx => paint(ctx, placed, page, note, undefined, undefined, meta), sheet.width, height, scale)
    return { drawing, truncated, omitted, height }
  })
