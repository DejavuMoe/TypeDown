import { Image, Scroll, Text, View, cleanup, computed, effect, signal, untracked, type InputRef, type JSX } from 'nsh'
import { Collapsible, Input, type RichNodeViewProps } from 'nsh/base'
import { bodyFont, monoFont, pictureRoom, prefs, t } from './commands'
import { cardLook, pageHooks, useLiveSource } from './diagram'
import { htmlText, inlineTags, isElement, parseHtml, type HElement, type HNode } from './html'
import { alive } from './live'; import { SPRING } from './motion'
import { diagnosePictureFailure, initialPictureFailure, knownSize, pictureFailureReason, pictureLabelOf, rememberSize,
  type Natural, type PictureFailure } from './picture'
// A block of HTML drawn as a reader of the file on the web would see it, with native views: paragraphs keep their
// alignment, pictures their sizes, tables their rows, a disclosure opens and closes. Nothing in it runs or loads
// but its pictures, which follow the same preference as the page's. A press unrolls its source drawer above it.
type Style = { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; code?: boolean
  small?: boolean; big?: boolean; mark?: boolean; href?: string }
type Words = { text: string; style: Style }
type Piece = Words | { image: HElement } | { br: true }
const styleOf: Record<string, Style> = { b: { bold: true }, strong: { bold: true }, i: { italic: true },
  em: { italic: true }, cite: { italic: true }, var: { italic: true }, u: { underline: true }, ins: { underline: true },
  s: { strike: true }, del: { strike: true }, strike: { strike: true }, code: { code: true }, kbd: { code: true },
  samp: { code: true }, tt: { code: true }, sub: { small: true }, sup: { small: true }, small: { small: true },
  big: { big: true }, mark: { mark: true } }
const collapse = (s: string) => s.replace(/[ \t\r\n\f]+/g, ' ')
// The pieces of a run of inline content, whitespace laid out as a page lays it out.
function piecesOf(nodes: HNode[], style: Style, into: Piece[], pre: boolean) {
  for (const n of nodes) {
    if (!isElement(n)) { const text = pre ? n.text : collapse(n.text); if (text) into.push({ text, style }); continue }
    if (n.tag === 'br') into.push({ br: true })
    else if (n.tag === 'img') into.push({ image: n })
    else piecesOf(n.children, { ...style, ...styleOf[n.tag], ...n.tag === 'a' && n.attrs.href ?
      { href: n.attrs.href } : {} }, into, pre)
  }
  return into
}
function tidy(list: Piece[]) {
  const first = list[0], last = list.at(-1)
  if (first && 'text' in first) first.text = first.text.replace(/^ +/, '')
  if (last && 'text' in last) last.text = last.text.replace(/ +$/, '')
  return list.filter(p => !('text' in p) || p.text)
}
// What drawing needs from the card: where a picture's address points, the text size, the width there is, and a
// note that a link or a summary took the press, so the card does not open its source as well.
type Context = { place: (src: string) => string; size: () => number; room: () => number; pressed: () => void }
const justify = (align?: string) => align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start'
const textAlign = (align?: string) => (align === 'center' || align === 'right' || align === 'justify' ? align :
  'left') as 'left'
const headScale = [1.75, 1.45, 1.22, 1.08, 1, 0.92]
// A picture of the HTML: its own width and height when it names them, a share of the room for a percentage,
// otherwise the size it loads at, never wider than the room.
function Picture(p: { node: HElement; c: Context }): JSX.Element {
  const raw = p.node.attrs.src ?? '', alt = p.node.attrs.alt ?? '', at = raw ? p.c.place(raw) : ''
  const loaded = signal<Natural | undefined>(at ? knownSize(at) : undefined)
  const failed = signal<PictureFailure | null>(null)
  let failSeq = 0, gone = false
  cleanup(() => { gone = true })
  const remote = /^https?:\/\//i.test(at)
  const size = () => { const room = Math.max(24, p.c.room()), given = p.node.attrs.width ?? ''
    const tall = p.node.attrs.height ?? '', own = loaded(), ratio = own ? own.width / own.height : 0
    let width = given.endsWith('%') ? room * Math.min(100, Number(given.slice(0, -1))) / 100 : Number(given) || 0
    let height = tall.endsWith('%') ? 0 : Number(tall) || 0
    if (!width && height && ratio) width = height * ratio
    if (!width) width = own?.width ?? 0
    if (width > room) { height = height ? height * room / width : 0; width = room }
    if (!height) height = ratio ? width / ratio : 0
    return width && height ? { width: Math.max(1, width), height: Math.max(1, height) } : { width: 16, height: 16 }
  }
  const failLoad = (error?: { message?: string; code?: string }) => {
    if (!at) return
    const seq = ++failSeq
    failed.set(initialPictureFailure(at, error))
    diagnosePictureFailure(at, error).then(next => {
      if (gone || seq !== failSeq) return
      const cur = untracked(failed)
      if (cur && (cur.kind !== next.kind || cur.format !== next.format)) failed.set(next)
    }).catch(() => {})
  }
  const offText = () => {
    const name = alt || (raw ? pictureLabelOf(raw) : '') || t('图片', 'Picture')
    const why = !at ? null : remote && !prefs().remoteImages ? { kind: 'remote-off' as const } : failed()
    return why ? `▧ ${name} · ${pictureFailureReason(why)}` : `▧ ${name}`
  }
  return <If when={at && !(remote && !prefs().remoteImages) && !failed()} else={<Text testID="html-picture-off"
    accessibilityLabel={offText()} class="text-xs text-muted-foreground">{offText()}</Text>}>
    <Image testID="html-picture" src={at} accessibilityLabel={alt} style={{ ...size(), objectFit: 'contain' }}
      onLoad={e => { rememberSize(at, e.size); const l = loaded()
        if (!l || l.width !== e.size.width || l.height !== e.size.height) loaded.set({ width: e.size.width,
          height: e.size.height }) }} onError={e => failLoad(e)} />
  </If>
}
// A span of text with its marks, its link pressable.
function span(piece: Words, c: Context) {
  const s = piece.style, scale = s.small ? 0.78 : s.big ? 1.15 : s.code ? 0.88 : 0
  return <Text class={`${s.bold ? 'font-bold' : ''} ${s.italic ? 'italic' : ''} ${s.strike ? 'line-through' : ''}
    ${s.underline || s.href ? 'underline' : ''} ${s.href ? 'cursor-pointer text-primary' : ''}
    ${s.mark ? 'bg-warning/25' : ''} ${s.code ? 'rounded bg-muted' : ''}`}
    style={{ ...s.code ? { fontFamily: monoFont() } : {}, ...scale ? { fontSize: Math.round(c.size() * scale) } : {} }}
    role={s.href ? 'link' : undefined} accessibilityLabel={s.href ? piece.text : undefined}
    onPress={s.href ? () => { c.pressed(); pageHooks.openLink(s.href!) } : undefined}>{piece.text}</Text>
}
// A run of inline content: one text of spans, or a line that wraps text and pictures together.
function flow(nodes: HNode[], align: string | undefined, c: Context, head = 0, pre = false): JSX.Element {
  const pieces = tidy(piecesOf(nodes, {}, [], pre))
  const size = () => head ? Math.round(c.size() * (headScale[head - 1] ?? 1)) : pre ? Math.round(c.size() * 0.88) :
    c.size()
  const textual = (list: Piece[]) => <Text class={`text-foreground ${head ? 'font-bold' : ''}`} style={{
    fontSize: size(), lineHeight: Math.round(size() * (head ? 1.35 : 1.6)), textAlign: textAlign(align),
    fontFamily: pre ? monoFont() : bodyFont() }}>
    {list.map(piece => 'br' in piece ? '\n' : span(piece as Words, c))}</Text>
  if (!pieces.some(piece => 'image' in piece)) return textual(pieces)
  // Pictures sit in the line with the text beside them; a break starts a new line.
  const parts: JSX.Element[] = []; let words: Piece[] = []
  const flush = () => { if (words.length) parts.push(<View class="max-w-full">{textual(words)}</View>); words = [] }
  for (const piece of pieces) {
    if ('image' in piece) { flush(); parts.push(<Picture node={piece.image} c={c} />) }
    else if ('br' in piece) { flush(); parts.push(<View class="w-full" style={{ height: 0 }} />) }
    else if (piece.text.trim()) words.push(piece)
    else { flush(); parts.push(<View style={{ width: 4, height: 1 }} />) }
  }
  flush()
  return <View class="flex-row flex-wrap items-center" style={{ justifyContent: justify(align), rowGap: 4 }}>
    {parts}</View>
}
// Blocks of the tree: runs of inline content become flows between them.
function blocks(nodes: HNode[], align: string | undefined, c: Context): JSX.Element {
  const out: JSX.Element[] = []; let run: HNode[] = []
  const flush = () => { if (run.some(n => isElement(n) || n.text.trim())) out.push(flow(run, align, c)); run = [] }
  for (const n of nodes) {
    if (!isElement(n) || inlineTags.has(n.tag)) { run.push(n); continue }
    flush(); out.push(block(n, align, c))
  }
  flush(); return <View class="gap-2">{out}</View>
}
function block(n: HElement, outer: string | undefined, c: Context): JSX.Element {
  const align = n.attrs.align ?? (n.tag === 'center' ? 'center' : outer)
  switch (n.tag) {
    case 'hr': return <View class="my-1 h-px bg-border" />
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
      return flow(n.children, align, c, Number(n.tag[1]))
    case 'pre': return <View class="rounded-md bg-muted px-3 py-2">
      {flow([{ text: htmlText(n.children).replace(/^\n/, '').replace(/\n$/, '') }], undefined, c, 0, true)}</View>
    case 'blockquote': return <View class="border-l-2 border-border pl-3">{blocks(n.children, align, c)}</View>
    case 'ul': case 'ol': { const items = n.children.filter(x => isElement(x) && x.tag === 'li') as HElement[]
      const start = Number(n.attrs.start) || 1
      return <View class="gap-1">{items.map((li, i) => <View class="flex-row gap-2">
        <Text class="text-muted-foreground" style={{ fontSize: c.size(), lineHeight: Math.round(c.size() * 1.6),
          minWidth: 16 }}>{n.tag === 'ol' ? `${start + i}.` : '•'}</Text>
        <View class="flex-1">{blocks(li.children, undefined, c)}</View></View>)}</View> }
    case 'table': return table(n, align, c)
    case 'details': return <Details node={n} align={align} c={c} />
    default: return blocks(n.children, align, c)
  }
}

export const TABLE_CELL_FLOOR = 56
const TABLE_CELL_PAD = 20
const isWideGlyph = (cp: number) => cp >= 0x1100
function visualWidth(text: string, z: number): number {
  let w = 0
  for (const ch of text) w += isWideGlyph(ch.codePointAt(0) ?? 0) ? z : z * 0.58
  return w
}
function cellImageDemand(nodes: HNode[]): number {
  let demand = 0
  for (const n of nodes) {
    if (!isElement(n)) continue
    if (n.tag === 'img') {
      const w = n.attrs.width && !n.attrs.width.endsWith('%') ? Number(n.attrs.width) : 0
      demand = Math.max(demand, w > 0 ? Math.min(180, w) : 72)
    } else demand = Math.max(demand, cellImageDemand(n.children))
  }
  return demand
}
function cellContentMin(cell: HElement, z: number): number {
  const raw = htmlText(cell.children)
  const lines = raw.split('\n').map(l => collapse(l).trim()).filter(Boolean)
  const header = cell.tag === 'th'
  let maxLine = 0, wordFloor = 0
  for (const line of lines) {
    maxLine = Math.max(maxLine, visualWidth(line, z))
    for (const token of line.split(' ').filter(Boolean)) {
      let cjkRun = 0, latinW = 0
      for (const ch of token) {
        if (isWideGlyph(ch.codePointAt(0) ?? 0)) {
          cjkRun++
          if (latinW) { wordFloor = Math.max(wordFloor, Math.min(136, latinW)); latinW = 0 }
        } else {
          if (cjkRun) { wordFloor = Math.max(wordFloor, Math.min(cjkRun, header ? 6 : 5) * z); cjkRun = 0 }
          latinW += z * 0.58
        }
      }
      if (latinW) wordFloor = Math.max(wordFloor, Math.min(136, latinW))
      if (cjkRun) wordFloor = Math.max(wordFloor, Math.min(cjkRun, header ? 6 : 5) * z)
    }
  }
  const imgMin = cellImageDemand(cell.children)
  const explicitPx = cell.attrs.width && !cell.attrs.width.endsWith('%') ? Number(cell.attrs.width) : 0
  if (explicitPx > 0) return Math.min(280, Math.max(36, explicitPx - TABLE_CELL_PAD))
  const proseTarget = header
    ? Math.min(160, maxLine)
    : Math.min(148, Math.max(wordFloor, Math.min(maxLine, z * 6)))
  return Math.max(36, wordFloor, proseTarget, imgMin)
}
const cellsOf = (row: HElement) => row.children.filter(x => isElement(x) && (x.tag === 'td' || x.tag === 'th')) as
  HElement[]

// Computes sensible minimum outer widths (in points) for each table column so wide multi-column HTML tables scroll
// horizontally instead of crushing cells into single-character vertical stacks.
export function tableColumnMins(rows: HElement[], columns: number, fontSize: number): number[] {
  const count = Math.max(1, columns)
  const mins = Array<number>(count).fill(TABLE_CELL_FLOOR)
  for (const row of rows) {
    let col = 0
    for (const cell of cellsOf(row)) {
      if (col >= count) break
      const span = Math.max(1, Math.min(count - col, Number(cell.attrs.colspan) || 1))
      const needed = Math.ceil((cellContentMin(cell, fontSize) + TABLE_CELL_PAD) / span)
      for (let k = 0; k < span; k++) mins[col + k] = Math.max(mins[col + k], TABLE_CELL_FLOOR, needed)
      col += span
    }
  }
  return mins
}

function tableColumnTargets(rows: HElement[], mins: number[], avail: number): number[] {
  const totalMin = mins.reduce((a, b) => a + b, 0)
  const innerAvail = Math.max(0, avail - 2)
  if (totalMin >= innerAvail) return mins
  const pct = Array<number>(mins.length).fill(0)
  for (const row of rows) {
    let col = 0
    for (const cell of cellsOf(row)) {
      if (col >= mins.length) break
      const span = Math.max(1, Math.min(mins.length - col, Number(cell.attrs.colspan) || 1))
      if (span === 1 && cell.attrs.width?.endsWith('%')) {
        const v = Number(cell.attrs.width.slice(0, -1))
        if (v > 0 && v <= 100) pct[col] = Math.max(pct[col], v)
      }
      col += span
    }
  }
  const weights = mins.map((m, i) => pct[i] > 0 ? Math.max(m, innerAvail * pct[i] / 100) : m)
  const weightExtra = weights.map((w, i) => Math.max(1, w - mins[i] * 0.5))
  const weightSum = weightExtra.reduce((a, b) => a + b, 0) || mins.length
  const spare = innerAvail - totalMin
  return mins.map((m, i) => m + spare * (weightExtra[i] / weightSum))
}

function table(node: HElement, align: string | undefined, c: Context): JSX.Element {
  const rows: HElement[] = [], gather = (list: HNode[]) => { for (const x of list) if (isElement(x)) {
    if (x.tag === 'tr') rows.push(x); else if (['thead', 'tbody', 'tfoot'].includes(x.tag)) gather(x.children) } }
  gather(node.children)
  const caption = node.children.find(x => isElement(x) && x.tag === 'caption') as HElement | undefined
  const columns = Math.max(1, ...rows.map(row => cellsOf(row).reduce((sum, x) => sum + (Number(x.attrs.colspan) || 1),
    0)))
  const mins = computed(() => tableColumnMins(rows, columns, c.size()))
  const targets = computed(() => tableColumnTargets(rows, mins(), c.room()))
  const totalMin = () => mins().reduce((a, b) => a + b, 0) + 2
  return <View testID="html-table" class="w-full min-w-0 gap-1.5">
    {caption ? flow(caption.children, 'center', c) : null}
    <Scroll testID="html-table-scroll" horizontal bounces={false} class="w-full">
      <View class="w-full overflow-hidden rounded-md border border-border" style={{ minWidth: totalMin() }}>
        {rows.map((row, r) => {
          const rowCells = cellsOf(row)
          let cursor = 0
          return <View class={`flex-row ${r < rows.length - 1 ? 'border-b border-border' : ''}`}>
            {rowCells.map((cell, i) => {
              const col = Math.min(columns - 1, cursor)
              const span = Math.max(1, Math.min(columns - col, Number(cell.attrs.colspan) || 1))
              cursor += span
              const cellMin = () => mins().slice(col, col + span).reduce((a, b) => a + b, 0)
              const cellTarget = () => targets().slice(col, col + span).reduce((a, b) => a + b, 0)
              const inner: Context = { ...c, room: () => Math.max(36, cellTarget() - TABLE_CELL_PAD) }
              return <View class={`justify-center px-2.5 py-1.5 ${i < rowCells.length - 1 ?
                'border-r border-border' : ''} ${cell.tag === 'th' ? 'bg-muted/60' : ''}`}
                style={{ flexGrow: cellTarget(), flexBasis: cellMin(), flexShrink: 0, minWidth: cellMin() }}>
                {blocks(cell.tag === 'th' ? [{ tag: 'b', attrs: {}, children: cell.children }] : cell.children,
                  cell.attrs.align ?? align, inner)}</View>
            })}
          </View>
        })}
      </View>
    </Scroll>
  </View>
}
// A disclosure: its summary pressed opens and closes it, as on the web; it starts as the file says.
function Details(p: { node: HElement; align?: string; c: Context }): JSX.Element {
  const summary = p.node.children.find(x => isElement(x) && x.tag === 'summary') as HElement | undefined
  const open = signal('open' in p.node.attrs), label = summary ? htmlText(summary.children).trim() : ''
  return <View class="gap-1.5">
    <View testID="html-summary" role="button" accessibilityLabel={label || t('详情', 'Details')}
      onPress={() => { p.c.pressed(); open.set(!open()) }}
      class="cursor-pointer flex-row items-center gap-1.5 self-start rounded-md px-1 hover:bg-accent">
      <Text class="text-muted-foreground" style={{ fontSize: p.c.size() }}>{open() ? '▾' : '▸'}</Text>
      {flow([{ tag: 'b', attrs: {}, children: summary?.children ?? [{ text: t('详情', 'Details') }] }], undefined, p.c)}
    </View>
    <If when={open()}><View class="pl-5">{blocks(p.node.children.filter(x => x !== summary), p.align, p.c)}</View></If>
  </View>
}
const hasPicture = (list: HNode[]): boolean => list.some(n => isElement(n) &&
  (n.tag === 'img' || hasPicture(n.children)))
// Whether a tree draws anything at all: a comment or a script alone does not.
const blank = (tree: HNode[]) => !htmlText(tree).trim() && !hasPicture(tree) &&
  !tree.some(n => isElement(n) && (n.tag === 'hr' || n.tag === 'table'))
// What a reader sees of a piece of HTML. Nothing to draw (a comment, a script) shows its source quietly instead.
function HtmlView(p: { source: () => string; place: (src: string) => string; room: () => number
  pressed?: () => void }): JSX.Element {
  const sourceText = computed(p.source)
  const tree = computed(() => parseHtml(sourceText()))
  const c: Context = { place: p.place, size: () => prefs().fontSize, room: p.room, pressed: p.pressed ?? (() => {}) }
  return <View class="min-w-0">{blank(tree()) ? <Text testID="html-source"
    class="text-[12px] text-muted-foreground line-clamp-3"
    style={{ fontFamily: monoFont() }}>{p.source().trim()}</Text> : blocks(tree(), undefined, c)}</View>
}
// The card of the page. Pressing it, or reaching it with the arrows, unrolls its HTML source drawer above the
// persistent rendered HTML view without tearing down or duplicating the preview.
export function HtmlCard(props: RichNodeViewProps, place: (src: string) => string): JSX.Element {
  const live = useLiveSource(props, { attr: 'source' })
  const room = signal(0), times = signal(0)
  let input: InputRef | undefined, inner = false, gone = false, blurShut = 0, held = false
  cleanup(() => { gone = true })
  effect(() => { if (live.open()) untracked(() => times.update(n => n + 1)) })
  // A link or a summary pressed inside the card takes the press; the card hears it too, and lets it go.
  const pressed = () => { inner = true; setTimeout(() => { inner = false }, 60) }
  const press = () => setTimeout(() => {
    if (inner || gone || !alive(props.editor)) return
    if (live.open()) live.done()
    else if (!held) live.begin()
  }, 0)
  const shownSource = () => live.open() ? live.draft() : live.value()
  const contentRoom = () => Math.max(24, (room() > 0 ? room() : pictureRoom()) - (live.open() ? 26 : 10))
  function Field() {
    effect(() => { if (live.open()) live.bindKeys() })
    return <View class="px-3 pt-3 pb-2"
      style={{ pointerEvents: live.open() ? 'auto' : 'none' }} accessibilityElementsHidden={!live.open()}>
      <Input testID="html-input" ref={ref => { input = ref }} multiline scrollbar={false} autoFocus autoCorrect={false}
        autoCapitalize="none" value={live.draft()} accessibilityLabel="HTML"
        onChange={e => live.draft.set(e.value)} onSelectionChange={e => live.caretAt(e.start)}
        onBlur={() => {
          const wasOpen = live.open()
          live.blurred(() => input?.focus())
          if (wasOpen && !live.open()) blurShut = Date.now()
        }}
        class="min-h-[88px] rounded-md border border-foreground/18 bg-muted/55 px-3 py-2 text-[13px] text-foreground focus:border-primary/50"
        style={{ fontFamily: monoFont(), lineHeight: 20 }} />
    </View>
  }
  return <View testID="html-card" onLayout={e => room.set(e.bounds.size.width)}
    class={`my-1.5 rounded-lg border transition duration-150
      motion-reduce:transition-none ${cardLook(live.open(), props.selected)}`}>
    <Collapsible open={live.open()} reveal revealSpring={SPRING}
      content={<Each of={[times()].filter(Boolean)}>{() => <Field />}</Each>} />
    <View testID="html-view" role={pageHooks.reading() || live.open() ? undefined : 'button'}
      accessibilityLabel="HTML"
      accessibilityHint={pageHooks.reading() || live.open() ? undefined : t('编辑 HTML', 'Edit HTML')}
      onTouchStart={() => { held = live.open() || Date.now() - blurShut < 120 }} onPress={press}
      class={`transition duration-150 motion-reduce:transition-none ${live.open() ? 'px-3 pt-1 pb-3' : 'px-1 py-1'}${
        pageHooks.reading() || live.open() ? '' : ' cursor-pointer'}`}>
      <HtmlView source={shownSource} place={place} room={contentRoom} pressed={pressed} />
    </View>
  </View>
}
