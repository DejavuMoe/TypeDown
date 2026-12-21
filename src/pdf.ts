import { deflateSync, inflateSync } from 'zlib'
// A PDF made of page pictures. Each page is a PNG the canvas drew on paper it painted first, so the alpha channel
// the canvas writes says nothing. A reader would still have to take it out of every pixel on every repaint (through
// a color space that converts), which is what makes such a file slow to scroll: it is taken out once here, and the
// page goes in as plain 8-bit gray or RGB, in PNG's own row filters, which PDF reads.
export type Png = { width: number; height: number; colors: number; data: Uint8Array }
const latin = new TextEncoder()
const fail = (message: string): never => { throw Object.assign(Error(message), { code: 'EINVAL' }) }
const u32 = (b: Uint8Array, at: number) => (b[at] << 24 | b[at + 1] << 16 | b[at + 2] << 8 | b[at + 3]) >>> 0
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
// The rows of a PNG without their alpha. A row's filter works on each channel by itself, a byte against the
// bytes one pixel before and one row above, so the bytes of the other channels stand as they are, filtered, and
// only the alpha's leave: nothing is unfiltered, and the rows are compressed again as they were.
function opaque(png: Png) {
  const { width, height, colors } = png, stride = 1 + width * colors, rows = inflateSync(png.data), keep = colors - 1
  if (rows.length !== stride * height) fail('The PNG image does not match its size.')
  const out = new Uint8Array((1 + width * keep) * height); let to = 0
  for (let y = 0, at = 0; y < height; y++) { out[to++] = rows[at++]
    if (keep === 3) for (let x = 0; x < width; x++, at += 4, to += 3) {
      out[to] = rows[at]; out[to + 1] = rows[at + 1]; out[to + 2] = rows[at + 2] }
    else for (let x = 0; x < width; x++, at += 2) out[to++] = rows[at] }
  return { colors: keep, data: new Uint8Array(deflateSync(out)) }
}
// A string for the document's information: ASCII as it is, anything else as UTF-16 with its byte order mark.
function text(value: string) {
  if (/^[\x20-\x7e]*$/.test(value)) return '(' + value.replace(/[\\()]/g, c => '\\' + c) + ')'
  let hex = 'FEFF'; for (let i = 0; i < value.length; i++) hex += value.charCodeAt(i).toString(16).padStart(4, '0')
  return '<' + hex.toUpperCase() + '>'
}
const stamp = (d: Date) => 'D:' + [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(),
  d.getUTCMinutes(), d.getUTCSeconds()].map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('') + 'Z'
// One page a picture, each picture filling a page of `width` × `height` points.
export function buildPdf(pictures: Uint8Array[], meta: { title: string; width: number; height: number; date?: Date }) {
  const chunks: Uint8Array[] = [], offsets: number[] = []; let size = 0
  const put = (part: string | Uint8Array) => { const b = typeof part === 'string' ? latin.encode(part) : part
    chunks.push(b); size += b.length }
  const object = (id: number, body: string, stream?: Uint8Array) => { offsets[id] = size
    if (!stream) return put(`${id} 0 obj\n${body}\nendobj\n`)
    put(`${id} 0 obj\n${body.replace(/>>$/, `/Length ${stream.length} >>`)}\nstream\n`); put(stream)
    put('\nendstream\nendobj\n') }
  const pages = pictures.map(picture => { const png = readPng(picture)
    return png.colors === 1 || png.colors === 3 ? png : { ...png, ...opaque(png) } })
  const w = +meta.width.toFixed(2), h = +meta.height.toFixed(2)
  put('%PDF-1.4\n'); put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  // Ids: 1 the catalog, 2 the page tree, 3 the information, then three a page: the page, its contents, its picture.
  const kids = pages.map((_, i) => `${4 + 3 * i} 0 R`).join(' ')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  object(3, `<< /Title ${text(meta.title)} /Creator (TypeDown) /Producer (TypeDown) /CreationDate ` +
    `(${stamp(meta.date ?? new Date())}) >>`)
  pages.forEach((png, i) => { const id = 4 + 3 * i
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${id + 2} 0 R ` +
      `>> /ProcSet [/PDF /ImageC] >> /Contents ${id + 1} 0 R >>`)
    object(id + 1, '<< >>', latin.encode(`q ${w} 0 0 ${h} 0 0 cm /P Do Q`))
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${png.width} /Height ${png.height} /ColorSpace ` +
      `${png.colors === 3 ? '/DeviceRGB' : '/DeviceGray'} /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms ` +
      `<< /Predictor 15 /Colors ${png.colors} /BitsPerComponent 8 /Columns ${png.width} >> >>`, png.data) })
  const xref = size, count = 4 + 3 * pages.length
  put(`xref\n0 ${count}\n0000000000 65535 f \n` + offsets.slice(1).map(at =>
    String(at).padStart(10, '0') + ' 00000 n \n').join(''))
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(size); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}
