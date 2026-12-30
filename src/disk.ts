import { lstat, mkdir, readFile, readdir, rename, rmdir, unlink, writeFile } from 'fs/promises'
import { basename, dirname, isAbsolute, join, normalize } from 'path'; import process from 'process'
import { gunzipSync } from 'zlib'
import { Storage } from 'nsh'; import { FileDialog } from 'nsh/desktop'
export { basename, dirname as parentPath }
// What a folder is called: its last segment, or all of a root, which has none.
export const nameOf = (path: string) => dirname(path) === path ? path : basename(path)
export type Stamp = { size: number; mtimeMs: number; digest: string }
export type Version = { id: string; updatedAt: number }
export type Entry = { path: string; name: string; directory: boolean }
// The order of a folder's entries: folders first, then by name whatever its case.
const rank = (e: { name: string; directory: boolean }) => +!e.directory + e.name.toLowerCase()
export const inOrder = (a: Entry, b: Entry) => rank(a) < rank(b) ? -1 : 1
// `of` is on the last line kept of a note that has more of them: how many there are.
export type Hit = { path: string; line: number; text: string; of?: number }
export type Hits = Hit[] & { partial?: boolean; names?: string[] }
// A draft that was never saved may carry the name its writer gave it, offered when it is first saved.
type Draft = { id: string; path: string; source: string; stamp?: Stamp; name?: string }; type Coded = { code?: string }
const utf8 = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }), max = 8 << 20
const primes: number[] = []; for (let p = 2; primes.length < 64; p++) if (primes.every(n => p % n)) primes.push(p)
const K = Uint32Array.from(primes, p => Math.cbrt(p) * 2 ** 32)
const IV = Uint32Array.from(primes.slice(0, 8), p => Math.sqrt(p) * 2 ** 32)
const r = (x: number, n: number) => x >>> n | x << (32 - n); export function digest(data: string | Uint8Array) {
  const bytes = typeof data === 'string' ? utf8.encode(data) : data
  const buf = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64), view = new DataView(buf.buffer)
  buf.set(bytes); buf[bytes.length] = 128; view.setUint32(buf.length - 8, bytes.length >>> 29)
  view.setUint32(buf.length - 4, bytes.length * 8); const hash = IV.slice(), w = new Uint32Array(64)
  for (let pos = 0; pos < buf.length; pos += 64) {
    let [a, b, c, d, e, f, g, h] = hash; for (let i = 0; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2]; w[i] = i < 16 ? view.getUint32(pos + 4 * i) :
        w[i - 16] + (r(x, 7) ^ r(x, 18) ^ x >>> 3) + w[i - 7] + (r(y, 17) ^ r(y, 19) ^ y >>> 10)
      const u = h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]
      const v = (r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))
      h = g, g = f, f = e, e = d + u | 0, d = c, c = b, b = a, a = u + v | 0
    } ;[a, b, c, d, e, f, g, h].forEach((x, i) => hash[i] += x)
  }; return Array.from(hash, x => x.toString(16).padStart(8, '0')).join('')
}; function fail(code: string, message = code): never { throw Object.assign(Error(message), { code }) }
function missing(e: Coded): undefined { if (e.code !== 'ENOENT') throw e }
const conflict = () => fail('ERR_CONFLICT', 'The file changed on disk.')
// A file that can be read and holds no document: other than UTF-8 text, or too much of it.
export const unfitting = (e: unknown) =>
  ['ERR_OUT_OF_RANGE', 'ERR_BINARY', 'EILSEQ', 'EINVAL'].includes((e as Coded)?.code ?? '')
export const isConflict = (e: unknown) => (e as Coded)?.code === 'ERR_CONFLICT'
export const local = (s: string) => isAbsolute(s) && !/^[/\\]{2}|\0|(?:^|[/\\])\.\.(?:[/\\]|$)/.test(s)
const check = (s: string) => local(s) ? s : fail(s ? 'EINVAL' : 'ERR_UNSAVED', 'Select a local file.')
const valid = (text: string) => text.length > max ? fail('ERR_OUT_OF_RANGE', 'File exceeds 8 MiB.') :
  /[\0-\x08\x0b\x0e-\x1f\x7f]|[\ud800-\udfff]/u.test(text) ? fail('ERR_BINARY', 'Expected plain text.') : text
const control = /[\0-\x08\x0b\x0e-\x1f\x7f]/
function decode(bytes: Uint8Array) {
  try {
    const text = decoder.decode(bytes)
    return text.length > max ? fail('ERR_OUT_OF_RANGE', 'File exceeds 8 MiB.') :
      control.test(text) ? fail('ERR_BINARY', 'Expected plain text.') : text
  } catch { return fail('EILSEQ', 'Expected UTF-8 text.') }
}; const kinds = ['md', 'markdown', 'mdown', 'mkd'], hiddenFolders = new Set([
  'appdata', 'saved games', 'searches', 'contacts', 'links', 'favorites', '$recycle.bin',
  'system volume information', ])
// Version control, dependencies, build output and tool caches: out of the tree until Preferences show them.
export const buildFolders = ['.git', 'node_modules', 'target', 'dist', '.tools', '.nsh', '.next', 'build',
  '__pycache__']
const built = new Set(buildFolders), noise = new Set([...buildFolders, 'vendor', 'venv'])
const folderShown = (name: string, all: boolean) => !hiddenFolders.has(name.toLowerCase()) &&
  (all || !name.startsWith('.') && !built.has(name.toLowerCase()))
// Whether the tree lists an entry of this name: with `all` also hidden ones, with `every` all non-Markdown files too.
export const entryShown = (name: string, directory: boolean, all: boolean, every: boolean) => directory ?
  folderShown(name, all) : (all || !name.startsWith('.')) && (every || isMarkdownFile(name))
// The pictures TypeDown takes into a document and shows on its page.
// JPEG XL (.jxl) is intentionally omitted here because stock Windows and Linux lack built-in OS decoders
// (macOS 14+ decodes via ImageIO); existing Markdown links to .jxl still surface the missing-codec badge on error.
export const pictureKinds = [
  'png', 'apng',
  'jpg', 'jpeg', 'jfif', 'jpe', 'pjpeg', 'pjp',
  'gif', 'webp',
  'bmp', 'dib',
  'svg', 'svgz',
  'tif', 'tiff',
  'ico', 'avif', 'heic', 'heif',
]
export const PICTURE_LIMIT = 48 << 20
export const PICTURE_WRITE_LIMIT = max
export const PICTURE_BOUNDS = { read: PICTURE_LIMIT, write: PICTURE_WRITE_LIMIT }
const SVG_LIMIT = 16 << 20
// A name's extension with its dot, as Node gives it, also for a hidden note (`.draft.md`): a leading dot alone
// starts none.
export const extensionOf = (s: string) => { const name = s.replace(/^.*[\\/]/, ''), at = name.lastIndexOf('.')
  return at > 0 ? name.slice(at) : '' }
export const isMarkdownFile = (s: string) => kinds.includes(extensionOf(s).toLowerCase().slice(1))
// Plain text files TypeDown opens directly in Source Mode.
const textKinds = new Set(['txt', 'text', 'log', 'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'json', 'jsonc',
  'json5', 'jsonl', 'ndjson', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'css', 'scss', 'less', 'html', 'htm',
  'xml', 'svg', 'rs', 'go', 'py', 'rb', 'php', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'm',
  'lua', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd', 'sql', 'csv', 'tsv', 'vue', 'svelte', 'astro', 'tex', 'bib',
  'rst', 'adoc', 'org', 'mdx', 'nix', 'typ', 'qmd', 'graphql', 'gql', 'proto', 'zig', 'gleam', 'ex', 'exs', 'erl', 'hs',
  'ml', 'mli', 'clj', 'scala', 'r', 'jl', 'dart', 'tf', 'hcl', 'cmake', 'gradle', 'properties', 'lock', 'gitignore',
  'editorconfig', 'dockerfile', 'makefile', 'justfile', 'npmrc', 'yarnrc', 'envrc', 'license', 'readme', 'changelog'])
export const isTextFile = (s: string) => { const name = s.replace(/^.*[\\/]/, '').toLowerCase()
  return textKinds.has(extensionOf(name).slice(1)) || textKinds.has(name.replace(/^\./, '')) }
// What the system's dialog offers to open: the notes alone, or with the text files that open in Source Mode.
export const openKinds = { notes: kinds, texts: [...kinds, ...textKinds] }
// Whether a file opens in TypeDown: a Markdown document, or a plain text file for Source Mode.
export const isOpenable = (s: string) => isMarkdownFile(s) || isTextFile(s)
export const isFolder = async (s: string) => (await lstat(check(s))).isDirectory()
export const isMissing = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes((e as Coded)?.code ?? '')
// Whether something is at the path. Only a path the system reports as absent counts as missing.
export const exists = async (s: string) => !!await lstat(check(s)).catch(e => { if (!isMissing(e)) throw e })
// Where to save, asked in the system's dialog, which starts in `directory`.
export async function pickSave(fileName: string, directory?: string, extensions = kinds) {
  const name = extensions === kinds ? 'Markdown' : extensions[0].toUpperCase()
  const file = await FileDialog.saveFile({ fileName, directory, filters: [{ name, extensions }] })
  return file && !extensionOf(file) ? `${file}.${extensions[0]}` : file
}
export const sameMeta = (a: Pick<Stamp, 'size' | 'mtimeMs'>, b: typeof a) => a.size === b.size && a.mtimeMs === b.mtimeMs
// Two readings of a document hold the same words. When they were written says nothing: a program that syncs files, or
// switches a branch and back, writes what was there.
export const sameStamp = (a?: Stamp, b?: Stamp) => a === b || !!a && !!b && a.size === b.size && a.digest === b.digest
async function stable(path: string, limit = max) { const a = await lstat(check(path))
  if (!a.isFile() || a.size > limit)
    fail(a.isFile() ? 'ERR_OUT_OF_RANGE' : 'EINVAL', `Expected a file up to ${limit >> 20} MiB.`)
  const bytes = await readFile(path), b = await lstat(path)
  if (!b.isFile() || a.birthtimeMs !== b.birthtimeMs || !sameMeta(a, b) || b.size !== bytes.length) conflict()
  return { bytes, size: b.size, mtimeMs: b.mtimeMs } }; export async function readDocument(path: string) {
  const { bytes, size, mtimeMs } = await stable(path), source = decode(bytes); let hash: string | undefined
  return { source, stamp: { size, mtimeMs, get digest() { return hash ??= digest(source) } } }
}; export async function readBoundedText(path: string, limit: number) {
  const info = await lstat(check(path))
  if (!info.isFile() || info.size > limit) fail(info.isFile() ? 'ERR_OUT_OF_RANGE' : 'EINVAL', `File exceeds ${limit} bytes.`)
  return decode(await readFile(path))
}; export async function documentStamp(path: string, cached?: Stamp): Promise<Stamp | undefined> {
  const info = await lstat(check(path)).catch(missing)
  if (!info || cached && info.isFile() && sameMeta(info, cached)) return info && cached
  const { bytes, size, mtimeMs } = await stable(path); return { size, mtimeMs, digest: digest(bytes) }
}; export const uniqueId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
const pending = new Map<string, Promise<void>>(); function serial<T>(path: string, fn: () => Promise<T>) {
  const key = normalize(path).normalize().toLowerCase(), task = (pending.get(key) ?? Promise.resolve()).then(fn)
  const done = task.then(() => {}, () => {}).finally(() => pending.get(key) === done && pending.delete(key))
  pending.set(key, done); return task
} async function atomic(path: string, bytes: Uint8Array, verify?: () => Promise<void>, limit = max) {
  if (bytes.length > limit) fail('ERR_OUT_OF_RANGE', `File exceeds ${limit >> 20} MiB.`)
  const tmp = join(dirname(path), '.typedown-' + uniqueId() + '.tmp')
  if (await lstat(tmp).catch(missing)) conflict()
  const discard = (e: unknown) => unlink(tmp).catch(() => {}).then(() => Promise.reject(e))
  await writeFile(tmp, bytes).then(() => verify?.()).then(() => rename(tmp, path)).catch(discard)
}; export const EXPORT_LIMIT = 64 << 20
// Where an export's target stands before it is replaced: its size and time only, since it may be larger than
// any document and its bytes are never read.
export async function exportStamp(path: string): Promise<Stamp | undefined> {
  const info = await lstat(check(path)).catch(missing); if (info && !info.isFile()) fail('EINVAL', 'Expected a file.')
  return info && { size: info.size, mtimeMs: info.mtimeMs, digest: '' }
} // Text is a document, and goes over the words it was read from and no others. Bytes are an export: up to 64 MiB,
// its target checked by size and time, as its stamp has no digest.
export async function saveFile(path: string, data: string | Uint8Array, expected?: Stamp, current = () => true) {
  const binary = typeof data !== 'string', bytes = binary ? data : utf8.encode(valid(data))
  return serial(check(path), async () => {
    await atomic(path, bytes, async () => { const info = await lstat(path).catch(missing)
      if (info ? !expected || !info.isFile() || info.size !== expected.size : expected) conflict()
      if (info && process.platform !== 'windows' && !(info.mode & 0o222)) fail('EACCES')
      if (info && !(expected!.digest ? sameStamp(expected, await documentStamp(path)) : sameMeta(info, expected!)))
        conflict()
      if (!current()) fail('ESTALE', 'The document changed meanwhile.')
    }, binary ? EXPORT_LIMIT : max); const info = await lstat(path)
    if (!info.isFile() || info.size !== bytes.length) conflict()
    return { size: bytes.length, mtimeMs: info.mtimeMs, digest: binary ? '' : digest(bytes) } })
}; function store(base: string | null, section: string) {
  const dir = base && join(check(base), section), prefix = 'typedown/' + section + '/'; return {
    key: dir ?? prefix, names: async () => dir ? await readdir(dir).catch(missing) ?? [] :
      (await Storage.keys()).filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)),
    get: async (id: string) => dir ? stable(join(dir, id)).then(d => decode(d.bytes), missing) :
      Storage.getItem(prefix + id), async set(id: string, data?: string) {
      if (data == null) return dir ? unlink(join(dir, id)).catch(missing) : Storage.removeItem(prefix + id)
      if (!dir) return Storage.setItem(prefix + id, data); await mkdir(dir, { recursive: true, mode: 0o700 })
      await atomic(join(dir, id), utf8.encode(data))
    }, } }; function recovery(id: string, text: string | undefined, base: string | null) {
  const s = store(base, 'recovery'), name = digest(id || fail('EINVAL')) + '.draft'
  return serial(s.key + name, () => s.set(name, text))
}; export async function writeRecovery({ source, ...meta }: Draft, base = process.dataDir) {
  const header = { ...meta, updatedAt: Date.now(), digest: digest(valid(source)) }
  await recovery(meta.id, JSON.stringify(header) + '\n' + source, base)
}; export const removeRecovery = (id: string, base = process.dataDir) => recovery(id, undefined, base)
export async function listRecoveries(base = process.dataDir) {
  const s = store(base, 'recovery'), result: (Draft & Version)[] = []; for (const name of await s.names()) try {
    const raw = await s.get(name) ?? '', end = raw.indexOf('\n'), source = raw.slice(end + 1)
    const { id, path, stamp, updatedAt, digest: hash, name: own } = JSON.parse(raw.slice(0, end))
    if (digest(String(id)) + '.draft' === name && (!path || local(path)) && digest(source) === hash)
      result.push({ id, path, stamp, updatedAt, source, ...typeof own === 'string' && own ? { name: own } : {} })
  } catch { /* A damaged draft is skipped. It never hides the healthy ones beside it. */ }
  return result.sort((a, b) => b.updatedAt - a.updatedAt)
}; const version = /^(\d{13})-([a-f0-9]{64})\.md$/; const history = (path: string, base: string | null) =>
  store(base, 'versions/' + digest(normalize(check(path))).slice(0, 16))
export async function listVersions(path: string, base = process.dataDir): Promise<Version[]> {
  const names = path ? (await history(path, base).names()).filter(n => version.test(n)).sort().reverse() : []
  return names.map(id => ({ id, updatedAt: Number(id.slice(0, 13)) }))
}; export async function recordVersion(path: string, text: string, base = process.dataDir, stamp?: Stamp) {
  const s = history(path, base), hash = stamp?.digest ?? digest(valid(text)); await serial(s.key, async () => {
    const list = await listVersions(path, base), time = Math.max(Date.now(), (list[0]?.updatedAt ?? 0) + 1)
    if (list[0]?.id.endsWith('-' + hash + '.md')) return; await s.set(time + '-' + hash + '.md', text)
    const stale = list.filter((v, i) => i >= 99 || i >= 9 && time - v.updatedAt > 90 * 864e5)
    for (const old of stale) await s.set(old.id) })
}; export async function readVersion(path: string, id: string, base = process.dataDir) {
  const match = version.exec(id) ?? fail('EINVAL'), text = await history(path, base).get(id) ?? fail('ENOENT')
  return digest(text) === match[2] ? text : fail('EIO')
} // A renamed file takes its saved versions along, so its history stays under the name it has now.
export async function moveVersions(from: string, to: string, base = process.dataDir) {
  const a = history(from, base), b = history(to, base), taken = new Set(await b.names())
  for (const name of (await a.names()).filter(n => version.test(n))) {
    const text = await a.get(name); if (text != null && !taken.has(name)) await b.set(name, text)
    await a.set(name) }; if (base) await rmdir(a.key).catch(() => {})
}; // The entries of a folder the files sidebar shows, folders first: Markdown files and the folders that hold
// Markdown within six levels, or, with `every`, text files too and every folder. The folders in `keep` (made in this
// session) show while still empty. Hidden entries and build folders show only with `all`; the system's own folders
// never do. The look into each folder for Markdown reads a bounded number of entries for the whole listing, and a
// folder not settled within it is shown.
async function listEntries(dir: string, limit = 1000, all = false, every = false,
  keep?: ReadonlySet<string>): Promise<(Entry & { size: number })[]> {
  const kept = (name: string, directory: boolean) => directory ? folderShown(name, all) : all || !name.startsWith('.')
  const listed = (await readdir(check(dir), { withFileTypes: true }))
    .filter(e => entryShown(e.name, e.isDirectory(), all, every)).slice(0, 4096)
  const budget = { left: MARKDOWN_SCAN }
  const entries = await mapBounded(listed, IO_CONCURRENCY, async ({ name }) => {
    const path = join(dir, name), info = await lstat(path).catch(() => null), directory = !!info?.isDirectory()
    const real = directory ? every || !!keep?.has(path) || await holdsMarkdown(path, kept, budget) : !!info?.isFile()
    return { path, name, directory, size: info?.size ?? Infinity, real }
  }); return entries.filter(e => e.real).sort(inOrder).slice(0, limit)
}
export async function listFolder(dir: string, limit = 1000, all = false, every = false,
  keep?: ReadonlySet<string>): Promise<Entry[]> {
  return (await listEntries(dir, limit, all, every, keep)).map(({ path, name, directory }) => ({ path, name, directory }))
}
// How many entries one listing reads to learn which of its folders hold Markdown, and how deep it looks.
export const MARKDOWN_SCAN = 4000, MARKDOWN_DEPTH = 6
// Whether a folder holds a Markdown file within `MARKDOWN_DEPTH` levels, breadth first, through folders the tree
// would show, as deep and as wide as the bounds allow. Once the shared budget runs out the answer is yes, so nothing
// is hidden
// that was not looked for.
async function holdsMarkdown(root: string, kept: (name: string, directory: boolean) => boolean,
  budget: { left: number }) {
  let level = [root]
  for (let depth = 0; depth < MARKDOWN_DEPTH && level.length; depth++) { const next: string[] = []
    for (const folder of level) { if (budget.left <= 0) return true
      const list = await readdir(folder, { withFileTypes: true }).catch(() => [])
      budget.left -= list.length
      for (const e of list) if (!e.isDirectory() && isMarkdownFile(e.name) && kept(e.name, false)) return true
      for (const e of list) if (e.isDirectory() && kept(e.name, true) &&
        !noise.has(e.name.toLowerCase())) next.push(join(folder, e.name)) }
    level = next.slice(0, 512) }
  return budget.left <= 0
}
// A name typed for a note or a folder: one visible path segment that every desktop file system takes.
export function entryName(input: string) { const name = input.trim()
  const bad = !name || name.length > 200 || /[\\/:*?"<>|\0-\x1f]|^\.|[. ]$/.test(name) ||
    /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name); return bad ? fail('ERR_NAME', 'Invalid name.') : name
}; export async function createEntry(dir: string, input: string, directory = false) {
  const name = entryName(input), path = join(check(dir), directory || isMarkdownFile(name) ? name : name + '.md')
  return serial(path, async () => { if (await lstat(path).catch(missing)) fail('EEXIST', 'The name is taken.')
    await (directory ? mkdir(path) : writeFile(path, '')); return path })
} // Takes an entry into a folder, under its own name or another, and never onto another entry. It is one rename, so
// nothing is ever half moved. A note stays a note: its extension comes back when left out.
export async function moveEntry(from: string, dir: string, own = basename(from)) {
  const info = await lstat(check(from)), note = !info.isDirectory() && isMarkdownFile(from)
  const name = note && !isMarkdownFile(own) ? own + extensionOf(from) : own, to = join(check(dir), name)
  const same = to.toLowerCase() === from.toLowerCase(); if (to === from) return to
  return serial(from, async () => {
    const taken = (await readdir(dir)).includes(name) || !same && await lstat(to).catch(missing)
    if (taken) fail('EEXIST', 'The name is taken.'); await rename(from, to); return to })
}; export async function renameEntry(from: string, input: string) { const name = entryName(input)
  return moveEntry(from, dirname(check(from)), name)
}; export const isTaken = (e: unknown) => (e as Coded)?.code === 'EEXIST'
// The first name that is free in a folder beside one that is taken there: `Name 2.md`.
export async function freeName(dir: string, name: string, directory = false) {
  const ext = directory ? '' : extensionOf(name), stem = name.slice(0, name.length - ext.length)
  const taken = new Set((await readdir(check(dir))).map(other => other.toLowerCase()))
  let n = 2; while (taken.has(`${stem} ${n}${ext}`.toLowerCase())) n++; return `${stem} ${n}${ext}`
}
// The folders an entry can go to: the open one first, then those in it in the order of the tree, each with how deep it
// lies, also those the tree leaves out for having no Markdown. The nearest come first when there are more than `limit`.
export type Place = { path: string; name: string; depth: number }
export async function listFolders(root: string, all = false, limit = 2000): Promise<Place[]> {
  const inside = new Map<string, string[]>(); let level = [check(root)], left = limit - 1
  for (let depth = 0; depth < 12 && level.length && left > 0; depth++) { const next: string[] = []
    while (level.length && left > 0) {
      const some = level.splice(0, 32), lists = await Promise.all(some.map(dir =>
        readdir(dir, { withFileTypes: true }).catch(() => [])))
      some.forEach((dir, i) => { const names = lists[i].filter(e => e.isDirectory() && folderShown(e.name, all))
          .map(e => e.name).sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1).slice(0, Math.max(0, left))
        left -= names.length; inside.set(dir, names.map(name => join(dir, name)))
        next.push(...names.filter(name => !noise.has(name.toLowerCase())).map(name => join(dir, name))) })
    }; level = next }
  const rows: Place[] = [], walk = (path: string, depth: number) => { rows.push({ path, name: nameOf(path), depth })
    for (const child of inside.get(path) ?? []) walk(child, depth + 1) }
  walk(root, 0); return rows
} const IO_CONCURRENCY = 48
function utf8Bytes(s: string) {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n++
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++ }
    else n += 3
  }
  return n
}
async function mapBounded<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const workers = Math.min(limit, items.length)
  await Promise.all(Array.from({ length: workers }, async () => {
    for (;;) { const idx = next++; if (idx >= items.length) return; out[idx] = await fn(items[idx]) }
  }))
  return out
}
// Lists a folder's candidate Markdown entries sorted in tree order without stat'ing files upfront.
async function scanDir(dir: string) {
  const listed = (await readdir(check(dir), { withFileTypes: true }))
    .filter(e => entryShown(e.name, e.isDirectory(), false, false)).slice(0, 4096)
  const dirs: Entry[] = [], files: Entry[] = []
  for (const e of listed) {
    const entry = { path: join(dir, e.name), name: e.name, directory: e.isDirectory() }
    if (entry.directory) dirs.push(entry); else files.push(entry)
  }
  dirs.sort(inOrder); files.sort(inOrder)
  return { dirs, files }
}
// Markdown under a folder for one clipboard bundle, nearest files first. Hidden, linked and dependency
// folders stay out, and so does whatever passes the file count or the byte budget.
export async function collectMarkdown(root: string, open = new Map<string, string>(), limit = 32,
  budget = 512 << 10) {
  const found: { path: string; text: string }[] & { partial?: boolean } = [], queue = [check(root)]
  for (let folders = 0; queue.length && folders < 256; folders++) {
    const scanned = await scanDir(queue.shift()!).catch(() => null)
    if (!scanned) continue
    const { dirs, files } = scanned
    if (dirs.length) {
      const checked = await mapBounded(dirs, IO_CONCURRENCY, async d =>
        !noise.has(d.name.toLowerCase()) && !!(await lstat(d.path).catch(() => null))?.isDirectory() ? d.path : null)
      for (const p of checked) if (p) queue.push(p)
    }
    const maxFiles = Math.max(0, 1000 - dirs.length)
    const cap = Math.min(files.length, maxFiles)
    for (let offset = 0; offset < cap;) {
      const need = limit - found.length
      if (need <= 0) {
        // Confirm at least one remaining entry is a real file before marking partial.
        const rem = files.slice(offset, cap)
        const any = await mapBounded(rem.slice(0, 8), 8, async f => !!(await lstat(f.path).catch(() => null))?.isFile())
        if (any.some(Boolean)) return Object.assign(found, { partial: true })
        offset += 8; continue
      }
      const chunkSize = Math.min(IO_CONCURRENCY, need)
      const chunk = files.slice(offset, Math.min(cap, offset + chunkSize)), budgetNow = budget
      offset += chunk.length
      const loaded = await mapBounded(chunk, IO_CONCURRENCY, async ({ path }) => {
        const info = await lstat(path).catch(() => null)
        if (!info?.isFile()) return { path, skip: true as const }
        if (open.has(path)) return { path, openText: open.get(path)!, size: 0 }
        const size = info.size
        if (size > budgetNow) return { path, size, bytes: null as Uint8Array | null }
        return { path, size, bytes: await readFile(path).catch(() => null) }
      })
      for (const item of loaded) {
        if ('skip' in item) continue
        if (found.length >= limit) return Object.assign(found, { partial: true })
        if ('openText' in item && item.openText !== undefined) {
          if (item.openText.trim() === '') continue
          const bytes = utf8Bytes(item.openText)
          if (bytes > budget) found.partial = true; else { budget -= bytes; found.push({ path: item.path, text: item.openText }) }
          continue
        }
        if (item.size > budget) { found.partial = true; continue }
        if (!item.bytes) continue
        let text: string
        try { text = decode(item.bytes) } catch { continue }
        if (text.trim() === '') continue
        const bytes = item.bytes.length
        if (bytes > budget) found.partial = true; else { budget -= bytes; found.push({ path: item.path, text }) }
      }
    }
  }
  return Object.assign(found, { partial: found.partial || queue.length > 0 })
}
function collectHits(hits: Hits, path: string, text: string, lower: string, needle: string, each: number) {
  const before = hits.length; let all = 0
  if (lower.length === text.length && !needle.includes('\n') && !needle.includes('\r')) {
    let scanPos = 0, lineNum = 0, pos = 0
    for (let matchAt = lower.indexOf(needle, pos); matchAt >= 0; matchAt = lower.indexOf(needle, pos)) {
      let lineStart = matchAt
      while (lineStart > 0) { const c = text.charCodeAt(lineStart - 1); if (c === 10 || c === 13) break; lineStart-- }
      let lineEnd = matchAt + needle.length
      while (lineEnd < text.length) { const c = text.charCodeAt(lineEnd); if (c === 10 || c === 13) break; lineEnd++ }
      while (scanPos < lineStart) {
        const c = text.charCodeAt(scanPos++)
        if (c === 10) lineNum++
        else if (c === 13) { lineNum++; if (text.charCodeAt(scanPos) === 10) scanPos++ }
      }
      if (++all <= each && hits.length < 200) {
        const at = matchAt - lineStart, from = at > 80 ? at - 40 : 0
        hits.push({ path, line: lineNum,
          text: (from ? '…' : '') + text.slice(lineStart + from, Math.min(lineEnd, lineStart + from + 160)).trim() })
      }
      pos = lineEnd + (text.charCodeAt(lineEnd) === 13 && text.charCodeAt(lineEnd + 1) === 10 ? 2 : 1)
      if (pos > text.length) break
    }
  } else {
    text.split(/\r\n?|\n/).forEach((line, i) => {
      const at = line.toLowerCase().indexOf(needle), from = at > 80 ? at - 40 : 0
      if (at >= 0 && ++all <= each && hits.length < 200)
        hits.push({ path, line: i, text: (from ? '…' : '') + line.slice(from, from + 160).trim() })
    })
  }
  if (all > each && hits.length > before) hits.at(-1)!.of = all
}
// The lines of the notes under `root` that hold the query, at most `each` of one note, and the notes whose names do.
export async function searchFolder(root: string, query: string, alive = () => true,
  open = new Map<string, string>(), each = 200) {
  const names: string[] = [], hits: Hits = Object.assign([], { names }), queue: [string, number][] = [[check(root), 0]]
  const needle = query.toLowerCase(); let folders = 0, files = 0, budget = 32 << 20
  if (!needle.trim() || query.length > 256) return hits
  const kept = (name: string, directory: boolean) => directory ? folderShown(name, false) : !name.startsWith('.')
  while (queue.length && folders++ < 128) {
    const [dir, depth] = queue.shift()!, scanned = await scanDir(dir).catch(() => null)
    if (!scanned) continue
    const { dirs, files: fileEntries } = scanned
    let listedCount = 0
    if (dirs.length) {
      const mdBudget = { left: MARKDOWN_SCAN }
      const checked = await mapBounded(dirs, IO_CONCURRENCY, async d => {
        const info = await lstat(d.path).catch(() => null)
        if (!info?.isDirectory()) return false
        return depth < 11 ? true : await holdsMarkdown(d.path, kept, mdBudget)
      })
      for (let i = 0; i < dirs.length; i++) {
        if (!checked[i]) continue
        listedCount++
        if (!alive() || hits.length >= 200 || files >= 512) return Object.assign(hits, { partial: true })
        if (depth < 11) queue.push([dirs[i].path, depth + 1])
        else hits.partial = true
      }
    }
    const maxFiles = Math.max(0, 1000 - listedCount)
    if (listedCount + fileEntries.length >= 1000) hits.partial = true
    const cap = Math.min(fileEntries.length, maxFiles)
    for (let offset = 0; offset < cap;) {
      if (!alive()) return Object.assign(hits, { partial: true })
      if (hits.length >= 200 || files >= 512) {
        const entry = fileEntries[offset]
        if (names.length < 50 && entry.name.toLowerCase().includes(needle)) names.push(entry.path)
        return Object.assign(hits, { partial: true })
      }
      const chunkSize = Math.min(IO_CONCURRENCY, Math.max(8, 200 - hits.length))
      const chunk = fileEntries.slice(offset, Math.min(cap, offset + chunkSize)), budgetNow = budget
      offset += chunk.length
      const loaded = await mapBounded(chunk, IO_CONCURRENCY, async entry => {
        const { path } = entry
        const info = await lstat(path).catch(() => null)
        if (!info?.isFile()) return { entry, notFile: true as const }
        const size = info.size
        if (size > 2 << 20 || size > budgetNow) return { entry, size, skip: true as const }
        if (open.has(path)) return { entry, size, openText: open.get(path)! }
        const bytes = await readFile(path).catch(() => null)
        return { entry, size, bytes }
      })
      for (const item of loaded) {
        if ('notFile' in item) continue
        const { path, name } = item.entry
        if (names.length < 50 && name.toLowerCase().includes(needle)) names.push(path)
        if (!alive() || hits.length >= 200 || files >= 512) return Object.assign(hits, { partial: true })
        if (item.size > 2 << 20 || item.size > budget) { hits.partial = true; continue }
        files++; budget -= item.size
        if ('openText' in item && item.openText !== undefined) {
          const lower = item.openText.toLowerCase()
          if (lower.indexOf(needle) >= 0) collectHits(hits, path, item.openText, lower, needle, each)
          continue
        }
        if ('skip' in item || !item.bytes) continue
        let text: string
        try { text = decoder.decode(item.bytes) } catch { continue }
        if (text.length > max) continue
        const lower = text.toLowerCase()
        if (lower.indexOf(needle) < 0) continue
        if (control.test(text)) continue
        collectHits(hits, path, text, lower, needle, each)
      }
    }
  }
  return Object.assign(hits, { partial: hits.partial || queue.length > 0 || hits.length >= 200 })
}; const ascii = (bytes: Uint8Array, at: number, text: string) =>
  at + text.length <= bytes.length && [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0))
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8)
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1]
const u32le = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0
const i32le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)
const fourcc = (b: Uint8Array, at: number) =>
  String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])
const bmpDibs = new Set([12, 16, 40, 52, 56, 64, 108, 124])
const icoDibBits = new Set([1, 4, 8, 16, 24, 32])
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const hasPngSignature = (b: Uint8Array, at = 0) =>
  at + 8 <= b.length && PNG_SIG.every((v, i) => b[at + i] === v)
// Whether PNG bytes carry an APNG `acTL` chunk before the first `IDAT`.
export function isApng(b: Uint8Array): boolean {
  if (!hasPngSignature(b)) return false
  for (let at = 8, chunks = 0; at + 12 <= b.length && chunks < 64; chunks++) {
    const size = u32be(b, at), type = fourcc(b, at + 4), next = at + 12 + size
    if (next > b.length) return false
    if (type === 'acTL') return size === 8 && u32be(b, at + 8) >= 1
    if (type === 'IDAT' || type === 'IEND') return false
    at = next
  }
  return false
}
function isBmp(b: Uint8Array): boolean {
  if (b.length < 26 || b[0] !== 0x42 || b[1] !== 0x4d) return false
  const offset = u32le(b, 10), dib = u32le(b, 14)
  if (!bmpDibs.has(dib) || b.length < 14 + dib || offset < 14 + dib) return false
  if (dib === 12) return u16le(b, 18) > 0 && u16le(b, 20) > 0 && u16le(b, 22) === 1
  return i32le(b, 18) > 0 && i32le(b, 22) !== 0 && i32le(b, 22) !== -0x80000000 && u16le(b, 26) === 1
}
function isTiff(b: Uint8Array): boolean {
  if (b.length < 16) return false
  const le = b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00
  const be = b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a
  if (!le && !be) return false
  const ifd = le ? u32le(b, 4) : u32be(b, 4)
  return ifd >= 8 && ifd + 2 <= b.length
}
function hasGzipHeader(b: Uint8Array): boolean {
  if (b.length < 18 || b.length > SVG_LIMIT + (1 << 16)) return false
  if (b[0] !== 0x1f || b[1] !== 0x8b || b[2] !== 0x08) return false
  const flg = b[3]
  if (flg & 0xe0) return false
  let pos = 10
  const end = b.length - 8
  if (flg & 0x04) {
    if (pos + 2 > end) return false
    pos += 2 + u16le(b, pos)
    if (pos > end) return false
  }
  if (flg & 0x08) {
    while (pos < end && b[pos] !== 0) pos++
    if (pos >= end) return false
    pos++
  }
  if (flg & 0x10) {
    while (pos < end && b[pos] !== 0) pos++
    if (pos >= end) return false
    pos++
  }
  if (flg & 0x02) {
    pos += 2
    if (pos > end) return false
  }
  return pos <= end
}
// Validates a gzip header and inflates `.svgz` under a strict 16 MiB uncompressed ceiling before validating SVG XML.
export function inflateSvgz(b: Uint8Array): Uint8Array | undefined {
  if (!hasGzipHeader(b)) return undefined
  try {
    const raw = gunzipSync(b, { maxOutputLength: SVG_LIMIT })
    if (raw.length > SVG_LIMIT) return undefined
    const out = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    return isSvg(out) ? out : undefined
  } catch {
    return undefined
  }
}
// Validates a Windows ICO directory and every embedded PNG or DIB sub-image, returning the largest entry's dimensions.
export function icoSize(b: Uint8Array): { width: number; height: number } | undefined {
  if (b.length < 22 || b[0] !== 0 || b[1] !== 0 || b[2] !== 1 || b[3] !== 0) return undefined
  const count = u16le(b, 4), dirEnd = 6 + count * 16
  if (count < 1 || dirEnd > b.length) return undefined
  let bestW = 0, bestH = 0, bestBpp = -1
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * 16
    const size = u32le(b, entry + 8), offset = u32le(b, entry + 12)
    if (offset < dirEnd || offset > b.length || size > b.length - offset) return undefined
    let w = 0, h = 0, bpp = u16le(b, entry + 6)
    if (size >= 33 && hasPngSignature(b, offset) && u32be(b, offset + 8) === 13 && ascii(b, offset + 12, 'IHDR')) {
      w = u32be(b, offset + 16); h = u32be(b, offset + 20)
      if (!(w > 0 && h > 0 && w <= 65535 && h <= 65535)) return undefined
    } else if (size >= 40 && u32le(b, offset) === 40) {
      const biWidth = i32le(b, offset + 4), biHeight = i32le(b, offset + 8)
      const biPlanes = u16le(b, offset + 12), biBitCount = u16le(b, offset + 14)
      if (!(biWidth > 0 && biHeight !== 0 && biHeight !== -0x80000000 && biPlanes === 1 && icoDibBits.has(biBitCount)))
        return undefined
      w = b[entry] || 256; h = b[entry + 1] || 256; bpp = Math.max(bpp, biBitCount)
    } else {
      return undefined
    }
    const area = w * h, bestArea = bestW * bestH
    if (area > bestArea || area === bestArea && (w > bestW || w === bestW && bpp > bestBpp)) {
      bestW = w; bestH = h; bestBpp = bpp
    }
  }
  return bestW > 0 && bestH > 0 ? { width: bestW, height: bestH } : undefined
}
type IsoBox = { type: string; dataStart: number; end: number }
function readIsoBox(b: Uint8Array, pos: number, limit: number): IsoBox | undefined {
  if (pos + 8 > limit) return undefined
  const size32 = u32be(b, pos), type = fourcc(b, pos + 4)
  let header = 8, boxSize = size32
  if (size32 === 1) {
    if (pos + 16 > limit) return undefined
    const hi = u32be(b, pos + 8), lo = u32be(b, pos + 12)
    if (hi > 0x1fffff) return undefined
    boxSize = hi * 0x100000000 + lo; header = 16
  } else if (size32 === 0) {
    boxSize = limit - pos
  }
  if (boxSize < header || boxSize > limit - pos) return undefined
  if (type === 'uuid') {
    header += 16
    if (header > boxSize) return undefined
  }
  return { type, dataStart: pos + header, end: pos + boxSize }
}
const AVIF_BRANDS = new Set(['avif', 'avis'])
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx'])
const HEIF_BRANDS = new Set(['mif1', 'msf1'])
const IMAGE_MAJOR_BRANDS = new Set([...AVIF_BRANDS, ...HEIC_BRANDS, ...HEIF_BRANDS])
const VIDEO_BRANDS = new Set(['mp41', 'mp42', 'qt  ', 'M4V ', 'M4A ', '3gp4', '3gp5', '3gp6', '3g2a', 'avc1', 'f4v '])
export type IsobmffImageInfo = {
  kind: '.avif' | '.heic' | '.heif'
  mime: 'image/avif' | 'image/heic' | 'image/heif'
  width: number
  height: number
}
function parseMetaExtents(b: Uint8Array, meta: IsoBox): { width: number; height: number } | undefined {
  if (meta.dataStart + 4 > meta.end || b[meta.dataStart] !== 0) return undefined
  let primaryId: number | undefined
  const ispeByIdx = new Map<number, { width: number; height: number }>()
  const irotByIdx = new Map<number, number>()
  const allIspes: { width: number; height: number }[] = []
  const allIrots: number[] = []
  const itemProps = new Map<number, number[]>()
  for (let pos = meta.dataStart + 4, boxes = 0; pos < meta.end && boxes < 128; boxes++) {
    const child = readIsoBox(b, pos, meta.end)
    if (!child) return undefined
    pos = child.end
    if (child.type === 'hdlr') {
      if (child.dataStart + 12 > child.end || fourcc(b, child.dataStart + 8) !== 'pict') return undefined
    } else if (child.type === 'pitm') {
      if (child.dataStart + 6 > child.end) return undefined
      const ver = b[child.dataStart]
      if (ver === 0) primaryId = u16be(b, child.dataStart + 4)
      else if (child.dataStart + 8 <= child.end) primaryId = u32be(b, child.dataStart + 4)
      else return undefined
    } else if (child.type === 'iprp') {
      for (let ip = child.dataStart, sub = 0; ip < child.end && sub < 64; sub++) {
        const inner = readIsoBox(b, ip, child.end)
        if (!inner) return undefined
        ip = inner.end
        if (inner.type === 'ipco') {
          for (let cp = inner.dataStart, idx = 1; cp < inner.end && idx <= 512; idx++) {
            const prop = readIsoBox(b, cp, inner.end)
            if (!prop) return undefined
            cp = prop.end
            if (prop.type === 'ispe' && prop.dataStart + 12 <= prop.end) {
              const width = u32be(b, prop.dataStart + 4), height = u32be(b, prop.dataStart + 8)
              if (width > 0 && height > 0 && width <= 65535 && height <= 65535) {
                ispeByIdx.set(idx, { width, height })
                allIspes.push({ width, height })
              }
            } else if (prop.type === 'irot' && prop.dataStart + 1 <= prop.end) {
              const angle = b[prop.dataStart] & 0x03
              irotByIdx.set(idx, angle)
              allIrots.push(angle)
            }
          }
        } else if (inner.type === 'ipma' && inner.dataStart + 8 <= inner.end) {
          const ver = b[inner.dataStart], flags = (b[inner.dataStart + 1] << 16) | (b[inner.dataStart + 2] << 8) | b[inner.dataStart + 3]
          const entries = u32be(b, inner.dataStart + 4)
          let p = inner.dataStart + 8
          for (let e = 0; e < entries && e < 4096 && p < inner.end; e++) {
            const itemId = ver < 1
              ? (p + 2 <= inner.end ? (p += 2, u16be(b, p - 2)) : -1)
              : (p + 4 <= inner.end ? (p += 4, u32be(b, p - 4)) : -1)
            if (itemId < 0 || p >= inner.end) return undefined
            const assocCount = b[p++]
            let list = itemProps.get(itemId)
            if (!list) { list = []; itemProps.set(itemId, list) }
            for (let a = 0; a < assocCount; a++) {
              if (flags & 1) {
                if (p + 2 > inner.end) return undefined
                list.push(u16be(b, p) & 0x7fff); p += 2
              } else {
                if (p + 1 > inner.end) return undefined
                list.push(b[p++] & 0x7f)
              }
            }
          }
        }
      }
    }
  }
  let dim: { width: number; height: number } | undefined
  let rot = 0
  if (primaryId !== undefined && itemProps.has(primaryId)) {
    for (const propIdx of itemProps.get(primaryId)!) {
      const s = ispeByIdx.get(propIdx)
      if (s) dim = s
      const r = irotByIdx.get(propIdx)
      if (r !== undefined) rot = (rot + r) & 0x03
    }
  }
  if (!dim && allIspes.length) {
    for (const s of allIspes) {
      if (!dim || s.width * s.height > dim.width * dim.height) dim = s
    }
    if (allIrots.length) rot = allIrots[0]
  }
  if (!dim) return undefined
  return (rot & 1) === 1 ? { width: dim.height, height: dim.width } : dim
}
function parseMoovTrackExtents(b: Uint8Array, moov: IsoBox): { width: number; height: number } | undefined {
  for (let pos = moov.dataStart, boxes = 0; pos < moov.end && boxes < 64; boxes++) {
    const child = readIsoBox(b, pos, moov.end)
    if (!child) return undefined
    pos = child.end
    if (child.type !== 'trak') continue
    for (let tp = child.dataStart, sub = 0; tp < child.end && sub < 32; sub++) {
      const inner = readIsoBox(b, tp, child.end)
      if (!inner) return undefined
      tp = inner.end
      if (inner.type !== 'tkhd' || inner.dataStart + 4 > inner.end) continue
      const ver = b[inner.dataStart], off = inner.dataStart + (ver === 1 ? 88 : 76)
      if (off + 8 > inner.end) continue
      const width = u32be(b, off) >>> 16, height = u32be(b, off + 4) >>> 16
      if (width > 0 && height > 0 && width <= 65535 && height <= 65535) return { width, height }
    }
  }
  return undefined
}
// Validates ISOBMFF `ftyp` + `meta`/`iprp`/`ipco` (`ispe` + `irot`) for AVIF and HEIC/HEIF still images and sequences,
// strictly rejecting MP4/MOV video containers and truncated headers without decoding pixels.
export function isobmffImageInfo(b: Uint8Array): IsobmffImageInfo | undefined {
  if (b.length < 24 || !ascii(b, 4, 'ftyp')) return undefined
  const ftyp = readIsoBox(b, 0, b.length)
  if (!ftyp || ftyp.type !== 'ftyp') return undefined
  const payloadLen = ftyp.end - ftyp.dataStart
  if (payloadLen < 8 || (payloadLen & 3) !== 0) return undefined
  const major = fourcc(b, ftyp.dataStart)
  if (!IMAGE_MAJOR_BRANDS.has(major)) return undefined
  const compat: string[] = []
  for (let p = ftyp.dataStart + 8; p + 4 <= ftyp.end && compat.length < 64; p += 4) compat.push(fourcc(b, p))
  const all = [major, ...compat]
  let kind: IsobmffImageInfo['kind'], mime: IsobmffImageInfo['mime']
  if (all.some(tag => AVIF_BRANDS.has(tag))) {
    kind = '.avif'; mime = 'image/avif'
  } else if (all.some(tag => HEIC_BRANDS.has(tag))) {
    kind = '.heic'; mime = 'image/heic'
  } else {
    if (compat.some(tag => VIDEO_BRANDS.has(tag))) return undefined
    kind = '.heif'; mime = 'image/heif'
  }
  const sequence = major === 'avis' || major === 'msf1'
  let metaDim: { width: number; height: number } | undefined
  let moovDim: { width: number; height: number } | undefined
  for (let pos = ftyp.end, boxes = 0; pos < b.length && boxes < 128; boxes++) {
    const box = readIsoBox(b, pos, b.length)
    if (!box) return undefined
    pos = box.end
    if (box.type === 'meta' && !metaDim) {
      metaDim = parseMetaExtents(b, box)
      if (!metaDim && !sequence) return undefined
    } else if (box.type === 'moov' && sequence && !moovDim) {
      moovDim = parseMoovTrackExtents(b, box)
    }
  }
  const dim = metaDim ?? moovDim
  return dim ? { kind, mime, width: dim.width, height: dim.height } : undefined
}
// Recognizes JPEG XL signatures solely for missing-OS-codec diagnostics when an existing Markdown file links `.jxl`.
export function isJxl(b: Uint8Array): boolean {
  if (b.length >= 12 && b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0x0c &&
      b[4] === 0x4a && b[5] === 0x58 && b[6] === 0x4c && b[7] === 0x20 &&
      b[8] === 0x0d && b[9] === 0x0a && b[10] === 0x87 && b[11] === 0x0a) return true
  return b.length >= 4 && b[0] === 0xff && b[1] === 0x0a
}
function afterDoctype(s: string, from: number): number {
  let subset = false
  for (let i = from; i < s.length; i++) {
    const ch = s[i]
    if (ch === '"' || ch === "'") {
      const close = s.indexOf(ch, i + 1); if (close < 0) return -1; i = close
    } else if (ch === '[') subset = true
    else if (ch === ']') subset = false
    else if (ch === '>' && !subset) return i + 1
    else if (ch === '<' && subset) {
      if (s.startsWith('!--', i + 1)) { const end = s.indexOf('-->', i + 4); if (end < 0) return -1; i = end + 2 }
      else if (s[i + 1] === '?') { const end = s.indexOf('?>', i + 2); if (end < 0) return -1; i = end + 1 }
    }
  }
  return -1
}
function isSvg(b: Uint8Array): boolean {
  if (b.length < 12 || b.length > SVG_LIMIT) return false
  let p = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0
  while (p < b.length && (b[p] === 0x20 || b[p] === 0x09 || b[p] === 0x0a || b[p] === 0x0d)) p++
  if (b[p] !== 0x3c) return false
  let text: string
  try { text = decoder.decode(b) } catch { return false }
  if (control.test(text)) return false
  let at = 0, seenDoctype = false
  for (;;) {
    while (at < text.length && /\s/.test(text[at])) at++
    if (text.startsWith('<?', at)) {
      if (/^<\?xml(?![\s?])/i.test(text.slice(at))) return false
      const end = text.indexOf('?>', at + 2); if (end < 0) return false; at = end + 2
    } else if (text.startsWith('<!--', at)) {
      const end = text.indexOf('-->', at + 4); if (end < 0) return false; at = end + 3
    } else if (!seenDoctype && /^<!DOCTYPE[\s]/i.test(text.slice(at))) {
      if (!/^<!DOCTYPE\s+svg(?=[\s>\[])/i.test(text.slice(at))) return false
      const end = afterDoctype(text, at + 2); if (end < 0) return false
      seenDoctype = true; at = end
    } else break
  }
  if (!text.startsWith('<svg', at) || !/[\s>/]/.test(text[at + 4] ?? '')) return false
  let tagEnd = -1
  for (let i = at + 4; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"' || ch === "'") { const close = text.indexOf(ch, i + 1); if (close < 0) return false; i = close }
    else if (ch === '<') return false
    else if (ch === '>') { tagEnd = i; break }
  }
  if (tagEnd < 0) return false
  const selfClosing = text[tagEnd - 1] === '/'
  const attrs = text.slice(at + 4, selfClosing ? tagEnd - 1 : tagEnd).trim()
  if (selfClosing) {
    if (!attrs) return false
    let tail = tagEnd + 1
    for (;;) {
      while (tail < text.length && /\s/.test(text[tail])) tail++
      if (text.startsWith('<!--', tail)) {
        const end = text.indexOf('-->', tail + 4); if (end < 0) return false; tail = end + 3
      } else break
    }
    return tail === text.length
  }
  let end = text.length
  for (;;) {
    while (end > tagEnd + 1 && /\s/.test(text[end - 1])) end--
    if (end >= tagEnd + 8 && text.slice(0, end).endsWith('-->')) {
      const start = text.lastIndexOf('<!--', end - 3)
      if (start <= tagEnd) return false
      end = start
    } else break
  }
  const inner = text.slice(tagEnd + 1, end), closeMatch = /<\/svg\s*>$/.exec(inner)
  if (!closeMatch) return false
  return !!(attrs || inner.slice(0, inner.length - closeMatch[0].length).trim())
}
// What a picture's bytes say it is, as the extension it is stored under.
export const pictureKind = (b: Uint8Array) =>
  b[0] === 0x89 && ascii(b, 1, 'PNG') ? '.png' :
  b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? '.jpg' :
  ascii(b, 0, 'GIF8') ? '.gif' :
  ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') ? '.webp' :
  isBmp(b) ? '.bmp' :
  isTiff(b) ? '.tif' :
  isSvg(b) ? '.svg' :
  inflateSvgz(b) ? '.svgz' :
  icoSize(b) ? '.ico' :
  isobmffImageInfo(b)?.kind
// Resolves the stored extension from validated bytes, preserving `.apng` when the source carries it.
export function storedPictureKind(b: Uint8Array, sourceName = ''): string | undefined {
  const kind = pictureKind(b)
  if (!kind) return undefined
  if (kind === '.png' && extensionOf(sourceName).toLowerCase() === '.apng') return '.apng'
  return kind
}
export const PICTURE_KIND_ERROR = 'Expected a PNG, JPEG, GIF, WebP, BMP, SVG, TIFF, ICO, AVIF or HEIC/HEIF image.'
export type ImageStore = 'assets' | 'sibling' | 'original' | 'temp'
// A picture as it is written in a Markdown link: its folders and name in the file's own spelling, with the
// characters that would end a link (spaces, parentheses, `%`, `<` and `>`) percent-encoded, and the page decodes them.
export const linkOf = (path: string) => path.replace(/\\/g, '/').replace(/[\s()%<>]/g, c =>
  '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))
// The place TypeDown keeps the pictures that belong to no folder: the screenshot pasted into a draft or into a note
// outside the open folder. It is TypeDown's own, in its data folder, and no document is ever made to leave one.
export const tempImages = (base = process.dataDir ?? process.cacheDir) => base ? join(base, 'temp-images') :
  fail('ERR_UNAVAILABLE', 'There is no place for temporary pictures.')
const stampOf = (when = new Date()) => `${when.getFullYear()}${String(when.getMonth() + 1).padStart(2, '0')}` +
  `${String(when.getDate()).padStart(2, '0')}-${String(when.getHours()).padStart(2, '0')}` +
  `${String(when.getMinutes()).padStart(2, '0')}${String(when.getSeconds()).padStart(2, '0')}`
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
// Writes a picture into `dir` under the first name that is free or already holds these very bytes, and says which.
async function place(dir: string, bytes: Uint8Array, stem: string, kind: string, what: string) {
  if (await lstat(dir).then(info => !info.isDirectory(), missing)) fail('ENOTDIR', `${what} is not a folder.`)
  await mkdir(dir, { recursive: true }); for (let n = 1; n < 100; n++) {
    const file = stem + (n > 1 ? '-' + n : '') + kind
    const path = join(dir, file), info = await lstat(path).catch(missing)
    if (!info) {
      if (bytes.length > PICTURE_BOUNDS.write)
        fail('ERR_OUT_OF_RANGE', 'Clipboard picture exceeds 8 MiB local write limit.')
      await atomic(path, bytes, undefined, PICTURE_BOUNDS.write)
    }
    if (!info || info.isFile() && info.size === bytes.length && sameBytes((await stable(path, PICTURE_BOUNDS.read)).bytes, bytes)) return file
  } return fail('EEXIST', 'Too many pictures share this name.')
}
// Copies or links a validated picture for `importImage`.
// On NSH 0.11.1 `fs/promises` has no `copyFile` and caps `writeFile` at 8 MiB (#180 / longbridge/nsh#8890),
// so local files in `(PICTURE_BOUNDS.write, PICTURE_BOUNDS.read]` fall back to `linkExisting` in place.
// Once NSH ships `fs/promises.copyFile`, only this helper switches to direct copies up to `PICTURE_LIMIT`.
async function copyOrLinkPicture(
  doc: string,
  source: Uint8Array | string,
  bytes: Uint8Array,
  stem: string,
  kind: string,
  folder: string,
): Promise<string> {
  if (typeof source === 'string' && bytes.length > PICTURE_BOUNDS.write) return linkExisting(doc, source)
  const file = await place(join(dirname(doc), folder), bytes, stem, kind, folder)
  return (folder === 'assets' ? folder : linkOf(folder)) + '/' + file
}
async function read(source: Uint8Array | string, name: string) {
  const from = typeof source === 'string' ? source : ''
  if (!from && (source as Uint8Array).length > PICTURE_BOUNDS.read) fail('ERR_OUT_OF_RANGE', 'Picture exceeds 48 MiB.')
  const bytes = from ? (await stable(from, PICTURE_BOUNDS.read)).bytes : source as Uint8Array
  const kind = storedPictureKind(bytes, from || name) ?? fail('EINVAL', PICTURE_KIND_ERROR)
  const stem = basename(from || name).replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 48) ||
    'image'
  return { bytes, kind, stem }
}
export async function pictureFileSize(path: string): Promise<number> {
  const info = await lstat(check(path))
  if (!info.isFile()) fail('EINVAL', 'Select a local file.')
  return info.size
}
export async function verifyPicture(path: string): Promise<void> {
  await read(path, '')
}
// Copies a picture into the folder beside a saved document: `assets`, or the document's own `Name.assets`.
// When an existing local file exceeds NSH's 8 MiB `fs.writeFile` limit (up to 48 MiB), links it directly in place.
export async function importImage(document: string, source: Uint8Array | string, name = '', folder = 'assets') {
  const doc = check(document), { bytes, kind, stem } = await read(source, name)
  return copyOrLinkPicture(doc, source, bytes, stem, kind, folder)
}
// Keeps a picture in TypeDown's own folder, for what has no folder of its own. Gives the path to write, in forward
// slashes, under a name that carries the time so that no two shots meet.
export async function stashImage(source: Uint8Array | string, name = '', base = process.dataDir ?? process.cacheDir) {
  const { bytes, kind, stem } = await read(source, name), dir = tempImages(base)
  // The same picture pasted again is the file it was kept in, whenever that was: the last few of its name are read.
  const kept = (await readdir(dir).catch(() => [] as string[])).filter(file => file.startsWith(stem + '-') &&
    file.endsWith(kind) && /^\d{8}-\d{6}(-\d+)?$/.test(file.slice(stem.length + 1, -kind.length))).sort().slice(-8)
  for (const file of kept.reverse()) { const path = join(dir, file), info = await lstat(path).catch(missing)
    if (info?.isFile() && info.size === bytes.length &&
      sameBytes((await stable(path, PICTURE_BOUNDS.read)).bytes, bytes))
      return path.replace(/\\/g, '/') }
  const file = await place(dir, bytes, `${stem}-${stampOf()}`, kind, 'temp-images')
  return join(dir, file).replace(/\\/g, '/')
}
// How a picture that is already a file is linked without copying it: beside the document when it lies in the
// document's folders, otherwise by its own path.
export function linkExisting(document: string, path: string) { const own = path.replace(/\\/g, '/')
  if (!document || !isAbsolute(document)) return linkOf(own)
  const from = dirname(document).replace(/\\/g, '/').replace(/\/$/, '') + '/'
  const inside = (/^[a-z]:/i.test(from) ? own.toLowerCase().startsWith(from.toLowerCase()) : own.startsWith(from))
  return linkOf(inside ? own.slice(from.length) : own) }
