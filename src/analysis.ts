import { reduceMotion, signal, type InputRef } from 'nsh'
import type { EditorRef, EditorSearchResult, RichEditorRef, RichEditorSession as Editor, RichNodeJSON as Node,
  RichRange as Range, RichStepJSON } from 'nsh/base'
import { alive, blocksOf, codec, contentSize, createDocument, decorate, richTree, sizeOf } from './markdown'
import { MARKER } from './syntax'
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
const headingTitle = (content?: Node[]) =>
  content ? titleOf(content.filter(n => !n.marks?.some(m => m.type === MARKER)).map(n => n.text ?? ' ').join('')) : ''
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
    }; const title = type === 'heading' ? headingTitle(content) : ''
    if (title) headings.push({ level: Number(attrs?.level ?? 1), title, pos: start }); pos++
  } richTree(editor).content?.forEach(visit); const flat = runs.map(r => r.text).join('\n')
  const extra = sources(atoms.map(a => a.text))
  return { runs, headings, offsets, flat, atoms, lines: lines || 1, words: editor.words() + extra.words,
    get characters() { return editor.characters() - pairs(flat) + extra.characters } }
}
function richHeadings(editor: Editor): Heading[] {
  const headings: Heading[] = []
  let pos = 0
  function visit(node: Node) {
    const { type, content, attrs } = node
    if (type === 'paragraph' || type === 'heading' || type === 'codeBlock') {
      if (type === 'heading') {
        const title = headingTitle(content)
        if (title) headings.push({ level: Number(attrs?.level ?? 1), title, pos: pos + 1 })
      }
      pos += sizeOf(node)
      return
    }
    const end = pos + sizeOf(node)
    if (content?.length) { pos++; content.forEach(visit) }
    pos = end
  }
  richTree(editor).content?.forEach(visit)
  return headings
} // Front matter at the head of a file, YAML between --- and TOML between +++, holds no heading, and its closing
// line underlines none. It is read as the editor reads it: closed, and not text with headings after a blank line.
function frontMatter(flat: string) {
  const open = /^(---|\+\+\+)[ \t\r]*\n/.exec(flat); if (!open) return 0
  const close = open[1] === '---' ? /^(?:---|\.\.\.)[ \t\r]*$/gm : /^\+\+\+[ \t\r]*$/gm
  close.lastIndex = open[0].length; const found = close.exec(flat); if (!found) return 0
  const body = flat.slice(open[0].length, found.index)
  return /^[ \t\r]*(?:\n|$)/.test(body) && /^#{1,6}[^\S\n]/m.test(body) ? 0 : found.index + found[0].length
}
function scanSource(flat: string, withLines: boolean) {
  const headings: Heading[] = [], lineStarts = withLines ? [0] : undefined
  const head = frontMatter(flat); let fence = '', above = -1
  for (let pos = 0, end = 0; end < flat.length; pos = end + 1) {
    end = flat.indexOf('\n', pos); if (end < 0) end = flat.length; else lineStarts?.push(end + 1)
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
  }
  return { headings, lineStarts }
}
function sourceIndex(flat: string, counts = count(flat)): DocumentIndex {
  const { headings, lineStarts } = scanSource(flat, true)
  return { flat, offsets: [0], runs: [{ pos: 0, text: flat }], headings, lineStarts, lines: lineStarts!.length,
    words: counts.words, characters: counts.characters }
}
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
function headingKeys(list: Heading[]) {
  const seen = new Map<string, number>()
  return list.map(h => {
    const name = `${h.level}:${h.title}`, n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return `${name}#${n}`
  })
}
function mapLiveHeading(cached: Heading[], live: Heading[], pos: number) {
  const k = activeHeading(live, pos)
  if (k < 0) return -1
  if (live.length === cached.length) return k
  const byKey = new Map(headingKeys(cached).map((key, i) => [key, i])), liveKeys = headingKeys(live)
  for (let i = k; i >= 0; i--) {
    const found = byKey.get(liveKeys[i])
    if (found != null) return found
  }
  return -1
}
function isRichHeading(editor: Editor, pos: number, h: Heading, total: number, strict: boolean) {
  if (pos < 1 || pos > total) return false
  try {
    const node = editor.nodeAt(pos - 1)
    if (!node || node.type !== 'heading' || Number(node.attrs?.level ?? 1) !== h.level) return false
    return !strict || headingTitle(node.content) === h.title
  } catch { return false }
}
// Resolves the active row in `cached` against a live rich editor whose index has not been rebuilt yet, shifting
// cached heading offsets by the live document delta in O(log n) and falling back to a heading-only scan if ambiguous.
export function activeRichHeading(editor: Editor, cached: Heading[], indexedSize: number, pos: number) {
  if (!cached.length) return -1
  const total = contentSize(editor), delta = total - indexedSize
  let lo = 0, hi = cached.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1, h = cached[mid]
    let at = -1
    if (delta === 0) {
      if (isRichHeading(editor, h.pos, h, total, false)) at = h.pos
    } else {
      const a = isRichHeading(editor, h.pos, h, total, true)
      const b = isRichHeading(editor, h.pos + delta, h, total, true)
      if (a !== b) at = a ? h.pos : h.pos + delta
      else if (!a) {
        const a2 = isRichHeading(editor, h.pos, h, total, false)
        const b2 = isRichHeading(editor, h.pos + delta, h, total, false)
        if (a2 !== b2) at = a2 ? h.pos : h.pos + delta
      }
    }
    if (at < 0) return mapLiveHeading(cached, richHeadings(editor), pos)
    if (at <= pos) lo = mid + 1; else hi = mid
  }
  return lo - 1
}
function isSourceHeading(text: string, pos: number, h: Heading, strict: boolean) {
  if (pos < 0 || pos >= text.length || (pos > 0 && text.charCodeAt(pos - 1) !== 10)) return false
  const end = text.indexOf('\n', pos), line = text.slice(pos, end < 0 ? text.length : end)
  const atx = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]#+)?\s*$/.exec(line)
  if (atx) {
    const title = titleOf(atx[2])
    return !!title && atx[1].length === h.level && (!strict || title === h.title)
  }
  if (h.level <= 2 && end >= 0) {
    const nextEnd = text.indexOf('\n', end + 1), next = text.slice(end + 1, nextEnd < 0 ? text.length : nextEnd)
    if (/^ {0,3}(=+|-+)[ \t]*$/.test(next) && (next.includes('=') ? 1 : 2) === h.level) {
      const title = titleOf(line)
      return !!title && (!strict || title === h.title)
    }
  }
  return false
}
// Resolves the active row in `cached` against live source text before the debounced source index rebuilds.
export function activeSourceHeading(text: string, cached: Heading[], indexedLength: number, pos: number) {
  if (!cached.length) return -1
  const delta = text.length - indexedLength
  let lo = 0, hi = cached.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1, h = cached[mid]
    let at = -1
    if (delta === 0) {
      if (isSourceHeading(text, h.pos, h, false)) at = h.pos
    } else {
      const a = isSourceHeading(text, h.pos, h, true)
      const b = isSourceHeading(text, h.pos + delta, h, true)
      if (a !== b) at = a ? h.pos : h.pos + delta
      else if (!a) {
        const a2 = isSourceHeading(text, h.pos, h, false)
        const b2 = isSourceHeading(text, h.pos + delta, h, false)
        if (a2 !== b2) at = a2 ? h.pos : h.pos + delta
      }
    }
    if (at < 0) return mapLiveHeading(cached, scanSource(text, false).headings, pos)
    if (at <= pos) lo = mid + 1; else hi = mid
  }
  return lo - 1
}
// Converts a live (line, column) position in Source Mode into a UTF-16 offset clamped to that line, using cached
// `lineStarts` when the index matches `text` and scanning newlines directly while `text` is ahead of the index.
export function sourceOffset(text: string, line: number, column: number, cached?: DocumentIndex) {
  let start = 0
  if (cached && cached.flat === text && cached.lineStarts) {
    start = cached.lineStarts[line] ?? text.length
  } else {
    for (let i = 0; i < line; i++) {
      const nl = text.indexOf('\n', start)
      if (nl < 0) return text.length
      start = nl + 1
    }
  }
  const end = text.indexOf('\n', start)
  const limit = end < 0 ? text.length : end
  return Math.min(start + Math.max(0, column), limit)
}
function fold(s: string) { const lower = s.toLowerCase()
  return lower.length === s.length ? lower : s.replace(/[A-Z]+/g, c => c.toLowerCase())
}
const wordChar = /[\p{L}\p{N}_]/u
function isWordAt(text: string, i: number, back: boolean) {
  if (i < 0 || i >= text.length) return false
  const c = text.charCodeAt(i)
  if (c < 128) return c >= 97 && c <= 122 || c >= 65 && c <= 90 || c >= 48 && c <= 57 || c === 95
  if (back && c >= 0xdc00 && c <= 0xdfff && i > 0) {
    const hi = text.charCodeAt(i - 1)
    if (hi >= 0xd800 && hi <= 0xdbff) return wordChar.test(text.slice(i - 1, i + 1))
  } else if (!back && c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
    const lo = text.charCodeAt(i + 1)
    if (lo >= 0xdc00 && lo <= 0xdfff) return wordChar.test(text.slice(i, i + 2))
  }
  return wordChar.test(text[i])
}
const wordBoundary = (text: string, from: number, to: number) =>
  isWordAt(text, from - 1, true) || isWordAt(text, to, false)
function advanceRun(offsets: number[], i: number, at: number) {
  const len = offsets.length
  if (i + 1 >= len || offsets[i + 1] > at) return i
  let step = 1, hi = i + 1
  while (hi < len && offsets[hi] <= at) { i = hi; step <<= 1; hi = i + step }
  if (hi > len) hi = len
  let lo = i
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1
    if (offsets[mid] <= at) lo = mid; else hi = mid
  }
  return lo
}
export function findMatches(index: DocumentIndex, query: string, options: FindOptions = {}): Matches {
  const hits: Matches = Object.assign([], { index }), { runs, offsets } = index
  if (!query || query.length > 1024 || /[\ud800-\udfff]/u.test(query)) return hits
  const { wholeWord, scope } = options
  const folded = !options.caseSensitive && !options.regex, needle = folded ? fold(query) : query
  const text = folded ? index.lower ??= fold(index.flat) : index.flat
  let i = 0
  if (!options.regex) {
    const nlen = needle.length
    for (let at = text.indexOf(needle); at >= 0 && !hits.truncated; at = text.indexOf(needle, at + nlen)) {
      const end = at + nlen
      i = advanceRun(offsets, i, at)
      const run = runs[i], shift = run.pos - offsets[i], from = at + shift, to = end + shift
      if (end > offsets[i] + run.text.length || wholeWord && wordBoundary(text, at, end) ||
        scope && (from < scope.from || to > scope.to)) continue
      if (hits.length === 10000) hits.truncated = true; else hits.push({ from, to })
    }
    return hits
  }
  let matcher: RegExp
  try { matcher = new RegExp(query, 'gu' + (options.caseSensitive ? '' : 'i')) } catch { return hits }
  for (let match = matcher.exec(text); match && !hits.truncated; match = matcher.exec(text)) {
    const at = match.index, end = at + match[0].length; if (!match[0].length) { matcher.lastIndex++; continue }
    i = advanceRun(offsets, i, at)
    const run = runs[i], shift = run.pos - offsets[i], from = at + shift, to = end + shift
    if (end > offsets[i] + run.text.length || wholeWord && wordBoundary(text, at, end) ||
      scope && (from < scope.from || to > scope.to)) continue
    if (hits.length === 10000) hits.truncated = true; else hits.push({ from, to })
  }
  return hits
}; export function highlightMatches(editor: Editor, hits: Range[], current = -1) {
  const start = Math.max(0, Math.min(current - 250, hits.length - 500))
  const paint = (r: Range, i: number) => ({ ...r, kind: 'inline' as const,
    attrs: { class: i + start === current ? 'bg-amber-400/70' : 'bg-amber-400/30' } })
  decorate(editor, 'typedown-find', hits.slice(start, start + 500).map(paint))
}; let seeking = 0, glide = 0, watch: ReturnType<typeof setTimeout> | undefined
// Ends a jump that is on its way, and lets go of its view: a view that is still held cannot leave.
export const cancelReach = () => { seeking++; glide = 0; clearTimeout(watch); watch = undefined }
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
}; const cjkOne = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u
const spared = new RegExp(String.raw`\$[^$\n]+\$|(?:[A-Za-z][\w+.-]*:\/\/|[Ww]{3}\.)\S+|[\w.+-]+@[\w.-]+|` +
  String.raw`<[^<>\n]+>|!?\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\])|\[\^[^\]\n]+\]`, 'g')
const maybeSpared = /[$:.@<\[]/
function sameAttr(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>
  let na = 0, nb = 0
  for (const k in ao) { na++; if (!(k in bo) || !sameAttr(ao[k], bo[k])) return false }
  for (const _ in bo) nb++
  return na === nb
}
const sameMark = (a: NonNullable<Node['marks']>[0], b: NonNullable<Node['marks']>[0]) =>
  a === b || a.type === b.type && sameAttr(a.attrs, b.attrs)
function sameMarks(a?: Node['marks'], b?: Node['marks']) {
  if (a === b) return true
  const al = a?.length ?? 0, bl = b?.length ?? 0
  if (al !== bl) return false
  for (let i = 0; i < al; i++) if (!sameMark(a![i], b![i])) return false
  return true
}
const maskSpared = (text: string) => maybeSpared.test(text) ?
  text.replace(spared, s => (s.charCodeAt(0) === 60 || s.charCodeAt(0) === 33 || s.charCodeAt(0) === 91 ? ' ' : 'a')
    .repeat(s.length)) : text
// Code and a formula read as Latin text, so a seam beside either is spaced, and none inside them.
export function spaceCjk(editor: Editor, scope?: Range) {
  const blocks = richTree(editor).content ?? []
  const size = (n: Node) => n.text?.length ?? 1
  const formula = (n?: Node) => n?.type === 'mathInline' ? n : undefined
  const seamPos: number[] = []
  const richSeams: [number, Node['marks']][] = []
  const nextBlocks: Node[] = new Array(blocks.length)
  let first = -1, last = 0, from = 0, to = 0, blockPos = 0

  function scanRich(runPos: number, content: Node[], fromIdx: number, toIdx: number, before?: Node, after?: Node) {
    const nodes: Node[] = []
    if (before) nodes.push(before)
    let hasHigh = false, raw = before ? 'a' : ''
    for (let k = fromIdx; k < toIdx; k++) {
      const n = content[k]; nodes.push(n)
      if (n.marks?.some(m => m.type === 'code')) raw += 'a'.repeat(n.text!.length)
      else {
        const t = n.text!; raw += t
        if (!hasHigh) for (let j = 0; j < t.length; j++) if (t.charCodeAt(j) >= 0x2e80) { hasHigh = true; break }
      }
    }
    if (after) { nodes.push(after); raw += 'a' }
    if (!hasHigh) return
    const text = maskSpared(raw), len = text.length, lead = before ? 1 : 0
    let prev = 0, ni = 0, end = size(nodes[0])
    for (let at = 0; at < len;) {
      const c = text.charCodeAt(at)
      let cur: number, step = 1
      if (c < 0x80) cur = c >= 97 && c <= 122 || c >= 65 && c <= 90 || c >= 48 && c <= 57 ? 1 : 0
      else if (c < 0x2e80) cur = c >= 0x00c0 && c <= 0x024f || c >= 0x0370 && c <= 0x04ff ? 1 : 0
      else if (c >= 0x4e00 && c <= 0x9fef || c >= 0x3400 && c <= 0x4db5 ||
          c >= 0x3041 && c <= 0x3096 || c >= 0x30a1 && c <= 0x30fa) cur = 2
      else if (c >= 0xac00 && c <= 0xd7af || c >= 0xff00 && c <= 0xff65 ||
          c >= 0x3000 && c <= 0x3004 || c === 0x3006 || c >= 0x3008 && c <= 0x3020) cur = 0
      else if (c >= 0xd800 && c <= 0xdbff && at + 1 < len) {
        const lo = text.charCodeAt(at + 1)
        if (lo >= 0xdc00 && lo <= 0xdfff) { step = 2; cur = cjkOne.test(text.slice(at, at + 2)) ? 2 : 0 }
        else cur = 0
      } else cur = cjkOne.test(text[at]) ? 2 : 0
      if (prev && cur && prev !== cur) {
        while (at > end) end += size(nodes[++ni])
        const pos = runPos - lead + at
        if (!scope || pos > scope.from && pos < scope.to) {
          const curMarks = nodes[ni].marks
          let marks: Node['marks']
          if (curMarks?.length) {
            if (at < end) marks = curMarks
            else {
              const nextMarks = nodes[ni + 1]?.marks
              marks = nextMarks?.length ? curMarks.filter(m => nextMarks.some(o => sameMark(o, m))) : []
            }
          }
          seamPos.push(pos)
          richSeams.push([pos, marks])
        }
      }
      prev = cur; at += step
    }
  }

  let walkPos = 0
  function visitNode({ type, content }: Node) {
    walkPos++
    if (type !== 'paragraph' && type !== 'heading' && type !== 'codeBlock') {
      if (content) { for (let i = 0; i < content.length; i++) visitNode(content[i]); walkPos++ }
      return
    }
    if (type === 'codeBlock') {
      if (content) for (let i = 0; i < content.length; i++) walkPos += size(content[i])
      walkPos++; return
    }
    if (content) {
      for (let i = 0, start = 0; i <= content.length; i++) {
        if (content[i]?.text != null) continue
        if (i > start) {
          const before = formula(content[start - 1]), after = formula(content[i])
          let runLen = 0
          for (let k = start; k < i; k++) runLen += content[k].text!.length
          scanRich(walkPos, content, start, i, before, after)
          walkPos += runLen
        }
        start = i + 1; if (content[i]) walkPos++
      }
    }
    walkPos++
  }

  let rk = 0
  const fillRich = (n: Node, start: number): Node[] => {
    const end = start + sizeOf(n)
    if (!(richSeams[rk]?.[0] < end)) return [n]
    // Only a seam before it can fall on a formula: the one after it opens the text that follows.
    if (n.text == null && !n.content) return [{ type: 'text', text: ' ', marks: richSeams[rk++][1] }, n]
    if (n.text == null) {
      let childStart = start + 1
      return [{ ...n, content: n.content!.flatMap(c => {
        const res = fillRich(c, childStart); childStart += sizeOf(c); return res
      }) }]
    }
    const text = n.text, parts: Node[] = []
    let cut = 0, buf = ''
    while (rk < richSeams.length && richSeams[rk][0] < end) {
      const local = richSeams[rk][0] - start, marks = richSeams[rk++][1]
      if (sameMarks(marks, n.marks)) {
        buf += text.slice(cut, local) + ' '
        cut = local
      } else {
        const chunk = buf + text.slice(cut, local); buf = ''; cut = local
        if (chunk) parts.push({ ...n, text: chunk })
        parts.push({ type: 'text', text: ' ', marks })
      }
    }
    const tail = buf + text.slice(cut)
    if (tail) parts.push({ ...n, text: tail })
    return parts
  }

  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi], content = b.content
    // Fast single-pass path for plain single-text paragraphs and headings (common prose).
    if ((b.type === 'paragraph' || b.type === 'heading') && content?.length === 1 &&
        content[0].text != null && !content[0].marks?.length) {
      const raw = content[0].text, len = raw.length, runPos = blockPos + 1, bSize = len + 2
      let hasHigh = false, hasMaybeSpared = false
      for (let j = 0; j < len; j++) {
        const c = raw.charCodeAt(j)
        if (c >= 0x2e80) hasHigh = true
        else if (c === 36 || c === 58 || c === 46 || c === 64 || c === 60 || c === 91) hasMaybeSpared = true
      }
      if (hasHigh) {
        const text = hasMaybeSpared ? maskSpared(raw) : raw
        let prev = 0, cut = 0, out = ''
        for (let at = 0; at < len;) {
          const c = text.charCodeAt(at)
          let cur: number, step = 1
          if (c < 0x80) cur = c >= 97 && c <= 122 || c >= 65 && c <= 90 || c >= 48 && c <= 57 ? 1 : 0
          else if (c < 0x2e80) cur = c >= 0x00c0 && c <= 0x024f || c >= 0x0370 && c <= 0x04ff ? 1 : 0
          else if (c >= 0x4e00 && c <= 0x9fef || c >= 0x3400 && c <= 0x4db5 ||
              c >= 0x3041 && c <= 0x3096 || c >= 0x30a1 && c <= 0x30fa) cur = 2
          else if (c >= 0xac00 && c <= 0xd7af || c >= 0xff00 && c <= 0xff65 ||
              c >= 0x3000 && c <= 0x3004 || c === 0x3006 || c >= 0x3008 && c <= 0x3020) cur = 0
          else if (c >= 0xd800 && c <= 0xdbff && at + 1 < len) {
            const lo = text.charCodeAt(at + 1)
            if (lo >= 0xdc00 && lo <= 0xdfff) { step = 2; cur = cjkOne.test(text.slice(at, at + 2)) ? 2 : 0 }
            else cur = 0
          } else cur = cjkOne.test(text[at]) ? 2 : 0
          if (prev && cur && prev !== cur) {
            const pos = runPos + at
            if (!scope || pos > scope.from && pos < scope.to) {
              seamPos.push(pos)
              out += raw.slice(cut, at) + ' '
              cut = at
            }
          }
          prev = cur; at += step
        }
        if (cut > 0) {
          if (first < 0) [first, from] = [bi, blockPos]
          nextBlocks[bi] = { ...b, content: [{ ...content[0], text: out + raw.slice(cut) }] }
          blockPos += bSize
          ;[last, to] = [bi, blockPos]
          continue
        }
      }
      nextBlocks[bi] = b
      blockPos += bSize
      continue
    }
    const beforeRich = richSeams.length
    walkPos = blockPos
    visitNode(b)
    const bSize = walkPos - blockPos
    if (richSeams.length > beforeRich) {
      const next = fillRich(b, blockPos)[0]
      if (next !== b && first < 0) [first, from] = [bi, blockPos]
      nextBlocks[bi] = next
      blockPos += bSize
      if (next !== b) [last, to] = [bi, blockPos]
    } else {
      nextBlocks[bi] = b
      blockPos += bSize
    }
  }

  if (!seamPos.length || !editor.isEditable || editor.composing) return 0
  const selection = { ...editor.selection }
  for (const end of ['anchor', 'head'] as const)
    if (selection[end] != null) selection[end]! += bound(seamPos.length, i => seamPos[i] < selection[end]!)
  editor.dispatch({ steps: [{ stepType: 'replace', from, to, slice: { content: nextBlocks.slice(first, last + 1) } }],
    selection, meta: { 'closeHistory$': true } })
  return seamPos.length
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
