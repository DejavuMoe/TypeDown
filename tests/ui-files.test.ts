// Open documents, folders, the tree and Quick Open.
// `check` runs it on the simulated desktop and `native` on the system's own.
import { mkdir, readFile, readdir, writeFile } from 'fs/promises'
import { basename, dirname, join } from 'path'
import { pathToFileURL } from 'url'
import { expect, test } from 'nsh/test'
import { treeIndent } from '../src/panels'
import { box, folderMenu, inFolder, launch, openPath, solidPng, source, taken } from './kit'

test('documents close from their list after asking on a card of TypeDown’s own, and the title is typed over in place',
  async () => {
  const app = await launch()
  expect(app.shows('id:doc-dot-0')).toBe(false)
  await app.type('id:rich', 'one')
  expect(app.shows('id:doc-dot-0')).toBe(true)
  await app.keyboard.press('mod+n')
  await app.type('id:rich', 'two')
  await app.waitFor('id:doc-1')
  // Only edited documents wear the amber dot in the list (no blue dots on clean open files, no header dirty dot).
  expect(['doc-dot-0', 'doc-dot-1'].map(id => app.shows('id:' + id))).toEqual([true, true])
  expect(['doc-0', 'doc-1'].map(id => app.accessibility('id:' + id)?.description)).toEqual(['未保存', '未保存'])
  await app.hover('id:doc-1')
  await app.press('id:doc-close-1')
  await app.waitFor('id:confirm-title')
  // The card names the document and says what is at stake. Its answers stand at the right, the primary one last.
  expect(app.texts()).toContain('保存对「未命名」的修改？')
  expect(app.texts()).toContain('不保存将丢弃这个文稿中未保存的编辑。')
  const answers = ['confirm-discard', 'confirm-cancel', 'confirm-primary']
  expect(answers.map(id => app.accessibility('id:' + id)?.label)).toEqual(['不保存', '取消', '保存'])
  const [discard, cancel, save] = answers.map(id => box(app, id)), title = box(app, 'confirm-title')
  expect(discard.x + discard.width).toBeLessThan(cancel.x)
  expect(cancel.x + cancel.width).toBeLessThan(save.x)
  expect(discard.x).toBeGreaterThan(title.x + 120)
  expect(Math.abs(save.x + save.width - (title.x + title.width))).toBeLessThan(1)
  expect(Math.abs(save.y - cancel.y) + Math.abs(save.y - discard.y)).toBeLessThan(1)
  expect(save.y).toBeGreaterThan(title.y + title.height)
  // Paper, one radius, a hairline: the same card in every corner of the app.
  expect(app.viewStyle('id:confirm-primary')?.cornerRadii).toEqual([7, 7, 7, 7])
  // The card has the keyboard. What is typed while it is up goes nowhere, also when the window changes size
  // under it. Escape cancels it, and the document has the keyboard again.
  await app.keyboard.press('x')
  await app.setViewport(1000, 700)
  await app.keyboard.press('y')
  await app.setViewport(1090, 750)
  expect(app.texts().includes('two')).toBe(true)
  await app.keyboard.press('escape')
  await app.waitFor('id:confirm-title', { state: 'gone' })
  expect(app.shows('id:doc-1')).toBe(true)
  await app.keyboard.press('z')
  await app.waitUntil(() => app.texts().includes('twoz'))
  await app.press('id:doc-close-1')
  await app.waitFor('id:confirm-cancel')
  await app.press('id:confirm-cancel')
  await app.waitFor('id:confirm-title', { state: 'gone' })
  expect(app.texts().includes('twoz')).toBe(true)
  await app.press('id:doc-close-1')
  await app.waitFor('id:confirm-discard')
  await app.press('id:confirm-discard')
  await app.waitFor('id:doc-1', { state: 'gone' })
  expect(app.texts().includes('one')).toBe(true)
  // Not one dialog or menu of the system's came up.
  expect([app.dialogs().length, app.menu()]).toEqual([0, null])
  // The title in the bar is typed over in place. Escape leaves it as it was; Return names the draft, which its
  // first save then offers.
  expect(app.accessibility('id:doc-title')?.label).toBe('未命名')
  await app.press('id:doc-title')
  await app.waitFor('id:doc-title-input')
  expect(app.value('id:doc-title-input')).toBe('未命名')
  await app.keyboard.press('escape')
  await app.waitFor('id:doc-title-input', { state: 'gone' })
  expect(app.accessibility('id:doc-title')?.label).toBe('未命名')
  await app.press('id:doc-title')
  await app.waitFor('id:doc-title-input')
  await app.clear('id:doc-title-input')
  await app.type('id:doc-title-input', '周记')
  await app.submit('id:doc-title-input')
  await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '周记')
  expect([app.accessibility('id:doc-0')?.label, app.shows('id:doc-title-input')]).toEqual(['周记', false])
  await app.waitFor('id:open-folder')
  // The sidebar folds away from its switch, and comes back from it.
  await app.press('id:do-sidebar')
  expect(app.shows('id:side')).toBe(false)
  await app.press('id:do-sidebar')
  expect(app.shows('id:open-folder')).toBe(true)
}, 20000)

test('long titles stay on one line in the bar and in the list of open documents, however narrow the window', async () =>
  inFolder(async root => {
    const names = ['这是一个非常非常长的中文文稿标题用来检查列表与标题栏不会互相重叠.md', 'quarterly-planning-notes-2026-final-v3.md',
      '短.md', 'A really long English document title that must end early.md', '另一个很长很长的标题测试文件名称与路径.md']
    for (const name of names) await writeFile(join(root, name), '# ' + name)
    const app = await launch()
    for (const name of names) await openPath(app, join(root, name))
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === names[4])
    // A note opens with its caret in its title, and the outline marks that section before anything is pressed.
    await app.waitUntil(() => app.accessibility('id:heading-0')?.selected === true)
    expect(app.count('id:outline-mark')).toBe(1)
    await app.type('id:rich', 'x')
    await app.waitFor('id:doc-dot-4')
    await app.waitFor('id:doc-4')
    const check = (width: number, live: number) => {
      const side = box(app, 'side'), rows = names.map((_, i) => box(app, `doc-${i}`))
      rows.forEach((row, i) => {
        const title = box(app, `doc-title-${i}`), close = box(app, `doc-close-${i}`)
        // Rows of 30 points, two apart. At rest the title reclaims the full row width while the close button overlays on hover.
        expect(row.height).toBe(30)
        if (i) expect(row.y - rows[i - 1].y).toBe(32)
        expect(title.height).toBeLessThan(24)
        expect(title.x + title.width).toBeLessThan(row.x + row.width + 0.5)
        if (i === 0) expect(title.x + title.width).toBeGreaterThan(close.x)
        expect(close.x + close.width).toBeLessThan(side.x + side.width + 0.5)
      })
      expect(names.map((_, i) => app.accessibility(`id:doc-${i}`)?.label)).toEqual(names)
      expect(names.map((_, i) => app.accessibility(`id:doc-${i}`)?.selected)).toEqual(names.map((_, i) => i === live))
      // Only edited documents show a dot (no blue dots on clean open files); clean rows still keep the slot aligned.
      expect(names.map((_, i) => app.shows(`id:doc-dot-${i}`))).toEqual([false, false, false, false, true])
      const dot = box(app, 'doc-dot-4')
      expect([dot.width, dot.height]).toEqual([6, 6])
      expect(dot.x + 6).toBeLessThan(box(app, 'doc-title-4').x - 16)
      expect(names.map((_, i) => app.accessibility(`id:doc-${i}`)?.description ?? '')).toEqual(names.map((_, i) =>
        i === 4 ? '未保存' : ''))
      // In the bar the title stays on its line inside the page, and the dot follows it. The tools at the foot of
      // the files stay inside the window.
      const bar = box(app, 'doc-title'), page = box(app, 'rich'), source = box(app, 'do-source')
      expect(app.accessibility('id:doc-title')?.label).toBe(names[live])
      expect([bar.x > page.x - 0.5, bar.x + bar.width < page.x + page.width + 0.5, bar.height < 30]).toEqual([true,
        true, true])
      expect(source.x + source.width).toBeLessThan(width + 0.5)
    }
    check(1090, 4)
    await app.setViewport(680, 460)
    await app.waitUntil(() => box(app, 'do-source').x + box(app, 'do-source').width < 680)
    check(680, 4)
    // Ctrl+Tab goes on to the next document, the first after the last, and the list marks it.
    await app.keyboard.press('ctrl+tab')
    await app.waitUntil(() => app.accessibility('id:doc-0')?.selected === true)
    check(680, 0)
  }), 40000)

// A row drawn in a cell used before once slid in from far above the list, so a folder opened a second time showed
// a gap where its first row belongs. The clock stands still here: a row that is on its way is seen on its way.
// The native hosts of macOS and Linux cannot stop it, and there only where the rows end up is asked.
test('a note in the list tells its path, and over its close button only what the button does', async () => inFolder(
  { 'a.md': '# A', 'b.md': '# B' }, async root => {
    const app = await launch(), path = join(root, 'a.md'), shows = (text: string) => app.texts().some(t => t.includes(text))
    for (const name of ['a.md', 'b.md']) await openPath(app, join(root, name))
    await app.waitFor('id:doc-title-1')
    const row = app.texts('id:doc-title-0')[0] === 'a.md' ? 0 : 1
    await app.hover('id:doc-title-' + row)
    await app.waitUntil(() => shows(path))
    await app.hover('id:doc-close-' + row)
    await app.waitUntil(() => shows('关闭文稿') && !shows(path))
  }), 20000)

test('a folder opened again shows every row in its place at once', async () => inFolder(async root => {
  for (const dir of ['甲', '乙']) { await mkdir(join(root, dir))
    for (const n of [1, 2, 3]) await writeFile(join(root, dir, `${dir}${n}.md`), '# x') }
  await writeFile(join(root, '末.md'), '# x')
  const app = await launch({ clock: {} })

  await openPath(app, root)
  await app.waitFor('id:file-甲')
  const inPlace = (dir: string, shown: boolean) => { const top = box(app, 'file-' + dir).y
    expect([1, 2, 3].map(n => app.layout(`id:file-${dir}${n}.md`)).map(row => row && Math.round(row.y - top)))
      .toEqual(shown ? [30, 60, 90] : [null, null, null]) }
  // What is under the folders is read ahead, a moment after they are listed.
  await app.wait(1000)
  const stops = await taken((async () => { await app.clock!.pause(); await app.clock!.resume() })())
  for (const dir of ['甲', '乙', '甲']) for (const shown of [true, false]) {
    if (stops) app.clock!.pause()
    await app.press('id:file-' + dir)
    if (stops) { inPlace(dir, shown); app.clock!.resume() }
    await app.wait(stops ? 400 : 1000)
    inPlace(dir, shown)
  }
}), 40000)

test('the rows of a folder that shuts are gone at once and only drawn until they are covered, and not where motion is reduced',
  () => inFolder({ '甲/一.md': '# 一', '甲/二.md': '# 二', '乙.md': '# 乙' }, async root => {
    for (const reducedMotion of [false, true]) {
      const app = await launch({ clock: {}, reducedMotion }), drawn = () => app.count('id:leaving-一.md')
      await openPath(app, root)
      await app.waitFor('id:file-乙.md')
      await app.wait(1000)
      await app.press('id:file-甲')
      await app.waitFor('id:file-一.md')
      await app.wait(1000)
      const stops = await taken((async () => { await app.clock!.pause(); await app.clock!.resume() })())
      if (stops) app.clock!.pause()
      await app.press('id:file-甲')
      expect([app.count('id:file-一.md'), app.accessibility('id:file-甲')?.expanded ?? false]).toEqual([0, false])
      if (stops) expect([drawn(), app.accessibility('id:leaving-一.md')]).toEqual([reducedMotion ? 0 : 1, null])
      // Pressed again on its way it is open again, with rows of its own.
      await app.press('id:file-甲')
      expect([app.count('id:file-一.md'), drawn()]).toEqual([1, 0])
      await app.press('id:file-甲')
      if (stops) app.clock!.resume()
      await app.waitUntil(() => !drawn() && !app.count('id:file-一.md'))
      expect(box(app, 'file-乙.md').y - box(app, 'file-甲').y).toBeCloseTo(30, 0)
    }
  }), 40000)

test('a folder is opened from a menu, left with one press, and its notes are made and renamed in the tree',
  async () => inFolder(async root => {
    await mkdir(join(root, '归档'))
    await writeFile(join(root, '山湖.md'), '# 山湖\n\nLake')
    const app = await launch()
    // No folder is open at first: the pane lists the open documents, and the one way to a folder is the button at
    // their head. Nothing under them says it a second time.
    await app.waitFor('id:open-folder')
    expect([app.shows('id:tree'), app.shows('id:folder-menu'), app.shows('id:open-folder-row'),
      app.texts().filter(text => text.includes('打开文件夹')).length]).toEqual([false, false, false, 0])
    expect(app.texts()).not.toContain('还没有打开文件夹')
    // Its menu has the two dialogs of the system, which no test opens.
    await app.press('id:open-folder')
    await app.waitFor('id:menu-openFolder')
    expect([app.accessibility('id:menu-openFile')?.label, app.accessibility('id:menu-openFolder')?.label,
      app.shows('id:menu-recent-0'), app.shows('id:menu-clearRecent')]).toEqual(['打开文稿…', '打开文件夹…', false, false])
    await app.keyboard.press('escape')
    await app.waitFor('id:paper-menu', { state: 'gone' })
    expect(app.shows('id:open-folder')).toBe(true)
    // A path opens the folder too. Its name heads the tree beside two buttons: a new note, and the menu of the folder.
    await openPath(app, root)
    await app.waitFor('id:file-山湖.md')
    expect(app.texts()).toContain(basename(root))
    const ids = ['new-note', 'folder-menu'], tools = ids.map(id => box(app, id))
    expect(tools[1].x).toBeGreaterThan(tools[0].x + tools[0].width - 0.5)
    expect(ids.map(id => app.accessibility('id:' + id)?.label)).toEqual(['新建文稿', '更多操作'])
    // Both are compact (24 points), so the folder's name keeps most of the row.
    expect(tools.map(tool => [tool.width, tool.height])).toEqual(ids.map(() => [24, 24]))
    expect(box(app, 'folder-name').width).toBeGreaterThan(box(app, 'side').width / 2)
    // The menu holds the rest, and what is listed is ticked in it. It is the one the right button opens.
    const shown = () => app.accessibility('id:menu-showAllFiles')?.checked
    for (const ask of [() => app.press('id:folder-menu'), () => app.rightClick('id:folder-name')]) {
      await ask()
      await app.waitFor('id:menu-newFolder')
      for (const id of ['openFolder', 'closeFolder', 'reveal']) expect(app.shows('id:menu-' + id)).toBe(true)
      expect(shown()).toBe('false')
      await app.keyboard.press('escape')
      await app.waitFor('id:paper-menu', { state: 'gone' })
    }
    await folderMenu(app, 'showAllFiles')
    await app.press('id:folder-menu')
    await app.waitUntil(() => shown() === 'true')
    await app.press('id:menu-showAllFiles')
    await app.waitFor('id:paper-menu', { state: 'gone' })
    // The untitled document is not in the folder, so it is listed above it with the open documents.
    expect([app.accessibility('id:doc-0')?.label, app.shows('id:open-new')]).toEqual(['未命名', true])
    // A folder by its path takes the place of the one that is open.
    await openPath(app, join(root, '归档'))
    await app.waitUntil(() => app.texts().includes('这个文件夹里没有 Markdown 文件。'))
    // The folder around it is a row of the menu of the open folder.
    await app.rightClick('id:folder-name')
    await app.waitFor('id:menu-parent')
    expect(app.accessibility('id:menu-parent')?.label).toBe('打开上级文件夹')
    await app.press('id:menu-parent')
    await app.waitFor('id:file-山湖.md')
    // A note is named in a row of its own in the tree, the name chosen up to its extension, so a key typed takes
    // its place. A taken name is refused under the folder's name, and the row stays for another.
    await app.press('id:new-note')
    await app.waitFor('id:naming-input')
    expect([app.value('id:naming-input'), app.shows('id:confirm-input')]).toEqual(['未命名.md', false])
    await app.keyboard.press('x')
    await app.waitUntil(() => app.value('id:naming-input') === 'x.md')
    await app.clear('id:naming-input')
    await app.type('id:naming-input', '山湖')
    await app.submit('id:naming-input')
    await app.waitFor('id:naming-problem')
    expect(app.texts()).toContain('同名文件或文件夹已存在')
    await app.clear('id:naming-input')
    await app.type('id:naming-input', '周报')
    await app.submit('id:naming-input')
    await app.waitFor('id:file-周报.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '周报.md')
    expect([app.shows('id:naming-input'), app.shows('id:naming-problem')]).toEqual([false, false])
    // A folder is named the same way, and Escape leaves nothing made.
    await folderMenu(app, 'newFolder')
    await app.waitFor('id:naming-input')
    expect(app.value('id:naming-input')).toBe('新建文件夹')
    await app.keyboard.press('escape')
    await app.waitFor('id:naming-input', { state: 'gone' })
    expect((await readdir(root)).sort()).toEqual(['山湖.md', '归档', '周报.md'].sort())
    // The note that is open is the tree's selected row, with no bar beside it.
    expect([app.count('id:file-mark'), app.accessibility('id:file-周报.md')?.selected]).toEqual([0, true])
    // The menu of a row is TypeDown's too, from the right button and from the row's ⋯.
    await app.rightClick('id:file-周报.md')
    await app.waitFor('id:paper-menu')
    for (const id of ['newNote', 'newFolder', 'rename', 'trash', 'copyPath', 'copyAiContext', 'reveal']) {
      expect(app.accessibility('id:menu-' + id)?.role).toBe('menuitem')
    }
    expect([box(app, 'paper-menu').width, box(app, 'menu-rename').height, app.menu()]).toEqual([232, 28, null])
    await app.press('id:menu-rename')
    await app.waitFor('id:confirm-input')
    expect(app.value('id:confirm-input')).toBe('周报.md')
    await app.clear('id:confirm-input')
    await app.type('id:confirm-input', '月报')
    await app.submit('id:confirm-input')
    await app.waitFor('id:file-月报.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '月报.md')
    expect([app.shows('id:file-周报.md'), (await readdir(root)).sort()]).toEqual([false, ['山湖.md', '归档', '月报.md']
      .sort()])
    await app.hover('id:file-月报.md')
    await app.press('id:file-menu-月报.md')
    await app.waitFor('id:menu-newFolder')
    await app.keyboard.press('escape')
    await app.waitFor('id:paper-menu', { state: 'gone' })
    // Reloading over an edit asks on the card, and Return takes its primary answer.
    await app.type('id:rich', 'unsaved')
    await app.waitFor('id:file-dot-月报.md')
    await app.press('id:menu')
    await app.waitFor('id:paper-menu')
    await app.press('id:menu-tab-file')
    await app.press('id:menu-reload')
    await app.waitFor('id:confirm-title')
    expect(app.texts()).toContain('放弃编辑并重新载入？')
    await app.keyboard.press('enter')
    await app.waitFor('id:file-dot-月报.md', { state: 'gone' })
    expect([app.texts().includes('unsaved'), await readFile(join(root, '月报.md'), 'utf8')]).toEqual([false, ''])
    // One press on a note opens it; one on a folder opens or closes it.
    await app.press('id:file-山湖.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '山湖.md')
    expect(app.accessibility('id:file-山湖.md')?.selected).toBe(true)
    await app.press('id:file-月报.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '月报.md')
    // Leaving the folder takes its documents along. One with edits asks first, and a question left unanswered
    // keeps the folder and the documents as they were.
    await app.type('id:rich', 'kept?')
    await app.waitFor('id:file-dot-月报.md')
    await folderMenu(app, 'closeFolder')
    await app.waitFor('id:confirm-title')
    expect(app.texts()).toContain('保存对「月报.md」的修改？')
    await app.press('id:confirm-cancel')
    await app.waitFor('id:confirm-title', { state: 'gone' })
    expect([app.shows('id:tree'), app.accessibility('id:doc-title')?.label]).toEqual([true, '月报.md'])
    await folderMenu(app, 'closeFolder')
    await app.waitFor('id:confirm-discard')
    await app.press('id:confirm-discard')
    await app.waitFor('id:tree', { state: 'gone' })
    // Those as they are on disk close without a word: no document is left, none is made, and nothing was written.
    await app.waitFor('id:vacant')
    expect([app.count('id:doc-0'), app.shows('id:recent-folders'), await readFile(join(root, '月报.md'), 'utf8')])
      .toEqual([0, false, ''])
    await app.waitUntil(() => JSON.parse(app.storage().workspace ?? '{}').folder === '')
    // The folders opened before are offered in the menu a folder is opened from, not in the sidebar.
    await app.press('id:open-folder')
    await app.waitFor('id:menu-recent-0')
    expect([0, 1].map(i => app.accessibility('id:menu-recent-' + i)?.label)).toEqual([basename(root), '归档'])
    await app.press('id:menu-recent-0')
    await app.waitFor('id:file-山湖.md')
    // In the menu of the open folder the others follow the two rows that open, and the list can be cleared.
    await folderMenu(app, 'clearRecent')
    await app.press('id:folder-menu')
    await app.waitFor('id:menu-openFolder')
    expect([app.shows('id:menu-openFile'), app.shows('id:menu-recent-0')]).toEqual([true, false])
    await app.keyboard.press('escape')
    await app.waitFor('id:paper-menu', { state: 'gone' })
    expect([app.dialogs().length, app.menu()]).toEqual([0, null])
  }), 60000)

test('a folder dropped on the page opens in the tree and leaves the draft alone', () =>
  inFolder({ 'My notes/one.md': '# One' }, async root => {
    const app = await launch()
    await app.type('id:rich', 'draft')
    const folder = pathToFileURL(join(root, 'My notes')).href + '/'
    if (!await taken(app.dropFiles('id:rich', [folder]))) return
    await app.waitFor('id:file-one.md')
    expect(await source(app)).toBe('draft')
  }))

test('a folder that stood open in the tree is open again after a restart', async () =>
  inFolder({ '归档/旧稿.md': '', '山湖.md': '' }, async root => {
    const storage = { workspace: JSON.stringify({ paths: [], folder: root, folders: [root] }) }
    const app = await launch({ storage })
    await app.press('id:file-归档')
    await app.waitFor('id:file-旧稿.md')
    await app.waitUntil(() => JSON.parse(app.storage().workspace ?? '{}').expanded?.length === 1)
    const kept = app.storage()
    const again = await launch({ storage: kept })
    await again.waitFor('id:file-旧稿.md')
    // Shut by hand, it stays shut.
    await again.press('id:file-归档')
    await again.waitFor('id:file-旧稿.md', { state: 'gone' })
    await again.waitUntil(() => JSON.parse(again.storage().workspace ?? '{}').expanded?.length === 0)
  }), 60000)

test('a file is opened by itself from a folder that is not opened with it, and the page has the keys', async () =>
  inFolder(async root => {
    for (const [name, text] of [['一.md', '# 一'], ['二.md', '# 二']]) await writeFile(join(root, name), text)
    const app = await launch()
    await openPath(app, join(root, '一.md'))
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '一.md')
    await openPath(app, join(root, '二.md'))
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '二.md')
    expect([app.shows('id:tree'), app.count('id:doc-1')]).toEqual([false, 1])
    // One that is open already is shown, not opened twice.
    await openPath(app, join(root, '一.md'))
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '一.md')
    expect(app.shows('id:doc-2')).toBe(false)
    await app.keyboard.press('mod+end')
    await app.keyboard.press('x')
    await app.waitUntil(() => app.texts().includes('一x'))
  }), 30000)

test('sidebar actions show the same row tint on hover and keyboard focus without moving long names', () => {
  const other = 'Other notes for the quarterly review and the next planning meeting.md'
  return inFolder({ 'Shelf/Inside.md': 'Inside', 'Note.md': 'Note', [other]: 'Other' }, async root => {
    const app = await launch({ reducedMotion: true, storage: { preferences: JSON.stringify({ appearance: 'light' }) } })
    await app.type('id:rich', 'Draft')
    await openPath(app, root)
    await app.waitFor('id:file-Note.md')
    await app.press('id:file-Note.md')
    await app.waitUntil(() => app.accessibility('id:file-Note.md')?.selected === true)
    const rows = [['file-Shelf', 'file-new-Shelf', 'tab'], ['file-' + other, 'file-menu-' + other, 'tab'],
      ['doc-0', 'doc-close-0', 'shift+tab']] as const
    const style = (id: string) => app.viewStyle('id:' + id)
    const label = () => {
      const { x, width, height } = app.layout('id:file-' + other + ' >> text:' + other)!
      return [x, width, height]
    }
    const resting = label()
    const check = (row: string, button: string) => {
      expect(style(button)?.effectiveOpacity).toBe(1)
      expect(style(row)?.backgroundColor).toBe('#e6e4dc73')
      if (row === 'file-' + other) expect(label()).toEqual(resting)
    }
    for (const [row, button] of rows) {
      await app.hover('id:' + row)
      check(row, button)
    }
    // Leave the pointer off the sidebar and the tree selection inside Shelf, away from the buttons we visit.
    await app.press('id:file-Shelf')
    await app.waitFor('id:file-Inside.md')
    await app.hover('id:rich')
    await app.keyboard.press('down')
    for (const [row, button, key] of rows) {
      expect(style(button)?.effectiveOpacity).toBe(0)
      for (let n = 0; n < 16 && style(button)?.effectiveOpacity !== 1; n++) await app.keyboard.press(key)
      check(row, button)
    }
  })
}, 30000)

test('a row of the tree is as wide as the pane: a long name ends before the ⋯ at its end, at any width of the sidebar',
  async () => inFolder(async root => {
    const names = ['2026 年度产品路线图与季度复盘（完整长标题版本，用于检查文件树的行宽）.md', '短.md']
    for (const name of names) await writeFile(join(root, name), '# ' + name)
    const app = await launch()
    await openPath(app, root)
    await app.waitFor('id:file-短.md')
    const check = () => {
      const tree = box(app, 'tree')
      for (const name of names) {
        const row = box(app, 'file-' + name), more = box(app, 'file-menu-' + name)
        // The row lies inside the tree and its button is at the end of it: at the edge of the pane beside a short
        // name too, and never past that edge, where a long name used to push it out of reach.
        expect(row.x).toBeGreaterThan(tree.x)
        expect(row.x + row.width).toBeLessThan(tree.x + tree.width + 0.5)
        expect(more.x + more.width).toBeLessThan(row.x + row.width + 0.5)
        expect(tree.x + tree.width - (more.x + more.width)).toBeLessThan(12)
      }
    }
    check()
    // The rows follow the sidebar when it is made wider.
    const before = box(app, 'side').width
    await app.drag('id:splitter', { x: 60 })
    await app.waitUntil(() => box(app, 'side').width > before + 40)
    await app.waitUntil(() => box(app, 'file-短.md').width > before + 24)
    check()
  }), 30000)

test('Quick Open narrows to the notes that hold the query, and Return on a typed path opens it, a folder of open notes too',
  async () => inFolder(async root => {
    for (const name of ['山湖.md', '周报.md', '月报.md']) await writeFile(join(root, name), '')
    const app = await launch(), ask = 'label:搜索文稿名和内容，或输入完整路径'
    // A note of the folder is open and recent. The folder is what was typed, and it is what Return opens.
    await openPath(app, join(root, '山湖.md'))
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '山湖.md')
    await openPath(app, root)
    await app.waitFor('id:file-周报.md')
    // Opening the folder opened no other note: the one in it is marked in the tree, and no other is open.
    expect([app.accessibility('id:doc-title')?.label, app.shows('id:open-docs')]).toEqual(['山湖.md', false])
    // With the files folded away, these two names are on screen only as rows of Quick Open.
    await app.press('id:do-sidebar')
    await app.waitFor('id:tree', { state: 'gone' })
    const rows = () => ['周报.md', '月报.md'].filter(name => app.texts().includes(name)).join()
    expect(rows()).toBe('')
    await app.keyboard.press('mod+p')
    await app.waitUntil(() => rows() === '周报.md,月报.md')
    // A query that no name or path holds leaves no row, and one that a name holds leaves that note's.
    await app.type(ask, '周末')
    await app.waitUntil(() => rows() === '' && app.texts().includes('没有匹配项'))
    await app.clear(ask)
    await app.type(ask, '周')
    await app.waitUntil(() => rows() === '周报.md')
    await app.keyboard.press('enter')
    await app.waitFor('id:panel', { state: 'gone' })
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '周报.md')
    // Both notes are open now. Quick Open lists them first, the one shown included, before the recent files.
    await app.keyboard.press('mod+p')
    await app.waitFor('id:chooser')
    expect(app.texts()).toContain('已打开文稿')
    await app.keyboard.press('escape')
  }), 30000)

test('the title in the bar renames a saved note on disk, and the tree and the list follow', () =>
  inFolder(async root => {
    await writeFile(join(root, '旧名.md'), '# 旧名\n\nText')
    const app = await launch()
    await openPath(app, root)
    await app.waitFor('id:file-旧名.md')
    await app.press('id:file-旧名.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '旧名.md')
    await app.press('id:doc-title')
    await app.waitFor('id:doc-title-input')
    // The name is chosen up to its extension.
    expect(app.value('id:doc-title-input')).toBe('旧名.md')
    await app.keyboard.press('x')
    await app.waitUntil(() => app.value('id:doc-title-input') === 'x.md')
    await app.clear('id:doc-title-input')
    await app.type('id:doc-title-input', '新名')
    await app.submit('id:doc-title-input')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '新名.md')
    await app.waitFor('id:file-新名.md')
    expect([await readdir(root), app.shows('id:file-旧名.md'), await readFile(join(root, '新名.md'), 'utf8')])
      .toEqual([['新名.md'], false, '# 旧名\n\nText'])
    // A taken name is said, and the file stays as it was.
    await writeFile(join(root, '别的.md'), '')
    await app.press('id:doc-title')
    await app.waitFor('id:doc-title-input')
    await app.clear('id:doc-title-input')
    await app.type('id:doc-title-input', '别的')
    await app.submit('id:doc-title-input')
    await app.waitFor('id:toast')
    expect((await readdir(root)).sort()).toEqual(['别的.md', '新名.md'])
    expect(app.accessibility('id:doc-title')?.label).toBe('新名.md')
  }), 30000)

test('a file that is not opened is named until its message is closed, and one too heavy for the page shows its source', () =>
  inFolder({ '坏.md': 'a\0b', '表.md': '| 甲 | 乙 | 丙 | 丁 |\n| - | - | - | - |\n' + '| 1 | 2 | 3 | 4 |\n'.repeat(1600) },
    async root => {
      const app = await launch()
      await openPath(app, join(root, '坏.md'))
      await app.waitFor('id:toast-close')
      expect(app.texts()).toContain('「坏.md」没有打开：这不是 UTF-8 纯文本文件')
      await app.press('id:toast-close')
      await app.waitFor('id:toast', { state: 'gone' })
      await openPath(app, join(root, '表.md'))
      await app.waitFor('id:source')
      expect(app.texts()).toContain('内容太多，已用源码模式打开')
      expect([app.shows('id:toast-close'), app.shows('id:doc-dot-0')]).toEqual([false, false])
    }), 30000)

test('a page without edits follows its file, with the caret and the lines being read where they were, and one with edits does not',
  () => inFolder(async root => {
  const part = (i: number, more = '') => `## 第 ${i} 节${more}\n\n` + `第 ${i} 节的正文，写到一行放不下为止。`.repeat(6) + '\n\n'
  const all = (change: (i: number) => string) => Array.from({ length: 30 }, (_, i) => change(i)).join('')
  const file = join(root, '日志.md'), before = all(i => part(i))
  await writeFile(file, before)
  const app = await launch(), rows = () => app.texts()
  await openPath(app, file)
  await app.waitFor('id:heading-15')
  await app.press('id:heading-15')
  const line15 = 'text:' + '第 15 节的正文，写到一行放不下为止。'.repeat(6)
  // Wait until the jump to section 15 actually moves the caret and brings section 15 into the visible page viewport.
  await app.waitUntil(() => {
    const page = box(app, 'rich'), row = app.layout(line15)
    return app.accessibility('id:heading-15')?.selected === true && app.texts().includes('## 第 15 节') &&
      !!row && row.y >= page.y && row.y < page.y + page.height
  })
  await app.wait(1500)
  const at = app.layout(line15)!.y
  // Written above, changed on the way, and written below: the line with the caret does not move in the window.
  const after = all(i => i === 3 ? '新的一段\n\n'.repeat(4) + part(i) : part(i, i === 12 || i === 25 ? '（改过）' : ''))
  await writeFile(file, after)
  await app.waitUntil(() => rows().includes('第 12 节（改过）'), { timeout: 8000 })
  await app.wait(600)
  expect(Math.abs(app.layout(line15)!.y - at)).toBeLessThan(2)
  expect([app.shows('id:conflict'), app.shows('id:doc-dot-0')]).toEqual([false, false])
  // Typing goes on where it was. From then on the file is not followed, and the bar says that it changed.
  await app.type('id:rich', '湖')
  await app.waitFor('id:doc-dot-0')
  await writeFile(file, after + '又一行\n')
  await app.waitFor('id:conflict', { timeout: 8000 })
  const text = await source(app)
  expect(text!.replace('湖', '')).toBe(after)
  expect(text).toMatch(/## 湖?第 15 节湖?\n/)
}), 40000)

test('a row of the tree is dragged onto a folder, which lights up and opens, and the message puts it back', () =>
  inFolder({ '渡口.md': '# 渡口', '草稿/夏至.md': '# 夏至', '草稿/深处/底.md': '# 底', '笔记/水位.md': '# 水位' }, async root => {
    const app = await launch(), at = (path: string) => readFile(join(root, path), 'utf8').catch(() => undefined)
    await openPath(app, root)
    await app.waitFor('id:file-渡口.md')
    await app.press('id:file-渡口.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '渡口.md')
    // A drop on a closed folder leaves it closed, and the open document follows its file.
    await app.hover('id:file-渡口.md')
    await app.drag('id:file-渡口.md', 'id:file-草稿')
    await app.waitFor('id:file-渡口.md', { state: 'gone' })
    await app.waitFor('id:toast')
    expect([await at('草稿/渡口.md'), await at('渡口.md'), app.shows('id:file-夏至.md')])
      .toEqual(['# 渡口', undefined, false])
    expect(app.texts()).toContain('已移到「草稿」')
    expect([app.accessibility('id:doc-title')?.label, app.shows('id:file-dot-渡口.md')]).toEqual(['渡口.md', false])
    await app.press('id:toast-action')
    await app.waitFor('id:file-渡口.md')
    expect([await at('草稿/渡口.md'), await at('渡口.md')]).toEqual([undefined, '# 渡口'])
    // One that rests on a closed folder opens it. A row in the folder takes the drop as the folder does.
    await app.press('id:file-草稿')
    await app.waitFor('id:file-夏至.md')
    await app.press('id:file-深处')
    await app.waitFor('id:file-底.md')
    await app.hover('id:file-渡口.md')
    await app.drag('id:file-渡口.md', 'id:file-底.md')
    await app.waitUntil(() => app.texts().includes('已移到「深处」'))
    expect(await at('草稿/深处/渡口.md')).toBe('# 渡口')
    // And beside the rows is the top of the tree.
    await app.waitUntil(() => box(app, 'file-渡口.md').y < box(app, 'file-夏至.md').y)
    await app.hover('id:file-渡口.md')
    await app.drag('id:file-渡口.md', 'id:folder-name')
    await app.waitUntil(() => app.texts().includes(`已移到「${basename(root)}」`))
    expect(await at('渡口.md')).toBe('# 渡口')
    // A folder goes nowhere into itself, and a drop where a row already is does nothing.
    await app.hover('id:file-草稿')
    await app.drag('id:file-草稿', 'id:file-底.md')
    await app.hover('id:file-夏至.md')
    await app.drag('id:file-夏至.md', 'id:file-草稿')
    await app.hover('id:file-深处')
    await app.drag('id:file-深处', 'id:file-笔记')
    await app.waitUntil(() => app.texts().includes('已移到「笔记」'))
    expect([await at('笔记/深处/底.md'), await at('草稿/夏至.md'), (await readdir(root)).sort()])
      .toEqual(['# 底', '# 夏至', ['渡口.md', '笔记', '草稿'].sort()])
  }), 40000)

test('a drag shows what it carries, opens a folder it rests on, and Escape puts all of it back', () =>
  inFolder({ '渡口.md': '# 渡口', '草稿/夏至.md': '# 夏至', '笔记/水位.md': '# 水位' }, async root => {
    const app = await launch()
    await openPath(app, root)
    await app.waitFor('id:file-渡口.md')
    await app.hover('id:file-渡口.md')
    if (!await taken(app.dragAndHold('id:file-渡口.md', 'id:file-草稿'))) return
    await app.waitFor('id:carried')
    await app.waitFor('id:file-夏至.md')
    await app.keyboard.press('escape')
    await app.waitFor('id:carried', { state: 'gone' })
    await app.drop()
    await app.waitFor('id:file-夏至.md', { state: 'gone' })
    expect([(await readdir(root)).sort(), await readdir(join(root, '草稿')), app.shows('id:toast')])
      .toEqual([['渡口.md', '笔记', '草稿'].sort(), ['夏至.md'], false])
  }), 30000)

test('an entry is moved by the name of a folder, and a name that is taken there is asked for anew', () =>
  inFolder({ '渡口.md': '# 一', '草稿/渡口.md': '# 二', '草稿/旧/夏至.md': '# 三', '笔记/水位.md': '# 四',
    '空/空.txt': '' }, async root => {
    const app = await launch()
    await openPath(app, root)
    await app.waitFor('id:file-渡口.md')
    await app.press('id:file-渡口.md')
    const move = async (name: string) => { await app.hover('id:file-' + name)
      await app.press('id:file-menu-' + name)
      await app.waitFor('id:menu-moveTo')
      await app.press('id:menu-moveTo')
      await app.waitFor('id:mover') }
    await move('渡口.md')
    // Every folder is there, also one the tree leaves out. The one it is in cannot be chosen.
    await app.waitUntil(() => ['草稿', '旧', '笔记', '空'].every(name => app.texts().includes(name)))
    expect(app.texts()).toContain('现在的位置')
    await app.type('id:mover', '草')
    await app.waitUntil(() => !app.texts().includes('空'))
    await app.keyboard.press('enter')
    await app.waitFor('id:confirm-input')
    expect(app.texts()).toContain('「草稿」里已经有「渡口.md」')
    expect(app.value('id:confirm-input')).toBe('渡口 2.md')
    await app.press('id:confirm-primary')
    await app.waitFor('id:toast')
    expect((await readdir(join(root, '草稿'))).sort()).toEqual(['旧', '渡口 2.md', '渡口.md'].sort())
    expect(await readFile(join(root, '草稿', '渡口.md'), 'utf8')).toBe('# 二')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '渡口 2.md')
    // Its message gives back the place and the name.
    await app.press('id:toast-action')
    await app.waitFor('id:file-渡口.md')
    expect([await readFile(join(root, '渡口.md'), 'utf8'), app.accessibility('id:doc-title')?.label])
      .toEqual(['# 一', '渡口.md'])
    // Into a folder the tree left out, which joins it, and Escape chooses nothing.
    await move('渡口.md')
    await app.type('id:mover', '空')
    await app.waitUntil(() => !app.texts().includes('旧'))
    await app.keyboard.press('enter')
    await app.waitFor('id:file-空')
    await move('笔记')
    await app.keyboard.press('escape')
    await app.waitFor('id:panel', { state: 'gone' })
    expect((await readdir(root)).sort()).toEqual(['空', '笔记', '草稿'].sort())
  }), 40000)

test('#175 Mover resizes dynamically with filtered matches and truncates long parent paths without crushing folder names', () =>
  inFolder({
    'note.md': '# Note',
    'f1/a.md': '', 'f2/a.md': '', 'f3/a.md': '', 'f4/a.md': '', 'f5/a.md': '',
    'f6/a.md': '', 'f7/a.md': '', 'f8/a.md': '', 'f9/a.md': '',
    'archive/2026/editorial-drafts/deep-nested-chapter-folder/target-harbor/a.md': '',
  }, async root => {
    const app = await launch({ reducedMotion: true })
    await openPath(app, root)
    await app.waitFor('id:file-note.md')
    await app.hover('id:file-note.md')
    await app.press('id:file-menu-note.md')
    await app.waitFor('id:menu-moveTo')
    await app.press('id:menu-moveTo')
    await app.waitFor('id:mover')
    await app.waitUntil(() => app.texts().includes('target-harbor'))
    await app.wait(60)
    const fullCard = box(app, 'panel-card')
    expect(fullCard.height).toBeGreaterThan(320)

    // Filtering down to 1 match shrinks the card height dynamically and keeps the target folder name readable.
    await app.type('id:mover', 'harbor')
    await app.waitUntil(() => !app.texts('id:mover').some(t => t.includes('f1')))
    await app.waitUntil(() => box(app, 'panel-card').height < fullCard.height - 180)
    const folderLabel = app.layout('text:target-harbor')!
    expect(folderLabel.width).toBeGreaterThanOrEqual(96)
    await app.keyboard.press('escape')
    await app.keyboard.press('escape')
    await app.waitFor('id:panel', { state: 'gone' })
  }), 30000)

test('status dots mark only unsaved edits and external conflicts, and switching auto-closes clean in-tree files', () =>
  inFolder({ '甲/一.md': '# 一', '甲/深/二.md': '# 二', '乙.md': '# 乙', '丙.md': '# 丙', '账目.txt': '12' }, async root => {
    const app = await launch(), told = (name: string) => app.accessibility('id:file-' + name)?.description ?? ''
    const ink = (name: string) => app.viewStyle('id:file-dot-' + name)?.backgroundColor
    const titled = (name: string) => app.waitUntil(() => app.accessibility('id:doc-title')?.label === name)
    await openPath(app, root)
    await app.waitFor('id:file-甲')
    await app.press('id:file-甲')
    await app.waitFor('id:file-一.md')
    expect(app.shows('id:file-dot-一.md')).toBe(false)
    for (const name of ['一.md', '乙.md']) { await app.press('id:file-' + name); await titled(name) }
    // Clean open files never wear blue dots, and switching from clean 一.md to 乙.md auto-closed 一.md (no close button).
    expect(['一.md', '乙.md', '丙.md', '甲', '深'].map(told)).toEqual(['', '', '', '', ''])
    expect(['一.md', '乙.md', '丙.md', '甲', '深'].map(n => app.shows('id:file-dot-' + n))).toEqual([false, false, false, false, false])
    expect([app.shows('id:file-close-一.md'), app.shows('id:file-close-乙.md'), app.shows('id:file-close-丙.md')]).toEqual([false, true, false])
    // Unsaved edits show the amber dot in the chevron slot, and external conflict turns it red.
    await app.type('id:rich', '改')
    await app.waitUntil(() => told('乙.md') === '未保存')
    const dot = box(app, 'file-dot-乙.md'), row = box(app, 'file-乙.md')
    expect([dot.width, dot.height, dot.x + 3 - row.x, Math.round(dot.y + 3 - row.y)]).toEqual([6, 6, 12, 14])
    const unsaved = ink('乙.md')
    await writeFile(join(root, '乙.md'), '# 乙\n\n别处写的')
    await app.waitUntil(() => told('乙.md') === '文件已被其他程序更改')
    expect([box(app, 'file-dot-乙.md'), app.count('id:file-dot-乙.md'), ink('乙.md') !== unsaved])
      .toEqual([dot, 1, true])
    // A clean note opened inside a shut folder adds NO dot to that folder until edited.
    await openPath(app, join(root, '甲', '深', '二.md'))
    await titled('二.md')
    expect([told('深'), told('甲'), app.shows('id:file-dot-深'), app.shows('id:file-二.md')]).toEqual(['', '', false, false])
    await app.type('id:rich', '改')
    await app.waitUntil(() => told('深') === '里面有未保存的文稿')
    await app.press('id:file-甲')
    await app.waitFor('id:file-一.md', { state: 'gone' })
    expect([told('甲'), ink('甲')]).toEqual(['里面有未保存的文稿', unsaved])
    await app.press('id:file-甲')
    await app.waitFor('id:file-一.md')
    expect([told('甲'), app.shows('id:file-dot-甲')]).toEqual(['', false])
    // A text file of the folder that the tree leaves out is listed above it, with no blue dot when clean.
    await openPath(app, join(root, '账目.txt'))
    await app.waitFor('id:open-docs')
    expect([app.texts().includes('其他已打开的'), app.texts().includes('已打开文稿'), app.accessibility('id:doc-0')?.label,
      app.shows('id:doc-dot-0'), app.shows('id:doc-1')]).toEqual([true, false, '账目.txt', false, false])
    // An edited in-tree note closes from its row while the active document stays, and clean rows have no close button.
    await app.press('id:file-一.md'); await titled('一.md'); await app.type('id:rich', '改'); await app.waitUntil(() => told('一.md') === '未保存')
    await app.press('id:doc-0'); await titled('账目.txt')
    await app.hover('id:file-一.md')
    await app.press('id:file-close-一.md')
    await app.waitFor('id:confirm-discard')
    await app.press('id:confirm-discard')
    await app.waitUntil(() => told('一.md') === '')
    expect([app.accessibility('id:doc-title')?.label, app.shows('id:file-close-丙.md')]).toEqual(['账目.txt', false])
    // The others close together from the menu of a row. Each with edits asks, and Cancel leaves the rest open.
    const others = async () => { await app.press('id:file-丙.md'); await titled('丙.md'); await app.hover('id:file-丙.md')
      await app.press('id:file-menu-丙.md'); await app.waitFor('id:menu-closeOthers')
      await app.press('id:menu-closeOthers'); await app.waitFor('id:confirm-title') }
    await others()
    await app.press('id:confirm-cancel')
    await app.waitFor('id:confirm-title', { state: 'gone' })
    expect([told('乙.md'), told('深'), told('丙.md')]).toEqual(['文件已被其他程序更改', '里面有未保存的文稿', ''])
    await others()
    await app.press('id:confirm-discard')
    await app.waitUntil(() => told('乙.md') === '' && app.texts().includes('保存对「二.md」的修改？'))
    await app.press('id:confirm-discard')
    await app.waitUntil(() => told('深') === '')
    expect([app.accessibility('id:doc-title')?.label, told('丙.md'), app.shows('id:open-docs')]).toEqual(['丙.md', '',
      false])
  }), 40000)

test('one fill stands on the row of the document in the window, in the tree or in the list, and goes along with it', () =>
  inFolder({ '甲/一.md': '# 一', '乙.md': '# 乙', '丙.md': '# 丙', '丁.md': '# 丁' }, async root => {
    const app = await launch(), titled = (name: string) => app.waitUntil(() => app.accessibility('id:doc-title')?.label === name)
    const seen = (id: string) => app.shows('id:' + id) && app.viewStyle('id:' + id)?.opacity !== 0
    // Where a row is and where the fill is, which is only drawn under the row it stands on.
    const on = (fill: string, row: string) => app.waitUntil(() => { if (!seen(fill) || !app.shows('id:' + row)) return false
      const a = box(app, fill), b = box(app, row)
      return Math.abs(a.y - b.y) < 0.6 && Math.abs(a.height - b.height) < 0.6 && Math.abs(a.x - b.x) < 0.6 })
    await openPath(app, root)
    await app.waitFor('id:file-丁.md')
    for (const name of ['乙.md', '丁.md', '丙.md']) {
      await app.press('id:file-' + name); await titled(name); await on('tree-fill', 'file-' + name)
      expect(app.accessibility('id:file-' + name)?.selected).toBe(true)
    }
    // A folder that opens above it moves the row, and the fill with it. In a folder that is shut there is no row to fill.
    await app.press('id:file-甲')
    await app.waitFor('id:file-一.md')
    await on('tree-fill', 'file-丙.md')
    await app.press('id:file-一.md')
    await titled('一.md')
    await on('tree-fill', 'file-一.md')
    await app.press('id:file-甲')
    await app.waitFor('id:file-一.md', { state: 'gone' })
    await app.waitUntil(() => !seen('tree-fill'))
    // Notes the tree has no row for are listed above it, with a fill of their own.
    for (const text of ['one', 'two', 'three']) { await app.keyboard.press('mod+n'); await app.type('id:rich', text) }
    await on('open-docs-fill', 'doc-2')
    expect(seen('tree-fill')).toBe(false)
    await app.press('id:doc-1')
    await on('open-docs-fill', 'doc-1')
    // One that is closed above it leaves the fill with its own note, and the rows stand as close as they stood.
    const step = box(app, 'doc-1').y - box(app, 'doc-0').y, tree = box(app, 'files').y
    await app.hover('id:doc-0')
    await app.press('id:doc-close-0')
    await app.waitFor('id:confirm-discard')
    await app.press('id:confirm-discard')
    await app.waitFor('id:doc-2', { state: 'gone' })
    await on('open-docs-fill', 'doc-0')
    await app.waitUntil(() => Math.abs(tree - step - box(app, 'files').y) < 0.6)
    expect(app.accessibility('id:doc-0')?.selected).toBe(true)
    await app.press('id:file-丁.md')
    await titled('丁.md')
    await on('tree-fill', 'file-丁.md')
    expect(seen('open-docs-fill')).toBe(false)
  }), 40000)

test('the tree scrolls to a note that Ctrl+Tab or Quick Open brings up, and opens no folder for it', () => inFolder(
  Object.fromEntries([...Array.from({ length: 60 }, (_, i) => [`${String(i).padStart(2, '0')}.md`, '# x']),
    ['夹/里.md', '# x']]), async root => {
    const app = await launch(), titled = (name: string) => app.waitUntil(() =>
      app.accessibility('id:doc-title')?.label === name)
    const inside = (name: string) => { const row = app.layout('id:file-' + name), tree = box(app, 'tree')
      return !!row && row.y >= tree.y - 1 && row.y + row.height <= tree.y + tree.height + 1 }
    await openPath(app, root)
    await app.waitFor('id:file-00.md')
    await app.press('id:file-00.md')
    await titled('00.md')
    // Edit 00.md so it remains open as a dirty tab while 59.md opens.
    await app.type('id:rich', '改')
    await app.waitFor('id:file-dot-00.md')
    expect(inside('59.md')).toBe(false)
    await openPath(app, join(root, '59.md'))
    await titled('59.md')
    await app.waitUntil(() => inside('59.md') && !inside('00.md'))
    await app.keyboard.press('ctrl+tab')
    await titled('00.md')
    await app.waitUntil(() => inside('00.md'))
    await openPath(app, join(root, '夹', '里.md'))
    await titled('里.md')
    // Clean open file inside a collapsed folder shows no blue dot; editing it marks the folder amber.
    expect([app.shows('id:file-里.md'), app.accessibility('id:file-夹')?.description ?? '']).toEqual([false, ''])
    await app.type('id:rich', '改')
    await app.waitUntil(() => app.accessibility('id:file-夹')?.description === '里面有未保存的文稿')
  }), 30000)

test('every document comes back after a restart with its caret and the line that was read, as a page or in its source', () => {
  const line = (n: string, i: number) => `${n}${i}号：` + '雪落在松枝上，声音很轻。'.repeat(1 + i % 4), all = Array.from({ length: 160 }, (_, i) => i)
  const text = (n: string) => all.map(i => line(n, i)).join('\n\n') + '\n'
  // Fit strictly inside macOS 15 CI's 1024 × 681 work area (upstream longbridge/nsh#8535) while staying above NARROW
  // (980) so neither launch gets clamped and reflowed between scrolling and restart verification.
  const fit = { width: 1020, height: 660, reducedMotion: true }
  return inFolder({ '甲.md': text('甲'), '乙.md': text('乙'), '丙.md': text('丙') }, async root => {
    let app = await launch(fit)
    // Asking for the place of a line takes a while on a real desktop, so one that shows is looked for in steps.
    const top = (n: string, i: number) => (app.layout('text:' + line(n, i))?.y ?? -1e4) - box(app, 'rich').y
    const seen = (n: string) => { const limit = Math.max(200, box(app, 'rich').height - 40); let i = 0
      while (i < 159 && !(top(n, i) > 0 && top(n, i) < limit)) i += 4
      while (i > 0 && top(n, i - 1) > 100) i--
      while (i < 159 && top(n, i) <= 100) i++
      return i }
    const to = async (name: string) => { await app.press('id:file-' + name)
      await app.waitUntil(() => app.accessibility('id:doc-title')?.label === name) }
    await openPath(app, root)
    // One in the middle with its caret, one with its caret far above what is read, and one in its source.
    await to('甲.md'); await app.waitFor('text:' + line('甲', 0)); await app.scroll('id:rich', 2600); await app.wait(300)
    const a = seen('甲'), was = top('甲', a); await app.press('id:rich >> text:' + line('甲', a + 2)); await app.wait(200)
    await to('乙.md'); await app.waitFor('text:' + line('乙', 0)); await app.press('id:rich >> text:' + line('乙', 1))
    await app.scroll('id:rich', 1700); await app.wait(300); const b = seen('乙'), far = top('乙', b)
    await to('丙.md'); await app.waitFor('text:' + line('丙', 0)); await app.keyboard.press('mod+/'); await app.waitFor('id:source')
    await app.scroll('id:source', 1500); await app.wait(400)
    await to('甲.md'); await app.waitFor('text:' + line('甲', a)); await app.wait(600)
    const { places } = JSON.parse(app.storage().workspace!) as { places: Record<string, number[]> }
    expect(Object.values(places).map(p => p[4])).toEqual([0, 0, 1])
    const stays = async (n: string, i: number, y: number) => { await app.waitUntil(() => Math.abs(top(n, i) - y) < 60); await app.wait(300)
      expect(Math.abs(top(n, i) - y)).toBeLessThan(60) }
    app = await launch({ ...fit, storage: app.storage() })
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '甲.md')
    await stays('甲', a, was)
    // What is typed goes in where the caret was.
    await app.type('id:rich', '湖'); await app.waitUntil(() => app.texts().some(s => s.includes('湖') && s.startsWith('甲' + (a + 2))))
    await app.waitFor('id:file-乙.md'); await to('乙.md'); await stays('乙', b, far)
    await to('丙.md'); await app.waitFor('id:source'); await app.wait(600)
    // Stored again without a step of the reader, the places are those of before.
    const now = JSON.parse(app.storage().workspace!).places as Record<string, number[]>, key = (n: string) => Object.keys(now).find(k => k.endsWith(n))!
    expect(now[key('乙.md')]).toEqual(places[key('乙.md')])
    expect(Math.abs(now[key('丙.md')][2] - places[key('丙.md')][2])).toBeLessThan(120)
  })
}, 60000)

test('#87 dock mode buttons render a soft primary pill when active and Reading/Source are mutually exclusive', async () => {
  const app = await launch({ reducedMotion: true })
  await app.type('id:rich', '# Hello')
  const offBg = app.viewStyle('id:do-reading')?.backgroundColor
  // Turning Reading Mode on gives it a rounded soft primary pill background.
  await app.press('id:do-reading')
  await app.waitUntil(() => app.accessibility('id:do-reading')?.pressed === 'true')
  const readingStyle = app.viewStyle('id:do-reading')
  expect(readingStyle?.backgroundColor).toBeTruthy()
  expect(readingStyle?.backgroundColor).not.toEqual(offBg)
  expect(readingStyle?.cornerRadii?.[0]).toBeGreaterThanOrEqual(14)
  // Switching to Source Mode exits Reading Mode and moves the active pill to Source.
  await app.press('id:do-source')
  await app.waitFor('id:source')
  expect([app.accessibility('id:do-reading')?.pressed, app.accessibility('id:do-source')?.pressed])
    .toEqual(['false', 'true'])
  expect(app.viewStyle('id:do-reading')?.backgroundColor).toEqual(offBg)
  expect(app.viewStyle('id:do-source')?.backgroundColor).toEqual(readingStyle?.backgroundColor)
  // Switching back to Reading Mode exits Source Mode and returns to Rich Mode.
  await app.press('id:do-reading')
  await app.waitFor('id:rich')
  expect([app.accessibility('id:do-reading')?.pressed, app.accessibility('id:do-source')?.pressed])
    .toEqual(['true', 'false'])
  await app.press('id:do-reading')
}, 25000)

test('#98 Show Non-Markdown Files lists binary assets cleanly without drifting tree-fill alignment', () =>
  inFolder(async root => {
    await mkdir(join(root, 'assets'))
    await mkdir(join(root, 'sub'))
    await writeFile(join(root, 'b.md'), '# Note B')
    await writeFile(join(root, 'sub', 'a.md'), '# Note A')
    await writeFile(join(root, 'assets', 'cover.png'), solidPng(16, 16))
    const app = await launch({ reducedMotion: true })
    await openPath(app, root)
    await app.waitFor('id:file-b.md')
    await app.press('id:file-b.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === 'b.md')
    // By default, non-Markdown asset folder is hidden.
    expect(app.shows('id:file-assets')).toBe(false)
    const aligned = () => app.waitUntil(() => {
      if (!app.shows('id:tree-fill') || !app.shows('id:file-b.md')) return false
      const a = box(app, 'tree-fill'), b = box(app, 'file-b.md')
      return Math.abs(a.y - b.y) < 0.6 && Math.abs(a.height - b.height) < 0.6
    })
    await aligned()
    // Toggling Show Non-Markdown Files reveals assets folder and PNG without breaking tree-fill alignment.
    await folderMenu(app, 'showAllFiles')
    await app.waitFor('id:file-assets')
    await aligned()
    await app.press('id:file-assets')
    await app.waitFor('id:file-cover.png')
    await aligned()
    // Toggling back off removes assets folder and keeps tree-fill cleanly on b.md.
    await folderMenu(app, 'showAllFiles')
    await app.waitFor('id:file-assets', { state: 'gone' })
    await aligned()
  }), 35000)

test('#153 large-folder collapse/expand stays bounded and flush, and overflowing filenames use middle truncation', () =>
  inFolder(async root => {
    await mkdir(join(root, 'archetypes'))
    await writeFile(join(root, 'archetypes', 'default.md'), '# Default')
    await mkdir(join(root, 'content', 'posts'), { recursive: true })
    for (const name of ['about', 'changelog', 'contact', 'copyright-statement', 'friends', 'now', 'privacy-policy', 'projects']) {
      await mkdir(join(root, 'content', name), { recursive: true })
      await writeFile(join(root, 'content', name, 'index.md'), `# ${name}`)
    }
    const longNames = [
      '00-automatically-submit-urls-to-indexnow-with-github-actions',
      '01-这是一个非常非常长的中文文件夹名称用来测试中间省略效果',
      '02-🚀🎉超长表情符号目录-代理对安全-final-v2',
    ]
    for (let i = 0; i < 64; i++) {
      const slug = longNames[i] ?? `${String(i).padStart(2, '0')}-build-hugo-site-with-gitea-and-woodpecker-ci-${i}`
      const dir = join(root, 'content', 'posts', slug)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'index.md'), `# Post ${i}`)
    }
    const longFile = 'very-long-top-level-document-name-with-distinguishing-suffix-2026-v2.md'
    await writeFile(join(root, longFile), '# Long Doc\n\nBody')
    await writeFile(join(root, 'README.md'), '# README')

    for (const reducedMotion of [false, true]) {
      const app = await launch({ clock: {}, width: 1100, height: 700, reducedMotion })
      await openPath(app, root)
      await app.waitFor('id:file-content')
      await app.wait(400)
      await app.press('id:file-content')
      await app.waitFor('id:file-posts')
      await app.wait(400)
      await app.press('id:file-posts')
      await app.waitFor(`id:file-${longNames[0]}`)
      await app.wait(600)

      // Full Latin, CJK and emoji names remain intact in tree text/accessibility while rendering single-line rows.
      for (const name of longNames) {
        const row = box(app, `file-${name}`)
        expect([row.height, app.texts().includes(name)]).toEqual([28, true])
      }

      // Collapsing a large folder with 64 children bounds Leaving to rows visible below `posts` and settles cleanly.
      const stops = await taken((async () => { await app.clock!.pause(); await app.clock!.resume() })())
      if (stops) app.clock!.pause()
      await app.press('id:file-posts')
      if (stops) {
        await app.clock!.runFor(0)
        // Under normal motion, visible children enter Leaving (bounded below viewport, never all 64); under reducedMotion, none.
        const firstLeaving = app.count(`id:leaving-${longNames[0]}`)
        const farLeaving = app.count(`id:leaving-30-build-hugo-site-with-gitea-and-woodpecker-ci-30`)
        expect([firstLeaving, farLeaving]).toEqual([reducedMotion ? 0 : 1, 0])
        app.clock!.resume()
      }
      await app.waitUntil(() => app.count(`id:leaving-${longNames[0]}`) === 0 && app.count(`id:file-${longNames[0]}`) === 0)
      expect(box(app, 'file-privacy-policy').y - box(app, 'file-posts').y).toBeCloseTo(30, 0)
      expect(box(app, 'file-projects').y - box(app, 'file-privacy-policy').y).toBeCloseTo(30, 0)

      // Rapid re-expand and collapse after scrolling settles cleanly without stale leaving rows or pitch drift.
      await app.press('id:file-posts')
      await app.waitFor(`id:file-${longNames[0]}`)
      await app.scroll('id:tree', 180)
      await app.wait(120)
      await app.press('id:file-posts')
      await app.waitUntil(() => app.count(`id:leaving-${longNames[0]}`) === 0 && app.count(`id:file-${longNames[0]}`) === 0)
      expect(box(app, 'file-privacy-policy').y - box(app, 'file-posts').y).toBeCloseTo(30, 0)

      // Opening a long filename preserves its full accessibilityLabel in the top bar while keeping single-line height.
      await app.press(`id:file-${longFile}`)
      await app.waitUntil(() => app.accessibility('id:doc-title')?.label === longFile)
      expect(box(app, 'doc-title').height).toBeLessThan(30)
    }
  }), 50000)

test('#171/#172 Hugo index.md disambiguation, folded-sidebar header dot, measured TitleInput, Collapse All, deep indent & proportional sideWidth', () =>
  inFolder(async root => {
    const postA = join(root, 'posts', 'first-hugo-post', 'index.md')
    const postB = join(root, 'posts', 'second-hugo-post', 'index.md')
    const shortNote = join(root, 'short.md')
    const veryLong = '01-extremely-long-hugo-bundle-slug-that-truncates-at-default-sidebar-width-2026.md'
    let deepDir = root
    const deepChain: string[] = []
    for (let d = 1; d <= 8; d++) { deepDir = join(deepDir, `d${d}`); deepChain.push(deepDir) }
    await mkdir(dirname(postA), { recursive: true })
    await mkdir(dirname(postB), { recursive: true })
    await mkdir(deepDir, { recursive: true })
    await writeFile(postA, '# First Post\n\nHello')
    await writeFile(postB, '# Second Post\n\nWorld')
    await writeFile(shortNote, '# Short\n')
    await writeFile(join(root, veryLong), '# Long\n')
    await writeFile(join(deepChain[1], 'mid2.md'), '# Mid 2\n')
    await writeFile(join(deepChain[4], 'mid5.md'), '# Mid 5\n')
    await writeFile(join(deepDir, 'leaf.md'), '# Deep Leaf\n')

    const app = await launch({ width: 1240, height: 760 })
    await openPath(app, root)
    await app.waitFor('id:file-posts')
    expect(app.shows('id:collapse-all')).toBe(false)

    // Conditional tooltip: short row shows no tree-tooltip on hover, truncated row shows full filename tooltip.
    await app.hover('id:file-short.md')
    await app.wait(650)
    expect(app.shows('id:tree-tooltip')).toBe(false)
    await app.hover(`id:file-${veryLong}`)
    await app.waitFor('id:tree-tooltip')
    expect(app.texts('id:tree-tooltip')).toEqual([veryLong])
    await app.hover('id:rich')
    await app.waitFor('id:tree-tooltip', { state: 'gone' })

    // Proportional sidebar drag exceeds old 390pt cap up to <= 42% of 1240pt (520pt) while preserving editor room.
    await app.drag('id:splitter', { x: 260 })
    await app.waitUntil(() => box(app, 'side').width > 420)
    expect(box(app, 'side').width).toBeLessThanOrEqual(520)

    // Expand posts + deep chain: Collapse All button appears, and depth > 6 compresses indent step from 14pt to 10pt.
    await app.press('id:file-posts')
    await app.waitFor('id:file-first-hugo-post')
    expect(app.shows('id:collapse-all')).toBe(true)
    for (let d = 1; d <= 8; d++) {
      await app.press(`id:file-d${d}`)
      await app.waitFor(d < 8 ? `id:file-d${d + 1}` : 'id:file-leaf.md')
    }
    expect([treeIndent(6) - treeIndent(5), treeIndent(7) - treeIndent(6)]).toEqual([14, 10])
    const x5 = app.layout('id:file-d6 >> text:d6')!.x
    const x6 = app.layout('id:file-d7 >> text:d7')!.x
    const x7 = app.layout('id:file-d8 >> text:d8')!.x
    expect([Math.round(x6 - x5), Math.round(x7 - x6)]).toEqual([14, 10])

    // Open Hugo posts/first-hugo-post/index.md: Header shows `first-hugo-post /` + `index.md`, TitleInput edits `index.md` only.
    await app.press('id:file-first-hugo-post')
    await app.waitFor('id:file-index.md')
    await app.press('id:file-index.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === 'first-hugo-post / index.md')
    expect([app.texts('id:doc-title-parent'), app.texts('id:doc-title-text')]).toEqual([['first-hugo-post /'], ['index.md']])

    // Header dirty dot: hidden while sidebar is visible, shown ONLY when sidebar is folded and doc is dirty.
    await app.type('id:rich', '!')
    await app.waitFor('id:file-dot-index.md')
    expect(app.shows('id:header-dot')).toBe(false)
    await app.press('id:do-sidebar')
    await app.waitFor('id:side', { state: 'gone' })
    await app.waitFor('id:header-dot')
    expect([box(app, 'header-dot').width, app.accessibility('id:doc-title')?.description]).toEqual([6, '未保存'])
    await app.press('id:do-sidebar')
    await app.waitFor('id:side')
    expect(app.shows('id:header-dot')).toBe(false)

    // Restore default sidebar width so Header has full horizontal room even on 1024px-wide CI displays.
    await app.drag('id:splitter', { x: -240 })
    await app.waitUntil(() => box(app, 'side').width < 300)

    // Measured TitleInput starts compact for `index.md` (basename only) and grows smoothly as a longer name is typed.
    await app.press('id:doc-title')
    await app.waitFor('id:doc-title-input')
    expect(app.value('id:doc-title-input')).toBe('index.md')
    const shortInputW = box(app, 'doc-title-input').width
    expect(shortInputW).toBeGreaterThanOrEqual(130)
    expect(shortInputW).toBeLessThan(200)
    await app.type('id:doc-title-input', 'a-much-longer-renamed-article-filename-2026')
    await app.waitUntil(() => box(app, 'doc-title-input').width > shortInputW + 80)
    await app.keyboard.press('escape')
    await app.waitFor('id:doc-title-input', { state: 'gone' })

    // Collapse All collapses all expanded folders in one press and hides itself.
    await app.press('id:collapse-all')
    await app.waitUntil(() => !app.shows('id:collapse-all') && !app.shows('id:file-first-hugo-post'))

    // Quick Open also disambiguates Hugo `index.md` entries with their parent folder prefix.
    await app.keyboard.press('mod+p')
    await app.waitFor('id:chooser')
    await app.type('id:chooser', 'index.md')
    await app.waitUntil(() => app.texts().includes('first-hugo-post /') && app.texts().includes('second-hugo-post /'))
    await app.keyboard.press('escape')
  }), 50000)
