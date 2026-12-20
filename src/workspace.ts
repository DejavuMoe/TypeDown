import { homedir } from 'os'; import { extname, isAbsolute, join, normalize } from 'path'
import process from 'process'; import { fileURLToPath } from 'url'
import { Clipboard, Picker, Storage, batch, colorScheme, signal, type Bounds, type Point, type ViewRef } from 'nsh'
import { chain, cut, extendMarkRange, insertContentAt, redo, selectAll, setLink, setNodeAttribute,
  setTextSelection, undo, unsetLink, type EditorRef, type EditorSelection, type RichCommand, type RichEditorRef,
  type RichNodeJSON, type TreeItem } from 'nsh/base'
import { Application, Menu, moveToTrash, revealPath } from 'nsh/desktop'
import { activeHeading, buildIndex, cancelReach, createFinder, findMatches, jumpTo, spaceCjk,
  type DocumentIndex, type Extent } from './analysis'
import { configure, friendlyError, loadPreferences, mac, persistPreferences, prefs, t, windows,
  type Target } from './commands'
import { basename, collectMarkdown, createEntry, documentStamp, exists, importImage, isConflict, isFolder,
  isMarkdownFile, isMissing, listFolder, listRecoveries, listVersions, moveVersions, parentPath, pickSave,
  readDocument, readVersion, recordVersion, removeRecovery, renameEntry, sameStamp, saveFile, uniqueId,
  writeRecovery, type Entry, type Hit, type Stamp, type Version } from './disk'
import { contextBundle, exportDocument, type Format } from './export'
import { createDocument, resolve, sizeOf, type MarkdownDocument } from './markdown'
type Rich = { kind: 'rich'; doc: MarkdownDocument; ref?: RichEditorRef; extent?: Extent }
type Source = { kind: 'source'; ref?: EditorRef; selections?: EditorSelection[]; previous?: Rich; original: string
  text: string; initial: string; start: number; previousOffset: number; bom: string; eol: string }
type Timer = ReturnType<typeof setTimeout>; type Choice = 'primary' | 'discard' | 'cancel'
type Panel = 'open' | 'folder' | 'commands' | 'search' | 'versions' | 'compare' | 'link' | 'stats' | null
// The pages of Preferences, which take the window's place while they are open.
export type Section = 'general' | 'appearance' | 'writing' | 'shortcuts' | 'export' | 'about'
// A `/` typed at the start of a line, with what follows it: the blocks it offers are being chosen from.
export type Slash = { query: string; from: number; to: number }
// A question TypeDown asks in a card of its own. With `input` it asks for a name, and `act` runs on the
// answer while the card stays open, so a refused name can be corrected in place.
export type Ask = { title: string; description?: string; primary: string; discard?: string; input?: string
  placeholder?: string; stem?: number; act?: (value: string) => unknown }
export type MenuState = { kind: 'main' | 'table' | 'file'; at: ViewRef | Point | Bounds; target?: Target }
export type EditRole = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'
type Picture = { name: string; data: Uint8Array | string }; export type Mode = Rich | Source
export type Tab = ReturnType<typeof createTab>; export type Workspace = ReturnType<typeof createWorkspace>
const owner = (view?: Mode) => view?.kind === 'rich' ? view : view?.previous
const rich = (text: string, path: string): Rich => ({ kind: 'rich', doc: createDocument(text, path) })
function release(view?: Mode) {
  const old = owner(view); if (old?.ref) queueMicrotask(() => old.ref || old.doc.dispose());
  else old?.doc.dispose()
}; function mapCaret(index: DocumentIndex, source: string, pos: number, toSource: boolean) {
  let cursor = 0, best = toSource ? 0 : 1; for (const run of index.runs) {
    let at = run.pos; for (const { text = '' } of run.nodes ?? [run]) {
      const found = source.indexOf(text, cursor), from = toSource ? at : found
      if (found >= 0 && found <= cursor + 4096) { if (from > pos) return best
      best = (toSource ? found : at) + Math.min(pos - from, text.length); cursor = found + text.length
      } at += text.length
    } }; return best
}; export function createTab(pending: string | null | undefined = '', file = '', stamp?: Stamp, id = uniqueId()) {
  const path = signal(file), mode = signal<Mode>(), dirty = signal(false), conflict = signal(false)
  const saving = signal(false), index = signal<DocumentIndex>(), outlineRow = signal(-1), gone = signal(false)
  const state = { id, serial: 0, offset: 0, position: 0, composing: false, closed: false, stamp,
    reveal: undefined as number[] | undefined, saved: pending ?? null,
    saveTask: undefined as Promise<boolean> | undefined,
    autoTimer: undefined as Timer | undefined, recoveryTimer: undefined as Timer | undefined }
  let indexing: Timer | undefined, recovery = Promise.resolve(), stale = true
  const deferred = () => pending === null
  async function load() { const current = guard(), data = await readDocument(path())
    if (current() && deferred()) [pending, state.saved, state.stamp] = [data.source, data.source, data.stamp]
  }; function guard() {
    const at = path(), { serial, stamp } = state, same = () => serial === state.serial && stamp === state.stamp
    return () => !state.closed && !state.composing && at === path() && same()
  }; const title = () => path() ? basename(path()) : t('未命名', 'Untitled'); function view() {
    if (pending === null) throw Error('Document has not loaded.')
    // A document opens with its caret in the first block, so the outline marks that section from the start.
    if (!mode()) { const first = rich(pending ?? '', path()); state.position = first.doc.editor.selection.head ?? 0
      mode.set(first) } pending = undefined; return mode()!
  }; const editor = (v = view()) => v.kind === 'rich' ? v.doc.editor : null; function snapshot(): string {
    if (pending != null) return pending; const v = view(); if (v.kind === 'rich') return v.doc.snapshot()
    return v.initial === v.text ? v.original : v.bom + v.text.replace(/\n/g, v.eol)
  }; function switchView(v: Mode, offset = 0) {
    cancelReach(); stale = true; state.position = v.kind === 'rich' ? v.doc.editor.selection.head ?? 0 : v.start
    state.offset = offset; batch(() => { mode.set(v); refresh() })
  }; function changeMode() { const v = view(); if (state.composing) return; if (v.kind === 'rich') {
      const original = snapshot(), bom = original.startsWith('\uFEFF') ? '\uFEFF' : ''
      const text = original.slice(bom.length).replace(/\r\n?/g, '\n'), eol = /\r\n?|\n/.exec(original)?.[0] ?? '\n'
      const start = mapCaret(refresh(), text, v.doc.editor.selection.head ?? 0, true)
      return switchView({ kind: 'source', original, bom, text, eol, initial: text, start, previous: v,
        previousOffset: state.offset })
    }; const previous = v.text === v.initial ? v.previous : undefined, next = previous ?? rich(snapshot(), path())
    const head = v.selections?.at(-1)?.head
    const pos = head ? (refresh().lineStarts?.[head.line] ?? 0) + head.column : state.position
    const same = previous && pos === v.start
    if (!same) jumpTo(next.doc.editor, mapCaret(buildIndex(next.doc.editor), v.text, pos, false))
    switchView(next, same ? v.previousOffset : 0); if (!previous) release(v)
  }; function reload(source: string, next: Stamp) {
    const old = mode(); Object.assign(state, { serial: state.serial + 1, saved: source, stamp: next })
    pending = undefined; batch(() => { dirty.set(false); conflict.set(false); gone.set(false) })
    switchView(rich(source, path())); release(old)
  }; function changed() { const v = mode(); if (v?.kind === 'source' && v.previous && v.text !== v.initial) {
       release(v); v.previous = undefined
    }; state.serial++; dirty.set(true); stale = true; clearTimeout(indexing); indexing = setTimeout(refresh, 340)
  }; function refresh() { const v = view()
    clearTimeout(indexing); if (stale) index.set(buildIndex(v.kind === 'source' ? v.text : v.doc.editor))
    if (stale) select(state.position); stale = false; return index()!
  }; function select(pos: number) {
    state.position = pos; outlineRow.set(activeHeading(index()?.headings ?? [], pos))
  } // With `glide` the view scrolls there in one smooth motion and rests with the place at that part of it.
  function jump(from: number, to = from, focus = true, glide?: 'start' | 'center') {
    const v = view(); if (state.composing) return; if (focus) v.ref?.focus()
    jumpTo(editor() ?? refresh(), from, to, v.ref, () => v.kind === 'rich' ? v.extent : undefined, glide)
    select(to)
  }; function checkpoint(clear = false) {
    clearTimeout(state.recoveryTimer); return recovery = recovery.catch(() => {}).then(async () => {
      const source = clear || state.closed || !dirty() ? undefined : snapshot()
      if (source != null && (conflict() || source !== state.saved))
        return writeRecovery({ id, path: path(), source, stamp: state.stamp })
      if (source != null) dirty.set(false); return removeRecovery(id) }) }; function dispose() {
    state.closed = true; for (const timer of [indexing, state.autoTimer, state.recoveryTimer]) clearTimeout(timer)
    release(mode())
  }; return Object.assign(state, { path, mode, dirty, conflict, gone, saving, index, outlineRow, deferred, load,
    guard, title, view, editor, snapshot, changeMode, reload, changed, refresh, select, jump, checkpoint,
    dispose })
}; export const home = () => { try { return homedir() || '/' } catch { return '/' } }
const paths = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(v => typeof v === 'string' && isAbsolute(v)).slice(0, 32) : []
const parse = (json: string | null) => { try { return JSON.parse(json || '{}') ?? {} } catch { return {} } }
// Whether a path is the entry itself or lies inside it. Only Windows reads a backslash as a separator.
const slash = process.platform === 'windows' ? /^[\\/]/ : /^\//
export function under(path: string, entry: string) { const base = entry.replace(/[\\/]$/, '')
  return path === entry || path.startsWith(base) && slash.test(path.slice(base.length)) }
const desktop = { trash: moveToTrash as (path: string) => Promise<unknown>,
  reveal: revealPath as (path: string) => Promise<unknown>, perform: (role: EditRole) => Menu.perform(role),
  copy: (text: string): Promise<string> => Clipboard.writeText(text) }
export function createWorkspace(system = desktop) {
  const first = createTab(), active = signal(first), tabs = signal([first]), typewriter = signal(false)
  const side = signal<'outline' | 'files'>('outline'), focus = signal(false), settings = signal<Section | null>(null)
  const editing = signal(false), panel = signal<Panel>(null), recent = signal<string[]>([]), ready = signal(false)
  const slash = signal<Slash>(); let section: Section = 'general'
  const toast = signal<{ text: string; warning: boolean }>(), versions = signal<Version[]>([])
  const closed = signal<string[]>([]); const folder = signal(''), folders = signal(new Map<string, Entry[]>())
  const recentFolders = signal<string[]>([]), chosen = signal<string | null>(null), revealed = signal('')
  const comparison = signal<{ before: string; after: string; label: string }>()
  const confirmDialog = signal<Ask>(), problem = signal(''), menuState = signal<MenuState>()
  const finder = createFinder(active, tab => changed(tab))
  let toastTimer: Timer | undefined, rememberTimer: Timer | undefined, sessionWrites = Promise.resolve()
  let rootRequest = 0, switchRequest = 0, compareRequest = 0, quitting = false, confirming = false
  let settle: ((choice: Choice, value: string) => void) | undefined, answering = false
  function notify(text: string, warning = false) { clearTimeout(toastTimer); toast.set({ text, warning })
    toastTimer = setTimeout(() => toast.set(undefined), warning ? 6000 : 2400)
  }; const fail = (error: unknown) => notify(friendlyError(error), true)
  function invoke(fn: () => unknown) { try { Promise.resolve(fn()).catch(fail) } catch (e) { fail(e) }
  }; const byPath = (path: string) => path ? tabs().find(tab => tab.path() === path) : undefined
  // One question at a time: a new one cancels the one before it. An answered one gives the keyboard back to
  // the document, also where a press had given it to the button that asked.
  function ask(options: Ask) { settle?.('cancel', '')
    return new Promise<{ choice: Choice; value: string }>(done => {
      settle = (choice, value) => { settle = undefined
        batch(() => { confirmDialog.set(undefined); problem.set('') }); done({ choice, value })
        if (!held()) active().view().ref?.focus() }
      batch(() => { problem.set(''); menuState.set(undefined); confirmDialog.set(options) }) })
  } async function answer(choice: Choice, value = '') {
    const asked = confirmDialog(); if (!asked || answering) return
    if (choice === 'primary' && asked.act) { answering = true
      try { await asked.act(value) } catch (e) { return problem.set(friendlyError(e))
      } finally { answering = false }
    }; if (asked === confirmDialog()) settle?.(choice, value)
  } const confirm = async (title: string, description: string, primary: string) =>
    (await ask({ title, description, primary })).choice === 'primary'
  // The document and the button that opened it give the keyboard to an open menu, so its keys choose a row:
  // they type nothing, and Return does not press the button again.
  function showMenu(next?: MenuState) { const ref = active().view().ref, by = next?.at
    if (by && 'blur' in by) by.blur()
    if (next) ref?.blur(); else if (menuState() && !panel() && !confirmDialog()) ref?.focus()
    menuState.set(next)
  } // Whether a menu, a card, a panel, Preferences or a field of the find bar has the keyboard. The document
  // leaves it there.
  const held = () => !!(menuState() || confirmDialog() || panel() || settings() || finder.typing)
  // Preferences cover the window and keep the document under them as it was: its caret, its scrolling and its
  // history. Closing them gives it the keyboard back. They open at the page they were left on.
  function showSettings(next: Section | null = settings() ? null : section) {
    if (next === settings()) return; if (next) section = next
    if (next && !settings()) { finder.close(false); active().view().ref?.blur() }
    batch(() => { menuState.set(undefined); panel.set(null); settings.set(next) })
    if (!next) active().view().ref?.focus()
  }
  // Paths that are gone are dropped. One the system cannot answer for is kept: its disk may only be away.
  const present = async (list: string[]) => (await Promise.all(list.map(async path =>
    await exists(path).catch(() => true) ? [path] : []))).flat()
  function forget(path: string) { const keep = (list: string[]) => list.filter(p => !under(p, path))
    batch(() => { recent.update(keep); closed.update(keep); recentFolders.update(keep) }); remember()
  } async function start() { try {
      const [raw, saved] = await Promise.all([Storage.getItem('preferences'), Storage.getItem('workspace')])
      const session = parse(saved), drafts = await listRecoveries(); loadPreferences(raw)
      // Only a folder the user opened comes back. A session from before folders were chosen kept the one its
      // last file was in, which nobody chose: it is left behind.
      const [files, places, root, kept] = await Promise.all([present(paths(session.recent)),
        present(paths(session.folders)), present(paths(session.folders ? [session.folder] : [])),
        present(prefs().restore ? paths(session.paths) : [])])
      batch(() => { recent.set(files); recentFolders.set(places) }); let orphans = 0
      if (root[0] && await isFolder(root[0]).catch(() => false)) folder.set(root[0])
      for (const d of [...drafts].reverse()) {
        // A draft whose file is gone stays as an untitled one. No conflict is claimed with a file that is gone.
        const lost = !!d.path && !(await present([d.path])).length, named = !lost && !byPath(d.path)
        const tab = createTab(d.source, named ? d.path : '', lost ? undefined : d.stamp, d.id); tab.saved = null
        tab.dirty.set(true); tabs.update(list => [...list, tab]); if (tab.path()) await checkDisk(tab).catch(fail)
        if (lost) { orphans++; await tab.checkpoint().catch(fail) }
      }; const rest = kept.filter(p => !byPath(p) && isMarkdownFile(p)).map(p => createTab(null, p))
      tabs.update(list => [...list, ...rest])
      const restored = tabs().find(tab => tab.id === session.activeId) ?? byPath(session.active ?? '') ?? tabs()[1]
      if (restored) await activate(restored)
      if (active() !== first) tabs.update(list => list.filter(tab => tab !== first))
      if (active() !== first) first.dispose()
      if (orphans) notify(t('原文件已移动或删除，已为你保留未保存草稿',
        'Original file moved or deleted; kept your unsaved draft'))
      else if (drafts.length) notify(t('已恢复上次未保存的编辑', 'Recovered unsaved edits'))
    } catch (e) { fail(e) } finally { active().refresh(); ready.set(true); remember()
    } }; function remember(now = false): Promise<void> { clearTimeout(rememberTimer); if (!ready() || !now) {
      if (ready()) rememberTimer = setTimeout(() => invoke(() => remember(true)), 300); return Promise.resolve()
    }; const data = JSON.stringify({ paths: prefs().restore ? tabs().map(tab => tab.path()).filter(Boolean) : [],
      active: active().path(), activeId: active().id, folder: folder(), recent: recent(),
      folders: recentFolders() })
    return sessionWrites = sessionWrites.catch(() => {}).then(() => Storage.setItem('workspace', data))
  }; function record(path: string) {
    recent.update(list => [path, ...list.filter(p => p !== path)].slice(0, 20)); remember()
  } // A restored tab whose file went away meanwhile leaves quietly. It never held anything unsaved.
  function discard(tab: Tab) { tabs.update(list => list.filter(item => item !== tab)); tab.dispose()
    forget(tab.path()); invoke(() => tab.checkpoint(true))
  }; function add(tab: Tab, replaceEmpty = true) {
    const old = active(), idle = !old.path() && !old.dirty() && !old.saving() && !old.composing
    const empty = replaceEmpty && tabs().length === 1 && idle && old.snapshot() === ''
    batch(() => { tabs.set(empty ? [tab] : [...tabs(), tab]); activate(tab) }); if (empty) old.dispose()
  }; function activate(tab: Tab): void | Promise<void> {
    const current = active(), request = ++switchRequest, latest = () => request === switchRequest
    if (tab.closed || current.composing && current !== tab) return
    if (tab.deferred()) return tab.load().then(() => { if (latest() && !tab.deferred()) activate(tab) })
      .catch(e => { const lost = isMissing(e) && !tab.closed; if (lost) discard(tab)
        if (lost || latest() && !tab.closed) fail(e) })
    finder.close(false); compareRequest++
    batch(() => { panel.set(null); menuState.set(undefined); comparison.set(undefined); active.set(tab) })
    tab.refresh()
    tab.view().ref?.focus(); remember(); if (tab !== current && ready()) invoke(() => checkDisk(tab))
  } const cycle = (by: number) => activate(tabs()[(tabs().indexOf(active()) + by + tabs().length) % tabs().length])
  // A file opens in a tab and a folder becomes the one browsed. Neither follows the other on its own.
  async function open(input: string) {
    const path = normalize(input); if (!input) return; if (byPath(path)) return activate(byPath(path)!)
    try { if (await isFolder(path)) return showSide('files', path)
      if (!isMarkdownFile(path)) throw Error(t('请选择 Markdown 文件', 'Choose a Markdown file'))
      const { source, stamp } = await readDocument(path), existing = byPath(path)
      if (existing) return activate(existing); add(createTab(source, path, stamp)); record(path)
    } catch (e) { if (isMissing(e)) forget(path); throw e }
  } async function reopen() { const path = closed()[0]; if (!path) return; await open(path)
    closed.update(list => list.filter(p => p !== path)) } async function receive(list: string[], cwd = '') {
    for (const p of list) if (isMarkdownFile(p)) await open(cwd && !isAbsolute(p) ? join(cwd, p) : p).catch(fail)
  }; function items(dir: string): TreeItem[] {
    const list = folders().get(dir) ?? [], more = t('仅显示前 1000 项', 'First 1,000 items only')
    const rows: TreeItem[] = list.map(e => ({ id: e.path, label: e.name, expandable: e.directory,
      children: e.directory ? items(e.path) : undefined }))
    return list.length < 1000 ? rows : [...rows, { id: dir + '\0', label: more, disabled: true }]
  }; const tree = () => folder() ? items(folder()) : []; function closeFolder() { rootRequest++
    batch(() => { folder.set(''); folders.set(new Map()); chosen.set(null) }); remember()
  } async function browse(dir = folder(), root = false) { if (!dir) return
    const request = root ? ++rootRequest : rootRequest, list = await listFolder(dir).catch(e => {
      if (isMissing(e)) forget(dir); if (isMissing(e) && dir === folder()) closeFolder(); throw e })
    if (request !== rootRequest) return
    batch(() => { folder.set(root ? dir : folder()); folders.set(new Map(root ? [] : folders()).set(dir, list))
      if (root) recentFolders.update(all => [dir, ...all.filter(p => p !== dir)].slice(0, 8)) })
    remember() }; function showPanel(next: Panel) {
    const tab = active(), path = tab.path(); if (next === 'link' && !tab.editor()) return
    if (next === 'search' && !folder()) { next = 'folder'; notify(t('请先打开一个文件夹', 'Open a folder first')) }
    finder.close(false); compareRequest++; if (next !== 'compare') comparison.set(undefined)
    batch(() => { menuState.set(undefined); panel.set(next); if (next) settings.set(null) })
    if (next === 'open') invoke(() => browse())
    if (next === 'versions') invoke(async () => {
      versions.set([]); const list = path ? await listVersions(path) : []
      if (active() === tab && tab.path() === path) versions.set(list) }); if (!next) tab.view().ref?.focus()
  }; const openFolder = () => showPanel('folder')
  function showSide(next?: 'outline' | 'files', root = folder()) {
    focus.set(false); configure({ showSide: !!next || !prefs().showSide }); if (next) side.set(next)
    if (prefs().showSide && side() === 'files' && root) invoke(() => browse(root, root !== folder()))
  }; function chooseFolder(path: string) { showPanel(null); showSide('files', path)
  }; function toggleSource() { finder.close(false); cancelReach(); slash.set(undefined); active().changeMode()
  }; function changed(tab: Tab, from?: Mode) {
    if (tab.closed || from && from !== tab.view()) return; tab.changed(); if (active() === tab) finder.edited()
    clearTimeout(tab.recoveryTimer)
    clearTimeout(tab.autoTimer); tab.recoveryTimer = setTimeout(() => invoke(() => tab.checkpoint()), 1100)
    const due = () => !quitting && !confirming && !tab.composing && tab.dirty() && !tab.conflict()
    if (tab.path()) tab.autoTimer = setTimeout(() => { if (prefs().autoSave && due()) save(tab) }, 2200)
  } async function checkDisk(tab = active()) {
    const path = tab.path(), stamp = tab.stamp, busy = () => !path || tab.saving() || tab.closed
    if (busy()) return; const actual = await documentStamp(path, tab.dirty() || tab.conflict() ? undefined : stamp)
    if (!busy() && path === tab.path() && stamp === tab.stamp)
      batch(() => { tab.gone.set(!actual); tab.conflict.set(!sameStamp(stamp, actual)) })
  } async function reload(tab = active()) {
    const current = tab.guard(), path = tab.path(), title = t('放弃编辑并重新载入？', 'Discard edits and reload?')
    if (!path || tab.saving() || tab.composing) return
    if (tab.dirty() && !await confirm(title, path, t('重新载入', 'Reload'))) return
    const data = await readDocument(path); if (!current() || tab.saving()) return
    if (tab === active()) finder.close(false); tab.reload(data.source, data.stamp); await tab.checkpoint(true)
  }; function save(tab = active(), as = false): Promise<boolean> {
    if (tab.closed || tab.deferred() || tab.composing) return Promise.resolve(false)
    if (tab.saveTask) return tab.saveTask.then(saved => saved && (as || tab.dirty()) ? save(tab, as) : saved)
    tab.saving.set(true); return tab.saveTask = write(tab, as).catch(e => {
      if (isConflict(e)) tab.conflict.set(true); fail(e); return false
    }).finally(() => { tab.saving.set(false); tab.saveTask = undefined }) }
  const overwrite = (path: string) =>
    confirm(t(`替换「${basename(path)}」？`, `Replace “${basename(path)}”?`), path, t('替换', 'Replace'))
  async function write(tab: Tab, as: boolean) { const original = tab.path()
    const path = original && !as ? original : await pickSave(original ? basename(original) : `${tab.title()}.md`)
    if (!path || tab.closed) return false
    if (!isMarkdownFile(path)) throw Error(t('请使用 Markdown 文件扩展名', 'Use a Markdown extension'))
    if (byPath(path) && byPath(path) !== tab) throw Error(t('这个文件已作为另一份文稿打开',
      'The file is already open as another document'))
    const expected = path === original ? tab.stamp : await documentStamp(path)
    if (expected && path !== original && !await overwrite(path)) return false
    if (tab.closed || tab.composing || tabs().some(other => other !== tab && other.path() === path)) return false
    const serial = tab.serial, source = tab.snapshot(), stamp = await saveFile(path, source, expected)
    Object.assign(tab, { stamp, saved: source }); batch(() => { tab.conflict.set(false); tab.gone.set(false) })
    owner(tab.mode())?.doc.setPath(path); batch(() => { tab.path.set(path); tab.dirty.set(tab.serial !== serial) })
    record(path); if (folders().has(parentPath(path))) invoke(() => browse(parentPath(path)))
    await Promise.all([recordVersion(path, source, undefined, stamp).catch(fail),
      tab.checkpoint(!tab.dirty()).catch(fail)]); return true
  }; function openCopy(source: string) { const copy = createTab(source); copy.saved = null
    add(copy); changed(copy)
  } async function compare(version?: Version, copy = false) {
    const request = ++compareRequest, tab = active(), path = tab.path(), current = tab.guard()
    if (!path || tab.composing) return
    const before = version ? await readVersion(path, version.id) : (await readDocument(path)).source
    if (request !== compareRequest || tab !== active() || !current()) return; if (copy) return openCopy(before)
    const label = version ? new Date(version.updatedAt).toLocaleString() : t('磁盘文件', 'On disk')
    comparison.set({ before, after: tab.snapshot(), label }); showPanel('compare')
  } // Local pictures go into an export only when asked for here, once per export, or as Preferences say.
  async function embed(count: number) { const always = prefs().embedImages
    if (always !== 'ask') return always === 'always'; const { choice } = await ask({
      title: t('嵌入本地图片？', 'Embed local pictures?'),
      description: t(`文档引用了 ${count} 张本地图片。嵌入会读取这些图片并放进导出的文件；不嵌入则以图片说明代替。`,
        `The document shows ${count} local ${count === 1 ? 'picture' : 'pictures'}. Embedding reads them into the ` +
        'exported file. Otherwise their descriptions stand in for them.'),
      primary: t('嵌入图片', 'Embed'), discard: t('不嵌入', 'Don’t Embed') })
    return choice === 'cancel' ? undefined : choice === 'primary'
  } // A long picture follows the editor onto its dark page, unless Preferences keep it on light paper.
  async function exportFile(format: Format) { const dark = prefs().imageTheme === 'editor' && colorScheme() === 'dark'
    const done = await exportDocument(active(), format, { overwrite, embed, busy: text => notify(text), dark })
    if (done) notify(done.text, done.warn)
  } async function close(tab = active()) { if (tab.closed || tab.composing || confirming || quitting) return
    confirming = true
    try { await tab.saveTask
      const serial = tab.serial, name = tab.title(), action = !tab.dirty() ? 'discard' : (await ask({
        title: t(`保存对「${name}」的修改？`, `Save changes to “${name}”?`),
        description: t('不保存将丢弃这个文稿中未保存的编辑。',
          'Closing without saving discards the unsaved edits of this document.'),
        primary: t('保存', 'Save'), discard: t('不保存', 'Don’t Save') })).choice
      const saved = action === 'primary' && await save(tab) && !tab.dirty()
      if (!saved && (action !== 'discard' || tab.serial !== serial) || tab.composing || tab.saving()) return
      for (;;) { const list = tabs(), rest = list.filter(item => item !== tab)
        const next = rest[Math.min(list.indexOf(tab), rest.length - 1)] ?? createTab(), current = tab.guard()
        if (tab === active() && next.deferred()) {
          // The neighbor to show next may have lost its file. It leaves, and the one after it is tried.
          if (await next.load().then(() => false, e => isMissing(e) || Promise.reject(e))) { discard(next)
            continue }; if (!current() || tab.saving() || list !== tabs() || next.deferred()) return
        }; batch(() => { tabs.set(rest.length ? rest : [next]); if (tab === active()) activate(next) }); break
      }; const path = tab.path(); tab.dispose()
      if (path) closed.update(list => [path, ...list.filter(item => item !== path)].slice(0, 20)); remember()
      await tab.checkpoint(true) } finally { confirming = false } } async function quit() {
    if (quitting) return; if (confirming || !ready() || active().composing) return Application.cancelQuitRequest()
    quitting = true
    try {
      const list = tabs(), serials = list.map(tab => tab.serial); await Promise.all(list.map(tab => tab.saveTask))
      await Promise.all(list.filter(tab => tab.dirty()).map(tab => tab.checkpoint()))
      await Promise.all([remember(true), persistPreferences()])
      if (list !== tabs() || list.some((tab, i) => tab.serial !== serials[i] || tab.composing || tab.saving()))
        throw Error(t('文档仍在修改，请稍后再退出。', 'A document changed during quit. Try again.')); Application.quit()
    } catch (e) { fail(e); Application.cancelQuitRequest()
    } finally { quitting = false } }; function edit(command: RichCommand) { const editor = active().editor()
    if (editor && !active().composing && editor.run(command)) editor.focus()
  }; function paragraph() { const editor = active().editor(), found = editor?.findParentNode('paragraph') as {
      pos: number; depth: number; node: RichNodeJSON } | null
    if (!editor || !found || found.depth !== 1) return; const blocks = editor.doc.content ?? []
    let pos = 0, index = -1; for (const [i, block] of blocks.entries()) {
      if (pos === found.pos) { index = i; break }; pos += sizeOf(block)
    }; if (index < 0) return; const { anchor = 0, head = 0 } = editor.selection
    return { editor, blocks, index, node: found.node, size: sizeOf(found.node), pos: found.pos,
      offset: head - found.pos - 1, anchorOffset: anchor - found.pos - 1 }
  }; function moveParagraph(direction: -1 | 1) {
    const current = paragraph(); if (!current) return; const targetIndex = current.index + direction
    if (targetIndex < 0 || targetIndex >= current.blocks.length) return
    const target = direction < 0 ? current.pos - sizeOf(current.blocks[targetIndex]) :
      current.pos + current.size + sizeOf(current.blocks[targetIndex])
    const start = direction < 0 ? target : target - current.size
    const head = Math.max(1, start + 1 + current.offset), anchor = Math.max(1, start + 1 + current.anchorOffset)
    edit(chain([cut({ from: current.pos, to: current.pos + current.size }, target),
      setTextSelection(anchor, head)])) }; function duplicateParagraph() {
    const current = paragraph(); if (!current) return; const start = current.pos + current.size
    edit(chain([insertContentAt(start, current.node), setTextSelection(start + 1 + current.anchorOffset,
      start + 1 + current.offset)])) }; const zoomIn = () => configure({ fontSize: prefs().fontSize + 1 })
  const zoomOut = () => configure({ fontSize: prefs().fontSize - 1 })
  const zoomReset = () => configure({ fontSize: 17 }); function link(href: string) {
    const editor = active().editor(), url = href.trim(), at = editor?.selection, bare = at?.head === at?.anchor
    if (!editor || editor.composing) return
    if (/[\u0000-\u001F]/.test(url) || /^[a-z][a-z0-9+.-]*:/i.test(url) && !/^(https?:|mailto:)/i.test(url))
      throw Error(t('请输入网页、邮件或本地相对地址', 'Enter a web, email or relative address'))
    const mark = url ? setLink({ href: url }) : unsetLink(), marks = [{ type: 'link', attrs: { href: url } }]
    if (url && bare && !editor.isActive('link')) editor.insertContent({ type: 'text', text: url, marks })
    else editor.run(bare ? chain([extendMarkRange('link'), mark]) : mark); showPanel(null)
  }; function range() { const { anchor = 0, head = 0 } = active().editor()?.selection ?? {}
    return { from: Math.min(anchor, head), to: Math.max(anchor, head) } } async function copy(text: string) {
    if (await system.copy(text) === 'failed') throw Error(t('无法写入剪贴板', 'Clipboard unavailable'))
  } // The Markdown of the selection, empty without one.
  async function selected() { const v = active().view(), { from, to } = range()
    return v.kind === 'source' ? await v.ref?.selectedText() ?? '' : v.doc.slice(from, to)
  } async function copyMarkdown() { const tab = active()
    await copy(await selected() || tab.snapshot()); notify(t('已复制为 Markdown', 'Copied as Markdown'))
  } // Documents as one block for an assistant: the selection or the document, a file, or the Markdown of a
  // folder. Text that is open and edited stands in for what the disk still holds. Nothing leaves the machine.
  async function copyAiContext(target?: Target) { const tab = active(), root = target?.path ?? ''
    const edited = new Map(tabs().filter(doc => doc.dirty() && doc.path())
      .map(doc => [doc.path(), doc.snapshot()] as const)), part = target ? '' : await selected()
    const found = target?.directory ? await collectMarkdown(root, edited) : target ?
      [{ path: root, text: edited.get(root) ?? (await readDocument(root)).source }] :
      [{ path: (tab.path() ? '' : '.md') + (part ? t('（选区）', ' (selection)') : ''), text: part || tab.snapshot() }]
    const inside = (path: string) => path.slice(root.length).replace(/^[\\/]/, '').replace(/\\/g, '/')
    const files = found.filter(file => file.text.trim()).map(({ path, text }) => ({ text,
      name: !target ? tab.title() + path : target.directory ? inside(path) : basename(path) }))
    if (!files.length) return notify(t('没有可复制的 Markdown 内容', 'No Markdown to copy'))
    const bundle = contextBundle(files), tokens = Math.ceil(bundle.length / 3.5).toLocaleString('en-US')
    const cut = 'partial' in found && found.partial ? t('（已达上限，仅含部分文件）', ' (limits reached, partial)') : ''
    await copy(bundle); notify(t(`已复制 AI 上下文：${files.length} 个文件，约 ${tokens} tokens${cut}`,
      `Copied AI context: ${files.length} ${files.length > 1 ? 'files' : 'file'}, ~${tokens} tokens${cut}`))
  } // The system's own edits from the menu TypeDown draws, in the document, which takes the focus back first.
  function perform(role: EditRole) { const v = active().view(), own = { undo, redo, selectAll }[role as 'undo']
    v.ref?.focus(); if (v.kind === 'source') return v.ref?.run(role)
    if (own) v.doc.editor.run(own()); else setTimeout(() => system.perform(role), 40)
  } async function pastePlain() {
    const tab = active(), v = tab.view(), text = (await Clipboard.readText()).replace(/\r\n?/g, '\n')
    const flat = text.trim(); if (!flat || tab.closed || tab.composing || v !== tab.view()) return
    if (v.kind === 'source') return v.ref?.insert(text)
    const editor = v.doc.editor, code = editor.isActive('codeBlock'), cell = editor.isActive('table')
    editor.insertContent(code ? text : flat.replace(cell ? /\s*\n\s*/g : /\n{2,}/g, cell ? ' ' : '\n'))
  }; function spacing() { const tab = active(), editor = tab.editor(), { from, to } = range()
    if (!editor || tab.composing) return
    const count = spaceCjk(editor, from === to ? undefined : { from, to })
    notify(count ? t(`已添加 ${count} 处间距`, `Spaces added: ${count}`) : t('没有需要添加的间距', 'No spacing needed'))
  } async function reveal(hit: Hit, query: string) { const shown = active(); await open(hit.path)
    const tab = active(), v = tab.view(), text = tab.snapshot().replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
    const fold = text.toLowerCase(), needle = query.toLowerCase()
    const found = fold.indexOf(needle, text.split('\n').slice(0, hit.line).join('\n').length)
    const at = found < 0 ? fold.lastIndexOf(needle) : found
    if (at < 0 || tab.path() !== normalize(hit.path)) return
    const pos = v.kind === 'source' ? at : mapCaret(tab.refresh(), text, at, false)
    const { from, to } = v.kind === 'source' ? { from: at, to: at + query.length } :
      findMatches(tab.refresh(), query).find(r => r.to > pos) ?? { from: pos, to: pos }
    tab.jump(from, to); if (tab !== shown) tab.reveal = [from, to] } async function image(list?: Picture[]) {
    const tab = active(), stop = () => tab.closed || tab.composing || active() !== tab
    list ??= await Promise.all((await Picker.pickFiles({ multiple: true, limit: 16, maxSize: 8 << 20,
      filters: [{ name: t('图片', 'Images'), extensions: ['png', 'jpg', 'jpeg'] }] }))
      .map(async f => ({ name: f.name, data: new Uint8Array(await f.file?.arrayBuffer() ?? []) })))
    if (!list.length || stop()) return
    if (!tab.path()) notify(t('请先保存文稿，图片将存入它旁边的 assets 文件夹',
      'Save first: pictures go into assets beside the document'))
    if (!tab.path() && !await save(tab) || stop()) return; for (const { name, data } of list) {
      const src = await importImage(tab.path(), data, name), v = tab.view(); if (stop()) return
      if (v.kind === 'source') v.ref?.insert(`![](${src})`)
      else v.doc.editor.insertContent({ type: 'image', attrs: { src } })
    } } async function drop(uris: string[], files: Picture[] = []) {
    const paths = uris.map(uri => fileURLToPath(uri)); await receive(paths)
    await image([...files, ...paths.filter(p => /\.(?:png|jpe?g)$/i.test(p)).map(data => ({ name: '', data }))])
  }; function footnote() { const tab = active(), editor = tab.editor(), head = editor?.selection.head ?? 0
    if (!editor || tab.composing) return
    const { runs, flat } = tab.refresh(), at = resolve(editor, head)
    const own = at.parent === 'codeBlock' && /^\[\^[^\]\n]+\]/.exec(editor.textBetween(at.start, at.end))?.[0]
    const back = own && runs.find(run => !run.code && run.text.includes(own))
    if (own || at.parent === 'codeBlock') return back && tab.jump(back.pos + back.text.indexOf(own) + own.length)
    let n = 1; while (flat.includes(`[^${n}]`)) n++
    const note = { type: 'codeBlock', attrs: { language: 'markdown' },
      content: [{ type: 'text', text: `[^${n}]: ` }] }
    if (editor.run(chain([insertContentAt(resolve(editor, 0).end, note),
      insertContentAt(head, { type: 'text', text: `[^${n}]` })]))) tab.jump(resolve(editor, 0).end - 1)
  }; function align(value: string) { const editor = active().editor(), cells: number[] = []
    const find = (name: string) => editor?.findParentNode(name) as { pos: number; start: number } | null
    const table = find('table'), cell = find('tableCell') ?? find('tableHeader')
    if (!editor || !table || !cell) return
    for (let row = table.start; row < resolve(editor, table.start).end; row = resolve(editor, row + 1).end + 1) {
      let at = row + 1
      for (let i = resolve(editor, cell.pos).index; i > 0; i--) at = resolve(editor, at + 1).end + 1
      cells.push(at + 1) }; edit(chain(cells.map(pos => setNodeAttribute(pos, 'textAlign', value))))
  } // How the text of the caret's column lines up, as its cell says.
  function alignment() { const { textAlign } = (active().editor()?.getAttributes('paragraph') ?? {}) as {
    textAlign?: string }; return textAlign === 'center' || textAlign === 'right' ? textAlign : 'left'
  } // What the tree's menu does. A name is asked for in a card that stays open until the disk takes the name.
  async function createIn(dir: string, directory = false) { let made = ''
    const { choice } = await ask({ title: directory ? t('新建文件夹', 'New Folder') : t('新建文稿', 'New Note'),
      description: dir, primary: t('创建', 'Create'), input: '',
      placeholder: directory ? t('文件夹名称', 'Folder name') : t('文稿名称', 'Note name'),
      act: async name => { made = await createEntry(dir, name, directory) } })
    if (choice !== 'primary' || !made) return
    await browse(dir); batch(() => { chosen.set(made); revealed.set(made) }); if (!directory) await open(made)
  } // Whatever is open from a renamed entry follows it: tabs, drafts, the lists of the session and its versions.
  async function rename(target: Target) { const from = target.path, old = basename(from); let to = ''
    const within = () => tabs().filter(tab => under(tab.path(), from))
    const { choice } = await ask({ title: t(`重命名「${old}」`, `Rename “${old}”`), primary: t('重命名', 'Rename'),
      input: old, stem: target.directory ? old.length : old.length - extname(old).length, act: async name => {
        await Promise.all(within().map(tab => tab.saveTask)); to = await renameEntry(from, name) } })
    if (choice !== 'primary' || !to || to === from) return
    const swap = (path: string) => under(path, from) ? to + path.slice(from.length) : path
    for (const tab of within()) { const next = swap(tab.path())
      owner(tab.mode())?.doc.setPath(next); tab.path.set(next); if (tab.dirty()) invoke(() => tab.checkpoint()) }
    batch(() => { for (const list of [recent, closed, recentFolders]) list.update(all => all.map(swap))
      folders.set(new Map([...folders()].filter(([dir]) => !under(dir, from)))) })
    invoke(() => carry(from, to, target.directory)); await browse(parentPath(to))
    batch(() => { chosen.set(to); revealed.set(to) }); remember()
  } // The saved versions of a file are kept under its path, so they move with it. Those of the files in a
  // renamed folder are looked for one by one, within bounds.
  async function carry(from: string, to: string, directory: boolean) {
    if (!directory) return moveVersions(from, to); const queue = [to]
    for (let seen = 0; queue.length && seen < 64; seen++)
      for (const e of await listFolder(queue.shift()!).catch((): Entry[] => []))
        if (e.directory) queue.push(e.path); else await moveVersions(from + e.path.slice(to.length), e.path)
  } async function trash(target: Target) { const { path, directory } = target, name = basename(path)
    const bin = mac ? t('废纸篓', 'Trash') : windows ? t('回收站', 'Recycle Bin') : t('回收站', 'Trash')
    const within = () => tabs().filter(tab => under(tab.path(), path)), edited = within().some(tab => tab.dirty())
    const note = (directory ? t('文件夹及其中的全部内容都会移走', 'The folder goes with everything in it') :
      t('文稿会从文件夹中移走', 'The note leaves its folder')) +
      t(`，之后可从${bin}恢复。`, `. It can be restored from the ${bin}.`) +
      (edited ? t('未保存的编辑会留作未命名草稿。', ' Unsaved edits stay as an untitled draft.') : '')
    const sure = await confirm(t(`将「${name}」移到${bin}？`, `Move “${name}” to the ${bin}?`), note,
      t(`移到${bin}`, `Move to ${bin}`)); if (!sure) return
    await Promise.all(within().map(tab => tab.saveTask)); await system.trash(path)
    for (const tab of within()) if (tab.dirty()) detach(tab); else await close(tab)
    batch(() => { folders.set(new Map([...folders()].filter(([dir]) => !under(dir, path))))
      if (under(chosen() ?? '', path)) chosen.set(null) }); forget(path)
    await browse(parentPath(path)).catch(fail)
    notify(t(`已将「${name}」移到${bin}`, `Moved “${name}” to the ${bin}`))
  } // An edited document whose file is gone keeps its text as an untitled draft.
  function detach(tab: Tab) {
    owner(tab.mode())?.doc.setPath(''); Object.assign(tab, { stamp: undefined, saved: null })
    batch(() => { tab.path.set(''); tab.conflict.set(false); tab.gone.set(false); tab.dirty.set(true) })
    invoke(() => tab.checkpoint()); remember()
  } async function copyPath(path: string) { await copy(path); notify(t('已复制路径', 'Path copied'))
  }; return { active, tabs, side, focus, typewriter, settings, slash, editing, panel, toast, recent, folder, folders,
    tree, recentFolders, chosen, revealed, confirmDialog, problem, menuState, versions, comparison, ready, finder,
    notify, fail, invoke, start, newTab: () => add(createTab(), false), activate, cycle, open, reopen, receive,
    browse, showPanel, showSettings, openFolder, closeFolder, chooseFolder, showSide, showMenu, held, answer,
    changed, toggleSource, checkDisk, reload, save, openCopy, compare, exportFile, close, quit, edit, link, zoomIn,
    zoomOut, zoomReset, copy, copyMarkdown, copyAiContext, copyPath, perform, pastePlain, spacing, reveal, image,
    drop, footnote, align, alignment, moveParagraph, duplicateParagraph, createIn, rename, trash, detach,
    revealInFolder: (path: string) => system.reveal(path) }
}; export const w = createWorkspace()
