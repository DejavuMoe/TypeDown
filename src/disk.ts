import { Buffer } from 'buffer'
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'fs/promises'
import { basename, dirname, extname, isAbsolute, join, normalize } from 'path'
import process from 'process'
import { Storage } from 'nsh'
import { pickSavePath } from 'nsh/desktop'
export { basename, dirname as parentPath }

export type Stamp = { size: number; mtimeMs: number; digest: string }
export type Version = { id: string; updatedAt: number }
export type Entry = { path: string; name: string; directory: boolean }
export type Hit = { path: string; line: number; text: string }
type Draft = { id: string; path: string; source: string; stamp?: Stamp }
type Coded = { code?: string }
const utf8 = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }), max = 8 << 20
// SHA-256 (FIPS 180-4). Its constants are the fractional parts of the roots of the first primes.
const primes: number[] = []
for (let p = 2; primes.length < 64; p++) if (primes.every(n => p % n)) primes.push(p)
const K = Uint32Array.from(primes, p => Math.cbrt(p) * 2 ** 32)
const IV = Uint32Array.from(primes.slice(0, 8), p => Math.sqrt(p) * 2 ** 32)
const r = (x: number, n: number) => x >>> n | x << (32 - n)
export function digest(data: string | Uint8Array) {
  const bytes = typeof data === 'string' ? utf8.encode(data) : data
  const buf = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64), view = new DataView(buf.buffer)
  buf.set(bytes)
  buf[bytes.length] = 128
  view.setUint32(buf.length - 8, bytes.length >>> 29)
  view.setUint32(buf.length - 4, bytes.length * 8)
  const hash = IV.slice(), w = new Uint32Array(64)
  for (let pos = 0; pos < buf.length; pos += 64) {
    let [a, b, c, d, e, f, g, h] = hash
    for (let i = 0; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2]
      w[i] = i < 16 ? view.getUint32(pos + 4 * i) :
        w[i - 16] + (r(x, 7) ^ r(x, 18) ^ x >>> 3) + w[i - 7] + (r(y, 17) ^ r(y, 19) ^ y >>> 10)
      const u = h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]
      const v = (r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))
      h = g, g = f, f = e, e = d + u | 0, d = c, c = b, b = a, a = u + v | 0
    }
    ;[a, b, c, d, e, f, g, h].forEach((x, i) => hash[i] += x)
  }
  return Array.from(hash, x => x.toString(16).padStart(8, '0')).join('')
}
function fail(code: string, message = code): never { throw Object.assign(Error(message), { code }) }
function missing(e: Coded): undefined { if (e.code !== 'ENOENT') throw e }
const conflict = () => fail('ERR_CONFLICT', 'The file changed on disk.')
export const isConflict = (e: unknown) => (e as Coded)?.code === 'ERR_CONFLICT'
export const local = (s: string) => isAbsolute(s) && !/^[/\\]{2}|\0|(?:^|[/\\])\.\.(?:[/\\]|$)/.test(s)
const check = (s: string) => local(s) ? s : fail(s ? 'EINVAL' : 'ERR_UNSAVED', 'Select a local file.')
const valid = (text: string) => text.length > max ? fail('ERR_OUT_OF_RANGE', 'File exceeds 8 MiB.') :
  /[\0-\x08\x0b\x0e-\x1f\x7f]|[\ud800-\udfff]/u.test(text) ? fail('ERR_BINARY', 'Expected plain text.') : text
function decode(bytes: Uint8Array) {
  try { return valid(decoder.decode(bytes)) } catch { return fail('EILSEQ', 'Expected UTF-8 text.') }
}
const kinds = ['md', 'markdown', 'mdown', 'mkd'], hiddenFolders = new Set([
  'appdata', 'saved games', 'searches', 'contacts', 'links', 'favorites', '$recycle.bin',
  'system volume information', 'node_modules',
])
export const isMarkdownFile = (s: string) => kinds.includes(extname(s).toLowerCase().slice(1))
export const isFolder = async (s: string) => (await lstat(check(s))).isDirectory()
// Asks where to save a file. A name without an extension takes the first one offered.
export async function pickSave(fileName: string, extensions = kinds) {
  const file = await pickSavePath({ fileName, filters: [{ name: extensions[0].toUpperCase(), extensions }] })
  return file && !extname(file) ? `${file}.${extensions[0]}` : file
}
const sameMeta = (a: Pick<Stamp, 'size' | 'mtimeMs'>, b: typeof a) => a.size === b.size && a.mtimeMs === b.mtimeMs
export const sameStamp = (a?: Stamp, b?: Stamp) => a === b || !!a && !!b && sameMeta(a, b) && a.digest === b.digest
// Reads a regular file of up to 8 MiB, and rejects the result when the file changed during the read.
async function stable(path: string) {
  const a = await lstat(check(path))
  if (!a.isFile() || a.size > max) fail(a.isFile() ? 'ERR_OUT_OF_RANGE' : 'EINVAL', 'Expected a file up to 8 MiB.')
  const bytes = await readFile(path), b = await lstat(path)
  if (!b.isFile() || a.birthtimeMs !== b.birthtimeMs || !sameMeta(a, b) || b.size !== bytes.length) conflict()
  return { bytes, size: b.size, mtimeMs: b.mtimeMs }
}
export async function readDocument(path: string) {
  const { bytes, size, mtimeMs } = await stable(path), source = decode(bytes)
  // Validated UTF-8 round-trips byte for byte, so an untouched tab needs no checksum until something asks.
  let hash: string | undefined
  return { source, stamp: { size, mtimeMs, get digest() { return hash ??= digest(source) } } }
}
// An unchanged size and modification time keep the cached stamp without reading the file again.
export async function documentStamp(path: string, cached?: Stamp): Promise<Stamp | undefined> {
  const info = await lstat(check(path)).catch(missing)
  if (!info || cached && info.isFile() && sameMeta(info, cached)) return info && cached
  const { bytes, size, mtimeMs } = await stable(path)
  return { size, mtimeMs, digest: digest(bytes) }
}
export const uniqueId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
const pending = new Map<string, Promise<void>>()
// Writes to one path run one after another, whatever their callers await.
function serial<T>(path: string, fn: () => Promise<T>) {
  const key = normalize(path).normalize().toLowerCase(), task = (pending.get(key) ?? Promise.resolve()).then(fn)
  const done = task.then(() => {}, () => {}).finally(() => pending.get(key) === done && pending.delete(key))
  pending.set(key, done)
  return task
}
// Writes a sibling temporary file and renames it over the target once `verify` accepts the target's state.
async function atomic(path: string, bytes: Uint8Array, verify?: () => Promise<void>) {
  if (bytes.length > max) fail('ERR_OUT_OF_RANGE', 'File exceeds 8 MiB.')
  const tmp = join(dirname(path), '.typedown-' + uniqueId() + '.tmp')
  if (await lstat(tmp).catch(missing)) conflict()
  const discard = (e: unknown) => unlink(tmp).catch(() => {}).then(() => Promise.reject(e))
  await writeFile(tmp, bytes).then(() => verify?.()).then(() => rename(tmp, path)).catch(discard)
}
// Replaces a file only while it still is what `expected` says, and while `current` holds for the caller.
export async function saveFile(path: string, text: string, expected?: Stamp, current = () => true) {
  const bytes = utf8.encode(valid(text))
  return serial(check(path), async () => {
    await atomic(path, bytes, async () => {
      const info = await lstat(path).catch(missing)
      if (info ? !expected || !info.isFile() || !sameMeta(info, expected) : expected) conflict()
      if (info && process.platform !== 'windows' && !(info.mode & 0o222)) fail('EACCES')
      if (info && !sameStamp(expected, await documentStamp(path))) conflict()
      if (!current()) fail('ESTALE', 'The document changed meanwhile.')
    })
    const info = await lstat(path)
    if (!info.isFile() || info.size !== bytes.length) conflict()
    return { size: bytes.length, mtimeMs: info.mtimeMs, digest: digest(bytes) }
  })
}
// Recovery drafts and versions live in the data directory, or in NSH Storage on hosts without one.
function store(base: string | null, section: string) {
  const dir = base && join(check(base), section), prefix = 'typedown/' + section + '/'
  return {
    key: dir ?? prefix,
    names: async () => dir ? await readdir(dir).catch(missing) ?? [] :
      (await Storage.keys()).filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)),
    get: async (id: string) => dir ? stable(join(dir, id)).then(d => decode(d.bytes), missing) :
      Storage.getItem(prefix + id),
    async set(id: string, data?: string) {
      if (data == null) return dir ? unlink(join(dir, id)).catch(missing) : Storage.removeItem(prefix + id)
      if (!dir) return Storage.setItem(prefix + id, data)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await atomic(join(dir, id), utf8.encode(data))
    },
  }
}
function recovery(id: string, text: string | undefined, base: string | null) {
  const s = store(base, 'recovery'), name = digest(id || fail('EINVAL')) + '.draft'
  return serial(s.key + name, () => s.set(name, text))
}
export async function writeRecovery({ source, ...meta }: Draft, base = process.dataDir) {
  const header = { ...meta, updatedAt: Date.now(), digest: digest(valid(source)) }
  await recovery(meta.id, JSON.stringify(header) + '\n' + source, base)
}
export const removeRecovery = (id: string, base = process.dataDir) => recovery(id, undefined, base)
export async function listRecoveries(base = process.dataDir) {
  const s = store(base, 'recovery'), result: (Draft & Version)[] = []
  for (const name of await s.names()) try {
    const raw = await s.get(name) ?? '', end = raw.indexOf('\n'), source = raw.slice(end + 1)
    const { id, path, stamp, updatedAt, digest: hash } = JSON.parse(raw.slice(0, end))
    if (digest(String(id)) + '.draft' === name && (!path || local(path)) && digest(source) === hash)
      result.push({ id, path, stamp, updatedAt, source })
  } catch { /* A damaged draft is skipped. It never hides the healthy ones beside it. */ }
  return result.sort((a, b) => b.updatedAt - a.updatedAt)
}
const version = /^(\d{13})-([a-f0-9]{64})\.md$/
const history = (path: string, base: string | null) =>
  store(base, 'versions/' + digest(normalize(check(path))).slice(0, 16))
export async function listVersions(path: string, base = process.dataDir): Promise<Version[]> {
  const names = path ? (await history(path, base).names()).filter(n => version.test(n)).sort().reverse() : []
  return names.map(id => ({ id, updatedAt: Number(id.slice(0, 13)) }))
}
// Keeps 100 snapshots, and only the ten newest of those older than 90 days.
export async function recordVersion(path: string, text: string, base = process.dataDir, stamp?: Stamp) {
  const s = history(path, base), hash = stamp?.digest ?? digest(valid(text))
  await serial(s.key, async () => {
    const list = await listVersions(path, base), time = Math.max(Date.now(), (list[0]?.updatedAt ?? 0) + 1)
    if (list[0]?.id.endsWith('-' + hash + '.md')) return
    await s.set(time + '-' + hash + '.md', text)
    const stale = list.filter((v, i) => i >= 99 || i >= 9 && time - v.updatedAt > 90 * 864e5)
    for (const old of stale) await s.set(old.id)
  })
}
export async function readVersion(path: string, id: string, base = process.dataDir) {
  const match = version.exec(id) ?? fail('EINVAL'), text = await history(path, base).get(id) ?? fail('ENOENT')
  return digest(text) === match[2] ? text : fail('EIO')
}
// The visible folders, then the Markdown files, of one folder. Links are skipped and a long listing is cut.
export async function listFolder(dir: string, limit = 1000): Promise<Entry[]> {
  const listed = (await readdir(check(dir), { withFileTypes: true })).filter(e => !e.name.startsWith('.') &&
    (!e.isDirectory() || !hiddenFolders.has(e.name.toLowerCase())) &&
    (e.isDirectory() || isMarkdownFile(e.name))).slice(0, 4096)
  const entries = await Promise.all(listed.map(async ({ name }) => {
    const path = join(dir, name), info = await lstat(path).catch(() => null), directory = !!info?.isDirectory()
    return { path, name, directory, key: +!directory + name.toLowerCase(), real: directory || info?.isFile() }
  }))
  return entries.filter(e => e.real).sort((a, b) => a.key < b.key ? -1 : 1).slice(0, limit)
}
// The lines that hold `query`, whatever its case, in the Markdown files under `root`. The walk is bounded: 12 levels,
// 128 folders, 512 files of up to 2 MiB, 32 MiB in all and 200 hits, and a result that a bound cut short is
// `partial`. `open` holds the unsaved text of files being edited. `alive` ends a search nobody waits for.
export async function searchFolder(root: string, query: string, alive = () => true, open = new Map<string, string>()) {
  const hits: Hit[] & { partial?: boolean } = [], queue: [string, number][] = [[check(root), 0]]
  const needle = query.toLowerCase()
  let folders = 0, files = 0, budget = 32 << 20
  if (!needle.trim() || query.length > 256) return hits
  while (queue.length && folders++ < 128) {
    const [dir, depth] = queue.shift()!, list = await listFolder(dir).catch((): Entry[] => [])
    hits.partial ||= list.length >= 1000
    for (const { path, directory } of list) {
      const size = directory ? 0 : (await lstat(path).catch(() => null))?.size ?? Infinity
      if (!alive() || hits.length >= 200 || files >= 512) return Object.assign(hits, { partial: true })
      if (directory && depth < 11) queue.push([path, depth + 1])
      else hits.partial ||= directory || size > 2 << 20 || size > budget
      if (directory || size > 2 << 20 || size > budget) continue
      const text = open.get(path) ?? await readFile(path).then(decode).catch(() => '')
      files++
      budget -= size
      // A hit shows its line from the start, or from a little before the match in a long one.
      if (text.toLowerCase().includes(needle)) text.split(/\r\n?|\n/).forEach((line, i) => {
        const at = line.toLowerCase().indexOf(needle), from = at > 80 ? at - 40 : 0
        if (at >= 0 && hits.length < 200)
          hits.push({ path, line: i, text: (from ? '…' : '') + line.slice(from, from + 160).trim() })
      })
    }
  }
  return Object.assign(hits, { partial: hits.partial || queue.length > 0 || hits.length >= 200 })
}
// Copies a PNG or JPEG of up to 8 MiB, given as bytes or as a path, into `assets` beside the document and gives
// its Markdown address. A picture is stored once: a name that is taken is used again when it holds the same bytes,
// and numbered when it does not.
export async function importImage(document: string, source: Uint8Array | string, name = '') {
  const from = typeof source === 'string' ? source : '', bytes = from ? (await stable(from)).bytes : source as Uint8Array
  const kind = bytes[0] === 0x89 && bytes[1] === 0x50 ? '.png' : bytes[0] === 0xff && bytes[1] === 0xd8 ? '.jpg' :
    fail('EINVAL', 'Expected a PNG or JPEG image.')
  const stem = basename(from || name).replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 48) || 'image'
  const dir = join(dirname(check(document)), 'assets')
  const same = (other: Uint8Array) => Buffer.from(other).toString('base64') === Buffer.from(bytes).toString('base64')
  if (await lstat(dir).then(info => !info.isDirectory(), missing)) fail('ENOTDIR', 'assets is not a folder.')
  await mkdir(dir, { recursive: true })
  for (let n = 1; n < 100; n++) {
    const file = stem + (n > 1 ? '-' + n : '') + kind, path = join(dir, file), info = await lstat(path).catch(missing)
    if (!info) await atomic(path, bytes)
    if (!info || info.isFile() && info.size === bytes.length && same((await stable(path)).bytes)) return 'assets/' + file
  }
  return fail('EEXIST', 'Too many pictures share this name.')
}
