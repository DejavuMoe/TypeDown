import { signal, type InputRef } from 'nsh'
import type { EditorRef, EditorSearchResult, RichEditorRef, RichEditorSession as Editor, RichNodeJSON as Node,
  RichRange as Range, RichStepJSON } from 'nsh/base'
import { codec, richTree, sizeOf } from './markdown'
import type { Tab } from './workspace'

type Heading = { level: number; title: string; pos: number }
type Matches = Range[] & { index?: DocumentIndex; truncated?: boolean }
type Run = { pos: number; text: string; nodes?: Node[]; code?: boolean }
type FindOptions = { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean; scope?: Range }
export type DocumentIndex = { flat: string; lower?: string; offsets: number[]; runs: Run[]
  headings: Heading[]; words: number; characters: number; lines: number; lineStarts?: number[] }
// What a rich view last reported of its scrolling: the height of what it scrolls, and its own.
export type Extent = { content: number; height: number }
const pairs = (text: string) => text.match(/[\ud800-\udbff][\udc00-\udfff]/g)?.length ?? 0
// The native counter knows Unicode words. Source text is counted in the shared scratch session, and a character
// outside the basic plane counts once.
export function count(text: string) {
  codec().setContent(text ? [{ type: 'codeBlock', content: [{ type: 'text', text }] }] : [])
  return { words: codec().words(), characters: codec().characters() - pairs(text) }
}
const titleOf = (s: string) => s.trim().replace(/\s+/g, ' ')
// One walk gives the outline and every run of text with its position. The runs join into one string to search.
// Only the counts popover reads the characters, so they are counted when asked for.
function richIndex(editor: Editor): DocumentIndex {
  const runs: Run[] = [], headings: Heading[] = [], offsets: number[] = []
  let pos = 0, at = 0, lines = 0
  function add(nodes: Node[], code: boolean) {
    const text = nodes.length === 1 ? nodes[0].text! : nodes.map(n => n.text).join('')
    runs.push({ pos, text, nodes: nodes.length > 1 || nodes[0].marks ? nodes : undefined, code })
    offsets.push(at)
    at += text.length + 1
    pos += text.length
  }
  function visit({ type, content, attrs }: Node) {
    const start = ++pos
    if (type !== 'paragraph' && type !== 'heading' && type !== 'codeBlock') {
      content?.forEach(visit)
      if (content) pos++
      return
    }
    lines++
    for (let i = 0, from = 0; content && i <= content.length; i++) {
      if (content[i]?.text != null) continue
      if (i > from) add(content.slice(from, i), type === 'codeBlock')
      from = i + 1
      if (content[i]) pos++
    }
    const title = type === 'heading' && content && titleOf(content.map(n => n.text ?? ' ').join(''))
    if (title) headings.push({ level: Number(attrs?.level ?? 1), title, pos: start })
    pos++
  }
  richTree(editor).content?.forEach(visit)
  const flat = runs.map(r => r.text).join('\n')
  return { runs, headings, offsets, flat, lines: lines || 1, words: editor.words(),
    get characters() { return editor.characters() - pairs(flat) } }
}
// Source text is one run. Its outline reads ATX and setext headings outside code fences.
function sourceIndex(flat: string): DocumentIndex {
  const headings: Heading[] = [], lineStarts = [0]
  let fence = '', above = -1
  for (let pos = 0, end = 0; end < flat.length; pos = end + 1) {
    end = flat.indexOf('\n', pos)
    if (end < 0) end = flat.length
    else lineStarts.push(end + 1)
    // Only a line that opens with #, a fence, an underline or a space is looked at. The rest is prose.
    const first = flat.charCodeAt(pos), line = first === 35 || first === 96 || first === 126 || first === 61 ||
      first === 45 || first === 32 ? flat.slice(pos, end) : ''
    const marker = line && /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1]
    const atx = line && !fence && /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]#+)?\s*$/.exec(line)
    if (marker) fence = !fence ? marker : marker.startsWith(fence) ? '' : fence
    else if (atx && titleOf(atx[2])) headings.push({ level: atx[1].length, pos, title: titleOf(atx[2]) })
    else if (line && !fence && above >= 0 && /^ {0,3}(=+|-+)[ \t]*$/.test(line))
      headings.push({ level: line.includes('=') ? 1 : 2, title: titleOf(flat.slice(above, pos - 1)), pos: above })
    above = !fence && !line && end > pos ? pos : -1
  }
  return { flat, offsets: [0], runs: [{ pos: 0, text: flat }], headings, lineStarts, lines: lineStarts.length,
    ...count(flat) }
}
export const buildIndex = (input: Editor | string) =>
  typeof input === 'string' ? sourceIndex(input) : richIndex(input)
// The first of `n` sorted items that `before` does not hold for.
function bound(n: number, before: (i: number) => boolean) {
  let lo = 0
  for (let mid = n >>> 1; lo < n; mid = (lo + n) >>> 1) if (before(mid)) lo = mid + 1; else n = mid
  return lo
}
export const activeHeading = (list: Heading[], pos: number) => bound(list.length, i => list[i].pos <= pos) - 1
// Lowercasing may change a string's length. Then only ASCII is folded, so offsets keep matching the original.
function fold(s: string) {
  const lower = s.toLowerCase()
  return lower.length === s.length ? lower : s.replace(/[A-Z]+/g, c => c.toLowerCase())
}
const wordBoundary = (text: string, from: number, to: number) => {
  const value = Array.from(text.slice(0, from)).at(-1) ?? '', next = Array.from(text.slice(to)).at(0) ?? ''
  return /[\p{L}\p{N}_]/u.test(value) || /[\p{L}\p{N}_]/u.test(next)
}
// A match never spans two blocks. Literal matching keeps the old folded-string fast path, while the same loop
// handles native-style options and protects invalid regular expressions from escaping into the editor.
export function findMatches(index: DocumentIndex, query: string, options: FindOptions = {}): Matches {
  const hits: Matches = Object.assign([], { index }), { runs, offsets } = index
  if (!query || query.length > 1024 || /[\ud800-\udfff]/u.test(query)) return hits
  const folded = !options.caseSensitive && !options.regex, needle = folded ? fold(query) : query
  const text = folded ? index.lower ??= fold(index.flat) : index.flat
  let matcher: RegExp
  try { matcher = options.regex ? new RegExp(query, 'gu' + (options.caseSensitive ? '' : 'i')) :
    new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') } catch { return hits }
  for (let match = matcher.exec(text); match && !hits.truncated; match = matcher.exec(text)) {
    const at = match.index, end = at + match[0].length
    if (!match[0].length) { matcher.lastIndex++ ; continue }
    let i = 0
    while (offsets[i + 1] <= at) i++
    const shift = runs[i].pos - offsets[i], from = at + shift, to = end + shift
    if (end > offsets[i] + runs[i].text.length || options.wholeWord && wordBoundary(text, at, end) ||
      options.scope && (from < options.scope.from || to > options.scope.to)) continue
    if (hits.length === 10000) hits.truncated = true
    else hits.push({ from, to })
  }
  return hits
}
// Paints up to 500 matches around the current one.
export function highlightMatches(editor: Editor, hits: Range[], current = -1) {
  const start = Math.max(0, Math.min(current - 250, hits.length - 500))
  const paint = (r: Range, i: number) => ({ ...r, kind: 'inline' as const,
    attrs: { class: i + start === current ? 'bg-amber-400/70' : 'bg-amber-400/30' } })
  try { editor.setDecorations('typedown-find', hits.slice(start, start + 500).map(paint)) } catch { /* Gone. */ }
}
// The editor measures its blocks as they come near the view. Until then it can neither place one nor scroll to it,
// so a far position is approached by its share of the height between two measured places, until it has its own.
let seeking = 0
function reach(editor: Editor, ref: RichEditorRef, pos: number, extent?: () => Extent | undefined) {
  const id = ++seeking, total = (editor.resolve(0) as { end: number }).end
  const show = () => ref.scrollToPosition(pos, { block: 'center', animated: false })
  let low = [0, 0], high = [total, 0], left = Infinity, tries = 12
  async function step() {
    try {
      const top = (await ref.scrollOffset()).y, size = extent?.(), at = editor.coordsAtPos(pos) as { y: number } | null
      if (id !== seeking || editor.selection.anchor !== pos || !size) return
      // It has arrived once it stands in the middle half of the view.
      if (at && Math.abs(at.y - top - size.height / 2) < size.height / 4) return
      const seen = [0.5, 0.25, 0.75].map(part => editor.posAtCoords({ x: 0, y: top + size.height * part }))
        .find(p => p != null), y = seen == null ? null : (editor.coordsAtPos(seen) as { y: number } | null)?.y
      if (y != null) seen! < pos ? low = [seen!, y] : high = [seen!, y]
      // A guess that did not halve what is left to search is followed by the middle of it.
      const end = high[0] === total ? size.content : high[1], gap = high[0] - low[0], even = gap > left / 2
      const guess = even ? (low[1] + end) / 2 : low[1] + (pos - low[0]) * (end - low[1]) / Math.max(1, gap)
      left = even ? Infinity : gap
      // Measuring what lies above a place can move it after it was shown, so a measured one is shown up to three times.
      if (at) tries = Math.min(tries, 3), show()
      else if (y != null) ref.setScrollOffset({ x: 0, y: Math.max(0, guess - size.height / 2) })
      if (--tries > 0) setTimeout(step, 50)
    } catch { /* The view is gone. */ }
  }
  show()
  setTimeout(step, 50)
}
// Moves the selection without adding to the history, and shows it when a view is given. `extent` is what that view
// last reported of its scrolling.
export function jumpTo(input: Editor | DocumentIndex, from: number, to = from, ref?: RichEditorRef | EditorRef,
  extent?: () => Extent | undefined) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < 0) return
  try {
    if ('dispatch' in input) {
      input.dispatch({ steps: [], selection: { type: 'text', anchor: from, head: to },
        meta: { addToHistory: false } })
      if (ref && 'scrollToPosition' in ref) reach(input, ref, from, extent)
    } else if (ref && 'setSelections' in ref && Math.max(from, to) <= input.flat.length) {
      const starts = input.lineStarts!, line = (pos: number) => bound(starts.length, i => starts[i] <= pos) - 1
      const at = (pos: number) => ({ line: line(pos), column: pos - starts[line(pos)] })
      ref.setSelections([{ anchor: at(from), head: at(to) }])
    }
  } catch { /* The position no longer exists. */ }
}
// Replaces every match, or one, as a single undo step. Each step touches only its own text and keeps its marks.
export function replaceMatches(editor: Editor, hits: Matches, value: string, current?: number) {
  const list = current == null ? hits : hits.slice(current, current + 1), runs = hits.index?.runs ?? []
  const steps: RichStepJSON[] = [], pos = (list[0]?.from ?? 0) + value.length, revision = editor.revision
  if (!list.length || current == null && hits.truncated || !editor.isEditable || editor.composing)
    return { count: 0, pos }
  let i = 0
  for (const { from, to } of list) {
    while (runs[i + 1]?.pos <= from) i++
    let node = runs[i]?.nodes?.[0], end = runs[i]?.pos ?? 0
    for (const n of runs[i]?.nodes ?? []) if ((end += n.text!.length) > from) { node = n; break }
    const content = value ? [{ type: 'text', text: value, marks: node?.marks }] : []
    steps.push({ stepType: 'replace', from, to, slice: { content } })
  }
  editor.dispatch({ steps: steps.reverse(), selection: { type: 'text', anchor: pos, head: pos },
    meta: { 'closeHistory$': true } })
  return { count: editor.revision === revision ? 0 : list.length, pos }
}
// A space belongs where Han or kana meets a Latin, Greek or Cyrillic letter or a digit. Inline code, a formula and
// an address each count as one such letter, so a space goes beside them and never inside. Tags, footnote marks
// and links written out as text are left alone, and so is every code block.
const cjk = String.raw`[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]`
const latin = String.raw`[A-Za-z0-9\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff]`
const seam = new RegExp(`(?<=${cjk})(?=${latin})|(?<=${latin})(?=${cjk})`, 'gu')
const spared = new RegExp(String.raw`\$[^$\n]+\$|(?:[A-Za-z][\w+.-]*:\/\/|[Ww]{3}\.)\S+|[\w.+-]+@[\w.-]+|` +
  String.raw`<[^<>\n]+>|!?\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\])|\[\^[^\]\n]+\]`, 'g')
// Spaces every seam of the document, or of `scope`, and tells how many spaces went in. A space takes the marks of
// the text it splits, or those the texts on both its sides share. However many there are, they go in as one step
// that replaces the blocks from the first seam to the last, so the pass and its undo stay quick in a long document.
export function spaceCjk(editor: Editor, scope?: Range) {
  const seams: [number, Node['marks']][] = [], blocks = richTree(editor).content ?? []
  for (const run of richIndex(editor).runs) if (!run.code) {
    const nodes = run.nodes ?? [{ type: 'text', text: run.text }]
    const text = nodes.map(n => n.marks?.some(m => m.type === 'code') ? 'a'.repeat(n.text!.length) : n.text).join('')
    let i = 0, end = nodes[0].text!.length
    for (const { index: at } of text.replace(spared, s => (/^[<![]/.test(s) ? ' ' : 'a').repeat(s.length))
      .matchAll(seam)) {
      while (at > end) end += nodes[++i].text!.length
      const pos = run.pos + at, marks = nodes[i].marks?.filter(m => at < end ||
        nodes[i + 1].marks?.some(o => JSON.stringify(o) === JSON.stringify(m)))
      if (!scope || pos > scope.from && pos < scope.to) seams.push([pos, marks])
    }
  }
  if (!seams.length || !editor.isEditable || editor.composing) return 0
  let k = 0, pos = 0, from = 0, to = 0, first = -1, last = 0
  // A node without a seam is kept as it is. A text node is cut at each of its seams, around a space.
  const fill = (n: Node, start: number): Node[] => {
    const end = start + sizeOf(n), parts: Node[] = []
    if (!(seams[k]?.[0] < end)) return [n]
    if (n.text == null) return [{ ...n, content: n.content!.flatMap(c => fill(c, (start += sizeOf(c)) - sizeOf(c) + 1)) }]
    for (let cut = 0; cut < n.text.length; k++) {
      const next = seams[k]?.[0] < end ? seams[k][0] - start : n.text.length
      parts.push({ ...n, text: n.text.slice(cut, next) }, { type: 'text', text: ' ', marks: seams[k]?.[1] })
      cut = next
    }
    k--
    return parts.slice(0, -1).filter(part => part.text)
  }
  const content = blocks.map((n, i) => {
    const next = fill(n, pos)[0]
    if (next !== n && first < 0) [first, from] = [i, pos]
    pos += sizeOf(n)
    if (next !== n) [last, to] = [i, pos]
    return next
  })
  // The selection stays on what it held: each of its ends moves by the spaces that went in before it.
  const selection = { ...editor.selection }
  for (const end of ['anchor', 'head'] as const)
    if (selection[end] != null) selection[end]! += seams.filter(s => s[0] < selection[end]!).length
  editor.dispatch({ steps: [{ stepType: 'replace', from, to, slice: { content: content.slice(first, last + 1) } }],
    selection, meta: { 'closeHistory$': true } })
  return seams.length
}

// The find bar's state. A rich document is searched here. A source editor searches itself and reports the result.
export function createFinder(tab: () => Tab, changed: (tab: Tab) => void) {
  const visible = signal(false), replacing = signal(false), query = signal(''), replacement = signal('')
  const caseSensitive = signal(false), wholeWord = signal(false), regex = signal(false), inSelection = signal(false)
  const selectionAvailable = signal(false)
  const total = signal(0), current = signal(-1)
  let hits: Matches = [], timer: ReturnType<typeof setTimeout> | undefined, serial = -1
  let scope: Range | undefined
  const source = () => { const view = tab().view(); return view.kind === 'source' ? view.ref : undefined }
  const selection = () => {
    const view = tab().view()
    if (view.kind === 'rich') {
      const { anchor = 0, head = 0 } = view.doc.editor.selection, from = Math.min(anchor, head), to = Math.max(anchor, head)
      return from === to ? undefined : { from, to }
    }
    const selected = view.selections?.at(-1), index = tab().refresh()
    if (!selected || !index.lineStarts) return undefined
    const at = (pos: { line: number; column: number }) => (index.lineStarts![pos.line] ?? 0) + pos.column
    const from = at(selected.anchor), to = at(selected.head)
    return from === to ? undefined : { from: Math.min(from, to), to: Math.max(from, to) }
  }
  const search = () => ({ query: query(), caseSensitive: caseSensitive(), wholeWord: wholeWord(), regex: regex(),
    inSelection: inSelection() })
  function show(index: number) {
    const editor = tab().editor()
    current.set(index)
    if (editor) highlightMatches(editor, hits, index)
    if (hits[index]) tab().jump(hits[index].from, hits[index].to, false)
  }
  // A search starts where the selection does, so searching again keeps the match that is already selected.
  function run(pos?: number) {
    const editor = visible() ? tab().editor() : null, { anchor = 0, head = 0 } = editor?.selection ?? {}
    clearTimeout(timer)
    timer = undefined
    if (!editor) return
    hits = findMatches(tab().refresh(), query(), { ...search(), scope: inSelection() ? scope : undefined })
    serial = tab().serial
    total.set(hits.length)
    show(hits.length ? bound(hits.length, i => hits[i].from < (pos ?? Math.min(anchor, head))) % hits.length : -1)
  }
  function open(replace = false) {
    replacing.set(replace)
    scope = selection()
    selectionAvailable.set(!!scope)
    inSelection.set(false)
    visible.set(true)
    run()
    finder.field?.focus()
    finder.field?.setSelection(0, query().length)
  }
  function close(focus = true) {
    clearTimeout(timer)
    if (!visible()) return
    hits = []
    visible.set(false)
    total.set(0)
    show(-1)
    if (focus) tab().view().ref?.focus()
  }
  // Searches again once typing pauses: in the find field, or in a rich document, whose edits move the matches.
  function schedule(delay = 90) {
    clearTimeout(timer)
    if (visible()) timer = setTimeout(run, delay)
  }
  function move(step: number) {
    if (!visible()) return open()
    if (!tab().editor()) return source()?.run(step < 0 ? 'findPrevious' : 'findNext')
    if (timer != null || tab().serial !== serial) return run()
    if (hits.length) show((current() + step + hits.length) % hits.length)
  }
  function replace(all: boolean) {
    const target = tab(), editor = target.editor(), value = replacement()
    if (target.composing || !visible()) return
    if (!editor) return all ? source()?.replaceAll(value) : source()?.replace(value)
    if (timer != null || target.serial !== serial) run()
    const result = replaceMatches(editor, hits, value, all ? undefined : current())
    if (result.count) changed(target)
    if (result.count) run(result.pos)
  }
  const finder = { visible, replacing, query, replacement, caseSensitive, wholeWord, regex, inSelection, selectionAvailable, total, current,
    open, close, schedule, move, replace, search,
    field: undefined as InputRef | undefined,
    edited: () => {
      if (inSelection()) { inSelection.set(false); selectionAvailable.set(false); scope = undefined }
      if (tab().serial !== serial) schedule(220)
    },
    report: (r: EditorSearchResult) => { total.set(r.count); current.set(r.current ?? -1) } }
  return finder
}
