import { lstat, readFile, readdir } from 'fs/promises'
import { dirname, join, resolve } from 'path'
import process from 'process'
import { keymap } from 'nsh'
import { command, setNodeAttribute, setNodeSelection, setTextSelection, undo } from 'nsh/base'
import { afterEach, expect, test } from 'nsh/test'
import { NSH_VERSION, PREFERENCES_IMPORT_LIMIT, PREFERENCES_SCHEMA, bodyFont, canonical, commands, configure,
  defaultKeys, exportPreferencesJson, externalCommandId, fileMenu, follows, friendlyError, insertBlock, keysOf,
  loadPreferences, mac, menu, menuGroups, menus, openMenu, ownerOf, palette, paperMenu, parsePreferencesJson, prefs,
  recording, reserved, resetShortcut, rowOf, run, setShortcut, slashMatches, t, tableMenu, uiFont, windows,
  type Item } from '../src/commands'
import { BODY, SERIF, fontFor, fontPresets, presetOf, systemStackFor } from '../src/fonts'
import { removeRecovery } from '../src/disk'
import { icons } from '../src/icons'
import { createDocument } from '../src/markdown'; import { findNote } from '../src/notes'
import { orderShortcuts, shortcutGroupOf, shortcutVisible, splitKeyLabel } from '../src/preferences'
import { clipboardUrl, createWorkspace, type Workspace } from '../src/workspace'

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

test('a press on a link follows it with ⌘ on a Mac and Ctrl elsewhere, and with nothing else held', () => {
  const none = { platform: false, control: false, shift: false, alt: false }
  const by = (held: Partial<typeof none>) => [follows({ ...none, ...held }, true), follows({ ...none, ...held }, false)]
  expect([by({}), by({ platform: true }), by({ control: true })]).toEqual([[false, false], [true, false], [false, true]])
  for (const more of [{ shift: true }, { alt: true }])
    expect([by(more), by({ platform: true, control: true, ...more })]).toEqual([[false, false], [false, false]])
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
    expect([key('open'), key('openFile'), key('openFolder')]).toEqual([['mod+p'], ['mod+o'], []])
    expect(key('table')).toEqual([apple ? 'mod+alt+t' : 'mod+t'])
    expect(key('strike')).toEqual([apple ? 'ctrl+shift+`' : 'alt+shift+5'])
    expect(key('findNext')).toEqual([apple ? 'mod+g' : 'f3'])
    expect(key('replace')).toEqual([apple ? 'mod+alt+f' : 'mod+h'])
    // The low-frequency actions are left to the menu and the Command Palette: no default keys.
    for (const id of ['reopen', 'exportPdf', 'exportPng', 'exportHtml', 'exportText', 'exportOther', 'versions', 'compare', 'reload',
      'closeFolder', 'zoomReset', 'copyMarkdown', 'duplicateParagraph', 'footnote', 'spacing', 'math'])
      expect([id, key(id)]).toEqual([id, []])
    for (const id of ['save', 'saveAs', 'find', 'bold', 'italic', 'underline', 'link', 'source', 'focus', 'typewriter',
      'palette', 'heading1', 'heading6', 'paragraph', 'quote', 'codeBlock', 'mathBlock'])
      expect([id, key(id).length > 0]).toEqual([id, true])
    expect([key('settings'), key('close'), key('nextTab')]).toEqual([['mod+,'], ['mod+w'], ['ctrl+tab']])
    // The files at the left and the outline at the right fold on their own.
    expect([key('sidebar'), key('outline')]).toEqual([['mod+shift+l'], ['mod+shift+o']])
    expect(commands.some(row => row[1] === 'files')).toBe(false)
    expect(key('zoomIn')).toEqual(['mod+shift+='])
    expect(key('zoomOut')).toEqual(['mod+shift+-'])
    expect(['heading1', 'heading6', 'paragraph', 'bold', 'link', 'source', 'focus', 'typewriter', 'versions'].map(key))
      .toEqual([['mod+1'], ['mod+6'], ['mod+0'], ['mod+b'], ['mod+k'], ['mod+/'], ['f8'], ['f9'], []])
    expect(['pastePlain', 'findInFolder', 'underline', 'highlight', 'clearFormat'].map(key)).toEqual([
      ['mod+shift+v'], ['mod+shift+f'], ['mod+u'], ['mod+shift+h'], ['mod+\\']])
    // ⌃⌘I is the Mac's customary key for a picture.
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
  expect(entries(w).map(item => item.label)).toEqual(['File', 'Edit', 'Paragraph', 'Format', 'View'])
  // macOS application menu holds About TypeDown, Check for Updates…, and Preferences… (removed from File),
  // while Paragraph includes a nested Table submenu.
  const macMenus = menus(w, true, true) as { label?: string; submenu?: ({ type?: string; label?: string; role?: string; shortcut?: string; disabled?: boolean; onSelect?: () => void; submenu?: unknown[] })[] }[]
  expect(macMenus.map(item => item.label)).toEqual(['TypeDown', 'File', 'Edit', 'Paragraph', 'Format', 'View'])
  const appMenu = macMenus[0].submenu!
  expect(appMenu.map(item => item.type === 'separator' ? null : item.label ?? item.role)).toEqual([
    'About TypeDown', 'Check for Updates…', null, 'Preferences…', null, 'hide', 'hideOthers', 'showAll', null, 'quit'])
  expect(appMenu.find(item => item.label === 'Preferences…')?.shortcut).toBe('mod+,')
  appMenu.find(item => item.label === 'About TypeDown')!.onSelect?.()
  expect(w.settings()).toBe('about')
  appMenu.find(item => item.label === 'Check for Updates…')!.onSelect?.()
  expect(w.settings()).toBe('updates')
  w.showSettings(null)
  const fileMenuItems = menu(w, 'file') as { type?: string; label?: string }[]
  expect(fileMenuItems.some(item => item.label === 'Preferences…')).toBe(false)
  expect(fileMenuItems.map(item => item.type === 'separator' ? null : item.label)).toEqual([
    'New', 'Open File…', 'Quick Open…', 'Save', 'Save As…', 'Close Document', 'Reopen Closed Document', null,
    'Open Folder…', 'Close Folder', null,
    'Local Versions…', 'Compare with Disk…', 'Reload from Disk', null,
    'Export PDF…', 'Export Long Image (PNG)…', 'Export Printable HTML…', 'Export Plain Text…', 'Export Other…'])
  const paraMenu = macMenus.find(item => item.label === 'Paragraph')!.submenu!
  expect(paraMenu.at(-2)?.type).toBe('separator')
  expect(paraMenu.at(-1)?.label).toBe('Table')
  const key = (id: string) => keysOf(rowOf(id))[0]
  expect(entries(w, 'format').map(item => [item.label, item.shortcut])).toEqual(['Bold', 'Italic', 'Underline',
    'Strikethrough', 'Highlight', 'Inline Code', 'Inline Math', 'Link…', 'Insert Image…', 'Clear Formatting',
    'Add CJK-Latin Spacing'].map(label => [label, undefined]))
  expect(entries(w, 'paragraph').map(item => item.label).slice(-5)).toEqual(['Insert Footnote',
    'Table of Contents', 'Front Matter', 'Horizontal Rule', 'Insert Table'])
  expect(entries(w, 'table').map(item => item.label).slice(-3)).toEqual(['Align Left', 'Align Center', 'Align Right'])
  // A plain paste acts on the document, so its key is left to the other inputs until the editor has the focus.
  expect(entries(w, 'edit').map(item => [item.label, item.shortcut])).toEqual([['Copy as Markdown', undefined],
    ['Copy for AI Context', undefined], ['Paste as Plain Text', undefined], ['Find', 'mod+f'],
    ['Find and Replace', key('replace')], ['Find Next', key('findNext')], ['Find Previous', key('findPrevious')],
    ['Find in Folder…', 'mod+shift+f']])
  w.editing.set(true)
  expect(entries(w, 'edit')[2].shortcut).toBe('mod+shift+v')
  expect(entries(w, 'format').map(item => item.shortcut)).toEqual(['mod+b', 'mod+i', 'mod+u', key('strike'),
    'mod+shift+h', 'mod+shift+`', undefined, 'mod+k', key('image'), 'mod+\\', undefined])
  expect(entries(w, 'view').find(item => item.label === 'Focus Mode')!.checked).toBe(false)
  run(w, 'focus')
  expect(entries(w, 'view').find(item => item.label === 'Focus Mode')!.checked).toBe(true)
  configure({ language: 'zh' }, false)
  const items = palette(w)
  // The palette leaves out what shapes the text under the caret: the menu, the selection's bar and the keys have it.
  // Preferences stays searchable in the Command Palette even after leaving the File menu.
  expect(items.map(item => item.id)).toEqual(commands.filter(row => !['paragraph', 'format', 'table'].includes(row[0]))
    .map(row => row[1]))
  expect(items.some(item => item.id === 'settings')).toBe(true)
  expect(['bold', 'heading1', 'tableRowAfter'].filter(id => items.some(item => item.id === id))).toEqual([])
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

test('marks wrap the selection, and a link is checked before it is set', () => {
  for (const [id, source] of Object.entries({ bold: '**文**档', italic: '*文*档', strike: '~~文~~档', code: '`文`档',
    underline: '<u>文</u>档', highlight: '==文==档' })) {
    const { tab, press } = editing('文档', 2, 1)
    press(id)
    expect(tab.snapshot()).toBe(source)
    press(id)
    expect(tab.snapshot()).toBe('文档')
  }
  const { w, tab, editor } = editing('文档', 1, 2)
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
})

test('a link edited while its Markdown is showing keeps the new address and undoes in one step', () => {
  const original = '前文 [**TypeDown**](https://old.example) 后文'
  const { w, tab, editor } = editing(original, 7)
  const view = tab.view(); if (view.kind !== 'rich') throw Error('Expected the page')
  const { syntax } = view.doc
  syntax.sync()
  w.showPanel('link')
  // A selection update can show the old address again while the card is open.
  syntax.sync()
  expect(syntax.shown()).toBe(true)
  w.link('https://new.example')
  editor.run(setTextSelection(1))
  syntax.sync()
  expect(tab.snapshot()).toBe('前文 [**TypeDown**](https://new.example) 后文')
  expect(editor.undoDepth).toBe(1)
  editor.run(undo())
  expect(tab.snapshot()).toBe(original)
})

test('#173/#146 clipboardUrl validates links, Rich-Mode insertLink opens LinkCard with prefill, and Source Mode inserts inline', async () => {
  for (const good of ['https://example.com', '  http://localhost:3000/a?b=1#c  ', 'mailto:hi@example.com',
    './guide.md', '../assets/doc.md#top', '/docs/manual', '#标题', 'notes/next.md', 'readme.md']) {
    expect([good, clipboardUrl(good)]).toEqual([good, good.trim()])
  }
  for (const bad of ['', '   ', 'hello world', 'TypeDown', 'foo.bar', '1/2', 'javascript:alert(1)',
    'file:///etc/passwd', '//evil.example', 'https://a.com\nhttps://b.com']) {
    expect([bad, clipboardUrl(bad)]).toEqual([bad, ''])
  }

  // Rich mode: selection + valid clipboard URL opens LinkCard in morph mode with clipboard URL prefilled.
  let clip = 'https://typedown.wz.io'
  w = createWorkspace({ readClipboard: async () => clip })
  w.openCopy('前文 山湖 后文')
  const tab = w.active(), editor = tab.editor()!
  editor.run(setTextSelection(4, 6))
  await w.insertLink()
  expect([w.panel(), w.linkOrigin(), w.linkFromBar(), w.linkPrefill()])
    .toEqual(['link', 'keyboard', true, 'https://typedown.wz.io'])
  w.link(w.linkPrefill()!)
  expect([w.panel(), tab.snapshot()]).toEqual([null, '前文 [山湖](https://typedown.wz.io) 后文'])
  editor.run(undo())
  expect(tab.snapshot()).toBe('前文 山湖 后文')

  // Rich mode: selection + non-URL clipboard opens LinkCard with empty prefill.
  clip = 'ordinary words'
  editor.run(setTextSelection(4, 6))
  await w.insertLink()
  expect([w.panel(), w.linkFromBar(), w.linkPrefill()]).toEqual(['link', true, undefined])
  w.showPanel(null)

  // Rich mode: Reading Mode blocks insertLink.
  w.toggleReading()
  editor.run(setTextSelection(4, 6))
  await w.insertLink()
  expect([w.panel(), tab.snapshot()]).toEqual([null, '前文 山湖 后文'])
  w.toggleReading()

  // Source mode: selection with URL, selection without URL, collapsed `[]()`, and fenced code block guard.
  w.toggleSource()
  const src = tab.view(); if (src.kind !== 'source') throw Error('Expected source mode')
  clip = 'https://example.org'
  src.selections = [{ anchor: { line: 0, column: 3 }, head: { line: 0, column: 5 } }]
  await w.insertLink()
  expect(src.text).toBe('前文 [山湖](https://example.org) 后文')
  expect(src.selections).toEqual([{ anchor: { line: 0, column: 8 }, head: { line: 0, column: 27 } }])
  // Collapsed caret inserts `[]()` with caret inside `[]`.
  src.selections = [{ anchor: { line: 0, column: 0 }, head: { line: 0, column: 0 } }]
  await w.insertLink()
  expect(src.text.startsWith('[]()前文')).toBe(true)
  expect(src.selections).toEqual([{ anchor: { line: 0, column: 1 }, head: { line: 0, column: 1 } }])
  // Inside a fenced code block in Source Mode: disabled.
  src.text = '```ts\nconst x = 1\n```\n'
  src.selections = [{ anchor: { line: 1, column: 0 }, head: { line: 1, column: 5 } }]
  await w.insertLink()
  expect(src.text).toBe('```ts\nconst x = 1\n```\n')
})

test('inline math turns the selection into a formula, and clearing takes every mark off it in one step', () => {
  const { tab, editor, press } = editing('文档 x^2 尾', 7, 4)
  press('math')
  expect(tab.snapshot()).toBe('文档 $x^2$ 尾')
  expect(editor.nodeAt(4)).toMatchObject({ type: 'mathInline', attrs: { tex: 'x^2' } })
  expect(editor.selection).toMatchObject({ anchor: 5, head: 5 })
  editor.run(undo())
  expect(tab.snapshot()).toBe('文档 x^2 尾')
  // Without a selection the formula goes in empty, and its TeX is written in the editor it opens.
  const empty = editing('文档', 3)
  empty.press('math')
  expect(empty.editor.nodeAt(3)).toMatchObject({ type: 'mathInline', attrs: { tex: '' } })
  // Until it has TeX it writes nothing, and nothing turns into text when the file is read again.
  expect(empty.tab.snapshot()).toBe('文档')
  empty.editor.run(setNodeAttribute(3, 'tex', 'a_1'))
  expect(empty.tab.snapshot()).toBe('文档$a_1$')
  const code = editing('`x^2`', 2, 4)
  code.press('math')
  expect(code.tab.snapshot()).toBe('`x^2`')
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
  expect(tab.snapshot()).toBe('正文[^2][^1]与[^3]。\n\n[^1]: 一\n\n[^3]: 三\n\n[^2]:')
  // The reference is an atom of the line and the note one of the page, at its end.
  expect(editor.doc.content![0].content![1]).toMatchObject({ type: 'footnoteRef', attrs: { label: '2' } })
  const note = findNote(editor.doc, '2')!
  expect(editor.nodeAt(note.pos)).toMatchObject({ type: 'footnoteDef', attrs: { label: '2', text: '' } })
  // What is typed in the note goes in as its text. From the note the command goes back to the mark.
  editor.run(setNodeAttribute(note.pos, 'text', '二'))
  w.changed(tab)
  expect(tab.snapshot().endsWith('[^2]: 二')).toBe(true)
  editor.run(setNodeSelection(note.pos))
  press('footnote')
  expect(editor.selection.head).toBe(4)
  expect(tab.snapshot().endsWith('[^2]: 二')).toBe(true)
  // One undo takes the mark and its note away together.
  editor.run(undo())
  editor.run(undo())
  expect(tab.snapshot()).toBe(source)
  // A note nothing refers to has nowhere to go back to, and a block of code takes no footnote.
  const orphan = editing('正文\n\n[^9]: 孤\n\n\`\`\`\ncode\n\`\`\`', 2)
  orphan.editor.run(setNodeSelection(4))
  orphan.press('footnote')
  expect(orphan.editor.selection).toMatchObject({ type: 'node', anchor: 4 })
  orphan.editor.run(setTextSelection(8))
  orphan.press('footnote')
  expect(orphan.tab.snapshot()).toBe('正文\n\n[^9]: 孤\n\n\`\`\`\ncode\n\`\`\`')
  expect(orphan.editor.undoDepth).toBe(0)
})

test('a contents marker goes in as its own block, and metadata opens the document once', () => {
  // The two empty lines at the start are an empty line of the page.
  const { tab, editor, press } = editing('\n\n# 标题\n\n正文', 8)
  press('toc')
  // It goes in after the paragraph the caret is in, which stays whole.
  expect(tab.snapshot()).toBe('\n\n# 标题\n\n正文\n\n[TOC]')
  expect(editor.doc.content![3]).toMatchObject({ type: 'toc', attrs: { source: '[TOC]' } })
  press('frontMatter')
  expect(tab.snapshot()).toBe('---\ntitle: \n---\n\n\n\n# 标题\n\n正文\n\n[TOC]')
  expect(editor.doc.content![0]).toMatchObject({ type: 'frontmatter', attrs: { source: '---\ntitle: \n---' } })
  editor.run(setNodeAttribute(0, 'source', '---\ntitle: 山\n---'))
  editor.run(setTextSelection(4))
  press('frontMatter')
  expect(editor.selection).toMatchObject({ type: 'node', anchor: 0 })
  expect(tab.snapshot()).toBe('---\ntitle: 山\n---\n\n\n\n# 标题\n\n正文\n\n[TOC]')
  // Taken back, the document opens with its own blank lines again.
  while (editor.undoDepth) editor.run(undo())
  expect(tab.snapshot()).toBe('\n\n# 标题\n\n正文')
  // Metadata the file came with is kept as it is, TOML as well, and a fence that merely says yaml is no metadata.
  for (const [source, made] of [['+++\ntitle = "x"\n+++\n\n正文', false], ['\`\`\`yaml\na: 1\n\`\`\`', true]] as const) {
    const doc = editing(source, 3)
    doc.press('frontMatter')
    expect(doc.editor.doc.content![0].type).toBe('frontmatter')
    expect(doc.tab.snapshot().startsWith('---\ntitle: \n---\n\n')).toBe(made)
    expect(doc.tab.snapshot().endsWith(source)).toBe(true)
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
  // A card goes in after the block of the caret, which keeps its text whole, or in place of an empty line.
  const { tab, editor, press } = editing('文档\n\n尾', 2)
  press('mathBlock')
  expect(tab.snapshot()).toBe('文档\n\n$$\nE = mc^2\n$$\n\n尾')
  editor.run(setTextSelection(2))
  press('mermaid')
  expect(tab.snapshot()).toBe('文档\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```\n\n$$\nE = mc^2\n$$\n\n尾')
  editor.run(undo())
  expect(tab.snapshot()).toBe('文档\n\n$$\nE = mc^2\n$$\n\n尾')
  const blank = editing('文档\n\n尾', 3)
  blank.editor.run(command('splitBlock'))
  expect(blank.editor.doc.content!.map(n => n.type)).toEqual(['paragraph', 'paragraph', 'paragraph'])
  blank.press('mathBlock')
  expect(blank.editor.doc.content!.map(n => n.type)).toEqual(['paragraph', 'mathBlock', 'paragraph'])
  expect(blank.tab.snapshot()).toBe('文档\n\n$$\nE = mc^2\n$$\n\n尾')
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
  loadPreferences('{"fontSize":99,"width":100,"sideWidth":"wide","appearance":"neon","language":"en","autoSave":true,' +
    '"lineHeight":3,"restore":false,"exportAsk":false,"embedImages":"always","imageTheme":"paper","keymap":{"bold":"Ctrl+Shift+J","italic":"","nope":"f2",' +
    '"save":7,"find":"mod+q","code":"hyper+k","underline":"u"},"headingFont":"SimSun","monoFont":"Fira;}Code",' +
    '"uiFont":"SimSun","bodyFont":7,"exportFontMode":"other","exportEditorialGround":"grey","exportSocialPalette":"neon",' +
    '"exportSocialLayout":"grid","lastExporter":"bad/id","showAllFiles":"yes","imageStore":"cloud","imageUploader":"ftp","imageAutoUpload":"yes","pailUrlKind":"raw","pailConflict":"boom","returnKey":"tab","whenClosed":"nap","updateEvery":"hour","updateSource":"cdn"}')
  expect(prefs()).toEqual({ appearance: 'system', language: 'en', fontSize: 28, followWindow: false, width: 520, sideWidth: 244,
    railWidth: 232, showFiles: true, showOutline: true, autoSave: true, lineHeight: 2.2, remoteImages: true, reading: false,
    showHidden: false,
    keymap: { bold: mac ? 'ctrl+shift+j' : 'mod+shift+j', italic: '' }, systemLight: 'light', exportTemplate: 'editorial',
    exportDpi: 216, exportPageSize: 'a4', exportLongScale: 2, exportHeaderFooter: true,
    exportFontMode: 'template', exportEditorialGround: 'parchment', exportSocialPalette: 'parchment', exportSocialLayout: 'long',
    uiFont: '', bodyFont: '', monoFont: 'Fira Code', ownUi: '', ownBody: '', ownMono: 'Fira Code', showAllFiles: false, imageStore: 'assets',
    returnKey: 'paragraph', checkUpdates: false,
    updateEvery: 'week', updateChecked: 0, updateSource: 'mirror', skippedUpdate: '', log: false, exporters: [], lastExporter: '',
    imageUploader: 'none', imageAutoUpload: false, pailBucket: '', pailPrefix: '', pailAccount: '', pailUrlKind: '', pailConflict: '',
    customUpload: {
      preset: '', url: '', method: 'POST', bodyMode: 'multipart', fileField: 'file', headers: [], formFields: [],
      jsonTemplate: '{"file":"{base64}","filename":"{filename}"}', responseMode: 'json', responsePath: 'data.url || url',
      urlTemplate: '', urlPrefix: '',
    } })
  // Where a note's pictures go is one of the four places, and anything else is `assets`.
  loadPreferences('{"imageStore":"sibling"}')
  expect(prefs().imageStore).toBe('sibling')
  loadPreferences('{"imageStore":"original"}')
  expect(prefs().imageStore).toBe('original')
  // Switches that left Preferences are gone from the settings, so an old file cannot bring them back.
  for (const gone of ['restore', 'exportAsk', 'embedImages', 'imageTheme', 'headingFont', 'openLinks', 'whenClosed'])
    expect(gone in prefs()).toBe(false)
  // Legacy storage and imported preference backups containing `whenClosed: "tray"` load cleanly without error.
  loadPreferences('{"whenClosed":"tray","autoSave":true}')
  expect([prefs().autoSave, 'whenClosed' in prefs()]).toEqual([true, false])
  const imported = parsePreferencesJson(JSON.stringify({
    app: 'TypeDown', schema: PREFERENCES_SCHEMA, preferences: { whenClosed: 'tray', autoSave: true, fontSize: 19 },
  }))
  expect([imported.autoSave, imported.fontSize, 'whenClosed' in imported]).toEqual([true, 19, false])
  expect(exportPreferencesJson()).not.toContain('whenClosed')
  // The new papers, five templates and export prefs are checked the same way: invalid values fall back.
  loadPreferences('{"appearance":"kami","systemLight":"kami","exportTemplate":"report","exportFontMode":"editor",' +
    '"exportEditorialGround":"white","exportSocialPalette":"ink","exportSocialLayout":"cards","lastExporter":"pandoc-docx"}')
  expect([prefs().appearance, prefs().systemLight, prefs().exportTemplate, prefs().exportFontMode,
    prefs().exportEditorialGround, prefs().exportSocialPalette, prefs().exportSocialLayout, prefs().lastExporter])
    .toEqual(['kami', 'kami', 'report', 'editor', 'white', 'ink', 'cards', 'pandoc-docx'])
  loadPreferences('{"appearance":"washi","systemLight":"dark","exportTemplate":"poster"}')
  expect([prefs().appearance, prefs().systemLight, prefs().exportTemplate]).toEqual(['system', 'light',
    'editorial'])
  // The one sidebar of 0.1.7 becomes the files', legacy openLinks is ignored cleanly, and non-boolean switches keep defaults.
  loadPreferences('{"showSide":false,"remoteImages":"no","openLinks":false,"showHidden":1}')
  expect([prefs().showFiles, prefs().showOutline, prefs().remoteImages, prefs().showHidden])
    .toEqual([false, true, true, false])
  expect('openLinks' in prefs()).toBe(false)
  expect('showSide' in prefs()).toBe(false)
  loadPreferences('{"showSide":false,"showFiles":true}')
  expect(prefs().showFiles).toBe(true)
  configure({ sideWidth: 9999, railWidth: 9999, fontSize: 1, width: 5000, language: 'tlh' as 'en', lineHeight: 1.234,
    keymap: [] as unknown as Record<string, string> }, false)
  expect(prefs()).toMatchObject({ sideWidth: 520, railWidth: 480, fontSize: 13, width: 1040, language: 'system', lineHeight: 1.4,
    keymap: {} })
  configure({ lineHeight: 1.904 }, false)
  expect(prefs().lineHeight).toBe(1.9)
  // The width of before 0.1.27: the one it started with now follows the window, and any other stays as it was chosen.
  const widths = ['{}', '{"width":668}', '{"width":700}', '{"width":560}', '{"width":668,"followWindow":false}',
    '{"width":960,"followWindow":true}'].map(raw => { loadPreferences(raw); return [prefs().followWindow, prefs().width] })
  expect(widths).toEqual([[true, 668], [true, 668], [false, 700], [false, 560], [false, 668], [true, 960]])
  for (const damaged of ['{', 'null', '[]', '', '{"keymap":"mod+b"}']) {
    loadPreferences(damaged)
    expect(prefs()).toMatchObject({ fontSize: 17, width: 668, followWindow: true, sideWidth: 244, autoSave: false,
      lineHeight: 1.72, keymap: {} })
  }
})

test('a shortcut chosen in Preferences stands in for the default, takes its key from whoever had it, and resets', () => {
  const { w } = editing('文档', 2)
  configure({ language: 'en' }, false)
  const keys = (id: string) => keysOf(rowOf(id))
  // One spelling for each keystroke: the same keys named another way compare equal.
  expect(['Cmd+Shift+K', 'shift+command+k', 'Meta+Shift+k', 'mod+shift+k'].map(canonical))
    .toEqual(Array(4).fill('mod+shift+k'))
  expect([canonical('Shift+Ctrl+Option+Plus'), canonical('alt+esc'), canonical('ctrl+tab')]).toEqual([
    mac ? 'ctrl+alt+shift+=' : 'mod+alt+shift+=', 'alt+escape', mac ? 'ctrl+tab' : 'mod+tab'])
  // Who holds a keystroke: a command, which can give it up, or the system, which keeps it.
  expect(ownerOf('mod+b')).toEqual({ id: 'bold', label: 'Bold' })
  expect(ownerOf('mod+b', 'bold')).toBeUndefined()
  expect(ownerOf('mod+shift+p')).toEqual({ id: 'palette', label: 'Command Palette' })
  expect(ownerOf('mod+z')).toEqual({ id: 'undo', label: 'Undo', fixed: true })
  expect(reserved.map(key => ownerOf(key)?.fixed)).toEqual(reserved.map(() => true))
  expect(ownerOf('mod+shift+j')).toBeUndefined()
  // A new key frees the old one, and a key taken from italic leaves italic with none.
  setShortcut('bold', 'Mod+Shift+J')
  expect([keys('bold'), prefs().keymap, ownerOf('mod+b')]).toEqual([['mod+shift+j'], { bold: 'mod+shift+j' }, undefined])
  setShortcut('bold', 'mod+i')
  expect([keys('bold'), keys('italic'), prefs().keymap]).toEqual([['mod+i'], [], { bold: 'mod+i', italic: '' }])
  // The menus, the palette and the menu bar say the keys in effect.
  w.editing.set(true)
  const format = paperMenu(w, 'format').filter(Boolean) as NonNullable<Item>[]
  expect([format[0].keys, format.find(item => item.id === 'italic')!.keys]).toEqual(['mod+i', undefined])
  expect(entries(w, 'format')[0].shortcut).toBe('mod+i')
  // A command with several keys keeps the others when one is taken.
  const [first, second] = keys('new'); setShortcut('palette', second ?? 'mod+o')
  expect([keys('new'), keys('palette')]).toEqual([[first], [second ?? 'mod+o']])
  // A cleared command has no key. Choosing the default again is no choice at all.
  setShortcut('find', '')
  expect([keys('find'), prefs().keymap.find]).toEqual([[], ''])
  setShortcut('find', 'mod+f')
  expect('find' in prefs().keymap).toBe(false)
  // Reset gives a command its own keys back, taken from whoever had them since.
  resetShortcut('italic')
  expect([keys('italic'), keys('bold')]).toEqual([['mod+i'], []])
  resetShortcut()
  expect([prefs().keymap, keys('bold'), keys('italic'), keys('open'), keys('palette')]).toEqual([{}, ['mod+b'],
    ['mod+i'], ['mod+p'], ['mod+shift+p']])
  // The keys of the other system are its own business.
  setShortcut('bold', 'mod+shift+j')
  expect(keysOf(rowOf('bold'), !mac)).toEqual(['mod+b'])
})

const own = ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']
test('the menu TypeDown draws shows five clean groups, semantic File sections, and table actions inside Paragraph when in a table', () => {
  const { w, editor } = editing('文档\n\n' + table, 2)
  configure({ language: 'en' }, false)
  expect(menuGroups().map(g => [g.id, g.label])).toEqual([['file', 'File'], ['edit', 'Edit'],
    ['paragraph', 'Paragraph'], ['format', 'Format'], ['view', 'View']])
  const rows = (group: string) => paperMenu(w, group).filter(Boolean) as NonNullable<Item>[]
  const row = (group: string, id: string) => rows(group).find(item => item.id === id)!
  const off = (group: string) => rows(group).filter(item => item.disabled).map(item => item.id)
  // File is grouped into four semantic sections (Document | Folder | Versions & Disk | Export) with no Preferences row.
  expect(paperMenu(w, 'file').map(item => item?.id ?? null)).toEqual([
    'new', 'openFile', 'open', 'save', 'saveAs', 'close', 'reopen', null,
    'openFolder', 'closeFolder', null,
    'versions', 'compare', 'reload', null,
    'exportPdf', 'exportPng', 'exportHtml', 'exportText', 'exportOther'])
  expect(rows('file').some(item => item.id === 'settings')).toBe(false)
  // The commands of non-file groups as the menu draws them: those with keys, then the others.
  const drawn = (group: string) => { const mine = commands.filter(c => c[0] === group)
    return [...mine.filter(c => keysOf(c).length), ...mine.filter(c => !keysOf(c).length)].map(c => c[1]) }
  for (const g of ['edit', 'paragraph', 'format', 'view']) {
    expect(rows(g).map(item => item.id).filter(id => !own.includes(id))).toEqual(drawn(g))
  }
  for (const c of commands.filter(c => c[0] !== 'table' && c[1] !== 'settings'))
    expect([row(c[0], c[1]).label, row(c[0], c[1]).keys]).toEqual([c[3], keysOf(c)[0]])
  // The system's own edits lead the edit group, and a gap parts them from the commands.
  const edit = paperMenu(w, 'edit')
  expect(edit.slice(0, 7).map(item => item?.id ?? null)).toEqual([...own, null])
  expect(edit.slice(0, 6).map(item => [item!.label, item!.keys])).toEqual([['Undo', 'mod+z'],
    ['Redo', mac ? 'mod+shift+z' : 'mod+y'], ['Cut', 'mod+x'], ['Copy', 'mod+c'], ['Paste', 'mod+v'],
    ['Select All', 'mod+a']])
  // Non-file groups keep keyed commands above keyless commands separated by a single gap.
  for (const id of ['edit', 'paragraph', 'format', 'view']) {
    const list = paperMenu(w, id).slice(id === 'edit' ? 7 : 0), gap = list.indexOf(null)
    const keyed = list.filter(item => item?.keys).length, bare = list.filter(item => item && !item.keys).length
    expect([list.filter(item => item === null).length, gap]).toEqual(keyed && bare ? [1, keyed] : [0, -1])
  }
  // An untitled document has no versions and no disk to compare with, and no folder is open to leave.
  expect(off('file')).toEqual(['closeFolder', 'versions', 'compare', 'reload'])
  w.folder.set(resolve('.'))
  w.active().path.set(join(resolve('.'), 'nowhere.md'))
  expect(off('file')).toEqual([])
  expect([off('edit'), off('paragraph'), off('format')]).toEqual([[], [], []])
  // Only what is on or off carries a mark.
  expect(menuGroups().flatMap(g => rows(g.id)).filter(item => item.checked != null).map(item => [item.id,
    item.checked])).toEqual([['sidebar', true], ['outline', false], ['reading', false], ['source', false], ['focus', false],
    ['typewriter', false]])
  row('view', 'typewriter').run()
  expect(row('view', 'typewriter').checked).toBe(true)
  // Inside a table, Paragraph surfaces active table actions while keeping Format active.
  editor.run(setTextSelection(8))
  expect(editor.isActive('table')).toBe(true)
  expect(rows('paragraph').map(item => item.id)).toEqual(drawn('table'))
  expect([off('paragraph'), off('format')]).toEqual([[], []])
  for (const c of commands.filter(c => c[0] === 'table'))
    expect([row('paragraph', c[1]).label, row('paragraph', c[1]).keys]).toEqual([c[3], keysOf(c)[0]])
  // The source is plain text: the edits go in, the rest waits for the live view.
  w.toggleSource()
  expect(row('view', 'source').checked).toBe(true)
  expect(off('edit')).toEqual([])
  expect(off('paragraph')).toEqual(drawn('paragraph'))
  // Pictures and inline Markdown links work in Markdown source mode too.
  expect(row('format', 'image').disabled).toBeFalsy()
  expect(row('format', 'link').disabled).toBeFalsy()
  expect(off('format').length).toBe(rows('format').length - 2)
})

test('a table’s handle lines its column up from a row of icons, then adds and takes away rows and columns', () => {
  const { w, tab, editor } = editing(table, 4)
  configure({ language: 'zh' }, false)
  const list = tableMenu(w), items = list.filter(Boolean) as NonNullable<Item>[]
  const sides = () => tableMenu(w).filter(item => item?.segment).map(item => [item!.icon, item!.checked])
  expect(list.map(item => item?.id ?? null)).toEqual(['alignLeft', 'alignCenter', 'alignRight', 'addRowBefore',
    'addRowAfter', 'addColumnBefore', 'addColumnAfter', null, 'deleteRow', 'deleteColumn', 'deleteTable'])
  expect(items.filter(item => !item.segment).map(item => item.label)).toEqual(['上方插入行', '下方插入行', '左侧插入列',
    '右侧插入列', '删除行', '删除列', '删除表格'])
  // No key is drawn here, and the icons say which way the column runs now.
  expect(items.every(item => item.keys == null && (item.segment ? item.icon! in icons : !item.icon))).toBe(true)
  expect(sides()).toEqual([['alignLeft', true], ['alignCenter', false], ['alignRight', false]])
  items[1].run()
  expect(tab.snapshot()).toBe('| A | B |\n| :---: | --- |\n| a | b |')
  expect(sides()).toEqual([['alignLeft', false], ['alignCenter', true], ['alignRight', false]])
  tableMenu(w)[2]!.run()
  expect([tab.snapshot(), sides()[2][1]]).toEqual(['| A | B |\n| ---: | --- |\n| a | b |', true])
  items.find(item => item.id === 'addRowAfter')!.run()
  expect(tab.snapshot()).toBe('| A | B |\n| ---: | --- |\n|  |  |\n| a | b |')
  items.find(item => item.id === 'deleteTable')!.run()
  expect(tab.snapshot()).toBe('')
  while (editor.undoDepth) editor.run(undo())
  expect(tab.snapshot()).toBe(table)
})

test('a slash at the start of a line offers blocks by either name, and the one chosen replaces it in one step', () => {
  const ids = (query: string) => slashMatches(query).map(block => block.id)
  expect(ids('')).toEqual(['heading1', 'heading2', 'heading3', 'taskList', 'bulletList', 'orderedList', 'quote',
    'codeBlock', 'mathBlock', 'mermaid', 'table', 'rule',
    'alertNote', 'alertTip', 'alertImportant', 'alertWarning', 'alertCaution'])
  expect([ids('note'), ids('tip'), ids('warning'), ids('callout').length, ids('提示').length])
    .toEqual([['alertNote'], ['alertTip'], ['alertWarning'], 5, 5])
  expect([ids('table'), ids('TAB'), ids('表格'), ids('表')[0]]).toEqual([['table'], ['table'], ['table'], 'table'])
  expect([ids('math'), ids('公式'), ids('$$'), ids('mermaid'), ids('图')]).toEqual([['mathBlock'], ['mathBlock'],
    ['mathBlock'], ['mermaid'], ['mermaid']])
  // What a name starts with comes before what it merely holds.
  expect([ids('list'), ids('h2'), ids('分隔'), ids('nothing')]).toEqual([['bulletList', 'orderedList', 'taskList'],
    ['heading2'], ['rule'], []])
  // The trigger and its query go, and the block comes, as one step of the history.
  // A line that held only the query becomes the block; a rule leaves a line after it to write on.
  const cells = '|  |  |  |', cases: [string, string, string][] = [
    ['table', '/tab', `${cells}\n| --- | --- | --- |\n${cells}\n${cells}`], ['heading2', '/h2', '## '],
    ['quote', '/引用', '>'], ['taskList', '/todo', '- [ ] '], ['codeBlock', '/code', '```\n\n```'],
    ['mathBlock', '/公式', '$$\nE = mc^2\n$$'], ['mermaid', '/图', '```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```'],
    ['rule', '/hr', '---\n\n'],
    ['alertNote', '/note', '> [!NOTE]'], ['alertTip', '/tip', '> [!TIP]'],
    ['alertImportant', '/important', '> [!IMPORTANT]'], ['alertWarning', '/warning', '> [!WARNING]'],
    ['alertCaution', '/caution', '> [!CAUTION]']]
  const got = cases.map(([id, typed]) => {
    // The caret may be anywhere: the block goes where the query was.
    const { w, tab, editor } = editing('前文\n\n' + typed, 1)
    const done = insertBlock(w, id, { from: 5, to: 5 + typed.length }), made = tab.snapshot(), depth = editor.undoDepth
    editor.run(undo())
    return [done, made, depth, tab.snapshot()]
  })
  expect(got).toEqual(cases.map(([, typed, made]) => [true, '前文\n\n' + made, 1, '前文\n\n' + typed]))
  // Text after the query stays, in the block a toggle makes; a card goes in after the line.
  const kept = editing('/h1 标题')
  insertBlock(kept.w, 'heading1', { from: 1, to: 4 })
  expect(kept.tab.snapshot()).toBe('#  标题')
  const beside = editing('/公式 后文')
  insertBlock(beside.w, 'mathBlock', { from: 1, to: 4 })
  expect(beside.tab.snapshot()).toBe(' 后文\n\n$$\nE = mc^2\n$$')
  // Nothing is chosen while a word is being composed, or for a block that is not offered.
  const { w, tab } = editing('/tab')
  expect(insertBlock(w, 'video', { from: 1, to: 5 })).toBe(false)
  tab.composing = true
  expect(insertBlock(w, 'table', { from: 1, to: 5 })).toBe(false)
  expect(tab.snapshot()).toBe('/tab')
})

test('About names the NSH release the build is pinned to', async () => {
  const pinned = JSON.parse(await readFile(resolve('scripts/nsh-release.json'), 'utf8')) as { version: string }
  expect(NSH_VERSION).toBe(pinned.version)
})

test('shortcut keycap splitting handles macOS glyphs, plus-separated chords and single keys', () => {
  expect(splitKeyLabel('Ctrl+Shift+S')).toEqual(['Ctrl', 'Shift', 'S'])
  expect(splitKeyLabel('Ctrl+,')).toEqual(['Ctrl', ','])
  expect(splitKeyLabel('Alt+Shift+5')).toEqual(['Alt', 'Shift', '5'])
  expect(splitKeyLabel('⇧⌘S')).toEqual(['⇧', '⌘', 'S'])
  expect(splitKeyLabel('⌥⌘F')).toEqual(['⌥', '⌘', 'F'])
  expect(splitKeyLabel('⌘B')).toEqual(['⌘', 'B'])
  expect(splitKeyLabel('F8')).toEqual(['F8'])
  expect(splitKeyLabel('')).toEqual([])
})

test('a menu opens a file or a folder, and has the folders opened before, told apart where two share a name', () => {
  w = createWorkspace()
  configure({ language: 'en' }, false)
  const shown = w, at = (...names: string[]) => join(resolve('/'), ...names)
  const rows = () => openMenu(shown).map(item => item && [item.id, item.label])
  const open = [['openFile', 'Open File…'], ['openFolder', 'Open Folder…']], clear = ['clearRecent', 'Clear Recent Folders']
  expect(rows()).toEqual(open)
  shown.recentFolders.set([at('work', 'notes'), at('lake'), at('home', 'notes')])
  expect(rows()).toEqual([...open, null, ['recent-0', 'notes — work'], ['recent-1', 'lake'],
    ['recent-2', 'notes — home'], clear])
  // The folder that is open is not offered again, and no more than five are.
  shown.folder.set(at('lake'))
  expect(rows()).toEqual([...open, null, ['recent-0', 'notes — work'], ['recent-1', 'notes — home'], clear])
  shown.recentFolders.set(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(name => at(name)))
  expect(rows().length).toBe(2 + 1 + 5 + 1)
  // The list is what goes, and none of the folders.
  openMenu(shown).at(-1)!.run()
  expect([shown.recentFolders(), rows()]).toEqual([[at('lake')], open])
})

test('a key a person gave to a command is not taken by one that a later version brings', () => {
  const key = (id: string) => keysOf(rowOf(id))
  expect([key('openFile'), key('openFolder')]).toEqual([['mod+o'], []])
  // As an earlier version kept it: `mod+o` was moved to another command before Open File was there.
  loadPreferences('{"keymap":{"new":"mod+o","openFolder":""}}')
  expect([key('new'), key('openFile'), key('openFolder')]).toEqual([['mod+o'], [], []])
  loadPreferences('{"keymap":{"openFolder":"mod+alt+o"}}')
  expect([key('openFile'), key('openFolder')]).toEqual([['mod+o'], ['mod+alt+o']])
  loadPreferences(null)
})

test('a row of the files can make, rename, bin, copy and reveal, and the folder that is open keeps its name', async () => {
  const calls: string[] = []
  w = createWorkspace({ trash: async path => { calls.push('trash ' + path) },
    reveal: async path => { calls.push('reveal ' + path) }, perform: role => { calls.push('perform ' + role) },
    copy: async text => { calls.push('copy ' + text); return 'copied' },
    browse: async url => { calls.push('browse ' + url); return { opened: true } } })
  const shown = w
  configure({ language: 'en' }, false)
  const dir = join(resolve('.'), 'notes'), note = { path: join(dir, 'a.md'), directory: false }
  const ids = (list: Item[]) => list.map(item => item?.id ?? null)
  expect(ids(fileMenu(shown, note))).toEqual(['newNote', 'newFolder', null, 'rename', 'trash', null, 'copyPath',
    'copyAiContext', 'reveal'])
  // With a folder open there is somewhere to move it to. The folder itself goes nowhere.
  shown.folder.set(dir)
  expect(ids(fileMenu(shown, note)).slice(2, 7)).toEqual([null, 'moveTo', 'rename', 'trash', null])
  expect(ids(fileMenu(shown, { path: dir, directory: true, root: true }))).not.toContain('moveTo')
  shown.folder.set('')
  // The folder that is open can give way to the one around it, which the files' header no longer shows a button for.
  expect(ids(fileMenu(shown, { path: dir, directory: true, root: true }))).toEqual(['newNote', 'newFolder', null,
    'openFile', 'openFolder', null, 'parent', 'closeFolder', null, 'showAllFiles', 'showHidden', null, 'copyPath',
    'copyAiContext', 'reveal'])
  // The hidden folders' switch lives here, where the files are browsed, and flips the list of the sidebar.
  const hidden = fileMenu(shown, { path: dir, directory: true, root: true }).find(item => item?.id === 'showHidden')!
  expect([hidden.checked, hidden.label]).toEqual([false, 'Show Hidden and Build Folders'])
  hidden.run(); expect(prefs().showHidden).toBe(true); hidden.run(); expect(prefs().showHidden).toBe(false)
  const top = resolve('/')
  expect(ids(fileMenu(shown, { path: top, directory: true, root: true }))).not.toContain('parent')
  const items = fileMenu(shown, note).filter(Boolean) as NonNullable<Item>[]
  expect(items.map(item => item.label)).toEqual(['New Note', 'New Folder', 'Rename…',
    windows ? 'Move to Recycle Bin' : 'Move to Trash', 'Copy Path', 'Copy for AI Context',
    mac ? 'Reveal in Finder' : windows ? 'Reveal in Explorer' : 'Reveal in File Manager'])
  expect(items.every(item => item.icon! in icons && !item.disabled && item.keys == null)).toBe(true)
  const pick = (id: string, target = note) => fileMenu(shown, target).find(item => item?.id === id)!.run()
  await pick('reveal')
  await pick('copyPath')
  expect(calls).toEqual(['reveal ' + note.path, 'copy ' + note.path])
  expect(shown.toast()).toEqual({ text: 'Path copied', warning: false })
  // A new note or folder goes beside a file and into a folder. Its name is asked for in TypeDown's own card.
  pick('newNote')
  expect(shown.confirmDialog()).toMatchObject({ title: 'New Note', description: dir, primary: 'Create', input: '' })
  pick('newFolder', { path: dir, directory: true })
  expect(shown.confirmDialog()).toMatchObject({ title: 'New Folder', description: dir, input: '' })
  pick('rename')
  expect(shown.confirmDialog()).toMatchObject({ title: 'Rename “a.md”', primary: 'Rename', input: 'a.md', stem: 1 })
  pick('trash')
  expect(shown.confirmDialog()!.title).toBe(windows ? 'Move “a.md” to the Recycle Bin?' : 'Move “a.md” to the Trash?')
  await shown.answer('cancel')
  expect(shown.confirmDialog()).toBeUndefined()
  expect(calls.some(call => call.startsWith('trash'))).toBe(false)
})

test('errors of the system are said in the reader’s words, with none of its numbers or sentences', () => {
  const win = process.platform === 'windows'
  const coded = (code: string, message = code) => Object.assign(Error(message), { code })
  const stat = win ? 'cannot stat C:\\Notes\\周报.md: The system cannot find the file specified. (os error 2)' :
    'cannot stat /notes/周报.md: No such file or directory (os error 2)'
  const lost: [string, string] = ['找不到该文件，可能已被移动或删除', 'File not found; it may have been moved or deleted']
  const denied: [string, string] = ['没有权限访问这个位置', 'No permission to use this location']
  const taken: [string, string] = ['同名文件或文件夹已存在', 'A file or folder with that name already exists']
  const vague: [string, string] = ['操作未能完成', 'The operation could not be completed']
  const cases: [unknown, string, string][] = [
    [Error(stat), ...lost], [stat, ...lost], [coded('ENOTDIR'), ...lost],
    [coded('ENOENT', "ENOENT: no such file or directory, lstat 'a.md'"), ...lost],
    [Error(`failed to read (os error ${win ? 3 : 20})`), ...lost],
    [Error(`rename failed (os error ${win ? 5 : 13})`), ...denied],
    [coded('EACCES', 'EACCES: permission denied'), ...denied], [coded('EPERM'), ...denied],
    [Error(`mkdir failed (os error ${win ? 183 : 17})`), ...taken], [coded('EEXIST', 'The name is taken.'), ...taken],
    [coded('EISDIR'), '这是一个文件夹，不是文稿', 'That is a folder, not a document'],
    [coded('ERR_NAME', 'Invalid name.'), '名称不可用：不能为空或以点开头，也不能包含 \\ / : * ? " < > |',
      'That name cannot be used: no \\ / : * ? " < > | and no leading dot'],
    [coded('ERR_CONFLICT', 'The file changed on disk.'), '磁盘上的文件已更改，未覆盖',
      'The file changed on disk. Nothing was overwritten'],
    [coded('EILSEQ', 'Expected UTF-8 text.'), '这不是 UTF-8 纯文本文件', 'This is not a UTF-8 text file'],
    [new RangeError('`C:\\Users\\alice\\Desktop\\.typedown-123.tmp` write is 16098649 bytes, over the 8388608-byte fs.writeFile limit'),
      '导出文件超过 8 MiB 写入上限，请在导出设置中调低 PDF 清晰度（216 或 144 DPI）或长图倍率（2×）后重试',
      'The exported file exceeds the 8 MiB write limit. Lower PDF DPI (216 or 144 DPI) or Long Image scale (2×) in Export Settings and try again'],
    [Object.assign(new RangeError('`/tmp/.typedown-1.tmp` write is 9000000 bytes, over the 8388608-byte fs.writeFile limit'), { code: 'ERR_OUT_OF_RANGE' }),
      '导出文件超过 8 MiB 写入上限，请在导出设置中调低 PDF 清晰度（216 或 144 DPI）或长图倍率（2×）后重试',
      'The exported file exceeds the 8 MiB write limit. Lower PDF DPI (216 or 144 DPI) or Long Image scale (2×) in Export Settings and try again'],
    [Error('`/Users/alice/out.tmp` write is 12000000 bytes, over the 8388608-byte fs.writeFile limit'),
      '导出文件超过 8 MiB 写入上限，请在导出设置中调低 PDF 清晰度（216 或 144 DPI）或长图倍率（2×）后重试',
      'The exported file exceeds the 8 MiB write limit. Lower PDF DPI (216 or 144 DPI) or Long Image scale (2×) in Export Settings and try again'],
    [coded('ERR_OUT_OF_RANGE', 'File exceeds 64 MiB.'),
      '导出文件超过 8 MiB 写入上限，请在导出设置中调低 PDF 清晰度（216 或 144 DPI）或长图倍率（2×）后重试',
      'The exported file exceeds the 8 MiB write limit. Lower PDF DPI (216 or 144 DPI) or Long Image scale (2×) in Export Settings and try again'],
    [coded('EINVAL', 'Expected a PNG, JPEG, GIF, WebP, BMP, SVG, TIFF, ICO, AVIF or HEIC/HEIF image.'),
      '仅支持 PNG、JPEG、GIF、WebP、BMP、SVG、TIFF、ICO、AVIF 或 HEIC/HEIF 图片',
      'Only PNG, JPEG, GIF, WebP, BMP, SVG, TIFF, ICO, AVIF and HEIC/HEIF pictures are supported'],
    [coded('ERR_OUT_OF_RANGE', 'Clipboard picture exceeds 8 MiB local write limit.'),
      '剪贴板图片超过 8 MiB 本地写入上限，请先保存为文件再插入或启用自定义 HTTP 上传',
      'Clipboard picture exceeds the 8 MiB local write limit; save it as a file first or use Custom HTTP upload'],
    [coded('ERR_OUT_OF_RANGE', 'Picture exceeds 48 MiB.'), '图片超过 48 MiB，无法处理', 'Picture exceeds 48 MiB'],
    [coded('ERR_OUT_OF_RANGE', 'File exceeds 8 MiB.'), '文件超过 8 MiB，无法处理', 'The file is larger than 8 MiB'],
    [coded('ENOSPC'), '磁盘空间不足', 'The disk is full'],
    [coded('EBUSY'), '文件正被其他程序占用，请稍后再试', 'The file is in use by another program. Try again shortly'],
    // What the table does not know is still said calmly. A code of the system's stays as a short label.
    [coded('ELOOP', 'cross-device link (os error 18)'), '操作未能完成（ELOOP）',
      'The operation could not be completed (ELOOP)'],
    [Error('device failed (os error 9999)'), ...vague], [new TypeError('x is not a function'), ...vague],
    [null, ...vague], [undefined, ...vague],
    // What TypeDown says itself is written for the reader already.
    [Error('请选择 Markdown 文件'), '请选择 Markdown 文件', '请选择 Markdown 文件'],
  ]
  for (const [error, zh, en] of cases) {
    configure({ language: 'zh' }, false)
    expect(friendlyError(error)).toBe(zh)
    configure({ language: 'en' }, false)
    expect(friendlyError(error)).toBe(en)
    expect(friendlyError(error)).not.toMatch(/os error|cannot stat|No such file|lstat|is not a function|fs\.writeFile|8388608/)
  }
})

test('#166 system tray logic and unused resources/tray.svg asset are completely removed', async () => {
  await expect(lstat(resolve('resources/tray.svg'))).rejects.toThrow()
  const traySrc = await readFile(resolve('src/tray.ts'), 'utf8')
  const appSrc = await readFile(resolve('App.tsx'), 'utf8')
  expect(appSrc).toContain("from './src/tray'")
  expect(appSrc).toContain('watchReopen()')
  for (const gone of ['Tray', 'tray.svg', 'trayOptions', 'stays', 'closeWindow', 'whenClosed']) {
    expect(traySrc).not.toContain(gone)
    expect(appSrc).not.toContain(gone)
  }
})

test('every Lucide icon in the resources is imported once, and every imported icon is drawn somewhere', async () => {
  const read = (path: string) => readFile(resolve(path), 'utf8')
  const files = (await readdir(resolve('resources/lucide'))).filter(name => name.endsWith('.svg')).sort()
  const imported = [...(await read('src/icons.ts')).matchAll(/from '\.\.\/resources\/lucide\/([^']+)'/g)]
    .map(match => match[1]).sort()
  expect(imported).toEqual(files)
  expect(Object.keys(icons).length).toBe(files.length)
  expect(await readdir(resolve('resources/lucide'))).toContain('LICENSE')
  // An icon is drawn by a view that names it, or by a row of the files' menu.
  const views = (await Promise.all(['diagram', 'panels', 'paper', 'picture', 'preferences', 'shell']
    .map(name => read(`src/${name}.tsx`)))).join('\n'), model = await read('src/commands.ts')
  const drawn = (name: string) => new RegExp(`icons\\.${name}\\b|['"]${name}['"]`).test(views) ||
    model.includes(`icon: '${name}'`)
  expect(Object.keys(icons).filter(name => !drawn(name))).toEqual([])
})

test('every transition and motion of the interface stands down under reduced motion', async () => {
  for (const file of (await readdir(resolve('src'))).filter(name => name.endsWith('.tsx'))) {
    const text = await readFile(resolve('src', file), 'utf8')
    for (const hit of text.matchAll(/transition(?:\s+)duration-(?:\[\d+ms\]|\d+)(?!\d)/g)) {
      expect([file, text.slice(hit.index, hit.index! + hit[0].length + 60).includes('motion-reduce:transition-none')])
        .toEqual([file, true])
    }
  }
  // No icon moves for show: the gear stays still and nothing pulses. What moves tells a state: the folder chevron
  // turns a quarter, the copy icon swaps with its check.
  const panels = await readFile(resolve('src/panels.tsx'), 'utf8'), shell = await readFile(resolve('src/shell.tsx'), 'utf8')
  expect([!/rotate-\[30deg\]|animate-pulse/.test(panels + shell), panels.includes('group-aria-expanded:rotate-90'),
    shell.includes("'scale-50 opacity-0'"), panels.includes('active:scale-[0.95]')]).toEqual([true, true, true, true])
  expect(panels).toContain("settle = 'transition duration-150 motion-reduce:transition-none'")
})

test('with no document open only what makes or opens one, the folder and the window take commands', async () => {
  const { w } = editing('文档', 1)
  w.active().dirty.set(false)
  await w.close()
  expect(w.vacant()).toBe(true)
  const live = (group: string) => (paperMenu(w, group).filter(Boolean) as NonNullable<Item>[]).filter(item => !item.disabled)
    .map(item => item.id)
  expect(menuGroups().map(g => live(g.id))).toEqual([['new', 'openFile', 'open', 'reopen', 'openFolder'], ['findInFolder'],
    [], [], ['palette', 'sidebar', 'outline', 'zoomIn', 'zoomOut', 'zoomReset']])
  expect(palette(w).filter(item => !item.disabled).map(item => item.id).sort()).toEqual([...live('file'), 'settings', ...live('edit'),
    ...live('view'), 'closeFolder', 'back', 'forward'].sort())
  // The rest does nothing, from wherever it is run.
  const size = prefs().fontSize, reading = prefs().reading
  for (const row of commands.filter(row => !menuGroups().some(g => live(g.id).includes(row[1])) && !['closeFolder', 'settings'].includes(row[1])))
    run(w, row[1])
  expect([w.vacant(), w.tabs(), w.toast(), w.panel(), w.finder.visible(), w.focus(), w.typewriter(), prefs().fontSize, prefs().reading])
    .toEqual([true, [], undefined, null, false, false, false, size, reading])
  // Focus Mode that was on before can still be left.
  w.focus.set(true)
  expect(live('view')).toContain('focus')
  run(w, 'focus')
  expect([w.focus(), live('view').includes('focus')]).toEqual([false, false])
  run(w, 'new')
  expect([w.vacant(), w.tabs().length]).toEqual([false, 1])
})

test('no command writes into a document that is only read, run from anywhere or on its own, and a new draft takes them all', () => {
  const source = '# 雪山\n\n有 **粗体** 的话\n\n- 看山\n- 看湖\n\n' + table + '\n'
  const { w, tab, editor } = editing(source, 3)
  tab.fresh.set(false); w.toggleReading()
  const rests = commands.filter(row => ['paragraph', 'format', 'table'].includes(row[0]) || ['pastePlain', 'replace'].includes(row[1]))
  expect(rests.length).toBeGreaterThan(40)
  const same = (id: string) => expect([id, tab.snapshot()]).toEqual([id, source])
  // At a heading, over bold words, in a list and in a table, through `run` and then past it.
  for (const at of [3, 9, 18, 30]) { editor.run(setTextSelection(at, at + 1))
    for (const row of rests) { run(w, row[1]); same(row[1]); try { row[5](w) } catch { /* It has nothing to work on. */ } same(row[1]) } }
  for (const group of ['paragraph', 'format', 'table'])
    expect((menu(w, group) as { disabled?: boolean }[]).filter(item => !item.disabled)).toEqual([])
  w.toggleReading(); editor.run(setTextSelection(3)); run(w, 'heading2')
  expect(tab.snapshot()).toMatch(/^## 雪山/)
  // A draft made while the mode is on is there to be written.
  w.toggleReading(); w.newTab(); expect(w.reading()).toBe(false)
  run(w, 'heading2'); expect(w.active().snapshot()).toMatch(/^##/)
})

test('application menu shortcuts and actions pause while a modal overlay, recorder or Preferences is open', () => {
  const { w } = editing('文档', 1)
  configure({ language: 'en' }, false)
  const findItem = () => (menu(w, 'edit') as { label: string; shortcut?: string; disabled?: boolean; onSelect?: () => void }[])
    .find(item => item.label === 'Find')!
  const appMenu = () => (menus(w, true, true)[0] as { submenu: { label?: string; shortcut?: string; disabled?: boolean; onSelect?: () => void }[] }).submenu
  const prefsItem = () => appMenu().find(item => item.label === 'Preferences…')!
  const updatesItem = () => appMenu().find(item => item.label === 'Check for Updates…')!
  const aboutItem = () => appMenu().find(item => item.label === 'About TypeDown')!

  expect((menu(w, 'file') as { label?: string }[]).some(item => item.label === 'Preferences…')).toBe(false)
  expect(findItem()).toMatchObject({ shortcut: 'mod+f', disabled: false })
  expect(prefsItem()).toMatchObject({ shortcut: 'mod+,', disabled: false })
  expect([updatesItem().disabled, aboutItem().disabled]).toEqual([false, false])

  // Quick Open (or any modal panel) blocks Find and other menu shortcuts.
  w.showPanel('open')
  expect(findItem()).toMatchObject({ shortcut: undefined, disabled: true })
  expect(prefsItem()).toMatchObject({ shortcut: undefined, disabled: true })
  findItem().onSelect?.()
  expect(w.finder.visible()).toBe(false)
  w.showPanel(null)
  expect(findItem()).toMatchObject({ shortcut: 'mod+f', disabled: false })

  // Preferences blocks every command except Preferences itself.
  w.showSettings('general')
  expect(findItem()).toMatchObject({ shortcut: undefined, disabled: true })
  expect(prefsItem()).toMatchObject({ shortcut: 'mod+,', disabled: false })
  findItem().onSelect?.()
  expect(w.finder.visible()).toBe(false)
  w.showSettings(null)

  // An open menu blocks menu shortcuts and actions.
  w.menuState.set({ kind: 'main', at: { x: 0, y: 0 } })
  expect(findItem()).toMatchObject({ shortcut: undefined, disabled: true })
  findItem().onSelect?.()
  expect(w.finder.visible()).toBe(false)
  w.menuState.set(undefined)

  // A confirm dialog blocks menu shortcuts and actions.
  w.confirmDialog.set({ title: 'Test', primary: 'OK' })
  expect(findItem()).toMatchObject({ shortcut: undefined, disabled: true })
  findItem().onSelect?.()
  expect(w.finder.visible()).toBe(false)
  w.confirmDialog.set(undefined)

  // Shortcut recording blocks menu shortcuts and actions.
  expect(prefsItem()).toMatchObject({ shortcut: 'mod+,', disabled: false })
  recording.set('find')
  try {
    expect(findItem()).toMatchObject({ shortcut: undefined, disabled: true })
    expect(prefsItem()).toMatchObject({ shortcut: undefined, disabled: true })
    findItem().onSelect?.()
    expect(w.finder.visible()).toBe(false)
  } finally {
    recording.set('')
  }
  expect(findItem()).toMatchObject({ shortcut: 'mod+f', disabled: false })
})

test('#64 preferences export and import JSON preserves portable settings, excludes machine-local keys, and validates input', () => {
  configure({
    appearance: 'kami', fontSize: 19, followWindow: false, width: 720, language: 'en',
    exportTemplate: 'report', exportDpi: 300, exportPageSize: 'letter', exportLongScale: 3, exportHeaderFooter: false,
    exportFontMode: 'editor', exportEditorialGround: 'white', exportSocialPalette: 'teal', exportSocialLayout: 'cards',
    uiFont: 'Inter, sans-serif', bodyFont: 'Lora, serif', monoFont: 'JetBrains Mono', keymap: { bold: 'mod+shift+j' },
    checkUpdates: true, updateEvery: 'day', updateSource: 'github',
    updateChecked: 1700000000000, skippedUpdate: '0.9.9', log: true, lastExporter: 'pandoc-docx',
    exporters: [{ id: 'pandoc-docx', name: 'Pandoc · DOCX', tool: 'pandoc', extension: 'docx', args: '{input} -o {output}' }],
  }, false)
  const raw = exportPreferencesJson()
  const parsed = JSON.parse(raw) as { app: string; schema: number; preferences: Record<string, unknown> }
  expect([parsed.app, parsed.schema]).toEqual(['TypeDown', PREFERENCES_SCHEMA])
  // Machine-local fields are excluded from portable backup files.
  for (const local of ['updateChecked', 'skippedUpdate', 'log']) expect(local in parsed.preferences).toBe(false)
  expect(parsed.preferences).toMatchObject({
    appearance: 'kami', fontSize: 19, followWindow: false, width: 720, language: 'en',
    exportTemplate: 'report', exportDpi: 300, exportPageSize: 'letter', exportLongScale: 3, exportHeaderFooter: false,
    exportFontMode: 'editor', exportEditorialGround: 'white', exportSocialPalette: 'teal', exportSocialLayout: 'cards',
    uiFont: 'Inter, sans-serif', ownUi: 'Inter, sans-serif', bodyFont: 'Lora, serif', monoFont: 'JetBrains Mono',
    lastExporter: 'pandoc-docx',
  })
  // Reset and round-trip via parsePreferencesJson: portable keys restore, machine-local & legacy openLinks keys are ignored.
  const injected = JSON.stringify({
    app: 'TypeDown', schema: PREFERENCES_SCHEMA,
    preferences: { ...parsed.preferences, openLinks: false, unknownField: 123, log: true, updateChecked: 999, skippedUpdate: '9.9.9' },
  })
  const restored = parsePreferencesJson(injected)
  expect(restored).toMatchObject({
    appearance: 'kami', fontSize: 19, exportTemplate: 'report', exportDpi: 300, exportPageSize: 'letter',
    exportLongScale: 3, exportHeaderFooter: false, exportFontMode: 'editor', exportEditorialGround: 'white',
    exportSocialPalette: 'teal', exportSocialLayout: 'cards', uiFont: 'Inter, sans-serif', ownUi: 'Inter, sans-serif',
    bodyFont: 'Lora, serif', monoFont: 'JetBrains Mono', lastExporter: 'pandoc-docx',
  })
  for (const local of ['updateChecked', 'skippedUpdate', 'log', 'unknownField', 'openLinks']) expect(local in restored).toBe(false)
  // Missing v0.2.5 portable keys (v0.2.4 backup) restore cleanly with defaults, and invalid values clamp safely.
  const partial = parsePreferencesJson(JSON.stringify({
    app: 'TypeDown', schema: PREFERENCES_SCHEMA,
    preferences: { fontSize: 99, bodyFont: 'Lora, serif', exportDpi: 999, exportPageSize: 'b5', exportLongScale: 9, exportHeaderFooter: 'yes' },
  }))
  expect(partial).toMatchObject({ fontSize: 28, appearance: 'system', uiFont: '', ownUi: '', bodyFont: 'Lora, serif',
    exportDpi: 216, exportPageSize: 'a4', exportLongScale: 2, exportHeaderFooter: true,
    exportFontMode: 'template', exportEditorialGround: 'parchment', exportSocialPalette: 'parchment',
    exportSocialLayout: 'long', lastExporter: '' })
  // Invalid payloads are rejected with readable errors.
  for (const bad of ['{', '[]', 'null', '{}', '{"app":"Other","schema":1,"preferences":{}}',
    '{"app":"TypeDown","schema":99,"preferences":{}}', '{"app":"TypeDown","schema":1,"preferences":[]}',
    'x'.repeat(PREFERENCES_IMPORT_LIMIT + 1)]) {
    expect(() => parsePreferencesJson(bad)).toThrow()
  }
})

test('#111/#165 interface font is configured independently from body font with semantic Sans, Serif, System and Custom presets', () => {
  configure({ language: 'zh-Hans' }, false)
  expect(fontPresets.ui.map(p => [p.id, p.value])).toEqual([['default', ''], ['serif', 'serif'], ['system', 'system']])
  expect(/georgia/i.test(SERIF)).toBe(false)
  expect(fontPresets.ui.find(p => p.id === 'serif')?.noteEn).not.toContain('Georgia')
  expect(fontPresets.body.find(p => p.id === 'serif')?.noteEn).not.toContain('Georgia')
  const sysUi = systemStackFor('ui', undefined, 'zh-Hans')
  const legacySerif = '"Source Han Serif SC", "Noto Serif CJK SC", "Noto Serif SC", "Source Serif 4", Cambria, "Iowan Old Style", "Palatino Linotype", "PingFang SC", "Microsoft YaHei UI", serif'
  expect([fontFor('ui', {}), fontFor('ui', { uiFont: 'serif' }), fontFor('ui', { uiFont: legacySerif }),
    fontFor('ui', { uiFont: 'system' }), fontFor('ui', { uiFont: 'system-ui, sans-serif' }),
    fontFor('ui', { uiFont: 'Fira Sans' })]).toEqual([BODY, SERIF, SERIF, sysUi, sysUi, `Fira Sans, ${BODY}`])
  expect([presetOf('ui', ''), presetOf('ui', 'serif'), presetOf('ui', legacySerif), presetOf('ui', 'system'),
    presetOf('ui', 'system-ui, sans-serif'), presetOf('ui', 'Fira Sans')])
    .toEqual(['default', 'serif', 'serif', 'system', 'system', 'custom'])
  // Setting bodyFont to Serif stores semantic 'serif' and leaves uiFont on default Sans; legacy strings migrate seamlessly.
  configure({ bodyFont: legacySerif, uiFont: '' }, false)
  expect([prefs().bodyFont, uiFont(), bodyFont()]).toEqual(['serif', BODY, SERIF])
  configure({ uiFont: 'Lora, serif' }, false)
  expect([uiFont(), bodyFont(), prefs().ownUi]).toEqual(['Lora, serif', SERIF, 'Lora, serif'])
  // Switching UI font to System stores semantic 'system' and remembers the previous custom list in ownUi.
  configure({ uiFont: 'system-ui, sans-serif' }, false)
  expect([prefs().uiFont, uiFont(), prefs().ownUi, bodyFont()]).toEqual(['system', sysUi, 'Lora, serif', SERIF])
  configure({ uiFont: '', bodyFont: '', ownUi: '', language: 'system' }, false)
})

test('#109 File menu consolidates external exporters under Export Other while Command Palette keeps them searchable', () => {
  const { w } = editing('文档', 1)
  configure({
    language: 'en',
    exporters: [
      { id: 'pandoc-docx', name: 'Word (DOCX)', tool: 'pandoc', extension: 'docx', args: '{input} -o {output}' },
      { id: 'weavon-pdf', name: 'Weavon PDF', tool: 'weavon', extension: 'pdf', args: '-f markdown+mark {input} -t pdf -o {output}' },
    ],
  }, false)
  const fileIds = (paperMenu(w, 'file').filter(Boolean) as NonNullable<Item>[]).map(item => item.id)
  const textAt = fileIds.indexOf('exportText')
  expect(fileIds[textAt + 1]).toBe('exportOther')
  expect(fileIds.some(id => id.startsWith('ext-'))).toBe(false)
  const sysLabels = (menu(w, 'file') as { label?: string }[]).map(item => item.label)
  expect(sysLabels[sysLabels.indexOf('Export Plain Text…') + 1]).toBe('Export Other…')
  expect(sysLabels.includes('Export Word (DOCX)…')).toBe(false)
  // Command Palette exposes both Export Other… and each configured external exporter directly.
  const palIds = palette(w).map(item => item.id)
  expect(palIds).toContain('exportOther')
  expect(palIds).toContain(externalCommandId('pandoc-docx'))
  expect(palIds).toContain(externalCommandId('weavon-pdf'))
  run(w, 'exportOther')
  expect(w.panel()).toBe('exportOther')
})

test('#104 underline and strikethrough are mutually exclusive, and inline formats are disabled inside code blocks', () => {
  const { w, tab, editor } = editing('hello world\n\n```ts\nconst a = 1\n```', 1, 6)
  // Toggling underline on, then strike on clears underline cleanly (never both active).
  run(w, 'underline')
  expect([editor.isActive('underline'), editor.isActive('strike')]).toEqual([true, false])
  expect(tab.snapshot().startsWith('<u>hello</u>')).toBe(true)
  run(w, 'strike')
  expect([editor.isActive('underline'), editor.isActive('strike')]).toEqual([false, true])
  expect(tab.snapshot().startsWith('~~hello~~')).toBe(true)
  // Switching back to underline clears strike in one undoable step.
  run(w, 'underline')
  expect([editor.isActive('underline'), editor.isActive('strike')]).toEqual([true, false])
  expect(tab.snapshot().startsWith('<u>hello</u>')).toBe(true)
  editor.run(undo())
  expect([editor.isActive('underline'), editor.isActive('strike')]).toEqual([false, true])
  // Inside a code block, inline formatting commands are disabled and never mutate code or open LinkCard.
  const codePos = tab.snapshot().indexOf('const')
  const docSize = editor.doc.content ? editor.textBetween(0, 40).indexOf('const') : codePos
  const at = docSize > 0 ? docSize + 2 : 16
  editor.run(setTextSelection(at, at + 4))
  expect(editor.isActive('codeBlock')).toBe(true)
  const formatItems = (paperMenu(w, 'format').filter(Boolean) as NonNullable<Item>[])
  for (const id of ['bold', 'italic', 'underline', 'strike', 'highlight', 'code', 'link', 'math', 'clearFormat'])
    expect([id, formatItems.find(item => item.id === id)?.disabled]).toEqual([id, true])
  const before = tab.snapshot()
  for (const id of ['bold', 'underline', 'strike', 'link']) run(w, id)
  expect([tab.snapshot(), w.panel()]).toEqual([before, null])
})

test('#101 Tier 3 docs consistency: every docs image is referenced, every relative link resolves, and manual shortcuts stay valid', async () => {
  const docs = ['README.md', 'README_CN.md', 'docs/manual.md', 'docs/design.md', 'docs/roadmap.md']
  const texts = await Promise.all(docs.map(async f => [f, await readFile(resolve(f), 'utf8')] as const))
  const site = await readFile(resolve('scripts/site.mjs'), 'utf8')
  const corpus = texts.map(([, s]) => s).join('\n') + '\n' + site
  const images = (await readdir(resolve('docs'))).filter(name => /\.(?:png|jpe?g|webp)$/i.test(name)).sort()
  // Zero unreferenced orphan screenshots in docs/.
  expect(images.filter(name => !corpus.includes(name))).toEqual([])
  // Every relative Markdown/HTML link and image target resolves on disk.
  const exists = (p: string) => lstat(p).then(() => true, () => false)
  for (const [file, raw] of texts) {
    const clean = raw.replace(/```[\s\S]*?```/g, '').replace(/``.*?``|`[^`\n]+`/g, '')
    const refs = [...clean.matchAll(/(?:!?\[[^\]]*\]\(([^)\s]+)\)|<(?:img|a)\b[^>]*\b(?:src|href)="([^"]+)")/g)]
      .map(m => m[1] || m[2]).filter(r => r && !/^(?:https?:|mailto:|#)/i.test(r))
    for (const ref of refs) {
      const target = resolve(dirname(resolve(file)), decodeURIComponent(ref.split('#')[0]))
      expect([file, ref, await exists(target)]).toEqual([file, ref, true])
    }
  }
  // Every core default shortcut in docs/manual.md's shortcut table matches the canonical bindings in commands.
  const manual = texts.find(([f]) => f === 'docs/manual.md')![1]
  const tableStart = manual.indexOf('## 常用快捷键'), tableEnd = manual.indexOf('\n## ', tableStart + 1)
  const section = manual.slice(tableStart, tableEnd > 0 ? tableEnd : undefined)
  const macKeys = new Set(commands.flatMap(c => keysOf(c, true)))
  const winKeys = new Set(commands.flatMap(c => keysOf(c, false)))
  for (const [key, macText, winText] of [
    ['mod+n', '⌘N', 'Ctrl+N'], ['mod+o', '⌘O', 'Ctrl+O'], ['mod+p', '⌘P', 'Ctrl+P'],
    ['mod+s', '⌘S', 'Ctrl+S'], ['mod+,', '⌘,', 'Ctrl+,'], ['mod+/', '⌘/', 'Ctrl+/'],
    ['mod+k', '⌘K', 'Ctrl+K'], ['mod+u', '⌘U', 'Ctrl+U'], ['f7', 'F7', 'F7'],
    ['f8', 'F8', 'F8'], ['f9', 'F9', 'F9'],
  ] as const) {
    expect([key, macKeys.has(key), winKeys.has(key), section.includes(macText), section.includes(winText)])
      .toEqual([key, true, true, true, true])
  }
  expect([winKeys.has('alt+shift+5'), section.includes('Alt+Shift+5')]).toEqual([true, true])
})

test('#185 Preferences Shortcuts lists unassigned commands including Add CJK-Latin Spacing without search, stably ordered across all 5 locales', () => {
  const spacing = rowOf('spacing')
  expect(defaultKeys(spacing)).toEqual([])
  expect(keysOf(spacing)).toEqual([])
  expect(shortcutGroupOf(spacing)).toBe('format')

  // Every command maps into one of the 5 shortcut groups, with default-keyed rows stably preceding default-unassigned rows.
  const ordered = orderShortcuts(commands)
  expect(ordered.length).toBe(commands.length)
  expect(new Set(ordered.map(r => r[1])).size).toBe(commands.length)
  const groupIds = new Set(menuGroups().map(g => g.id))
  for (const row of ordered) expect(groupIds.has(shortcutGroupOf(row))).toBe(true)
  for (const g of menuGroups()) {
    const groupRows = ordered.filter(r => shortcutGroupOf(r) === g.id)
    const firstBare = groupRows.findIndex(r => defaultKeys(r).length === 0)
    if (firstBare >= 0) {
      expect(groupRows.slice(0, firstBare).every(r => defaultKeys(r).length > 0)).toBe(true)
      expect(groupRows.slice(firstBare).every(r => defaultKeys(r).length === 0)).toBe(true)
    }
  }
  const formatIds = ordered.filter(r => shortcutGroupOf(r) === 'format').map(r => r[1])
  expect(formatIds.indexOf('spacing')).toBeGreaterThan(formatIds.indexOf('clearFormat'))

  // Without search: spacing and other unassigned commands are visible in All and their own group, hidden in other groups and Custom until customized.
  expect([
    shortcutVisible(spacing, 'all', '', false),
    shortcutVisible(spacing, 'format', '', false),
    shortcutVisible(spacing, 'file', '', false),
    shortcutVisible(spacing, 'custom', '', false),
    shortcutVisible(spacing, 'custom', '', true),
  ]).toEqual([true, true, false, false, true])

  // Binding a custom shortcut keeps ordering stable (no row jumping while editing).
  setShortcut('spacing', 'mod+shift+y')
  expect(orderShortcuts(commands).filter(r => shortcutGroupOf(r) === 'format').map(r => r[1])).toEqual(formatIds)
  resetShortcut('spacing')

  // Localized labels and search work across all 5 locales.
  const expected: Record<string, [string, string]> = {
    'zh-Hans': ['添加中西文间距', '未设置'],
    'zh-Hant': ['新增中西文間距', '未設定'],
    en: ['Add CJK-Latin Spacing', 'None'],
    ja: ['和欧間のスペースを追加', 'なし'],
    ko: ['한영 간격 추가', '없음'],
  }
  for (const [loc, [label, none]] of Object.entries(expected)) {
    configure({ language: loc as 'en' }, false)
    expect([t(spacing[2], spacing[3]), t('未设置', 'None')]).toEqual([label, none])
    expect(shortcutVisible(spacing, 'all', '', false)).toBe(true)
    expect(shortcutVisible(spacing, 'format', '', false)).toBe(true)
    expect(shortcutVisible(spacing, 'all', label, false)).toBe(true)
    expect(shortcutVisible(spacing, 'all', 'cjk-latin', false)).toBe(true)
  }
  configure({ language: 'system' }, false)
})
