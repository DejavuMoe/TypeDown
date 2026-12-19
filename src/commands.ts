import { Storage, computed, effect, keymap, locale, platform, setColorScheme, signal } from 'nsh'
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, chain, command, deleteColumn, deleteRow,
  deleteTable, insertContentAt, insertTable, scrollIntoView, setTextSelection, unsetAllMarks, type CommandItem,
  type RichCommand } from 'nsh/base'
import { Menu, type MenuItem } from 'nsh/desktop'
import type { Workspace } from './workspace'

type Run<T = unknown> = (w: Workspace) => T
// Group, id, Chinese and English labels, shortcuts and action. `a|b` lists the keys of Windows/Linux and of macOS,
// a space separates alternatives, and an optional last entry tells whether a toggle is on.
type Row = [group: string, id: string, zh: string, en: string, keys: string, run: Run, on?: Run<boolean>]
export const mac = platform.os === 'macos'
export const mono = mac ? 'Menlo' : platform.os === 'windows' ? 'Consolas' : 'monospace'
const defaults = { appearance: 'system' as 'system' | 'light' | 'dark', fontSize: 17, width: 668, sideWidth: 244,
  language: 'system' as 'system' | 'zh' | 'en', showSide: true, autoSave: false, restore: true }
export const prefs = signal(defaults)
const chinese = computed(() => /^zh\b/i.test(prefs().language === 'system' ? locale() : prefs().language))
export const t = (zh: string, en: string) => chinese() ? zh : en
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))
let timer: ReturnType<typeof setTimeout> | undefined
export function persistPreferences() {
  clearTimeout(timer)
  return Storage.setItem('preferences', JSON.stringify(prefs()))
}
// Every change is validated the same way, whether it comes from storage or from Settings.
export function configure(patch: Partial<typeof defaults>, persist = true) {
  const p = { ...prefs(), ...patch }
  if (!['system', 'light', 'dark'].includes(p.appearance)) p.appearance = 'system'
  if (!['system', 'zh', 'en'].includes(p.language)) p.language = 'system'
  Object.assign(p, { fontSize: clamp(p.fontSize, 13, 28), width: clamp(p.width, 520, 1040),
    sideWidth: clamp(p.sideWidth, 188, 390) })
  prefs.set(p)
  setColorScheme(p.appearance)
  clearTimeout(timer)
  if (persist) timer = setTimeout(() => persistPreferences().catch(console.error), 150)
}
export function loadPreferences(raw: string | null) {
  const p: Record<string, unknown> = { ...defaults }
  let saved: Record<string, unknown> = {}
  try { saved = JSON.parse(raw || '{}') ?? {} } catch { /* Damaged settings fall back to the defaults. */ }
  for (const key in p) if (typeof saved[key] === typeof p[key]) p[key] = saved[key]
  configure(p as typeof defaults, false)
}

const rich = (name: string, args?: Record<string, unknown>): Run => w => w.edit(command(name, args))
const native = (c: RichCommand): Run => w => w.edit(c)
const text = (value: string) => ({ type: 'text', text: value })
const code = (language: string, value: string) => ({ type: 'codeBlock', attrs: { language }, content: [text(value)] })
// A block goes in whole at the caret: the paragraph there is split around it.
const block = (node: unknown): Run => w => w.edit(insertContentAt(w.active().editor()?.selection.head, node))
// Dollar signs go around the selection, which stays selected between them. An empty one leaves the caret inside.
const math: Run = w => {
  const { type, anchor = 0, head = 0 } = w.active().editor()?.selection ?? {}, from = Math.min(anchor, head)
  const to = Math.max(anchor, head), marks = [insertContentAt(to, text('$')), insertContentAt(from, text('$'))]
  if (type === 'text') w.edit(chain([...marks, setTextSelection(from + 1, to + 1)]))
}
// Metadata opens the document. The caret goes to its title, or into the metadata that is already there.
const frontMatter: Run = w => {
  const first = w.active().editor()?.nodeAt(0), has = first?.type === 'codeBlock' && !first.attrs?.fenced &&
    /^(?:yaml|toml)$/.test(String(first.attrs?.language))
  w.edit(chain([...(has ? [] : [insertContentAt(0, code('yaml', '---\ntitle: \n---'))]),
    setTextSelection(has ? 5 : 12), scrollIntoView()]))
}
const flip = (key: 'focus' | 'typewriter'): Run => w => w[key].update(on => !on)
export const commands: Row[] = [
  ['file', 'new', '新建', 'New', 'mod+n|mod+n mod+t', w => w.newTab()],
  ['file', 'open', '快速打开…', 'Quick Open…', 'mod+p mod+o', w => w.showPanel('open')],
  ['file', 'openFolder', '打开文件夹…', 'Open Folder…', '', w => w.openFolder()],
  ['file', 'save', '保存', 'Save', 'mod+s', w => w.save()],
  ['file', 'saveAs', '另存为…', 'Save As…', 'mod+shift+s', w => w.save(w.active(), true)],
  ['file', 'versions', '本地版本…', 'Local Versions…', '', w => w.showPanel('versions')],
  ['file', 'compare', '与磁盘文件比较…', 'Compare with Disk…', '', w => w.compare()],
  ['file', 'reload', '从磁盘重新载入', 'Reload from Disk', '', w => w.reload()],
  ['file', 'exportHtml', '导出可打印 HTML…', 'Export Printable HTML…', 'mod+alt+p', w => w.exportFile('html')],
  ['file', 'exportText', '导出纯文本…', 'Export Plain Text…', '', w => w.exportFile('txt')],
  ['file', 'close', '关闭标签页', 'Close Tab', 'mod+w', w => w.close()],
  ['file', 'reopen', '重新打开已关闭文件', 'Reopen Closed File', 'mod+shift+t', w => w.reopen()],
  ['file', 'settings', '设置…', 'Settings…', 'mod+,', w => w.showPanel('settings')],
  ['edit', 'copyMarkdown', '复制为 Markdown', 'Copy as Markdown', 'mod+shift+c', w => w.copyMarkdown()],
  ['edit', 'pastePlain', '粘贴为纯文本', 'Paste as Plain Text', 'mod+shift+v', w => w.pastePlain()],
  ['edit', 'find', '查找', 'Find', 'mod+f', w => w.finder.open()],
  ['edit', 'replace', '查找和替换', 'Find and Replace', 'mod+h|mod+alt+f', w => w.finder.open(true)],
  ['edit', 'findNext', '查找下一个', 'Find Next', 'f3|mod+g', w => w.finder.move(1)],
  ['edit', 'findPrevious', '查找上一个', 'Find Previous', 'shift+f3|mod+shift+g', w => w.finder.move(-1)],
  ['edit', 'findInFolder', '在文件夹中查找…', 'Find in Folder…', 'mod+shift+f', w => w.showPanel('search')],
  ['paragraph', 'paragraph', '正文', 'Paragraph', 'mod+0', rich('setParagraph')],
  ['paragraph', 'moveParagraphUp', '上移段落', 'Move Paragraph Up', 'alt+up|mod+alt+up', w => w.moveParagraph(-1)],
  ['paragraph', 'moveParagraphDown', '下移段落', 'Move Paragraph Down', 'alt+down|mod+alt+down', w => w.moveParagraph(1)],
  ['paragraph', 'duplicateParagraph', '复制段落', 'Duplicate Paragraph', 'alt+shift+down|mod+alt+shift+down',
    w => w.duplicateParagraph()],
  ...[1, 2, 3, 4, 5, 6].map((n): Row =>
    ['paragraph', 'heading' + n, '标题 ' + n, 'Heading ' + n, 'mod+' + n, rich('toggleHeading', { level: n })]),
  ['paragraph', 'quote', '引用', 'Quote', 'mod+shift+q|mod+alt+q', rich('toggleBlockquote')],
  ['paragraph', 'orderedList', '有序列表', 'Ordered List', 'mod+shift+[|mod+alt+o', rich('toggleOrderedList')],
  ['paragraph', 'bulletList', '无序列表', 'Unordered List', 'mod+shift+]|mod+alt+u', rich('toggleBulletList')],
  ['paragraph', 'taskList', '任务列表', 'Task List', 'mod+shift+x', rich('toggleTaskList')],
  ['paragraph', 'codeBlock', '代码块', 'Code Fences', 'mod+shift+k|mod+alt+c', rich('toggleCodeBlock')],
  ['paragraph', 'mathBlock', '公式块', 'Math Block', 'mod+shift+m|mod+alt+b',
    block(code('latex', '$$\nE = mc^2\n$$'))],
  ['paragraph', 'mermaid', 'Mermaid 图表', 'Mermaid Diagram', '',
    block(code('mermaid', 'flowchart LR\n  A[Start] --> B[Finish]'))],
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
  ['view', 'zoomReset', '重置字号', 'Reset Font Size', 'mod+shift+0', w => w.zoomReset()],
]
const groups: Record<string, [string, string]> = { file: ['文件', 'File'], edit: ['编辑', 'Edit'],
  paragraph: ['段落', 'Paragraph'], format: ['格式', 'Format'], table: ['表格', 'Table'], view: ['视图', 'View'] }
// The formatting groups and the plain paste act on the rich editor, and take their keys only while it has the focus.
const editing = ['paragraph', 'format', 'table', 'pastePlain'], divider: MenuItem = { type: 'separator' }
const held = (w: Workspace, row: Row) => w.editing() || !editing.includes(row[0]) && !editing.includes(row[1])
const roles = (...names: string[]) => names.map(role => (role ? { role } : divider) as MenuItem)
export const keysOf = (row: Row, apple = mac) =>
  (row[4].split('|')[+apple] ?? row[4].split('|')[0]).split(' ').filter(Boolean)
export const rowOf = (id: string) => commands.find(row => row[1] === id)!
// A table cell holds one line of text, so the paragraph commands rest while the caret is in a table.
export function run(w: Workspace, id: string) {
  const row = rowOf(id)
  if (row[0] !== 'paragraph' || !w.active().editor()?.isActive('table')) w.invoke(() => row[5](w))
}
// One table feeds the application menu, the overflow and table menus, the palette and the key bindings.
// A formatting key is listed only while the rich editor has the focus, so no menu takes it from another input.
export function menu(w: Workspace, group: string): MenuItem[] {
  return commands.filter(row => row[0] === group).map(row => ({ label: t(row[2], row[3]), when: 'always',
    shortcut: held(w, row) ? keysOf(row)[0] : undefined, checked: row[6]?.(w), onSelect: () => run(w, row[1]) }))
}
export function menus(w: Workspace, application = false): MenuItem[] {
  const edit = roles('undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', '')
  const app = { label: 'TypeDown', submenu: roles('about', '', 'hide', 'hideOthers', 'showAll', 'quit') }
  const list = Object.keys(groups).map(group => ({ label: t(...groups[group]),
    submenu: group === 'edit' ? [...edit, ...menu(w, group)] : menu(w, group) }))
  return application && mac ? [app, ...list] : list
}
export const palette = (w: Workspace): CommandItem[] => commands.map(row => ({ id: row[1], keywords: [row[3]],
  label: t(row[2], row[3]), group: t(...groups[row[0]]), checked: row[6]?.(w), shortcut: keysOf(row)[0] }))
export function installCommands(w: Workspace) {
  const options = { scope: 'app', when: 'always', overFocused: true } as const
  effect(() => { if (w.ready()) Menu.setApplicationMenu(menus(w, true)) })
  // Formatting keys belong to the rich editor only while it has the focus, so other inputs keep their own editing.
  effect(() => {
    const active = commands.filter(row => held(w, row))
    if (!w.ready() || w.panel()) return
    const keys = active.flatMap(row => keysOf(row).map(key => [key, () => run(w, row[1])]))
    return keymap.bind(Object.fromEntries(keys), options)
  })
  effect(() => {
    const back = w.panel() === 'link' ? () => w.showPanel(null) : w.panel() ? undefined :
      w.finder.visible() ? () => w.finder.close() : w.reading() ? () => w.read() :
      w.focus() ? () => w.focus.set(false) : undefined
    if (back) return keymap.bind('escape', back, options)
  })
}
