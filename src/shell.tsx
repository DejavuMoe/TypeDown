import { Image, Scroll, Text, View, cleanup, computed, effect, signal, token, untracked, type ViewRef } from 'nsh'
import { Editor, Popover, RichEditor, Tab, Tabs, TitleBar, setSuggestionOpen, type RichDecoration,
  type RichEditorSession as Session, type RichEditorStyles } from 'nsh/base'
import { titleBar } from 'nsh/desktop'; import { gliding, type Run } from './analysis'
import { configure, insertBlock, keysOf, mono, prefs, rowOf, slashMatches, t } from './commands'
import { createHighlighter, languageLabel, type Part } from './highlight'
import { icons, type IconName } from './icons'
import { Action, Do, Dot, FindBar, LinkCard, Panels, Rise, Sidebar, Stats, Tool, bar, card, figure, minutesOf, ring,
  tip } from './panels'
import { Confirm, FolderDialog, PaperMenu } from './paper'; import { Preferences } from './preferences'
import { w, type Mode, type Tab as Doc } from './workspace'
type Size = { width: number; height: number }
const marks = ['bold', 'italic', 'underline', 'strike', 'highlight', 'code', 'link'] as const
const boxes = { taskCheckbox: 'border-muted-foreground/60 checked:border-primary checked:bg-primary',
  taskCheckmark: 'text-primary-foreground' }; function insets(pane: number) {
  const edge = pane < 500 ? 24 : 72, inset = Math.max(edge, Math.round((pane - prefs().width) / 2))
  const side = prefs().showSide && !w.focus() ? prefs().sideWidth : 0
  const bias = Math.max(0, Math.min(38, Math.round(side * 0.22), inset - edge))
  return { paddingLeft: inset + bias, paddingRight: inset - bias }
}; function pageStyles(pane: Size): RichEditorStyles {
  const f = prefs().fontSize, ink = token('foreground'), quiet = token('muted-foreground'), rule = token('border')
  const accent = token('primary'), soft = token('muted'), lead = prefs().lineHeight
  const base = { fontSize: f, lineHeight: Math.round(f * lead) }
  const dim = w.focus(), middle = w.typewriter() ? Math.round(pane.height / 2) : 0
  const fixed = { fontFamily: mono, fontSize: f - 2, lineHeight: Math.round(f * 1.5) }
  const cell = { paddingHorizontal: 14, paddingVertical: 9, borderColor: rule }
  const heading = (scale: number, ruled = false) => ({ fontSize: Math.round(f * scale), fontWeight: '700' as const,
    lineHeight: Math.round(f * scale * 1.35), marginTop: 21, marginBottom: 12,
    ...(ruled ? { borderBottomWidth: 1, borderColor: rule, paddingBottom: 7 } : {}) }); return {
    root: { ...base, color: dim ? ink.slice(0, 7) + '61' : ink, backgroundColor: token('background') },
    content: { ...insets(pane.width), paddingTop: Math.max(22, middle - f), paddingBottom: middle || 210 },
    caret: { backgroundColor: accent, width: 2 }, placeholder: { ...base, color: quiet },
    selection: { backgroundColor: accent.slice(0, 7) + '40' }, focusedNode: dim ? { color: ink } : {},
    bulletMarker: { color: quiet }, orderedMarker: { color: quiet },
    taskCheckbox: { width: f, height: f, alignSelf: 'flex-start', marginTop: Math.round(f * (lead - 1) / 2),
      marginRight: 9, alignItems: 'center', justifyContent: 'center', borderWidth: 1.4, borderRadius: 4,
      cursor: 'pointer' },
    taskCheckmark: { fontWeight: '700', fontSize: f - 4, lineHeight: f - 2 },
    tableGrip: { backgroundColor: rule }, tableResizeHandle: { backgroundColor: accent }, nodes: {
      paragraph: { ...base, marginBottom: 10 }, heading: heading(1.12), 'heading[level=1]': heading(2, true),
      'heading[level=2]': heading(1.48, true), 'heading[level=3]': heading(1.23), 'heading[level=5]': heading(1),
      'heading[level=6]': heading(0.94),
      blockquote: { paddingLeft: 16, borderLeftWidth: 3, borderColor: accent.slice(0, 7) + '66',
        marginVertical: 10, ...(dim ? {} : { color: quiet }) },
      codeBlock: { ...fixed, padding: 16, marginVertical: 10, backgroundColor: soft, borderRadius: 8 },
      horizontalRule: { backgroundColor: rule, height: 1, marginVertical: 16 }, bulletList: { paddingLeft: 24 },
      orderedList: { paddingLeft: 30 }, taskList: { paddingLeft: 26 },
      table: { borderColor: rule, marginVertical: 14 }, tableCell: cell,
      tableHeader: { ...cell, backgroundColor: soft, fontWeight: '600' },
      'paragraph[textAlign=center]': { textAlign: 'center' }, 'paragraph[textAlign=right]': { textAlign: 'right' },
    }, marks: { bold: { fontWeight: '700' }, italic: { fontStyle: 'italic' },
      strike: { textDecorationLine: 'line-through' }, underline: { textDecorationLine: 'underline' },
      highlight: { backgroundColor: token('warning').slice(0, 7) + '59', borderRadius: 3 },
      code: { ...fixed, backgroundColor: soft, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1.5 },
      link: { color: accent, textDecorationLine: 'underline' } }, }
}; type Box = { x: number; y: number; width: number; height?: number }
type Badge = Box & { pos: number; label: string }
// The code of a document is colored where its index finds code blocks, and each block wears a badge with its
// language and a button that copies the code. Both follow the index, rebuilt a moment after the text changes:
// colors that are set move with the text on their own. Only the code in and around the view is colored, the
// nearest first, and what scrolls into view is colored once the scrolling rests. The badges are measured again
// whenever the laid-out document changes size.
function useCode(editor: Session, runs: () => Run[] | undefined) {
  const paint = createHighlighter(), badges = signal<Badge[]>([]), copied = signal(-1)
  let frame = 0, timer: ReturnType<typeof setTimeout> | undefined, rest: ReturnType<typeof setTimeout> | undefined
  let last: Run[] = [], behind = false, view = { top: 0, height: 900 }, shown: RichDecoration[] = []
  const rect = (run: Run) => { try { return editor.nodeRect(run.pos - 1) as Box | null } catch { return null } }
  // Once the text changes, the places the index found are behind it until it is made again. The caret moving
  // changes nothing. The colors already set move with the text meanwhile.
  cleanup(editor.on('update', () => { behind = true }))
  function color() { if (behind) return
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
    shown = next; try { editor.setDecorations('code-highlight', next) } catch { /* Gone. */ }
  }
  const measure = () => { frame ||= requestAnimationFrame(() => { const list: Badge[] = []; frame = 0
    for (const run of last.slice(0, 200)) { const box = rect(run)
      if (box) list.push({ pos: run.pos, x: box.x, y: box.y, width: box.width, label: languageLabel(run.language) })
    }; const old = badges()
    if (list.length !== old.length || list.some((b, i) => b.pos !== old[i].pos || b.x !== old[i].x ||
      b.y !== old[i].y || b.width !== old[i].width || b.label !== old[i].label)) badges.set(list)
    color() }) }
  const scrolled = (top: number, height: number) => { view = { top, height: height || view.height }
    clearTimeout(rest); rest = setTimeout(color, 120) }
  effect(() => { const list = runs()?.filter(run => run.code) ?? []; untracked(() => {
    last = list; behind = false; color(); measure() }) })
  cleanup(() => { cancelAnimationFrame(frame); clearTimeout(timer); clearTimeout(rest) })
  // What is copied is the block's code as it is now, which the badge was measured for.
  async function copy(pos: number) { let code: string | undefined
    try { const at = editor.resolve(pos) as { parent: string; start: number; end: number }
      if (at.parent === 'codeBlock') code = editor.textBetween(at.start, at.end) } catch { /* Gone. */ }
    if (code == null) return; await w.copy(code); copied.set(pos); clearTimeout(timer)
    timer = setTimeout(() => copied.set(-1), 1500)
  }; const layer = <If when={!w.focus()}><Each of={badges()}>{(b, i) => <View class="flex-row justify-end pr-1.5"
    style={{ position: 'absolute', left: b().x, top: b().y + 6, width: b().width, pointerEvents: 'box-none' }}>
    <View testID={`code-badge-${i()}`} style={{ backdropFilter: 'blur(12px)' }} class="h-6 flex-row items-center
      rounded-lg border border-border/70 bg-background/80 opacity-70 transition duration-150 hover:opacity-100
      focus-within:opacity-100">
      <Text testID={`code-language-${i()}`} class="pl-2 pr-1.5 text-[11px] text-muted-foreground">{b().label}</Text>
      <View class="h-3 w-px bg-border" />
      <View testID={`code-copy-${i()}`} role="button" accessibilityLabel={copied() === b().pos ?
        t('已复制', 'Copied') : t('复制代码', 'Copy code')} onPress={() => w.invoke(() => copy(b().pos))}
        class={`group h-6 cursor-pointer flex-row items-center gap-1 rounded-r-lg pl-1.5 pr-2 hover:bg-accent
          ${ring}`}>
        <Image src={copied() === b().pos ? icons.check : icons.copy} class="size-3 tint-muted-foreground
          group-hover:tint-foreground" />
        <Text class="text-[11px] text-muted-foreground group-hover:text-foreground">
          {copied() === b().pos ? t('已复制', 'Copied') : t('复制', 'Copy')}</Text>
      </View>
    </View>
  </View>}</Each></If>; return { layer, measure, scrolled }
} // A `/` at the start of a line offers blocks under the caret, filtered by what follows it. The arrows walk
// them and Return puts the chosen one in; Escape, a space or nothing matching leaves the text as typed. The
// list stays away from code, tables and what an input method is still composing.
function useSlash(tab: Doc, view: Mode & { kind: 'rich' }) {
  // The keys the list has seen. It counts from the moment it opens: a key before that, such as the Return that
  // chose a block which an undo then took back, is not pressed again.
  const editor = view.doc.editor, at = signal(0), refs: (ViewRef | undefined)[] = []; let seen = -1
  const list = computed(() => { const s = w.slash(); return s ? slashMatches(s.query) : [] })
  function choose(id?: string) { const s = w.slash(); if (!id || !s) return
    w.slash.set(undefined); w.invoke(() => insertBlock(w, id, s)) }
  function show(i: number) { at.set(i); refs[i]?.reveal({ vertical: 'nearest', horizontal: 'nearest', animated: false })
  } function follow() { if (tab.closed || view !== tab.view() || w.active() !== tab) return
    const s = editor.suggestion('slash'), usable = !!s?.active && !editor.composing && !tab.composing &&
      !editor.isActive('codeBlock') && !editor.isActive('table')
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
  const menu = <View testID="slash-menu" role="menu" accessibilityLabel={t('插入块', 'Insert Block')}
    class={card + ' w-[248px] overflow-hidden'}>
    <Scroll style={{ height: Math.min(list().length * 32 + 8, 296) }} contentClass="p-1">
      <Each of={list()}>{(b, i) => <View testID={'slash-' + b().id} ref={node => { refs[i()] = node }}
        role="menuitem" accessibilityLabel={t(b().zh, b().en)} accessibilityState={{ selected: at() === i() }}
        focusable={false} onPress={() => choose(b().id)} onMouseEnter={() => at.set(i())}
        class={`h-8 cursor-pointer flex-row items-center gap-2.5 rounded-lg px-1.5
          ${at() === i() ? 'bg-accent' : ''}`}>
        <View class="size-6 items-center justify-center rounded-md border border-border bg-background">
          <Image src={icons[b().icon]} class="size-3.5 tint-muted-foreground" />
        </View>
        <Text class="flex-1 text-[13px] text-foreground line-clamp-1">{t(b().zh, b().en)}</Text>
      </View>}</Each>
    </Scroll>
  </View>; return { menu, shown: () => !!w.slash() && list().length > 0 }
} function Surface(p: { tab: Doc; view: Mode; pane: () => Size }) {
  const { tab, view } = p, f = w.finder, on = signal<string[]>([])
  const selected = signal(false); let frame = 0, restore = tab.offset, positioned = false
  function scrolled(y: number) { const [from, to] = tab.reveal ?? []; tab.reveal = undefined
    if (from != null && view.ref) tab.jump(from, to, false)
    else if (restore && view.ref) view.ref.setScrollOffset({ x: 0, y: restore }); else tab.offset = y
    restore = 0
  } cleanup(() => { cancelAnimationFrame(frame); view.ref = undefined })
  if (view.kind === 'source') return <View class="-ml-1 flex-1 bg-background" style={insets(p.pane().width)}>
    <Editor testID="source" accessibilityLabel={t('Markdown 源码', 'Markdown source')} defaultValue={view.text}
       language="markdown" lineNumbers={false} folding={false} softWrap autoClose={false} tabSize={2}
      fontFamily={mono} fontSize={prefs().fontSize - 2} lineHeight={Math.round(prefs().fontSize * 1.5)}
      search={f.visible() ? f.search() : undefined} onSearchChange={e => f.report(e.result)}
       class="flex-1" onScroll={e => scrolled(e.offset.y)} ref={ref => {
        view.ref = ref; if (view.selections?.length) ref.setSelections(view.selections) }} onLayout={() => {
        if (!positioned && !view.selections?.length) positioned = true, tab.jump(tab.position, tab.position, false)
      }} onChange={({ value }) => { if (view.text === value) return; view.text = value; w.changed(tab, view)
      }} onSelectionChange={({ selections }) => {
        const head = selections.at(-1)?.head; if (tab.closed || view !== tab.view()) return
        view.selections = selections
        if (head) tab.select((tab.index()?.lineStarts?.[head.line] ?? 0) + head.column) }} />
  </View>; const editor = view.doc.editor; const inspect = () => { frame ||= requestAnimationFrame(() => {
      const { head, anchor } = editor.selection
      frame = 0; if (tab.composing || tab.closed || view !== tab.view() || w.active() !== tab) return
      on.set(head === anchor ? [] : marks.filter(mark => editor.isActive(mark)))
      // A jump from the outline glides to its heading. Centering the caret waits until it has landed.
      if (w.typewriter() && !gliding() && !f.visible() && head != null && head === anchor)
        view.ref?.scrollToPosition(head, { block: 'center', animated: false }) })
  }; cleanup(editor.on('update', () => { w.changed(tab, view); inspect() }))
  effect(() => { if (w.typewriter()) inspect() })
  const code = useCode(editor, () => view === tab.view() ? tab.index()?.runs : undefined), slash = useSlash(tab, view)
  const quiet = () => !f.visible() && !w.panel() && !w.menuState() && !w.settings()
  return <View class="flex-1">
    <RichEditor testID="rich" ref={ref => { view.ref = ref }} editor={editor} autoCorrect={false}
      accessibilityLabel={t('Markdown 文档', 'Markdown document')} placeholder={t('开始写作，或输入 / 插入块…',
        'Start writing, or type / for blocks…')}
      class="flex-1" styles={pageStyles(p.pane())} classes={boxes} focusMode={w.focus() ? 'shallowest' : undefined}
      pasteMaxSize={8 << 20} scrollMargin={{ top: !f.visible() ? 22 : f.replacing() ? 98 : 64, bottom: 56 }}
      onPasteFiles={({ paste }) => w.invoke(() => w.drop(paste.uris, paste.files))}
      contentLayer={code.layer} onContentSizeChange={code.measure}
      bubbleMenuPlacement={slash.shown() ? 'bottom' : 'top'} bubbleMenuOffset={slash.shown() ? 6 : 8}
      bubbleMenu={<If when={quiet() && (slash.shown() || selected())}>
        <If when={slash.shown()} else={<View class={card + ' flex-row gap-0.5 p-1'}>
          {marks.map(id => <Do id={id} icon={id} on={on().includes(id)} />)}
        </View>}>{slash.menu}</If>
      </If>} onLayout={() => { if (!w.held()) view.ref?.focus() }}
      onFocus={() => { w.editing.set(true); inspect() }} onBlur={() => w.editing.set(false)}
      onSelectionChange={({ selection }) => { if (tab.closed || view !== tab.view() || w.active() !== tab) return
        selected.set(selection.kind === 'text' && !selection.empty); tab.select(selection.head); inspect()
      }} onCompositionChange={({ composing }) => { tab.composing = composing; inspect() }} onScroll={e => {
        view.extent = { content: e.contentSize.height, height: e.size.height, top: e.offset.y }
        scrolled(e.offset.y); code.scrolled(e.offset.y, e.size.height)
      }} onTableMenu={({ bounds }) => w.showMenu({ kind: 'table', at: bounds })} />
  </View>
} // The bar over the page. At the left the sidebar's switch, while the sidebar is away, and the menu; in the
// middle the document's name, a press on which switches documents; at the right finding and the source.
// The name is centered on the page, not on what the system's window buttons leave of the bar: the space
// beside the name on their side is that much narrower, and gives way first when the bar is short.
function Header() { let menu: ViewRef | undefined; const doc = () => w.active()
  const bare = () => !prefs().showSide || w.focus(), where = () => doc().path() || t('尚未保存的文稿', 'Not saved yet')
  const lean = () => titleBar().right - (bare() ? titleBar().left : 0)
  const space = (by: () => number) => <View style={{ flexGrow: 1, flexShrink: 1000, flexBasis: Math.max(0, by()),
    minWidth: 6 }} />
  return <TitleBar class={bar}>
    <View class="flex-1 flex-row items-center px-2">
      <View class="w-[60px] flex-row items-center gap-1">
        <If when={bare()}><Do id="sidebar" icon="sidebar" /></If>
        <Tool icon="menu" id="menu" label={t('菜单', 'Menu')} on={w.menuState()?.kind === 'main'}
          view={node => { menu = node }} onPress={() => w.showMenu({ kind: 'main', at: menu! })} />
      </View>
      {space(lean)}
      <View testID="doc-title" role="button" accessibilityLabel={doc().title()}
        accessibilityHint={t('切换文稿', 'Switch documents')} tooltip={tip(where(), keysOf(rowOf('open'))[0])}
        onPress={() => w.showPanel('open')} onContextMenu={e => { if (doc().path()) w.showMenu({ kind: 'file',
          at: e.pagePosition, target: { path: doc().path(), directory: false } }) }}
        class={`h-7 min-w-0 max-w-[58%] shrink cursor-pointer flex-row items-center justify-center gap-2 rounded-lg
          px-3 transition duration-[130ms] hover:bg-accent/70 ${ring}`}>
        <Text testID="doc-title-text" class="min-w-0 shrink text-[13px] font-medium text-foreground line-clamp-1">
          {doc().title()}</Text>
        <Dot doc={doc()} id="dirty" />
      </View>
      {space(() => -lean())}
      <View class="w-[60px] flex-row items-center justify-end gap-1">
        <Do id="find" icon="search" on={w.finder.visible()} />
        <Do id="source" icon="code" on={!doc().editor()} />
      </View>
    </View>
  </TitleBar>
} // The only thing in the corner: the count, which opens the numbers and the ways to see the page.
function Status() {
  const words = () => w.active().index()?.words ?? 0
  return <View testID="status" style={{ backdropFilter: 'blur(18px)' }} class={`absolute right-[18px] bottom-3
    rounded-full border border-border bg-popover/85 shadow-sm transition duration-150 hover:opacity-100
    ${w.focus() ? 'opacity-0' : 'opacity-[0.68]'}`}>
    <Popover open={w.panel() === 'stats'} onOpenChange={e => w.showPanel(e.open ? 'stats' : null)} placement="top"
      align="end" offset={10} popupClass={card + ' w-64 p-3 transition duration-150'}
      popupStartingClass="translate-y-1 opacity-0"
      trigger={<View testID="stats" role="button" accessibilityLabel={t('字数统计', 'Word Count')}
        class={`h-7 cursor-pointer justify-center rounded-full px-3 ${ring}`}>
        <Text class="text-[11px] tabular-nums text-muted-foreground">{words() ?
          t(`${figure(words())} 字 · ${minutesOf(words())} 分钟`, `${figure(words())} words · ${minutesOf(words())} min`) :
          t('0 字', '0 words')}</Text>
      </View>}><Stats /></Popover>
  </View>
} // Outline and Files, as two icons; the indicator slides between them.
function Switcher() {
  const options: ['outline' | 'files', IconName, string, string][] = [['outline', 'outline', t('大纲', 'Outline'),
    'outline'], ['files', 'files', t('文件', 'Files'), 'files']]
  return <Tabs class="flex-row rounded-lg bg-secondary p-0.5" accessibilityLabel={t('侧栏', 'Sidebar')}
    indicatorClass="inset-y-0.5 rounded-md bg-background shadow-sm">
    {options.map(([value, icon, name, id]) => <Tab testID={'side-' + value} selected={w.side() === value}
      accessibilityLabel={name} tooltip={tip(name, keysOf(rowOf(id))[0])} onPress={() => w.showSide(value)}
      class={`group h-6 w-9 cursor-pointer items-center justify-center rounded-md ${ring}`}>
      <Image src={icons[icon]} class="size-[15px] tint-muted-foreground group-selected:tint-foreground" />
    </Tab>)}
  </Tabs>
}; export function Shell() {
  const pane = signal<Size>({ width: 850, height: 550 }), side = computed(() => prefs().showSide && !w.focus())
  const shown = computed(() => w.active().view())
  const dialog = computed(() => ['link', 'stats', null].includes(w.panel()) ? [] : [w.panel()])
  const asked = computed(() => [w.confirmDialog()].filter(Boolean)), gone = () => w.active().gone()
  const menu = computed(() => [w.menuState()].filter(Boolean))
  const nudge = (by: number) => configure({ sideWidth: prefs().sideWidth + by })
  return <View testID="shell" class="flex-1 flex-row bg-background">
    <If when={side()}>
      <View testID="side" class="bg-sidebar/90" style={{ width: prefs().sideWidth }}>
        <TitleBar class={bar}>
          <View class="flex-1 flex-row items-center gap-1.5 px-2.5">
            <Switcher />
            <View class="flex-1" />
            <Do id="sidebar" icon="sidebar" on />
          </View>
        </TitleBar>
        <Sidebar />
      </View>
      <View testID="splitter" role="adjustable" focusable accessibilityLabel={t('调整侧栏宽度', 'Resize sidebar')}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={e => nudge(e.actionName === 'increment' ? 12 : -12)}
        onStartShouldSetResponder={() => true} onResponderMove={e => configure({ sideWidth: e.pageX })}
        onKeyDown={e => nudge(e.key === 'ArrowLeft' ? -12 : e.key === 'ArrowRight' ? 12 : 0)}
        class="group z-10 -mx-[2.5px] w-[5px] items-center" style={{ cursor: 'col-resize' }}>
        <View class="w-px flex-1 transition duration-150 group-hover:bg-primary group-focus-visible:bg-primary" />
      </View>
    </If>
    <View class="flex-1">
      <Header />
      <If when={w.active().conflict()}>
        <View testID="conflict"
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
        </View>
      </If>
      <View class="flex-1" onLayout={e => pane.set(e.bounds.size)}
        onFileDrop={e => w.invoke(() => w.drop(e.uris))}>
        <Each of={[shown()]}>{v => <Surface tab={w.active()} view={v()} pane={pane} />}</Each>
        <If when={w.finder.visible()}><FindBar /></If>
        <If when={w.panel() === 'link'}><LinkCard /></If>
        <Status />
      </View>
    </View>
    <If when={w.settings()}><Preferences /></If>
    <If when={w.toast()}>{toast => <View class="absolute right-0 bottom-14 items-center" style={{
      left: side() && !w.settings() ? prefs().sideWidth : 0, pointerEvents: 'box-none' }}>
      <Rise id="toast" class="flex-row items-center gap-2 rounded-lg border border-border bg-popover px-3.5 py-2
        shadow-md">
        <If when={!toast().warning}><Image src={icons.check} class="size-4 tint-muted-foreground" /></If>
        <Text role="status" class={`max-w-[420px] text-xs
          ${toast().warning ? 'text-destructive' : 'text-foreground'}`}>{toast().text}</Text>
      </Rise>
    </View>}</If>
    <Each of={dialog()}>{kind => kind() === 'folder' ? <FolderDialog /> : <Panels />}</Each>
    <Each of={asked()}>{() => <Confirm />}</Each>
    <Each of={menu()}>{() => <PaperMenu />}</Each>
  </View> }
