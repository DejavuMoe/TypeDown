import { dirname, join } from 'path'; import { signal } from 'nsh'
import { addRowAfter, chain, command, createRichEditor, defineExtension, deleteRange, first, goToNextCell,
  insertContentAt, liftListItem, markdown, markRule, RichEditorPlugin, RichImage, setMeta, StarterKit, suggestion, TableKit,
  textRule, updateAttributes, type RichEditorSession as Editor, type RichNodeJSON as Node,
  type RichNodeViewProps, type RichSliceJSON, type RichTransactionJSON } from 'nsh/base'
import { DIAGRAMS_PER_DOCUMENT, DiagramCard, MathCard, MathInline, bindDocument, documentKey, flushDrafts,
  openNext } from './diagram'; import { FrontMatter, NoteDef, NoteRef, sizeOf } from './notes'
import { HtmlCard } from './htmlview'; import { retire } from './live'; import { PictureView } from './picture'
import { TocCard } from './toc'; import { breaksLines, createBreaks } from './breaks'
import { HTML, QUIET, createSyntax, htmlMarks, inlineMarkerAt, settled, syntaxMarks } from './syntax'
import { alertKinds, isAlertKind, type AlertKind } from './themes'
export { alertKinds, isAlertKind, sizeOf, type AlertKind }; export { alive, contentSize, decorate } from './live'
export type BlockAlign = 'left' | 'center' | 'right' | 'justify'
export const blockAligns: BlockAlign[] = ['left', 'center', 'right', 'justify']
export const isBlockAlign = (v: unknown): v is BlockAlign => blockAligns.includes(v as BlockAlign)
export const alertNode = (kind: AlertKind, title?: string | null): Node => ({
  type: 'blockquote', attrs: { alert: kind, alertTitle: title?.trim() || null, alertBlank: false },
  content: [{ type: 'paragraph' }] })
type Position = { depth: number; parent: string; index: number; start: number; end: number }
type Block = { gap: string; raw: string; literal?: string; plainText?: string; level?: number; original?: Node[]
  last?: { nodes: Node[]; value: string }; spare?: boolean
  // An empty line of the page, for two of the file more than the one that parts two blocks.
  blank?: boolean
  // The block it follows in the file, where that is not the one read before it.
  after?: number }
type CachedTree = { revision: number; tree: Node; caret?: number; until: ReturnType<typeof setTimeout> }
export type MarkdownDocument = ReturnType<typeof createDocument>
export const resolve = (editor: Editor, pos: number) => editor.resolve(pos) as Position
const trees = new WeakMap<Editor, CachedTree>()
function cacheTree(editor: Editor, tree?: Node) { clearTimeout(trees.get(editor)?.until)
  if (tree) trees.set(editor, { revision: editor.revision, tree, until: setTimeout(cacheTree, 1300, editor) })
  else trees.delete(editor); return tree!
}; function observe(editor: Editor, { steps }: RichTransactionJSON) {
  const cache = trees.get(editor), step = steps[0], part = step?.slice as RichSliceJSON | undefined
  const text = part?.content?.length === 1 && part.content[0].text, from = step?.from as number
  const typed = steps.length === 1 && step.stepType === 'replace' && from === step.to && !!text &&
    !part?.openStart && !part?.openEnd && (cache?.caret ?? from) === from
  if (cache && (typed || !steps.length)) cache.revision++
  else cacheTree(editor); if (cache && typed) cache.caret = from + text.length; return true
}; export function richTree(editor: Editor) {
  const cache = trees.get(editor); if (cache?.revision !== editor.revision) return cacheTree(editor, editor.doc)
  if (cache.caret == null) return cache.tree
  const { depth, start } = resolve(editor, cache.caret), block = depth === 1 && editor.nodeAt(start - 1)
  if (!block) return cacheTree(editor, editor.doc); const content = cache.tree.content!.slice()
  content[resolve(editor, start - 1).index] = block
  cache.caret = undefined; return cache.tree = { type: 'doc', content } }
const hidden = { default: null, rendered: false }, blockTypes = ['paragraph', 'heading', 'blockquote', 'codeBlock',
  'horizontalRule', 'bulletList', 'orderedList', 'taskList', 'table']
const attr = (types: string[], name: string) => ({ types, attributes: { [name]: hidden } })
const origin = defineExtension({ name: 'markdownSource', addGlobalAttributes: () =>
  [attr(blockTypes, 'sourceIndex'), attr(['codeBlock'], 'fenced'), attr(['image'], 'markdownSrc'),
    { types: ['blockquote'], attributes: { alert: { default: null }, alertTitle: { default: null },
      alertBlank: { default: false, rendered: false } } }] })
// Diagrams and formulas are atoms of the document: their source is an attribute, edited in a card of its own,
// and an untouched one is written back as the bytes it was read from. Each document's copy of them carries
// the document's key to its cards.
const keyed = () => ({ doc: '' })
// A diagram keeps the word its fence was opened with (`mermaid`, `Mermaid`, `pele`), and writes it back.
export const diagramFence = /^(?:mermaid|pele)$/i
// The blocks written from their own attributes rather than by the Markdown writer.
const own = /^(?:diagram|mathBlock|footnoteDef|frontmatter|htmlBlock|toc)$/
// A note as Markdown. A line of it typed without an indent is given one, so it stays in the note on reading.
const noteSource = (n: Node) => `[^${String(n.attrs?.label ?? '')}]: ${String(n.attrs?.text ?? '')
  .replace(/\r\n?/g, '\n').replace(/\n(?=[^\s])/g, '\n    ')}`.trimEnd()
const figure = defineExtension({ name: 'diagram', node: { group: 'block', atom: true, attrs: { source: { default: '' },
  sourceIndex: hidden, fence: { default: '```', rendered: false }, language: { default: 'mermaid', rendered: false } },
  renderText: '```{language}\n{source}\n```' }, addOptions: keyed, addNodeView: () => DiagramCard })
const displayMath = defineExtension({ name: 'mathBlock', node: { group: 'block', atom: true,
  attrs: { tex: { default: '' }, sourceIndex: hidden }, renderText: '$$\n{tex}\n$$' }, addOptions: keyed,
  addNodeView: () => MathCard })
const inlineMath = defineExtension({ name: 'mathInline', node: { group: 'inline', inline: true, atom: true,
  attrs: { tex: { default: '' } }, renderText: '${tex}$' }, addOptions: keyed, addNodeView: () => MathInline })
// A footnote's reference is an atom of its line, and its note one of the page, holding the note's Markdown as it
// was read: the text after `[^label]: `, its indented lines too. Front matter keeps its whole text, fences and all.
const noteRef = defineExtension({ name: 'footnoteRef', node: { group: 'inline', inline: true, atom: true,
  attrs: { label: { default: '' } }, renderText: '[^{label}]' }, addOptions: keyed, addNodeView: () => NoteRef })
const noteDef = defineExtension({ name: 'footnoteDef', node: { group: 'block', atom: true,
  attrs: { label: { default: '' }, text: { default: '' }, sourceIndex: hidden }, renderText: '[^{label}]: {text}' },
  addOptions: keyed, addNodeView: () => NoteDef })
const front = defineExtension({ name: 'frontmatter', node: { group: 'block', atom: true,
  attrs: { source: { default: '' }, format: { default: 'yaml', rendered: false }, sourceIndex: hidden },
  renderText: '{source}' }, addOptions: keyed, addNodeView: () => FrontMatter })
// A line of `[TOC]` keeps its spelling, and the page shows the document's headings in its place.
const contents = defineExtension({ name: 'toc', node: { group: 'block', atom: true,
  attrs: { source: { default: '[TOC]' }, sourceIndex: hidden }, renderText: '{source}' }, addOptions: keyed,
  addNodeView: () => TocCard })
// A block of HTML keeps its text as it was read; the page draws it as safe static content, pressed to edit.
const htmlBlock = (place: (src: string) => string) => defineExtension({ name: 'htmlBlock', node: { group: 'block',
  atom: true, attrs: { source: { default: '' }, sourceIndex: hidden }, renderText: '{source}' }, addOptions: keyed,
  addNodeView: () => (props: RichNodeViewProps) => HtmlCard(props, place) })
const atom = String.raw`(?:[^$\\]|\\.)`, number = String.raw`[0-9]+(?:[.,][0-9]+)*`
const numericMath = String.raw`${number}(?:[^$0-9.,\s]|[ \t]+(?:[-+=/<>^\\]|\*[ \t]))`
const mathBody = String.raw`(?:${number}|(?:[^$0-9\\]|\\.|${numericMath})${atom}*)?`
const mathPrefix = String.raw`^(?:${atom}|\$${number}[.,;:!?]?[ \t]+|\$${mathBody}\$)*\$${mathBody}`
const literalPrefix = String.raw`(?:${mathPrefix}|\[\^[^\]]*)`, codePrefix = '^(?:[^`]|`[^`]*`)*`[^`]*'
// The keys the kit has for aligning a paragraph do nothing: Markdown has no place for it, so a page would show what its
// file does not hold.
const unaligned = Object.fromEntries([...'lerj'].map(key => ['Mod-Shift-' + key, chain([])]))
const typing = defineExtension({ name: 'markdownLiterals', priority: 2000,
  addKeyboardShortcuts: () => ({ ...unaligned,
    Enter: first([goToNextCell(), chain([addRowAfter(), goToNextCell()])]) }),
  addInputRules: () => [...['*', '_', '~', '=', '`'].map(char => textRule((char === '`' ? literalPrefix :
    `(?:${literalPrefix}|${codePrefix})`) + `(${char === '*' ? '\\' : ''}${char})$`, char)),
    markRule(String.raw`==([^\s=](?:[^=]*[^\s=])?)==$`, 'highlight')] })
// A `/` that starts a line offers blocks to put there. Its keys come before the editor's own, so Return picks
// a block instead of breaking the line while the list shows.
const slash = defineExtension({ name: 'slashCommand', priority: 1000, addProseMirrorPlugins: () =>
  [suggestion({ key: 'slash', char: '/', startOfLine: true, allowedPrefixes: ['\n'],
    captureKeys: ['ArrowUp', 'ArrowDown', 'Enter', 'Escape'], decorationClass: 'text-muted-foreground' })] })
const fence = /^ {0,3}(\x60{3,}|~{3,})/, heading = /^ {0,3}#{1,6}(?:[ \t]|$)/, toc = /^ {0,3}\[toc\][ \t]*$/i
const shortcode = /^ {0,3}\{\{(?:<[ \t]*\/?[a-zA-Z][\w:-]*(?:(?![\w:-])(?:(?!>\}\})[^\n])*)?>|%[ \t]*\/?[a-zA-Z][\w:-]*(?:(?![\w:-])(?:(?!%\}\})[^\n])*)?%)\}\}[ \t]*$/
// Hugo / template shortcode span (`{{< ... >}}` or `{{% ... %}}`) shielded from GFM autolink and inline emphasis (#147).
const shortcodeSpan = /\{\{(?:<[ \t]*\/?[a-zA-Z][\w:-]*(?:(?![\w:-])(?:(?!>\}\}|\{\{[<%])[\s\S])*)?>|%[ \t]*\/?[a-zA-Z][\w:-]*(?:(?![\w:-])(?:(?!%\}\}|\{\{[<%])[\s\S])*)?%)\}\}/
const list = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/, noteStart = /^ {0,3}\[\^([^\]\r\n]+)\]:[ \t]*/
const indented = /^(?: {4}|\t)/, rule = /^ {0,3}([-_*])(?: *\1){2,}\s*$/
// HTML blocks as CommonMark reads them: a comment, or an element whose content runs to its end tag (scripts,
// styles, preformatted text and the embedded media TypeDown never draws), ends there; one of the block elements, or
// a line that holds a lone tag, a picture or a link, ends at the next blank line.
const closed = 'script|style|pre|textarea|svg|iframe|video|audio'
const blockTags = 'address|article|aside|blockquote|center|details|dialog|dd|div|dl|dt|fieldset|figcaption|figure|' +
  'footer|form|h[1-6]|header|hr|li|main|nav|ol|p|picture|section|summary|table|tbody|td|tfoot|th|thead|tr|ul'
const html = new RegExp(`^ {0,3}<(!--|(?:${closed})(?=[\\s>]|$)|/?(?:${blockTags})(?=[\\s/>]|$))`, 'i')
const runsToEnd = new RegExp(`^(?:${closed})$`)
const lonely = /^ {0,3}(?:<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>|<(?:a|img)\s.*>)\s*$/i
// A container of HTML that opens on one line and closes on a later one, with blank lines between, is one block when
// all it holds is HTML and short plain text, as a page written for the web lays it out: the `<div align="center">`
// of a project's header, a `<details>`, a `<table>`. Markdown inside it (a heading, a list, a link, code) would be
// shown as the characters it is made of, so it ends the container's reach where CommonMark ends it, at the blank line.
const wrapping = new Set(['div', 'center', 'details', 'figure', 'header', 'section', 'table', 'blockquote', 'p'])
export const CONTAINER_LINES = 200
const markdownLine = new RegExp(
  /^\s*(?:[#>|+*-]|\d{1,9}[.)](?:\s|$)|\x60{3}|~{3}|\$\$|!?\[)/.source +
  /|\x60|\*|__|~~|\]\(|\[\^|\\|(?:^|\s)_\S/.source)
function wholeContainer(lines: string[], from: number, tag: string) {
  const open = new RegExp(`<${tag}(?=[\\s>/])[^<>]*>`, 'gi'), shut = new RegExp(`</${tag}\\s*>`, 'gi')
  let depth = 0, blank = false
  for (let j = from; j < lines.length && j - from <= CONTAINER_LINES; j++) { const text = lines[j]
    if (!text.trim()) { blank = true; continue }
    if (j > from && !/^\s*</.test(text) && (markdownLine.test(text) || text.length > 400)) return -1
    for (const m of text.matchAll(open)) if (!m[0].endsWith('/>')) depth++
    depth -= [...text.matchAll(shut)].length
    if (depth <= 0) { if (j === from || !blank) return -1
      while (j + 1 < lines.length && lines[j + 1].trim()) j++; return j }
  } return -1
}
const starts = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|\x60{3,}|~{3,}|\[[^\]\n]+\]:|\[toc\][ \t]*$|\$\$\s*$)/i
// A compact display occupies its whole line. Don't join separate pairs or close on an escaped dollar.
const compactMath = /^ {0,3}\$\$(?![ \t]*\$\$)(?:[^$\\\n]|\\[^\n])+\$\$[ \t]*$/
const simple = /^[\s>+*~_<$\[\x60-]|^\d{1,9}[.)](?:\s|$)/
const lf = (s: string) => s.includes('\r') ? s.replace(/\r\n?/g, '\n') : s
const literalTypes = new Map(Object.entries({ markdown: noteStart, latex: /^\$\$\s*\n[\s\S]*\$\$\s*$/,
  yaml: /^---[ \t]*\n[\s\S]*(?:---|\.\.\.)\s*$/, toml: /^\+\+\+[ \t]*\n[\s\S]*\+\+\+\s*$/ }))
const literalCode = (n: Node, b?: Block) =>
  n.type === 'codeBlock' && !n.attrs?.fenced && !fence.test(b?.raw ?? '') &&
  (b?.literal || literalTypes.get(String(n.attrs?.language))?.test(n.content?.[0]?.text ?? ''))
// Where a run of nodes that one block makes stands in the text it is written as.
type Run = { from: number; to: number; start: number; end: number }
// A change to the page that another program made in its file, which is no edit of the writer's.
export const OUTSIDE = 'remote:file'
// How many characters two texts share at their start, or at their end, up to `most`.
export function alike(a: string, b: string, most: number, back = false) { let n = 0
  const part = (s: string, size: number) => back ? s.slice(s.length - n - size, s.length - n) : s.slice(n, n + size)
  for (const size of [1 << 16, 1 << 12, 1 << 8, 1 << 4, 1])
    while (n + size <= most && part(a, size) === part(b, size)) n += size
  return n }
// The blocks a text is read as, each as it is written.
export const blocksOf = (text: string) => splitSource(text).blocks.filter(b => !b.blank).map(b => b.raw)
const anEnd = /\r\n?|\n/g, blankLine = /^(?:[^\r\n]*(?:\r\n?|\n)){2}/
function splitSource(text: string) {
  const lines = text.includes('\r') ? text.split(/\r\n?|\n/) : text.split('\n'), blocks: Block[] = []
  const skip = (at: number) => at + (text.startsWith('\r\n', at) ? 2 : 1); let offset = 0, end = 0
  for (let i = 0; i < lines.length;) {
    const line = lines[i], start = offset; let last = i, literal: string | undefined
    if (!line || line.charCodeAt(0) <= 32 && !line.trim()) {
      offset = skip(offset + lines[i++].length); continue
    }; const c0 = line.charCodeAt(0)
    const lone = !lines[i + 1] && !simple.test(line), marker = !lone && fence.exec(line)?.[1]
    const tag = c0 === 60 || c0 === 32 ? html.exec(line)?.[1] ?? (lonely.test(line) ? '/' : undefined) : undefined
    const math = !lone && /^ *\$\$[ \t]*$/.test(line); if (marker || tag) { const kind = tag?.toLowerCase()
      const close = marker ? new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}[ \\t]*$') :
        kind === '!--' ? /-->/ : kind && runsToEnd.test(kind) ? new RegExp('</' + kind + '\\s*>', 'i') : undefined
      const whole = !close && kind && wrapping.has(kind) ? wholeContainer(lines, i, kind) : -1
      if (close) while ((marker && last === i || !close.test(lines[last])) && last + 1 < lines.length) last++
      else if (whole > i) last = whole
      else while (last + 1 < lines.length && lines[last + 1].trim()) last++
      literal = tag ? 'html' : undefined
    } else if (!lone && compactMath.test(line)) {
      literal = 'latex'
    } else if (math || !lone && !i && /^(?:---|\+\+\+)[ \t]*$/.test(line)) {
      const open = line.trim(), ends = open === '---' ? [open, '...'] : [open]
      const close = lines.findIndex((s, j) => j > i && ends.includes(math ? s.trim() : s.trimEnd()))
      const loose = !math && !lines[1]?.trim() && lines.slice(1, close).some(s => /^#{1,6}\s/.test(s))
      literal = close < 0 || loose ? undefined : math ? 'latex' : open === '---' ? 'yaml' : 'toml'
      last = literal ? close : i
    } else if (!lone && !toc.test(line) && !heading.test(line) && !rule.test(line) && !shortcode.test(line)) {
      const note = noteStart.test(line), items = list.test(line), code = indented.test(line)
      literal = note ? 'markdown' : undefined; while (last + 1 < lines.length) {
        let j = last + 1; while (j < lines.length && !lines[j].trim()) j++
        const next = lines[j] ?? '', gap = j !== last + 1, indent = /^(?: {2}|\t)/.test(next)
        const setext = !gap && !note && !items && /^ {0,3}(=+|-+)[ \t]*$/.test(next)
        if (!next || setext || (note ? !indent || noteStart.test(next) :
            gap ? !(items && (indent || list.test(next)) || code && indented.test(next)) :
            !(items && indent) && (starts.test(next) || compactMath.test(next) || shortcode.test(next)))) { last += +setext
          break
        } last = j
      } }; for (; i < last; i++) offset = skip(offset + lines[i].length); offset += lines[i++].length
    // The page writes each of its empty lines as two in the file, and reads as many back: between two blocks those past
    // the one that parts them, and at the start all of them. One left over is an empty line of the page as well. What
    // stands on these lines stays in the gaps, to the byte.
    let gap = text.slice(end, start), more = gap.length < 3 && blocks.length ? 0 :
      (gap.match(anEnd)?.length ?? 0) - (blocks.length ? 2 : 0)
    for (; more > 0; more -= 2) { const piece = blocks.length ? blankLine.exec(gap)![0] : ''
      blocks.push({ gap: piece, raw: '', blank: true }); gap = gap.slice(piece.length) }
    blocks.push({ gap, raw: text.slice(start, offset), literal }); end = offset
    offset = skip(offset)
  }; if (!blocks.length) blocks.push({ gap: '', raw: '' }); return { blocks, tail: text.slice(end) }
}; const price = /(?!\d+(?:[.,]\d+)*[.,;:!?]?[ \t]+(?:\$|\p{L}{2,}|[*_~=]{2}))/u.source
const mathSpan = new RegExp(String.raw`\$\$|\$${price}(?:\\[^\n]|[^$\\\n])+\$(?!\d)`, 'u')
const guard = new RegExp(/\\[^\n]|(?<!\x60)(\x60+)(?!\x60)[^\x60\n]*\1(?!\x60)|/.source + shortcodeSpan.source +
  /|~{2,}|~[^~\s]+~(?!~)/.source +
  /|(?<![=\s])==(?!=)|(?<!=)==(?![=\s])|<\/?u>|\[toc\]|\[\^[^\[\]\n]+\]|\[[^\[\]\n]+\]\[[^\[\]\n]*\]/.source +
  /|<(?![a-z][\w+.-]*:\S|\S+@)\/?[a-z!][^<>\n]*>|/.source + mathSpan.source, 'giu')
const guarded = /[\\\x60~=<[${]/
const spelled: Record<string, string> = { '==': '\ue002', '<u>': '\ue003', '</u>': '\ue004' }
const literal = Object.fromEntries(Object.entries(spelled).map(([text, mark]) => [mark, text]))
const markOrder: Record<string, number> = { link: 0, italic: 1, bold: 2, strike: 3, underline: 4, highlight: 5, htmlSpan: 6 }
const styleMarks = [
  { type: 'highlight', mark: { type: 'highlight', attrs: { color: null } }, open: '\ue002', close: '\ue002',
    pair: /\ue002(?=\S)[^\ue002]+?(?<=\S)\ue002/g },
  { type: 'underline', mark: { type: 'underline' }, open: '\ue003', close: '\ue004',
    pair: /\ue003(?=\S)[^\ue003\ue004]+?(?<=\S)\ue004/g },
]
const complexGuard = /[\\\x60~[${]/
const fastStyleOnly = /==|<\/?u>|<(?![a-z][\w+.-]*:\S|\S+@)\/?[a-z!][^<>\n]*>/gi
const puaAny = /[\ue000-\ue005]/
const puaToken = /[\ue000-\ue004]/
// Text that would read as a formula is written with its dollar escaped, and what follows that dollar is written
// as the text it is: its closing dollar may open a formula with what comes after it, and is escaped then too.
function shield(text: string, mask: (s: string) => string, write = false): string {
  if (!guarded.test(text)) return text
  if (!complexGuard.test(text)) {
    return text.replace(fastStyleOnly, (s, at: number, src: string) => {
      if (s === '==') {
        const before = at > 0 ? src.charCodeAt(at - 1) : 32
        const after = at + 2 < src.length ? src.charCodeAt(at + 2) : 32
        if (before === 61 || after === 61) return s
        if (before <= 32 && after <= 32) return s
        return write ? mask('\\==') : '\ue002'
      }
      if (s === '<u>') return write ? mask('\\<u>') : '\ue003'
      if (s === '</u>') return write ? mask('\\</u>') : '\ue004'
      return mask(s)
    })
  }
  const one = (s: string) => write && s === '\\=' ? '\\' + mask(s) : write && s[0] === '\x60' ?
    s[0] + shield(s.slice(1), mask, true) : /^(?:[\\\x60]|~~)/.test(s) ? s : !spelled[s] ? mask(s) :
    write ? mask('\\' + s) : spelled[s]
  if (!write) return text.replace(guard, one); let out = '', at = 0
  for (let m = (guard.lastIndex = 0, guard.exec(text)); m; m = guard.exec(text)) {
    const dollar = m[0][0] === '$' && m[0] !== '$$', piece = dollar ? mask('\\$') : one(m[0])
    out += text.slice(at, m.index) + piece; guard.lastIndex = at = m.index + (dollar ? 1 : m[0].length)
  }; return out + text.slice(at)
}
const caretMath = new RegExp('\\\\.|' + mathSpan.source, 'gu')
function hasMarkType(n: Node | undefined, type: string) {
  const m = n?.marks
  if (!m) return false
  for (let i = 0; i < m.length; i++) if (m[i].type === type) return true
  return false
}
const isCode = (n: Node) => hasMarkType(n, 'code')
const restoreRe = /\ue000(\d+)\ue001|[\ue002-\ue004]/g
const restoreLiteral = (s: string) => puaToken.test(s) ? s.replace(restoreRe, all => literal[all] ?? all) : s
function tokens(saved: string[] = []) {
  return { saved, mask: (s: string) => `\ue000${saved.push(s) - 1}\ue001`, restore: (s: string) =>
    puaToken.test(s) ? s.replace(restoreRe, (all, i) => saved[i] ?? literal[all] ?? all) : s }
}
function sameMark(a: NonNullable<Node['marks']>[0], b: NonNullable<Node['marks']>[0]) {
  return a === b || a.type === b.type && (!a.attrs && !b.attrs || sameTree(a.attrs, b.attrs))
}
function addMark(marks: Node['marks'], mark: NonNullable<Node['marks']>[0]): NonNullable<Node['marks']> {
  if (!marks?.length) return [mark]
  for (let i = 0; i < marks.length; i++) if (marks[i].type === mark.type) return marks
  const rank = markOrder[mark.type] ?? 99, out = marks.slice()
  let at = out.length
  while (at > 0 && (markOrder[out[at - 1].type] ?? 99) > rank) at--
  out.splice(at, 0, mark)
  return out
}
function sameMarks(a?: Node['marks'], b?: Node['marks']) {
  if (a === b) return true
  const al = a?.length ?? 0, bl = b?.length ?? 0
  if (al !== bl) return false
  for (let i = 0; i < al; i++) if (!sameMark(a![i], b![i])) return false
  return true
}
function hasPuaAttr(n: Node) {
  if (n.attrs) for (const k in n.attrs) {
    const v = n.attrs[k]
    if (typeof v === 'string' && (v.includes('\ue002') || v.includes('\ue003') || v.includes('\ue004'))) return true
  }
  if (n.marks) for (let i = 0; i < n.marks.length; i++) {
    const attrs = n.marks[i].attrs
    if (attrs) for (const k in attrs) {
      const v = attrs[k]
      if (typeof v === 'string' && (v.includes('\ue002') || v.includes('\ue003') || v.includes('\ue004'))) return true
    }
  }
  return false
}
function hasLeftoverPua(content: Node[]) {
  for (let i = 0; i < content.length; i++) {
    const n = content[i], t = n.text
    if (t && (t.includes('\ue002') || t.includes('\ue003') || t.includes('\ue004'))) return true
    if (hasPuaAttr(n)) return true
  }
  return false
}
function style(content: Node[]): boolean {
  let flat = '', hasH = false, hasU = false
  for (let i = 0; i < content.length; i++) {
    const n = content[i]
    if (n.text == null || isCode(n)) flat += '\ufffc'.repeat(n.text?.length ?? 1)
    else {
      const t = n.text; flat += t
      if (!hasH && t.includes('\ue002')) hasH = true
      if (!hasU && t.includes('\ue003')) hasU = true
    }
  }
  if (!hasH && !hasU) return hasLeftoverPua(content)
  let changed = false, nodes = content, flatValid = true
  for (let s = 0; s < styleMarks.length; s++) {
    if (s === 0 ? !hasH : !hasU) continue
    const { mark, open, pair } = styleMarks[s]
    for (;;) {
      if (!flatValid) {
        flat = ''
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i]
          flat += n.text == null || isCode(n) ? '\ufffc'.repeat(n.text?.length ?? 1) : n.text
        }
        flatValid = true
      }
      if (!flat.includes(open)) break
      pair.lastIndex = 0
      const ranges: number[] = []
      for (let m = pair.exec(flat); m; m = pair.exec(flat)) ranges.push(m.index, m.index + m[0].length - 1)
      if (!ranges.length) break
      changed = true; flatValid = false
      const out: Node[] = []
      let pos = 0, r = 0
      const push = (node: Node) => {
        const prev = out.length ? out[out.length - 1] : undefined
        if (prev && prev.text != null && node.text != null && sameMarks(prev.marks, node.marks))
          out[out.length - 1] = { ...prev, text: prev.text + node.text }
        else out.push(node)
      }
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i], len = n.text?.length ?? 1, end = pos + len
        if (r >= ranges.length || end <= ranges[r]) { push(n); pos = end; continue }
        if (n.text == null || isCode(n)) {
          while (r < ranges.length && ranges[r + 1] < end) r += 2
          push(n); pos = end; continue
        }
        const text = n.text; let cur = pos
        while (cur < end) {
          if (r >= ranges.length || end <= ranges[r]) { push({ ...n, text: text.slice(cur - pos) }); break }
          const o = ranges[r], c = ranges[r + 1]
          if (cur < o) { const to = Math.min(end, o); push({ ...n, text: text.slice(cur - pos, to - pos) }); cur = to }
          else if (cur === o) cur++
          else if (cur < c) {
            const to = Math.min(end, c)
            push({ ...n, text: text.slice(cur - pos, to - pos), marks: addMark(n.marks, mark) })
            cur = to
          } else if (cur === c) { cur++; r += 2 }
          else r += 2
        }
        pos = end
      }
      nodes = out
      let again = false
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]; if (n.text != null && !isCode(n) && n.text.includes(open)) { again = true; break }
      }
      if (!again) break
    }
  }
  if (changed) { content.length = 0; for (let i = 0; i < nodes.length; i++) content.push(nodes[i]) }
  // Return whether any unconsumed PUA style marker remains in text or string attributes.
  return hasLeftoverPua(content)
}
function isSolid(text: string | undefined) {
  if (!text) return false
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 32) return true
  return /\S/.test(text)
}
function stripMark(marks: Node['marks'], type: string): Node['marks'] {
  if (!marks?.length) return undefined
  let count = 0
  for (let i = 0; i < marks.length; i++) if (marks[i].type !== type) count++
  if (count === marks.length) return marks
  if (count === 0) return undefined
  const out = new Array<NonNullable<Node['marks']>[0]>(count)
  for (let i = 0, k = 0; i < marks.length; i++) if (marks[i].type !== type) out[k++] = marks[i]
  return out
}
// Spells TypeDown-only marks (`highlight`, `underline`) into placeholder delimiters, strips those marks (which the
// native Markdown serializer ignores), and merges adjacent text runs with identical remaining marks.
function spell(content: Node[]) {
  let nodes = content
  for (let s = 0; s < styleMarks.length; s++) {
    const { type, open, close } = styleMarks[s]
    let any = false
    for (let i = 0; i < nodes.length; i++) if (hasMarkType(nodes[i], type)) { any = true; break }
    if (!any) continue
    const out: Node[] = []
    const pushText = (text: string, marks: Node['marks']) => {
      if (!text) return
      const prev = out.length ? out[out.length - 1] : undefined
      if (prev && prev.text != null && sameMarks(prev.marks, marks))
        out[out.length - 1] = marks?.length ? { type: 'text', text: prev.text + text, marks } : { type: 'text', text: prev.text + text }
      else out.push(marks?.length ? { type: 'text', text, marks } : { type: 'text', text })
    }
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]
      if (!hasMarkType(a, type) || !isSolid(a.text)) {
        if (a.text != null) pushText(a.text, stripMark(a.marks, type))
        else out.push(a)
        continue
      }
      let last = i
      for (let j = i; j < nodes.length && hasMarkType(nodes[j], type); j++)
        if (isSolid(nodes[j].text)) last = j
      const b = nodes[last], aMarks = stripMark(a.marks, type)
      let shared: Node['marks']
      if (i === last || !aMarks?.length) shared = aMarks
      else {
        const common: NonNullable<Node['marks']> = []
        for (let m = 0; m < aMarks.length; m++) {
          const mk = aMarks[m]; let allHave = true
          for (let j = i + 1; j <= last; j++) {
            const jm = nodes[j].marks; let found = false
            if (jm) for (let k = 0; k < jm.length; k++) if (sameMark(mk, jm[k])) { found = true; break }
            if (!found) { allHave = false; break }
          }
          if (allHave) common.push(mk)
        }
        shared = common.length ? common : undefined
      }
      const aText = a.text!, bText = b.text!
      let lead = 0; while (lead < aText.length && aText.charCodeAt(lead) <= 32) lead++
      if (lead < aText.length && aText.charCodeAt(lead) >= 0x80 && /\s/.test(aText[lead])) lead = aText.search(/\S/)
      let tail = bText.length; while (tail > 0 && bText.charCodeAt(tail - 1) <= 32) tail--
      if (tail > 0 && bText.charCodeAt(tail - 1) >= 0x80 && /\s/.test(bText[tail - 1])) tail = bText.trimEnd().length
      if (lead > 0) pushText(aText.slice(0, lead), aMarks)
      pushText(open, shared)
      if (i === last) {
        if (tail > lead) pushText(aText.slice(lead, tail), aMarks)
      } else {
        if (lead < aText.length) pushText(aText.slice(lead), aMarks)
        for (let j = i + 1; j < last; j++) {
          const mid = nodes[j]
          if (mid.text != null) pushText(mid.text, stripMark(mid.marks, type))
          else out.push(mid)
        }
        if (tail > 0) pushText(bText.slice(0, tail), stripMark(b.marks, type))
      }
      pushText(close, shared)
      const bMarks = i === last ? aMarks : stripMark(b.marks, type)
      if (tail < bText.length) pushText(bText.slice(tail), bMarks)
      i = last
    }
    nodes = out
  }
  return nodes
}; function walk(nodes: Node[], visit: (n: Node) => void) { for (const n of nodes) {
    visit(n); if (n.content) walk(n.content, visit) } }
// A pair of HTML tags the shield set aside in one line becomes a style on what stands between them, which keeps
// the two tags as written. A tag with no partner, one that holds nothing, and one that stands alone by its nature
// (`<br>`, `<img>`) stay the text they are. Whether any pair was found is returned.
const tagName = /^<(\/?)([a-z][\w-]*)(?:\s[^<>]*)?>$/i, lone = /^(?:br|hr|img|input|wbr|col|area|source|embed)$/i
function spans(nodes: Node[], saved: string[]) { let found = false
  walk(nodes, n => { if (n.type === 'codeBlock' || !n.content?.some(c => c.text?.includes('\ue000'))) return
    const out: Node[] = [], open: { name: string; raw: string; hold: Node }[] = []; let paired = false
    for (const c of n.content) {
      if (c.text == null || isCode(c) || !c.text.includes('\ue000')) { out.push(c); continue }
      let last = 0; const put = (text: string) => { if (text) out.push({ ...c, text }) }
      for (const m of c.text.matchAll(/\ue000(\d+)\ue001/g)) { const tag = tagName.exec(saved[+m[1]] ?? '')
        if (!tag || lone.test(tag[2]) || tag[0].endsWith('/>')) continue
        put(c.text.slice(last, m.index)); last = m.index + m[0].length
        const name = tag[2].toLowerCase(), hold: Node = { ...c, text: m[0] }
        if (!tag[1]) { open.push({ name, raw: tag[0], hold }); out.push(hold); continue }
        const at = open.findLastIndex(o => o.name === name), from = at < 0 ? -1 : out.indexOf(open[at].hold)
        if (from < 0 || from === out.length - 1) { out.push(hold); continue }
        const mark = { type: HTML, attrs: { open: open[at].raw, close: tag[0], tag: name } }
        for (let i = from + 1; i < out.length; i++) out[i] = { ...out[i], marks: [...out[i].marks ?? [], mark] }
        out.splice(from, 1); open.length = at; paired = true
      } put(c.text.slice(last)) }
    if (paired) { n.content = out; found = true } }); return found
} // Written again, the tags stand around their text as they were, set aside so nothing in them is escaped.
// Inline code turns a leading/trailing line break inside backticks into a space on re-read, so move edge breaks
// outside marks (NSH 0.12.0 #8285/#8953 handles emphasis breaks and internal blank lines natively).
const bare = (n: Node): Node[] => !n.marks?.length || !/^\s*\n|\n\s*$/.test(n.text ?? '') ? [n] :
  n.text!.split(/(^\s*\n\s*|\s*\n\s*$)/).filter(Boolean).map(text => text.trim() ?
    { ...n, text } : { type: 'text', text })
const noteParagraphs = (n: Node, mask: (s: string) => string): Node[] =>
  noteSource(n).split('\n\n').map(part => {
    const content = part.split('\n').map((line, i) => ({ type: 'text', text: (i ? '\n' : '') + (line && mask(line)) }))
      .filter(c => c.text)
    return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }
  })
function tags(content: Node[], mask: (s: string) => string): Node[] {
  let hasHtml = false
  for (let i = 0; i < content.length; i++) if (hasMarkType(content[i], HTML)) { hasHtml = true; break }
  if (!hasHtml) return content
  const out: Node[] = []
  const own = (n?: Node) => n?.marks?.find(m => m.type === HTML)
  for (let i = 0; i < content.length; i++) { const mark = own(content[i]); if (!mark) { out.push(content[i]); continue }
    let j = i; while (content[j + 1]?.marks?.some(m => sameTree(m, mark))) j++
    const run = content.slice(i, j + 1), rest = (n: Node) => (n.marks ?? []).filter(m => !sameTree(m, mark))
    const shared = rest(run[0]).filter(m => m.type !== HTML && m.type !== 'code' &&
      run.every(n => n.marks?.some(o => sameTree(m, o))))
    const tag = (raw: unknown): Node => ({ type: 'text', text: mask(String(raw ?? '')),
      ...(shared.length ? { marks: shared } : {}) })
    out.push(tag(mark.attrs?.open), ...tags(run.map(n => { const marks = rest(n)
      return { ...n, marks: marks.length ? marks : undefined } }), mask), tag(mark.attrs?.close)); i = j
  } return out
} // The `$...$` spans the shield set aside become formula atoms, and the `[^label]` spans references to notes. A
// dollar the shield let through (an escape, a price, code) stays text.
const reference = /^\[\^([^\[\]\s]+)\]$/
function formulas(nodes: Node[], saved: string[]) { walk(nodes, n => {
  if (n.type === 'codeBlock' || !n.content?.some(c => c.text?.includes('\ue000'))) return
  n.content = n.content.flatMap(c => { if (c.text == null || isCode(c) || !c.text.includes('\ue000')) return [c]
    const out: Node[] = [], text = c.text; let last = 0
    for (const m of text.matchAll(/\ue000(\d+)\ue001/g)) { const span = saved[+m[1]] ?? ''
      const note = reference.exec(span)?.[1], marks = c.marks ? { marks: c.marks } : {}
      if (!note && (span[0] !== '$' || span.startsWith('$$') || span.length < 3)) continue
      if (m.index > last) out.push({ ...c, text: text.slice(last, m.index) })
      out.push(note ? { type: 'footnoteRef', attrs: { label: note }, ...marks } :
        { type: 'mathInline', attrs: { tex: span.slice(1, -1) }, ...marks })
      last = m.index + m[0].length
    }; if (last && last < text.length) out.push({ ...c, text: text.slice(last) }); return last ? out : [c] })
}) }
const lines = (n: Node): Node[][] => n.content?.some(c => c.content) ? n.content.flatMap(lines) : [n.content ?? []]
// The texts of a block that its source holds as they are. A note of several lines has the marks of its quote or its
// list between them and is not one.
function collectTexts(nodes: Node[], out: string[]) {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    if (n.text != null) out.push(n.text)
    else if (n.type !== 'footnoteDef') { if (n.content) collectTexts(n.content, out) }
    else { const t = String(n.attrs?.text ?? ''); if (!t.includes('\n')) out.push(t) }
  }
  return out
}
const texts = (nodes: Node[]): string[] => collectTexts(nodes, [])
// The notes inside a list or a quote. The codec reads each as a paragraph that starts with its reference, and what
// is indented under it as code, so its Markdown is taken from the rows of the source, freed of the quote's marks and
// the item's indent. Only rows that read as the very paragraph make a note: anything else stays the text it is, and
// so does the first paragraph of an item, which is the item's own.
const noteRow = /^((?:[ \t]|>)*)\[\^[^\]\r\n]+\]:/, rowMarks = /^[ \t]*(?:>[ \t]*)*/
const breaks = (n: Node): number => n.type === 'hardBreak' ? 1 : n.text != null ? n.text.split('\n').length - 1 :
  (n.content ?? []).reduce((sum, c) => sum + breaks(c), 0)
function nestedNotes(nodes: Node[], raw: string, parse: (raw: string) => Node[]) {
  const rows = raw.split('\n'), bare = rows.map(row => row.replace(rowMarks, ''))
  const starts = rows.flatMap((row, i) => { const m = noteRow.exec(row)
    return m ? [{ i, room: m[1].length + 4 }] : [] })
  if (starts.length) walk(nodes, n => { if (!/^(?:blockquote|listItem|taskItem)$/.test(n.type)) return
    const content = n.content ?? [], out: Node[] = []; for (let i = 0; i < content.length; i++) {
      const c = content[i], [ref, rest] = c.content ?? [], size = breaks(c) + 1; out.push(c)
      if (c.type !== 'paragraph' || ref?.type !== 'footnoteRef' || ref.marks || !rest?.text?.startsWith(':') ||
          !i && n.type !== 'blockquote') continue
      const at = starts.find(at => { if (!bare[at.i].startsWith(`[^${ref.attrs?.label}]:`)) return false
        const read = parse(bare.slice(at.i, at.i + size).join('\n'))
        return read.length === 1 && sameTree(read[0].content, c.content) }); if (!at) continue
      const notes: Node[] = bare.slice(at.i, at.i + size).join('\n').split(/\n(?=\[\^[^\]\n]+\]:)/).map(text => {
        const [head, label] = noteStart.exec(text)!
        return { type: 'footnoteDef', attrs: { label, text: text.slice(head.length), sourceIndex: null } } })
      const code = content[i + 1]?.type === 'codeBlock' && content[i + 1].content?.[0]?.text?.split('\n')
      let row = at.i + size; while (code && row < rows.length && !bare[row]) row++
      if (code && code.every((line, k) => bare[row + k] === line.trimStart() &&
          (!line || rows[row + k].length - bare[row + k].length >= at.room))) { i++
        notes.at(-1)!.attrs!.text += '\n\n' + code.map(line => line && '    ' + line).join('\n') }
      out.splice(-1, 1, ...notes) } n.content = out })
}
const alertHeader = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+([^\r\n]+?))?[ \t]*$/i
const alignAttrLine = /^[ \t]*\{\.align-(left|center|right|justify)\}[ \t]*$/
function parseAlerts(nodes: Node[]) {
  walk(nodes, n => {
    if (n.type !== 'blockquote' || !n.content?.length) return
    const content = n.content, first = content[0]
    if (first.type !== 'paragraph' || !first.content?.length) return
    const head = first.content[0]
    if (head.text == null || head.marks?.length) return
    const nl = head.text.indexOf('\n')
    if (nl >= 0) {
      const m = alertHeader.exec(head.text.slice(0, nl)); if (!m) return
      const rest = head.text.slice(nl + 1)
      n.attrs = { ...n.attrs, alert: m[1].toLowerCase() as AlertKind, alertTitle: m[2]?.trim() || null, alertBlank: false }
      const nextContent = rest ? [{ ...head, text: rest }, ...first.content.slice(1)] : first.content.slice(1)
      if (nextContent.length) content[0] = { ...first, content: nextContent }
      else if (content.length > 1) content.shift()
      else content[0] = { type: 'paragraph' }
      return
    }
    if (first.content.length !== 1 && first.content[1].type !== 'hardBreak') return
    const m = alertHeader.exec(head.text); if (!m) return
    const kind = m[1].toLowerCase() as AlertKind, title = m[2]?.trim() || null
    if (first.content.length === 1) {
      const hasMore = content.length > 1
      n.attrs = { ...n.attrs, alert: kind, alertTitle: title, alertBlank: hasMore && content[1].type === 'paragraph' }
      if (hasMore) content.shift()
      else content[0] = { type: 'paragraph' }
    } else {
      n.attrs = { ...n.attrs, alert: kind, alertTitle: title, alertBlank: false }
      const nextContent = first.content.slice(2)
      if (nextContent.length) content[0] = { ...first, content: nextContent }
      else if (content.length > 1) content.shift()
      else content[0] = { type: 'paragraph' }
    }
  })
}
function parseAligns(nodes: Node[], inTable = false) {
  for (const n of nodes) {
    if (n.type === 'table') { parseAligns(n.content ?? [], true); continue }
    if (!inTable && n.type === 'paragraph' && n.content?.length) {
      const content = n.content, last = content[content.length - 1]
      if (last.text != null && !last.marks?.length) {
        const nl = last.text.lastIndexOf('\n')
        if (nl >= 0) {
          const before = last.text.slice(0, nl), m = alignAttrLine.exec(last.text.slice(nl + 1))
          if (m && (before || content.length > 1)) {
            n.attrs = { ...n.attrs, textAlign: m[1] as BlockAlign }
            if (before) content[content.length - 1] = { ...last, text: before }
            else content.pop()
          }
        } else if (content.length > 2 && content[content.length - 2].type === 'hardBreak') {
          const m = alignAttrLine.exec(last.text)
          if (m) {
            n.attrs = { ...n.attrs, textAlign: m[1] as BlockAlign }
            content.splice(content.length - 2, 2)
          }
        }
      }
    }
    if (n.content) parseAligns(n.content, inTable)
  }
}
function patchText(block: Block, nodes: Node[], parse: (raw: string) => Node[]) {
  const before = block.original ? texts(block.original) : [block.plainText!], after = texts(nodes)
  if (before.length !== after.length) return
  let diff = false
  for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) { diff = true; break }
  if (!diff) return
  const source = lf(block.raw)
  const skipFirst = fence.test(source) || !!(block.original?.[0]?.type === 'blockquote' && block.original[0].attrs?.alert)
  let pos = skipFirst && source.includes('\n') ? source.indexOf('\n') + 1 : 0, result = source.slice(0, pos)
  for (let i = 0; i < before.length; i++) {
    const old = before[i], at = source.indexOf(old, pos); if (at < 0) return
    result += source.slice(pos, at) + after[i]
    pos = at + old.length
  }; result += source.slice(pos)
  if (result === source) return
  if (nodes.length === 1 && !puaAny.test(result)) {
    const plain = plainLine(result, 0)
    if (plain && sameTree(plain, nodes[0])) return result
  }
  if (sameTree(parse(result), nodes)) return result
}; // A picture is a part of its line of text, as Markdown has it. NSH 0.12 makes a picture a block of its own unless
// it is told, and `Text ![](a.png) more` would lose its picture.
const settings = { image: { inline: true }, typography: false, trailingNode: false, codeBlockHighlight: false,
  subscript: false, superscript: false, textStyle: false, codeBlock: { enableTabIndentation: true } }
// A table spans the text's width, its columns sharing the room. Markdown keeps no column widths, so none are dragged.
const tables = TableKit.configure({ table: { fullWidth: true, resizable: false } })
// One editor without a view reads and writes Markdown for every document. Left idle for ten seconds, it is let
// go, and made again when next needed.
let shared: Editor | undefined, idle: ReturnType<typeof setTimeout> | undefined
export const CODEC_IDLE = 10_000
export function codec() { clearTimeout(idle); idle = setTimeout(releaseCodec, CODEC_IDLE)
  return shared ??= createRichEditor({
    extensions: [StarterKit.configure({ ...settings, history: false }), tables, origin, htmlMarks], plugins: [] }) }
export function releaseCodec() { clearTimeout(idle); idle = undefined; shared?.dispose(); shared = undefined }
// Puts Markdown or nodes into the codec, and returns the nodes it then holds.
function load(content: string | Node[]): Node[] {
  codec().setContent(content, typeof content === 'string' ? 'markdown' : undefined)
  return codec().doc.content! }
// Every call into the codec costs more than the few lines it reads, so blocks are read together, with a line of
// their own between two of them that no document holds. A block that would reach over that line (code or HTML left
// open) takes it along, and then each of them is read alone. The time to read grows faster than the text, so what is
// read together is limited by its length too.
const SEAM = '\ue005', BATCH = 32, BATCH_TEXT = 4 << 10
const SEAM_NODE: Node = { type: 'paragraph', content: [{ type: 'text', text: SEAM }] }
const ENCODE_BATCH = 128, ENCODE_TEXT = 16 << 10
function readTogether(texts: string[]): Node[][] {
  // The parser still gives up on a few malformed texts (such as a block left open in a quote inside a list). Such a
  // block is kept as its source, and what it leaves behind is not read with again.
  const read = (text: string) => { try { return load(text) } catch { releaseCodec(); return [] } }
  if (texts.length < 2) return texts.map(read); const out: Node[][] = [[]]
  for (const n of read(texts.join(`\n\n${SEAM}\n\n`)))
    if (n.type === 'paragraph' && n.content?.length === 1 && n.content[0].text === SEAM) out.push([])
    else out[out.length - 1].push(n)
  return out.length === texts.length ? out : texts.map(read)
} // A block is read alone when it names a link, which would give the name to all that is read with it, or when it holds
// HTML that a blank line does not end, which inside a list or a quote would take in the line break after it.
const alone = (raw: string) => /\]:|\ue005|<(?:[!?]|pre|script|style|textarea)/i.test(raw)
function encodeMarkdown(nodes: Node[]) { load(nodes)
  return spaces(codec().getMarkdown().replace(/\n$/, '').replace(/(?<!\\)\]\(<>\)/g, ']()'))
}
function encodeTogether(items: { encoded: Node[]; restore: (s: string) => string }[]): string[] {
  const single = (item: { encoded: Node[]; restore: (s: string) => string }) =>
    item.restore(encodeMarkdown(item.encoded))
  if (items.length < 2) return items.map(single)
  const out = new Array<string>(items.length)
  for (let i = 0; i < items.length;) {
    let end = i, size = 0, allLiteral = true
    const combined: Node[] = []
    while (end < items.length && end - i < ENCODE_BATCH && (end === i || size < ENCODE_TEXT)) {
      const item = items[end], enc = item.encoded
      if (item.restore !== restoreLiteral) allLiteral = false
      if (end > i) combined.push(SEAM_NODE)
      for (let k = 0; k < enc.length; k++) {
        const n = enc[k]
        combined.push(n); size += sizeOf(n)
      }
      end++
    }
    if (end - i < 2) { out[i] = single(items[i]); i = end; continue }
    const c = codec()
    c.setContent(combined)
    let md = spaces(c.getMarkdown().replace(/\n$/, '').replace(/(?<!\\)\]\(<>\)/g, ']()'))
    if (allLiteral) md = restoreLiteral(md)
    const parts = md.split(`\n\n${SEAM}\n\n`)
    if (parts.length === end - i && parts.every(p => !p.includes(SEAM))) {
      if (allLiteral) for (let j = i; j < end; j++) out[j] = parts[j - i]
      else for (let j = i; j < end; j++) out[j] = items[j].restore(parts[j - i])
    } else {
      for (let j = i; j < end; j++) out[j] = single(items[j])
    }
    i = end
  }
  return out
} // NSH writes the space at the edge of a line as an entity, so that reading keeps it. A file is not to say `word&#32;`
// because it was saved between two words: what ends a line is written as it is, and so are up to three spaces that
// start one. A tab or more spaces would open code there, a mark after the space a list or a heading, and a space
// after a list's bullet moves what belongs under it: those stay entities. The writer escapes one that is typed as
// text, and `write` sets the ones in code aside.
const edge = /&#(?:32|9);/g
function spaces(text: string) { if (!text.includes('&#')) return text
  const raw = (_: string, before: string, code: string) => before + (code === '9' ? '\t' : ' ')
  return text.replace(/(?<!\\)((?:\\\\)*)&#(32|9);(?=$| \|)/gm, raw).replace(/(^(?:> )*#{1,6} |\| )&#(32|9);/gm, raw)
    .replace(/^((?:> )*)&#32;( {0,2})(?=[^\0-/:-@[-\x60{-\x7f\ue000-\ue004]|\*\*?[^\s*])(?!\d{1,9}[.)])/gm, '$1 $2')
} function sameTree(a: any, b: any): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameTree(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  let na = 0, nb = 0
  for (const key in a) { na++; if (key !== 'sourceIndex' && !sameTree(a[key], b[key])) return false }
  for (const _ in b) nb++
  return na === nb
}; const inlineSyntax = /[*_~^\x60[\]!<$\\=&\n\r@]|:\/\/|www\.|  $/i
const blockSyntax = /^(?:[\s>]|[+_-](?:\s|$)|-{3,}$|\d{1,9}[.)](?:\s|$))/
function plainLine(raw: string, sourceIndex: number): Node | undefined {
  if (!raw || inlineSyntax.test(raw) || blockSyntax.test(raw)) return
  const h = raw[0] === '#' && /^(#{1,6})(?=[ \t]|$)(.*)$/.exec(raw)
  const text = h ? h[2].trimEnd().replace(/[ \t]#+$/, '').trim() : raw.trimEnd()
  const attrs = h ? { sourceIndex, level: h[1].length, textAlign: null } : { sourceIndex, textAlign: null }
  if (text) return { type: h ? 'heading' : 'paragraph', attrs, content: [{ type: 'text', text }] }
}; const decode = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
const cells = (line: string) => line.trim().replace(/\\./g, '.').replace(/^\||\|$/g, '').split('|').length
// A diagram's fence outlasts every run of its characters that opens a line of the source.
function fenced(source: string, mark = '```', language = 'mermaid') { const char = mark[0] === '~' ? '~' : '`'
  const runs = source.match(char === '~' ? /^ {0,3}~{3,}/gm : /^ {0,3}`{3,}/gm) ?? []
  const fence = char.repeat(Math.max(3, mark.length, ...runs.map(run => run.trim().length + 1)))
  return `${fence}${diagramFence.test(language) ? language : 'mermaid'}\n${source}\n${fence}` }
// Where the first line one can write on starts, if there is one.
function firstLine(nodes: Node[], pos = 0): number | undefined {
  for (const n of nodes) { if (/^(?:paragraph|heading|codeBlock)$/.test(n.type)) return pos + 1
    const at = n.content && firstLine(n.content, pos + 1); if (at != null) return at; pos += sizeOf(n) }
}
// `locked` tells whether the document is only read just now. Nothing changes it then, whatever asks: a key, a command, a
// card, a drop. Only what another program wrote into its file still comes in, and marks shown at the caret go.
export function createDocument(source: string, path = '', readOnly = false, locked = () => false) {
  const bom = source.startsWith('\ufeff') ? '\ufeff' : '', eol = /\r\n?|\n/.exec(source)?.[0] ?? '\n'
  const initial = splitSource(source.slice(bom.length))
  const blocks = new Map<number, Block>(); let nextId = 0
  for (const b of initial.blocks) blocks.set(nextId++, b)
  let tail = initial.tail, lead = initial.blocks[0].gap, figures = 0
  const location = signal(path)
  // Where a picture is: a local path beside the document, a data URL, or a web address the page may load.
  // Shared drives, other schemes and protocol-relative addresses are none.
  function imageAttrs(src: string) { const url = src.trim(), base = location().replace(/\\/g, '/')
    if (/^https?:\/\/[^/\\\s]/i.test(url)) return { src: url, markdownSrc: src }
    if (/^(?:[\\/]{2}|file:\/\/[^/])/i.test(url) || /^[a-z][\w+.-]*:/i.test(url) &&
        !/^(?:file:|data:image\/|[a-z]:[\\/])/i.test(url)) return { src: '', markdownSrc: src }
    // A path from the root of a drive or a disk, as a screenshot kept outside the folders is linked: spaces and the
    // characters that end a link are percent-encoded in the file, and are the path again here.
    if (/^(?:[a-z]:[\\/]|\/(?![\\/]))/i.test(url)) { const path = decode(url)
      return { src: /^[a-z]:/i.test(path) ? path.replace(/\//g, '\\') : path, markdownSrc: src } }
    if (!base || !src || /^(?:[a-z][\w+.-]*:|[\\/#?])/i.test(src)) return { src }
    const local = join(dirname(base), decode(src).replace(/\\/g, '/')).replace(/\\/g, '/')
    return { src: /^[a-z]:\//i.test(base) ? local.replace(/\//g, '\\') : local, markdownSrc: src }
  }
  const key = documentKey()
  const localImage = RichImage.configure({ inline: true })
    .extend({ addNodeView: () => props => PictureView(props, raw => imageAttrs(raw).src, key) })
  const parse = (raw: string) => parseAll([raw])[0]; function parseAll(raws: string[]): Node[][] {
    const out: Node[][] = []; for (let i = 0, end = 0; i < raws.length; i = end) { let size = raws[end++].length
      if (!alone(raws[i])) while (end < raws.length && end - i < BATCH && !alone(raws[end]) &&
        (size += raws[end].length) < BATCH_TEXT) end++
      out.push(...parseBatch(raws.slice(i, end))) } return out
  } function parseBatch(raws: string[]): Node[][] {
    let anySaved = false
    const pieces = raws.map(raw => {
      const c0 = raw.charCodeAt(0)
      const code = (c0 === 96 || c0 === 126 || c0 === 32 || c0 === 9) && (fence.test(raw) || indented.test(raw))
      const tok = tokens()
      return { raw, code, ...tok }
    })
    const shielded = new Array<string>(pieces.length)
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i]
      shielded[i] = p.code ? p.raw : shield(p.raw, p.mask)
      if (p.saved.length) anySaved = true
    }
    const read = readTogether(shielded)
    // Style marks are normalized in place (schema mark order & merged text runs) to avoid a second codec round-trip.
    const leftover = new Uint8Array(pieces.length)
    for (let i = 0; i < pieces.length; i++) {
      const { raw, code } = pieces[i]
      if (!code && (raw.includes('==') || raw.includes('<u>'))) {
        const nodes = read[i]
        if (nodes.length === 1 && (nodes[0].type === 'paragraph' || nodes[0].type === 'heading') && nodes[0].content) {
          if (style(nodes[0].content) || hasPuaAttr(nodes[0])) leftover[i] = 1
        } else {
          let rem = false
          walk(nodes, n => {
            if (n.type === 'codeBlock') { rem = true; return }
            if (hasPuaAttr(n)) rem = true
            if (n.content && style(n.content)) rem = true
          })
          if (rem) leftover[i] = 1
        }
      } else if (!code && (raw.includes('</u>') || raw.includes('<U>') || raw.includes('</U>'))) leftover[i] = 1
    }
    if (anySaved) {
      const which: number[] = []
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i]
        if (!p.code && p.saved.some(s => s[0] === '<') && spans(read[i], p.saved)) which.push(i)
      }
      if (which.length) {
        let at = 0
        const nodes = load(which.flatMap(i => read[i]))
        for (const i of which) read[i] = nodes.slice(at, at += read[i].length)
      }
    }
    for (let i = 0; i < pieces.length; i++) {
      const { raw, code, saved, restore } = pieces[i], nodes = read[i]
      if (!code && saved.length) formulas(nodes, saved)
      // Only a block something was set aside in has it to put back, and few hold a picture.
      if (saved.length || leftover[i]) {
        const restoreNode = (n: Node) => {
          if (n.text && puaToken.test(n.text)) n.text = restore(n.text)
          if (n.attrs) for (const k in n.attrs) { const v = n.attrs[k]; if (typeof v === 'string' && puaToken.test(v)) n.attrs[k] = restore(v) }
          if (n.marks) for (let j = 0; j < n.marks.length; j++) {
            const attrs = n.marks[j].attrs
            if (attrs) for (const k in attrs) { const v = attrs[k]; if (typeof v === 'string' && puaToken.test(v)) attrs[k] = restore(v) }
          }
          if (n.content) for (let j = 0; j < n.content.length; j++) restoreNode(n.content[j])
        }
        for (let j = 0; j < nodes.length; j++) restoreNode(nodes[j])
      }
      if (raw.includes('![') || raw.includes('<') && /<img/i.test(raw)) walk(nodes, n => {
        if (n.type === 'image') Object.assign(n.attrs!, imageAttrs(String(n.attrs!.src ?? ''))) })
      if (!code && raw.includes(']:')) nestedNotes(nodes, raw, parse)
      if (!code && raw.includes('[!')) parseAlerts(nodes)
      if (!code && raw.includes('{.align-')) parseAligns(nodes)
      if (code && fence.test(raw)) for (const n of nodes) if (n.type === 'codeBlock') n.attrs!.fenced = true
    } return read
  } // The nodes of a run of blocks. A line without any marks is told apart here, and the codec reads the rest.
  function readAll(list: Block[], from = 0): Node[] { const waiting: number[] = [], raws: string[] = []
    const ready: (Node[] | undefined)[] = new Array(list.length)
    for (let i = 0; i < list.length; i++) {
      const block = list[i], raw = lf(block.raw), nodes = readLine(block, raw, from + i)
      ready[i] = nodes
      if (!nodes && !block.literal && !puaToken.test(raw)) { waiting.push(i); raws.push(raw) }
    }
    const parsed = new Map(parseAll(raws).map((nodes, i) => [waiting[i], nodes]))
    const out: Node[] = []
    for (let i = 0; i < list.length; i++) {
      const nodes = ready[i] ?? readBlock(list[i], from + i, parsed.get(i) ?? [])
      for (let j = 0; j < nodes.length; j++) out.push(nodes[j])
    }
    return out
  } function readLine(block: Block, raw: string, index: number): Node[] | undefined {
    if (block.blank) return block.original = [{ type: 'paragraph', attrs: { sourceIndex: index } }]
    const c0 = raw.charCodeAt(0)
    if ((c0 === 91 || c0 === 32) && toc.test(raw))
      return block.original = [{ type: 'toc', attrs: { source: raw, sourceIndex: index } }]
    const plain = !block.literal && plainLine(raw, index); if (plain) {
      block.plainText = plain.content![0].text
      block.level = plain.attrs!.level as number | undefined; return [plain] }
  } function readBlock(block: Block, index: number, nodes: Node[]) { const raw = lf(block.raw)
    const wide = (n: Node) => n.type === 'table' &&
      raw.split('\n').some(s => cells(s) > n.content![0].content!.length)
    const one = nodes.length === 1 ? nodes[0] : undefined, mark = fence.exec(raw)?.[1]
    const info = mark ? raw.split('\n', 1)[0].trim().slice(mark.length).trim() : ''
    // A `$$` block is a formula, and a block fenced as `mermaid` or `pele` and nothing more a diagram, up to the
    // diagrams a document may draw.
    const note = block.literal === 'markdown' && noteStart.exec(raw)
    if (block.literal === 'latex') {
      const tex = raw.includes('\n') ? raw.split('\n').slice(1, -1).join('\n') : raw.trim().slice(2, -2).trim()
      nodes = [{ type: 'mathBlock', attrs: { tex } }]
    } else if (block.literal === 'yaml' || block.literal === 'toml')
      nodes = [{ type: 'frontmatter', attrs: { source: raw, format: block.literal } }]
    else if (note) nodes = [{ type: 'footnoteDef', attrs: { label: note[1], text: raw.slice(note[0].length) } }]
    else if (block.literal === 'html') nodes = [{ type: 'htmlBlock', attrs: { source: raw } }]
    else if (one?.type === 'codeBlock' && mark && diagramFence.test(info) &&
        diagramFence.test(String(one.attrs?.language)) && figures < DIAGRAMS_PER_DOCUMENT) { figures++
      nodes = [{ type: 'diagram', attrs: { source: one.content?.[0]?.text ?? '', fence: mark,
        language: String(one.attrs?.language) } }] }
    if (!nodes.length || raw && nodes.length === 1 && nodes[0].type === 'paragraph' && !nodes[0].content ||
        raw.includes('|') && nodes.some(wide)) {
      block.literal ||= 'markdown'; const text = [{ type: 'text', text: raw }]
      nodes = [{ type: 'codeBlock', attrs: { language: block.literal, fenced: null }, content: text }]
    }; for (const n of nodes) n.attrs!.sourceIndex = index; return block.original = nodes
  }; function encodeNode(n: Node, mask: (s: string) => string, table = false): Node {
    const text = table ? n.text?.replace(/\n/g, ' ') : n.text
    if (text != null) {
      const next = isCode(n) ? (n.text!.includes('&#') || n.text!.includes('](<>)') ?
        n.text!.replace(/&#(?:32|9);|\]\(<>\)/g, mask) : n.text!) : shield(text, mask, true)
      return next === n.text ? n : { ...n, text: next }
    }
    const t = n.type
    if (t === 'paragraph' || t === 'heading') {
      const src = n.content
      const aligned = t === 'paragraph' && !table && isBlockAlign(n.attrs?.textAlign) ? n.attrs!.textAlign as BlockAlign : null
      if (!src) return n
      const encoded: Node[] = []
      for (let i = 0; i < src.length; i++) {
        const c = src[i]
        if (c.type === 'mathInline' && !String(c.attrs?.tex ?? '').trim()) continue
        if (c.marks?.length && c.text != null && c.text.includes('\n')) {
          const split = bare(c)
          for (let j = 0; j < split.length; j++) encoded.push(encodeNode(split[j], mask, table))
        } else encoded.push(encodeNode(c, mask, table))
      }
      const out = spell(tags(encoded, mask))
      if (aligned && out.length) out.push({ type: 'text', text: '\n' + mask(`{.align-${aligned}}`) })
      return { ...n, content: out }
    }
    if (t === 'blockquote' && isAlertKind(n.attrs?.alert)) {
      const kind = n.attrs!.alert as AlertKind
      const title = typeof n.attrs?.alertTitle === 'string' && n.attrs.alertTitle.trim() ? n.attrs.alertTitle.trim() : ''
      const header = `[!${kind.toUpperCase()}]${title ? ' ' + title : ''}`
      const children = (n.content ?? []).flatMap(c => c.type === 'footnoteDef' ? noteParagraphs(c, mask) : [encodeNode(c, mask, table)])
      const first = children[0]
      const emptyOnly = children.length === 1 && first?.type === 'paragraph' && !first.content?.length
      if (!children.length || emptyOnly)
        return { ...n, content: [{ type: 'paragraph', content: [{ type: 'text', text: mask(header) }] }] }
      if (!n.attrs?.alertBlank && first?.type === 'paragraph' && first.content?.length)
        return { ...n, content: [{ ...first, content: [{ type: 'text', text: mask(header) + '\n' }, ...first.content] },
          ...children.slice(1)] }
      return { ...n, content: [{ type: 'paragraph', content: [{ type: 'text', text: mask(header) }] }, ...children] }
    }
    // A formula is set aside whole, so nothing in its TeX is escaped as Markdown.
    if (t === 'mathInline') return { type: 'text', text: mask(`$${String(n.attrs?.tex ?? '')
      .replace(/\s*\n\s*/g, ' ')}$`), ...(n.marks?.length ? { marks: n.marks } : {}) }
    if (t === 'footnoteRef') return { type: 'text', text: mask(`[^${String(n.attrs?.label ?? '')}]`),
      ...(n.marks?.length ? { marks: n.marks } : {}) }
    // A note in a list or a quote is written line by line, each behind the marks of what it is in. Front matter
    // moved into one is written as the text it is made of.
    if (t === 'footnoteDef') return noteParagraphs(n, mask)[0]
    if (t === 'frontmatter' || t === 'htmlBlock' || t === 'toc') return { type: 'paragraph',
      content: [{ type: 'text', text: mask(String(n.attrs?.source)) }] }
    // Inside a list or a quote a diagram or a formula is written as the code it is made of.
    if (t === 'diagram' || t === 'mathBlock') { const value = String(n.attrs?.source ?? n.attrs?.tex ?? '')
      const ownLang = String(n.attrs?.language ?? ''), language = t === 'mathBlock' ? 'latex' :
        diagramFence.test(ownLang) ? ownLang : 'mermaid'
      return { type: 'codeBlock', attrs: { language },
        ...(value ? { content: [{ type: 'text', text: value.replace(edge, mask) }] } : {}) } }
    if (t === 'hardBreak' && table) return { type: 'text', text: mask('<br>') }
    if ((t === 'tableCell' || t === 'tableHeader') && (n.content!.length > 1 || n.content![0].type !== 'paragraph')) {
      const content = lines(n).flatMap((line, i) => i ? [{ type: 'hardBreak' }, ...line] : line)
      return encodeNode({ ...n, content: [{ type: 'paragraph', content }] }, mask, true)
    }; if (t === 'codeBlock') return !n.content ? n : { ...n, content: n.content.map(c => ({ ...c,
      text: c.text?.replace(/&#(?:32|9);|\]\(<>\)/g, mask) })) }
    if (!n.content && t !== 'image') return n
    if (t === 'table') n = { ...n, content: n.content!.map((row, i) => ({ ...row,
      content: row.content!.map(cell => ({ ...cell, type: i ? 'tableCell' : 'tableHeader' })) })) }
    // A formula with no TeX yet is still being written, and is nothing to write.
    if (t !== 'image') {
      const src = n.content!, inTable = table || t === 'table', encoded: Node[] = []
      for (let i = 0; i < src.length; i++) {
        const c = src[i]
        if (c.type === 'mathInline' && !String(c.attrs?.tex ?? '').trim()) continue
        if (c.type === 'footnoteDef') {
          for (const p of noteParagraphs(c, mask)) encoded.push(p)
          continue
        }
        if (c.marks?.length && c.text != null && c.text.includes('\n')) {
          const split = bare(c)
          for (let j = 0; j < split.length; j++) encoded.push(encodeNode(split[j], mask, inTable))
        } else encoded.push(encodeNode(c, mask, inTable))
      }
      return { ...n, content: spell(tags(encoded, mask)) }
    }
    const image = { ...n, attrs: { ...n.attrs, src: n.attrs?.markdownSrc ?? n.attrs?.src } }
    return !table ? image : { type: 'text',
      text: mask(encodeMarkdown([{ type: 'paragraph', content: [image] }]).replace(/(?<!\\)\|/g, '\\|')) }
  }
  function prepareWrite(nodes: Node[]) {
    let saved: string[] | undefined
    const mask = (s: string) => `\ue000${(saved ??= []).push(s) - 1}\ue001`
    const encoded = new Array<Node>(nodes.length)
    for (let i = 0; i < nodes.length; i++) encoded[i] = encodeNode(nodes[i], mask)
    const restore = saved ? (s: string) => puaToken.test(s) ?
      s.replace(restoreRe, (all, i) => saved![i] ?? literal[all] ?? all) : s : restoreLiteral
    return { encoded, restore }
  }
  function write(nodes: Node[], block?: Block): string {
    if (nodes.length === 1 && nodes[0].type === 'paragraph' && !nodes[0].content?.length) return ''
    if (nodes.some(n => literalCode(n, block)))
      return nodes.map(n => literalCode(n, block) ? n.content?.[0]?.text ?? '' : write([n], block)).join('\n\n')
    if (nodes.some(n => own.test(n.type))) return nodes.map(n => n.type === 'diagram' ?
      fenced(String(n.attrs?.source ?? '').replace(/\s+$/, ''), String(n.attrs?.fence || '```'),
        String(n.attrs?.language || 'mermaid')) :
      n.type === 'mathBlock' ? `$$\n${String(n.attrs?.tex ?? '').replace(/\s+$/, '')}\n$$` :
      n.type === 'footnoteDef' ? noteSource(n) :
      /^(?:frontmatter|htmlBlock|toc)$/.test(n.type) ? String(n.attrs?.source ?? '') : write([n], block))
      .join('\n\n')
    const { encoded, restore } = prepareWrite(nodes)
    return restore(encodeMarkdown(encoded))
  }
  function compact() {
    const nodes = richTree(editor).content
    if (!nodes || blocks.size <= nodes.length * 2 + 64) return
    const active = new Set<number>()
    for (let i = 0; i < nodes.length; i++) {
      const id = nodes[i].attrs?.sourceIndex
      if (typeof id === 'number') active.add(id)
    }
    if (blocks.size <= active.size * 2 + 64) return
    for (const id of blocks.keys()) if (!active.has(id)) blocks.delete(id)
  }
  const paste = new RichEditorPlugin('markdown-paste').handlePaste((_slice, { text, html }) => {
    if (!text || editor.isActive('codeBlock')) return false
    const { anchor, head } = editor.selection
    const from = anchor != null && head != null ? Math.min(anchor, head) : -1
    const to = anchor != null && head != null ? Math.max(anchor, head) : -1
    if (from >= 0 && isPlainPasteContext(editor, from, to)) {
      const plain = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
      const clean = editor.isActive('table') ? plain.replace(/\s*\n\s*/g, ' ') : plain.replace(/\n+/g, ' ')
      if (!clean) return false
      let marker = inlineMarkerAt(editor, from, to)
      if (!marker && to < resolve(editor, to).end) {
        const at = resolve(editor, from)
        if (/\]\([^)\n]*$/.test(editor.textBetween(at.start, from))) marker = inlineMarkerAt(editor, to, to + 1)
      }
      const marks = editor.isActive('code') ? [{ type: 'code' }] : marker ? [marker] : []
      return editor.run(insertContentAt({ from, to }, { type: 'text', text: clean, ...(marks.length ? { marks } : {}) }))
    }
    if (html || editor.isActive('table')) return false
    const parts = splitSource(text.replace(/^\ufeff?(?:[ \t]*(?:\r\n?|\n))*/, '')).blocks
    const base = nextId, nodes = readAll(parts, base)
    const inline = nodes.length === 1 && nodes[0].type === 'paragraph' && !toc.test(parts[0].raw) && !nodes[0].attrs?.textAlign
    if (!editor.insertContent(inline ? nodes[0].content ?? [] : nodes)) return false
    if (!inline) { for (const b of parts) blocks.set(nextId++, b); compact() }
    return true
  }); const content = readAll(initial.blocks), tree = { type: 'doc', content }
  // A note of nothing but cards, such as one with only its front matter yet, has a line after them to write on. It
  // is no part of the file until something is written there.
  if (!readOnly && firstLine(content) == null) {
    content.push({ type: 'paragraph', attrs: { sourceIndex: nextId } })
    blocks.set(nextId++, { gap: '', raw: '', spare: true }) }
  const kit = StarterKit.configure({ ...settings, image: false }), rules = { blockRules: true, inlineRules: true }
  const cards = [figure, displayMath, inlineMath, noteRef, noteDef, front, contents,
    htmlBlock(raw => imageAttrs(raw).src)].map(card => card.configure({ doc: key }))
  let breaks: ReturnType<typeof createBreaks> | undefined
  const editor: Editor = createRichEditor({ doc: tree, editable: !readOnly,
    extensions: [typing, slash, kit, localImage, tables, origin, syntaxMarks, htmlMarks, ...cards],
    plugins: [paste, markdown({ ...rules, paste: true, copyAsMarkdown: true }),
      new RichEditorPlugin('typedown-find').filterTransaction(tr => {
        if (tr.steps.length && tr.origin !== OUTSIDE && !tr.origin?.startsWith(QUIET) && locked()) return false
        if (tr.steps.length) breaks?.ours(tr.origin); return observe(editor, tr) }),
      new RichEditorPlugin('code-highlight'), new RichEditorPlugin('typedown-reveal')] })
  bindDocument(editor, key); cacheTree(editor, tree)
  // A note that begins with a card opens with its caret on the first line after it. The editor would select the card,
  // and what is typed first would take its place.
  const start = firstLine(content); if (start != null && editor.selection.type === 'node') editor.dispatch({ steps: [],
    selection: { type: 'text', anchor: start, head: start }, meta: { addToHistory: false } })
  // A run of styled text read from its Markdown, for the syntax shown at the caret: one paragraph of text, or none.
  const inlineOf = (text: string) => { try { const read = parse(text)
    return read.length === 1 && read[0].type === 'paragraph' ? read[0].content ?? [] : undefined
  } catch { return undefined } }
  const syntax = createSyntax(editor, inlineOf, pos => { try { let at = resolve(editor, pos)
      while (at.depth > 1) at = resolve(editor, at.start - 1)
      const id = editor.nodeAt(at.start - 1)?.attrs?.sourceIndex
      return typeof id === 'number' ? blocks.get(id)?.raw : undefined
    } catch { return undefined } })
  const shownTree = () => { const content = richTree(editor).content!
    return syntax.shown() ? settled(content, inlineOf) : content }
  let pendingTask: { run: () => void; timer?: ReturnType<typeof setTimeout> } | undefined
  let applyingTask = false; const flushTask = () => {
    const task = pendingTask; if (!task || applyingTask) return; pendingTask = undefined; clearTimeout(task.timer)
    applyingTask = true
    try { task.run() } finally { applyingTask = false } }
  // What typing makes, turned into what it stands for a moment later, as a change of its own: `[ ] ` at the
  // start of a bullet, a closed `$...$`, `$$` and Return, a fence of Mermaid.
  function later(run: () => void) { clearTimeout(pendingTask?.timer)
    const task: { run: () => void; timer?: ReturnType<typeof setTimeout> } = pendingTask = { run }
    task.timer = setTimeout(flushTask, 16) }
  if (!readOnly) breaks = createBreaks(editor, syntax, () => live)
  // Typing counts, and so do the keys and rules that make blocks: Return after `$$`, a fence the Markdown rules
  // turn into a code block. Undo, paste and drop never do, so an undone card stays the text it was.
  editor.on('transaction', event => { const { origin = '', docChanged = false } = event as RichTransactionJSON
    breaks?.heard(origin, docChanged)
    if (applyingTask || !live || !/^(?:input|user|api)$/.test(origin)) return
    const { head, anchor } = editor.selection; if (head == null || head !== anchor || editor.composing) return
    const at = resolve(editor, head); if (at.parent === 'codeBlock') return figureAt(at)
    if (at.parent !== 'paragraph' && at.parent !== 'heading') return
    if (at.start === at.end && at.depth === 1) return formulaBlockAt(at)
    if (at.start === at.end && at.depth === 2) return alertBlockAt(at)
    if (origin === 'api') return
    if (at.parent === 'paragraph' && head - at.start === 4) taskAt(at, head)
    else if (head - at.start > 2 && editor.textBetween(head - 1, head) === '$') formulaAt(at, head)
    else if (head - at.start > 3 && editor.textBetween(head - 1, head) === ']') referenceAt(at, head)
    else if (at.parent === 'paragraph' && editor.textBetween(head - 2, head) === ': ' && takesNote(at))
      noteAt(at, head)
  }); function taskAt(at: Position, head: number) {
    const marker = editor.textBetween(at.start, head); if (!/^\[[ xX]\] $/.test(marker)) return
    const item = resolve(editor, at.start - 1), list = resolve(editor, item.start - 1)
    if (item.parent !== 'listItem' || item.index || list.parent !== 'bulletList') return
    const lift = !list.index && item.end + 1 === list.end ? [] : [liftListItem('listItem')]
    later(() => { const now = live ? editor.selection.head ?? 0 : -1
      if (now >= head && resolve(editor, now).start === at.start && editor.textBetween(at.start, head) === marker)
        editor.run(chain([deleteRange({ from: at.start, to: head }), ...lift, command('toggleTaskList'),
          updateAttributes('taskItem', { checked: marker[1] !== ' ' })])) })
  } function formulaAt(at: Position, head: number) {
    const block = editor.nodeAt(at.start - 1); if (!block?.content || editor.isActive('code')) return
    const flat = block.content.map(n => n.text == null || isCode(n) ? '\ufffc'.repeat(sizeOf(n)) : n.text).join('')
    const before = flat.slice(0, head - at.start); let found: RegExpExecArray | undefined
    for (const m of before.matchAll(caretMath)) if (m.index + m[0].length === before.length) found = m
    const span = found?.[0] ?? '', tex = span.slice(1, -1)
    if (span[0] !== '$' || span.startsWith('$$') || span.includes('\ufffc') || !tex.trim()) return
    // Typing on before it turns leaves the caret where the typing took it, and the formula still turns, unless a
    // digit came right after its dollar: `$5-$10` is a range of prices, as it reads from the file.
    const from = at.start + found!.index; later(() => { try {
      if (!live || editor.composing || editor.textBetween(from, head) !== span) return
      if (head < resolve(editor, head).end && /\d/.test(editor.textBetween(head, head + 1))) return
      editor.run(insertContentAt({ from, to: head }, { type: 'mathInline', attrs: { tex } },
        { updateSelection: false }))
    } catch { /* The text it was typed in has changed. */ } })
  } // `[^label]: ` typed at the start of a line becomes a note, open for its text.
  // A paragraph of the page, of a quote, or below the first of a list's item can be a note.
  function takesNote(at: Position) { if (at.depth === 1) return true
    const { parent, index } = resolve(editor, at.start - 1)
    return parent === 'blockquote' || /^(?:listItem|taskItem)$/.test(parent) && index > 0 }
  function noteAt(at: Position, head: number) {
    // Below a line break it is made a paragraph of its own first.
    if (breaksLines() && /\n\[\^[^\[\]\s]+\]: $/.test(editor.textBetween(at.start, head))) {
      head += breaks!.isolate({ from: head, to: head }, false); at = resolve(editor, head) }
    const marker = editor.textBetween(at.start, head), label = /^\[\^([^\[\]\s]+)\]: $/.exec(marker)?.[1]
    if (!label || at.end !== head) return; later(() => { const now = resolve(editor, editor.selection.head ?? 0)
      if (!live || now.start !== at.start || editor.textBetween(at.start, now.end) !== marker) return
      openNext(editor, 'footnoteDef', '')
      editor.run(insertContentAt({ from: at.start - 1, to: now.end + 1 }, { type: 'footnoteDef',
        attrs: { label, text: '' } }))
    })
  } // A closed `[^label]` becomes a reference, unless it starts its line as a note's label does, or a change typed
  // just before (a formula closing) is still to be made.
  function referenceAt(at: Position, head: number) { if (editor.isActive('code') || pendingTask) return
    const found = /\[\^([^\[\]\s]+)\]$/.exec(editor.textBetween(Math.max(at.start, head - 64), head))
    const from = head - (found?.[0].length ?? 0)
    const opens = from === at.start || breaksLines() && editor.textBetween(from - 1, from) === '\n'
    if (!found || opens && at.parent === 'paragraph' && takesNote(at)) return
    const span = found[0]; later(() => { try {
      if (!live || editor.composing || editor.textBetween(from, head) !== span) return
      editor.run(insertContentAt({ from, to: head }, { type: 'footnoteRef', attrs: { label: found[1] } }))
    } catch { /* The text it was typed in has changed. */ } })
  } function formulaBlockAt(at: Position) { if (at.parent !== 'paragraph' || at.start < 3) return
    const before = resolve(editor, at.start - 2)
    if (before.parent !== 'paragraph' || before.depth !== 1) return
    const opened = editor.textBetween(before.start, before.end), list = toc.test(opened)
    const compact = !list && compactMath.test(opened) &&
      (editor.nodeAt(before.start - 1)?.content?.every(n => n.text != null && !isCode(n)) ?? false)
    if (!list && !compact && opened !== '$$') return; later(() => { const now = resolve(editor, editor.selection.head ?? 0)
      if (!live || now.start !== at.start || now.end !== at.end ||
        editor.textBetween(before.start, before.end) !== opened) return
      // The list takes the place of its line, and the caret stays in the one below.
      if (list) return void editor.run(insertContentAt({ from: before.start - 1, to: before.end + 1 }, { type: 'toc',
        attrs: { source: opened } }, { updateSelection: false }))
      if (compact) return void editor.run(chain([setMeta('closeHistory$', true),
        insertContentAt({ from: before.start - 1, to: before.end + 1 }, { type: 'mathBlock',
          attrs: { tex: opened.trim().slice(2, -2).trim() } }, { updateSelection: false })]))
      openNext(editor, 'mathBlock', '')
      editor.run(insertContentAt({ from: before.start - 1, to: at.end + 1 }, { type: 'mathBlock', attrs: { tex: '' } }))
    })
  } function alertBlockAt(at: Position) {
    if (at.parent !== 'paragraph' || at.start < 4) return
    const parent = resolve(editor, at.start - 1)
    if (parent.parent !== 'blockquote' || parent.index !== 1) return
    const bqPos = parent.start - 1, bq = editor.nodeAt(bqPos)
    if (bq?.type !== 'blockquote' || bq.attrs?.alert) return
    const prev = resolve(editor, at.start - 2)
    if (prev.parent !== 'paragraph' || prev.index !== 0) return
    const line = editor.textBetween(prev.start, prev.end), m = alertHeader.exec(line)
    if (!m) return
    const kind = m[1].toLowerCase() as AlertKind, title = m[2]?.trim() || null
    later(() => {
      if (!live) return
      const now = resolve(editor, editor.selection.head ?? 0)
      if (now.start !== at.start || now.end !== at.end || editor.textBetween(prev.start, prev.end) !== line) return
      editor.dispatch({ steps: [
        { stepType: 'attr', pos: bqPos, attr: 'alert', value: kind },
        { stepType: 'attr', pos: bqPos, attr: 'alertTitle', value: title },
        { stepType: 'replace', from: prev.start - 1, to: prev.end + 1 },
      ] } as never)
    })
  } function figureAt(at: Position) { if (at.depth !== 1 || at.start !== at.end) return
    const { language } = editor.getAttributes('codeBlock') as { language?: string }
    if (!diagramFence.test(language ?? '') || figures >= DIAGRAMS_PER_DOCUMENT) return
    later(() => { const now = resolve(editor, editor.selection.head ?? 0)
      if (!live || now.start !== at.start || now.end !== at.end || now.parent !== 'codeBlock') return
      figures++; openNext(editor, 'diagram', '')
      editor.run(insertContentAt({ from: at.start - 1, to: at.end + 1 }, { type: 'diagram',
        attrs: { source: '', language } }))
    })
  } function serialize(content: Node[], whole = true, runs?: Run[]) {
    const added = content[0]?.attrs?.sourceIndex == null &&
      (content[0]?.type === 'frontmatter' || content[0]?.attrs?.language === 'yaml')
    const head = whole ? bom + (added ? '' : lead) : ''
    type Piece = { from: number; to: number; sep: string; value?: string; block?: Block; group?: Node[]; pending?: number }
    const pieces: Piece[] = [], pending: { encoded: Node[]; restore: (s: string) => string }[] = []
    let previous = -1, previousChanged = false, filled = false, atBom = head === bom
    for (let i = 0; i < content.length;) {
      const first = i, node = content[i++], id = node.attrs?.sourceIndex, text = node.content?.[0]
      const block = typeof id === 'number' ? blocks.get(id) : undefined, fixed = !block || !!block.literal || !!block.blank
      if (block?.spare && !node.content?.length && i === content.length) break
      const kind = block?.original?.[0]?.type ?? (block?.level ? 'heading' : 'paragraph')
      while (!fixed && content[i]?.attrs?.sourceIndex === id) i++; const group = content.slice(first, i)
      const samePlain = block?.plainText != null && i === first + 1 && node.type === kind && !node.attrs?.textAlign &&
        node.attrs?.level === block.level && node.content?.length === 1 && !text?.marks?.length
      const same = samePlain && text?.text === block!.plainText || !!(block?.original && sameTree(group, block.original))
      const droppedShortcode = !same && !!block && shortcode.test(block.raw) && !(i === first + 1 &&
        node.type === 'paragraph' && !node.content?.some(c => c.text == null) &&
        shortcode.test((node.content ?? []).map(c => c.text).join('')))
      // The spaces of an empty line that was typed in would end that line with a break.
      const gap = filled ? block?.gap.replace(/^[ \t]+/, '') : block?.gap
      let sep = ''
      if (first && block && previous === (block.after ?? (id as number) - 1) && (gap || atBom))
        sep = (previousChanged || filled || kind !== node.type || droppedShortcode) && /^(?:\r\n?|\n)$/.test(gap!) ? gap! + eol : gap!
      else if (first) sep = eol + eol
      if (sep) atBom = false
      filled = !!block?.blank && !!node.content?.length
      previousChanged = (block?.original?.at(-1)?.type ?? kind) !== content[i - 1].type || droppedShortcode
      previous = block ? id as number : -2
      if (same) {
        if (block!.raw) atBom = false
        pieces.push({ from: first, to: i, sep, value: block!.raw })
      } else if (block?.last && sameTree(group, block.last.nodes)) {
        if (block.last.value) atBom = false
        pieces.push({ from: first, to: i, sep, value: block.last.value })
      } else if (samePlain && node.type === 'paragraph' && block!.raw === block!.plainText && text?.text &&
          text.text.charCodeAt(0) !== 35 && text.text.charCodeAt(text.text.length - 1) > 32 &&
          !inlineSyntax.test(text.text) && !blockSyntax.test(text.text) && !puaAny.test(text.text)) {
        const value = text.text
        block!.last = { nodes: group, value }
        atBom = false
        pieces.push({ from: first, to: i, sep, value })
      } else {
        const patched = !fixed ? patchText(block!, group, parse) : undefined
        if (patched !== undefined) {
          const value = eol === '\n' ? patched : patched.replace(/\n/g, eol)
          if (block) block.last = { nodes: group, value }
          if (value) atBom = false
          pieces.push({ from: first, to: i, sep, value })
        } else if (group.length === 1 && group[0].type === 'paragraph' && !group[0].content?.length) {
          if (block) block.last = { nodes: group, value: '' }
          pieces.push({ from: first, to: i, sep, value: '' })
        } else if (!(group.length === 1 && (node.type === 'paragraph' || node.type === 'heading')) &&
            group.some(n => literalCode(n, block) || own.test(n.type))) {
          const rawOut = write(group, block), value = eol === '\n' ? rawOut : rawOut.replace(/\n/g, eol)
          if (block) block.last = { nodes: group, value }
          if (value) atBom = false
          pieces.push({ from: first, to: i, sep, value })
        } else {
          const prepared = prepareWrite(group)
          if (prepared.encoded.length === 1 && prepared.encoded[0].type === 'paragraph' && !prepared.encoded[0].content?.length) {
            if (block) block.last = { nodes: group, value: '' }
            pieces.push({ from: first, to: i, sep, value: '' })
          } else {
            const idx = pending.push(prepared) - 1
            atBom = false
            pieces.push({ from: first, to: i, sep, block, group, pending: idx })
          }
        }
      }
    }
    const encoded = pending.length ? encodeTogether(pending) : undefined
    let output = head
    for (let k = 0; k < pieces.length; k++) {
      const piece = pieces[k]
      output += piece.sep
      const start = output.length
      if (piece.pending !== undefined) {
        const rawOut = encoded![piece.pending], value = eol === '\n' ? rawOut : rawOut.replace(/\n/g, eol)
        if (piece.block) piece.block.last = { nodes: piece.group!, value }
        output += value
      } else {
        output += piece.value!
      }
      runs?.push({ from: piece.from, to: piece.to, start, end: output.length })
    }
    return whole ? output + tail : output
  }; function slice(from: number, to: number) {
    flushTask(); flushDrafts(editor); const cut = (nodes: Node[], pos: number): Node[] => nodes.flatMap(n => {
      const start = pos, end = pos += sizeOf(n); if (end <= from || start >= to) return []
      if (n.text != null) return [{ ...n, text: n.text.slice(Math.max(0, from - start), to - start) }]
      return !n.content || from <= start && to >= end ? [n] : [{ ...n, content: cut(n.content, start + 1) }]
    }); const at = resolve(editor, from), inline = /^(?:paragraph|heading|codeBlock)$/.test(at.parent) &&
      at.start === resolve(editor, to).start && editor.nodeAt(at.start - 1)
    if (inline && at.parent === 'codeBlock') return editor.textBetween(from, to)
    return inline ? write(settled([{ type: 'paragraph', content: cut(inline.content ?? [], at.start) }], inlineOf)) :
      serialize(cut(shownTree(), 0), false).replace(/^(?:[ \t]*\r?\n)+|\s+$/g, '')
  }; let revision = editor.revision, saved = source, live = true; function snapshot() {
    flushTask(); flushDrafts(editor); if (revision !== editor.revision) saved = serialize(shownTree())
    revision = editor.revision; return saved
  } // Where the empty lines of the page are in the file, as the source view has it: no text there tells them apart.
  function blanks() { const content = shownTree(), out: { pos: number; at: number }[] = []
    const empty = (n: Node) => n.type === 'paragraph' && !n.content?.length; if (!content.some(empty)) return out
    const runs: Run[] = [], text = serialize(content, true, runs); let pos = 1, node = 0, from = bom.length, cut = from
    for (const run of runs) { for (; node < run.from; node++) pos += sizeOf(content[node])
      if (!empty(content[node])) continue
      if (eol === '\r\n') cut += text.slice(from, run.start).split(eol).length - 1
      from = run.start; out.push({ pos, at: run.start - cut }) } return out
  } // Takes in what another program wrote into the file. Only the blocks that are not as they were are read and set in
  // the place of the old ones, so the caret, the scrolling and what can be undone here stay. Told back is where a place
  // of the old page is in the new one. It is checked to the byte: with nothing told back the document is to be made
  // anew from its file.
  function adopt(next: string): ((pos: number) => number) | undefined {
    if (syntax.shown()) syntax.settle()
    const now = snapshot(), mark = next.startsWith('\ufeff') ? '\ufeff' : ''; if (now === next) return pos => pos
    if (mark !== bom || (/\r\n?|\n/.exec(next)?.[0] ?? eol) !== eol || editor.composing) return
    const runs: Run[] = [], content = richTree(editor).content!; serialize(content, true, runs)
    const fresh = splitSource(next.slice(mark.length)); let at = mark.length
    const parts = fresh.blocks.map(b => { const start = at + b.gap.length
      return { start, end: at = start + b.raw.length } })
    // The blocks at the start and at the end that stand between the same places in both.
    const least = Math.min(now.length, next.length), same = alike(now, next, least)
    let a = 0, b = 0; for (let i = 0, j = 0; i < runs.length && j < parts.length;) {
      const x = runs[i].end, y = parts[j].end; if (Math.min(x, y) > same) break
      if (x <= y) i++; if (y <= x) j++; if (x === y) { a = i; b = j } }
    const head = a ? runs[a - 1].end : 0, tailing = alike(now, next, least - head, true)
    let c = runs.length, d = parts.length; for (let i = c - 1, j = d - 1; i >= a && j >= b;) {
      const x = now.length - runs[i].start, y = next.length - parts[j].start; if (Math.min(x, y) > tailing) break
      if (x === y) { c = i; d = j } if (x <= y) i--; if (y <= x) j-- }
    // Only on the first line of a file do three dashes start its front matter.
    if ((!c || !d) && [now, next].some(s => /^\ufeff?(?:---|\+\+\+)/.test(s))) return
    const list = fresh.blocks.slice(b, d), base = nextId, first = a ? runs[a - 1].to : 0
    const last = c < runs.length ? runs[c].from : runs.at(-1)?.to ?? content.length
    const idAt = (i: number) => { const id = content[i]?.attrs?.sourceIndex; return typeof id === 'number' ? id : -2 }
    const before = first ? idAt(first - 1) : -1, nodes = readAll(list, base)
    for (const blk of list) blocks.set(nextId++, blk)
    if (list.length) list[0].after = before
    // The line to write on after nothing but cards comes and goes with a document that is made anew.
    const spare = (runs.at(-1)?.to ?? 0) < content.length, lines = [content.slice(0, first), nodes, content.slice(last)]
    if (spare || firstLine(lines.flat()) == null) { compact(); return }
    const rest = c < runs.length ? blocks.get(idAt(last)) : undefined; if (rest) {
      rest.after = list.length ? nextId - 1 : before; rest.gap = fresh.blocks[d].gap }
    lead = fresh.blocks[0].gap; tail = fresh.tail
    const place = (list: Node[], i: number) => list.slice(0, i).reduce((sum, n) => sum + sizeOf(n), 0)
    const from = place(content, first), to = place(content, last), old = content.slice(first, last)
    const by = place(nodes, nodes.length) - (to - from)
    // A place in a block that was replaced stays as far into the same words, wherever they are now. In a block that was
    // written anew, it goes by the nearest one above that is still there.
    const moved = (pos: number) => { let k = 0, start = from
      if (pos <= from || pos >= to || !nodes.length) return pos < to ? Math.min(pos, from) : pos + by
      while (start + sizeOf(old[k]) <= pos) start += sizeOf(old[k++])
      const rows = runs.slice(a, c), row = rows.findIndex(r => r.to > first + k); let n = -1
      for (let i = row; i >= 0 && n < 0; i--) { const raw = now.slice(rows[i].start, rows[i].end), id = base + row - i
        for (let j = 0; j < list.length; j++) if (list[j].raw === raw &&
            (n < 0 || Math.abs(j - i) < Math.abs(n - base - i))) n = base + j
        if (n >= 0) n += id - base }
      if (n < 0) n = base + row; n = Math.min(n, base + list.length - 1)
      const at = Math.max(0, nodes.findIndex(node => node.attrs?.sourceIndex === n))
      const within = Math.min(at + first + k - rows[row].from, nodes.length - 1)
      return from + place(nodes, within) + Math.min(pos - start, sizeOf(nodes[within]) - 1) }
    const { anchor, head: caret } = editor.selection
    const inside = !!nodes.length && [anchor, caret].some(p => p != null && p > from && p < to)
    const change = { steps: [{ stepType: 'replace', from, to, slice: { content: nodes } }], origin: OUTSIDE,
      meta: { addToHistory: false } }
    if (from !== to || nodes.length) try { editor.dispatch(inside && anchor != null && caret != null ? { ...change,
      selection: { type: 'text', anchor: moved(anchor), head: moved(caret) } } : change)
    } catch { try { editor.dispatch(change) } catch { compact(); return } }
    if (serialize(richTree(editor).content!) !== next) { compact(); return }
    compact()
    saved = next; revision = editor.revision; return moved
  } // Going away, the document first stops taking anything in (its typing rules, its timers, a decoration or a
  // card's change), and only then gives its editor back.
  function dispose() { if (!live) return; live = false; retire(editor); clearTimeout(pendingTask?.timer)
    pendingTask = undefined; cacheTree(editor); try { editor.dispose() } catch { /* Already gone. */ } }
  // What is still on its way into the document goes in, and the marks at the caret go: it is as its file will be.
  const rest = () => { flushTask(); flushDrafts(editor); syntax.settle() }
  return { editor, snapshot, blanks, adopt, slice, syntax, rest, setPath: (next: string) => location.set(next), dispose,
    alive: () => live, picture: imageAttrs, isolate: breaks?.isolate ?? (() => 0), blockCount: () => blocks.size }
} // Where a block goes in at the top level of the document: after the block around `pos`, or in place of it
// when that is an empty paragraph.
export function blockPlace(editor: Editor, pos: number) {
  let at = resolve(editor, pos); while (at.depth > 1) at = resolve(editor, at.start - 1)
  if (!at.depth) return { from: pos, to: pos }; const empty = at.parent === 'paragraph' && at.start === at.end
  return empty ? { from: at.start - 1, to: at.end + 1 } : { from: at.end + 1, to: at.end + 1 }
}
// Whether a caret/selection flanked by `before` and `after` inside a textblock lies in a literal context where
// pasting plain text or a bare URL must insert plain text without applying a link mark or Markdown re-parsing (#147).
export function isPlainPasteText(before: string, after: string): boolean {
  const openAngle = before.lastIndexOf('{{<')
  if (openAngle >= 0 && before.indexOf('>}}', openAngle + 3) < 0) return true
  const openPct = before.lastIndexOf('{{%')
  if (openPct >= 0 && before.indexOf('%}}', openPct + 3) < 0) return true
  if (/(?:^|[\s<{(,;])[\w:.-]+[ \t]*=[ \t]*(?:"(?:\\.|[^"\\\n])*|'(?:\\.|[^'\\\n])*)$/.test(before)) return true
  if (/<\/?[a-zA-Z][\w:-]*[\s/][^<>\n]*$/.test(before) ||
      /<\/?[a-zA-Z][\w:-]*$/.test(before) && /^[ \t]*\/?>/.test(after)) return true
  if (/\]\([^)\n]*$/.test(before)) return true
  if (/\[[^\]\n]*$/.test(before) && /^[^[\n]*\]\(/.test(after)) return true
  return false
}
export function isPlainPasteContext(editor: Editor, from: number, to: number): boolean {
  if (inlineMarkerAt(editor, from, to)) return true
  try {
    const at = resolve(editor, from), endAt = from === to ? at : resolve(editor, to)
    if (at.parent !== 'paragraph' && at.parent !== 'heading' || at.start !== endAt.start) return false
    const sel = editor.selection
    if (sel.anchor != null && sel.head != null &&
        Math.min(sel.anchor, sel.head) === from && Math.max(sel.anchor, sel.head) === to && editor.isActive('code'))
      return true
    const blockNode = editor.nodeAt(at.start - 1)
    if (blockNode?.content?.length) {
      let off = 0
      const offFrom = from - at.start, offTo = to - at.start
      let leftCode = false, rightCode = false, allCode = offFrom < offTo
      for (const child of blockNode.content) {
        const len = sizeOf(child), end = off + len, coded = isCode(child)
        if (off < offFrom && offFrom <= end) leftCode = coded
        if (off <= offTo && offTo < end) rightCode = coded
        if (offFrom < offTo && end > offFrom && off < offTo && !coded) allCode = false
        off = end
      }
      if (offFrom === offTo ? leftCode && rightCode : allCode) return true
    }
    return isPlainPasteText(editor.textBetween(at.start, from), editor.textBetween(to, at.end))
  } catch { return false }
}
