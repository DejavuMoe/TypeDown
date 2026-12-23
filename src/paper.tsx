import { Image, List, Overlay, Scroll, Text, View, batch, cleanup, computed, keymap, signal, windowSize,
  type ViewRef } from 'nsh'
import { Dialog, Input, Tab, Tabs } from 'nsh/base'
import { fileMenu, friendlyError, menuGroups, mono, paperMenu, prefs, t, tableMenu, type Item } from './commands'
import { createEntry, isMarkdownFile, listFolder, listPlaces, nameOf, parentPath, type Entry, type Place } from './disk'
import { icons, type IconName } from './icons'; import { Action, Rise, Tool, card, glide, outlineMenu, ring, tip } from './panels'
import { TemplatePicker, chooseTemplate } from './templates'
import { isTemplate, templates, type TemplateId } from './themes'
import { home, w } from './workspace'
// What TypeDown asks and offers is drawn on its own paper: no dialog or menu of the system's comes up.
const keys = { scope: 'app', when: 'always', overFocused: true } as const
const input = 'h-8 rounded-lg border border-input bg-background px-2.5 text-[13px] text-foreground'
// A question in a card. Return takes the primary answer and Escape cancels. A name is typed in its field.
export function Confirm() {
  const asked = w.confirmDialog()!, value = signal(asked.input ?? asked.template ?? ''), named = asked.input != null
  const answer = (choice: 'primary' | 'discard' | 'cancel') => w.invoke(() => w.answer(choice, value()))
  const stem = () => asked.stem ?? value().length
  if (!named) keymap.bind('enter', () => answer('primary'), { ...keys, overFocused: 'pointer' })
  return <Dialog testID="confirm" role="alertdialog" animation="fade" backdropClass="bg-black/25"
    backdropTestID="confirm-backdrop" accessibilityLabel={asked.title}
    accessibilityDescription={asked.description} autoFocus={false} closeOnEscape={false}
    closeOnBackdropPress={false} onCancel={() => answer('cancel')}
    class={card + (asked.template ? ' m-auto w-[560px] max-w-[94%] gap-2.5 p-5' :
      ' m-auto w-[420px] max-w-[92%] gap-2.5 p-5')}>
    <Text testID="confirm-title" class="text-[15px] font-semibold leading-[22px] text-foreground">
      {asked.title}</Text>
    <If when={asked.description}>
      <Text testID="confirm-description" class="text-[13px] leading-5 text-muted-foreground">
        {asked.description}</Text>
    </If>
    <If when={asked.template}>
      <View testID="export-sheet" class="gap-2 pt-1">
        <TemplatePicker id="export-templates" value={isTemplate(value()) ? value() as TemplateId : 'editorial'}
          change={id => { value.set(id); chooseTemplate(id) }} />
        <Text testID="template-about" class="min-h-[36px] px-1 text-xs leading-[18px] text-muted-foreground">
          {isTemplate(value()) ?
            t(templates[value() as TemplateId].aboutZh, templates[value() as TemplateId].aboutEn) : ''}
        </Text>
      </View>
    </If>
    <If when={named}>
      <Input testID="confirm-input" class={input + ' mt-1'} autoFocus autoCorrect={false} autoCapitalize="none"
        value={value()} placeholder={asked.placeholder} accessibilityLabel={asked.title}
        ref={ref => ref.setSelection(0, stem())} onSubmit={() => answer('primary')}
        onChange={e => { value.set(e.value); if (w.problem()) w.problem.set('') }} />
    </If>
    <If when={w.problem()}>
      <Text testID="confirm-problem" role="alert" class="text-xs leading-5 text-destructive">{w.problem()}</Text>
    </If>
    <View class="mt-2 flex-row justify-end gap-2">
      <If when={asked.discard}>
        <Action id="confirm-discard" danger class="px-3.5" label={asked.discard ?? ''}
          onPress={() => answer('discard')} />
      </If>
      <Action id="confirm-cancel" class="px-3.5" label={t('取消', 'Cancel')} onPress={() => answer('cancel')} />
      <Action id="confirm-primary" primary class="px-3.5" label={asked.primary}
        onPress={() => answer('primary')} />
    </View>
  </Dialog>
} // The menu behind the ≡ button, a table's handle and a row of the files. The main one keeps the group it
// was last on. The arrows walk its rows, Return chooses, Escape and a press beside it close it. A table's
// handle starts with how its column lines up, three icons side by side.
let lastGroup = 'file'
export function PaperMenu() {
  const state = w.menuState()!, main = state.kind === 'main', groups = menuGroups()
  const group = signal(main ? lastGroup : state.kind), at = signal(-1), refs: (ViewRef | undefined)[] = []
  let box: ViewRef | undefined, chosen = false
  const rows = computed(() => state.kind === 'file' ? fileMenu(w, state.target!) : state.kind === 'table' ?
    tableMenu(w) : state.kind === 'outline' ? outlineMenu() : paperMenu(w, group()))
  const live = () => rows().flatMap((row, i) => row && !row.disabled ? [i] : [])
  const sides = () => rows().flatMap((row, i) => row?.segment ? [{ row, i }] : [])
  const lead = () => rows().some(row => row && !row.segment && (row.icon || row.checked != null))
  const tall = () => rows().reduce((sum, row) => sum + (row?.segment ? 0 : row ? 28 : 9), 12)
  // Where each row starts, for the one tile that lies under the row walked to and glides to the next.
  const tops = computed(() => { let y = 0
    return rows().map(row => { const top = y; y += row?.segment ? 0 : row ? 28 : 9; return top }) })
  const tiled = () => { const row = rows()[at()]; return !!row && !row.segment }
  const room = () => Math.max(96, windowSize().height - (main ? 104 : 24)), close = () => w.showMenu()
  function show(i: number) { at.set(i)
    refs[i]?.reveal({ vertical: 'nearest', horizontal: 'nearest', animated: false })
  } function move(by: number) { const all = live(), now = all.indexOf(at())
    if (all.length) show(all[now < 0 ? by > 0 ? 0 : all.length - 1 : (now + by + all.length) % all.length])
  } function turn(id: string, walk = false) { lastGroup = id; refs.length = 0
    group.set(id); at.set(walk ? live()[0] ?? -1 : -1)
  } const beside = (by: number) => { const i = groups.findIndex(g => g.id === group())
    turn(groups[(i + by + groups.length) % groups.length].id, true)
  }; const pick = (row?: Item) => { if (!row || row.disabled || chosen) return
    chosen = true; close(); w.invoke(() => row.run()) }
  keymap.bind({ up: () => move(-1), down: () => move(1), tab: () => move(1), 'shift+tab': () => move(-1),
    home: () => show(live()[0] ?? -1), end: () => show(live().at(-1) ?? -1),
    ...(main ? { left: () => beside(-1), right: () => beside(1) } : state.kind === 'table' ?
      { left: () => move(-1), right: () => move(1) } : {}) }, { ...keys, repeat: true })
  // Return and Space choose the row wherever the keyboard is: in the menu, which takes it as it opens, in a
  // list that had it before, or on the button a press opened the menu with.
  const choose = { enter: () => pick(rows()[at()]), space: () => pick(rows()[at()]) }
  keymap.bind(choose, keys); keymap.bind(choose, { ...keys, overFocused: 'pointer' })
  keymap.bind('escape', close, keys)
  const line = (row: NonNullable<Item>, i: () => number) => <View testID={'menu-' + row.id}
    ref={node => { refs[i()] = node }} role={row.checked == null ? 'menuitem' : 'menuitemcheckbox'}
    accessibilityLabel={row.label} accessibilityState={{ checked: !!row.checked, disabled: !!row.disabled }}
    focusable={false} disabled={row.disabled} onPress={() => pick(row)}
    onMouseEnter={() => { if (!row.disabled) at.set(i()) }}
    class="h-7 cursor-pointer flex-row items-center gap-2 rounded-lg px-2 disabled:opacity-40">
    <If when={lead()}>
      <Image src={icons[row.icon ?? 'check']} class={`size-4 ${row.icon ? 'tint-muted-foreground' :
        row.checked ? 'tint-foreground' : 'opacity-0'}`} />
    </If>
    <Text class="flex-1 text-[13px] text-foreground line-clamp-1">{row.label}</Text>
    <If when={row.keys}>
      <Text class="text-[11.5px] text-muted-foreground/85" style={{ fontFamily: mono }}>
        {keymap.label(row.keys ?? '')}</Text>
    </If>
  </View>
  const side = (row: NonNullable<Item>, i: number) => <View testID={'menu-' + row.id}
    ref={node => { refs[i] = node }} role="radio" accessibilityLabel={row.label}
    accessibilityState={{ checked: !!row.checked }} focusable={false} tooltip={tip(row.label)}
    onPress={() => pick(row)} onMouseEnter={() => at.set(i)}
    class={`h-7 flex-1 cursor-pointer items-center justify-center rounded-md transition duration-[130ms]
      motion-reduce:transition-none
      ${row.checked ? 'bg-background shadow-sm' : 'hover:bg-accent'} ${at() === i ? 'ring-2 ring-primary/45' : ''}`}>
    <Image src={icons[row.icon ?? 'check']} class={`size-4 ${row.checked ? 'tint-foreground' :
      'tint-muted-foreground'}`} />
  </View>
  return [<View testID="menu-backdrop" class="absolute inset-0 z-40" focusable={false}
    accessibilityElementsHidden onPress={close} onContextMenu={close} />,
  <Overlay anchor={state.at} placement="bottom" align="start" offset={main ? 6 : 4} margin={8}
    onCancel={close} onPressOutside={close}>
    <Rise id="paper-menu" class={card + ' overflow-hidden ' + (main ? 'w-[324px]' : 'w-[232px]')}>
      <View focusable ref={node => { box = node }} onLayout={() => box?.focus()} />
      <If when={sides().length}>
        <View class="border-b border-border p-1.5">
          <View testID="menu-align" role="radiogroup" accessibilityLabel={t('对齐方式', 'Alignment')}
            class="flex-row gap-0.5 rounded-lg bg-secondary p-0.5">
            <Each of={sides()}>{s => side(s().row, s().i)}</Each>
          </View>
        </View>
      </If>
      <If when={main}>
        <Tabs class="flex-row gap-0.5 border-b border-border p-1.5" indicatorClass="top-1.5 bottom-1.5 rounded-lg
          bg-accent">
          {groups.map(g => <Tab testID={'menu-tab-' + g.id} accessibilityLabel={g.label} selected={group() === g.id}
            focusable={false} onPress={() => turn(g.id)}
            class="group h-7 grow cursor-pointer items-center justify-center rounded-lg px-1.5">
            <Text class="text-xs text-muted-foreground group-selected:font-semibold group-selected:text-foreground">
              {g.label}</Text>
          </Tab>)}
        </Tabs>
      </If>
      <Scroll testID="menu-rows" role="menu" style={{ height: Math.min(tall(), room()) }} contentClass="p-1.5">
        <View testID="menu-tile" class={`absolute left-1.5 right-1.5 top-1.5 h-7 rounded-lg bg-accent ${glide}
          ${tiled() ? '' : 'opacity-0'}`} style={{ translate: [0, tops()[at()] ?? 0] }} />
        <Each of={rows()}>{(row, i) => row()?.segment ? null : row() ? line(row()!, i) :
          <View class="mx-2 my-1 h-px bg-border" />}</Each>
      </Scroll>
    </Rise>
  </Overlay>]
} // A file or a folder is opened from here, on the same paper, starting from the places a person keeps documents in: a
// press on a file opens that file alone, and a folder is walked into, to be opened with the button at the foot.
const places: Record<string, [zh: string, en: string, icon: IconName]> = { documents: ['文稿', 'Documents',
  'fileText'], desktop: ['桌面', 'Desktop', 'monitor'], downloads: ['下载', 'Downloads', 'download'],
  home: ['主目录', 'Home', 'home'] }
function Chip(p: { id: string; icon: IconName; label: string; path: string; go: (path: string) => void }) {
  return <View testID={p.id} role="button" accessibilityLabel={p.label} accessibilityHint={p.path}
    onPress={() => p.go(p.path)} class={`h-7 cursor-pointer flex-row items-center gap-1.5 rounded-lg
      px-2 transition duration-[130ms]
        motion-reduce:transition-none hover:bg-accent active:scale-[0.97] ${ring}`}>
    <Image src={icons[p.icon]} class={`size-4 ${p.icon === 'folder' ? 'tint-folder' : 'tint-muted-foreground'}`} />
    <Text class="max-w-[150px] text-xs text-foreground line-clamp-1">{p.label}</Text>
  </View>
}; let last = ''
export function FolderDialog() {
  const dir = signal(''), list = signal<Entry[]>([]), known = signal<Place[]>([]), problem = signal('')
  const naming = signal(false), name = signal(''); let request = 0
  async function go(path: string) { const id = ++request
    // Every folder may be opened, Markdown or not. The files are the ones the tree would show.
    try { const all = (await listFolder(path, 4096, false, true)).filter(e => e.directory || prefs().showAllFiles ||
      isMarkdownFile(e.name))
      if (id !== request) return; last = path
      batch(() => { dir.set(path); list.set(all); problem.set(''); naming.set(false); name.set('') })
    } catch (e) { if (id === request) problem.set(friendlyError(e)) }
  } async function create() {
    try { await go(await createEntry(dir(), name(), true)) } catch (e) { problem.set(friendlyError(e)) }
  } const crumbs = () => { const all: string[] = []
    for (let path = dir(), up = parentPath(path); path; path = up, up = parentPath(path)) {
      all.unshift(path); if (up === path) break }; return all }
  const choose = () => { if (dir()) w.chooseFolder(dir()) }, title = t('打开', 'Open')
  cleanup(() => { request++ }); listPlaces(home()).then(found => known.set(found), () => {})
  // It starts in the open folder, else where the document in the window lies, else where it was left.
  const own = w.active().path(), start = w.folder() || own && parentPath(own) || last || home()
  go(start).then(() => { if (!dir()) go(home()) })
  keymap.bind('enter', () => { if (!naming()) choose() }, { scope: 'app', overFocused: 'pointer' })
  return <Dialog testID="panel" animation="fade" backdropClass="bg-black/20" accessibilityLabel={title}
    autoFocus={false} onOpenChange={e => { if (!e.open) w.showPanel(null) }}
    class={card + ' m-auto h-[560px] max-h-[90%] w-[640px] max-w-[94%] p-3'}>
    <View testID="folder-panel" class="flex-1 gap-2.5">
      <View class="flex-row items-center justify-between pl-1">
        <Text class="text-[15px] font-semibold text-foreground">{title}</Text>
        <Tool icon="x" id="panel-close" label={t('关闭', 'Close')} onPress={() => w.showPanel(null)} />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={known()}>{place => { const { id, path } = place(), named = places[id]
          return <Chip id={named ? 'place-' + id : 'place-' + path.slice(0, 1).toLowerCase()} path={path} go={go}
            icon={named?.[2] ?? 'drive'} label={named ? t(named[0], named[1]) : path} /> }}</Each>
      </View>
      <If when={w.recentFolders().length}>
        <View class="flex-row flex-wrap items-center gap-1.5">
          <Text class="pl-1 pr-0.5 text-[11px] font-medium text-muted-foreground">{t('最近', 'Recent')}</Text>
          <Each of={w.recentFolders().slice(0, 8)}>{(path, i) => <Chip id={`recent-place-${i()}`} icon="folder"
            path={path()} label={nameOf(path())} go={go} />}</Each>
          <View testID="recent-clear" role="button" accessibilityLabel={t('清空最近的文件夹', 'Clear Recent Folders')}
            tooltip={tip(t('只清空这个列表，不会删除任何文件', 'Clears this list only. No file is deleted.'))}
            onPress={() => w.clearRecentFolders()} class={`h-7 cursor-pointer justify-center rounded-lg px-2
              hover:bg-accent ${ring}`}>
            <Text class="text-[11px] text-muted-foreground">{t('清空', 'Clear')}</Text>
          </View>
        </View>
      </If>
      <View class="flex-row items-center gap-0.5">
        <Tool icon="arrowUp" id="folder-up" label={t('上级', 'Up')} text={t('上级', 'Up')}
          onPress={() => go(parentPath(dir()))} />
        <View class="mx-1 h-4 w-px bg-border" />
        <View testID="crumbs" class="flex-1 flex-row items-center overflow-hidden">
          <If when={crumbs().length > 4}><Text class="px-1 text-xs text-muted-foreground">…</Text></If>
          <Each of={crumbs().slice(-4)}>{(path, i) => <View class="shrink flex-row items-center">
            <If when={i() || crumbs().length > 4}>
              <Image src={icons.chevronRight} class="size-3 tint-muted-foreground" />
            </If>
            <View testID={`crumb-${i()}`} role="button" accessibilityLabel={path()} onPress={() => go(path())}
              class={`h-7 shrink cursor-pointer justify-center rounded-lg px-1.5 hover:bg-accent ${ring}`}>
              <Text class={`text-xs line-clamp-1 ${path() === dir() ? 'font-semibold text-foreground' :
                'text-muted-foreground'}`}>{nameOf(path())}</Text>
            </View>
          </View>}</Each>
        </View>
      </View>
      <View class="flex-1 overflow-hidden">
        <If when={naming()}>
          <View class="flex-row items-center gap-1.5 border-b border-border p-1.5">
            <Image src={icons.folderPlus} class="mx-1 size-4 tint-folder" />
            <Input testID="folder-name" class={input + ' h-7 flex-1'} autoFocus autoCorrect={false}
              autoCapitalize="none" placeholder={t('文件夹名称', 'Folder name')} value={name()}
              onChange={e => { name.set(e.value); problem.set('') }} onSubmit={create} />
            <Action id="folder-create" primary label={t('创建', 'Create')} onPress={create} />
            <Tool icon="x" id="folder-name-cancel" label={t('取消', 'Cancel')} onPress={() => naming.set(false)} />
          </View>
        </If>
        <List testID="folder-list" each={list()} estimatedItemSize={32} keyExtractor={e => e.path}
          class="flex-1" contentClass="p-1.5" empty={<Text class="p-4 text-xs leading-5 text-muted-foreground">
            {t('这里没有文件夹或 Markdown 文稿。', 'No folders or Markdown files in here.')}</Text>}>
          {(e, i) => <View testID={`folder-row-${i()}`} role="button" accessibilityLabel={e().name}
            onPress={() => { if (e().directory) go(e().path); else w.chooseFile(e().path) }}
            class={`group h-8 cursor-pointer flex-row items-center gap-2 rounded-lg px-2 hover:bg-accent ${ring}`}>
            <Image src={e().directory ? icons.folder : isMarkdownFile(e().name) ? icons.fileText : icons.code}
              class={e().directory ? 'size-4 tint-folder' : 'size-4 tint-muted-foreground'} />
            <Text class="flex-1 text-[13px] text-foreground line-clamp-1">{e().name}</Text>
            <If when={e().directory}><Image src={icons.chevronRight}
              class="size-3 tint-muted-foreground opacity-0 group-hover:opacity-100" /></If>
          </View>}
        </List>
      </View>
      <If when={problem()}>
        <Text testID="folder-problem" role="alert" class="px-1 text-xs text-destructive">{problem()}</Text>
      </If>
      <View class="flex-row items-center gap-2">
        <Tool icon="folderPlus" id="folder-new" label={t('新建文件夹', 'New Folder')}
          text={t('新建文件夹', 'New Folder')} on={naming()} onPress={() => { if (dir()) naming.update(on => !on) }} />
        <View class="flex-1" />
        <Action id="folder-cancel" class="px-3.5" label={t('取消', 'Cancel')}
          onPress={() => w.showPanel(null)} />
        <Action id="folder-choose" primary class="px-3.5" disabled={!dir()}
          label={t('打开此文件夹', 'Open This Folder')} onPress={choose} />
      </View>
    </View>
  </Dialog> }
