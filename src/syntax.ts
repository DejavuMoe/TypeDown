import { defineExtension, type RichEditorSession as Editor, type RichMarkJSON as Mark,
  type RichNodeJSON as Node } from 'nsh/base'
// The Markdown of the styled text at the caret, shown where it is. While the caret rests in a run of bold, italic,
// code, struck, highlighted, underlined or linked text, the marks that make it stand at its ends as characters of
// the document, in a quiet ink, to be typed over like any other; when the caret leaves, what stands there is read
// as Markdown again and the marks go. Showing them and putting them away are changes outside the history: undo
// never stops on them, and a document that was only walked through is the document it was.
export const MARKER = 'mdMarker'
// Showing and putting away go under this origin: the page tells them from the writer's changes by it.
export const QUIET = 'plugin:typedown-syntax'
export const syntaxMarks = defineExtension({ name: MARKER, mark: { inclusive: false, excludes: '',
  attrs: { kind: { default: '' } } } })
const INLINE_MARK: Mark = { type: MARKER, attrs: { kind: '' } }
const OPEN_MARK: Mark = { type: MARKER, attrs: { kind: 'open' } }
const CLOSE_MARK: Mark = { type: MARKER, attrs: { kind: 'close' } }
const HEADING_MARK: Mark = { type: MARKER, attrs: { kind: 'heading' } }
// A pair of HTML tags in a line, such as `<abbr title="…">` and `</abbr>`, is a style on the text between them
// that keeps both tags as they were written. The page shows the text; the tags show at the caret, as Markdown does.
export const HTML = 'htmlSpan'
export const htmlMarks = defineExtension({ name: HTML, mark: { inclusive: false, excludes: '',
  attrs: { open: { default: '' }, close: { default: '' }, tag: { default: '' } } } })
// From the outside in: tags hold a link, a link holds the rest, code holds nothing.
const TYPES = [HTML, 'link', 'bold', 'italic', 'strike', 'highlight', 'underline', 'code']
type Flavor = { bold: string; italic: string }
const flavors: Flavor[] = [{ bold: '**', italic: '*' }, { bold: '__', italic: '_' }, { bold: '**', italic: '_' },
  { bold: '__', italic: '*' }]
const target = (href: unknown, title: unknown) => `](${/[\s()<>]/.test(String(href)) ? `<${href}>` : href}` +
  (title ? ` "${String(title).replace(/"/g, '\\"')}"` : '') + ')'
function delimiter(mark: Mark, close: boolean, flavor: Flavor) {
  switch (mark.type) {
    case 'bold': return flavor.bold; case 'italic': return flavor.italic; case 'strike': return '~~'
    case 'highlight': return '=='; case 'code': return '`'; case 'underline': return close ? '</u>' : '<u>'
    case HTML: return String((close ? mark.attrs?.close : mark.attrs?.open) ?? '')
    default: return close ? target(mark.attrs?.href ?? '', mark.attrs?.title) : '['
  }
}
const rank = (mark: Mark) => TYPES.indexOf(mark.type)
const styled = (node: Node) => (node.marks ?? []).filter(mark => rank(mark) >= 0).sort((a, b) => rank(a) - rank(b))
const marked = (node: Node) => !!node.marks?.some(mark => mark.type === MARKER)
const headingMarked = (node: Node) => !!node.marks?.some(mark => mark.type === MARKER && mark.attrs?.kind === 'heading')
const inlineMarkOf = (node: Node) => node.marks?.find(mark => mark.type === MARKER && mark.attrs?.kind !== 'heading')
const inlineMarked = (node: Node) => !!inlineMarkOf(node)
const same = (a: Mark, b: Mark) => a.type === b.type && JSON.stringify(a.attrs ?? {}) === JSON.stringify(b.attrs ?? {})
const size = (node: Node) => node.text != null ? node.text.length : 1
// The inline content of a textblock as pieces with their offsets in it.
type Piece = { node: Node; from: number; to: number }
function pieces(content: Node[]) { let at = 0
  return content.map(node => ({ node, from: at, to: at += size(node) })) as Piece[] }
// What the pieces say, flattened: each text with the styles on it, neighbours of one style joined.
function flat(nodes: Node[]) { const out: [string, string][] = []
  for (const node of nodes) { if (node.text == null) return undefined
    const key = styled(node).map(mark => mark.type + JSON.stringify(mark.attrs ?? {})).join('|'), last = out.at(-1)
    if (last && last[1] === key) last[0] += node.text; else out.push([node.text, key]) }
  return JSON.stringify(out) }
// The Markdown of a run: where its delimiters go, as texts to put in at offsets, the last first.
function delimiters(run: Piece[], flavor: Flavor) {
  const puts: { at: number; text: string }[] = []; let open: Mark[] = []
  for (const piece of [...run, undefined]) { const want = piece ? styled(piece.node) : []
    let keep = 0; while (keep < open.length && keep < want.length && same(open[keep], want[keep])) keep++
    const text = open.slice(keep).reverse().map(mark => delimiter(mark, true, flavor)).join('') +
      want.slice(keep).map(mark => delimiter(mark, false, flavor)).join('')
    if (text) puts.push({ at: piece ? piece.from : run.at(-1)!.to, text }); open = want }
  return puts.reverse() }
function written(run: Piece[], puts: { at: number; text: string }[]) { let out = ''
  const starts = new Map(puts.map(put => [put.at, put.text]))
  for (const piece of run) out += (starts.get(piece.from) ?? '') + piece.node.text
  return out + (starts.get(run.at(-1)!.to) ?? '') }
// The run of styled text an offset falls strictly inside: its pieces, when all of them are text and nothing styled
// goes on beyond it through something that is not. Outer start and end boundaries stay quiet so lines do not jump;
// single-character runs (which have no strict interior offset) reveal at their end so they remain editable.
function runAt(list: Piece[], offset: number) {
  const on = (piece?: Piece) => !!piece && piece.node.text != null && styled(piece.node).length > 0
  let first = list.findIndex(piece => on(piece) && piece.from <= offset && offset <= piece.to); if (first < 0) return
  let last = first; while (on(list[first - 1])) first--; while (on(list[last + 1])) last++
  const beyond = (piece?: Piece) => !!piece && piece.node.text == null && styled(piece.node).length > 0
  if (beyond(list[first - 1]) || beyond(list[last + 1])) return
  const run = list.slice(first, last + 1), runStart = run[0].from, runEnd = run.at(-1)!.to
  const single = runEnd - runStart <= 1 || [...run.map(piece => piece.node.text ?? '').join('')].length <= 1
  if (single ? offset !== runEnd : !(runStart < offset && offset < runEnd)) return
  return run }
// What is open in a textblock: from its first shown inline delimiter to its last, with the styled text that touches them.
function shownIn(list: Piece[]) {
  let first = list.findIndex(piece => inlineMarked(piece.node)); if (first < 0) return
  let last = list.findLastIndex(piece => inlineMarked(piece.node))
  const on = (piece?: Piece) => !!piece && piece.node.text != null &&
    (styled(piece.node).length > 0 || inlineMarked(piece.node))
  while (on(list[first - 1])) first--; while (on(list[last + 1])) last++
  return list.slice(first, last + 1) }
// Reads the leading `# ` prefix of a heading whose marker was shown: either a level 1..6 heading (with how many
// leading characters belong to the prefix and whether nothing about it changed), or a paragraph once the prefix
// no longer names a heading.
function parseHeading(content: Node[], level: number) {
  let lead = ''; const hm: boolean[] = []
  for (const node of content) {
    if (node.text == null || styled(node).length > 0 || inlineMarked(node)) break
    const isH = headingMarked(node); lead += node.text
    for (let i = 0; i < node.text.length; i++) hm.push(isH)
  }
  const m = /^(#{1,6}) /.exec(lead)
  if (m) {
    const next = m[1].length, cut = m[0].length
    const list = pieces(content)
    const clean = hm.slice(0, cut).every(Boolean) && !list.some(p => headingMarked(p.node) && p.to > cut)
    return { kind: 'heading' as const, level: next, cut, pure: next === level && clean }
  }
  const dropSpace = lead[0] === ' ' && hm[0] ? 1 : 0
  return { kind: 'paragraph' as const, dropSpace, pure: false }
}
function stripHeadingMarks(nodes: Node[], drop: number): Node[] {
  const out: Node[] = []; let skip = drop
  for (const node of nodes) {
    const n = size(node)
    if (skip >= n) { skip -= n; continue }
    let cur = node
    if (skip > 0 && cur.text != null) { cur = { ...cur, text: cur.text.slice(skip) }; skip = 0 }
    if (headingMarked(cur)) {
      const marks = cur.marks!.filter(m => !(m.type === MARKER && m.attrs?.kind === 'heading'))
      const { marks: _m, ...rest } = cur
      cur = marks.length ? { ...rest, marks } : rest
    }
    out.push(cur)
  }
  return out
}
export type Inline = (text: string) => Node[] | undefined
// What a shown run becomes once it is read as Markdown again: which of its characters stay, and the styles on
// them. Without a reading it loses its delimiters and keeps the rest as it is.
function reading(run: Piece[], inline: Inline) {
  const texts = run.every(piece => piece.node.text != null)
  const literal = texts ? run.map(piece => piece.node.text).join('') : ''
  const parsed = texts && literal ? inline(literal) : undefined
  const plain = parsed?.every(node => node.text != null) ? parsed.map(node => node.text).join('') : undefined
  const unmarked = run.flatMap(piece => Array(size(piece.node)).fill(!inlineMarked(piece.node))) as boolean[]
  // Untouched, what stays is what was there before the delimiters; else the characters the reading kept, the
  // first of each that fits.
  let keep = unmarked, next = plain?.length ?? 0
  if (plain != null && run.filter(piece => !inlineMarked(piece.node)).map(piece => piece.node.text).join('') !== plain) {
    keep = []; next = 0
    for (const char of literal) { const stays = plain[next] === char; keep.push(stays); if (stays) next++ } }
  if (plain == null || next !== plain.length) return { nodes: undefined as Node[] | undefined, keep: unmarked }
  return { keep, nodes: parsed!.map(node => { const marks = styled(node)
    return marks.length ? { type: 'text', text: node.text, marks } : { type: 'text', text: node.text } }) as Node[] } }
// A tree with nothing shown in it: every shown run and heading prefix read as Markdown, for what is saved, copied and exported.
export function settled(nodes: Node[], inline: Inline): Node[] {
  return nodes.map(node => { if (!node.content) return node
    if (!node.content.some(child => child.text != null)) {
      const content = settled(node.content, inline); return content.some((c, i) => c !== node.content![i]) ?
        { ...node, content } : node }
    let content = node.content, changed = false
    const list = pieces(content), run = shownIn(list)
    if (run) {
      const read = reading(run, inline), first = list.indexOf(run[0]), last = list.indexOf(run.at(-1)!)
      const kept = read.nodes ?? run.flatMap(piece => inlineMarked(piece.node) ? [] : [piece.node])
      content = [...content.slice(0, first), ...kept, ...content.slice(last + 1)]; changed = true
    }
    if (content.some(headingMarked)) {
      if (node.type === 'heading') {
        const level = Number(node.attrs?.level) || 1, parsed = parseHeading(content, level)
        const { content: _c, ...base } = node
        if (parsed.kind === 'heading') {
          const next = stripHeadingMarks(content, parsed.cut)
          const attrs = parsed.level === level ? node.attrs : { ...node.attrs, level: parsed.level }
          return next.length ? { ...base, attrs, content: next } : { ...base, attrs }
        }
        const next = stripHeadingMarks(content, parsed.dropSpace)
        const { level: _l, ...rest } = (node.attrs ?? {}) as Record<string, unknown>
        return { type: 'paragraph', ...(Object.keys(rest).length ? { attrs: rest } : {}),
          ...(next.length ? { content: next } : {}) }
      }
      content = content.filter(child => !headingMarked(child)); changed = true
    }
    return changed ? { ...node, content } : node }) }
type Step = Record<string, unknown>
type Caret = { head?: number | null; anchor?: number | null }
// One document's shown inline run and heading prefix. An inline run is remembered by what stands before and after it
// in its block, which typing in it leaves alone: a run whose delimiters were all taken away is still found. A heading
// is remembered by its content start and level, so deleting all of its `# ` still converts it to a paragraph on leave.
export function createSyntax(editor: Editor, inline: Inline,
  rawAt: (pos: number) => string | undefined = () => undefined) {
  let open: { start: number; before: number; after: number } | undefined
  let heading: { start: number; level: number } | undefined, busy = false
  const block = (pos: number) => { try { const at = editor.resolve(pos) as { parent: string; start: number; end: number }
    if (at.parent !== 'paragraph' && at.parent !== 'heading') return
    const node = editor.nodeAt(at.start - 1)
    return node ? { type: at.parent as 'paragraph' | 'heading', start: at.start, end: at.end,
      level: Number(node.attrs?.level) || 1, list: pieces(node.content ?? []), node } : undefined
  } catch { return undefined } }
  const length = (list: Piece[]) => list.at(-1)?.to ?? 0
  const hold = (start: number, list: Piece[], run: Piece[]) => {
    open = { start, before: run[0].from, after: length(list) - run.at(-1)!.to } }
  function region(list: Piece[]) { const run = shownIn(list); if (run || !open) return run
    const to = length(list) - open.after, held = list.filter(piece => piece.from >= open!.before && piece.to <= to)
    return held.length ? held : undefined }
  function send(steps: Step[], history = false, selection?: { anchor: number; head: number }) {
    if (!steps.length && !selection) return; busy = true
    try { editor.dispatch({ steps, ...history ? { origin: QUIET + ':read' } : { meta: { addToHistory: false },
      origin: QUIET }, ...selection ? { selection: { type: 'text', ...selection } } : {} } as never)
    } finally { busy = false } }
  // Puts away what is shown at `pos`. Only taking its delimiters out again stays outside the history; a run the
  // writer changed (a delimiter taken away, an address typed over) becomes its new styles as a step undo can take
  // back, which shows the delimiters again.
  // `broken`: the run lost its end to a new line and is not read again, it only loses what was shown.
  function collapse(pos: number, broken = false) { const at = block(pos), run = at && region(at.list)
    open = undefined; if (!at || !run) return false
    const bare = () => run.flatMap(piece => Array(size(piece.node)).fill(!inlineMarked(piece.node)) as boolean[])
    const read = broken ? { nodes: undefined, keep: bare() } : reading(run, inline)
    const base = at.start + run[0].from, steps: Step[] = []; let pure = true
    // What goes, from the end: runs of characters that do not stay.
    const chars: { marker?: Mark; marks: Mark[] }[] = run.flatMap(piece =>
      Array(size(piece.node)).fill({ marker: inlineMarkOf(piece.node), marks: styled(piece.node) }))
    for (let i = read.keep.length; i > 0;) { if (read.keep[i - 1]) { i--; continue }
      let from = i - 1; while (from > 0 && !read.keep[from - 1]) from--
      if (chars.slice(from, i).some(char => !char.marker)) pure = false
      steps.push({ stepType: 'replace', from: base + from, to: base + i }); i = from }
    // What stays takes the styles it was read with.
    const stay = chars.filter((_, i) => read.keep[i]); let offset = 0, marks: Step[] = []
    const mark = (stepType: string, mark: Mark) =>
      marks.push({ stepType, from: base + offset, to: base + offset + 1, mark })
    for (const node of read.nodes ?? []) { const want = styled(node)
      for (let i = 0; i < node.text!.length; i++, offset++) { const has = stay[offset]
        for (const old of has.marks) if (!want.some(m => same(m, old))) mark('removeMark', old)
        for (const added of want) if (!has.marks.some(m => same(m, added))) mark('addMark', added)
        if (has.marker) mark('removeMark', has.marker) } }
    // Neighbouring characters with one change make one step.
    marks = marks.reduce<Step[]>((out, step) => {
      const earlier = out.find(o => o.stepType === step.stepType && o.to === step.from &&
        same(o.mark as Mark, step.mark as Mark))
      if (earlier) earlier.to = step.to; else out.push({ ...step }); return out }, [])
    if (marks.length) pure = false; send([...steps, ...marks], !pure); return true }
  // Shows the Markdown of the run at the caret, in the spelling the source has when it can be told. A run that
  // would not read back as it is (a space inside its edge, a delimiter among its letters) stays as it is drawn.
  function reveal(head: number) { const at = block(head), run = at && runAt(at.list, head - at.start)
    if (!at || !run) return false
    const now = flat(run.map(piece => piece.node)), raw = rawAt(head)
    const spelled = flavors.map(flavor => { const puts = delimiters(run, flavor)
      return { puts, text: written(run, puts) } })
    const { puts: chosen, text: literal } = raw && spelled.find(way => raw.includes(way.text)) || spelled[0]
    const read = inline(literal); if (!read || flat(read) !== now) return false
    const marks = [INLINE_MARK], first = at.start + run[0].from, last = run.at(-1)!.to
    // A caret before the run stays before its Markdown. One at its end stays where what is typed next would go
    // before any showed: at the end of the run's words, before the Markdown that closes it, while the run's style
    // is still on there (a caret moved to its end, a style just switched on), and after that Markdown once the
    // style is off, as it is when the closing Markdown was typed by hand.
    const inner = at.start + last + chosen.reduce((n, put) => put.at < last ? n + put.text.length : n, 0)
    const going = (run.at(-1)!.node.marks ?? []).some(mark => mark.type !== MARKER && editor.isActive(mark.type))
    const caret = head === first ? first : head === at.start + last && going ? inner : undefined
    hold(at.start, at.list, run)
    send(chosen.map(put => ({ stepType: 'replace', from: at.start + put.at, to: at.start + put.at,
      slice: { content: [{ type: 'text', text: put.text, marks }] } })), false,
      caret == null ? undefined : { anchor: caret, head: caret }); return true }
  // Shows the leading `# ` of the heading the caret entered, outside the history, keeping the caret at the same character.
  function revealHeading(head: number) {
    const at = block(head); if (!at || at.type !== 'heading') return false
    if (at.list.some(piece => headingMarked(piece.node))) {
      heading = { start: at.start, level: at.level }; return false }
    const text = '#'.repeat(at.level) + ' '
    heading = { start: at.start, level: at.level }
    send([{ stepType: 'replace', from: at.start, to: at.start,
      slice: { content: [{ type: 'text', text, marks: [HEADING_MARK] }] } }], false,
      { anchor: head + text.length, head: head + text.length }); return true }
  // Puts away the heading prefix shown at `pos`: unchanged it leaves outside the history; edited, it updates the
  // heading's level (1..6) or turns the heading into a paragraph as an undoable change.
  function collapseHeading(pos: number, broken = false) {
    const was = heading?.level, at = block(pos); heading = undefined; if (!at) return false
    if (at.type !== 'heading' || broken) {
      const stray = at.list.filter(piece => headingMarked(piece.node))
      if (!stray.length) return false
      send(stray.reverse().map(piece => ({ stepType: 'replace', from: at.start + piece.from,
        to: at.start + piece.to }))); return true }
    // Already updated and collapsed by redo or an external command: do not turn it into a paragraph.
    if (was != null && at.level !== was && !at.list.some(piece => headingMarked(piece.node))) return false
    const parsed = parseHeading(at.node.content ?? [], at.level), steps: Step[] = [], headingPos = at.start - 1
    if (parsed.kind === 'heading') {
      for (const piece of at.list) {
        if (!headingMarked(piece.node) || piece.to <= parsed.cut) continue
        steps.push({ stepType: 'removeMark', from: at.start + Math.max(piece.from, parsed.cut),
          to: at.start + piece.to, mark: HEADING_MARK }) }
      if (parsed.cut > 0) steps.push({ stepType: 'replace', from: at.start, to: at.start + parsed.cut })
      if (parsed.level !== at.level)
        steps.push({ stepType: 'attr', pos: headingPos, attr: 'level', value: parsed.level })
      send(steps, !parsed.pure); return true }
    for (const piece of at.list) {
      if (!headingMarked(piece.node) || piece.to <= parsed.dropSpace) continue
      steps.push({ stepType: 'removeMark', from: at.start + Math.max(piece.from, parsed.dropSpace),
        to: at.start + piece.to, mark: HEADING_MARK }) }
    if (parsed.dropSpace > 0) steps.push({ stepType: 'replace', from: at.start, to: at.start + parsed.dropSpace })
    const newEnd = at.end - parsed.dropSpace
    steps.push({ stepType: 'replaceAround', from: headingPos, to: newEnd + 1, gapFrom: at.start, gapTo: newEnd,
      slice: { content: [{ type: 'paragraph' }] }, insert: 1, structure: true })
    send(steps, true); return true }
  // A line broken inside an open run carries the Markdown that closed it into the new line, where it closes
  // nothing: there it only goes, and the words on both lines keep the style they had.
  function sweep(pos: number, match: (node: Node) => boolean) { const at = block(pos); if (!at) return
    send(at.list.filter(piece => match(piece.node)).reverse().map(piece => ({ stepType: 'replace',
      from: at.start + piece.from, to: at.start + piece.to }))) }
  // Follows the caret: called when the selection or the document changed. Nothing happens while an input method
  // composes, and nothing is shown for a selection, which would shift under the pointer that drags it.
  function sync(allowed = true) { if (busy || editor.composing) return; adopt()
    const { head, anchor } = editor.selection as Caret; if (head == null) return
    if (open) { const at = block(open.start), run = at && region(at.list)
      const inside = (pos?: number | null) => pos != null && !!at && !!run && pos >= at.start + run[0].from &&
        pos <= at.start + run.at(-1)!.to
      if (allowed && inside(head) && inside(anchor)) hold(at!.start, at!.list, run!)
      else { const from = open.start, there = block(head)
        const broken = !!there && there.start !== from && there.list.some(piece => inlineMarked(piece.node))
        collapse(from, broken); const moved = (editor.selection as Caret).head
        if (broken && moved != null) sweep(moved, inlineMarked) } }
    const afterInline = editor.selection as Caret
    if (heading) { const at = block(heading.start)
      const inside = (pos?: number | null) => pos != null && !!at && at.type === 'heading' &&
        pos >= at.start && pos <= at.end
      if (allowed && inside(afterInline.head) && inside(afterInline.anchor)) {
        if (at!.level !== heading.level) {
          const lead = at!.list[0]
          if (lead && headingMarked(lead.node) && lead.node.text === '#'.repeat(heading.level) + ' ') {
            const next = '#'.repeat(at!.level) + ' '
            send([{ stepType: 'replace', from: at!.start, to: at!.start + lead.to,
              slice: { content: [{ type: 'text', text: next, marks: [HEADING_MARK] }] } }], false)
            heading = { start: at!.start, level: at!.level }
          } else if (!at!.list.some(piece => headingMarked(piece.node))) {
            heading = undefined
          } else {
            heading = { start: at!.start, level: at!.level }
          } }
      } else { const from = heading.start, there = afterInline.head != null ? block(afterInline.head) : undefined
        const broken = !!there && there.start !== from && there.list.some(piece => headingMarked(piece.node))
        collapseHeading(from, broken); const moved = (editor.selection as Caret).head
        if (broken && moved != null) sweep(moved, headingMarked) } }
    if (!allowed) return
    const cur = editor.selection as Caret
    if (cur.head != null && cur.head === cur.anchor) {
      if (!heading) revealHeading(cur.head)
      const now = editor.selection as Caret
      if (!open && now.head != null && now.head === now.anchor) reveal(now.head) } }
  // A change that came back through undo may bring delimiters with it: the run or heading they stand in is shown
  // again, and the caret is taken as being in it.
  function adopt() { if (busy || editor.composing) return
    const { head } = editor.selection as Caret
    const at = head == null ? undefined : block(head); if (!at) return
    if (!heading && at.type === 'heading' && at.list.some(piece => headingMarked(piece.node)))
      heading = { start: at.start, level: at.level }
    if (!open) { const run = shownIn(at.list); if (!run) return
      const from = at.start + run[0].from, to = at.start + run.at(-1)!.to; hold(at.start, at.list, run)
      if (head! < from || head! > to) send([], false, { anchor: to, head: to }) } }
  // Where a place is once what is shown is put away again. Nothing is changed for it.
  function bare(pos: number) { const start = open?.start ?? heading?.start, at = start != null ? block(start) : undefined
    return pos - (at?.list ?? []).reduce((sum, piece) => sum + (!marked(piece.node) ? 0 :
      Math.max(0, Math.min(size(piece.node), pos - at!.start - piece.from))), 0) }
  // Reveals an existing link at `pos` (including its closing edge) so the writer can edit `[text](url)` directly,
  // selecting its URL inside `(...)` when `selectUrl` is true.
  function revealLink(pos: number, selectUrl = true) {
    const at = block(pos); if (!at) return false
    const offset = pos - at.start
    const hasLink = (piece?: Piece) => !!piece && piece.node.text != null &&
      !!piece.node.marks?.some(mark => mark.type === 'link')
    let idx = at.list.findIndex(piece => hasLink(piece) && piece.from < offset && offset <= piece.to)
    if (idx < 0 && editor.isActive('link'))
      idx = at.list.findIndex(piece => hasLink(piece) && piece.from <= offset && offset <= piece.to)
    if (idx < 0) return false
    const on = (piece?: Piece) => !!piece && piece.node.text != null && styled(piece.node).length > 0
    let first = idx, last = idx
    while (on(at.list[first - 1])) first--
    while (on(at.list[last + 1])) last++
    const beyond = (piece?: Piece) => !!piece && piece.node.text == null && styled(piece.node).length > 0
    if (beyond(at.list[first - 1]) || beyond(at.list[last + 1])) return false
    const run = at.list.slice(first, last + 1), now = flat(run.map(piece => piece.node)), raw = rawAt(pos)
    const spelled = flavors.map(flavor => { const puts = delimiters(run, flavor)
      return { puts, text: written(run, puts) } })
    const { puts: chosen, text: literal } = raw && spelled.find(way => raw.includes(way.text)) || spelled[0]
    const read = inline(literal); if (!read || flat(read) !== now) return false
    const linkMark = at.list[idx].node.marks!.find(mark => mark.type === 'link')!
    let endIdx = idx
    while (at.list[endIdx + 1]?.node.marks?.some(mark => same(mark, linkMark))) endIdx++
    const linkEnd = at.list[endIdx].to
    const closePut = chosen.find(put => put.at === linkEnd && put.text.includes('](')) ??
      chosen.find(put => put.at >= at.list[idx].to && put.text.includes(']('))
    let selection: { anchor: number; head: number } | undefined
    if (selectUrl && closePut) {
      const shiftBefore = chosen.reduce((n, put) => put.at < closePut.at ? n + put.text.length : n, 0)
      const paren = closePut.text.lastIndexOf(']('), endParen = closePut.text.lastIndexOf(')')
      const selFrom = at.start + closePut.at + shiftBefore + paren + 2
      const selTo = at.start + closePut.at + shiftBefore + (endParen > paren + 1 ? endParen : paren + 2)
      selection = { anchor: selFrom, head: selTo }
    }
    hold(at.start, at.list, run)
    send(chosen.map(put => ({ stepType: 'replace', from: at.start + put.at, to: at.start + put.at,
      slice: { content: [{ type: 'text', text: put.text, marks: [INLINE_MARK] }] } })), false, selection)
    return true
  }
  // Inserts or reveals an inline Markdown link directly at `[from, to]` in one undoable step (#146):
  // - Collapsed caret on an existing link: reveals its inline `[text](url)` syntax with the URL selected.
  // - Collapsed caret outside a link: inserts `[]()` with the caret inside `[]`.
  // - Non-empty selection: wraps the selection as `[selected](url)` inline, selecting `url` when present or placing
  //   the caret inside `()` otherwise, preserving inner styles and settling cleanly when the caret leaves.
  function insertInlineLink(from: number, to: number, url = '') {
    if (busy || editor.composing) return false
    if (open) {
      const openBlock = block(open.start)
      const stripInline = (pos: number) => !openBlock || pos < openBlock.start ? pos :
        pos - openBlock.list.reduce((sum, piece) => sum + (!inlineMarked(piece.node) ? 0 :
          Math.max(0, Math.min(size(piece.node), pos - openBlock.start - piece.from))), 0)
      const sel = editor.selection as Caret
      const matchedSel = sel.anchor != null && sel.head != null &&
        Math.min(sel.anchor, sel.head) === from && Math.max(sel.anchor, sel.head) === to
      const mappedFrom = stripInline(from), mappedTo = stripInline(to)
      collapse(open.start)
      const afterSel = editor.selection as Caret
      if (matchedSel && afterSel.anchor != null && afterSel.head != null) {
        from = Math.min(afterSel.anchor, afterSel.head)
        to = Math.max(afterSel.anchor, afterSel.head)
      } else {
        from = mappedFrom; to = mappedTo
      }
    }
    const at = block(from), endAt = from === to ? at : block(to)
    if (!at || !endAt || at.start !== endAt.start) return false
    if (from === to) {
      if (revealLink(from, true)) return true
      const off = from - at.start
      busy = true
      try {
        editor.dispatch({
          steps: [{ stepType: 'replace', from, to: from, slice: { content: [
            { type: 'text', text: '[', marks: [OPEN_MARK] },
            { type: 'text', text: ']()', marks: [CLOSE_MARK] },
          ] } }],
          meta: { closeHistory$: true },
          selection: { type: 'text', anchor: from + 1, head: from + 1 },
        } as never)
      } finally { busy = false }
      open = { start: at.start, before: off, after: length(at.list) - off }
      return true
    }
    const offFrom = from - at.start, offTo = to - at.start
    const firstIdx = at.list.findIndex(piece => piece.to > offFrom)
    const lastIdx = at.list.findLastIndex(piece => piece.from < offTo)
    if (firstIdx < 0 || lastIdx < 0) return false
    const on = (piece?: Piece) => !!piece && piece.node.text != null && styled(piece.node).length > 0
    let i0 = firstIdx, i1 = lastIdx
    if (at.list[i0].from < offFrom && on(at.list[i0])) while (on(at.list[i0 - 1])) i0--
    if (at.list[i1].to > offTo && on(at.list[i1])) while (on(at.list[i1 + 1])) i1++
    for (let i = i0; i <= i1; i++) if (at.list[i].node.text == null) return false
    const runStart = Math.min(offFrom, at.list[i0].from), runEnd = Math.max(offTo, at.list[i1].to)
    const existingLinks: Mark[] = []
    for (let i = firstIdx; i <= lastIdx; i++) {
      for (const m of at.list[i].node.marks ?? [])
        if (m.type === 'link' && !existingLinks.some(old => same(old, m))) existingLinks.push(m)
    }
    const href = url || String(existingLinks[0]?.attrs?.href ?? '')
    const linkMark: Mark = { type: 'link', attrs: { href, title: null } }
    const subRun: Piece[] = []
    const pushSeg = (segFrom: number, segTo: number, text: string, marks: Mark[] | undefined) => {
      if (segTo <= segFrom) return
      subRun.push({ node: marks?.length ? { type: 'text', text, marks } : { type: 'text', text }, from: segFrom, to: segTo })
    }
    for (let i = i0; i <= i1; i++) {
      const p = at.list[i], text = p.node.text!, lo = Math.max(p.from, runStart), hi = Math.min(p.to, runEnd)
      const sliceText = (a: number, b: number) => text.slice(a - p.from, b - p.from)
      if (lo < offFrom) pushSeg(lo, Math.min(hi, offFrom), sliceText(lo, Math.min(hi, offFrom)), p.node.marks)
      const midLo = Math.max(lo, offFrom), midHi = Math.min(hi, offTo)
      if (midLo < midHi) {
        const nextMarks = [...(p.node.marks ?? []).filter(m => m.type !== 'link'), linkMark]
        pushSeg(midLo, midHi, sliceText(midLo, midHi), nextMarks)
      }
      if (hi > offTo) pushSeg(Math.max(lo, offTo), hi, sliceText(Math.max(lo, offTo), hi), p.node.marks)
    }
    const puts = delimiters(subRun, flavors[0])
    const closePut = puts.find(put => put.at === offTo && put.text.includes('](')) ??
      puts.find(put => put.text.includes('](')) ?? puts[0]
    if (!closePut) return false
    const shiftBefore = puts.reduce((n, put) => put.at < closePut.at ? n + put.text.length : n, 0)
    const paren = closePut.text.lastIndexOf(']('), endParen = closePut.text.lastIndexOf(')')
    const selFrom = at.start + closePut.at + shiftBefore + paren + 2
    const selTo = at.start + closePut.at + shiftBefore + (endParen > paren + 1 ? endParen : paren + 2)
    const steps: Step[] = [
      ...existingLinks.map(mark => ({ stepType: 'removeMark', from, to, mark })),
      { stepType: 'addMark', from, to, mark: linkMark },
      ...puts.map(put => {
        const mark = put.at === runStart ? OPEN_MARK : put.at === runEnd ? CLOSE_MARK : INLINE_MARK
        return { stepType: 'replace', from: at.start + put.at, to: at.start + put.at,
          slice: { content: [{ type: 'text', text: put.text, marks: [mark] }] } }
      }),
    ]
    busy = true
    try {
      editor.dispatch({ steps, meta: { closeHistory$: true },
        selection: { type: 'text', anchor: selFrom, head: selTo } } as never)
    } finally { busy = false }
    open = { start: at.start, before: runStart, after: length(at.list) - runEnd }
    return true
  }
  return { sync, bare, revealLink, insertInlineLink, shown: () => !!(open || heading), settle: () => {
    if (editor.composing) return; if (open) collapse(open.start); if (heading) collapseHeading(heading.start) } }
}
export type Syntax = ReturnType<typeof createSyntax>
// Returns the shared inline `mdMarker` mark when `[from, to]` lies strictly inside a single delimiter run (such as
// `](...)`), or `undefined` when outside or between distinct open/close markers (such as `[|]()`).
export function inlineMarkerAt(editor: Editor, from: number, to: number): Mark | undefined {
  try {
    const at = editor.resolve(from) as { parent: string; start: number; end: number }
    if (at.parent !== 'paragraph' && at.parent !== 'heading' || to > at.end) return undefined
    const node = editor.nodeAt(at.start - 1); if (!node?.content?.length) return undefined
    const list = pieces(node.content), offFrom = from - at.start, offTo = to - at.start
    if (offFrom === offTo) {
      const left = list.find(p => p.from < offFrom && offFrom <= p.to)
      const right = list.find(p => p.from <= offTo && offTo < p.to)
      const lm = left && inlineMarkOf(left.node), rm = right && inlineMarkOf(right.node)
      return lm && rm && same(lm, rm) ? lm : undefined
    }
    const touched = list.filter(p => p.to > offFrom && p.from < offTo)
    if (!touched.length) return undefined
    const first = inlineMarkOf(touched[0].node)
    return first && touched.every(p => { const m = inlineMarkOf(p.node); return !!m && same(m, first) }) ? first : undefined
  } catch { return undefined }
}
// Whether the current non-empty selection lies wholly inside revealed inline Markdown delimiters (e.g. an auto-filled
// URL inside `](url)`), where SelectionBar should stay quiet.
export function selectionInMarker(editor: Editor): boolean {
  const { anchor, head } = editor.selection as Caret
  if (anchor == null || head == null || anchor === head) return false
  return !!inlineMarkerAt(editor, Math.min(anchor, head), Math.max(anchor, head))
}
