import { homedir } from 'os'
import { isAbsolute, join, normalize } from 'path'
import { fileURLToPath } from 'url'
import { Clipboard, Picker, Storage, batch, signal } from 'nsh'
import { AlertDialog, chain, cut, extendMarkRange, insertContentAt, setLink, setNodeAttribute, setTextSelection,
  unsetLink, type EditorRef, type EditorSelection, type RichCommand, type RichEditorRef, type RichNodeJSON,
  type TreeItem } from 'nsh/base'
import { Application } from 'nsh/desktop'
import { activeHeading, buildIndex, createFinder, findMatches, jumpTo, spaceCjk,
  type DocumentIndex, type Extent } from './analysis'
import { configure, loadPreferences, persistPreferences, prefs, t } from './commands'
import { basename, documentStamp, importImage, isConflict, isFolder, isMarkdownFile, listFolder, listRecoveries,
  listVersions, parentPath, pickSave, readDocument, readVersion, recordVersion, removeRecovery, sameStamp, saveFile,
  uniqueId, writeRecovery, type Entry, type Hit, type Stamp, type Version } from './disk'
import { exportDocument } from './export'
import { createDocument, resolve, sizeOf, type MarkdownDocument } from './markdown'

type Rich = { kind: 'rich'; doc: MarkdownDocument; ref?: RichEditorRef; extent?: Extent }
type Source = { kind: 'source'; ref?: EditorRef; selections?: EditorSelection[]; previous?: Rich; original: string
  text: string; initial: string; start: number; previousOffset: number; bom: string; eol: string }
type Timer = ReturnType<typeof setTimeout>
type Panel = 'open' | 'commands' | 'search' | 'settings' | 'versions' | 'compare' | 'link' | 'stats' | null
type Picture = { name: string; data: Uint8Array | string }
export type Mode = Rich | Source
export type Tab = ReturnType<typeof createTab>
export type Workspace = ReturnType<typeof createWorkspace>
const owner = (view?: Mode) => view?.kind === 'rich' ? view : view?.previous
const rich = (text: string, path: string): Rich => ({ kind: 'rich', doc: createDocument(text, path) })
// A mounted view still holds the native session. Dispose it once the view has let go.
function release(view?: Mode) {
  const old = owner(view)
  if (old?.ref) queueMicrotask(() => old.ref || old.doc.dispose())
  else old?.doc.dispose()
}
// Each text node is spelled out in the source, in document order. The caret keeps its offset in the node it is in.
function mapCaret(index: DocumentIndex, source: string, pos: number, toSource: boolean) {
  let cursor = 0, best = toSource ? 0 : 1
  for (const run of index.runs) {
    let at = run.pos
    for (const { text = '' } of run.nodes ?? [run]) {
      const found = source.indexOf(text, cursor), from = toSource ? at : found
      if (found >= 0 && found <= cursor + 4096) {
        if (from > pos) return best
        best = (toSource ? found : at) + Math.min(pos - from, text.length)
        cursor = found + text.length
      }
      at += text.length
    }
  }
  return best
}

export function createTab(pending: string | null | undefined = '', file = '', stamp?: Stamp, id = uniqueId()) {
  const path = signal(file), mode = signal<Mode>(), dirty = signal(false), conflict = signal(false)
  const saving = signal(false), index = signal<DocumentIndex>(), outlineRow = signal(-1)
  // `reveal` is a jump made before the view was laid out, which shows it once it is.
  const state = { id, serial: 0, offset: 0, position: 0, composing: false, closed: false, stamp,
    reveal: undefined as number[] | undefined, saved: pending ?? null, saveTask: undefined as Promise<boolean> | undefined,
    autoTimer: undefined as Timer | undefined, recoveryTimer: undefined as Timer | undefined }
  let indexing: Timer | undefined, recovery = Promise.resolve(), stale = true
  // A restored tab holds no text until its first activation reads the file.
  const deferred = () => pending === null
  async function load() {
    const current = guard(), data = await readDocument(path())
    if (current() && deferred()) [pending, state.saved, state.stamp] = [data.source, data.source, data.stamp]
  }
  // Async work captures the tab's identity. A late result for an older document must change nothing.
  function guard() {
    const at = path(), { serial, stamp } = state, same = () => serial === state.serial && stamp === state.stamp
    return () => !state.closed && !state.composing && at === path() && same()
  }
  const title = () => path() ? basename(path()) : t('未命名', 'Untitled')
  function view() {
    if (pending === null) throw Error('Document has not loaded.')
    if (!mode()) mode.set(rich(pending ?? '', path()))
    pending = undefined
    return mode()!
  }
  const editor = (v = view()) => v.kind === 'rich' ? v.doc.editor : null
  function snapshot(): string {
    if (pending != null) return pending
    const v = view()
    if (v.kind === 'rich') return v.doc.snapshot()
    return v.initial === v.text ? v.original : v.bom + v.text.replace(/\n/g, v.eol)
  }
  function switchView(v: Mode, offset = 0) {
    stale = true
    state.position = v.kind === 'rich' ? v.doc.editor.selection.head ?? 0 : v.start
    state.offset = offset
    batch(() => { mode.set(v); refresh() })
  }
  // An unedited source view returns to the rich session it came from, keeping its undo history and scroll.
  function changeMode() {
    const v = view()
    if (state.composing) return
    if (v.kind === 'rich') {
      const original = snapshot(), bom = original.startsWith('\uFEFF') ? '\uFEFF' : ''
      const text = original.slice(bom.length).replace(/\r\n?/g, '\n'), eol = /\r\n?|\n/.exec(original)?.[0] ?? '\n'
      const start = mapCaret(refresh(), text, v.doc.editor.selection.head ?? 0, true)
      return switchView({ kind: 'source', original, bom, text, eol, initial: text, start, previous: v,
        previousOffset: state.offset })
    }
    const previous = v.text === v.initial ? v.previous : undefined, next = previous ?? rich(snapshot(), path())
    const head = v.selections?.at(-1)?.head
    const pos = head ? (refresh().lineStarts?.[head.line] ?? 0) + head.column : state.position
    const same = previous && pos === v.start
    if (!same) jumpTo(next.doc.editor, mapCaret(buildIndex(next.doc.editor), v.text, pos, false))
    switchView(next, same ? v.previousOffset : 0)
    if (!previous) release(v)
  }
  function reload(source: string, next: Stamp) {
    const old = mode()
    Object.assign(state, { serial: state.serial + 1, saved: source, stamp: next })
    pending = undefined
    batch(() => { dirty.set(false); conflict.set(false) })
    switchView(rich(source, path()))
    release(old)
  }
  function changed() {
    const v = mode()
    if (v?.kind === 'source' && v.previous && v.text !== v.initial) {
      release(v)
      v.previous = undefined
    }
    state.serial++
    dirty.set(true)
    stale = true
    clearTimeout(indexing)
    indexing = setTimeout(refresh, 340)
  }
  function refresh() {
    const v = view()
    clearTimeout(indexing)
    if (stale) index.set(buildIndex(v.kind === 'source' ? v.text : v.doc.editor))
    if (stale) select(state.position)
    stale = false
    return index()!
  }
  function select(pos: number) {
    state.position = pos
    outlineRow.set(activeHeading(index()?.headings ?? [], pos))
  }
  function jump(from: number, to = from, focus = true) {
    const v = view()
    if (state.composing) return
    if (focus) v.ref?.focus()
    jumpTo(editor() ?? refresh(), from, to, v.ref, () => v.kind === 'rich' ? v.extent : undefined)
    select(to)
  }
  // Serialize draft removal after in-flight writes. Failed saves keep their recovery source.
  function checkpoint(clear = false) {
    clearTimeout(state.recoveryTimer)
    return recovery = recovery.catch(() => {}).then(async () => {
      const source = clear || state.closed || !dirty() ? undefined : snapshot()
      if (source != null && (conflict() || source !== state.saved))
        return writeRecovery({ id, path: path(), source, stamp: state.stamp })
      if (source != null) dirty.set(false)
      return removeRecovery(id)
    })
  }
  function dispose() {
    state.closed = true
    for (const timer of [indexing, state.autoTimer, state.recoveryTimer]) clearTimeout(timer)
    release(mode())
  }
  return Object.assign(state, { path, mode, dirty, conflict, saving, index, outlineRow, deferred, load, guard,
    title, view, editor, snapshot, changeMode, reload, changed, refresh, select, jump, checkpoint, dispose })
}

const home = () => { try { return homedir() || '/' } catch { return '/' } }
const paths = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(v => typeof v === 'string' && isAbsolute(v)).slice(0, 32) : []
const parse = (json: string | null) => { try { return JSON.parse(json || '{}') ?? {} } catch { return {} } }
async function confirm(description: string, title: string, label: string) {
  const { action } = await AlertDialog.show({ title, description, actions: [
    { id: 'cancel', label: t('取消', 'Cancel'), role: 'cancel' }, { id: 'yes', label, role: 'destructive' }] })
  return action === 'yes'
}
export function createWorkspace() {
  const first = createTab(), active = signal(first), tabs = signal([first]), typewriter = signal(false)
  const side = signal<'outline' | 'files'>('outline'), focus = signal(false), reading = signal(false)
  const editing = signal(false), panel = signal<Panel>(null), recent = signal<string[]>([]), ready = signal(false)
  const toast = signal<{ text: string; warning: boolean }>(), versions = signal<Version[]>([]), closed = signal<string[]>([])
  const folder = signal(home()), folders = signal(new Map<string, Entry[]>())
  const comparison = signal<{ before: string; after: string; label: string }>()
  const finder = createFinder(active, tab => changed(tab))
  let toastTimer: Timer | undefined, rememberTimer: Timer | undefined, sessionWrites = Promise.resolve()
  let rootRequest = 0, switchRequest = 0, compareRequest = 0, quitting = false, confirming = false
  function notify(text: string, warning = false) {
    clearTimeout(toastTimer)
    toast.set({ text, warning })
    toastTimer = setTimeout(() => toast.set(undefined), warning ? 6000 : 2400)
  }
  const fail = (error: unknown) => notify(error instanceof Error ? error.message : String(error), true)
  function invoke(fn: () => unknown) {
    try { Promise.resolve(fn()).catch(fail) } catch (e) { fail(e) }
  }
  const byPath = (path: string) => path ? tabs().find(tab => tab.path() === path) : undefined
  // Drafts come back first and are never replaced by their files. Session tabs stay unread until shown.
  async function start() {
    try {
      const [raw, saved] = await Promise.all([Storage.getItem('preferences'), Storage.getItem('workspace')])
      const session = parse(saved), drafts = await listRecoveries()
      loadPreferences(raw)
      recent.set(paths(session.recent))
      if (paths([session.folder]).length) folder.set(session.folder)
      else if (await isFolder(join(home(), 'Documents')).catch(() => false)) folder.set(join(home(), 'Documents'))
      for (const d of [...drafts].reverse()) {
        const tab = createTab(d.source, byPath(d.path) ? '' : d.path, d.stamp, d.id)
        tab.saved = null
        tab.dirty.set(true)
        tabs.update(list => [...list, tab])
        if (tab.path()) await checkDisk(tab).catch(fail)
      }
      if (prefs().restore) for (const p of paths(session.paths))
        if (!byPath(p) && isMarkdownFile(p)) tabs.update(list => [...list, createTab(null, p)])
      const restored = tabs().find(tab => tab.id === session.activeId) ?? byPath(session.active ?? '') ?? tabs()[1]
      if (restored) await activate(restored)
      if (active() !== first) tabs.update(list => list.filter(tab => tab !== first))
      if (active() !== first) first.dispose()
      if (drafts.length) notify(t('已恢复上次未保存的编辑', 'Recovered unsaved edits'))
    } catch (e) { fail(e) } finally {
      active().refresh()
      ready.set(true)
    }
  }
  function remember(now = false): Promise<void> {
    clearTimeout(rememberTimer)
    if (!ready() || !now) {
      if (ready()) rememberTimer = setTimeout(() => invoke(() => remember(true)), 300)
      return Promise.resolve()
    }
    const data = JSON.stringify({ paths: prefs().restore ? tabs().map(tab => tab.path()).filter(Boolean) : [],
      active: active().path(), activeId: active().id, folder: folder(), recent: recent() })
    return sessionWrites = sessionWrites.catch(() => {}).then(() => Storage.setItem('workspace', data))
  }
  function record(path: string) {
    recent.update(list => [path, ...list.filter(p => p !== path)].slice(0, 20))
    remember()
  }
  function add(tab: Tab, replaceEmpty = true) {
    const old = active(), idle = !old.path() && !old.dirty() && !old.saving() && !old.composing
    const empty = replaceEmpty && tabs().length === 1 && idle && old.snapshot() === ''
    batch(() => { tabs.set(empty ? [tab] : [...tabs(), tab]); activate(tab) })
    if (empty) old.dispose()
  }
  function activate(tab: Tab): void | Promise<void> {
    const current = active(), request = ++switchRequest, latest = () => request === switchRequest
    if (tab.closed || current.composing && current !== tab) return
    if (tab.deferred()) return tab.load().then(() => { if (latest() && !tab.deferred()) activate(tab) })
      .catch(e => { if (!tab.closed && latest()) fail(e) })
    finder.close(false)
    compareRequest++
    batch(() => { panel.set(null); comparison.set(undefined); reading.set(false); active.set(tab) })
    tab.refresh()
    tab.view().ref?.focus()
    remember()
    if (tab !== current && ready()) invoke(() => checkDisk(tab))
  }
  const cycle = (by: number) => activate(tabs()[(tabs().indexOf(active()) + by + tabs().length) % tabs().length])
  async function open(input: string, follow = true) {
    const path = normalize(input)
    if (!input) return
    if (byPath(path)) return activate(byPath(path)!)
    if (await isFolder(path)) return showSide('files', path)
    if (!isMarkdownFile(path)) throw Error(t('请选择 Markdown 文件', 'Choose a Markdown file'))
    const { source, stamp } = await readDocument(path), existing = byPath(path)
    if (existing) return activate(existing)
    add(createTab(source, path, stamp))
    record(path)
    if (follow && parentPath(path) !== folder()) invoke(() => browse(parentPath(path), true))
  }
  async function reopen() {
    const path = closed()[0]
    if (!path) return
    await open(path, false)
    closed.update(list => list.slice(1))
  }
  // Launch arguments and files opened by the system arrive here. Only Markdown files are taken, relative to `cwd`.
  async function receive(list: string[], cwd = '') {
    for (const p of list) if (isMarkdownFile(p)) await open(cwd && !isAbsolute(p) ? join(cwd, p) : p).catch(fail)
  }
  // The tree lists a folder when it is first shown or expanded. A level cut at the listing limit says so.
  function items(dir: string): TreeItem[] {
    const list = folders().get(dir) ?? [], more = t('仅显示前 1000 项', 'First 1,000 items only')
    const rows: TreeItem[] = list.map(e => ({ id: e.path, label: e.name, expandable: e.directory,
      children: e.directory ? items(e.path) : undefined }))
    return list.length < 1000 ? rows : [...rows, { id: dir + '\0', label: more, disabled: true }]
  }
  const tree = () => items(folder())
  async function browse(dir = folder(), root = false) {
    const request = root ? ++rootRequest : rootRequest, list = await listFolder(dir)
    if (request !== rootRequest) return
    batch(() => { folder.set(root ? dir : folder()); folders.set(new Map(root ? [] : folders()).set(dir, list)) })
    remember()
  }
  function showPanel(next: Panel) {
    const tab = active(), path = tab.path()
    if (next === 'link' && (!tab.editor() || reading())) return
    finder.close(false)
    compareRequest++
    if (next !== 'compare') comparison.set(undefined)
    panel.set(next)
    if (next === 'open') invoke(() => browse())
    if (next === 'versions') invoke(async () => {
      versions.set([])
      const list = path ? await listVersions(path) : []
      if (active() === tab && tab.path() === path) versions.set(list)
    })
    if (!next) tab.view().ref?.focus()
  }
  // NSH 0.10.1's folder picker returns files relative to the picked folder, so Quick Open remains the safe path entry.
  const openFolder = () => showPanel('open')
  function showSide(next?: 'outline' | 'files', root = folder()) {
    focus.set(false)
    configure({ showSide: !!next || !prefs().showSide })
    if (next) side.set(next)
    if (prefs().showSide && side() === 'files') invoke(() => browse(root, root !== folder()))
  }
  // Source and reading are two views of one document. A search belongs to the view it was made in.
  function turn(source: boolean) {
    finder.close(false)
    reading.set(!source && !reading())
    if (source) active().changeMode()
  }
  function changed(tab: Tab, from?: Mode) {
    if (tab.closed || from && from !== tab.view()) return
    tab.changed()
    if (active() === tab) finder.edited()
    clearTimeout(tab.recoveryTimer)
    clearTimeout(tab.autoTimer)
    tab.recoveryTimer = setTimeout(() => invoke(() => tab.checkpoint()), 1100)
    const due = () => !quitting && !confirming && !tab.composing && tab.dirty() && !tab.conflict()
    if (tab.path()) tab.autoTimer = setTimeout(() => { if (prefs().autoSave && due()) save(tab) }, 2200)
  }
  // An unedited tab first compares size and modification time. Any difference raises the conflict banner.
  async function checkDisk(tab = active()) {
    const path = tab.path(), stamp = tab.stamp, busy = () => !path || tab.saving() || tab.closed
    if (busy()) return
    const actual = await documentStamp(path, tab.dirty() || tab.conflict() ? undefined : stamp)
    if (!busy() && path === tab.path() && stamp === tab.stamp) tab.conflict.set(!sameStamp(stamp, actual))
  }
  async function reload(tab = active()) {
    const current = tab.guard(), path = tab.path(), ask = t('放弃编辑并重新载入？', 'Discard edits and reload?')
    if (!path || tab.saving() || tab.composing) return
    if (tab.dirty() && !await confirm(path, ask, t('重新载入', 'Reload'))) return
    const data = await readDocument(path)
    if (!current() || tab.saving()) return
    if (tab === active()) finder.close(false)
    tab.reload(data.source, data.stamp)
    await tab.checkpoint(true)
  }
  function save(tab = active(), as = false): Promise<boolean> {
    if (tab.closed || tab.deferred() || tab.composing) return Promise.resolve(false)
    if (tab.saveTask) return tab.saveTask.then(saved => saved && (as || tab.dirty()) ? save(tab, as) : saved)
    tab.saving.set(true)
    return tab.saveTask = write(tab, as).catch(e => {
      if (isConflict(e)) tab.conflict.set(true)
      fail(e)
      return false
    }).finally(() => { tab.saving.set(false); tab.saveTask = undefined })
  }
  const overwrite = (path: string) => confirm(path, t('替换现有文件？', 'Replace the existing file?'), t('替换', 'Replace'))
  // The target is verified against the stamp read with the text. Only a completed write clears the dirty state.
  async function write(tab: Tab, as: boolean) {
    const original = tab.path()
    const path = original && !as ? original : await pickSave(original ? basename(original) : `${tab.title()}.md`)
    if (!path || tab.closed) return false
    if (!isMarkdownFile(path)) throw Error(t('请使用 Markdown 文件扩展名', 'Use a Markdown extension'))
    if (byPath(path) && byPath(path) !== tab) throw Error(t('文件已在另一个标签页打开', 'File is already open in another tab'))
    const expected = path === original ? tab.stamp : await documentStamp(path)
    if (expected && path !== original && !await overwrite(path)) return false
    if (tab.closed || tab.composing || tabs().some(other => other !== tab && other.path() === path)) return false
    const serial = tab.serial, source = tab.snapshot(), stamp = await saveFile(path, source, expected)
    Object.assign(tab, { stamp, saved: source })
    tab.conflict.set(false)
    owner(tab.mode())?.doc.setPath(path)
    batch(() => { tab.path.set(path); tab.dirty.set(tab.serial !== serial) })
    record(path)
    if (folders().has(parentPath(path))) invoke(() => browse(parentPath(path)))
    await Promise.all([recordVersion(path, source, undefined, stamp).catch(fail),
      tab.checkpoint(!tab.dirty()).catch(fail)])
    return true
  }
  function openCopy(source: string) {
    const copy = createTab(source)
    copy.saved = null
    add(copy)
    changed(copy)
  }
  // History and conflicts are read into independent snapshots. Neither replaces the text being edited.
  async function compare(version?: Version, copy = false) {
    const request = ++compareRequest, tab = active(), path = tab.path(), current = tab.guard()
    if (!path || tab.composing) return
    const before = version ? await readVersion(path, version.id) : (await readDocument(path)).source
    if (request !== compareRequest || tab !== active() || !current()) return
    if (copy) return openCopy(before)
    const label = version ? new Date(version.updatedAt).toLocaleString() : t('磁盘文件', 'On disk')
    comparison.set({ before, after: tab.snapshot(), label })
    showPanel('compare')
  }
  async function exportFile(format: 'html' | 'txt') {
    const message = await exportDocument(active(), format, overwrite)
    if (message) notify(message)
  }
  async function close(tab = active()) {
    if (tab.closed || tab.composing || confirming || quitting) return
    confirming = true
    try {
      await tab.saveTask
      const serial = tab.serial, name = tab.title(), action = !tab.dirty() ? 'discard' : (await AlertDialog.show({
        title: t(`要保存“${name}”的更改吗？`, `Save changes to “${name}”?`),
        description: t('不保存将丢弃这个标签页中的编辑。', 'Closing without saving discards this tab’s edits.'),
        actions: [{ id: 'discard', role: 'destructive', label: t('不保存', 'Discard') },
          { id: 'cancel', role: 'cancel', label: t('取消', 'Cancel') },
          { id: 'save', role: 'default', label: t('保存', 'Save') }],
      })).action
      const saved = action === 'save' && await save(tab) && !tab.dirty()
      if (!saved && (action !== 'discard' || tab.serial !== serial) || tab.composing || tab.saving()) return
      const list = tabs(), rest = list.filter(item => item !== tab)
      const next = rest[Math.min(list.indexOf(tab), rest.length - 1)] ?? createTab(), current = tab.guard()
      if (tab === active() && next.deferred()) {
        await next.load()
        if (!current() || tab.saving() || list !== tabs() || next.deferred()) return
      }
      batch(() => {
        tabs.set(rest.length ? rest : [next])
        if (tab === active()) activate(next)
      })
      const path = tab.path()
      tab.dispose()
      if (path) closed.update(list => [path, ...list.filter(item => item !== path)].slice(0, 20))
      remember()
      await tab.checkpoint(true)
    } finally { confirming = false }
  }
  // Quit waits for saves, writes every draft and the session, and gives up if anything changed meanwhile.
  async function quit() {
    if (quitting) return
    if (confirming || !ready() || active().composing) return Application.cancelQuitRequest()
    quitting = true
    try {
      const list = tabs(), serials = list.map(tab => tab.serial)
      await Promise.all(list.map(tab => tab.saveTask))
      await Promise.all(list.filter(tab => tab.dirty()).map(tab => tab.checkpoint()))
      await Promise.all([remember(true), persistPreferences()])
      if (list !== tabs() || list.some((tab, i) => tab.serial !== serials[i] || tab.composing || tab.saving()))
        throw Error(t('文档仍在修改，请稍后再退出。', 'A document changed during quit. Try again.'))
      Application.quit()
    } catch (e) {
      fail(e)
      Application.cancelQuitRequest()
    } finally { quitting = false }
  }
  function edit(command: RichCommand) {
    const editor = active().editor()
    if (editor && !reading() && !active().composing && editor.run(command)) editor.focus()
  }
  // Paragraph commands stay at the document's top level so list, quote and table structure cannot be split apart.
  function paragraph() {
    const editor = active().editor(), found = editor?.findParentNode('paragraph') as {
      pos: number; depth: number; node: RichNodeJSON } | null
    if (!editor || !found || found.depth !== 1) return
    const blocks = editor.doc.content ?? []
    let pos = 0, index = -1
    for (const [i, block] of blocks.entries()) {
      if (pos === found.pos) { index = i; break }
      pos += sizeOf(block)
    }
    if (index < 0) return
    const { anchor = 0, head = 0 } = editor.selection
    return { editor, blocks, index, node: found.node, size: sizeOf(found.node), pos: found.pos,
      offset: head - found.pos - 1, anchorOffset: anchor - found.pos - 1 }
  }
  function moveParagraph(direction: -1 | 1) {
    const current = paragraph()
    if (!current) return
    const targetIndex = current.index + direction
    if (targetIndex < 0 || targetIndex >= current.blocks.length) return
    const target = direction < 0 ? current.pos - sizeOf(current.blocks[targetIndex]) :
      current.pos + current.size + sizeOf(current.blocks[targetIndex])
    const start = direction < 0 ? target : target - current.size
    const head = Math.max(1, start + 1 + current.offset), anchor = Math.max(1, start + 1 + current.anchorOffset)
    edit(chain([cut({ from: current.pos, to: current.pos + current.size }, target), setTextSelection(anchor, head)]))
  }
  function duplicateParagraph() {
    const current = paragraph()
    if (!current) return
    const start = current.pos + current.size
    edit(chain([insertContentAt(start, current.node), setTextSelection(start + 1 + current.anchorOffset,
      start + 1 + current.offset)]))
  }
  const zoomIn = () => configure({ fontSize: prefs().fontSize + 1 })
  const zoomOut = () => configure({ fontSize: prefs().fontSize - 1 })
  const zoomReset = () => configure({ fontSize: 17 })
  function link(href: string) {
    const editor = active().editor(), url = href.trim(), at = editor?.selection, bare = at?.head === at?.anchor
    if (!editor || editor.composing) return
    if (/[\u0000-\u001F]/.test(url) || /^[a-z][a-z0-9+.-]*:/i.test(url) && !/^(https?:|mailto:)/i.test(url))
      throw Error(t('请输入网页、邮件或本地相对地址', 'Enter a web, email or relative address'))
    const mark = url ? setLink({ href: url }) : unsetLink(), marks = [{ type: 'link', attrs: { href: url } }]
    if (url && bare && !editor.isActive('link')) editor.insertContent({ type: 'text', text: url, marks })
    else editor.run(bare ? chain([extendMarkRange('link'), mark]) : mark)
    showPanel(null)
  }
  function range() {
    const { anchor = 0, head = 0 } = active().editor()?.selection ?? {}
    return { from: Math.min(anchor, head), to: Math.max(anchor, head) }
  }
  // The selection as Markdown, or the whole document when nothing is selected.
  async function copyMarkdown() {
    const tab = active(), v = tab.view(), { from, to } = range()
    const text = reading() ? '' : v.kind === 'source' ? await v.ref?.selectedText() : v.doc.slice(from, to)
    if (await Clipboard.writeText(text || tab.snapshot()) === 'failed') throw Error(t('无法写入剪贴板', 'Clipboard unavailable'))
    notify(t('已复制为 Markdown', 'Copied as Markdown'))
  }
  // Clipboard text goes in as it stands, never read as Markdown: a paragraph per line, and one line in a cell.
  async function pastePlain() {
    const tab = active(), v = tab.view(), text = (await Clipboard.readText()).replace(/\r\n?/g, '\n'), flat = text.trim()
    if (!flat || reading() || tab.closed || tab.composing || v !== tab.view()) return
    if (v.kind === 'source') return v.ref?.insert(text)
    const editor = v.doc.editor, code = editor.isActive('codeBlock'), cell = editor.isActive('table')
    editor.insertContent(code ? text : flat.replace(cell ? /\s*\n\s*/g : /\n{2,}/g, cell ? ' ' : '\n'))
  }
  // Spaces the seams between CJK and Latin text in the selection, or in the whole document without one.
  function spacing() {
    const tab = active(), editor = tab.editor(), { from, to } = range()
    if (!editor || reading() || tab.composing) return
    const count = spaceCjk(editor, from === to ? undefined : { from, to })
    notify(count ? t(`已添加 ${count} 处间距`, `Spaces added: ${count}`) : t('没有需要添加的间距', 'No spacing needed'))
  }
  // Opens a search hit, in the tab that already holds the file if there is one, and selects the first place at or
  // after the hit's line that still holds the query. Unsaved edits are searched as they stand.
  async function reveal(hit: Hit, query: string) {
    const shown = active()
    await open(hit.path, false)
    const tab = active(), v = tab.view(), text = tab.snapshot().replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
    const fold = text.toLowerCase(), needle = query.toLowerCase()
    const found = fold.indexOf(needle, text.split('\n').slice(0, hit.line).join('\n').length)
    const at = found < 0 ? fold.lastIndexOf(needle) : found
    if (at < 0 || tab.path() !== normalize(hit.path)) return
    const pos = v.kind === 'source' ? at : mapCaret(tab.refresh(), text, at, false)
    const { from, to } = v.kind === 'source' ? { from: at, to: at + query.length } :
      findMatches(tab.refresh(), query).find(r => r.to > pos) ?? { from: pos, to: pos }
    tab.jump(from, to)
    if (tab !== shown) tab.reveal = [from, to]
  }
  // Pictures are copied into `assets` beside the document and linked from there, so an untitled one is saved first.
  async function image(list?: Picture[]) {
    const tab = active(), stop = () => tab.closed || tab.composing || active() !== tab || reading()
    list ??= await Promise.all((await Picker.pickFiles({ multiple: true, limit: 16, maxSize: 8 << 20,
      filters: [{ name: t('图片', 'Images'), extensions: ['png', 'jpg', 'jpeg'] }] }))
      .map(async f => ({ name: f.name, data: new Uint8Array(await f.file?.arrayBuffer() ?? []) })))
    if (!list.length || stop()) return
    if (!tab.path()) notify(t('请先保存文稿，图片将存入它旁边的 assets 文件夹', 'Save first: pictures go into assets beside the document'))
    if (!tab.path() && !await save(tab) || stop()) return
    for (const { name, data } of list) {
      const src = await importImage(tab.path(), data, name), v = tab.view()
      if (stop()) return
      if (v.kind === 'source') v.ref?.insert(`![](${src})`)
      else v.doc.editor.insertContent({ type: 'image', attrs: { src } })
    }
  }
  // Dropped or pasted Markdown files open as tabs. Pictures are imported into the document that is shown.
  async function drop(uris: string[], files: Picture[] = []) {
    const paths = uris.map(uri => fileURLToPath(uri))
    await receive(paths)
    await image([...files, ...paths.filter(p => /\.(?:png|jpe?g)$/i.test(p)).map(data => ({ name: '', data }))])
  }
  // A footnote takes the first free number: its mark stays at the caret, and the caret moves into the new note at
  // the end of the document. From inside a note, the same command returns to the first mark that refers to it.
  // Other code takes no footnote.
  function footnote() {
    const tab = active(), editor = tab.editor(), head = editor?.selection.head ?? 0
    if (!editor || reading() || tab.composing) return
    const { runs, flat } = tab.refresh(), at = resolve(editor, head)
    const own = at.parent === 'codeBlock' && /^\[\^[^\]\n]+\]/.exec(editor.textBetween(at.start, at.end))?.[0]
    const back = own && runs.find(run => !run.code && run.text.includes(own))
    if (own || at.parent === 'codeBlock') return back && tab.jump(back.pos + back.text.indexOf(own) + own.length)
    let n = 1
    while (flat.includes(`[^${n}]`)) n++
    const note = { type: 'codeBlock', attrs: { language: 'markdown' }, content: [{ type: 'text', text: `[^${n}]: ` }] }
    if (editor.run(chain([insertContentAt(resolve(editor, 0).end, note),
      insertContentAt(head, { type: 'text', text: `[^${n}]` })]))) tab.jump(resolve(editor, 0).end - 1)
  }
  // GFM aligns a column where its header says so. Every cell of the caret's column takes the alignment.
  function align(value: string) {
    const editor = active().editor(), cells: number[] = []
    const find = (name: string) => editor?.findParentNode(name) as { pos: number; start: number } | null
    const table = find('table'), cell = find('tableCell') ?? find('tableHeader')
    if (!editor || !table || !cell) return
    for (let row = table.start; row < resolve(editor, table.start).end; row = resolve(editor, row + 1).end + 1) {
      let at = row + 1
      for (let i = resolve(editor, cell.pos).index; i > 0; i--) at = resolve(editor, at + 1).end + 1
      cells.push(at + 1)
    }
    edit(chain(cells.map(pos => setNodeAttribute(pos, 'textAlign', value))))
  }
  return { active, tabs, side, focus, typewriter, reading, editing, panel, toast, recent, folder, folders, tree,
    versions, comparison, ready, finder, notify, fail, invoke, start, newTab: () => add(createTab(), false),
    activate, cycle, open, reopen, receive, browse, showPanel, openFolder, showSide, changed, toggleSource: () => turn(true),
    read: () => turn(false), checkDisk, reload, save, openCopy, compare, exportFile, close, quit, edit, link,
    zoomIn, zoomOut, zoomReset, copyMarkdown, pastePlain, spacing, reveal, image, drop, footnote, align,
    moveParagraph, duplicateParagraph }
}
// The window, the menus and the key bindings all act on this one workspace.
export const w = createWorkspace()
