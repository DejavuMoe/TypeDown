import { chain, deleteRange, insertContentAt, setNode, setTextSelection, wrapIn, wrapInList,
  type RichEditorSession as Editor, type RichNodeJSON as Node } from 'nsh/base'
import { prefs } from './commands'; import { QUIET, type Syntax } from './syntax'
// Return as a line break, for who asks for it in Preferences: one `\n` in the file, with nothing added to the line
// before it, and an empty line starts a paragraph, as it does in the file. The editor's own Return does its work
// first, so lists, headings, tables, code and what Return completes stay what they are. A paragraph it split is put
// together again a turn later with the break in its place, which one undo takes back along with the split. What was
// typed by then stays where it is: the break goes in where the split is, wherever the caret has got to.
export const breaksLines = () => prefs().returnKey === 'line'
type Spot = { parent: string; depth: number; index: number; start: number; end: number }
type Range = { from: number; to: number }
const spot = (editor: Editor, pos: number) => editor.resolve(pos) as Spot
// Whether a block can be made at `pos`, the start of a line: of a paragraph, or of any line while lines are broken.
export const ownLine = (editor: Editor, pos: number) => breaksLines() || spot(editor, pos).start === pos
// The block a paragraph lies in, when its lines are its own to break: the page, or a quote. In a list Return makes
// an item, and in a table it goes to the next cell.
function room(editor: Editor, at: Spot) { if (at.parent !== 'paragraph') return
  const up = spot(editor, at.start - 1); return /^(?:doc|blockquote)$/.test(up.parent) ? up : undefined }
// The text of the block around `at`, with one character for each position in it.
const textOf = (editor: Editor, at: Spot) => (editor.nodeAt(at.start - 1)?.content ?? []).map((n: Node) => n.text ??
  (n.type === 'hardBreak' ? '\n' : '\ufffc')).join('')
const caretOf = (editor: Editor): Range | undefined => { const { type, anchor, head } = editor.selection
  return type === 'text' && anchor != null && head != null ?
    { from: Math.min(anchor, head), to: Math.max(anchor, head) } : undefined }
// Two paragraphs in the place of the line break at `pos`.
const part = (pos: number) => ({ stepType: 'replace', from: pos, to: pos + 1, slice: { openStart: 1, openEnd: 1,
  content: [{ type: 'paragraph' }, { type: 'paragraph' }] } })
const fence = /^```([\w+#.-]*)$/, completes = /^(?:\$\$|\[toc\][ \t]*)$/i
// What makes a block of a line once it is typed whole, as the editor takes it at the start of a paragraph.
const starts = /\n(?:(#{1,6}|[-+*]|\d{1,9}\.|>) |---|\*\*\*|___)$/
export function createBreaks(editor: Editor, syntax: Syntax, live: () => boolean) {
  let was: { index: number; start: number; size: number } & Range | undefined, ours = 0
  function stand() { const at = caretOf(editor), here = at && spot(editor, at.from), up = here && room(editor, here)
    was = up && { index: up.index, start: here!.start, size: here!.end - here!.start - at!.to + at!.from, ...at! } }
  // The paragraph Return has just split: the one before the caret's, holding what was before the caret, and the
  // caret's what was after it. A few characters typed around Return may be there already, unless the app has just
  // changed the text itself: a paragraph it doubled or pasted looks the same.
  function split() { const now = caretOf(editor); if (!was || !now || now.from !== now.to) return
    const here = spot(editor, now.from), up = room(editor, here); if (!up || up.index !== was.index + 1) return
    const over = spot(editor, here.start - 2), before = over.end - was.from, after = now.from - here.start
    if (over.parent !== 'paragraph' || over.start !== was.start || over.depth !== here.depth) return
    if (over.end - over.start + here.end - here.start !== was.size + before + after) return
    if (before < 0 || before + after > (Date.now() - ours < 100 ? 0 : 8)) return
    return over }
  function returned() { const found = split(); if (!found) return false
    // The Markdown shown at the caret goes first, as it does whenever a line is broken.
    syntax.sync(false); const over = spot(editor, found.start), { end } = over, text = textOf(editor, over)
    const line = text.slice(text.lastIndexOf('\n') + 1)
    const only = line.length === text.length, at = end - line.length - 1, caret = editor.selection.head!
    if (!text || only && (completes.test(line) || fence.test(line))) return true
    if (completes.test(line)) { editor.dispatch({ steps: [part(at)] }); return true }
    const code = fence.exec(line)?.[1]; if (code != null) return editor.run(chain([deleteRange({ from: at, to: end }),
      setTextSelection(caret - line.length - 1), setNode('codeBlock', { language: code || null })]))
    // An empty line ends the paragraph: the break it stood after goes, and the split stays. Else the break goes in,
    // with no style of its own.
    const empty = !line.trim(), from = empty ? end - /\s*$/.exec(text)![0].length : end, to = empty ? end : end + 2
    const head = empty ? caret - (end - from) : caret - 1
    editor.dispatch({ steps: [{ stepType: 'replace', from, to, ...empty ? {} : { slice: { content: [{ type: 'text',
      text: '\n' }] } } }], selection: { type: 'text', anchor: head, head } }); return true }
  // Makes paragraphs of their own of the lines a range touches: one of them all, or with `each` one of each line.
  // How far the start of the range has moved.
  function isolate({ from, to }: Range, each: boolean, meta?: Record<string, unknown>) { if (!breaksLines()) return 0
    const cuts: number[] = []; for (let pos = from; pos <= to;) { const at = spot(editor, pos)
      if (!/^(?:paragraph|heading|codeBlock)$/.test(at.parent)) { pos++; continue }; pos = at.end + 1
      if (!room(editor, at)) continue; const text = textOf(editor, at), a = Math.max(from, at.start) - at.start
      const b = Math.min(to, at.end) - at.start, first = a ? text.lastIndexOf('\n', a - 1) : -1
      const last = text.indexOf('\n', b); if (first >= 0) cuts.push(at.start + first)
      for (let i = a; each && i < b; i++) if (text[i] === '\n') cuts.push(at.start + i)
      if (last >= 0) cuts.push(at.start + last) }
    if (cuts.length) editor.dispatch({ steps: cuts.reverse().map(part), ...meta ? { meta } : {} })
    return cuts.filter(at => at < from).length }
  // A list, a heading, a quote or a rule typed at the start of a line that is no paragraph of its own.
  function typed(head: number) { const at = spot(editor, head); if (at.parent !== 'paragraph') return
    const found = starts.exec(editor.textBetween(Math.max(at.start, head - 12), head)), mark = found?.[1]
    if (!found || !room(editor, at) || editor.isActive('code')) return
    if (!mark && /^[^\n]/.test(editor.textBetween(head, Math.min(at.end, head + 1)))) return
    const now = head + isolate({ from: head, to: head }, false, { closeHistory$: true }), here = spot(editor, now)
    editor.run(!mark ? insertContentAt({ from: here.start - 1, to: here.end + 1 }, [{ type: 'horizontalRule' },
      { type: 'paragraph' }]) : chain([deleteRange({ from: here.start, to: now }), mark[0] === '#' ?
      setNode('heading', { level: mark.length }) : mark === '>' ? wrapIn('blockquote') : /\d/.test(mark) ?
      wrapInList('orderedList', { start: parseInt(mark) }) : wrapInList('bulletList')])) }
  stand(); return { isolate,
    // Told of each change the app's own code makes, before it is made.
    ours(origin?: string) { if (!origin?.startsWith(QUIET)) ours = Date.now() },
    // Told of each change once it is made, and of each move of the caret, with where it came from.
    heard(origin: string, changed: boolean) { if (!live()) return
      if (changed && breaksLines() && !editor.composing && /^(?:api|input)$/.test(origin)) { const at = caretOf(editor)
        if (!returned() && origin === 'input' && at && at.from === at.to) typed(at.to) }
      stand() } }
}
