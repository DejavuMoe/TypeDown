import { homedir } from 'os'
import { isAbsolute, normalize } from 'path'
import { Image, List, Text, View, batch, cleanup, createMotion, effect, keymap, signal, windowSize, type JSX,
  type ListRef } from 'nsh'
import { Command, Dialog, DiffView, Input, NumberInput, Switch, Tab, Tabs, Tooltip, Tree,
  type DiffLayout, type DiffViewRef } from 'nsh/base'
import { count } from './analysis'
import { configure, keysOf, mono, palette, prefs, rowOf, run, t } from './commands'
import { basename, parentPath, searchFolder, type Hit } from './disk'
import { icons, type IconName } from './icons'
import { w } from './workspace'

const field = 'h-7 flex-1 rounded-md border border-input bg-card px-2 text-[13px] text-foreground'
const row = 'flex-row items-center justify-between gap-4', label = 'text-[13px] text-foreground'
export const card = 'rounded-xl border border-border bg-popover shadow-lg'
const float = card + ' absolute top-2 right-4 max-w-[94%] p-1.5'
const entry = 'group h-[30px] flex-row items-center rounded-md hover:bg-sidebar-accent selected:bg-primary/[0.14]'
// An icon button: quiet at rest, ink when hovered, and tinted on a soft pill while its toggle is on.
export function Tool(p: { icon: IconName; label: string; id?: string; keys?: string; on?: boolean; class?: string
  onPress: () => void }) {
  const tip = <Tooltip class="rounded-md bg-popover px-2 py-1 shadow-md">
    <Text class="text-xs text-popover-foreground">{p.label}{p.keys ? '  ' + keymap.label(p.keys) : ''}</Text>
  </Tooltip>
  return <View testID={p.id} role="button" accessibilityLabel={p.label} tooltip={tip} onPress={() => p.onPress()}
    class={`group size-7 items-center justify-center rounded-md transition duration-[130ms] active:scale-[0.92]
      motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-primary/45
      ${p.on ? 'bg-primary/[0.14]' : 'hover:bg-accent'}`}>
    <Image src={icons[p.icon]} class={`size-4 transition duration-150 motion-reduce:transition-none
      ${p.class ?? ''} ${p.on ? 'tint-primary' : 'tint-muted-foreground group-hover:tint-foreground'}`} />
  </View>
}
// A tool for a command of the table, which gives it its label, its shortcut and its test id.
export function Do(p: { id: string; icon: IconName; on?: boolean }) {
  const command = rowOf(p.id)
  return <Tool icon={p.icon} id={'do-' + p.id} label={t(command[2], command[3])} keys={keysOf(command)[0]}
    on={p.on} onPress={() => run(w, p.id)} />
}
export function Action(p: { label: string; id?: string; primary?: boolean; onPress: () => void }) {
  return <View testID={p.id} role="button" accessibilityLabel={p.label} onPress={() => p.onPress()}
    class={`h-7 items-center justify-center rounded-md px-2.5 transition duration-[130ms] active:scale-[0.96]
      focus-visible:ring-2 focus-visible:ring-primary/45 ${p.primary ? 'bg-primary' : 'bg-secondary hover:bg-accent'}`}>
    <Text class={`text-xs font-medium ${p.primary ? 'text-primary-foreground' : 'text-foreground'}`}>
      {p.label}</Text>
  </View>
}
function Check(p: { id: string; label: string; on: boolean; change: () => void }) {
  return <Switch testID={p.id} checked={p.on} onChange={() => p.change()} class={row + ' flex-row-reverse py-0.5'}
    trackClass="h-5 w-9 rounded-full bg-input p-0.5 transition duration-150 checked:bg-primary"
    thumbClass="size-4 rounded-full bg-white shadow-sm transition duration-150 checked:translate-x-4">
    <Text class={label}>{p.label}</Text>
  </Switch>
}
// A choice of a few values on the native tab list, whose pill springs to the selected one.
export function Segments<T extends string>(p: { id: string; value: T; options: [T, string][]
  change: (v: T) => void }) {
  return <Tabs class="flex-1 flex-row rounded-lg bg-secondary p-0.5"
    indicatorClass="inset-y-0.5 rounded-md bg-background shadow-sm">
    {p.options.map(([value, name]) => <Tab testID={`${p.id}-${value}`} selected={p.value === value}
      onPress={() => p.change(value)} class="group h-6 flex-1 items-center justify-center rounded-md px-3">
      <Text class="text-xs font-medium text-muted-foreground group-selected:text-foreground">{name}</Text>
    </Tab>)}
  </Tabs>
}
// A floating card fades in where it stands, so nothing around it moves.
export function Rise(p: { id?: string; class: string; children: JSX.Element }) {
  const motion = createMotion({ enter: 'fadeInUp', duration: 160 })
  return <View testID={p.id} class={p.class} style={motion.style}>{p.children}</View>
}

export function Sidebar() {
  const headings = () => w.active().index()?.headings ?? [], at = (i: number) => w.active().outlineRow() === i
  const hint = (text: string) => <Text class="p-4 text-xs leading-5 text-muted-foreground">{text}</Text>
  const files = <View class="flex-1">
    <View class="flex-row items-center gap-1 pl-4 pr-2">
      <Text class="flex-1 text-xs font-semibold text-muted-foreground line-clamp-1">
        {basename(w.folder()) || w.folder()}</Text>
      <Tool icon="folderOpen" id="open-folder" label={t('打开文件夹…', 'Open Folder…')}
        onPress={() => w.openFolder()} />
      <Tool icon="chevronRight" class="-rotate-90" id="parent" label={t('上级文件夹', 'Parent Folder')}
        onPress={() => w.invoke(() => w.browse(parentPath(w.folder()), true))} />
    </View>
    <Tree testID="tree" items={w.tree()} reveal accessibilityLabel={t('文件', 'Files')} itemClass={entry}
      class="flex-1" listClass="px-2" empty={hint(t('这个文件夹里没有 Markdown 文件。', 'No Markdown files in this folder.'))}
      onExpand={({ id }) => w.invoke(() => w.browse(id))} onAction={({ id }) => w.invoke(() => w.open(id, false))}
      renderItem={e => <View class="flex-1 flex-row items-center gap-1.5"
        style={{ paddingLeft: 6 + e.depth * 14 }}>
        <Image src={icons.chevronRight} class={`size-3 tint-muted-foreground transition duration-150
          motion-reduce:transition-none ${e.folder ? 'group-aria-expanded:rotate-90' : 'opacity-0'}`} />
        <Image src={e.folder ? icons.folder : icons.fileText}
          class={e.folder ? 'size-4 tint-folder' : 'size-4 tint-muted-foreground'} />
        <Text class="flex-1 text-[13px] text-sidebar-foreground line-clamp-1">{e.label}</Text>
      </View>} />
  </View>
  return <View class="flex-1">
    <If when={w.side() === 'outline'} else={files}>
      {(() => {
        const visible = signal<[number, number]>([0, -1])
        let ref: ListRef | undefined
        effect(() => {
          const row = w.active().outlineRow(), [first, last] = visible()
          if (row >= 0 && (row < first || row > last)) ref?.scrollToIndex({ index: row, viewPosition: 0.5, animated: false })
        })
        return <List testID="outline" ref={node => { ref = node }} each={headings()} estimatedItemSize={30}
          keyExtractor={(_, i) => String(i)} onViewableItemsChange={({ viewableItems }) => {
            const indexes = viewableItems.map(item => item.index)
            if (indexes.length) visible.set([Math.min(...indexes), Math.max(...indexes)])
          }}
        class="flex-1" empty={hint(t('输入 # 和空格即可创建标题。', 'Type # and a space to add a heading.'))}>
        {(h, i) => <View testID={`heading-${i()}`} role="button" accessibilityLabel={h().title}
          onPress={() => w.active().jump(h().pos)} style={{ paddingLeft: 10 + (h().level - 1) * 12 }}
          class={`relative mx-2 h-[30px] justify-center rounded-md pr-2 focus-visible:ring-2 focus-visible:ring-primary/45
            ${at(i()) ? 'bg-primary/[0.14]' : 'hover:bg-sidebar-accent'}`}>
          <If when={at(i())}><View class="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-primary" /></If>
          <Text class={`line-clamp-1 ${h().level === 1 ? 'text-[13px] font-medium' :
            h().level === 2 ? 'text-[13px]' : 'text-[12px] opacity-85'}
            ${at(i()) ? 'font-semibold text-primary' : 'text-sidebar-foreground'}`}>{h().title}</Text>
        </View>}
        </List>
      })()}
    </If>
    <View class="flex-row items-center gap-1 px-2 py-1.5">
      <Do id="versions" icon="history" />
      <Do id="palette" icon="command" />
      <View class="flex-1" />
      <Do id="settings" icon="sliders" />
    </View>
  </View>
}

// Nothing is counted for an empty query, a query without a match shows a quiet 0, and a match shows its place.
// The options stand beside the query, so the bar is one row until Replace opens a second.
export function FindBar() {
  const f = w.finder, found = () => !f.query() ? '' : (f.current() < 0 ? '' : f.current() + 1 + '/') + f.total()
  const option = (id: string, icon: IconName, label: string, on: typeof f.regex) =>
    <Tool icon={icon} id={id} label={label} on={on()} onPress={() => { on.update(v => !v); f.schedule(0) }} />
  return <Rise id="find-bar" class={float + ' w-[496px] gap-1.5'}>
    <View class="flex-row items-center gap-0.5">
      <Tool icon="chevronRight" id="toggle-replace" label={t('替换', 'Replace')}
        class={f.replacing() ? 'rotate-90' : ''} onPress={() => f.replacing.update(on => !on)} />
      <Input testID="query" ref={ref => { f.field = ref; ref.setSelection(0, f.query().length) }} class={field}
        autoFocus selectTextOnFocus autoCorrect={false} autoCapitalize="none" placeholder={t('查找', 'Find')}
        value={f.query()} onSubmit={() => f.move(1)} onChange={e => { f.query.set(e.value); f.schedule() }} />
      {option('find-case-sensitive', 'caseSensitive', t('区分大小写', 'Case Sensitive'), f.caseSensitive)}
      {option('find-whole-word', 'wholeWord', t('全字匹配', 'Whole Word'), f.wholeWord)}
      {option('find-regex', 'regex', t('正则表达式', 'Regular Expression'), f.regex)}
      <If when={f.selectionAvailable()}>
        {option('find-in-selection', 'textSelect', t('选区内查找', 'Find in Selection'), f.inSelection)}</If>
      <Text testID="find-count" class={`px-1 text-[11px] ${f.total() ? 'text-muted-foreground' : 'text-warning'}`}>
        {found()}</Text>
      <Tool icon="chevronRight" class="-rotate-90" id="prev" label={t('上一处', 'Previous')}
        onPress={() => f.move(-1)} />
      <Tool icon="chevronRight" class="rotate-90" id="next" label={t('下一处', 'Next')} onPress={() => f.move(1)} />
      <Tool icon="x" id="find-close" label={t('关闭', 'Close')} onPress={() => f.close()} />
    </View>
    <If when={f.replacing()}>
      <Rise class="flex-row items-center gap-1 pl-8">
        <Input testID="replacement" class={field} autoCorrect={false} autoCapitalize="none" value={f.replacement()}
          placeholder={t('替换为', 'Replace with')} onChange={e => f.replacement.set(e.value)}
          onSubmit={() => f.replace(false)} />
        <Action id="replace" label={t('替换', 'Replace')} onPress={() => f.replace(false)} />
        <Action id="replace-all" label={t('全部替换', 'Replace All')} onPress={() => f.replace(true)} />
      </Rise>
    </If>
  </Rise>
}
// The link editor floats in the editor's corner, where the find bar would be. It never covers the window.
export function LinkCard() {
  const url = signal((w.active().editor()!.getAttributes('link') as { href?: string }).href ?? '')
  const apply = () => w.invoke(() => w.link(url()))
  return <Rise id="link-card" class={float + ' w-[380px] flex-row items-center gap-1'}>
    <Image src={icons.link} class="mx-1 size-4 tint-muted-foreground" />
    <Input testID="url" class={field} autoFocus autoCorrect={false} autoCapitalize="none" placeholder="https://"
      value={url()} onChange={e => url.set(e.value)} onSubmit={apply} />
    <Action id="link-apply" primary label={url() ? t('应用', 'Apply') : t('移除链接', 'Remove')} onPress={apply} />
    <Tool icon="x" label={t('关闭', 'Close')} onPress={() => w.showPanel(null)} />
  </Rise>
}
// The status pill's popover: counts of the document and of the selection, and the two writing modes.
export function Stats() {
  const tab = w.active(), editor = tab.editor(), { anchor = 0, head = 0 } = editor?.selection ?? {}
  const { words, characters } = count(editor?.textBetween(Math.min(anchor, head), Math.max(anchor, head)) ?? '')
  const chosen = t(`${words} 词 · ${characters} 字符`, `${words} words · ${characters} characters`)
  const data = tab.refresh(), rows = [[t('词数', 'Words'), data.words], [t('字符', 'Characters'), data.characters],
    [t('行数', 'Lines'), data.lines], [t('选区', 'Selection'), anchor === head ? '—' : chosen]]
  return <View testID="word-count" class="gap-1.5">
    {rows.map(([name, value]) => <View class={row}>
      <Text class="text-xs text-muted-foreground">{name}</Text>
      <Text class="text-xs font-medium text-foreground">{value}</Text>
    </View>)}
    <Check id="focus" label={t('专注模式', 'Focus Mode') + '  F8'} on={w.focus()} change={() => run(w, 'focus')} />
    <Check id="typewriter" label={t('打字机模式', 'Typewriter Mode') + '  F9'} on={w.typewriter()}
      change={() => run(w, 'typewriter')} />
  </View>
}

// Quick Open, the command palette, the version list and the folder search are one native command list.
function Chooser() {
  const kind = w.panel(), query = signal(''), hits = signal<Hit[] & { partial?: boolean }>([]), busy = signal(false)
  let request = 0, timer: ReturnType<typeof setTimeout> | undefined
  const typed = () => [normalize(query().trim().replace(/^~(?=[\\/]|$)/, homedir))].filter(isAbsolute)
  const listed = () => (w.folders().get(w.folder()) ?? []).filter(e => !e.directory).map(e => e.path)
  const items = () => kind === 'commands' ? palette(w) : kind === 'versions' ?
    w.versions().map(v => ({ id: v.id, label: new Date(v.updatedAt).toLocaleString() })) : kind === 'search' ?
    [...hits().map((h, i) => ({ id: String(i), label: h.line + 1 + '  ' + h.text,
      group: h.path.slice(w.folder().length).replace(/^[\\/]/, '') })), ...(hits().partial ? [{ id: 'partial',
      label: t('搜索已达上限，仅显示部分结果', 'The search reached its limits. These are partial results.'), disabled: true }] : [])] :
    [...new Set([...typed(), ...w.recent(), ...listed()])].map(path =>
      ({ id: path, label: basename(path) || path, keywords: [path, query()], group: parentPath(path) }))
  const ask = kind === 'commands' ? t('搜索命令', 'Search commands') : kind === 'versions' ?
    t('选择要比较的版本', 'Choose a version to compare') : kind === 'search' ?
    t('在文件夹的 Markdown 文稿中查找', 'Find in the folder’s Markdown files') :
    t('搜索文件名，或输入完整路径', 'Search by name, or enter a full path')
  // A folder search starts once typing pauses. A newer query, or closing the panel, ends the one before it.
  function search(text: string) {
    const id = ++request
    query.set(text)
    clearTimeout(timer)
    if (kind !== 'search') return
    busy.set(!!text.trim())
    timer = setTimeout(() => w.invoke(async () => {
      const edited = w.tabs().filter(tab => tab.dirty() && tab.path()).map(tab => [tab.path(), tab.snapshot()] as const)
      const found = await searchFolder(w.folder(), text.trim(), () => id === request, new Map(edited))
      if (id === request) batch(() => { hits.set(found); busy.set(false) })
    }), 200)
  }
  cleanup(() => { request++; clearTimeout(timer) })
  function choose(id: string) {
    const version = w.versions().find(v => v.id === id), hit = hits()[+id]
    if (kind === 'versions') return w.invoke(() => w.compare(version))
    w.showPanel(null)
    if (kind === 'commands') return run(w, id)
    w.invoke(() => kind === 'search' ? w.reveal(hit, query().trim()) : w.open(id))
  }
  return <Command testID="chooser" autoFocus items={items()} filterable={kind !== 'search'} loading={busy()}
    onSelect={({ id }) => choose(id)} onQueryChange={e => search(e.query)} onCancel={() => w.showPanel(null)}
    placeholder={ask} searchAccessibilityLabel={ask} searchClass={field + ' h-9 text-[15px]'} class="max-h-[420px]"
    listClass="pt-2"
    groupClass="px-2 pt-2 pb-1 text-[11px] text-muted-foreground"
    itemClass="group h-8 flex-row items-center gap-2 rounded-md px-2 focus:bg-accent checked:text-primary"
    empty={<Text class="p-4 text-[13px] text-muted-foreground">{kind === 'versions' ?
      t('保存后将在这里列出本地版本。', 'Saved versions are listed here.') : kind === 'search' && !query().trim() ?
      t('查找范围：', 'Looking in ') + w.folder() : t('没有匹配项', 'No matches')}</Text>}
    renderItem={e => <View class="flex-1 flex-row items-center gap-2">
      <Text class={label + ' flex-1 line-clamp-1'}>{e.label}</Text>
      <Text class="text-[11px] text-muted-foreground">{e.shortcutLabel ?? ''}</Text>
    </View>} />
}
function Settings() {
  const p = prefs, step = 'size-7 items-center justify-center rounded-md hover:bg-accent disabled:opacity-40'
  const sign = (text: string) => <Text class="text-muted-foreground">{text}</Text>
  const number = (key: 'fontSize' | 'width', min: number, max: number, by: number) =>
    <NumberInput testID={key} value={p()[key]} min={min} max={max} step={by} class="w-32 flex-row items-center"
      inputClass="flex-1 text-center text-[13px] text-foreground" decrementButtonClass={step}
      incrementButtonClass={step} decrementButton={sign('−')} incrementButton={sign('+')}
      onChange={e => { if (e.value != null) configure({ [key]: e.value }) }} />
  return <View testID="settings-panel" class="gap-3 p-2">
    <View class={row}>
      <Text class="text-[15px] font-semibold text-foreground">{t('设置', 'Settings')}</Text>
      <Tool icon="x" id="panel-close" label={t('关闭', 'Close')} onPress={() => w.showPanel(null)} />
    </View>
    <View class={row}>
      <Text class={label + ' w-24'}>{t('外观', 'Appearance')}</Text>
      <Segments id="theme" value={p().appearance} change={appearance => configure({ appearance })}
        options={[['system', t('跟随系统', 'System')], ['light', t('浅色', 'Light')], ['dark', t('深色', 'Dark')]]} />
    </View>
    <View class={row}>
      <Text class={label + ' w-24'}>{t('语言', 'Language')}</Text>
      <Segments id="lang" value={p().language} change={language => configure({ language })}
        options={[['system', t('自动', 'Auto')], ['zh', '中文'], ['en', 'English']]} />
    </View>
    <View class={row}><Text class={label}>{t('字号', 'Font Size')}</Text>{number('fontSize', 13, 28, 1)}</View>
    <View class={row}><Text class={label}>{t('正文宽度', 'Text Width')}</Text>{number('width', 520, 1040, 4)}</View>
    <Check id="autosave" label={t('自动保存', 'Auto Save')} on={p().autoSave}
      change={() => configure({ autoSave: !p().autoSave })} />
    <Check id="restore" label={t('恢复上次会话', 'Restore Session')} on={p().restore}
      change={() => configure({ restore: !p().restore })} />
  </View>
}
// A version or the file on disk beside the text being edited. Neither side is changed by looking.
function Compare() {
  const c = w.comparison()!, large = c.before.length + c.after.length > 4 << 20
  const note = large ? t('文稿过大，无法显示逐行差异。', 'Too large for a line-by-line view.') :
    t('两个版本内容相同', 'The versions are identical')
  const layout = signal<DiffLayout>('unified'), manual = signal(false), diff = signal<DiffViewRef>()
  const stats = signal({ added: 0, deleted: 0 })
  let statsRequest = 0
  effect(() => {
    if (!manual()) layout.set(windowSize().width < 760 ? 'unified' : 'split')
  })
  effect(() => {
    const ref = diff(), request = ++statsRequest
    if (ref) ref.stats().then(value => {
      if (request === statsRequest) stats.set({ added: value.added, deleted: value.deleted })
    })
  })
  return <View testID="compare" class="flex-1 gap-2 p-2">
    <View class="flex-row items-center gap-2">
      <Text class={label + ' flex-1 line-clamp-1'}>{c.label}  →  {t('当前编辑', 'Current edits')}</Text>
      <View class="w-40">
        <Segments id="compare-layout" value={layout()} options={[[
          'unified', t('统一', 'Unified')], ['split', t('并排', 'Split')]]}
          change={value => { manual.set(true); layout.set(value) }} />
      </View>
      <Text testID="compare-stats" role="status" class="text-xs tabular-nums text-muted-foreground">
        +{stats().added} / -{stats().deleted}</Text>
      <Action id="compare-copy" label={t('打开原文副本', 'Open Original Copy')} onPress={() => w.openCopy(c.before)} />
      <Tool icon="x" id="panel-close" label={t('关闭', 'Close')} onPress={() => w.showPanel(null)} />
    </View>
    <If when={!large && c.before !== c.after} else={<Text role="status" class={label + ' p-4'}>{note}</Text>}>
      <DiffView ref={ref => diff.set(ref)} class="flex-1" oldValue={c.before} newValue={c.after} language="markdown"
        inline="wordAlt" layout={layout()} softWrap fontFamily={mono} accessibilityLabel={t('逐行差异', 'Line changes')} />
    </If>
  </View>
}
export function Panels() {
  const kind = w.panel(), wide = kind === 'compare'
  return <Dialog testID="panel" animation="fade" backdropClass="bg-black/20"
    onOpenChange={e => { if (!e.open) w.showPanel(null) }}
    class={`${card} m-auto max-h-[88%] max-w-[94%] p-2 ${wide ? 'h-[88%] w-[880px]' : 'w-[520px]'}`}>
    <If when={kind === 'settings'} else={<If when={wide} else={<Chooser />}><Compare /></If>}>
      <Settings />
    </If>
  </Dialog>
}
