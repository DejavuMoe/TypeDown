import { signal, type InputRef } from 'nsh'
import type { EditorRef, EditorSearchResult, RichEditorRef, RichEditorSession as Editor, RichNodeJSON as Node,
  RichRange as Range, RichStepJSON } from 'nsh/base'; import { codec, richTree, sizeOf } from './markdown'
import type { Tab } from './workspace'
type Heading = { level: number; title: string; pos: number }
type Matches = Range[] & { index?: DocumentIndex; truncated?: boolean }
type Run = { pos: number; text: string; nodes?: Node[]; code?: boolean }
type FindOptions = { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean; scope?: Range }
export type DocumentIndex = { flat: string; lower?: string; offsets: number[]; runs: Run[]
  headings: Heading[]; words: number; characters: number; lines: number; lineStarts?: number[] }
export type Extent = { content: number; height: number }
const pairs = (text: string) => text.match(/[\ud800-\udbff][\udc00-\udfff]/g)?.length ?? 0
export function count(text: string) {
  codec().setContent(text ? [{ type: 'codeBlock', content: [{ type: 'text', text }] }] : [])
  return { words: codec().words(), characters: codec().characters() - pairs(text) }
}; const titleOf = (s: string) => s.trim().replace(/\s+/g, ' ')
function richIndex(editor: Editor): DocumentIndex {
  const runs: Run[] = [], headings: Heading[] = [], offsets: number[] = []; let pos = 0, at = 0, lines = 0
  function add(nodes: Node[], code: boolean) {
    const text = nodes.length === 1 ? nodes[0].text! : nodes.map(n => n.text).join('')
    runs.push({ pos, text, nodes: nodes.length > 1 || nodes[0].marks ? nodes : undefined, code }); offsets.push(at)
    at += text.length + 1; pos += text.length
  }; function visit({ type, content, attrs }: Node) {
    const start = ++pos; if (type !== 'paragraph' && type !== 'heading' && type !== 'codeBlock') {
      content?.forEach(visit); if (content) pos++; return
    } lines++; for (let i = 0, from = 0; content && i <= content.length; i++) {
      if (content[i]?.text != null) continue; if (i > from) add(content.slice(from, i), type === 'codeBlock')
      from = i + 1; if (content[i]) pos++
    }; const title = type === 'heading' && content && titleOf(content.map(n => n.text ?? ' ').join(''))
    if (title) headings.push({ level: Number(attrs?.level ?? 1), title, pos: start }); pos++
  } richTree(editor).content?.forEach(visit); const flat = runs.map(r => r.text).join('\n')
  return { runs, headings, offsets, flat, lines: lines || 1, words: editor.words(),
    get characters() { return editor.characters() - pairs(flat) } }
}; function sourceIndex(flat: string): DocumentIndex {
  const headings: Heading[] = [], lineStarts = [0]; let fence = '', above = -1
  for (let pos = 0, end = 0; end < flat.length; pos = end + 1) {
    end = flat.indexOf('\n', pos); if (end < 0) end = flat.length; else lineStarts.push(end + 1)
    const first = flat.charCodeAt(pos), line = first === 35 || first === 96 || first === 126 || first === 61 ||
      first === 45 || first === 32 ? flat.slice(pos, end) : ''
    const marker = line && /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1]
    const atx = line && !fence && /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]#+)?\s*$/.exec(line)
    if (marker) fence = !fence ? marker : marker.startsWith(fence) ? '' : fence
    else if (atx && titleOf(atx[2])) headings.push({ level: atx[1].length, pos, title: titleOf(atx[2]) })
    else if (line && !fence && above >= 0 && /^ {0,3}(=+|-+)[ \t]*$/.test(line))
      headings.push({ level: line.includes('=') ? 1 : 2, title: titleOf(flat.slice(above, pos - 1)), pos: above })
    above = !fence && !line && end > pos ? pos : -1
  }; return { flat, offsets: [0], runs: [{ pos: 0, text: flat }], headings, lineStarts, lines: lineStarts.length,
    ...count(flat) } }; export const buildIndex = (input: Editor | string) =>
  typeof input === 'string' ? sourceIndex(input) : richIndex(input)
function bound(n: number, before: (i: number) => boolean) {
  let lo = 0; for (let mid = n >>> 1; lo < n; mid = (lo + n) >>> 1) if (before(mid)) lo = mid + 1; else n = mid
  return lo
}; export const activeHeading = (list: Heading[], pos: number) => bound(list.length, i => list[i].pos <= pos) - 1
function fold(s: string) { const lower = s.toLowerCase()
  return lower.length === s.length ? lower : s.replace(/[A-Z]+/g, c => c.toLowerCase())
}; const wordBoundary = (text: string, from: number, to: number) => {
  const value = Array.from(text.slice(0, from)).at(-1) ?? '', next = Array.from(text.slice(to)).at(0) ?? ''
  return /[\p{L}\p{N}_]/u.test(value) || /[\p{L}\p{N}_]/u.test(next)
}; export function findMatches(index: DocumentIndex, query: string, options: FindOptions = {}): Matches {
  const hits: Matches = Object.assign([], { index }), { runs, offsets } = index
  if (!query || query.length > 1024 || /[\ud800-\udfff]/u.test(query)) return hits
  const folded = !options.caseSensitive && !options.regex, needle = folded ? fold(query) : query
  const text = folded ? index.lower ??= fold(index.flat) : index.flat; let matcher: RegExp
  try { matcher = options.regex ? new RegExp(query, 'gu' + (options.caseSensitive ? '' : 'i')) :
    new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') } catch { return hits }
  for (let match = matcher.exec(text); match && !hits.truncated; match = matcher.exec(text)) {
    const at = match.index, end = at + match[0].length; if (!match[0].length) { matcher.lastIndex++ ; continue }
    let i = 0; while (offsets[i + 1] <= at) i++
    const shift = runs[i].pos - offsets[i], from = at + shift, to = end + shift
    if (end > offsets[i] + runs[i].text.length || options.wholeWord && wordBoundary(text, at, end) ||
      options.scope && (from < options.scope.from || to > options.scope.to)) continue
    if (hits.length === 10000) hits.truncated = true; else hits.push({ from, to }) }; return hits
}; export function highlightMatches(editor: Editor, hits: Range[], current = -1) {
  const start = Math.max(0, Math.min(current - 250, hits.length - 500))
  const paint = (r: Range, i: number) => ({ ...r, kind: 'inline' as const,
    attrs: { class: i + start === current ? 'bg-amber-400/70' : 'bg-amber-400/30' } })
  try { editor.setDecorations('typedown-find', hits.slice(start, start + 500).map(paint)) } catch { /* Gone. */ }
}; let seeking = 0; export const cancelReach = () => { seeking++ }
function reach(editor: Editor, ref: RichEditorRef, pos: number, extent?: () => Extent | undefined) {
  const id = ++seeking, total = (editor.resolve(0) as { end: number }).end
  let low = [0, 0], high = [total, 0], left = Infinity, tries = 12
  async function step() { try { if (id !== seeking || editor.selection.anchor !== pos) return
      const top = (await ref.scrollOffset()).y, size = extent?.()
      const at = editor.coordsAtPos(pos) as { y: number } | null
      if (!size) return; if (at && Math.abs(at.y - top - size.height / 2) < size.height / 4) return
      const seen = [0.5, 0.25, 0.75].map(part => editor.posAtCoords({ x: 0, y: top + size.height * part }))
        .find(p => p != null), y = seen == null ? null : (editor.coordsAtPos(seen) as { y: number } | null)?.y
      if (y != null) seen! < pos ? low = [seen!, y] : high = [seen!, y]
      const end = high[0] === total ? size.content : high[1], gap = high[0] - low[0], even = gap > left / 2
      const guess = even ? (low[1] + end) / 2 : low[1] + (pos - low[0]) * (end - low[1]) / Math.max(1, gap)
      left = even ? Infinity : gap
      if (at) tries = Math.min(tries, 3), ref.scrollToPosition(pos, { block: 'center', animated: false })
      else if (y != null) ref.setScrollOffset({ x: 0, y: Math.max(0, guess - size.height / 2) })
      if (--tries > 0) setTimeout(step, 50) } catch { /* The view is gone. */ } } setTimeout(step, 50)
}; export function jumpTo(input: Editor | DocumentIndex, from: number, to = from, ref?: RichEditorRef | EditorRef,
  extent?: () => Extent | undefined) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < 0) return
  seeking++
  try { if ('dispatch' in input) { input.dispatch({ steps: [], selection: { type: 'text', anchor: from, head: to },
        meta: { addToHistory: false } })
      if (ref && 'scrollToPosition' in ref && !('node' in ref)) reach(input, ref, from, extent)
    } else if (ref && 'setSelections' in ref && Math.max(from, to) <= input.flat.length) {
      const starts = input.lineStarts!, line = (pos: number) => bound(starts.length, i => starts[i] <= pos) - 1
      const at = (pos: number) => ({ line: line(pos), column: pos - starts[line(pos)] })
      ref.setSelections([{ anchor: at(from), head: at(to) }]) } } catch { /* The position no longer exists. */ }
}; export function replaceMatches(editor: Editor, hits: Matches, value: string, current?: number) {
  const list = current == null ? hits : hits.slice(current, current + 1), runs = hits.index?.runs ?? []
  const steps: RichStepJSON[] = [], pos = (list[0]?.from ?? 0) + value.length, revision = editor.revision
  if (!list.length || current == null && hits.truncated || !editor.isEditable || editor.composing)
    return { count: 0, pos }; let i = 0; for (const { from, to } of list) {
    while (runs[i + 1]?.pos <= from) i++; let node = runs[i]?.nodes?.[0], end = runs[i]?.pos ?? 0
    for (const n of runs[i]?.nodes ?? []) if ((end += n.text!.length) > from) { node = n; break }
    const content = value ? [{ type: 'text', text: value, marks: node?.marks }] : []
    steps.push({ stepType: 'replace', from, to, slice: { content } })
  }; editor.dispatch({ steps: steps.reverse(), selection: { type: 'text', anchor: pos, head: pos },
    meta: { 'closeHistory$': true } }); return { count: editor.revision === revision ? 0 : list.length, pos }
}; const cjk = String.raw`[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]`
const latin = String.raw`[A-Za-z0-9\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff]`
const seam = new RegExp(`(?<=${cjk})(?=${latin})|(?<=${latin})(?=${cjk})`, 'gu')
const spared = new RegExp(String.raw`\$[^$\n]+\$|(?:[A-Za-z][\w+.-]*:\/\/|[Ww]{3}\.)\S+|[\w.+-]+@[\w.-]+|` +
  String.raw`<[^<>\n]+>|!?\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\])|\[\^[^\]\n]+\]`, 'g')
export function spaceCjk(editor: Editor, scope?: Range) {
  const seams: [number, Node['marks']][] = [], blocks = richTree(editor).content ?? []
  for (const run of richIndex(editor).runs) if (!run.code) {
    const nodes = run.nodes ?? [{ type: 'text', text: run.text }]
    const text = nodes.map(n => n.marks?.some(m => m.type === 'code') ? 'a'.repeat(n.text!.length) : n.text)
      .join(''); let i = 0, end = nodes[0].text!.length
    for (const { index: at } of text.replace(spared, s => (/^[<![]/.test(s) ? ' ' : 'a').repeat(s.length))
      .matchAll(seam)) { while (at > end) end += nodes[++i].text!.length
      const pos = run.pos + at, marks = nodes[i].marks?.filter(m => at < end ||
        nodes[i + 1].marks?.some(o => JSON.stringify(o) === JSON.stringify(m)))
      if (!scope || pos > scope.from && pos < scope.to) seams.push([pos, marks])
    } }; if (!seams.length || !editor.isEditable || editor.composing) return 0
  let k = 0, pos = 0, from = 0, to = 0, first = -1, last = 0; const fill = (n: Node, start: number): Node[] => {
    const end = start + sizeOf(n), parts: Node[] = []; if (!(seams[k]?.[0] < end)) return [n]
    if (n.text == null) return [{ ...n, content: n.content!.flatMap(c =>
      fill(c, (start += sizeOf(c)) - sizeOf(c) + 1)) }]; for (let cut = 0; cut < n.text.length; k++) {
      const next = seams[k]?.[0] < end ? seams[k][0] - start : n.text.length
      parts.push({ ...n, text: n.text.slice(cut, next) }, { type: 'text', text: ' ', marks: seams[k]?.[1] })
      cut = next
    } k--; return parts.slice(0, -1).filter(part => part.text) }; const content = blocks.map((n, i) => {
    const next = fill(n, pos)[0]; if (next !== n && first < 0) [first, from] = [i, pos]
    pos += sizeOf(n); if (next !== n) [last, to] = [i, pos]; return next
  }); const selection = { ...editor.selection }; for (const end of ['anchor', 'head'] as const)
    if (selection[end] != null) selection[end]! += seams.filter(s => s[0] < selection[end]!).length
  editor.dispatch({ steps: [{ stepType: 'replace', from, to, slice: { content: content.slice(first, last + 1) } }],
    selection, meta: { 'closeHistory$': true } }); return seams.length
}; export function createFinder(tab: () => Tab, changed: (tab: Tab) => void) {
  const visible = signal(false), replacing = signal(false), query = signal(''), replacement = signal('')
  const caseSensitive = signal(false), wholeWord = signal(false), regex = signal(false)
  const inSelection = signal(false)
  const selectionAvailable = signal(false); const total = signal(0), current = signal(-1)
  let hits: Matches = [], timer: ReturnType<typeof setTimeout> | undefined, serial = -1
  let scope: Range | undefined
  const source = () => { const view = tab().view(); return view.kind === 'source' ? view.ref : undefined }
  const selection = () => { const view = tab().view(); if (view.kind === 'rich') {
      const { anchor = 0, head = 0 } = view.doc.editor.selection
      const from = Math.min(anchor, head), to = Math.max(anchor, head)
      return from === to ? undefined : { from, to }
    }; const selected = view.selections?.at(-1), index = tab().refresh()
    if (!selected || !index.lineStarts) return undefined
    const at = (pos: { line: number; column: number }) => (index.lineStarts![pos.line] ?? 0) + pos.column
    const from = at(selected.anchor), to = at(selected.head)
    return from === to ? undefined : { from: Math.min(from, to), to: Math.max(from, to) } }
  const search = () => ({ query: query(), caseSensitive: caseSensitive(), wholeWord: wholeWord(), regex: regex(),
    inSelection: inSelection() }); function show(index: number) {
    const editor = tab().editor(); current.set(index); if (editor) highlightMatches(editor, hits, index)
    if (hits[index]) tab().jump(hits[index].from, hits[index].to, false) }; function run(pos?: number) {
    const editor = visible() ? tab().editor() : null, { anchor = 0, head = 0 } = editor?.selection ?? {}
    clearTimeout(timer); timer = undefined; if (!editor) return
    hits = findMatches(tab().refresh(), query(), { ...search(), scope: inSelection() ? scope : undefined })
    serial = tab().serial; total.set(hits.length)
    show(hits.length ? bound(hits.length, i => hits[i].from < (pos ?? Math.min(anchor, head))) % hits.length : -1)
  }; function open(replace = false) { replacing.set(replace)
    scope = selection(); selectionAvailable.set(!!scope); inSelection.set(false)
    visible.set(true); run(); finder.field?.focus(); finder.field?.setSelection(0, query().length)
  }; function close(focus = true) {
    clearTimeout(timer); if (!visible()) return; hits = []; visible.set(false); total.set(0)
    show(-1); if (focus) tab().view().ref?.focus()
  }; function schedule(delay = 90) { clearTimeout(timer); if (visible()) timer = setTimeout(run, delay)
  }; function move(step: number) { if (!visible()) return open()
    if (!tab().editor()) return source()?.run(step < 0 ? 'findPrevious' : 'findNext')
    if (timer != null || tab().serial !== serial) return run()
    if (hits.length) show((current() + step + hits.length) % hits.length)
  }; function replace(all: boolean) { const target = tab(), editor = target.editor(), value = replacement()
    if (target.composing || !visible()) return
    if (!editor) return all ? source()?.replaceAll(value) : source()?.replace(value)
    if (timer != null || target.serial !== serial) run()
    const result = replaceMatches(editor, hits, value, all ? undefined : current())
    if (result.count) changed(target); if (result.count) run(result.pos) }
  const finder = { visible, replacing, query, replacement, caseSensitive, wholeWord, regex, inSelection,
    selectionAvailable, total, current,
    open, close, schedule, move, replace, search, field: undefined as InputRef | undefined, edited: () => {
      if (inSelection()) { inSelection.set(false); selectionAvailable.set(false); scope = undefined }
      if (tab().serial !== serial) schedule(220)
    }, report: (r: EditorSearchResult) => { total.set(r.count); current.set(r.current ?? -1) } }; return finder
}
