import { randomUUID } from 'crypto'
import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { dirname, join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { gzipSync } from 'zlib'
import { afterEach, beforeEach, expect, open, test } from 'nsh/test'
import { Storage, effect } from 'nsh'
import { insertContentAt, redo, setTextSelection, undo } from 'nsh/base'
import { sourceOffset } from '../src/analysis'
import { configure, loadPreferences, prefs, resting, rowOf } from '../src/commands'
import { editorKey, pageHooks } from '../src/diagram'
import { PICTURE_BOUNDS, PICTURE_LIMIT, PICTURE_WRITE_LIMIT, basename, listRecoveries, listVersions, readDocument, readVersion, removeRecovery, searchFolder, stashImage, writeRecovery } from '../src/disk'
import { footprint } from '../src/weight'
import { AWAKE, SETTLES, createTab, createWorkspace, isGenericBasename, splitDisplayPath, type Workspace } from '../src/workspace'
import { box, launch, makeFolder, makeIsoImage, makeJpeg, menu, remove, removeFolder, solidApng, solidIco, solidPng } from './kit'

let root: string, file: string
let w: Workspace
// Every workspace of a test: one writes its session a moment late, and must not do so into the next test's.
const made: Workspace[] = []
const make = (...given: Parameters<typeof createWorkspace>) => made[made.push(createWorkspace(...given)) - 1]
beforeEach(async () => {
  root = await makeFolder()
  file = join(root, '山湖.md')
  w = make()
})
afterEach(async () => {
  for (const one of made.splice(0)) one.ready.set(false)
  for (const tab of w.tabs()) {
    tab.dispose()
    await removeRecovery(tab.id)
  }
  await Storage.removeItem('workspace')
  await Storage.removeItem('preferences')
  loadPreferences(null)
  await removeFolder(root)
})
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
// The session as it was last written. A workspace writes it a moment after what it remembers has changed.
const session = async () => JSON.parse(await Storage.getItem('workspace') ?? '{}')
async function until(ok: () => unknown) {
  for (let i = 0; i < 300 && !await ok(); i++) await pause(10)
}
// A workspace whose system is recorded instead of called. Its bin removes what it is given, as the real one does.
function fake(written = 'copied') {
  const calls: string[] = [], copied: string[] = [], answers: string[][] = []
  const asked: { title?: string | null; directory?: string | null; filters?: { name: string }[] | null }[] = []
  for (const tab of w.tabs()) tab.dispose()
  w = make({ reveal: async path => { calls.push('reveal ' + path) },
    perform: role => { calls.push('perform ' + role) }, copy: async text => (copied.push(text), written),
    browse: async url => { calls.push('browse ' + url); return { opened: !url.includes('nobody') } },
    trash: async path => {
      calls.push('trash ' + path)
      await remove(path)
    },
    // The system's dialogs: what is chosen in them is put in `answers` first, and nothing there means Cancel.
    pickFiles: async options => { asked.push(options); return answers.shift() ?? [] },
    pickFolder: async options => { asked.push(options); return answers.shift()?.[0] ?? null } })
  return { calls, copied, asked, answers }
}
const png = (fill: number) => Uint8Array.from({ length: 32 }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? fill)

test('the caret on an empty line of the page is on that line in the source, and back', () => {
  for (const eol of ['\n', '\r\n']) {
    w.openCopy('\n\n甲\n\n\n\n\n\n```js\nx\n\n\ny\n```\n\n\n$$\nE\n$$\n\n\n\n乙\n'.replace(/\n/g, eol)); const tab = w.active()
    const blanks = () => { const v = tab.view(); return v.kind === 'rich' ? v.doc.blanks() : [] }, all = blanks()
    expect(all.length).toBe(5)
    for (const { pos, at } of all) {
      tab.editor()!.run(setTextSelection(pos)); tab.select(pos); w.toggleSource()
      const v = tab.view(); expect([v.kind, tab.position]).toEqual(['source', at])
      if (v.kind === 'source') expect([v.text[at - 1] ?? '\n', v.text[at]]).toEqual(['\n', '\n'])
      w.toggleSource(); expect([tab.view().kind, tab.position]).toEqual(['rich', pos])
    }
    // A caret at the start of what comes after them is there, and not on the line above it.
    const text = tab.snapshot().replace(/\r\n/g, '\n'); w.toggleSource(); const v = tab.view(); if (v.kind !== 'source') throw Error()
    const lines = text.slice(0, text.indexOf('乙')).split('\n'), at = { line: lines.length - 1, column: 0 }
    v.selections = [{ anchor: at, head: at }]; v.text += ' '; w.toggleSource()
    expect(tab.editor()!.textBetween(tab.position, tab.position + 1)).toBe('乙')
  }
})

test('source mode is lossless until an edit and keeps the first newline convention and BOM', () => {
  const original = '\uFEFF# 山\r\n\r\nLake  \n'
  const tab = createTab(original)
  const editor = tab.editor()
  tab.offset = 185
  tab.changeMode()
  expect(tab.offset).toBe(0)
  expect(tab.snapshot()).toBe(original)
  tab.changeMode()
  expect(tab.offset).toBe(185)
  expect(tab.editor() === editor).toBe(true)
  tab.changeMode()
  const source = tab.view()
  if (source.kind !== 'source') throw Error('Expected source')
  source.text += 'Sky\n'
  tab.changed()
  expect(source.previous).toBeUndefined()
  tab.changeMode()
  expect(tab.snapshot()).toBe('\uFEFF# 山\r\n\r\nLake  \r\nSky\r\n')
  tab.composing = true
  tab.changeMode()
  expect(tab.view().kind).toBe('rich')
})

test('the source view opens on the text the page showed in its middle, and at its top when the page was there', () => {
  const lines = Array.from({ length: 40 }, (_, i) => 'Line ' + i), text = lines.join('\n\n') + '\n'
  for (const top of [0, 300]) {
    const tab = createTab(text), page = tab.view()
    if (page.kind !== 'rich') throw Error('Expected the page')
    const middle = tab.refresh().runs.find(run => run.text === 'Line 20')!.pos
    page.ref = {} as typeof page.ref
    page.extent = { top, height: 400, content: 1600 }
    page.doc.editor.posAtCoords = () => middle
    tab.changeMode()
    expect(tab.anchor).toBe(top ? text.indexOf('Line 20') : 0)
  }
})

test('disk conflicts preserve the local draft across startup, even with damaged settings', async () => {
  await writeFile(file, 'First')
  await w.open(file)
  const tab = w.active()
  tab.editor()!.insertContent('Local ')
  w.changed(tab)
  await writeFile(file, 'Other')
  expect(await w.save()).toBe(false)
  expect(tab.conflict()).toBe(true)
  expect(tab.dirty()).toBe(true)
  expect((await readDocument(file)).source).toBe('Other')
  await tab.checkpoint()
  await Storage.setItem('workspace', '{')
  const afterRestart = make()
  await afterRestart.start()
  expect(afterRestart.active().snapshot()).toBe('Local First')
  expect(afterRestart.active().conflict()).toBe(true)
  expect(afterRestart.active().dirty()).toBe(true)
})

test('edits while saving retain dirty state, version history and their recovery draft', async () => {
  await writeFile(file, 'One')
  await w.open(file)
  const tab = w.active()
  tab.editor()!.insertContent('Two ')
  w.changed(tab)
  const saving = w.save()
  tab.editor()!.insertContent('Three ')
  w.changed(tab)
  expect(await saving).toBe(true)
  expect((await readDocument(file)).source).toBe('Two One')
  expect(tab.dirty()).toBe(true)
  await tab.checkpoint()
  expect((await listRecoveries()).some(d => d.source === 'Two Three One')).toBe(true)
  expect(await w.save()).toBe(true)
  expect(tab.dirty()).toBe(false)
  expect((await listRecoveries()).some(d => d.id === tab.id)).toBe(false)
  expect((await readDocument(file)).source).toBe('Two Three One')
  const versions = await listVersions(file)
  expect(versions.length).toBe(2)
  await w.compare(versions[1], true)
  expect(w.active().path()).toBe('')
  expect(w.active().snapshot()).toBe('Two One')
  expect(w.active().dirty()).toBe(true)
})

test('a second save waits for the first write and persists newer edits', async () => {
  await writeFile(file, 'Lake')
  await w.open(file)
  const tab = w.active()
  tab.editor()!.insertContent('Blue ')
  w.changed(tab)
  const first = w.save()
  tab.editor()!.insertContent('Sky ')
  w.changed(tab)
  const second = w.save()
  expect(await first).toBe(true)
  expect(await second).toBe(true)
  expect((await readDocument(file)).source).toBe('Blue Sky Lake')
  expect(tab.dirty()).toBe(false)
  expect(tab.conflict()).toBe(false)
})

test('navigation, search and stale editor callbacks cannot change a document', async () => {
  await writeFile(file, '# 第一章\n\n第二章\n')
  await w.open(file)
  const tab = w.active(), rich = tab.view()
  tab.editor()!.run(setTextSelection(1, 3))
  w.finder.query.set('章')
  w.finder.open()
  w.finder.move(1)
  w.finder.close()
  w.toggleSource()
  w.changed(tab, rich)
  expect(tab.dirty()).toBe(false)
  expect(tab.snapshot()).toBe('# 第一章\n\n第二章\n')
  await w.open(file)
  expect(w.tabs().length).toBe(1)
})

test('the outline marks the section of the caret from the moment a document opens, in both views', async () => {
  await writeFile(file, '# 第一章\n\n正文\n\n## 第二节\n\n更多\n')
  await w.open(file)
  const tab = w.active()
  tab.view()
  // Nothing was pressed and the caret has not moved: it is in the title, and the outline says so.
  expect([tab.refresh().headings.length, tab.outlineRow()]).toEqual([2, 0])
  w.toggleSource()
  expect([tab.view().kind, tab.outlineRow()]).toEqual(['source', 0])
  // Text above the first heading belongs to no section.
  const loose = createTab('正文在前\n\n# 标题\n')
  loose.view()
  expect([loose.refresh().headings.length, loose.outlineRow()]).toEqual([1, -1])
  loose.dispose()
})

test('reopen restores the last closed named file and zoom commands change the font size', async () => {
  const before = prefs().fontSize
  w.zoomIn()
  expect(prefs().fontSize).toBe(before + 1)
  w.zoomOut()
  expect(prefs().fontSize).toBe(before)
  w.zoomReset()
  expect(prefs().fontSize).toBe(17)
  configure({ fontSize: before }, false)
  await writeFile(file, 'Closed file')
  await w.open(file)
  await w.close()
  expect(w.active().path()).toBe('')
  await w.reopen()
  expect(w.active().path()).toBe(file)
  expect(w.active().snapshot()).toBe('Closed file')
})

test('searching again keeps the selected match, and replacing one moves on to the next', async () => {
  await writeFile(file, 'Lake\n\nLake and Lake\n')
  await w.open(file)
  const tab = w.active(), f = w.finder
  f.query.set('la')
  f.open()
  expect([f.current(), f.total()]).toEqual([0, 3])
  // More of the query is typed: the match that still starts in the same place stays the current one.
  f.query.set('lake')
  f.schedule(0)
  await new Promise(done => setTimeout(done, 20))
  expect([f.current(), f.total()]).toEqual([0, 3])
  f.move(1)
  f.replacement.set('Sea')
  f.replace(false)
  expect([f.current(), f.total()]).toEqual([1, 2])
  // A native view reports the edit a moment later. The search it starts must not leave the match shown.
  w.changed(tab)
  await new Promise(done => setTimeout(done, 260))
  expect([f.current(), f.total()]).toEqual([1, 2])
  expect(tab.editor()!.selection).toMatchObject({ anchor: 15, head: 19 })
  f.replace(false)
  expect([f.current(), tab.snapshot()]).toEqual([0, 'Lake\n\nSea and Sea\n'])
})

test('folders that stood open in the tree are open again, and follow a rename', async () => {
  const deep = join(root, 'a', 'b'), other = join(root, 'c')
  await mkdir(deep, { recursive: true })
  await mkdir(other)
  for (const dir of [deep, other]) await writeFile(join(dir, 'note.md'), '')
  await w.start()
  w.showFolder(root)
  await until(() => w.folder() === root)
  w.expand([join(root, 'a'), deep, other])
  await until(async () => (await session()).expanded?.length === 3)
  // One of them goes away while TypeDown is closed, and one outside the folder is nobody's.
  await remove(other)
  await Storage.setItem('workspace', JSON.stringify({ ...await session(),
    expanded: [join(root, 'a'), deep, other, dirname(root)] }))
  const next = make()
  await next.start()
  await until(() => next.expanded().length === 2)
  expect(next.expanded()).toEqual([join(root, 'a'), deep])
  const rows = () => next.tree()[0].children?.[0]
  await until(() => rows()?.children?.length)
  expect([rows()?.label, rows()?.children?.map(item => item.label)]).toEqual(['b', ['note.md']])
  // A folder that is renamed stays open under its new name, with those in it.
  const renamed = next.rename({ path: join(root, 'a'), directory: true })
  await next.answer('primary', 'z')
  await renamed
  expect(next.expanded()).toEqual([join(root, 'z'), join(root, 'z', 'b')])
  expect(rows()?.children?.map(item => item.label)).toEqual(['note.md'])
  // Another folder starts shut, and leaving one forgets what stood open in it.
  next.closeFolder()
  expect(next.expanded()).toEqual([])
  for (const tab of next.tabs()) tab.dispose()
})

test('restoration prefers unsaved content and opens an independent untitled draft', async () => {
  await writeFile(file, 'Disk')
  const { stamp } = await readDocument(file)
  await Storage.setItem('workspace', JSON.stringify({ paths: [file], folder: root, active: file }))
  await writeRecovery({ id: 'draft-1', source: 'Local', path: file, stamp })
  await writeRecovery({ id: 'draft-2', source: 'Untitled', path: '' })
  await w.start()
  expect(w.tabs().length).toBe(2)
  expect(w.tabs().every(tab => tab.dirty())).toBe(true)
  expect(w.active().snapshot()).toBe('Local')
  expect(w.active().conflict()).toBe(false)
  const background = w.tabs().find(tab => tab.snapshot() === 'Untitled')!
  expect(background.mode()).toBeUndefined()
  expect(w.active().mode()?.kind).toBe('rich')
  w.activate(background)
  expect(background.mode()?.kind).toBe('rich')
  expect(w.active().snapshot()).toBe('Untitled')
})

test('compare does not reset the editor, overwrite drafts or display a late result from another tab', async () => {
  await writeFile(file, 'old')
  await w.open(file)
  const tab = w.active()
  tab.editor()!.insertContent('new ')
  w.changed(tab)
  await w.save()
  const v = (await listVersions(file))[0]
  tab.editor()!.insertContent('text ')
  w.changed(tab)
  await writeFile(file, 'outside')
  await w.checkDisk()
  await w.compare()
  expect(w.comparison()?.before).toBe('outside')
  expect(w.comparison()?.after).toBe('new text old')
  expect(tab.dirty()).toBe(true)
  expect(tab.conflict()).toBe(true)
  w.showPanel(null)
  expect(w.comparison()).toBe(undefined)
  await w.compare(v)
  expect(w.comparison()?.before).toBe('new old')
  w.showPanel(null)
  const pending = w.compare()
  w.newTab()
  await pending
  expect(w.panel()).toBe(null)
  expect(w.comparison()).toBe(undefined)
  expect((await readDocument(file)).source).toBe('outside')
  expect(tab.snapshot()).toBe('new text old')
})

test('restored background file reads are deferred, race-safe and never save a blank placeholder', async () => {
  const other = join(root, 'background.md')
  await writeFile(file, 'active')
  await writeFile(other, 'original')
  await Storage.setItem('workspace', JSON.stringify({paths:[file,other], active:file, folder:root}))
  await w.start()
  const first = w.active(), lazy = w.tabs().find(tab => tab.path() === other)!
  expect(first.snapshot()).toBe('active')
  expect(lazy.deferred()).toBe(true)
  expect(lazy.mode()).toBeUndefined()
  expect(await w.save(lazy)).toBe(false)
  expect((await readDocument(other)).source).toBe('original')
  await writeFile(other,'new before first activation')
  const pending = w.activate(lazy)
  w.activate(first)
  await pending
  expect(w.active()).toBe(first)
  await w.activate(lazy)
  expect(w.active().snapshot()).toBe('new before first activation')
})
test('closing the active file waits for the deferred neighbor without discarding new edits', async () => {
  const other = join(root, 'next.md')
  await writeFile(file, 'first')
  await writeFile(other, 'next')
  await Storage.setItem('workspace', JSON.stringify({paths:[file,other],active:file,folder:root}))
  await w.start()
  const first = w.active()
  const closing = w.close()
  await Promise.resolve()
  first.editor()!.insertContent('new ')
  w.changed(first)
  await closing
  expect(first.closed).toBe(false)
  expect(w.active().snapshot()).toBe('new first')
})

test('a search hit opens its file once and selects the match, in a tab with unsaved edits and in source mode too', async () => {
  const other = join(root, '其它.md'), last = '末段有 **Needle** 和 needle。'
  await writeFile(file, '# 标题\n\n第一段 needle 在此。\n\n' + '填充\n\n'.repeat(40) + last + '\n')
  await writeFile(other, 'x 在此')
  const hits = await searchFolder(root, 'needle')
  expect(hits.map(hit => [basename(hit.path), hit.line])).toEqual([['山湖.md', 2], ['山湖.md', 84]])
  await w.reveal(hits[1], 'needle')
  const tab = w.active(), editor = tab.editor()!
  const chosen = () => [editor.textBetween(editor.selection.anchor!, editor.selection.head!),
    editor.textBetween(0, editor.selection.anchor!).length]
  expect(tab.path()).toBe(file)
  expect(chosen()).toEqual(['Needle', editor.getText().indexOf('Needle')])
  // A view that is yet to be laid out is left the jump to show. One that is shown already has scrolled.
  expect(tab.reveal).toEqual([editor.selection.anchor, editor.selection.head])
  tab.reveal = undefined
  await w.reveal(hits[0], 'needle')
  expect(tab.reveal).toBeUndefined()
  expect(w.tabs().length).toBe(1)
  expect(chosen()).toEqual(['needle', editor.getText().indexOf('needle')])
  // Lines added above move the text down. The match is looked for from the hit's line on, in the text as it stands.
  editor.run(insertContentAt(0, { type: 'paragraph', content: [{ type: 'text', text: '新增一段' }] }))
  w.changed(tab)
  await w.reveal(hits[1], 'needle')
  expect(chosen()[0]).toBe('Needle')
  expect(tab.dirty()).toBe(true)
  // Text that is gone leaves the selection where it was.
  await w.reveal(hits[1], 'absent')
  expect(chosen()[0]).toBe('Needle')
  w.toggleSource()
  await w.reveal(hits[0], 'NEEDLE')
  expect(tab.position).toBe(tab.snapshot().indexOf('needle') + 6)
  await w.reveal({ path: other, line: 0, text: 'x 在此' }, '在此')
  expect(w.tabs().map(doc => basename(doc.path()))).toEqual(['山湖.md', '其它.md'])
  expect(w.active().editor()!.selection).toMatchObject({ anchor: 3, head: 5 })
  expect(w.active().reveal).toEqual([3, 5])
  await expect(w.reveal({ path: join(root, 'gone.md'), line: 0, text: '' }, 'x')).rejects.toMatchObject({ code: 'ENOENT' })
  expect(w.active().path()).toBe(other)
})

test('a dropped folder with a picture extension opens once and is not inserted as a picture', async () => {
  const folder = join(root, 'album.png'), url = pathToFileURL(folder).href
  await mkdir(folder)
  await w.drop([url + '/'])
  await w.drop([url])
  expect([w.folder(), w.recentFolders(), w.active().snapshot()]).toEqual([folder, [folder], ''])
})

test('pictures are imported beside a note of the open folder and linked from assets, once each', async () => {
  await writeFile(file, '图：')
  w.showFolder(root)
  await until(() => w.folder())
  await w.open(file)
  const tab = w.active(), editor = tab.editor()!
  editor.run(setTextSelection(3))
  await w.image([{ name: 'shot.png', data: png(1) }, { name: 'shot.png', data: png(1) }, { name: 'shot.png', data: png(2) }])
  w.changed(tab)
  expect(tab.snapshot()).toBe('图：![](assets/shot.png)![](assets/shot.png)![](assets/shot-2.png)')
  expect((await readdir(join(root, 'assets'))).sort()).toEqual(['shot-2.png', 'shot.png'])
  expect(await readFile(join(root, 'assets', 'shot-2.png'))).toEqual(Buffer.from(png(2)))
  // The picture is drawn from the file beside the document, and its address stays relative.
  expect(editor.doc.content![0].content![1]).toMatchObject({ type: 'image', attrs: { src: 'assets/shot.png' } })
  // A dropped picture is read from its path. A dropped Markdown file opens, and other files are left alone.
  const dropped = join(root, '拖入 图.png'), note = join(root, 'note.md'), text = join(root, 'plain.txt')
  await writeFile(dropped, png(3))
  await writeFile(note, '# Note')
  await writeFile(text, 'text')
  await w.drop([pathToFileURL(dropped).href, pathToFileURL(text).href])
  expect(tab.snapshot().endsWith('![](assets/shot-2.png)![](assets/拖入-图.png)')).toBe(true)
  await w.drop([], [{ name: 'pasted.jpg', data: Uint8Array.from([0xff, 0xd8, 0xff, 1]) }])
  expect(tab.snapshot().endsWith('![](assets/拖入-图.png)![](assets/pasted.jpg)')).toBe(true)
  const before = tab.snapshot()
  // A file that only claims to be a picture is refused, and nothing is linked.
  await writeFile(join(root, 'fake.png'), '<svg/>')
  await expect(w.drop([pathToFileURL(join(root, 'fake.png')).href])).rejects.toMatchObject({ code: 'EINVAL' })
  tab.composing = true
  await w.image([{ name: 'late.png', data: png(4) }])
  tab.composing = false
  expect(tab.snapshot()).toBe(before)
  expect((await readdir(join(root, 'assets'))).sort()).toEqual(['pasted.jpg', 'shot-2.png', 'shot.png', '拖入-图.png'])
  await w.drop([pathToFileURL(note).href])
  expect(w.active().path()).toBe(note)
  expect(tab.snapshot()).toBe(before)
  editor.run(undo())
  expect(tab.snapshot()).not.toBe(before)
})

// A workspace whose clipboard screenshots go to a folder of the test's own, never to the app's data folder.
function keeping(dir: string) {
  for (const tab of w.tabs()) tab.dispose()
  w = make(undefined, (data, name) => stashImage(data, name, dir))
}
const shown = (tab: ReturnType<Workspace['active']>) => (tab.editor()!.doc.content![0].content ?? [])
  .filter(n => n.type === 'image').map(n => n.attrs!.src)

test('a note outside the open folder, or a draft, keeps its screenshots in TypeDown’s own folder and creates no assets', async () => {
  const base = join(root, 'my temp (shots)'), stash = join(base, 'temp-images')
  keeping(base)
  await writeFile(file, '图：')
  // A draft is never asked to be saved first, and nothing is made beside it.
  const draft = w.active()
  await w.image([{ name: 'shot.png', data: png(1) }])
  expect(draft.path()).toBe('')
  const made = await readdir(stash)
  expect(made.length).toBe(1)
  expect(made[0]).toMatch(/^shot-\d{8}-\d{6}\.png$/)
  const where = join(stash, made[0]).replace(/\\/g, '/')
  const link = where.replace(/[ ()]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  expect(draft.snapshot()).toBe(`![](${link})`)
  // The page reads the link back as the path it names, spaces and parentheses included.
  const view = draft.view(); if (view.kind !== 'rich') throw Error('Expected the page')
  expect(view.doc.picture(link).src).toBe(/^[a-z]:/i.test(where) ? where.replace(/\//g, '\\') : where)
  // The same for a saved note while no folder is open: no `assets`, no folder of its own name.
  await w.open(file)
  const tab = w.active()
  tab.editor()!.run(setTextSelection(3))
  await w.image([{ name: 'shot.png', data: png(1) }, { name: 'other.png', data: png(2) }])
  expect(tab.snapshot().startsWith('图：![](')).toBe(true)
  expect((await readdir(stash)).length).toBe(2)
  expect((await readdir(root)).sort()).toEqual(['my temp (shots)', '山湖.md'])
  // A file dropped on it is linked where it lies: beside the note by its name, elsewhere by its path.
  const beside = join(root, '拖入 图.png')
  await writeFile(beside, png(3))
  await w.drop([pathToFileURL(beside).href])
  expect(tab.snapshot().includes('![](%E6%8B%96')).toBe(false)
  expect(tab.snapshot().endsWith('![](拖入%20图.png)')).toBe(true)
  const deep = join(stash, 'deep one.png')
  await writeFile(deep, png(4))
  await w.drop([pathToFileURL(deep).href])
  expect(tab.snapshot().endsWith('![](my%20temp%20%28shots%29/temp-images/deep%20one.png)')).toBe(true)
  const away = resolve(`.typedown-workspace-${randomUUID()}-away`), far = join(away, 'far away.png')
  await mkdir(away)
  try {
    await writeFile(far, png(4))
    await w.drop([pathToFileURL(far).href])
    const path = far.replace(/\\/g, '/').replace(/ /g, '%20')
    expect(tab.snapshot().endsWith(`![](${path})`)).toBe(true)
    expect(await readdir(away)).toEqual(['far away.png'])
  } finally { await unlink(far); await rmdir(away) }
  expect((await readdir(root)).sort()).toEqual(['my temp (shots)', '山湖.md', '拖入 图.png'])
  // A note from outside the open folder is as good as standalone: the folder gets no assets either.
  const inside = join(root, 'inside')
  await mkdir(inside)
  w.showFolder(inside)
  await until(() => w.folder() !== root)
  await w.image([{ name: 'late.png', data: png(5) }])
  expect(await readdir(inside)).toEqual([])
  expect((await readdir(stash)).length).toBe(4)
})

test('Preferences choose where the pictures of a note in the open folder go: assets, a folder of its name, or where they lie', async () => {
  const base = join(root, 'shots'), stash = join(base, 'temp-images')
  keeping(base)
  await writeFile(file, '图：')
  w.showFolder(root)
  await until(() => w.folder())
  await w.open(file)
  const tab = w.active(), dropped = join(root, '拖入 图.png')
  await writeFile(dropped, png(3))
  tab.editor()!.run(setTextSelection(3))
  configure({ imageStore: 'sibling' })
  await w.image([{ name: 'shot.png', data: png(1) }])
  await w.drop([pathToFileURL(dropped).href])
  expect(tab.snapshot()).toBe('图：![](山湖.assets/shot.png)![](山湖.assets/拖入-图.png)')
  expect((await readdir(join(root, '山湖.assets'))).sort()).toEqual(['shot.png', '拖入-图.png'])
  expect(shown(tab)).toEqual(['山湖.assets/shot.png', '山湖.assets/拖入-图.png'])
  // Where they lie: a dropped file keeps its place, and a screenshot, which lies nowhere, goes to TypeDown's folder.
  configure({ imageStore: 'original' })
  await w.image([{ name: 'shot2.png', data: png(6) }])
  await w.drop([pathToFileURL(dropped).href])
  expect(tab.snapshot().endsWith('![](拖入%20图.png)')).toBe(true)
  expect(await readdir(stash)).toHaveLength(1)
  expect(await lstat(join(root, 'assets')).then(() => true, () => false)).toBe(false)
  // Back to assets: the default.
  configure({ imageStore: 'assets' })
  await w.image([{ name: 'shot3.png', data: png(7) }])
  expect(tab.snapshot().endsWith('![](assets/shot3.png)')).toBe(true)
})

test('spacing acts on the selection or the whole document and says what it did', async () => {
  w.openCopy('中文English，第2章Draft')
  const tab = w.active(), editor = tab.editor()!
  editor.run(setTextSelection(1, 6))
  w.spacing()
  expect(tab.snapshot()).toBe('中文 English，第2章Draft')
  expect(w.toast()?.text).toMatch(/1/)
  w.changed(tab)
  editor.run(setTextSelection(4))
  w.spacing()
  expect(tab.snapshot()).toBe('中文 English，第 2 章 Draft')
  expect(w.toast()?.text).toMatch(/3/)
  w.changed(tab)
  w.spacing()
  expect(w.toast()).toMatchObject({ warning: false })
  expect(w.toast()?.text).not.toMatch(/\d/)
  // The source is plain text the writer types as it stands, so spacing waits for the live view.
  w.toggleSource()
  w.toast.set(undefined)
  w.spacing()
  expect([tab.snapshot(), w.toast()]).toEqual(['中文 English，第 2 章 Draft', undefined])
  w.toggleSource()
})

test('a session forgets files that are gone, and keeps the unsaved draft of one as an untitled document', async () => {
  const gone = join(root, 'gone.md'), lost = join(root, 'lost.md'), moved = join(root, 'moved')
  await writeFile(file, 'here')
  await writeFile(lost, 'Disk')
  const { stamp } = await readDocument(lost)
  await unlink(lost)
  await Storage.setItem('preferences', JSON.stringify({ language: 'zh' }))
  await Storage.setItem('workspace', JSON.stringify({ paths: [gone, file, lost], active: gone, folder: moved,
    recent: [gone, file, lost], folders: [moved, root] }))
  await writeRecovery({ id: 'draft-lost', source: 'Unsaved words', path: lost, stamp })
  await w.start()
  // Nothing of a missing file is left: no tab, no conflict, no entry in a list, and no folder to be held in.
  expect(w.tabs().map(tab => [tab.path(), tab.dirty(), tab.conflict(), tab.gone()])).toEqual([
    ['', true, false, false], [file, false, false, false]])
  expect([w.active().snapshot(), w.active().title()]).toEqual(['Unsaved words', '未命名'])
  expect(w.toast()).toEqual({ text: '原文件已移动或删除，已为你保留未保存草稿', warning: false })
  expect([w.recent(), w.recentFolders(), w.folder()]).toEqual([[file], [root], ''])
  // The draft is kept under no path from now on, and the session is written without the paths that are gone.
  expect((await listRecoveries()).map(draft => [draft.id, draft.path, draft.source])).toEqual([
    ['draft-lost', '', 'Unsaved words']])
  await until(async () => (await session()).recent?.[0] === file)
  expect(await session()).toMatchObject({ paths: [file], recent: [file], folders: [root], folder: '', active: '' })
  // A file that vanished later is reported in the reader's words, and leaves the lists it was in.
  w.recent.set([gone, file])
  await w.open(gone).catch(w.fail)
  expect(w.toast()).toEqual({ text: '「gone.md」没有打开：找不到该文件，可能已被移动或删除', warning: true, stay: true })
  expect([w.recent(), w.tabs().length]).toEqual([[file], 2])
  // Started again, the draft is an untitled one like any other: nothing is said about a file any more.
  const again = make()
  await again.start()
  const draft = again.active()
  expect([draft.path(), draft.snapshot(), draft.conflict(), again.tabs().length]).toEqual(['', 'Unsaved words', false, 2])
  expect(again.toast()?.text).toBe('已恢复上次未保存的编辑')
  for (const tab of again.tabs()) tab.dispose()
})

test('a restored tab whose file went away before it was shown leaves quietly, on a switch and on a close', async () => {
  const second = join(root, 'second.md'), third = join(root, 'third.md')
  for (const path of [file, second, third]) await writeFile(path, basename(path))
  await Storage.setItem('preferences', JSON.stringify({ language: 'en' }))
  await Storage.setItem('workspace', JSON.stringify({ paths: [file, second, third], active: file, recent: [second] }))
  await w.start()
  expect(w.toast()).toBeUndefined()
  const lazy = w.tabs()[1]
  await unlink(second)
  await w.activate(lazy)
  expect(w.tabs().map(tab => basename(tab.path()))).toEqual(['山湖.md', 'third.md'])
  expect([w.active().path(), lazy.closed, w.recent()]).toEqual([file, true, []])
  expect(w.toast()).toEqual({ text: '“second.md” was not opened. File not found; it may have been moved or deleted',
    warning: true, stay: true })
  // The neighbor that would be shown next is gone too: it leaves, and no document is open.
  await unlink(third)
  await w.close()
  expect([w.tabs(), w.vacant()]).toEqual([[], true])
})

test('closing the last document leaves none, and nothing can be done to the one that is not there', async () => {
  await writeFile(file, '# 山湖')
  await w.start()
  // The very first start has an empty document to write in. It closes like any other, and no other one comes.
  expect([w.tabs().length, w.vacant()]).toEqual([1, false])
  const first = w.active()
  await w.close()
  expect([w.tabs(), w.vacant(), first.closed]).toEqual([[], true, true])
  await w.close()
  await w.cycle(1)
  await w.back()
  expect([await w.save(), w.active().snapshot(), w.tabs(), w.vacant(), w.toast()]).toEqual([false, '', [], true, undefined])
  await w.image([{ name: 'shot.png', data: png(1) }])
  w.changed(w.active())
  w.toggleOutline()
  w.toggleOutline()
  expect([w.active().dirty(), w.active().editor(), w.active().refresh().words, w.vacant()]).toEqual([false, null, 0, true])
  // One that is asked for comes alone, and so does a file. Going back opens the document that was closed since.
  w.newTab()
  expect([w.tabs().length, w.vacant(), w.active().path()]).toEqual([1, false, ''])
  await w.close()
  await w.open(file)
  expect([w.tabs().map(tab => tab.path()), w.vacant()]).toEqual([[file], false])
  // Unsaved edits are asked about as ever, and Cancel keeps the document.
  w.active().editor()!.insertContent('x')
  w.changed(w.active())
  const asked = w.close()
  await until(() => w.confirmDialog())
  await w.answer('cancel')
  await asked
  expect(w.vacant()).toBe(false)
  const closing = w.close()
  await until(() => w.confirmDialog())
  await w.answer('discard')
  await closing
  expect([w.vacant(), await readFile(file, 'utf8'), await listRecoveries()]).toEqual([true, '# 山湖', []])
  await w.reopen()
  expect([w.active().path(), w.active().snapshot()]).toEqual([file, '# 山湖'])
})

test('a start finds what the last one left: no document, an empty one, or none once all its files are gone', async () => {
  const again = async () => { const next = make(); await next.start(); return next }
  await writeFile(file, 'Lake')
  await w.start()
  await w.close()
  await until(async () => (await session()).vacant)
  const none = await again()
  expect([none.vacant(), none.tabs(), none.toast()]).toEqual([true, [], undefined])
  // An empty document left open is there again, also after an earlier version, which always had one.
  none.newTab()
  await until(async () => (await session()).vacant === false)
  const blank = await again()
  expect([blank.vacant(), blank.tabs().length, blank.active().snapshot()]).toEqual([false, 1, ''])
  await Storage.setItem('workspace', JSON.stringify({ paths: [], active: '' }))
  const older = await again()
  expect([older.vacant(), older.tabs().length]).toEqual([false, 1])
  // The folder comes back, and no document beside it.
  await Storage.setItem('workspace', JSON.stringify({ paths: [], active: '', vacant: true, folder: root, folders: [root] }))
  const folder = await again()
  await until(() => folder.tree().length)
  expect([folder.vacant(), folder.tabs(), folder.others(), folder.folder(), folder.tree().map(item => item.label)])
    .toEqual([true, [], [], root, ['山湖.md']])
  // Files that are gone leave nothing in their place.
  await Storage.setItem('workspace', JSON.stringify({ paths: [join(root, 'gone.md')], active: join(root, 'gone.md') }))
  const lost = await again()
  expect([lost.vacant(), lost.tabs()]).toEqual([true, []])
  // A file TypeDown is started with opens on its own.
  await lost.receive([file])
  expect([lost.vacant(), lost.tabs().map(tab => tab.path())]).toEqual([false, [file]])
  for (const one of [blank, older, lost]) for (const tab of one.tabs()) tab.dispose()
})

test('every document that was open comes back in its place, however many there were', async () => {
  const files = Array.from({ length: 60 }, (_, i) => join(root, `${i}.md`))
  await Promise.all(files.map(path => writeFile(path, basename(path))))
  await Storage.setItem('workspace', JSON.stringify({ paths: files, active: files[45] }))
  await w.start()
  expect([w.tabs().map(tab => tab.path()), w.active().path()]).toEqual([files, files[45]])
  // Only the one shown is read. The others wait for it, and are remembered all the same.
  expect(w.tabs().filter(tab => !tab.deferred()).length).toBe(1)
  await until(async () => (await session()).recent)
  expect((await session()).paths).toEqual(files)
})

test('a place kept from before is found again, or the nearest there is once the file changed, and one that makes no sense is left out',
  async () => {
  const part = (i: number) => `第 ${i} 段的文字。`, long = Array.from({ length: 40 }, (_, i) => part(i)).join('\n\n') + '\n'
  const files = ['a', 'b', 'c', 'd', 'e'].map(name => join(root, name + '.md')), draft = randomUUID()
  await Promise.all(files.map(path => writeFile(path, long)))
  await writeRecovery({ id: draft, path: '', source: '草稿的第一段\n\n第二段' })
  const at = (n: number) => [n, n, n, 400, 0], [a, b, c, d, e] = files
  await Storage.setItem('workspace', JSON.stringify({ paths: files, active: a, places: { [a]: [120, 124, 200, 400, 0],
    [b]: at(1e9), [c]: ['x', null, -4], [d]: [90, 90, 90, 400, 1], [e]: [NaN, 1, 2, 3, 0], [draft]: at(10) } }))
  await writeFile(d, long); await writeFile(b, part(0) + '\n\n' + part(1) + '\n')
  await w.start()
  const caret = () => { const { anchor, head } = w.active().editor()!.selection; return [anchor, head] }
  expect([w.active().path(), caret(), w.active().anchor, w.active().dirty()]).toEqual([a, [120, 124], 200, false])
  // What was not shown yet is kept as it was, without being read.
  await until(async () => (await session()).recent)
  const { places } = await session()
  expect([places[a], places[d], places[draft]]).toEqual([[120, 124, 200, 402, 0].map((n, i) => i === 3 ? places[a][3] : n), [90, 90, 90, 400, 1], at(10)])
  expect([c, e].map(path => places[path])).toEqual([undefined, undefined])
  expect(w.tabs().filter(tab => !tab.deferred()).length).toBe(2)
  const to = async (path: string) => { await w.activate(w.tabs().find(tab => tab.path() === path)!); return w.active() }
  const shorter = await to(b); expect([shorter.position > 10, shorter.snapshot()]).toEqual([true, part(0) + '\n\n' + part(1) + '\n'])
  expect((await to(c)).position).toBe(1)
  const plain = await to(d); expect([plain.view().kind, plain.position, plain.anchor, plain.snapshot() === long]).toEqual(['source', 90, 90, true])
  await w.activate(w.tabs().find(tab => tab.id === draft)!); expect(caret()).toEqual([10, 10])
  expect(w.tabs().filter(tab => tab.dirty()).length).toBe(1)
})

test('files and folders are chosen in the dialogs of the system, one dialog at a time', async () => {
  const sub = join(root, 'sub'), one = join(sub, 'one.md'), two = join(sub, 'two.txt')
  await mkdir(sub)
  for (const path of [file, one, two]) await writeFile(path, 'text')
  const { asked, answers } = fake()
  await w.start()
  configure({ language: 'en' }, false)
  // With nothing open the system starts where it was last. Cancel changes nothing.
  await w.openFile()
  await w.openFolder()
  expect(asked.map(ask => [ask.title, ask.directory])).toEqual([['Open File', undefined], ['Open Folder', undefined]])
  expect([w.folder(), w.tabs().length, w.toast()]).toEqual(['', 1, undefined])
  // Every file chosen opens, and the folder they lie in does not. The notes are offered first, with the text files
  // for those who list them too.
  answers.push([one, two])
  await w.openFile()
  expect([w.tabs().map(tab => tab.path()), w.folder()]).toEqual([[one, two], ''])
  expect(asked.at(-1)!.filters!.map(filter => filter.name)).toEqual(['Markdown', 'Markdown and Plain Text'])
  configure({ showAllFiles: true }, false)
  // The next one starts beside the document in the window.
  await w.openFile()
  expect([asked.at(-1)!.directory, asked.at(-1)!.filters!.map(filter => filter.name)])
    .toEqual([sub, ['Markdown and Plain Text', 'Markdown']])
  // A folder is offered among its neighbours, so the one the document lies in can be chosen, and later the one beside.
  answers.push([sub])
  await w.openFolder()
  expect([asked.at(-1)!.directory, w.folder(), w.recentFolders()]).toEqual([root, sub, [sub]])
  w.closeFolder()
  // Finding in a folder with none open asks for the folder first, then looks in it. Cancel leaves it at that.
  w.showPanel('search')
  await until(() => asked.at(-1)!.title === 'Choose a Folder to Search')
  await pause(20)
  expect([w.panel(), w.folder()]).toEqual([null, ''])
  answers.push([root])
  w.showPanel('search')
  await until(() => w.panel() === 'search')
  expect([w.panel(), w.folder()]).toEqual(['search', root])
  // While one is up another does not come up over it.
  const count = asked.length
  await Promise.all([w.openFile(), w.openFolder()])
  expect(asked.length).toBe(count + 1)
})

test('no folder is open until one is chosen, and leaving it stays left across restarts', async () => {
  const sub = join(root, 'sub')
  await mkdir(sub)
  await writeFile(join(sub, 'inner.md'), '')
  await writeFile(file, 'text')
  await Storage.setItem('preferences', JSON.stringify({ language: 'en' }))
  // An earlier version followed the last file into its folder and kept that: nobody chose it, so it stays shut.
  await Storage.setItem('workspace', JSON.stringify({ paths: [], folder: root, recent: [] }))
  await w.start()
  expect([w.folder(), w.tree(), w.recentFolders()]).toEqual(['', [], []])
  // A file opens in a tab and leaves the folder alone.
  await w.open(file)
  expect(w.folder()).toBe('')
  w.showFolder(root)
  await until(() => w.folder() === root)
  expect(w.tree().map(item => item.label)).toEqual(['sub', '山湖.md'])
  expect([w.panel(), w.filesShown(), prefs().showFiles, w.recentFolders()]).toEqual([null, true, true, [root]])
  w.showPanel('search')
  expect(w.panel()).toBe('search')
  // The path of a folder opens it in the tree, not in a tab.
  await w.open(sub)
  await until(() => w.folder() === sub)
  expect([w.recentFolders(), w.tabs().length]).toEqual([[sub, root], 1])
  w.closeFolder()
  expect([w.folder(), w.tree(), w.chosen()]).toEqual(['', [], null])
  await until(async () => (await session()).folders?.[0] === sub && (await session()).folder === '')
  expect(await session()).toMatchObject({ folder: '', folders: [sub, root] })
  const next = make()
  await next.start()
  expect([next.folder(), next.recentFolders(), next.active().path()]).toEqual(['', [sub, root], file])
  for (const tab of next.tabs()) tab.dispose()
  // A folder that is open when TypeDown quits is open again with its files listed, unless it is gone by then.
  await unlink(join(sub, 'inner.md'))
  w.showFolder(sub)
  await until(async () => (await session()).folder === sub)
  await writeFile(join(sub, 'note.md'), 'note')
  const same = make()
  await same.start()
  expect(same.folder()).toBe(sub)
  await until(() => same.tree().length)
  expect(same.tree().map(item => item.label)).toEqual(['note.md'])
  for (const tab of same.tabs()) tab.dispose()
  await unlink(join(sub, 'note.md'))
  await rmdir(sub)
  const later = make()
  await later.start()
  expect([later.folder(), later.recentFolders(), later.toast()]).toEqual(['', [root], undefined])
  for (const tab of later.tabs()) tab.dispose()
  // The folder that is open went away: the tree lets go of it and says so calmly.
  await w.browse().catch(w.fail)
  expect([w.folder(), w.recentFolders()]).toEqual(['', [root]])
  expect(w.toast()).toEqual({ text: 'File not found; it may have been moved or deleted', warning: true })
})

test('the message that a file was not opened names it and stays until it is closed or another document is shown', async () => {
  configure({ language: 'en' })
  const odd = join(root, 'odd.md'), gone = join(root, 'gone.md')
  await writeFile(odd, 'a\0b')
  await writeFile(file, 'here')
  await w.open(odd).catch(w.fail)
  const said = '“odd.md” was not opened. This is not a UTF-8 text file'
  expect(w.toast()).toEqual({ text: said, warning: true, stay: true })
  // Another document takes its place on the screen: the message is still read, and goes a moment later.
  await w.open(file)
  expect([w.active().path(), w.toast()?.text]).toEqual([file, said])
  // Several files opened at once are told of together, after the last, and the ones that could be opened are.
  const other = join(root, 'other.md')
  await writeFile(other, 'there')
  await w.receive([gone, other, odd])
  expect(w.active().path()).toBe(other)
  expect(w.toast()).toEqual({ text: '“gone.md” and 1 more were not opened. File not found; it may have been moved or deleted',
    warning: true, stay: true })
  configure({ language: 'zh' })
  await w.receive([gone, odd])
  expect(w.toast()?.text).toBe('「gone.md」等 2 个文件没有打开：找不到该文件，可能已被移动或删除')
  // Any other warning goes by itself, as before.
  w.fail(Object.assign(Error(''), { code: 'ENOSPC' }))
  expect(w.toast()).toEqual({ text: '磁盘空间不足', warning: true })
  await Promise.all([odd, other].map(path => unlink(path)))
})

const rows = (count: number) => '| a | b | c | d |\n| --- | --- | --- | --- |\n' + '| one | two | three | 4 |\n'.repeat(count)
test('a document too heavy for the page opens in its source and says so, and its page is a press away', async () => {
  configure({ language: 'en' })
  const text = '# Head\n\n' + rows(1600)
  await writeFile(file, text)
  await w.open(file)
  const tab = w.active()
  expect([tab.view().kind, tab.snapshot() === text, tab.refresh().headings.map(h => h.title), tab.dirty()])
    .toEqual(['source', true, ['Head'], false])
  expect(w.toast()).toEqual({ text: 'Too much for a page: opened in Source Code Mode', warning: false })
  w.toast.set(undefined)
  // The switch makes the page, and the page is what comes back when the document rested or was read again.
  w.toggleSource()
  expect([tab.view().kind, tab.snapshot() === text]).toEqual(['rich', true])
  expect(tab.hibernate()).toBe(true)
  await pause(0)
  expect(tab.view().kind).toBe('rich')
  await pause(0)
  tab.reload(text + '\nMore.\n', tab.stamp!)
  expect([tab.view().kind, w.toast()]).toEqual(['rich', undefined])
  // Grown past what any page holds, it is its source again.
  tab.reload(rows(5200), tab.stamp!)
  expect(tab.view().kind).toBe('source')
})

test('a page that cannot be made leaves the source as it was and never an empty page', async () => {
  configure({ language: 'zh' })
  await writeFile(file, rows(5200))
  await w.open(file)
  const tab = w.active(), source = tab.view()
  expect(w.toast()?.text).toBe('内容太多，已用源码模式打开')
  expect(source.kind).toBe('source')
  w.invoke(() => w.toggleSource())
  expect(w.toast()).toEqual({ text: '内容太多或嵌套太深，页面放不下', warning: true })
  expect([tab.view() === source, tab.snapshot() === rows(5200), tab.dirty()]).toEqual([true, true, false])
  // Few words, nested deeper than the page goes: it is found out when the page is made.
  const deep = join(root, 'deep.md'), nested = '> '.repeat(80) + 'deep\n'
  await writeFile(deep, nested)
  await w.open(deep)
  expect([w.active().view().kind, w.active().snapshot()]).toEqual(['source', nested])
  expect(w.toast()?.text).toBe('页面放不下这篇文稿，已用源码模式打开')
  w.invoke(() => w.toggleSource())
  expect([w.active().view().kind, w.toast()?.text]).toEqual(['source', '内容太多或嵌套太深，页面放不下'])
  await unlink(deep)
})

test('questions are asked on a card of TypeDown’s own, one at a time, and each answer does what it says', async () => {
  await writeFile(file, 'Disk')
  await w.open(file)
  const tab = w.active()
  tab.editor()!.insertContent('Mine ')
  w.changed(tab)
  configure({ language: 'zh' }, false)
  const closing = w.close()
  await until(() => w.confirmDialog())
  expect(w.confirmDialog()).toEqual({ title: '保存对「山湖.md」的修改？', description: '不保存将丢弃这个文稿中未保存的编辑。',
    primary: '保存', discard: '不保存' })
  // The card is up: asking to close again is not a second card, and a menu cannot stay open under it.
  await w.close()
  await w.answer('cancel')
  await closing
  expect([w.tabs().length, tab.closed, tab.dirty(), w.confirmDialog()]).toEqual([1, false, true, undefined])
  expect((await readDocument(file)).source).toBe('Disk')
  w.showMenu({ kind: 'main', at: { x: 0, y: 0 } })
  const saving = w.close()
  await until(() => w.confirmDialog())
  expect(w.menuState()).toBeUndefined()
  await w.answer('primary')
  await saving
  expect([(await readDocument(file)).source, tab.closed, w.active().path()]).toEqual(['Mine Disk', true, ''])
  // Not saving discards the edit and leaves the file as it was.
  await w.open(file)
  const again = w.active()
  again.editor()!.insertContent('Lost ')
  w.changed(again)
  const discarding = w.close()
  await until(() => w.confirmDialog())
  await w.answer('discard')
  await discarding
  expect([(await readDocument(file)).source, again.closed]).toEqual(['Mine Disk', true])
  // Reloading over an edit asks first, and says which file.
  await w.open(file)
  const third = w.active()
  third.editor()!.insertContent('Draft ')
  w.changed(third)
  await writeFile(file, 'Other')
  const kept = w.reload()
  expect(w.confirmDialog()).toEqual({ title: '放弃编辑并重新载入？', description: file, primary: '重新载入' })
  await w.answer('cancel')
  await kept
  expect(third.snapshot()).toBe('Draft Mine Disk')
  const reloading = w.reload()
  await w.answer('primary')
  await reloading
  expect([third.snapshot(), third.dirty(), third.conflict()]).toEqual(['Other', false, false])
  // A new question cancels the one before it, and an answer nobody asked for does nothing.
  const first = w.createIn(root), second = w.createIn(root, true)
  await first
  expect(w.confirmDialog()?.title).toBe('新建文件夹')
  await w.answer('cancel')
  await second
  await w.answer('primary', 'stray')
  expect([w.confirmDialog(), (await readdir(root)).sort()]).toEqual([undefined, ['山湖.md']])
})

test('a file written anew with the same words has not changed, for a clean document and an edited one', async () => {
  await writeFile(file, 'Disk')
  await w.open(file)
  const tab = w.active(), touch = async () => { const { mtimeMs } = await lstat(file)
    // A disk may keep times coarsely: written until the time is another one.
    for (let i = 0; i < 100 && (await lstat(file)).mtimeMs === mtimeMs; i++) { await pause(20)
      await writeFile(file, 'Disk') } }
  await touch()
  await until(async () => (await w.checkDisk(), tab.stamp!.mtimeMs === (await lstat(file)).mtimeMs))
  expect([tab.conflict(), tab.gone(), tab.stamp!.mtimeMs]).toEqual([false, false, (await lstat(file)).mtimeMs])
  tab.editor()!.insertContent('My ')
  w.changed(tab)
  await touch()
  await w.checkDisk()
  expect([tab.conflict(), tab.dirty()]).toEqual([false, true])
  // Saving asks nothing either, also when nobody has looked since the file was written.
  await touch()
  expect(await w.save()).toBe(true)
  expect([await readFile(file, 'utf8'), tab.conflict(), tab.dirty()]).toEqual(['My Disk', false, false])
  // Other words of the same length are a change.
  tab.editor()!.insertContent('Not ')
  w.changed(tab)
  await writeFile(file, 'My Desk')
  await w.checkDisk()
  expect(tab.conflict()).toBe(true)
  expect(await w.save()).toBe(false)
  expect(await readFile(file, 'utf8')).toBe('My Desk')
  // Back to the words it was read with, it is in step again.
  await writeFile(file, 'My Disk')
  await w.checkDisk()
  expect(tab.conflict()).toBe(false)
})

test('a file that changes on disk is told apart from one that is gone, and edited text stays either way', async () => {
  await writeFile(file, 'Disk')
  await w.open(file)
  const tab = w.active()
  expect([tab.conflict(), tab.gone()]).toEqual([false, false])
  tab.editor()!.insertContent('My ')
  w.changed(tab)
  await writeFile(file, 'Other words')
  await w.checkDisk()
  expect([tab.conflict(), tab.gone(), tab.snapshot()]).toEqual([true, false, 'My Disk'])
  await unlink(file)
  await w.checkDisk()
  expect([tab.conflict(), tab.gone(), tab.snapshot()]).toEqual([true, true, 'My Disk'])
  // The file comes back: the tab can be reloaded from it, and is in step with the disk again.
  await writeFile(file, 'Back')
  await w.checkDisk()
  expect([tab.conflict(), tab.gone()]).toEqual([true, false])
  const asked = w.reload()
  await until(() => w.confirmDialog())
  await w.answer('primary')
  await asked
  expect([tab.snapshot(), tab.conflict(), tab.gone(), tab.dirty()]).toEqual(['Back', false, false, false])
})

test('a document without edits takes in what another program writes, with its caret, its history and its last text kept',
  async () => {
  const { after } = SETTLES
  await writeFile(file, '# Lake\n\nFirst line\n\nLast line\n')
  await w.open(file)
  const tab = w.active(), editor = tab.editor()!, words = () => [tab.snapshot(), tab.dirty(), tab.conflict(), tab.gone()]
  tab.jump(12, 12, false)
  editor.insertContent('!')
  w.changed(tab)
  expect(await w.save()).toBe(true)
  // A file written a moment ago may be written on, and is left alone until it rests.
  await writeFile(file, '# Lake\n\nNew above\n\nFirst! line\n\nLast line\n')
  await w.checkDisk()
  await w.look()
  expect(words()).toEqual(['# Lake\n\nFirst! line\n\nLast line\n', false, false, false])
  try { SETTLES.after = 0
    await w.look()
    expect(words()).toEqual(['# Lake\n\nNew above\n\nFirst! line\n\nLast line\n', false, false, false])
    // It is the same page, with the caret after the same word, and undo takes back what was written here alone.
    expect([tab.editor() === editor, editor.selection.head]).toEqual([true, 13 + 11])
    expect(tab.index()!.headings.map(h => h.title)).toEqual(['Lake'])
    editor.run(undo())
    expect(tab.snapshot()).toBe('# Lake\n\nNew above\n\nFirst line\n\nLast line\n')
    editor.run(redo())
    w.changed(tab)
    expect(await w.save()).toBe(true)
    // What the program wrote over is among the versions. The next change within ten minutes adds none.
    const versions = async () => Promise.all((await listVersions(file)).map(v => readVersion(file, v.id)))
    const before = (await versions()).length
    await writeFile(file, '# Sea\n')
    await w.checkDisk()
    await writeFile(file, '# The sky\n')
    await w.checkDisk()
    expect([words()[0], (await versions()).length]).toEqual(['# The sky\n', before])
    expect(await versions()).toContain('# Lake\n\nFirst! line\n\nLast line\n')
    // Emptied, or no text any more, it is not taken in, and the bar says that it changed.
    await writeFile(file, '')
    await w.checkDisk()
    expect(words()).toEqual(['# The sky\n', false, true, false])
    await writeFile(file, new Uint8Array([0xff, 0xfe, 0, 1]))
    await w.checkDisk()
    expect(words()).toEqual(['# The sky\n', false, true, false])
    // Gone, it empties nothing, and once it is back it is followed again.
    await unlink(file)
    await w.look()
    expect(words()).toEqual(['# The sky\n', false, true, true])
    await writeFile(file, '\ufeff# Back\r\n\r\nText')
    await w.look()
    expect(words()).toEqual(['\ufeff# Back\r\n\r\nText', false, false, false])
    // While an input method composes, nothing changes under it.
    tab.composing = true
    await writeFile(file, 'Later')
    await w.look()
    expect(words()).toEqual(['\ufeff# Back\r\n\r\nText', false, false, false])
    await w.checkDisk()
    expect(words()).toEqual(['\ufeff# Back\r\n\r\nText', false, true, false])
    tab.composing = false
    await w.look()
    expect(words()).toEqual(['Later', false, false, false])
    // In the source view the text is the file's as well.
    w.toggleSource()
    await writeFile(file, 'Later\n\nand more')
    await w.look()
    expect([tab.view().kind, ...words()]).toEqual(['source', 'Later\n\nand more', false, false, false])
    w.toggleSource()
    expect(tab.editor()!.getText()).toContain('and more')
  } finally { SETTLES.after = after; tab.composing = false }
})

test('the tree makes and renames notes and folders, refuses a taken name in place, and what is open follows', async () => {
  fake()
  configure({ language: 'en' }, false)
  await writeFile(file, 'Lake')
  await w.browse(root, true)
  const making = w.createIn(root)
  expect(w.confirmDialog()).toMatchObject({ title: 'New Note', description: root, primary: 'Create', input: '' })
  // A name the disk cannot take, or one that is taken, is said on the card, which stays open for another.
  await w.answer('primary', 'a/b')
  expect([w.problem(), !!w.confirmDialog()]).toEqual([
    'That name cannot be used: no \\ / : * ? " < > | and no leading dot', true])
  await w.answer('primary', '山湖')
  expect([w.problem(), !!w.confirmDialog()]).toEqual(['A file or folder with that name already exists', true])
  await w.answer('primary', ' 周报 ')
  await making
  const note = join(root, '周报.md')
  expect([w.confirmDialog(), w.problem(), w.active().path(), w.chosen(), w.revealed()]).toEqual([undefined, '', note,
    note, note])
  expect([w.tree().map(item => item.label).sort(), await readFile(note, 'utf8')]).toEqual([['周报.md', '山湖.md'], ''])
  // A new folder is shown in the tree and opens nothing. A cancelled card makes nothing.
  const foldering = w.createIn(root, true)
  expect(w.confirmDialog()).toMatchObject({ title: 'New Folder', description: root })
  await w.answer('primary', '归档')
  await foldering
  const archive = join(root, '归档')
  expect([w.chosen(), w.active().path(), w.tree()[0]]).toMatchObject([archive, note, { id: archive, label: '归档',
    expandable: true }])
  const cancelled = w.createIn(archive)
  await w.answer('cancel')
  await cancelled
  expect(await readdir(archive)).toEqual([])
  // A renamed note keeps its tab, its unsaved edit and its saved versions, and never lands on another file.
  const tab = w.active()
  tab.editor()!.insertContent('Draft')
  w.changed(tab)
  expect(await w.save()).toBe(true)
  tab.editor()!.insertContent(' more')
  w.changed(tab)
  const renaming = w.rename({ path: note, directory: false })
  expect(w.confirmDialog()).toMatchObject({ title: 'Rename “周报.md”', primary: 'Rename', input: '周报.md', stem: 2 })
  await w.answer('primary', '山湖.md')
  expect([w.problem(), tab.path()]).toEqual(['A file or folder with that name already exists', note])
  await w.answer('primary', '月报')
  await renaming
  const renamed = join(root, '月报.md')
  expect([tab.path(), tab.title(), tab.dirty(), tab.snapshot(), w.chosen()]).toEqual([renamed, '月报.md', true,
    'Draft more', renamed])
  expect([w.recent().includes(renamed), w.recent().includes(note)]).toEqual([true, false])
  expect((await readdir(root)).sort()).toEqual(['山湖.md', '归档', '月报.md'].sort())
  await until(async () => (await listVersions(renamed)).length === 1)
  expect([(await listVersions(renamed)).length, (await listVersions(note)).length]).toEqual([1, 0])
  expect(await w.save()).toBe(true)
  expect([await readFile(renamed, 'utf8'), await readFile(file, 'utf8')]).toEqual(['Draft more', 'Lake'])
  // A renamed folder takes along the documents that are open from inside it.
  const inner = join(archive, 'inner.md')
  await writeFile(inner, 'Inner')
  await w.open(inner)
  await w.browse(archive)
  const moving = w.rename({ path: archive, directory: true })
  expect(w.confirmDialog()).toMatchObject({ title: 'Rename “归档”', input: '归档', stem: 2 })
  await w.answer('primary', '旧稿')
  await moving
  const old = join(root, '旧稿')
  expect([w.active().path(), w.chosen(), w.folders().has(archive)]).toEqual([join(old, 'inner.md'), old, false])
  expect(w.recent().slice(0, 2)).toEqual([join(old, 'inner.md'), renamed])
  w.active().editor()!.insertContent('Deep ')
  w.changed(w.active())
  expect(await w.save()).toBe(true)
  expect(await readFile(join(old, 'inner.md'), 'utf8')).toBe('Deep Inner')
})

test('an entry moves to another folder with its tab, its edits and its versions, and its message takes it back', async () => {
  fake()
  configure({ language: 'zh' }, false)
  const drafts = join(root, '草稿'), notes = join(root, '笔记'), only = join(notes, '周报.md'), to = join(drafts, '周报.md')
  for (const dir of [drafts, notes]) await mkdir(dir)
  for (const [path, text] of [[file, 'Lake'], [only, '![](a.png)'], [join(drafts, '夏至.md'), 'June']])
    await writeFile(path, text)
  await w.browse(root, true)
  await w.browse(notes)
  await w.open(only)
  const tab = w.active()
  await w.save()
  tab.editor()!.insertContent('Mine ')
  w.changed(tab)
  const typed = tab.snapshot()
  await w.move({ path: only, directory: false }, drafts)
  expect([tab.path(), tab.dirty(), tab.snapshot(), w.chosen(), w.recent().includes(to)])
    .toEqual([to, true, typed, to, true])
  // Not a letter of it is written anew, the folder that took it stays closed, and the one it left stays in the tree.
  expect([await readFile(to, 'utf8'), w.expanded(), w.revealed(), w.folders().get(notes)])
    .toEqual(['![](a.png)', [], '', []])
  await w.browse()
  expect(w.tree().map(item => item.label)).toEqual(['笔记', '草稿', basename(file)])
  await until(async () => (await listVersions(to)).length === 1)
  expect(w.toast()).toMatchObject({ text: '已移到「草稿」', warning: false, action: { label: '撤销' } })
  await w.toast()!.action!.run()
  expect([tab.path(), tab.snapshot(), await readFile(only, 'utf8'), await readdir(drafts), w.toast()?.text])
    .toEqual([only, typed, '![](a.png)', ['夏至.md'], '已放回原处'])
  // Where its name is taken another one is asked for, on a card that stays until the disk takes the name.
  await writeFile(to, 'Theirs')
  const moving = w.move({ path: only, directory: false }, drafts)
  await until(() => !!w.confirmDialog())
  expect(w.confirmDialog()).toMatchObject({ title: '「草稿」里已经有「周报.md」', primary: '移动', input: '周报 2.md', stem: 4 })
  await w.answer('primary', '夏至.md')
  expect([w.problem(), tab.path()]).toEqual(['同名文件或文件夹已存在', only])
  await w.answer('primary', '周报 三')
  await moving
  expect([tab.path(), await readFile(to, 'utf8')]).toEqual([join(drafts, '周报 三.md'), 'Theirs'])
  await w.toast()!.action!.run()
  expect(tab.path()).toBe(only)
  // Neither into itself or what is in it, nor where it is already. A cancelled card leaves it.
  await mkdir(join(drafts, '旧'))
  for (const [path, dir] of [[drafts, drafts], [drafts, join(drafts, '旧')], [notes, root], [root, drafts]])
    await w.move({ path, directory: true }, dir)
  const leaving = w.move({ path: only, directory: false }, drafts)
  await until(() => !!w.confirmDialog())
  await w.answer('cancel')
  await leaving
  expect([(await readdir(root)).sort(), await readdir(notes)]).toEqual([[basename(file), '笔记', '草稿'].sort(), ['周报.md']])
  // A folder takes its open documents and the folders that stand open in it along.
  await w.browse(join(drafts, '旧'))
  w.expand([notes])
  await w.move({ path: notes, directory: true }, join(drafts, '旧'))
  const now = join(drafts, '旧', '笔记')
  expect([tab.path(), w.expanded()]).toEqual([join(now, '周报.md'), [now]])
})

test('the bin is asked for first, takes a file or a folder, and an unsaved edit stays as an untitled draft', async () => {
  const { calls } = fake()
  configure({ language: 'en' }, false)
  const note = join(root, '月报.md'), dir = join(root, '旧稿'), inner = join(dir, 'inner.md')
  await mkdir(dir)
  for (const [path, text] of [[file, 'Lake'], [note, 'Note'], [inner, 'Inner']]) await writeFile(path, text)
  await w.browse(root, true)
  await w.browse(dir)
  await w.open(note)
  const tab = w.active()
  // Cancelling leaves the disk and the tabs as they were.
  const keeping = w.trash({ path: note, directory: false })
  expect(w.confirmDialog()).toEqual({ title: 'Move “月报.md” to the Trash?', primary: 'Move to Trash',
    description: 'The note leaves its folder. It can be restored from the Trash.' })
  await w.answer('cancel')
  await keeping
  expect([calls, w.tabs().length, await readFile(note, 'utf8')]).toEqual([[], 1, 'Note'])
  // The edit of a binned note is not lost with it: it stays, as an untitled draft that conflicts with nothing.
  tab.editor()!.insertContent('Mine ')
  w.changed(tab)
  await w.open(inner)
  w.activate(tab)
  w.chosen.set(note)
  const binning = w.trash({ path: note, directory: false })
  expect(w.confirmDialog()!.description).toBe(
    'The note leaves its folder. It can be restored from the Trash. Unsaved edits stay as an untitled draft.')
  await w.answer('primary')
  await binning
  expect(calls).toEqual(['trash ' + note])
  expect([tab.path(), tab.title(), tab.snapshot(), tab.dirty(), tab.conflict(), tab.gone(), tab.closed]).toEqual(['',
    'Untitled', 'Mine Note', true, false, false, false])
  expect(w.toast()).toEqual({ text: 'Moved “月报.md” to the Trash', warning: false })
  expect([w.recent().includes(note), w.chosen(), w.tree().map(item => item.label)]).toEqual([false, null,
    ['旧稿', '山湖.md']])
  await until(async () => (await listRecoveries()).some(draft => draft.id === tab.id))
  expect((await listRecoveries()).find(draft => draft.id === tab.id)).toMatchObject({ path: '', source: 'Mine Note' })
  // A folder goes with everything in it. The clean tab of a file inside closes, and nothing can reopen it.
  await w.open(inner)
  const last = w.trash({ path: dir, directory: true })
  expect(w.confirmDialog()).toMatchObject({ title: 'Move “旧稿” to the Trash?',
    description: 'The folder goes with everything in it. It can be restored from the Trash.' })
  await w.answer('primary')
  await last
  expect(calls).toEqual(['trash ' + note, 'trash ' + dir])
  expect(w.tabs().map(doc => doc.path())).toEqual([''])
  expect([w.folders().has(dir), w.recent(), await readdir(root)]).toEqual([false, [], ['山湖.md']])
  await w.reopen()
  expect(w.tabs().length).toBe(1)
  // The last document that is open goes with its file, and none comes in its place.
  const dropping = w.close(tab)
  await until(() => w.confirmDialog())
  await w.answer('discard')
  await dropping
  await w.open(file)
  const lone = w.trash({ path: file, directory: false })
  await w.answer('primary')
  await lone
  expect([w.tabs(), w.vacant(), w.tree().map(item => item.label)]).toEqual([[], true, []])
  await writeFile(file, 'Lake')
  // A bin that fails is said calmly, and nothing is closed or forgotten.
  w = make({
    trash: async () => { throw Object.assign(Error('remove failed (os error 5)'), { code: 'EACCES' }) } })
  await w.open(file)
  const failing = w.trash({ path: file, directory: false })
  await w.answer('primary')
  await failing.catch(w.fail)
  expect(w.toast()).toEqual({ text: 'No permission to use this location', warning: true })
  expect([w.active().path(), await readFile(file, 'utf8')]).toEqual([file, 'Lake'])
})

test('AI context is one offline bundle of the selection, the document, a file or a folder, with a count and an estimate', async () => {
  const { copied } = fake()
  configure({ language: 'en' }, false)
  const said = (files: number) => `Copied AI context: ${files} ${files > 1 ? 'files' : 'file'}, ~` +
    Math.ceil(copied.at(-1)!.length / 3.5).toLocaleString('en-US') + ' tokens'
  // An empty document has nothing to give.
  await w.copyAiContext()
  expect([copied, w.toast()]).toEqual([[], { text: 'No Markdown to copy', warning: false }])
  w.openCopy('# Plan\n\nAlpha beta')
  const tab = w.active()
  await w.copyAiContext()
  expect(copied.at(-1)).toBe('# Context Bundle\n\n## File: Untitled.md\n```markdown\n# Plan\n\nAlpha beta\n```\n')
  expect(w.toast()).toEqual({ text: said(1), warning: false })
  expect(said(1)).toBe('Copied AI context: 1 file, ~22 tokens')
  // A selection goes alone, under a name that says so. A bare caret gives the whole document.
  tab.editor()!.run(setTextSelection(7, 12))
  await w.copyAiContext()
  expect(copied.at(-1)).toBe('# Context Bundle\n\n## File: Untitled.md (selection)\n```markdown\nAlpha\n```\n')
  tab.editor()!.run(setTextSelection(7))
  await w.copyAiContext()
  expect(copied.at(-1)).toContain('## File: Untitled.md\n```markdown\n# Plan')
  // A file of the tree is read from the disk, unless it is open with edits: then they stand in for it.
  const sub = join(root, 'sub'), other = join(sub, '其它.md')
  await mkdir(join(sub, 'node_modules'), { recursive: true })
  await writeFile(file, '\ufeff# 山湖\r\n\r\n```js\nlet a\n```\r\n')
  await writeFile(other, 'Other')
  await writeFile(join(sub, 'node_modules', 'x.md'), 'skipped')
  await writeFile(join(root, 'notes.txt'), 'not Markdown')
  await w.copyAiContext({ path: file, directory: false })
  expect(copied.at(-1)).toBe('# Context Bundle\n\n## File: 山湖.md\n````markdown\n# 山湖\n\n```js\nlet a\n```\n````\n')
  await w.open(other)
  w.active().editor()!.insertContent('Unsaved ')
  w.changed(w.active())
  await w.copyAiContext({ path: other, directory: false })
  expect(copied.at(-1)).toBe('# Context Bundle\n\n## File: 其它.md\n```markdown\nUnsaved Other\n```\n')
  await w.copyAiContext()
  expect(copied.at(-1)).toBe('# Context Bundle\n\n## File: 其它.md\n```markdown\nUnsaved Other\n```\n')
  // A folder gives its Markdown under paths relative to it, nearest first, and says how many files went in.
  await w.copyAiContext({ path: root, directory: true, root: true })
  expect(copied.at(-1)).toBe('# Context Bundle\n\n## File: 山湖.md\n````markdown\n# 山湖\n\n```js\nlet a\n```\n````\n\n' +
    '## File: sub/其它.md\n```markdown\nUnsaved Other\n```\n')
  expect(w.toast()).toEqual({ text: said(2), warning: false })
  // What passes 32 files is left out, and the toast admits it.
  const crowd = join(root, 'crowd')
  await mkdir(crowd)
  await Promise.all(Array.from({ length: 34 }, (_, i) => writeFile(join(crowd, `n${i}.md`), 'note ' + i)))
  await w.copyAiContext({ path: crowd, directory: true })
  expect(copied.at(-1)!.split('## File: ').length - 1).toBe(32)
  expect(w.toast()?.text).toBe(said(32) + ' (limits reached, partial)')
  const empty = join(root, 'empty')
  await mkdir(empty)
  const before = copied.length
  await w.copyAiContext({ path: empty, directory: true })
  expect([copied.length, w.toast()?.text]).toEqual([before, 'No Markdown to copy'])
  await expect(w.copyAiContext({ path: join(root, 'gone.md'), directory: false })).rejects.toMatchObject({ code: 'ENOENT' })
  // The path of an entry is copied as it is. A clipboard that refuses is reported, not passed over.
  await w.copyPath(other)
  expect([copied.at(-1), w.toast()?.text]).toEqual([other, 'Path copied'])
  fake('failed')
  w.openCopy('text')
  await expect(w.copyAiContext()).rejects.toThrow('Clipboard unavailable')
  await expect(w.copyPath(other)).rejects.toThrow('Clipboard unavailable')
})

test('the edits of the drawn menu act on the document, and reveal asks the system for the path it was given', async () => {
  const { calls } = fake()
  w.openCopy('Lake')
  const tab = w.active(), editor = tab.editor()!
  editor.insertContent('Blue ')
  w.perform('undo')
  expect(tab.snapshot()).toBe('Lake')
  w.perform('redo')
  expect(tab.snapshot()).toBe('Blue Lake')
  w.perform('selectAll')
  expect(editor.selection).toEqual({ type: 'all' })
  // Cut, copy and paste are the system's own. It is asked once the document has the focus back.
  for (const role of ['cut', 'copy', 'paste'] as const) w.perform(role)
  expect(calls).toEqual([])
  await until(() => calls.length === 3)
  expect(calls).toEqual(['perform cut', 'perform copy', 'perform paste'])
  // The source view has its own commands, so the system is not asked for it.
  w.toggleSource()
  for (const role of ['undo', 'copy', 'selectAll'] as const) w.perform(role)
  await pause(120)
  expect([calls.length, tab.snapshot()]).toEqual([3, 'Blue Lake'])
  await w.revealInFolder(file)
  expect(calls.at(-1)).toBe('reveal ' + file)
})

test('Preferences cover the document without touching it, open where they were left, and close back to it', () => {
  w.openCopy('# 湖\n\n正文')
  const tab = w.active(), editor = tab.editor()!
  editor.run(setTextSelection(5))
  editor.insertContent('新')
  w.changed(tab)
  const before = [tab.snapshot(), editor.undoDepth, tab.dirty(), editor.selection.head]
  w.finder.open()
  w.showPanel('commands')
  w.showSettings()
  // The first time they open at the general page, and the panel and the find bar make way.
  expect([w.settings(), w.panel(), w.finder.visible(), w.held()]).toEqual(['general', null, false, true])
  w.showSettings('shortcuts')
  w.showSettings(null)
  expect([w.settings(), w.held()]).toEqual([null, false])
  expect([tab.snapshot(), editor.undoDepth, tab.dirty(), editor.selection.head]).toEqual(before)
  // Opened again, they are where they were left. The command that opens them closes them as well.
  w.showSettings()
  expect(w.settings()).toBe('shortcuts')
  w.showSettings()
  expect(w.settings()).toBeNull()
  // A panel asked for over them takes their place.
  w.showSettings('about')
  w.showPanel('versions')
  expect([w.settings(), w.panel()]).toEqual([null, 'versions'])
})

test('a note is named in a row of the tree: a free name is offered, a taken one is said, and Return makes it',
  async () => {
  configure({ language: 'zh' }, false)
  await writeFile(join(root, '未命名.md'), '')
  await w.browse(root, true)
  await w.startNaming(root)
  expect(w.naming()).toEqual({ dir: root, directory: false, name: '未命名 2.md' })
  expect(w.tree()[0]).toMatchObject({ id: root + '\0naming', label: '' })
  // The disk's refusal is said under the folder's name, and the row stays for another name.
  await w.finishNaming('未命名')
  expect([w.namingProblem(), !!w.naming()]).toEqual(['同名文件或文件夹已存在', true])
  await w.finishNaming('周报')
  const made = join(root, '周报.md')
  expect([w.naming(), w.namingProblem(), w.active().path(), w.chosen()]).toEqual([undefined, '', made, made])
  // A folder is named the same way, and leaving the row makes nothing.
  await w.startNaming(root, true)
  expect(w.naming()?.name).toBe('新建文件夹')
  w.cancelNaming()
  expect([w.naming(), (await readdir(root)).sort()]).toEqual([undefined, ['周报.md', '未命名.md'].sort()])
})

test('a note or folder that is made, renamed or moved changes the rows once, and an open folder stays open', async () => {
  for (const [dir, name] of [['', '乙.md'], ['', '丙.md'], ['夹', '一.md'], ['夹/深', '二.md'], ['别', '三.md']]) {
    await mkdir(join(root, dir), { recursive: true }); await writeFile(join(root, dir, name), '# x') }
  const at = (...parts: string[]) => join(root, ...parts), [deep, inner] = [at('夹', '深'), at('夹', '深', '二.md')]
  await w.browse(root, true); await w.browse(at('夹')); w.expand([at('夹'), deep]); await w.open(at('丙.md'))
  w.active().editor()!.insertContent(' '); w.changed(w.active()); await w.open(inner)
  await until(() => w.folders().has(deep) && w.folders().has(at('别')))
  // Every set of rows that is ever shown, with what stands in the list above it.
  const seen: string[] = []; effect(() => { const now = JSON.stringify([w.others().map(tab => tab.path()),
    w.treeRows().map(id => id.slice(root.length + 1).replace(/\\/g, '/')), w.tabs().map(tab => tab.title())])
    if (now !== seen.at(-1)) seen.push(now) })
  const rows = () => JSON.parse(seen.at(-1)!) as string[][], steps = async (change: Promise<unknown>) => { const before = seen.length
    await change; await pause(60); return seen.length - before }
  expect(rows()[1]).toEqual(['别', '夹', '夹/深', '夹/深/二.md', '夹/一.md', '丙.md', '乙.md'])
  // A note of the root takes another place in the order with its new name.
  const renamed = w.rename({ path: at('丙.md'), directory: false })
  expect(await steps(w.answer('primary', '亥').then(() => renamed))).toBe(1)
  expect(rows()).toEqual([[], ['别', '夹', '夹/深', '夹/深/二.md', '夹/一.md', '乙.md', '亥.md'], ['亥.md', '二.md']])
  // A folder keeps those in it, open and shut as they were, and so it does in another folder.
  const folder = w.rename({ path: at('夹'), directory: true })
  expect(await steps(w.answer('primary', '匣').then(() => folder))).toBe(1)
  expect(rows()).toEqual([[], ['别', '匣', '匣/深', '匣/深/二.md', '匣/一.md', '乙.md', '亥.md'], ['亥.md', '二.md']])
  w.expand([...w.expanded(), at('别')])
  expect(await steps(w.move({ path: at('匣', '深'), directory: true }, at('别')))).toBe(1)
  expect(rows()).toEqual([[], ['别', '别/深', '别/深/二.md', '别/三.md', '匣', '匣/一.md', '乙.md', '亥.md'], ['亥.md', '二.md']])
  expect([w.chosen(), w.tabs()[1].path()]).toEqual([at('别', '深'), at('别', '深', '二.md')])
  // The row a name is typed in stays until its folder is listed with the new one. Return pressed twice makes one.
  await w.startNaming(root, true); const first = seen.length
  await Promise.all([w.finishNaming('新'), w.finishNaming('新')]); await pause(60)
  expect([seen.length - first, w.naming(), w.namingProblem(), w.chosen()]).toEqual([1, undefined, '', at('新')])
  expect(rows()[1].filter(id => !id.includes('/'))).toEqual(['别', '匣', '新', '乙.md', '亥.md'])
  // A name the disk refuses leaves the row for another.
  await w.startNaming(root); await w.finishNaming('乙'); expect(w.namingProblem()).not.toBe('')
  await w.finishNaming('甲'); expect([w.naming(), w.active().path()]).toEqual([undefined, at('甲.md')])
})

test('the title renames a saved note on disk, names a draft for its first save, and a taken name changes nothing',
  async () => {
  await writeFile(file, '# 山湖\n\nText')
  await writeFile(join(root, '别的.md'), '')
  await w.open(file)
  w.renaming.set(true)
  await w.renameActive('湖山')
  const moved = join(root, '湖山.md')
  expect([w.renaming(), w.active().path(), w.active().title()]).toEqual([false, moved, '湖山.md'])
  expect([(await readdir(root)).sort(), await readFile(moved, 'utf8')]).toEqual([['别的.md', '湖山.md'].sort(),
    '# 山湖\n\nText'])
  w.renaming.set(true)
  await expect(w.renameActive('别的')).rejects.toMatchObject({ code: 'EEXIST' })
  expect([w.renaming(), w.active().path(), (await readdir(root)).length]).toEqual([false, moved, 2])
  // A draft keeps its name for the first save, and touches no file.
  w.newTab()
  const draft = w.active()
  w.renaming.set(true)
  await w.renameActive('周记')
  expect([w.renaming(), draft.draftName(), draft.title(), w.saveName(draft)]).toEqual([false, '周记', '周记',
    '周记.md'])
  expect((await readdir(root)).length).toBe(2)
})

test('a draft is offered to be saved under its first heading, made a name every desktop takes', () => {
  configure({ language: 'en' }, false)
  const named = createTab('Intro\n\n## Not this\n\n#  周记: 雨/雪 *?. \n\nText'), plain = createTab('Only text')
  const odd = createTab('# CON'), long = createTab('# ' + '长'.repeat(100))
  try {
    expect([w.saveName(named), w.saveName(plain), w.saveName(odd)]).toEqual(['周记 雨 雪.md', 'Untitled.md',
      'Untitled.md'])
    expect(w.saveName(long)).toBe('长'.repeat(80) + '.md')
    named.draftName.set('Diary.markdown')
    expect(w.saveName(named)).toBe('Diary.markdown')
  } finally { for (const tab of [named, plain, odd, long]) tab.dispose() }
})

test('documents shown longest ago rest while clean once the room is taken, and wake with their text and caret',
  async () => {
  const paths = ['一.md', '二.md', '三.md', '四.md'].map(name => join(root, name)), { bytes } = AWAKE
  for (const [i, path] of paths.entries()) await writeFile(path, `# ${i + 1}\n\n正文 ${i + 1}`)
  try {
    // Room for two of them out of sight.
    AWAKE.bytes = 2.5 * footprint('# 1\n\n正文 1')
    await w.open(paths[0])
    const first = w.active()
    first.jump(4, 4, false)
    await w.open(paths[1])
    const second = w.active()
    await w.open(paths[2])
    await pause(20)
    expect(w.tabs().map(tab => tab.asleep())).toEqual([false, false, false])
    await w.open(paths[3])
    await until(() => first.asleep())
    expect(w.tabs().map(tab => tab.asleep())).toEqual([true, false, false, false])
    expect([first.mode(), first.snapshot()]).toEqual([undefined, '# 1\n\n正文 1'])
    // An edited document never rests, and takes its room. One woken is the same document, its caret where it was.
    second.editor()!.insertContent('改')
    w.changed(second)
    await w.activate(first)
    await until(() => w.tabs()[2].asleep())
    expect([first.asleep(), first.view().kind, first.editor()!.selection.head, first.snapshot()]).toEqual([false,
      'rich', 4, '# 1\n\n正文 1'])
    expect([second.asleep(), second.dirty(), second.snapshot()]).toEqual([false, true, '# 改2\n\n正文 2'])
    expect(w.tabs()[3].asleep()).toBe(false)
  } finally { AWAKE.bytes = bytes }
})

test('a large document rests as soon as another is shown, and small ones beside it stay awake', async () => {
  const rows = Array.from({ length: 1400 }, (_, i) => `| ${i} | *a* | b | c |`).join('\n')
  await writeFile(join(root, '大.md'), '| 1 | 2 | 3 | 4 |\n| - | - | - | - |\n' + rows)
  for (const name of ['甲.md', '乙.md']) await writeFile(join(root, name), '短文')
  const { bytes } = AWAKE; AWAKE.bytes = 20 << 20
  try {
    for (const name of ['甲.md', '大.md', '乙.md']) await w.open(join(root, name))
    const [small, large] = w.tabs(); await until(() => large.asleep())
    expect([small.asleep(), large.asleep()]).toEqual([false, true])
  } finally { AWAKE.bytes = bytes }
})

test('a link from the page opens the browser, a note beside the document or a heading; others are shown to copy',
  async () => {
  const { calls, copied } = fake()
  configure({ language: 'en' }, false)
  await writeFile(file, '# 山湖\n\n## Second Part\n\nText')
  await writeFile(join(root, '旁边 的.md'), '# 旁边\n\n## 深处\n\n底')
  await writeFile(join(root, 'spec.pdf'), '%PDF')
  await w.open(file)
  await w.openLink(' https://example.org/a ')
  await w.openLink('https://nobody.example/')
  expect([calls, w.toast()]).toEqual([['browse https://example.org/a', 'browse https://nobody.example/'],
    { text: 'The system did not open the link', warning: true }])
  // Mailto links also open directly in the system handler without a toggle; non-web/mailto schemes stay blocked.
  await w.openLink('mailto:me@example.org', { x: 3, y: 4 })
  expect([calls.at(-1), copied, w.linkPeek()]).toEqual(['browse mailto:me@example.org', [], undefined])
  const tab = w.active(), second = tab.refresh().headings[1].pos
  await w.openLink('#second-part')
  expect(tab.editor()!.selection.head).toBe(second)
  for (const odd of ['#missing', 'ftp://example.org/x', 'javascript:alert(1)', 'picture.png']) {
    w.linkPeek.set(undefined)
    await w.openLink(odd)
    expect(w.linkPeek()?.href).toBe(odd)
  }
  // Another file beside the document is shown in the system's file manager.
  await w.openLink('./spec.pdf')
  expect(calls.at(-1)).toBe('reveal ' + join(root, 'spec.pdf'))
  // A note beside the document opens here, at the heading its anchor names.
  await w.openLink('%E6%97%81%E8%BE%B9%20%E7%9A%84.md#%E6%B7%B1%E5%A4%84')
  expect([w.active().path(), calls.length]).toEqual([join(root, '旁边 的.md'), 4])
  const beside = w.active(), deep = beside.refresh().headings[1].pos
  await until(() => beside.position === deep)
  expect(beside.outlineRow()).toBe(1)
})

test('a heading link prefers the first exact title over an earlier heading with the same slug', async () => {
  await writeFile(file, '# Languages\n\n## C#\n\n## C++\n\n## C++')
  await w.open(file)
  const tab = w.active(), headings = tab.refresh().headings
  for (const [link, row] of [['#C%2B%2B', 2], ['#c', 1], ['#C++', 2]] as const) {
    await w.openLink(link)
    expect(tab.editor()!.selection.head).toBe(headings[row].pos)
  }
})

test('a heading link made of symbols only matches the title it names', async () => {
  await writeFile(file, '# Fruit\n\n## 🍎\n\n## 🍐')
  await w.open(file)
  const tab = w.active(), pear = tab.refresh().headings[2].pos
  await w.openLink('#🍐')
  expect(tab.editor()!.selection.head).toBe(pear)
  await w.openLink('#🍋')
  expect(w.linkPeek()?.href).toBe('#🍋')
})

test('a heading link to another note finds the exact title after decoding the fragment', async () => {
  const other = join(root, 'languages.md')
  await writeFile(file, '# Index')
  await writeFile(other, '# Languages\n\n## C++\n\n## C#')
  await w.open(file)
  await w.openLink('languages.md#C%23')
  const tab = w.active()
  expect(tab.path()).toBe(other)
  const sharp = tab.refresh().headings[2].pos
  await until(() => tab.position === sharp)
  expect(tab.position).toBe(sharp)
})

test('folders opened before leave the list one at a time or all but the open one, and nothing on disk changes',
  async () => {
  const a = join(root, 'a'), b = join(root, 'b')
  await mkdir(a)
  await mkdir(b)
  await w.browse(a, true)
  await w.browse(b, true)
  expect(w.recentFolders()).toEqual([b, a])
  w.clearRecentFolders()
  expect([w.recentFolders(), w.folder()]).toEqual([[b], b])
  w.closeFolder()
  w.clearRecentFolders()
  expect([w.recentFolders(), (await readdir(root)).sort()]).toEqual([[], ['a', 'b']])
})

test('a plain text file opens in Source Mode only, saves as it was typed, and joins the tree when Preferences ask', async () => {
  const code = join(root, 'main.ts'), text = '# not a heading\r\nconst a = 1\r\n'
  await writeFile(code, text); await writeFile(file, '# 山湖')
  await mkdir(join(root, 'src')); await writeFile(join(root, 'src', 'b.ts'), 'b')
  await w.start()
  w.showFolder(root)
  await until(() => w.folder() === root && w.tree().length)
  expect(w.tree().map(item => item.label)).toEqual(['山湖.md'])
  w.toggleAllFiles()
  await until(() => w.tree().length === 3)
  expect([prefs().showAllFiles, w.tree().map(item => item.label)]).toEqual([true, ['src', 'main.ts', '山湖.md']])
  await w.open(code)
  const tab = w.active(), view = tab.view()
  expect([tab.plain(), view.kind, tab.editor(), tab.refresh().headings]).toEqual([true, 'source', null, []])
  // Source Mode cannot be left for a file that is not Markdown, and an unedited file saves byte for byte.
  w.toggleSource()
  expect([tab.view().kind, tab.snapshot()]).toEqual(['source', text])
  if (view.kind === 'source') { view.text = view.text + 'const b = 2\n'; w.changed(tab, view) }
  expect(await w.save()).toBe(true)
  expect(await readFile(code, 'utf8')).toBe(text + 'const b = 2\r\n')
  await writeFile(join(root, 'picture.png'), 'x')
  await expect(w.open(join(root, 'picture.png'))).rejects.toThrow('Choose a Markdown or plain text file')
  w.toggleAllFiles()
  await until(() => w.tree().length === 1)
})

test('a folder listed again and found as it was keeps its rows, and leaving a folder takes its documents along', async () => {
  const sub = join(root, 'sub'), other = join(root, '..', `.typedown-workspace-else-${randomUUID()}.md`)
  await mkdir(sub); await mkdir(join(sub, 'deep'))
  await writeFile(file, 'lake'); await writeFile(join(sub, 'a.md'), 'a'); await writeFile(join(sub, 'deep', 'b.md'), 'b')
  w.showFolder(root)
  // What lies one level on is read ahead, so a folder has its rows before it is opened.
  await until(() => w.tree().find(item => item.label === 'sub')?.children?.length === 2)
  // Opened, it is listed again, and what lies under it is read ahead in turn.
  await w.browse(sub)
  await until(() => w.tree()[0].children?.[0]?.children?.length === 1)
  const rows = w.tree(), under = rows[0].children, deep = under![0].children
  // Listed again and found unchanged, the tree is handed the very same rows and draws none anew.
  await w.browse(sub); await w.browse(root); await w.browse(join(sub, 'deep')); await pause(30)
  expect([w.tree() === rows, w.tree()[0].children === under]).toEqual([true, true])
  // A change in one folder makes its rows anew and leaves its neighbours' as they were.
  await writeFile(join(root, 'new.md'), 'n')
  await w.browse(root)
  expect(w.tree().map(item => item.label)).toEqual(['sub', 'new.md', '山湖.md'])
  expect([w.tree() === rows, w.tree()[0].children === under, w.tree()[0].children![0].children === deep])
    .toEqual([false, true, true])
  // Leaving the folder: its documents as they are on disk close without a word; one from elsewhere stays.
  await writeFile(other, 'else')
  try {
    await w.open(other); await w.open(file); await w.open(join(sub, 'a.md'))
    // Clean in-tree `file` auto-closed on switch; out-of-tree `other` and active `a.md` remain open.
    expect(w.tabs().length).toBe(2)
    await w.leaveFolder()
    expect([w.folder(), w.tabs().map(tab => tab.path()), w.confirmDialog()]).toEqual(['', [resolve(other)], undefined])
    // One with edits asks first, and the folder stays open while the question is not answered.
    w.showFolder(root); await until(() => w.folder() === root)
    await w.open(file)
    w.active().editor()!.run(insertContentAt(1, 'edited ')); w.changed(w.active())
    await until(() => w.active().dirty())
    const leaving = w.leaveFolder()
    await until(() => !!w.confirmDialog())
    await w.answer('cancel'); await leaving
    expect([w.folder(), w.tabs().length, w.active().dirty()]).toEqual([root, 2, true])
    const again = w.leaveFolder()
    await until(() => !!w.confirmDialog())
    await w.answer('discard'); await again
    expect([w.folder(), w.tabs().map(tab => tab.path()), await readFile(file, 'utf8')]).toEqual(['', [resolve(other)], 'lake'])
  } finally { await unlink(other).catch(() => {}) }
})

test('Go Back crosses documents: to the one a link was followed from, opened again if it was closed, past a draft that is gone', async () => {
  const other = join(root, '岸.md'), text = '# 甲\n\n[岸](岸.md#two) **bold** text\n\n# 乙\n\nLake lake lake\n\n# 丙\n\nEnd'
  await writeFile(file, text)
  await writeFile(other, '# One\n\nSee\n\n# Two\n\nThere')
  await w.start()
  expect([w.canGo(-1), w.canGo(1)]).toEqual([false, false])
  await w.back()
  await w.open(file)
  const from = w.active(), at = () => w.active().editor()!.selection.head
  from.editor()!.run(setTextSelection(9))
  await w.openLink('岸.md#two')
  await until(() => w.active().outlineRow() === 1)
  expect(w.active().path()).toBe(other)
  // The document left was closed since: it is opened again, with the caret where it was.
  await w.close(from)
  await w.back()
  expect([w.active().path(), at(), w.canGo(-1), w.canGo(1)]).toEqual([file, 9, false, true])
  await w.forward()
  expect([w.active().path(), w.canGo(1)]).toEqual([other, false])
  await w.back()
  // A heading, then another: two places. What is written before a place moves it along.
  w.goHeading(w.active(), 1)
  w.goHeading(w.active(), 2)
  const editor = w.active().editor()!, heading = (title: string) => w.active().refresh().headings.find(h => h.title === title)!.pos
  editor.run(insertContentAt(heading('甲'), 'XYZ '))
  w.changed(w.active())
  editor.run(setTextSelection(1))
  await w.back()
  expect(at()).toBe(heading('乙'))
  await w.back()
  expect(at()).toBe(13)
  // A search leaves the place it was opened at, once, however many matches it goes through.
  await w.back()
  expect(w.canGo(-1)).toBe(false)
  editor.run(setTextSelection(3))
  w.finder.query.set('lake')
  w.finder.open()
  w.finder.move(1)
  w.finder.move(1)
  w.finder.close()
  expect(w.canGo(-1)).toBe(true)
  await w.back()
  expect([at(), w.canGo(-1)]).toEqual([3, false])
  // Left on the page, a place is found in the source.
  w.goHeading(w.active(), 2)
  w.active().changeMode()
  await w.back()
  const view = w.active().view()
  expect([view.kind, w.active().position]).toEqual(['source', 4])
  w.active().changeMode()
  // An untitled draft that was closed has no place to go back to.
  w.newTab()
  const draft = w.active()
  draft.editor()!.run(insertContentAt(0, '# 草稿'))
  w.goHeading(draft, 0)
  await w.open(file)
  draft.dirty.set(false)
  await w.close(draft)
  const here = [w.active(), at()]
  await w.back()
  expect([w.active(), at()]).toEqual(here)
  expect(w.canGo(-1)).toBe(false)
})

test('#79 clean in-tree tabs auto-close on switch, only dirty/conflict tabs mark standings, and drafts/external tabs stay open', async () => {
  const sub = join(root, 'sub'), a = join(root, 'a.md'), b = join(sub, 'b.md'), c = join(root, 'c.md')
  const outside = join(root, '..', `.typedown-workspace-out-${randomUUID()}.md`)
  await mkdir(sub)
  for (const [p, text] of [[a, '# A\n\n[B](sub/b.md)\n\nEnd'], [b, '# B\n\nBody'], [c, '# C'], [outside, '# Out']])
    await writeFile(p, text)
  try {
    await w.start()
    w.showFolder(root); await until(() => w.folder() === root && w.tree().length >= 3)
    await w.open(a)
    const tabA = w.active()
    // Clean open in-tree file has NO standing entry (level 1 is never recorded).
    expect([w.tabs().map(t => t.path()), w.standings().size]).toEqual([[a], 0])
    // Switching to another in-tree file auto-closes clean tabA silently and disposes its session.
    await w.open(b)
    const tabB = w.active()
    expect([tabA.closed, w.tabs().map(t => t.path()), w.standings().size]).toEqual([true, [b], 0])
    // Auto-closed files are not pushed onto the explicit reopen list.
    await w.reopen()
    expect(w.active()).toBe(tabB)
    // Drafts and out-of-tree files stay open when switching away (a non-empty draft is never replaced or auto-closed).
    w.newTab()
    const draft = w.active()
    draft.editor()!.insertContent('notes'); w.changed(draft)
    expect([tabB.closed, w.tabs().map(t => t.path()), w.others().map(t => t.id)]).toEqual([true, [''], [draft.id]])
    await w.open(outside)
    const tabOut = w.active()
    // Clean out-of-tree file stays open when switching to an in-tree file.
    await w.open(c)
    expect([draft.closed, tabOut.closed, w.tabs().map(t => t.path()), w.others().map(t => t.path())])
      .toEqual([false, false, ['', outside, c], ['', outside]])
    // Even an untouched clean draft stays open when switching between tabs.
    w.newTab()
    const cleanDraft = w.active()
    await w.activate(tabOut)
    expect([cleanDraft.closed, w.tabs().includes(cleanDraft)]).toEqual([false, true])
    await w.close(cleanDraft)
    await w.open(c)
    // Dirty, conflict, saving and composing in-tree tabs do NOT auto-close, and dirty/conflict appear in standings.
    const tabC = w.active()
    tabC.editor()!.insertContent('edit '); w.changed(tabC)
    expect([w.standings().get(c)]).toEqual([2])
    await w.open(b)
    const tabB2 = w.active()
    expect([tabC.closed, w.tabs().includes(tabC)]).toEqual([false, true])
    // Trigger a genuine external conflict on disk (emptying the file) so concurrent checkDisk stays conflicted.
    const { after } = SETTLES
    try {
      SETTLES.after = 0
      await writeFile(b, '')
      await w.checkDisk(tabB2)
      expect([tabB2.conflict(), w.standings().get(b), w.standings().get(sub)]).toEqual([true, 3, 3])
      await w.open(a)
      expect([tabB2.closed, w.tabs().includes(tabB2)]).toEqual([false, true])
    } finally { SETTLES.after = after }
    await writeFile(b, '# B\n\nBody')
    await w.checkDisk(tabB2)
    await w.close(tabB2)
    // Composing tab cannot switch away; saving tab stays open on switch.
    const tabA2 = w.active()
    tabA2.saving.set(true)
    await w.activate(tabOut)
    expect([tabA2.closed, w.tabs().includes(tabA2)]).toEqual([false, true])
    tabA2.saving.set(false)
    await w.activate(tabA2)
    // Back/Forward history seamlessly reopens auto-closed clean in-tree files.
    tabA2.editor()!.run(setTextSelection(6))
    await w.openLink('sub/b.md')
    expect([tabA2.closed, w.active().path()]).toEqual([true, b])
    await w.back()
    expect([w.active().path(), w.active().editor()!.selection.head]).toEqual([a, 6])
    await w.forward()
    expect(w.active().path()).toBe(b)
    // Clean closeFolder clears folders map too.
    tabC.dirty.set(false); tabB2.conflict.set(false)
    w.closeFolder()
    expect(w.folders().size).toBe(0)
  } finally { await unlink(outside).catch(() => {}) }
})

test('#87 Reading Mode and Source Mode are mutually exclusive while Focus and Typewriter remain combinable', async () => {
  const plain = join(root, 'notes.txt')
  await writeFile(file, '# Heading\n\nBody text\n')
  await writeFile(plain, 'plain text')
  await w.start()
  await w.open(file)
  const tab = w.active()
  // Rich -> Source -> Reading switches back to Rich so Reading and Source are never both active.
  w.toggleSource()
  expect([tab.view().kind, w.reading()]).toEqual(['source', false])
  w.toggleReading()
  expect([tab.view().kind, w.reading(), !!tab.editor()]).toEqual(['rich', true, true])
  // Turning on Source while in Reading exits Reading Mode.
  w.toggleSource()
  expect([tab.view().kind, w.reading(), !!tab.editor()]).toEqual(['source', false, false])
  // Focus and Typewriter remain combinable with Reading Mode (centering pauses during Reading).
  w.focus.set(true); w.typewriter.set(true)
  w.toggleReading()
  expect([tab.view().kind, w.reading(), w.focus(), w.typewriter(), w.centering()]).toEqual(['rich', true, true, true, false])
  w.toggleReading()
  expect([w.reading(), w.focus(), w.typewriter(), w.centering()]).toEqual([false, true, true, true])
  // Switching back to a tab left in Source Mode after turning Reading Mode on elsewhere switches it to Rich Mode.
  const other = join(root, 'other.md')
  await writeFile(other, '# Other\n\nText\n')
  w.toggleSource()
  expect(tab.view().kind).toBe('source')
  await w.open(other)
  w.toggleReading()
  expect([w.reading(), w.active().view().kind]).toEqual([true, 'rich'])
  await w.activate(tab)
  expect([w.active(), w.reading(), tab.view().kind, !!tab.editor()]).toEqual([tab, true, 'rich', true])
  w.toggleReading()
  // Plain text files remain in Source Mode when Reading Mode is toggled on.
  await w.open(plain)
  w.toggleReading()
  expect([w.active().plain(), w.active().view().kind, w.reading()]).toEqual([true, 'source', true])
  w.toggleReading()
  // Beyond-heavy Markdown files stay in Source Mode without throwing when Reading Mode is toggled on.
  const heavy = join(root, 'huge.md')
  await writeFile(heavy, rows(5200))
  await w.open(heavy)
  w.toggleReading()
  expect([w.active().view().kind, w.reading()]).toEqual(['source', true])
  w.toggleReading()
  // Settings supports the new 'updates' section and remembers it across close/reopen.
  w.showSettings('updates')
  expect(w.settings()).toBe('updates')
  w.showSettings(null)
  w.showSettings()
  expect(w.settings()).toBe('updates')
})

test('#85 pageHooks.holdOutline locks outlineRow and suppresses scroll follow until released', async () => {
  await writeFile(file, '# First\n\nPara 1\n\n# Second\n\nPara 2\n\n[^1]: Note text\n')
  await w.open(file)
  const tab = w.active(), editor = tab.editor()!, key = editorKey(editor)
  const headings = tab.refresh().headings
  expect(headings.map(h => h.title)).toEqual(['First', 'Second'])
  tab.jumped = 0
  // Hold outline at the Second heading's section (e.g. footnote at end of document).
  const footPos = headings[1].pos + 10
  pageHooks.holdOutline(key, footPos)
  expect(tab.outlineRow()).toBe(1)
  // Scroll follow to the first heading is suppressed while held.
  tab.follow(headings[0].pos)
  expect(tab.outlineRow()).toBe(1)
  // Selection/refresh while held keeps the locked outline row.
  tab.select(headings[0].pos)
  expect(tab.outlineRow()).toBe(1)
  // Explicit jump (e.g. clicking an outline heading) clears the hold immediately and updates outlineRow.
  w.goHeading(tab, 0)
  expect(tab.outlineRow()).toBe(0)
  // Re-holding and releasing restores normal scroll follow.
  pageHooks.holdOutline(key, footPos)
  expect(tab.outlineRow()).toBe(1)
  pageHooks.holdOutline(key, null)
  tab.jumped = 0
  tab.follow(headings[0].pos)
  expect(tab.outlineRow()).toBe(0)
  // Quiet syntax marker shifts (`shifted` -> `refresh`) preserve scrolled/held outline position instead of snapping back to stale caret.
  tab.select(headings[0].pos)
  expect(tab.outlineRow()).toBe(0)
  tab.follow(headings[1].pos + 2)
  expect(tab.outlineRow()).toBe(1)
  tab.shifted()
  tab.refresh()
  expect(tab.outlineRow()).toBe(1)
  pageHooks.holdOutline(key, footPos)
  pageHooks.holdOutline(key, null)
  tab.shifted()
  tab.refresh()
  expect(tab.outlineRow()).toBe(1)
})

test('#93 Source Mode pauses Typewriter Mode, keeps Focus combinable, and locks source toggle for plain files', async () => {
  await writeFile(file, '# Heading\n\nBody text\n')
  const plain = join(root, 'notes.txt')
  await writeFile(plain, 'plain text line\n')
  await w.open(file)
  w.typewriter.set(true)
  expect([w.inSource(), w.centering(), resting(w, rowOf('typewriter')), rowOf('typewriter')[6]?.(w)])
    .toEqual([false, true, false, true])
  // Entering Source Mode pauses and disables Typewriter Mode while Focus Mode stays usable.
  w.toggleSource()
  expect([w.inSource(), w.typewriter(), w.centering(), resting(w, rowOf('typewriter')), rowOf('typewriter')[6]?.(w)])
    .toEqual([true, true, false, true, false])
  expect(resting(w, rowOf('focus'))).toBe(false)
  w.focus.set(true)
  expect([w.inSource(), w.focus()]).toEqual([true, true])
  // Leaving Source Mode restores Typewriter Mode automatically.
  w.toggleSource()
  expect([w.inSource(), w.centering(), resting(w, rowOf('typewriter')), w.focus()])
    .toEqual([false, true, false, true])
  // Plain text files are permanently in Source Mode, so both source toggle and typewriter rest.
  await w.open(plain)
  expect([w.active().plain(), w.inSource(), resting(w, rowOf('source')), resting(w, rowOf('typewriter'))])
    .toEqual([true, true, true, true])
})

test('#98 showAllFiles reveals non-Markdown assets, prunes stale folder cache entries on rescan, and supersedes rapid toggles', async () => {
  const assets = join(root, 'assets'), sub = join(root, 'sub')
  await Promise.all([mkdir(assets), mkdir(sub)])
  await Promise.all([
    writeFile(file, '# Home'),
    writeFile(join(sub, 'child.md'), '# Child'),
    writeFile(join(assets, 'cover.png'), png(1)),
    writeFile(join(root, 'spec.pdf'), new Uint8Array([0x25, 0x50, 0x44, 0x46])),
    writeFile(join(root, 'notes.txt'), 'plain'),
  ])
  await w.start()
  await w.showFolder(root)
  await until(() => w.tree().length >= 2)
  // Default mode shows only Markdown files and directories containing Markdown.
  expect(w.tree().map(i => i.label)).toEqual(['sub', '山湖.md'])
  // Wait for background ahead() prefetch to populate sub, then verify rescan prunes unexpanded stale cache.
  await until(() => w.folders().has(sub))
  expect(w.folders().has(sub)).toBe(true)
  // Toggle showAllFiles on: asset folder, PDF, and txt join the tree, and stale unexpanded caches are pruned.
  w.toggleAllFiles()
  await until(() => w.tree().some(i => i.label === 'spec.pdf'))
  expect(w.tree().map(i => i.label)).toEqual(['assets', 'sub', 'notes.txt', 'spec.pdf', '山湖.md'])
  await w.browse(assets)
  w.expand([assets])
  expect(w.tree().find(i => i.label === 'assets')?.children?.map(c => c.label)).toEqual(['cover.png'])
  // Rapid toggle back and forth settles deterministically on the final mode (off) and removes collapsed asset folder.
  w.toggleAllFiles(); w.toggleAllFiles(); w.toggleAllFiles()
  await until(() => !prefs().showAllFiles && !w.tree().some(i => i.label === 'spec.pdf'))
  expect(w.tree().map(i => i.label)).toEqual(['sub', '山湖.md'])
  expect(w.expanded().includes(assets)).toBe(false)
})

test('#64 importPreferences validates JSON before confirming, applies portable settings, preserves machine-local log, and rescans when needed', async () => {
  const { answers } = fake()
  await writeFile(file, '# Doc')
  await writeFile(join(root, 'readme.txt'), 'hello')
  await w.start()
  await w.showFolder(root)
  await until(() => w.tree().length === 1)
  configure({ log: true, appearance: 'light', exportDpi: 216, showAllFiles: false }, false)
  // Valid preferences JSON file with machine-local log=false attempted.
  const goodFile = join(root, 'prefs.json')
  await writeFile(goodFile, JSON.stringify({
    app: 'TypeDown', schema: 1,
    preferences: { appearance: 'kami', fontSize: 20, exportDpi: 300, exportPageSize: 'letter',
      showAllFiles: true, log: false },
  }))
  answers.push([goodFile])
  const importing = w.importPreferences()
  await until(() => w.confirmDialog())
  expect(w.confirmDialog()!.title).toMatch(/导入偏好设置|Import preferences/)
  await w.answer('primary')
  await importing
  expect([prefs().appearance, prefs().fontSize, prefs().exportDpi, prefs().exportPageSize, prefs().showAllFiles, prefs().log])
    .toEqual(['kami', 20, 300, 'letter', true, true])
  await until(() => w.tree().some(i => i.label === 'readme.txt'))
  // Malformed file rejects before showing a confirm dialog.
  const badFile = join(root, 'broken.json')
  await writeFile(badFile, '{"app":"Wrong","schema":1,"preferences":{}}')
  answers.push([badFile])
  await expect(w.importPreferences()).rejects.toThrow()
  expect(w.confirmDialog()).toBeUndefined()
})

test('#102/#104 LinkCard, TitleInput rename, and codeBlock are mutually exclusive', async () => {
  await writeFile(file, 'Hello world\n\n```js\nconst x = 1\n```')
  await w.start()
  await w.open(file)
  const editor = w.active().editor()!
  editor.run(setTextSelection(1, 6))
  w.showPanel('link')
  expect([w.panel(), w.renaming()]).toEqual(['link', false])
  // Starting inline rename closes LinkCard and any open menu.
  w.startRename()
  expect([w.panel(), w.renaming()]).toEqual([null, true])
  // Opening LinkCard cancels inline rename.
  w.showPanel('link')
  expect([w.panel(), w.renaming()]).toEqual(['link', false])
  w.showPanel(null)
  // Inside codeBlock, showPanel('link') is silently refused.
  const at = editor.textBetween(0, 30).indexOf('const') + 2
  editor.run(setTextSelection(at, at + 4))
  expect(editor.isActive('codeBlock')).toBe(true)
  w.showPanel('link')
  expect(w.panel()).toBe(null)
})

test('#116 busyTask and toast live in independent slots, clamp progress to 0..1, and never clobber each other', () => {
  configure({ language: 'zh' }, false)
  let cancelled = 0
  const cancel = () => { cancelled++ }
  // Setting busy task leaves transient toast untouched and clamps progress safely.
  w.busy('正在渲染 PDF（1 / 4 页）…', cancel, 0.25)
  expect(w.toast()).toBeUndefined()
  expect(w.busyTask()).toMatchObject({ text: '正在渲染 PDF（1 / 4 页）…', progress: 0.25, action: { label: '取消' } })
  // Transient notification during busy task never clobbers busyTask.
  w.notify('已复制为 Markdown')
  expect(w.toast()).toEqual({ text: '已复制为 Markdown', warning: false })
  expect(w.busyTask()).toMatchObject({ text: '正在渲染 PDF（1 / 4 页）…', progress: 0.25 })
  // Progress values outside [0, 1] clamp; non-finite or omitted progress omits the bar.
  w.busy('正在组装 PDF…', cancel, 1.5)
  expect(w.busyTask()?.progress).toBe(1)
  w.busy('准备中…', cancel, -0.3)
  expect(w.busyTask()?.progress).toBe(0)
  w.busy('等待中…', cancel, Number.NaN)
  expect(w.busyTask()?.progress).toBeUndefined()
  w.busy('外部导出中…')
  expect([w.busyTask()?.progress, w.busyTask()?.action, w.toast()?.text]).toEqual([undefined, undefined, '已复制为 Markdown'])
  // Sticky unopened-file errors also live in toast without clobbering busyTask.
  w.busy('正在导出 PDF…', cancel, 0.6)
  w.fail(Object.assign(Error('no'), { code: 'ENOENT', unopened: join(root, 'gone.md') }))
  expect(w.toast()?.stay).toBe(true)
  expect(w.busyTask()).toMatchObject({ text: '正在导出 PDF…', progress: 0.6 })
  // Cancel action invokes callback; clearBusy clears only busyTask while preserving toast.
  w.busyTask()!.action!.run()
  expect(cancelled).toBe(1)
  w.clearBusy()
  expect(w.busyTask()).toBeUndefined()
  expect(w.toast()?.stay).toBe(true)
  w.toast.set(undefined)
})

test('#116 dual-slot bottom-right toast stacks notice above busy export card and yields Status without clobbering', async () => {
  const outFile = join(root, 'out.txt')
  let releaseRun: (() => void) | undefined
  let runStarted: (() => void) | undefined
  const started = new Promise<void>(resolve => { runStarted = resolve })
  const exporters = [{ id: 'pandoc-txt', name: 'Plain (TXT)', tool: 'pandoc', extension: 'txt',
    args: '{input} -o {output}' }]
  const app = await launch({
    reducedMotion: true,
    storage: { preferences: JSON.stringify({ language: 'zh', exporters, lastExporter: 'pandoc-txt' }) },
    modules: {
      'nsh/desktop': { 'FileDialog.saveFile': () => outFile },
      process: {
        run: async (_cmd: string, args: string[]) => {
          if (args.includes('--version')) return { code: 0, stdout: 'pandoc 3.1', stderr: '' }
          const outAt = args.indexOf('-o')
          const stage = outAt >= 0 ? args[outAt + 1] : ''
          runStarted?.()
          await new Promise<void>(resolve => { releaseRun = resolve })
          if (stage) await writeFile(stage, 'exported text')
          return { code: 0, stdout: '', stderr: '' }
        },
      },
    } as never,
  })
  try {
    await app.type('id:rich', '# 标题\n\n测试正文')
    await app.waitFor('id:status')
    expect(app.viewStyle('id:status')?.opacity).toBe(1)
    // Start external export through ≡ → File → Export Other… and pause inside the converter process.
    await menu(app, 'file', 'exportOther')
    await app.waitFor('id:export-other-confirm')
    await app.waitUntil(() => app.enabled('id:export-other-confirm'))
    await app.press('id:export-other-confirm')
    await started
    await app.waitFor('id:toast-busy-card')
    expect([app.shows('id:toast-busy'), app.shows('id:toast-progress'),
      app.texts().some(text => text.includes('正在用 Pandoc 导出'))]).toEqual([true, false, true])
    expect(app.viewStyle('id:status')?.opacity).toBe(0)
    // Triggering "Copy as Markdown" during export stacks notice cleanly ABOVE busy card without clobbering it.
    await menu(app, 'edit', 'copyMarkdown')
    await app.waitFor('id:toast')
    expect([app.shows('id:toast-busy-card'), app.texts().includes('已复制为 Markdown'),
      app.texts().some(text => text.includes('正在用 Pandoc 导出'))]).toEqual([true, true, true])
    const notice = box(app, 'toast'), busyBox = box(app, 'toast-busy-card'), shell = box(app, 'shell')
    expect(notice.y + notice.height).toBeLessThanOrEqual(busyBox.y - 6)
    expect(Math.abs((notice.x + notice.width) - (busyBox.x + busyBox.width))).toBeLessThan(1.5)
    expect(Math.abs((shell.x + shell.width) - (busyBox.x + busyBox.width) - 12)).toBeLessThan(2)
    expect(Math.abs((shell.y + shell.height) - (busyBox.y + busyBox.height) - 12)).toBeLessThan(2)
    // Release converter: busy card clears, final export toast shows, then Status smoothly restores.
    releaseRun?.()
    await app.waitFor('id:toast-busy-card', { state: 'gone', timeout: 8000 })
    await app.waitUntil(() => app.texts().some(text => text.includes('已导出 out.txt')))
    expect(app.viewStyle('id:status')?.opacity).toBe(0)
    await app.waitFor('id:toast', { state: 'gone', timeout: 5000 })
    await app.waitUntil(() => app.viewStyle('id:status')?.opacity === 1)
  } finally {
    releaseRun?.()
  }
}, 25000)

test('#116 busy toast card renders fine 2.5px bottom-edge progress track and working Cancel button', async () => {
  const probe = join(root, 'toast-progress-probe.tsx')
  await writeFile(probe, `
import { View, mount, signal } from 'nsh'
import { Shell } from '../src/shell'
import { w } from '../src/workspace'
const cancelled = signal(0)
const stop = () => { cancelled.update(n => n + 1); w.clearBusy(); w.notify('已取消导出') }
w.active().editor()?.insertContent('# 标题\\n\\n正文内容')
w.active().refresh()
w.ready.set(true)
w.busy('正在渲染 PDF（2 / 4 页）…', stop, 0.5)
mount(() => <View class="flex-1">
  <Shell />
  <View testID="probe-full" role="button" accessibilityLabel="full" onPress={() => w.busy('正在组装 PDF（4 / 4 页）…', stop, 1)} class="absolute left-0 top-0 size-2" />
  <View testID="probe-count" accessibilityLabel={String(cancelled())} class="absolute left-4 top-0 size-2" />
</View>)
`)
  const app = await open('../' + basename(root) + '/toast-progress-probe.tsx', {
    platform: 'macos', width: 1090, height: 750, locale: 'zh-CN', localeSettings: { languages: ['zh-CN'] }, reducedMotion: true,
  })
  await app.waitFor('id:toast-busy-card')
  await app.waitFor('id:toast-progress')
  const card = box(app, 'toast-busy-card'), track = box(app, 'toast-progress'), fill = box(app, 'toast-progress-fill')
  expect(track.height >= 2 && track.height <= 3).toBe(true)
  expect(fill.height >= 2 && fill.height <= 3).toBe(true)
  // Composited fill spans the full track width and translates via AnimatedValue (zero integer-% layout snapping).
  expect(Math.abs(fill.width - track.width)).toBeLessThan(1.5)
  expect([app.accessibility('id:toast-progress')?.role, app.accessibility('id:toast-progress')?.value]).toEqual(['progressbar', '50%'])
  expect(Math.abs((track.y + track.height) - (card.y + card.height - 1))).toBeLessThan(2)
  expect(app.viewStyle('id:status')?.opacity).toBe(0)
  // Advancing progress to 100% updates accessible progress cleanly without altering track geometry.
  await app.press('id:probe-full')
  await app.waitUntil(() => app.texts().includes('正在组装 PDF（4 / 4 页）…'))
  expect(app.accessibility('id:toast-progress')?.value).toBe('100%')
  expect(Math.abs(box(app, 'toast-progress-fill').width - box(app, 'toast-progress').width)).toBeLessThan(1.5)
  // Pressing Cancel invokes cancel handler, clears busy card, and surfaces cancellation notice.
  await app.press('id:toast-busy-action')
  await app.waitFor('id:toast-busy-card', { state: 'gone' })
  await app.waitFor('id:toast')
  expect([app.accessibility('id:probe-count')?.label, app.texts().includes('已取消导出')]).toEqual(['1', true])
}, 20000)

test('#149 confirmUpdateRestart prompts for dirty tabs, saves all on primary, cancels cleanly, and discards recovery on discard', async () => {
  const a = join(root, 'upd-a.md'), b = join(root, 'upd-b.md')
  await writeFile(a, 'alpha'); await writeFile(b, 'beta')
  const ws = createWorkspace(); await ws.start()
  // Clean workspace proceeds immediately without prompting.
  expect(await ws.confirmUpdateRestart()).toBe('ok')
  expect(ws.confirmDialog()).toBeUndefined()

  await ws.open(a); ws.active().editor()?.insertContent('!'); ws.changed(ws.active())
  await ws.open(b); ws.active().editor()?.insertContent('?'); ws.changed(ws.active())
  expect(ws.tabs().filter(tab => tab.dirty()).length).toBe(2)

  // Cancel leaves files dirty and aborts update restart.
  const cancelled = ws.confirmUpdateRestart()
  await until(() => !!ws.confirmDialog())
  expect(ws.confirmDialog()?.discard).toBeTruthy()
  await ws.answer('cancel')
  expect(await cancelled).toBe('cancel')
  expect(ws.tabs().every(tab => tab.dirty())).toBe(true)

  // Save All saves every dirty file to disk and returns 'ok'.
  const saved = ws.confirmUpdateRestart()
  await until(() => !!ws.confirmDialog())
  await ws.answer('primary')
  expect(await saved).toBe('ok')
  expect(ws.tabs().every(tab => !tab.dirty())).toBe(true)
  expect(await readFile(a, 'utf8')).toContain('!')
  expect(await readFile(b, 'utf8')).toContain('?')

  // Discard returns 'discard', clears confirmed dirty drafts on quit(leave, true), and preserves edits made AFTER Discard.
  const tabA = ws.tabs().find(tab => tab.path() === a)!, tabB = ws.tabs().find(tab => tab.path() === b)!
  await ws.activate(tabA)
  tabA.editor()?.insertContent(' discarded')
  ws.changed(tabA)
  await tabA.checkpoint()
  expect((await listRecoveries()).some(r => r.id === tabA.id)).toBe(true)
  const discarded = ws.confirmUpdateRestart()
  await until(() => !!ws.confirmDialog())
  await ws.answer('discard')
  expect(await discarded).toBe('discard')
  // Edit Tab B after Discard was confirmed for Tab A — quit(leave, true) must NOT discard Tab B's unconfirmed edits.
  await ws.activate(tabB)
  tabB.editor()?.insertContent(' post-discard')
  ws.changed(tabB)
  let left = 0
  await ws.quit(() => { left++ }, true)
  expect(left).toBe(1)
  const recoveries = await listRecoveries()
  expect(recoveries.some(r => r.id === tabA.id)).toBe(false)
  expect(recoveries.some(r => r.id === tabB.id)).toBe(true)
  await tabB.checkpoint(true)
})

test('#134 Source.previous RichEditorSession counts toward AWAKE budget and hibernates cleanly when over budget', async () => {
  const paths = ['s1.md', 's2.md', 's3.md'].map(name => join(root, name)), { bytes } = AWAKE
  const body = '# Heading\n\nParagraph text for budget check.'
  for (const path of paths) await writeFile(path, body)
  try {
    // Allow room for only ~1.5 awake RichEditorSessions out of sight.
    AWAKE.bytes = 1.5 * footprint(body)
    await w.open(paths[0])
    const tab1 = w.active()
    // Switch clean tab1 to Source Mode: `previous` retains its RichEditorSession and MUST be counted by `takes()`.
    w.toggleSource()
    const v1 = tab1.view()
    expect(v1.kind).toBe('source')
    if (v1.kind !== 'source') throw Error('Expected source')
    expect(v1.previous).toBeDefined()
    expect(tab1.takes()).toBe(footprint(body))
    // Open two more tabs so tab1 is pushed past the AWAKE budget.
    await w.open(paths[1])
    await w.open(paths[2])
    await until(() => tab1.takes() === 0)
    // tab1 stayed in Source Mode (no forced view switch), released `previous`, and reports 0 bytes.
    expect([tab1.mode()?.kind, v1.previous, tab1.takes(), tab1.snapshot()]).toEqual(['source', undefined, 0, body])
    // Switching back to tab1 and toggling to Rich Mode rebuilds the editor seamlessly from source.
    await w.activate(tab1)
    w.toggleSource()
    expect([tab1.view().kind, tab1.snapshot()]).toEqual(['rich', body])
    // A dirty Source tab drops `previous` on edit anyway, and a clean tab with active ref cannot hibernate.
    w.toggleSource()
    const v1Again = tab1.view()
    if (v1Again.kind !== 'source') throw Error('Expected source')
    v1Again.ref = {} as typeof v1Again.ref
    expect(tab1.hibernate()).toBe(false)
    v1Again.ref = undefined
    expect(tab1.hibernate()).toBe(true)
    expect([v1Again.previous, tab1.takes()]).toEqual([undefined, 0])
  } finally { AWAKE.bytes = bytes }
})

test('#137 tab.dispose() releases heavy document payloads and navigation history resolves by tabId/path without pinning closed tabs', async () => {
  const other = join(root, 'b.md')
  await writeFile(file, '# One\n\n[B](b.md)\n\nBody text')
  await writeFile(other, '# Two\n\nTarget text')
  await w.start()
  await w.open(file)
  const tabA = w.active()
  tabA.refresh()
  expect([tabA.mode()?.kind, !!tabA.index(), tabA.saved]).toEqual(['rich', true, '# One\n\n[B](b.md)\n\nBody text'])
  // Jump to b.md so a.md is recorded in `behind`, then close a.md.
  tabA.editor()!.run(setTextSelection(6))
  await w.openLink('b.md')
  expect(w.active().path()).toBe(other)
  await w.close(tabA)
  // dispose() cleared heavy mode, DocumentIndex, and saved string payload immediately.
  expect([tabA.closed, tabA.mode(), tabA.index(), tabA.saved, tabA.takes()]).toEqual([true, undefined, undefined, null, 0])
  // Navigating back reopens the file cleanly in a fresh Tab instance (never reviving the disposed one).
  await w.back()
  expect([w.active() !== tabA, w.active().path(), w.active().editor()!.selection.head]).toEqual([true, file, 6])
})

test('#137 switching root folders, rescanning, moving and trashing prune cached tree rows and empty-folder pins', async () => {
  const dirA = join(root, 'root-a'), dirB = join(root, 'root-b')
  await mkdir(join(dirA, 'sub'), { recursive: true })
  await mkdir(dirB, { recursive: true })
  await writeFile(join(dirA, 'a.md'), '# A')
  await writeFile(join(dirA, 'sub', 's.md'), '# S')
  await writeFile(join(dirB, 'b.md'), '# B')
  await w.browse(dirA, true)
  const rowsA1 = w.tree()
  expect(rowsA1.map(r => r.label)).toEqual(['sub', 'a.md'])
  // Switching root clears `made` and `madeFolders`, so returning to dirA builds fresh row objects instead of stale ones.
  await w.browse(dirB, true)
  expect(w.tree().map(r => r.label)).toEqual(['b.md'])
  await w.browse(dirA, true)
  const rowsA2 = w.tree()
  expect([rowsA2.map(r => r.label), rowsA2 === rowsA1]).toEqual([['sub', 'a.md'], false])
  // Trashing a subfolder prunes its cached rows cleanly.
  const { calls } = fake()
  await w.browse(dirA, true)
  await w.browse(join(dirA, 'sub'))
  const deleting = w.trash({ path: join(dirA, 'sub'), directory: true })
  await w.answer('primary')
  await deleting
  expect(calls).toEqual(['trash ' + join(dirA, 'sub')])
  expect([w.folders().has(join(dirA, 'sub')), w.tree().map(r => r.label)]).toEqual([false, ['a.md']])
})

test('#145 tab.select() and tab.follow() stay accurate while index is stale in Rich and Source modes', async () => {
  const md = '---\ntitle: Pail\n---\n\nIntro\n\n# Pail\n\nSection one\n\n## Next\n\nBody\n'
  await writeFile(file, md)
  await w.open(file)
  const tab = w.active(), editor = tab.editor()!
  const initial = tab.refresh()
  expect([initial.headings.map(h => h.title), tab.outlineRow()]).toEqual([['Pail', 'Next'], -1])

  // Rich mode: typing in intro paragraph past stale # Pail offset never highlights heading 0.
  const introEnd = initial.runs[0].pos + initial.runs[0].text.length
  editor.run(setTextSelection(introEnd))
  tab.select(introEnd)
  expect(tab.outlineRow()).toBe(-1)
  const seen: number[] = []
  for (const ch of ' typing past old heading pos') {
    editor.insertContent(ch)
    w.changed(tab)
    tab.select(editor.selection.head!)
    seen.push(tab.outlineRow())
  }
  expect(editor.selection.head!).toBeGreaterThan(initial.headings[0].pos)
  expect(seen.every(row => row === -1)).toBe(true)
  // After debounced refresh settles, outlineRow remains -1.
  tab.refresh()
  expect(tab.outlineRow()).toBe(-1)

  // Rich mode: typing at the end of section 0 near ## Next boundary never flickers to section 1.
  const afterIntro = tab.refresh()
  const secOneRun = afterIntro.runs.find(r => r.text === 'Section one')!
  const secOneEnd = secOneRun.pos + secOneRun.text.length
  editor.run(setTextSelection(secOneEnd))
  tab.select(secOneEnd)
  expect(tab.outlineRow()).toBe(0)
  for (const ch of ' more text crossing boundary') {
    editor.insertContent(ch)
    w.changed(tab)
    tab.select(editor.selection.head!)
    expect(tab.outlineRow()).toBe(0)
  }
  expect(editor.selection.head!).toBeGreaterThan(afterIntro.headings[1].pos)
  tab.refresh()
  expect(tab.outlineRow()).toBe(0)

  // Rich mode: deleting before # Pail keeps -1 in intro and immediately resolves 0 when entering # Pail before refresh.
  const beforeDel = tab.refresh()
  const delFrom = beforeDel.runs[0].pos + 5, delTo = beforeDel.runs[0].pos + beforeDel.runs[0].text.length
  editor.dispatch({ steps: [{ stepType: 'replace', from: delFrom, to: delTo }] })
  w.changed(tab)
  tab.select(delFrom)
  expect(tab.outlineRow()).toBe(-1)
  const shiftedPail = beforeDel.headings[0].pos - (delTo - delFrom)
  tab.select(shiftedPail)
  expect(tab.outlineRow()).toBe(0)
  // follow() while stale also resolves against live positions.
  tab.jumped = 0
  tab.follow(delFrom)
  expect(tab.outlineRow()).toBe(-1)
  tab.follow(shiftedPail)
  expect(tab.outlineRow()).toBe(0)
  tab.refresh()

  // Source mode: typing before # Pail (chars and newlines) never flickers heading 0.
  w.toggleSource()
  const src = tab.view()
  if (src.kind !== 'source') throw Error('Expected source view')
  const srcIdx = tab.refresh()
  const introLine = 4
  let col = 'Intro'.length
  tab.select(sourceOffset(src.text, introLine, col, srcIdx))
  expect(tab.outlineRow()).toBe(-1)
  for (const ch of ' typing past heading offset in source') {
    const pos = sourceOffset(src.text, introLine, col, tab.index())
    src.text = src.text.slice(0, pos) + ch + src.text.slice(pos)
    col++
    w.changed(tab, src)
    const nextPos = sourceOffset(src.text, introLine, col, tab.index())
    tab.select(nextPos)
    expect(tab.outlineRow()).toBe(-1)
  }
  // Inserting newlines before # Pail also stays at -1.
  const at = sourceOffset(src.text, introLine, col, tab.index())
  src.text = src.text.slice(0, at) + '\n\nMore intro lines' + src.text.slice(at)
  w.changed(tab, src)
  tab.select(sourceOffset(src.text, introLine + 2, 16, tab.index()))
  expect(tab.outlineRow()).toBe(-1)
  tab.refresh()
  expect(tab.outlineRow()).toBe(-1)

  // Source mode: deleting before ## Next and moving into ## Next before refresh resolves 1 immediately.
  const beforeSrcDel = tab.refresh()
  const cutStart = src.text.indexOf('Section one'), cutEnd = src.text.indexOf('\n\n## Next')
  src.text = src.text.slice(0, cutStart + 3) + src.text.slice(cutEnd)
  w.changed(tab, src)
  expect(src.text.indexOf('## Next')).toBeLessThan(beforeSrcDel.headings[1].pos)
  tab.select(src.text.indexOf('## Next'))
  expect(tab.outlineRow()).toBe(1)
  tab.refresh()
  expect(tab.outlineRow()).toBe(1)
})

test('#177 Source Mode pastes clipboard screenshots & SVG/BMP files without format conversion and warns when paste exceeds 48 MiB', async () => {
  const makeBmp = (w: number, h: number) => {
    const row = Math.ceil((w * 3) / 4) * 4, pix = row * h
    const buf = new Uint8Array(54 + pix), dv = new DataView(buf.buffer)
    buf[0] = 0x42; buf[1] = 0x4d
    dv.setUint32(2, buf.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true)
    dv.setInt32(18, w, true); dv.setInt32(22, h, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true)
    dv.setUint32(34, pix, true)
    buf.fill(0x7e, 54)
    return buf
  }
  const bmp = makeBmp(3, 2)
  const svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/></svg>'
  const svg = new TextEncoder().encode(svgText)
  await writeFile(file, '前文 placeholder 后文')
  await writeFile(join(root, 'badge.svg'), svg)
  await writeFile(join(root, 'shot.bmp'), bmp)

  let clipText = ''
  let clipImage: { url: string; bytes: Uint8Array } | null = { url: 'blob:nsh/shot-bmp', bytes: bmp }
  let clipQuotaExceeded = false
  for (const tab of w.tabs()) tab.dispose()
  const tempDir = join(root, 'stash')
  w = make({
    hasClipboardText: async () => clipText.length > 0,
    readClipboard: async () => clipText,
    readClipboardFiles: async () => [],
    readClipboardImage: async () => {
      if (clipQuotaExceeded) throw Object.assign(Error('Image exceeds 48 MB'), { code: 'ERR_NSH_QUOTA_EXCEEDED' })
      return clipImage ? { url: clipImage.url, size: { width: 3, height: 2 } } : null
    },
    readImageBytes: async url => {
      if (!clipImage || clipImage.url !== url) throw Error('missing blob')
      return clipImage.bytes
    },
  }, (data, name) => stashImage(data, name, tempDir))

  await w.browse(root, true)
  await w.open(file)
  configure({ language: 'zh', imageStore: 'assets', imageUploader: 'none', imageAutoUpload: false }, false)

  // Switch to Source Code Mode, select "placeholder", and trigger menu/clipboard Paste (`w.perform('paste')`).
  w.toggleSource()
  const tab = w.active(), v = tab.view()
  if (v.kind !== 'source') throw Error('Expected source view')
  v.selections = [{ anchor: { line: 0, column: 3 }, head: { line: 0, column: 14 } }]
  w.perform('paste')
  await until(() => tab.snapshot().includes('.bmp)'))
  expect(tab.snapshot()).toBe('前文 ![](assets/image.bmp) 后文')
  // Saved BMP bytes match original clipboard bytes byte-for-byte (zero transcoding).
  expect(await readFile(join(root, 'assets', 'image.bmp'))).toEqual(Buffer.from(bmp))

  // When clipboard holds text, Source Mode pastes the text instead of the image.
  clipText = '纯文本'
  w.perform('paste')
  await until(() => tab.snapshot().includes('纯文本'))
  expect(tab.snapshot()).toBe('前文 ![](assets/image.bmp)纯文本 后文')
  clipText = ''

  // `<Editor onPaste>` (`w.pasteSource`) with local `.svg` URI inserts `.svg` as an image link (not opening as XML tab) and preserves SVG bytes.
  await w.pasteSource({ text: '', files: [], tooLarge: [], uris: [pathToFileURL(join(root, 'badge.svg')).href] })
  expect(w.tabs().length).toBe(1)
  expect(tab.snapshot()).toBe('前文 ![](assets/image.bmp)纯文本![](assets/badge.svg) 后文')
  expect(await readFile(join(root, 'assets', 'badge.svg'), 'utf8')).toBe(svgText)

  // Rich Mode drop of `.svg` and `.bmp` files also inserts both as images without format conversion.
  w.toggleSource()
  await w.drop([pathToFileURL(join(root, 'shot.bmp')).href])
  expect(tab.snapshot()).toContain('![](assets/shot.bmp)')
  expect(await readFile(join(root, 'assets', 'shot.bmp'))).toEqual(Buffer.from(bmp))

  // Exceeding 48 MiB (`paste.tooLarge` or `Clipboard.readImage` ERR_NSH_QUOTA_EXCEEDED) notifies localized warning toast instead of failing silently.
  w.toggleSource()
  configure({ language: 'zh' }, false)
  await w.pasteSource({
    text: '',
    files: [],
    tooLarge: [{ name: '4k.bmp', type: 'image/bmp', size: 50 << 20 }],
    uris: [],
  })
  expect(w.toast()).toEqual({ text: '图片超过 48 MiB，无法粘贴', warning: true })

  configure({ language: 'en' }, false)
  w.toast.set(undefined)
  clipQuotaExceeded = true
  w.perform('paste')
  await until(() => !!w.toast())
  expect(w.toast()).toEqual({ text: 'Picture exceeds 48 MiB and cannot be pasted', warning: true })

  // > 8 MiB (~10 MiB) in-memory clipboard BMP pastes cleanly into assets under NSH 0.12.0's 48 MiB write limit.
  clipQuotaExceeded = false
  const bmp10M = (() => {
    const row = 12, pix = row * 2, extra = 10 << 20
    const buf = new Uint8Array(54 + pix + extra), dv = new DataView(buf.buffer)
    buf[0] = 0x42; buf[1] = 0x4d
    dv.setUint32(2, buf.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true)
    dv.setInt32(18, 3, true); dv.setInt32(22, 2, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true)
    dv.setUint32(34, pix, true)
    return buf
  })()
  clipImage = { url: 'blob:nsh/shot-10m', bytes: bmp10M }
  configure({ language: 'zh' }, false)
  w.toast.set(undefined)
  const beforeBigClip = tab.snapshot()
  w.perform('paste')
  await until(() => tab.snapshot() !== beforeBigClip)
  expect(w.toast()).toBeUndefined()
  expect(tab.snapshot()).toContain('![](assets/image-2.bmp)')
  expect((await readFile(join(root, 'assets', 'image-2.bmp'))).length).toBe(bmp10M.length)

  // > 8 MiB local .bmp file on disk dropped or picked via FileDialog (`system.pickFiles`) into a folder note (`assets` mode) copies cleanly into assets, and >48 MiB picked file warns cleanly.
  const pickedQueue: string[][] = []
  for (const t2 of w.tabs()) t2.dispose()
  w = make({
    pickFiles: async () => pickedQueue.shift() ?? [],
  }, (data, name) => stashImage(data, name, tempDir))
  await w.browse(root, true)
  const note2 = join(root, 'large-local.md'), diskBmp = join(root, 'uhd-screen.bmp')
  await writeFile(note2, '')
  await writeFile(diskBmp, bmp10M)
  await w.open(note2)
  configure({ language: 'zh', imageStore: 'assets', imageUploader: 'none', imageAutoUpload: false }, false)
  try {
    await w.drop([pathToFileURL(diskBmp).href])
    expect(w.active().snapshot()).toBe('![](assets/uhd-screen.bmp)')
    pickedQueue.push([diskBmp])
    await w.image()
    expect(w.active().snapshot()).toBe('![](assets/uhd-screen.bmp)![](assets/uhd-screen.bmp)')
    expect((await readFile(join(root, 'assets', 'uhd-screen.bmp'))).length).toBe(bmp10M.length)
    PICTURE_BOUNDS.read = 32 << 10
    w.toast.set(undefined)
    pickedQueue.push([diskBmp])
    await w.image()
    expect(w.toast()).toEqual({ text: '图片超过 48 MiB，无法导入', warning: true })
  } finally {
    PICTURE_BOUNDS.write = PICTURE_WRITE_LIMIT
    PICTURE_BOUNDS.read = PICTURE_LIMIT
  }
})

test('#171/#172 O(1) entryOf & hasInTree, bounded ahead() prefetch, collapseAll, and Hugo/collision displayTitle disambiguation', async () => {
  // 1. Generic basenames (index.md, _index.md, README.md, .markdown, .mdx, case-insensitive) and collisions disambiguate cleanly.
  expect([
    isGenericBasename('index.md'), isGenericBasename('_INDEX.MD'), isGenericBasename('readme.markdown'),
    isGenericBasename('Index.mdx'), isGenericBasename('guide.md'),
  ]).toEqual([true, true, true, true, false])
  expect(splitDisplayPath(join(root, 'posts', 'hello-hugo', 'index.md'))).toEqual({
    parent: 'hello-hugo', name: 'index.md', label: 'hello-hugo / index.md',
  })
  expect(splitDisplayPath(join(root, 'guide.md'), false)).toEqual({
    parent: '', name: 'guide.md', label: 'guide.md',
  })
  expect(splitDisplayPath(join(root, 'notes', 'guide.md'), true)).toEqual({
    parent: 'notes', name: 'guide.md', label: 'notes / guide.md',
  })

  // 2. Create 30 sibling folders + colliding & Hugo files to verify bounded ahead() (<= 24 prefetched) and O(1) entryOf/hasInTree.
  for (let i = 0; i < 30; i++) {
    const sub = join(root, `dir-${String(i).padStart(2, '0')}`)
    await mkdir(sub, { recursive: true })
    await writeFile(join(sub, 'index.md'), `# Post ${i}\n`)
  }
  await mkdir(join(root, 'alpha'), { recursive: true })
  await mkdir(join(root, 'beta'), { recursive: true })
  const alphaNote = join(root, 'alpha', 'same.md'), betaNote = join(root, 'beta', 'same.md')
  const hugoPost = join(root, 'dir-00', 'index.md'), uniqueNote = join(root, 'unique.md')
  await writeFile(alphaNote, '# Alpha')
  await writeFile(betaNote, '# Beta')
  await writeFile(uniqueNote, '# Unique')

  await w.start()
  await w.showFolder(root)
  // Wait for ahead() prefetch to settle: root + at most 24 child folders prefetched (not all 32).
  await until(() => w.folders().size >= 25)
  await pause(80)
  expect(w.folders().size).toBe(25)

  // O(1) entryOf & hasInTree resolve root children, prefetched nested entries, and absent paths accurately.
  expect(w.entryOf(uniqueNote)?.name).toBe('unique.md')
  expect(w.entryOf(join(root, 'dir-00'))?.directory).toBe(true)
  expect(w.entryOf(hugoPost)?.name).toBe('index.md')
  expect([w.hasInTree(uniqueNote), w.hasInTree(hugoPost), w.hasInTree(join(root, 'missing.md'))]).toEqual([true, true, false])

  // Expand two folders, then collapseAll resets expanded() to [].
  w.expand([join(root, 'alpha'), join(root, 'beta')])
  expect(w.expanded().length).toBe(2)
  w.collapseAll()
  expect(w.expanded()).toEqual([])

  // Hugo index.md disambiguates even when opened alone; unique.md stays bare; colliding same.md tabs disambiguate when both stay open.
  await w.open(hugoPost)
  expect(w.displayTitle()).toEqual({ parent: 'dir-00', name: 'index.md', label: 'dir-00 / index.md' })
  await w.open(uniqueNote)
  expect(w.displayTitle()).toEqual({ parent: '', name: 'unique.md', label: 'unique.md' })
  await w.open(alphaNote)
  w.active().editor()!.insertContent('dirty ')
  w.changed(w.active())
  expect(w.displayTitle()).toEqual({ parent: '', name: 'same.md', label: 'same.md' })
  await w.open(betaNote)
  expect(w.displayTitle()).toEqual({ parent: 'beta', name: 'same.md', label: 'beta / same.md' })
  expect(w.displayPath(alphaNote)).toEqual({ parent: 'alpha', name: 'same.md', label: 'alpha / same.md' })
})

test('#183 workspace drop and FileDialog pick accept .jfif/.dib/.svgz/.apng/.ico/.avif/.heic/.heif byte-for-byte and copy >8 MiB local files', async () => {
  const pickedQueue: string[][] = []
  w = make({ pickFiles: async () => pickedQueue.shift() ?? [] })
  const note = join(root, 'gallery.md')
  const jfif = makeJpeg(80, 60)
  const dib = (() => {
    const buf = new Uint8Array(54 + 12), dv = new DataView(buf.buffer)
    buf[0] = 0x42; buf[1] = 0x4d
    dv.setUint32(2, buf.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true)
    dv.setInt32(18, 2, true); dv.setInt32(22, 2, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true)
    return buf
  })()
  const svgz = new Uint8Array(gzipSync(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>')))
  const apng = solidApng(16, 16, 2)
  const ico = solidIco([{ kind: 'dib', w: 32, h: 32 }, { kind: 'png', png: new Uint8Array(solidPng(64, 64)), dirW: 64, dirH: 64 }])
  const avif = makeIsoImage('avif', ['avif', 'mif1'], { width: 640, height: 480 })
  const heic = makeIsoImage('heic', ['mif1', 'heic'], { width: 1200, height: 800, irot: 1 })
  const heif = makeIsoImage('mif1', ['mif1', 'miaf'], { width: 400, height: 300 })

  const files: [string, Uint8Array, string][] = [
    ['web.jfif', jfif, 'assets/web.jpg'],
    ['win.dib', dib, 'assets/win.bmp'],
    ['vec.svgz', svgz, 'assets/vec.svgz'],
    ['anim.apng', apng, 'assets/anim.apng'],
    ['fav.ico', ico, 'assets/fav.ico'],
    ['hero.avif', avif, 'assets/hero.avif'],
    ['apple.heic', heic, 'assets/apple.heic'],
    ['still.heif', heif, 'assets/still.heif'],
  ]
  await writeFile(note, '')
  for (const [name, bytes] of files) await writeFile(join(root, name), bytes)
  await w.browse(root, true)
  await w.open(note)
  configure({ language: 'zh-Hans', imageStore: 'assets', imageUploader: 'none', imageAutoUpload: false }, false)

  await w.drop(files.slice(0, 4).map(([name]) => pathToFileURL(join(root, name)).href))
  pickedQueue.push(files.slice(4).map(([name]) => join(root, name)))
  await w.image()

  const snap = w.active().snapshot()
  for (const [, bytes, expectedRel] of files) {
    expect(snap).toContain(`![](${expectedRel})`)
    expect(await readFile(join(root, expectedRel))).toEqual(Buffer.from(bytes))
  }

  // > 8 MiB local .avif copies cleanly into assets under the 48 MiB write limit.
  const bigAvifBytes = makeIsoImage('avif', ['avif', 'mif1'], { width: 3840, height: 2160, extraBytes: 10 << 20 })
  const bigAvif = join(root, 'big-photo.avif')
  await writeFile(bigAvif, bigAvifBytes)
  await w.drop([pathToFileURL(bigAvif).href])
  expect(w.active().snapshot()).toContain('![](assets/big-photo.avif)')
  expect((await readFile(join(root, 'assets', 'big-photo.avif'))).length).toBe(bigAvifBytes.length)
})

test('#49 Storage.setItem flush rejections (#7703) never cause unhandled rejections, block putAway/quit, or corrupt dirty state', async () => {
  await writeFile(file, '# Safe\n')
  await w.start()
  await w.open(file)
  const tab = w.active()
  tab.editor()!.insertContent('edit ')
  w.changed(tab)
  expect(tab.dirty()).toBe(true)

  const realSet = Storage.setItem
  let failWrites = true
  ;(Storage as { setItem: typeof Storage.setItem }).setItem = async (k, v) => {
    if (failWrites) throw Object.assign(Error('No space left on device'), { code: 'ENOSPC' })
    return realSet.call(Storage, k, v)
  }
  try {
    // Failed session flush resolves cleanly, preserves dirty state, and allows putAway() to hide the window.
    await w.remember(true)
    expect(tab.dirty()).toBe(true)
    let hidden = false
    await w.putAway(() => { hidden = true })
    expect([hidden, tab.dirty()]).toEqual([true, true])

    // Saving a document still clears dirty state cleanly even when Storage.setItem fails.
    expect(await w.save(tab)).toBe(true)
    expect(tab.dirty()).toBe(false)

    // Clean quit still completes even when Storage.setItem fails.
    let left = false
    await w.quit(() => { left = true })
    expect(left).toBe(true)

    // Subsequent session writes succeed once Storage recovers.
    failWrites = false
    await w.remember(true)
    expect((await session()).active).toBe(file)
  } finally {
    ;(Storage as { setItem: typeof Storage.setItem }).setItem = realSet
  }
})
