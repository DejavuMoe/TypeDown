import { homedir } from 'os'; import { extname, isAbsolute, join, normalize } from 'path'
import { AnimatedValue, Image, List, Overlay, Text, View, batch, cleanup, computed, effect, keymap, reduceMotion, signal,
  token, untracked, windowSize, type InputRef, type JSX, type ListRef, type Signal, type ViewRef } from 'nsh'
import { Command, Dialog, DiffView, Input, Switch, Tab, Tabs, TitleBar, Tooltip, Tree, type CommandItem,
  type CommandRef, type DiffLayout, type DiffViewRef, type TreeItem, type TreeRef } from 'nsh/base'
import { createCarry, homeOf } from './carry'; import { chrome, framed } from './chrome'
import { SIDE_MIN, sideCap } from './columns'
import { keysOf, mac, mono, palette, prefs, rowOf, run, t, type Item, type Target } from './commands'
import { isMarkdownFile, isOpenable, isTextFile, listFolders, nameOf, parentPath, searchFolder, type Hits,
  type Place } from './disk'
import { ExportOtherSheet } from './external-sheet'; import { through } from './grow'
import { icons, type IconName } from './icons'
import { LINK_MORPH_EXIT, LINK_MORPH_KEYBOARD, LINK_MORPH_POINTER, glideTo, hangs, linkMorphMotion, lingers,
  morphLayout, popoverMotion, progressMotion, quick, steady } from './motion'
import { measure } from './measure'; import { ModalSheet } from './paper'; import { createSlides, type Slide } from './slide'
import { fits, relativeTime, standing, under, w, type Comparison, type Naming, type Peek, type Tab as Doc } from './workspace'
// One radius for every surface and control. Only the capsule at the lower left, the switches and the dots are round.
export const field = 'h-7 flex-1 rounded-lg border border-input bg-card px-2 text-[13px] text-foreground'
export const row = 'flex-row items-center justify-between gap-4', label = 'text-[13px] text-foreground'
export const card = 'rounded-lg border border-border bg-popover shadow-lg'
export const ring = 'focus-visible:ring-2 focus-visible:ring-primary/45'
// Overflowing file and folder names keep both leading context and their distinguishing suffix / extension.
const middleEllipsis = { textOverflow: 'ellipsis-middle' as const }
// The window's own title bar: as tall as the system's, so the bars of the sidebar and the page share a midline.
export const bar = 'items-center ' + (mac ? 'h-10' : 'h-9')
// The bar of a column of the window. With the system's frame (macOS, Windows 11) it is the system's title bar: it
// moves the window, and keeps clear of the traffic lights and caption buttons. In the frame the app draws (an older
// Windows 10, Linux) it is a row of the app's own that moves the window as a title bar does: a double press maximizes
// it, and the controls and fields inside it stay pressable.
export function ChromeBar(p: { children?: JSX.Element }) {
  return chrome.custom() ? <View desktop={{ windowDrag: true }} class={'flex-row ' + bar}>{p.children}</View> :
    <TitleBar class={bar}>{p.children}</TitleBar>
}
// The window's buttons, drawn by the app in a frame of its own: three squares as tall as the bar, which the platform
// hit-tests and carries out as its own minimize, maximize and close buttons.
export const CONTROLS = 120
function Control(p: { kind: 'minimize' | 'maximize' | 'close'; icon: IconName; label: string }) {
  const close = p.kind === 'close'
  return <View testID={'window-' + p.kind} role="button" accessibilityLabel={p.label} tooltip={tip(p.label)}
    desktop={{ windowControl: p.kind }} class={`group h-9 w-10 items-center justify-center transition duration-[130ms]
      motion-reduce:transition-none ${close ? 'hover:bg-destructive' : 'hover:bg-accent'}`}>
    {/* The × turns to the ink laid on the red as the pointer comes: one picture fades out, the other in. */}
    <View class="size-3.5">
      <Image src={icons[p.icon]} class={`absolute size-3.5 tint-muted-foreground transition duration-[130ms]
        motion-reduce:transition-none ${close ? 'group-hover:opacity-0' : 'group-hover:tint-foreground'}`} />
      <If when={close}>
        <Image src={icons[p.icon]} style={{ tintColor: token('primary-foreground') }} class="absolute size-3.5
          opacity-0 transition duration-[130ms] motion-reduce:transition-none group-hover:opacity-100" />
      </If>
    </View>
  </View>
}
export const WindowControls = () => <View testID="window-controls" role="toolbar" style={{ width: CONTROLS }}
  accessibilityLabel={t('窗口按钮', 'Window controls')} class="flex-row">
  <Control kind="minimize" icon="minimize" label={t('最小化', 'Minimize')} />
  <Control kind="maximize" icon={chrome.mode() === 'maximized' ? 'restore' : 'maximize'}
    label={chrome.mode() === 'maximized' ? t('还原', 'Restore') : t('最大化', 'Maximize')} />
  <Control kind="close" icon="x" label={t('关闭', 'Close')} />
</View>
// The edges and corners of a frameless window that resize it: thin and unseen, over the border, 5 points on a side
// and 10 at a corner. A window that fills the screen has none.
export function ResizeEdges() {
  const EDGE = 5, CORNER = 10
  const zone = (edge: 'top' | 'bottom' | 'left' | 'right' | 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight',
    cursor: 'ns-resize' | 'ew-resize' | 'nwse-resize' | 'nesw-resize', place: Record<string, number>) =>
    <View testID={'resize-' + edge} desktop={{ windowResize: edge }} class="absolute z-40"
      style={{ ...place, cursor }} />
  return <If when={framed()}>
    {zone('top', 'ns-resize', { top: 0, left: CORNER, right: CORNER, height: EDGE })}
    {zone('bottom', 'ns-resize', { bottom: 0, left: CORNER, right: CORNER, height: EDGE })}
    {zone('left', 'ew-resize', { left: 0, top: CORNER, bottom: CORNER, width: EDGE })}
    {zone('right', 'ew-resize', { right: 0, top: CORNER, bottom: CORNER, width: EDGE })}
    {zone('topLeft', 'nwse-resize', { top: 0, left: 0, width: CORNER, height: CORNER })}
    {zone('topRight', 'nesw-resize', { top: 0, right: 0, width: CORNER, height: CORNER })}
    {zone('bottomLeft', 'nesw-resize', { bottom: 0, left: 0, width: CORNER, height: CORNER })}
    {zone('bottomRight', 'nwse-resize', { bottom: 0, right: 0, width: CORNER, height: CORNER })}
  </If>
}
const float = card + ' absolute top-2 right-4 max-w-[94%] p-1.5'
// A bar over the page, which is gone for the keys and for who is read to from the moment it goes.
function Hang(p: { id: string; class: string; leaving: () => boolean; view?: (node: ViewRef) => void; height?: () => number
  children: JSX.Element }) { const style = hangs(p.leaving)
  return <View testID={p.id} ref={p.view} class={p.class} accessibilityElementsHidden={p.leaving()} style={{ ...style,
    ...p.height ? { height: p.height() } : {}, pointerEvents: p.leaving() ? 'none' : 'auto' }}>{p.children}</View>
}
// Rows of the sidebar: the one open in the window is filled, its name in the text's ink; the others are only
// tinted under the pointer. No bar stands at a row's edge, which a row deep in a folder would leave far behind.
// A row of the tree is 30 points of room around 28 of fill, so the row that is open and the one under the pointer
// never touch.
const entry = 'group h-[30px] cursor-pointer flex-row items-center rounded-lg '
export const tip = (text: string, keys?: string) => <Tooltip class="rounded-lg border border-border bg-popover px-2
  py-1 shadow-md"><Text class="text-xs text-popover-foreground">{text}{keys ? '  ' + keymap.label(keys) : ''}</Text>
</Tooltip>
// An icon button, with its name beside the icon when `text` is given.
// The motion of the interface is short and quiet: a press gives a little, a switch settles in 130 to 160 ms. Every
// transition stands down with `motion-reduce`, and the interface then moves at once.
export const glide = 'transition duration-[130ms] motion-reduce:transition-none'
export const settle = 'transition duration-150 motion-reduce:transition-none'
// `plain` is for the window's tools: one look, the ink alone. On is the text's ink, off the quiet one, and no
// tile comes under the pointer. A `mode` of the page wears a soft primary pill when on and a round hover tint when off.
export function Tool(p: { icon: IconName; label: string; id?: string; keys?: string; on?: boolean; class?: string
  text?: string; plain?: boolean; mode?: boolean; small?: boolean; mark?: boolean; view?: (node: ViewRef) => void
  disabled?: boolean; onPress: () => void }) {
  return <View testID={p.id} ref={p.view} disabled={p.disabled} role="button" accessibilityLabel={p.label} tooltip={tip(p.label, p.keys)}
    accessibilityState={p.on == null ? undefined : { pressed: p.on }} onPress={() => p.onPress()}
    class={`group cursor-pointer flex-row items-center justify-center gap-1.5
      ${p.mode ? 'rounded-full' : 'rounded-lg'} ${glide} active:scale-[0.95] disabled:opacity-40 ${ring}
      ${p.small ? 'size-6' : p.text ? 'h-7 px-2' : 'h-7 w-7'}
      ${p.mode ? p.on ? 'bg-primary/14' : 'hover:bg-accent/70' : p.plain ? '' : p.on ? 'bg-accent' : 'hover:bg-accent'}`}>
    <Image src={icons[p.icon]} class={`${p.small ? 'size-3.5' : 'size-4'} transition duration-[160ms]
      motion-reduce:transition-none
      ${p.class ?? ''} ${p.on ? p.mode ? 'tint-primary' : 'tint-foreground' :
        'tint-muted-foreground group-hover:tint-foreground'}`} />
    <If when={p.text}>
      <Text class="text-xs text-muted-foreground group-hover:text-foreground">{p.text}</Text>
    </If>
    {/* Something waits behind this tool: a point of the accent at its corner, and nothing that moves. */}
    <If when={p.mark}>
      <View testID={p.id + '-mark'} class="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />
    </If>
  </View>
} // The tool of a command. One for a mode of the page gives the keys back to the page, so writing goes on.
export function Do(p: { id: string; icon: IconName; on?: boolean; text?: boolean; label?: string
  plain?: boolean; mode?: boolean; mark?: boolean; disabled?: boolean }) {
  const command = rowOf(p.id), name = () => p.label ?? t(command[2], command[3]).replace(/…$/, '')
  return <Tool icon={p.icon} id={'do-' + p.id} label={name()} keys={keysOf(command)[0]} on={p.on} plain={p.plain}
    mode={p.mode} mark={p.mark} disabled={p.disabled} text={p.text ? name() : undefined} onPress={() => { run(w, p.id)
      if (p.mode) w.active().view().ref?.focus() }} />
}; export function Action(p: { label: string; id?: string; primary?: boolean; danger?: boolean; class?: string
  disabled?: boolean; compact?: boolean; name?: string; onPress: () => void }) {
  return <View testID={p.id} role="button" accessibilityLabel={p.name ?? p.label} disabled={p.disabled}
    onPress={() => p.onPress()} class={`${p.compact ? 'h-7' : 'h-[30px]'} cursor-pointer items-center justify-center
      rounded-[7px] px-3
      ${glide} active:scale-[0.96] disabled:opacity-40 ${ring} ${p.class ?? ''}
      ${p.primary ? 'border border-foreground bg-foreground hover:opacity-90' : p.danger ?
      'border border-destructive/25 bg-destructive/10 hover:bg-destructive/20' :
      'border border-border bg-background hover:bg-accent/50'}`}>
    <Text class={`text-xs font-medium ${p.primary ? 'text-background' : p.danger ? 'text-destructive' :
      'text-foreground'}`}>{p.label}</Text>
  </View>
}; export function Check(p: { id: string; label: string; on: boolean; change: () => void }) {
  return <Switch testID={p.id} checked={p.on} onChange={() => p.change()}
    class={row + ' cursor-pointer flex-row-reverse py-0.5'}
    trackClass="h-5 w-9 rounded-full bg-input p-0.5 transition duration-150
      motion-reduce:transition-none checked:bg-primary"
    thumbClass="size-4 rounded-full bg-white shadow-sm transition duration-150
      motion-reduce:transition-none checked:translate-x-4">
    <Text class={label}>{p.label}</Text>
  </Switch>
}; export function Segments<T extends string>(p: { id: string; value: T; options: [T, string][]
  change: (v: T) => void }) { return <Tabs class="h-[30px] flex-1 flex-row rounded-lg bg-secondary p-[3px]"
    indicatorClass="inset-y-[3px] rounded-[5px] bg-background shadow-sm">
    {p.options.map(([value, name]) => <Tab testID={`${p.id}-${value}`} selected={p.value === value}
      onPress={() => p.change(value)}
      class="group h-6 flex-1 cursor-pointer items-center justify-center rounded-[5px] px-1">
      <Text class="text-xs font-medium text-muted-foreground group-selected:text-foreground">{name}</Text>
    </Tab>)}
  </Tabs> }; export function Rise(p: { id?: string; class: string; leaving?: () => boolean; up?: () => boolean
  instant?: boolean; children: JSX.Element }) {
  const leaving = p.leaving ?? (() => false), up = p.up ?? (() => true)
  const motion = popoverMotion(leaving, up, p.instant)
  return <View testID={p.id} class={p.class} accessibilityElementsHidden={leaving()}
    style={{ transformOrigin: up() ? 'bottom center' : 'top center', ...motion.style(),
      pointerEvents: leaving() ? 'none' : 'auto' }}>{p.children}</View>
}
// Silky-smooth, GPU-composited progress bar: drives a full-width fill via `progressMotion` (`translateX` inside an
// `overflow-hidden` track with zero integer-% layout snaps), preserves accessible progress metadata, and snaps under
// reduced motion.
export function ProgressBar(p: { id: string; fillId?: string; value: () => number; label: string
  trackClass: string; fillClass: string }) {
  const width = signal(0), motion = progressMotion(p.value)
  const pct = () => Math.round(Math.max(0, Math.min(1, p.value())) * 100)
  return <View testID={p.id} role="progressbar" accessibilityLabel={p.label}
    accessibilityValue={{ min: 0, max: 100, now: pct(), text: `${pct()}%` }}
    onLayout={e => { const next = e.bounds.size.width; if (next !== untracked(width)) width.set(next) }}
    class={`overflow-hidden ${p.trackClass}`}>
    <View testID={p.fillId} class={`h-full w-full ${p.fillClass}`} style={motion.style(width)} />
  </View>
} // Which sections of each document's outline are folded, by level, title and the how-manieth such heading
// they are, so a fold stays on its heading while the text around it changes.
const folds = new WeakMap<Doc, Signal<string[]>>()
const foldsOf = (doc: Doc) => { let own = folds.get(doc); if (!own) folds.set(doc, own = signal<string[]>([]))
  return own }
// The headings of a document as rows of the outline, with those that lie under a folded one.
function sections(doc: Doc) { const list = doc.index()?.headings ?? [], seen = new Map<string, number>()
  return list.map((h, i) => { const name = `${h.level}:${h.title}`, n = (seen.get(name) ?? 0) + 1; seen.set(name, n)
    return { h, i, key: `${name}#${n}`, parent: (list[i + 1]?.level ?? 0) > h.level } }) }
function shownRows(doc: Doc) { const shut = new Set(foldsOf(doc)()); let hide = Infinity
  return sections(doc).flatMap(row => { if (row.h.level > hide) return []; hide = Infinity
    const folded = row.parent && shut.has(row.key); if (folded) hide = row.h.level; return [{ ...row, folded }] }) }
// A right press on the outline folds it to a level at once: what lies deeper goes under its headings, each to be
// opened on its own. Only the levels that have something under them are offered.
export function outlineMenu(): Item[] { const doc = w.active(), own = foldsOf(doc)
  const parents = sections(doc).filter(row => row.parent), shut = new Set(own())
  const deep = [...new Set(parents.map(row => row.h.level))].sort()
  const to = (level: number) => parents.filter(row => row.h.level >= level).map(row => row.key)
  const is = (keys: string[]) => keys.length === parents.filter(row => shut.has(row.key)).length &&
    keys.every(key => shut.has(key))
  const named = ['一', '二', '三', '四', '五', '六']
  return [{ id: 'fold-none', label: t('全部展开', 'Expand All'), checked: is([]), run: () => own.set([]) },
    ...deep.map(level => ({ id: 'fold-' + level, label: t(`只显示到${named[level - 1]}级标题`, `Show to Heading ${level}`),
      checked: is(to(level)), run: () => own.set(to(level)) }))]
}
// The width at which the longest title shown is whole, for a double press on the rail's edge: a row's indent, its
// margins and the rail's hairline.
export const fitRail = () => Math.max(0, ...shownRows(w.active()).slice(0, 500).map(({ h }) => Math.ceil(measure(h.title,
  { size: h.level > 2 ? 12 : 13 }) + (h.level - 1) * 12 + 14 + 28 + 2)))
// The outline is a column of headings with no rule beside it: the section being read or written sits on a soft
// rounded pill in ink. The pill is one view at the head of the list, which glides from row to row unless
// motion is reduced. Rows stand two points apart, so the pill and the tint under the pointer never touch. A heading
// with headings under it folds them away with its chevron; a section folded away is marked on the heading that
// holds it. Each document has a pill of its own, which stands on its section at once as the document is shown.
const PITCH = 32
type OutlineRow = ReturnType<typeof shownRows>[number]
function OutlineLeaving(p: { slide: Slide<OutlineRow>; at: number; style: object; inner: object }) {
  const tall = p.slide.opens ? p.slide.gone.length * PITCH : p.slide.drawn * PITCH
  return <View accessibilityElementsHidden class={`absolute inset-x-0 ${p.slide.opens ? '' : 'overflow-hidden'}`}
    style={{ top: p.at * PITCH, height: tall, pointerEvents: 'none', ...p.style }}>
    <View style={{ height: tall, ...p.inner }}>
      {p.slide.gone.map((row, idx) => {
        const indent = (row.h.level - 1) * 12, small = row.h.level > 2
        return <View testID={'outline-leaving-' + row.i}
          class="absolute left-3 right-2 h-[30px] justify-center rounded-lg pr-2"
          style={{ top: idx * PITCH }}>
          <Text style={{ paddingLeft: 14 + indent }}
            class={`line-clamp-1 ${small ? 'text-[12px]' : 'text-[13px]'} text-muted-foreground`}>{row.h.title}</Text>
          <If when={row.parent}>
            <View style={{ left: indent + 1 }} class="absolute h-[30px] w-3 items-center justify-center">
              <Image src={icons.chevronRight}
                class={`size-2.5 tint-muted-foreground ${row.folded ? 'opacity-100' : 'rotate-90 opacity-0'}`} />
            </View>
          </If>
        </View>
      })}
    </View>
  </View>
}
export function Outline() {
  const doc = () => w.active(), visible = signal<[number, number]>([0, -1]), ready = signal(false)
  const listHeight = signal(0), focused = signal(false), cursorKey = signal('')
  let ref: ListRef | undefined, boxRef: ViewRef | undefined, folding = false
  const rows = computed(() => shownRows(doc()))
  const descendants = computed(() => {
    const all = sections(doc()), map = new Map<string, Set<string>>()
    for (let p = 0; p < all.length; p++) {
      if (!all[p].parent) continue
      const set = new Set<string>(), lvl = all[p].h.level
      for (let q = p + 1; q < all.length && all[q].h.level > lvl; q++) set.add(all[q].key)
      map.set(all[p].key, set)
    }
    return map
  })
  const where = computed(() => new Map(rows().map((r, idx) => [r.key, idx])))
  const slides = createSlides<OutlineRow>(where, key => !foldsOf(doc())().includes(key),
    (id, dir) => descendants().get(dir)?.has(id) ?? false, PITCH)
  // Clear in-flight outline fold slides on document switches or bulk context-menu level folds.
  { let lastDoc = untracked(doc), lastFolds = untracked(() => foldsOf(lastDoc)())
    effect(() => {
      const d = doc(), f = foldsOf(d)()
      const changed = d !== lastDoc || f !== lastFolds
      lastDoc = d; lastFolds = f
      if (changed && !folding) slides.clear()
    }) }
  // The row marked: the heading of the section, or the one its section is folded under.
  const marked = computed(() => { const at = doc().outlineRow(); let found = -1
    for (const [n, row] of rows().entries()) if (row.i <= at) found = n; else break; return at < 0 ? -1 : found })
  const markedKey = computed(() => { const m = marked(); return m >= 0 ? rows()[m]?.key : undefined })
  const cursorIndex = computed(() => {
    const list = rows(); if (!list.length) return -1
    const idx = where().get(cursorKey())
    return idx != null ? idx : Math.max(0, marked())
  })
  function fold(key: string) {
    const cur = foldsOf(doc())(), opens = cur.includes(key)
    const nextFolds = opens ? cur.filter(k => k !== key) : [...cur, key]
    const old = rows(), top = old.findIndex(r => r.key === key)
    const shut = new Set(nextFolds); let hide = Infinity
    const nextRows = sections(doc()).flatMap(row => { if (row.h.level > hide) return []; hide = Infinity
      const folded = row.parent && shut.has(row.key); if (folded) hide = row.h.level; return [{ ...row, folded }] })
    const count = Math.abs(nextRows.length - old.length)
    const fit = Math.max(1, Math.ceil((listHeight() || 480) / PITCH))
    const [first] = visible()
    const room = top >= 0 ? Math.max(1, Math.min(fit, fit - Math.max(0, top - Math.max(0, first)))) : fit
    const goneCount = !opens ? Math.min(count, room) : count > room ? Math.min(old.length - top - 1, room) : 0
    const gone = top >= 0 ? old.slice(top + 1, top + 1 + goneCount) : []
    folding = true
    try {
      slides.run(() => foldsOf(doc()).set(nextFolds), { dir: key, opens, rows: count, gone, back: 0 }, room)
    } finally { folding = false }
  }
  function moveCursor(to: number) {
    const list = rows(); if (!list.length) return
    const clamped = Math.max(0, Math.min(list.length - 1, to))
    cursorKey.set(list[clamped].key)
    const [first, last] = visible()
    if (ready() && first <= last && (clamped < first || clamped > last))
      ref?.scrollToIndex({ index: clamped, viewPosition: 0.5, animated: false })
  }
  function actKey(key: string) {
    const list = rows(); if (!list.length) return
    const cur = cursorIndex(), row = list[cur]
    if (!row) return
    if (key === 'ArrowDown') moveCursor(cur + 1)
    else if (key === 'ArrowUp') moveCursor(cur - 1)
    else if (key === 'Home') moveCursor(0)
    else if (key === 'End') moveCursor(list.length - 1)
    else if (key === 'ArrowLeft') {
      if (row.parent && !row.folded) fold(row.key)
      else {
        for (let p = cur - 1; p >= 0; p--) if (list[p].h.level < row.h.level) { moveCursor(p); break }
      }
    } else if (key === 'ArrowRight') {
      if (row.parent && row.folded) fold(row.key)
      else if (row.parent && cur + 1 < list.length) moveCursor(cur + 1)
    } else if (key === 'Enter') { focused.set(false); w.goHeading(doc(), row.i, true) }
    else if (key === ' ' || key === 'Space') w.goHeading(doc(), row.i, false)
  }
  function activateFocus(preferredKey?: string) {
    const list = rows(); if (!list.length) return
    if (preferredKey) cursorKey.set(preferredKey)
    else if (!where().has(cursorKey())) cursorKey.set(list[Math.max(0, marked())]?.key ?? list[0].key)
    w.active().view().ref?.blur()
    focused.set(true)
    boxRef?.focus()
  }
  effect(() => { if (w.editing() || w.held()) focused.set(false) })
  effect(() => {
    if (!focused() || w.editing() || w.held()) return
    const opts = { scope: 'app' as const, when: 'always' as const, overFocused: true }
    return keymap.bind({
      down: () => actKey('ArrowDown'),
      up: () => actKey('ArrowUp'),
      home: () => actKey('Home'),
      end: () => actKey('End'),
      left: () => actKey('ArrowLeft'),
      right: () => actKey('ArrowRight'),
      enter: () => actKey('Enter'),
      space: () => actKey('Space'),
      escape: () => { focused.set(false); w.active().view().ref?.focus() },
    }, opts)
  })
  effect(() => { const row = marked(), [first, last] = visible()
    if (ready() && first <= last && row >= 0 && (row < first || row > last))
      ref?.scrollToIndex({ index: row, viewPosition: 0.5, animated: false })
  }); return <View testID="outline-box" ref={node => { boxRef = node }}
    focusable={rows().length > 0}
    onFocus={() => activateFocus()} onBlur={() => focused.set(false)}
    onFocusIn={() => { const list = rows()
      if (list.length && !where().has(cursorKey())) cursorKey.set(list[Math.max(0, marked())]?.key ?? list[0].key)
      focused.set(true) }}
    onFocusOut={() => focused.set(false)}
    class="min-h-0 min-w-0 flex-1" onContextMenu={e => { if (rows().some(row => row.parent))
    w.showMenu({ kind: 'outline', at: e.pagePosition }) }}><List testID="outline" smoothWheel ref={node => { ref = node }}
    accessibilityLabel={t('大纲', 'Outline')}
    onLayout={e => { listHeight.set(e.bounds.size.height); ready.set(true) }}
    header={<View class="h-0">
      <Each of={slides.live().filter(one => one.gone.length)}>{one => <OutlineLeaving slide={one()}
        at={(where().get(one().dir) ?? 0) + 1} style={slides.rides(one())} inner={slides.inner(one())} />}</Each>
      <Each of={[doc()]}>{() => <View class="absolute inset-0" style={markedKey() ? slides.style(markedKey()!) : {}}>
        <View testID="outline-pill" class={`absolute left-3 right-2 top-0
          h-[30px] rounded-lg bg-accent/65 transition duration-200 motion-reduce:transition-none ${marked() < 0 ? 'opacity-0' :
          ''}`} style={{ translate: [0, Math.max(0, marked()) * PITCH] }} />
      </View>}</Each>
    </View>}
    each={rows()} estimatedItemSize={PITCH} keyExtractor={r => r ? r.key : ''}
    onViewableItemsChange={({ viewableItems }) => { const indexes = viewableItems.map(item => item.index)
      if (indexes.length) visible.set([Math.min(...indexes), Math.max(...indexes)])
    }} class={`min-h-0 min-w-0 flex-1 ${ring}`} contentClass="pt-1 pb-14">
    {(r, n) => { const at = () => marked() === n(), indent = () => (r()!.h.level - 1) * 12
      const cursorHere = () => focused() && cursorIndex() === n()
      // A title the rail cuts short is told whole beside its row; one that fits has nothing to add.
      const small = () => r()!.h.level > 2, room = signal(0), cut = () => room() > 0 && room() - 14 - indent() + 0.5 <
        measure(r()!.h.title, { size: small() ? 12 : 13 })
      return <View testID={`heading-${r()!.i}`} role="button" focusable={false} accessibilityLabel={r()!.h.title}
        accessibilityState={{ selected: at(), ...r()!.parent ? { expanded: !r()!.folded } : {} }}
        tooltip={<Tooltip placement="left" disabled={!cut()} class="max-w-[420px] rounded-lg border border-border
          bg-popover px-2 py-1 shadow-md"><Text testID="outline-title" class="text-xs text-popover-foreground">
          {r()!.h.title}</Text></Tooltip>}
        onPress={() => { cursorKey.set(r()!.key); w.goHeading(doc(), r()!.i) }}
        style={slides.style(r()!.key)}
        class={`group relative mb-0.5 ml-3 mr-2 h-[30px] cursor-pointer justify-center rounded-lg pr-2 transition
          duration-[130ms] motion-reduce:transition-none ${at() ? '' : 'hover:bg-accent/30'}
          ${cursorHere() ? 'ring-2 ring-primary/45' : ''} ${ring}`}>
        {/* The section read lies on the pill, its title in ink and in the weight of the others, so a title that fits
            is not cut as it is reached; no rule runs down the list. */}
        <Text testID={at() ? 'outline-mark' : undefined} style={{ paddingLeft: 14 + indent() }}
          onLayout={e => room.set(e.bounds.size.width)} class={`line-clamp-1
          ${small() ? 'text-[12px]' : 'text-[13px]'} ${at() ? 'text-foreground' :
          'text-muted-foreground group-hover:text-foreground'}`}>{r()!.h.title}</Text>
        {/* After the title, so the chevron lies over its indent and takes the press there. */}
        <If when={r()!.parent}>
          <View testID={`heading-fold-${r()!.i}`} role="button" focusable={false}
            accessibilityLabel={r()!.folded ? t('展开', 'Expand') : t('折叠', 'Collapse')}
            onPress={() => { fold(r()!.key); activateFocus(r()!.key) }} style={{ left: indent() + 1 }}
            class="absolute h-[30px] w-3 cursor-pointer items-center justify-center">
            <Image src={icons.chevronRight} class={`size-2.5 tint-muted-foreground transition duration-150
              motion-reduce:transition-none ${r()!.folded ? 'opacity-100' :
              'rotate-90 opacity-0 group-hover:opacity-100'}`} />
          </View>
        </If>
      </View> }}
  </List>
  {/* A document with no headings leaves the rail calm: a whisper in its middle, and no lesson. Without a document there is
      no outline to be missed. */}
  <If when={!rows().length && !w.vacant()}>
    <View class="absolute inset-0 items-center justify-center" style={{ pointerEvents: 'none' }}>
      <Text testID="outline-empty" class="text-xs text-muted-foreground opacity-60">{t('暂无大纲', 'No outline')}</Text>
    </View>
  </If>
  </View>
} // One dot marks a document that needs attention: amber with edits that are not saved, red when another program
// changed or removed its file. Clean open documents carry no dot. The most pressing one counts, never a second dot.
const TONES = ['', '', 'bg-warning', 'bg-destructive']
export const told = (level: number, inside = false) => [undefined, undefined,
  inside ? t('里面有未保存的文稿', 'Unsaved documents inside') : t('未保存', 'Not saved'),
  inside ? t('里面有被其他程序更改的文稿', 'Documents changed by another program inside') :
    t('文件已被其他程序更改', 'Changed by another program')][level]
export const Dot = (p: { level: number; id?: string; class?: string }) =>
  <View testID={p.id} class={`size-1.5 shrink-0 rounded-full ${TONES[p.level]} ${p.class ?? ''}`} />
// Per-level sidebar tree indentation: 14pt up to depth 6, gently compressed to 10pt past depth 6 so deeply nested
// files remain readable.
export const treeIndent = (depth: number) => depth <= 6 ? depth * 14 : 84 + (depth - 6) * 10
// The fade must hide the end of a long name. Only the active row has a solid Fill, so blend the other
// rows' 45% tint with the paper before making the stop opaque.
const tintedRow = computed(() => {
  const accent = token('sidebar-accent'), paper = token('background')
  return '#' + [1, 3, 5].map(i => {
    const channel = (hex: string) => parseInt(hex.slice(i, i + 2), 16)
    return Math.round(channel(accent) * 0.45 + channel(paper) * 0.55).toString(16).padStart(2, '0')
  }).join('')
})
export const rowActionsBg = (live: boolean) => {
  const hex = live ? token('sidebar-accent').slice(0, 7) : tintedRow()
  return { backgroundImage: `linear-gradient(90deg, ${hex}00 0%, ${hex}E6 24%, ${hex}FF 44%)` }
}
// Auto-fit width for a double press on `#splitter`, bounded between `224` and the window's proportional `sideCap()`.
export function fitSide() {
  let best = 0, seen = 0
  for (const doc of w.others().slice(0, 120)) {
    best = Math.max(best, 74 + Math.ceil(measure(w.displayTitle(doc).label, { size: 13 })))
  }
  if (w.folder()) {
    const tools = w.expanded().length ? 76 : 52
    best = Math.max(best, 44 + tools + Math.ceil(measure(nameOf(w.folder()), { size: 12 })))
    const opened = new Set(w.expanded())
    const walk = (items: TreeItem[], depth: number) => {
      for (const item of items) {
        if (seen >= 500) return
        if (!item.id.endsWith('\0naming')) {
          seen++
          best = Math.max(best, 72 + treeIndent(depth) + Math.ceil(measure(item.label, { size: 13 })))
        }
        if (item.children && opened.has(item.id)) walk(item.children, depth + 1)
      }
    }
    walk(w.tree(), 0)
  }
  return best ? Math.max(SIDE_MIN, Math.min(best, sideCap())) : 0
}
// The fill of the row of the document in the window, one view for all rows of a list, that glides to another row as another
// document is shown. When rows come or go it stays with its own, however that one gets to its new place.
function Fill(p: { id: string; at: () => number; pitch: number; top: number; class: string; rows: () => number }) {
  let tile: ViewRef | undefined, doc = untracked(w.active), was = untracked(p.at), many = untracked(p.rows)
  effect(() => { const now = w.active(), at = p.at(), rows = p.rows()
    if (!untracked(reduceMotion) && now !== doc && at >= 0 && was >= 0 && rows === many) tile?.animateLayout(glideTo)
    doc = now; was = at; many = rows })
  return <View testID={p.id} ref={node => { tile = node }} class={`absolute inset-x-0 rounded-lg bg-sidebar-accent
    ${p.at() < 0 ? 'opacity-0' : ''} ${p.class}`}
    style={{ top: p.top + Math.max(0, p.at()) * p.pitch, pointerEvents: 'none' }} />
}
// The documents open in the window that the folder's tree has no row for, or all of them without a folder. Their dots
// and icons stand in line with those of the tree's first level.
function Documents(p: { below: () => ViewRef | undefined }) {
  let opener: ViewRef | undefined, list: ViewRef | undefined
  const shown = w.others; let many = untracked(() => shown().length)
  // One that is closed leaves its place to what is below it, which closes up: its rows, and the files.
  effect(() => { const now = shown().length
    if (!untracked(reduceMotion) && many - now === 1) (now ? list : w.folder() ? p.below() : undefined)?.animateLayout(steady)
    many = now })
  const menu = (doc: Doc, at: { x: number; y: number }) => {
    if (doc.path()) w.showMenu({ kind: 'file', at, target: { path: doc.path(), directory: false } }) }
  // Without a folder the head of the list stays also when nothing is open: its buttons are the way to a folder.
  return <If when={shown().length || !w.folder()}>
    <View testID="open-docs" ref={node => { list = node }} class="min-w-0 gap-0.5 px-2 pb-1.5">
      <View class="h-7 min-w-0 flex-row items-center pl-2">
        <Text class="min-w-0 flex-1 text-[11px] font-medium text-muted-foreground line-clamp-1">{w.folder() ?
          t('其他已打开的', 'Also Open') : t('已打开文稿', 'Open Documents')}</Text>
        <Tool small icon="plus" id="open-new" label={t('新建文稿', 'New Note')} keys={keysOf(rowOf('new'))[0]}
          onPress={() => run(w, 'new')} />
        <If when={!w.folder()}>
          <Tool small icon="folderOpen" id="open-folder" label={t('打开', 'Open')} view={node => { opener = node }}
            onPress={() => w.showMenu({ kind: 'open', at: opener! })} />
        </If>
      </View>
      <View class="-mb-0.5 h-0">
        <Fill id="open-docs-fill" at={() => shown().indexOf(w.active())} rows={() => shown().length} pitch={32} top={0}
          class="h-[30px]" /></View>
      <Each of={shown()}>{(doc, i) => { const live = () => doc() === w.active()
        const level = () => { const s = standing(doc()); return s > 1 ? s : 0 }
        const info = () => w.displayTitle(doc())
        return <View testID={`doc-${i()}`} role="button" accessibilityLabel={info().label}
          accessibilityState={{ selected: live() }} accessibilityDescription={told(level())}
          onPress={() => w.activate(doc())} onContextMenu={e => menu(doc(), e.pagePosition)}
          tooltip={doc().path() ? tip(doc().path()) : undefined}
          class={`group relative h-[30px] min-w-0 cursor-pointer flex-row items-center gap-1.5 rounded-lg pl-1.5 pr-1.5
            ${live() ? '' : 'hover:bg-sidebar-accent/45 focus-within:bg-sidebar-accent/45'} ${ring}`}>
          {/* Only unsaved or conflicted documents wear a dot; the 12-point slot keeps the icons aligned with the tree. */}
          <View class="size-3 shrink-0 items-center justify-center">
            <If when={level()}><Dot level={level()} id={`doc-dot-${i()}`} /></If>
          </View>
          <Image src={icons.fileText} class="size-4 shrink-0 tint-muted-foreground" />
          <View testID={`doc-title-${i()}`} class="min-w-0 flex-1 flex-row items-center gap-1">
            <If when={info().parent}>
              <Text style={middleEllipsis} class="max-w-[46%] shrink text-[13px] text-muted-foreground line-clamp-1">
                {info().parent + ' /'}</Text>
            </If>
            <Text style={middleEllipsis} class={`min-w-0 flex-1 text-[13px] line-clamp-1 ${live() ?
              'font-medium text-foreground' : 'text-sidebar-foreground'}`}>{info().name}</Text>
          </View>
          <View style={{ ...rowActionsBg(live()), pointerEvents: 'box-none' }}
            class="absolute inset-y-0 right-0 flex-row items-center rounded-r-lg pl-4 pr-0.5 opacity-0 transition
              duration-[130ms] motion-reduce:transition-none group-hover:opacity-100 group-focus-visible:opacity-100
              group-focus-within:opacity-100">
            <Tool icon="x" id={`doc-close-${i()}`} label={t('关闭文稿', 'Close Document')}
              keys={live() ? keysOf(rowOf('close'))[0] : undefined} onPress={() => w.invoke(() => w.close(doc()))} />
          </View>
        </View> }}</Each>
    </View>
  </If>
}
const RowIcon = (p: { path: string; folder: boolean }) => <Image class={`size-4 ${p.folder ? 'tint-folder' :
  isOpenable(p.path) ? 'tint-muted-foreground' : 'tint-muted-foreground opacity-60'}`}
  src={p.folder ? icons.folder : isMarkdownFile(p.path) ? icons.fileText : isTextFile(p.path) ? icons.code :
    icons.fileText} />
// The name of a new note or folder, typed in its row. What is typed outlives the row being drawn again.
let named: Naming | undefined; const typed = signal('')
function NameRow(p: { depth: number; width: number; style?: object }) { const at = w.naming()!, fresh = named !== at
  if (fresh) { named = at; typed.set(at.name) }
  const stem = at.directory ? at.name.length : at.name.length - extname(at.name).length, since = Date.now()
  let leave: ReturnType<typeof setTimeout> | undefined; cleanup(() => clearTimeout(leave))
  return <View testID="naming" class="h-[30px] min-w-0 flex-row items-center gap-1.5"
    style={{ paddingLeft: 6 + treeIndent(p.depth), width: p.width, ...p.style }}>
    <View class="size-3" />
    <Image src={at.directory ? icons.folder : icons.fileText}
      class={at.directory ? 'size-4 tint-folder' : 'size-4 tint-muted-foreground'} />
    {/* Return keeps the focus, so a name the disk refused is typed over in place. */}
    <Input testID="naming-input" autoFocus autoCorrect={false} autoCapitalize="none" value={typed()}
      submitBehavior="submit"
      accessibilityLabel={at.directory ? t('新文件夹名称', 'New folder name') : t('新文稿名称', 'New note name')}
      ref={ref => { if (fresh) ref.setSelection(0, stem) }} onChange={e => {
        typed.set(e.value); if (w.namingProblem()) w.namingProblem.set('') }}
      onSubmit={() => w.invoke(() => w.finishNaming(typed()))} onFocus={() => clearTimeout(leave)}
      onBlur={() => { if (Date.now() - since > 500) leave = setTimeout(() => w.cancelNaming(), 160) }}
      class="mr-1 h-6 min-w-0 flex-1 rounded-md border border-primary/60 bg-card px-1.5 text-[13px]
        text-foreground" />
  </View>
} // The rows of a folder that shuts, where they stood, until those after it have slid over them, or those that go out of
// sight below one that opens.
type Gone = { id: string; label: string; depth: number; folder: boolean; open: boolean }
function Leaving(p: { slide: Slide<Gone>; at: number; width: number; style: object; inner: object }) {
  const tall = p.slide.opens ? p.slide.gone.length * 30 : p.slide.drawn * 30
  return <View accessibilityElementsHidden class={`absolute left-0 ${p.slide.opens ? '' : 'overflow-hidden'}`}
    style={{ top: p.at * 30, width: p.width, height: tall, pointerEvents: 'none', ...p.style }}>
    <View style={{ height: tall, ...p.inner }}>
      {p.slide.gone.map((row, i) => { const live = () => !row.folder && row.id === w.active().path()
        const level = () => row.open ? 0 : w.standings().get(row.id) ?? 0
        return <View testID={'leaving-' + row.label} class={`absolute h-7 min-w-0 flex-row items-center gap-1.5 rounded-lg pr-1.5
          ${live() ? 'bg-sidebar-accent' : ''}`}
          style={{ top: i * 30 + 1, paddingLeft: 6 + treeIndent(row.depth), width: p.width }}>
          <View class="size-3 items-center justify-center">
            <If when={row.folder}><Image src={icons.chevronRight} class={`size-3 tint-muted-foreground ${row.open ? 'rotate-90' : ''}
              ${level() ? 'opacity-0' : ''}`} /></If>
            <If when={level()}><Dot level={level()} class="absolute" /></If>
          </View>
          <RowIcon path={row.id} folder={row.folder} />
          <Text style={middleEllipsis} class={`flex-1 text-[13px] line-clamp-1 ${live() ? 'font-medium text-foreground' : 'text-sidebar-foreground'}`}>
            {row.label}</Text>
        </View> })}
    </View>
  </View>
}
// The files of the open folder. Without one the pane offers to open one. A press on a note opens it; a press on
// a folder opens or closes it, and a second press does no more: the folder shown stays the one that was opened.
const TREE_PAD_BOTTOM = 56, ASYNC_SLIDE_MS = 120
function Files() {
  const ready = signal(false), root = (): Target => ({ path: w.folder(), directory: true, root: true })
  // A row is as wide as the pane, whatever its name: the name ends in an ellipsis across the full resting row width.
  const span = signal(0)
  // An entry is dragged onto a folder, onto anything in it, or beside the rows, which is the top of the tree. What
  // would take it is lit: the folder's row and what it shows, or the whole tree.
  const carry = createCarry(); cleanup(() => carry.stop())
  const away = (path: string) => !!carry.from() && under(path, carry.from())
  const lit = computed(() => { const dir = carry.into(), rows: string[] = []
    const walk = (items: TreeItem[]) => { for (const { id, children } of items) {
      if (id !== dir && under(id, dir)) rows.push(id); if (children && w.expanded().includes(id)) walk(children) } }
    if (dir && dir !== w.folder()) walk(w.tree()); return rows })
  // A press on a folder opens or shuts it, and the rows after it slide to their places. When a tree that is scrolled
  // down is left with too few rows it scrolls back by itself: how far is known from where it stands before the change.
  const where = computed(() => new Map(w.treeRows().map((id, i) => [id, i])))
  const opened = computed(() => new Set(w.expanded()))
  const slides = createSlides<Gone>(
    where,
    id => id.endsWith('\0naming') ? w.naming()?.dir + '\0naming' === id : opened().has(id),
    (id, dir) => dir.endsWith('\0naming') ? id === dir : under(id, dir),
    30,
    (id, map) => {
      if (!id.endsWith('\0naming')) return map.get(id)
      const parent = id.slice(0, -'\0naming'.length)
      return parent === w.folder() ? -1 : map.get(parent)
    },
  )
  let head: ViewRef | undefined, folding = false, foldSeq = 0; const height = signal(0), wide = () => Math.max(0, span() - 16)
  type PendingAsync = { dir: string; seq: number; at: number; top: number; oldLen: number; from: number; measured: boolean; afterRows: Gone[] }
  let pendingAsync: PendingAsync | undefined
  // Clear any in-flight fold slide when visible tree rows change externally (e.g. showAllFiles / showHidden rescan),
  // without aborting an active slide when `ahead()` prefetches collapsed subfolders in the background.
  let knownRows = untracked(w.treeRows)
  effect(() => {
    w.folders(); w.naming()
    const now = untracked(w.treeRows)
    const changed = now.length !== knownRows.length || now.some((id, i) => id !== knownRows[i])
    knownRows = now
    if (changed && !folding) slides.clear()
  })
  const fit = () => Math.max(1, Math.ceil(height() / 30))
  function finishAsyncExpand(id: string) {
    const p = pendingAsync
    if (!p || p.dir !== id) return
    pendingAsync = undefined
    if (p.seq !== foldSeq || !opened().has(id) || Date.now() - p.at > ASYNC_SLIDE_MS || !p.measured || untracked(reduceMotion)) {
      knownRows = untracked(w.treeRows)
      return
    }
    const now = untracked(w.treeRows), rows = now.length - p.oldLen
    if (rows <= 0) { knownRows = now; return }
    const viewH = height(), clampedFrom = Math.max(0, p.from), dirTop = p.top * 30
    if (viewH > 0 && (dirTop + 30 < clampedFrom || dirTop > clampedFrom + viewH)) { knownRows = now; return }
    const room = viewH > 0 ? Math.max(1, Math.min(fit(), Math.ceil((clampedFrom + viewH) / 30) - (p.top + 1))) : fit()
    const gone = rows > room ? p.afterRows.slice(0, Math.min(p.afterRows.length, room)) : []
    folding = true
    try { slides.run(() => { knownRows = now }, { dir: id, opens: true, rows, gone, back: 0 }, room) }
    finally { folding = false }
  }
  function runNamingSlide(dir: string, opens: boolean, commit: () => void) {
    const key = dir + '\0naming', room = fit()
    folding = true
    try {
      slides.run(() => { commit(); knownRows = untracked(w.treeRows) },
        { dir: key, opens, rows: 1, gone: [], back: 0 }, room)
    } finally { folding = false }
  }
  function fold(next: string[]) {
    pendingAsync = undefined
    const was = w.expanded(), removed = was.filter(id => !next.includes(id)), added = next.filter(id => !was.includes(id))
    let dir = removed[0] ?? added[0], opens = !was.includes(dir)
    const singleRootCollapse = !added.length && removed.length > 1 ?
      removed.find(top => removed.every(other => under(other, top))) : undefined
    if (singleRootCollapse) { dir = singleRootCollapse; opens = false }
    else if (!dir || removed.length + added.length > 1) {
      foldSeq++; slides.clear(); w.expand(next); knownRows = untracked(w.treeRows); return
    }
    const seq = ++foldSeq
    const go = (from = 0, measured = true) => {
      if (seq !== foldSeq || opened().has(dir) === opens) return
      const now = singleRootCollapse ? next : opens ? [...w.expanded().filter(id => id !== dir), dir] :
        w.expanded().filter(id => id !== dir)
      const old = w.treeRows(), top = old.indexOf(dir), to = w.rowsWith(now)
      if (top < 0) { w.expand(now); knownRows = untracked(w.treeRows); return }
      // Un-prefetched folder (>24th child): commit expanded state immediately so the chevron turns, and let fast
      // `browse(dir)` completions (<= 120ms) launch the spring slide smoothly inside the same batch.
      if (opens && to.length === old.length && !w.folders().has(dir)) {
        pendingAsync = { dir, seq, at: Date.now(), top, oldLen: old.length, from, measured, afterRows: after(top, fit()) }
        folding = true
        try { w.expand(now); knownRows = untracked(w.treeRows) } finally { folding = false }
        return
      }
      const viewH = height(), clampedFrom = Math.max(0, from), left = to.length * 30 + TREE_PAD_BOTTOM - viewH
      const back = opens ? 0 : Math.max(0, clampedFrom - Math.max(0, left))
      // When the toggled folder is scrolled out of view, scroll-back exceeds the viewport, or `head` was unmounted
      // while deeply scrolled, snap cleanly instead of launching rows from off-screen.
      const dirTop = top * 30
      if (!measured || (viewH > 0 && (dirTop + 30 < clampedFrom || dirTop > clampedFrom + viewH || back > viewH))) {
        folding = true
        try { slides.clear(); w.expand(now); knownRows = untracked(w.treeRows) } finally { folding = false }
        return
      }
      const room = viewH > 0 ? Math.max(1, Math.min(fit(), Math.ceil((clampedFrom + viewH) / 30) - (top + 1))) : fit()
      const rows = Math.abs(to.length - old.length)
      const gone = !opens ? Math.min(rows, room) : rows > room ? Math.min(old.length - top - 1, room) : 0
      folding = true
      try { slides.run(() => { w.expand(now); knownRows = untracked(w.treeRows) }, { dir, opens, rows, gone: after(top, gone), back }, room) }
      finally { folding = false }
    }
    if (w.treeRows().length * 30 + TREE_PAD_BOTTOM <= height() || !head || !tree) return go(0, true)
    if (opens && !w.folders().has(dir)) {
      const old = w.treeRows(), top = old.indexOf(dir)
      if (top >= 0) {
        const now = [...w.expanded().filter(id => id !== dir), dir]
        const rec: PendingAsync = { dir, seq, at: Date.now(), top, oldLen: old.length, from: 0, measured: true, afterRows: after(top, fit()) }
        pendingAsync = rec
        folding = true
        try { w.expand(now); knownRows = untracked(w.treeRows) } finally { folding = false }
        w.invoke(async () => {
          const [a, b] = await Promise.all([tree!.node.measure(), head!.measure()])
          if (pendingAsync === rec) {
            rec.measured = !!(a && b)
            rec.from = a && b ? Math.max(0, a.pagePosition.y - b.pagePosition.y) : 0
          }
        })
        return
      }
    }
    w.invoke(async () => {
      const [a, b] = await Promise.all([tree!.node.measure(), head!.measure()])
      if (!a || !b) return go(0, false)
      go(Math.max(0, a.pagePosition.y - b.pagePosition.y), true)
    })
  }
  w.bindTreeHooks({ naming: runNamingSlide, collapse: () => fold([]) })
  cleanup(() => w.bindTreeHooks(undefined))
  // As many rows as there is room for, after the one at `at`.
  function after(at: number, most: number) { const rows: Gone[] = []; let i = 0
    const walk = (items: TreeItem[], depth: number) => { for (const { id, label, children, expandable } of items) {
      if (rows.length >= most) return
      if (i++ > at) rows.push({ id, label, depth, folder: !!expandable, open: opened().has(id) })
      if (children && opened().has(id)) walk(children, depth + 1) } }
    walk(w.tree(), 0); return rows }
  let more: ViewRef | undefined, tree: TreeRef | undefined, area: ViewRef | undefined; effect(() => { const id = w.revealed()
    if (id && ready() && w.hasInTree(id)) { tree?.revealItem(id); w.revealed.set('') } })
  // With no folder open the sidebar holds the open documents alone: the one way to a folder is the button at
  // their head, whose menu also has the folders opened before.
  const empty = <View class="min-h-0 flex-1" />
  return <View class="min-h-0 min-w-0 flex-1">
    <Documents below={() => area} />
    <If when={w.folder()} else={empty}>
      <View testID="files" ref={node => { area = node }} class="min-h-0 min-w-0 flex-1" {...carry.takes(w.folder)} onContextMenu={e => {
        const picked = e.pointerType === null ? w.entryOf(w.chosen()) : undefined
        w.showMenu({ kind: 'file', at: e.pagePosition,
          target: picked ? { path: picked.path, directory: picked.directory } : root() }) }}>
        <View class="h-8 min-w-0 flex-row items-center gap-0.5 pl-3 pr-1.5">
          <Image src={icons.folderOpen} class="mr-1 size-3.5 shrink-0 tint-folder" />
          <Text testID="folder-name" style={middleEllipsis} class="min-w-0 flex-1 text-xs font-semibold text-muted-foreground line-clamp-1">
            {nameOf(w.folder())}</Text>
          <If when={w.expanded().length > 0}>
            <Tool small icon="chevronsDownUp" id="collapse-all" label={t('全部折叠', 'Collapse All')}
              onPress={() => fold([])} />
          </If>
          <Tool small icon="plus" id="new-note" label={t('新建文稿', 'New Note')}
            onPress={() => w.invoke(() => w.startNaming(w.folder()))} />
          <Tool small icon="more" id="folder-menu" label={t('更多操作', 'More')} view={node => { more = node }}
            onPress={() => w.showMenu({ kind: 'file', at: more!, target: root() })} />
        </View>
        <If when={w.naming() && w.namingProblem()}>
          <Text testID="naming-problem" role="alert" class="px-4 pb-1 text-xs leading-5 text-destructive">
            {w.namingProblem()}</Text>
        </If>
        {/* No `reveal`: it slides a row drawn in a reused cell in from where the cell was parked, far above the
          list, so the first row of a folder opened again was missing for a third of a second. `fold` does it instead.
          A list cuts off what is drawn past its rows, so it is at least as tall as the tree. */}
        <View testID="tree-area" class="group/tree relative min-h-0 min-w-0 flex-1" dragValue={carry.held()}
          onTouchEnd={carry.release} onTouchCancel={carry.release}
          dragPreview={<If when={carry.held()}>{held => <View testID="carried" class="ml-2.5 mt-2 h-[30px] max-w-60
            flex-row items-center gap-1.5 rounded-lg border border-border bg-popover pl-2 pr-3 shadow-lg">
            <RowIcon path={held().path} folder={held().directory} />
            <Text style={middleEllipsis} class="shrink text-[13px] text-foreground line-clamp-1">{nameOf(held().path)}</Text></View>}</If>}>
          <Tree testID="tree" ref={node => { tree = node }} items={w.tree()} header={<View class="-mb-0.5 h-0"
            ref={node => { head = node }}>
            <Each of={slides.live().filter(one => one.gone.length)}>{one => <Leaving slide={one()} width={wide()}
              at={(where().get(one().dir) ?? 0) + 1} style={slides.rides(one())}
              inner={slides.inner(one())} />}</Each>
            <View class="absolute inset-0" style={slides.style(w.active().path())}>
              <Fill id="tree-fill" at={() => w.treeRows().indexOf(w.active().path())} rows={() => w.treeRows().length}
                pitch={30} top={1} class={`h-7 ${away(w.active().path()) ? 'group-data-dragging/tree:opacity-[.38]' : ''}`} />
            </View>
          </View>}
            onLayout={e => { span.set(e.bounds.size.width); height.set(e.bounds.size.height); ready.set(true) }}
            selected={w.chosen()} onSelectedChange={({ selected }) => w.chosen.set(selected)}
            expanded={w.expanded()} onExpandedChange={e => fold(e.expanded)} accessibilityLabel={t('文件', 'Files')}
            itemClass={carry.from() ? entry : entry + ring} class="min-h-0 min-w-0 flex-1"
            listClass="grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(min-content,1fr)] gap-0.5 px-2 pb-14"
            empty={<Text class="p-4 text-xs leading-5 text-muted-foreground">
              {prefs().showAllFiles ? t('这个文件夹是空的。', 'This folder is empty.') :
                t('这个文件夹里没有 Markdown 文件。', 'No Markdown files in this folder.')}</Text>}
            onExpand={({ id }) => w.invoke(() => w.browse(id, false, () => finishAsyncExpand(id)))} onAction={({ id }) => {
              if (!id.includes('\0') && w.entryOf(id)?.directory === false) w.invoke(() =>
                isOpenable(id) ? w.open(id) : w.revealInFolder(id).then(() =>
                  w.notify(t('已在文件管理器中显示', 'Shown in the file manager')))) }}
            renderItem={e => { if (e.id.endsWith('\0naming')) return <NameRow depth={e.depth}
                width={wide()} style={slides.style(e.id)} />
              const target = { path: e.id, directory: e.folder }, dir = homeOf(e.id, e.folder), { from, into } = carry
              const taking = () => e.folder && into() === e.id
              let more: ViewRef | undefined
              const menu = (at: ViewRef | { x: number; y: number }) => { if (e.disabled) return
                w.chosen.set(e.id); w.showMenu({ kind: 'file', at, target }) }
              const live = () => !e.folder && e.id === w.active().path()
              // The dot of an open note, or of the notes open in a folder while it is shut.
              const level = computed(() => e.folder && w.expanded().includes(e.id) ? 0 : w.standings().get(e.id) ?? 0)
              const shut = () => { const doc = w.tabs().find(tab => tab.path() === e.id); return doc && w.close(doc) }
              const openable = e.folder || isOpenable(e.id)
              const indent = treeIndent(e.depth)
              const cut = () => !e.disabled && wide() > 0 && wide() - indent - 52 + 0.5 < measure(e.label, { size: 13 })
              const pick = e.folder || e.disabled ? undefined : () => { w.chosen.set(e.id)
                w.invoke(() => openable ? w.open(e.id) : w.revealInFolder(e.id).then(() =>
                  w.notify(t('已在文件管理器中显示', 'Shown in the file manager')))) }
              return <View testID={'file-' + e.label} accessibilityState={{ selected: live() }} focusable={false}
                accessibilityDescription={told(level(), e.folder)}
                tooltip={<Tooltip placement="right" disabled={!cut()} class="max-w-[420px] rounded-lg border border-border
                  bg-popover px-2 py-1 shadow-md"><Text testID="tree-tooltip" class="text-xs text-popover-foreground">
                  {e.label}</Text></Tooltip>}
                class={`relative h-7 min-w-0 flex-row items-center gap-1.5 rounded-lg pr-1.5 ${taking() ?
                  'bg-primary/10 ring-[1.5px] ring-inset ring-primary/70' : live() || from() ? '' :
                  `group-hover:bg-sidebar-accent/45 group-selected:bg-sidebar-accent/45
                  group-focus-visible:bg-sidebar-accent/45 focus-within:bg-sidebar-accent/45`} ${away(e.id) ?
                  'group-data-dragging/tree:opacity-[.38]' : ''}`} onPress={pick}
                style={{ paddingLeft: 6 + indent, width: wide(), ...slides.style(e.id) }}
                onMouseEnter={() => carry.hover(e.disabled ? undefined : target)} onMouseLeave={() => carry.hover()}
                onTouchStart={at => { if (!e.disabled) carry.press(target, at.nativeEvent.pointerType === 'touch') }}
                onContextMenu={at => menu(at.pagePosition)}>
                {/* As tall as a row with the space around it, so no gap between two rows takes the drag away. */}
                <View {...carry.takes(() => dir, target)} style={{ pointerEvents: 'none' }}
                  class={`absolute inset-x-0 -inset-y-px ${lit().includes(e.id) ? 'bg-primary/10' : ''}
                    ${lit()[0] === e.id ? 'rounded-t-lg' : ''} ${lit().at(-1) === e.id ? 'rounded-b-lg' : ''}`} />
                {/* The dot has the chevron's place, which a note leaves empty. On a shut folder the chevron is back under
                    the pointer and where the keyboard is. */}
                <View class="size-3 shrink-0 items-center justify-center">
                  <If when={e.folder}><Image src={icons.chevronRight} class={`size-3 tint-muted-foreground transition
                    duration-[160ms] motion-reduce:transition-none group-aria-expanded:rotate-90 ${level() ?
                    'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100' : ''}`} /></If>
                  <If when={level()}><Dot level={level()} id={'file-dot-' + e.label} class={`absolute ${e.folder ?
                    'transition duration-[160ms] motion-reduce:transition-none group-hover:opacity-0 ' +
                    'group-focus-visible:opacity-0' : ''}`} /></If>
                </View>
                <RowIcon path={e.id} folder={e.folder} />
                <Text style={middleEllipsis} class={`min-w-0 flex-1 text-[13px] line-clamp-1 ${live() ? 'font-medium text-foreground' :
                  openable ? 'text-sidebar-foreground' : 'text-muted-foreground'}`}>{e.label}</Text>
                <If when={!e.disabled}>
                  <View style={{ ...rowActionsBg(live()), pointerEvents: from() ? 'none' : 'box-none' }}
                    class={`absolute inset-y-0 right-0 flex-row items-center rounded-r-lg pl-4 pr-0.5 opacity-0
                      transition duration-[130ms] motion-reduce:transition-none ${from() ? '' :
                      'group-hover:opacity-100 group-focus-visible:opacity-100 focus-within:opacity-100'}`}>
                    <If when={e.folder}>
                      <Tool icon="plus" id={'file-new-' + e.label} label={t('在此新建文稿', 'New Note Here')}
                        onPress={() => w.invoke(() => w.startNaming(e.id))} />
                    </If>
                    <If when={!e.folder && (live() || level())}>
                      <Tool icon="x" id={'file-close-' + e.label} label={t('关闭文稿', 'Close Document')}
                        keys={live() ? keysOf(rowOf('close'))[0] : undefined} onPress={() => w.invoke(shut)} />
                    </If>
                    <Tool icon="more" id={'file-menu-' + e.label} label={t('更多操作', 'More')}
                      view={node => { more = node }} onPress={() => menu(more!)} />
                  </View>
                </If>
              </View> }} />
          <If when={carry.into() && carry.into() === w.folder()}>
            <View testID="tree-lit" style={{ pointerEvents: 'none' }} class="absolute inset-x-1 bottom-1 top-0
              rounded-lg bg-primary/5 ring-[1.5px] ring-inset ring-primary/55" />
          </If>
        </View>
      </View>
    </If>
  </View>
} // The left sidebar holds the files; inner list padding (`pb-14`) lets rows scroll continuously behind `<Dock />`.
export function Sidebar() {
  return <View class="min-h-0 min-w-0 flex-1"><Files /></View>
}; export function FindBar() {
  const f = w.finder, found = () => !f.query() ? '' : (f.current() < 0 ? '' : f.current() + 1 + '/') + f.total()
  const hold = (id: string) => () => { f.typing = id }
  const drop = (id: string) => () => { if (f.typing === id) f.typing = '' }
  cleanup(() => { f.field = undefined; f.typing = '' })
  const option = (id: string, icon: IconName, label: string, on: typeof f.regex) =>
    <Tool icon={icon} id={id} label={label} on={on()} onPress={() => { on.update(v => !v); f.schedule(0) }} />
  const firstRowH = signal(28), secondRowH = signal(28)
  // The second row stands where it will be from the start, and the lower edge of the bar uncovers it or goes over it.
  let bar: ViewRef | undefined, tall = untracked(f.replacing); const second = lingers(() => f.replacing() || undefined, 300)
  effect(() => { const now = f.replacing(); if (now === tall) return; tall = now; if (!untracked(reduceMotion)) bar?.animateLayout(steady) })
  const barHeight = () => 14 + firstRowH() + (f.replacing() ? 6 + secondRowH() : 0)
  // Two columns on one grid: the chevron stands beside the query and stays there as the second row opens, and the
  // fields of both rows begin at the same edge in the column beside it.
  return <Hang id="find-bar" view={node => { bar = node }} leaving={() => !f.visible()} height={barHeight}
    class={float + ' w-[460px] flex-row items-start gap-1 overflow-hidden'}>
    <View testID="toggle-replace" role="button" accessibilityLabel={t('替换', 'Replace')}
      disabled={w.reading()} accessibilityState={{ expanded: f.replacing() }} tooltip={tip(t('替换', 'Replace'))}
      onPress={() => f.replacing.update(on => !on)}
      class={`h-7 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md ${glide} hover:bg-accent disabled:opacity-40
        ${ring}`}>
      <Image src={icons.chevronRight} class={`size-3.5 tint-muted-foreground transition duration-150
        motion-reduce:transition-none ${f.replacing() ? 'rotate-90' : ''}`} />
    </View>
    <View class="min-w-0 flex-1 gap-1.5">
      <View onLayout={e => { const h = Math.max(28, Math.round(e.bounds.size.height))
        if (h !== untracked(firstRowH)) firstRowH.set(h) }}
        class="min-w-0 flex-row flex-wrap items-center gap-x-0.5 gap-y-1">
        <Input testID="query" ref={ref => { f.field = ref; ref.setSelection(0, f.query().length) }}
          class={field + ' min-w-[120px]'}
          autoFocus selectTextOnFocus autoCorrect={false} autoCapitalize="none" placeholder={t('查找', 'Find')}
          submitBehavior="submit" value={f.query()} onSubmit={() => f.move(1)}
          onChange={e => { f.query.set(e.value); f.schedule() }} onFocus={hold('query')} onBlur={drop('query')} />
        <View class="shrink-0 flex-row items-center gap-0.5">
          {option('find-case-sensitive', 'caseSensitive', t('区分大小写', 'Case Sensitive'), f.caseSensitive)}
          {option('find-whole-word', 'wholeWord', t('全字匹配', 'Whole Word'), f.wholeWord)}
          {option('find-regex', 'regex', t('正则表达式', 'Regular Expression'), f.regex)}
          <If when={f.selectionAvailable()}>
            {option('find-in-selection', 'textSelect', t('选区内查找', 'Find in Selection'), f.inSelection)}</If>
        </View>
        <View class="ml-auto shrink-0 flex-row items-center gap-0.5">
          <Text testID="find-count" class={`px-1 text-[11px] tabular-nums ${f.total() ? 'text-muted-foreground' : 'text-warning'}`}>
            {found()}</Text>
          <Tool icon="chevronRight" class="-rotate-90" id="prev" label={t('上一处', 'Previous')}
            onPress={() => f.move(-1)} />
          <Tool icon="chevronRight" class="rotate-90" id="next" label={t('下一处', 'Next')} onPress={() => f.move(1)} />
          <Tool icon="x" id="find-close" label={t('关闭', 'Close')} onPress={() => f.close()} />
        </View>
      </View>
      <If when={second()}>
        <View onLayout={e => { const h = Math.max(28, Math.round(e.bounds.size.height))
          if (h !== untracked(secondRowH)) secondRowH.set(h) }}
          class="min-w-0 flex-row flex-wrap items-center gap-1" accessibilityElementsHidden={!f.replacing()}
          style={{ pointerEvents: f.replacing() ? 'auto' : 'none' }}>
          <Input testID="replacement" class={field + ' min-w-[120px]'} autoCorrect={false} autoCapitalize="none" submitBehavior="submit"
            value={f.replacement()} placeholder={t('替换为', 'Replace with')}
            onChange={e => f.replacement.set(e.value)} onSubmit={() => f.replace(false)}
            onFocus={hold('replacement')} onBlur={drop('replacement')} />
          <View class="ml-auto shrink-0 flex-row items-center gap-1">
            <Action compact id="replace" label={t('替换', 'Replace')} onPress={() => f.replace(false)} />
            <Action compact id="replace-all" label={t('全部', 'All')} name={t('全部替换', 'Replace All')}
              onPress={() => f.replace(true)} />
          </View>
        </View>
      </If>
    </View>
  </Hang> }
const web = (url: string) => /^(?:https?|mailto):/i.test(url.trim())
const copyLink = (url: string) => w.invoke(async () => {
  await w.copy(url.trim()); w.notify(t('已复制链接地址', 'Link address copied')) })
const morphMarks: IconName[] = ['bold', 'italic', 'underline', 'strike', 'highlight', 'code']
export function LinkCard(p: { leaving?: () => boolean } = {}) {
  const leaving = p.leaving ?? (() => false)
  const editor = w.active().editor()
  const initial = editor ? ((editor.getAttributes('link') as { href?: string }).href ?? '') : ''
  const hadLink = !!editor && (!!initial || editor.isActive('link'))
  const url = signal(initial || (untracked(w.linkPrefill) ?? '')), close = () => w.showPanel(null)
  let edited = false, inputRef: InputRef | undefined
  effect(() => {
    const prefill = w.linkPrefill()
    if (prefill && !hadLink && !edited && !untracked(url)) {
      url.set(prefill)
      inputRef?.setSelection(0, prefill.length)
    }
  })
  const apply = () => { if (!hadLink && !url().trim()) return; w.invoke(() => w.link(url())) }
  const remove = () => w.invoke(() => w.link(''))
  let armed = false
  const armTimer = setTimeout(() => { armed = true }, 0)
  cleanup(() => clearTimeout(armTimer))
  const morphing = untracked(w.linkFromBar)
  const openMs = () => w.linkOrigin() === 'keyboard' ? LINK_MORPH_KEYBOARD : LINK_MORPH_POINTER
  const hasSelection = () => {
    if (!editor) return false
    try {
      const s = editor.selection
      return s.type === 'text' && s.anchor != null && s.head != null && s.anchor !== s.head
    } catch { return false }
  }
  const anchorInfo = (() => {
    if (!editor) return { anchor: null, preferTop: false }
    try {
      const { anchor: a = 0, head: h = 0 } = editor.selection
      const from = Math.min(a ?? 0, h ?? 0), to = Math.max(a ?? 0, h ?? 0)
      const start = editor.pageCoordsAtPos(from) as { x: number; y: number; height?: number } | null
      if (!start) return { anchor: null, preferTop: false }
      const end = to > from ? editor.pageCoordsAtPos(to) as { x: number; y: number; height?: number } | null : null
      const x = end && Math.abs(end.y - start.y) < 4 ? Math.min(start.x, end.x) : start.x
      const width = end && Math.abs(end.y - start.y) < 4 ? Math.max(1, Math.abs(end.x - start.x)) : 1
      const pageTop = mac ? 40 : 36
      return {
        anchor: { origin: { x, y: start.y }, size: { width, height: Math.max(18, start.height ?? 20) } },
        preferTop: morphing && start.y - pageTop >= 54,
      }
    } catch { return { anchor: null, preferTop: false } }
  })()
  const up = signal(anchorInfo.preferTop)
  const fields = <>
    <Input testID="url" class={field} autoFocus selectTextOnFocus autoCorrect={false} autoCapitalize="none"
      placeholder="https://" value={url()} onChange={e => { edited = true; url.set(e.value) }} onSubmit={apply}
      ref={ref => { inputRef = ref; const cur = untracked(url); if (cur) ref.setSelection(0, cur.length) }} />
    <If when={url().trim()}>
      <Tool icon="copy" id="link-copy" label={t('复制链接地址', 'Copy Link Address')} onPress={() => copyLink(url())} />
    </If>
    <If when={web(url())}>
      <Tool icon="externalLink" id="link-open" label={t('在浏览器中打开', 'Open in Browser')}
        onPress={() => w.invoke(() => w.openLink(url()))} />
    </If>
    <If when={hadLink && url().trim()}>
      <Tool icon="trash" id="link-remove" label={t('移除链接', 'Remove Link')} onPress={remove} />
    </If>
    <Action id="link-apply" primary disabled={!hadLink && !url().trim()}
      label={hadLink && !url().trim() ? t('移除链接', 'Remove') : t('应用', 'Apply')} onPress={apply} />
    <Tool icon="x" id="link-close" label={t('关闭', 'Close')} onPress={close} />
  </>
  let morphBox: ViewRef | undefined
  const expanded = signal(!morphing || untracked(reduceMotion))
  const morph = morphing ? linkMorphMotion(leaving, openMs) : undefined
  if (morphing) {
    let frame = 0
    cleanup(() => cancelAnimationFrame(frame))
    if (!untracked(reduceMotion)) {
      frame = requestAnimationFrame(() => {
        if (untracked(leaving)) return
        if (!untracked(reduceMotion)) morphBox?.animateLayout(morphLayout(untracked(openMs)))
        expanded.set(true)
      })
    }
    let wasLeaving = untracked(leaving)
    effect(() => {
      const goes = leaving()
      if (goes === wasLeaving) return
      wasLeaving = goes
      untracked(() => {
        const target = !goes || !hasSelection()
        if (target === expanded()) return
        if (!untracked(reduceMotion)) morphBox?.animateLayout(morphLayout(goes ? LINK_MORPH_EXIT : openMs()))
        expanded.set(target)
      })
    })
  }
  const targetWidth = () => expanded() ? Math.min(440, Math.floor(windowSize().width * 0.94)) : 224
  const targetHeight = () => expanded() ? 40 : 36
  const dropFade = morphing ? popoverMotion(() => leaving() && !hasSelection(), up, true) : undefined
  const content = morphing ? <View testID="link-card" ref={node => { morphBox = node }}
    accessibilityElementsHidden={leaving()}
    style={{ width: targetWidth(), height: targetHeight(), ...(leaving() && !hasSelection() ? dropFade!.style() : {}),
      pointerEvents: leaving() ? 'none' : 'auto' }}
    class={card + ' relative flex-row items-center gap-1 overflow-hidden px-1.5'}>
    <Image src={icons.link} class="mx-1 size-4 shrink-0 tint-muted-foreground" />
    <View style={{ opacity: morph!.toolsOpacity, pointerEvents: 'none' }} accessibilityElementsHidden
      class="absolute inset-y-0 left-8 right-1 flex-row items-center gap-0.5">
      {morphMarks.map(icon => <View class="size-7 items-center justify-center rounded-lg">
        <Image src={icons[icon]} class="size-4 tint-muted-foreground" />
      </View>)}
    </View>
    <View style={{ opacity: morph!.fieldsOpacity }} class="min-w-0 flex-1 flex-row items-center gap-1">
      {fields}
    </View>
  </View> : <Rise id="link-card" up={up} leaving={leaving}
    class={card + ' w-[440px] max-w-[94%] flex-row items-center gap-1 p-1.5'}>
    <Image src={icons.link} class="mx-1 size-4 shrink-0 tint-muted-foreground" />
    {fields}
  </Rise>
  if (!anchorInfo.anchor) {
    return <View class="absolute inset-x-0 top-2 items-center"
      style={{ pointerEvents: leaving() ? 'none' : 'box-none' }}>{content}</View>
  }
  return <Overlay anchor={anchorInfo.anchor} placement={anchorInfo.preferTop ? 'top' : 'bottom'}
    align={morphing ? 'center' : 'start'} offset={8} margin={morphing ? 8 : 12}
    closing={leaving()} style={through(leaving)}
    onPosition={({ placement }) => up.set(placement === 'top')}
    onCancel={close} onPressOutside={() => { if (armed) close() }}>{content}</Overlay>
} // A link followed with ⌘ or Ctrl that is not opened at once: adaptive compact card with its address, inline copy,
// and browser open for web/mail links. Escape or a press beside it puts it away.
export function LinkPeek(p: { peek?: () => Peek; leaving?: () => boolean } = {}) {
  const leaving = p.leaving ?? (() => false)
  const current = () => p.peek?.() ?? w.linkPeek()!
  const close = () => w.linkPeek.set(undefined)
  const outward = () => web(current().href), open = () => { const href = current().href; close(); w.invoke(() => w.openLink(href)) }
  const up = signal(false)
  return <Overlay anchor={current().at ?? null} placement="bottom" align="start" offset={10} margin={8}
    closing={leaving()} style={through(leaving)}
    onPosition={({ placement }) => up.set(placement === 'top')} onCancel={close}
    onPressOutside={close}>
    <Rise id="link-peek" up={up} leaving={leaving}
      class={card + ' min-w-[180px] max-w-[440px] flex-row items-center gap-1.5 py-1 pl-2.5 pr-1'}>
      <Image src={icons.link} class="size-3.5 shrink-0 tint-muted-foreground" />
      <View class="min-w-0 flex-1" tooltip={<Tooltip class="max-w-[420px] rounded-lg border border-border
        bg-popover px-2 py-1 shadow-md"><Text class="text-xs text-popover-foreground">{current().href}</Text></Tooltip>}>
        <Text testID="link-peek-url" class="text-xs leading-[18px] text-foreground line-clamp-2">{current().href}</Text>
      </View>
      <View class="shrink-0 flex-row items-center gap-0.5">
        <Tool icon="copy" id="link-peek-copy" label={t('复制链接地址', 'Copy Link Address')}
          onPress={() => { copyLink(current().href); close() }} />
        <If when={outward()}>
          <Tool icon="externalLink" id="link-peek-open" label={t('在浏览器中打开', 'Open in Browser')}
            onPress={open} />
        </If>
      </View>
    </Rise>
  </Overlay>
}
// Renders `<parent-folder> / <filename>` with the parent prefix in muted ink for disambiguated Quick Open entries.
function QuickOpenLabel(p: { text: string; active: boolean }) {
  const sep = p.active ? p.text.indexOf(' / ') : -1
  if (sep < 0) return <Text style={p.active ? middleEllipsis : undefined} class={label + ' shrink line-clamp-1'}>{p.text}</Text>
  return <View class="min-w-0 shrink flex-row items-center gap-1">
    <Text style={middleEllipsis} class="max-w-[46%] shrink text-[13px] text-muted-foreground line-clamp-1">
      {p.text.slice(0, sep) + ' /'}</Text>
    <Text style={middleEllipsis} class={label + ' min-w-0 shrink line-clamp-1'}>{p.text.slice(sep + 3)}</Text>
  </View>
}
export const VERSIONS_MORPH = { duration: 240, easing: [0.22, 1, 0.36, 1] as [number, number, number, number] } as const
function Chooser(p: { kind?: ReturnType<typeof w.panel>; leaving?: () => boolean } = {}) {
  const kind = p.kind ?? w.panel(), leaving = p.leaving ?? (() => false)
  const savedQuery = kind === 'search' ? untracked(w.folderSearch.query) : ''
  const savedHits = kind === 'search' ? untracked(w.folderSearch.hits) : ([] as Hits)
  const query = signal(savedQuery), hits = signal<Hits>(savedHits)
  const busy = signal(false); let request = 0, timer: ReturnType<typeof setTimeout> | undefined
  let cmdRef: CommandRef | undefined, replaceOnFirstEdit = kind === 'search' && savedQuery.length > 0
  let strippedPrefix = false
  const syncSearch = (q: string, h?: Hits) => {
    if (kind !== 'search') return
    w.folderSearch.query.set(q)
    if (h) w.folderSearch.hits.set(h)
  }
  const typed = () => [normalize(query().trim().replace(/^~(?=[\\/]|$)/, homedir))].filter(isAbsolute)
  const listed = () => (w.folders().get(w.folder()) ?? []).filter(e => !e.directory).map(e => e.path)
  const inside = (path: string) => w.folder() && under(path, w.folder()) ?
    path.slice(w.folder().length).replace(/^[\\/]/, '') : path
  // A folder in the open one is written from that one's name on, and any other in full.
  const at = (path: string) => inside(path) === path ? path : join(nameOf(w.folder()), inside(path))
  // Lines of notes, under the note each is in. Quick Open keeps a few of each note and says how many there are.
  // Partial-limit notice sits pinned above the scroll view rather than buried at the bottom of 200 items (#175).
  const lines = () => { const totals = new Map(hits().filter(h => h.of).map(h => [h.path, h.of]))
    return hits().map((h, i) => ({ id: 'hit:' + i, label: h.line + 1 + '  ' + h.text, group: inside(h.path) +
      (totals.has(h.path) ? t(`　共 ${totals.get(h.path)} 行`, `  ${totals.get(h.path)} lines`) : '') })) }
  // A name or a path answers a query when it holds each of its words.
  const holds = (...texts: string[]) => { const text = texts.join('\n').toLowerCase()
    return query().toLowerCase().split(/\s+/).every(word => text.includes(word)) }
  const versionRel = (id: string) => {
    const v = w.versions().find(item => item.id === id)
    return v ? relativeTime(v.updatedAt) : ''
  }
  const rawItems = (): CommandItem[] => kind === 'commands' ? palette(w) : kind === 'versions' ?
    w.versions().map(v => {
      const rel = relativeTime(v.updatedAt)
      return { id: v.id, label: new Date(v.updatedAt).toLocaleString(), keywords: [rel],
        checked: w.selectedVersionId() === v.id }
    }) : kind === 'search' ?
    lines() : typed().length ?
    // A typed path is the one row, so Return opens it and not a recent note under it.
    typed().map(path => ({ id: path, label: nameOf(path), group: parentPath(path) })) :
    // Any other query narrows the documents open in the window and the notes, wherever they are in the folder, to
    // the names and paths that hold it, the open ones first, and the lines that hold it come after them.
    [...w.tabs().filter(doc => holds(doc.title(), w.displayTitle(doc).label, inside(doc.path()))).map(doc => ({ id: 'doc:' + doc.id,
      label: w.displayTitle(doc).label, group: t('已打开文稿', 'Open Documents') })),
    ...[...new Set([...w.recent(), ...listed(), ...hits().names ?? []])].filter(path => holds(inside(path), w.displayPath(path).label) &&
      !w.tabs().some(doc => doc.path() === path)).map(path => ({ id: path, label: w.displayPath(path).label,
      group: at(parentPath(path)) })), ...lines()]
  let keptItems: CommandItem[] = []
  const items = computed(() => leaving() ? keptItems : keptItems = rawItems())
  const found = (id: string) => id.startsWith('hit:') ? hits()[+id.slice(4)] : undefined
  const ask = kind === 'commands' ? t('搜索命令', 'Search commands') : kind === 'versions' ?
    t('选择要比较的版本', 'Choose a version to compare') : kind === 'search' ?
    t('在文件夹的 Markdown 文稿中查找', 'Find in the folder’s Markdown files') :
    w.folder() ? t('搜索文稿名和内容，或输入完整路径', 'Search names and text, or enter a full path') :
    t('搜索文件名，或输入完整路径', 'Search by name, or enter a full path')
  function runFolderSearch(word: string, id: number, quick: boolean) {
    w.invoke(async () => {
      const edited = w.tabs().filter(tab => tab.dirty() && tab.path())
        .map(tab => [tab.path(), tab.snapshot()] as const)
      const foundLines = await searchFolder(w.folder(), word, () => id === request, new Map(edited),
        quick ? 3 : undefined)
      if (id === request) batch(() => { hits.set(foundLines); busy.set(false); syncSearch(query(), foundLines) })
    })
  }
  if (kind === 'search' && savedQuery.trim() && w.folder()) {
    const id = ++request
    runFolderSearch(savedQuery.trim(), id, false)
  }
  effect(() => {
    if (kind !== 'versions') return
    const target = w.selectedVersionId(), list = w.versions()
    if (target && list.some(v => v.id === target)) {
      queueMicrotask(() => cmdRef?.highlight(target))
    }
  })
  function search(rawText: string) {
    if (replaceOnFirstEdit && rawText === savedQuery) return
    let text = rawText
    if (replaceOnFirstEdit) {
      replaceOnFirstEdit = false
      if (rawText.length > savedQuery.length && rawText.startsWith(savedQuery)) {
        strippedPrefix = true
        text = rawText.slice(savedQuery.length)
      } else if (rawText === savedQuery.slice(0, -1)) {
        text = ''
      }
    } else if (strippedPrefix) {
      if (rawText.length > savedQuery.length && rawText.startsWith(savedQuery)) text = rawText.slice(savedQuery.length)
      else strippedPrefix = false
    }
    const id = ++request, word = text.trim(), quick = kind === 'open'
    query.set(text); syncSearch(text); clearTimeout(timer)
    if (kind !== 'search' && (!quick || !w.folder())) return
    // One letter is in every note: Quick Open looks for it in names alone, and a character of Chinese is a word.
    if (!word || quick && (typed().length || /^[\x00-\x7f]$/.test(word))) {
      const empty = [] as Hits
      hits.set(empty); busy.set(false); syncSearch(text, empty); return }
    busy.set(true); timer = setTimeout(() => runFolderSearch(word, id, quick), 200)
  }
  cleanup(() => { request++; clearTimeout(timer) })
  function choose(id: string) {
    const version = w.versions().find(v => v.id === id), hit = found(id)
    if (kind === 'versions') return w.invoke(() => w.compare(version)); w.showPanel(null)
    if (kind === 'commands') return run(w, id); const doc = w.tabs().find(tab => 'doc:' + tab.id === id)
    w.invoke(async () => { await (kind === 'open' && doc ? w.activate(doc) : hit ? w.reveal(hit, query().trim()) :
      w.open(id)); w.follow() })
  }
  const showPartial = () => (kind === 'search' || kind === 'open') && !!hits().partial && hits().length > 0
  const fromPrefs = () => kind === 'versions' && !!w.versionsOrigin()
  return <View class="relative">
    <If when={fromPrefs()}>
      <View class="mb-1.5 flex-row items-center px-0.5">
        <View testID="versions-back" role="button" accessibilityLabel={t('返回偏好设置', 'Back to Preferences')}
          onPress={() => { if (!leaving()) w.showPanel(null) }}
          class={`group h-7 cursor-pointer flex-row items-center gap-1 rounded-[7px] border border-border
            bg-background px-2 ${glide} hover:bg-accent/50 active:scale-[0.96] ${ring}`}>
          <Image src={icons.arrowLeft} class="size-3.5 tint-muted-foreground group-hover:tint-foreground" />
          <Text class="text-xs font-medium text-foreground">{t('← 偏好设置', '← Preferences')}</Text>
        </View>
      </View>
    </If>
    <Command testID="chooser" ref={ref => { cmdRef = ref }} autoFocus={!leaving()} items={items()}
      query={kind === 'search' ? query() : undefined} loading={busy()}
      filterable={kind === 'commands' || kind === 'versions'}
      onSelect={({ id }) => choose(id)} onQueryChange={e => search(e.query)} onCancel={() => w.showPanel(null)}
      placeholder={ask} searchAccessibilityLabel={ask} searchClass={field + ' h-9 text-[15px]'}
      style={{ maxHeight: tallest() - AROUND }} listClass={showPartial() ? 'pt-8' : 'pt-2'}
      groupClass="px-2 pt-2 pb-1 text-[11px] text-muted-foreground"
      itemClass="group h-8 cursor-pointer flex-row items-center gap-2 rounded-lg px-2 focus:bg-accent"
      empty={<Text class="p-4 text-[13px] text-muted-foreground">{kind === 'versions' ?
        t('保存后将在这里列出本地版本。', 'Saved versions are listed here.') : kind === 'search' && !query().trim() ?
        t('查找范围：', 'Looking in ') + w.folder() : t('没有匹配项', 'No matches')}</Text>}
      renderItem={e => { const hit = found(e.id), rel = kind === 'versions' ? versionRel(e.id) : ''
        return <View class="min-w-0 flex-1 flex-row items-center gap-2">
          <If when={hit} else={<View class="min-w-0 flex-1 flex-row items-center gap-2">
            <QuickOpenLabel text={e.label} active={kind === 'open'} />
            <If when={e.checked && kind !== 'versions'}><Image src={icons.check} class="size-3.5 tint-foreground" /></If></View>}>
            <Text class="w-9 text-right text-[11px] tabular-nums text-muted-foreground" style={{ fontFamily: mono }}>
              {String((hit?.line ?? 0) + 1)}</Text>
            <Text testID={e.id.replace(':', '-')} class={label + ' flex-1 line-clamp-1'}>{marked(hit?.text ?? '', query())
              .map(([text, on]) => on ? <Text class="rounded-sm bg-amber-400/35 font-semibold text-foreground">
                {text}</Text> : text)}</Text>
          </If>
          <If when={rel}>
            <Text testID={'version-rel-' + e.id} class="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">
              {rel}</Text>
          </If>
          <If when={e.shortcutLabel}>
            <Text class="text-[11.5px] text-muted-foreground/85" style={{ fontFamily: mono }}>{e.shortcutLabel ?? ''}</Text>
          </If>
        </View> }} />
    <If when={showPartial()}>
      <View testID="search-partial" role="status" style={{ pointerEvents: 'none' }}
        class="absolute inset-x-0 top-9 h-7 flex-row items-center border-b border-border/60 bg-popover px-2.5">
        <Text class="text-[11.5px] text-muted-foreground line-clamp-1">
          {t(`搜索已达上限（200 条 / 512 个文件），仅显示前 ${hits().length} 条结果`,
            `Search limit reached (200 hits / 512 files); showing first ${hits().length} results`)}
        </Text>
      </View>
    </If>
  </View>
} // A line found in the folder, in pieces: the query wherever it is in it, whatever its case, and the rest.
export function marked(text: string, query: string) { const needle = query.trim().toLowerCase()
  const out: [string, boolean][] = [], lower = text.toLowerCase(); let at = 0
  if (needle) for (let i = lower.indexOf(needle); i >= 0 && out.length < 40; i = lower.indexOf(needle, at)) {
    if (i > at) out.push([text.slice(at, i), false]); out.push([text.slice(i, i + needle.length), true])
    at = i + needle.length }
  if (at < text.length) out.push([text.slice(at), false]); return out
}; function Compare(p: { data?: Comparison; active?: () => boolean } = {}) {
  const c = () => p.data ?? w.comparison()!
  const active = p.active ?? (() => true)
  const large = () => c().before.length + c().after.length > 4 << 20
  const note = () => large() ? t('文稿过大，无法显示逐行差异。', 'Too large for a line-by-line view.') :
    t('两个版本内容相同', 'The versions are identical')
  const layout = signal<DiffLayout>('unified'), manual = signal(false), diff = signal<DiffViewRef>()
  const stats = signal({ added: 0, deleted: 0 }); let statsRequest = 0
  effect(() => { if (!manual()) layout.set(windowSize().width < 760 ? 'unified' : 'split') })
  effect(() => { const ref = diff(), request = ++statsRequest; if (ref) ref.stats().then(value => {
      if (request === statsRequest) stats.set({ added: value.added, deleted: value.deleted }) }) })
  effect(() => {
    if (!active() || !c().fromVersions) return
    const back = () => { if (active()) w.backToVersions() }
    return keymap.bind({
      'alt+left': back,
      'mod+[': back,
      backspace: back,
    }, { scope: 'app', when: 'always', overFocused: true })
  })
  return <View testID="compare" class="flex-1 gap-2 p-2">
    <View class="flex-row items-center gap-2">
      <If when={c().fromVersions}>
        <View testID="compare-back" role="button" accessibilityLabel={t('返回版本列表', 'Back to Versions')}
          tooltip={tip(t('返回版本列表', 'Back to Versions'), mac ? 'mod+[' : 'alt+left')}
          onPress={() => w.backToVersions()}
          class={`group h-[30px] shrink-0 cursor-pointer flex-row items-center gap-1 rounded-[7px] border border-border
            bg-background px-2.5 ${glide} hover:bg-accent/50 active:scale-[0.96] ${ring}`}>
          <Image src={icons.arrowLeft} class="size-3.5 tint-muted-foreground group-hover:tint-foreground" />
          <Text class="text-xs font-medium text-foreground">{t('← 版本列表', '← Versions')}</Text>
        </View>
      </If>
      <View class="min-w-0 flex-1 flex-row items-baseline gap-1.5">
        <Text testID="compare-title" class={label + ' shrink font-medium line-clamp-1'}>
          {c().label}  →  {t('当前编辑', 'Current edits')}</Text>
        <If when={c().relative}>
          <Text testID="compare-relative" class="shrink-0 text-xs text-muted-foreground">({c().relative})</Text>
        </If>
      </View>
      <View class="w-40 shrink-0">
        <Segments id="compare-layout" value={layout()} options={[[
          'unified', t('统一', 'Unified')], ['split', t('并排', 'Split')]]}
          change={value => { manual.set(true); layout.set(value) }} />
      </View>
      <Text testID="compare-stats" role="status" class="shrink-0 text-xs tabular-nums text-muted-foreground">
        +{stats().added} / -{stats().deleted}</Text>
      <Action id="compare-copy" label={t('打开原文副本', 'Open Original Copy')} onPress={() => w.openCopy(c().before)} />
      <Tool icon="x" id="panel-close" label={t('关闭', 'Close')} onPress={() => w.showPanel(null)} />
    </View>
    <If when={!large() && c().before !== c().after} else={<Text role="status" class={label + ' p-4'}>{note()}</Text>}>
      <DiffView ref={ref => diff.set(ref)} class="flex-1" oldValue={c().before} newValue={c().after}
        highlighting={false} inline="wordAlt" layout={layout()} softWrap fontFamily={mono}
        accessibilityLabel={t('逐行差异', 'Line changes')} />
    </If>
  </View>
} // The folders of the tree to move an entry to, the open one first, narrowed by a name typed. A folder's place in the
// tree is its indent, and beside a name searched for it is written out.
function Mover(p: { leaving?: () => boolean } = {}) { const { path, directory } = w.placing()!, root = w.folder()
  const leaving = p.leaving ?? (() => false)
  const places = signal<Place[]>(), query = signal('')
  w.invoke(async () => places.set((await listFolders(root, prefs().showHidden))
    .filter(place => !directory || !under(place.path, path))))
  const ask = t(`移动「${nameOf(path)}」到…`, `Move “${nameOf(path)}” to…`), named = () => !!query().trim()
  const items = () => (places() ?? []).map(place => ({ id: place.path, label: place.name,
    disabled: !fits(path, place.path) }))
  const placeOf = (id: string) => places()?.find(place => place.path === id)
  const within = (id: string) => parentPath(id).slice(root.length).replace(/^[\\/]/, '').replace(/\\/g, '/')
  return <Command testID="mover" autoFocus={!leaving()} items={items()} loading={!places()} placeholder={ask}
    style={{ maxHeight: tallest() - AROUND }} listClass="pt-2"
    searchAccessibilityLabel={ask} searchClass={field + ' h-9 text-[15px]'}
    itemClass="group h-[30px] cursor-pointer flex-row items-center rounded-lg px-2 focus:bg-accent
      disabled:cursor-default disabled:opacity-50"
    onQueryChange={e => query.set(e.query)} onCancel={() => w.showPanel(null)}
    onSelect={({ id }) => { w.showPanel(null); w.invoke(() => w.move({ path, directory }, id)) }}
    empty={<Text class="px-2 py-1.5 text-[13px] text-muted-foreground">
      {t('没有这个名字的文件夹。', 'No folder has this name.')}</Text>}
    renderItem={e => {
      const suffix = () => e.disabled ? t('现在的位置', 'Where it is') : named() ? within(e.id) : ''
      return <View class="min-w-0 flex-1 flex-row items-center gap-2"
        style={{ paddingLeft: named() ? 0 : Math.min(140, (placeOf(e.id)?.depth ?? 0) * 14) }}>
        <Image src={e.id === root ? icons.folderOpen : icons.folder} class="size-4 shrink-0 tint-folder" />
        <Text style={middleEllipsis} class={label + ' min-w-[96px] flex-1 shrink line-clamp-1'}>{e.label}</Text>
        <If when={suffix()}>
          <Text style={e.disabled ? undefined : middleEllipsis}
            class={`ml-auto text-[11.5px] text-muted-foreground line-clamp-1 ${e.disabled ? 'shrink-0' : 'max-w-[46%] shrink'}`}>
            {suffix()}</Text>
        </If>
      </View>
    }} />
} // A card to choose from is as tall as what it lists, up to a limit, and stands where the tallest one would be in the
// middle of the window. So the field at its top stays where it is while its text leaves fewer rows or finds more, and
// only the lower edge follows.
const AROUND = 18, tallest = () => Math.min(420 + AROUND, Math.floor(windowSize().height * 0.88))
// New rows are given a guessed height and take their own a frame later, so the edge waits until they stand.
function Growing(p: { children: JSX.Element }) { const tall = signal(0); let box: ViewRef | undefined, now = 0, frame = 0
  const follow = () => { const was = tall(); if (now <= 0 || Math.abs(now - was) < 0.5) return
    if (was && !untracked(reduceMotion)) box?.animateLayout(quick); tall.set(now) }
  cleanup(() => cancelAnimationFrame(frame))
  return <View testID="panel-card" ref={node => { box = node }} class={card + ' overflow-hidden'}
    style={tall() ? { height: tall() + 2 } : {}}>
    <View class={'p-2 ' + (tall() ? 'absolute inset-x-0 top-0' : '')} onLayout={e => { now = e.bounds.size.height
      cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = requestAnimationFrame(follow) }) }}>
      {p.children}</View>
  </View>
}
export function Panels(p: { kind?: () => ReturnType<typeof w.panel> | undefined; leaving?: () => boolean } = {}) {
  const leaving = p.leaving ?? (() => false)
  let keptKind = untracked(() => p.kind?.() ?? w.panel())
  const kind = () => { const cur = p.kind?.() ?? w.panel(); if (cur && cur !== 'link') keptKind = cur; return keptKind }
  if (untracked(kind) === 'exportOther') return <ExportOtherSheet leaving={leaving} />
  const close = () => { if (!leaving()) w.showPanel(null) }
  const inHistory = () => kind() === 'versions' || kind() === 'compare'
  if (!untracked(inHistory)) {
    return <ModalSheet dialog={Dialog} id="panel" backdropClass="bg-black/20" leaving={leaving} fast={w.panelByKey} onCancel={close}
      class={`mx-auto mb-auto max-w-[94%] ${untracked(kind) === 'move' ? 'w-[420px]' : 'w-[520px]'}`}
      placeStyle={() => ({ marginTop: Math.round((windowSize().height - tallest()) / 2) })}>
      <Growing>{untracked(kind) === 'move' ? <Mover leaving={leaving} /> : <Chooser kind={untracked(kind)} leaving={leaving} />}</Growing>
    </ModalSheet>
  }
  const initialCompare = untracked(kind) === 'compare'
  const morph = new AnimatedValue(initialCompare ? 1 : 0)
  const listOpacity = morph.interpolate({ inputRange: [0, 0.3, 1], outputRange: [1, 0, 0] })
  const diffOpacity = morph.interpolate({ inputRange: [0, 0.45, 1], outputRange: [0, 0, 1] })
  const listTall = signal(0), morphing = signal(false)
  let cardBox: ViewRef | undefined, listNow = 0, listFrame = 0, morphTimer: ReturnType<typeof setTimeout> | undefined
  let lastComp: Comparison | undefined = untracked(w.comparison)
  effect(() => { const c = w.comparison(); if (c) lastComp = c })
  cleanup(() => { cancelAnimationFrame(listFrame); clearTimeout(morphTimer) })
  const followList = () => {
    const was = listTall()
    if (listNow <= 0 || Math.abs(listNow - was) < 0.5) return
    if (was && untracked(kind) === 'versions' && !untracked(morphing) && !untracked(reduceMotion)) cardBox?.animateLayout(quick)
    listTall.set(listNow)
  }
  let prevKind = untracked(kind)
  effect(() => {
    const cur = kind()
    if (cur === prevKind) return
    prevKind = cur
    const toCompare = cur === 'compare'
    clearTimeout(morphTimer)
    if (!untracked(reduceMotion)) cardBox?.animateLayout(steady)
    if (untracked(reduceMotion)) {
      morphing.set(false)
      morph.set(toCompare ? 1 : 0)
      return
    }
    morphing.set(true)
    morph.timing(toCompare ? 1 : 0, VERSIONS_MORPH)
    morphTimer = setTimeout(() => morphing.set(false), VERSIONS_MORPH.duration + 16)
  })
  const isCompare = () => kind() === 'compare'
  const targetWidth = () => Math.min(isCompare() ? 880 : 520, Math.floor(windowSize().width * 0.94))
  const compareHeight = () => Math.round(windowSize().height * 0.88)
  const versionsTop = () => Math.round((windowSize().height - tallest()) / 2)
  const compareTop = () => Math.round((windowSize().height - compareHeight()) / 2)
  const cardStyle = () => ({
    width: targetWidth(),
    marginTop: isCompare() ? compareTop() : versionsTop(),
    ...(isCompare() ? { height: compareHeight() } : listTall() ? { height: listTall() + 2 } : {}),
  })
  return <ModalSheet dialog={Dialog} id="panel" backdropClass="bg-black/20" leaving={leaving} fast={w.panelByKey} onCancel={close}
    class="mx-auto mb-auto items-center">
    <View testID="panel-card" ref={node => { cardBox = node }} class={card + ' overflow-hidden'} style={cardStyle()}>
      <If when={!isCompare()}>
        <View style={{ opacity: listOpacity }}
          class={'p-2 ' + (listTall() ? 'absolute inset-x-0 top-0' : '')}
          onLayout={e => {
            listNow = e.bounds.size.height
            cancelAnimationFrame(listFrame)
            listFrame = requestAnimationFrame(() => { listFrame = requestAnimationFrame(followList) })
          }}>
          <Chooser kind="versions" leaving={leaving} />
        </View>
      </If>
      <If when={isCompare() && morphing()}>
        <View accessibilityElementsHidden style={{ opacity: listOpacity, pointerEvents: 'none' }}
          class="absolute inset-x-0 top-0 gap-2 p-2">
          <View class={field + ' h-9 justify-center'}>
            <Text class="text-[15px] text-muted-foreground">{t('选择要比较的版本', 'Choose a version to compare')}</Text>
          </View>
          <View class="gap-0.5 pt-1">
            {w.versions().slice(0, 10).map(v => <View class={`h-8 flex-row items-center justify-between rounded-lg px-2
              ${w.selectedVersionId() === v.id ? 'bg-accent' : ''}`}>
              <Text class={label + ' line-clamp-1'}>{new Date(v.updatedAt).toLocaleString()}</Text>
              <Text class="text-[11.5px] tabular-nums text-muted-foreground">{relativeTime(v.updatedAt)}</Text>
            </View>)}
          </View>
        </View>
      </If>
      <If when={isCompare() || (morphing() && !!lastComp)}>
        <View accessibilityElementsHidden={!isCompare()}
          style={{ opacity: diffOpacity, pointerEvents: isCompare() ? 'auto' : 'none' }}
          class={isCompare() ? 'flex-1' : 'absolute inset-0'}>
          <If when={w.comparison() ?? lastComp}>
            <Compare data={(w.comparison() ?? lastComp)!} active={() => !leaving() && isCompare()} />
          </If>
        </View>
      </If>
    </View>
  </ModalSheet>
}
