import process from 'process'
import { Storage, computed, effect, keymap, locale, platform, setColorScheme, signal } from 'nsh'
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, chain, command, deleteColumn, deleteRow,
  deleteTable, insertContentAt, insertTable, scrollIntoView, setMeta, setTextSelection, unsetAllMarks,
  type CommandItem, type RichCommand } from 'nsh/base'; import { Menu, type MenuItem } from 'nsh/desktop'
import { openNext } from './diagram'; import { parentPath } from './disk'; import type { IconName } from './icons'
import { blockPlace } from './markdown'; import type { EditRole, Workspace } from './workspace'
type Run<T = unknown> = (w: Workspace) => T
type Row = [group: string, id: string, zh: string, en: string, keys: string, run: Run, on?: Run<boolean>]
// A row of a menu TypeDown draws itself. A gap between two groups of rows is null.
export type Item = { id: string; label: string; keys?: string; checked?: boolean; disabled?: boolean
  icon?: IconName; run: () => void } | null
export type Target = { path: string; directory: boolean; root?: boolean }
export const mac = platform.os === 'macos', windows = platform.os === 'windows'
export const mono = mac ? 'Menlo' : windows ? 'Consolas' : 'monospace'
const defaults = { appearance: 'system' as 'system' | 'light' | 'dark', fontSize: 17, width: 668, sideWidth: 244,
  language: 'system' as 'system' | 'zh' | 'en', showSide: true, autoSave: false, restore: true }
export const prefs = signal(defaults)
const chinese = computed(() => /^zh\b/i.test(prefs().language === 'system' ? locale() : prefs().language))
export const t = (zh: string, en: string) => chinese() ? zh : en
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))
let timer: ReturnType<typeof setTimeout> | undefined
export function persistPreferences() {
  clearTimeout(timer); return Storage.setItem('preferences', JSON.stringify(prefs()))
}; export function configure(patch: Partial<typeof defaults>, persist = true) { const p = { ...prefs(), ...patch }
  if (!['system', 'light', 'dark'].includes(p.appearance)) p.appearance = 'system'
  if (!['system', 'zh', 'en'].includes(p.language)) p.language = 'system'
  Object.assign(p, { fontSize: clamp(p.fontSize, 13, 28), width: clamp(p.width, 520, 1040),
    sideWidth: clamp(p.sideWidth, 188, 390) }); prefs.set(p); setColorScheme(p.appearance)
  clearTimeout(timer); if (persist) timer = setTimeout(() => persistPreferences().catch(console.error), 150)
}; export function loadPreferences(raw: string | null) {
  const p: Record<string, unknown> = { ...defaults }; let saved: Record<string, unknown> = {}
  try { saved = JSON.parse(raw || '{}') ?? {} } catch { /* Damaged settings fall back to the defaults. */ }
  for (const key in p) if (typeof saved[key] === typeof p[key]) p[key] = saved[key]
  configure(p as typeof defaults, false)
} // System errors arrive in English with a number in them. What is shown says the same in the reader's words.
const said: [RegExp, string, string][] = [
  [/PNG or JPEG/, '仅支持 PNG 或 JPEG 图片', 'Only PNG and JPEG pictures are supported'],
  [/assets is not a folder/, '文稿旁的 assets 不是文件夹，无法存放图片', 'The assets beside the document is no folder'],
  [/Too many pictures/, '同名图片过多，请改名后重试', 'Too many pictures share this name. Rename it and try again'],
  [/ERR_NAME/, '名称不可用：不能为空或以点开头，也不能包含 \\ / : * ? " < > |',
    'That name cannot be used: no \\ / : * ? " < > | and no leading dot'],
  [/ERR_CONFLICT/, '磁盘上的文件已更改，未覆盖', 'The file changed on disk. Nothing was overwritten'],
  [/ERR_OUT_OF_RANGE/, '文件超过 8 MiB，无法处理', 'The file is larger than 8 MiB'],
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
  [/EISDIR|is a directory/i, '这是一个文件夹，不是文稿', 'That is a folder, not a document'],
  [/ENOTEMPTY|not empty/i, '文件夹不是空的', 'The folder is not empty'],
  [/ENOSPC|EDQUOT|ERR_NSH_QUOTA_EXCEEDED|no space left/i, '磁盘空间不足', 'The disk is full'],
  [/ENAMETOOLONG/, '名称或路径过长', 'The name or path is too long'],
  [/EINVAL/, '无法使用这个位置或文件', 'That location or file cannot be used'],
  [/EIO/, '读写失败，数据可能已损坏', 'Reading or writing failed. The data may be damaged'],
  [/ERR_FEATURE_UNAVAILABLE_ON_PLATFORM/, '当前系统不支持此操作', 'This is not available on this system'], ]
const numbered: Record<string, Record<number, string>> = { windows: { 2: 'ENOENT', 3: 'ENOENT', 5: 'EACCES',
  19: 'EROFS', 32: 'EBUSY', 33: 'EBUSY', 39: 'ENOSPC', 80: 'EEXIST', 112: 'ENOSPC', 123: 'ERR_NAME',
  145: 'ENOTEMPTY', 183: 'EEXIST', 206: 'ENAMETOOLONG' }, unix: { 1: 'EPERM', 2: 'ENOENT', 13: 'EACCES',
  16: 'EBUSY', 17: 'EEXIST', 20: 'ENOTDIR', 21: 'EISDIR', 28: 'ENOSPC', 30: 'EROFS', 36: 'ENAMETOOLONG',
  39: 'ENOTEMPTY', 63: 'ENAMETOOLONG', 66: 'ENOTEMPTY' } }
export function friendlyError(error: unknown): string {
  const e = error as { code?: unknown; message?: unknown; name?: unknown } | null
  const message = String(e?.message ?? error ?? ''), number = /os error (\d+)/i.exec(message)?.[1]
  const table = numbered[process.platform === 'windows' ? 'windows' : 'unix']
  const code = typeof e?.code === 'string' ? e.code : number ? table[+number] ?? 'os' : ''
  // What TypeDown says itself is written for the reader already: an error without a code of the system's.
  if (!code && (e?.name ?? 'Error') === 'Error' && !/\(os error|^cannot /i.test(message))
    return message || t('操作未能完成', 'The operation could not be completed')
  const known = said.find(([test]) => test.test(code + ' ' + message)), label = /^E[A-Z]+$/.test(code) ? code : ''
  return known ? t(known[1], known[2]) : t('操作未能完成', 'The operation could not be completed') +
    (label ? t(`（${label}）`, ` (${label})`) : '')
}; const rich = (name: string, args?: Record<string, unknown>): Run => w => w.edit(command(name, args))
const native = (c: RichCommand): Run => w => w.edit(c)
const text = (value: string) => ({ type: 'text', text: value }); const code = (language: string, value: string) =>
  ({ type: 'codeBlock', attrs: { language }, content: [text(value)] })
const block = (node: unknown): Run => w => w.edit(insertContentAt(w.active().editor()?.selection.head, node))
// A diagram or a formula goes in as a card of its own at the top level, open for its source. Each goes in as
// a step of the history of its own, however soon after the last change.
const alone = (c: RichCommand) => chain([setMeta('closeHistory$', true), c])
const card = (type: 'diagram' | 'mathBlock', value: string): Run => w => {
  const editor = w.active().editor(); if (!editor || w.reading() || w.active().composing) return
  openNext(editor, type, value); w.edit(alone(insertContentAt(blockPlace(editor, editor.selection.head ?? 0),
    { type, attrs: type === 'diagram' ? { source: value } : { tex: value } })))
}; const math: Run = w => {
  const editor = w.active().editor(), { type, anchor = 0, head = 0 } = editor?.selection ?? {}
  const from = Math.min(anchor, head), to = Math.max(anchor, head)
  const tex = from < to ? editor!.textBetween(from, to).replace(/\s*\n\s*/g, ' ').trim() : ''
  if (type !== 'text' || !editor || editor.isActive('code') || editor.isActive('codeBlock')) return
  openNext(editor, 'mathInline', tex)
  w.edit(alone(insertContentAt({ from, to }, { type: 'mathInline', attrs: { tex } })))
}; const frontMatter: Run = w => {
  const first = w.active().editor()?.nodeAt(0), has = first?.type === 'codeBlock' && !first.attrs?.fenced &&
    /^(?:yaml|toml)$/.test(String(first.attrs?.language))
  w.edit(chain([...(has ? [] : [insertContentAt(0, code('yaml', '---\ntitle: \n---'))]),
    setTextSelection(has ? 5 : 12), scrollIntoView()]))
}; const flip = (key: 'focus' | 'typewriter'): Run => w => w[key].update(on => !on)
export const commands: Row[] = [
  ['file', 'new', '新建', 'New', 'mod+n|mod+n mod+t', w => w.newTab()],
  ['file', 'open', '快速打开…', 'Quick Open…', 'mod+p mod+o', w => w.showPanel('open')],
  ['file', 'openFolder', '打开文件夹…', 'Open Folder…', '', w => w.openFolder()],
  ['file', 'closeFolder', '退出文件夹', 'Close Folder', '', w => w.closeFolder()],
  ['file', 'save', '保存', 'Save', 'mod+s', w => w.save()],
  ['file', 'saveAs', '另存为…', 'Save As…', 'mod+shift+s', w => w.save(w.active(), true)],
  ['file', 'versions', '本地版本…', 'Local Versions…', '', w => w.showPanel('versions')],
  ['file', 'compare', '与磁盘文件比较…', 'Compare with Disk…', '', w => w.compare()],
  ['file', 'reload', '从磁盘重新载入', 'Reload from Disk', '', w => w.reload()],
  // Ctrl+Alt+E types € or ę on many keyboards, so outside the Mac the PDF is exported from the menu.
  ['file', 'exportPdf', '导出 PDF…', 'Export PDF…', '|mod+alt+e', w => w.exportFile('pdf')],
  ['file', 'exportPng', '导出长图 PNG…', 'Export Long Image (PNG)…', '', w => w.exportFile('png')],
  ['file', 'exportHtml', '导出可打印 HTML…', 'Export Printable HTML…', 'mod+alt+p', w => w.exportFile('html')],
  ['file', 'exportText', '导出纯文本…', 'Export Plain Text…', '', w => w.exportFile('txt')],
  ['file', 'close', '关闭标签页', 'Close Tab', 'mod+w', w => w.close()],
  ['file', 'reopen', '重新打开已关闭文件', 'Reopen Closed File', 'mod+shift+t', w => w.reopen()],
  ['file', 'settings', '设置…', 'Settings…', 'mod+,', w => w.showPanel('settings')],
  ['edit', 'copyMarkdown', '复制为 Markdown', 'Copy as Markdown', 'mod+shift+c', w => w.copyMarkdown()],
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
  ['paragraph', 'duplicateParagraph', '复制段落', 'Duplicate Paragraph', 'alt+shift+down|mod+alt+shift+down',
    w => w.duplicateParagraph()], ...[1, 2, 3, 4, 5, 6].map((n): Row =>
    ['paragraph', 'heading' + n, '标题 ' + n, 'Heading ' + n, 'mod+' + n, rich('toggleHeading', { level: n })]),
  ['paragraph', 'quote', '引用', 'Quote', 'mod+shift+q|mod+alt+q', rich('toggleBlockquote')],
  ['paragraph', 'orderedList', '有序列表', 'Ordered List', 'mod+shift+[|mod+alt+o', rich('toggleOrderedList')],
  ['paragraph', 'bulletList', '无序列表', 'Unordered List', 'mod+shift+]|mod+alt+u', rich('toggleBulletList')],
  ['paragraph', 'taskList', '任务列表', 'Task List', 'mod+shift+x', rich('toggleTaskList')],
  ['paragraph', 'codeBlock', '代码块', 'Code Fences', 'mod+shift+k|mod+alt+c', rich('toggleCodeBlock')],
  ['paragraph', 'mathBlock', '公式块', 'Math Block', 'mod+shift+m|mod+alt+b', card('mathBlock', 'E = mc^2')],
  ['paragraph', 'mermaid', '插入图表 (Mermaid)', 'Insert Diagram (Mermaid)', '',
    card('diagram', 'flowchart LR\n  A[Start] --> B[Finish]')],
  ['paragraph', 'footnote', '插入脚注', 'Insert Footnote', 'mod+alt+n', w => w.footnote()],
  ['paragraph', 'toc', '插入目录 [TOC]', 'Table of Contents', '',
    block({ type: 'paragraph', content: [text('[TOC]')] })],
  ['paragraph', 'frontMatter', '文稿元数据', 'Front Matter', '', frontMatter],
  ['paragraph', 'rule', '分隔线', 'Horizontal Rule', '', rich('setHorizontalRule')],
  ['paragraph', 'table', '插入表格', 'Insert Table', 'mod+t|mod+alt+t',
    native(insertTable({ rows: 3, cols: 3, withHeaderRow: true }))],
  ['format', 'bold', '粗体', 'Bold', 'mod+b', rich('toggleBold')],
  ['format', 'italic', '斜体', 'Italic', 'mod+i', rich('toggleItalic')],
  ['format', 'underline', '下划线', 'Underline', 'mod+u', rich('toggleUnderline')],
  ['format', 'strike', '删除线', 'Strikethrough', 'alt+shift+5|ctrl+shift+`', rich('toggleStrike')],
  ['format', 'highlight', '高亮', 'Highlight', 'mod+shift+h', rich('toggleHighlight')],
  ['format', 'code', '行内代码', 'Inline Code', 'mod+shift+`', rich('toggleCode')],
  ['format', 'math', '行内公式', 'Inline Math', 'mod+alt+m|ctrl+m', math],
  ['format', 'link', '链接…', 'Link…', 'mod+k', w => w.showPanel('link')],
  ['format', 'image', '插入图片…', 'Insert Image…', 'mod+shift+i|mod+ctrl+i', w => w.image()],
  ['format', 'clearFormat', '清除格式', 'Clear Formatting', 'mod+\\', native(unsetAllMarks())],
  ['format', 'spacing', '添加中西文间距', 'Add CJK-Latin Spacing', 'mod+alt+s', w => w.spacing()],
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
  ['view', 'sidebar', '切换侧栏', 'Toggle Sidebar', 'mod+shift+l', w => w.showSide()],
  ['view', 'outline', '显示大纲', 'Show Outline', 'mod+shift+1|mod+ctrl+1', w => w.showSide('outline')],
  ['view', 'files', '显示文件', 'Show Files', 'mod+shift+2|mod+ctrl+2', w => w.showSide('files')],
  ['view', 'source', '源码模式', 'Source Code Mode', 'mod+/', w => w.toggleSource(), w => !w.active().editor()],
  ['view', 'read', '阅读模式', 'Read Mode', 'mod+shift+r', w => w.read(), w => w.reading()],
  ['view', 'focus', '专注模式', 'Focus Mode', 'f8', flip('focus'), w => w.focus()],
  ['view', 'typewriter', '打字机模式', 'Typewriter Mode', 'f9', flip('typewriter'), w => w.typewriter()],
  ['view', 'stats', '字数统计', 'Word Count', '', w => w.showPanel('stats')],
  ['view', 'nextTab', '下一个标签页', 'Next Tab', 'ctrl+tab', w => w.cycle(1)],
  ['view', 'previousTab', '上一个标签页', 'Previous Tab', 'ctrl+shift+tab', w => w.cycle(-1)],
  ['view', 'zoomIn', '放大字号', 'Zoom In', 'mod+shift+=', w => w.zoomIn()],
  ['view', 'zoomOut', '缩小字号', 'Zoom Out', 'mod+shift+-', w => w.zoomOut()],
  ['view', 'zoomReset', '重置字号', 'Reset Font Size', 'mod+shift+0', w => w.zoomReset()], ]
const groups: Record<string, [string, string]> = { file: ['文件', 'File'], edit: ['编辑', 'Edit'],
  paragraph: ['段落', 'Paragraph'], format: ['格式', 'Format'], table: ['表格', 'Table'], view: ['视图', 'View'] }
export const menuGroups = () => Object.keys(groups).map(id => ({ id, label: t(...groups[id]) }))
const editing = ['paragraph', 'format', 'table', 'pastePlain'], divider: MenuItem = { type: 'separator' }
const held = (w: Workspace, row: Row) => w.editing() || !editing.includes(row[0]) && !editing.includes(row[1])
const roles = (...names: string[]) => names.map(role => (role ? { role } : divider) as MenuItem)
// The system's own edits, for the menu TypeDown draws. They act on the document, which takes the focus back.
const edits: [role: EditRole, zh: string, en: string, keys: string][] = [['undo', '撤销', 'Undo', 'mod+z'],
  ['redo', '重做', 'Redo', mac ? 'mod+shift+z' : 'mod+y'], ['cut', '剪切', 'Cut', 'mod+x'],
  ['copy', '复制', 'Copy', 'mod+c'], ['paste', '粘贴', 'Paste', 'mod+v'], ['selectAll', '全选', 'Select All', 'mod+a']]
export const keysOf = (row: Row, apple = mac) =>
  (row[4].split('|')[+apple] ?? row[4].split('|')[0]).split(' ').filter(Boolean)
export const rowOf = (id: string) => commands.find(row => row[1] === id)!
export function run(w: Workspace, id: string) { const row = rowOf(id)
  if (row[0] !== 'paragraph' || !w.active().editor()?.isActive('table')) w.invoke(() => row[5](w))
}; export function menu(w: Workspace, group: string): MenuItem[] {
  return commands.filter(row => row[0] === group).map(row => ({ label: t(row[2], row[3]), when: 'always',
    shortcut: held(w, row) ? keysOf(row)[0] : undefined, checked: row[6]?.(w), onSelect: () => run(w, row[1]) }))
}; export function menus(w: Workspace, application = false): MenuItem[] {
  const edit = roles('undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', '')
  const app = { label: 'TypeDown', submenu: roles('about', '', 'hide', 'hideOthers', 'showAll', 'quit') }
  const list = Object.keys(groups).map(group => ({ label: t(...groups[group]),
    submenu: group === 'edit' ? [...edit, ...menu(w, group)] : menu(w, group) }))
  return application && mac ? [app, ...list] : list
} // The rows of one group as TypeDown draws them: every shortcut shows, and what cannot act here is dimmed.
export function paperMenu(w: Workspace, group: string): Item[] {
  const editor = w.reading() ? null : w.active().editor(), inTable = !!editor?.isActive('table')
  const off = (row: Row) => row[1] === 'pastePlain' ? w.reading() : editing.includes(row[0]) && !editor ||
    row[0] === (inTable ? 'paragraph' : 'table') || row[1] === 'closeFolder' && !w.folder() ||
    ['versions', 'compare', 'reload'].includes(row[1]) && !w.active().path()
  const own = edits.map(([role, zh, en, keys]): Item => ({ id: role, label: t(zh, en), keys,
    disabled: w.reading(), run: () => w.perform(role) }))
  return [...(group === 'edit' ? [...own, null] : []), ...commands.filter(row => row[0] === group)
    .map((row): Item => ({ id: row[1], label: t(row[2], row[3]), keys: keysOf(row)[0], checked: row[6]?.(w),
      disabled: off(row), run: () => run(w, row[1]) }))]
} // What can be done with a file or a folder of the tree. The folder that is open cannot rename or bin itself.
export function fileMenu(w: Workspace, target: Target): Item[] {
  const { path, directory, root } = target, dir = directory ? path : parentPath(path)
  const shown = mac ? t('在访达中显示', 'Reveal in Finder') : windows ?
    t('在资源管理器中显示', 'Reveal in Explorer') : t('在文件管理器中显示', 'Reveal in File Manager')
  const bin = mac ? t('移到废纸篓', 'Move to Trash') : windows ? t('移到回收站', 'Move to Recycle Bin') :
    t('移到回收站', 'Move to Trash')
  return [{ id: 'newNote', icon: 'filePlus', label: t('新建文稿…', 'New Note…'), run: () => w.createIn(dir) },
    { id: 'newFolder', icon: 'folderPlus', label: t('新建文件夹…', 'New Folder…'), run: () => w.createIn(dir, true) },
    ...(root ? [] : [null, { id: 'rename', icon: 'pencil' as const, label: t('重命名…', 'Rename…'),
      run: () => w.rename(target) }, { id: 'trash', icon: 'trash' as const, label: bin,
      run: () => w.trash(target) }]), null,
    { id: 'copyPath', icon: 'copy', label: t('复制路径', 'Copy Path'), run: () => w.copyPath(path) },
    { id: 'copyAiContext', icon: 'sparkles', label: t('复制为 AI 上下文', 'Copy for AI Context'),
      run: () => w.copyAiContext(target) },
    { id: 'reveal', icon: 'externalLink', label: shown, run: () => w.revealInFolder(path) }]
}; export const palette = (w: Workspace): CommandItem[] => commands.map(row => ({ id: row[1], keywords: [row[3]],
  label: t(row[2], row[3]), group: t(...groups[row[0]]), checked: row[6]?.(w), shortcut: keysOf(row)[0] }))
export function installCommands(w: Workspace) {
  const options = { scope: 'app', when: 'always', overFocused: true } as const
  // Only the Mac has a menu bar of the system's. Elsewhere every menu is one TypeDown draws.
  const layered = () => !!(w.menuState() || w.confirmDialog())
  effect(() => { if (mac && w.ready()) Menu.setApplicationMenu(menus(w, true)) }); effect(() => {
    const active = commands.filter(row => held(w, row)); if (!w.ready() || w.panel() || layered()) return
    const keys = active.flatMap(row => keysOf(row).map(key => [key, () => run(w, row[1])]))
    return keymap.bind(Object.fromEntries(keys), options)
  }); effect(() => { const back = layered() ? undefined : w.panel() === 'link' ? () => w.showPanel(null) :
      w.panel() ? undefined : w.finder.visible() ? () => w.finder.close() : w.reading() ? () => w.read() :
      w.focus() ? () => w.focus.set(false) : undefined; if (back) return keymap.bind('escape', back, options) }) }
