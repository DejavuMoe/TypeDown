import { basename, extname } from 'path'
import { Image, Overlay, Scroll, Text, View, batch, cleanup, computed, createMotion, effect, keymap,
  reduceMotion, signal, token, untracked, windowSize, type AuxClickEvent, type Point, type Signal, type ViewRef } from 'nsh'
import { Collapsible, Editor, Input, RichEditor, chain, deleteTable, setMeta, setNodeAttribute, setSuggestionOpen,
  setTextSelection, undo as undoCommand, type RichDecoration, type RichEditorSession as Session,
  type RichEditorStyles, type RichNodeJSON } from 'nsh/base'
import { titleBar, windowState } from 'nsh/desktop'
import { cancelReach, gliding, restoreScroll, sourceOffset, wordsIn, type Extent, type Run } from './analysis'
import { ownLine } from './breaks'; import { chrome, framed } from './chrome'
import { moveColumns, shifts, sideCap, sideWidth, there } from './columns'; import { alive, decorate, holdKeys, typedIn } from './live'
import { bodyFont, configure, follows, headingFont, insertBlock, keysOf, look, mac, measured, mono, monoFont, prefs, resting,
  rowOf, run, slashMatches, t } from './commands'
import { PICTURE_LIMIT } from './disk'
import { createHighlighter, languageKnown, languageLabel, languageMatches, type Part } from './highlight'
import { icons, type IconName } from './icons'
import { Action, CONTROLS, ChromeBar, Dot, bar, Do, FindBar, LinkCard, LinkPeek, Outline, Panels, ProgressBar, ResizeEdges, Rise,
  Sidebar, Tool, WindowControls, card, fitRail, fitSide, glide, ring, settle, tip, told } from './panels'
import { Confirm, PaperMenu } from './paper'; import { textWidth } from './picture'; import { measure } from './measure'
import { Grow, through } from './grow'; import { LEAVES, LINK_MORPH_EXIT, POPOVER_EXIT, SHEET_EXIT, SHUTS, SPRING,
  lingers, pageTurn, quick, sheetStepBack, statusMotion, steady } from './motion'
import { pagePlace, sourcePlace, type Place } from './place'; import { readerKeys } from './reading'
import { Faces } from './notes'; import { Preferences } from './preferences'; import { sourceMarks } from './source'
import { OUTSIDE, isAlertKind, richTree, sizeOf } from './markdown'; import { HTML, MARKER, QUIET, selectionInMarker } from './syntax'; import { updates } from './updates'
import { alertKinds, alertMeta, alertTone, highlightTone, type AlertKind } from './themes'
import { standing, w, type Mode, type Tab as Doc } from './workspace'
type Size = { width: number; height: number }
const marks = ['bold', 'italic', 'underline', 'strike', 'highlight', 'code', 'link'] as const
// The outline rail at the right is as wide as it was dragged to. A window too small for that leaves the page
// PAGE points and narrows the rail instead, though never below the width it starts with; the width chosen is kept.
const RAIL = 232, PAGE = 420
const railWidth = () => Math.min(prefs().railWidth,
  Math.max(RAIL, windowSize().width - (w.filesShown() ? sideWidth() : 0) - PAGE))
// The edge of a side column, dragged or moved with the arrow keys. `at` is the pointer's place across the window,
// `by` moves the edge to the right, and `fit`, on a second press right after the first, makes the column as wide as
// what it holds.
function Splitter(p: { id: string; label: string; class: string; at: (x: number) => void
  by: (points: number) => void; grows: 1 | -1; fit?: () => void }) {
  let pressed = 0, from = 0
  return <View testID={p.id} role="adjustable" focusable accessibilityLabel={p.label}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={e => p.by((e.actionName === 'increment' ? 12 : -12) * p.grows)}
    onStartShouldSetResponder={() => true} onResponderMove={e => { if (Math.abs(e.pageX - from) > 2) p.at(e.pageX) }}
    onResponderGrant={e => { const again = Date.now() - pressed < 450 && Math.abs(e.pageX - from) < 4
      pressed = again ? 0 : Date.now(); from = e.pageX; if (again) p.fit?.() }}
    onKeyDown={e => { if (e.key === 'ArrowLeft') p.by(-12); else if (e.key === 'ArrowRight') p.by(12) }}
    class={'group z-10 w-[5px] ' + p.class} style={{ cursor: 'col-resize' }}>
    <View class="w-px flex-1 transition duration-150
      motion-reduce:transition-none group-hover:bg-primary group-focus-visible:bg-primary" />
  </View>
}
const boxes = { taskCheckbox: 'border-muted-foreground/60 checked:border-primary checked:bg-primary',
  taskCheckmark: 'text-primary-foreground' }
// The text stands in the middle of the pane, as wide as the window or Preferences make it, with margins that narrow
// with the pane. The page and its source both take their edges from here.
export function insets(pane: number) {
  const edge = pane < 500 ? 24 : pane < 700 ? 48 : 72, inset = Math.max(edge, Math.floor((pane - measured()) / 2))
  return { paddingLeft: inset, paddingRight: inset }
}
// How wide the text of a pane is.
const textIn = (pane: number) => pane - 2 * insets(pane).paddingLeft
// The page ends a little below its last line. Typewriter Mode gives it half a pane above and below, so the
// line being written can stay in the middle from the first line to the last.
const ends = (pane: Size) => { const middle = Math.round(pane.height / 2)
  return w.centering() ? { paddingTop: Math.max(22, middle - prefs().fontSize), paddingBottom: middle } :
    { paddingTop: 22, paddingBottom: 72 } }
function pageStyles(pane: Size): RichEditorStyles {
  const f = prefs().fontSize, ink = token('foreground'), quiet = token('muted-foreground'), rule = token('border')
  const accent = token('primary'), soft = token('muted'), lead = prefs().lineHeight
  // The ground of code in a line: the same shade as `soft`, as a thin ink, so a selection shows through it whole.
  const tint = ink.slice(0, 7) + '0C'
  const base = { fontSize: f, lineHeight: Math.round(f * lead), fontFamily: bodyFont() }
  const dim = w.focus() && !w.reading(), paper = look(), kami = paper === 'kami', hl = highlightTone(paper)
  const highlightStyle = { backgroundColor: hl.editorBg, borderRadius: 4, paddingHorizontal: 3, paddingVertical: 0.5 }
  const code = monoFont(), fixed = { fontFamily: code, fontSize: f - 2, lineHeight: Math.round(f * 1.5) }
  const cell = { paddingHorizontal: 14, paddingVertical: 9, borderColor: rule }
  // Headings are set in the heading face (the body's unless Preferences say otherwise); Kami Editorial rules the
  // first two in ink-blue sand.
  const heading = (scale: number, ruled = false) => ({ fontSize: Math.round(f * scale), fontWeight: '700' as const,
    lineHeight: Math.round(f * scale * 1.35), marginTop: 21, marginBottom: 12, fontFamily: headingFont(),
    ...(ruled ? { borderBottomWidth: 1, borderColor: kami ? accent.slice(0, 7) + '55' : rule,
      paddingBottom: 7 } : {}) })
  return {
    root: { ...base, color: dim ? ink.slice(0, 7) + '61' : ink, backgroundColor: token('background') },
    content: { ...insets(pane.width), ...ends(pane) },
    // A page that is only read has no caret.
    caret: { backgroundColor: accent, width: w.reading() ? 0 : 2 }, gapCursor: w.reading() ? { width: 0 } : {}, placeholder: { ...base, color: quiet },
    selection: { backgroundColor: accent.slice(0, 7) + '40' }, focusedNode: dim ? { color: ink } : {},
    bulletMarker: { color: quiet }, orderedMarker: { color: quiet },
    taskCheckbox: { width: f, height: f, alignSelf: 'flex-start', marginTop: Math.round(f * (lead - 1) / 2),
      marginRight: 9, alignItems: 'center', justifyContent: 'center', borderWidth: 1.4, borderRadius: 4,
      cursor: 'pointer' },
    taskCheckmark: { fontWeight: '700', fontSize: f - 4, lineHeight: f - 2 },
    tableGrip: { backgroundColor: 'transparent', opacity: 0 }, tableResizeHandle: { backgroundColor: accent }, nodes: {
      paragraph: { ...base, marginBottom: 10 }, heading: heading(1.12), 'heading[level=1]': heading(2, true),
      'heading[level=2]': heading(1.48, true), 'heading[level=3]': heading(1.23), 'heading[level=5]': heading(1),
      'heading[level=6]': heading(0.94),
      // A quiet stone rail distinct from the 2pt accent caret beside it; the last paragraph keeps its bottom
      // margin inside the box, so balanced top/bottom padding centres single-line quotes visually.
      blockquote: { paddingLeft: 16, borderLeftWidth: 2.5,
        borderColor: kami ? '#BDB8AA' : quiet.slice(0, 7) + '59',
        paddingTop: 6, marginTop: 4, marginBottom: 12, ...(dim ? {} : { color: quiet }),
        ...(kami ? { backgroundColor: '#E8E5DA78', paddingTop: 10, paddingBottom: 2, paddingRight: 12,
          borderTopRightRadius: 6, borderBottomRightRadius: 6 } : {}) },
      // Icy-style GFM Alerts: pure borderless rounded tinted cards with header clearance and crisp body ink.
      ...Object.fromEntries(alertKinds.map(kind => {
        const tone = alertTone(kind, paper)
        return [`blockquote[alert=${kind}]`, {
          paddingLeft: 16, paddingRight: 16, paddingTop: Math.round(f * 1.35) + 12, paddingBottom: 2,
          marginTop: 8, marginBottom: 14,
          borderWidth: 0, borderLeftWidth: 0, borderColor: 'transparent',
          borderRadius: 8, borderTopRightRadius: 8, borderBottomRightRadius: 8,
          ...(tone.bg ? { backgroundColor: tone.bg } : {}),
          ...(dim ? {} : { color: tone.ink }),
        }]
      })),
      // Compact code padding; the copy button reveals on hover in the upper right corner.
      codeBlock: { ...fixed, paddingTop: 12, paddingBottom: 12, paddingHorizontal: 16, marginTop: 10, marginBottom: 14,
        backgroundColor: soft, borderRadius: 8 },
      horizontalRule: { backgroundColor: rule, height: 1, marginVertical: 16 }, bulletList: { paddingLeft: 24 },
      orderedList: { paddingLeft: 30 }, taskList: { paddingLeft: 26 },
      // A table has room above it for its floating bar while the caret is in it.
      table: { borderColor: rule, marginTop: 10, marginBottom: 14 }, tableCell: cell,
      tableHeader: { ...cell, backgroundColor: kami ? token('secondary') : soft, fontWeight: '600',
        ...(kami ? { fontFamily: headingFont() } : {}) },
      'paragraph[textAlign=left]': { textAlign: 'left' },
      'paragraph[textAlign=center]': { textAlign: 'center' },
      'paragraph[textAlign=right]': { textAlign: 'right' },
      'paragraph[textAlign=justify]': { textAlign: 'justify' },
    }, marks: { bold: { fontWeight: '700' }, italic: { fontStyle: 'italic' },
      strike: { textDecorationLine: 'line-through' }, underline: { textDecorationLine: 'underline' },
      highlight: highlightStyle,
      // Inline code is set a little smaller than the text around it, so it scales with a heading as with a line.
      code: { fontFamily: code, fontSize: '0.88em', backgroundColor: tint, borderRadius: 4, paddingHorizontal: 5,
        paddingVertical: 1.5 },
      link: { color: accent, textDecorationLine: 'underline' },
      // What a pair of HTML tags in a line says of its text, for the tags that say how it looks.
      ...Object.fromEntries(Object.entries({ 'kbd code samp': { fontFamily: code, fontSize: '0.88em',
        backgroundColor: tint, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1.5 },
      'sup sub': { fontSize: '0.75em' }, small: { fontSize: '0.85em' }, 'b strong': { fontWeight: '700' },
      'i em cite dfn var': { fontStyle: 'italic' },
      u: { textDecorationLine: 'underline' },
      'ins abbr': { textDecorationLine: 'underline', textDecorationStyle: 'dotted' },
      's del strike': { textDecorationLine: 'line-through' },
      mark: highlightStyle,
      } as Record<string, object>).flatMap(([names, look]) =>
        names.split(' ').map(name => [`${HTML}[tag=${name}]`, look]))),
      // The Markdown shown around the styled text the caret is in.
      [MARKER]: { color: quiet, fontWeight: '400', fontStyle: 'normal', textDecorationLine: 'none' } }, }
}; type Box = { x: number; y: number; width: number; height?: number }
type Badge = Box & { pos: number; end: number; height: number; label: string; language: string }
type AlertHeader = { pos: number; end: number; x: number; y: number; width: number; kind: AlertKind; title: string }
const alertIcons: Record<AlertKind, IconName> = {
  note: 'info', tip: 'lightbulb', important: 'messageSquareWarning',
  warning: 'triangleAlert', caution: 'octagonAlert',
}
function findAlerts(doc: RichNodeJSON) {
  const out: { pos: number; end: number; kind: AlertKind; title: string }[] = []
  const walk = (nodes: RichNodeJSON[] | undefined, at: number) => {
    if (!nodes) return
    let pos = at
    for (const n of nodes) {
      const len = sizeOf(n)
      if (n.type === 'blockquote' && isAlertKind(n.attrs?.alert)) {
        const title = typeof n.attrs?.alertTitle === 'string' ? n.attrs.alertTitle.trim() : ''
        out.push({ pos, end: pos + len, kind: n.attrs.alert, title })
      }
      if (n.content?.length && n.type !== 'codeBlock' && n.type !== 'paragraph' && n.type !== 'heading')
        walk(n.content, pos + 1)
      pos += len
      if (out.length >= 200) return
    }
  }
  walk(doc.content, 0)
  return out
}
// Renders the colored Lucide icon and localized/custom title header at the top of each GFM Alert blockquote,
// matching Icy's visual design and respecting Focus Mode dimming without intercepting pointer events.
function useAlerts(editor: Session, caret: () => number | undefined) {
  const items = signal<AlertHeader[]>([])
  let frame = 0, again: ReturnType<typeof setTimeout> | undefined, gone = false
  const RETRY = [120, 350]
  const measure = (attempt = 0) => {
    if (gone) return
    if (attempt === 0) { clearTimeout(again); again = undefined }
    frame ||= requestAnimationFrame(() => {
      frame = 0
      if (gone || !alive(editor)) return
      const found = findAlerts(richTree(editor)), next: AlertHeader[] = []
      let missing = false
      for (const a of found) {
        let rect: Box | null = null
        try { rect = editor.nodeRect(a.pos) as Box | null } catch { /* Gone. */ }
        if (rect && rect.width > 0) next.push({ ...a, x: rect.x, y: rect.y, width: rect.width })
        else missing = true
      }
      const old = items()
      if (next.length !== old.length || next.some((a, i) => a.pos !== old[i].pos || a.end !== old[i].end ||
        a.x !== old[i].x || a.y !== old[i].y || a.width !== old[i].width || a.kind !== old[i].kind ||
        a.title !== old[i].title)) items.set(next)
      if (missing && attempt < RETRY.length && !again)
        again = setTimeout(() => { again = undefined; measure(attempt + 1) }, RETRY[attempt])
    })
  }
  cleanup(editor.on('update', () => measure()))
  cleanup(() => { gone = true; cancelAnimationFrame(frame); frame = 0; clearTimeout(again) })
  measure()
  const layer = <Each of={items()} key="index">{(a, i) => {
    const tone = () => alertTone(a().kind, look())
    const label = () => a().title || t(alertMeta[a().kind].zh, alertMeta[a().kind].en)
    const size = () => Math.max(12, Math.round(prefs().fontSize * 0.9))
    const iconSize = () => Math.max(13, Math.round(prefs().fontSize * 0.88))
    const dimmed = () => w.focus() && !w.reading() &&
      !(caret() != null && caret()! >= a().pos && caret()! <= a().end)
    return <View testID={`alert-header-${i()}`}
      style={{ position: 'absolute', left: a().x + 16, top: a().y + 10, width: Math.max(0, a().width - 32),
        opacity: dimmed() ? 0.38 : 1, pointerEvents: 'none' }}
      class="flex-row items-center gap-1.5">
      <Image testID={`alert-icon-${i()}`} src={icons[alertIcons[a().kind]]}
        style={{ width: iconSize(), height: iconSize(), tintColor: tone().icon }} class="shrink-0" />
      <Text testID={`alert-title-${i()}`} class="flex-1 font-semibold line-clamp-1"
        style={{ fontSize: size(), lineHeight: Math.round(prefs().fontSize * 1.3), color: tone().title,
          fontFamily: bodyFont() }}>{label()}</Text>
    </View>
  }}</Each>
  return { layer, measure }
}
// The code of a document is colored where its index finds code blocks, and each block wears a badge with its
// language and a button that copies the code. Both follow the index, rebuilt a moment after the text changes:
// colors that are set move with the text on their own. Only the code in and around the view is colored, the
// nearest first, and what scrolls into view is colored once the scrolling rests. The badges are measured again
// whenever the laid-out document changes size.
function useCode(editor: Session, runs: () => Run[] | undefined, caret: () => number | undefined,
  refocus: () => void, scrollTop: () => number) {
  const paint = createHighlighter(undefined, () => look() === 'kami'), badges = signal<Badge[]>([]), copied = signal(-1)
  const hovered = signal(-1), overBadge = signal(-1), overLang = signal(-1)
  const typingPos = signal(-1), focusedPos = signal(-1), autoFocusPos = signal(-1)
  holdKeys(() => focusedPos() !== -1)
  effect(() => { if (w.focus() || w.reading()) { typingPos.set(-1); focusedPos.set(-1); autoFocusPos.set(-1) } })
  let frame = 0, hoverFrame = 0, timer: ReturnType<typeof setTimeout> | undefined, rest: ReturnType<typeof setTimeout> | undefined
  let last: Run[] = [], behind = false, view = { top: 0, height: 900 }, shown: RichDecoration[] = [], gone = false
  let found: Run[] | undefined, pointer: Point | undefined
  const rect = (run: Run) => { if (gone || !alive(editor) || run.pos < 1) return null
    try { return editor.nodeRect(run.pos - 1) as Box | null } catch { return null } }
  function hit() {
    if (!pointer || !badges().length || gone || !alive(editor)) {
      if (hovered() !== -1) hovered.set(-1); return }
    const top = view.top - 64, bottom = view.top + view.height + 64
    let next = -1
    for (const b of badges()) {
      if (b.y + b.height < top || b.y > bottom) continue
      try { const r = editor.pageNodeRect(b.pos - 1) as Box | null
        if (r && pointer.x >= r.x && pointer.x <= r.x + r.width &&
          pointer.y >= r.y && pointer.y <= r.y + (r.height ?? 0)) { next = b.pos; break }
      } catch { /* Gone. */ }
    }
    if (hovered() !== next) hovered.set(next)
  }
  const checkHover = () => { if (gone) return; hoverFrame ||= requestAnimationFrame(() => { hoverFrame = 0; hit() }) }
  const move = (at: Point) => { pointer = at; checkHover() }
  const leave = () => { pointer = undefined; cancelAnimationFrame(hoverFrame); hoverFrame = 0
    if (hovered() !== -1) hovered.set(-1) }
  // Once the text changes, the places the index found are behind it until it is made again. The caret moving
  // changes nothing. The colors already set move with the text meanwhile.
  cleanup(editor.on('update', () => { behind = true }))
  function color() { if (behind || gone || !alive(editor)) return
    const top = view.top - view.height, bottom = view.top + 2 * view.height, middle = view.top + view.height / 2
    const near: (Part & { distance: number })[] = []
    for (const run of last) { const box = rect(run), y = box?.y ?? 0, h = box?.height ?? 0
      if (!box || y > bottom || y + h < top) continue
      const part: Part & { distance: number } = { ...run, distance: Math.max(0, y - middle, middle - y - h) }
      // A block taller than the reach is colored in its lines near the view.
      if (h > bottom - top) { const starts = [0]
        for (let i = run.text.indexOf('\n'); i >= 0; i = run.text.indexOf('\n', i + 1)) starts.push(i + 1)
        const line = (at: number) => Math.min(starts.length, Math.max(0, Math.floor(starts.length * (at - y) / h)))
        part.from = starts[line(top)] ?? 0; part.to = starts[line(bottom) + 1] ?? run.text.length }
      near.push(part) }
    const next = paint(near.sort((a, b) => a.distance - b.distance))
    if (next.length === shown.length && next.every((d, i) => d.from === shown[i].from && d.to === shown[i].to &&
      d.attrs?.class === shown[i].attrs?.class)) return
    if (decorate(editor, 'code-highlight', next)) shown = next
  }
  // A block laid out late has no box yet, or one without width: the host reports them a moment after the
  // document first shows, or after the sidebar moves it. The badges are asked for again twice, then given up on.
  const RETRY = [120, 350]
  let again: ReturnType<typeof setTimeout> | undefined
  const measure = (attempt = 0) => { if (gone) return
    if (attempt === 0) { clearTimeout(again); again = undefined }
    frame ||= requestAnimationFrame(() => { const list: Badge[] = []; frame = 0
    if (gone || !alive(editor)) return
    const wanted = last.slice(0, 200); let missing = false
    for (const run of wanted) { const box = rect(run)
      if (box && box.width > 0) list.push({ pos: run.pos, end: run.pos + run.text.length, x: box.x, y: box.y,
        width: box.width, height: box.height ?? 0, label: languageLabel(run.language), language: run.language ?? '' })
      else missing = true
    }; const old = badges()
    if (list.length !== old.length || list.some((b, i) => b.pos !== old[i].pos || b.x !== old[i].x ||
      b.y !== old[i].y || b.width !== old[i].width || b.height !== old[i].height || b.label !== old[i].label ||
      b.language !== old[i].language)) badges.set(list)
    if (pointer) checkHover(); color()
    if (missing && attempt < RETRY.length && !again)
      again = setTimeout(() => { again = undefined; measure(attempt + 1) }, RETRY[attempt]) }) }
  const scrolled = (top: number, height: number) => { view = { top, height: height || view.height }
    if (pointer) checkHover(); clearTimeout(rest); if (!gone) rest = setTimeout(color, 120) }
  // Only an index made anew brings the places up to the text. A theme switched while the text is ahead of its
  // index paints again with what it has once the index catches up, never with places from the older text.
  effect(() => { const all = runs(), list = all?.filter(run => run.code) ?? []; look(); untracked(() => {
    if (all !== found) { found = all; last = list; behind = false }; color(); measure() }) })
  cleanup(() => { gone = true; cancelAnimationFrame(frame); frame = 0; cancelAnimationFrame(hoverFrame); hoverFrame = 0
    clearTimeout(timer); clearTimeout(rest); clearTimeout(again) })
  // What is copied is the block's code as it is now, which the badge was measured for.
  async function copy(pos: number) { let code: string | undefined; if (gone || !alive(editor)) return
    try { const at = editor.resolve(pos) as { parent: string; start: number; end: number }
      if (at.parent === 'codeBlock') code = editor.textBetween(at.start, at.end) } catch { /* Gone. */ }
    if (code == null) return; await w.copy(code); copied.set(pos); clearTimeout(timer)
    timer = setTimeout(() => copied.set(-1), 1500)
  } // Top-right copy buttons reveal smoothly on hover/copy; bottom-right language chips show a quiet passive label
  // at rest for tagged blocks and smoothly transition into the interactive editable chip on hover or caret entry.
  // Compact single-line blocks (height < 60) align copy and language side-by-side vertically centered so they never
  // overlap; multi-line blocks pin the icon-only copy badge sticky inside the visible upper-right corner while keeping
  // language at bottom-right.
  const layer = <If when={!w.focus() || w.reading()}>
    <Each of={badges()} key="index">{(b, i) => {
      const compact = () => b().height < 60
      const showCopy = () => hovered() === b().pos || overBadge() === b().pos || overLang() === b().pos || copied() === b().pos
      const maxBadgeTop = () => Math.max(6, b().height - (w.reading() ? 30 : 58))
      const badgeTop = () => Math.min(maxBadgeTop(), Math.max(6, scrollTop() + 6 - b().y))
      return <View style={{ position: 'absolute', left: b().x, top: b().y, width: b().width, height: b().height,
        pointerEvents: 'box-none' }}
        class={compact() ? 'flex-row items-center justify-end gap-1.5 pr-2' : 'flex-col items-end justify-end py-1.5 pr-2'}>
        <View testID={`code-badge-${i()}`} onMouseEnter={() => overBadge.set(b().pos)}
          onMouseLeave={() => { if (overBadge() === b().pos) overBadge.set(-1) }}
          style={{ ...(compact() ? {} : { position: 'absolute', right: 8, top: badgeTop() }), backdropFilter: 'blur(10px)' }}
          class={`h-6 flex-row items-center rounded-lg border border-border/50 bg-background/80 shadow-sm
            transition duration-[180ms] motion-reduce:transition-none focus-within:opacity-100
            focus-within:scale-100 focus-within:translate-y-0 ${showCopy() ?
            'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-95 -translate-y-0.5'}`}>
          <View testID={`code-copy-${i()}`} role="button" accessibilityLabel={copied() === b().pos ?
            t('已复制', 'Copied') : t('复制代码', 'Copy code')} tooltip={tip(copied() === b().pos ? t('已复制', 'Copied') :
            t('复制代码', 'Copy code'))} onPress={() => w.invoke(() => copy(b().pos))}
            class={`group h-6 cursor-pointer flex-row items-center justify-center rounded-lg px-1.5
              transition duration-[130ms] motion-reduce:transition-none hover:bg-accent active:scale-[0.94] ${ring}`}>
            {/* The copy icon gives way to a check as one fades and shrinks while the other grows in. */}
            <View class="size-3.5">
              <Image src={icons.copy} class={`absolute size-3.5 tint-muted-foreground group-hover:tint-foreground
                transition duration-[180ms] motion-reduce:transition-none ${copied() === b().pos ?
                'scale-50 opacity-0' : 'scale-100 opacity-100'}`} />
              <Image src={icons.check} class={`absolute size-3.5 tint-primary transition duration-[180ms]
                motion-reduce:transition-none ${copied() === b().pos ? 'scale-100 opacity-100' :
                'scale-50 opacity-0'}`} />
            </View>
          </View>
        </View>
        <If when={!w.reading()}>
          <CodeLanguage badge={b} index={i} editor={editor} caret={caret} hovered={hovered} overLang={overLang}
            typingPos={typingPos} focusedPos={focusedPos} autoFocusPos={autoFocusPos} refocus={refocus} />
        </If>
      </View>
    }}</Each>
  </If>; return { layer, measure, scrolled, move, leave }
}
function langWidth(text: string, focused: boolean) {
  const shown = text || t('语言', 'language')
  const measured = Math.ceil(measure(shown, { size: 11, mono: true }))
  if (focused) return Math.max(96, Math.min(132, measured + 16))
  return Math.max(20, Math.min(112, measured + (text ? 6 : 8)))
}
// The language of a code block at its lower right corner: at rest a tagged block wears a quiet low-contrast label;
// hovering or moving the caret into the block transitions smoothly into the interactive chip (keeping
// `testID="code-language"` mounted only while caret is in the block or input is focused, and absent in Focus/Reading
// modes). Focusing animates the chip smoothly to editing width and opens matches in `Grow` (`menuMotion` + `lingers`).
function CodeLanguage(p: { badge: () => Badge; index: () => number; editor: Session; caret: () => number | undefined
  hovered: () => number; overLang: Signal<number>; typingPos: Signal<number>; focusedPos: Signal<number>
  autoFocusPos: Signal<number>; refocus: () => void }) {
  const value = signal(untracked(p.badge).language), focused = signal(false), activeIdx = signal(0)
  const chip = signal<ViewRef | undefined>(undefined), listUp = signal(true)
  let timer: ReturnType<typeof setTimeout> | undefined, leave: ReturnType<typeof setTimeout> | undefined
  let pos = untracked(p.badge).pos, initial = untracked(p.badge).language
  const caretIn = () => { const head = p.caret(), b = p.badge(); return head != null && b.pos <= head && head <= b.end }
  const active = () => caretIn() || p.typingPos() === p.badge().pos
  const hot = () => p.hovered() === p.badge().pos || p.overLang() === p.badge().pos
  const hasLang = () => !!p.badge().language.trim()
  const visible = () => hasLang() || active() || hot()
  cleanup(() => { clearTimeout(timer); clearTimeout(leave)
    if (untracked(p.focusedPos) === pos) p.focusedPos.set(-1)
    if (untracked(p.typingPos) === pos) p.typingPos.set(-1)
    if (untracked(p.overLang) === pos) p.overLang.set(-1) })
  effect(() => { const b = p.badge(); untracked(() => {
    if (b.pos !== pos || !focused()) {
      const old = pos; pos = b.pos; initial = b.language; value.set(b.language)
      if (old !== pos && p.focusedPos() === old) p.focusedPos.set(-1)
    } }) })
  { let wasFocused = false
    effect(() => { const now = focused(); if (now === wasFocused) return; wasFocused = now
      if (!untracked(reduceMotion)) chip()?.animateLayout(steady) }) }
  const matches = computed(() => focused() ? languageMatches(value()) : [])
  const openList = () => matches().length > 0
  const keptList = lingers(() => openList() ? matches() : undefined, SHUTS)
  const lastList = signal<string[]>([])
  effect(() => { const now = keptList(); if (now) lastList.set(now) })
  effect(() => { matches(); activeIdx.set(0) })
  function commit(next = value()) { clearTimeout(timer); const lang = next.trim(), at = p.badge().pos - 1
    if (!alive(p.editor) || at < 0) return
    try { const node = p.editor.nodeAt(at)
      if (node?.type === 'codeBlock' && String(node.attrs?.language ?? '') !== lang)
        p.editor.run(setNodeAttribute(at, 'language', lang)) } catch { /* The block is gone. */ } }
  function close(save = true, picked?: string) {
    clearTimeout(leave); clearTimeout(timer)
    if (save) commit(picked ?? value())
    else { value.set(initial); commit(initial) }
    focused.set(false)
    if (untracked(p.focusedPos) === pos) p.focusedPos.set(-1)
    if (untracked(p.typingPos) === pos) p.typingPos.set(-1)
    p.refocus()
  }
  effect(() => {
    if (!focused()) return
    const opts = { scope: 'app' as const, when: 'always' as const, overFocused: true }
    return keymap.bind({
      escape: () => close(false),
      down: () => { const list = matches(); if (list.length) activeIdx.update(i => (i + 1) % list.length) },
      up: () => { const list = matches(); if (list.length) activeIdx.update(i => (i - 1 + list.length) % list.length) },
    }, opts)
  })
  const tall = () => lastList().length * 24 + 10
  return <View style={{ pointerEvents: 'box-none' }}>
    <If when={keptList() && chip()}>
      <Overlay anchor={chip()!} placement="top" align="end" offset={4} margin={8} closing={!openList()}
        style={through(() => !openList())} onPosition={({ placement }) => listUp.set(placement === 'top')}
        onCancel={() => close(false)}>
        <Grow id="code-language-list" class={card} wide={148} tall={tall} rows={lastList} up={listUp}
          right={() => true} leaving={() => !openList()}>
          <View role="listbox" class="p-1">
            <View class={`absolute left-1 right-1 top-1 h-6 rounded-md bg-accent ${glide}`}
              style={{ translate: [0, activeIdx() * 24], pointerEvents: 'none' }} />
            <Each of={lastList()}>{(id, i) => <View testID={'code-language-' + id()} role="option"
              focusable={false} accessibilityLabel={id()} accessibilityState={{ selected: activeIdx() === i() }}
              onMouseEnter={() => activeIdx.set(i())}
              onTouchStart={() => clearTimeout(leave)}
              onPress={() => { value.set(id()); close(true, id()) }}
              class="h-6 cursor-pointer flex-row items-center justify-between rounded-md px-2">
              <Text class="text-[12px] text-foreground" style={{ fontFamily: mono }}>{id()}</Text>
            </View>}</Each>
          </View>
        </Grow>
      </Overlay>
    </If>
    <View ref={node => chip.set(node)}
      onMouseEnter={() => p.overLang.set(p.badge().pos)}
      onMouseLeave={() => { if (p.overLang() === p.badge().pos) p.overLang.set(-1) }}
      style={{ ...(active() || hot() ? { backdropFilter: 'blur(10px)' } : {}),
        pointerEvents: visible() ? 'auto' : 'none' }}
      class={`h-[22px] flex-row items-center rounded-md border px-1.5 transition duration-[180ms]
        motion-reduce:transition-none ${!visible() ? 'opacity-0 translate-y-0.5 border-transparent bg-transparent' :
        focused() ? 'opacity-100 translate-y-0 border-primary/45 bg-background/95 shadow-sm' :
        active() ? 'opacity-100 translate-y-0 border-border/60 bg-background/80 hover:border-border' :
        hot() ? 'opacity-100 translate-y-0 border-border/55 bg-background/80 hover:border-border' :
        'opacity-100 translate-y-0 border-transparent bg-transparent'}`}>
      <If when={active()} else={<View role="button" focusable={false}
        accessibilityLabel={p.badge().language ? t('代码语言：', 'Code language: ') + p.badge().language :
          t('设置代码语言', 'Set code language')}
        onPress={() => { if (visible()) { const at = p.badge().pos; p.autoFocusPos.set(at); p.typingPos.set(at) } }}
        class="h-5 cursor-pointer flex-row items-center">
        <Text testID={`code-lang-label-${p.index()}`} style={{ fontFamily: mono }}
          class={`text-[11px] leading-5 transition duration-[180ms] motion-reduce:transition-none ${hot() ?
            hasLang() ? 'text-muted-foreground' : 'text-muted-foreground/70' : 'text-muted-foreground/55'}`}>
          {p.badge().language || (hot() ? t('语言', 'language') : '')}</Text>
      </View>}>{() => {
        const auto = untracked(p.autoFocusPos) === untracked(p.badge).pos
        if (auto) p.autoFocusPos.set(-1)
        cleanup(() => { clearTimeout(leave); clearTimeout(timer)
          if (untracked(focused)) focused.set(false)
          if (untracked(p.focusedPos) === pos) p.focusedPos.set(-1) })
        return <Input testID="code-language" autoFocus={auto} value={value()} placeholder={t('语言', 'language')}
          autoCorrect={false} autoCapitalize="none" accessibilityLabel={t('代码语言', 'Code language')}
          onFocus={() => { clearTimeout(leave); const b = p.badge()
            if (!focused()) { initial = b.language; value.set(b.language) }
            focused.set(true); p.focusedPos.set(b.pos); p.typingPos.set(b.pos) }}
          onBlur={() => { if (!focused()) return; clearTimeout(leave)
            leave = setTimeout(() => { if (!focused()) return; commit(); focused.set(false)
              if (untracked(p.focusedPos) === pos) p.focusedPos.set(-1)
              if (untracked(p.typingPos) === pos) p.typingPos.set(-1) }, 120) }}
          onChange={e => { value.set(e.value); clearTimeout(timer)
            if (languageKnown(e.value)) timer = setTimeout(() => commit(e.value), 400) }}
          onSubmit={() => { const list = matches(), picked = list[activeIdx()]
            close(true, picked && (activeIdx() > 0 || value() && !languageKnown(value())) ? picked : value()) }}
          style={{ width: langWidth(value(), focused()), fontFamily: mono }}
          class={`h-5 ${focused() ? 'text-foreground' : 'text-muted-foreground'} bg-transparent
            text-left text-[11px] focus:ring-0 focus:border-transparent`} />
      }}</If>
    </View>
  </View>
} // A `/` at the start of a line offers blocks under the caret, filtered by what follows it. The arrows walk
// them and Return puts the chosen one in; Escape, a space or nothing matching leaves the text as typed. The
// list stays away from code, tables and what an input method is still composing.
function useSlash(tab: Doc, view: Mode & { kind: 'rich' }, quiet: () => boolean) {
  // The keys the list has seen. It counts from the moment it opens: a key before that, such as the Return that
  // chose a block which an undo then took back, is not pressed again.
  const editor = view.doc.editor, at = signal(0), refs = new Map<string, ViewRef>(); let seen = -1
  const list = computed(() => { const s = w.slash(); return s ? slashMatches(s.query) : [] })
  function choose(id?: string) { const s = w.slash(); if (!id || !s) return
    w.slash.set(undefined); w.invoke(() => insertBlock(w, id, s)) }
  function show(i: number) { at.set(i)
    refs.get(list()[i]?.id)?.reveal({ vertical: 'nearest', horizontal: 'nearest', animated: false })
  } function follow() { if (tab.closed || view !== tab.view() || w.active() !== tab) return
    const s = editor.suggestion('slash'), usable = !!s?.active && !editor.composing && !tab.composing &&
      !editor.isActive('codeBlock') && !editor.isActive('table') && ownLine(editor, s!.range.from)
    const found = usable ? slashMatches(s!.query ?? '') : [], open = found.length > 0
    if (s?.active && s.open !== open) try { editor.run(setSuggestionOpen(open, 'slash')) } catch { /* Gone. */ }
    if (!open) { seen = -1; if (w.slash()) w.slash.set(undefined); return }
    const next = { query: s!.query ?? '', from: s!.range.from, to: s!.range.to }, last = w.slash()
    if (last?.query !== next.query) at.set(0)
    if (last?.query !== next.query || last.from !== next.from || last.to !== next.to) w.slash.set(next)
    if (seen < 0 || s!.keyCount < seen) seen = s!.keyCount; if (s!.keyCount === seen) return; seen = s!.keyCount
    if (s!.lastKey === 'ArrowDown' || s!.lastKey === 'ArrowUp')
      show((at() + (s!.lastKey === 'ArrowDown' ? 1 : -1) + found.length) % found.length)
    else if (s!.lastKey === 'Enter') choose(found[Math.min(at(), found.length - 1)]?.id)
  } cleanup(editor.on('transaction', follow)); cleanup(() => { if (w.slash()) w.slash.set(undefined) })
  // The list hangs under the slash itself, so it stays where it is while its query is typed, and above the line where
  // there is no room below. What still matches moves up to its place, and the list goes with what it showed last.
  const shown = () => quiet() && list().length > 0, up = signal(false), spot = signal<Box | undefined>()
  const kept = lingers(() => shown() ? list() : undefined, 100), last = signal<ReturnType<typeof slashMatches>>([])
  effect(() => { const now = kept(); if (now) last.set(now) })
  const tall = () => Math.min(last().length * 32 + 8, 296) + 2
  function place() { const s = w.slash(); if (!s || !alive(editor)) return; try {
    const now = editor.coordsAtPos(s.from + 1) as Box | null, page = editor.pageCoordsAtPos(s.from + 1) as Box | null
    if (!now) return; const old = spot()
    if (!old && page) { const below = windowSize().height - page.y - (page.height ?? 0)
      up.set(below < tall() + 14 && page.y > below) }
    if (!old || old.x !== now.x || old.y !== now.y || old.height !== now.height) spot.set(now) } catch { /* Gone. */ } }
  // Where the slash is, is known a frame after it was typed.
  { let frame = 0; cleanup(() => cancelAnimationFrame(frame))
    effect(() => { if (shown()) { cancelAnimationFrame(frame); frame = requestAnimationFrame(place) } })
    effect(() => { if (!kept()) spot.set(undefined) }) }
  const layer = <If when={kept() && spot()}>{() => { const line = signal<ViewRef | undefined>(undefined)
    return [<View ref={node => { line.set(node) }} style={{ position: 'absolute', left: spot()!.x, top: spot()!.y, width: 0,
      height: spot()!.height, pointerEvents: 'none' }} />, <If when={line()}>
      <Overlay anchor={line()!} placement={up() ? 'top' : 'bottom'} offset={6} closing={!shown()}
        style={through(() => !shown())} onPosition={e => up.set(e.placement === 'top')}>
        <Grow id="slash-menu" role="menu" label={t('插入块', 'Insert Block')} class={card} wide={248} tall={tall}
          rows={last} up={up} from={{ width: 248, height: 42 }} leaving={() => !shown()}>
          <Scroll class="flex-1" contentClass="p-1" smoothWheel>
            <View class={`absolute left-1 right-1 top-1 h-8 rounded-lg bg-accent ${glide}`}
              style={{ translate: [0, at() * 32], pointerEvents: 'none' }} />
            <Each of={last()}>{(b, i) => <View testID={'slash-' + b().id} ref={node => { refs.set(b().id, node) }}
              role="menuitem" accessibilityLabel={t(b().zh, b().en)} accessibilityState={{ selected: at() === i() }}
              focusable={false} onPress={() => choose(b().id)} onMouseEnter={() => at.set(i())}
              class="h-8 cursor-pointer flex-row items-center gap-2.5 rounded-lg px-1.5">
              <View class="size-6 items-center justify-center rounded-md border border-border bg-background">
                <Image src={icons[b().icon]} class="size-3.5 tint-muted-foreground" />
              </View>
              <Text class="flex-1 text-[13px] text-foreground line-clamp-1">{t(b().zh, b().en)}</Text>
            </View>}</Each>
          </Scroll>
        </Grow>
      </Overlay></If>] }}</If>
  return { layer, place }
} // The link of the character under a press or the pointer, if any. The place told is the one nearest, on either side of
// the character, and the start of the next line where a line ends.
function linkAt(editor: Session, page: Point) { if (!alive(editor)) return
  try { const near = editor.posAtPageCoords(page), box = near == null ? null : editor.pageCoordsAtPos(near) as Box | null
    if (near == null || !box) return; const pos = page.x < box.x || page.y < box.y ? near - 1 : near
    const { marks } = (editor.nodeAt(pos) ?? {}) as { marks?: { type: string; attrs?: { href?: unknown } }[] }
    const href = marks?.find(mark => mark.type === 'link')?.attrs?.href
    if (typeof href === 'string' && href.trim()) return { href, pos }
  } catch { /* Outside the document. */ }
}; const hrefAt = (editor: Session, page: Point) => linkAt(editor, page)?.href
// True when every cell in a table holds only whitespace and no inline media/formulas/footnotes.
function isTableEmpty(node: RichNodeJSON | null | undefined): boolean {
  if (!node) return false
  const walk = (n: RichNodeJSON): boolean => {
    if (n.text != null) return !n.text.trim()
    if (n.type === 'image' || n.type === 'mathInline' || n.type === 'footnoteRef') return false
    return (n.content ?? []).every(walk)
  }
  return walk(node)
}
// While the caret is in a table, a quiet bar rests above its right end: a row, a column, how the column's text
// lines up, and a safe inline two-step delete for non-empty tables. A right press in a cell opens its menu.
function useTableBar(editor: Session, refocus: () => void, scrollTop: () => number) {
  const box = signal<{ x: number; y: number; width: number; height: number } | undefined>(), align = signal('left')
  const armed = signal(false)
  let tablePos = -1, armedCaret = '', armedAt = 0, confirmFocused = false
  let armTimer: ReturnType<typeof setTimeout> | undefined
  let leaveTimer: ReturnType<typeof setTimeout> | undefined
  let blurTimer: ReturnType<typeof setTimeout> | undefined
  function disarm() {
    clearTimeout(armTimer); armTimer = undefined
    clearTimeout(leaveTimer); leaveTimer = undefined
    clearTimeout(blurTimer); blurTimer = undefined
    confirmFocused = false
    if (untracked(armed)) armed.set(false)
  }
  cleanup(disarm)
  const caretKey = () => {
    if (!alive(editor)) return ''
    const { anchor = 0, head = 0 } = editor.selection
    return `${tablePos}:${anchor}:${head}`
  }
  effect(() => {
    if (!armed()) return
    return keymap.bind('escape', disarm, { scope: 'app', when: 'always', overFocused: true })
  })
  effect(() => {
    if (w.focus() || w.reading() || w.panel() || w.menuState() || w.settings() || w.renaming()) disarm()
  })
  { let wasEditing = untracked(w.editing)
    effect(() => {
      const ed = w.editing()
      if (!ed && wasEditing && untracked(armed) && !confirmFocused && Date.now() - armedAt > 120) {
        clearTimeout(blurTimer)
        blurTimer = setTimeout(() => { if (!confirmFocused && !untracked(w.editing)) disarm() }, 120)
      } else if (ed) { clearTimeout(blurTimer); blurTimer = undefined }
      wasEditing = ed
    }) }
  cleanup(editor.on('transaction', value => {
    const tr = value as { docChanged?: boolean }
    if (!untracked(armed)) return
    if (tr.docChanged || caretKey() !== armedCaret) disarm()
  }))
  function activeTable() {
    if (!alive(editor)) return null
    try {
      const found = editor.findParentNode('table') as { pos: number; node?: RichNodeJSON } | null
      if (!found) return null
      return { pos: found.pos, node: found.node ?? (editor.nodeAt(found.pos) as RichNodeJSON | null) }
    } catch { return null }
  }
  function place() { let next: { x: number; y: number; width: number; height: number } | undefined, nextPos = -1
    if (alive(editor)) try { const found = editor.findParentNode('table') as { pos: number } | null
      const rect = found ? editor.nodeRect(found.pos) as Box | null : null
      if (found && rect) { nextPos = found.pos; next = { x: rect.x, y: rect.y, width: rect.width, height: rect.height ?? 0 } }
    } catch { /* Gone. */ }
    if (nextPos !== tablePos) { tablePos = nextPos; disarm() }
    const old = box(); if (!next) { if (old) box.set(undefined); return }; align.set(w.alignment())
    if (!old || old.x !== next.x || old.y !== next.y || old.width !== next.width || old.height !== next.height)
      box.set(next) }
  function performDelete() {
    disarm()
    if (!alive(editor)) return
    const ok = editor.run(chain([setMeta('closeHistory$', true), deleteTable()]))
    refocus(); requestAnimationFrame(place)
    if (ok) {
      w.notify(t('已删除表格', 'Table deleted'), false, {
        label: t('撤销', 'Undo'),
        run: () => {
          w.toast.set(undefined)
          if (w.active().editor() === editor && alive(editor)) {
            editor.run(undoCommand()); refocus(); requestAnimationFrame(place)
          } else w.perform('undo')
        },
      }, 5000)
    }
  }
  function requestDelete() {
    const found = activeTable(); if (!found) return
    if (isTableEmpty(found.node)) return performDelete()
    clearTimeout(leaveTimer); leaveTimer = undefined
    clearTimeout(blurTimer); blurTimer = undefined
    clearTimeout(armTimer)
    armedCaret = caretKey(); armedAt = Date.now(); armed.set(true)
    refocus()
    armTimer = setTimeout(disarm, 3000)
  }
  const Button = (p: { id: string; icon: IconName; label: string; text?: string; on?: boolean }) =>
    <View testID={'table-' + p.id} role="button" accessibilityLabel={p.label} tooltip={tip(p.label)}
      accessibilityState={{ selected: !!p.on }}
      onPress={() => { disarm(); run(w, p.id); refocus(); requestAnimationFrame(place) }}
      class={`h-6 cursor-pointer flex-row items-center gap-1 rounded-md px-1.5 hover:bg-accent
        ${p.on ? 'bg-accent' : ''} ${ring}`}>
      <Image src={icons[p.icon]} class="size-3.5 tint-muted-foreground" />
      <If when={p.text}><Text class="text-[11px] text-muted-foreground">{p.text}</Text></If>
    </View>
  // Keep vertical clearance above the table (36px -> >=6px gap above top border) and clamp sticky inside the
  // visible top of tall tables so actions stay reachable while editing lower rows.
  const lastBox = signal<{ x: number; y: number; width: number; height: number } | undefined>()
  effect(() => { const b = box(); if (b) lastBox.set(b) })
  const shown = () => !w.focus() && !w.reading() ? box() : undefined
  const kept = lingers(shown, POPOVER_EXIT)
  const curBox = () => box() ?? lastBox()
  let barNode: ViewRef | undefined, wasArmed = false
  effect(() => { const now = armed(); if (now === wasArmed) return; wasArmed = now
    if (!untracked(reduceMotion)) barNode?.animateLayout(steady) })
  const barTop = () => {
    const b = curBox()!, natural = b.y - 36, minTop = scrollTop() + 6
    const maxTop = b.height > 36 ? b.y + b.height - 34 : natural
    return Math.min(Math.max(natural, maxTop), Math.max(natural, minTop))
  }
  const sticky = () => { const b = curBox(); return !!b && barTop() > b.y - 36 + 0.5 }
  const bar = <If when={kept() && curBox()}>{() => <View class="flex-row justify-end"
    style={{ position: 'absolute', left: curBox()!.x, top: barTop(), width: curBox()!.width,
      pointerEvents: 'box-none' }}>
    <Rise leaving={() => !shown()} up={() => true} class="flex-row">
      <View testID="table-bar" ref={node => { barNode = node }} role="toolbar" accessibilityLabel={t('表格', 'Table')}
        style={{ backdropFilter: 'blur(12px)' }}
        onMouseEnter={() => { clearTimeout(leaveTimer); leaveTimer = undefined }}
        onMouseLeave={() => { if (untracked(armed)) { clearTimeout(leaveTimer); leaveTimer = setTimeout(disarm, 180) } }}
        class={`flex-row items-center gap-0.5 rounded-lg border p-0.5 transition duration-150
          motion-reduce:transition-none hover:opacity-100 ${sticky() ?
          'border-border bg-background/95 opacity-95 shadow-md' :
          'border-border/75 bg-background/90 opacity-85 shadow-sm'} ${armed() ? 'opacity-100' : ''}`}>
        <Button id="addRowAfter" icon="plus" text={t('行', 'Row')} label={t('在下方插入行', 'Insert Row Below')} />
        <Button id="addColumnAfter" icon="plus" text={t('列', 'Column')} label={t('在右侧插入列', 'Insert Column Right')} />
        <View class="mx-0.5 h-3.5 w-px bg-border" />
        <Button id="alignLeft" icon="alignLeft" label={t('左对齐', 'Align Left')} on={align() === 'left'} />
        <Button id="alignCenter" icon="alignCenter" label={t('居中', 'Align Center')} on={align() === 'center'} />
        <Button id="alignRight" icon="alignRight" label={t('右对齐', 'Align Right')} on={align() === 'right'} />
        <View class="mx-0.5 h-3.5 w-px bg-border" />
        <If when={armed()} else={<View testID="table-deleteTable" role="button"
          accessibilityLabel={t('删除表格', 'Delete Table')} tooltip={tip(t('删除表格', 'Delete Table'))}
          onPress={requestDelete}
          class={`h-6 cursor-pointer flex-row items-center gap-1 rounded-md px-1.5 hover:bg-accent ${ring}`}>
          <Image src={icons.trash} class="size-3.5 tint-muted-foreground" />
        </View>}>
          <View testID="table-delete-confirm" role="button"
            accessibilityLabel={t('确认删除表格', 'Confirm Delete Table')}
            onTouchStart={() => { clearTimeout(blurTimer); blurTimer = undefined; confirmFocused = true }}
            onFocus={() => { clearTimeout(blurTimer); blurTimer = undefined; confirmFocused = true }}
            onBlur={() => { confirmFocused = false
              if (untracked(armed)) { clearTimeout(blurTimer); blurTimer = setTimeout(disarm, 120) } }}
            onPress={performDelete}
            class={`h-6 cursor-pointer flex-row items-center gap-1 rounded-md border border-destructive/30
              bg-destructive/12 px-2 hover:bg-destructive/20 ${glide} ${ring}`}>
            <Image src={icons.trash} class="size-3 tint-destructive" />
            <Text class="text-[11px] font-medium text-destructive">{t('确认删除', 'Confirm')}</Text>
          </View>
        </If>
      </View>
    </Rise>
  </View>}</If>; return { bar, place }
}
// How long a caret that only moved, and a selection, rest before the page answers: with the Markdown at the caret, and
// with the tools of the selection. A button let go says that the selection is done; one still held, that it is not.
const CARET_REST = 120, SELECTION_REST = 220, RELEASE_REST = 60, HELD_REST = 700
// How long the room Typewriter Mode gives the page takes to be laid out.
const ROOM_REST = 40
// The side buttons of a mouse go back and forward, as they do in a browser.
const aside = ({ button }: AuxClickEvent) => { if (button === 'back') run(w, 'back')
  else if (button === 'forward') run(w, 'forward') }
// What is selected on the page or in the source in front, for the count.
const chosen = signal<{ view: Mode; from: number; to: number } | undefined>(undefined)
const choose = (view: Mode, a: number, b: number) =>
  chosen.set(a === b ? undefined : { view, from: Math.min(a, b), to: Math.max(a, b) })
function Surface(p: { tab: Doc; view: Mode; pane: () => Size; linkMorphing: () => boolean }) {
  const { tab, view } = p, f = w.finder, on = signal<string[]>([])
  const selected = signal(false), rested = signal(false)
  let frame = 0, probe = 0, restore = tab.offset, positioned = false, moved = 0
  let seen = false, gone = false, lastTop: number | undefined
  let wait: ReturnType<typeof setTimeout> | undefined, still: typeof wait, resting: typeof wait
  // `calm`: the caret stands where it was put, or where typing took it. `held`: the mouse draws a selection.
  let calm = true, held = false, wrote = 0, range = ''
  // The first scroll a view reports puts it where it opens: at the match it was opened for, on the text the other
  // view showed in its middle, or where it was left, never past the end of the text.
  function scrolled(y: number, content: number, height: number) { spot = { top: y, content, height }
    const [from, to] = tab.reveal ?? [], anchor = view.kind === 'rich' ? tab.anchor : undefined
    tab.reveal = undefined; if (view.kind === 'rich') tab.anchor = undefined
    if (from != null && view.ref) tab.jump(from, to, false, 'center')
    else if (anchor != null && view.kind === 'rich' && view.ref)
      restoreScroll(view.doc.editor, view.ref, anchor, () => view.extent)
    else if (restore && view.ref)
      view.ref.setScrollOffset({ x: 0, y: Math.min(restore, Math.max(0, content - height)) })
    else tab.offset = y
    const shifted = lastTop == null ? y > 1 : Math.abs(y - lastTop) >= 0.5
    lastTop = y
    // The section in sight is marked from the first place the page rests, whatever the caret did as it opened.
    if (!seen) { seen = true; if (shifted || restore || anchor != null) moved = 0 }
    restore = 0
    return shifted
  } cleanup(() => { gone = true
    cancelAnimationFrame(frame); cancelAnimationFrame(probe); view.ref = undefined
    if (untracked(chosen)?.view === view) chosen.set(undefined)
    for (const timer of [wait, still, resting]) clearTimeout(timer) })
  // The outline follows what is read: the section at the top of the view, or near its foot once the text ends
  // there. A scroll the caret made, by typing or moving it, leaves the outline on the caret's section.
  const reading = (pos: number | null | undefined) => { if (pos != null && Date.now() - moved > 400) tab.follow(pos) }
  // The keys of a page that is only read, while it has the keyboard.
  const keyed = signal(false); let spot: Extent | undefined
  const reads = (place: Place) => readerKeys({ on: () => w.reading() && keyed() && !w.held(), ref: () => view.ref,
    seen: () => spot, before: () => { cancelReach(); place.free() }, told: w.tell })
  // Once the reader scrolls, the place the page was sent to as it opened no longer says where it is.
  const freed = (place: Place) => { const { free } = place; place.free = () => { free(); tab.sent = undefined }; return place }
  // The line being read stays where it is when the text gets another width, size, leading or face.
  const keepsPlace = (place: Place) => {
    const set = () => [textIn(p.pane().width), prefs().fontSize, prefs().lineHeight, bodyFont(), monoFont()].join('|')
    let was = untracked(set)
    effect(() => { const now = set(); if (now !== was) { was = now; untracked(() => place.hold()) } }) }
  if (view.kind === 'source') { const place = freed(sourcePlace(view)); keepsPlace(place); reads(place)
    { let hadConflict = untracked(tab.conflict)
      effect(() => { const now = tab.conflict(); if (now !== hadConflict) { hadConflict = now
        untracked(() => place.hold(true)) } }) }
    let scrollPending = false
    // Where the text in the middle of the source view starts, for the page to open on, or the start of all while the
    // first line shows, and the section read.
    const middle = async () => { const range = await view.ref?.visibleRange()
      if (!range || tab.closed || view !== tab.view()) return
      const idx = tab.index(), text = view.text, follow = scrollPending; scrollPending = false
      const first = range.start.line, last = range.end.line
      const end = text.indexOf('\n', sourceOffset(text, last, 0, idx)) < 0
      view.middle = first ? sourceOffset(text, (first + last) >> 1, 0, idx) : 0
      if (follow) reading(sourceOffset(text, end ? first + Math.floor((last - first) * 0.85) : Math.min(last, first + 2), 0, idx)) }
    // The source of a page is set as the page is, in its face, size and leading, and only its code in the code face.
    // The marks of Markdown are quiet in it and a heading's words bold: read again a moment after the text changed,
    // and carried along with it by the editor until then. A plain text file is all code and has no marks.
    // Only that one names its language: an editor with one loads NSH's own colors, whatever `highlighting` says.
    const plain = tab.plain(), read = signal(view.text), size = () => prefs().fontSize - (plain ? 2 : 0)
    const drawn = computed(() => plain ? [] : sourceMarks(read(), { fontFamily: monoFont(), fontSize: size() - 2 }))
    let redraw: ReturnType<typeof setTimeout>
    cleanup(() => clearTimeout(redraw))
    return <View class="flex-1 bg-background" onAuxClick={aside} onWheel={() => { moved = 0; place.free() }}>
      <Editor testID="source" autoFocus={!w.held()} decorations={drawn()}
        accessibilityLabel={t('Markdown 源码', 'Markdown source')} defaultValue={view.text} readOnly={w.reading()}
        language={plain ? basename(tab.path()) : undefined} lineNumbers={plain} folding={false} softWrap
        autoClose={false} tabSize={2} activeLine={false} indentGuides={false}
        fontFamily={plain ? monoFont() : bodyFont()} fontSize={size()}
        lineHeight={Math.round(prefs().fontSize * (plain ? 1.5 : prefs().lineHeight))}
        styles={{ content: { ...insets(p.pane().width), paddingTop: 22, paddingBottom: 72 },
          ...(w.reading() ? { caret: { width: 0 } } : {}) }}
        scrollBeyondLastLine={false} search={f.visible() ? f.search() : undefined}
        onPaste={e => { if (!plain && !e.text) w.invoke(() => w.pasteSource(e)) }}
        onFocus={() => { w.editing.set(true); keyed.set(true) }} onBlur={() => { w.editing.set(false); keyed.set(false) }}
        onSearchChange={e => f.report(e.result)} class="flex-1" onScroll={e => {
          if (scrolled(e.offset.y, e.contentSize.height, e.size.height)) scrollPending = true
          place.settle(); clearTimeout(wait)
          wait = setTimeout(() => { place.rest?.(); w.invoke(middle) }, 90) }} ref={ref => {
          view.ref = ref; if (view.selections?.length) ref.setSelections(view.selections) }} onLayout={() => {
          if (positioned) return; positioned = true
          if (!view.selections?.length) tab.jump(tab.position, tab.position, false)
          const at = tab.anchor, starts = tab.index()?.lineStarts; tab.anchor = undefined
          if (at == null || !starts || !view.ref) return; const next = starts.findIndex(s => s > at)
          const line = (next < 0 ? starts.length : next) - 1
          view.ref.revealPosition({ line, column: at - starts[line] }, true)
        }} onChange={({ value }) => { if (view.text !== value) { moved = Date.now(); view.text = value; w.changed(tab, view) }
          if (!plain) { clearTimeout(redraw); redraw = setTimeout(() => read.set(view.text), 160) }
        }} onSelectionChange={({ selections }) => {
          const last = selections.at(-1); if (tab.closed || view !== tab.view()) return
          view.selections = selections; moved = Date.now(); if (!last) return
          const idx = tab.index()
          const [from, to] = [last.anchor, last.head].map(at => sourceOffset(view.text, at.line, at.column, idx))
          tab.select(to); choose(view, from, to); clearTimeout(still); still = setTimeout(() => place.rest?.(), 90) }} />
    </View>
  }; const rich = view, editor = rich.doc.editor
  // Smooth, interruptible rAF glide for Typewriter Mode centering: eases toward the caret's centered Y offset
  // with cubic ease-out, skips tiny <4pt deltas, respects reduceMotion(), and yields immediately on wheel/scroll/jump.
  let centerFrame = 0, centerTarget = -1, centerFrom = 0, centerSent = -1, centerStart = -1, centerDur = 0
  const stopCenter = () => { if (centerFrame) cancelAnimationFrame(centerFrame)
    centerFrame = 0; centerTarget = -1; centerSent = -1; centerStart = -1 }
  cleanup(stopCenter)
  function centerCaret(head: number) {
    const ref = rich.ref; if (gone || !ref || !alive(editor)) return stopCenter()
    const extent = rich.extent
    let box: Box | null = null
    try { box = editor.coordsAtPos(head) as Box | null } catch { /* Unmeasured or gone. */ }
    if (!box || !extent || extent.height <= 0) {
      stopCenter()
      return ref.scrollToPosition(head, { block: 'center', animated: !untracked(reduceMotion) })
    }
    const maxScroll = Math.max(0, extent.content - extent.height)
    const target = Math.max(0, Math.min(maxScroll, box.y + (box.height ?? prefs().fontSize) / 2 - extent.height / 2))
    const delta = target - extent.top
    if (Math.abs(delta) < 4) {
      if (centerFrame && Math.abs(target - centerTarget) >= 2) stopCenter()
      return
    }
    if (untracked(reduceMotion)) {
      stopCenter()
      ref.setScrollOffset({ x: 0, y: target })
      return
    }
    if (centerFrame && Math.abs(target - centerTarget) < 2) return
    stopCenter()
    centerFrom = extent.top; centerTarget = target; centerSent = extent.top
    centerStart = -1; centerDur = Math.min(220, Math.max(120, Math.round(90 + Math.abs(delta) * 0.25)))
    const tick = (now: number) => {
      centerFrame = 0
      if (gone || !rich.ref || !alive(editor) || !untracked(w.centering) || parked || gliding() || untracked(f.visible))
        return stopCenter()
      if (centerStart < 0) centerStart = now - 16
      const t = Math.min(1, Math.max(0, (now - centerStart) / centerDur))
      const eased = 1 - (1 - t) ** 3
      const next = t >= 1 ? centerTarget : centerFrom + (centerTarget - centerFrom) * eased
      centerSent = next
      rich.ref.setScrollOffset({ x: 0, y: next })
      if (t < 1) centerFrame = requestAnimationFrame(tick)
      else { centerTarget = -1; centerSent = -1; centerStart = -1 }
    }
    centerFrame = requestAnimationFrame(tick)
  }
  const inspect = () => { if (gone) return; frame ||= requestAnimationFrame(() => { frame = 0
      if (gone || !alive(editor) || tab.composing || tab.closed || view !== tab.view() || w.active() !== tab) return
      // The Markdown of the styled text the caret is in shows there, and goes when the caret leaves or the
      // finder/link editor is open. It takes room in the line, so nothing comes or goes under a mouse that selects.
      if (calm && !held) syntax.sync(!f.visible() && !w.reading() && !typedIn() && w.panel() !== 'link')
      const { head, anchor } = editor.selection; caret.set(head ?? undefined)
      inCode.set(editor.isActive('codeBlock')); if (!held) placeOver()
      // A jump from the outline glides to its heading. Centering the caret waits until it has landed.
      if (w.centering() && !parked && !gliding() && !f.visible() && head != null && head === anchor) centerCaret(head)
      else if (gliding() || !w.centering() || parked || f.visible()) stopCenter() })
  } // The caret is not brought to the middle where reading ends, until it is moved.
  let parked = false; const syntax = view.doc.syntax; let written = false
  const inCode = signal(false), selPlace = signal<'top' | 'bottom'>('top'), selShift = signal(0), scrollTop = signal(0)
  // Keep SelectionBar inside the editor pane: flip below when selecting on the top line (under the title bar), and
  // nudge horizontally so it never protrudes over the left sidebar border or right outline border.
  function positionBubble() {
    if (gone || !alive(editor)) return
    try {
      const { anchor: a = 0, head: h = 0 } = editor.selection
      const from = Math.min(a ?? 0, h ?? 0), to = Math.max(a ?? 0, h ?? 0)
      const start = editor.pageCoordsAtPos(from) as Box | null
      if (!start) { selPlace.set('top'); selShift.set(0); return }
      const end = to > from ? editor.pageCoordsAtPos(to) as Box | null : start
      const pageTop = mac ? 40 : 36
      selPlace.set(start.y - pageTop < 54 ? 'bottom' : 'top')
      const barW = 224, pageLeft = w.filesShown() ? sideWidth() : 0, winW = windowSize().width
      const pageRight = winW - (w.outlineShown() ? railWidth() : 0)
      const mid = end && Math.abs(end.y - start.y) < 4 ? (start.x + end.x) / 2 : start.x
      const left = mid - barW / 2, right = mid + barW / 2
      let shift = left < pageLeft + 8 ? pageLeft + 8 - left : right > pageRight - 8 ? pageRight - 8 - right : 0
      // Keep the padded centering wrapper strictly inside the window so GPUI does not re-clamp it back.
      if (shift > 0) shift = Math.min(shift, Math.max(0, mid - barW / 2))
      else if (shift < 0) shift = -Math.min(-shift, Math.max(0, winW - (mid + barW / 2)))
      selShift.set(Math.round(shift))
    } catch { selPlace.set('top'); selShift.set(0) }
  }
  // The tools of a selection come once it rests, and go as it changes: they never run after the pointer.
  function rest(after: number) { clearTimeout(resting); resting = setTimeout(() => { held = false; inspect()
    if (gone || !alive(editor) || !selected()) return
    const codeBlock = editor.isActive('codeBlock') || selectionInMarker(editor); if (!codeBlock) positionBubble()
    batch(() => { inCode.set(codeBlock); on.set(marks.filter(mark => editor.isActive(mark))); rested.set(true) }) }, after) }
  function select(selection: { kind: string; from?: number; to?: number; empty?: boolean }) {
    const now = selection.kind === 'text' && !selection.empty, key = now ? selection.from + ':' + selection.to : ''
    if (now && key === range) { if (rested()) on.set(marks.filter(mark => editor.isActive(mark))); return }
    range = key; batch(() => { selected.set(now); rested.set(false) })
    if (now) rest(held ? HELD_REST : SELECTION_REST); else if (!held) clearTimeout(resting)
    if (Date.now() - wrote < 30) return; calm = false
    clearTimeout(still); still = setTimeout(() => { calm = true; inspect() }, CARET_REST) }
  // Whether the mouse holds the page, as its moves and its release over the page tell it.
  function hold(on: boolean) { if (on) { held = true; if (!rested()) rest(HELD_REST) }
    else if (held) { held = false; inspect(); if (selected() && !rested()) rest(RELEASE_REST) } }
  // Showing the Markdown at the caret and putting it away again is no edit: the document stays as clean as it was,
  // and only what is counted and listed from it is read again.
  cleanup(editor.on('transaction', value => { const change = value as { origin?: string; docChanged?: boolean }
    if (change.docChanged && change.origin !== QUIET && change.origin !== OUTSIDE) written = true }))
  cleanup(editor.on('update', () => { calm = true; wrote = moved = Date.now()
    if (written) w.changed(tab, view); else tab.shifted(); written = false; inspect() }))
  effect(() => { f.visible(); inspect() })
  effect(() => { if (w.typewriter()) inspect() })
  // Text selected is counted at the window's foot, that of a page that comes back with its selection as well.
  const told = ({ kind, from, to }: { kind?: string; from: number; to: number }) =>
    kind === 'text' || kind === 'all' ? choose(view, from, to) : choose(view, 0, 0)
  { const { type, anchor = 0, head = 0 } = editor.selection
    told({ kind: type, from: anchor ?? 0, to: head ?? 0 }) }
  const caret = signal<number | undefined>(editor.selection.head ?? undefined), refocus = () => view.ref?.focus()
  const code = useCode(editor, () => view === tab.view() ? tab.index()?.runs : undefined, caret, refocus, scrollTop)
  const alerts = useAlerts(editor, caret)
  const resumedFromMorph = signal(false)
  { let wasLink = untracked(() => w.panel() === 'link'), wasMorph = untracked(p.linkMorphing)
    effect(() => {
      const inLink = w.panel() === 'link'
      if (wasLink && !inLink && alive(editor) && untracked(selected) && !held) {
        untracked(() => {
          const codeBlock = editor.isActive('codeBlock') || selectionInMarker(editor)
          if (!codeBlock) positionBubble()
          batch(() => { inCode.set(codeBlock); on.set(marks.filter(mark => editor.isActive(mark))); rested.set(true) })
        })
      }
      wasLink = inLink
    })
    effect(() => {
      const morph = p.linkMorphing()
      if (wasMorph && !morph) resumedFromMorph.set(true)
      else if (morph || !selected()) resumedFromMorph.set(false)
      wasMorph = morph
    }) }
  const quiet = () => !w.reading() && !f.visible() && !w.panel() && !w.menuState() && !w.settings()
  const bubbleShown = () => quiet() && !p.linkMorphing() && selected() && rested() && !inCode()
  const bubbleKept = lingers(() => bubbleShown() || undefined, () => p.linkMorphing() ? 0 : POPOVER_EXIT)
  const slash = useSlash(tab, view, quiet), table = useTableBar(editor, refocus, scrollTop)
  const placeOver = () => { table.place(); slash.place() }
  // The layer over the text: the code blocks' buttons, GFM alert headers, the bar of the table the caret is in, and
  // the blocks a slash offers.
  // Wrapped in a single zero-size box rather than a bare array so RichEditor's contentLayer slot holder stays a
  // single-child through-layout container from mount (avoiding an NSH 0.11.1 content-culling bug that leaves lazily
  // added absolute overlays at 0x0 on fresh file opens) while keeping the unstyled slot holder itself 0x0 so it
  // never intercepts pointer hits meant for document cards/controls below.
  const layer = <View style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, pointerEvents: 'box-none' }}>
    {alerts.layer}{code.layer}{table.bar}{slash.layer}
  </View>
  // A sidebar opening or closing changes the width of the page without always changing its height: the code
  // blocks' buttons, alert headers and the table bar are measured again once the text has settled into its new width.
  let settle: ReturnType<typeof setTimeout> | undefined, again = 0
  cleanup(() => { clearTimeout(settle); cancelAnimationFrame(again) })
  const measure = () => { if (!gone) { code.measure(); alerts.measure(); placeOver() } }
  // Now, and in the next frame: a text set in another size tells its height before it tells where its lines are.
  const remeasure = () => { measure(); again ||= requestAnimationFrame(() => { again = 0; measure() }) }
  const relayout = () => { remeasure(); clearTimeout(settle); settle = setTimeout(measure, 420) }
  // The page takes the keys once it is laid out, a turn later: NSH 0.11.0 on macOS still drops a focus given while a
  // page with a field of its own (front matter) is being put in the window, and what is typed then goes nowhere.
  function takeKeys() {
    if (!gone && view === tab.view() && w.active() === tab && !w.held() && !typedIn()) view.ref?.focus()
  }
  const place = freed(pagePlace(editor, view)); keepsPlace(place); reads(place)
  { let hadConflict = untracked(tab.conflict)
    effect(() => { const now = tab.conflict(); if (now !== hadConflict) { hadConflict = now
      untracked(() => { place.hold(true); relayout() }) } }) }
  // Typewriter Mode as it is turned on: what is on the screen stays where it is while the room above and below the page
  // comes, and the caret's line then glides to the middle.
  let settling: ReturnType<typeof setTimeout> | undefined; cleanup(() => clearTimeout(settling))
  function roll() { stopCenter(); parked = true; clearTimeout(settling); settling = setTimeout(() => { parked = false
    const { head, anchor } = alive(editor) ? editor.selection : {}
    if (gone || !w.centering() || f.visible() || head == null || head !== anchor) return
    place.free(); centerCaret(head) }, ROOM_REST) }
  // A page that is only read takes nothing in, and Typewriter Mode's room above and below it goes while it is read. What
  // is on the screen stays where it is.
  { let rolling = untracked(w.centering), locked = untracked(w.reading)
    effect(() => { const now = w.reading(), rolls = w.centering(); if (alive(editor)) editor.setEditable(!now)
      if (!rolls) stopCenter()
      if (rolls !== rolling) untracked(() => { place.hold(true); relayout() })
      if (now !== locked) { parked = rolls; inspect() } else if (rolls && !rolling) roll()
      locked = now; rolling = rolls }) }
  // A wheel or a touchpad over the page is the reader's own scroll: a jump on its way lets go at once, and its
  // later corrections do not pull the view back. The view around the editor only observes the wheel.
  return <View class="flex-1" onLayout={relayout} onWheel={() => { moved = 0; stopCenter(); place.free(); cancelReach() }} onAuxClick={aside}>
    <RichEditor testID="rich" ref={ref => { view.ref = ref }} editor={editor} autoCorrect={false}
      accessibilityLabel={t('Markdown 文档', 'Markdown document')}
      class="flex-1" styles={pageStyles(p.pane())} classes={boxes} focusMode={w.focus() && !w.reading() ? 'shallowest' : undefined}
      pasteMaxSize={PICTURE_LIMIT} scrollMargin={{ top: !f.visible() ? 22 : f.replacing() ? 98 : 64, bottom: 56 }}
      onPasteFiles={({ paste }) => w.invoke(async () => {
        if (paste.uris.length || paste.files.length) await w.drop(paste.uris, paste.files)
        if (paste.tooLarge?.length) w.pasteTooLarge()
      })}
      contentLayer={layer} onContentSizeChange={e => { remeasure()
        // Laying out more of the page changes its height with no scroll to tell of it. This is without the margins.
        const { paddingTop, paddingBottom } = ends(p.pane()), content = e.contentSize.height
        if (view.extent) view.extent = { ...view.extent, content: content + paddingTop + paddingBottom } }}
      bubbleMenuPlacement={selPlace()} bubbleMenuOffset={8}
      bubbleMenu={<If when={bubbleKept()}>
        <View style={{ pointerEvents: bubbleShown() ? 'box-none' : 'none',
          ...(selShift() > 0 ? { paddingLeft: selShift() * 2 } :
          selShift() < 0 ? { paddingRight: -selShift() * 2 } : {}) }}>
          <Rise id="selection-bar" up={() => selPlace() === 'top'} leaving={() => !bubbleShown()}
            instant={resumedFromMorph()} class={card + ' flex-row gap-0.5 p-1'}>
            {marks.map(id => id === 'link' ?
              <Tool id="do-link" icon="link" label={t('链接', 'Link')} on={on().includes('link')}
                onPress={() => w.showPanel('link')} /> :
              <Do id={id} icon={id} on={on().includes(id)} />)}
          </Rise>
        </View>
      </If>} onLayout={() => setTimeout(takeKeys, 0)}
      onFocus={() => { w.editing.set(true); keyed.set(true); inspect() }}
      onBlur={() => { w.editing.set(false); keyed.set(false)
        setTimeout(() => { if (!gone && alive(editor) && typedIn() && !editor.composing) syntax.sync(false) }, 0) }}
      onSelectionChange={({ selection }) => { if (tab.closed || view !== tab.view() || w.active() !== tab) return
        parked = false; moved = Date.now(); select(selection); tab.select(selection.head); inspect(); told(selection)
      }} onCompositionChange={({ composing }) => { tab.composing = composing; inspect() }} onScroll={e => {
        const top = e.offset.y, content = e.contentSize.height, height = e.size.height
        if (centerFrame) {
          const lo = Math.min(centerFrom, centerSent) - 3, hi = Math.max(centerFrom, centerSent) + 3
          if (top < lo || top > hi) stopCenter()
        }
        scrollTop.set(top); view.extent = { content, height, top }; place.settle()
        const scrollMoved = scrolled(top, content, height); code.scrolled(top, height)
        // Read where the page is when the frame comes, so a scroll that set it right after it opened counts.
        if (scrollMoved) probe ||= requestAnimationFrame(() => { probe = 0; const at = view.extent ?? { top, content, height }
          const end = at.top >= at.content - at.height - 48 && at.content > at.height
          if (gone || !alive(editor) || tab.closed || view !== tab.view() || centerFrame) return
          const y = at.top + (end ? at.height * 0.85 : Math.min(120, at.height * 0.3))
          const x = insets(p.pane().width).paddingLeft + 16
          let pos: number | null = null
          for (const dy of [0, 40, -40, 80]) {
            const yy = Math.max(0, y + dy)
            pos = editor.posAtCoords({ x, y: yy }) ?? editor.posAtCoords({ x: 0, y: yy })
            if (pos != null) break
          }
          reading(pos) })
      }} onMouseUp={e => { if (e.button === 'left') hold(false)
        // ⌘-click on the Mac, Ctrl-click elsewhere, follows the link under the pointer, and so does any press on a page
        // that is only read, unless it selects.
        const href = e.button === 'left' && (follows(e.modifiers) || w.reading() && !selected()) ?
          hrefAt(editor, e.pagePosition) : undefined
        if (href) w.invoke(() => w.openLink(href, e.pagePosition))
      }} onMouseMove={e => { hold(e.pressedButton === 'left')
        if (!held) code.move(e.pagePosition) }} onMouseLeave={() => code.leave()}
      onContextMenu={e => { if (!alive(editor)) return; const pos = editor.posAtPageCoords(e.pagePosition)
        if (pos == null) return
        // A right press in a table's cell puts the caret there and opens the table's menu.
        if (w.reading()) return
        try { if (!editor.findParentNode('table', pos)) return; editor.run(setTextSelection(pos)) } catch { return }
        w.showMenu({ kind: 'table', at: e.pagePosition })
      }} onTableMenu={({ bounds }) => w.reading() || w.showMenu({ kind: 'table', at: bounds })} />
  </View>
} // The document's name in the title bar, typed over in place: Return renames the file on disk, or names the
// draft for its first save; Escape leaves it as it was, and so does a name that did not change.
function TitleInput(p: { onResize?: () => void }) { const doc = w.active(), own = doc.title(), value = signal(own); let done = false
  const stem = doc.path() ? own.length - extname(own).length : own.length
  const commit = () => { if (done || !w.renaming()) return; done = true
    w.invoke(async () => { try { await w.renameActive(value()) } finally { done = false } }) }
  const width = () => Math.max(132, Math.min(380, Math.ceil(measure(value() || own, { size: 13, weight: 500 })) + 36))
  let lastW = untracked(width)
  effect(() => { const next = width(); if (next === lastW) return; lastW = next; p.onResize?.() })
  cleanup(() => { if (!w.held()) w.active().view().ref?.focus() })
  return <Input testID="doc-title-input" autoFocus autoCorrect={false} autoCapitalize="none" value={value()}
    accessibilityLabel={t('文稿名称', 'Document name')} ref={ref => ref.setSelection(0, stem)}
    onChange={e => value.set(e.value)} onSubmit={commit} onBlur={commit}
    style={{ ...shifts.page(railWidth), width: width() }}
    class="h-7 max-w-[58%] shrink rounded-lg border border-input bg-card px-2.5 text-center text-[13px]
      font-medium text-foreground" />
} // The ≡ button, which opens the menu: at the top left of the window, in the files' bar while they are shown and
// in the page's bar once they are folded away. The switch of the files goes with it: it stands at the right end of
// their bar, and beside ≡ once they are away.
function MenuButton() { let menu: ViewRef | undefined
  return <Tool plain icon="menu" id="menu" label={t('菜单', 'Menu')} on={w.menuState()?.kind === 'main'}
    view={node => { menu = node }} onPress={() => w.showMenu({ kind: 'main', at: menu! })} />
} // The capsule at the window's lower left is of glass, there to be seen at rest as well: the page shows through it
// blurred, light lies on its upper edge, a fine line runs round it and a soft shadow lifts it. It is drawn alike on
// every system.
const frost = () => { const dark = look() === 'dark'
  return { backdropFilter: 'blur(18px) saturate(1.7)', backgroundImage: dark ?
    'linear-gradient(180deg, rgba(255,255,255,0.13), rgba(255,255,255,0.03) 55%, rgba(255,255,255,0.06))' :
    'linear-gradient(180deg, rgba(255,255,255,0.75), rgba(255,255,255,0.05) 55%, rgba(255,255,255,0.35))',
  boxShadow: dark ? '0 4px 14px rgba(0,0,0,0.45), 0 1px 3px rgba(0,0,0,0.35)' :
    '0 4px 14px rgba(37,40,45,0.13), 0 1px 3px rgba(37,40,45,0.10)' } }
// Focus Mode leaves the two lower corners empty until the pointer or the keyboard comes there.
const aloof = () => w.focus() ? 'opacity-0 hover:opacity-100 focus-within:opacity-100' : ''
const rests = (id: string) => resting(w, rowOf(id))
// At the lower left: the four ways to see the page, each an icon that wears the accent while it is on.
// It stays where it is as the files come and go.
function Dock() {
  // What only writing can do lights the book up once, also where the capsule is away.
  const book = createMotion(), lit = signal(false); let timer: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(timer)); let heard = untracked(w.told)
  effect(() => { const now = w.told(); if (now === heard) return; heard = now
    lit.set(true); clearTimeout(timer); timer = setTimeout(() => lit.set(false), 900)
    book.play({ keyframes: { scale: [1, 1.22, 1] } }, { duration: 600, easing: 'easeOut' }) })
  return <View testID="dock" role="toolbar" accessibilityLabel={t('视图', 'View')} style={frost()}
    class={`absolute bottom-3 left-3 h-8 flex-row items-center rounded-full border border-foreground/12 bg-card/50
      px-0.5 ${settle} ${lit() ? 'opacity-100' : aloof()}`}>
    <View style={{ transform: book.transform }}><Do plain mode id="reading" icon="book" on={w.reading()}
      disabled={rests('reading')} /></View>
    <Do plain mode id="source" icon="code" on={!w.vacant() && !w.active().editor()} disabled={rests('source')} />
    <View class="mx-0.5 h-3.5 w-px bg-border" />
    <Do plain mode id="focus" icon="lamp" on={w.focus()} disabled={rests('focus')} />
    <Do plain mode id="typewriter" icon="signature" on={w.centering()} disabled={rests('typewriter')} />
  </View>
}
// The switch of the files travels with their edge.
const FilesSwitch = () => <View style={shifts.knob()}>
  <Do plain id="sidebar" icon="sidebar" on={w.filesShown()} /></View>
// The outline's switch and Settings sit together at the top right of the window, left of its buttons: in the
// page's bar while the outline is folded away, or in the outline's own while it is open, at the same place in either.
const OutlineSwitch = () => <Do plain id="outline" icon="indent" on={w.outlineShown()} />
const SettingsButton = () => <Do plain id="settings" icon="settings" label={t('设置', 'Settings')}
  on={!!w.settings()} mark={updates.pending()} />
// The bar over the page. At the left the menu and the files' switch while the files are away; in the middle the
// document's name, which a press lets be typed over; at the right Settings and the outline's switch while it is away,
// and the window's buttons, the system's or, in a frame the app draws, its own. The name is centered on the page, not
// on what the buttons leave of the bar: the space beside the name on their side is that much narrower, and gives way
// first when the bar is short.
function Header() { const doc = () => w.active(), info = computed(() => w.displayTitle(doc()))
  const headerLevel = () => !w.filesShown() ? standing(doc()) : 0
  const where = () => doc().path() || t('尚未保存的文稿', 'Not saved yet')
  const right = () => chrome.custom() ? CONTROLS : titleBar().right, left = () => chrome.custom() ? 0 : titleBar().left
  const lean = () => (w.outlineShown() ? 0 : right()) - (w.filesShown() ? 0 : left())
  // What stands at the left of the name is matched at its right, so the name stays in the middle of the page.
  const beside = () => !w.focus() && (!w.filesShown() || !w.outlineShown()) ? 64 : 36
  const space = (by: () => number) => <View style={{ flexGrow: 1, flexShrink: 1000, flexBasis: Math.max(0, by()),
    minWidth: 6 }} />
  let titleRow: ViewRef | undefined, wasRenaming = untracked(w.renaming)
  const animateTitle = () => { if (!untracked(reduceMotion)) titleRow?.animateLayout(quick) }
  effect(() => { const now = w.renaming(); if (now === wasRenaming) return; wasRenaming = now; animateTitle() })
  return <ChromeBar>
    <View ref={node => { titleRow = node }} class="flex-1 flex-row items-center px-2">
      <View class="flex-row items-center gap-1" style={{ width: beside() }}>
        <If when={!w.filesShown()}><MenuButton /></If>
        <If when={!w.filesShown() && !w.focus()}><FilesSwitch /></If>
      </View>
      {space(lean)}
      <If when={!w.vacant()}><If when={w.renaming()} else={<View testID="doc-title" role="button"
        accessibilityLabel={info().label} accessibilityDescription={told(headerLevel())}
        accessibilityHint={t('重命名', 'Rename')} tooltip={tip(where() + t('  ·  点按重命名', '  ·  Press to rename'))}
        onPress={() => w.startRename()} onContextMenu={e => { if (doc().path()) w.showMenu({ kind: 'file',
          at: e.pagePosition, target: { path: doc().path(), directory: false } }) }}
        style={shifts.page(railWidth)} class={`h-7 min-w-0 max-w-[58%] shrink cursor-text flex-row
          items-center justify-center gap-1.5 rounded-lg px-3 ${settle} hover:bg-accent/70 ${ring}`}>
        <If when={headerLevel() > 1}><Dot level={headerLevel()} id="header-dot" /></If>
        <If when={info().parent}>
          <Text testID="doc-title-parent" style={{ textOverflow: 'ellipsis-middle' }}
            class="min-w-0 max-w-[45%] shrink text-[13px] text-muted-foreground line-clamp-1">
            {info().parent + ' /'}</Text>
        </If>
        <Text testID="doc-title-text" style={{ textOverflow: 'ellipsis-middle' }} class="min-w-0 shrink text-[13px] font-medium text-foreground line-clamp-1">
          {info().name}</Text>
      </View>}><TitleInput onResize={animateTitle} /></If></If>
      {space(() => -lean())}
      <View class="flex-row items-center justify-end gap-1" style={{ width: beside() }}>
        <If when={!w.outlineShown() && !w.focus()}><SettingsButton /><OutlineSwitch /></If>
      </View>
    </View>
    <If when={chrome.custom() && !w.outlineShown() && !w.settings()}><WindowControls /></If>
  </ChromeBar>
} const figure = (n: number) => n.toLocaleString('en-US')
// Reading runs at about 300 words, or Chinese characters, a minute.
const minutesOf = (words: number) => Math.max(1, Math.round(words / 300))
// At the lower right, level with the icons at the left: how long the document is, or how much of it is selected. These
// are words on the paper, with nothing behind them, so they keep to the margin beside the text: without the minutes
// where that is narrow, and away where even the number has no room. With the outline open they rest at its foot.
function Status(p: { pane: () => number }) {
  const picked = signal<number | undefined>(undefined); let resting: ReturnType<typeof setTimeout> | undefined
  // A selection is counted once it rests, not with every point a drag moves.
  effect(() => { const at = chosen(), index = w.active().index(); clearTimeout(resting)
    if (!at || !index || at.view !== w.active().view()) return picked.set(undefined)
    resting = setTimeout(() => picked.set(wordsIn(index, at.from, at.to)), 60) })
  cleanup(() => clearTimeout(resting))
  const said = computed(() => { const some = picked(), all = w.active().index()?.words ?? 0, n = figure(some ?? all)
    const room = (w.outlineShown() ? railWidth() : insets(p.pane()).paddingLeft) - 28
    const words = some == null ? t(`${n} 字`, all === 1 ? '1 word' : `${n} words`) :
      t(`选中 ${n} 字`, some === 1 ? '1 word selected' : `${n} words selected`)
    const long = some == null && all ? [t(`${words} · ${minutesOf(all)} 分钟`, `${words} · ${minutesOf(all)} min`)] : []
    return [...long, words].find(text => measure(text, { size: 11 }) <= room) ?? '' })
  const yielding = () => !!(w.toast() || w.busyTask()), drift = statusMotion(yielding)
  return <If when={!w.vacant() && said()}><View testID="status"
    class={`absolute bottom-5 right-5 ${settle} ${yielding() ? 'opacity-0' : aloof()}`}
    style={{ ...drift.style(), pointerEvents: !yielding() && w.focus() ? 'auto' : 'none' }}>
    <Text class="text-[11px] leading-4 tabular-nums text-muted-foreground line-clamp-1">{said()}</Text>
  </View></If>
} // The page while no document is open: three quiet rows, each with its keys, where one would look for the text. The first
// two make a document and open one. The third is what this window lacks: a way through the folder that is open, or a
// folder. A press on anything else of the page does nothing, and no document is made unasked.
function Vacant() {
  const names: Record<string, [IconName, string, string]> = { new: ['squarePen', '新建文稿', 'New Note'],
    openFile: ['fileText', '打开文稿…', 'Open File…'], open: ['search', '快速打开…', 'Quick Open…'],
    openFolder: ['folderOpen', '打开文件夹…', 'Open Folder…'] }
  return <View testID="vacant" class="flex-1 items-center justify-center pb-11">
    <View class="w-64 max-w-full gap-0.5">
      <Each of={['new', 'openFile', w.folder() ? 'open' : 'openFolder']}>{id => { const [icon, zh, en] = names[id()]
        const keys = () => keysOf(rowOf(id()))[0]
        return <View testID={'start-' + id()} role="button" accessibilityLabel={t(zh, en)} onPress={() => run(w, id())}
          class={`group h-8 cursor-pointer flex-row items-center gap-2.5 rounded-lg px-2.5 ${glide} hover:bg-accent/70 ${ring}`}>
          <Image src={icons[icon]} class={`size-4 tint-muted-foreground group-hover:tint-foreground ${glide}`} />
          <Text class="flex-1 text-[13px] text-muted-foreground group-hover:text-foreground line-clamp-1">{t(zh, en)}</Text>
          <If when={keys()}><Text class="text-[11.5px] text-muted-foreground/85" style={{ fontFamily: mono }}>
            {keymap.label(keys()!)}</Text></If>
        </View> }}</Each>
    </View>
  </View>
}; export function Shell() {
  const pane = signal<Size>({ width: 850, height: 550 }), shown = computed(() => w.active().view())
  effect(() => textWidth.set(Math.max(80, textIn(pane().width))))
  // The width of the page once the columns stand as `at` says.
  const stand = () => ({ files: w.filesShown(), outline: w.outlineShown(), wide: railWidth(), window: windowSize().width })
  const wideWith = (at: ReturnType<typeof stand>) => Math.round(at.window) - (at.files ? sideWidth() : 0) -
    (at.outline ? at.wide : 0) - (framed() ? 2 : 0)
  // What a column takes is known before it is there, so the page is laid out once for where all ends, and not first in
  // the new pane with the margins of the old one. Its layout then tells the size it really has.
  effect(() => { const now = untracked(pane), width = wideWith(stand())
    if (width > 0 && width !== now.width) pane.set({ width, height: now.height }) })
  moveColumns(stand, (was, next) => untracked(() => textIn(wideWith(was)) !== textIn(wideWith(next))))
  // The page of another document comes from the side its row lies on, and the other view of the same one from nowhere.
  const page = pageTurn(), rows = () => [...w.others(), ...w.treeRows()]
  const rowOfDoc = (doc: Doc, all: (Doc | string)[]) => { const at = all.indexOf(doc); return at < 0 ? all.indexOf(doc.path()) : at }
  let front = untracked(w.active), kind = untracked(shown).kind
  effect(() => { const now = w.active(), view = shown().kind, was = front, same = now === was
    if (same && view === kind) return; front = now; kind = view
    untracked(() => { if (!w.ready()) return
      const all = same || !w.filesShown() ? [] : rows(), from = rowOfDoc(was, all), to = rowOfDoc(now, all)
      page.turn(from < 0 || to < 0 ? 0 : Math.sign(to - from)) }) })
  const finding = lingers(() => w.finder.visible() || undefined, LEAVES)
  const linkKept = lingers(() => w.panel() === 'link' ? (w.linkFromBar() ? 'morph' : 'card') : undefined,
    () => w.linkFromBar() ? LINK_MORPH_EXIT : POPOVER_EXIT)
  const linkMorphing = () => linkKept() === 'morph'
  const peekKept = lingers(w.linkPeek, POPOVER_EXIT)
  const panelShown = lingers(w.panelSession, POPOVER_EXIT), dialog = computed(() => { const s = panelShown(); return s ? [s] : [] })
  const askedShown = lingers(w.confirmDialog, POPOVER_EXIT), asked = computed(() => { const a = askedShown(); return a ? [a] : [] })
  const lastGone = signal(untracked(() => w.active().gone()))
  effect(() => { if (w.active().conflict()) lastGone.set(w.active().gone()) })
  const gone = () => w.active().conflict() ? w.active().gone() : lastGone()
  const shutting = lingers(w.menuState, SHUTS), menu = computed(() => [shutting()].filter(Boolean))
  const toastShown = lingers(w.toast, POPOVER_EXIT), busyShown = lingers(w.busyTask, POPOVER_EXIT)
  const settingsShown = lingers(() => w.settings() ?? undefined, SHEET_EXIT)
  const stageBack = sheetStepBack(() => !!w.settings(), () => !!(w.settings() || settingsShown()))
  effect(() => { const state = windowState(); if (state) chrome.mode.set(state.mode) })
  // A frame the app draws has a soft border all round; rounded corners stay on Linux's transparent frame, while
  // Windows 10's opaque custom frame keeps crisp square corners so DWM can paint its native drop shadow.
  const frame = () => framed() ? `${chrome.transparent() ? 'rounded-[10px] ' : ''}border border-border/90 overflow-hidden` : ''
  // The edges to resize by lie over the border, so they stand outside the bordered shell, in a view of its size.
  return <View class="flex-1"><View testID="shell" class={`flex-1 flex-row bg-background ${frame()}`}>
    <View testID="shell-stage" class="min-h-0 min-w-0 flex-1 flex-row" accessibilityElementsHidden={!!w.settings()}
      style={stageBack.stageStyle()}>
      <If when={there.files()}>
        {/* The files lie on the page's own paper, held off it by a hairline as the outline is. On their way out they take
            no room, and lie over the page until they are gone. Their bar has its place at once: ≡ never moves. */}
        <View testID={w.filesShown() ? 'side' : 'side-leaving'} class="min-h-0 min-w-0" style={{ width: sideWidth(),
          ...w.filesShown() ? {} : { marginRight: -sideWidth(), pointerEvents: 'none' } }}
          accessibilityElementsHidden={!w.filesShown()}>
          <If when={w.filesShown()} else={<View class={bar} />}><ChromeBar>
            <View class="flex-1 flex-row items-center justify-between px-2"><MenuButton /><FilesSwitch /></View>
          </ChromeBar></If>
          <View class="min-h-0 min-w-0 flex-1 bg-background" style={shifts.files()}><Sidebar /></View>
          <View testID="side-edge" class="absolute inset-y-0 right-0 w-px bg-border/45" style={shifts.files()} />
        </View>
      </If>
      <If when={w.filesShown()}>
        <Splitter id="splitter" label={t('调整侧栏宽度', 'Resize sidebar')} grows={1} class="-ml-[3px] -mr-[2px] items-center"
          at={x => configure({ sideWidth: Math.min(x, sideCap()) })}
          by={d => configure({ sideWidth: Math.min(sideWidth() + d, sideCap()) })}
          fit={() => { const wide = fitSide(); if (wide) configure({ sideWidth: wide }) }} />
      </If>
      {/* The page lies below the columns, which pass over it on their way. */}
      <View class="min-h-0 min-w-0 flex-1" style={{ zIndex: -1 }}>
        <Header />
        <Collapsible open={w.active().conflict()} reveal revealSpring={SPRING}
          content={<View testID={w.active().conflict() ? 'conflict' : 'conflict-leaving'}
            accessibilityElementsHidden={!w.active().conflict()}
            style={{ pointerEvents: w.active().conflict() ? 'auto' : 'none' }}
            class="flex-row items-center gap-2 border-b border-border bg-warning/12 px-4 py-1.5">
            <View class="size-1.5 rounded-full bg-warning" />
            <Text role="status" class="flex-1 text-xs text-foreground">{gone() ?
              t('原文件已被移动或删除，这里仍保留着它的内容。', 'The file was moved or deleted. Its text is still here.') :
              t('磁盘上的文件已被其他程序更改。', 'The file was changed on disk by another program.')}</Text>
            <If when={!gone()}>
              <Action id="compare-disk" label={t('比较', 'Compare')} onPress={() => w.invoke(() => w.compare())} />
              <Action id="reload" label={t('重新载入', 'Reload')} onPress={() => w.invoke(() => w.reload())} />
            </If>
            <Action id="save-as" primary label={t('另存为…', 'Save As…')} onPress={() => w.save(w.active(), true)} />
          </View>} />
        <View class="min-h-0 min-w-0 flex-1" onLayout={e => { const width = Math.round(e.bounds.size.width),
          height = Math.round(e.bounds.size.height), now = untracked(pane)
          if (width > 0 && height > 0 && (width !== now.width || height !== now.height)) pane.set({ width, height }) }}
          onFileDrop={e => w.invoke(() => w.drop(e.uris))}>
          <View class="flex-1" style={{ ...shifts.page(railWidth), ...shifts.ink() }}>
            <View testID="page" class="flex-1" style={page.style}>
              <Each of={w.vacant() ? [] : [shown()]}>{v => <Surface tab={w.active()} view={v()} pane={pane}
                linkMorphing={linkMorphing} />}</Each>
              <If when={w.vacant()}><Vacant /></If>
            </View>
          </View>
          <If when={finding()}><View class="absolute inset-0"
            style={{ ...shifts.corner(railWidth), pointerEvents: 'box-none' }}><FindBar /></View></If>
          <If when={linkKept()}><LinkCard leaving={() => w.panel() !== 'link'} /></If>
        </View>
      </View>
      <If when={w.outlineShown()}>
        {/* The outline's switch and the window's buttons stand in the bar over the rail, and no title. A hairline at
            its left edge holds it to the page, and the edge to drag lies on the rail's side of it, clear of the page's
            scroll bar. */}
        <Splitter id="rail-splitter" label={t('调整大纲宽度', 'Resize outline')} grows={-1} class="-mr-[5px] items-start"
          at={x => configure({ railWidth: windowSize().width - x })} by={d => configure({ railWidth: railWidth() - d })}
          fit={() => { const wide = fitRail(); if (wide) configure({ railWidth: wide }) }} />
      </If>
      <If when={there.outline()}>
        <View testID={w.outlineShown() ? 'outline-rail' : 'rail-leaving'} class="min-h-0 min-w-0" style={{ width: railWidth(),
          ...w.outlineShown() ? {} : { marginLeft: -railWidth(), pointerEvents: 'none' } }}
          accessibilityElementsHidden={!w.outlineShown()}>
          <If when={w.outlineShown()} else={<View class={bar} />}>
            <ChromeBar><View class="flex-1 flex-row items-center justify-end gap-1 px-2"><SettingsButton /><OutlineSwitch /></View>
              <If when={chrome.custom() && !w.settings()}><WindowControls /></If></ChromeBar></If>
          <View class="min-h-0 min-w-0 flex-1 bg-background pl-px" style={shifts.outline(railWidth)}><Outline /></View>
          <View testID="rail-edge" class="absolute inset-y-0 left-0 w-px bg-border/45" style={shifts.outline(railWidth)} />
        </View>
      </If>
      <Dock /><Status pane={() => pane().width} /><Faces />
    </View>
    <If when={settingsShown()}><Preferences section={() => settingsShown()!} leaving={() => !w.settings()} /></If>
    <If when={toastShown() || busyShown()}>
      <View testID="toast-stack" class="absolute bottom-3 right-3 z-30 items-end gap-2"
        style={{ pointerEvents: 'box-none' }}>
        <If when={toastShown()}>{toast => <Rise id="toast" leaving={() => !w.toast()}
          class="min-h-8 flex-row items-center gap-2 rounded-lg border border-foreground/12 bg-card px-3.5 py-1.5
            shadow-md">
          <If when={!toast().warning}><Image src={icons.check} class="size-4 shrink-0 tint-muted-foreground" /></If>
          <Text role="status" class={`max-w-[360px] text-xs leading-4
            ${toast().warning ? 'text-destructive' : 'text-foreground'}`}>{toast().text}</Text>
          <If when={toast().action}>
            <View testID="toast-action" role="button" accessibilityLabel={toast().action?.label}
              onPress={() => w.invoke(() => toast().action?.run())}
              class={`-my-1 -mr-2 h-6 cursor-pointer justify-center rounded-md px-2 hover:bg-accent ${glide} ${ring}`}>
              <Text class="text-xs font-semibold text-primary">{toast().action?.label}</Text>
            </View>
          </If>
          <If when={toast().stay}><View class="-my-1 -mr-2">
            <Tool icon="x" id="toast-close" small label={t('关闭', 'Close')} onPress={() => w.toast.set(undefined)} />
          </View></If>
        </Rise>}</If>
        <If when={busyShown()}>{task => <Rise id="toast-busy-card" leaving={() => !w.busyTask()}
          class="relative min-h-8 justify-center overflow-hidden rounded-lg border border-foreground/12 bg-card
            shadow-md">
          <View class={`flex-row items-center gap-2 px-3.5 ${task().progress != null ? 'pb-2 pt-1.5' : 'py-1.5'}`}>
            <View testID="toast-busy" class="size-2 shrink-0 rounded-full bg-primary/85" />
            <Text role="status" class="max-w-[360px] text-xs leading-4 text-foreground">{task().text}</Text>
            <If when={task().action}>
              <View testID="toast-busy-action" role="button" accessibilityLabel={task().action?.label}
                onPress={() => w.invoke(() => task().action?.run())}
                class={`-my-1 -mr-2 h-6 cursor-pointer justify-center rounded-md px-2 hover:bg-accent ${glide} ${ring}`}>
                <Text class="text-xs font-semibold text-primary">{task().action?.label}</Text>
              </View>
            </If>
          </View>
          <If when={task().progress != null}>
            <ProgressBar id="toast-progress" fillId="toast-progress-fill" value={() => task().progress ?? 0}
              label={t('进度', 'Progress')}
              trackClass="absolute inset-x-0 bottom-0 h-[2.5px] bg-primary/15" fillClass="bg-primary" />
          </If>
        </Rise>}</If>
      </View>
    </If>
    <If when={peekKept()}>{peek => <LinkPeek peek={peek} leaving={() => !w.linkPeek()} />}</If>
    <Each of={dialog()}>{s => <Panels kind={() => s().kind()} leaving={() => w.panelSession() !== s()} />}</Each>
    <Each of={asked()}>{item => <Confirm asked={item} leaving={() => w.confirmDialog() !== item()} />}</Each>
    <Each of={menu()}>{() => <PaperMenu />}</Each>
  </View><ResizeEdges /></View> }
