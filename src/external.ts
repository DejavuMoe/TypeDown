import { lstat, mkdir, rename, unlink, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import process from 'process'
import { basename, exportStamp, parentPath, pickSave, sameMeta, uniqueId } from './disk'
import { log } from './log'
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
export type ExternalAsking = {
  overwrite: (path: string) => Promise<boolean>
  near?: string
  folder?: string
  busy?: (text: string) => void
  tempBase?: string | null
  timeoutMs?: number
  pickSave?: typeof pickSave
  t?: (zh: string, en: string) => string
}
export const EXTERNAL_EXECUTE = ['pandoc', 'weavon', '/opt/homebrew/bin/pandoc', '/usr/local/bin/pandoc',
  '/opt/homebrew/bin/weavon', '/usr/local/bin/weavon'] as const
export const EXTERNAL_TOOLS: Record<ExternalTool, { label: string; defaultExtension: string; defaultArgs: string }> = {
  pandoc: { label: 'Pandoc', defaultExtension: 'docx', defaultArgs: '{input} -o {output}' },
  weavon: { label: 'Weavon', defaultExtension: 'pdf', defaultArgs: '-f markdown+mark {input} -t pdf -o {output}' },
}
export const EXTERNAL_PRESETS: ExternalPreset[] = [
  { id: 'pandoc-docx', nameZh: 'Word (DOCX)', nameEn: 'Word (DOCX)', tool: 'pandoc', extension: 'docx',
    args: '{input} -o {output}' },
  { id: 'pandoc-epub', nameZh: 'EPUB', nameEn: 'EPUB', tool: 'pandoc', extension: 'epub',
    args: '{input} -o {output}' },
  { id: 'weavon-pdf', nameZh: 'Weavon PDF', nameEn: 'Weavon PDF', tool: 'weavon', extension: 'pdf',
    args: '-f markdown+mark {input} -t pdf -o {output}' },
  { id: 'weavon-docx', nameZh: 'Weavon Word (DOCX)', nameEn: 'Weavon Word (DOCX)', tool: 'weavon', extension: 'docx',
    args: '-f markdown+mark {input} -t docx -o {output}' },
]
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
export async function probeTool(tool: ExternalTool, runner: CommandRun = defaultRunner,
  os = process.platform, fresh = false): Promise<ToolProbe> {
  if (!fresh && runner === defaultRunner && probeCache.get(tool)?.ok) return probeCache.get(tool)!
  let denied = false, lastError = ''
  for (const command of candidatesFor(tool, os)) {
    try {
      const res = await runner(command, ['--version'], { timeoutMs: 3000 })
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
  try {
    await writeFile(inputFile, source)
    if (!alive()) return
    asking.busy?.(say(`正在用 ${label} 导出 ${exporter.name}…`, `Exporting ${exporter.name} with ${label}…`))
    const argv = expandArgs(exporter.args, { input: inputFile, output: stageFile, title, dir: cwd })
    const res = await runner(found.command, argv, { cwd, timeoutMs: asking.timeoutMs ?? 60_000 })
    if (res.code !== 0) {
      log('external export failed', exporter.tool, res.code, res.signal, res.stderr || res.stdout)
      const detail = firstLine(res.stderr || res.stdout, 180)
      throw Error(say(`${label} 导出失败${detail ? `：${detail}` : ''}`,
        `${label} export failed${detail ? `: ${detail}` : ''}`))
    }
    const produced = await lstat(stageFile).then(info => info.isFile(), () => false)
    if (!produced) throw Error(say('外部工具未生成输出文件，请检查参数模板',
      'The external tool did not create the output file. Check the arguments.'))
    if (!alive()) return
    const now = await exportStamp(path)
    if (now ? !expected || !sameMeta(now, expected) : expected)
      throw Object.assign(Error('The file changed on disk.'), { code: 'ERR_CONFLICT' })
    await rename(stageFile, path)
    return { text: say('已导出 ', 'Exported ') + basename(path), warn: false }
  } catch (e) {
    if ((e as { code?: string } | null)?.code === 'ENOENT') clearProbeCache(exporter.tool)
    throw e
  } finally {
    await Promise.all([unlink(inputFile).catch(() => {}), unlink(stageFile).catch(() => {})])
  }
}
