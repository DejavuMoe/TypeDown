import { keymap } from 'nsh'
import { command, setTextSelection, undo } from 'nsh/base'
import { afterEach, expect, test } from 'nsh/test'
import { commands, configure, keysOf, loadPreferences, menu, menus, palette, prefs, rowOf, run, t } from '../src/commands'
import { removeRecovery } from '../src/disk'
import { createDocument } from '../src/markdown'
import { createWorkspace, type Workspace } from '../src/workspace'

const table = '| A | B |\n| --- | --- |\n| a | b |'
// The command entries of a menu. None of them is a separator.
const entries = (w: Workspace, group?: string) =>
  (group ? menu(w, group) : menus(w)) as { label: string; shortcut?: string; checked?: boolean }[]
let w: Workspace | undefined
// A workspace with one document, the caret or a selection placed in it.
function editing(source = '', anchor?: number, head = anchor) {
  w = createWorkspace()
  if (source) w.openCopy(source)
  const tab = w.active(), editor = tab.editor()!
  if (anchor != null) editor.run(setTextSelection(anchor, head))
  return { w, tab, editor, press: (id: string) => run(w!, id) }
}
afterEach(async () => {
  for (const tab of w?.tabs() ?? []) {
    tab.dispose()
    await removeRecovery(tab.id)
  }
  loadPreferences(null)
})

test('commands have unique ids, unique bindable shortcuts on every platform and bilingual labels', () => {
  expect(new Set(commands.map(row => row[1])).size).toBe(commands.length)
  for (const apple of [false, true]) {
    const native = ['mod+a', 'mod+c', 'mod+v', 'mod+x', 'mod+z', 'mod+shift+z', 'mod+y', apple ? 'mod+q' : 'alt+f4']
    const keys = commands.flatMap(row => keysOf(row, apple))
    expect(new Set([...keys, ...native]).size).toBe(keys.length + native.length)
    for (const key of keys) {
      expect(keymap.label(key)).toBeTruthy()
      // The host of this test decides which of the two key families it can bind.
      if (apple === keymap.label('mod+a').includes('⌘')) keymap.bind(key, () => {})()
    }
    const key = (id: string) => keysOf(rowOf(id), apple)
    expect(key('new')).toEqual(apple ? ['mod+n', 'mod+t'] : ['mod+n'])
    expect(key('open')).toEqual(['mod+p', 'mod+o'])
    expect(key('table')).toEqual([apple ? 'mod+alt+t' : 'mod+t'])
    expect(key('strike')).toEqual([apple ? 'ctrl+shift+`' : 'alt+shift+5'])
    expect(key('findNext')).toEqual([apple ? 'mod+g' : 'f3'])
    expect(key('replace')).toEqual([apple ? 'mod+alt+f' : 'mod+h'])
    expect(key('reopen')).toEqual(['mod+shift+t'])
    expect(key('outline')).toEqual([apple ? 'mod+ctrl+1' : 'mod+shift+1'])
    expect(key('files')).toEqual([apple ? 'mod+ctrl+2' : 'mod+shift+2'])
    expect(key('zoomIn')).toEqual(['mod+shift+='])
    expect(key('zoomOut')).toEqual(['mod+shift+-'])
    expect(key('zoomReset')).toEqual(['mod+shift+0'])
    expect(['heading1', 'heading6', 'paragraph', 'bold', 'link', 'source', 'focus', 'typewriter', 'versions'].map(key))
      .toEqual([['mod+1'], ['mod+6'], ['mod+0'], ['mod+b'], ['mod+k'], ['mod+/'], ['f8'], ['f9'], []])
    expect(['copyMarkdown', 'pastePlain', 'findInFolder', 'footnote', 'underline', 'highlight', 'clearFormat', 'spacing']
      .map(key)).toEqual([['mod+shift+c'], ['mod+shift+v'], ['mod+shift+f'], ['mod+alt+n'], ['mod+u'], ['mod+shift+h'],
      ['mod+\\'], ['mod+alt+s']])
    // ⌥⌘M minimizes every window of a Mac app, and ⌃⌘I is the Mac's customary key for a picture.
    expect(key('math')).toEqual([apple ? 'ctrl+m' : 'mod+alt+m'])
    expect(key('image')).toEqual([apple ? 'mod+ctrl+i' : 'mod+shift+i'])
    expect(['toc', 'frontMatter', 'alignLeft', 'alignCenter', 'alignRight'].flatMap(key)).toEqual([])
  }
  for (const [group, id, zh, en] of commands) {
    expect(['file', 'edit', 'paragraph', 'format', 'table', 'view']).toContain(group)
    expect(/^[a-z][A-Za-z0-9]*$/.test(id) && !!zh.trim() && !!en.trim()).toBe(true)
    expect(/[\u4e00-\u9fff]/.test(zh) && !/[\u4e00-\u9fff]/.test(en)).toBe(true)
  }
})

test('menus and the palette read one table, and formatting keys wait for the editor to have the focus', () => {
  const { w } = editing()
  configure({ language: 'en' }, false)
  expect(entries(w).map(item => item.label)).toEqual(['File', 'Edit', 'Paragraph', 'Format', 'Table', 'View'])
  const key = (id: string) => keysOf(rowOf(id))[0]
  expect(entries(w, 'format').map(item => [item.label, item.shortcut])).toEqual(['Bold', 'Italic', 'Underline',
    'Strikethrough', 'Highlight', 'Inline Code', 'Inline Math', 'Link…', 'Insert Image…', 'Clear Formatting',
    'Add CJK-Latin Spacing'].map(label => [label, undefined]))
  expect(entries(w, 'paragraph').map(item => item.label).slice(-5)).toEqual(['Insert Footnote',
    'Table of Contents', 'Front Matter', 'Horizontal Rule', 'Insert Table'])
  expect(entries(w, 'table').map(item => item.label).slice(-3)).toEqual(['Align Left', 'Align Center', 'Align Right'])
  // A plain paste acts on the document, so its key is left to the other inputs until the editor has the focus.
  expect(entries(w, 'edit').map(item => [item.label, item.shortcut])).toEqual([['Copy as Markdown', 'mod+shift+c'],
    ['Paste as Plain Text', undefined], ['Find', 'mod+f'], ['Find and Replace', key('replace')],
    ['Find Next', key('findNext')], ['Find Previous', key('findPrevious')], ['Find in Folder…', 'mod+shift+f']])
  w.editing.set(true)
  expect(entries(w, 'edit')[1].shortcut).toBe('mod+shift+v')
  expect(entries(w, 'format').map(item => item.shortcut)).toEqual(['mod+b', 'mod+i', 'mod+u', key('strike'),
    'mod+shift+h', 'mod+shift+`', key('math'), 'mod+k', key('image'), 'mod+\\', 'mod+alt+s'])
  expect(entries(w, 'view').find(item => item.label === 'Focus Mode')!.checked).toBe(false)
  run(w, 'focus')
  expect(entries(w, 'view').find(item => item.label === 'Focus Mode')!.checked).toBe(true)
  configure({ language: 'zh' }, false)
  const items = palette(w)
  expect(items.map(item => item.id)).toEqual(commands.map(row => row[1]))
  expect(items.find(item => item.id === 'focus')).toMatchObject({ label: '专注模式', group: '视图', checked: true,
    keywords: ['Focus Mode'], shortcut: 'f8' })
  expect(t('中', 'en')).toBe('中')
})

test('paragraph commands turn the block at the caret into Markdown and back', () => {
  const { tab, press } = editing('文档', 2)
  for (let level = 1; level <= 6; level++) {
    press(`heading${level}`)
    expect(tab.snapshot()).toBe('#'.repeat(level) + ' 文档')
  }
  press('paragraph')
  expect(tab.snapshot()).toBe('文档')
  for (const [id, source] of Object.entries({ quote: '> 文档', orderedList: '1. 文档', bulletList: '- 文档',
    taskList: '- [ ] 文档', codeBlock: '```\n文档\n```' })) {
    press(id)
    expect(tab.snapshot()).toBe(source)
    press(id)
    expect(tab.snapshot()).toBe('文档')
  }
})

test('paragraph movement and duplication keep the caret and use one undo step', () => {
  const { tab, editor, press } = editing('one\n\ntwo\n\nthree', 8)
  press('moveParagraphUp')
  expect(tab.snapshot()).toBe('two\n\none\n\nthree')
  expect(editor.selection.head).toBe(3)
  expect(editor.undoDepth).toBe(1)
  editor.run(undo())
  expect(tab.snapshot()).toBe('one\n\ntwo\n\nthree')

  editor.run(setTextSelection(8))
  press('moveParagraphDown')
  expect(tab.snapshot()).toBe('one\n\nthree\n\ntwo')
  expect(editor.selection.head).toBe(15)
  expect(editor.undoDepth).toBe(1)
  editor.run(undo())
  expect(tab.snapshot()).toBe('one\n\ntwo\n\nthree')

  editor.run(setTextSelection(8))
  press('duplicateParagraph')
  expect(tab.snapshot()).toBe('one\n\ntwo\n\ntwo\n\nthree')
  expect(editor.selection.head).toBe(13)
  expect(editor.undoDepth).toBe(1)
  editor.run(undo())
  expect(tab.snapshot()).toBe('one\n\ntwo\n\nthree')
})

test('marks wrap the selection, a link is checked before it is set, and reading changes nothing', () => {
  for (const [id, source] of Object.entries({ bold: '**文**档', italic: '*文*档', strike: '~~文~~档', code: '`文`档',
    underline: '<u>文</u>档', highlight: '==文==档' })) {
    const { tab, press } = editing('文档', 2, 1)
    press(id)
    expect(tab.snapshot()).toBe(source)
    press(id)
    expect(tab.snapshot()).toBe('文档')
  }
  const { w, tab, editor, press } = editing('文档', 1, 2)
  expect(() => w.link('javascript:alert(1)')).toThrow()
  expect(() => w.link('file:///etc/passwd')).toThrow()
  w.link(' https://example.org/a b ')
  expect(tab.snapshot()).toBe('[文](<https://example.org/a b>)档')
  editor.run(setTextSelection(2))
  w.link('')
  expect(tab.snapshot()).toBe('文档')
  editor.run(setTextSelection(3))
  w.link('notes/next.md')
  expect(tab.snapshot()).toBe('文档[notes/next.md](notes/next.md)')
  w.read()
  press('bold')
  press('heading1')
  expect(tab.snapshot()).toBe('文档[notes/next.md](notes/next.md)')
})

test('inline math goes around the selection, and clearing takes every mark off it in one step', () => {
  const { tab, editor, press } = editing('文档 x^2 尾', 7, 4)
  press('math')
  expect(tab.snapshot()).toBe('文档 $x^2$ 尾')
  expect(editor.selection).toMatchObject({ anchor: 5, head: 8 })
  editor.run(undo())
  expect(tab.snapshot()).toBe('文档 x^2 尾')
  const empty = editing('文档', 3)
  empty.press('math')
  expect(empty.tab.snapshot()).toBe('文档$$')
  expect(empty.editor.selection.head).toBe(4)
  empty.editor.insertContent('a_1')
  expect(empty.tab.snapshot()).toBe('文档$a_1$')
  const styled = editing('**粗*斜* ==亮==** <u>线</u> `码` [链](https://example.com) 尾')
  styled.editor.run(command('selectAll'))
  styled.press('clearFormat')
  expect(styled.tab.snapshot()).toBe('粗斜 亮 线 码 链 尾')
  styled.editor.run(undo())
  expect(styled.tab.snapshot()).toBe('**粗*斜* ==亮==** <u>线</u> `码` [链](https://example.com) 尾')
})

test('a footnote takes the first free number, and its note leads back to its mark', () => {
  const source = '正文[^1]与[^3]。\n\n[^1]: 一\n\n[^3]: 三'
  const { w, tab, editor, press } = editing(source, 3)
  press('footnote')
  w.changed(tab)
  expect(tab.snapshot()).toBe('正文[^2][^1]与[^3]。\n\n[^1]: 一\n\n[^3]: 三\n\n[^2]: ')
  // The caret waits at the end of the new note. From there the command goes back to the mark.
  editor.insertContent('二')
  w.changed(tab)
  expect(tab.snapshot().endsWith('[^2]: 二')).toBe(true)
  press('footnote')
  expect(editor.selection.head).toBe(7)
  expect(tab.snapshot().endsWith('[^2]: 二')).toBe(true)
  // One undo takes the mark and its note away together.
  editor.run(undo())
  editor.run(undo())
  expect(tab.snapshot()).toBe(source)
  // A note nothing refers to has nowhere to go back to, and a block of code takes no footnote.
  const orphan = editing('正文\n\n[^9]: 孤\n\n```\ncode\n```', 8)
  orphan.press('footnote')
  expect(orphan.editor.selection.head).toBe(8)
  orphan.editor.run(setTextSelection(16))
  orphan.press('footnote')
  expect(orphan.tab.snapshot()).toBe('正文\n\n[^9]: 孤\n\n```\ncode\n```')
  expect(orphan.editor.undoDepth).toBe(0)
})

test('a contents marker goes in as its own block, and metadata opens the document once', () => {
  const { tab, editor, press } = editing('\n\n# 标题\n\n正文', 6)
  press('toc')
  expect(tab.snapshot()).toBe('\n\n# 标题\n\n正\n\n[TOC]\n\n文')
  expect(editor.doc.content![2]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: '[TOC]' }] })
  press('frontMatter')
  expect(tab.snapshot()).toBe('---\ntitle: \n---\n\n# 标题\n\n正\n\n[TOC]\n\n文')
  expect(editor.selection.head).toBe(12)
  editor.insertContent('山')
  editor.run(setTextSelection(30))
  press('frontMatter')
  expect(editor.selection.head).toBe(5)
  expect(tab.snapshot()).toBe('---\ntitle: 山\n---\n\n# 标题\n\n正\n\n[TOC]\n\n文')
  // Taken back, the document opens with its own blank lines again.
  while (editor.undoDepth) editor.run(undo())
  expect(tab.snapshot()).toBe('\n\n# 标题\n\n正文')
  // Metadata the file came with is kept as it is, TOML as well, and a fence that merely says yaml is no metadata.
  for (const [source, caret] of [['+++\ntitle = "x"\n+++\n\n正文', 5], ['```yaml\na: 1\n```', 12]] as const) {
    const made = editing(source, source.length)
    made.press('frontMatter')
    expect(made.editor.selection.head).toBe(caret)
    expect(made.tab.snapshot().startsWith('---\ntitle: \n---\n\n')).toBe(caret === 12)
  }
})

test('column alignment is written in the delimiter row, for every cell of the column of the caret', () => {
  const { tab, editor, press } = editing(table, 4)
  press('alignCenter')
  expect(tab.snapshot()).toBe('| A | B |\n| :---: | --- |\n| a | b |')
  expect(createDocument(tab.snapshot()).editor.doc.content).toEqual(editor.doc.content)
  editor.run(undo())
  expect(tab.snapshot()).toBe(table)
  // The caret is in the second row now, in the cell under B.
  editor.run(setTextSelection(20))
  press('alignRight')
  expect(tab.snapshot()).toBe('| A | B |\n| --- | ---: |\n| a | b |')
  press('alignLeft')
  expect(tab.snapshot()).toBe('| A | B |\n| --- | :--- |\n| a | b |')
  const outside = editing('文档', 2)
  outside.press('alignCenter')
  expect(outside.tab.snapshot()).toBe('文档')
  expect(outside.editor.undoDepth).toBe(0)
})

test('inserted blocks are isolated, and table commands act on the row and column of the caret', () => {
  const { tab, editor, press } = editing('文档', 2)
  press('mathBlock')
  expect(tab.snapshot()).toBe('文\n\n$$\nE = mc^2\n$$\n\n档')
  press('mermaid')
  expect(tab.snapshot()).toContain('$$\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```\n\n档')
  const grid = editing(table, 4)
  for (const id of ['heading2', 'quote', 'bulletList', 'codeBlock', 'mathBlock', 'mermaid', 'rule', 'table']) grid.press(id)
  expect(grid.tab.snapshot()).toBe(table)
  for (const id of ['addRowAfter', 'addColumnAfter', 'addRowBefore', 'addColumnBefore']) grid.press(id)
  expect(grid.tab.snapshot().split('\n').map(line => line.split('|').length - 2)).toEqual([4, 4, 4, 4, 4])
  for (const id of ['deleteRow', 'deleteColumn']) grid.press(id)
  expect(grid.tab.snapshot().split('\n').length).toBe(4)
  grid.press('deleteTable')
  expect(grid.tab.snapshot()).toBe('')
  const empty = editing()
  empty.press('table')
  expect(empty.tab.snapshot().split('\n').map(line => line.split('|').length - 2)).toEqual([3, 3, 3, 3])
  empty.press('rule')
  expect(empty.editor.undoDepth).toBeGreaterThan(0)
  expect(editor.isEditable).toBe(true)
})

test('settings are validated the same way from storage and from the panel', () => {
  loadPreferences('{"fontSize":99,"width":100,"sideWidth":"wide","appearance":"neon","language":"en","autoSave":true}')
  expect(prefs()).toEqual({ appearance: 'system', language: 'en', fontSize: 28, width: 520, sideWidth: 244, showSide: true,
    autoSave: true, restore: true })
  configure({ sideWidth: 9999, fontSize: 1, width: 5000, language: 'tlh' as 'en' }, false)
  expect(prefs()).toMatchObject({ sideWidth: 390, fontSize: 13, width: 1040, language: 'system' })
  for (const damaged of ['{', 'null', '[]', '']) {
    loadPreferences(damaged)
    expect(prefs()).toMatchObject({ fontSize: 17, width: 668, sideWidth: 244, autoSave: false, restore: true })
  }
})
