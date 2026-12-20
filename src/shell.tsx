import { Image, Scroll, Text, View, cleanup, computed, effect, reduceMotion, signal, token, type ScrollRef,
  type ViewRef } from 'nsh'
import { Editor, Popover, RichEditor, Tab, Tabs, TitleBar, type RichEditorRef,
  type RichEditorStyles } from 'nsh/base'
import { buildIndex, cancelReach, gliding, jumpTo, type DocumentIndex, type Extent } from './analysis'
import { configure, mac, mono, prefs, t } from './commands'
import { Diagram } from './diagram'; import { icons } from './icons'
import { activePreview, createDocument, type Preview } from './markdown'
import { Action, Do, FindBar, LinkCard, Panels, Rise, Segments, Sidebar, Stats, Tool, card, ring } from './panels'
import { Confirm, FolderDialog, PaperMenu } from './paper'
import { w, type Mode, type Tab as Doc } from './workspace'
type Size = { width: number; height: number }; const bar = 'items-center ' + (mac ? 'h-10' : 'h-9')
const marks = ['bold', 'italic', 'underline', 'strike', 'highlight', 'code', 'link'] as const
const boxes = { taskCheckbox: 'border-muted-foreground/60 checked:border-primary checked:bg-primary',
  taskCheckmark: 'text-primary-foreground' }; function insets(pane: number) {
  const edge = pane < 500 ? 24 : 72, inset = Math.max(edge, Math.round((pane - prefs().width) / 2))
  const side = prefs().showSide && !w.focus() ? prefs().sideWidth : 0
  const bias = Math.max(0, Math.min(38, Math.round(side * 0.22), inset - edge))
  return { paddingLeft: inset + bias, paddingRight: inset - bias }
}; function pageStyles(pane: Size, reading = false): RichEditorStyles {
  const f = prefs().fontSize, ink = token('foreground'), quiet = token('muted-foreground'), rule = token('border')
  const accent = token('primary'), soft = token('muted'), base = { fontSize: f, lineHeight: Math.round(f * 1.72) }
  const dim = w.focus() && !reading, middle = w.typewriter() && !reading ? Math.round(pane.height / 2) : 0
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
    taskCheckbox: { width: f, height: f, alignSelf: 'flex-start', marginTop: Math.round(f * 0.36), marginRight: 9,
      alignItems: 'center', justifyContent: 'center', borderWidth: 1.4, borderRadius: 4, cursor: 'pointer' },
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
}; function Surface(p: { tab: Doc; view: Mode; pane: () => Size }) {
  const { tab, view } = p, f = w.finder, preview = signal<Preview | null>(null), on = signal<string[]>([])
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
      const { head, anchor } = editor.selection, next = activePreview(editor)
      frame = 0; if (tab.composing || tab.closed || view !== tab.view() || w.active() !== tab) return
      if (JSON.stringify(next) !== JSON.stringify(preview())) preview.set(next)
      on.set(head === anchor ? [] : marks.filter(mark => editor.isActive(mark)))
      // A jump from the outline glides to its heading. Centering the caret waits until it has landed.
      if (w.typewriter() && !gliding() && !f.visible() && head != null && head === anchor)
        view.ref?.scrollToPosition(head, { block: 'center', animated: false }) })
  }; cleanup(editor.on('update', () => { w.changed(tab, view); inspect() }))
  effect(() => { if (w.typewriter()) inspect() })
  const kind = () => preview()?.kind, formula = () => kind() === 'math' ? preview()!.text : ''
  const tools = <View class={card + ' flex-row gap-0.5 p-1'}>
    {marks.map(id => <Do id={id} icon={id} on={on().includes(id)} />)}
  </View>; return <View class="flex-1">
    <RichEditor testID="rich" ref={ref => { view.ref = ref }} editor={editor} autoCorrect={false}
      accessibilityLabel={t('Markdown 文档', 'Markdown document')} placeholder={t('开始写作…', 'Start writing…')}
      class="flex-1" styles={pageStyles(p.pane())} classes={boxes} focusMode={w.focus() ? 'shallowest' : undefined}
      pasteMaxSize={8 << 20} scrollMargin={{ top: !f.visible() ? 22 : f.replacing() ? 98 : 64, bottom: 56 }}
      onPasteFiles={({ paste }) => w.invoke(() => w.drop(paste.uris, paste.files))}
      bubbleMenu={<If when={!f.visible() && !w.panel() && !w.menuState() && (formula() || selected())}>
        <If when={formula()} else={tools}>
          <Text testID="formula-preview" class={card + ' max-w-[360px] px-3 py-2 text-[13px] text-foreground'}
            style={{ fontFamily: mono }}>{formula()}</Text>
        </If>
      </If>} onLayout={() => { if (!w.held()) view.ref?.focus() }}
      onFocus={() => { w.editing.set(true); inspect() }} onBlur={() => w.editing.set(false)}
      onSelectionChange={({ selection }) => { if (tab.closed || view !== tab.view() || w.active() !== tab) return
        selected.set(selection.kind === 'text' && !selection.empty); tab.select(selection.head); inspect()
      }} onCompositionChange={({ composing }) => { tab.composing = composing; inspect() }} onScroll={e => {
        view.extent = { content: e.contentSize.height, height: e.size.height, top: e.offset.y }
        scrolled(e.offset.y)
      }} onTableMenu={({ bounds }) => w.showMenu({ kind: 'table', at: bounds })} />
    <If when={kind() === 'diagram' && !w.focus()}>
      <View class="items-center border-t border-border py-2">
        <Diagram source={preview()?.text ?? ''} maxHeight={p.pane().height * 0.4} />
      </View>
    </If>
  </View>
}; function Reader(p: { tab: Doc; pane: () => Size }) {
  const { tab } = p, copy = createDocument(tab.snapshot(), tab.path(), true)
  let ref: RichEditorRef | undefined, extent: Extent | undefined, heads: DocumentIndex['headings'] | undefined
  // What is read is a copy with places of its own, where a diagram stands for its code. A row of the outline
  // scrolls the copy to the heading of its title, counted from the top as the outline counts it, and takes
  // the mark. The document under it keeps its caret, and the mark goes back to the caret's section when the
  // reading ends.
  tab.reader = row => { const all = tab.index()?.headings ?? [], at = all[row]; if (!at) return
    const like = (h: typeof at) => h.title === at.title && h.level === at.level
    heads ??= buildIndex(copy.editor).headings
    const pos = heads.filter(like)[all.slice(0, row).filter(like).length]?.pos; if (pos == null) return
    jumpTo(copy.editor, pos, pos, ref, () => extent, 'start'); tab.outlineRow.set(row) }
  cleanup(() => { tab.reader = ref = undefined; cancelReach(); copy.dispose(); tab.select(tab.position) })
  return <RichEditor testID="reader" ref={node => { ref = node }} editor={copy.editor} editable={false}
    accessibilityLabel={t('阅读视图', 'Reading view')} class="flex-1" styles={pageStyles(p.pane(), true)}
    classes={boxes} onScroll={e => {
      extent = { content: e.contentSize.height, height: e.size.height, top: e.offset.y } }} />
} // Tabs keep their width and the strip scrolls sideways under them, so a title never runs into its close button.
function Header() { const one = () => w.tabs().length === 1, span = signal(0)
  let strip: ScrollRef | undefined, more: ViewRef | undefined, x = 0, max = Infinity, aim = 0, last = 0
  function wheel(e: { delta: { x: number; y: number }; deltaMode: 'points' | 'lines' }) {
    const now = Date.now(), by = e.delta.y * (e.deltaMode === 'lines' ? 48 : 1)
    if (Math.abs(e.delta.y) <= Math.abs(e.delta.x) || max <= 0) return
    aim = Math.max(0, Math.min(max, (now - last > 320 ? x : aim) + by)); last = now
    strip?.scrollTo({ x: aim, animated: e.deltaMode === 'lines' && !reduceMotion() })
  }; return <TitleBar class={bar}>
    <View class="flex-1 flex-row items-center gap-1 px-2">
      <Do id="sidebar" icon="sidebar" on={prefs().showSide && !w.focus()} />
      <Do id="new" icon="filePlus" />
      <If when={one()}><View class="flex-1" /></If>
      <Scroll testID="tab-strip" horizontal scrollbar={false} bounces={false} class="min-w-0 shrink"
        ref={node => { strip = node }} onWheel={wheel} onLayout={e => span.set(e.bounds.size.width)}
        onScroll={e => { x = e.offset.x; max = Math.max(0, e.contentSize.width - e.size.width) }}>
        <Tabs class="flex-row items-center gap-0.5 px-1" accessibilityLabel={t('标签页', 'Tabs')}>
          <Each of={w.tabs()}>{(doc, i) => { let box: ViewRef | undefined, wide = 0
            // The active tab stays in view: when it becomes the active one, when its title or its dot changes
            // its width, and when the strip gets narrower. The strip has to have laid it out first. A strip
            // narrower than the tab shows the start of its title.
            const live = () => doc() === w.active(), bring = () => requestAnimationFrame(() => {
              if (live() && wide && !doc().closed) box?.reveal({ vertical: 'nearest',
                horizontal: wide > span() ? 'start' : 'nearest', animated: !reduceMotion() }) })
            effect(() => { if (w.tabs() && span() >= 0 && live()) bring() })
            return <View testID={`tab-box-${i()}`} ref={node => { box = node }}
              onLayout={e => { wide = e.bounds.size.width; bring() }}
              class={`group h-7 min-w-[112px] max-w-[210px] shrink-0 flex-row items-center rounded-lg
                transition duration-[130ms] ${live() && !one() ? 'bg-accent' : 'hover:bg-accent/60'}`}>
              <Tab testID={`tab-${i()}`} selected={live()} accessibilityLabel={doc().title()}
                onPress={() => live() ? w.showPanel('open') : w.activate(doc())}
                class={`h-7 min-w-0 flex-1 cursor-pointer flex-row items-center justify-center gap-1.5 rounded-lg
                  pl-3 ${one() ? 'pr-3' : 'pr-1'} ${ring}`}>
                <Text testID={`tab-title-${i()}`} class={`min-w-0 shrink text-[13px] line-clamp-1
                  ${live() ? 'text-foreground' : 'text-muted-foreground'}`}>{doc().title()}</Text>
                <If when={doc().dirty() || doc().conflict()}>
                  <View testID="dirty" class={`${doc().conflict() ? 'bg-warning' : 'bg-muted-foreground'}
                    size-1.5 shrink-0 rounded-full ${doc().saving() ? 'motion-safe:animate-pulse' : ''}`} />
                </If>
              </Tab>
              <If when={!one()}>
                <View class={`shrink-0 pr-0.5 transition duration-[130ms] ${live() ? '' :
                  'opacity-0 group-hover:opacity-100'}`}>
                  <Tool icon="x" id={`close-${i()}`} label={t('关闭标签页', 'Close Tab')}
                    onPress={() => w.invoke(() => w.close(doc()))} />
                </View>
              </If>
            </View> }}</Each>
        </Tabs>
      </Scroll>
      <View class="min-w-4 flex-1" />
      <Do id="source" icon="code" on={!w.active().editor()} />
      <Tool icon="more" id="menu" label={t('菜单', 'Menu')} on={w.menuState()?.kind === 'main'}
        view={node => { more = node }} onPress={() => w.showMenu({ kind: 'main', at: more! })} />
    </View>
  </TitleBar>
} // The only thing in the corner: the count, which opens the numbers and the three ways to see the page.
function Status() {
  const words = () => w.active().index()?.words ?? 0, minutes = () => Math.max(1, Math.round(words() / 300))
  return <View testID="status" style={{ backdropFilter: 'blur(18px)' }} class={`absolute right-[18px] bottom-3
    rounded-full border border-border bg-popover/85 shadow-sm transition duration-150 hover:opacity-100
    ${w.focus() ? 'opacity-0' : 'opacity-[0.68]'}`}>
    <Popover open={w.panel() === 'stats'} onOpenChange={e => w.showPanel(e.open ? 'stats' : null)} placement="top"
      align="end" offset={10} popupClass={card + ' w-64 p-3 transition duration-150'}
      popupStartingClass="translate-y-1 opacity-0"
      trigger={<View testID="stats" role="button" accessibilityLabel={t('字数统计', 'Word Count')}
        class={`h-7 cursor-pointer justify-center rounded-full px-3 ${ring}`}>
        <Text class="text-[11px] text-muted-foreground">
          {words() ? t(`${words()} 词 · ${minutes()} 分钟`, `${words()} words · ${minutes()} min`) :
            t('0 词', '0 words')}</Text>
      </View>}><Stats /></Popover>
  </View> }; export function Shell() {
  const pane = signal<Size>({ width: 850, height: 550 }), side = computed(() => prefs().showSide && !w.focus())
  const shown = computed(() => w.reading() ? w.active() : w.active().view())
  const dialog = computed(() => ['link', 'stats', null].includes(w.panel()) ? [] : [w.panel()])
  const asked = computed(() => [w.confirmDialog()].filter(Boolean)), gone = () => w.active().gone()
  const menu = computed(() => [w.menuState()].filter(Boolean))
  const nudge = (by: number) => configure({ sideWidth: prefs().sideWidth + by })
  return <View testID="shell" class="flex-1 flex-row bg-background">
    <If when={side()}>
      <View testID="side" class="bg-sidebar/90" style={{ width: prefs().sideWidth }}>
        <TitleBar class={bar}>
          <View class="flex-1 px-3">
            <Segments id="side" value={w.side()} change={next => w.showSide(next)}
              options={[['outline', t('大纲', 'Outline')], ['files', t('文件', 'Files')]]} />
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
        <Each of={[shown()]}>{v => 'kind' in v() ? <Surface tab={w.active()} view={v() as Mode} pane={pane} /> :
          <Reader tab={v() as Doc} pane={pane} />}</Each>
        <If when={w.finder.visible()}><FindBar /></If>
        <If when={w.panel() === 'link'}><LinkCard /></If>
        <Status />
        <If when={w.toast()}>{toast => <Rise id="toast" class={'absolute bottom-14 self-center flex-row ' +
          'items-center gap-2 rounded-lg border border-border bg-popover px-3.5 py-2 shadow-md'}>
          <If when={!toast().warning}><Image src={icons.check} class="size-4 tint-muted-foreground" /></If>
          <Text role="status" class={`max-w-[420px] text-xs
            ${toast().warning ? 'text-destructive' : 'text-foreground'}`}>{toast().text}</Text>
        </Rise>}</If>
      </View>
    </View>
    <Each of={dialog()}>{kind => kind() === 'folder' ? <FolderDialog /> : <Panels />}</Each>
    <Each of={asked()}>{() => <Confirm />}</Each>
    <Each of={menu()}>{() => <PaperMenu />}</Each>
  </View> }
