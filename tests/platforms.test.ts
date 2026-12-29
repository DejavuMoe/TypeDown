import { readFile, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import { expect, open, test } from 'nsh/test'
import { inFolder, launch, openPath } from './kit'

// These exercise NSH's platform-specific binding and layout code. The
// independent `native` task runs the ui-*.test.ts files against the real desktop host.
for (const platform of ['macos', 'linux', 'windows'] as const) {
  const apple = platform === 'macos'
  test(`${platform} menus, questions and the file tree are TypeDown’s own, in the platform’s keys and words`, () => inFolder(async root => {
    const file = join(root, 'note.md'), trashed: string[] = [], revealed: string[] = [], bars: unknown[] = [], popups: unknown[] = []
    await writeFile(file, '# Note\n\ntext')
    const app = await launch({ platform, locale: 'en-US', modules: { 'nsh/desktop': {
      'Application.launch': { args: ['note.md'], cwd: root }, revealPath: (path: string) => { revealed.push(path) },
      moveToTrash: async (path: string) => { trashed.push(path); await unlink(path) },
      'Menu.setApplicationMenu': (items: unknown) => { bars.push(items) }, 'Menu.popup': (items: unknown) => { popups.push(items) } } } })
    await app.waitFor('id:heading-0')
    // Only the Mac has a menu bar of the system's, with the app's own menu first.
    expect(bars.length > 0).toBe(apple)
    if (apple) {
      const macBar = bars.at(-1) as { label: string; submenu?: { label?: string }[] }[]
      expect(macBar.map(menu => menu.label)).toEqual(['TypeDown', 'File', 'Edit', 'Paragraph', 'Format', 'View'])
      expect(macBar[0].submenu?.map(item => item.label).filter(Boolean)).toEqual(
        ['About TypeDown', 'Check for Updates…', 'Preferences…'])
      expect(macBar.find(menu => menu.label === 'Paragraph')?.submenu?.at(-1)?.label).toBe('Table')
    }
    // The ≡ menu names the keys of the platform beside its rows.
    await app.press('id:menu')
    await app.waitFor('id:menu-save')
    for (const key of apple ? ['⌘S', '⇧⌘S'] : ['Ctrl+S', 'Ctrl+Shift+S']) expect(app.texts()).toContain(key)
    // The exports have no default keys: the menu is where they are asked for.
    expect(app.accessibility('id:menu-exportHtml')?.label).toBe('Export Printable HTML…')
    await app.press('id:menu-tab-edit')
    await app.waitFor('id:menu-copyAiContext')
    expect(app.texts()).toContain(apple ? '⇧⌘Z' : 'Ctrl+Y')
    // The document goes to the clipboard as one block for an assistant, and nothing goes anywhere else.
    await app.press('id:menu-copyAiContext')
    const bundle = '# Context Bundle\n\n## File: note.md\n```markdown\n# Note\n\ntext\n```\n'
    await app.waitFor(`text:Copied AI context: 1 file, ~${Math.ceil(bundle.length / 3.5)} tokens`)
    expect([app.clipboard(), app.requests().length]).toEqual([bundle, 0])
    // The menu of a file in the tree is the same paper, with the platform's names for its bin and its files.
    const bin = platform === 'windows' ? 'Recycle Bin' : 'Trash'
    const files = apple ? 'Finder' : platform === 'windows' ? 'Explorer' : 'File Manager'
    const fileMenu = async (row: string) => {
      await app.rightClick('id:file-note.md')
      await app.waitFor('id:menu-' + row)
    }
    await openPath(app, root)
    await app.waitFor('id:file-note.md')
    await fileMenu('reveal')
    // A note and a folder are named in a row of the tree, so neither opens a card.
    expect(['newNote', 'newFolder', 'rename', 'trash', 'copyPath', 'copyAiContext', 'reveal']
      .map(id => app.accessibility('id:menu-' + id)?.label)).toEqual(
      ['New Note', 'New Folder', 'Rename…', `Move to ${bin}`, 'Copy Path', 'Copy for AI Context', `Reveal in ${files}`])
    await app.press('id:menu-reveal')
    await app.waitUntil(() => revealed.length === 1)
    await fileMenu('copyPath')
    await app.press('id:menu-copyPath')
    await app.waitFor('text:Path copied')
    expect([revealed, app.clipboard()]).toEqual([[file], file])
    // An unsaved edit is asked about on a card. Escape leaves everything as it is.
    await app.type('id:rich', 'More ')
    await app.waitFor('id:file-dot-note.md')
    await app.keyboard.press('mod+w')
    await app.waitFor('id:confirm')
    expect(app.texts()).toContain('Save changes to “note.md”?')
    expect(['confirm-discard', 'confirm-cancel', 'confirm-primary'].map(id => app.accessibility('id:' + id)?.label)).toEqual(['Don’t Save', 'Cancel', 'Save'])
    await app.keyboard.press('escape')
    await app.waitFor('id:confirm', { state: 'gone' })
    expect(app.shows('id:file-dot-note.md')).toBe(true)
    // The file goes to the bin after a question that Return answers. Its unsaved words stay, as an untitled draft.
    await fileMenu('trash')
    await app.press('id:menu-trash')
    await app.waitFor('id:confirm')
    expect(app.texts()).toContain(`Move “note.md” to the ${bin}?`)
    expect(app.texts()).toContain(`The note leaves its folder. It can be restored from the ${bin}. Unsaved edits stay as an untitled draft.`)
    expect(app.accessibility('id:confirm-primary')?.label).toBe(`Move to ${bin}`)
    await app.keyboard.press('enter')
    await app.waitFor(`text:Moved “note.md” to the ${bin}`)
    expect([trashed, app.shows('id:file-note.md'), app.shows('id:conflict')]).toEqual([[file], false, false])
    expect([app.accessibility('id:doc-title')?.label, app.shows('id:doc-dot-0'), app.texts().includes('More Note')]).toEqual(['Untitled', true, true])
    // The draft is no longer in the folder, so it is listed with the open documents above the tree.
    expect([app.accessibility('id:doc-0')?.label, app.accessibility('id:doc-0')?.description, app.shows('id:doc-1')]).toEqual(['Untitled', 'Not saved', false])
    // Nothing was asked of the system: no dialog, no menu popped up.
    expect([app.dialogs().length, app.menu(), popups.length]).toEqual([0, null, 0])
  }), 30000)
  test(`${platform} find leaves text fields in control and replace opens with the platform key`, async () => {
    const app = await launch({ platform, width: 680, height: 460, locale: 'en-US' })
    await app.paste('id:rich', { text: 'Rose\n\nRose Rose' })
    await app.keyboard.press('mod+f')
    await app.type('id:query', 'noise')
    await app.waitFor('text:0')
    await app.keyboard.press('mod+a')
    await app.type('id:query', 'Rose')
    await app.waitFor('text:1/3')
    await app.keyboard.press('mod+b')
    await app.keyboard.press(apple ? 'mod+alt+f' : 'mod+h')
    await app.waitFor('id:replacement')
    const bar = app.layout('id:find-bar')!, side = app.layout('id:side')!
    expect(bar.x).toBeGreaterThan(side.x + side.width)
    expect(bar.x + bar.width).toBeLessThan(680)
    await app.type('id:replacement', 'Tea')
    await app.press('id:replace-all')
    await app.waitFor('text:0')
    await app.keyboard.press('escape')
    await app.keyboard.press('mod+/')
    expect(app.value('id:source')).toBe('Tea\n\nTea Tea')
  })

  test(`${platform} command palette, a second document and a web picture asked for by GET alone`, async () => {
    const app = await launch({ platform, width: 680, height: 460, locale: 'en-US' })
    await app.paste('id:rich', { text: 'A **real** word' })
    await app.keyboard.press('mod+shift+p')
    await app.type('label:Search commands', 'typewriter')
    await app.keyboard.press('enter')
    await app.waitUntil(() => app.accessibility('id:do-typewriter')?.pressed === 'true')
    await app.keyboard.press('f9')
    // The margin of a page this narrow has no room for the count, and it never lies over the text.
    expect(app.shows('id:status')).toBe(false)
    await app.keyboard.press(apple ? 'mod+t' : 'mod+n')
    expect([app.shows('id:doc-1'), app.accessibility('id:doc-1')?.selected]).toEqual([true, true])
    await app.keyboard.press('mod+/')
    await app.paste('id:source', { text: '# Web\n\n![no](https://example.net/a.png)\n\n$x^2$' })
    await app.keyboard.press('mod+/')
    await app.waitFor('id:rich')
    await app.waitUntil(() => app.texts().some(text => text === 'Web' || text === '# Web'))
    // Nothing but the picture itself is asked of the web, and only to read it.
    expect(app.requests().filter(r => r.method !== 'GET' || r.url !== 'https://example.net/a.png')).toEqual([])
    await app.keyboard.press('mod+/')
    expect(app.value('id:source')?.includes('https://example.net/a.png')).toBe(true)
  })

  test(`${platform} narrow window, IME, table keys, Markdown and offline images`, async () => {
    const app = await launch({ platform, width: 680, height: 460, locale: 'zh-CN', reducedMotion: true })
    for (const id of ['side', 'rich', 'menu', 'doc-title', 'do-outline', 'do-source', 'do-settings']) {
      const box = app.layout('id:' + id)!
      expect(box.x >= 0 && box.x + box.width <= 680 && box.y >= 0 && box.y + box.height <= 460).toBe(true)
    }
    await app.compose('id:rich', 'pin')
    await app.compose('id:rich', '')
    await app.type('id:rich', '拼音')
    await app.keyboard.press('enter')
    await app.keyboard.press(apple ? 'mod+alt+t' : 'mod+t')
    await app.type('id:rich', 'Place')
    await app.keyboard.press('tab')
    await app.type('id:rich', 'Time')
    await app.keyboard.press('mod+enter')
    await app.keyboard.press('down')
    await app.type('id:rich', 'Lake')
    await app.keyboard.press('mod+/')
    const md = app.value('id:source') ?? ''
    expect(md.includes('拼音')).toBe(true)
    expect(md.includes('pin')).toBe(false)
    expect(md.includes('| Place | Time |')).toBe(true)
    expect(md.includes('|  | Lake |')).toBe(true)
    expect(md.split('\n').filter(line => line.startsWith('|')).length).toBe(5)
    await app.keyboard.press('mod+/')
    await app.keyboard.press('mod+n')
    await app.paste('id:rich', { text: '![offline](https://example.net/pic.png)' })
    await app.paste('id:rich', { html: '<img alt="x" src="https://example.net/html.jpg">', text: 'x' })
    expect(app.requests().length).toBe(0)
    await app.keyboard.press('mod+f')
    expect(app.shows('id:query')).toBe(true)
    await app.keyboard.press('escape')
    await app.press('id:do-settings')
    await app.waitFor('id:lang')
    await app.press('id:lang')
    await app.waitFor('id:lang-en')
    await app.press('id:lang-en')
    expect([app.shows('text:Back to Writing'), app.shows('text:General')]).toEqual([true, true])
    await app.press('id:prefs-back')
    await app.waitFor('id:preferences', { state: 'gone' })
    await app.press('id:do-sidebar')
    expect(app.shows('id:side')).toBe(false)
    await app.keyboard.press('mod+n')
    await app.keyboard.press(apple ? 'mod+alt+b' : 'mod+shift+m')
    await app.keyboard.press('mod+/')
    expect(app.value('id:source')).toBe('$$\nE = mc^2\n$$')
  })
}

test('task markers preserve adjacent bullets, caret and literal code', async () => {
  const app = await launch({ platform: 'linux' })
  await app.type('id:rich', '- paper')
  await app.keyboard.press('enter')
  await app.type('id:rich', '[x] pen')
  await app.type('id:rich', 'cil')
  await app.keyboard.press('mod+/')
  expect(app.value('id:source')).toBe('- paper\n\n- [x] pencil')
  await app.keyboard.press('mod+n')
  await app.type('id:rich', '``` ')
  await app.type('id:rich', '- [ ] still code')
  await app.keyboard.press('mod+/')
  expect(app.value('id:source')).toBe('```\n- [ ] still code\n```')
})

test('a quit request flushes the newest draft and discard removes it', async () => {
  const options = { width: 850, height: 600, locale: 'en-US' }
  const app = await launch(options)
  await app.type('id:rich', 'unsaved words')
  await app.quitRequest()
  expect(app.quit()).toBe(true)
  const storage = app.storage()
  expect(Object.keys(storage).some(key => key.endsWith('.draft'))).toBe(true)
  const next = await launch({ ...options, storage })
  await next.waitFor('text:unsaved words')
  expect(next.shows('id:toast')).toBe(true)
  // Closing asks on a card of TypeDown's own. Cancel keeps the words, and not saving lets go of the draft.
  await next.keyboard.press('mod+w')
  await next.waitFor('id:confirm')
  expect(next.texts()).toContain('Save changes to “Untitled”?')
  await next.press('id:confirm-cancel')
  await next.waitFor('id:confirm', { state: 'gone' })
  expect(next.texts().includes('unsaved words')).toBe(true)
  await next.keyboard.press('mod+w')
  await next.waitFor('id:confirm')
  await next.press('id:confirm-discard')
  await next.waitFor('id:confirm', { state: 'gone' })
  expect(next.texts().includes('unsaved words')).toBe(false)
  await next.waitUntil(() => !Object.keys(next.storage()).some(key => key.endsWith('.draft')))
  expect(next.dialogs().length).toBe(0)
})

// The exports have no keys of their own: they are asked for from the ≡ menu.
async function exportHtml(app: Awaited<ReturnType<typeof open>>) {
  await app.press('id:menu')
  await app.waitFor('id:menu-exportHtml')
  await app.press('id:menu-exportHtml')
}

test('#166 closing the window always quits directly without a system tray, and legacy whenClosed storage loads cleanly',
  async () => {
  const icons: unknown[] = [], modules = { 'nsh/desktop': { 'Tray.set': (icon: unknown) => { icons.push(icon) } } }
  const options = {
    platform: 'windows' as const, width: 850, height: 600, locale: 'en-US', modules,
    storage: { preferences: JSON.stringify({ whenClosed: 'tray', autoSave: false }) },
  }
  const app = await launch(options)
  expect(icons).toEqual([])
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  expect(app.shows('id:when-closed')).toBe(false)
  expect(app.texts().some(t => /When the Window Closes|Stay in Tray|Stay in Menu Bar/.test(t))).toBe(false)
  await app.press('id:prefs-back')
  await app.waitFor('id:preferences', { state: 'gone' })
  await app.type('id:rich', 'unsaved words')
  await app.window('main').pressClose()
  await app.waitUntil(() => app.quit())
  const storage = app.storage()
  expect(Object.keys(storage).some(key => key.endsWith('.draft'))).toBe(true)
  expect(storage.preferences ?? '').not.toContain('whenClosed')
  const next = await launch({ ...options, storage })
  await next.waitFor('text:unsaved words')
  // While an unsaved-change confirmation dialog is open, pressing close respects the confirmation flow and does not force-quit behind it.
  await next.keyboard.press('mod+w')
  await next.waitFor('id:confirm')
  await next.window('main').pressClose()
  expect([next.quit(), next.shows('id:confirm')]).toEqual([false, true])
  await next.press('id:confirm-discard')
  await next.waitFor('id:confirm', { state: 'gone' })
  await next.window('main').pressClose()
  await next.waitUntil(() => next.quit())
})

test('a folder and a note named at launch open from the working directory, each in its own place', () =>
  inFolder({ 'Notes/one.md': '', 'plain.txt': 'text', 'two.md': '# Two' }, async root => {
    const app = await launch({ modules: { 'nsh/desktop': {
      'Application.launch': { args: ['Notes', 'plain.txt', 'two.md'], cwd: root } } } })
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === 'two.md')
    await app.waitFor('id:file-one.md')
    expect(app.shows('id:doc-1')).toBe(false)
  }))

test('dev-host launch flags (such as --data-dir on Windows) never open as a workspace folder', () =>
  inFolder({ 'host-data/one.md': '', 'TypeDown/two.md': '', 'real/three.md': '' }, async root => {
    const app = await launch({ platform: 'windows', modules: { 'nsh/desktop': {
      'Application.launch': { args: ['--dev-server', 'ws://127.0.0.1:1/ws', '--data-dir', join(root, 'host-data'),
        '--name', 'TypeDown', '--background', '--headless', '--window-size', '1090x750'], cwd: root } } } })
    await app.waitFor('id:open-folder')
    expect(app.shows('id:file-one.md')).toBe(false)
    expect(app.shows('id:file-two.md')).toBe(false)
    // Arguments after `--` still pass through to the app.
    const next = await launch({ platform: 'windows', modules: { 'nsh/desktop': {
      'Application.launch': { args: ['--dev-server', 'ws://127.0.0.1:1/ws', '--data-dir', join(root, 'host-data'),
        '--', 'real'], cwd: root } } } })
    await next.waitFor('id:file-three.md')
  }))

test('a file named at launch opens, saves in place, exports, and a change on disk is shown before anything is lost', () =>
  inFolder(async root => {
    const file = join(root, 'note.md'), starts: (string | undefined)[] = []; let out = join(root, 'note.html')
    await writeFile(file, '# Launch\n\ntext')
    const app = await launch({ platform: 'windows', locale: 'en-US', modules: {
      'nsh/desktop': { 'Application.launch': { args: ['--inspect', '1090x750', 'note.md'], cwd: root },
        'FileDialog.saveFile': (asked: { directory?: string }) => { starts.push(asked.directory); return out } } } })
    await app.waitFor('id:heading-0')
    expect(app.texts().includes('note.md')).toBe(true)
    expect(app.shows('id:doc-dot-0')).toBe(false)
    await app.type('id:rich', 'New ')
    await app.waitFor('id:doc-dot-0')
    await app.keyboard.press('mod+s')
    await app.waitUntil(() => !app.shows('id:doc-dot-0'))
    expect(await readFile(file, 'utf8')).toBe('# New Launch\n\ntext')
    await exportHtml(app)
    // The Export sheet offers the four templates first; one press switches, and the choice is kept.
    await app.waitFor('id:export-sheet')
    for (const id of ['editorial', 'tech', 'social', 'minimal']) expect(app.shows('id:template-' + id)).toBe(true)
    expect(app.accessibility('id:template-editorial')?.checked).toBe('true')
    await app.press('id:template-tech')
    expect(app.accessibility('id:template-tech')?.checked).toBe('true')
    await app.press('id:confirm-primary')
    await app.waitFor('text:Exported note.html')
    // Where to put it is asked beside the document.
    expect(starts).toEqual([root])
    const page = await readFile(out, 'utf8')
    expect(page.startsWith('<!doctype html>') && page.includes('<h1>New Launch</h1><p>text</p>')).toBe(true)
    expect(page).toContain('data-template="tech"')
    expect(app.storage().preferences).toContain('"exportTemplate":"tech"')
    // The sheet remembers the last template: the next export opens on it, and Preferences hold no second copy.
    out = join(root, 'note2.html')
    await exportHtml(app)
    await app.waitFor('id:export-sheet')
    expect(app.accessibility('id:template-tech')?.checked).toBe('true')
    await app.press('id:template-minimal')
    await app.press('id:confirm-primary')
    await app.waitFor('text:Exported note2.html')
    expect(await readFile(out, 'utf8')).toContain('data-template="minimal"')
    await app.press('id:do-settings')
    await app.waitFor('id:preferences')
    for (const id of ['export-ask', 'template-default']) expect(app.shows('id:' + id)).toBe(false)
    await app.press('id:prefs-export')
    await app.waitFor('id:export-tools')
    for (const id of ['export-ask', 'template-default']) expect(app.shows('id:' + id)).toBe(false)
    await app.keyboard.press('escape')
    await app.waitFor('id:preferences', { state: 'gone' })
    out = join(root, 'note.html')
    // With an edit of its own the document keeps its text, and the bar offers what to do.
    await app.type('id:rich', 'Own ')
    await app.waitFor('id:doc-dot-0')
    await writeFile(file, '# Launch\n\nchanged elsewhere')
    await app.keyboard.press('mod+n')
    await app.press('id:doc-0')
    await app.waitFor('id:conflict')
    await app.press('id:compare-disk')
    await app.waitFor('id:compare')
    await app.waitFor('id:compare-layout-split')
    await app.press('id:compare-layout-unified')
    expect(app.shows('id:compare-stats')).toBe(true)
    await app.press('id:panel-close')
    await app.press('id:reload')
    await app.waitFor('id:confirm-primary')
    await app.press('id:confirm-primary')
    await app.waitFor('text:changed elsewhere')
    expect(app.shows('id:conflict')).toBe(false)
    // Local versions are a row of the ≡ menu.
    await app.press('id:menu')
    await app.waitFor('id:menu-versions')
    await app.press('id:menu-versions')
    await app.waitFor('id:chooser')
    await app.keyboard.press('enter')
    await app.waitFor('id:compare')
    await app.press('id:compare-copy')
    await app.waitFor('text:New Launch')
    expect(app.shows('id:doc-2')).toBe(true)
    expect(await readFile(file, 'utf8')).toBe('# Launch\n\nchanged elsewhere')
  }), 20000)
