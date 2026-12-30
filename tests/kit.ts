// What the tests share: folders of their own on the disk, and the steps of a person in the app.
import { randomUUID } from 'crypto'
import { lstat, mkdir, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { open } from 'nsh/test'
import { deflateSync } from 'zlib'

const OWN = '.typedown-test-'
// A folder beside the project, with a name no other test has. `files` are written into it first.
export async function makeFolder(files: Record<string, string | Uint8Array> = {}) {
  const root = resolve(OWN + randomUUID())
  await mkdir(root, { mode: 0o700 })
  for (const [name, data] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true })
    await writeFile(join(root, name), data)
  }
  return root
}
// A file, or a folder with all in it, the way the tests' own bin takes it.
export async function remove(path: string): Promise<void> {
  if (!(await lstat(path)).isDirectory()) return unlink(path)
  for (const name of await readdir(path)) await remove(join(path, name))
  await rmdir(path)
}
// Removes one that `makeFolder` made, and nothing else.
export async function removeFolder(root: string) {
  if (dirname(root) !== resolve('.') || !basename(root).startsWith(OWN)) throw Error('Not a folder of a test: ' + root)
  await remove(root)
}
// A folder for one test, removed when it ends however it ends.
type Body = (root: string) => Promise<void>
export async function inFolder(...[first, second]: [Body] | [Record<string, string | Uint8Array>, Body]) {
  const [files, body] = second ? [first as Record<string, string>, second] : [{}, first as Body]
  const root = await makeFolder(files)
  try { await body(root) } finally { await removeFolder(root) }
}

// Without --target this requests the simulated desktop. A native --target
// uses its own OS, regardless of the desktop platform chosen here.
// The window opens once its chrome is known, a moment after the app starts, so a test waits for the shell first.
// Motion is the same on every machine: a native host takes the system's setting unless a test names one, and Windows
// Server, which CI runs on, has it off.
export async function launch(options: NonNullable<Parameters<typeof open>[1]> = {}) {
  const locale = options.locale === undefined ? 'zh-CN' : options.locale
  const app = await open('../App.tsx', {
    platform: 'macos', width: 1090, height: 750, locale,
    ...(locale && options.localeSettings === undefined ? { localeSettings: { languages: [locale] } } : {}),
    reducedMotion: false, ...options,
  })
  await app.waitFor('id:shell')
  return app
}
export type App = Awaited<ReturnType<typeof open>>
export const box = (app: App, id: string) => app.layout('id:' + id)!
// The Markdown of the document, read in source mode and left there.
export async function source(app: App) {
  if (!app.shows('id:source')) await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  return app.value('id:source')
}
// Runs a command of the text from its group in the ≡ menu: the palette lists none of them. The menu is a panel of
// its own on a Mac, so each step waits for what it presses to show.
export async function menu(app: App, group: string, id: string) {
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.waitFor('id:menu-tab-' + group)
  await app.press('id:menu-tab-' + group)
  await app.waitFor('id:menu-' + id)
  await app.press('id:menu-' + id)
  await app.waitFor('id:paper-menu', { state: 'gone' })
}
// Presses a row of the menu behind the ⋯ of the open folder.
export async function folderMenu(app: App, id: string) {
  await app.press('id:folder-menu')
  await app.waitFor('id:menu-' + id)
  await app.press('id:menu-' + id)
  await app.waitFor('id:paper-menu', { state: 'gone' })
}
// Undo from the menu: it acts on the document itself, wherever the keyboard focus is. A Mac test app runs in the
// background, where Cmd+Z reaches the system menu's Undo only through the window's focus.
export const undo = (app: App) => menu(app, 'edit', 'undo')
// Opens a file, or a folder in the tree, by its path in Quick Open.
export async function openPath(app: App, path: string) {
  await app.keyboard.press('mod+p')
  await app.waitFor('id:chooser')
  await app.type('id:chooser', path)
  await app.keyboard.press('enter')
  await app.waitFor('id:panel', { state: 'gone' })
}
// A step a native host does not take yet resolves false, so what needs it is left to the headless run. NSH says so with
// a code, or for some steps, `dragAndHold` on a Mac among them, in the words of the error alone.
export const taken = (step: Promise<unknown>) => step.then(() => true, (e: { code?: string; message?: string }) => {
  if (e?.code === 'ERR_NSH_TEST_UNSUPPORTED' || /runs headless|unsupported here/.test(String(e?.message))) return false
  throw e })
// A grey RGB PNG of the given size, for a picture a native host can draw.
export function solidPng(width: number, height: number) {
  const crcs = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1
    return n >>> 0 })
  const crc = (bytes: Buffer) => { let c = ~0; for (const b of bytes) c = crcs[(c ^ b) & 255] ^ c >>> 8; return ~c >>> 0 }
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4); return out }
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2], 8)
  const row = Buffer.alloc(1 + width * 3, 0x9a); row[0] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
// An opaque RGB APNG with a valid `acTL` chunk before `IDAT` and valid CRCs on every chunk.
export function solidApng(width: number, height: number, frames = 2) {
  const crcs = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1
    return n >>> 0 })
  const crc = (bytes: Buffer) => { let c = ~0; for (const b of bytes) c = crcs[(c ^ b) & 255] ^ c >>> 8; return ~c >>> 0 }
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4); return out }
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2], 8)
  const actl = Buffer.alloc(8); actl.writeUInt32BE(frames, 0); actl.writeUInt32BE(0, 4)
  const row = Buffer.alloc(1 + width * 3, 0x5c); row[0] = 0
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('acTL', actl), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0))]))
}
export type IcoEntrySpec =
  | { kind: 'dib'; w: number; h: number; bpp?: number }
  | { kind: 'png'; png: Uint8Array; dirW?: number; dirH?: number }
// A valid Windows ICO container with one or more real DIB or embedded PNG frames.
export function solidIco(entries: IcoEntrySpec[]): Uint8Array {
  const payloads = entries.map(e => {
    if (e.kind === 'png') return e.png
    const bpp = e.bpp ?? 32
    const xorRow = Math.ceil((e.w * bpp) / 32) * 4, andRow = Math.ceil(e.w / 32) * 4
    const buf = new Uint8Array(40 + xorRow * e.h + andRow * e.h), dv = new DataView(buf.buffer)
    dv.setUint32(0, 40, true)
    dv.setInt32(4, e.w, true)
    dv.setInt32(8, e.h * 2, true)
    dv.setUint16(12, 1, true)
    dv.setUint16(14, bpp, true)
    dv.setUint32(20, xorRow * e.h, true)
    buf.fill(0x88, 40, 40 + xorRow * e.h)
    return buf
  })
  const dirSize = 6 + entries.length * 16
  const total = dirSize + payloads.reduce((s, p) => s + p.length, 0)
  const out = new Uint8Array(total), dv = new DataView(out.buffer)
  dv.setUint16(0, 0, true); dv.setUint16(2, 1, true); dv.setUint16(4, entries.length, true)
  let offset = dirSize
  entries.forEach((e, i) => {
    const at = 6 + i * 16, payload = payloads[i]
    if (e.kind === 'png') {
      out[at] = e.dirW ?? 0
      out[at + 1] = e.dirH ?? 0
      dv.setUint16(at + 4, 1, true)
      dv.setUint16(at + 6, 32, true)
    } else {
      out[at] = e.w >= 256 ? 0 : e.w
      out[at + 1] = e.h >= 256 ? 0 : e.h
      dv.setUint16(at + 4, 1, true)
      dv.setUint16(at + 6, e.bpp ?? 32, true)
    }
    dv.setUint32(at + 8, payload.length, true)
    dv.setUint32(at + 12, offset, true)
    out.set(payload, offset)
    offset += payload.length
  })
  return out
}
// Builds a spec-compliant ISOBMFF AVIF / HEIC / HEIF header (`ftyp` + `meta` + `hdlr` + `pitm` + `iprp`/`ipco`/`ipma`).
export function makeIsoImage(
  major: string,
  compat: string[],
  opts: {
    width: number
    height: number
    irot?: number
    primaryId?: number
    extraIspes?: [number, number][]
    hdlr?: string
    largeMeta?: boolean
    toEofMeta?: boolean
    ipmaFlags?: number
    ipmaVersion?: number
    extraBytes?: number
  },
): Uint8Array {
  const str = (s: string) => [...s].map(c => c.charCodeAt(0))
  const u16 = (n: number) => [n >> 8 & 0xff, n & 0xff]
  const u32 = (n: number) => [n >>> 24, n >> 16 & 0xff, n >> 8 & 0xff, n & 0xff]
  const box = (type: string, body: number[], mode: 'std' | 'large' | 'eof' = 'std') => {
    if (mode === 'large') {
      const size = 16 + body.length
      return [...u32(1), ...str(type), ...u32(0), ...u32(size), ...body]
    }
    if (mode === 'eof') return [...u32(0), ...str(type), ...body]
    return [...u32(8 + body.length), ...str(type), ...body]
  }
  const ftyp = box('ftyp', [...str(major), 0, 0, 0, 0, ...compat.flatMap(str)])
  const hdlr = box('hdlr', [0, 0, 0, 0, 0, 0, 0, 0, ...str(opts.hdlr ?? 'pict'), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  const propBoxes: number[][] = []
  for (const [ew, eh] of opts.extraIspes ?? []) {
    propBoxes.push(box('ispe', [0, 0, 0, 0, ...u32(ew), ...u32(eh)]))
  }
  const primaryIspeIdx = propBoxes.length + 1
  propBoxes.push(box('ispe', [0, 0, 0, 0, ...u32(opts.width), ...u32(opts.height)]))
  let primaryIrotIdx = 0
  if (opts.irot !== undefined) {
    primaryIrotIdx = propBoxes.length + 1
    propBoxes.push(box('irot', [opts.irot & 0x03]))
  }
  const ipco = box('ipco', propBoxes.flat())
  const iprpChildren = [...ipco]
  const metaChildren = [...hdlr]
  if (opts.primaryId !== undefined) {
    const pid = opts.primaryId
    metaChildren.push(...box('pitm', pid > 0xffff ? [1, 0, 0, 0, ...u32(pid)] : [0, 0, 0, 0, ...u16(pid)]))
    const ver = opts.ipmaVersion ?? (pid > 0xffff ? 1 : 0)
    const flags = opts.ipmaFlags ?? 0
    const assoc = (idx: number) => (flags & 1) ? u16(0x8000 | idx) : [0x80 | idx]
    const primaryAssocs = primaryIrotIdx ? [primaryIspeIdx, primaryIrotIdx] : [primaryIspeIdx]
    const entries: number[][] = []
    if ((opts.extraIspes?.length ?? 0) > 0) {
      const otherId = pid === 1 ? 2 : 1
      entries.push([...(ver < 1 ? u16(otherId) : u32(otherId)), 1, ...assoc(1)])
    }
    entries.push([...(ver < 1 ? u16(pid) : u32(pid)), primaryAssocs.length, ...primaryAssocs.flatMap(assoc)])
    const ipma = box('ipma', [ver, flags >> 16 & 0xff, flags >> 8 & 0xff, flags & 0xff, ...u32(entries.length), ...entries.flat()])
    iprpChildren.push(...ipma)
  }
  metaChildren.push(...box('iprp', iprpChildren))
  const metaMode = opts.toEofMeta ? 'eof' : opts.largeMeta ? 'large' : 'std'
  const meta = box('meta', [0, 0, 0, 0, ...metaChildren], metaMode)
  if (!opts.extraBytes) return Uint8Array.from([...ftyp, ...meta])
  const padSize = Math.max(8, opts.extraBytes)
  const out = new Uint8Array(ftyp.length + meta.length + padSize)
  out.set(ftyp, 0)
  out.set(meta, ftyp.length)
  const dv = new DataView(out.buffer)
  dv.setUint32(ftyp.length + meta.length, padSize, false)
  out.set(str('free'), ftyp.length + meta.length + 4)
  return out
}
// Builds a valid minimal JFIF/JPEG bitstream with exact SOF0 dimensions.
export function makeJpeg(width: number, height: number, colors: 1 | 3 = 3): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]
  const comps = Array.from({ length: colors }, (_, i) => [i + 1, 0x11, 0]).flat()
  const sof = [0xff, 0xc0, 0, 8 + comps.length, 8, height >> 8 & 0xff, height & 0xff, width >> 8 & 0xff, width & 0xff, colors, ...comps]
  const sosComps = Array.from({ length: colors }, (_, i) => [i + 1, 0]).flat()
  const sos = [0xff, 0xda, 0, 6 + sosComps.length, colors, ...sosComps, 0, 63, 0, 0x3f, 0x00]
  return Uint8Array.from([0xff, 0xd8, ...app0, ...sof, ...sos, 0xff, 0xd9])
}
