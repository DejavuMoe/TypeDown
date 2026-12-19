import { dirname, join } from 'path'
import { Image, signal, Text } from 'nsh'
import { addRowAfter, chain, command, createRichEditor, defineExtension, deleteRange, first, goToNextCell,
  liftListItem, markdown, markRule, RichEditorPlugin, RichImage, StarterKit, TableKit, textRule, updateAttributes,
  type RichEditorSession as Editor, type RichNodeJSON as Node, type RichSliceJSON,
  type RichTransactionJSON } from 'nsh/base'
import { Diagram, layoutDiagram } from './diagram'

type Position = { depth: number; parent: string; index: number; start: number; end: number }
type Block = { gap: string; raw: string; literal?: string; plainText?: string; level?: number; original?: Node[]
  last?: { nodes: Node[]; value: string } }
type CachedTree = { revision: number; tree: Node; caret?: number; until: ReturnType<typeof setTimeout> }
export type Preview = { kind: 'math' | 'diagram'; text: string }
export type MarkdownDocument = ReturnType<typeof createDocument>
export const resolve = (editor: Editor, pos: number) => editor.resolve(pos) as Position
const trees = new WeakMap<Editor, CachedTree>()
// A snapshot and the debounced index share one detached tree. An idle tab keeps only its native document.
function cacheTree(editor: Editor, tree?: Node) {
  clearTimeout(trees.get(editor)?.until)
  if (tree) trees.set(editor, { revision: editor.revision, tree, until: setTimeout(cacheTree, 1300, editor) })
  else trees.delete(editor)
  return tree!
}
// Text typed at one caret keeps the cached tree, and only its block is read back. Any other edit drops the cache.
function observe(editor: Editor, { steps }: RichTransactionJSON) {
  const cache = trees.get(editor), step = steps[0], part = step?.slice as RichSliceJSON | undefined
  const text = part?.content?.length === 1 && part.content[0].text, from = step?.from as number
  const typed = steps.length === 1 && step.stepType === 'replace' && from === step.to && !!text &&
    !part?.openStart && !part?.openEnd && (cache?.caret ?? from) === from
  if (cache && (typed || !steps.length)) cache.revision++
  else cacheTree(editor)
  if (cache && typed) cache.caret = from + text.length
  return true
}
export function richTree(editor: Editor) {
  const cache = trees.get(editor)
  if (cache?.revision !== editor.revision) return cacheTree(editor, editor.doc)
  if (cache.caret == null) return cache.tree
  const { depth, start } = resolve(editor, cache.caret), block = depth === 1 && editor.nodeAt(start - 1)
  if (!block) return cacheTree(editor, editor.doc)
  const content = cache.tree.content!.slice()
  content[resolve(editor, start - 1).index] = block
  cache.caret = undefined
  return cache.tree = { type: 'doc', content }
}
const hidden = { default: null, rendered: false }, blockTypes = ['paragraph', 'heading', 'blockquote', 'codeBlock',
  'horizontalRule', 'bulletList', 'orderedList', 'taskList', 'table']
const attr = (types: string[], name: string) => ({ types, attributes: { [name]: hidden } })
const origin = defineExtension({ name: 'markdownSource', addGlobalAttributes: () =>
  [attr(blockTypes, 'sourceIndex'), attr(['codeBlock'], 'fenced'), attr(['image'], 'markdownSrc')] })
const figure = defineExtension({ name: 'diagram', node: { group: 'block', atom: true, attrs: { source: {} } },
  addNodeView: () => props => Diagram({ source: props.node.attrs.source }) })
// Inside an open formula, footnote label or code span the Markdown delimiters stay literal while typing.
const atom = String.raw`(?:[^$\\]|\\.)`, number = String.raw`[0-9]+(?:[.,][0-9]+)*`
const numericMath = String.raw`${number}(?:[^$0-9.,\s]|[ \t]+(?:[-+=/<>^\\]|\*[ \t]))`
const mathBody = String.raw`(?:${number}|(?:[^$0-9\\]|\\.|${numericMath})${atom}*)?`
const mathPrefix = String.raw`^(?:${atom}|\$${number}[.,;:!?]?[ \t]+|\$${mathBody}\$)*\$${mathBody}`
const literalPrefix = String.raw`(?:${mathPrefix}|\[\^[^\]]*)`, codePrefix = '^(?:[^`]|`[^`]*`)*`[^`]*'
// In a table Enter moves on as Tab does, adding a row after the last cell. A cell never gets a second paragraph.
const typing = defineExtension({ name: 'markdownLiterals', priority: 2000,
  addKeyboardShortcuts: () => ({ Enter: first([goToNextCell(), chain([addRowAfter(), goToNextCell()])]) }),
  addInputRules: () => [...['*', '_', '~', '=', '`'].map(char => textRule((char === '`' ? literalPrefix :
    `(?:${literalPrefix}|${codePrefix})`) + `(${char === '*' ? '\\' : ''}${char})$`, char)),
    markRule(String.raw`==([^\s=](?:[^=]*[^\s=])?)==$`, 'highlight')] })

const fence = /^ {0,3}(\x60{3,}|~{3,})/, heading = /^ {0,3}#{1,6}(?:[ \t]|$)/, toc = /^ {0,3}\[toc\][ \t]*$/i
const list = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/, noteStart = /^ {0,3}\[\^([^\]\r\n]+)\]:[ \t]*/
const indented = /^(?: {4}|\t)/, rule = /^ {0,3}([-_*])(?: *\1){2,}\s*$/
const tags = 'div|details|section|article|script|style|pre|figure|aside|iframe|video|audio|svg'
const html = new RegExp(`^ {0,3}<(!--|(?:${tags})\\b)`, 'i')
const starts = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|\x60{3,}|~{3,}|\[[^\]\n]+\]:|\[toc\][ \t]*$|\$\$\s*$)/i
const simple = /^[\s>+*~_<$\[\x60-]|^\d{1,9}[.)](?:\s|$)/
const lf = (s: string) => s.includes('\r') ? s.replace(/\r\n?/g, '\n') : s
const literalTypes = new Map(Object.entries({ markdown: noteStart, latex: /^\$\$\s*\n[\s\S]*\$\$\s*$/,
  yaml: /^---[ \t]*\n[\s\S]*(?:---|\.\.\.)\s*$/, toml: /^\+\+\+[ \t]*\n[\s\S]*\+\+\+\s*$/ }))
const literalCode = (n: Node, b?: Block) =>
  n.type === 'codeBlock' && !n.attrs?.fenced && !fence.test(b?.raw ?? '') &&
  (b?.literal || literalTypes.get(String(n.attrs?.language))?.test(n.content?.[0]?.text ?? ''))
// Source slices include every original break between blocks, even with mixed CRLF and LF.
function splitSource(text: string) {
  const lines = text.includes('\r') ? text.split(/\r\n?|\n/) : text.split('\n'), blocks: Block[] = []
  const skip = (at: number) => at + (text.startsWith('\r\n', at) ? 2 : 1)
  let offset = 0, end = 0
  for (let i = 0; i < lines.length;) {
    const line = lines[i], start = offset
    let last = i, literal: string | undefined
    if (!line || !line.trim()) {
      offset = skip(offset + lines[i++].length)
      continue
    }
    // A lone line of prose is the common case. Only other lines are matched against the block starts.
    const lone = !lines[i + 1] && !simple.test(line), marker = !lone && fence.exec(line)?.[1]
    const tag = !lone && html.exec(line)?.[1], math = !lone && /^ *\$\$[ \t]*$/.test(line)
    if (marker || tag) {
      const close = marker ? new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}[ \\t]*$') :
        tag === '!--' ? /-->/ : new RegExp('</' + tag + '\\s*>', 'i')
      while ((marker && last === i || !close.test(lines[last])) && last + 1 < lines.length) last++
      literal = tag ? 'html' : undefined
    } else if (math || !lone && !i && /^(?:---|\+\+\+)[ \t]*$/.test(line)) {
      const open = line.trim(), ends = open === '---' ? [open, '...'] : [open]
      const close = lines.findIndex((s, j) => j > i && ends.includes(math ? s.trim() : s.trimEnd()))
      // A rule that opens the document is not metadata when a heading follows its blank line.
      const loose = !math && !lines[1]?.trim() && lines.slice(1, close).some(s => /^#{1,6}\s/.test(s))
      literal = close < 0 || loose ? undefined : math ? 'latex' : open === '---' ? 'yaml' : 'toml'
      last = literal ? close : i
    } else if (!lone && !toc.test(line) && !heading.test(line) && !rule.test(line)) {
      const note = noteStart.test(line), items = list.test(line), code = indented.test(line)
      literal = note ? 'markdown' : undefined
      while (last + 1 < lines.length) {
        let j = last + 1
        while (j < lines.length && !lines[j].trim()) j++
        const next = lines[j] ?? '', gap = j !== last + 1, indent = /^(?: {2}|\t)/.test(next)
        const setext = !gap && !note && !items && /^ {0,3}(=+|-+)[ \t]*$/.test(next)
        if (!next || setext || (note ? !indent || noteStart.test(next) :
            gap ? !(items && (indent || list.test(next)) || code && indented.test(next)) :
            !(items && indent) && starts.test(next))) {
          last += +setext
          break
        }
        last = j
      }
    }
    for (; i < last; i++) offset = skip(offset + lines[i].length)
    offset += lines[i++].length
    blocks.push({ gap: text.slice(end, start), raw: text.slice(start, offset), literal })
    end = offset
    offset = skip(offset)
  }
  if (!blocks.length) blocks.push({ gap: '', raw: '' })
  return { blocks, tail: text.slice(end) }
}
const price = /(?!\d+(?:[.,]\d+)*[.,;:!?]?[ \t]+(?:\$|\p{L}{2,}|[*_~=]{2}))/u.source
const inlineMath = new RegExp(String.raw`\$\$|\$${price}(?:\\[^\n]|[^$\\\n])+\$(?!\d)`, 'u')
// Parsing hides what the native parser would mangle. Writing keeps what its serializer would escape.
const guard = new RegExp(/\\[^\n]|(?<!\x60)(\x60+)(?!\x60)[^\x60\n]*\1(?!\x60)|~{2,}|~[^~\s]+~(?!~)/.source +
  /|(?<![=\s])==(?!=)|(?<!=)==(?![=\s])|<\/?u>|\[toc\]|\[\^[^\[\]\n]+\]|\[[^\[\]\n]+\]\[[^\[\]\n]*\]/.source +
  /|<(?![a-z][\w+.-]*:\S|\S+@)\/?[a-z!][^<>\n]*>|/.source + inlineMath.source, 'giu')
// Highlight and underline have no native spelling. Their delimiters pass the native parser and serializer as
// private characters, which no other text holds. The same characters typed as text are written escaped, also
// behind a backslash or a backtick that is text itself.
const spelled: Record<string, string> = { '==': '\ue002', '<u>': '\ue003', '</u>': '\ue004' }
const literal = Object.fromEntries(Object.entries(spelled).map(([text, mark]) => [mark, text]))
const styles = [['highlight', '\ue002', '\ue002'], ['underline', '\ue003', '\ue004']].map(([type, open, close]) =>
  ({ type, open, close, pair: new RegExp(`${open}(?=\\S)[^${open}${close}]+?(?<=\\S)${close}`) }))
const shield = (text: string, mask: (s: string) => string, write = false): string => text.replace(guard, s =>
  write && s === '\\=' ? '\\' + mask(s) : write && s[0] === '\x60' ? s[0] + shield(s.slice(1), mask, true) :
  /^(?:[\\\x60]|~~)/.test(s) ? s : !spelled[s] ? mask(s) : write ? mask('\\' + s) : spelled[s])
const caretMath = new RegExp('\\\\.|' + inlineMath.source, 'gu')
const isCode = (n: Node) => !!n.marks?.some(m => m.type === 'code')
function tokens(saved: string[] = []) {
  return { mask: (s: string) => `\ue000${saved.push(s) - 1}\ue001`, restore: (s: string) =>
    s.replace(/\ue000(\d+)\ue001|[\ue002-\ue004]/g, (all, i) => saved[i] ?? literal[all] ?? all) }
}
// Each pair of delimiters found in one text block, outside code, becomes a mark on the text between them.
function style(content: Node[]) {
  const size = (n: Node) => n.text?.length ?? 1
  const flat = () => content.map(n => n.text == null || isCode(n) ? '\ufffc'.repeat(size(n)) : n.text).join('')
  // Makes a node start at offset `at` of the block's text, and tells which node that is.
  function cut(at: number) {
    let i = 0
    while (i < content.length && at >= size(content[i])) at -= size(content[i++])
    if (at) content.splice(i, 1, { ...content[i], text: content[i].text!.slice(0, at) },
      { ...content[i], text: content[i].text!.slice(at) })
    return i + +!!at
  }
  for (const { type, pair } of styles) for (let m = pair.exec(flat()); m; m = pair.exec(flat())) {
    const from = m.index + 1, to = m.index + m[0].length - 1
    for (const at of [to + 1, to, from, from - 1]) cut(at)
    const first = cut(from), last = cut(to)
    for (let i = first; i < last; i++) if (content[i].text != null && !isCode(content[i]))
      content[i] = { ...content[i], marks: [...content[i].marks ?? [], { type }] }
    content.splice(last, 1)
    content.splice(first - 1, 1)
  }
}
// The native serializer writes neither mark. Each run of marked text is spelled around its words, inside the
// marks all of it has and outside those a part of it has.
function spell(content: Node[]) {
  for (const { type, open, close } of styles) {
    const on = (n?: Node) => !!n?.marks?.some(m => m.type === type), solid = (n: Node) => on(n) && /\S/.test(n.text ?? '')
    for (let i = 0; i < content.length; i++) if (solid(content[i])) {
      let last = i
      for (let j = i; on(content[j]); j++) if (solid(content[j])) last = j
      const run = content.slice(i, last + 1), a = run[0], b = run[run.length - 1]
      const marks = a.marks!.filter(m => run.every(n => n.marks?.some(o => sameTree(m, o))))
      const lead = a.text!.search(/\S/), tail = b.text!.trimEnd().length
      const part = (n: Node, from: number, to?: number) => ({ ...n, text: n.text!.slice(from, to) })
      const next = [part(a, 0, lead), { type: 'text', text: open, marks }, ...(a === b ? [part(a, lead, tail)] :
        [part(a, lead), ...run.slice(1, -1), part(b, 0, tail)]), { type: 'text', text: close, marks }, part(b, tail)]
        .filter(n => n.text !== '')
      content.splice(i, run.length, ...next)
      i += next.length - 1
    }
  }
  return content
}
function walk(nodes: Node[], visit: (n: Node) => void) {
  for (const n of nodes) {
    visit(n)
    if (n.content) walk(n.content, visit)
  }
}
// The inline content of every text block inside a node, block by block.
const lines = (n: Node): Node[][] => n.content?.some(c => c.content) ? n.content.flatMap(lines) : [n.content ?? []]
const texts = (nodes: Node[]): string[] => nodes.flatMap(n => n.text != null ? [n.text] : texts(n.content ?? []))
// Keeps the author's spelling of an edited block when only its text changed. A fence keeps its opening line.
function patchText(block: Block, nodes: Node[], parse: (raw: string) => Node[]) {
  const before = block.original ? texts(block.original) : [block.plainText!], after = texts(nodes)
  const source = lf(block.raw)
  let pos = fence.test(source) ? source.indexOf('\n') + 1 : 0, result = source.slice(0, pos)
  if (before.length !== after.length) return
  for (const [i, old] of before.entries()) {
    const at = source.indexOf(old, pos)
    if (at < 0) return
    result += source.slice(pos, at) + after[i]
    pos = at + old.length
  }
  result += source.slice(pos)
  if (result !== source && sameTree(parse(result), nodes)) return result
}
// Marks that neither Markdown nor TypeDown can spell are left out of the schema, so nothing typed or pasted is
// lost on save.
const settings = { typography: false, trailingNode: false, codeBlockHighlight: false, subscript: false,
  superscript: false, textStyle: false, codeBlock: { enableTabIndentation: true } }
// The size a node takes in document positions: its text, or its content between an opening and a closing token.
export const sizeOf = (n: Node): number => n.text?.length ?? (n.content ? n.content.reduce((sum, c) => sum + sizeOf(c), 2) :
  /^(?:image|hardBreak|horizontalRule|diagram)$/.test(n.type) ? 1 : 2)
let shared: Editor | undefined
// One scratch session parses and writes every block, and counts the words of source text.
export const codec = () => shared ??= createRichEditor({
  extensions: [StarterKit.configure({ ...settings, history: false }), TableKit, origin], plugins: [] })
function encodeMarkdown(nodes: Node[]) {
  codec().setContent(nodes)
  return codec().getMarkdown().replace(/\n$/, '')
}
function sameTree(a: any, b: any): boolean {
  if (a === b || !a || !b || typeof a !== 'object' || typeof b !== 'object') return a === b
  if (Object.keys(a).length !== Object.keys(b).length) return false
  for (const key in a) if (key !== 'sourceIndex' && !sameTree(a[key], b[key])) return false
  return true
}
const inlineSyntax = /[*_~^\x60[\]!<$\\=&\n\r@]|:\/\/|www\.|  $/i
const blockSyntax = /^(?:[\s>]|[+_-](?:\s|$)|-{3,}$|\d{1,9}[.)](?:\s|$))/
// Most lines are plain prose. Their node is built directly, without asking the native parser.
function plainLine(raw: string, sourceIndex: number): Node | undefined {
  if (!raw || (inlineSyntax.test(raw) || blockSyntax.test(raw)) && !toc.test(raw)) return
  const h = raw[0] === '#' && /^(#{1,6})(?=[ \t]|$)(.*)$/.exec(raw)
  const text = h ? h[2].trimEnd().replace(/[ \t]#+$/, '').trim() : raw.trimEnd()
  const attrs = h ? { sourceIndex, level: h[1].length, textAlign: null } : { sourceIndex, textAlign: null }
  if (text) return { type: h ? 'heading' : 'paragraph', attrs, content: [{ type: 'text', text }] }
}
const decode = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
const cells = (line: string) => line.trim().replace(/\\./g, '.').replace(/^\||\|$/g, '').split('|').length

// `reading` makes a read-only copy for the reading view, where up to 16 Mermaid blocks are shown as drawings.
// One that cannot be drawn stays the code it is.
export function createDocument(source: string, path = '', reading = false) {
  const bom = source.startsWith('\ufeff') ? '\ufeff' : '', eol = /\r\n?|\n/.exec(source)?.[0] ?? '\n'
  const { blocks, tail } = splitSource(source.slice(bom.length)), location = signal(path)
  // A remote address never reaches the native image loader. A local one is resolved against the document.
  function imageAttrs(src: string) {
    const url = src.trim(), base = location().replace(/\\/g, '/')
    if (/^(?:[\\/]{2}|file:\/\/[^/])/i.test(url) || /^[a-z][\w+.-]*:/i.test(url) &&
        !/^(?:file:|data:image\/|[a-z]:[\\/])/i.test(url)) return { src: '', markdownSrc: src }
    if (!base || !src || /^(?:[a-z][\w+.-]*:|[\\/#?])/i.test(src)) return { src }
    const local = join(dirname(base), decode(src).replace(/\\/g, '/')).replace(/\\/g, '/')
    return { src: /^[a-z]:\//i.test(base) ? local.replace(/\//g, '\\') : local, markdownSrc: src }
  }
  // Typed and pasted images are checked when drawn, so no transaction has to be intercepted for them.
  const localImage = RichImage.extend({ addNodeView: () => props => {
    const failed = signal('')
    return () => {
      const { src, markdownSrc, alt, width, height } = props.node.attrs
      const local = imageAttrs(String(markdownSrc ?? src ?? '')).src, label = `▧ ${alt || 'Image'}`
      if (!local || local === failed()) return Text({ children: label, class: 'text-muted-foreground' })
      return Image({ src: local, accessibilityLabel: alt, onError: () => failed.set(local),
        style: { width: width ?? undefined, height: height ?? undefined, maxWidth: 640, objectFit: 'contain' } })
    }
  } })
  function parse(raw: string): Node[] {
    const code = fence.test(raw) || indented.test(raw), { mask, restore } = tokens()
    codec().setContent(code ? raw : shield(raw, mask), 'markdown')
    let nodes = codec().doc.content!
    // Styled pairs become marks, which the codec then puts in the schema's order.
    if (!code && /==|<u>/.test(raw)) {
      walk(nodes, n => { if (n.type !== 'codeBlock' && n.content?.some(c => c.text)) style(n.content) })
      codec().setContent(nodes)
      nodes = codec().doc.content!
    }
    walk(nodes, n => {
      if (n.text) n.text = restore(n.text)
      for (const { attrs } of [n, ...n.marks ?? []])
        for (const k in attrs) if (typeof attrs[k] === 'string') attrs[k] = restore(attrs[k])
      if (n.type === 'image') Object.assign(n.attrs!, imageAttrs(String(n.attrs!.src ?? '')))
    })
    if (fence.test(raw)) for (const n of nodes) if (n.type === 'codeBlock') n.attrs!.fenced = true
    return nodes
  }
  function read(block: Block, index: number) {
    const raw = lf(block.raw), plain = !block.literal && plainLine(raw, index)
    if (plain) {
      block.plainText = plain.content![0].text
      block.level = plain.attrs!.level as number | undefined
      return [plain]
    }
    // What the parser would lose stays editable source: empty results and rows wider than the header.
    let nodes = block.literal || /[\ue000-\ue004]/.test(raw) ? [] : parse(raw)
    const wide = (n: Node) => n.type === 'table' &&
      raw.split('\n').some(s => cells(s) > n.content![0].content!.length)
    if (!nodes.length || raw && nodes.length === 1 && nodes[0].type === 'paragraph' && !nodes[0].content ||
        raw.includes('|') && nodes.some(wide)) {
      block.literal ||= 'markdown'
      const text = [{ type: 'text', text: raw }]
      nodes = [{ type: 'codeBlock', attrs: { language: block.literal, fenced: null }, content: text }]
    }
    for (const n of nodes) n.attrs!.sourceIndex = index
    return block.original = nodes
  }
  function write(nodes: Node[], block?: Block): string {
    if (nodes.some(n => literalCode(n, block)))
      return nodes.map(n => literalCode(n, block) ? n.content?.[0]?.text ?? '' : write([n], block)).join('\n\n')
    const { mask, restore } = tokens()
    function encode(n: Node, table = false): Node {
      const text = table ? n.text?.replace(/\n/g, ' ') : n.text
      if (text != null) return isCode(n) ? n : { ...n, text: shield(text, mask, true) }
      if (n.type === 'hardBreak' && table) return { type: 'text', text: mask('<br>') }
      // A GFM cell is one line of text. Whatever blocks a cell was given are joined by breaks.
      if (/^table(?:Cell|Header)$/.test(n.type) && (n.content!.length > 1 || n.content![0].type !== 'paragraph')) {
        const content = lines(n).flatMap((line, i) => i ? [{ type: 'hardBreak' }, ...line] : line)
        return encode({ ...n, content: [{ type: 'paragraph', content }] }, true)
      }
      if (n.type === 'codeBlock' || !n.content && n.type !== 'image') return n
      // GFM spells the first row as the header, whatever the cells say after rows were added or removed.
      if (n.type === 'table') n = { ...n, content: n.content!.map((row, i) => ({ ...row,
        content: row.content!.map(cell => ({ ...cell, type: i ? 'tableCell' : 'tableHeader' })) })) }
      if (n.type !== 'image')
        return { ...n, content: spell(n.content!.map(c => encode(c, table || n.type === 'table'))) }
      const image = { ...n, attrs: { ...n.attrs, src: n.attrs?.markdownSrc ?? n.attrs?.src } }
      // The native serializer falls back to an HTML table for a cell holding an image or a break.
      return !table ? image : { type: 'text',
        text: mask(encodeMarkdown([{ type: 'paragraph', content: [image] }]).replace(/(?<!\\)\|/g, '\\|')) }
    }
    return restore(encodeMarkdown(nodes.map(n => encode(n))))
  }
  // Pasted plain text is read as Markdown source, block by block. Rich data, cells and code keep the native rules.
  const paste = new RichEditorPlugin('markdown-paste').handlePaste((_slice, { text, html }) => {
    if (!text || html || editor.isActive('codeBlock') || editor.isActive('table')) return false
    const parts = splitSource(text.replace(/^\ufeff/, '')).blocks
    const nodes = parts.flatMap((block, i) => read(block, blocks.length + i))
    const inline = nodes.length === 1 && nodes[0].type === 'paragraph' && !toc.test(parts[0].raw)
    if (!editor.insertContent(inline ? nodes[0].content ?? [] : nodes)) return false
    if (!inline) blocks.push(...parts)
    return true
  })
  const content = blocks.flatMap(read), tree = { type: 'doc', content }
  let figures = 0
  if (reading) content.forEach((n, i) => {
    const source = n.content?.[0]?.text ?? ''
    if (n.type !== 'codeBlock' || n.attrs?.language !== 'mermaid' || figures === 16 || !layoutDiagram(source)) return
    figures++
    content[i] = { type: 'diagram', attrs: { source } }
  })
  const kit = StarterKit.configure({ ...settings, image: false }), rules = { blockRules: true, inlineRules: true }
  const editor: Editor = createRichEditor({ doc: tree, editable: !reading,
    extensions: [typing, kit, localImage, TableKit, origin, figure],
    plugins: [paste, markdown({ ...rules, paste: true, copyAsMarkdown: true }),
      new RichEditorPlugin('typedown-find').filterTransaction(tr => observe(editor, tr))] })
  cacheTree(editor, tree)
  let pendingTask: { run: () => void; timer?: ReturnType<typeof setTimeout> } | undefined
  let applyingTask = false
  const flushTask = () => {
    const task = pendingTask
    if (!task || applyingTask) return
    pendingTask = undefined
    clearTimeout(task.timer)
    applyingTask = true
    try { task.run() } finally { applyingTask = false }
  }
  // The native "- " rule has made a bullet by the time "[ ] " follows it. The typed marker then turns that item
  // into a task, lifted out of a list that holds other bullets.
  editor.on('transaction', event => {
    if (applyingTask || !live || (event as { origin?: string }).origin !== 'input') return
    const { head, anchor } = editor.selection, at = resolve(editor, head ?? 0)
    const marker = head === anchor && at.parent === 'paragraph' ? editor.textBetween(at.start, head) : ''
    if (head! - at.start !== 4 || !/^\[[ xX]\] $/.test(marker)) return
    const item = resolve(editor, at.start - 1), list = resolve(editor, item.start - 1)
    if (item.parent !== 'listItem' || item.index || list.parent !== 'bulletList') return
    const lift = !list.index && item.end + 1 === list.end ? [] : [liftListItem('listItem')]
    // A display frame is absent in headless tests, so use a timer and flush it before any snapshot.
    clearTimeout(pendingTask?.timer)
    const task: { run: () => void; timer?: ReturnType<typeof setTimeout> } = pendingTask = { run: () => {
      const now = live ? editor.selection.head ?? 0 : -1
      if (now >= head! && resolve(editor, now).start === at.start && editor.textBetween(at.start, head) === marker)
        editor.run(chain([deleteRange({ from: at.start, to: head }), ...lift, command('toggleTaskList'),
          updateAttributes('taskItem', { checked: marker[1] !== ' ' })]))
    } }
    task.timer = setTimeout(flushTask, 0)
  })
  // Unedited blocks are written back exactly as they were read. Metadata that was added opens the file, in place
  // of the blank lines the first block came with. A part of the document is written without the file's lead and tail.
  function serialize(content: Node[], whole = true) {
    const added = content[0]?.attrs?.sourceIndex == null && content[0]?.attrs?.language === 'yaml'
    let output = whole ? bom + (added ? '' : blocks[0].gap) : '', previous = -1, previousChanged = false
    for (let i = 0; i < content.length;) {
      const first = i, node = content[i++], id = node.attrs?.sourceIndex, text = node.content?.[0]
      const block = typeof id === 'number' ? blocks[id] : undefined, fixed = !block || !!block.literal
      const kind = block?.original?.[0]?.type ?? (block?.level ? 'heading' : 'paragraph')
      while (!fixed && content[i]?.attrs?.sourceIndex === id) i++
      const group = content.slice(first, i)
      // A heading or fence can stand next to a paragraph. Once it turns into one, a blank line keeps them apart.
      if (first && block && id === previous + 1 && (block.gap || output === bom))
        output += (previousChanged || kind !== node.type) && /^(?:\r\n?|\n)$/.test(block.gap) ? block.gap + eol :
          block.gap
      else if (first) output += eol + eol
      previousChanged = (block?.original?.at(-1)?.type ?? kind) !== content[i - 1].type
      previous = block ? id as number : -2
      if (block?.plainText != null && i === first + 1 && node.type === kind && !node.attrs?.textAlign &&
          node.attrs?.level === block.level && node.content?.length === 1 && text?.text === block.plainText &&
          !text.marks?.length || block?.original && sameTree(group, block.original)) output += block!.raw
      else if (block?.last && sameTree(group, block.last.nodes)) output += block.last.value
      else {
        const value = (!fixed && patchText(block!, group, parse) || write(group, block)).replace(/\n/g, eol)
        if (block) block.last = { nodes: group, value }
        output += value
      }
    }
    return whole ? output + tail : output
  }
  // The Markdown between two positions. Whole blocks keep the file's spelling, cut ones keep their selected
  // text, and a selection inside one text block is spelled inline, or as it stands in code.
  function slice(from: number, to: number) {
    flushTask()
    const cut = (nodes: Node[], pos: number): Node[] => nodes.flatMap(n => {
      const start = pos, end = pos += sizeOf(n)
      if (end <= from || start >= to) return []
      if (n.text != null) return [{ ...n, text: n.text.slice(Math.max(0, from - start), to - start) }]
      return !n.content || from <= start && to >= end ? [n] : [{ ...n, content: cut(n.content, start + 1) }]
    })
    const at = resolve(editor, from), inline = /^(?:paragraph|heading|codeBlock)$/.test(at.parent) &&
      at.start === resolve(editor, to).start && editor.nodeAt(at.start - 1)
    if (inline && at.parent === 'codeBlock') return editor.textBetween(from, to)
    return inline ? write([{ type: 'paragraph', content: cut(inline.content ?? [], at.start) }]) :
      serialize(cut(richTree(editor).content!, 0), false).replace(/^(?:[ \t]*\r?\n)+|\s+$/g, '')
  }
  let revision = editor.revision, saved = source, live = true
  function snapshot() {
    flushTask()
    if (revision !== editor.revision) saved = serialize(richTree(editor).content!)
    revision = editor.revision
    return saved
  }
  function dispose() {
    clearTimeout(pendingTask?.timer)
    pendingTask = undefined
    if (live) editor.dispose()
    live = false
    cacheTree(editor)
  }
  return { editor, snapshot, slice, setPath: (next: string) => location.set(next), dispose }
}

// Looks at the caret's text block only. A keystroke never serializes the document.
export function activePreview(editor: Editor): Preview | null {
  const { head, type } = editor.selection
  if (type !== 'text' || head == null || editor.composing) return null
  const { parent, start, end } = resolve(editor, head), size = end - start, offset = head - start
  const { language } = editor.getAttributes('codeBlock') as { language?: string }
  if (parent === 'codeBlock') return language === 'mermaid' && size <= 16384 ?
    { kind: 'diagram', text: editor.textBetween(start, end) } : null
  if (size > 8192 || parent !== 'paragraph' && parent !== 'heading' || editor.isActive('code')) return null
  const text = editor.textBetween(start, end)
  if (text.length !== size || !text.includes('$')) return null
  for (const m of text.matchAll(caretMath)) {
    if (m.index > offset) break
    const tex = m[0][0] === '$' && offset <= m.index + m[0].length && m[0].slice(1, -1).trim()
    if (tex) return { kind: 'math', text: tex }
  }
  return null
}
