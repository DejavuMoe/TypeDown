import { Text, View, signal, type InputRef, type JSX } from 'nsh'
import { Input, Tooltip, type RichNodeJSON as Node, type RichNodeViewProps } from 'nsh/base'
import { bodyFont, mac, mono, monoFont, prefs, t } from './commands'
import { keyOf, pageHooks, useLiveSource } from './diagram'
import { alive } from './live'
// Footnotes and front matter as the page shows them. A reference `[^1]` is a small raised label in the line that
// glides to its note; a note `[^1]: …` is a quiet row of smaller text whose links work, which a press opens for
// its Markdown and whose arrow leads back to the reference. Front matter is a folded card at the head of the page.
// Each keeps its Markdown as an attribute, written back as it was read until it is edited.
type Mark = { type: string; attrs?: Record<string, unknown> }
// How much room a node takes in the document: a text its characters, an atom one, a node with content two more.
const leaves =
  /^(?:image|hardBreak|horizontalRule|diagram|mathBlock|mathInline|footnoteRef|footnoteDef|frontmatter|htmlBlock|toc)$/
export const sizeOf = (n: Node): number => n.text?.length ?? (n.content ?
  n.content.reduce((sum, c) => sum + sizeOf(c), 2) : leaves.test(n.type) ? 1 : 2)
// The Markdown of a line read for its spans: escapes, code, strong, emphasis, strikethrough, links and web
// addresses. Pictures are their description; anything else stays the text it is.
const spans = new RegExp([String.raw`\\([\\\x60*_{}\[\]()#+\-.!~$<>|])`,
  String.raw`(\x60+)([^\x60]|[^\x60][\s\S]*?[^\x60])\2(?!\x60)`, String.raw`\*\*(?=\S)([\s\S]+?)\*\*`,
  String.raw`__(?=\S)([\s\S]+?)__`, String.raw`~~(?=\S)([\s\S]+?)~~`,
  String.raw`(?<![\w*])\*(?=\S)([^*]+?)\*`, String.raw`(?<![\w_])_(?=\S)([^_]+?)_(?!\w)`,
  String.raw`!?\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]*)>?(?:\s+["'][^"']*["'])?\s*\)`,
  String.raw`<((?:https?:\/\/|mailto:)[^>\s]+)>`, String.raw`((?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,;:!?)'"\]])`]
  .join('|'), 'gu')
const link = (href: string): Mark => ({ type: 'link', attrs: { href } })
export function inlineNodes(text: string, marks: Mark[] = []): Node[] {
  const out: Node[] = []; let at = 0
  const put = (s: string, with_: Mark[]) => { if (!s) return; const last = out.at(-1)
    if (last?.text != null && JSON.stringify(last.marks ?? []) === JSON.stringify(with_)) last.text += s
    else out.push({ type: 'text', text: s, ...(with_.length ? { marks: with_ } : {}) }) }
  const nest = (s: string, mark: Mark) => { for (const n of inlineNodes(s, [...marks, mark]))
    if (n.text != null) put(n.text, (n.marks ?? []) as Mark[]); else out.push(n) }
  for (const m of text.matchAll(spans)) {
    put(text.slice(at, m.index), marks); at = m.index + m[0].length
    if (m[1] != null) put(m[1], marks)
    else if (m[2]) put(m[3], [...marks, { type: 'code' }])
    else if (m[4] ?? m[5]) nest(m[4] ?? m[5], { type: 'bold' })
    else if (m[6]) nest(m[6], { type: 'strike' })
    else if (m[7] ?? m[8]) nest(m[7] ?? m[8], { type: 'italic' })
    else if (m[9] != null) m[0][0] === '!' ? put(m[9], [...marks, { type: 'italic' }]) : nest(m[9], link(m[10]))
    else if (m[11]) put(m[11], [...marks, link(m[11])])
    else if (m[12]) put(m[12], [...marks, link(/^www\./i.test(m[12]) ? 'https://' + m[12] : m[12])])
  }; put(text.slice(at), marks); return out
}
// A note's text as the page shows it: its lines run together, with no space where Chinese or Japanese meets
// Chinese or Japanese, and a blank line starts a paragraph of its own.
const wide = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]`
const seam = new RegExp(`(${wide})[ \t]*\n[ \t]*(?=${wide})`, 'gu')
export const noteContent = (text: string): Node[] => text.replace(/\r\n?/g, '\n').trim()
  .split(/\n[ \t]*\n\s*/).flatMap((part, i) => [...i ? [{ type: 'hardBreak' }] : [],
    ...inlineNodes(part.replace(seam, '$1').replace(/[ \t]*\n[ \t]*/g, ' '))])
// The notes and metadata of a page drawn to print or as a picture: a reference is its label in brackets, a note a
// paragraph led by its label and ended by a return arrow the canvas draws itself, metadata its source in a code block.
export function plainNotes(nodes: Node[]): Node[] {
  return nodes.map(function plain(n: Node): Node {
    const label = String(n.attrs?.label ?? '')
    if (n.type === 'footnoteRef') return { type: 'text', text: `[${label}]`, ...n.marks ? { marks: n.marks } : {} }
    if (n.type === 'footnoteDef') return { type: 'paragraph', content: [
      { type: 'text', text: `${label}. `, marks: [{ type: 'bold' }] }, ...noteContent(String(n.attrs?.text ?? '')),
      { type: 'noteBack' }] }
    if (n.type === 'frontmatter') { const source = String(n.attrs?.source ?? '')
      const format = n.attrs?.format || (source.startsWith('+++') ? 'toml' : 'yaml')
      return { type: 'codeBlock', attrs: { language: String(format) },
        content: source ? [{ type: 'text', text: source }] : [] } }
    return n.content ? { ...n, content: n.content.map(plain) } : n })
}
// The note or the first reference of a label, and where it is.
export function findNote(doc: Node, label: string) { let pos = 0
  for (const n of doc.content ?? []) { if (n.type === 'footnoteDef' && n.attrs?.label === label)
    return { pos, text: String(n.attrs?.text ?? '') }; pos += sizeOf(n) }
}
export function findReference(doc: Node, label: string) { let found: number | undefined
  const walk = (nodes: Node[], start: number) => { let pos = start
    for (const n of nodes) { if (found != null) return
      if (n.type === 'footnoteRef' && n.attrs?.label === label) { found = pos; return }
      if (n.content) walk(n.content, pos + 1); pos += sizeOf(n) } }
  walk(doc.content ?? [], 0); return found
}
// The note a reference glided to lights up for a moment, by its document's key and its label.
const lit = signal(''); let dim: ReturnType<typeof setTimeout> | undefined
function light(key: string, label: string) {
  lit.set(`${key}\n${label}`); clearTimeout(dim); dim = setTimeout(() => lit.set(''), 1600) }
const peekCard = (text: () => string) => <Tooltip class="max-w-[360px] rounded-lg border border-border bg-popover
  px-2.5 py-1.5 shadow-md"><Text class="text-xs leading-5 text-popover-foreground">{text()}</Text></Tooltip>
// A reference to a note: its label raised over the line. Under the pointer it shows the note; a press glides there.
export function NoteRef(props: RichNodeViewProps): JSX.Element {
  const label = () => String(props.node.attrs.label ?? ''), size = () => prefs().fontSize, peek = signal('')
  const note = () => alive(props.editor) ? findNote(props.editor.doc, label()) : undefined
  function go() { const found = note(); if (!found) return
    pageHooks.jump(keyOf(props), found.pos, false); light(keyOf(props), label()) }
  return <View testID="note-ref" role="link" accessibilityLabel={t(`脚注 ${label()}`, `Footnote ${label()}`)}
    onMouseEnter={() => { const found = note(); peek.set(found ? noteContent(found.text).map(n => n.text ?? ' ')
      .join('') || t('（空脚注）', '(empty note)') : t(`没有脚注 [^${label()}] 的内容`, `No note for [^${label()}]`)) }}
    tooltip={peekCard(peek)} onPress={go} class={`cursor-pointer rounded px-[1px] hover:bg-primary/10
      ${props.selected ? 'bg-primary/15' : ''}`} style={{ translate: [0, -Math.round(size() * 0.4)] }}>
    <Text class="font-medium text-primary" style={{ fontSize: Math.round(size() * 0.68),
      lineHeight: Math.round(size() * 0.8) }}>{label()}</Text>
  </View>
}
// A field sets a line at the foot of its height where the page centres it, so a field that opens over text is
// raised by half the room its line has over the face's own height, which a hidden word of the face measures.
// The height is measured by the window, outside the page, where no line height of the text reaches the word.
const noteSize = () => Math.round(prefs().fontSize * 0.84), own = { body: signal(0), mono: signal(0) }
const lift = (face: keyof typeof own, lead: number) => own[face]() ?
  -Math.max(0, Math.floor(lead - own[face]() - 1) / 2) : 0
export function Faces() {
  const word = (face: keyof typeof own, fontFamily: string, fontSize: number) => <Text accessibilityElementsHidden
    class="absolute self-start opacity-0" style={{ fontFamily, fontSize, pointerEvents: 'none' }}
    onLayout={e => own[face].set(e.bounds.size.height)}>Xg字</Text>
  return [word('body', bodyFont(), noteSize()), word('mono', monoFont(), 13)]
} // The spans of a note's text. A link is followed as one in the text is: with ⌘ on a Mac, Ctrl elsewhere.
function spansOf(nodes: Node[], pressed: () => void, bare: () => void) {
  return nodes.map(n => { if (n.type === 'hardBreak') return '\n'
    const marks = (n.marks ?? []) as Mark[], on = (type: string) => marks.some(m => m.type === type)
    const href = String(marks.find(m => m.type === 'link')?.attrs?.href ?? '')
    return <Text class={`${on('bold') ? 'font-bold' : ''} ${on('italic') ? 'italic' : ''}
      ${on('strike') ? 'line-through' : ''} ${href ? 'text-primary underline' : ''}
      ${on('code') ? 'rounded bg-muted' : ''}`} style={on('code') ? { fontFamily: mono, fontSize: '0.9em' } : undefined}
      role={href ? 'link' : undefined} accessibilityLabel={href ? n.text : undefined}
      onPress={href ? e => { if (!(mac ? e.modifiers.platform : e.modifiers.control)) return bare()
        pressed(); pageHooks.openLink(href) } : undefined}>{n.text}</Text> })
}
// A note: its label, its text in smaller type, and an arrow back to where it is referred to. A press on the text
// opens its Markdown where it stands, in the same type and with no box around it, so nothing on the page moves;
// it is typed straight into the document, and a press elsewhere closes it again.
export function NoteDef(props: RichNodeViewProps): JSX.Element {
  const label = () => String(props.node.attrs.label ?? '')
  const live = useLiveSource(props, { attr: 'text', keepEmpty: true })
  const small = noteSize, lead = () => Math.round(small() * 1.62)
  let input: InputRef | undefined, linked = false
  const shown = () => lit() === `${keyOf(props)}\n${label()}`
  function back() { if (!alive(props.editor)) return; const pos = findReference(props.editor.doc, label())
    if (pos != null) pageHooks.jump(keyOf(props), pos + 1, true) }
  function Editing() { live.bindKeys()
    return <Input testID="note-input" ref={ref => { input = ref }} multiline scrollbar={false}
      autoFocus autoCorrect={false}
      autoCapitalize="none" value={live.draft()} accessibilityLabel={t(`脚注 ${label()}`, `Footnote ${label()}`)}
      placeholder={t('脚注内容，支持链接和强调', 'The note, with links and emphasis')}
      onChange={e => live.draft.set(e.value)} onSelectionChange={e => live.caretAt(e.start)}
      onBlur={() => live.blurred(() => input?.focus())}
      class="border-0 bg-transparent p-0 text-foreground/85" style={{ fontFamily: bodyFont(), fontSize: small(),
        lineHeight: lead(), marginTop: lift('body', lead()), marginBottom: -lift('body', lead()) }} />
  }
  return <View testID="note-def" class={`group flex-row items-start gap-2 rounded-lg px-1.5 transition duration-300
    motion-reduce:transition-none
    ${shown() ? 'bg-primary/10' : ''}`} style={{ marginTop: 2, marginBottom: 2 }}>
    <Text testID="note-label" class="tabular-nums text-muted-foreground" style={{ fontSize: small(),
      lineHeight: lead(), minWidth: Math.round(small() * 1.1) }}>{label()}.</Text>
    <View class="flex-1 gap-1">
      <If when={live.open()} else={<Text testID="note-text" role="button"
        accessibilityHint={t('编辑脚注', 'Edit note')}
        onPress={() => setTimeout(() => { if (!linked) live.begin() }, 0)}
        class="cursor-text text-foreground/85" style={{ fontFamily: bodyFont(), fontSize: small(),
          lineHeight: lead() }}>
        <If when={live.value().trim()} else={<Text class="text-muted-foreground">
          {t('空脚注，点按填写', 'Empty note: press to write it')}</Text>}>
          {spansOf(noteContent(live.value()), () => { linked = true; setTimeout(() => { linked = false }, 60) },
            () => live.begin())}
        </If></Text>}>
        <Editing />
      </If>
    </View>
    <View testID="note-back" role="button" accessibilityLabel={t('回到引用处', 'Back to the reference')}
      onPress={back} class="h-6 cursor-pointer items-center
        justify-center rounded-md px-1.5 opacity-50 transition duration-150 motion-reduce:transition-none
        hover:bg-accent hover:opacity-100 group-hover:opacity-80">
      <Text class="text-muted-foreground" style={{ fontSize: small(), lineHeight: lead() }}>↩</Text>
    </View>
  </View>
}
// The lines of front matter tinted as a reader scans them: keys in the accent, values in ink, comments quiet.
export function frontLines(body: string, format: string) {
  return body.split('\n').map(line => {
    if (/^\s*#/.test(line)) return [{ text: line, kind: 'comment' as const }]
    if (format === 'toml' && /^\s*\[.*\]\s*$/.test(line)) return [{ text: line, kind: 'key' as const }]
    const m = (format === 'toml' ? /^(\s*)([\w.\-"']+)(\s*=\s*)(.*)$/ :
      /^(\s*(?:-\s+)?)([^:#\s][^:#]*?)(:)(\s.*|)$/).exec(line)
    if (!m) return [{ text: line, kind: 'value' as const }]
    const value = m[4], hash = value.search(/\s#/), [said, note] = hash < 0 ? [value, ''] :
      [value.slice(0, hash), value.slice(hash)]
    return [{ text: m[1], kind: 'value' as const }, { text: m[2], kind: 'key' as const },
      { text: m[3], kind: 'mark' as const }, { text: said, kind: 'value' as const },
      { text: note, kind: 'comment' as const }].filter(part => part.text) })
}
// Front matter at the head of the page, on a soft paper box with nothing above it: its lines tinted, and a press
// on them opens the YAML or TOML to type in where it stands, which goes into the document as it is typed and closes
// when the field is left. Its fences stay as they were.
export function FrontMatter(props: RichNodeViewProps): JSX.Element {
  const format = () => String(props.node.attrs.format ?? 'yaml')
  const fences = () => { const lines = String(props.node.attrs.source ?? '').split('\n')
    return [lines[0] || (format() === 'toml' ? '+++' : '---'), lines.length > 1 ? lines.at(-1)! : lines[0]] }
  const live = useLiveSource(props, { attr: 'source', keepEmpty: true,
    toDraft: s => s.split('\n').slice(1, -1).join('\n'),
    clean: body => { const [open, close] = fences(), kept = body.replace(/\s+$/, '')
      return [open, ...kept ? [kept] : [], close].join('\n') } })
  const body = () => String(live.value()).split('\n').slice(1, -1).join('\n')
  let input: InputRef | undefined
  function Editing() { live.bindKeys()
    return <Input testID="frontmatter-input" ref={ref => { input = ref }} multiline scrollbar={false}
      autoFocus autoCorrect={false}
      autoCapitalize="none" value={live.draft()} accessibilityLabel={t('文稿元数据', 'Document metadata')}
      placeholder={format() === 'toml' ? 'title = ""' : 'title: '} onChange={e => live.draft.set(e.value)}
      onSelectionChange={e => live.caretAt(e.start)} onBlur={() => live.blurred(() => input?.focus())}
      class="border-0 bg-transparent p-0 text-[13px] text-foreground"
      style={{ fontFamily: monoFont(), lineHeight: 20, marginTop: lift('mono', 20),
        marginBottom: -lift('mono', 20) }} />
  }
  const tint = { key: 'text-primary', mark: 'text-muted-foreground', value: 'text-foreground/85',
    comment: 'italic text-muted-foreground' }
  return <View testID="frontmatter" class={`my-1.5 rounded-lg px-3 py-2 transition duration-150
    motion-reduce:transition-none ${live.open() || props.selected ? 'bg-muted/70' : 'bg-muted/45'}`}>
    <If when={live.open()} else={
      <Text testID="frontmatter-body" role="button" accessibilityHint={t('编辑元数据', 'Edit metadata')}
        onPress={() => live.begin()} class="cursor-text text-[13px]" style={{ fontFamily: monoFont(), lineHeight: 20 }}>
        <If when={body().trim()} else={<Text class="text-muted-foreground">{t('空元数据，点按填写',
          'Empty metadata: press to write it')}</Text>}>
          {frontLines(body(), format()).map((parts, i) => [i ? '\n' : '', ...parts.map(part =>
            <Text class={tint[part.kind]}>{part.text}</Text>)])}
        </If>
      </Text>}><Editing /></If>
  </View>
}
