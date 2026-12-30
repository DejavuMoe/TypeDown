import { extname, isAbsolute, join, normalize } from 'path'
import process from 'process'; import { fileURLToPath } from 'url'
import { Clipboard, Storage, batch, colorScheme, computed, openUrl, reduceMotion, signal, untracked, windowSize,
  type Bounds, type ClipboardImage, type PasteEvent, type Point, type Signal, type ViewRef } from 'nsh'
import { chain, cut, extendMarkRange, insertContentAt, redo, selectAll, setLink, setNodeAttribute,
  setTextSelection, undo, unsetLink, type EditorRef, type EditorSelection, type RichCommand, type RichEditorRef,
  type RichNodeJSON, type TreeItem } from 'nsh/base'
import { Application, FileDialog, Menu, moveToTrash, revealPath, type OpenFileOptions,
  type OpenFolderOptions } from 'nsh/desktop'
import { activeHeading, activeRichHeading, activeSourceHeading, buildIndex, cancelReach, createFinder, findMatches, gliding, jumpTo, recount, spaceCjk,
  type DocumentIndex, type Extent, type Rest, type Tally } from './analysis'
import { PREFERENCES_IMPORT_LIMIT, configure, exportPreferencesJson, friendlyError, loadPreferences, mac,
  parsePreferencesJson, persistPreferences, prefs, t, windows, type Target } from './commands'
import { PICTURE_BOUNDS, basename, collectMarkdown, createEntry, documentStamp, entryName, entryShown, exists, exportStamp, freeName,
  importImage, inOrder, isConflict, isFolder, isMarkdownFile, isMissing, isOpenable, isTaken, linkExisting, linkOf, listFolder,
  listRecoveries, listVersions, moveEntry, moveVersions, nameOf, openKinds, parentPath, pickSave, pictureFileSize, pictureKinds,
  readBoundedText, readDocument, readVersion, recordVersion, removeRecovery, renameEntry, sameMeta, sameStamp, saveFile,
  stashImage, unfitting, uniqueId, verifyPicture, writeRecovery,
  type Entry, type Hit, type Hits, type Stamp, type Version } from './disk'
import type { Format } from './export'
import type { ExternalExporter } from './external'
import type { UploadFetcher, UploadRunner } from './upload'
import { editorKey, openNext, pageHooks } from './diagram'
import { alike, alive, contentSize, createDocument, decorate, resolve, sizeOf, type MarkdownDocument } from './markdown'
import { log, named } from './log'; import { findReference } from './notes'
import { isTemplate, type TemplateId } from './themes'; import { headingOf } from './toc'
import { footprint, weigh } from './weight'
type Rich = { kind: 'rich'; doc: MarkdownDocument; ref?: RichEditorRef; extent?: Extent }
// `middle` is where the text in the middle of the source view starts, once it was scrolled.
type Source = { kind: 'source'; ref?: EditorRef; selections?: EditorSelection[]; previous?: Rich; original: string
  text: string; initial: string; start: number; previousOffset: number; bom: string; eol: string; middle?: number
  tally?: Tally }
type Timer = ReturnType<typeof setTimeout>; type Choice = 'primary' | 'discard' | 'cancel'
type Panel = 'open' | 'commands' | 'search' | 'versions' | 'compare' | 'link' | 'move' | 'exportOther' | null
// The pages of Preferences, which take the window's place while they are open.
export type Section = 'general' | 'appearance' | 'images' | 'export' | 'shortcuts' | 'updates' | 'about'
// A `/` typed at the start of a line, with what follows it: the blocks it offers are being chosen from.
export type Slash = { query: string; from: number; to: number }
// A question TypeDown asks in a card of its own. With `input` it asks for a name, and `act` runs on the
// answer while the card stays open, so a refused name can be corrected in place.
// With `template` it is the Export sheet: the four templates to choose from, the one named marked, and the answer's
// value the one chosen.
export type Ask = { title: string; description?: string; primary: string; discard?: string; input?: string
  placeholder?: string; stem?: number; template?: TemplateId; exportFormat?: 'pdf' | 'png' | 'html'
  act?: (value: string) => unknown }
export type MenuState = { kind: 'main' | 'table' | 'file' | 'outline' | 'open'; at: ViewRef | Point | Bounds
  target?: Target }
// A note or a folder being named in its row of the tree, before it exists, with the name it is offered.
export type Naming = { dir: string; directory: boolean; name: string }
// What is said for a moment at the window's bottom right, and the one thing that can still be done about it. What
// must not be missed stays until it is closed.
export type Toast = { text: string; warning: boolean; action?: { label: string; run: () => unknown }; stay?: boolean }
// An ongoing background task (such as exporting), kept in its own slot so transient notices never clobber it.
export type BusyTask = { text: string; progress?: number; action?: { label: string; run: () => unknown } }
// A link shown under the pointer, to be copied or opened, when it is not followed at once.
export type Peek = { href: string; at?: Point }
// Where the reader was before a jump: the caret, the text in the middle of the page and how long the document was.
// Keeps only `tabId` and `path` (never a strong `Tab` reference) so closed tabs can be garbage-collected immediately.
type Place = { tabId: string; path: string; kind: Mode['kind']; from: number; to: number; seen: number; size: number }
// Where a document was left: what the session keeps of a place, as numbers alone.
type Left = Omit<Place, 'tabId' | 'path'>
const PLACES = 64, ARRIVES = 3000
const leftAt = (value: unknown): Left | undefined => { if (!Array.isArray(value) || value.length !== 5 ||
  !value.every(n => Number.isSafeInteger(n) && n >= 0)) return
  const [from, to, seen, size, source] = value as number[]; return { kind: source ? 'source' : 'rich', from, to, seen, size } }
export type EditRole = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'
type Picture = { name: string; data: Uint8Array | string }; export type Mode = Rich | Source
export type Tab = ReturnType<typeof createTab>; export type Workspace = ReturnType<typeof createWorkspace>
// While a window turns to being read in only, what the cards of its page still hold is taken in before it is shut.
let taking = false
const owner = (view?: Mode) => view?.kind === 'rich' ? view : view?.previous
const rich = (text: string, path: string, locked?: () => boolean): Rich =>
  ({ kind: 'rich', doc: createDocument(text, path, false, locked) })
// An error of opening a file carries the file, which is named when the error is told.
const unopened = (error: unknown, path: string) => Object.assign(error instanceof Error ? error :
  Error(String(error)), { unopened: path })
const tooMuch = () => Object.assign(Error('More than the page can hold.'), { code: 'ERR_TOO_MUCH' })
// An editor is given back only once no view shows it: a view still on screen lets go of it as it unmounts, and the
// document is disposed after that, never under a native view that may still lay it out or draw it.
function release(view?: Mode) {
  const old = owner(view); if (!old) return; let tries = 0
  const free = () => { if (!old.ref) old.doc.dispose(); else if (++tries < 40) setTimeout(free, 50) }
  if (old.ref) queueMicrotask(free); else old.doc.dispose()
}; function mapCaret(index: DocumentIndex, source: string, pos: number, toSource: boolean,
  blanks: ReturnType<MarkdownDocument['blanks']>) {
  // An empty line of the page is two in the file, and is found by its place: there is no text in it to look for.
  const blank = blanks.findLast(b => toSource ? b.pos === pos : b.at <= pos)
  const end = toSource ? -1 : source.indexOf('\n', pos)
  if (blank && (toSource || !source.slice(blank.at, end < 0 ? undefined : end).trim())) return toSource ? blank.at : blank.pos
  let cursor = 0, best = toSource ? 0 : 1; for (const run of index.runs) {
    let at = run.pos; for (const { text = '' } of run.nodes ?? [run]) {
      const found = source.indexOf(text, cursor), from = toSource ? at : found
      if (found >= 0 && found <= cursor + 4096) { if (from > pos) return best
      best = (toSource ? found : at) + Math.min(pos - from, text.length); cursor = found + text.length
      } at += text.length
    } }; return best
} // How far down the page the line at a place is, and the page scrolled so that it is as far down the window as it was,
// once what changed above it is laid out.
const lineAt = (editor: MarkdownDocument['editor'], pos: number) =>
  (editor.coordsAtPos(pos) as { y: number } | null)?.y ?? null
function keepInPlace(v: Rich, pos: number, y: number, tries = 3) { requestAnimationFrame(() => {
    const ref = v.ref, at = ref && v.extent && v.doc.alive() ? lineAt(v.doc.editor, pos) : null
    if (at != null && Math.abs(at - v.extent!.top - y) >= 1) ref!.setScrollOffset({ x: 0, y: Math.max(0, at - y) })
    else if (ref && tries > 1) keepInPlace(v, pos, y, tries - 1) }) }
// Only what differs is set in the source view, so the caret keeps its place, and the line at its top stays there.
function replaceText(v: Source, old: string) { const { ref, text } = v; if (!ref || old === text) return
  const least = Math.min(old.length, text.length); let from = alike(old, text, least)
  if (/[\ud800-\udbff]/.test(old[from - 1] ?? '')) from--
  let end = alike(old, text, least - from, true); if (/[\udc00-\udfff]/.test(old[old.length - end] ?? '')) end--
  const at = (pos: number) => { const before = old.slice(0, pos)
    return { line: before.split('\n').length - 1, column: pos - before.lastIndexOf('\n') - 1 } }
  const range = { start: at(from), end: at(old.length - end) }, put = text.slice(from, text.length - end)
  const by = put.split('\n').length - 1 - (range.end.line - range.start.line), seen = by ? ref.visibleRange() : undefined
  ref.edit([{ range, text: put }]); seen?.then(({ start }) => {
    if (v.ref === ref && range.end.line <= start.line) ref.revealLineAtTop(start.line + by) }).catch(() => {})
}; export function createTab(pending: string | null | undefined = '', file = '', stamp?: Stamp, id = uniqueId()) {
  const path = signal(file), mode = signal<Mode>(), dirty = signal(false), conflict = signal(false)
  const saving = signal(false), index = signal<DocumentIndex>(), outlineRow = signal(-1), gone = signal(false)
  // The name a draft was given in the title bar, before it has a file.
  const draftName = signal('')
  // A draft begun while the window is only read in is there to be written, so it is left out of that.
  const fresh = signal(!file), locked = () => prefs().reading && !fresh(), shut = () => !taking && untracked(locked)
  // `anchor` is the place a view that was just switched to opens on, in the middle of the page.
  const state = { id, serial: 0, offset: 0, position: 0, composing: false, closed: false, stamp, jumped: 0,
    reveal: undefined as number[] | undefined, anchor: undefined as number | undefined, saved: pending ?? null,
    // Where the document was left, in this session or in the one before, and until when the page may still be on its
    // way there: its caret then says whether the reader went on.
    left: undefined as Left | undefined, sent: undefined as { to: number; until: number } | undefined,
    // Why the document opened in its source and not as a page, until the reader is told.
    unfit: undefined as unknown,
    // What the file was like when it was last looked at, and when a text another program took the place of was kept.
    looked: '', kept: 0,
    saveTask: undefined as Promise<boolean> | undefined,
    autoTimer: undefined as Timer | undefined, recoveryTimer: undefined as Timer | undefined }
  let indexing: Timer | undefined, recovery = Promise.resolve(), stale = true, asleep = false, insisted = false
  let weighed: { source: string | null; bytes: number } | undefined, outlineHold: number | null = null
  let scrolledPos: number | null = null
  let indexedRev = -1, indexedSize = 0, indexedText: string | undefined
  const deferred = () => pending === null
  async function load() { const current = guard(), at = path()
    const data = await readDocument(at).catch(e => { throw unopened(e, at) })
    if (current() && deferred()) [pending, state.saved, state.stamp] = [data.source, data.source, data.stamp]
  }; function guard() {
    const at = path(), { serial, stamp } = state, same = () => serial === state.serial && stamp === state.stamp
    return () => !state.closed && !state.composing && at === path() && same()
  }; const title = () => path() ? basename(path()) : draftName() || t('未命名', 'Untitled')
  // A text file that is not Markdown (code, configuration, a log) is only ever shown as its source.
  const plain = () => !!path() && !isMarkdownFile(path())
  function sourceOf(original: string): Source { const bom = original.startsWith('\uFEFF') ? '\uFEFF' : ''
    const text = original.slice(bom.length).replace(/\r\n?/g, '\n'), eol = /\r\n?|\n/.exec(original)?.[0] ?? '\n'
    return { kind: 'source', original, bom, text, eol, initial: text, start: 0, previousOffset: 0 } }
  // A document is shown as a page. One that would hold the window for seconds opens in its source, unless the reader
  // asked for its page before, and so does one the page refuses: it is never an empty page in its place.
  function show(source: string): Mode { if (plain()) return sourceOf(source)
    const weight = weigh(source); state.unfit = undefined
    if (weight === 'light' || insisted && weight === 'heavy') try { return rich(source, path(), shut)
    } catch (e) { log('no page', named(path()), e); state.unfit = e } else state.unfit = weight
    return sourceOf(source)
  } function view() {
    if (pending === null) throw Error('Document has not loaded.')
    // A document opens with its caret in the first block, so the outline marks that section from the start. One
    // woken from its rest gets back the caret it had.
    if (!mode()) { const first = show(pending ?? ''), left = asleep ? undefined : state.left
      if (first.kind === 'rich') { if (asleep) jumpTo(first.doc.editor, state.position)
        else state.position = first.doc.editor.selection.head ?? 0 }
      asleep = false; pending = undefined; mode.set(first)
      // One that was open when TypeDown was last quit opens where it was left, as a page or in its source.
      if (left) untracked(() => { if (left.kind === 'source' && first.kind === 'rich' && !locked()) changeMode()
        comeBack(left, false) }) } pending = undefined; return mode()!
  }; const editor = (v = view()) => v.kind === 'rich' ? v.doc.editor : null; function snapshot(): string {
    if (pending != null) return pending; const v = view(); if (v.kind === 'rich') return v.doc.snapshot()
    return v.initial === v.text ? v.original : v.bom + v.text.replace(/\n/g, v.eol)
  }; function switchView(v: Mode, offset = 0, anchor?: number) {
    cancelReach(); outlineHold = null; scrolledPos = null; stale = true; state.position = v.kind === 'rich' ? v.doc.editor.selection.head ?? 0 : v.start
    Object.assign(state, { offset, anchor }); batch(() => { mode.set(v); refresh() })
  } // The other view opens on what this one showed: the text in the middle of the page stays in its middle, and a
  // page at its top stays there.
  function changeMode() { const v = view(); if (state.composing || plain()) return; if (v.kind === 'rich') {
      if (v.doc.syntax.shown()) { v.doc.syntax.settle(); stale = true }
      const original = snapshot(), bom = original.startsWith('\uFEFF') ? '\uFEFF' : '', index = refresh()
      const text = original.slice(bom.length).replace(/\r\n?/g, '\n'), eol = /\r\n?|\n/.exec(original)?.[0] ?? '\n'
      const blanks = v.doc.blanks(), seen = v.extent
      const start = mapCaret(index, text, v.doc.editor.selection.head ?? 0, true, blanks)
      const middle = !v.ref || !seen ? null : seen.top < 1 ? 0 :
        v.doc.editor.posAtCoords({ x: 0, y: seen.top + seen.height / 2 })
      const { words, characters } = index
      return switchView({ kind: 'source', original, bom, text, eol, initial: text, start, previous: v,
        tally: { text, words, characters },
        previousOffset: state.offset }, 0, middle == null ? undefined : mapCaret(index, text, middle, true, blanks))
    }; const previous = v.text === v.initial ? v.previous : undefined, source = previous ? '' : snapshot()
    if (weigh(source) === 'beyond') throw tooMuch()
    const next = previous ?? rich(source, path(), shut); insisted = true
    const head = v.selections?.at(-1)?.head
    const pos = head ? (refresh().lineStarts?.[head.line] ?? 0) + head.column : state.position
    const same = previous && pos === v.start, index = same && v.middle == null ? undefined : buildIndex(next.doc.editor)
    const blanks = next.doc.blanks()
    if (!same) jumpTo(next.doc.editor, mapCaret(index!, v.text, pos, false, blanks))
    const anchor = v.middle == null ? undefined : mapCaret(index!, v.text, v.middle, false, blanks)
    switchView(next, same && anchor == null ? v.previousOffset : 0, anchor); if (!previous) release(v)
  }; function reload(source: string, next: Stamp) {
    const old = mode(); Object.assign(state, { serial: state.serial + 1, saved: source, stamp: next })
    pending = undefined; asleep = false; batch(() => { dirty.set(false); conflict.set(false); gone.set(false) })
    switchView(show(source)); release(old)
  } // Takes in what another program wrote into the file of a clean document. The caret, and what is read in the middle
  // of the page or at the top of the source, stay with their text.
  function renew(source: string, next: Stamp) { const v = mode()
    const known = () => { Object.assign(state, { serial: state.serial + 1, saved: source, stamp: next }); stale = true
      batch(() => { dirty.set(false); conflict.set(false); gone.set(false); if (mode()) refresh() }) }
    if (!v) { pending = source; return known() }
    if (v.kind === 'source') { const { text, bom, eol } = sourceOf(source), old = v.text
      if (v.previous) { release(v); v.previous = undefined }
      Object.assign(v, { original: source, bom, eol, text, initial: text, tally: undefined })
      replaceText(v, old); return known() }
    const { extent, ref } = v, editor = v.doc.editor, seen = !ref || !extent || extent.top < 1 ? null :
      editor.posAtCoords({ x: 0, y: extent.top + extent.height / 2 }), was = seen == null ? null : lineAt(editor, seen)
    const moved = weigh(source) === 'light' ? v.doc.adopt(source) : undefined
    if (moved) { state.position = editor.selection.head ?? 0; known()
      if (was != null) keepInPlace(v, moved(seen!), was - extent!.top)
      return }
    const left = place(); reload(source, next); comeBack(left, false)
  }; function changed() { if (state.closed) return; const v = mode(); if (v?.kind === 'source' && v.previous && v.text !== v.initial) {
       release(v); v.previous = undefined
    }; scrolledPos = null; state.serial++; dirty.set(true); stale = true; clearTimeout(indexing); indexing = setTimeout(refresh, 340)
  } // What was shown or put away around the caret moved the places after it, and is no edit.
  function headingAt(pos: number) {
    const idx = index(), headings = idx?.headings ?? []
    if (!headings.length) return -1
    const v = mode()
    if (!v) return activeHeading(headings, pos)
    if (v.kind === 'rich') {
      if (!v.doc.alive() || (!stale && v.doc.editor.revision === indexedRev)) return activeHeading(headings, pos)
      return activeRichHeading(v.doc.editor, headings, indexedSize, pos)
    }
    if (!stale && v.text === indexedText) return activeHeading(headings, pos)
    return activeSourceHeading(v.text, headings, indexedText?.length ?? idx!.flat.length, pos)
  }
  function shifted() { if (state.closed) return; stale = true; clearTimeout(indexing); indexing = setTimeout(refresh, 340)
  }; function refresh() { clearTimeout(indexing); const v = view()
    if (v.kind === 'rich' && (state.closed || !v.doc.alive())) return index()!
    // A plain text file has lines to count and jump to, and no Markdown headings for the outline.
    if (stale) { const made = v.kind === 'rich' ? buildIndex(v.doc.editor) :
        buildIndex(v.text, v.tally &&= recount(v.text, v.tally))
      if (v.kind === 'rich') { indexedRev = v.doc.editor.revision; indexedSize = contentSize(v.doc.editor); indexedText = undefined }
      else { indexedRev = -1; indexedSize = 0; indexedText = v.text }
      const next = plain() ? { ...made, headings: [] } : made
      batch(() => {
        index.set(next)
        outlineRow.set(activeHeading(next.headings, outlineHold ?? scrolledPos ?? state.position))
      })
    }
    stale = false; return index()!
  }; function select(pos: number) {
    state.position = pos; scrolledPos = null; outlineRow.set(headingAt(outlineHold ?? pos))
  } // Locks the outline row to an atom card's section while the card is open for editing, suppressing scroll updates.
  function holdOutline(pos: number | null) {
    if (pos != null) {
      outlineHold = pos; scrolledPos = pos
      if (stale) refresh()
      outlineRow.set(headingAt(pos))
    } else {
      outlineHold = null
    }
  } // The section being read, where the view is scrolled to: the outline marks it, and the caret stays put. A
  // jump on its way is not followed.
  function follow(pos: number) {
    if (outlineHold == null && !gliding() && Date.now() - state.jumped > 400) {
      scrolledPos = pos; outlineRow.set(headingAt(pos))
    }
  } // With `glide` the view scrolls there in one smooth motion and rests with the place at that part of it.
  function jump(from: number, to = from, focus = true, glide?: Rest) {
    const v = view(); if (state.composing) return; if (focus) v.ref?.focus()
    jumpTo(editor() ?? refresh(), from, to, v.ref, () => v.kind === 'rich' ? v.extent : undefined, glide)
    outlineHold = null; scrolledPos = null; state.jumped = Date.now(); select(to)
  } // The caret and what the page shows, to come back to. The Markdown shown around the caret is put away first, so
  // the places are those of the document itself.
  function place(settle = true) { const v = view()
    if (v.kind === 'source') { const { anchor, head } = v.selections?.at(-1) ?? {}, starts = refresh().lineStarts ?? []
      const at = (p?: { line: number; column: number }) => p ? (starts[p.line] ?? 0) + p.column : state.position
      return { kind: v.kind, from: at(anchor), to: at(head), seen: v.middle ?? at(head), size: v.text.length } }
    if (settle && v.doc.syntax.shown()) { v.doc.syntax.settle(); stale = true; refresh() }
    const editor = v.doc.editor, { anchor = 0, head = 0 } = editor.selection, { top, height } = v.extent ?? {}
    const seen = v.ref && top != null ? editor.posAtCoords({ x: 0, y: top + height! / 2 }) : null
    return { kind: v.kind, from: anchor, to: head, seen: seen ?? head, size: contentSize(editor) }
  } // Places left in this view are carried along by what was written since: those past the caret, where the writing
  // was, by as much as the document grew. It is done before each jump, while the caret is still there.
  function carryPlaces(list: Place[]) { const v = mode(); if (!v) return
    const size = v.kind === 'rich' ? contentSize(v.doc.editor) : v.text.length
    const at = v.kind === 'rich' ? v.doc.editor.selection.head ?? 0 : state.position
    for (const p of list) if (p.kind === v.kind && p.size !== size) { const by = size - p.size; p.size = size
      for (const key of ['from', 'to', 'seen'] as const) if (p[key] > at) p[key] = Math.max(at, p[key] + by) }
  } // Back at a place. One left in the other view is found in this one. In a document just switched to, the page
  // opens there.
  function comeBack(p: Left, shown: boolean) { const v = view(); if (state.composing) return
    if (v.kind === 'rich' && v.doc.syntax.shown()) { v.doc.syntax.settle(); stale = true }
    const index = refresh(), size = v.kind === 'rich' ? contentSize(v.doc.editor) : v.text.length
    let map = (pos: number) => pos
    if (p.kind !== v.kind) { const text = v.kind === 'source' ? v.text : snapshot().replace(/^\ufeff/, '')
        .replace(/\r\n?/g, '\n')
      // No page is made only to find a place in one that takes seconds: it is as far down the source as it was there.
      if (v.kind === 'source' && weigh(text) !== 'light') map = pos => Math.round(pos * size / Math.max(1, p.size))
      else { const other = v.kind === 'source' ? rich(text, path()) : undefined
        const runs = other ? buildIndex(other.doc.editor) : index, page = other ?? (v as Rich), blanks = page.doc.blanks()
        other?.doc.dispose(); map = pos => mapCaret(runs, text, pos, v.kind === 'source', blanks) } }
    const [from, to, seen] = [p.from, p.to, p.seen].map(pos => Math.max(0, Math.min(size, map(pos))))
    if (shown) v.ref?.focus()
    jumpTo(editor() ?? index, from, to, shown ? v.ref : undefined, () => v.kind === 'rich' ? v.extent : undefined,
      'center', seen)
    if (!shown) { state.anchor = seen; if (v.kind === 'source') v.selections = undefined }
    outlineHold = null; scrolledPos = null; state.jumped = Date.now(); select(to); if (shown) return
    state.left = { kind: v.kind, from, to, seen, size }; state.sent = { to, until: Date.now() + ARRIVES }
  } // Where the document is being read or was left, for the session. It is told without waking or changing it. A page on
  // its way to a place shows others until it is there, so that place is the one told.
  function whereabouts() { const v = mode(); if (!v?.ref) return state.left
    const p = place(false), bare = v.kind === 'rich' && v.doc.syntax.shown() ? v.doc.syntax.bare : undefined
    if (state.sent && Date.now() < state.sent.until && p.to === state.sent.to) return state.left
    state.sent = undefined; if (bare) for (const key of ['from', 'to', 'seen', 'size'] as const) p[key] = bare(p[key])
    return state.left = p
  }; function checkpoint(clear = false) {
    clearTimeout(state.recoveryTimer); return recovery = recovery.catch(() => {}).then(async () => {
      const source = clear || state.closed || !dirty() ? undefined : snapshot(), name = draftName()
      if (source != null && (conflict() || source !== state.saved))
        return writeRecovery({ id, path: path(), source, stamp: state.stamp, ...name && !path() ? { name } : {} })
      if (source != null) dirty.set(false); return removeRecovery(id) }) }
  // A clean document out of sight gives its editor back. Its text, caret, scrolling and outline stay, and the
  // editor is made again from the text when the document is shown; its history of edits goes with it. A clean
  // document left in Source Mode releases its retained `previous` RichEditorSession while staying in Source Mode.
  function hibernate() { const v = mode()
    if (!v || state.closed || state.composing || dirty() || conflict() || saving() || state.saveTask) return false
    if (v.kind === 'source') {
      if (!v.previous || v.ref || v.previous.ref) return false
      const prev = v.previous; v.previous = undefined; release(prev); return true
    }
    if (v.ref) return false
    outlineHold = null; scrolledPos = null; indexedRev = -1; indexedSize = 0; indexedText = undefined
    pending = v.doc.snapshot(); asleep = true; stale = true; mode.set(undefined); release(v); return true
  } // What its live editor takes, told from the file: what was typed since adds little to it, and it is weighed once.
  function takes() { if (!owner(mode())) return 0; const source = state.saved
    if (weighed?.source !== source) weighed = { source, bytes: footprint(source ?? '') }
    return weighed!.bytes
  }; function dispose() {
    state.closed = true; for (const timer of [indexing, state.autoTimer, state.recoveryTimer]) clearTimeout(timer)
    const old = mode()
    pending = undefined; state.saved = null; weighed = undefined
    state.unfit = undefined; state.reveal = undefined; state.sent = undefined
    outlineHold = null; scrolledPos = null; indexedRev = -1; indexedSize = 0; indexedText = undefined
    batch(() => { mode.set(undefined); index.set(undefined) })
    release(old)
  }; return Object.assign(state, { path, mode, dirty, conflict, gone, saving, index, outlineRow, draftName, fresh, locked,
    deferred, load, guard, title, view, editor, snapshot, changeMode, reload, changed, refresh, select, holdOutline, follow, jump, place, carryPlaces, comeBack, whereabouts,
    checkpoint, hibernate, takes, renew, shifted, asleep: () => asleep, plain, dispose })
} // What stands in front while no document is open. It is in no list and counts as closed from the start, and its text is
// a source without an editor, so whatever asks for the document in front finds one that nothing can be written in, and
// that is never saved, kept or drawn.
export function nobody() { const tab = createTab()
  tab.mode.set({ kind: 'source', original: '', text: '', initial: '', start: 0, previousOffset: 0, bom: '', eol: '\n' })
  tab.closed = true; return tab
}; const paths = (value: unknown, most = 32): string[] =>
  Array.isArray(value) ? value.filter(v => typeof v === 'string' && isAbsolute(v)).slice(0, most) : []
const parse = (json: string | null) => { try { return JSON.parse(json || '{}') ?? {} } catch { return {} } }
const unescape = (text: string) => { try { return decodeURIComponent(text) } catch { return text } }
// Whether a path is the entry itself or lies inside it. Only Windows reads a backslash as a separator.
const slash = process.platform === 'windows' ? /^[\\/]/ : /^\//
export function under(path: string, entry: string) { const base = entry.replace(/[\\/]$/, '')
  return path === entry || path.startsWith(base) && slash.test(path.slice(base.length)) }
// How an open document stands, the more pressing the higher: 1 with nothing to be done, 2 with edits that are not saved,
// 3 when its file was changed or removed by another program and the two do not match any more.
export const standing = (tab: Tab) => tab.conflict() ? 3 : tab.dirty() ? 2 : 1
// Whether an entry can go into a folder: neither the one it is in, nor itself, nor one inside it.
export const fits = (path: string, dir: string) => dir !== parentPath(path) && !under(dir, path)
export type DisplayTitle = { parent: string; name: string; label: string }
export const GENERIC_BASENAME = /^(?:_?index|readme)\.(?:md|markdown|mdx)$/i
export const isGenericBasename = (name: string) => GENERIC_BASENAME.test(name)
export function splitDisplayPath(path: string, collide = false): DisplayTitle {
  const name = basename(path)
  if (!path || (!collide && !isGenericBasename(name))) return { parent: '', name, label: name }
  const dir = parentPath(path), parent = dir && dir !== path ? nameOf(dir) : ''
  return parent ? { parent, name, label: `${parent} / ${name}` } : { parent: '', name, label: name }
}
const desktop = { trash: moveToTrash as (path: string) => Promise<unknown>,
  reveal: revealPath as (path: string) => Promise<unknown>, perform: (role: EditRole) => Menu.perform(role),
  copy: (text: string): Promise<string> => Clipboard.writeText(text),
  readClipboard: (): Promise<string> => Clipboard.readText(),
  hasClipboardText: (): Promise<boolean> => Clipboard.hasText(),
  readClipboardImage: (): Promise<ClipboardImage | null> => Clipboard.readImage(),
  readClipboardFiles: (): Promise<string[]> => Clipboard.readFiles(),
  readImageBytes: async (url: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(url)).arrayBuffer()),
  browse: (url: string): Promise<{ opened: boolean }> => openUrl(url),
  pickFiles: (options: OpenFileOptions) => FileDialog.openFiles(options),
  pickFolder: (options: OpenFolderOptions) => FileDialog.openFolder(options) }
// Returns a trimmed URL or relative link suitable for Ctrl/Cmd+K auto-fill from the clipboard, or '' for ordinary
// prose, multi-line text, or disallowed schemes (#146).
export function clipboardUrl(raw: string): string {
  const url = raw.trim()
  if (!url || url.length > 2048 || /[\s\u0000-\u001F\u007F<>]/.test(url)) return ''
  if (/^https?:\/\/[^\s/<>][^\s<>]*$/i.test(url)) return url
  if (/^mailto:[^\s<>@]+@[^\s<>@]+$/i.test(url)) return url
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return ''
  if (/^(?:\.\.?\/|\/(?!\/)|#(?=\S))[^\s<>]+$/.test(url)) return url
  if (/^[^\s<>]+\.(?:md|markdown|mdx|html?|pdf|txt|png|jpe?g|gif|webp|bmp|svg|tiff?)(?:[?#][^\s<>]*)?$/i.test(url)) return url
  return ''
}
function inSourceCodeFence(lines: string[], targetLine: number): boolean {
  let fence = ''
  for (let i = 0; i <= targetLine && i < lines.length; i++) {
    const line = lines[i], m = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      if (i === targetLine) return true
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = ''
      continue
    }
    if (m) { fence = m[1]; if (i === targetLine) return true }
  }
  return false
}
export type Comparison = { before: string; after: string; label: string; relative?: string; fromVersions?: boolean
  versionId?: string }
export type ReturnOrigin = { kind: 'export'; format: 'pdf' | 'png' | 'html' } | { kind: 'exportOther' }
export type VersionsOrigin = { section: Section; returnOrigin: ReturnOrigin | null }
export type PanelSession = { kind: Signal<Exclude<Panel, null | 'link'>> }
export function relativeTime(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp)
  if (diff < 45_000) return t('刚刚', 'Just now')
  const mins = Math.floor(diff / 60_000)
  if (mins < 60) return t(`${mins} 分钟前`, `${mins} min ago`)
  const dNow = new Date(now), dThen = new Date(timestamp)
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const dayDiff = Math.round((startOfDay(dNow) - startOfDay(dThen)) / 86_400_000)
  if (dayDiff <= 0) {
    const hrs = Math.max(1, Math.floor(diff / 3_600_000))
    return t(`${hrs} 小时前`, `${hrs} hr ago`)
  }
  if (dayDiff === 1) return t('昨天', 'Yesterday')
  if (dayDiff < 7) return t(`${dayDiff} 天前`, `${dayDiff}d ago`)
  if (dayDiff < 30) {
    const wks = Math.max(1, Math.floor(dayDiff / 7))
    return t(`${wks} 周前`, `${wks} wk ago`)
  }
  if (dayDiff < 365) {
    const mos = Math.max(1, Math.floor(dayDiff / 30))
    return t(`${mos} 个月前`, `${mos} mo ago`)
  }
  const yrs = Math.max(1, Math.floor(dayDiff / 365))
  return t(`${yrs} 年前`, `${yrs} yr ago`)
}
// How much the live editors of the documents out of sight may take together. Those shown last keep theirs, and their
// history of edits with it, as long as there is room: some twenty notes of 9 KiB, while a document of many tables or of
// a few hundred KiB rests as soon as another is shown. The script engine has 256 MB for everything.
export const AWAKE = { bytes: 48 << 20 }
// How long a file another program wrote must have stood still before it is read, in milliseconds.
export const SETTLES = { after: 1000 }
// Below this width the outline gives the page its room, and comes back only when asked for.
export const NARROW = 980
export function createWorkspace(own: Partial<typeof desktop> = {}, stash: typeof stashImage = stashImage,
  uploadRunner?: UploadRunner, uploadFetcher?: UploadFetcher) {
  const system = { ...desktop, ...own }
  const first = createTab(), active = signal(first), tabs = signal([first]), typewriter = signal(false)
  // No document is in front: the last one was closed, or none was open when TypeDown was left. A new one is made only
  // when it is asked for.
  const none = nobody(), vacant = () => active() === none
  const focus = signal(false), settings = signal<Section | null>(null), peek = signal(false)
  const editing = signal(false), panel = signal<Panel>(null), recent = signal<string[]>([]), ready = signal(false)
  const slash = signal<Slash>(); let section: Section = 'general'
  const toast = signal<Toast>(), busyTask = signal<BusyTask>(), versions = signal<Version[]>([])
  const closed = signal<string[]>([]); const folder = signal(''), folders = signal(new Map<string, Entry[]>())
  const recentFolders = signal<string[]>([]), chosen = signal<string | null>(null), revealed = signal('')
  // The folders of the tree that stand open, which are open again the next time.
  const expanded = signal<string[]>([])
  const comparison = signal<Comparison>()
  const selectedVersionId = signal('')
  const folderSearch = { query: signal(''), hits: signal<Hits>([]) }
  const returnOrigin = signal<ReturnOrigin | null>(null)
  const versionsOrigin = signal<VersionsOrigin | null>(null)
  const panelByKey = signal(false)
  const panelSession = signal<PanelSession>()
  function setPanel(next: Panel, keepHistory = false) {
    panel.set(next)
    if (!next || next === 'link') { panelSession.set(undefined); return }
    const cur = untracked(panelSession)
    if (keepHistory && cur && (cur.kind() === 'versions' || cur.kind() === 'compare')) {
      cur.kind.set(next)
      return
    }
    panelSession.set({ kind: signal(next) })
  }
  let menuClosedAt = 0
  const confirmDialog = signal<Ask>(), problem = signal(''), menuState = signal<MenuState>()
  // Why the disk refused the name typed in the tree, shown under the folder's name until it is typed again.
  // `placing` is the entry a folder is being chosen for.
  const placing = signal<Target>(), naming = signal<Naming>(), namingProblem = signal('')
  const renaming = signal(false), linkPeek = signal<Peek>()
  const finder = createFinder(active, tab => changed(tab), () => { const at = here(); return () => leave(at) })
  // The places jumps were made from, the last one last, and those gone back from. A jump by the outline, a link, a
  // footnote, a table of contents or a search leaves one; typing, scrolling and changing documents leave none.
  const behind: Place[] = [], beyond: Place[] = []
  const byId = (id: string) => tabs().find(tab => tab.id === id)
  const here = (settle?: boolean): Place => { const tab = active(); carried(tab)
    return { tabId: tab.id, path: tab.path(), ...tab.place(settle) } }
  const carried = (tab: Tab) => tab.carryPlaces([...behind, ...beyond].filter(p => p.tabId === tab.id))
  function leave(at = here()) { if (at.tabId === none.id) return; const last = behind.at(-1); beyond.length = 0
    if (last?.tabId === at.tabId && last.kind === at.kind && last.from === at.from && last.seen === at.seen) return
    behind.push(at); if (behind.length > PLACES) behind.shift()
  } async function travel(from: Place[], to: Place[]) { if (active().composing) return; carried(active())
    for (let p = from.pop(); p; p = from.pop()) { const now = here()
      // A document closed since is opened again when it has a file. A draft that is gone has no place to go to.
      let tab: Tab | undefined = byId(p.tabId) ?? byPath(p.path)
      if (!tab && !(p.path && await exists(p.path).catch(() => false))) continue
      if (tab) await activate(tab); else { await open(p.path, false); tab = byPath(p.path) }
      if (!tab || tab !== active()) return
      if (now.tabId !== none.id) to.push(now)
      if (tab.id === p.tabId && tab.id !== now.tabId) tab.carryPlaces([p])
      return tab.comeBack(p, tab.id === now.tabId)
    }
  }
  let toastTimer: Timer | undefined, rememberTimer: Timer | undefined, sessionWrites = Promise.resolve()
  let rootRequest = 0, scanRequest = 0, switchRequest = 0, compareRequest = 0, quitting = false, confirming = false
  let discardConfirmed = new Map<string, number>()
  let settle: ((choice: Choice, value: string) => void) | undefined, answering = false, used: Tab[] = []
  // Last reading positions of clean in-tree files that were auto-closed on switch, kept bounded in memory and session.
  const savedPlaces = new Map<string, Left>()
  function rememberPlace(path: string, p: Left) { if (!path) return; savedPlaces.set(path, p)
    if (savedPlaces.size > PLACES) savedPlaces.delete(savedPlaces.keys().next().value!) }
  function linger(ms: number) { clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.set(undefined), ms) }
  function notify(text: string, warning = false, action?: Toast['action'], ms = action ? 7000 : warning ? 6000 : 2400) {
    toast.set({ text, warning, ...action ? { action } : {} }); linger(ms)
  }
  function busy(text: string, cancel?: () => void, progress?: number) {
    const ratio = typeof progress === 'number' && Number.isFinite(progress) ?
      Math.max(0, Math.min(1, progress)) : undefined
    busyTask.set({ text, ...ratio != null ? { progress: ratio } : {},
      ...cancel ? { action: { label: t('取消', 'Cancel'), run: cancel } } : {} })
  }
  function clearBusy() { busyTask.set(undefined) } // A file that was not opened leaves nothing else on the screen that tells of it: that message stays until it is
  // closed, or for a moment more once another document is shown. `more` were not opened along with it.
  function fail(error: unknown, more = 0) { log('failed', error); const why = friendlyError(error)
    const path = (error as { unopened?: string } | null)?.unopened; if (!path) return notify(why, true)
    const name = nameOf(path); clearTimeout(toastTimer); toast.set({ warning: true, stay: true, text: more ?
      t(`「${name}」等 ${more + 1} 个文件没有打开：${why}`, `“${name}” and ${more} more were not opened. ${why}`) :
      t(`「${name}」没有打开：${why}`, `“${name}” was not opened. ${why}`) })
  }
  function invoke(fn: () => unknown) { try { Promise.resolve(fn()).catch(e => fail(e)) } catch (e) { fail(e) }
  }; const byPath = (path: string) => path ? tabs().find(tab => tab.path() === path) : undefined
  // One question at a time: a new one cancels the one before it. An answered one gives the keyboard back to
  // the document, also where a press had given it to the button that asked.
  function ask(options: Ask) { settle?.('cancel', '')
    return new Promise<{ choice: Choice; value: string }>(done => {
      settle = (choice, value) => { settle = undefined
        batch(() => { confirmDialog.set(undefined); problem.set('') }); done({ choice, value })
        if (!held()) {
          active().view().ref?.focus()
          queueMicrotask(() => { if (!held()) active().view().ref?.focus() })
        } }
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
    if (!next && menuState()) menuClosedAt = Date.now()
    if (by && 'blur' in by) by.blur()
    if (next) ref?.blur(); else if (menuState() && !panel() && !confirmDialog()) ref?.focus()
    batch(() => { if (next) { renaming.set(false); if (panel() === 'link') setPanel(null) }; menuState.set(next) })
  }
  function startRename() {
    batch(() => { menuState.set(undefined); if (panel()) setPanel(null); linkPeek.set(undefined); renaming.set(true) })
  } // Whether a menu, a card, a panel, Preferences, a picture shown whole or a field (the find bar's, a name being
  // typed in the tree or the title bar) has the keyboard. The document leaves it there.
  const held = () => !!(menuState() || confirmDialog() || panel() || settings() || finder.typing || naming() ||
    renaming() || linkPeek())
  // Preferences cover the window and keep the document under them as it was: its caret, its scrolling and its
  // history. Closing them gives it the keyboard back cleanly. They open at the page they were left on.
  function showSettings(next: Section | null = settings() ? null : section, origin: ReturnOrigin | null = null) {
    if (next === settings()) return; if (next) section = next
    if (next && !settings()) {
      finder.close(false); active().view().ref?.blur()
      returnOrigin.set(origin)
    }
    const backTo = !next ? untracked(returnOrigin) : null
    if (!next) returnOrigin.set(null)
    if (next) versionsOrigin.set(null)
    batch(() => { menuState.set(undefined); setPanel(null); settings.set(next) })
    if (!next) {
      if (backTo && !vacant()) {
        const activeTab = active()
        const guard = () => !settings() && !panel() && !confirmDialog() && !menuState() && !vacant() && active() === activeTab
        queueMicrotask(() => {
          if (!guard()) return
          if (backTo.kind === 'exportOther') { showPanel('exportOther'); return }
          invoke(() => exportFile(backTo.format))
        })
        return
      }
      active().view().ref?.focus()
      queueMicrotask(() => { if (!held()) active().view().ref?.focus() })
    }
  }
  function openExportSettings(origin: ReturnOrigin & { template?: TemplateId }) {
    if (origin.kind === 'export' && origin.template && origin.template !== prefs().exportTemplate)
      configure({ exportTemplate: origin.template })
    if (confirmDialog()) settle?.('cancel', '')
    const kept: ReturnOrigin = origin.kind === 'export' ? { kind: 'export', format: origin.format } : { kind: 'exportOther' }
    showSettings('export', kept)
  }
  function openVersionsFromSettings() {
    if (!active().path() || vacant()) return
    const fromSection = untracked(settings) ?? 'general'
    const priorReturn = untracked(returnOrigin)
    returnOrigin.set(null)
    showPanel('versions')
    versionsOrigin.set({ section: fromSection, returnOrigin: priorReturn })
  }
  // Paths that are gone are dropped. One the system cannot answer for is kept: its disk may only be away.
  const present = async (list: string[]) => (await Promise.all(list.map(async path =>
    await exists(path).catch(() => true) ? [path] : []))).flat()
  function forget(path: string) { const keep = (list: string[]) => list.filter(p => !under(p, path))
    for (const key of savedPlaces.keys()) if (under(key, path)) savedPlaces.delete(key)
    batch(() => { recent.update(keep); closed.update(keep); recentFolders.update(keep); expanded.update(keep) })
    remember()
  } async function start() { try {
      const [raw, saved] = await Promise.all([Storage.getItem('preferences'), Storage.getItem('workspace')])
      const session = parse(saved), left = Object(session.places) as Record<string, unknown>
      const back = (tab: Tab) => { tab.left = leftAt(left[tab.path() || tab.id]); return tab }
      const drafts = await listRecoveries(); loadPreferences(raw)
      // Only a folder the user opened comes back. A session from before folders were chosen kept the one its
      // last file was in, which nobody chose: it is left behind.
      const [files, places, root, kept] = await Promise.all([present(paths(session.recent)),
        present(paths(session.folders)), present(paths(session.folders ? [session.folder] : [])),
        present(paths(session.paths, 2000))])
      batch(() => { recent.set(files); recentFolders.set(places) }); let orphans = 0
      // The folder comes back listed, as it was when chosen, while the documents open.
      if (root[0] && await isFolder(root[0]).catch(() => false)) { folder.set(root[0]); invoke(() => browse(root[0]))
        invoke(() => unfold(paths(session.expanded, 256)))
        for (const [key, value] of Object.entries(left)) {
          const parsed = isAbsolute(key) && under(key, root[0]) ? leftAt(value) : undefined
          if (parsed) rememberPlace(key, parsed) } }
      for (const d of [...drafts].reverse()) {
        // A draft whose file is gone stays as an untitled one. No conflict is claimed with a file that is gone.
        const lost = !!d.path && !(await present([d.path])).length, named = !lost && !byPath(d.path)
        const tab = createTab(d.source, named ? d.path : '', lost ? undefined : d.stamp, d.id); tab.saved = null; tab.fresh.set(false)
        back(tab); if (!tab.path() && d.name) tab.draftName.set(d.name)
        tab.dirty.set(true); tabs.update(list => [...list, tab]); if (tab.path()) await checkDisk(tab).catch(fail)
        if (lost) { orphans++; await tab.checkpoint().catch(fail) }
      }; const rest = kept.filter(p => !byPath(p) && isOpenable(p)).map(p => back(createTab(null, p)))
      tabs.update(list => [...list, ...rest])
      const restored = tabs().find(tab => tab.id === session.activeId) ?? byPath(session.active ?? '') ?? tabs()[1]
      if (restored) await activate(restored)
      // An empty document to write in is there on the very first start, and after one was left open. When nothing was
      // open, or nothing of it can be shown any more, nothing is.
      if (active() === first && (session.vacant || drafts.length || paths(session.paths).length)) await activate(none)
      if (active() !== first) { tabs.update(list => list.filter(tab => tab !== first)); first.dispose() }
      if (orphans) notify(t('原文件已移动或删除，已为你保留未保存草稿',
        'Original file moved or deleted; kept your unsaved draft'))
      else if (drafts.length && !toast()?.stay) notify(t('已恢复上次未保存的编辑', 'Recovered unsaved edits'))
    } catch (e) { fail(e) } finally { active().refresh(); ready.set(true); remember()
    } }; function remember(now = false): Promise<void> { clearTimeout(rememberTimer); if (!ready() || !now) {
      if (ready()) rememberTimer = setTimeout(() => invoke(() => remember(true)), 300); return Promise.resolve()
    }; const places = new Map(savedPlaces)
    for (const tab of tabs()) { const p = tab.whereabouts(); if (p) places.set(tab.path() || tab.id, p) }
    const data = JSON.stringify({ paths: tabs().map(tab => tab.path()).filter(Boolean),
      active: active().path(), activeId: active().id, vacant: !tabs().length, folder: folder(), recent: recent(),
      folders: recentFolders(), expanded: expanded(), places: Object.fromEntries([...places].map(([key, p]) =>
        [key, [p.from, p.to, p.seen, p.size, +(p.kind === 'source')]])) })
    return sessionWrites = sessionWrites.catch(() => {}).then(() =>
      Storage.setItem('workspace', data).catch(e => { log('session save failed', e) }))
  }; function record(path: string) {
    recent.update(list => [path, ...list.filter(p => p !== path)].slice(0, 20)); remember()
  } // A restored tab whose file went away meanwhile leaves quietly. It never held anything unsaved.
  function discard(tab: Tab) { tabs.update(list => list.filter(item => item !== tab))
    used = used.filter(other => other !== tab); tab.dispose()
    forget(tab.path()); invoke(() => tab.checkpoint(true))
  }; function add(tab: Tab, replaceEmpty = true) {
    const old = active(), idle = !old.path() && !old.dirty() && !old.saving() && !old.composing
    const empty = replaceEmpty && old !== none && tabs().length === 1 && idle && old.snapshot() === ''
    batch(() => { tabs.set(empty ? [tab] : [...tabs(), tab]); activate(tab) }); if (empty) old.dispose()
  }; // Switches a non-plain, renderable Markdown tab out of Source Mode so Reading Mode and Source Mode never coexist.
  function ensureRich(tab: Tab) {
    const v = tab.view()
    if (tab !== none && !tab.plain() && v.kind === 'source' && (v.previous || weigh(tab.snapshot()) !== 'beyond')) {
      try { tab.changeMode() } catch { /* Too heavy or deep for a page. */ }
    }
    return tab.view()
  }; function activate(tab: Tab): void | Promise<void> {
    const current = active(), request = ++switchRequest, latest = () => request === switchRequest
    if (tab.closed && tab !== none || current.composing && current !== tab) return
    if (tab.deferred()) return tab.load().then(() => { if (latest() && !tab.deferred()) activate(tab) })
      .catch(e => { const lost = isMissing(e) && !tab.closed; if (lost) discard(tab)
        if (lost || latest() && !tab.closed) fail(e) })
    const autoClose = tab !== current && current !== none && !current.closed && untracked(tabs).includes(current) &&
      !!current.path() && inTree(current.path()) && !current.dirty() && !current.conflict() && !current.saving() &&
      !current.composing && !current.saveTask
    finder.close(false); compareRequest++; const left = tab !== current ? current.whereabouts() : undefined
    if (tab.locked()) ensureRich(tab); else tab.view()
    batch(() => { setPanel(null); menuState.set(undefined); comparison.set(undefined); selectedVersionId.set('')
      returnOrigin.set(null); versionsOrigin.set(null); linkPeek.set(undefined)
      renaming.set(false); if (autoClose) tabs.update(list => list.filter(item => item !== current)); active.set(tab) })
    if (autoClose) { if (left) rememberPlace(current.path(), left); current.dispose() }
    // The outline marks the section of the document switched to at once, before its page reports where it is.
    tab.refresh(); tab.select(tab.position); if (tab !== current && toast()?.stay) linger(6000); explain(tab)
    tab.view().ref?.focus(); remember(); if (tab !== current && ready()) invoke(() => checkDisk(tab))
    used = [tab, ...used.filter(other => other !== tab && (!autoClose || other !== current))]; setTimeout(rest, 0)
  } // Says once why a document stands in its source, where a page was to be expected.
  function explain(tab: Tab) { const why = tab.unfit; if (!why || tab !== active()) return; tab.unfit = undefined
    notify(typeof why === 'string' ? t('内容太多，已用源码模式打开', 'Too much for a page: opened in Source Code Mode') :
      t('页面放不下这篇文稿，已用源码模式打开', 'The page cannot hold this document: opened in Source Code Mode'),
      false, undefined, 6000)
  } // The clean documents there is no room for rest once their editors are out of sight, those shown longest ago first.
  function rest() { used = used.filter(tab => !tab.closed && tabs().includes(tab)); let room = AWAKE.bytes
    for (const tab of used) if (tab !== active()) { const bytes = tab.takes()
      if (bytes <= room || !tab.hibernate()) room -= bytes }
  } async function cycle(by: number) { const list = tabs(), at = list.indexOf(active()); if (!list.length) return
    await activate(list[at < 0 ? by < 0 ? list.length - 1 : 0 : (at + by + list.length) % list.length]); follow() }
  // A file opens in a tab and a folder becomes the one browsed. Neither follows the other on its own.
  async function open(input: string, restore = true) { log('open', named(input))
    const path = normalize(input); if (!input) return; if (byPath(path)) return activate(byPath(path)!)
    try { if (await isFolder(path)) return showFolder(path)
      if (!isOpenable(path)) throw Error(t('请选择 Markdown 或纯文本文件', 'Choose a Markdown or plain text file'))
      const { source, stamp } = await readDocument(path), existing = byPath(path)
      if (existing) return activate(existing)
      const tab = createTab(source, path, stamp)
      if (restore) { const left = savedPlaces.get(path); if (left) tab.left = left }
      add(tab); record(path)
    } catch (e) { if (isMissing(e)) forget(path); throw unopened(e, path) }
  } // Files are opened one after another, and those that were not are told of once, after the last.
  async function openAll(list: string[]) { const errors: unknown[] = []
    for (const path of list) await open(path).catch(e => errors.push(e))
    if (errors.length) fail(errors[0], errors.length - 1)
  } async function reopen() { const path = closed()[0]; if (!path) return; await open(path)
    closed.update(list => list.filter(p => p !== path)) } async function receive(list: string[], cwd = '') {
    await openIncoming(list.filter(Boolean).map(p => cwd && !isAbsolute(p) ? join(cwd, p) : p))
  }
  // A folder can have any extension. Only what is left after opening folders and notes can be dropped as a picture.
  async function openIncoming(list: string[]) {
    const paths: string[] = [], rest: string[] = []
    for (const path of list) {
      if (isMarkdownFile(path) || await isFolder(path).catch(() => false)) paths.push(path)
      else rest.push(path)
    }
    await openAll(paths)
    return rest
  } // The rows of a folder are made once and kept while what it lists, and what lies under it, stay as they were:
  // the tree is handed the same rows again and draws none of them anew. A folder that opens with what was read
  // ahead, or is listed again and found unchanged, moves nothing on the screen.
  const made = new Map<string, { list: Entry[]; kids: (TreeItem[] | undefined)[]; key: string; rows: TreeItem[] }>()
  const entriesByDir = new WeakMap<Entry[], Map<string, Entry>>()
  let namingHook: ((dir: string, opens: boolean, commit: () => void) => void) | undefined
  let collapseHook: (() => void) | undefined
  function entryOf(id: string | null | undefined): Entry | undefined {
    if (!id || id.includes('\0')) return undefined
    const list = folders().get(parentPath(id)); if (!list) return undefined
    let map = entriesByDir.get(list)
    if (!map) entriesByDir.set(list, map = new Map(list.map(e => [e.path, e])))
    return map.get(id)
  }
  function hasInTree(id: string): boolean {
    const root = folder(); if (!root || !id) return false
    if (id.endsWith('\0naming')) {
      const dir = id.slice(0, -'\0naming'.length)
      if (naming()?.dir !== dir || !under(dir, root)) return false
      for (let at = dir; at !== root; at = parentPath(at)) if (!entryOf(at)) return false
      return folders().has(root)
    }
    if (id === root || !under(id, root) || !entryOf(id)) return false
    for (let at = parentPath(id); at !== root; at = parentPath(at)) if (!entryOf(at)) return false
    return true
  }
  const collidingNames = computed(() => {
    const seen = new Map<string, string>(), dup = new Set<string>()
    for (const tab of tabs()) {
      const p = tab.path(); if (!p) continue
      const key = basename(p).toLowerCase(), prev = seen.get(key)
      if (prev && prev !== p) dup.add(key); else seen.set(key, p)
    }
    return dup
  })
  function displayTitle(tab = active()): DisplayTitle {
    const p = tab.path()
    if (!p) { const name = tab.title(); return { parent: '', name, label: name } }
    return splitDisplayPath(p, collidingNames().has(basename(p).toLowerCase()))
  }
  function displayPath(path: string, collide = false): DisplayTitle {
    if (!path) return { parent: '', name: '', label: '' }
    return splitDisplayPath(path, collide || collidingNames().has(basename(path).toLowerCase()))
  }
  const linkOrigin = signal<'pointer' | 'keyboard'>('pointer'), linkFromBar = signal(false)
  const linkPrefill = signal<string | undefined>(undefined)
  let linkPrefillSeq = 0, pendingLinkOpen: Promise<void> | undefined
  function prepareLinkOpen(origin: 'pointer' | 'keyboard'): Promise<void> {
    const tab = active(), page = tab.editor()
    if (!page) return Promise.resolve()
    const shown = tab.mode(); if (shown?.kind === 'rich') shown.doc.syntax.settle()
    const { type, head, anchor } = page.selection
    if (head != null && head === anchor && head > 1 && !page.isActive('link') && page.getMarkRange(head - 1, 'link'))
      page.run(setTextSelection(head - 1))
    const sel = page.selection
    const hasSelection = sel.type === 'text' && sel.anchor != null && sel.head != null && sel.anchor !== sel.head
    const existing = (page.getAttributes('link') as { href?: string }).href ?? ''
    const hadLink = !!existing || page.isActive('link')
    const seq = ++linkPrefillSeq
    batch(() => { linkOrigin.set(origin); linkFromBar.set(hasSelection && !page.isActive('codeBlock')); linkPrefill.set(undefined) })
    if (hadLink || !hasSelection || type !== 'text') return Promise.resolve()
    return system.readClipboard().catch(() => '').then(raw => {
      const url = clipboardUrl(raw)
      if (url && seq === linkPrefillSeq && panel() === 'link' && active() === tab) linkPrefill.set(url)
    })
  }
  function items(dir: string): TreeItem[] {
    const list = folders().get(dir) ?? [], more = t('仅显示前 1000 项', 'First 1,000 items only')
    const kids = list.map(e => e.directory ? items(e.path) : undefined), typing = naming()?.dir === dir
    const key = `${typing}|${more}`, old = made.get(dir)
    if (old && old.list === list && old.key === key && old.kids.every((kid, i) => kid === kids[i])) return old.rows
    // A name being typed for a new note or folder takes the first row of its folder.
    const rows: TreeItem[] = [...typing ? [{ id: dir + '\0naming', label: '' }] : [],
      ...list.map((e, i) => ({ id: e.path, label: e.name, expandable: e.directory, children: kids[i] })),
      ...list.length < 1000 ? [] : [{ id: dir + '\0', label: more, disabled: true }]]
    made.set(dir, { list, kids, key, rows })
    if (made.size > Math.max(512, folders().size * 2)) {
      const live = folders()
      for (const k of [...made.keys()]) if (!live.has(k)) made.delete(k)
    }
    return rows
  }; const tree = () => folder() ? items(folder()) : []
  // The paths of its rows from top to bottom, as they stand with these folders open.
  function rowsWith(open: string[]) { const rows: string[] = [], opened = new Set(open)
    const walk = (list: TreeItem[]) => { for (const { id, children } of list) { rows.push(id)
      if (children && opened.has(id)) walk(children) } }
    walk(tree()); return rows
  }; const treeRows = computed(() => rowsWith(expanded()))
  // Whether the tree has a row for a file, be the folders above it open or shut. A folder that was listed says what is
  // in it; what lies in one that was not is told by its name.
  function inTree(path: string) { const root = folder(), way: string[] = []; if (!root || !under(path, root)) return false
    for (let at = path; at !== root; at = parentPath(at)) { if (at === parentPath(at)) return false; way.unshift(at) }
    return !!way.length && way.every((at, i) => { const list = folders().get(way[i - 1] ?? root)
      return list ? list.some(e => e.path === at) :
        entryShown(basename(at), i < way.length - 1, prefs().showHidden, prefs().showAllFiles) })
  } // The open documents the tree has no row for: drafts, files from elsewhere, and files it leaves out.
  const others = computed(() => tabs().filter(tab => !inTree(tab.path())))
  // How the tree's documents stand, by path, and for each folder above them the most pressing of those in it. Only
  // documents with unsaved edits (2) or external conflicts (3) are recorded; clean open files carry no dot.
  const standings = computed(() => { const all = new Map<string, number>(), root = folder()
    for (const tab of tabs()) { const level = standing(tab)
      if (level > 1 && inTree(tab.path())) for (let at = tab.path(); at !== root; at = parentPath(at))
        all.set(at, Math.max(all.get(at) ?? 0, level)) }
    return all })
  // The tree scrolls to the document in the window when it was reached some other way. No folder opens for it.
  function follow() { const path = active().path(), root = folder(); if (!inTree(path)) return
    for (let at = parentPath(path); at !== root; at = parentPath(at)) if (!expanded().includes(at)) return
    revealed.set(path) }
  function closeFolder() { rootRequest++; scanRequest++; made.clear(); madeFolders.clear(); savedPlaces.clear(); untracked(folders).clear()
    batch(() => { folder.set(''); folders.set(new Map()); expanded.set([]); chosen.set(null); naming.set(undefined)
      namingProblem.set(''); folderSearch.query.set(''); folderSearch.hits.set([]) }); remember()
  } // Leaving the folder takes its documents along: those as they are on disk close without a word, and one with
  // edits asks first, as closing it does. A question left unanswered keeps the folder open.
  async function leaveFolder() { const root = folder(); if (!root) return; log('leave folder', named(root))
    for (const tab of tabs().filter(tab => tab.path() && under(tab.path(), root))) { await close(tab)
      if (!tab.closed) return }
    if (folder() === root) closeFolder()
  } const sameList = (a: Entry[], b: Entry[]) => a.length === b.length && a.every((e, i) => e.path === b[i].path &&
    e.name === b[i].name && e.directory === b[i].directory)
  // `also` runs with the change of the rows, or once they are known to be as they were.
  async function browse(dir = folder(), root = false, also = () => {}) { if (!dir) return
    log(root ? 'folder' : 'list', named(dir))
    const request = root ? ++rootRequest : rootRequest, scan = root ? ++scanRequest : scanRequest
    const list = await listFolder(dir, 1000, prefs().showHidden, prefs().showAllFiles, madeFolders)
      .catch(e => { if (isMissing(e)) forget(dir); if (isMissing(e) && dir === folder()) closeFolder(); throw e })
    if (request !== rootRequest || scan !== scanRequest) return
    // Listed again and found as it was, a folder keeps its rows.
    const known = folders().get(dir); if (!root && known && sameList(known, list)) { batch(also); return ahead(known, request, scan) }
    if (root) { made.clear(); madeFolders.clear() }
    const switchedRoot = root && dir !== untracked(folder)
    batch(() => { folder.set(root ? dir : folder()); folders.set(new Map(root ? [] : folders()).set(dir, list)); also()
      if (root) { naming.set(undefined); expanded.set([]) }
      if (switchedRoot) { folderSearch.query.set(''); folderSearch.hits.set([]) }
      if (root) recentFolders.update(all => [dir, ...all.filter(p => p !== dir)].slice(0, 8)) })
    remember(); ahead(list, request, scan).catch(() => {}) }
  // The folders just listed are read one level on with bounded concurrency, so a folder shows its rows the moment it
  // is opened and no empty row stands there first: at most 24 of them, and none that is already known.
  async function ahead(list: Entry[], request: number, scan = scanRequest) {
    const targets = list.filter(e => e.directory && !folders().has(e.path)).slice(0, 24)
    if (!targets.length) return
    const showHidden = prefs().showHidden, showAll = prefs().showAllFiles
    const found = new Map<string, Entry[]>()
    let cursor = 0
    const workers = Math.min(6, targets.length)
    await Promise.all(Array.from({ length: workers }, async () => {
      while (cursor < targets.length) {
        if (request !== rootRequest || scan !== scanRequest) return
        const e = targets[cursor++]
        if (folders().has(e.path)) continue
        try {
          const entries = await listFolder(e.path, 1000, showHidden, showAll, madeFolders)
          if (request !== rootRequest || scan !== scanRequest) return
          found.set(e.path, entries)
        } catch { /* Gone or closed to us: it is read when it is opened. */ }
      }
    }))
    if (request === rootRequest && scan === scanRequest && found.size) folders.set(new Map([...found, ...folders()]))
  }
  // The folders that stood open are listed and opened again, a few at a time. One that is gone since, or whose disk is
  // away, stays shut and says nothing, and what the user opened or shut meanwhile is kept.
  async function unfold(list: string[]) { const root = folder(), inside = list.filter(p => p !== root && under(p, root))
    while (inside.length) { const found = new Map<string, Entry[]>(), some = inside.splice(0, 8)
      await Promise.all(some.map(async dir => { try { if (await isFolder(dir)) found.set(dir,
        await listFolder(dir, 1000, prefs().showHidden, prefs().showAllFiles, madeFolders)) } catch { /* Gone. */ } }))
      if (folder() !== root) return
      batch(() => { folders.set(new Map([...found, ...folders()]))
        expanded.update(all => [...new Set([...all, ...some.filter(dir => found.has(dir))])]) }) }
    remember()
  } function expand(list: string[]) { expanded.set(list); remember() }
  // Re-lists only the root and currently expanded directories with bounded concurrency, commits once in a single
  // batch (pruning stale prefetched entries), and cancels any superseded rescan or ahead() sweep.
  function rescan() {
    const root = folder(); if (!root) return
    const request = rootRequest, scan = ++scanRequest
    const showHidden = prefs().showHidden, showAll = prefs().showAllFiles
    const visible = new Set<string>([root])
    for (const dir of expanded()) {
      if (!under(dir, root)) continue
      for (let at = dir; at !== root && under(at, root); at = parentPath(at)) visible.add(at)
    }
    const targets = [...visible]
    invoke(async () => {
      const next = new Map<string, Entry[]>()
      let cursor = 0
      const workers = Math.min(6, targets.length)
      await Promise.all(Array.from({ length: workers }, async () => {
        while (cursor < targets.length) {
          if (request !== rootRequest || scan !== scanRequest || folder() !== root) return
          const dir = targets[cursor++]
          try {
            const list = await listFolder(dir, 1000, showHidden, showAll, madeFolders)
            if (request !== rootRequest || scan !== scanRequest || folder() !== root) return
            const known = folders().get(dir)
            next.set(dir, known && sameList(known, list) ? known : list)
          } catch { /* Gone or inaccessible. */ }
        }
      }))
      if (request !== rootRequest || scan !== scanRequest || folder() !== root) return
      const kept = expanded().filter(dir => {
        const parent = next.get(parentPath(dir))
        return !!parent?.some(e => e.directory && e.path === dir)
      })
      for (const dir of [...made.keys()]) if (!next.has(dir)) made.delete(dir)
      batch(() => {
        folders.set(next)
        if (kept.length !== expanded().length) expanded.set(kept)
      })
      const rootEntries = next.get(root)
      if (rootEntries) ahead(rootEntries, request, scan).catch(() => {})
    })
  }
  // Non-Markdown files and folders without Markdown join the tree or leave it.
  function toggleAllFiles() { configure({ showAllFiles: !prefs().showAllFiles }); rescan() }
  // A folder opened before leaves the list, or every one but the folder open now does. No folder is touched.
  function clearRecentFolders() { recentFolders.set(folder() ? [folder()] : []); remember() }
  function showPanel(next: Panel, origin: 'pointer' | 'keyboard' = 'pointer') {
    const tab = active(), path = tab.path(), page = tab.editor()
    if (next === 'exportOther' && vacant()) return
    if (next === 'link' && (!page || page.isActive('codeBlock'))) return
    // Collapse revealed inline syntax first so the link mark and caret range reflect settled Markdown (never stale
    // delimiters), and a caret right after a link is treated as inside it.
    if (next === 'link' && page) {
      if (panel() !== 'link') pendingLinkOpen = prepareLinkOpen(origin)
    } else if (panel() === 'link') {
      linkPrefillSeq++
      pendingLinkOpen = undefined
    }
    // With no folder open there is nowhere to look: one is chosen first, and the search comes up in it.
    if (next === 'search' && !folder()) return invoke(async () => {
      if (await openFolder(t('选择要查找的文件夹', 'Choose a Folder to Search'))) showPanel('search') })
    finder.close(false); compareRequest++
    if (next !== 'compare') comparison.set(undefined)
    if (next !== 'compare' && next !== 'versions') selectedVersionId.set('')
    const backPrefs = !next ? untracked(versionsOrigin) : null
    if (next !== 'compare') versionsOrigin.set(null)
    if (next) {
      returnOrigin.set(null)
      panelByKey.set(!untracked(menuState) && Date.now() - menuClosedAt > 80)
    }
    const keepHistory = next === 'compare' && untracked(panel) === 'versions'
    batch(() => { menuState.set(undefined); if (next) renaming.set(false); setPanel(next, keepHistory); if (next) settings.set(null) })
    if (next === 'open') invoke(() => browse())
    if (next === 'versions') {
      selectedVersionId.set('')
      invoke(async () => {
        versions.set([]); const list = path ? await listVersions(path) : []
        if (active() === tab && tab.path() === path) versions.set(list) })
    }
    if (!next) {
      if (backPrefs && !vacant()) {
        showSettings(backPrefs.section, backPrefs.returnOrigin)
        return
      }
      tab.view().ref?.focus()
      queueMicrotask(() => { if (!held()) active().view().ref?.focus() })
    }
  }
  function backToVersions() {
    const c = comparison(), tab = active(), path = tab.path()
    if (!c?.fromVersions || !path) return showPanel('versions')
    if (c.versionId) selectedVersionId.set(c.versionId)
    compareRequest++
    batch(() => { menuState.set(undefined); renaming.set(false); setPanel('versions', true) })
    if (!versions().length) invoke(async () => {
      const list = await listVersions(path)
      if (active() === tab && tab.path() === path) versions.set(list)
    })
  } // What to open is chosen in the system's dialog, one dialog at a time: files where the document in the window lies,
  // and a folder beside the one that is open. A file picked by itself opens alone, without the folder it lies in.
  let picking = false
  async function pick<T>(ask: () => Promise<T>) { if (picking) return; picking = true
    try { return await ask() } finally { picking = false } }
  // Where the system's dialogs start for a document: the folder it lies in, or for a new one the open folder.
  const near = (tab: Tab) => { const own = tab.path(); return own ? parentPath(own) : folder() || undefined }
  async function openFile() {
    const notes = { name: 'Markdown', extensions: openKinds.notes }
    const texts = { name: t('Markdown 与纯文本', 'Markdown and Plain Text'), extensions: openKinds.texts }
    const files = await pick(() => system.pickFiles({ title: t('打开文稿', 'Open File'), directory: near(active()),
      filters: prefs().showAllFiles ? [texts, notes] : [notes, texts] }))
    await openAll(files ?? [])
  } async function openFolder(title = t('打开文件夹', 'Open Folder')) { const own = active().path()
    const at = folder() || own && parentPath(own), directory = at ? parentPath(at) : undefined
    const path = await pick(() => system.pickFolder({ title, directory }))
    if (path) await showFolder(normalize(path)); return !!path && !!folder() }
  // The files at the left and the outline at the right open and close on their own. Focus Mode puts both away;
  // a narrow window keeps the outline away until it is asked for, for as long as the window stays narrow.
  // A window that is only read in shows nothing about writing, and no document in it changes. It starts by taking in what
  // was typed last. In front of a draft begun since, which can be written in, the same press locks the draft as well.
  const reading = () => active().locked(), inSource = () => !vacant() && active().mode()?.kind === 'source'
  const centering = () => typewriter() && !reading() && !inSource()
  function toggleReading() { const tab = active(); if (tab.composing) return
    if (reading()) return configure({ reading: false })
    const v = ensureRich(tab); if (v.kind === 'rich') v.doc.rest()
    slash.set(undefined); if (panel() === 'link') showPanel(null); finder.replacing.set(false)
    // An open card closes as the mode begins, and what was typed in it still goes in.
    taking = true
    try { batch(() => { for (const one of prefs().reading ? [tab] : tabs()) one.fresh.set(false); configure({ reading: true }) }) }
    finally { taking = false }
  } // Something was tried that only writing can do: the switch of the mode lights up once, and says why.
  const told = signal(0), tell = () => told.update(n => n + 1)
  const narrow = () => windowSize().width < NARROW, filesShown = () => prefs().showFiles && !focus()
  const outlineShown = () => !focus() && (narrow() ? peek() : prefs().showOutline)
  function toggleFiles() { const on = !filesShown(); focus.set(false); configure({ showFiles: on })
    if (on && folder()) invoke(() => browse())
  } function toggleOutline() { const on = !outlineShown(); focus.set(false)
    if (narrow()) peek.set(on); else batch(() => { peek.set(false); configure({ showOutline: on }) })
  } async function showFolder(root: string) { focus.set(false); configure({ showFiles: true })
    if (root) await browse(root, root !== folder())
  } // A source switch keeps the place being read: the view opens where the other one stood.
  // Source Mode and Reading Mode are mutually exclusive: entering Source Mode exits Reading Mode.
  function toggleSource() { const tab = active(); if (tab === none || tab.composing) return
    const toSource = tab.view().kind === 'rich' && !tab.plain()
    finder.close(false); cancelReach(); slash.set(undefined)
    batch(() => { if (toSource && reading()) configure({ reading: false }); tab.changeMode() })
  }; function changed(tab: Tab, from?: Mode) {
    if (tab.closed || from && from !== tab.view()) return; tab.changed(); if (active() === tab) finder.edited()
    clearTimeout(tab.recoveryTimer)
    clearTimeout(tab.autoTimer); tab.recoveryTimer = setTimeout(() => invoke(() => tab.checkpoint()), 1100)
    const due = () => !quitting && !confirming && !tab.composing && tab.dirty() && !tab.conflict()
    if (tab.path()) tab.autoTimer = setTimeout(() => { if (prefs().autoSave && due()) save(tab) }, 2200)
  } // Whether a file was written a moment ago, and may be written on.
  const fresh = (at: Pick<Stamp, 'mtimeMs'>) => Math.abs(Date.now() - at.mtimeMs) < SETTLES.after
  // What another program made of a file. A clean document takes it in, once the file rests. One with edits, or in
  // which an input method composes, keeps its text and says so, and so does one whose file is gone, was emptied, or
  // holds no text any more.
  async function checkDisk(tab = active()) {
    const path = tab.path(), stamp = tab.stamp
    const still = () => !!path && !tab.saving() && !tab.closed && path === tab.path() && stamp === tab.stamp
    const clean = () => still() && !tab.dirty() && !tab.composing
    const say = (same: boolean, there = true) => batch(() => { tab.gone.set(!there); tab.conflict.set(!same) })
    if (!still()) return; const at = await exportStamp(path); if (!still()) return; if (!at) return say(false, false)
    const known = !!stamp && sameMeta(at, stamp); if (clean() && known && !tab.conflict()) return say(true)
    if (clean() && !known && fresh(at)) return
    // Changed or gone while it was read: it is looked at again. One that holds no text any more is not taken in.
    const data = await readDocument(path).catch(e => {
      if (isConflict(e) || isMissing(e)) return null; if (!unfitting(e)) throw e })
    if (!still() || data === null) return
    // Written anew with the same words: its new time is known from now on, and the file is not read again for it.
    if (data && (data.source === tab.saved || sameStamp(stamp, data.stamp))) {
      if (stamp) stamp.mtimeMs = at.mtimeMs; return say(true) }
    if (data && (data.source.trim() || !tab.saved?.trim()) && clean() && tab.snapshot() === tab.saved &&
        await takeIn(tab, data, clean)) return
    if (still()) say(false)
  } // The text that goes is kept among the versions first, or stays. A program that writes again and again does not
  // push the writer's own versions out: of what it wrote, one is kept every ten minutes.
  async function takeIn(tab: Tab, { source, stamp }: { source: string; stamp: Stamp }, clean: () => boolean) {
    if (Date.now() - tab.kept > 600_000) { await recordVersion(tab.path(), tab.saved!, undefined, tab.stamp)
      tab.kept = Date.now(); if (!clean()) return false }
    tab.renew(source, stamp); if (tab === active()) { finder.edited(); explain(tab) }; return true
  } // Looks at the file of the document in front. Only its size and time are asked for, unless they are new.
  let looking = false; async function look() { const tab = active(), path = tab.path(), stamp = tab.stamp
    if (looking || !path || !stamp || tab.saving() || tab.composing || tab.deferred()) return; looking = true
    try { const at = await exportStamp(path), key = at ? at.size + ':' + at.mtimeMs : 'gone'
      if (key === tab.looked || at && (fresh(at) || !tab.conflict() && sameMeta(at, stamp)) || tab.closed) return
      await checkDisk(tab); tab.looked = key
    } catch { /* In use, or not to be read just now: it is looked at again. */ } finally { looking = false }
  } async function reload(tab = active()) {
    const current = tab.guard(), path = tab.path(), title = t('放弃编辑并重新载入？', 'Discard edits and reload?')
    if (!path || tab.saving() || tab.composing) return
    if (tab.dirty() && !await confirm(title, path, t('重新载入', 'Reload'))) return
    const data = await readDocument(path); if (!current() || tab.saving()) return
    if (tab === active()) finder.close(false); tab.reload(data.source, data.stamp); explain(tab)
    await tab.checkpoint(true).catch(fail)
  }; function save(tab = active(), as = false): Promise<boolean> {
    if (tab.closed || tab.deferred() || tab.composing) return Promise.resolve(false)
    if (tab.saveTask) return tab.saveTask.then(saved => saved && (as || tab.dirty()) ? save(tab, as) : saved)
    tab.saving.set(true); return tab.saveTask = write(tab, as).catch(e => {
      if (isConflict(e)) tab.conflict.set(true); fail(e); return false
    }).finally(() => { tab.saving.set(false); tab.saveTask = undefined }) }
  const overwrite = (path: string) =>
    confirm(t(`替换「${basename(path)}」？`, `Replace “${basename(path)}”?`), path, t('替换', 'Replace'))
  // The name a draft is first offered to be saved as: the one given in the title bar, else its first heading of
  // the first level, made a name every desktop takes.
  function saveName(tab: Tab) { const own = tab.draftName(); if (own) return isMarkdownFile(own) ? own : own + '.md'
    const heading = tab.deferred() ? '' : tab.refresh().headings.find(h => h.level === 1)?.title ?? ''
    const name = heading.replace(/[\\/:*?"<>|\0-\x1f]+/g, ' ').replace(/\s+/g, ' ').slice(0, 80)
      .replace(/^[.\s]+|[.\s]+$/g, '')
    try { return entryName(name || tab.title()) + '.md' } catch { return tab.title() + '.md' }
  } async function write(tab: Tab, as: boolean) { const original = tab.path()
    const path = original && !as ? original : await pickSave(original ? basename(original) : saveName(tab), near(tab))
    if (!path || tab.closed) return false
    if (!isMarkdownFile(path) && !(tab.plain() && path === original))
      throw Error(t('请使用 Markdown 文件扩展名', 'Use a Markdown extension'))
    if (byPath(path) && byPath(path) !== tab) throw Error(t('这个文件已作为另一份文稿打开',
      'The file is already open as another document'))
    const expected = path === original ? tab.stamp : await documentStamp(path)
    if (expected && path !== original && !await overwrite(path)) return false
    if (tab.closed || tab.composing || tabs().some(other => other !== tab && other.path() === path)) return false
    const serial = tab.serial, source = tab.snapshot(), stamp = await saveFile(path, source, expected)
    Object.assign(tab, { stamp, saved: source }); batch(() => { tab.conflict.set(false); tab.gone.set(false) })
    owner(tab.mode())?.doc.setPath(path); batch(() => { tab.path.set(path); tab.dirty.set(tab.serial !== serial)
      tab.draftName.set('') })
    for (const p of [...behind, ...beyond]) if (p.tabId === tab.id) p.path = path
    record(path); if (folders().has(parentPath(path))) invoke(() => browse(parentPath(path)))
    await Promise.all([recordVersion(path, source, undefined, stamp).catch(fail),
      tab.checkpoint(!tab.dirty()).catch(fail)]); return true
  }; function openCopy(source: string) {
    versionsOrigin.set(null); setPanel(null)
    const copy = createTab(source); copy.saved = null
    add(copy); changed(copy)
  } async function compare(version?: Version, copy = false) {
    const request = ++compareRequest, tab = active(), path = tab.path(), current = tab.guard()
    if (!path || tab.composing) return
    const fromVersions = !!version && panel() === 'versions'
    const before = version ? await readVersion(path, version.id) : (await readDocument(path)).source
    if (request !== compareRequest || tab !== active() || !current()) return; if (copy) return openCopy(before)
    const label = version ? new Date(version.updatedAt).toLocaleString() : t('磁盘文件', 'On disk')
    const relative = version ? relativeTime(version.updatedAt) : undefined
    if (fromVersions && version) selectedVersionId.set(version.id)
    comparison.set({ before, after: tab.snapshot(), label, relative, fromVersions, versionId: version?.id })
    showPanel('compare')
  } // Local pictures go into an export only when asked for here, once per export.
  async function embed(count: number) { const { choice } = await ask({
      title: t('嵌入本地图片？', 'Embed local pictures?'),
      description: t(`文档引用了 ${count} 张本地图片。嵌入会读取这些图片并放进导出的文件；不嵌入则以图片说明代替。`,
        `The document shows ${count} local ${count === 1 ? 'picture' : 'pictures'}. Embedding reads them into the ` +
        'exported file. Otherwise their descriptions stand in for them.'),
      primary: t('嵌入图片', 'Embed'), discard: t('不嵌入', 'Don’t Embed') })
    return choice === 'cancel' ? undefined : choice === 'primary'
  } // Before a PDF, an image/card or a page is saved, the Export sheet offers the five templates, starting from the
  // one last used.
  const kinds = { pdf: ['PDF', 'PDF'], png: ['长图 / 卡片 PNG', 'Image / Cards (PNG)'], html: ['可打印 HTML', 'Printable HTML'] }
  async function pickTemplate(format: 'pdf' | 'png' | 'html') {
    if (panel() || settings()) return undefined
    const current = prefs().exportTemplate
    const [zh, en] = kinds[format]
    const { choice, value } = await ask({ title: t(`导出为 ${zh}`, `Export as ${en}`),
      description: t('选一种版式。PDF、长图/卡片和 HTML 共用这五种模板，下次导出会从这里选的开始。',
        'Choose a look. PDF, images/cards and HTML share these five templates, and the next export starts from ' +
        'the one chosen here.'), primary: t('选择文件…', 'Choose File…'), template: current, exportFormat: format })
    if (choice !== 'primary') return undefined; const picked = isTemplate(value) ? value : current
    if (picked !== current) configure({ exportTemplate: picked }); return picked
  } async function exportFile(format: Format) { const dark = colorScheme() === 'dark'
    const { exportDocument } = await import('./export')
    try {
      const done = await exportDocument(active(), format, { overwrite, embed, busy, clearBusy, dark,
        near: near(active()), template: pickTemplate })
      clearBusy()
      if (done) notify(done.text, done.warn)
    } finally { clearBusy() }
  } async function exportWith(exporter: ExternalExporter) {
    if (prefs().lastExporter !== exporter.id) configure({ lastExporter: exporter.id })
    try {
      const { exportExternal } = await import('./external')
      const done = await exportExternal(active(), exporter, { overwrite, busy: text => busy(text),
        near: near(active()), folder: folder(), t })
      clearBusy()
      if (done) notify(done.text, done.warn)
    } catch (e) { clearBusy(); throw e }
  }
  async function exportPreferences() {
    const path = await pick(() => pickSave('typedown-preferences.json', undefined, ['json']))
    if (!path) return
    const expected = await exportStamp(path)
    if (expected && !await overwrite(path)) return
    await saveFile(path, exportPreferencesJson(), expected)
    notify(t('已导出偏好设置 ', 'Exported preferences to ') + basename(path))
  }
  async function importPreferences() {
    const files = await pick(() => system.pickFiles({ title: t('导入偏好设置', 'Import Preferences'),
      filters: [{ name: 'JSON', extensions: ['json'] }] }))
    const file = files?.[0]; if (!file) return
    const raw = await readBoundedText(file, PREFERENCES_IMPORT_LIMIT)
    const next = parsePreferencesJson(raw)
    const ok = await confirm(
      t('导入偏好设置？', 'Import preferences?'),
      t(`将使用「${basename(file)}」替换当前的偏好设置（外观、字体、快捷键、导出与更新策略），运行日志与打开中的文稿不受影响。`,
        `Replace your current preferences with “${basename(file)}” (appearance, fonts, shortcuts, export and updates)? Logs and open tabs are kept.`),
      t('导入', 'Import'))
    if (!ok) return
    const prevHidden = prefs().showHidden, prevAll = prefs().showAllFiles
    configure(next, false)
    await persistPreferences()
    if (folder() && (prefs().showHidden !== prevHidden || prefs().showAllFiles !== prevAll)) rescan()
    notify(t('已导入偏好设置', 'Preferences imported'))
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
        const next = rest[Math.min(list.indexOf(tab), rest.length - 1)] ?? none, current = tab.guard()
        if (tab === active() && next.deferred()) {
          // The neighbor to show next may have lost its file. It leaves, and the one after it is tried.
          if (await next.load().then(() => false, e => isMissing(e) || Promise.reject(e))) { discard(next)
            continue }; if (!current() || tab.saving() || list !== tabs() || next.deferred()) return
        }; batch(() => { tabs.set(rest); if (tab === active()) activate(next) }); break
      }; const path = tab.path(); used = used.filter(other => other !== tab); tab.dispose()
      if (path) { savedPlaces.delete(path); closed.update(list => [path, ...list.filter(item => item !== path)].slice(0, 20)) }
      remember()
      await tab.checkpoint(true).catch(fail) } finally { confirming = false } }
  // Every document but one closes, and that one is shown. One with edits asks, and Cancel leaves the rest open.
  async function closeOthers(tab: Tab) { await activate(tab)
    for (const other of tabs().filter(item => item !== tab)) { await close(other); if (!other.closed) return } }
  // What is not saved yet goes into the recovery drafts, and the documents open are remembered.
  const keep = async () => { await Promise.all(tabs().filter(tab => tab.dirty()).map(tab => tab.checkpoint()))
    await Promise.all([remember(true), persistPreferences().catch(e => { log('preferences save failed', e) })]) }
  // The window goes out of sight and TypeDown stays: nothing is asked, since nothing is closed.
  async function putAway(hide: () => unknown) { if (!quitting && ready()) await keep().catch(fail); hide() }
  // Before downloading & restarting into an update, confirm any unsaved documents upfront via TypeDown's paper card.
  async function confirmUpdateRestart(): Promise<'ok' | 'discard' | 'cancel'> {
    if (confirming || quitting) return 'cancel'
    confirming = true
    discardConfirmed.clear()
    try {
      await Promise.all(tabs().map(tab => tab.saveTask))
      const dirty = tabs().filter(tab => !tab.closed && tab.dirty())
      if (!dirty.length) return 'ok'
      const many = dirty.length > 1
      const { choice } = await ask({
        title: many ? t(`保存 ${dirty.length} 份未保存文稿并更新？`, `Save ${dirty.length} unsaved documents before updating?`) :
          t(`保存对「${dirty[0].title()}」的修改并更新？`, `Save changes to “${dirty[0].title()}” before updating?`),
        description: many ?
          t('更新安装完成后 TypeDown 将自动重启。放弃更改将丢弃这些文稿中未保存的编辑。',
            'TypeDown will restart automatically once the update is installed. Discarding loses the unsaved edits in these documents.') :
          t('更新安装完成后 TypeDown 将自动重启。放弃更改将丢弃这份文稿中未保存的编辑。',
            'TypeDown will restart automatically once the update is installed. Discarding loses the unsaved edits in this document.'),
        primary: many ? t('全部保存', 'Save All') : t('保存', 'Save'),
        discard: t('放弃更改', 'Discard'),
      })
      if (choice === 'cancel') return 'cancel'
      if (choice === 'discard') {
        discardConfirmed = new Map(dirty.map(tab => [tab.id, tab.serial]))
        return 'discard'
      }
      for (const tab of dirty) {
        if (tab.closed || !tab.dirty()) continue
        if (!await save(tab) || tab.dirty()) return 'cancel'
      }
      return 'ok'
    } finally { confirming = false }
  }
  // `leave` is how the app goes once everything is kept: a quit, or the restart into an update.
  async function quit(leave: () => unknown = () => Application.quit(), discard = false) {
    if (quitting) return; if (confirming || !ready() || active().composing) return Application.cancelQuitRequest()
    quitting = true
    try {
      const list = tabs(), serials = list.map(tab => tab.serial); await Promise.all(list.map(tab => tab.saveTask))
      const confirmed = discard ? discardConfirmed : undefined
      if (confirmed?.size) {
        await Promise.all(list.filter(tab => tab.dirty()).map(tab =>
          confirmed.get(tab.id) === tab.serial ? tab.checkpoint(true) : tab.checkpoint()))
        await Promise.all([remember(true), persistPreferences().catch(e => { log('preferences save failed', e) })])
      } else await keep()
      if (list !== tabs() || list.some((tab, i) => tab.serial !== serials[i] || tab.composing || tab.saving()))
        throw Error(t('文档仍在修改，请稍后再退出。', 'A document changed during quit. Try again.')); await leave()
    } catch (e) { fail(e); Application.cancelQuitRequest()
    } finally { if (discard) discardConfirmed.clear(); quitting = false } }; function edit(command: RichCommand) { const editor = active().editor()
    if (reading()) return tell()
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
    const tab = active(), shown = tab.mode(); if (shown?.kind === 'rich') shown.doc.syntax.settle()
    const editor = tab.editor(), url = href.trim(), at = editor?.selection, bare = at?.head === at?.anchor
    if (!editor || editor.composing || editor.isActive('codeBlock')) return
    if (/[\u0000-\u001F]/.test(url) || /^[a-z][a-z0-9+.-]*:/i.test(url) && !/^(https?:|mailto:)/i.test(url))
      throw Error(t('请输入网页、邮件或本地相对地址', 'Enter a web, email or relative address'))
    const mark = url ? setLink({ href: url }) : unsetLink(), marks = [{ type: 'link', attrs: { href: url } }]
    const selFrom = at?.anchor != null && at?.head != null ? Math.min(at.anchor, at.head) : -1
    const selTo = at?.anchor != null && at?.head != null ? Math.max(at.anchor, at.head) : -1
    const insideOneLink = !bare && selFrom >= 0 && (() => {
      const r = editor.getMarkRange(selFrom, 'link') as { from: number; to: number } | null
      return !!r && r.to >= selTo
    })()
    if (url && bare && !editor.isActive('link')) editor.insertContent({ type: 'text', text: url, marks })
    else editor.run(bare || insideOneLink ? chain([extendMarkRange('link'), mark]) : mark); showPanel(null)
  }; async function insertLink() {
    const tab = active()
    if (vacant() || reading() || tab.closed || tab.composing) return
    const v = tab.view()
    if (v.kind === 'rich') {
      const editor = v.doc.editor
      if (editor.composing || editor.isActive('codeBlock')) return
      const { type, anchor, head } = editor.selection
      if (type !== 'text' || anchor == null || head == null) return
      showPanel('link', 'keyboard')
      await pendingLinkOpen
      return
    }
    if (tab.plain()) return
    const ref = v.ref
    const text = ref ? await ref.value().catch(() => v.text) : v.text
    const sels = ref ? await ref.selections().catch(() => v.selections ?? []) : (v.selections ?? [])
    if (tab.closed || tab.composing || active() !== tab || tab.view() !== v || reading()) return
    const primary = sels.at(-1) ?? { anchor: { line: 0, column: 0 }, head: { line: 0, column: 0 } }
    const lines = text.split('\n')
    const beforePos = (a: { line: number; column: number }, b: { line: number; column: number }) =>
      a.line < b.line || a.line === b.line && a.column <= b.column
    const start = beforePos(primary.anchor, primary.head) ? primary.anchor : primary.head
    const end = beforePos(primary.anchor, primary.head) ? primary.head : primary.anchor
    if (inSourceCodeFence(lines, start.line) || inSourceCodeFence(lines, end.line)) return
    const collapsed = start.line === end.line && start.column === end.column
    if (collapsed) {
      const nextSel = { anchor: { line: start.line, column: start.column + 1 },
        head: { line: start.line, column: start.column + 1 } }
      if (ref) { ref.edit([{ range: { start, end }, text: '[]()' }]); ref.setSelections([nextSel]); ref.focus() }
      else {
        const line = lines[start.line] ?? ''
        lines[start.line] = line.slice(0, start.column) + '[]()' + line.slice(start.column)
        v.text = lines.join('\n'); v.selections = [nextSel]; changed(tab, v)
      }
      return
    }
    const url = clipboardUrl(await system.readClipboard().catch(() => ''))
    if (tab.closed || tab.composing || active() !== tab || tab.view() !== v || reading()) return
    const selectedText = start.line === end.line ?
      (lines[start.line] ?? '').slice(start.column, end.column) :
      [(lines[start.line] ?? '').slice(start.column),
        ...lines.slice(start.line + 1, end.line),
        (lines[end.line] ?? '').slice(0, end.column)].join('\n')
    const dest = url ? (/[\s()<>]/.test(url) ? `<${url}>` : url) : ''
    const replacement = `[${selectedText}](${dest})`
    const urlLine = end.line
    const urlCol = start.line === end.line ? start.column + 1 + selectedText.length + 2 : end.column + 2
    const nextSel = { anchor: { line: urlLine, column: urlCol },
      head: { line: urlLine, column: urlCol + dest.length } }
    if (ref) { ref.edit([{ range: { start, end }, text: replacement }]); ref.setSelections([nextSel]); ref.focus() }
    else {
      const prefix = (lines[start.line] ?? '').slice(0, start.column)
      const suffix = (lines[end.line] ?? '').slice(end.column)
      const nextLines = [...lines.slice(0, start.line), prefix + replacement + suffix, ...lines.slice(end.line + 1)]
      v.text = nextLines.join('\n'); v.selections = [nextSel]; changed(tab, v)
    }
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
    const { contextBundle } = await import('./export')
    const bundle = contextBundle(files), tokens = Math.ceil(bundle.length / 3.5).toLocaleString('en-US')
    const cut = 'partial' in found && found.partial ? t('（已达上限，仅含部分文件）', ' (limits reached, partial)') : ''
    await copy(bundle); notify(t(`已复制 AI 上下文：${files.length} 个文件，约 ${tokens} tokens${cut}`,
      `Copied AI context: ${files.length} ${files.length > 1 ? 'files' : 'file'}, ~${tokens} tokens${cut}`))
  } function insertInSource(tab: Tab, v: Source, snippet: string) {
    if (v.ref) { v.ref.insert(snippet); return }
    const lines = v.text.split('\n')
    const primary = v.selections?.at(-1) ?? (() => {
      const before = v.text.slice(0, Math.max(0, Math.min(v.text.length, v.start)))
      const parts = before.split('\n'), pt = { line: parts.length - 1, column: parts.at(-1)!.length }
      return { anchor: pt, head: pt }
    })()
    const beforePos = (a: { line: number; column: number }, b: { line: number; column: number }) =>
      a.line < b.line || a.line === b.line && a.column <= b.column
    const start = beforePos(primary.anchor, primary.head) ? primary.anchor : primary.head
    const end = beforePos(primary.anchor, primary.head) ? primary.head : primary.anchor
    const prefix = (lines[start.line] ?? '').slice(0, start.column), suffix = (lines[end.line] ?? '').slice(end.column)
    const inserted = (prefix + snippet).split('\n')
    const head = { line: start.line + inserted.length - 1, column: inserted.at(-1)!.length }
    v.text = [...lines.slice(0, start.line), ...inserted.slice(0, -1), inserted.at(-1)! + suffix,
      ...lines.slice(end.line + 1)].join('\n')
    v.selections = [{ anchor: head, head }]
    tab.select(v.text.split('\n').slice(0, head.line).reduce((n, l) => n + l.length + 1, 0) + head.column)
    changed(tab, v)
  }
  const pasteTooLarge = () =>
    notify(t('图片超过 48 MiB，无法粘贴', 'Picture exceeds 48 MiB and cannot be pasted'), true)
  async function pasteSourceClipboard() {
    const tab = active(), v = tab.view()
    if (reading() || tab.closed || tab.composing || v.kind !== 'source') return
    if (tab.plain() || await system.hasClipboardText().catch(() => false)) {
      if (v.ref) v.ref.run('paste')
      else {
        const text = (await system.readClipboard().catch(() => '')).replace(/\r\n?/g, '\n')
        if (text && !tab.closed && !tab.composing && active() === tab && tab.view() === v && !reading())
          insertInSource(tab, v, text)
      }
      return
    }
    const uris = await system.readClipboardFiles().catch(() => [] as string[])
    if (uris.length) return drop(uris)
    let img: ClipboardImage | null = null
    try { img = await system.readClipboardImage() } catch (e) {
      if ((e as { code?: string } | null)?.code === 'ERR_NSH_QUOTA_EXCEEDED') return pasteTooLarge()
    }
    if (!img) { v.ref?.run('paste'); return }
    const data = await system.readImageBytes(img.url)
    if (data.length > PICTURE_BOUNDS.read) return pasteTooLarge()
    await image([{ name: '', data }])
  }
  async function pasteSource(event: Pick<PasteEvent, 'text' | 'files' | 'tooLarge' | 'uris'>) {
    const tab = active()
    if (tab.closed || tab.composing || tab.plain() || event.text) return
    if (reading()) {
      if (event.files.length || event.uris.length || event.tooLarge.length) tell()
      return
    }
    const over = event.tooLarge.length > 0 || event.files.some(f => f.size > PICTURE_BOUNDS.read)
    const valid = event.files.filter(f => f.size <= PICTURE_BOUNDS.read)
    if (valid.length || event.uris.length) {
      const files = await Promise.all(valid.map(async f => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })))
      await drop(event.uris, files)
      if (over) pasteTooLarge()
      return
    }
    if (over) return pasteTooLarge()
    await pasteSourceClipboard()
  }
  // The system's own edits from the menu TypeDown draws, in the document, which takes the focus back first.
  function perform(role: EditRole) { if (reading() && role !== 'copy' && role !== 'selectAll') return
    const v = active().view(), own = { undo, redo, selectAll }[role as 'undo']
    v.ref?.focus()
    if (v.kind === 'source')
      return role === 'paste' && !active().plain() ? invoke(() => pasteSourceClipboard()) : v.ref?.run(role)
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
  } // A match found in the folder: its document opens, glides to it with the match selected, and the line it is
  // in glows for a moment.
  async function reveal(hit: Hit, query: string) { const shown = active(), origin = here(); await open(hit.path)
    const tab = active(), v = tab.view(), text = tab.snapshot().replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
    const fold = text.toLowerCase(), needle = query.toLowerCase()
    const found = fold.indexOf(needle, text.split('\n').slice(0, hit.line).join('\n').length)
    const at = found < 0 ? fold.lastIndexOf(needle) : found
    if (at < 0 || tab.path() !== normalize(hit.path)) return; leave(origin)
    const pos = v.kind === 'source' ? at : mapCaret(tab.refresh(), text, at, false, v.doc.blanks())
    const { from, to } = v.kind === 'source' ? { from: at, to: at + query.length } :
      findMatches(tab.refresh(), query).find(r => r.to > pos) ?? { from: pos, to: pos }
    tab.jump(from, to, true, 'center'); if (tab !== shown) tab.reveal = [from, to]; glow(tab, from)
  } function glow(tab: Tab, pos: number) { const editor = tab.editor(); if (!alive(editor)) return
    try { const at = resolve(editor, pos), attrs = { class: 'bg-amber-400/25' }
      if (!decorate(editor, 'typedown-reveal', [{ from: at.start, to: at.end, kind: 'inline', attrs }])) return
    } catch { return }; setTimeout(() => { const v = tab.mode()
      // The glow fades from the editor it was put on, if the document is still open, awake and in that view.
      if (!tab.closed && v?.kind === 'rich' && v.doc.editor === editor) decorate(editor, 'typedown-reveal', [])
    }, 1800) } async function image(list?: Picture[]) {
    const tab = active(), stop = () => tab.closed || tab.composing || active() !== tab || reading()
    let pickedTooLarge = false
    if (!list) {
      if (stop()) return
      const files = await pick(() => system.pickFiles({ title: t('插入图片', 'Insert Image'), directory: near(tab),
        filters: [{ name: t('图片', 'Images'), extensions: pictureKinds }] }))
      if (!files?.length || stop()) return
      const kept: Picture[] = []
      for (const p of files.slice(0, 16)) {
        if ((await pictureFileSize(p)) > PICTURE_BOUNDS.read) pickedTooLarge = true
        else kept.push({ name: '', data: p })
      }
      list = kept
      if (!list.length) {
        if (pickedTooLarge) notify(t('图片超过 48 MiB，无法导入', 'Picture exceeds 48 MiB and cannot be imported'), true)
        return
      }
    }
    if (!list.length || stop()) return
    const p = prefs(), shouldUpload = p.imageAutoUpload && p.imageUploader !== 'none'
    if (!shouldUpload) {
      for (const picture of list) {
        const src = await imageLink(tab, picture), v = tab.view(); if (stop()) return
        if (v.kind === 'source') insertInSource(tab, v, `![](${src})`)
        else v.doc.editor.insertContent({ type: 'image', attrs: { src } })
      }
      if (pickedTooLarge) notify(t('图片超过 48 MiB，无法导入', 'Picture exceeds 48 MiB and cannot be imported'), true)
      return
    }
    const { isUploadCancelled, uploadConfigOf, uploadImage } = await import('./upload')
    const config = uploadConfigOf(p), controller = new AbortController()
    const docDir = tab.path() ? parentPath(tab.path()) : folder() || undefined
    let cancelled = false, fallbackCount = 0, lastError = ''
    const cancel = () => { cancelled = true; controller.abort() }
    try {
      for (let i = 0; i < list.length; i++) {
        if (stop()) return
        const picture = list[i]
        let src = ''
        if (!cancelled) {
          const label = list.length > 1
            ? t(`正在上传图片 (${i + 1}/${list.length})…`, `Uploading image (${i + 1}/${list.length})…`)
            : t('正在上传图片…', 'Uploading image…')
          busy(label, cancel, list.length > 1 ? i / list.length : undefined)
          try {
            src = await uploadImage(picture, config, {
              runner: uploadRunner, fetcher: uploadFetcher, docDir, signal: controller.signal, t,
            })
          } catch (e) {
            if ((e as { code?: string } | null)?.code === 'EINVAL') throw e
            if (stop()) return
            if (isUploadCancelled(e)) cancelled = true
            else { log('image upload fallback', config.provider, e); lastError = friendlyError(e) }
            fallbackCount++
            src = await imageLink(tab, picture)
          }
        } else {
          fallbackCount++
          src = await imageLink(tab, picture)
        }
        const v = tab.view(); if (stop()) return
        if (v.kind === 'source') insertInSource(tab, v, `![](${src})`)
        else v.doc.editor.insertContent({ type: 'image', attrs: { src } })
      }
    } finally {
      clearBusy()
    }
    if (fallbackCount > 0) {
      const msg = cancelled
        ? t('已取消图片上传，已改存到本地', 'Image upload cancelled; saved locally instead')
        : lastError
          ? t(`图片上传失败（${lastError}），已改存到本地`, `Image upload failed (${lastError}); saved locally instead`)
          : t('图片上传失败，已改存到本地', 'Image upload failed; saved locally instead')
      notify(msg, true)
    } else if (pickedTooLarge) {
      notify(t('图片超过 48 MiB，无法导入', 'Picture exceeds 48 MiB and cannot be imported'), true)
    }
  } // Where a picture goes, and the link that names it. A note inside the open folder follows Preferences: the
  // `assets` folder beside it, a folder of its own name, or (for a picture that is a file already) where it is. A
  // draft and a note from outside the folder copy nothing beside themselves: a screenshot is kept in TypeDown's own
  // folder, and a file is linked where it lies.
  async function imageLink(tab: Tab, { name, data }: Picture) {
    const doc = tab.path(), store = prefs().imageStore, inside = !!doc && !!folder() && under(doc, folder())
    const own = doc ? basename(doc).slice(0, basename(doc).length - extname(doc).length) + '.assets' : ''
    if (inside && store === 'assets') return importImage(doc, data, name)
    if (inside && store === 'sibling') return importImage(doc, data, name, own)
    if (typeof data === 'string') { await verifyPicture(data); return linkExisting(doc, data) }
    return linkOf(await stash(data, name))
  } async function drop(uris: string[], files: Picture[] = []) {
    const rest = await openIncoming(uris.map(uri => fileURLToPath(uri))), pictures = rest.filter(p =>
      pictureKinds.includes(extname(p).toLowerCase().slice(1)))
    if (reading()) return pictures.length || files.length ? tell() : undefined
    await image([...files, ...pictures.map(data => ({ name: '', data }))])
  } // A footnote takes the first free number: its reference goes in at the caret and its note at the end of the
  // page, open for its text. On a note, the command leads back to its first reference.
  function footnote() { const tab = active(), editor = tab.editor(), head = editor?.selection.head ?? 0
    if (!editor || tab.composing) return; const doc = editor.doc as RichNodeJSON
    const chosen = editor.nodeAt(editor.selection.anchor ?? head)
    if (editor.selection.type === 'node' && chosen?.type === 'footnoteDef') {
      const back = findReference(doc, String(chosen.attrs?.label ?? ''))
      if (back != null) { leave(); tab.jump(back + 1, back + 1, true, 'center') }; return }
    if (resolve(editor, head).parent === 'codeBlock') return
    const used = new Set<string>(); const walk = (nodes: RichNodeJSON[]) => { for (const n of nodes) {
      if (n.type === 'footnoteRef' || n.type === 'footnoteDef') used.add(String(n.attrs?.label ?? ''))
      if (n.content) walk(n.content) } }; walk(doc.content ?? [])
    let n = 1; while (used.has(String(n)) || tab.refresh().flat.includes(`[^${n}]`)) n++
    const end = resolve(editor, 0).end, label = String(n)
    openNext(editor, 'footnoteDef', '')
    editor.run(chain([insertContentAt(end, { type: 'footnoteDef', attrs: { label, text: '' } }),
      insertContentAt(head, { type: 'footnoteRef', attrs: { label } })]))
    tab.jump(end, end, false, 'center')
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
  // Folders made in this session stay in the tree while they are still empty, so a new folder never vanishes.
  const MADE_FOLDERS_LIMIT = 256
  const madeFolders = new Set<string>()
  function keepMadeFolder(dir: string) {
    madeFolders.delete(dir); madeFolders.add(dir)
    while (madeFolders.size > MADE_FOLDERS_LIMIT) madeFolders.delete(madeFolders.values().next().value!)
  }
  async function createIn(dir: string, directory = false) { let made = ''
    const { choice } = await ask({ title: directory ? t('新建文件夹', 'New Folder') : t('新建文稿', 'New Note'),
      description: dir, primary: t('创建', 'Create'), input: '',
      placeholder: directory ? t('文件夹名称', 'Folder name') : t('文稿名称', 'Note name'),
      act: async name => { made = await createEntry(dir, name, directory); if (directory) keepMadeFolder(made) } })
    if (choice !== 'primary' || !made) return
    await browse(dir); batch(() => { chosen.set(made); revealed.set(made) }); if (!directory) await open(made)
  } // A new note or folder inside the open folder is named in a row of its own in the tree, the part before the
  // extension chosen. Return makes it and opens a note, Escape leaves it unmade. Elsewhere a card asks.
  async function startNaming(dir: string, directory = false) { const root = folder()
    if (!root || !under(dir, root)) return createIn(dir, directory)
    focus.set(false); if (!prefs().showFiles) configure({ showFiles: true }); await browse(dir)
    if (dir !== root && !expanded().includes(dir)) expand([...expanded(), dir])
    const taken = new Set((folders().get(dir) ?? []).map(e => e.name.toLowerCase()))
    const base = directory ? t('新建文件夹', 'New Folder') : t('未命名', 'Untitled'), ext = directory ? '' : '.md'
    let name = base + ext; for (let n = 2; taken.has(name.toLowerCase()) && n < 100; n++) name = `${base} ${n}${ext}`
    const commit = () => batch(() => { namingProblem.set(''); naming.set({ dir, directory, name }); revealed.set(dir + '\0naming') })
    if (namingHook && !naming()) namingHook(dir, true, commit); else commit()
  } function cancelNaming() { const at = naming(); if (!at) return
    const commit = () => batch(() => { naming.set(undefined); namingProblem.set('') })
    if (namingHook) namingHook(at.dir, false, commit); else commit()
    if (!held()) active().view().ref?.focus()
  }
  function bindTreeHooks(hooks?: { naming: (dir: string, opens: boolean, commit: () => void) => void; collapse: () => void }) {
    namingHook = hooks?.naming; collapseHook = hooks?.collapse
  }
  function collapseAll() { if (collapseHook) collapseHook(); else expand([]) } // The row the name was typed in stays until its folder is listed with the new entry, and both change at once.
  let making: Naming | undefined
  async function finishNaming(input: string) { const at = naming(); if (!at || at === making) return; let made = ''
    making = at; try { made = await createEntry(at.dir, input, at.directory); if (at.directory) keepMadeFolder(made)
    } catch (e) { making = undefined; if (naming() === at) namingProblem.set(friendlyError(e)); return }
    const done = () => { if (naming() === at) { naming.set(undefined); namingProblem.set('') } }
    try { await browse(at.dir, false, () => { done(); chosen.set(made); revealed.set(made) }) } finally { batch(done) }
    if (!at.directory) await open(made)
  } // Whatever is open from a renamed entry follows it: tabs, drafts, the lists of the session and its versions.
  async function rename(target: Target) { const from = target.path, old = basename(from); let to = ''
    const within = () => tabs().filter(tab => under(tab.path(), from))
    const { choice } = await ask({ title: t(`重命名「${old}」`, `Rename “${old}”`), primary: t('重命名', 'Rename'),
      input: old, stem: target.directory ? old.length : old.length - extname(old).length, act: async name => {
        await Promise.all(within().map(tab => tab.saveTask)); to = await renameEntry(from, name) } })
    if (choice !== 'primary' || !to || to === from) return; if (madeFolders.delete(from)) keepMadeFolder(to)
    await moved(from, to, target.directory)
  } // A folder is asked for by name, for an entry that is not dragged there.
  function askPlace(target: Target) { placing.set(target); showPanel('move')
  } // An entry of the tree goes into another folder and keeps its name, which is asked for anew where it is taken. Only
  // the file moves: no note is written to, so what a moved note names beside itself stays where it was. The place it
  // left is one press away for as long as the message shows.
  async function move(target: Target, dir: string) { const from = target.path, name = basename(from); let to = ''
    if (from === folder() || !fits(from, dir)) return; const go = async (own = name) => {
      await Promise.all(tabs().filter(tab => under(tab.path(), from)).map(tab => tab.saveTask))
      to = await moveEntry(from, dir, own) }
    try { await go() } catch (e) { if (!isTaken(e)) throw e; const free = await freeName(dir, name, target.directory)
      const { choice } = await ask({ title: t(`「${nameOf(dir)}」里已经有「${name}」`,
        `“${nameOf(dir)}” already has “${name}”`), primary: t('移动', 'Move'), input: free,
        stem: target.directory ? free.length : free.length - extname(free).length, act: own => go(entryName(own)) })
      if (choice !== 'primary' || !to) return }
    await resettle(from, to, target.directory)
    notify(t(`已移到「${nameOf(dir)}」`, `Moved to “${nameOf(dir)}”`), false, { label: t('撤销', 'Undo'),
      run: async () => { toast.set(undefined); await moveEntry(to, parentPath(from), name)
        await resettle(to, from, target.directory); notify(t('已放回原处', 'Put back')) } })
  } // The name in the title bar: a saved document's file is renamed on disk, a draft keeps the name for its
  // first save. A name that cannot be taken is said, and the title shows the name the document still has.
  async function renameActive(input: string) { const tab = active(), name = input.trim(); try {
      if (!name || name === tab.title()) return
      if (!tab.path()) { tab.draftName.set(entryName(name)); if (tab.dirty()) invoke(() => tab.checkpoint()); return }
      const from = tab.path(); await tab.saveTask; if (tab.closed || tab.path() !== from) return
      const to = await renameEntry(from, name); renaming.set(false); if (to !== from) await moved(from, to, false)
    } finally { renaming.set(false) }
  } // The folder an entry left stays in the tree when it is left without Markdown, as one made here does, and the tree
  // shows the entry where it is now without opening the folder that took it.
  async function resettle(from: string, to: string, directory: boolean) { const left = parentPath(from), root = folder()
    for (const dir of [...madeFolders]) if (under(dir, from)) { madeFolders.delete(dir)
      keepMadeFolder(to + dir.slice(from.length)) }
    for (let dir = left; root && dir !== root && under(dir, root); dir = parentPath(dir)) keepMadeFolder(dir)
    await moved(from, to, directory, false); if (!root) return; if (under(left, root)) await browse(left)
    // A folder that was out of the tree for being empty joins it with what it took.
    for (let dir = parentPath(to); dir !== root && under(dir, root); dir = parentPath(dir)) {
      const beside = folders().get(parentPath(dir)); if (beside && !beside.some(e => e.path === dir))
        await browse(parentPath(dir)) }
  } // The rows, the tabs and the lists take the new path together, before the folder is read again: no row goes only to
  // come back, and a folder that stands open stays open.
  async function moved(from: string, to: string, directory: boolean, show = true) {
    const swap = (path: string) => under(path, from) ? to + path.slice(from.length) : path
    const own = tabs().filter(tab => under(tab.path(), from)), [left, home] = [from, to].map(parentPath), name = basename(to)
    const entry = folders().get(left)?.find(e => e.path === from)
    const now = entry && entryShown(name, directory, prefs().showHidden, prefs().showAllFiles) ?
      [{ ...entry, path: to, name }] : []
    for (const dir of [...made.keys()]) if (under(dir, from) || dir === left || dir === home) made.delete(dir)
    for (const dir of [...madeFolders]) if (under(dir, from)) { madeFolders.delete(dir); keepMadeFolder(swap(dir)) }
    for (const p of [...behind, ...beyond]) if (p.path && under(p.path, from)) p.path = swap(p.path)
    batch(() => { for (const tab of own) { const next = swap(tab.path())
        owner(tab.mode())?.doc.setPath(next); tab.path.set(next) }
      for (const list of [recent, closed, recentFolders]) list.update(all => all.map(swap)); expanded.update(all => all.map(swap))
      for (const [key, value] of [...savedPlaces]) if (under(key, from)) { savedPlaces.delete(key); savedPlaces.set(swap(key), value) }
      folders.set(new Map([...folders()].map(([dir, list]) => [swap(dir), under(dir, from) ?
        list.map(e => ({ ...e, path: swap(e.path) })) : dir !== left && dir !== home ? list :
        [...list.filter(e => e.path !== from), ...dir === home ? now : []].sort(inOrder)])))
      chosen.set(to); if (show) revealed.set(to) })
    for (const tab of own) if (tab.dirty()) invoke(() => tab.checkpoint())
    invoke(() => carry(from, to, directory))
    if (folders().has(parentPath(to)) || folder() && under(parentPath(to), folder())) await browse(parentPath(to))
    remember()
  } // A link followed from the page: a web or mail address opens in the system's browser, a Markdown file beside the
  // document opens here and a heading of the page is glided to. Anything else is shown under the pointer, to be copied.
  // A file the link names beside the document's own file, or nothing for an address of another kind.
  function linkTarget(href: string) { const url = href.trim(), tab = active()
    const file = unescape(url.split(/[?#]/)[0]), local = !/^[a-z][\w+.-]*:/i.test(url) && !!tab.path() && !!file
    return local && !isAbsolute(file) ? join(parentPath(tab.path()), file) : '' }
  // The heading of a document an anchor names, glided to; whether there was one.
  function toHeading(tab: Tab, anchor: string) { const list = tab.refresh().headings
    const found = list[headingOf(list, anchor)]
    if (found) tab.jump(found.pos, found.pos, true, 'start'); return !!found }
  async function openLink(href: string, at?: Point) { const url = href.trim(), tab = active(); if (!url) return
    const from = here()
    if (url.startsWith('#')) return toHeading(tab, url.slice(1)) ? leave(from) : linkPeek.set({ href: url, at })
    if (/^(?:https?|mailto):/i.test(url)) {
      const { opened } = await system.browse(url)
      return opened ? undefined : notify(t('系统没有打开这个链接', 'The system did not open the link'), true) }
    const path = linkTarget(url), anchor = /#(.+)$/.exec(url)?.[1]
    if (path && isMarkdownFile(path)) { await open(path); const next = active(); if (next !== tab || anchor) leave(from)
      if (anchor && next.path() === normalize(path))
        setTimeout(() => { if (active() === next) toHeading(next, anchor) }, 120)
      return }
    // Another file beside the document is shown in the system's file manager, where its own app opens it.
    if (path && await exists(path)) { await system.reveal(path)
      return notify(t('已在文件管理器中显示', 'Shown in the file manager')) }
    linkPeek.set({ href: url, at })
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
    for (const dir of [...made.keys()]) if (under(dir, path)) made.delete(dir)
    for (const dir of [...madeFolders]) if (under(dir, path)) madeFolders.delete(dir)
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
  } // A footnote's reference glides to its note and the note back to its reference, in the document shown.
  // A heading of a document, by its place in the outline, glided to from wherever its name was pressed. What was
  // typed a moment ago has moved the headings after it, so they are read again first.
  function goHeading(tab: Tab, index: number, focus = true) { leave(); const pos = tab.refresh().headings[index]?.pos
    if (pos != null) tab.jump(pos, pos, focus, centering() ? 'center' : 'start') }
  const keyed = (key: string) => tabs().find(tab => { const v = tab.mode()
    return v?.kind === 'rich' && editorKey(v.doc.editor) === key })
  Object.assign(pageHooks, { reading, headings: (key: string) => keyed(key)?.index()?.headings ?? [],
    toHeading(key: string, index: number) { const tab = active(); if (tab === keyed(key)) goHeading(tab, index) },
    holdOutline(key: string, pos: number | null) { keyed(key)?.holdOutline(pos) },
    jump(key: string, pos: number, select = true) {
    const tab = active(), v = tab.mode(); if (v?.kind !== 'rich' || editorKey(v.doc.editor) !== key) return
    if (pos < 0 || pos > contentSize(v.doc.editor)) return; leave(here(false))
    if (select) return tab.jump(pos, pos, true, 'center')
    v.ref?.scrollToPosition(pos, { block: 'center', animated: !reduceMotion() }) },
    openLink: (href: string) => invoke(() => openLink(href)) })
  return { active, tabs, vacant, focus, reading, inSource, toggleReading, told, tell, centering, typewriter, settings, slash, editing, panel, toast, busyTask, recent, folder, folders,
    tree, treeRows, rowsWith, entryOf, hasInTree, displayTitle, displayPath, linkOrigin, linkFromBar, linkPrefill,
    bindTreeHooks, collapseAll, others, standings, follow, recentFolders, chosen, revealed, expanded, expand, confirmDialog,
    problem, menuState, versions, comparison, selectedVersionId, folderSearch, returnOrigin, versionsOrigin, panelByKey,
    panelSession, ready, finder, placing, naming, namingProblem, renaming, linkPeek,
    notify, busy, clearBusy, fail, invoke, start, startRename, exportPreferences, importPreferences,
    newTab: () => add(createTab(), false), activate, cycle, goHeading,
    back: () => travel(behind, beyond), forward: () => travel(beyond, behind),
    canGo: (by: -1 | 1) => !!(by < 0 ? behind : beyond).length,
    open, reopen, receive, browse, rescan, showPanel, backToVersions, showSettings, openExportSettings, openVersionsFromSettings, openFile, openFolder, closeFolder, leaveFolder,
    showFolder, filesShown, outlineShown, toggleFiles, toggleOutline, clearRecentFolders, showMenu,
    held, answer, changed, remember, toggleSource, toggleAllFiles, checkDisk, look, reload, save, saveName, openCopy, compare,
    exportFile, exportWith, close, closeOthers, confirmUpdateRestart, quit, putAway, edit, link, insertLink, openLink, zoomIn, zoomOut, zoomReset, copy, copyMarkdown,
    copyAiContext, copyPath, perform,
    pastePlain, pasteSource, pasteTooLarge, spacing, reveal, image, drop, footnote, linkTarget, align, alignment, moveParagraph, duplicateParagraph,
    createIn, startNaming, cancelNaming, finishNaming, rename, renameActive, askPlace, move, trash, detach,
    revealInFolder: (path: string) => system.reveal(path) }
}; export const w = createWorkspace()
