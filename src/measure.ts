import { OffscreenCanvas, platform, type CanvasRenderingContext2D as Context } from 'nsh'
import { activeLocale, bodyFont, headingFont, monoFont } from './commands'
import { canvasFontList } from './fonts'

// Shared lightweight text measurer backed by a single OffscreenCanvas(4, 4) and a count + UTF-16 byte-bounded LRU
// cache. Used by UI controls (shell, panels), export layout (pages), diagrams (pele), and math layout without
// duplicating rulers or pulling heavy export/math modules into startup.
export type MeasureFace = {
  size: number
  weight?: number
  italic?: boolean
  mono?: boolean
  serif?: boolean
  /** Optional resolved CSS font-family list (overrides the default editor body/heading/mono stack). */
  family?: string
}

export const MEASURE_CACHE_COUNT = 8192
export const MEASURE_CACHE_BYTES = 1 << 20

const os = platform.os
const ended = new Map<string, string>()
const ending = (list: string, mono = false) => {
  const loc = activeLocale(), key = (mono ? 'm:' : 's:') + loc + ':' + list, hit = ended.get(key)
  if (hit) return hit
  if (ended.size > 32) ended.clear()
  const full = canvasFontList(list, os, mono, true, loc)
  ended.set(key, full)
  return full
}

const familyOf = (f: MeasureFace) =>
  f.family ?? (f.mono ? ending(monoFont(), true) : f.serif ? ending(headingFont(), false) : ending(bodyFont(), false))

const fontCss = (size: number, family: string, weight?: number, italic?: boolean) =>
  `${italic ? 'italic ' : ''}${weight ? weight + ' ' : ''}${+size.toFixed(2)}px ${family}`

const wide = (c: number) => c >= 0x1100 && (c <= 0x115f || c >= 0x2e80 && c <= 0xa4cf || c >= 0xac00 &&
  c <= 0xd7a3 || c >= 0xf900 && c <= 0xfaff || c >= 0xfe30 && c <= 0xfe4f || c >= 0xff00 && c <= 0xff60 ||
  c >= 0xffe0 && c <= 0xffe6 || c >= 0x1f000 && c <= 0x1faff || c >= 0x20000 && c <= 0x3fffd)

export function guessTextWidth(text: string, f: MeasureFace): number {
  let w = 0
  for (const ch of text) w += f.size * (wide(ch.codePointAt(0)!) ? 1 : f.mono ? 0.55 : ch === ' ' ? 0.27 :
    /[A-Z]/.test(ch) ? 0.64 : /[mwMW]/.test(ch) ? 0.8 : /[ilj.,;:!'|]/.test(ch) ? 0.26 : 0.52)
  return w * (f.weight && f.weight >= 600 ? 1.04 : f.weight && f.weight >= 500 ? 1.02 : 1)
}

let ruler: Context | null | undefined

export function canvasRuler(): Context | null {
  if (ruler === undefined) {
    try {
      ruler = new OffscreenCanvas(4, 4).getContext('2d')
      ruler.font = '16px sans-serif'
      if (!(ruler.measureText('MMMM').width > 0)) ruler = null
    } catch {
      ruler = null
    }
  }
  return ruler
}

// LRU width cache bounded by both entry count and estimated UTF-16 byte footprint.
class WidthCache {
  private map = new Map<string, [width: number, bytes: number]>()
  private used = 0
  constructor(readonly maxCount: number, readonly maxBytes: number) {}
  get(key: string): number | undefined {
    const hit = this.map.get(key)
    if (!hit) return undefined
    this.map.delete(key)
    this.map.set(key, hit)
    return hit[0]
  }
  set(key: string, width: number): number {
    const cost = 64 + key.length * 2
    this.drop(key)
    if (cost > this.maxBytes) return width
    this.map.set(key, [width, cost])
    this.used += cost
    for (const [old] of this.map) {
      if (this.map.size > this.maxCount || this.used > this.maxBytes) this.drop(old)
      else break
    }
    return width
  }
  private drop(key: string) {
    const hit = this.map.get(key)
    if (hit) { this.used -= hit[1]; this.map.delete(key) }
  }
  get size() { return this.map.size }
  get bytes() { return this.used }
  clear() { this.map.clear(); this.used = 0 }
}

const cache = new WidthCache(MEASURE_CACHE_COUNT, MEASURE_CACHE_BYTES)

export function clearMeasureCache() { cache.clear() }
export function measureCacheStats() {
  return { size: cache.size, bytes: cache.bytes, maxCount: cache.maxCount, maxBytes: cache.maxBytes }
}

// Measures text in an explicit CSS font-family at 16x scale (so native engines that quantize to integer points retain
// fractional precision). Returns `null` when no native ruler is available and no fallback estimator is supplied.
export function measureRaw(
  text: string,
  size: number,
  family: string,
  opts?: { weight?: number; italic?: boolean; fallback?: () => number },
): number | null {
  if (!text) return 0
  const key = fontCss(size, family, opts?.weight, opts?.italic) + '\u0000' + text
  const known = cache.get(key)
  if (known !== undefined) return known
  const ctx = canvasRuler()
  let w = 0
  if (ctx) {
    ctx.font = fontCss(size * 16, family, opts?.weight, opts?.italic)
    w = ctx.measureText(text).width / 16
  }
  if (!(w > 0)) {
    if (!opts?.fallback) return ctx ? 0 : null
    w = opts.fallback()
  }
  return cache.set(key, w)
}

export function measure(text: string, f: MeasureFace): number {
  if (!text) return 0
  const family = familyOf(f)
  return measureRaw(text, f.size, family, {
    weight: f.weight,
    italic: f.italic,
    fallback: () => guessTextWidth(text, f),
  }) ?? guessTextWidth(text, f)
}
