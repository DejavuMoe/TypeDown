import { Image, Scroll, Text, View, appInfo, cleanup, effect, keymap, reduceMotion, signal, type JSX } from 'nsh'
import { Input, NumberInput, Switch, TitleBar } from 'nsh/base'
import mark from '../resources/icon.png'
import { NSH_VERSION, canonical, commands, configure, keysOf, mac, menuGroups, mono, ownerOf, prefs, recording,
  reserved, resetShortcut, rowOf, run, setShortcut, t, type Preferences as Prefs } from './commands'
import { listVersions } from './disk'; import { icons, type IconName } from './icons'
import { Action, Segments, Tool, bar, ring } from './panels'
import { Paper, TemplatePicker, chooseTemplate } from './templates'
import { fontFor, fontPresets, presetOf, type FontKind } from './fonts'
import { w, type Section } from './workspace'
type Command = typeof commands[number]
// Preferences take the whole window: the pages at the left, the one chosen at the right. Escape or the way back
// returns to the document as it was left.
const sections: [Section, IconName, string, string][] = [['general', 'sliders', '通用', 'General'],
  ['appearance', 'palette', '外观与排版', 'Appearance'], ['writing', 'pencil', '写作与隐私', 'Writing & Privacy'],
  ['shortcuts', 'keyboard', '快捷键', 'Shortcuts'], ['export', 'download', '导出', 'Export'],
  ['about', 'info', '关于', 'About']]
const hint = 'text-xs leading-[18px] text-muted-foreground'
function Group(p: { title: string; id?: string; children: JSX.Element }) {
  return <View testID={p.id} class="gap-2">
    <Text class="px-1 text-xs font-semibold text-muted-foreground">{p.title}</Text>
    <View class="rounded-lg border border-border bg-card px-4">{p.children}</View>
  </View>
} // A line of a group: its name and what it means at the left, its control at the right.
function Line(p: { label: string; note?: string; first?: boolean; children?: JSX.Element }) {
  return <View class={`min-h-[52px] flex-row items-center gap-6 py-3 ${p.first ? '' : 'border-t border-border/70'}`}>
    <View class="flex-1 gap-1">
      <Text class="text-[13px] text-foreground">{p.label}</Text>
      <If when={p.note}><Text class={hint}>{p.note}</Text></If>
    </View>
    {p.children}
  </View>
} const Toggle = (p: { id: string; label: string; on: boolean; change: () => void }) =>
  <Switch testID={p.id} checked={p.on} onChange={() => p.change()} accessibilityLabel={p.label}
    class="cursor-pointer" trackClass="h-5 w-9 rounded-full bg-input p-0.5 transition duration-150 checked:bg-primary"
    thumbClass="size-4 rounded-full bg-white shadow-sm transition duration-150 checked:translate-x-4" />
const Keys = (p: { keys: string; id?: string }) => <View testID={p.id} class="h-6 justify-center rounded-md border
  border-border bg-background px-1.5"><Text class="text-[11px] text-muted-foreground" style={{ fontFamily: mono }}>
  {keymap.label(p.keys)}</Text></View>
const Prose = (p: { children: string }) => <Text class="py-3 text-[13px] leading-[21px] text-foreground">
  {p.children}</Text>
function General() { const versions = signal<number>(), path = w.active().path()
  if (path) listVersions(path).then(list => versions.set(list.length), () => {})
  const count = () => !path ? t('保存后开始记录版本', 'Versions start once saved') : versions() == null ? '…' :
    t(`${versions()} 个本地版本`, `${versions()} local ${versions() === 1 ? 'version' : 'versions'}`)
  return [<Group title={t('语言', 'Language')}>
    <Line first label={t('界面语言', 'Interface Language')} note={t('“自动”跟随系统语言。', 'Auto follows the system.')}>
      <View class="w-60"><Segments id="lang" value={prefs().language} change={language => configure({ language })}
        options={[['system', t('自动', 'Auto')], ['zh', '中文'], ['en', 'English']]} /></View>
    </Line>
  </Group>, <Group title={t('文稿', 'Documents')}>
    <Line first label={t('自动保存', 'Auto Save')} note={t('已保存过的文稿在停止输入约 2 秒后写回磁盘。',
      'Saved documents are written back about 2 seconds after you stop typing.')}>
      <Toggle id="autosave" label={t('自动保存', 'Auto Save')} on={prefs().autoSave}
        change={() => configure({ autoSave: !prefs().autoSave })} />
    </Line>
    <Line label={t('恢复上次会话', 'Restore Session')} note={t('启动时重新打开上次的文稿和文件夹。',
      'Reopen the last documents and folder at launch.')}>
      <Toggle id="restore" label={t('恢复上次会话', 'Restore Session')} on={prefs().restore}
        change={() => configure({ restore: !prefs().restore })} />
    </Line>
  </Group>, <Group title={t('文件夹', 'Folders')}>
    <Line first label={t('显示隐藏与构建目录', 'Show Hidden and Build Folders')} note={t('默认隐藏以点开头的项目，以及 ' +
      '.git、node_modules、target、dist、build 等目录。只影响文件侧栏，不会改动任何文件。', 'By default the sidebar ' +
      'leaves out names starting with a dot and folders such as .git, node_modules, target, dist and build. ' +
      'No file changes.')}>
      <Toggle id="show-hidden" label={t('显示隐藏与构建目录', 'Show Hidden and Build Folders')} on={prefs().showHidden}
        change={() => { configure({ showHidden: !prefs().showHidden }); w.invoke(() => w.rescan()) }} />
    </Line>
    <Line label={t('显示非 Markdown 文件', 'Show Non-Markdown Files')} note={t('默认只列出 Markdown 文件和含有 Markdown ' +
      '的文件夹（向下查找六层）。开启后也列出代码、配置等纯文本文件，它们只以源码模式打开。', 'By default the sidebar lists ' +
      'Markdown files and the folders that hold some, six levels down. When on, it lists plain text files such as ' +
      'code and configuration too, which open in Source Mode only.')}>
      <Toggle id="show-all-files" label={t('显示非 Markdown 文件', 'Show Non-Markdown Files')} on={prefs().showAllFiles}
        change={() => w.toggleAllFiles()} />
    </Line>
  </Group>, <Group id="history" title={t('本地历史', 'Local History')}>
    <Prose>{t('每次保存都会在本机为文稿留一个版本，最多 100 个；超过 10 个后，90 天前的版本会被清理。未保存的编辑约每秒' +
      '写入恢复草稿，意外退出后再次打开即可找回。这些数据只存在这台电脑上。', 'Each save keeps a version of the document ' +
      'on this computer, up to 100; beyond 10, versions older than 90 days are cleared. Unsaved edits go to a ' +
      'recovery draft about every second and come back after a crash. None of it leaves this computer.')}</Prose>
    <Line label={w.active().title()} note={count()}>
      <Action id="prefs-versions" label={t('查看本地版本…', 'Local Versions…')} disabled={!path}
        onPress={() => run(w, 'versions')} />
    </Line>
  </Group>]
} // A face of the document: a preset, or a family list typed in, which goes in once Return is pressed or the field
// is left. A line in that face shows what it looks like.
const fontKeys = { body: 'bodyFont', heading: 'headingFont', mono: 'monoFont' } as const
function FontLine(p: { kind: FontKind; label: string; note: string; first?: boolean }) {
  const key = fontKeys[p.kind], custom = signal(presetOf(p.kind, prefs()[key]) === 'custom')
  const chosen = () => custom() ? 'custom' : presetOf(p.kind, prefs()[key]), draft = signal(prefs()[key])
  const commit = () => { if (draft() !== prefs()[key]) configure({ [key]: draft() }) }
  const options: [string, string][] = [...fontPresets[p.kind].map(o => [o.id, t(o.zh, o.en)] as [string, string]),
    ['custom', t('自定义', 'Custom')]]
  return <View class={p.first ? '' : 'border-t border-border/70'}>
    <Line first label={p.label} note={p.note}>
      <View class="w-[360px] shrink"><Segments id={'font-' + p.kind} value={chosen()} options={options} change={id => {
        if (id === 'custom') { draft.set(fontFor(p.kind, prefs())); custom.set(true); return }
        custom.set(false); configure({ [key]: fontPresets[p.kind].find(o => o.id === id)?.value ?? '' }) }} /></View>
    </Line>
    <If when={chosen() === 'custom'}>
      <Input testID={'font-' + p.kind + '-input'} value={draft()} autoCorrect={false} autoCapitalize="none"
        accessibilityLabel={p.label} placeholder={'Inter, "PingFang SC", sans-serif'}
        onChange={e => draft.set(e.value)} onSubmit={commit} onBlur={commit}
        class="mb-2 h-8 rounded-lg border border-input bg-background px-2.5 text-[12px] text-foreground"
        style={{ fontFamily: mono }} />
    </If>
    <Text testID={'font-' + p.kind + '-sample'} class="mb-3 text-[15px] text-foreground line-clamp-1"
      style={{ fontFamily: fontFor(p.kind, prefs()), fontWeight: p.kind === 'heading' ? '700' : '400' }}>
      {p.kind === 'mono' ? 'const 字 = "TypeDown"; // 0O 1lI' : t('永和九年，岁在癸丑 · TypeDown 0123',
        'The quick brown fox · 中文排版 0123')}</Text>
  </View>
} function Appearance() {
  // The papers the page can be written on, each as a small sheet of itself. System pairs the light paper chosen
  // below it with Charcoal Ink.
  const themes: [Prefs['appearance'], string][] = [['light', t('暖纸浅色', 'Warm Paper')],
    ['dark', t('炭墨深色', 'Charcoal Ink')], ['kami', t('和纸・印刷', 'Kami Editorial')],
    ['system', t('跟随系统', 'System')]]
  const heights: [string, number, string][] = [['compact', 1.55, t('紧凑', 'Compact')], ['standard', 1.72,
    t('标准', 'Standard')], ['loose', 1.9, t('宽松', 'Loose')]]
  const height = () => heights.find(([, value]) => Math.abs(value - prefs().lineHeight) < 0.005)?.[0] ?? ''
  const step = `size-7 cursor-pointer items-center justify-center rounded-lg hover:bg-accent disabled:opacity-40`
  const sign = (text: string) => <Text class="text-muted-foreground">{text}</Text>
  const number = (key: 'fontSize' | 'width', min: number, max: number, by: number, unit: string) =>
    <View class="flex-row items-center gap-1.5">
      <NumberInput testID={key} value={prefs()[key]} min={min} max={max} step={by} accessibilityLabel={unit}
        class="h-8 w-32 flex-row items-center rounded-lg border border-input bg-background"
        inputClass="flex-1 text-center text-[13px] tabular-nums text-foreground" decrementButtonClass={step}
        incrementButtonClass={step} decrementButton={sign('−')} incrementButton={sign('+')}
        onChange={e => { if (e.value != null) configure({ [key]: e.value }) }} />
      <Text class="w-6 text-xs text-muted-foreground">pt</Text>
    </View>
  return [<Group title={t('主题', 'Theme')}>
    <View class="flex-row flex-wrap gap-3 py-4" role="radiogroup" accessibilityLabel={t('主题', 'Theme')}>
      {themes.map(([id, name]) => { const on = () => prefs().appearance === id
        return <View testID={'theme-' + id} role="radio" accessibilityLabel={name}
          accessibilityState={{ checked: on() }} onPress={() => configure({ appearance: id })}
          class={`min-w-[112px] flex-1 cursor-pointer gap-2 rounded-lg p-1.5 transition duration-[130ms] ${on() ?
            'bg-accent' : 'hover:bg-accent/50'} ${ring}`}>
          <View class={`h-[84px] flex-row overflow-hidden rounded-md border-2 ${on() ? 'border-primary' :
            'border-border'}`}>
            <If when={id === 'light' || id === 'kami'}><Paper look={id === 'kami' ? 'kami' : 'light'} /></If>
            <If when={id === 'system'}><Paper look={prefs().systemLight} /></If>
            <If when={id === 'dark' || id === 'system'}><Paper look="dark" /></If>
          </View>
          <Text class={`text-center text-xs ${on() ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>
            {name}</Text>
        </View> })}
    </View>
    <Line label={t('跟随系统时的浅色主题', 'Light Paper for System')} note={t('系统为浅色时用哪一张纸；系统为深色时始终是炭墨深色。',
      'Which paper System puts on while the system is light. While it is dark, the page is Charcoal Ink.')}>
      <View class="w-60"><Segments id="system-light" value={prefs().systemLight}
        change={systemLight => configure({ systemLight })} options={[['light', t('暖纸浅色', 'Warm Paper')],
        ['kami', t('和纸・印刷', 'Kami Editorial')]]} /></View>
    </Line>
  </Group>, <Group title={t('排版', 'Typography')}>
    <Line first label={t('字号', 'Font Size')} note={t('也可以用放大、缩小字号的快捷键调整。',
      'The Zoom In and Zoom Out shortcuts change it too.')}>
      {number('fontSize', 13, 28, 1, t('字号', 'Font Size'))}</Line>
    <Line label={t('正文宽度', 'Text Width')} note={t('一行文字的最大宽度；窗口较窄时自动收窄。',
      'How wide a line may run. Narrow windows take less.')}>
      {number('width', 520, 1040, 4, t('正文宽度', 'Text Width'))}</Line>
    <Line label={t('行高', 'Line Height')}>
      <View class="w-60"><Segments id="line" value={height()} change={id => configure({ lineHeight:
        heights.find(([key]) => key === id)![1] })} options={heights.map(([id, , name]) => [id, name])} /></View>
    </Line>
  </Group>, <Group id="fonts" title={t('字体', 'Fonts')}>
    <FontLine first kind="body" label={t('正文字体', 'Body')} note={t('正文、界面文字与所有导出。',
      'The page, the app and every export.')} />
    <FontLine kind="heading" label={t('标题字体', 'Headings')} note={t('默认跟随正文字体。', 'Follows the body unless set.')} />
    <FontLine kind="mono" label={t('代码字体', 'Code')} note={t('代码块、行内代码和源码模式。',
      'Code blocks, inline code and Source Mode.')} />
  </Group>, <Group title={t('动态效果', 'Motion')}>
    <Line first label={t('减少动态效果', 'Reduce Motion')} note={t('跟随系统的辅助功能设置。开启后，淡入、指示器滑动和平滑' +
      '滚动都会停用，界面立即到位。', 'Follows the system’s accessibility setting. When on, fades, sliding indicators ' +
      'and smooth scrolling stop, and the interface moves at once.')}>
      <Text testID="motion" class="text-xs text-muted-foreground">{reduceMotion() ? t('已开启', 'On') :
        t('未开启', 'Off')}</Text>
    </Line>
  </Group>]
} function Writing() {
  const tips: [string, string, string, string, string][] = [
    ['专注模式', 'Focus Mode', '当前段落以外的文字淡去，侧栏和角落的字数一并隐藏。',
      'Everything but the paragraph you are in fades, and the sidebar and the count step away.', 'focus'],
    ['打字机模式', 'Typewriter Mode', '光标所在的行始终停在窗口中部，视线不必追着文字上下移动。',
      'The line with the caret stays in the middle of the window, so your eyes stay put.', 'typewriter'],
    ['源码模式', 'Source Mode', '在所见即所得与 Markdown 源码之间切换，光标停在同一处。',
      'Switch between the formatted page and its Markdown source. The caret keeps its place.', 'source']]
  return [<Group title={t('写作方式', 'Ways to Write')}>
    {tips.map(([zh, en, about, note, id], i) => <Line first={!i} label={t(zh, en)} note={t(about, note)}>
      <If when={keysOf(rowOf(id))[0]}><Keys keys={keysOf(rowOf(id))[0]} /></If>
    </Line>)}
    <Line label={t('斜杠命令', 'Slash Commands')} note={t('在空行开头输入 /，插入标题、列表、引用、代码块、公式、图表' +
      '（Mermaid / Pele）、表格或分隔线；可用中文或英文筛选，例如 /表格、/table。', 'Type / at the start of a line for ' +
      'headings, lists, quotes, code, math, diagrams (Mermaid / Pele), tables or dividers. Filter in either ' +
      'language: /table, /表格.')}>
      <View class="h-6 justify-center rounded-md border border-border bg-background px-2">
        <Text class="text-[11px] text-muted-foreground" style={{ fontFamily: mono }}>/</Text></View>
    </Line>
  </Group>, <Group id="privacy" title={t('隐私', 'Privacy')}>
    <Line first label={t('允许加载远程图片', 'Load Pictures from the Web')} note={t('显示文稿引用的 http(s) 图片时，' +
      '会向图片所在的网站发出请求。关闭后只显示一个标记，可一键复制地址。', 'Showing an http(s) picture a document ' +
      'refers to asks the site it is on for it. When off, a small badge stands in, with its address to copy.')}>
      <Toggle id="remote-images" label={t('允许加载远程图片', 'Load Pictures from the Web')} on={prefs().remoteImages}
        change={() => configure({ remoteImages: !prefs().remoteImages })} />
    </Line>
    <Line label={t('允许点击打开外部链接', 'Open Links in the Browser')} note={t(`${mac ? '⌘' : 'Ctrl'}+点按链接时，` +
      '交给系统浏览器打开网页或邮件地址。关闭后只显示地址，可复制。', `${mac ? '⌘' : 'Ctrl'}-pressing a link hands a ` +
      'web or mail address to the system browser. When off, the address is shown to copy.')}>
      <Toggle id="open-links" label={t('允许点击打开外部链接', 'Open Links in the Browser')} on={prefs().openLinks}
        change={() => configure({ openLinks: !prefs().openLinks })} />
    </Line>
  </Group>, <Group title={t('图片', 'Pictures')}>
    <Prose>{t('粘贴或拖入的 PNG、JPEG、GIF、WebP 图片会复制到文稿旁的 assets/ 文件夹，并以相对路径写进 Markdown，文稿' +
      '连同文件夹一起移动也不会断链。未保存的文稿会先请你保存。点按图片可放大查看。', 'Pasted or dropped PNG, JPEG, ' +
      'GIF and WebP pictures are copied into assets/ beside the document and linked by a relative path, so they ' +
      'move with it. An unsaved document is saved first. Press a picture to see it larger.')}</Prose>
  </Group>, <Group title={t('无损往返', 'Lossless Round Trip')}>
    <Prose>{t('TypeDown 只改写你编辑过的块。未编辑的段落连同 BOM、换行符、尾部空白、代码围栏和尚不支持的语法按原样写回；' +
      '无法无损解析的内容保留为可编辑的源码。', 'TypeDown rewrites only the blocks you edit. The rest goes back ' +
      'byte for byte, with its BOM, line endings, trailing spaces, fences and syntax it does not know. What cannot ' +
      'be read losslessly stays as editable source.')}</Prose>
  </Group>]
} // Every command's keys, which a press on them records anew. A key another command has is taken from it only
// once that is confirmed; one the system keeps is refused.
const plain = [...'abcdefghijklmnopqrstuvwxyz0123456789', '-', '=', '[', ']', '\\', ';', '\'', ',', '.', '/', '`']
const named = ['space', 'enter', 'tab', 'insert', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown']
const fkeys = Array.from({ length: 12 }, (_, i) => 'f' + (i + 1))
const chords = mac ? ['mod', 'mod+shift', 'mod+alt', 'mod+alt+shift', 'mod+ctrl', 'mod+ctrl+shift', 'ctrl',
  'ctrl+shift', 'ctrl+alt', 'ctrl+alt+shift', 'alt', 'alt+shift'] : ['mod', 'mod+shift', 'mod+alt', 'mod+alt+shift',
  'alt', 'alt+shift']
const candidates = [...chords.flatMap(m => [...plain, ...named, ...fkeys, 'backspace', 'delete'].map(k => `${m}+${k}`)),
  ...fkeys, ...fkeys.map(k => 'shift+' + k), ...plain, ...plain.map(k => 'shift+' + k), ...named]
  .filter(key => !reserved.includes(canonical(key)))
export const modifierHint = () => mac ? t('快捷键需包含 ⌘、⌃ 或 ⌥，或使用 F1–F12', 'Use ⌘, ⌃ or ⌥, or a key from F1–F12') :
  t('快捷键需包含 Ctrl 或 Alt，或使用 F1–F12', 'Use Ctrl or Alt, or a key from F1–F12')
function Shortcuts() {
  const query = signal(''), note = signal(''), clash = signal<{ id: string; key: string; label: string }>()
  const name = (row: Command) => t(row[2], row[3]).replace(/…$/, '')
  const found = (row: Command) => { const q = query().trim().toLowerCase()
    return !q || [row[1], row[2], row[3], ...keysOf(row).flatMap(k => [k, keymap.label(k)])]
      .some(s => s.toLowerCase().includes(q)) }
  function start(id: string) { clash.set(undefined); note.set(''); recording.set(id) }
  function stop() { recording.set(''); note.set('') }
  function capture(id: string, keys: string) { const key = canonical(keys)
    if (!/^(?:(?:mod|ctrl|alt)\+|(?:shift\+)?f\d+$)/.test(key)) return note.set(modifierHint())
    const owner = ownerOf(key, id); if (owner?.fixed) return note.set(owner.id ? t(`${keymap.label(key)} 是系统的` +
      `「${owner.label}」，请换一个`, `${keymap.label(key)} is the system’s ${owner.label}. Try another.`) :
      t(`${keymap.label(key)} 由系统保留，请换一个`, `${keymap.label(key)} is kept by the system. Try another.`))
    stop(); if (owner) clash.set({ id, key, label: owner.label }); else setShortcut(id, key)
  } cleanup(() => recording.set('')); effect(() => { const id = recording(); if (!id) return
    const options = { scope: 'app', when: 'always', overFocused: true } as const
    const map: Record<string, () => void> = { escape: stop, backspace: () => { stop(); setShortcut(id, '') },
      delete: () => { stop(); setShortcut(id, '') } }
    for (const key of candidates) map[key] = () => capture(id, key)
    try { return keymap.bind(map, options) } catch { const offs = Object.entries(map).flatMap(([key, act]) => {
      try { return [keymap.bind(key, act, options)] } catch { return [] } }); return () => offs.forEach(off => off()) }
  })
  const line = (row: Command, first: boolean) => {
    const id = row[1], keys = () => keysOf(row), own = () => id in prefs().keymap
    return <View testID={'shortcut-row-' + id}>
      <View class={`min-h-10 flex-row items-center gap-3 py-1.5 ${first ? '' : 'border-t border-border/70'}`}>
        <Text class="flex-1 text-[13px] text-foreground line-clamp-1">{name(row)}</Text>
        <If when={recording() === id} else={<View testID={'shortcut-keys-' + id} role="button"
          accessibilityLabel={t(`修改「${name(row)}」的快捷键`, `Change the shortcut of ${name(row)}`)}
          onPress={() => start(id)} class={`min-h-7 cursor-pointer flex-row flex-wrap items-center justify-end
            gap-1 rounded-lg p-0.5 transition duration-[130ms] hover:bg-accent ${ring}`}>
          <If when={keys().length} else={<Text class="px-2 text-xs text-muted-foreground">{t('未设置', 'None')}</Text>}>
            <Each of={keys()}>{key => <Keys keys={key()} />}</Each>
          </If>
        </View>}>
          <View class="flex-row items-center gap-1.5">
            <View testID="shortcut-recording" class="h-7 justify-center rounded-lg border border-primary bg-primary/10
              px-2.5"><Text class="text-xs text-primary">{t('请按下快捷键…', 'Press a shortcut…')}</Text></View>
            <Action id="shortcut-clear" label={t('清除', 'Clear')} onPress={() => { stop(); setShortcut(id, '') }} />
            <Action id="shortcut-stop" label={t('取消', 'Cancel')} onPress={stop} />
          </View>
        </If>
        <View class={own() ? '' : 'opacity-0'}>
          <Tool icon="reset" id={'shortcut-reset-' + id} label={t('恢复默认', 'Restore Default')}
            onPress={() => { if (own()) resetShortcut(id) }} />
        </View>
      </View>
      <If when={recording() === id && note()}>
        <Text testID="shortcut-note" role="alert" class="pb-2 text-right text-xs text-warning">{note()}</Text>
      </If>
      <If when={clash()?.id === id}>
        <View testID="shortcut-conflict" class="mb-2 flex-row items-center gap-2 rounded-lg bg-warning/10 px-3 py-2">
          <Text role="alert" class="flex-1 text-xs leading-[18px] text-foreground">{t(`${keymap.label(clash()!.key)} ` +
            `已被「${clash()!.label}」使用。替换后，它将不再有这个快捷键。`, `${keymap.label(clash()!.key)} belongs to ` +
            `${clash()!.label}, which loses it if you replace.`)}</Text>
          <Action id="shortcut-replace" primary label={t('替换', 'Replace')} onPress={() => {
            const c = clash()!; clash.set(undefined); setShortcut(c.id, c.key) }} />
          <Action id="shortcut-cancel" label={t('取消', 'Cancel')} onPress={() => clash.set(undefined)} />
        </View>
      </If>
    </View>
  }
  return [<View class="gap-2">
    <View class="flex-row items-center gap-2">
      <View class="h-8 flex-1 flex-row items-center gap-2 rounded-lg border border-input bg-card pl-2.5">
        <Image src={icons.search} class="size-4 tint-muted-foreground" />
        <Input testID="shortcut-search" value={query()} onChange={e => query.set(e.value)} autoCorrect={false}
          autoCapitalize="none" placeholder={t('搜索命令或按键', 'Search commands or keys')}
          accessibilityLabel={t('搜索快捷键', 'Search shortcuts')} class="h-8 flex-1 pr-2.5 text-[13px] text-foreground" />
      </View>
      <Action id="shortcuts-reset-all" label={t('恢复全部默认快捷键', 'Restore All Defaults')}
        disabled={!Object.keys(prefs().keymap).length}
        onPress={() => { stop(); clash.set(undefined); resetShortcut() }} />
    </View>
    <Text class={hint + ' px-1'}>{t('点按快捷键即可录制新的组合；Esc 取消，Backspace 清除。',
      'Press a shortcut to record a new one. Esc cancels, Backspace clears.')}</Text>
  </View>, ...menuGroups().map(group => { const rows = () => commands.filter(row => row[0] === group.id && found(row))
    return <If when={rows().length}>
      <View testID={'shortcut-group-' + group.id} class="gap-2">
        <Text class="px-1 text-xs font-semibold text-muted-foreground">{group.label}</Text>
        <View class="rounded-lg border border-border bg-card px-4">
          <Each of={rows()}>{(row, i) => line(row(), i() === 0)}</Each>
        </View>
      </View>
    </If> }), <If when={!commands.some(found)}>
    <Text class="px-1 py-6 text-center text-[13px] text-muted-foreground">{t('没有匹配的命令', 'No matching commands')}</Text>
  </If>]
} function Export() {
  const formats: [string, string, string, string, string][] = [
    ['exportPdf', 'PDF', 'PDF', 'A4 分页并带页码，适合打印、归档与分享。', 'A4 pages with numbers, for printing and sharing.'],
    ['exportPng', '长图 PNG', 'Long Image (PNG)', '整篇文稿一张 2 倍分辨率的图片，适合在聊天和社交平台分享。',
      'The whole document as one picture at twice the resolution, for chats and posts.'],
    ['exportHtml', '可打印 HTML', 'Printable HTML', 'A4 版式的单个网页文件，离线可开，不加载任何外部资源。',
      'One web page laid out for A4. It opens offline and loads nothing.'],
    ['exportText', '纯文本', 'Plain Text', '去掉 Markdown 标记的文字；表格的单元格以制表符分隔。',
      'The words without Markdown marks; table cells are separated by tabs.']]
  return [<Group title={t('格式', 'Formats')}>
    {formats.map(([id, zh, en, about, note], i) => <Line first={!i} label={t(zh, en)} note={t(about, note)}>
      <View class="flex-row items-center gap-2">
        <If when={keysOf(rowOf(id))[0]}><Keys keys={keysOf(rowOf(id))[0]} /></If>
        <Action id={'prefs-' + id} label={t('导出…', 'Export…')} onPress={() => run(w, id)} />
      </View>
    </Line>)}
  </Group>, <Group id="export-templates" title={t('版式模板', 'Templates')}>
    <View class="gap-3 py-4">
      <Text class={hint}>{t('PDF、长图和 HTML 共用四种版式。导出时可在“导出面板”里随手切换，这里设置的是默认模板。',
        'PDF, long image and HTML share four templates. The Export sheet switches between them; ' +
        'this is the one it starts on.')}</Text>
      <TemplatePicker value={prefs().exportTemplate} change={chooseTemplate} id="template-default" />
    </View>
    <Line label={t('导出时选择模板', 'Choose a Template When Exporting')} note={t('开启后，导出 PDF、长图或 HTML 前会先弹出导出面板；' +
      '关闭则直接使用上面的默认模板。', 'When on, the Export sheet opens before a PDF, long image or HTML. When off, ' +
      'the template above is used at once.')}>
      <Toggle id="export-ask" label={t('导出时选择模板', 'Choose a Template When Exporting')} on={prefs().exportAsk}
        change={() => configure({ exportAsk: !prefs().exportAsk })} />
    </Line>
  </Group>, <Group title={t('默认设置', 'Defaults')}>
    <Line first label={t('本地图片', 'Local Pictures')} note={t('导出 PDF、长图和 HTML 时，如何处理文稿引用的本机图片。',
      'What PDF, long image and HTML exports do with pictures on this computer.')}>
      <View class="w-60"><Segments id="embed" value={prefs().embedImages} change={embedImages =>
        configure({ embedImages })} options={[['ask', t('每次询问', 'Ask')], ['always', t('嵌入', 'Embed')],
        ['never', t('不嵌入', 'Skip')]]} /></View>
    </Line>
    <Line label={t('长图主题', 'Long Image Theme')} note={t('“跟随编辑器”在深色主题下，用纸墨长文模板导出深色长图；' +
      '其他模板始终是浅色纸张。', 'Follow Editor makes a dark picture with the Editorial template while the editor is dark. ' +
      'The other templates are always on light paper.')}>
      <View class="w-60"><Segments id="image-theme" value={prefs().imageTheme} change={imageTheme =>
        configure({ imageTheme })} options={[['editor', t('跟随编辑器', 'Follow Editor')],
        ['paper', t('始终浅色纸张', 'Light Paper')]]} /></View>
    </Line>
  </Group>]
} function About() { const info = appInfo(), version = info.version ?? '—'
  return [<View class="items-center gap-2 pb-2 pt-4">
    <Image src={mark} accessibilityLabel="TypeDown" class="size-20" />
    <Text class="text-[22px] font-semibold text-foreground">TypeDown</Text>
    <Text testID="about-version" class="text-xs tabular-nums text-muted-foreground">
      {t(`版本 ${version}`, `Version ${version}`) + (info.build ? ` (${info.build})` : '')} · NSH {NSH_VERSION}</Text>
  </View>, <Group title={t('隐私', 'Privacy')}>
    <Prose>{t('TypeDown 没有账号、遥测、云同步或在线字体，不执行文稿里的脚本，也不在后台联网。只有两件事会用到网络：' +
      '显示文稿引用的网络图片，以及把你点开的外部链接交给系统浏览器；两者都可在“写作与隐私”中关闭。文稿、本地版本和' +
      '恢复草稿只保存在这台电脑上。', 'TypeDown has no account, telemetry, cloud sync or web fonts, runs no script ' +
      'from a document and goes online on nothing of its own. Only two things use the network: showing pictures ' +
      'a document links from the web, and handing a link you open to the system browser. Both can be turned off ' +
      'in Writing & Privacy. Documents, versions and recovery drafts stay on this computer.')}</Prose>
  </Group>, <Group title={t('更新', 'Updates')}>
    <Prose>{t('可选的 GitHub Releases 自动更新已列入路线图：基于 NSH 原生 nsh/updater，默认仅手动检查。' +
      `${version} 不会自行检查更新，请在 GitHub Releases 页面下载新版本。`, 'Optional updates from GitHub Releases ' +
      `are on the roadmap, built on NSH’s native nsh/updater and checked only by hand by default. ${version} ` +
      'never checks by itself; download new versions from GitHub Releases.')}</Prose>
  </Group>, <Group title={t('许可与致谢', 'License and Credits')}>
    <Prose>{t('TypeDown 以 MIT 许可证发布。界面图标来自 Kubai Icons · Line（MIT），Mermaid / Pele 图表由 pele（MIT）绘制，' +
      '运行时与组件来自 NSH（Apache-2.0）。各许可证全文随安装包一同分发。', 'TypeDown is released under the MIT ' +
      'License. Icons are Kubai Icons · Line (MIT), diagrams are drawn by pele (MIT), and the runtime and ' +
      'components are NSH (Apache-2.0). Their license texts ship with the app.')}</Prose>
  </Group>]
} const pages: Record<Section, () => JSX.Element> = { general: General, appearance: Appearance, writing: Writing,
  shortcuts: Shortcuts, export: Export, about: About }
export function Preferences() { const section = () => w.settings() ?? 'general'
  const title = () => { const [, , zh, en] = sections.find(([id]) => id === section())!; return t(zh, en) }
  return <View testID="preferences" class="absolute inset-0 z-30 flex-row bg-background">
    <View class="w-[216px] border-r border-sidebar-border bg-sidebar">
      <TitleBar class={bar}>
        <View class="flex-1 flex-row items-center px-2.5">
          <View testID="prefs-back" role="button" accessibilityLabel={t('返回写作', 'Back to Writing')}
            onPress={() => w.showSettings(null)}
            class={`group h-7 cursor-pointer flex-row items-center gap-1.5 rounded-lg px-2 transition
              duration-[130ms] hover:bg-sidebar-accent active:scale-[0.97] ${ring}`}>
            <Image src={icons.arrowLeft} class="size-4 tint-muted-foreground group-hover:tint-foreground" />
            <Text class="text-xs text-muted-foreground group-hover:text-foreground">
              {t('返回写作', 'Back to Writing')}</Text>
          </View>
        </View>
      </TitleBar>
      <View role="tablist" accessibilityLabel={t('偏好设置', 'Preferences')} class="gap-0.5 px-2.5 pt-2">
        {sections.map(([id, icon, zh, en]) => { const on = () => section() === id
          return <View testID={'prefs-' + id} role="tab" accessibilityLabel={t(zh, en)}
            accessibilityState={{ selected: on() }} onPress={() => w.showSettings(id)}
            class={`group relative h-8 cursor-pointer flex-row items-center gap-2.5 rounded-lg px-2.5
              ${on() ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/45'} ${ring}`}>
            <If when={on()}><View class="absolute left-0 top-[8px] bottom-[8px] w-[2px] rounded-full bg-foreground" />
            </If>
            <Image src={icons[icon]} class={`size-4 ${on() ? 'tint-foreground' : 'tint-muted-foreground'}`} />
            <Text class={`text-[13px] ${on() ? 'font-medium text-foreground' : 'text-sidebar-foreground'}`}>
              {t(zh, en)}</Text>
          </View> })}
      </View>
    </View>
    <View class="flex-1">
      <TitleBar class={bar}><View class="flex-1" /></TitleBar>
      <Each of={[section()]}>{page => <Scroll testID="preferences-content" class="flex-1"
        contentClass="items-center px-8 pb-16 pt-2">
        <View class="w-full max-w-[620px] gap-6">
          <Text testID="preferences-title" role="header" class="text-[22px] font-semibold text-foreground">
            {title()}</Text>
          {pages[page()]()}
        </View>
      </Scroll>}</Each>
    </View>
  </View>
}
