import { Image, Text, View, cleanup, computed, effect, signal, token } from 'nsh'
import { Editor, Popover, RichEditor, Tab, Tabs, TitleBar, type RichEditorStyles } from 'nsh/base'
import { Menu } from 'nsh/desktop'
import { configure, mac, menu, menus, mono, prefs, t } from './commands'
import { Diagram } from './diagram'
import { icons } from './icons'
import { activePreview, createDocument, type Preview } from './markdown'
import { Action, Do, FindBar, LinkCard, Panels, Rise, Segments, Sidebar, Stats, Tool, card } from './panels'
import { w, type Mode, type Tab as Doc } from './workspace'

type Size = { width: number; height: number }
const bar = 'items-center ' + (mac ? 'h-10' : 'h-9')
const marks = ['bold', 'italic', 'underline', 'strike', 'highlight', 'code', 'link'] as const
// An open task is a quiet outlined box. A finished one fills with the accent under a contrasting check.
const boxes = { taskCheckbox: 'border-muted-foreground/60 checked:border-primary checked:bg-primary',
  taskCheckmark: 'text-primary-foreground' }
// Centers the measure in the pane. Beside an open sidebar it stands a little right, toward the window's middle.
function insets(pane: number) {
  const edge = pane < 500 ? 24 : 72, inset = Math.max(edge, Math.round((pane - prefs().width) / 2))
  const side = prefs().showSide && !w.focus() ? prefs().sideWidth : 0
  const bias = Math.max(0, Math.min(38, Math.round(side * 0.22), inset - edge))
  return { paddingLeft: inset + bias, paddingRight: inset - bias }
}
// Text inherits its color, so focus mode dims the page once and the block at the caret takes the full ink back.
function pageStyles(pane: Size, reading = false): RichEditorStyles {
  const f = prefs().fontSize, ink = token('foreground'), quiet = token('muted-foreground'), rule = token('border')
  const accent = token('primary'), soft = token('muted'), base = { fontSize: f, lineHeight: Math.round(f * 1.72) }
  const dim = w.focus() && !reading, middle = w.typewriter() && !reading ? Math.round(pane.height / 2) : 0
  const fixed = { fontFamily: mono, fontSize: f - 2, lineHeight: Math.round(f * 1.5) }
  const cell = { paddingHorizontal: 14, paddingVertical: 9, borderColor: rule }
  const heading = (scale: number, ruled = false) => ({ fontSize: Math.round(f * scale), fontWeight: '700' as const,
    lineHeight: Math.round(f * scale * 1.35), marginTop: 21, marginBottom: 12,
    ...(ruled ? { borderBottomWidth: 1, borderColor: rule, paddingBottom: 7 } : {}) })
  return {
    root: { ...base, color: dim ? ink.slice(0, 7) + '61' : ink, backgroundColor: token('background') },
    content: { ...insets(pane.width), paddingTop: Math.max(22, middle - f), paddingBottom: middle || 210 },
    caret: { backgroundColor: accent, width: 2 }, placeholder: { ...base, color: quiet },
    selection: { backgroundColor: accent.slice(0, 7) + '40' }, focusedNode: dim ? { color: ink } : {},
    bulletMarker: { color: quiet }, orderedMarker: { color: quiet },
    taskCheckbox: { width: f, height: f, alignSelf: 'flex-start', marginTop: Math.round(f * 0.36), marginRight: 9,
      alignItems: 'center', justifyContent: 'center', borderWidth: 1.4, borderRadius: 4 },
    taskCheckmark: { fontWeight: '700', fontSize: f - 4, lineHeight: f - 2 },
    tableGrip: { backgroundColor: rule }, tableResizeHandle: { backgroundColor: accent },
    nodes: {
      paragraph: { ...base, marginBottom: 10 }, heading: heading(1.12), 'heading[level=1]': heading(2, true),
      'heading[level=2]': heading(1.48, true), 'heading[level=3]': heading(1.23), 'heading[level=5]': heading(1),
      'heading[level=6]': heading(0.94),
      // A quotation steps back: softer ink beside a rule tinted with the accent. Focus mode keeps its own dimming.
      blockquote: { paddingLeft: 16, borderLeftWidth: 3, borderColor: accent.slice(0, 7) + '66', marginVertical: 10,
        ...(dim ? {} : { color: quiet }) },
      codeBlock: { ...fixed, padding: 16, marginVertical: 10, backgroundColor: soft, borderRadius: 9 },
      horizontalRule: { backgroundColor: rule, height: 1, marginVertical: 16 }, bulletList: { paddingLeft: 24 },
      orderedList: { paddingLeft: 30 }, taskList: { paddingLeft: 26 },
      table: { borderColor: rule, marginVertical: 14 }, tableCell: cell,
      tableHeader: { ...cell, backgroundColor: soft, fontWeight: '600' },
      // A GFM column's alignment is kept on the paragraphs of its cells.
      'paragraph[textAlign=center]': { textAlign: 'center' }, 'paragraph[textAlign=right]': { textAlign: 'right' },
    },
    marks: { bold: { fontWeight: '700' }, italic: { fontStyle: 'italic' },
      strike: { textDecorationLine: 'line-through' }, underline: { textDecorationLine: 'underline' },
      highlight: { backgroundColor: token('warning').slice(0, 7) + '59', borderRadius: 3 },
      code: { ...fixed, backgroundColor: soft, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1.5 },
      link: { color: accent, textDecorationLine: 'underline' } },
  }
}

// The rich editor, the source editor and the reading copy share one column, so switching views moves no text.
function Surface(p: { tab: Doc; view: Mode; pane: () => Size }) {
  const { tab, view } = p, f = w.finder, preview = signal<Preview | null>(null), on = signal<string[]>([])
  const selected = signal(false)
  let frame = 0, restore = tab.offset
  // A new view first goes where a jump made before it was laid out points, or back where its tab was scrolled.
  function scrolled(y: number) {
    const [from, to] = tab.reveal ?? []
    tab.reveal = undefined
    if (from != null && view.ref) tab.jump(from, to, false)
    else if (restore && view.ref) view.ref.setScrollOffset({ x: 0, y: restore })
    else tab.offset = y
    restore = 0
  }
  cleanup(() => { cancelAnimationFrame(frame); view.ref = undefined })
  if (view.kind === 'source') return <View class="-ml-1 flex-1 bg-background" style={insets(p.pane().width)}>
    <Editor testID="source" accessibilityLabel={t('Markdown 源码', 'Markdown source')} defaultValue={view.text}
      language="markdown" lineNumbers={false} folding={false} softWrap autoFocus autoClose={false} tabSize={2}
      fontFamily={mono} fontSize={prefs().fontSize - 2} lineHeight={Math.round(prefs().fontSize * 1.5)}
      search={f.visible() ? f.search() : undefined} onSearchChange={e => f.report(e.result)}
      class="flex-1" onScroll={e => scrolled(e.offset.y)}
      ref={ref => {
        view.ref = ref
        if (view.selections?.length) ref.setSelections(view.selections)
        else tab.jump(tab.position, tab.position, false)
      }}
      onChange={({ value }) => {
        if (view.text === value) return
        view.text = value
        w.changed(tab, view)
      }}
      onSelectionChange={({ selections }) => {
        const head = selections.at(-1)?.head
        if (tab.closed || view !== tab.view()) return
        view.selections = selections
        if (head) tab.select((tab.index()?.lineStarts?.[head.line] ?? 0) + head.column)
      }} />
  </View>
  const editor = view.doc.editor
  // One look at the caret per frame: the formula or diagram under it, the selection's marks, typewriter scrolling.
  const inspect = () => {
    frame ||= requestAnimationFrame(() => {
      const { head, anchor } = editor.selection, next = activePreview(editor)
      frame = 0
      if (tab.composing || tab.closed || view !== tab.view() || w.active() !== tab) return
      if (JSON.stringify(next) !== JSON.stringify(preview())) preview.set(next)
      on.set(head === anchor ? [] : marks.filter(mark => editor.isActive(mark)))
      if (w.typewriter() && !f.visible() && head != null && head === anchor)
        view.ref?.scrollToPosition(head, { block: 'center', animated: false })
    })
  }
  cleanup(editor.on('update', () => { w.changed(tab, view); inspect() }))
  effect(() => { if (w.typewriter()) inspect() })
  const kind = () => preview()?.kind, formula = () => kind() === 'math' ? preview()!.text : ''
  const tools = <View class={card + ' flex-row gap-0.5 p-1'}>
    {marks.map(id => <Do id={id} icon={id} on={on().includes(id)} />)}
  </View>
  return <View class="flex-1">
    <RichEditor testID="rich" ref={ref => { view.ref = ref }} editor={editor} autoFocus autoCorrect={false}
      accessibilityLabel={t('Markdown 文档', 'Markdown document')} placeholder={t('开始写作…', 'Start writing…')}
      class="flex-1" styles={pageStyles(p.pane())} classes={boxes} focusMode={w.focus() ? 'shallowest' : undefined}
      pasteMaxSize={8 << 20} scrollMargin={{ top: !f.visible() ? 22 : f.replacing() ? 98 : 64, bottom: 56 }}
      onPasteFiles={({ paste }) => w.invoke(() => w.drop(paste.uris, paste.files))}
      bubbleMenu={<If when={!f.visible() && !w.panel() && (formula() || selected())}>
        <If when={formula()} else={tools}>
          <Text testID="formula-preview" class={card + ' max-w-[360px] px-3 py-2 text-[13px] text-foreground'}
            style={{ fontFamily: mono }}>{formula()}</Text>
        </If>
      </If>}
      onFocus={() => { w.editing.set(true); inspect() }} onBlur={() => w.editing.set(false)}
      onSelectionChange={({ selection }) => {
        if (tab.closed || view !== tab.view() || w.active() !== tab) return
        selected.set(selection.kind === 'text' && !selection.empty)
        tab.select(selection.head)
        inspect()
      }}
      onCompositionChange={({ composing }) => { tab.composing = composing; inspect() }}
      onScroll={e => {
        view.extent = { content: e.contentSize.height, height: e.size.height }
        scrolled(e.offset.y)
      }}
      onTableMenu={({ bounds: b }) => w.invoke(() =>
        Menu.popup(menu(w, 'table'), { x: b.origin.x, y: b.origin.y + b.size.height }))} />
    <If when={kind() === 'diagram' && !w.focus()}>
      <View class="items-center border-t border-border py-2">
        <Diagram source={preview()?.text ?? ''} maxHeight={p.pane().height * 0.4} />
      </View>
    </If>
  </View>
}
function Reader(p: { tab: Doc; pane: () => Size }) {
  const copy = createDocument(p.tab.snapshot(), p.tab.path(), true)
  cleanup(copy.dispose)
  return <RichEditor testID="reader" accessibilityLabel={t('阅读视图', 'Reading view')} editor={copy.editor}
    editable={false} class="flex-1" styles={pageStyles(p.pane(), true)} classes={boxes} />
}

// One tab is a plain centered title. Pressing the tab that is already shown opens Quick Open.
function Header() {
  const one = () => w.tabs().length === 1
  return <TitleBar class={bar}>
    <View class="flex-1 flex-row items-center gap-1 px-2">
      <Do id="sidebar" icon="sidebar" on={prefs().showSide && !w.focus()} />
      <Do id="new" icon="filePlus" />
      <Tabs class={`flex-1 flex-row items-center gap-0.5 overflow-hidden px-1 ${one() ? 'justify-center' : ''}`}
        accessibilityLabel={t('标签页', 'Tabs')} indicatorClass={`inset-y-0 rounded-md ${one() ? '' : 'bg-accent'}`}>
        <Each of={w.tabs()}>{(doc, i) => <View class="group min-w-0 max-w-52 shrink flex-row items-center">
          <Tab testID={`tab-${i()}`} selected={doc() === w.active()} accessibilityLabel={doc().title()}
            onPress={() => doc() === w.active() ? w.showPanel('open') : w.activate(doc())}
            class={`h-7 min-w-0 shrink flex-row items-center gap-1.5 rounded-md pl-3 focus-visible:ring-2 focus-visible:ring-primary/45
              ${one() ? 'pr-3 hover:bg-accent' : 'pr-8'}`}>
            <Text class={`text-[13px] line-clamp-1
              ${doc() === w.active() ? 'text-foreground' : 'text-muted-foreground'}`}>{doc().title()}</Text>
            <If when={doc().dirty() || doc().conflict()}>
              <View testID="dirty" class={`${doc().conflict() ? 'bg-destructive' : 'bg-warning'}
                size-1.5 rounded-full ${doc().saving() ? 'motion-safe:animate-pulse' : ''}`} />
            </If>
          </Tab>
          <If when={!one()}>
            <View class={`-ml-7 transition duration-[130ms] ${doc() === w.active() ? '' :
              'opacity-0 group-hover:opacity-100'}`}>
              <Tool icon="x" id={`close-${i()}`} label={t('关闭标签页', 'Close Tab')}
                onPress={() => w.invoke(() => w.close(doc()))} />
            </View>
          </If>
        </View>}</Each>
      </Tabs>
      <Tool icon="more" id="menu" label={t('更多操作', 'More')} onPress={() => w.invoke(() => Menu.popup(menus(w)))} />
    </View>
  </TitleBar>
}
// The words of the document float over the paper's corner. Pressing them opens the counts and the writing modes.
function Status() {
  const words = () => w.active().index()?.words ?? 0, minutes = () => Math.max(1, Math.round(words() / 300))
  return <View testID="status" style={{ backdropFilter: 'blur(18px)' }} class={`absolute right-[18px] bottom-3
    flex-row items-center gap-0.5 rounded-full border border-border bg-popover/85 px-1.5 py-0.5 shadow-sm
    transition duration-150 hover:opacity-100 ${w.focus() ? 'opacity-0' : 'opacity-[0.68]'}`}>
    <Popover open={w.panel() === 'stats'} onOpenChange={e => w.showPanel(e.open ? 'stats' : null)} placement="top"
      align="end" offset={10} popupClass={card + ' w-60 p-3 transition duration-150'}
      popupStartingClass="translate-y-1 opacity-0"
      trigger={<View testID="stats" role="button" accessibilityLabel={t('字数统计', 'Word Count')}
        class="h-7 justify-center rounded-full px-2 focus-visible:ring-2 focus-visible:ring-primary/45">
        <Text class="text-[11px] text-muted-foreground">
          {words() ? t(`${words()} 词 · ${minutes()} 分钟`, `${words()} words · ${minutes()} min`) : t('0 词', '0 words')}</Text>
      </View>}>
      <Stats />
    </Popover>
    <Do id="source" icon="code" on={!w.active().editor()} />
    <Do id="read" icon="bookOpen" on={w.reading()} />
  </View>
}

export function Shell() {
  const pane = signal<Size>({ width: 850, height: 550 }), side = computed(() => prefs().showSide && !w.focus())
  const shown = computed(() => w.reading() ? w.active() : w.active().view())
  const dialog = computed(() => ['link', 'stats', null].includes(w.panel()) ? [] : [w.panel()])
  const nudge = (by: number) => configure({ sideWidth: prefs().sideWidth + by })
  return <View class="flex-1 flex-row bg-background">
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
        <View testID="conflict" class="flex-row items-center gap-2 bg-destructive/10 px-4 py-1.5">
          <Text class="flex-1 text-xs text-destructive">
            {t('磁盘上的文件已更改或被移除。', 'The file changed on disk or was removed.')}</Text>
          <Action id="compare-disk" label={t('比较', 'Compare')} onPress={() => w.invoke(() => w.compare())} />
          <Action id="reload" label={t('重新载入', 'Reload')} onPress={() => w.invoke(() => w.reload())} />
          <Action id="save-as" primary label={t('另存为…', 'Save As…')} onPress={() => w.save(w.active(), true)} />
        </View>
      </If>
      <View class="flex-1" onLayout={e => pane.set(e.bounds.size)} onFileDrop={e => w.invoke(() => w.drop(e.uris))}>
        <Each of={[shown()]}>{v => 'kind' in v() ? <Surface tab={w.active()} view={v() as Mode} pane={pane} /> :
          <Reader tab={v() as Doc} pane={pane} />}</Each>
        <If when={w.finder.visible()}><FindBar /></If>
        <If when={w.panel() === 'link'}><LinkCard /></If>
        <Status />
        <If when={w.toast()}>{toast => <Rise id="toast" class={card + ' absolute bottom-14 self-center flex-row' +
          ' items-center gap-2 rounded-full px-3.5 py-2'}>
          <If when={!toast().warning}><Image src={icons.check} class="size-4 tint-primary" /></If>
          <Text role="status" class={`max-w-[420px] text-xs
            ${toast().warning ? 'text-destructive' : 'text-foreground'}`}>{toast().text}</Text>
        </Rise>}</If>
      </View>
    </View>
    <Each of={dialog()}>{() => <Panels />}</Each>
  </View>
}
