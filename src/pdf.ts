import { deflate, deflateSync, inflate, inflateSync } from 'zlib'
import { Cancelled, yieldTurn, type Layer } from './pages'
// A PDF made of page pictures, with embedded JPEG (/DCTDecode) and native-resolution opaque PNG (/FlateDecode)
// XObjects placed over the page background so photos and screenshots are never inflated into huge re-rasterized bitmaps.
// Each page canvas is drawn on opaque paper first, so its unused alpha channel is stripped to plain 8-bit gray or RGB.
export type Png = { width: number; height: number; colors: number; data: Uint8Array }
export type PdfImage = { kind: 'jpeg' | 'png'; width: number; height: number; colors: 1 | 3; data: Uint8Array }
const latin = new TextEncoder()
const fail = (message: string): never => { throw Object.assign(Error(message), { code: 'EINVAL' }) }
const u32 = (b: Uint8Array, at: number) => (b[at] << 24 | b[at + 1] << 16 | b[at + 2] << 8 | b[at + 3]) >>> 0
const writeU32 = (n: number) => [n >>> 24 & 0xff, n >>> 16 & 0xff, n >>> 8 & 0xff, n & 0xff]

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(type: string, body: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < 4; i++) c = CRC_TABLE[(c ^ type.charCodeAt(i)) & 0xff] ^ (c >>> 8)
  for (let i = 0; i < body.length; i++) c = CRC_TABLE[(c ^ body[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// The size, the channels and the compressed rows of a PNG with 8 bits a channel and no interlacing.
export function readPng(bytes: Uint8Array): Png {
  const sign = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 33 || sign.some((v, i) => bytes[i] !== v)) fail('Not a PNG image.')
  let width = 0, height = 0, colors = 0; const parts: Uint8Array[] = []
  for (let at = 8; at + 8 <= bytes.length;) {
    const size = u32(bytes, at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8)), body = at + 8
    if (body + size + 4 > bytes.length) fail('The PNG image is cut short.')
    if (type === 'IHDR') { width = u32(bytes, body); height = u32(bytes, body + 4)
      const depth = bytes[body + 8], kind = bytes[body + 9], laced = bytes[body + 12]
      colors = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[kind] ?? 0
      if (depth !== 8 || !colors || laced) fail('Unsupported PNG layout.')
    } else if (type === 'IDAT') parts.push(bytes.subarray(body, body + size)); else if (type === 'IEND') break
    at = body + size + 4
  }; if (!width || !height || !parts.length) fail('The PNG image has no pixels.')
  const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0
  for (const part of parts) { data.set(part, at); at += part.length }; return { width, height, colors, data }
}

function hasPngTransparencyChunk(bytes: Uint8Array): boolean {
  for (let at = 8; at + 8 <= bytes.length;) {
    const size = u32(bytes, at), body = at + 8
    if (body + size + 4 > bytes.length) return false
    const t0 = bytes[at + 4], t1 = bytes[at + 5], t2 = bytes[at + 6], t3 = bytes[at + 7]
    // tRNS
    if (t0 === 0x74 && t1 === 0x52 && t2 === 0x4e && t3 === 0x53) return true
    // IEND
    if (t0 === 0x49 && t1 === 0x45 && t2 === 0x4e && t3 === 0x44) break
    at = body + size + 4
  }
  return false
}

// Inspects a JPEG stream for direct PDF 1.4 /DCTDecode embedding: must be 8-bit 1- or 3-component baseline/extended/
// progressive DCT with a scan segment and identity EXIF orientation (rotated/CMYK/lossless JPEGs fall back to Canvas).
export function pdfJpegInfo(b: Uint8Array): { width: number; height: number; colors: 1 | 3 } | undefined {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined
  let found: { width: number; height: number; colors: 1 | 3 } | undefined
  for (let at = 2; at + 2 <= b.length;) {
    if (b[at] !== 0xff) return undefined
    while (at < b.length && b[at] === 0xff) at++
    if (at >= b.length) return undefined
    const m = b[at++]
    if (m === 0xda) return found
    if (m === 0xd9) return undefined
    if (m === 0xd8 || m === 0x01 || m >= 0xd0 && m <= 0xd7) continue
    if (at + 2 > b.length) return undefined
    const len = b[at] << 8 | b[at + 1]
    if (len < 2 || at + len > b.length) return undefined
    if (m === 0xe1 && len >= 16) {
      const p = at + 2, end = at + len
      if (b[p] === 0x45 && b[p + 1] === 0x78 && b[p + 2] === 0x69 && b[p + 3] === 0x66 && b[p + 4] === 0 && b[p + 5] === 0) {
        const tiff = p + 6
        const le = b[tiff] === 0x49 && b[tiff + 1] === 0x49
        const be = b[tiff] === 0x4d && b[tiff + 1] === 0x4d
        if ((le || be) && tiff + 8 <= end) {
          const r16 = (o: number) => le ? b[o] | b[o + 1] << 8 : b[o] << 8 | b[o + 1]
          const r32 = (o: number) => (le
            ? b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24
            : b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]) >>> 0
          if (r16(tiff + 2) === 0x002a) {
            const ifd = tiff + r32(tiff + 4)
            if (ifd + 2 <= end) {
              const count = r16(ifd)
              for (let i = 0; i < count && ifd + 2 + (i + 1) * 12 <= end; i++) {
                const entry = ifd + 2 + i * 12
                if (r16(entry) === 0x0112) {
                  const orient = r16(entry + 8)
                  if (orient !== 1 && orient !== 0) return undefined
                  break
                }
              }
            }
          }
        }
      }
    } else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (m !== 0xc0 && m !== 0xc1 && m !== 0xc2 || len < 8 + 2) return undefined
      const precision = b[at + 2]
      const height = b[at + 3] << 8 | b[at + 4], width = b[at + 5] << 8 | b[at + 6], colors = b[at + 7]
      if (precision !== 8 || !width || !height || colors !== 1 && colors !== 3) return undefined
      found = { width, height, colors }
    }
    at += len
  }
  return undefined
}

function isAlphaAllOpaque(rows: Uint8Array, width: number, height: number, colors: number): boolean {
  const stride = 1 + width * colors, alphaOffset = colors - 1
  if (rows.length !== stride * height) return false
  const prev = new Uint8Array(width)
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride, kind = rows[rowStart]
    if (kind > 4) return false
    let left = 0, upLeft = 0
    for (let x = 0, at = rowStart + 1 + alphaOffset; x < width; x++, at += colors) {
      const raw = rows[at], up = prev[x]
      let guess = 0
      if (kind === 1) guess = left
      else if (kind === 2) guess = up
      else if (kind === 3) guess = (left + up) >> 1
      else if (kind === 4) {
        const p = left + up - upLeft
        const da = Math.abs(p - left), db = Math.abs(p - up), dc = Math.abs(p - upLeft)
        guess = da <= db && da <= dc ? left : db <= dc ? up : upLeft
      }
      const alpha = (raw + guess) & 0xff
      if (alpha !== 255) return false
      upLeft = up; left = alpha; prev[x] = alpha
    }
  }
  return true
}

const STRIP_ROWS = 256

// When every RGBA pixel has identical filtered R, G, and B bytes across all rows (mathematically iff R == G == B
// before PNG row filtering across filters 0..4), collapse the stripped RGB rows in-place to 1-channel DeviceGray.
// Safe in-place because dstStride (1 + width) <= srcStride (1 + width * 3), so dst <= src for every byte written.
function collapseRgbToGrayInPlace(rows: Uint8Array, width: number, height: number): Uint8Array {
  const srcStride = 1 + width * 3, dstStride = 1 + width
  for (let y = 0, src = 0, dst = 0; y < height; y++, src += srcStride, dst += dstStride) {
    rows[dst] = rows[src]
    for (let x = 0; x < width; x++) rows[dst + 1 + x] = rows[src + 1 + x * 3]
  }
  return rows.subarray(0, dstStride * height)
}

async function collapseRgbToGrayInPlaceAsync(rows: Uint8Array, width: number, height: number,
  alive: () => boolean): Promise<Uint8Array> {
  const srcStride = 1 + width * 3, dstStride = 1 + width
  for (let y = 0, src = 0, dst = 0; y < height; y++, src += srcStride, dst += dstStride) {
    if (y > 0 && y % STRIP_ROWS === 0) { await yieldTurn(); if (!alive()) throw new Cancelled() }
    rows[dst] = rows[src]
    for (let x = 0; x < width; x++) rows[dst + 1 + x] = rows[src + 1 + x * 3]
  }
  return rows.subarray(0, dstStride * height)
}

// Strips alpha from filtered PNG rows in-place (dst <= src always) and collapses neutral-gray RGBA to 1-channel gray.
function stripAlphaRows(rows: Uint8Array, width: number, height: number, colors: number): { colors: 1 | 3; rows: Uint8Array } {
  const keep = (colors - 1) as 1 | 3
  let to = 0, at = 0, isGray = keep === 3
  for (let y = 0; y < height; y++) {
    rows[to++] = rows[at++]
    if (keep === 3) for (let x = 0; x < width; x++, at += 4, to += 3) {
      const r = rows[at], g = rows[at + 1], b = rows[at + 2]
      if (isGray && (r !== g || r !== b)) isGray = false
      rows[to] = r; rows[to + 1] = g; rows[to + 2] = b
    } else for (let x = 0; x < width; x++, at += 2) rows[to++] = rows[at]
  }
  if (isGray) return { colors: 1, rows: collapseRgbToGrayInPlace(rows, width, height) }
  return { colors: keep, rows: rows.subarray(0, to) }
}

async function stripAlphaRowsAsync(rows: Uint8Array, width: number, height: number, colors: number,
  alive: () => boolean): Promise<{ colors: 1 | 3; rows: Uint8Array }> {
  const keep = (colors - 1) as 1 | 3
  let to = 0, at = 0, isGray = keep === 3
  for (let y = 0; y < height; y++) {
    if (y > 0 && y % STRIP_ROWS === 0) { await yieldTurn(); if (!alive()) throw new Cancelled() }
    rows[to++] = rows[at++]
    if (keep === 3) for (let x = 0; x < width; x++, at += 4, to += 3) {
      const r = rows[at], g = rows[at + 1], b = rows[at + 2]
      if (isGray && (r !== g || r !== b)) isGray = false
      rows[to] = r; rows[to + 1] = g; rows[to + 2] = b
    } else for (let x = 0; x < width; x++, at += 2) rows[to++] = rows[at]
  }
  if (isGray) {
    await yieldTurn(); if (!alive()) throw new Cancelled()
    return { colors: 1, rows: await collapseRgbToGrayInPlaceAsync(rows, width, height, alive) }
  }
  return { colors: keep, rows: rows.subarray(0, to) }
}

// Async zlib wrappers so multi-page high-DPI PDF assembly never blocks the main UI thread.
const inflateAsync = (input: Uint8Array) => new Promise<Uint8Array>((resolve, reject) =>
  inflate(input, (err, res) => err ? reject(err) : resolve(new Uint8Array(res))))
const deflateAsync = (input: Uint8Array) => new Promise<Uint8Array>((resolve, reject) =>
  deflate(input, { level: 6 }, (err, res) => err ? reject(err) : resolve(new Uint8Array(res))))
async function opaqueAsync(png: Png, alive: () => boolean): Promise<{ colors: 1 | 3; data: Uint8Array }> {
  const { width, height, colors } = png, stride = 1 + width * colors
  const rows = await inflateAsync(png.data)
  if (!alive()) throw new Cancelled()
  if (rows.length !== stride * height) fail('The PNG image does not match its size.')
  const stripped = await stripAlphaRowsAsync(rows, width, height, colors, alive)
  await yieldTurn(); if (!alive()) throw new Cancelled()
  const data = await deflateAsync(stripped.rows)
  if (!alive()) throw new Cancelled()
  return { colors: stripped.colors, data }
}
// The rows of a PNG without their alpha. A row's filter works on each channel by itself, a byte against the
// bytes one pixel before and one row above, so the bytes of the other channels stand as they are, filtered, and
// only the alpha's leave: nothing is unfiltered, and the rows are compressed again as they were.
function opaque(png: Png): { colors: 1 | 3; data: Uint8Array } {
  const { width, height, colors } = png, stride = 1 + width * colors, rows = inflateSync(png.data)
  if (rows.length !== stride * height) fail('The PNG image does not match its size.')
  const stripped = stripAlphaRows(rows, width, height, colors)
  return { colors: stripped.colors, data: new Uint8Array(deflateSync(stripped.rows, { level: 6 })) }
}

// Prepares an image file for direct PDF XObject embedding when safe (JPEG /DCTDecode, or 100%-opaque 8-bit PNG).
export function preparePdfImage(mime: string, bytes: Uint8Array): PdfImage | undefined {
  if (mime === 'image/jpeg') {
    const info = pdfJpegInfo(bytes)
    return info && { kind: 'jpeg', width: info.width, height: info.height, colors: info.colors, data: bytes }
  }
  if ((mime === 'image/png' || mime === 'image/apng') && !hasPngTransparencyChunk(bytes)) {
    try {
      const png = readPng(bytes)
      if (png.colors === 1 || png.colors === 3) {
        return { kind: 'png', width: png.width, height: png.height, colors: png.colors, data: png.data }
      }
      const rows = inflateSync(png.data)
      if (!isAlphaAllOpaque(rows, png.width, png.height, png.colors)) return undefined
      const stripped = stripAlphaRows(rows, png.width, png.height, png.colors)
      const data = new Uint8Array(deflateSync(stripped.rows, { level: 6 }))
      return { kind: 'png', width: png.width, height: png.height, colors: stripped.colors, data }
    } catch { return undefined }
  }
  return undefined
}

export async function preparePdfImageAsync(mime: string, bytes: Uint8Array, alive = () => true): Promise<PdfImage | undefined> {
  if (!alive()) throw new Cancelled()
  if (mime === 'image/jpeg') {
    const info = pdfJpegInfo(bytes)
    return info && { kind: 'jpeg', width: info.width, height: info.height, colors: info.colors, data: bytes }
  }
  if ((mime === 'image/png' || mime === 'image/apng') && !hasPngTransparencyChunk(bytes)) {
    try {
      const png = readPng(bytes)
      if (png.colors === 1 || png.colors === 3) {
        return { kind: 'png', width: png.width, height: png.height, colors: png.colors, data: png.data }
      }
      const rows = await inflateAsync(png.data)
      if (!alive()) throw new Cancelled()
      if (!isAlphaAllOpaque(rows, png.width, png.height, png.colors)) return undefined
      const stripped = await stripAlphaRowsAsync(rows, png.width, png.height, png.colors, alive)
      await yieldTurn(); if (!alive()) throw new Cancelled()
      const data = await deflateAsync(stripped.rows)
      if (!alive()) throw new Cancelled()
      return { kind: 'png', width: png.width, height: png.height, colors: stripped.colors, data }
    } catch (e) {
      if (e instanceof Cancelled) throw e
      return undefined
    }
  }
  return undefined
}

export function encodePng(width: number, height: number, colors: 1 | 3, idat: Uint8Array): Uint8Array {
  const ihdr = new Uint8Array([
    ...writeU32(width), ...writeU32(height), 8, colors === 3 ? 2 : 0, 0, 0, 0,
  ])
  const empty = new Uint8Array(0)
  const total = 8 + (12 + ihdr.length) + (12 + idat.length) + 12
  const out = new Uint8Array(total)
  let at = 0
  const putChunk = (type: string, body: Uint8Array) => {
    out.set(writeU32(body.length), at); at += 4
    for (let i = 0; i < 4; i++) out[at++] = type.charCodeAt(i)
    out.set(body, at); at += body.length
    out.set(writeU32(crc32(type, body)), at); at += 4
  }
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0); at = 8
  putChunk('IHDR', ihdr)
  putChunk('IDAT', idat)
  putChunk('IEND', empty)
  return out
}

// Strips unused alpha from opaque OffscreenCanvas PNG exports (Long Image & Social Cards) and re-packs at zlib level 6.
export async function compactPngAsync(bytes: Uint8Array, alive = () => true): Promise<Uint8Array> {
  if (!alive()) throw new Cancelled()
  try {
    const png = readPng(bytes)
    if (png.colors !== 2 && png.colors !== 4) return bytes
    const stripped = await opaqueAsync(png, alive)
    const packed = encodePng(png.width, png.height, stripped.colors as 1 | 3, stripped.data)
    return packed.length < bytes.length ? packed : bytes
  } catch (e) {
    if (e instanceof Cancelled) throw e
    return bytes
  }
}

const hex = (n: number) => n.toString(16).padStart(4, '0').toUpperCase()
const utf16 = (s: string) => Array.from({ length: s.length }, (_, i) => hex(s.charCodeAt(i))).join('')
// A string for the document's information: ASCII as it is, anything else as UTF-16 with its byte order mark.
function text(value: string) {
  if (/^[\x20-\x7e]*$/.test(value)) return '(' + value.replace(/[\\()]/g, c => '\\' + c) + ')'
  return '<FEFF' + utf16(value) + '>'
}
const stamp = (d: Date) => 'D:' + [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(),
  d.getUTCMinutes(), d.getUTCSeconds()].map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('') + 'Z'
const u16 = (n: number) => [n >> 8 & 255, n & 255]
// The face of the text over the pictures, which is never drawn: a TrueType font of 1000 units whose glyphs are plain
// boxes, each STEP wider than the one before, with the tables a reader may ask for. Readers take from the box of a
// glyph where a letter can be chosen, and leave out text without one. What each letter is stands beside it in the file.
const STEP = 50, BOXES = 32, [UP, DOWN] = [880, -220]
const boxOf = (wide: number) => Math.min(BOXES, Math.ceil(wide / STEP))
export function boxFont() {
  const u32s = (n: number) => [...u16(n >>> 16), ...u16(n)], words = (...list: number[]) => list.flatMap(u16)
  const boxes = Array.from({ length: BOXES + 1 }, (_, i) => i * STEP)
  const box = (w: number) => [...words(1, 0, DOWN, w, UP, 3, 0), 1, 1, 1, 1,
    ...words(0, w, 0, -w, DOWN, 0, UP - DOWN, 0)]
  const name = [...'TypeDownText'].flatMap(c => [0, c.charCodeAt(0)]), names = [1, 2, 4, 6]
  const tables: [string, number[]][] = [
    ['OS/2', [...words(4, 1000, 400, 5, 0, 500, 500, 0, 0, 500, 500, 0, 0, 50, 250, 0), ...Array<number>(10).fill(0),
      ...u32s(1), ...u32s(0), ...u32s(0), ...u32s(0), ...[...'TYPD'].map(c => c.charCodeAt(0)),
      ...words(64, 32, 32, UP, DOWN, 0, UP, -DOWN), ...u32s(1), ...u32s(0), ...words(500, 700, 0, 32, 1)]],
    // It is asked for by number. The one letter it names, the space, is for readers that want a font to have some.
    ['cmap', [...words(0, 1, 3, 1), ...u32s(12),
      ...words(4, 32, 0, 4, 4, 1, 0, 32, 0xffff, 0, 32, 0xffff, -27, 1, 0, 0)]],
    ['glyf', boxes.flatMap(w => w ? box(w) : [])],
    ['head', [...u32s(0x10000), ...u32s(0x10000), ...u32s(0), ...u32s(0x5f0f3cf5), ...words(11, 1000),
      ...Array<number>(16).fill(0), ...words(0, DOWN, BOXES * STEP, UP, 0, 8, 2, 0, 0)]],
    ['hhea', [...u32s(0x10000), ...words(UP, DOWN, 0, BOXES * STEP, 0, 0, BOXES * STEP, 1, 0, 0, 0, 0, 0, 0, 0,
      boxes.length)]],
    ['hmtx', boxes.flatMap(w => words(w, 0))],
    ['loca', words(0, ...boxes.map((_, i) => i * box(STEP).length / 2))],
    ['maxp', [...u32s(0x10000), ...words(boxes.length, 4, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)]],
    ['name', [...words(0, names.length, 6 + 12 * names.length),
      ...names.flatMap(id => words(3, 1, 0x409, id, name.length, 0)), ...name]],
    ['post', [...u32s(0x30000), ...Array<number>(28).fill(0)]]]
  const padded = (b: number[]) => [...b, ...Array<number>(-b.length & 3).fill(0)]
  const total = (b: number[]) => padded(b).reduce((n, v, i) => (n + v * 2 ** (24 - 8 * (i & 3))) % 2 ** 32, 0)
  let at = 12 + 16 * tables.length; const head = [...u32s(0x10000), ...words(tables.length, 128, 3, 32)]
  const body: number[] = []; for (const [tag, bytes] of tables) {
    head.push(...[...tag].map(c => c.charCodeAt(0)), ...u32s(total(bytes)), ...u32s(at), ...u32s(bytes.length))
    body.push(...padded(bytes)); at += padded(bytes).length }
  const font = [...head, ...body], place = 12 + 16 * tables.findIndex(t => t[0] === 'head') + 8
  const start = u32(new Uint8Array(font), place); font.splice(start + 8, 4, ...u32s((0xb1b0afba - total(font)) >>> 0))
  return new Uint8Array(font)
}
// The signs of a document's text, a number for each piece of one width. A reader learns from them what each says.
function signs() { const ids = new Map<string, number>(), said: string[] = [], wide: number[] = []
  return { said, wide, of(piece: string, share: number) { const w = Math.round(share * 1000), key = w + ' ' + piece
    let id = ids.get(key); if (id) return id
    if (said.length >= 65000) return ids.get(piece) ?? 0; said.push(piece); wide.push(w); ids.set(key, id = said.length)
    if (!ids.has(piece)) ids.set(piece, id); return id } } }
const fixed = (n: number) => String(+n.toFixed(2))
// The text of a page as marks on it that paint nothing. Each run is drawn as wide as the picture has it.
function unseen(layer: Layer, height: number, of: ReturnType<typeof signs>['of']) {
  let out = 'BT 3 Tr', size = 0, wide = 100
  for (const run of layer.runs) { let codes = '', sum = 0
    for (const [piece, share] of run.parts) { const id = of(piece, share); if (id) { codes += hex(id); sum += share } }
    if (!codes) continue; if (run.size !== size) out += `\n/F ${fixed(size = run.size)} Tf`
    const scale = run.w && sum ? Math.max(1, +(run.w / sum / run.size * 100).toFixed(1)) : 100
    if (scale !== wide) out += ` ${wide = scale} Tz`
    out += `\n1 0 0 1 ${fixed(run.x)} ${fixed(height - run.y)} Tm <${codes}> Tj` }
  return out + '\nET' }
const toUnicode = (said: string[]) => { const rows = said.map((s, i) => `<${hex(i + 1)}> <${utf16(s)}>`)
  let out = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) ' +
    '/Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n' +
    '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n'
  for (let i = 0; i < rows.length; i += 100) { const part = rows.slice(i, i + 100)
    out += `${part.length} beginbfchar\n${part.join('\n')}\nendbfchar\n` }
  return out + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend' }
// An address in the letters a PDF writes one in.
const address = (href: string) => {
  try { return href.replace(/[^\x21-\x7e]+/g, encodeURIComponent) } catch { return '' } }
type PdfMeta = { title: string; width: number; height: number; date?: Date }

function collectSharedImages(layers: Layer[]) {
  const byKey = new Map<string, { name: string; image: PdfImage }>()
  for (const layer of layers) {
    for (const placed of layer.images ?? []) {
      if (!byKey.has(placed.key)) byKey.set(placed.key, { name: 'I' + byKey.size, image: placed.image })
    }
  }
  return byKey
}

function pageContentText(w: number, h: number, pageHeight: number, layer: Layer | undefined, textLayer: string | undefined,
  shared: Map<string, { name: string; image: PdfImage }>) {
  let out = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`
  for (const im of layer?.images ?? []) {
    const entry = shared.get(im.key)
    if (entry) out += `\nq ${fixed(im.w)} 0 0 ${fixed(im.h)} ${fixed(im.x)} ${fixed(pageHeight - im.y - im.h)} cm /${entry.name} Do Q`
  }
  if (textLayer) out += '\n' + textLayer
  return out
}

function assemblePdf(pages: Png[], meta: PdfMeta, layers: Layer[],
  compress: (value: string | Uint8Array) => Uint8Array,
  pre?: { texts: (Uint8Array | undefined)[]; font?: Uint8Array; cidMap?: Uint8Array; unicode?: Uint8Array }) {
  const chunks: Uint8Array[] = [], offsets: number[] = []; let size = 0
  const put = (part: string | Uint8Array) => { const b = typeof part === 'string' ? latin.encode(part) : part
    chunks.push(b); size += b.length }
  const object = (id: number, body: string, stream?: Uint8Array) => { offsets[id] = size
    if (!stream) return put(`${id} 0 obj\n${body}\nendobj\n`)
    put(`${id} 0 obj\n${body.replace(/>>$/, `/Length ${stream.length} >>`)}\nstream\n`); put(stream)
    put('\nendstream\nendobj\n') }
  const w = +meta.width.toFixed(2), h = +meta.height.toFixed(2)
  put('%PDF-1.4\n'); put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  // Ids: 1 the catalog, 2 the page tree, 3 the information, then three a page: the page, its contents, its picture.
  // After the pages stand the face of their text, in six, the links, and any shared embedded JPEG/PNG XObjects.
  const found = signs(), face = 4 + 3 * pages.length, texts = layers.map(layer => unseen(layer, meta.height, found.of))
  const spots = new Map<string, string>(); layers.forEach((layer, i) => layer.spots.forEach((y, name) => {
    if (!spots.has(name)) spots.set(name, `[${4 + 3 * i} 0 R /XYZ null ${fixed(meta.height - y)} null]`) }))
  const links: string[] = [], ways = layers.map(layer => layer.areas.flatMap(a => { const web = /^(?:https?|mailto):/i
    const go = web.test(a.to) ? `/A << /S /URI /URI ${text(address(a.to))} >>` : spots.has(a.to) ?
      `/Dest ${spots.get(a.to)}` : ''; if (!go) return []
    links.push(`<< /Type /Annot /Subtype /Link /Border [0 0 0] /F 4 /Rect [${[a.x, meta.height - a.y - a.h, a.x + a.w,
      meta.height - a.y].map(fixed).join(' ')}] ${go} >>`); return `${face + 6 + links.length - 1} 0 R` }))
  const shared = collectSharedImages(layers)
  const firstImageId = layers.length ? face + 6 + links.length : face
  const imageIds = new Map<string, number>(); let nextImageId = firstImageId
  for (const key of shared.keys()) imageIds.set(key, nextImageId++)
  const kids = pages.map((_, i) => `${4 + 3 * i} 0 R`).join(' ')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  object(3, `<< /Title ${text(meta.title)} /Creator (TypeDown) /Producer (TypeDown) /CreationDate ` +
    `(${stamp(meta.date ?? new Date())}) >>`)
  pages.forEach((png, i) => { const id = 4 + 3 * i, layer = layers[i]
    const pageImgKeys = [...new Set((layer?.images ?? []).map(im => im.key))]
    const extraXObjects = pageImgKeys.map(k => ` /${shared.get(k)!.name} ${imageIds.get(k)!} 0 R`).join('')
    const streamText = pageContentText(w, h, meta.height, layer, texts[i], shared)
    const compressStream = !!(texts[i] || pageImgKeys.length)
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${id + 2} 0 R` +
      `${extraXObjects} >>${texts[i] ? ` /Font << /F ${face} 0 R >>` : ''} /ProcSet [/PDF /ImageC${texts[i] ? ' /Text' : ''}] >> ` +
      `${ways[i]?.length ? `/Annots [${ways[i].join(' ')}] ` : ''}/Contents ${id + 1} 0 R >>`)
    if (!compressStream) object(id + 1, '<< >>', latin.encode(streamText))
    else object(id + 1, '<< /Filter /FlateDecode >>', pre?.texts[i] ?? compress(streamText))
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${png.width} /Height ${png.height} /ColorSpace ` +
      `${png.colors === 3 ? '/DeviceRGB' : '/DeviceGray'} /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms ` +
      `<< /Predictor 15 /Colors ${png.colors} /BitsPerComponent 8 /Columns ${png.width} >> >>`, png.data) })
  if (layers.length) { const { said, wide } = found, font = boxFont()
    object(face, `<< /Type /Font /Subtype /Type0 /BaseFont /TypeDownText /Encoding /Identity-H /DescendantFonts ` +
      `[${face + 1} 0 R] /ToUnicode ${face + 5} 0 R >>`)
    object(face + 1, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /TypeDownText /CIDSystemInfo << /Registry ' +
      `(Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${face + 2} 0 R /DW 1000 ` +
      `/W [1 [${wide.join(' ')}]] /CIDToGIDMap ${face + 4} 0 R >>`)
    object(face + 2, `<< /Type /FontDescriptor /FontName /TypeDownText /Flags 4 /FontBBox ` +
      `[0 ${DOWN} ${BOXES * STEP} ${UP}] /ItalicAngle 0 /Ascent ${UP} /Descent ${DOWN} /CapHeight ${UP} ` +
      `/StemV 80 /FontFile2 ${face + 3} 0 R >>`)
    object(face + 3, `<< /Filter /FlateDecode /Length1 ${font.length} >>`, pre?.font ?? compress(font))
    object(face + 4, '<< /Filter /FlateDecode >>', pre?.cidMap ??
      compress(new Uint8Array([0, ...wide].flatMap(w => u16(boxOf(w))))))
    object(face + 5, '<< /Filter /FlateDecode >>', pre?.unicode ?? compress(toUnicode(said)))
    links.forEach((link, i) => object(face + 6 + i, link)) }
  for (const [key, { image: im }] of shared) {
    const id = imageIds.get(key)!
    const space = im.colors === 3 ? '/DeviceRGB' : '/DeviceGray'
    const filter = im.kind === 'jpeg'
      ? '/Filter /DCTDecode'
      : `/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${im.colors} /BitsPerComponent 8 /Columns ${im.width} >>`
    object(id, `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace ${space} ` +
      `/BitsPerComponent 8 ${filter} >>`, im.data)
  }
  const xref = size, count = offsets.length
  put(`xref\n0 ${count}\n0000000000 65535 f \n` + offsets.slice(1).map(at =>
    String(at).padStart(10, '0') + ' 00000 n \n').join(''))
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(size); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}
// One page a picture, each picture filling a page of `width` × `height` points, with what it says and where it leads.
export function buildPdf(pictures: Uint8Array[], meta: PdfMeta, layers: Layer[] = []) {
  const pages = pictures.map(picture => { const png = readPng(picture)
    return png.colors === 1 || png.colors === 3 ? png : { ...png, ...opaque(png) } })
  const flat = (value: string | Uint8Array) => new Uint8Array(deflateSync(typeof value === 'string' ?
    latin.encode(value) : value, { level: 6 }))
  return assemblePdf(pages, meta, layers, flat)
}
// Non-blocking async PDF builder: strips alpha and compresses page images and text layers asynchronously with
// per-page event-loop yields and cancellation checks so the UI remains responsive during large high-DPI exports.
export async function buildPdfAsync(pictures: Uint8Array[], meta: PdfMeta, layers: Layer[] = [],
  options: { alive?: () => boolean; onProgress?: (done: number, total: number) => void } = {}) {
  const alive = options.alive ?? (() => true), pages: Png[] = []
  for (let i = 0; i < pictures.length; i++) {
    if (!alive()) throw new Cancelled()
    if (i > 0) await yieldTurn()
    const png = readPng(pictures[i])
    pages.push(png.colors === 1 || png.colors === 3 ? png : { ...png, ...await opaqueAsync(png, alive) })
    options.onProgress?.(i + 1, pictures.length)
  }
  if (!alive()) throw new Cancelled()
  await yieldTurn()
  const w = +meta.width.toFixed(2), h = +meta.height.toFixed(2)
  const found = signs(), texts = layers.map(layer => unseen(layer, meta.height, found.of))
  const shared = collectSharedImages(layers)
  const flatAsync = (value: string | Uint8Array) => deflateAsync(typeof value === 'string' ? latin.encode(value) : value)
  const compressedTexts: (Uint8Array | undefined)[] = []
  for (let i = 0; i < pages.length; i++) {
    if (!alive()) throw new Cancelled()
    const hasImgs = !!(layers[i]?.images?.length)
    compressedTexts.push(texts[i] || hasImgs
      ? await flatAsync(pageContentText(w, h, meta.height, layers[i], texts[i], shared))
      : undefined)
  }
  let font: Uint8Array | undefined, cidMap: Uint8Array | undefined, unicode: Uint8Array | undefined
  if (layers.length) {
    if (!alive()) throw new Cancelled()
    font = await flatAsync(boxFont())
    cidMap = await flatAsync(new Uint8Array([0, ...found.wide].flatMap(wide => u16(boxOf(wide)))))
    unicode = await flatAsync(toUnicode(found.said))
  }
  if (!alive()) throw new Cancelled()
  const fallback = (value: string | Uint8Array) => new Uint8Array(deflateSync(typeof value === 'string' ?
    latin.encode(value) : value, { level: 6 }))
  return assemblePdf(pages, meta, layers, fallback, { texts: compressedTexts, font, cidMap, unicode })
}
