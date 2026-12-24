import { reduceMotion, signal, type InputRef } from 'nsh'
import type { EditorRef, EditorSearchResult, RichEditorRef, RichEditorSession as Editor, RichNodeJSON as Node,
  RichRange as Range, RichStepJSON } from 'nsh/base'
import { alive, blocksOf, codec, contentSize, createDocument, decorate, richTree, sizeOf } from './markdown'
import { weigh } from './weight'; import type { Tab } from './workspace'
type Heading = { level: number; title: string; pos: number }
type Matches = Range[] & { index?: DocumentIndex; truncated?: boolean }
// A run of text knows the formulas it touches, which spacing reads as Latin text beside it.
export type Run = { pos: number; text: string; nodes?: Node[]; code?: boolean; language?: string; before?: Node
  after?: Node }
type FindOptions = { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean; scope?: Range }
export type DocumentIndex = { flat: string; lower?: string; offsets: number[]; runs: Run[]
  headings: Heading[]; words: number; characters: number; lines: number; lineStarts?: number[]
  atoms?: { pos: number; text: string }[] }
export type Extent = { content: number; height: number; top: number }
const pairs = (text: string) => text.match(/[\ud800-\udbff][\udc00-\udfff]/g)?.length ?? 0
export function count(text: string) {
  codec().setContent(text ? [{ type: 'codeBlock', content: [{ type: 'text', text }] }] : [])
  return { words: codec().words(), characters: codec().characters() - pairs(text) }
}; const titleOf = (s: string) => s.trim().replace(/\s+/g, ' ')
// A formula or a diagram counts as the source it shows, as a code block counts its code: the editor counts
// each of them as one character and no word.
function sources(texts: string[]) { if (!texts.length) return { words: 0, characters: 0 }
  const { words, characters } = count(texts.join('\n'))
  return { words, characters: characters - (texts.length - 1) - texts.length }
}
function richIndex(editor: Editor): DocumentIndex {
  const runs: Run[] = [], headings: Heading[] = [], offsets: number[] = []
  const atoms: { pos: number; text: string }[] = []
  let pos = 0, at = 0, lines = 0
  const formula = (n?: Node) => n?.type === 'mathInline' ? n : undefined
  function add(nodes: Node[], code: boolean, language?: unknown, before?: Node, after?: Node) {
    const text = nodes.length === 1 ? nodes[0].text! : nodes.map(n => n.text).join('')
    runs.push({ pos, text, nodes: nodes.length > 1 || nodes[0].marks ? nodes : undefined, code,
      ...code ? { language: String(language ?? '') } : {}, ...before && { before }, ...after && { after } })
    offsets.push(at); at += text.length + 1; pos += text.length
  }; const atom = (text: unknown) => atoms.push({ pos, text: String(text ?? '') })
  function visit({ type, content, attrs }: Node) {
    const start = ++pos; if (type !== 'paragraph' && type !== 'heading' && type !== 'codeBlock') {
      if (type === 'diagram' || type === 'mathBlock' || type === 'frontmatter' || type === 'htmlBlock')
        atom(attrs?.source ?? attrs?.tex)
      else if (type === 'footnoteDef') atom(attrs?.text)
      // The titles a table of contents repeats are counted where they stand.
      else if (type === 'toc') atom('')
      content?.forEach(visit); if (content) pos++; return
    } lines++; for (let i = 0, from = 0; content && i <= content.length; i++) {
      if (content[i]?.text != null) continue
      if (i > from) add(content.slice(from, i), type === 'codeBlock', attrs?.language, formula(content[from - 1]),
        formula(content[i]))
      if (content[i]?.type === 'mathInline') atom(content[i].attrs?.tex)
      from = i + 1; if (content[i]) pos++
    }; const title = type === 'heading' && content && titleOf(content.map(n => n.text ?? ' ').join(''))
    if (title) headings.push({ level: Number(attrs?.level ?? 1), title, pos: start }); pos++
  } richTree(editor).content?.forEach(visit); const flat = runs.map(r => r.text).join('\n')
  const extra = sources(atoms.map(a => a.text))
  return { runs, headings, offsets, flat, atoms, lines: lines || 1, words: editor.words() + extra.words,
    get characters() { return editor.characters() - pairs(flat) + extra.characters } }
} // Front matter at the head of a file, YAML between --- and TOML between +++, holds no heading, and its closing
// line underlines none. It is read as the editor reads it: closed, and not text with headings after a blank line.
function frontMatter(flat: string) {
  const open = /^(---|\+\+\+)[ \t\r]*\n/.exec(flat); if (!open) return 0
  const close = open[1] === '---' ? /^(?:---|\.\.\.)[ \t\r]*$/gm : /^\+\+\+[ \t\r]*$/gm
  close.lastIndex = open[0].length; const found = close.exec(flat); if (!found) return 0
  const body = flat.slice(open[0].length, found.index)
  return /^[ \t\r]*(?:\n|$)/.test(body) && /^#{1,6}[^\S\n]/m.test(body) ? 0 : found.index + found[0].length
} function sourceIndex(flat: string, counts = count(flat)): DocumentIndex {
  const headings: Heading[] = [], lineStarts = [0], head = frontMatter(flat); let fence = '', above = -1
  for (let pos = 0, end = 0; end < flat.length; pos = end + 1) {
    end = flat.indexOf('\n', pos); if (end < 0) end = flat.length; else lineStarts.push(end + 1)
    if (pos < head) continue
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
    words: counts.words, characters: counts.characters } }
export const buildIndex = (input: Editor | string, counts?: { words: number; characters: number }) =>
  typeof input === 'string' ? sourceIndex(input, counts) : richIndex(input)
// What the source of a document counts: what the page counts, and not the marks of its Markdown. It starts from the
// page's own count, and an edit reads again only the blocks it changed, before and after.
export type Tally = { text: string; words: number; characters: number; raws?: string[] }
export function recount(text: string, was: Tally): Tally { if (text === was.text) return was
  const old = was.raws ?? blocksOf(was.text), raws = blocksOf(text), short = Math.min(old.length, raws.length)
  let head = 0, tail = 0; while (head < short && old[head] === raws[head]) head++
  while (tail < short - head && old[old.length - 1 - tail] === raws[raws.length - 1 - tail]) tail++
  // Only the first block can be front matter: a word before the others keeps them from being read as it.
  // A block too large for the page is not made into one for its words: both are then counted as they are written.
  const parts = [old, raws].map(list => list.slice(head, list.length - tail).join('\n\n'))
  const large = parts.some(part => weigh(part) !== 'light'), [gone, come] = parts.map(part => {
    if (large) return count(part); const doc = createDocument((head ? 'x\n\n' : '') + part, '', true)
    try { const { words, characters } = buildIndex(doc.editor); return { words, characters } } finally { doc.dispose() } })
  return { text, raws, words: was.words - gone.words + come.words,
    characters: was.characters - gone.characters + come.characters }
}
function bound(n: number, before: (i: number) => boolean) {
  let lo = 0; for (let mid = n >>> 1; lo < n; mid = (lo + n) >>> 1) if (before(mid)) lo = mid + 1; else n = mid
  return lo
} // The words of a part of the document, with the formulas and diagrams in it as their source. All of it has as many as
// the document says it has.
export function wordsIn(index: DocumentIndex, from: number, to: number) {
  const { runs, atoms = [], words } = index, last = runs.at(-1), parts: string[] = []
  if ((!last || to >= last.pos + last.text.length) && from <= (runs[0]?.pos ?? 0) &&
    atoms.every(({ pos }) => pos >= from && pos < to)) return words
  for (let i = bound(runs.length, i => runs[i].pos + runs[i].text.length <= from); runs[i]?.pos < to; i++)
    parts.push(runs[i].text.slice(Math.max(0, from - runs[i].pos), to - runs[i].pos))
  for (const { pos, text } of atoms) if (pos >= from && pos < to) parts.push(text)
  return parts.length ? count(parts.join('\n')).words : 0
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
  decorate(editor, 'typedown-find', hits.slice(start, start + 500).map(paint))
}; let seeking = 0, glide = 0, put = 0, watch: ReturnType<typeof setTimeout> | undefined
// Ends a jump that is on its way, and lets go of its view: a view that is still held cannot leave.
export const cancelReach = () => { seeking++; glide = 0; put = Date.now(); clearTimeout(watch); watch = undefined }
// While a jump glides, nothing else may scroll the view under it: typewriter centering waits for it to land.
export const gliding = () => Date.now() < glide
type Seek = { id: number; editor: Editor; ref: RichEditorRef; pos: number; caret: number; extent?: () => Extent | undefined
  block: 'start' | 'center'; smooth: boolean; total: number; low: number[]; high: number[]; left: number
  tries: number; wait: number; sent?: number }
const rests = (s: Seek, y: number, top: number, tall: number) => s.block === 'start' ?
  y > top - 4 && y < top + tall / 2 : Math.abs(y - top - tall / 2) < tall / 4
// Where the view would scroll to, and whether it can: a place already there, or one the ends of the document
// keep it from, is left alone.
function held(s: Seek, y: number, top: number, size: Extent) {
  const max = size.content - size.height, want = s.block === 'start' ? y : y - size.height / 2
  return max <= 0 || Math.abs(top - want) < 2 || (want <= 0 ? top <= 0 : want >= max && top >= max - 1)
}; function land(s: Seek) { if (s.smooth) glide = Date.now() + 700, s.wait = 520
  s.ref.scrollToPosition(s.pos, { block: s.block, animated: s.smooth })
} // The steps of a jump share its state and nothing else, so the last of them leaves nothing that holds the view.
async function step(s: Seek) { const { editor, ref, pos, total } = s; watch = undefined
  try { if (s.id !== seeking || !alive(editor) || editor.selection.anchor !== s.caret) return
    const top = (await ref.scrollOffset()).y, size = s.extent?.(); if (s.id !== seeking || !size) return
    const at = editor.coordsAtPos(pos) as { y: number } | null
    if (at && (rests(s, at.y, top, size.height) || held(s, at.y, top, size))) return
    // The place is where it was when the view was sent to it, and the view is elsewhere: the reader took it there,
    // by the scroll bar, which tells of itself in no other way. It is not pulled back.
    if (at && s.sent != null && Math.abs(at.y - s.sent) < 2) { glide = 0; return }
    const seen = [0.5, 0.25, 0.75].map(part => editor.posAtCoords({ x: 0, y: top + size.height * part }))
      .find(p => p != null), y = seen == null ? null : (editor.coordsAtPos(seen) as { y: number } | null)?.y
    if (y != null) seen! < pos ? s.low = [seen!, y] : s.high = [seen!, y]
    const { low, high } = s, end = high[0] === total ? size.content : high[1], gap = high[0] - low[0]
    const even = gap > s.left / 2
    const guess = even ? (low[1] + end) / 2 : low[1] + (pos - low[0]) * (end - low[1]) / Math.max(1, gap)
    s.left = even ? Infinity : gap
    if (at) s.sent = at.y, s.tries = Math.min(s.tries, s.smooth ? 3 : 6), land(s)
    else if (y != null) ref.setScrollOffset({ x: 0, y: Math.max(0, guess - size.height / 2) })
    if (--s.tries > 0) watch = setTimeout(() => step(s), s.wait) } catch { /* The view is gone. */ }
}; function reach(editor: Editor, ref: RichEditorRef, pos: number, extent?: () => Extent | undefined,
  block: 'start' | 'center' = 'center', smooth = false, caret = pos, stays = !smooth) {
  const known = editor.coordsAtPos(pos) as { y: number } | null, now = extent?.()
  const total = (editor.resolve(0) as { end: number }).end
  // A place the view has laid out is glided to in one motion, and the glide is left the time to land before
  // it is checked. A place yet to be measured is closed in on first and reached without motion: the heights
  // the view guesses on the way change under a glide, and it would overshoot.
  const s: Seek = { id: ++seeking, editor, ref, pos, caret, extent, block, smooth: smooth && !!known, total,
    low: [0, 0], high: [total, 0], left: Infinity, tries: 12, wait: 50 }
  // Nothing moves, and nothing is watched, when there is nowhere to go. A match that is found `stays` in view
  // where it rests, while a heading of the outline is brought to its place whenever it can be.
  if (known && now && (held(s, known.y, now.top, now) || stays && rests(s, known.y, now.top, now.height))) return
  if (s.smooth) s.sent = known!.y, land(s); watch = setTimeout(() => step(s), s.wait)
} // The paragraph in the middle of the source view may not have been laid out yet. Reach it without
// changing the selection, which can be elsewhere in the document.
export function restoreScroll(editor: Editor, ref: RichEditorRef, pos: number, extent: () => Extent | undefined) {
  ref.scrollToPosition(pos, { block: 'center', animated: false })
  if (!editor.coordsAtPos(pos)) reach(editor, ref, pos, extent, 'center', false, editor.selection.anchor)
} // The caret went where a key or an edit took it, and NSH left it out of view: it scrolls to no place the view has
// not laid out, such as the end of a note just opened, and falls short in a long one, whose height it corrects some
// frames later. A jump of ours, and a page the reader scrolls, go where they are told instead.
export function followCaret(editor: Editor, ref: RichEditorRef | undefined, extent: () => Extent | undefined) {
  if (!ref || Date.now() - put < 100 || gliding()) return
  const id = ++seeking, look = (left: number) => { clearTimeout(watch); watch = setTimeout(() => { watch = undefined
    if (id !== seeking || !alive(editor)) return
    const { type, anchor, head } = editor.selection, now = extent(); if (type !== 'text' || head == null || !now) return
    const at = editor.coordsAtPos(head) as { y: number; height: number } | null
    if (!at) return reach(editor, ref, head, extent, 'center', false, anchor)
    // As far as it takes and no farther, clear of the bars over the page: at its very end a long page lets go of what
    // is above, counts itself shorter for a moment, and is pulled back.
    const over = at.y < now.top - 1, under = at.y + at.height > now.top + now.height + 1
    if (over || under)
      ref.setScrollOffset({ x: 0, y: Math.max(0, over ? at.y - 98 : at.y + at.height + 56 - now.height) })
    if (left) look(left - 1) }, 60) }; look(2)
} // Where a jump that glides rests: with the place at the top of the page or in its middle, or, for a match that was
// `found`, where the page is while that is near the middle already.
export type Rest = 'start' | 'center' | 'found'
// Puts the caret at a place and brings it into view, or, with `seen`, the place the reader was looking at.
export function jumpTo(input: Editor | DocumentIndex, from: number, to = from, ref?: RichEditorRef | EditorRef,
  extent?: () => Extent | undefined, rest?: Rest, seen = from) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < 0) return
  cancelReach()
  try { if ('dispatch' in input) { if (Math.max(from, to) > contentSize(input)) return
      input.dispatch({ steps: [], selection: { type: 'text', anchor: from, head: to },
        meta: { addToHistory: false } })
      const smooth = !!rest && !reduceMotion(), block = rest === 'found' ? 'center' : rest
      if (ref && 'scrollToPosition' in ref)
        reach(input, ref, seen, extent, block, smooth, from, !smooth || rest === 'found')
    } else if (ref && 'setSelections' in ref && Math.max(from, to) <= input.flat.length) {
      const starts = input.lineStarts!, line = (pos: number) => bound(starts.length, i => starts[i] <= pos) - 1
      const at = (pos: number) => ({ line: line(pos), column: pos - starts[line(pos)] })
      ref.setSelections([{ anchor: at(from), head: at(to) }])
      if (seen !== from) ref.revealPosition(at(Math.min(seen, input.flat.length)), true) } } catch { /* The position no longer exists. */ }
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
// Code and a formula read as Latin text, so a seam beside either is spaced, and none inside them.
export function spaceCjk(editor: Editor, scope?: Range) {
  const seams: [number, Node['marks']][] = [], blocks = richTree(editor).content ?? []
  const size = (n: Node) => n.text?.length ?? 1
  for (const run of richIndex(editor).runs) if (!run.code) {
    const nodes = [...run.before ? [run.before] : [], ...run.nodes ?? [{ type: 'text', text: run.text }],
      ...run.after ? [run.after] : []], lead = run.before ? 1 : 0
    const text = nodes.map(n => n.text == null || n.marks?.some(m => m.type === 'code') ? 'a'.repeat(size(n)) :
      n.text).join(''); let i = 0, end = size(nodes[0])
    for (const { index: at } of text.replace(spared, s => (/^[<![]/.test(s) ? ' ' : 'a').repeat(s.length))
      .matchAll(seam)) { while (at > end) end += size(nodes[++i])
      const pos = run.pos - lead + at, marks = nodes[i].marks?.filter(m => at < end ||
        nodes[i + 1].marks?.some(o => JSON.stringify(o) === JSON.stringify(m)))
      if (!scope || pos > scope.from && pos < scope.to) seams.push([pos, marks])
    } }; if (!seams.length || !editor.isEditable || editor.composing) return 0
  let k = 0, pos = 0, from = 0, to = 0, first = -1, last = 0; const fill = (n: Node, start: number): Node[] => {
    const end = start + sizeOf(n), parts: Node[] = []; if (!(seams[k]?.[0] < end)) return [n]
    // Only a seam before it can fall on a formula: the one after it opens the text that follows.
    if (n.text == null && !n.content) return [{ type: 'text', text: ' ', marks: seams[k++][1] }, n]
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
}; const HELD = 120
export function createFinder(tab: () => Tab, changed: (tab: Tab) => void,
  leaving = () => () => {}) {
  const visible = signal(false), replacing = signal(false), query = signal(''), replacement = signal('')
  const caseSensitive = signal(false), wholeWord = signal(false), regex = signal(false)
  const inSelection = signal(false)
  const selectionAvailable = signal(false); const total = signal(0), current = signal(-1)
  let hits: Matches = [], timer: ReturnType<typeof setTimeout> | undefined, serial = -1
  let scope: Range | undefined, leave: (() => void) | undefined, shown = 0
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
    // The place the bar was opened at is left once, with the first match, not again with each.
    if (!hits[index]) return; leave?.(); leave = undefined
    // The page glides to a match. While a key is held down one match follows another faster than that, and each is
    // shown at once.
    const held = Date.now() - shown < HELD; shown = Date.now()
    tab().jump(hits[index].from, hits[index].to, false, held ? undefined : 'found') }; function run(pos?: number) {
    const editor = visible() ? tab().editor() : null, { anchor = 0, head = 0 } = editor?.selection ?? {}
    clearTimeout(timer); timer = undefined; if (!editor) return
    hits = findMatches(tab().refresh(), query(), { ...search(), scope: inSelection() ? scope : undefined })
    serial = tab().serial; total.set(hits.length)
    show(hits.length ? bound(hits.length, i => hits[i].from < (pos ?? Math.min(anchor, head))) % hits.length : -1)
  }; function open(replace = false) { replacing.set(replace); if (!visible()) leave = leaving()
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
  // `typing` names the field of the bar that has the keyboard, so nothing takes it away while it is typed in.
  const finder = { visible, replacing, query, replacement, caseSensitive, wholeWord, regex, inSelection,
    selectionAvailable, total, current, open, close, schedule, move, replace, search, typing: '',
    field: undefined as InputRef | undefined, edited: () => {
      if (inSelection()) { inSelection.set(false); selectionAvailable.set(false); scope = undefined }
      if (tab().serial !== serial) schedule(220)
    }, report: (r: EditorSearchResult) => { total.set(r.count); current.set(r.current ?? -1) } }; return finder
}
