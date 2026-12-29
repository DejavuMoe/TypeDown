import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { dirname, isAbsolute, join, normalize, resolve } from 'path'
import process from 'process'
import { fileURLToPath } from 'url'
import { OffscreenCanvas } from 'nsh'
import { basename, exportStamp, local, parentPath, pickSave, sameMeta, uniqueId } from './disk'
import { log, named } from './log'
import type { Tab } from './workspace'
// External Markdown converters allowed by `nsh.json` (`capabilities.process.execute`).
// NSH matches executable names exactly with no shell, so only these tools and their standard macOS paths can run.
export type ExternalTool = 'pandoc' | 'weavon'
export type ExternalExporter = { id: string; name: string; tool: ExternalTool; extension: string; args: string }
export type ExternalPreset = { id: string; nameZh: string; nameEn: string; tool: ExternalTool; extension: string; args: string }
export type ExternalVars = { input: string; output: string; title: string; dir: string }
export type ToolProbe = { tool: ExternalTool; ok: true; command: string; version: string } |
  { tool: ExternalTool; ok: false; reason: 'missing' | 'denied' | 'error'; message?: string }
export type CommandRun = (command: string, args: string[], options?: { cwd?: string; timeoutMs?: number }) =>
  Promise<{ code?: number | null; signal?: string | null; stdout: string; stderr: string }>
export type WebpTranscoder = (webpPath: string, pngPath: string) => Promise<boolean>
export type OutputValidation = { ok: true } | { ok: false; reason: 'empty' | 'pdf' | 'docx' | 'epub' }
export type ExternalAsking = {
  overwrite: (path: string) => Promise<boolean>
  near?: string
  folder?: string
  busy?: (text: string) => void
  tempBase?: string | null
  timeoutMs?: number
  pickSave?: typeof pickSave
  t?: (zh: string, en: string) => string
  transcodeWebp?: WebpTranscoder
}
export const EXTERNAL_EXECUTE = ['pandoc', 'weavon', '/opt/homebrew/bin/pandoc', '/usr/local/bin/pandoc',
  '/opt/homebrew/bin/weavon', '/usr/local/bin/weavon'] as const
export const EXTERNAL_TOOLS: Record<ExternalTool, { label: string; defaultExtension: string; defaultArgs: string }> = {
  pandoc: { label: 'Pandoc', defaultExtension: 'docx', defaultArgs: '{input} --resource-path {dir} -o {output}' },
  weavon: { label: 'Weavon', defaultExtension: 'pdf',
    defaultArgs: '-f markdown+mark {input} --resource-path {dir} -t pdf -o {output}' },
}
// Default presets focus on formats built-in export does not cover (DOCX, EPUB); custom Weavon PDF remains available
// via `+ Custom…` in Preferences → Export.
export const EXTERNAL_PRESETS: ExternalPreset[] = [
  { id: 'pandoc-docx', nameZh: 'Word (DOCX)', nameEn: 'Word (DOCX)', tool: 'pandoc', extension: 'docx',
    args: '{input} --resource-path {dir} -o {output}' },
  { id: 'pandoc-epub', nameZh: 'EPUB', nameEn: 'EPUB', tool: 'pandoc', extension: 'epub',
    args: '{input} --resource-path {dir} -o {output}' },
  { id: 'weavon-docx', nameZh: 'Weavon Word (DOCX)', nameEn: 'Weavon Word (DOCX)', tool: 'weavon', extension: 'docx',
    args: '-f markdown+mark {input} --resource-path {dir} -t docx -o {output}' },
]
export const presetToExporter = (p: ExternalPreset, say: (zh: string, en: string) => string): ExternalExporter => ({
  id: p.id, name: say(p.nameZh, p.nameEn), tool: p.tool, extension: p.extension, args: p.args,
})
export const isExternalTool = (value: unknown): value is ExternalTool => value === 'pandoc' || value === 'weavon'
export const cleanExtension = (raw: string) => {
  const ext = raw.trim().replace(/^\.+/, '').toLowerCase()
  return /^[a-z0-9]{1,12}$/.test(ext) ? ext : ''
}
// Splits an argument template into an argv array without a shell. Single quotes are literal; inside double quotes
// only `\"` escapes a quote, so Windows paths (`"C:\Docs\ref.docx"`) stay intact on every platform.
export function parseArgs(template: string): { ok: true; args: string[] } | { ok: false; error: 'empty' | 'quote' } {
  const args: string[] = []; let quote: '' | "'" | '"' = '', token = '', has = false
  for (let i = 0; i < template.length; i++) {
    const ch = template[i]
    if (quote === "'") { if (ch === "'") quote = ''; else token += ch; continue }
    if (quote === '"') {
      if (ch === '\\' && template[i + 1] === '"') { token += '"'; i++ }
      else if (ch === '"') quote = ''
      else token += ch
      continue
    }
    if (/\s/.test(ch)) { if (has) { args.push(token); token = ''; has = false }; continue }
    if (ch === "'" || ch === '"') { quote = ch; has = true; continue }
    token += ch; has = true
  }
  if (quote) return { ok: false, error: 'quote' }
  if (has) args.push(token)
  return args.length ? { ok: true, args } : { ok: false, error: 'empty' }
}
// Substitutes placeholders after tokenization in one pass, so spaces or quotes inside paths or titles never split
// arguments or get re-interpreted.
export function expandArgs(template: string, vars: ExternalVars): string[] {
  const parsed = parseArgs(template)
  if (!parsed.ok) throw Error(parsed.error === 'quote' ? 'Unclosed quote in arguments.' : 'Arguments are required.')
  return parsed.args.map(part => part.replace(/\{(input|output|title|dir)\}/g, (_, key) => vars[key as keyof ExternalVars]))
}
// Legacy saved configs may omit `--resource-path`; inject `['--resource-path', dir]` automatically so relative local
// images resolve reliably even though the temporary snapshot lives in `%APPDATA%/temp-export`.
export function ensureResourcePath(argv: string[], dir: string): string[] {
  if (!dir) return argv
  const sep = argv.indexOf('--')
  const head = sep >= 0 ? argv.slice(0, sep) : argv
  if (head.some(arg => arg === '--resource-path' || arg.startsWith('--resource-path='))) return argv
  return sep >= 0 ? [...head, '--resource-path', dir, ...argv.slice(sep)] : [...argv, '--resource-path', dir]
}
export type ExporterError = '' | 'name' | 'tool' | 'extension' | 'args' | 'quote' | 'input' | 'output'
export function validateExporter(draft: { name: string; tool: unknown; extension: string; args: string }): ExporterError {
  const name = draft.name.trim()
  if (!name || name.length > 60) return 'name'
  if (!isExternalTool(draft.tool)) return 'tool'
  if (!cleanExtension(draft.extension)) return 'extension'
  const raw = draft.args.trim()
  if (!raw || raw.length > 1000 || /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw)) return 'args'
  const parsed = parseArgs(raw)
  if (!parsed.ok) return parsed.error === 'quote' ? 'quote' : 'args'
  if (!parsed.args.some(part => part.includes('{input}'))) return 'input'
  if (!parsed.args.some(part => part.includes('{output}'))) return 'output'
  return ''
}
export function cleanExporters(value: unknown): ExternalExporter[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>(), out: ExternalExporter[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(id) || seen.has(id)) continue
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    const tool = rec.tool, extension = typeof rec.extension === 'string' ? cleanExtension(rec.extension) : ''
    const args = typeof rec.args === 'string' ? rec.args.trim() : ''
    if (validateExporter({ name, tool, extension, args })) continue
    seen.add(id); out.push({ id, name, tool: tool as ExternalTool, extension, args })
    if (out.length >= 24) break
  }
  return out
}
export const makeExporterId = (existing: ExternalExporter[], preferred = '') => {
  const taken = new Set(existing.map(item => item.id))
  const base = preferred.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'tool'
  if (!taken.has(base)) return base
  for (let n = 2; n < 1000; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
  return 'tool-' + uniqueId().replace(/[^a-zA-Z0-9_-]/g, '')
}
export const exporterLabel = (exporter: ExternalExporter, say: (zh: string, en: string) => string) =>
  /^(?:导出|export\b)/i.test(exporter.name) ? exporter.name + (exporter.name.endsWith('…') ? '' : '…') :
    say(`导出 ${exporter.name}…`, `Export ${exporter.name}…`)
export const candidatesFor = (tool: ExternalTool, os = process.platform) =>
  os === 'macos' ? [tool, `/opt/homebrew/bin/${tool}`, `/usr/local/bin/${tool}`] : [tool]
const defaultRunner: CommandRun = (command, args, options) => process.run(command, args, options)
const probeCache = new Map<ExternalTool, ToolProbe>()
export function clearProbeCache(tool?: ExternalTool) { if (tool) probeCache.delete(tool); else probeCache.clear() }
const firstLine = (text: string, limit = 160) => {
  const line = text.split(/\r?\n/).map(s => s.trim()).find(Boolean) ?? ''
  return line.length > limit ? line.slice(0, limit - 1) + '…' : line
}
const probeRunOptions = () => {
  if (process.dataDir) return { timeoutMs: 3000 }
  if (process.cacheDir) return { cwd: process.cacheDir, timeoutMs: 3000 }
  try { return { cwd: homedir(), timeoutMs: 3000 } } catch { return { timeoutMs: 3000 } }
}
export async function probeTool(tool: ExternalTool, runner: CommandRun = defaultRunner,
  os = process.platform, fresh = false): Promise<ToolProbe> {
  if (!fresh && runner === defaultRunner && probeCache.get(tool)?.ok) return probeCache.get(tool)!
  let denied = false, lastError = ''
  const runOpts = probeRunOptions()
  for (const command of candidatesFor(tool, os)) {
    try {
      const res = await runner(command, ['--version'], runOpts)
      if (res.code === 0) {
        const result: ToolProbe = { tool, ok: true, command, version: firstLine(res.stdout || res.stderr, 80) || tool }
        if (runner === defaultRunner) probeCache.set(tool, result)
        return result
      }
      lastError = firstLine(res.stderr || res.stdout, 120) || `exit ${res.code ?? ''}`
    } catch (e) {
      const code = (e as { code?: string } | null)?.code
      if (code === 'ENOENT') continue
      if (code === 'ERR_ACCESS_DENIED') { denied = true; continue }
      lastError = firstLine(String((e as { message?: unknown } | null)?.message ?? e ?? ''), 120)
    }
  }
  const result: ToolProbe = denied ? { tool, ok: false, reason: 'denied' } :
    lastError ? { tool, ok: false, reason: 'error', message: lastError } : { tool, ok: false, reason: 'missing' }
  if (runner === defaultRunner) probeCache.set(tool, result)
  return result
}
// Resource limits for local WebP staging transcoding and output validation.
const WEBP_TRANSCODE_LIMIT = 64, WEBP_SIZE_LIMIT = 32 << 20, PNG_WRITE_LIMIT = 32 << 20
const CANVAS_EDGE_LIMIT = 16384, CANVAS_PIXELS_LIMIT = 64_000_000, VALIDATE_READ_LIMIT = 64 << 20
const tagAt = (b: Uint8Array, at: number, text: string) =>
  at + text.length <= b.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0))
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8)
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)
const u32le = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0
export function webpInfo(b: Uint8Array): { kind: 'VP8' | 'VP8L' | 'VP8X'; width: number; height: number } | undefined {
  if (b.length < 25 || !tagAt(b, 0, 'RIFF') || !tagAt(b, 8, 'WEBP')) return
  if (tagAt(b, 12, 'VP8 ') && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a)
    return { kind: 'VP8', width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff }
  if (tagAt(b, 12, 'VP8L') && b[20] === 0x2f) {
    const bits = u32le(b, 21)
    return { kind: 'VP8L', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  if (tagAt(b, 12, 'VP8X') && b.length >= 30)
    return { kind: 'VP8X', width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 }
}
const isPngBytes = (b: Uint8Array) => b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e &&
  b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
// Local-only WebP -> PNG transcoding via NSH's native OffscreenCanvas. Needed because `weavon 0.3.2` corrupts lossy
// WebP (VP8 / VP8X+ALPH+VP8) RGB channels in PDF exports, and both Pandoc and Weavon embed raw `.webp` inside DOCX
// `word/media/` where older Office viewers cannot render them. Falls back cleanly in headless environments.
export async function transcodeWebpWithCanvas(webpPath: string, pngPath: string): Promise<boolean> {
  try {
    const info = await lstat(webpPath)
    if (!info.isFile() || info.size <= 0 || info.size > WEBP_SIZE_LIMIT) return false
    const raw = await readFile(webpPath)
    const meta = webpInfo(raw)
    if (!meta || !meta.width || !meta.height) return false
    let w = meta.width, h = meta.height
    const edgeScale = Math.min(1, CANVAS_EDGE_LIMIT / w, CANVAS_EDGE_LIMIT / h)
    w = Math.max(1, Math.floor(w * edgeScale)); h = Math.max(1, Math.floor(h * edgeScale))
    if (w * h > CANVAS_PIXELS_LIMIT) {
      const areaScale = Math.sqrt(CANVAS_PIXELS_LIMIT / (w * h))
      w = Math.max(1, Math.floor(w * areaScale)); h = Math.max(1, Math.floor(h * areaScale))
    }
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(webpPath, 0, 0, w, h)
    const blob = await canvas.convertToBlob({ type: 'image/png', scale: 1 })
    const png = new Uint8Array(await blob.arrayBuffer())
    if (!isPngBytes(png) || png.length > PNG_WRITE_LIMIT) return false
    await writeFile(pngPath, png)
    return true
  } catch (e) {
    log('webp transcode skipped', named(webpPath), e)
    return false
  }
}
type ImageTarget = { start: number; end: number; raw: string; kind: 'md' | 'html'; quote?: '"' | "'" | '' }
const normalizeRefLabel = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase()
const HTML_ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0' }
const decodeHtmlAttr = (value: string) => value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (m, hex, dec, ent) => {
  if (hex) { const cp = parseInt(hex, 16); return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m }
  if (dec) { const cp = parseInt(dec, 10); return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m }
  return HTML_ENTITIES[String(ent).toLowerCase()] ?? m
})
const escapeHtmlAttr = (value: string) => value.replace(/[&"'<>]/g, c =>
  ({ '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' })[c]!)
// Scans Markdown for image destinations (`![alt](dest)`, `<img src="...">`, and image-referenced `[ref]: dest`) while
// skipping fenced code blocks, inline code spans, and backslash-escaped constructs.
function scanImageTargets(source: string): ImageTarget[] {
  const targets: ImageTarget[] = [], imageRefs = new Set<string>()
  const refDefs: (ImageTarget & { label: string })[] = []
  let i = 0, lineStart = true, fenceChar = '', fenceLen = 0
  const len = source.length
  const findLineEnd = (at: number) => {
    const lf = source.indexOf('\n', at)
    return lf < 0 ? len : lf + 1
  }
  const parseBalancedBracket = (openAt: number): number => {
    let j = openAt + 1, depth = 1
    while (j < len && depth > 0) {
      const ch = source[j]
      if (ch === '\\' && j + 1 < len) { j += 2; continue }
      if (ch === '`') {
        let ticks = 0; while (j + ticks < len && source[j + ticks] === '`') ticks++
        let k = j + ticks, found = -1
        while (k < len) {
          if (source[k] === '\n' && (source[k + 1] === '\n' || source[k + 1] === '\r' && source[k + 2] === '\n')) break
          if (source[k] === '`') {
            let run = 0; while (k + run < len && source[k + run] === '`') run++
            if (run === ticks) { found = k + run; break }
            k += run; continue
          }
          k++
        }
        j = found >= 0 ? found : j + ticks; continue
      }
      if (ch === '[') depth++
      else if (ch === ']') depth--
      j++
    }
    return depth === 0 ? j - 1 : -1
  }
  const parseMdDest = (openParen: number): { destStart: number; destEnd: number; raw: string; closeParen: number } | null => {
    let j = openParen + 1
    while (j < len && (source[j] === ' ' || source[j] === '\t')) j++
    if (j < len && (source[j] === '\r' || source[j] === '\n')) {
      if (source[j] === '\r' && source[j + 1] === '\n') j += 2; else j++
      while (j < len && (source[j] === ' ' || source[j] === '\t')) j++
    }
    if (j >= len) return null
    const destStart = j; let destEnd = j, raw = ''
    if (source[j] === '<') {
      j++
      while (j < len && source[j] !== '>' && source[j] !== '\n' && source[j] !== '\r' && source[j] !== '<') {
        if (source[j] === '\\' && j + 1 < len) j += 2; else j++
      }
      if (j >= len || source[j] !== '>') return null
      destEnd = j + 1; raw = source.slice(destStart + 1, j); j = destEnd
    } else {
      let parens = 0
      while (j < len && !/\s/.test(source[j])) {
        const ch = source[j]
        if (ch === '\\' && j + 1 < len) { j += 2; continue }
        if (ch === '(') parens++
        else if (ch === ')') { if (parens === 0) break; parens-- }
        j++
      }
      destEnd = j; raw = source.slice(destStart, destEnd)
    }
    if (!raw) return null
    while (j < len && /\s/.test(source[j])) j++
    if (j < len && (source[j] === '"' || source[j] === "'" || source[j] === '(')) {
      const close = source[j] === '(' ? ')' : source[j]; j++
      while (j < len && source[j] !== close) {
        if (source[j] === '\\' && j + 1 < len) j += 2; else j++
      }
      if (j >= len || source[j] !== close) return null
      j++
      while (j < len && /\s/.test(source[j])) j++
    }
    if (j >= len || source[j] !== ')') return null
    return { destStart, destEnd, raw, closeParen: j }
  }
  while (i < len) {
    if (lineStart) {
      const nextLine = findLineEnd(i)
      const line = source.slice(i, nextLine).replace(/\r?\n$/, '')
      if (fenceChar) {
        const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`)
        if (closeRe.test(line)) { fenceChar = ''; fenceLen = 0 }
        i = nextLine; continue
      }
      const openFence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (openFence && (openFence[1][0] === '~' || !openFence[2].includes('`'))) {
        fenceChar = openFence[1][0]; fenceLen = openFence[1].length
        i = nextLine; continue
      }
      // Link reference definition at start of line: `[label]: <dest>` or `[label]: dest`
      const refHead = /^ {0,3}\[([^\]]+)\]:[ \t]*/.exec(line)
      if (refHead) {
        let j = i + refHead[0].length
        if (j === i + line.length && nextLine < len) {
          j = nextLine
          while (j < len && (source[j] === ' ' || source[j] === '\t')) j++
        }
        const destStart = j
        let destEnd = j, raw = ''
        if (source[j] === '<') {
          j++
          while (j < len && source[j] !== '>' && source[j] !== '\n' && source[j] !== '\r' && source[j] !== '<') {
            if (source[j] === '\\' && j + 1 < len) j += 2; else j++
          }
          if (j < len && source[j] === '>') { destEnd = j + 1; raw = source.slice(destStart + 1, j) }
        } else {
          while (j < len && !/\s/.test(source[j])) j++
          destEnd = j; raw = source.slice(destStart, destEnd)
        }
        if (raw) refDefs.push({ label: normalizeRefLabel(refHead[1]), start: destStart, end: destEnd, raw, kind: 'md' })
      }
      lineStart = false
    }
    const ch = source[i]
    if (ch === '\n') { lineStart = true; i++; continue }
    if (ch === '\\' && i + 1 < len && /[\\`!*_{}[\]()#+\-.!<>]/.test(source[i + 1])) { i += 2; continue }
    if (ch === '`') {
      let ticks = 0; while (i + ticks < len && source[i + ticks] === '`') ticks++
      let k = i + ticks, found = -1
      while (k < len) {
        if (source[k] === '\n' && (source[k + 1] === '\n' || source[k + 1] === '\r' && source[k + 2] === '\n')) break
        if (source[k] === '`') {
          let run = 0; while (k + run < len && source[k + run] === '`') run++
          if (run === ticks) { found = k + run; break }
          k += run; continue
        }
        k++
      }
      if (found >= 0) {
        const span = source.slice(i, found)
        if (span.endsWith('\n')) lineStart = true
        i = found
      } else i += ticks
      continue
    }
    if (ch === '!' && source[i + 1] === '[') {
      const closeBracket = parseBalancedBracket(i + 1)
      if (closeBracket > 0) {
        if (source[closeBracket + 1] === '(') {
          const parsed = parseMdDest(closeBracket + 1)
          if (parsed) {
            targets.push({ start: parsed.destStart, end: parsed.destEnd, raw: parsed.raw, kind: 'md' })
            i = parsed.closeParen + 1; continue
          }
        } else if (source[closeBracket + 1] === '[') {
          const closeRef = parseBalancedBracket(closeBracket + 1)
          if (closeRef > 0) {
            const label = source.slice(closeBracket + 2, closeRef) || source.slice(i + 2, closeBracket)
            if (label.trim()) imageRefs.add(normalizeRefLabel(label))
            i = closeRef + 1; continue
          }
        } else {
          const label = source.slice(i + 2, closeBracket)
          if (label.trim()) imageRefs.add(normalizeRefLabel(label))
        }
      }
    }
    if (ch === '<' && /^<img(?=[\s/>])/i.test(source.slice(i, i + 5))) {
      let j = i + 4
      while (j < len && source[j] !== '>') {
        while (j < len && /\s/.test(source[j])) j++
        if (j >= len || source[j] === '>' || source[j] === '/') { if (source[j] === '/') j++; continue }
        const nameStart = j
        while (j < len && /[a-zA-Z0-9_.:-]/.test(source[j])) j++
        const attrName = source.slice(nameStart, j).toLowerCase()
        if (!attrName) { j++; continue }
        while (j < len && /\s/.test(source[j])) j++
        if (source[j] !== '=') continue
        j++
        while (j < len && /\s/.test(source[j])) j++
        if (j >= len) break
        let valStart = j, valEnd = j, quote: '"' | "'" | '' = ''
        if (source[j] === '"' || source[j] === "'") {
          quote = source[j] as '"' | "'"; j++; valStart = j
          while (j < len && source[j] !== quote) j++
          valEnd = j; if (j < len) j++
        } else {
          valStart = j
          while (j < len && !/[\s"'=<>`]/.test(source[j])) j++
          valEnd = j
        }
        if (attrName === 'src' && valEnd > valStart) {
          targets.push({ start: valStart, end: valEnd, raw: decodeHtmlAttr(source.slice(valStart, valEnd)),
            kind: 'html', quote })
        }
      }
      if (j < len && source[j] === '>') { i = j + 1; continue }
    }
    i++
  }
  for (const def of refDefs) if (imageRefs.has(def.label)) targets.push(def)
  targets.sort((a, b) => a.start - b.start)
  return targets
}
// Resolves a Markdown/HTML image destination to a local `.webp` path candidate, or `null` for any remote URL
// (`http:`, `https:`, `data:`, `//`), UNC path, or non-WebP file. NEVER performs network access.
async function resolveLocalWebp(raw: string, baseDir: string, isMarkdown: boolean): Promise<string | null> {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.startsWith('#') || /^[/\\]{2}/.test(trimmed)) return null
  if (/^file:/i.test(trimmed)) {
    try {
      const path = fileURLToPath(trimmed.split(/[?#]/)[0])
      if (!local(path) || !path.toLowerCase().endsWith('.webp')) return null
      const norm = normalize(path)
      return await lstat(norm).then(s => s.isFile() ? norm : null, () => null)
    } catch { return null }
  }
  // Reject any URL scheme (`http:`, `https:`, `data:`, `mailto:`, etc.) except Windows drive letters (`C:\...`).
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^[a-zA-Z]:[\\/]/.test(trimmed)) return null
  let pathPart = trimmed.split(/[?#]/)[0]
  if (isMarkdown) pathPart = pathPart.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~ ])/g, '$1')
  const candidates: string[] = []
  try {
    const decoded = decodeURIComponent(pathPart)
    candidates.push(decoded)
    if (decoded !== pathPart) candidates.push(pathPart)
  } catch { candidates.push(pathPart) }
  for (const candidate of candidates) {
    if (!candidate.toLowerCase().endsWith('.webp')) continue
    const abs = isAbsolute(candidate) || /^[a-zA-Z]:[\\/]/.test(candidate) ? normalize(candidate) :
      baseDir ? resolve(baseDir, candidate) : ''
    if (!abs || !local(abs)) continue
    if (await lstat(abs).then(s => s.isFile(), () => false)) return abs
  }
  return null
}
// Rewrites local `.webp` references in a temporary Markdown snapshot to freshly transcoded temporary PNG files.
// Remote URLs are never fetched or modified. All created PNG paths are pushed into `created` before transcoding so the
// caller's `finally` block always cleans them up.
export async function stageWebpImages(source: string, baseDir: string, tempDir: string,
  transcode: WebpTranscoder = transcodeWebpWithCanvas, created: string[] = []): Promise<string> {
  const targets = scanImageTargets(source)
  if (!targets.length) return source
  const resolved: { target: ImageTarget; abs: string; key: string }[] = []
  for (const target of targets) {
    const abs = await resolveLocalWebp(target.raw, baseDir, target.kind === 'md')
    if (!abs) continue
    const key = process.platform === 'windows' ? abs.toLowerCase() : abs
    resolved.push({ target, abs, key })
  }
  if (!resolved.length) return source
  const mapped = new Map<string, string>()
  let count = 0
  for (const { abs, key } of resolved) {
    if (mapped.has(key)) continue
    if (count >= WEBP_TRANSCODE_LIMIT) { log('webp transcode limit reached', WEBP_TRANSCODE_LIMIT); break }
    count++
    const pngPath = join(tempDir, `td-img-${uniqueId()}.png`)
    created.push(pngPath)
    const ok = await transcode(abs, pngPath).catch(e => { log('webp transcode failed', named(abs), e); return false })
    if (ok && await lstat(pngPath).then(s => s.isFile() && s.size > 0, () => false)) mapped.set(key, pngPath)
  }
  if (!mapped.size) return source
  let out = '', cursor = 0
  for (const { target, key } of resolved) {
    const pngPath = mapped.get(key)
    if (!pngPath || target.start < cursor) continue
    out += source.slice(cursor, target.start)
    const fwd = pngPath.replace(/\\/g, '/')
    if (target.kind === 'md') {
      out += /[\s()<>]/.test(fwd) ? `<${fwd.replace(/</g, '%3C').replace(/>/g, '%3E')}>` : fwd
    } else {
      const safe = escapeHtmlAttr(fwd)
      out += target.quote ? safe : /[\s"'=<>`]/.test(fwd) ? `"${safe}"` : safe
    }
    cursor = target.end
  }
  return out + source.slice(cursor)
}
let utf8Decoder: TextDecoder | undefined
const decodeUtf8 = (bytes: Uint8Array) => (utf8Decoder ??= new TextDecoder('utf-8', { fatal: false })).decode(bytes)
// Parses ZIP Central Directory entries from raw archive bytes; returns `null` if signatures or layout are invalid.
export function listZipEntries(bytes: Uint8Array): string[] | null {
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) return null
  const minPos = Math.max(0, bytes.length - 22 - 65535)
  let eocd = -1
  for (let p = bytes.length - 22; p >= minPos; p--) {
    if (bytes[p] === 0x50 && bytes[p + 1] === 0x4b && bytes[p + 2] === 0x05 && bytes[p + 3] === 0x06) {
      const commentLen = u16le(bytes, p + 20)
      if (p + 22 + commentLen === bytes.length) { eocd = p; break }
    }
  }
  if (eocd < 0) return null
  const cdSize = u32le(bytes, eocd + 12), cdOffset = u32le(bytes, eocd + 16), cdEnd = cdOffset + cdSize
  if (cdEnd > eocd) return null
  const names: string[] = []
  let pos = cdOffset
  while (pos < cdEnd) {
    if (pos + 46 > cdEnd || bytes[pos] !== 0x50 || bytes[pos + 1] !== 0x4b ||
        bytes[pos + 2] !== 0x01 || bytes[pos + 3] !== 0x02) return null
    const nameLen = u16le(bytes, pos + 28), extraLen = u16le(bytes, pos + 30), commentLen = u16le(bytes, pos + 32)
    const next = pos + 46 + nameLen + extraLen + commentLen
    if (next > cdEnd) return null
    names.push(decodeUtf8(bytes.subarray(pos + 46, pos + 46 + nameLen)))
    pos = next
  }
  return names
}
// Verifies staged output is non-empty and matches the expected container structure for PDF, DOCX, and EPUB.
export function validateOutputBytes(bytes: Uint8Array, ext: string): OutputValidation {
  if (bytes.length === 0) return { ok: false, reason: 'empty' }
  const kind = cleanExtension(ext)
  if (kind === 'pdf') {
    if (!tagAt(bytes, 0, '%PDF-')) return { ok: false, reason: 'pdf' }
    const tail = decodeUtf8(bytes.subarray(Math.max(0, bytes.length - 4096)))
    return tail.includes('%%EOF') ? { ok: true } : { ok: false, reason: 'pdf' }
  }
  if (kind === 'docx') {
    const entries = listZipEntries(bytes)
    return entries && entries.includes('word/document.xml') ? { ok: true } : { ok: false, reason: 'docx' }
  }
  if (kind === 'epub') {
    const entries = listZipEntries(bytes)
    return entries && entries.includes('META-INF/container.xml') ? { ok: true } : { ok: false, reason: 'epub' }
  }
  return { ok: true }
}
// Extracts deduplicated non-fatal warning headlines from Pandoc / Weavon stderr (dropping source-snippet gutter lines).
export function parseConverterWarnings(stderr: string): string[] {
  if (!stderr.trim()) return []
  const out: string[] = [], seen = new Set<string>()
  for (const raw of stderr.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || /^(?:-->|\||=|\d+\s*\|)/.test(line)) continue
    let msg = ''
    const pandoc = /^\[WARNING\]\s*(.+)$/i.exec(line)
    const weavon = /^warning(?:\[([^\]]+)\])?:\s*(.+)$/i.exec(line)
    if (pandoc) msg = pandoc[1].trim()
    else if (weavon) msg = (weavon[1] ? `${weavon[1]}: ` : '') + weavon[2].trim()
    else if (/\b(?:could not fetch resource|missing font|font\b.*\bnot found|image fallback|degraded)\b/i.test(line))
      msg = line
    if (!msg) continue
    if (msg.length > 140) msg = msg.slice(0, 139) + '…'
    if (!seen.has(msg)) { seen.add(msg); out.push(msg) }
  }
  return out
}
// Exports a snapshot of the active document through a configured external CLI tool without modifying the editor,
// selection, undo stack or open file. Output is staged beside the target and swapped atomically on success.
export async function exportExternal(tab: Tab, exporter: ExternalExporter, asking: ExternalAsking,
  runner: CommandRun = defaultRunner) {
  if (tab.closed || tab.composing) return
  const alive = () => !tab.closed, say = asking.t ?? ((_zh: string, en: string) => en)
  const label = EXTERNAL_TOOLS[exporter.tool]?.label ?? exporter.tool
  const bad = validateExporter(exporter)
  if (bad) throw Error(say('外部导出配置无效，请在偏好设置中检查', 'Invalid external export configuration. Check Preferences.'))
  const ext = cleanExtension(exporter.extension)
  const source = tab.snapshot(), base = tab.path(), title = tab.title().replace(/\.[^.]+$/, '')
  const found = await probeTool(exporter.tool, runner, process.platform, false)
  if (!found.ok) {
    if (found.reason === 'denied') throw Error(say(`未授权运行 ${label}`, `Not permitted to run ${label}`))
    throw Error(say(`未找到 ${label}，请先安装并确认其在系统 PATH 中`,
      `${label} was not found. Install it and make sure it is in your PATH.`))
  }
  const choose = asking.pickSave ?? pickSave
  const path = await choose(`${title}.${ext}`, asking.near, [ext])
  if (!path || !alive()) return
  if (!path.toLowerCase().endsWith('.' + ext)) throw Error(say('请保留导出文件的扩展名', 'Keep the export extension'))
  const expected = await exportStamp(path)
  if (expected && !await asking.overwrite(path) || !alive()) return
  const tempDir = join(asking.tempBase ?? process.dataDir ?? process.cacheDir ?? parentPath(path), 'temp-export')
  await mkdir(tempDir, { recursive: true, mode: 0o700 })
  const inputFile = join(tempDir, `${uniqueId()}.md`)
  const stageFile = join(dirname(path), `.typedown-${uniqueId()}.${ext}`)
  const docDir = base ? parentPath(base) : asking.folder || ''
  const cwd = docDir && await lstat(docDir).then(info => info.isDirectory(), () => false) ? docDir : tempDir
  const stagedTemps: string[] = []
  try {
    asking.busy?.(say(`正在用 ${label} 导出 ${exporter.name}…`, `Exporting ${exporter.name} with ${label}…`))
    const prepared = await stageWebpImages(source, docDir || cwd, tempDir,
      asking.transcodeWebp ?? transcodeWebpWithCanvas, stagedTemps)
    if (!alive()) return
    await writeFile(inputFile, prepared)
    if (!alive()) return
    const expanded = expandArgs(exporter.args, { input: inputFile, output: stageFile, title, dir: cwd })
    const argv = ensureResourcePath(expanded, cwd)
    const res = await runner(found.command, argv, { cwd, timeoutMs: asking.timeoutMs ?? 60_000 })
    if (res.code !== 0) {
      log('external export failed', exporter.tool, res.code, res.signal, res.stderr || res.stdout)
      const detail = firstLine(res.stderr || res.stdout, 180)
      throw Error(say(`${label} 导出失败${detail ? `：${detail}` : ''}`,
        `${label} export failed${detail ? `: ${detail}` : ''}`))
    }
    const produced = await lstat(stageFile).catch(() => null)
    if (!produced || !produced.isFile()) throw Error(say('外部工具未生成输出文件，请检查参数模板',
      'The external tool did not create the output file. Check the arguments.'))
    if (produced.size === 0) throw Error(say('外部工具生成了空文件，请检查文档内容或参数模板',
      'The external tool created an empty output file. Check your document or arguments.'))
    if ((ext === 'pdf' || ext === 'docx' || ext === 'epub') && produced.size <= VALIDATE_READ_LIMIT) {
      const check = validateOutputBytes(await readFile(stageFile), ext)
      if (!check.ok) {
        log('external export invalid output', exporter.tool, ext, check.reason)
        if (check.reason === 'pdf') throw Error(say('导出的 PDF 文件结构无效或不完整',
          'The exported PDF file is invalid or incomplete.'))
        if (check.reason === 'docx') throw Error(say('导出的 DOCX 文件结构无效（缺少文档正文）',
          'The exported DOCX file is invalid or missing word/document.xml.'))
        if (check.reason === 'epub') throw Error(say('导出的 EPUB 文件结构无效（缺少容器清单）',
          'The exported EPUB file is invalid or missing META-INF/container.xml.'))
        throw Error(say('外部工具生成了空文件，请检查文档内容或参数模板',
          'The external tool created an empty output file. Check your document or arguments.'))
      }
    }
    if (!alive()) return
    const now = await exportStamp(path)
    if (now ? !expected || !sameMeta(now, expected) : expected)
      throw Object.assign(Error('The file changed on disk.'), { code: 'ERR_CONFLICT' })
    await rename(stageFile, path)
    const warnings = parseConverterWarnings(res.stderr)
    if (warnings.length) {
      log('external export warnings', exporter.tool, warnings)
      const text = warnings.length === 1
        ? say(`已导出 ${basename(path)}（1 条警告：${warnings[0]}）`,
          `Exported ${basename(path)} (1 warning: ${warnings[0]})`)
        : say(`已导出 ${basename(path)}（${warnings.length} 条警告：${warnings[0]} 等）`,
          `Exported ${basename(path)} (${warnings.length} warnings: ${warnings[0]}, …)`)
      return { text, warn: true }
    }
    return { text: say('已导出 ', 'Exported ') + basename(path), warn: false }
  } catch (e) {
    if ((e as { code?: string } | null)?.code === 'ENOENT') clearProbeCache(exporter.tool)
    throw e
  } finally {
    await Promise.all([
      unlink(inputFile).catch(() => {}),
      unlink(stageFile).catch(() => {}),
      ...stagedTemps.map(file => unlink(file).catch(() => {})),
    ])
  }
}
