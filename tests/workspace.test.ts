import { randomUUID } from 'crypto'
import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { afterEach, beforeEach, expect, test } from 'nsh/test'
import { Storage } from 'nsh'
import { insertContentAt, setTextSelection, undo } from 'nsh/base'
import { configure, prefs } from '../src/commands'
import { basename, listRecoveries, listVersions, parentPath, readDocument, removeRecovery, searchFolder,
  writeRecovery } from '../src/disk'
import { createTab, createWorkspace, type Workspace } from '../src/workspace'

let root: string, file: string
let w: Workspace
beforeEach(async () => {
  root = resolve(`.typedown-workspace-${randomUUID()}`)
  await mkdir(root, { mode: 0o700 })
  file = join(root, '山湖.md')
  w = createWorkspace()
})
afterEach(async () => {
  if (parentPath(root) !== resolve('.') || !basename(root).startsWith('.typedown-workspace-')) throw Error('Invalid test path')
  for (const tab of w.tabs()) {
    tab.dispose()
    await removeRecovery(tab.id)
  }
  await Storage.removeItem('workspace')
  await clean(root)
})
async function clean(folder: string): Promise<void> {
  for (const name of await readdir(folder))
    await ((await lstat(join(folder, name))).isDirectory() ? clean(join(folder, name)) : unlink(join(folder, name)))
  await rmdir(folder)
}
const png = (fill: number) => Uint8Array.from({ length: 32 }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? fill)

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
  const afterRestart = createWorkspace()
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

test('pictures are imported beside the saved document and linked from assets, once each', async () => {
  await writeFile(file, '图：')
  await w.open(file, false)
  const tab = w.active(), editor = tab.editor()!
  editor.run(setTextSelection(3))
  await w.image([{ name: 'shot.png', data: png(1) }, { name: 'shot.png', data: png(1) }, { name: 'shot.png', data: png(2) }])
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
  w.read()
  await w.image([{ name: 'late.png', data: png(4) }])
  w.read()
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
  w.read()
  w.spacing()
  expect(tab.snapshot()).toBe('中文 English，第 2 章 Draft')
})
