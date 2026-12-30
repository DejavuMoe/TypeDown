import process from 'process'
import { Storage, colorScheme, computed, effect, keymap, locale, localeSettings, platform, setColorScheme, setTheme,
  signal, windowSize } from 'nsh'
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, chain, command, deleteColumn, deleteRange,
  deleteRow, deleteTable, insertContentAt, insertTable, scrollIntoView, setMeta, setNodeSelection, setTextSelection,
  unsetAllMarks, unsetMark,
  type CommandItem, type RichCommand } from 'nsh/base'; import { Menu, type MenuItem } from 'nsh/desktop'
import { openNext } from './diagram'; import { nameOf, parentPath, type ImageStore } from './disk'
import { cleanExporters, exporterLabel, type ExternalExporter } from './external'
import { IMAGE_UPLOAD_DEFAULTS, hasLegacyUploadMigration, redactUploadSecrets, sanitizeUploadPrefs } from './upload'
import { flushPendingSecrets } from './secrets'
import type { IconName } from './icons'
import { alertNode, blockPlace, isAlertKind, resolve } from './markdown'; import { textWidth } from './picture'
import { isSocialPalette, isTemplate, looking, paperOf, schemeOf, themeOf, type Appearance, type EditorialGround,
  type ExportFontMode, type Look, type SocialLayout, type SocialPaletteId, type TemplateId } from './themes'
import type { EditRole, Workspace } from './workspace'
import { MONO, cleanFont, fontFor, normalizeFontChoice, presetOf } from './fonts'
import { normalizeLanguagePreference, resolveLocale, translateFor, type LanguagePreference,
  type Locale } from './i18n'
import { log, setLogging } from './log'
type Run<T = unknown> = (w: Workspace) => T
type Row = [group: string, id: string, zh: string, en: string, keys: string, run: Run, on?: Run<boolean>]
// A row of a menu TypeDown draws itself. A gap between two groups of rows is null. The rows of a `segment` sit
// side by side as icons, the one `checked` the one in effect.
export type Item = { id: string; label: string; keys?: string; checked?: boolean; disabled?: boolean
  icon?: IconName; segment?: boolean; run: () => void } | null
export type Target = { path: string; directory: boolean; root?: boolean }
export const mac = platform.os === 'macos', windows = platform.os === 'windows'
// Whether a press on a link follows it: with ⌘ held on a Mac and Ctrl elsewhere, and neither Shift nor Alt.
export const follows = (held: { platform: boolean; control: boolean; shift: boolean; alt: boolean }, apple = mac) =>
  (apple ? held.platform : held.control) && !held.shift && !held.alt
// Short labels in the app's own interface (keys, counts) in the code face's default list.
export const mono = MONO
// The NSH release TypeDown is built with, as `scripts/nsh-release.json` pins it.
export const NSH_VERSION = '0.12.0'
// The files sidebar at the left and the outline rail at the right open and close on their own. Remote pictures
// are on until Preferences → Images turns them off; build and hidden folders stay out of the tree until asked for.
// The last session always comes back, and the Export sheet always asks.
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))
export type ExportDpi = 144 | 216 | 300
export type ExportPageSize = 'a4' | 'letter'
export type ExportLongScale = 2 | 3
const defaults = { appearance: 'system' as Appearance, fontSize: 17, sideWidth: 244, railWidth: 232,
  // The text is as wide as the window makes it, or as `width` says.
  followWindow: true, width: 668,
  language: 'system' as LanguagePreference, showFiles: true, showOutline: true, autoSave: false,
  // Whether the window is only read in, which lasts until it is turned off.
  reading: false,
  lineHeight: 1.72, remoteImages: true, showHidden: false, keymap: {} as Record<string, string>,
  // The light paper System pairs with Charcoal Ink, and the template exports start from: the last one chosen.
  systemLight: 'light' as 'light' | 'kami', exportTemplate: 'editorial' as TemplateId,
  // Built-in PDF / PNG / HTML export parameters.
  exportDpi: 216 as ExportDpi, exportPageSize: 'a4' as ExportPageSize, exportLongScale: 2 as ExportLongScale,
  exportHeaderFooter: true, exportFontMode: 'template' as ExportFontMode,
  exportEditorialGround: 'parchment' as EditorialGround, exportSocialPalette: 'parchment' as SocialPaletteId,
  exportSocialLayout: 'long' as SocialLayout,
  // The faces of the interface, the body and the code, empty for the defaults (headings follow the body); and
  // whether the files sidebar lists non-Markdown files and folders without any Markdown. The last list typed in for
  // each face is kept beside the choice, so a look at a preset does not cost it.
  uiFont: '', bodyFont: '', monoFont: '', ownUi: '', ownBody: '', ownMono: '', showAllFiles: false,
  // Where the pictures of a note in the open folder go: `assets/` beside it, a folder of its name, or where they lie.
  imageStore: 'assets' as ImageStore,
  // What Return writes in a paragraph: a new one, as Markdown has it, or a line break, and a paragraph the next time.
  returnKey: 'paragraph' as 'paragraph' | 'line',
  // Whether a newer version is looked for on its own, which is off until asked for, and how often; when that was
  // last done; which of the two places is asked first; and the version a person chose to pass over.
  checkUpdates: false, updateEvery: 'week' as 'start' | 'day' | 'week' | 'month', updateChecked: 0,
  updateSource: 'mirror' as 'mirror' | 'github', skippedUpdate: '',
  // Whether what the app does is written to a file of its own, for finding a fault afterwards.
  log: false,
  // External Markdown converters configured in Preferences → Export (allowlisted CLI tools only).
  exporters: [] as ExternalExporter[], lastExporter: '',
  // Optional image uploaders (local CLI or Custom HTTP API) configured in Preferences → Images (disabled by default).
  ...IMAGE_UPLOAD_DEFAULTS }
export type Preferences = typeof defaults
export const PREFERENCES_SCHEMA = 1, PREFERENCES_IMPORT_LIMIT = 256 << 10
const MACHINE_LOCAL = new Set<keyof Preferences>(['updateChecked', 'skippedUpdate', 'log'])
export const prefs = signal(defaults)
// How wide the text is where the page has room for it: half the window, no less than TEXT.standard and no more than
// TEXT.wide, or the width chosen in Preferences. It is the window that counts and not the page, so the files and the
// outline come and go without a line wrapping anew.
export const TEXT = { narrow: 560, standard: 668, wide: 960 }
export const measured = computed(() => prefs().followWindow ?
  clamp(Math.round(windowSize().width / 2), TEXT.standard, TEXT.wide) : prefs().width)
// The room a picture has: the width of the text. A sidebar that opens or closes in a wide window moves the pane but
// not this number, so a computed that is equal as it was notifies no picture. It is made here, where `prefs` exists,
// and picture.tsx hands it on.
export const pictureRoom = computed(() => Math.min(measured(), textWidth()))
export const activeLocale = computed<Locale>(() =>
  resolveLocale(prefs().language, localeSettings().languages, locale()))
export const t = (zh: string, en: string) => translateFor(activeLocale(), zh, en)
// The paper the editor wears now. It decides what diagrams, formulas and code are drawn in, and what the editor's
// own serif headings and callouts look like.
export const look = computed<Look>(() => looking(prefs().appearance, prefs().systemLight, colorScheme()))
// The faces the interface and the document are set in, as Preferences and the active locale choose them.
export const uiFont = computed(() => fontFor('ui', prefs(), platform.os, activeLocale()))
export const bodyFont = computed(() => fontFor('body', prefs(), platform.os, activeLocale()))
export const headingFont = bodyFont
export const monoFont = computed(() => fontFor('mono', prefs(), platform.os, activeLocale()))
let dressed = ''
// Kami Editorial lives in the light section of the theme, put on while the app runs; the interface and code faces
// drive the theme's `font-sans` and `font-mono` (the document body reads `bodyFont` directly). The theme is put on
// again only when the paper, a face or the resolved locale changes.
function dress(p: Preferences, loc: Locale = resolveLocale(p.language, localeSettings().languages, locale())) {
  const next = paperOf(p.appearance, p.systemLight)
  const fonts = { sans: fontFor('ui', p, platform.os, loc), mono: fontFor('mono', p, platform.os, loc) }
  const key = [next, fonts.sans, fonts.mono].join('|')
  if (key === dressed) return; dressed = key; setTheme(themeOf(next, fonts))
}
let timer: ReturnType<typeof setTimeout> | undefined
let prefWrites: Promise<void> = Promise.resolve()
export function persistPreferences() {
  clearTimeout(timer)
  const data = JSON.stringify(prefs())
  const write = prefWrites.then(() => Storage.setItem('preferences', data))
  prefWrites = write.catch(() => {})
  return write
}; function sanitize(p: Preferences, normalizeLists = true) {
  if (!['system', 'light', 'dark', 'kami'].includes(p.appearance)) p.appearance = 'system'
  p.language = normalizeLanguagePreference(p.language)
  if (!['light', 'kami'].includes(p.systemLight)) p.systemLight = 'light'
  if (!isTemplate(p.exportTemplate)) p.exportTemplate = 'editorial'
  if (![144, 216, 300].includes(p.exportDpi)) p.exportDpi = 216
  if (!['a4', 'letter'].includes(p.exportPageSize)) p.exportPageSize = 'a4'
  if (![2, 3].includes(p.exportLongScale)) p.exportLongScale = 2
  if (typeof p.exportHeaderFooter !== 'boolean') p.exportHeaderFooter = true
  if (!['template', 'editor'].includes(p.exportFontMode)) p.exportFontMode = 'template'
  if (!['parchment', 'white'].includes(p.exportEditorialGround)) p.exportEditorialGround = 'parchment'
  if (!isSocialPalette(p.exportSocialPalette)) p.exportSocialPalette = 'parchment'
  if (!['long', 'cards'].includes(p.exportSocialLayout)) p.exportSocialLayout = 'long'
  p.lastExporter = typeof p.lastExporter === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(p.lastExporter.trim())
    ? p.lastExporter.trim() : ''
  if (!['assets', 'sibling', 'original', 'temp'].includes(p.imageStore)) p.imageStore = 'assets'
  if (!['paragraph', 'line'].includes(p.returnKey)) p.returnKey = 'paragraph'
  delete (p as Record<string, unknown>).whenClosed
  if (!['start', 'day', 'week', 'month'].includes(p.updateEvery)) p.updateEvery = 'week'
  if (!['mirror', 'github'].includes(p.updateSource)) p.updateSource = 'mirror'
  sanitizeUploadPrefs(p, { migrateSecrets: !normalizeLists })
  if (normalizeLists) {
    p.keymap = ownKeys(p.keymap)
    p.exporters = cleanExporters(p.exporters)
  }
  Object.assign(p, { fontSize: clamp(p.fontSize, 13, 28), width: clamp(p.width, 520, 1040),
    sideWidth: clamp(p.sideWidth, 224, 520), railWidth: clamp(p.railWidth, 200, 480),
    lineHeight: clamp(Math.round(p.lineHeight * 100) / 100, 1.4, 2.2) })
  for (const [kind, key, own] of [['ui', 'uiFont', 'ownUi'], ['body', 'bodyFont', 'ownBody'],
    ['mono', 'monoFont', 'ownMono']] as const) {
    p[key] = normalizeFontChoice(kind, p[key])
    p[own] = presetOf(kind, p[key]) === 'custom' ? p[key] : cleanFont(p[own])
  }
  return p
}
export type PreferencesPatch = Partial<Omit<Preferences, 'language'>> & { language?: LanguagePreference | 'zh' }
export function configure(patch: PreferencesPatch, persist = true) { const p = { ...prefs(), ...patch } as Preferences
  // The keys a person chose are checked once, as they come in, so the keymap stays the same object otherwise.
  if ('keymap' in patch) p.keymap = ownKeys(p.keymap)
  if ('exporters' in patch) p.exporters = cleanExporters(p.exporters)
  sanitize(p, false)
  dress(p); prefs.set(p); setColorScheme(schemeOf(p.appearance)); setLogging(p.log)
  clearTimeout(timer); if (persist) timer = setTimeout(() => {
    void persistPreferences().catch(e => console.error('persistPreferences', e))
  }, 150)
}; let loadSeq = 0
export function loadPreferences(raw: string | null) {
  const seq = ++loadSeq
  const p: Record<string, unknown> = { ...defaults }; let saved: Record<string, unknown> = {}
  try { saved = JSON.parse(raw || '{}') ?? {} } catch { /* Damaged settings fall back to the defaults. */ }
  // Before 0.1.8 one sidebar held both the files and the outline.
  if (typeof saved.showSide === 'boolean' && saved.showFiles == null) saved.showFiles = saved.showSide
  // Before 0.1.27 the text had one width whatever the window's, and 668 was the one nobody had chosen.
  if (typeof saved.followWindow !== 'boolean' && typeof saved.width === 'number')
    saved.followWindow = saved.width === defaults.width
  const migratedUpload = raw != null && hasLegacyUploadMigration(saved)
  for (const key in p) if (typeof saved[key] === typeof p[key]) p[key] = saved[key]
  configure(p as typeof defaults, false)
  if (migratedUpload) {
    void flushPendingSecrets()
      .then(() => { if (seq === loadSeq) return persistPreferences() })
      .catch(e => console.error('persistPreferences', e))
  }
}
// Portable preferences serialized as a versioned JSON snapshot (excluding machine-local runtime state and upload secrets).
export function exportPreferencesJson(current: Preferences = prefs()) {
  const portable: Record<string, unknown> = {}
  for (const key of Object.keys(defaults) as (keyof Preferences)[]) {
    if (!MACHINE_LOCAL.has(key)) {
      portable[key] = key === 'customUpload' ? redactUploadSecrets(current.customUpload) : current[key]
    }
  }
  return JSON.stringify({ app: 'TypeDown', schema: PREFERENCES_SCHEMA, preferences: portable }, null, 2) + '\n'
}
// Parses and validates a preferences JSON file without applying it yet; unknown keys are ignored, omitted portable
// keys fall back to defaults, and machine-local state is never overwritten.
export function parsePreferencesJson(raw: string): Partial<Preferences> {
  if (new TextEncoder().encode(raw).length > PREFERENCES_IMPORT_LIMIT)
    throw Error(t('配置文件过大，无法导入', 'The preferences file is too large to import'))
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch {
    throw Error(t('配置文件不是有效的 JSON', 'The preferences file is not valid JSON'))
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw Error(t('配置文件格式不正确', 'Invalid preferences file format'))
  const root = parsed as Record<string, unknown>
  if (root.app !== 'TypeDown')
    throw Error(t('这不是 TypeDown 的配置文件', 'This is not a TypeDown preferences file'))
  if (!Number.isInteger(root.schema) || (root.schema as number) < 1 || (root.schema as number) > PREFERENCES_SCHEMA)
    throw Error(t('此配置文件版本较新，当前版本无法导入', 'This preferences file uses a newer unsupported schema version'))
  const source = root.preferences
  if (!source || typeof source !== 'object' || Array.isArray(source))
    throw Error(t('配置文件缺少 preferences 内容', 'The preferences file is missing its preferences object'))
  const input = source as Record<string, unknown>, full: Record<string, unknown> = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof Preferences)[]) {
    if (MACHINE_LOCAL.has(key)) continue
    full[key] = typeof input[key] === typeof defaults[key] ? input[key] : defaults[key]
  }
  const clean = sanitize(full as Preferences, true)
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(defaults) as (keyof Preferences)[]) {
    if (!MACHINE_LOCAL.has(key)) out[key] = clean[key]
  }
  return out as Partial<Preferences>
} // System errors arrive in English with a number in them. What is shown says the same in the reader's words.
const said: [RegExp, string, string][] = [
  [/PNG, JPEG, GIF/, '仅支持 PNG、JPEG、GIF、WebP、BMP、SVG、TIFF、ICO、AVIF 或 HEIC/HEIF 图片',
    'Only PNG, JPEG, GIF, WebP, BMP, SVG, TIFF, ICO, AVIF and HEIC/HEIF pictures are supported'],
  [/assets is not a folder/, '文稿旁的 assets 不是文件夹，无法存放图片', 'The assets beside the document is no folder'],
  [/no place for temporary pictures/, '没有可存放临时图片的位置', 'There is no place to keep temporary pictures'],
  [/Too many pictures/, '同名图片过多，请改名后重试', 'Too many pictures share this name. Rename it and try again'],
  [/48 MiB/, '图片超过 48 MiB，无法处理', 'Picture exceeds 48 MiB'],
  [/ERR_NAME/, '名称不可用：不能为空或以点开头，也不能包含 \\ / : * ? " < > |',
    'That name cannot be used: no \\ / : * ? " < > | and no leading dot'],
  [/ERR_CONFLICT/, '磁盘上的文件已更改，未覆盖', 'The file changed on disk. Nothing was overwritten'],
  [/(?:\d+-byte\s+)?fs\.writeFile limit|write is \d+ bytes, over the \d+-byte|File exceeds 64 MiB/i,
    '导出文件超过 64 MiB 写入上限，请在导出设置中调低 PDF 清晰度（216 或 144 DPI）或长图倍率（2×）后重试',
    'The exported file exceeds the 64 MiB write limit. Lower PDF DPI (216 or 144 DPI) or Long Image scale (2×) in Export Settings and try again'],
  [/ERR_OUT_OF_RANGE/, '文件超过 8 MiB，无法处理', 'The file is larger than 8 MiB'],
  [/ERR_TOO_MUCH|more than \d+ entries/, '内容太多或嵌套太深，页面放不下',
    'There is more here, or nested deeper, than the page can hold'],
  [/ERR_BINARY|EILSEQ/, '这不是 UTF-8 纯文本文件', 'This is not a UTF-8 text file'],
  [/ERR_UNSAVED/, '请先保存文稿', 'Save the document first'],
  [/ESTALE/, '文稿在操作期间发生了变化，请重试', 'The document changed meanwhile. Try again'],
  [/ENOENT|ENOTDIR|cannot stat|no such file|cannot find the/i, '找不到该文件，可能已被移动或删除',
    'File not found; it may have been moved or deleted'],
  [/EACCES|EPERM|EROFS|ERR_ACCESS_DENIED|access is denied|permission denied/i, '没有权限访问这个位置',
    'No permission to use this location'],
  [/EBUSY|ETXTBSY|used by another process/i, '文件正被其他程序占用，请稍后再试',
    'The file is in use by another program. Try again shortly'],
  [/EEXIST|already exists/i, '同名文件或文件夹已存在', 'A file or folder with that name already exists'],
  [/EXDEV/, '不能移到另一个磁盘', 'It cannot be moved to another disk'],
  [/EISDIR|is a directory/i, '这是一个文件夹，不是文稿', 'That is a folder, not a document'],
  [/ENOTEMPTY|not empty/i, '文件夹不是空的', 'The folder is not empty'],
  [/ENOSPC|EDQUOT|ERR_NSH_QUOTA_EXCEEDED|no space left/i, '磁盘空间不足', 'The disk is full'],
  [/ENAMETOOLONG/, '名称或路径过长', 'The name or path is too long'],
  [/EINVAL/, '无法使用这个位置或文件', 'That location or file cannot be used'],
  [/EIO/, '读写失败，数据可能已损坏', 'Reading or writing failed. The data may be damaged'],
  [/ETIMEDOUT/, '外部工具执行超时，请稍后再试', 'The external tool timed out. Try again shortly'],
  [/ERR_CHILD_PROCESS_STDIO_MAXBUFFER/, '外部工具输出过多，无法读取', 'The external tool produced too much output'],
  [/ERR_FEATURE_UNAVAILABLE_ON_PLATFORM/, '当前系统不支持此操作', 'This is not available on this system'], ]
const numbered: Record<string, Record<number, string>> = { windows: { 2: 'ENOENT', 3: 'ENOENT', 5: 'EACCES',
  17: 'EXDEV', 19: 'EROFS', 32: 'EBUSY', 33: 'EBUSY', 39: 'ENOSPC', 80: 'EEXIST', 112: 'ENOSPC', 123: 'ERR_NAME',
  145: 'ENOTEMPTY', 183: 'EEXIST', 206: 'ENAMETOOLONG' }, unix: { 1: 'EPERM', 2: 'ENOENT', 13: 'EACCES',
  16: 'EBUSY', 17: 'EEXIST', 18: 'EXDEV', 20: 'ENOTDIR', 21: 'EISDIR', 28: 'ENOSPC', 30: 'EROFS', 36: 'ENAMETOOLONG',
  39: 'ENOTEMPTY', 63: 'ENAMETOOLONG', 66: 'ENOTEMPTY' } }
export function friendlyError(error: unknown): string {
  const e = error as { code?: unknown; message?: unknown; name?: unknown } | null
  const message = String(e?.message ?? error ?? ''), number = /os error (\d+)/i.exec(message)?.[1]
  const table = numbered[process.platform === 'windows' ? 'windows' : 'unix']
  const code = typeof e?.code === 'string' ? e.code : number ? table[+number] ?? 'os' : ''
  // What TypeDown says itself is written for the reader already: an error without a code of the system's.
  if (!code && (e?.name ?? 'Error') === 'Error' &&
      !/\(os error|^cannot |fs\.writeFile limit|write is \d+ bytes, over the \d+-byte/i.test(message))
    return message || t('操作未能完成', 'The operation could not be completed')
  const known = said.find(([test]) => test.test(code + ' ' + message)), label = /^E[A-Z]+$/.test(code) ? code : ''
  return known ? t(known[1], known[2]) : t('操作未能完成', 'The operation could not be completed') +
    (label ? t(`（${label}）`, ` (${label})`) : '')
}; const rich = (name: string, args?: Record<string, unknown>): Run => w => w.edit(command(name, args))
const native = (c: RichCommand): Run => w => w.edit(c)
// A command that makes a block of paragraphs. Where Return writes a line break, it takes the lines that are selected
// and leaves the ones around them: each becomes a heading or an item, and all of them one quote or one block of code.
const block = (name: string, each: boolean, args?: Record<string, unknown>): Run => w => {
  const view = w.active().view(); if (view.kind === 'rich' && !w.active().composing && !(name === 'toggleBlockquote' &&
      view.doc.editor.isActive('blockquote'))) { const { anchor, head } = view.doc.editor.selection
    if (anchor != null && head != null)
      view.doc.isolate({ from: Math.min(anchor, head), to: Math.max(anchor, head) }, each) }
  w.edit(command(name, args)) }
// A diagram or a formula goes in as a card of its own at the top level, open for its source. Each goes in as
// a step of the history of its own, however soon after the last change.
const alone = (c: RichCommand) => chain([setMeta('closeHistory$', true), c])
const card = (type: 'diagram' | 'mathBlock' | 'toc', value: string): Run => w => {
  const editor = w.active().editor(); if (!editor || w.active().composing) return
  openNext(editor, type, value); w.edit(alone(insertContentAt(blockPlace(editor, editor.selection.head ?? 0),
    { type, attrs: type === 'mathBlock' ? { tex: value } : { source: value } })))
}; const math: Run = w => {
  const editor = w.active().editor(), { type, anchor = 0, head = 0 } = editor?.selection ?? {}
  const from = Math.min(anchor, head), to = Math.max(anchor, head)
  const tex = from < to ? editor!.textBetween(from, to).replace(/\s*\n\s*/g, ' ').trim() : ''
  if (type !== 'text' || !editor || editor.isActive('code') || editor.isActive('codeBlock')) return
  openNext(editor, 'mathInline', tex)
  w.edit(alone(insertContentAt({ from, to }, { type: 'mathInline', attrs: { tex } })))
}; // Front matter goes in at the head of the page, open for its fields. Metadata the file came with opens instead.
const frontMatter: Run = w => { const editor = w.active().editor(); if (!editor || w.active().composing) return
  const has = editor.nodeAt(0)?.type === 'frontmatter', source = '---\ntitle: \n---'
  if (has) return w.edit(chain([setNodeSelection(0), scrollIntoView()]))
  openNext(editor, 'frontmatter', source)
  w.edit(alone(chain([insertContentAt(0, { type: 'frontmatter', attrs: { source, format: 'yaml' } }),
    scrollIntoView()])))
}; // Underline and strikethrough are mutually exclusive: GPUI draws one text-decoration line at a time, and toggling
// one on clears the other in the same history step while keeping untouched legacy Markdown readable.
const exclusiveMark = (mark: 'underline' | 'strike', other: 'underline' | 'strike', toggle: string): Run => w => {
  const editor = w.active().editor(); if (!editor) return
  w.edit(editor.isActive(mark) ? command(toggle) : chain([unsetMark(other), command(toggle)]))
}
const flip = (key: 'focus' | 'typewriter'): Run => w => w[key].update(on => !on)
export const commands: Row[] = [
  ['file', 'new', '新建', 'New', 'mod+n|mod+n mod+t', w => w.newTab()],
  ['file', 'openFile', '打开文稿…', 'Open File…', 'mod+o', w => w.openFile()],
  ['file', 'openFolder', '打开文件夹…', 'Open Folder…', '', w => w.openFolder()],
  ['file', 'open', '快速打开…', 'Quick Open…', 'mod+p', w => w.showPanel('open')],
  ['file', 'closeFolder', '退出文件夹', 'Close Folder', '', w => w.leaveFolder()],
  ['file', 'save', '保存', 'Save', 'mod+s', w => w.save()],
  ['file', 'saveAs', '另存为…', 'Save As…', 'mod+shift+s', w => w.save(w.active(), true)],
  ['file', 'versions', '本地版本…', 'Local Versions…', '', w => w.showPanel('versions')],
  ['file', 'compare', '与磁盘文件比较…', 'Compare with Disk…', '', w => w.compare()],
  ['file', 'reload', '从磁盘重新载入', 'Reload from Disk', '', w => w.reload()],
  ['file', 'exportPdf', '导出 PDF…', 'Export PDF…', '', w => w.exportFile('pdf')],
  ['file', 'exportPng', '导出长图 PNG…', 'Export Long Image (PNG)…', '', w => w.exportFile('png')],
  ['file', 'exportHtml', '导出可打印 HTML…', 'Export Printable HTML…', '', w => w.exportFile('html')],
  ['file', 'exportText', '导出纯文本…', 'Export Plain Text…', '', w => w.exportFile('txt')],
  ['file', 'exportOther', '导出其他格式…', 'Export Other…', '', w => w.showPanel('exportOther')],
  ['file', 'close', '关闭文稿', 'Close Document', 'mod+w', w => w.close()],
  ['file', 'reopen', '重新打开已关闭文稿', 'Reopen Closed Document', '', w => w.reopen()],
  ['file', 'settings', '偏好设置…', 'Preferences…', 'mod+,', w => w.showSettings()],
  ['edit', 'copyMarkdown', '复制为 Markdown', 'Copy as Markdown', '', w => w.copyMarkdown()],
  ['edit', 'copyAiContext', '复制为 AI 上下文', 'Copy for AI Context', '', w => w.copyAiContext()],
  ['edit', 'pastePlain', '粘贴为纯文本', 'Paste as Plain Text', 'mod+shift+v', w => w.pastePlain()],
  ['edit', 'find', '查找', 'Find', 'mod+f', w => w.finder.open()],
  ['edit', 'replace', '查找和替换', 'Find and Replace', 'mod+h|mod+alt+f', w => w.finder.open(true)],
  ['edit', 'findNext', '查找下一个', 'Find Next', 'f3|mod+g', w => w.finder.move(1)],
  ['edit', 'findPrevious', '查找上一个', 'Find Previous', 'shift+f3|mod+shift+g', w => w.finder.move(-1)],
  ['edit', 'findInFolder', '在文件夹中查找…', 'Find in Folder…', 'mod+shift+f', w => w.showPanel('search')],
  ['paragraph', 'paragraph', '正文', 'Paragraph', 'mod+0', rich('setParagraph')],
  ['paragraph', 'moveParagraphUp', '上移段落', 'Move Paragraph Up', 'alt+up|mod+alt+up', w => w.moveParagraph(-1)],
  ['paragraph', 'moveParagraphDown', '下移段落', 'Move Paragraph Down', 'alt+down|mod+alt+down',
    w => w.moveParagraph(1)],
  ['paragraph', 'duplicateParagraph', '复制段落', 'Duplicate Paragraph', '', w => w.duplicateParagraph()],
  ...[1, 2, 3, 4, 5, 6].map((n): Row =>
    ['paragraph', 'heading' + n, '标题 ' + n, 'Heading ' + n, 'mod+' + n, block('toggleHeading', true, { level: n })]),
  ['paragraph', 'quote', '引用', 'Quote', 'mod+shift+q|mod+alt+q', block('toggleBlockquote', false)],
  ['paragraph', 'orderedList', '有序列表', 'Ordered List', 'mod+shift+[|mod+alt+o', block('toggleOrderedList', true)],
  ['paragraph', 'bulletList', '无序列表', 'Unordered List', 'mod+shift+]|mod+alt+u', block('toggleBulletList', true)],
  ['paragraph', 'taskList', '任务列表', 'Task List', 'mod+shift+x', block('toggleTaskList', true)],
  ['paragraph', 'codeBlock', '代码块', 'Code Fences', 'mod+shift+k|mod+alt+c', block('toggleCodeBlock', false)],
  ['paragraph', 'mathBlock', '公式块', 'Math Block', 'mod+shift+m|mod+alt+b', card('mathBlock', 'E = mc^2')],
  ['paragraph', 'mermaid', '插入图表 (Mermaid / Pele)', 'Insert Diagram (Mermaid / Pele)', '',
    card('diagram', 'flowchart LR\n  A[Start] --> B[Finish]')],
  ['paragraph', 'footnote', '插入脚注', 'Insert Footnote', '', w => w.footnote()],
  ['paragraph', 'toc', '插入目录 [TOC]', 'Table of Contents', '',
    card('toc', '[TOC]')],
  ['paragraph', 'frontMatter', '文稿元数据', 'Front Matter', '', frontMatter],
  ['paragraph', 'rule', '分隔线', 'Horizontal Rule', '', rich('setHorizontalRule')],
  ['paragraph', 'table', '插入表格', 'Insert Table', 'mod+t|mod+alt+t',
    native(insertTable({ rows: 3, cols: 3, withHeaderRow: true }))],
  ['format', 'bold', '粗体', 'Bold', 'mod+b', rich('toggleBold')],
  ['format', 'italic', '斜体', 'Italic', 'mod+i', rich('toggleItalic')],
  ['format', 'underline', '下划线', 'Underline', 'mod+u', exclusiveMark('underline', 'strike', 'toggleUnderline')],
  ['format', 'strike', '删除线', 'Strikethrough', 'alt+shift+5|ctrl+shift+`', exclusiveMark('strike', 'underline', 'toggleStrike')],
  ['format', 'highlight', '高亮', 'Highlight', 'mod+shift+h', rich('toggleHighlight')],
  ['format', 'code', '行内代码', 'Inline Code', 'mod+shift+`', rich('toggleCode')],
  ['format', 'math', '行内公式', 'Inline Math', '', math],
  ['format', 'link', '链接…', 'Link…', 'mod+k', w => w.insertLink()],
  ['format', 'image', '插入图片…', 'Insert Image…', 'mod+shift+i|mod+ctrl+i', w => w.image()],
  ['format', 'clearFormat', '清除格式', 'Clear Formatting', 'mod+\\', native(unsetAllMarks())],
  ['format', 'spacing', '添加中西文间距', 'Add CJK-Latin Spacing', '', w => w.spacing()],
  ['table', 'addRowBefore', '在上方插入行', 'Insert Row Above', '', native(addRowBefore())],
  ['table', 'addRowAfter', '在下方插入行', 'Insert Row Below', 'mod+enter', native(addRowAfter())],
  ['table', 'deleteRow', '删除行', 'Delete Row', 'mod+shift+backspace', native(deleteRow())],
  ['table', 'addColumnBefore', '在左侧插入列', 'Insert Column Left', '', native(addColumnBefore())],
  ['table', 'addColumnAfter', '在右侧插入列', 'Insert Column Right', '', native(addColumnAfter())],
  ['table', 'deleteColumn', '删除列', 'Delete Column', '', native(deleteColumn())],
  ['table', 'deleteTable', '删除表格', 'Delete Table', '', native(deleteTable())],
  ['table', 'alignLeft', '左对齐', 'Align Left', '', w => w.align('left')],
  ['table', 'alignCenter', '居中', 'Align Center', '', w => w.align('center')],
  ['table', 'alignRight', '右对齐', 'Align Right', '', w => w.align('right')],
  ['view', 'palette', '命令面板…', 'Command Palette…', 'mod+shift+p', w => w.showPanel('commands')],
  ['view', 'sidebar', '文件侧栏', 'Files Sidebar', 'mod+shift+l', w => w.toggleFiles(), w => w.filesShown()],
  ['view', 'outline', '大纲', 'Outline', 'mod+shift+o', w => w.toggleOutline(), w => w.outlineShown()],
  ['view', 'reading', '阅读模式', 'Reading Mode', 'f7', w => w.toggleReading(), w => w.reading()],
  ['view', 'source', '源码模式', 'Source Code Mode', 'mod+/', w => w.toggleSource(), w => !w.vacant() && !w.active().editor()],
  ['view', 'focus', '专注模式', 'Focus Mode', 'f8', flip('focus'), w => w.focus()],
  ['view', 'typewriter', '打字机模式', 'Typewriter Mode', 'f9', flip('typewriter'), w => w.centering()],
  ['view', 'back', '后退到上一处', 'Go Back', 'alt+left|mod+[', w => w.back()],
  ['view', 'forward', '前进到下一处', 'Go Forward', 'alt+right|mod+]', w => w.forward()],
  ['view', 'nextTab', '下一个文稿', 'Next Document', 'ctrl+tab', w => w.cycle(1)],
  ['view', 'previousTab', '上一个文稿', 'Previous Document', 'ctrl+shift+tab', w => w.cycle(-1)],
  ['view', 'zoomIn', '放大字号', 'Zoom In', 'mod+shift+=', w => w.zoomIn()],
  ['view', 'zoomOut', '缩小字号', 'Zoom Out', 'mod+shift+-', w => w.zoomOut()],
  ['view', 'zoomReset', '重置字号', 'Reset Font Size', '', w => w.zoomReset()], ]
const groups: Record<string, [string, string]> = { file: ['文件', 'File'], edit: ['编辑', 'Edit'],
  paragraph: ['段落', 'Paragraph'], format: ['格式', 'Format'], view: ['视图', 'View'] }
// File menu semantic sections: Document | Folder | Versions & Disk | Export (Preferences lives in the title bar /
// macOS app menu, keeping its global shortcut and Command Palette entry intact).
const fileSections: readonly (readonly string[])[] = [
  ['new', 'openFile', 'open', 'save', 'saveAs', 'close', 'reopen'],
  ['openFolder', 'closeFolder'],
  ['versions', 'compare', 'reload'],
  ['exportPdf', 'exportPng', 'exportHtml', 'exportText', 'exportOther'],
]
export const menuGroups = () => Object.keys(groups).map(id => ({ id, label: t(...groups[id]) }))
const editing = ['paragraph', 'format', 'table', 'pastePlain'], divider: MenuItem = { type: 'separator' }
// Inline marks and links do not apply inside fenced code blocks.
const inlineFormat = new Set(['bold', 'italic', 'underline', 'strike', 'highlight', 'code', 'math', 'link', 'clearFormat'])
// What works with no document open: what makes or opens one, the folder and the window itself. Focus Mode can be left.
const free = ['new', 'openFile', 'openFolder', 'open', 'closeFolder', 'reopen', 'settings', 'findInFolder', 'palette',
  'sidebar', 'outline', 'back', 'forward', 'zoomIn', 'zoomOut', 'zoomReset']
// What changes the document, and Typewriter Mode, which follows the caret on the WYSIWYG page, rest while the
// document is only read; Typewriter Mode also rests in Source Code Mode, and Source Mode rests on plain text files
// that have no rich page. All that acts on a document rests while there is none.
export const resting = (w: Workspace, [group, id]: Row) =>
  w.vacant() ? !free.includes(id) && !(id === 'focus' && w.focus()) :
  w.reading() && [...editing, 'replace', 'typewriter'].some(name => name === group || name === id) ||
  w.inSource() && id === 'typewriter' ||
  id === 'source' && w.active().plain()
const held = (w: Workspace, row: Row) => !resting(w, row) &&
  (w.editing() || !editing.includes(row[0]) && !editing.includes(row[1]))
const roles = (...names: string[]) => names.map(role => (role ? { role } : divider) as MenuItem)
// The system's own edits, for the menu TypeDown draws. They act on the document, which takes the focus back.
const edits: [role: EditRole, zh: string, en: string, keys: string][] = [['undo', '撤销', 'Undo', 'mod+z'],
  ['redo', '重做', 'Redo', mac ? 'mod+shift+z' : 'mod+y'], ['cut', '剪切', 'Cut', 'mod+x'],
  ['copy', '复制', 'Copy', 'mod+c'], ['paste', '粘贴', 'Paste', 'mod+v'], ['selectAll', '全选', 'Select All', 'mod+a']]
// The keys a command has out of the box: before the bar for every system but the Mac's, after it for the Mac's.
export const defaultKeys = (row: Row, apple = mac) =>
  (row[4].split('|')[+apple] ?? row[4].split('|')[0]).split(' ').filter(Boolean)
// The keys a person chose in Preferences stand in for the defaults on this system. An empty choice clears them.
const custom = computed(() => prefs().keymap)
// A key a person gave to one command is no other's, nor that of a command a later version brings with it.
const given = computed(() => new Set(Object.values(custom()).flatMap(keys => keys.split(' '))))
export function keysOf(row: Row, apple = mac) { const own = apple === mac ? custom()[row[1]] : undefined
  if (own != null) return own.split(' ').filter(Boolean)
  return defaultKeys(row, apple).filter(key => apple !== mac || !given().has(canonical(key))) }
export const rowOf = (id: string) => commands.find(row => row[1] === id)!
// One spelling for each keystroke, so two names of the same keys compare equal: Ctrl is Mod outside the Mac,
// the modifiers come in one order, and a key has one name.
const order = ['mod', 'ctrl', 'alt', 'shift'], names: Record<string, string> = { cmd: 'mod', command: 'mod',
  meta: 'mod', control: mac ? 'ctrl' : 'mod', ctrl: mac ? 'ctrl' : 'mod', option: 'alt', opt: 'alt', plus: '=',
  minus: '-', esc: 'escape', return: 'enter', del: 'delete', arrowup: 'up', arrowdown: 'down', arrowleft: 'left',
  arrowright: 'right' }
export function canonical(keys: string) {
  const parts = keys.toLowerCase().split('+').map(part => names[part.trim()] ?? part.trim()), key = parts.pop() ?? ''
  return [...order.filter(m => parts.includes(m)), ...parts.filter(m => !order.includes(m)), key].join('+')
} // What the system keeps for itself, and the shape of a key TypeDown can be given.
export const reserved = mac ? ['mod+q', 'mod+h', 'mod+alt+h', 'mod+m', 'mod+ctrl+f'] : ['mod+q', 'alt+f4', 'f11']
const keyName = String.raw`(?:[a-z0-9]|f(?:[1-9]|1\d|2[0-4])|[-=[\]\\;',./\x60]|space|enter|escape|tab|backspace|` +
  'delete|insert|up|down|left|right|home|end|pageup|pagedown)'
const shape = new RegExp(`^(?:(?:mod|ctrl|alt|shift)\\+)*${keyName}$`)
// A key held with ⌘, Ctrl or Alt, or a function key, so typing is never taken; and none the system keeps.
export const bindable = (key: string) => shape.test(key) && !reserved.includes(key) &&
  /^(?:(?:mod|ctrl|alt)\+|(?:shift\+)?f\d+$)/.test(key)
// An empty choice clears a command's keys. One with nothing usable left in it is no choice at all.
function ownKeys(value: unknown) { const out: Record<string, string> = {}
  if (value && typeof value === 'object' && !Array.isArray(value)) for (const [id, keys] of Object.entries(value)) {
    if (typeof keys !== 'string' || !commands.some(row => row[1] === id)) continue
    const list = keys.split(' ').filter(Boolean).map(canonical).filter(bindable)
    if (list.length || !keys.trim()) out[id] = list.join(' ')
  } return out
} // Who has a keystroke already: a command of TypeDown's, which can give it up, or an edit of the system's.
export function ownerOf(keys: string, except = ''): { id: string; label: string; fixed?: boolean } | undefined {
  const key = canonical(keys), edit = edits.find(e => canonical(e[3]) === key)
  if (reserved.includes(key)) return { id: '', label: t('系统', 'the system'), fixed: true }
  if (edit) return { id: edit[0], label: t(edit[1], edit[2]), fixed: true }
  const row = commands.find(r => r[1] !== except && keysOf(r).some(k => canonical(k) === key))
  return row && { id: row[1], label: t(row[2], row[3]).replace(/…$/, '') }
} // A command takes its keystrokes, none for an empty list, and whoever had one of them gives it up. What
// matches the defaults again is no choice of the person's any more.
function assign(next: Record<string, string>, id: string, list: string[]) { const taken = new Set(list.map(canonical))
  const has = (row: Row) => next[row[1]] != null ? next[row[1]].split(' ').filter(Boolean) : defaultKeys(row)
  const store = (row: Row, keys: string[]) => { const value = keys.join(' ')
    if (value === defaultKeys(row).join(' ')) delete next[row[1]]; else next[row[1]] = value }
  for (const row of commands) if (row[1] !== id && has(row).some(k => taken.has(canonical(k))))
    store(row, has(row).filter(k => !taken.has(canonical(k))))
  store(rowOf(id), list); configure({ keymap: next })
} export const setShortcut = (id: string, keys: string) =>
  assign({ ...prefs().keymap }, id, keys ? [canonical(keys)] : [])
// One command gets its own keys back, taking them from whoever had them since. Without one, every command does.
export const resetShortcut = (id?: string) => id ? assign({ ...prefs().keymap }, id, defaultKeys(rowOf(id))) :
  configure({ keymap: {} })
// The keystroke being recorded or secret replacement active in Preferences, if any: Escape cancels it before closing.
export const recording = signal('')
export const replacingSecret = signal<(() => void) | null>(null)
export const externalCommandId = (id: string) => 'ext-' + id
export function run(w: Workspace, id: string) {
  if (id.startsWith('ext-')) {
    const exporter = prefs().exporters.find(item => item.id === id.slice(4))
    if (!exporter || w.vacant()) return
    log('command', id)
    if (w.settings()) w.showSettings(null)
    const shown = w.active().mode(); if (shown?.kind === 'rich') shown.doc.syntax.settle()
    return w.invoke(() => w.exportWith(exporter))
  }
  const row = rowOf(id); if (resting(w, row)) return; log('command', id)
  if (w.settings() && id !== 'settings') w.showSettings(null)
  // A command works on the text as it is written, not on the Markdown shown around the caret.
  const shown = w.active().mode(); if (shown?.kind === 'rich') shown.doc.syntax.settle()
  const editor = w.active().editor()
  if (inlineFormat.has(id) && editor?.isActive('codeBlock')) return
  if (row[0] !== 'paragraph' || !editor?.isActive('table')) w.invoke(() => row[5](w))
}; const blocked = (w: Workspace, id: string) =>
  !!(w.panel() || w.menuState() || w.confirmDialog() || recording() || w.settings() && id !== 'settings')
export function menu(w: Workspace, group: string): MenuItem[] {
  const inCode = !!w.active().editor()?.isActive('codeBlock')
  const build = (row: Row): MenuItem => {
    const off = blocked(w, row[1]) || inCode && inlineFormat.has(row[1])
    return { label: t(row[2], row[3]), when: 'always',
      shortcut: !off && held(w, row) ? keysOf(row)[0] : undefined, checked: row[6]?.(w),
      disabled: off || resting(w, row), onSelect: () => { if (!blocked(w, row[1])) run(w, row[1]) } }
  }
  if (group === 'file') {
    return fileSections.flatMap((ids, i) => [...i ? [divider] : [], ...ids.map(id => build(rowOf(id)))])
  }
  return commands.filter(row => row[0] === group).map(build)
}; export function menus(w: Workspace, application = false, apple = mac): MenuItem[] {
  const edit = roles('undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', '')
  const settingsRow = rowOf('settings'), offApp = blocked(w, 'settings')
  const app: MenuItem = { label: 'TypeDown', submenu: [
    { label: t('关于 TypeDown', 'About TypeDown'), when: 'always', disabled: offApp,
      onSelect: () => { if (!blocked(w, 'settings')) w.showSettings('about') } },
    { label: t('检查更新…', 'Check for Updates…'), when: 'always', disabled: offApp,
      onSelect: () => { if (!blocked(w, 'settings')) w.showSettings('updates') } },
    divider,
    { label: t(settingsRow[2], settingsRow[3]), when: 'always',
      shortcut: !offApp && held(w, settingsRow) ? keysOf(settingsRow, apple)[0] : undefined,
      disabled: offApp || resting(w, settingsRow),
      onSelect: () => { if (!blocked(w, 'settings')) run(w, 'settings') } },
    divider,
    ...roles('hide', 'hideOthers', 'showAll', '', 'quit'),
  ] }
  const list = Object.keys(groups).map(group => ({ label: t(...groups[group]),
    submenu: group === 'edit' ? [...edit, ...menu(w, group)] :
      group === 'paragraph' ? [...menu(w, group), divider, { label: t('表格', 'Table'), submenu: menu(w, 'table') }] :
      menu(w, group) }))
  return application && apple ? [app, ...list] : list
} // The rows of one group as TypeDown draws them. File is grouped semantically (Document | Folder | Versions & Disk |
// Export); other groups list keyed rows before keyless rows so the shortcut column runs unbroken. Inside a table,
// Paragraph surfaces active table actions while TableBar and the right-click menu remain available.
export function paperMenu(w: Workspace, group: string): Item[] {
  const editor = w.active().editor(), inTable = !!editor?.isActive('table'), inCode = !!editor?.isActive('codeBlock')
  // Plain paste, pictures and inline Markdown links work in the source too.
  const off = (row: Row) => resting(w, row) || row[1] !== 'pastePlain' && (editing.includes(row[0]) && !editor &&
    row[1] !== 'image' && !(row[1] === 'link' && !w.active().plain()) ||
    inCode && inlineFormat.has(row[1]) ||
    row[0] === (inTable ? 'paragraph' : 'table') || row[1] === 'closeFolder' && !w.folder() ||
    row[1] === 'back' && !w.canGo(-1) || row[1] === 'forward' && !w.canGo(1) ||
    ['versions', 'compare', 'reload'].includes(row[1]) && !w.active().path())
  const item = (row: Row): NonNullable<Item> => ({ id: row[1], label: t(row[2], row[3]), keys: keysOf(row)[0],
    checked: row[6]?.(w), disabled: off(row), run: () => run(w, row[1]) })
  if (group === 'file') {
    return fileSections.flatMap((ids, i) => [...i ? [null] : [], ...ids.map(id => item(rowOf(id)))])
  }
  const own = edits.map(([role, zh, en, keys]): Item => ({ id: role, label: t(zh, en), keys,
    disabled: w.vacant() || w.reading() && role !== 'copy' && role !== 'selectAll', run: () => w.perform(role) }))
  const sourceGroup = group === 'paragraph' && inTable ? 'table' : group
  const rows = commands.filter(row => row[0] === sourceGroup).map(item)
  const keyless = rows.filter(row => !row.keys)
  const sections = [group === 'edit' ? own : [], rows.filter(row => row.keys), keyless].filter(list => list.length)
  return sections.flatMap((list, i) => i ? [null, ...list] : list)
} // A table's handle: how the column's text lines up, then the rows and columns to add or take away.
export function tableMenu(w: Workspace): Item[] {
  const align = w.alignment(), row = (id: string, zh: string, en: string) => ({ id, label: t(zh, en),
    run: () => run(w, id) }), side = (value: string) => ({ segment: true, checked: align === value })
  return [{ ...row('alignLeft', '左对齐', 'Align Left'), ...side('left'), icon: 'alignLeft' },
    { ...row('alignCenter', '居中', 'Align Center'), ...side('center'), icon: 'alignCenter' },
    { ...row('alignRight', '右对齐', 'Align Right'), ...side('right'), icon: 'alignRight' },
    row('addRowBefore', '上方插入行', 'Insert Row Above'), row('addRowAfter', '下方插入行', 'Insert Row Below'),
    row('addColumnBefore', '左侧插入列', 'Insert Column Left'),
    row('addColumnAfter', '右侧插入列', 'Insert Column Right'), null, row('deleteRow', '删除行', 'Delete Row'),
    row('deleteColumn', '删除列', 'Delete Column'), row('deleteTable', '删除表格', 'Delete Table')]
} // How a file or a folder is opened, in the dialogs of the system, and the folders opened before, the last one first.
// Two of one name say where they lie as well.
const RECENT = 5
export function openMenu(w: Workspace): Item[] { const all = w.recentFolders().filter(path => path !== w.folder())
  const list = all.slice(0, RECENT), twice = (name: string) => list.filter(path => nameOf(path) === name).length > 1
  return [{ id: 'openFile', icon: 'fileText', label: t('打开文稿…', 'Open File…'), keys: keysOf(rowOf('openFile'))[0],
    run: () => w.openFile() }, { id: 'openFolder', icon: 'folderOpen', label: t('打开文件夹…', 'Open Folder…'),
    keys: keysOf(rowOf('openFolder'))[0], run: () => w.openFolder() }, ...list.length ? [null,
    ...list.map((path, i): Item => ({ id: `recent-${i}`, icon: 'folder', run: () => w.showFolder(path),
      label: nameOf(path) + (twice(nameOf(path)) ? ` — ${nameOf(parentPath(path))}` : '') })),
    { id: 'clearRecent', icon: 'x' as const, label: t('清空最近的文件夹', 'Clear Recent Folders'),
      run: () => w.clearRecentFolders() }] : []]
} // What can be done with a file or a folder of the tree. The folder that is open cannot rename or bin itself.
export function fileMenu(w: Workspace, target: Target): Item[] {
  const { path, directory, root } = target, dir = directory ? path : parentPath(path), up = parentPath(path)
  const shown = mac ? t('在访达中显示', 'Reveal in Finder') : windows ?
    t('在资源管理器中显示', 'Reveal in Explorer') : t('在文件管理器中显示', 'Reveal in File Manager')
  const bin = mac ? t('移到废纸篓', 'Move to Trash') : windows ? t('移到回收站', 'Move to Recycle Bin') :
    t('移到回收站', 'Move to Trash')
  const doc = directory ? undefined : w.tabs().find(tab => tab.path() === path)
  return [...doc ? [{ id: 'closeDoc', icon: 'x' as const, label: t('关闭文稿', 'Close Document'),
    run: () => w.close(doc) }, { id: 'closeOthers', label: t('关闭其他文稿', 'Close Other Documents'),
    disabled: w.tabs().length < 2, run: () => w.closeOthers(doc) }, null] : [],
    { id: 'newNote', icon: 'squarePen', label: t('新建文稿', 'New Note'), run: () => w.startNaming(dir) },
    { id: 'newFolder', icon: 'folderPlus', label: t('新建文件夹', 'New Folder'), run: () => w.startNaming(dir, true) },
    ...(root && w.expanded().length ? [{ id: 'collapseAll', icon: 'chevronsDownUp' as const,
      label: t('全部折叠', 'Collapse All'), run: () => w.collapseAll() }] : []),
    ...(root ? [null, ...openMenu(w), null,
      ...up !== path ? [{ id: 'parent', icon: 'arrowUp' as const, label: t('打开上级文件夹', 'Open Parent Folder'),
        run: () => w.browse(up, true) }] : [],
      { id: 'closeFolder', icon: 'x' as const, label: t('退出文件夹', 'Close Folder'), run: () => w.leaveFolder() }, null,
      { id: 'showAllFiles', label: t('显示非 Markdown 文件', 'Show Non-Markdown Files'),
        checked: prefs().showAllFiles, run: () => w.toggleAllFiles() },
      { id: 'showHidden', label: t('显示隐藏与构建目录', 'Show Hidden and Build Folders'), checked: prefs().showHidden,
        run: () => { configure({ showHidden: !prefs().showHidden }); w.rescan() } }] : [null,
      ...w.folder() ? [{ id: 'moveTo', icon: 'folderInput' as const, label: t('移动到…', 'Move To…'),
        run: () => w.askPlace(target) }] : [],
      { id: 'rename', icon: 'pencil' as const, label: t('重命名…', 'Rename…'), run: () => w.rename(target) },
      { id: 'trash', icon: 'trash' as const, label: bin, run: () => w.trash(target) }]), null,
    { id: 'copyPath', icon: 'copy', label: t('复制路径', 'Copy Path'), run: () => w.copyPath(path) },
    { id: 'copyAiContext', icon: 'sparkles', label: t('复制为 AI 上下文', 'Copy for AI Context'),
      run: () => w.copyAiContext(target) },
    { id: 'reveal', icon: 'externalLink', label: shown, run: () => w.revealInFolder(path) }]
} // The palette is for what the window does: files, views, export. What shapes the text under the caret (the
// paragraph, format and table commands) has the menu, the selection's bar and its keys, and is left out of it.
const typed = ['paragraph', 'format', 'table']
export const palette = (w: Workspace): CommandItem[] => [
  ...commands.filter(row => !typed.includes(row[0])).map(row => ({
    id: row[1], keywords: [row[3]], label: t(row[2], row[3]), group: t(...groups[row[0]]), checked: row[6]?.(w),
    shortcut: keysOf(row)[0], disabled: resting(w, row) })),
  ...prefs().exporters.map(item => ({ id: externalCommandId(item.id),
    keywords: [item.name, item.tool, item.extension, 'Export', '导出'], label: exporterLabel(item, t),
    group: t(...groups.file), disabled: w.vacant() })),
]
// The blocks a `/` at the start of a line offers, found by their names in either language.
export const slashBlocks: { id: string; icon: IconName; zh: string; en: string; words: string }[] = [
  { id: 'heading1', icon: 'heading1', zh: '标题 1', en: 'Heading 1', words: 'h1 heading title biaoti 标题 一级' },
  { id: 'heading2', icon: 'heading2', zh: '标题 2', en: 'Heading 2', words: 'h2 heading title biaoti 标题 二级' },
  { id: 'heading3', icon: 'heading3', zh: '标题 3', en: 'Heading 3', words: 'h3 heading title biaoti 标题 三级' },
  { id: 'taskList', icon: 'taskList', zh: '任务列表', en: 'Task List', words: 'todo task checklist 待办 任务 清单 列表' },
  { id: 'bulletList', icon: 'bulletList', zh: '无序列表', en: 'Bulleted List', words: 'ul bullet unordered list 列表' },
  { id: 'orderedList', icon: 'orderedList', zh: '有序列表', en: 'Numbered List', words: 'ol ordered number list 编号' },
  { id: 'quote', icon: 'quote', zh: '引用', en: 'Quote', words: 'blockquote quote 引用 引言' },
  { id: 'codeBlock', icon: 'codeBlock', zh: '代码块', en: 'Code Block', words: 'code fence pre 代码' },
  { id: 'mathBlock', icon: 'sigma', zh: '公式块 ($$)', en: 'Math Block ($$)',
    words: 'math latex tex formula equation $$ 公式 数学' },
  { id: 'mermaid', icon: 'workflow', zh: 'Mermaid 图表', en: 'Mermaid Diagram',
    words: 'mermaid pele diagram chart flowchart graph 图 图表 流程图' },
  { id: 'table', icon: 'table', zh: '表格', en: 'Table', words: 'table grid 表格 表' },
  { id: 'rule', icon: 'rule', zh: '分隔线', en: 'Divider', words: 'hr rule divider separator line 分隔线 分割线' },
  { id: 'alertNote', icon: 'info', zh: '备注提示 (NOTE)', en: 'Note Alert', words: 'alert callout note info 备注 提示 信息' },
  { id: 'alertTip', icon: 'lightbulb', zh: '技巧提示 (TIP)', en: 'Tip Alert', words: 'alert callout tip idea 提示 技巧 建议' },
  { id: 'alertImportant', icon: 'messageSquareWarning', zh: '重要提示 (IMPORTANT)', en: 'Important Alert', words: 'alert callout important 重要 关键' },
  { id: 'alertWarning', icon: 'triangleAlert', zh: '警告提示 (WARNING)', en: 'Warning Alert', words: 'alert callout warning warn 警告 警示' },
  { id: 'alertCaution', icon: 'octagonAlert', zh: '注意提示 (CAUTION)', en: 'Caution Alert', words: 'alert callout caution danger 注意 危险' }]
export function slashMatches(query: string) { const q = query.trim().toLowerCase()
  const score = (b: typeof slashBlocks[number]) => { const all = [t(b.zh, b.en), b.zh, b.en, ...b.words.split(' ')]
    .map(s => s.toLowerCase()); return all.some(s => s.startsWith(q)) ? 0 : all.some(s => s.includes(q)) ? 1 : 2 }
  return slashBlocks.map(b => [b, score(b)] as const).filter(([, s]) => s < 2).sort((a, b) => a[1] - b[1])
    .map(([b]) => b)
} // A block chosen after `/`: the trigger and the query go, and the block comes, as one step of the history.
// Text after the query stays in the block a toggle makes; a card goes in beside it, or in place of the line.
const toggles: Record<string, string> = { taskList: 'toggleTaskList', bulletList: 'toggleBulletList',
  orderedList: 'toggleOrderedList', quote: 'toggleBlockquote', codeBlock: 'toggleCodeBlock' }
export function insertBlock(w: Workspace, id: string, range: { from: number; to: number }) {
  const tab = w.active(), view = tab.view(), editor = tab.editor(); if (!editor || tab.composing) return false
  const { revision } = editor, by = view.kind === 'rich' ? view.doc.isolate(range, false, { closeHistory$: true }) : 0
  range = { from: range.from + by, to: range.to + by }
  const at = resolve(editor, range.from), size = range.to - range.from, after = blockPlace(editor, range.to)
  const alone = at.depth === 1 && at.start === range.from && at.end === range.to
  const place = alone ? { from: at.start - 1, to: at.start + 1 } : { from: after.from - size, to: after.to - size }
  const node = id === 'mathBlock' ? { type: 'mathBlock' as const, attrs: { tex: 'E = mc^2' } } : id === 'mermaid' ?
    { type: 'diagram' as const, attrs: { source: 'flowchart LR\n  A[Start] --> B[Finish]' } } : undefined
  const alertKind = id.startsWith('alert') ? id.slice(5).toLowerCase() : ''
  const alert = isAlertKind(alertKind) ? alertNode(alertKind) : undefined
  const step = id.startsWith('heading') ? command('toggleHeading', { level: +id.slice(7) }) :
    node ? insertContentAt(place, node) :
    alert ? chain([insertContentAt(place, alert), setTextSelection(place.from + 2)]) :
    id === 'table' ? insertTable({ rows: 3, cols: 3, withHeaderRow: true }) :
    id === 'rule' ? command('setHorizontalRule') : toggles[id] ? command(toggles[id]) : undefined
  if (!step) return false
  if (node) openNext(editor, node.type, node.type === 'mathBlock' ? node.attrs.tex : node.attrs.source)
  // The line it was typed in may have been made a paragraph just now, which is the start of the same step.
  const done = editor.run(chain([...editor.revision === revision ? [setMeta('closeHistory$', true)] : [],
    deleteRange(range), setTextSelection(range.from), step]))
  if (done) editor.focus(); return done
} export function installCommands(w: Workspace) {
  const options = { scope: 'app', when: 'always', overFocused: true } as const
  // Only the Mac has a menu bar of the system's. Elsewhere every menu is one TypeDown draws. Preferences keep
  // only the key that opened them, which closes them.
  const layered = () => !!(w.menuState() || w.confirmDialog())
  effect(() => dress(prefs(), activeLocale()))
  effect(() => { if (mac && w.ready()) Menu.setApplicationMenu(menus(w, true)) }); effect(() => {
    if (!w.ready() || recording()) return
    // With no document open, take the shortcuts of disabled document commands too.
    const active = commands.filter(row => w.settings() ? row[1] === 'settings' : held(w, row) ||
      w.vacant() && !editing.includes(row[0]) && !editing.includes(row[1]))
    const keys = w.panel() || layered() ? [] : active.flatMap(row => keysOf(row).map(key => [key, () => run(w, row[1])]))
    const bindings = Object.fromEntries(keys)
    // An unhandled ⌘F can stop clicks in an empty window or in source mode on macOS (#80).
    // Only take the key if no command uses it after Find was cleared or reassigned.
    if (mac && !bindings['mod+f'] && (w.vacant() || w.inSource()) && !w.held()) bindings['mod+f'] = () => {}
    // A Ctrl+W nobody takes closes the whole window on GTK, and the application with it. It closes a document, and
    // where there is none to close, or something lies over it, nothing.
    return keymap.bind({ 'mod+w': () => {}, ...bindings }, options)
  }); effect(() => { const back = layered() || recording() ? undefined : replacingSecret() ?
      () => replacingSecret()!() : w.renaming() ?
      () => w.renaming.set(false) : w.naming() ? () => w.cancelNaming() : w.linkPeek() ?
      () => w.linkPeek.set(undefined) : w.panel() === 'link' ?
      () => w.showPanel(null) : w.panel() ? undefined : w.settings() ? () => w.showSettings(null) :
      w.finder.visible() ? () => w.finder.close() : w.slash() ? undefined : w.focus() ? () => w.focus.set(false) :
      undefined; if (back) return keymap.bind('escape', back, options) }) }
