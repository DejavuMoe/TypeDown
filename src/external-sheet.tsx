import { Image, Scroll, Text, View, cleanup, computed, effect, keymap, signal, type JSX } from 'nsh'
import { configure, mono, prefs, t } from './commands'
import { EXTERNAL_PRESETS, EXTERNAL_TOOLS, presetToExporter, probeTool, type ExternalExporter,
  type ExternalTool, type ToolProbe } from './external'
import { icons } from './icons'
import { ModalSheet } from './paper'
import { w } from './workspace'
// Unified "Export Other…" paper sheet for local Pandoc and Weavon converters.
const card = 'rounded-lg border border-border bg-popover shadow-lg'
const glide = 'transition duration-[130ms] motion-reduce:transition-none'
const ring = 'focus-visible:ring-2 focus-visible:ring-primary/45'
const keys = { scope: 'app', when: 'always', overFocused: true } as const
export function ExportOtherSheet(p: { leaving?: () => boolean } = {}): JSX.Element {
  const leaving = p.leaving ?? (() => false)
  const probes = signal<Partial<Record<ExternalTool, ToolProbe>>>({})
  const checking = signal(true)
  const configured = computed(() => prefs().exporters)
  const usingPresets = computed(() => configured().length === 0)
  const items = computed<ExternalExporter[]>(() =>
    configured().length ? configured() : EXTERNAL_PRESETS.map(p => presetToExporter(p, t)))
  const remembered = prefs().lastExporter
  const initialId = () => items().find(item => item.id === remembered)?.id ?? items()[0]?.id ?? ''
  const selectedId = signal(initialId())
  let manual = false, alive = true
  cleanup(() => { alive = false })
  const close = () => { if (w.panel() === 'exportOther') w.showPanel(null) }
  async function detect(fresh = false) {
    checking.set(true)
    const [pandoc, weavon] = await Promise.all((['pandoc', 'weavon'] as ExternalTool[])
      .map(id => probeTool(id, undefined, undefined, fresh)))
    if (!alive) return
    probes.set({ pandoc, weavon })
    checking.set(false)
    // If nothing was explicitly picked yet and the default item's tool is absent, jump to the first ready item.
    if (!manual && !items().some(item => item.id === remembered)) {
      const cur = items().find(item => item.id === selectedId())
      if (!cur || !probes()[cur.tool]?.ok) {
        const ready = items().find(item => probes()[item.tool]?.ok)
        if (ready) selectedId.set(ready.id)
      }
    }
  }
  void detect(false)
  const selected = computed(() => items().find(item => item.id === selectedId()) ?? items()[0])
  const toolReady = (tool: ExternalTool) => !!probes()[tool]?.ok
  const canExport = computed(() => {
    const item = selected()
    return !!item && toolReady(item.tool) && !w.vacant()
  })
  function choose(id: string) {
    manual = true
    selectedId.set(id)
    configure({ lastExporter: id })
  }
  function move(by: number) {
    const list = items()
    if (!list.length) return
    const at = list.findIndex(item => item.id === selectedId())
    const next = list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length]
    if (next) choose(next.id)
  }
  function confirm() {
    const item = selected()
    if (!item || !canExport()) return
    configure({ lastExporter: item.id })
    close()
    w.invoke(() => w.exportWith(item))
  }
  function openSettings() {
    if (leaving()) return
    w.openExportSettings({ kind: 'exportOther' })
  }
  effect(() => {
    if (leaving()) return
    const offNav = keymap.bind({
      up: () => move(-1),
      down: () => move(1),
      home: () => { const first = items()[0]; if (first) choose(first.id) },
      end: () => { const last = items().at(-1); if (last) choose(last.id) },
    }, { ...keys, repeat: true })
    const offConfirm = keymap.bind('enter', confirm, { ...keys, overFocused: 'pointer' })
    return () => { offNav(); offConfirm() }
  })
  const toolStatus = (id: ExternalTool) => {
    const p = probes()[id]
    if (!p && checking()) return t('检测中', 'Checking')
    return p?.ok ? t('可用', 'Ready') : t('未找到', 'Not Found')
  }
  const toolNote = (id: ExternalTool) => {
    const p = probes()[id]
    if (!p && checking()) return t('正在检测…', 'Checking…')
    if (p?.ok) return p.version
    if (p?.reason === 'denied') return t('未获得运行权限', 'Permission denied')
    if (p?.reason === 'error') return p.message || t('无法检测', 'Unavailable')
    return t('未在 PATH 中找到', 'Not found in PATH')
  }
  const missingTip = () => {
    const item = selected()
    if (checking() || !item || toolReady(item.tool)) return ''
    const label = EXTERNAL_TOOLS[item.tool].label
    return t(`未检测到 ${label}，请先安装并确认其在系统 PATH 中。`,
      `${label} was not found in PATH. Install it to export with this format.`)
  }
  return <ModalSheet id="export-other-sheet" role="dialog" backdropClass="bg-black/25"
    backdropTestID="export-other-backdrop" label={t('导出其他格式', 'Export Other Formats')}
    description={t('选择本机 Pandoc 或 Weavon 外部导出格式', 'Choose a local Pandoc or Weavon export format')}
    leaving={leaving} fast={w.panelByKey} onCancel={close}
    class={card + ' m-auto w-[520px] max-w-[94%] gap-3.5 p-5'}>
    <View class="gap-1">
      <View class="flex-row items-center justify-between gap-2">
        <Text testID="export-other-title" class="text-[15px] font-semibold leading-[22px] text-foreground">
          {t('导出其他格式', 'Export Other Formats')}</Text>
        <View testID="export-other-recheck" role="button" disabled={checking()}
          accessibilityLabel={t('重新检测外部工具', 'Recheck external tools')}
          onPress={() => void detect(true)}
          class={`h-6 cursor-pointer flex-row items-center gap-1 rounded-md px-2 ${glide} hover:bg-accent
            disabled:opacity-40 ${ring}`}>
          <Image src={icons.reset} class="size-3.5 tint-muted-foreground" />
          <Text class="text-xs text-muted-foreground">{checking() ? t('检测中…', 'Checking…') :
            t('重新检测', 'Recheck')}</Text>
        </View>
      </View>
      <Text class="text-[13px] leading-5 text-muted-foreground">
        {t('通过本机已安装的 Pandoc 或 Weavon 导出当前文稿快照，不修改原文。',
          'Export a snapshot of this document using locally installed Pandoc or Weavon without modifying the source.')}
      </Text>
    </View>
    <View testID="export-other-tools" class="flex-row gap-2.5">
      {(['pandoc', 'weavon'] as ExternalTool[]).map(id => {
        const ok = () => toolReady(id)
        return <View testID={'export-other-tool-' + id}
          class="flex-1 gap-1 rounded-lg border border-border/80 bg-muted/35 px-3 py-2">
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-xs font-semibold text-foreground">{EXTERNAL_TOOLS[id].label}</Text>
            <View class={`flex-row items-center gap-1.5 rounded-full px-2 py-0.5 ${ok() ? 'bg-primary/12' : 'bg-muted'}`}>
              <View class={`size-1.5 rounded-full ${ok() ? 'bg-primary' : 'bg-muted-foreground/50'}`} />
              <Text testID={'export-other-status-' + id} class={`text-[11px] ${ok() ? 'font-medium text-primary' :
                'text-muted-foreground'}`}>{toolStatus(id)}</Text>
            </View>
          </View>
          <Text testID={'export-other-version-' + id} class="text-[11.5px] text-muted-foreground line-clamp-1"
            style={ok() ? { fontFamily: mono } : undefined}>{toolNote(id)}</Text>
        </View>
      })}
    </View>
    <View class="gap-1.5">
      <If when={usingPresets()}>
        <Text testID="export-other-presets-hint" class="px-0.5 text-xs leading-[18px] text-muted-foreground">
          {t('尚未配置自定义导出，以下为快捷预设，可直接导出或在导出设置中添加更多格式：',
            'No custom exporters configured yet. Export directly with a quick preset or add more in Export Settings:')}
        </Text>
      </If>
      <Scroll testID="export-other-list" role="radiogroup" smoothWheel
        accessibilityLabel={t('选择导出格式', 'Choose export format')}
        class="max-h-[248px]" contentClass="gap-1.5">
        <Each of={items()}>{item => {
          const on = () => selected()?.id === item().id
          const ready = () => toolReady(item().tool)
          return <View testID={'export-other-item-' + item().id} role="radio"
            accessibilityLabel={`${item().name} (${EXTERNAL_TOOLS[item().tool].label} · ${item().extension.toUpperCase()})`}
            accessibilityState={{ checked: on() }}
            onPress={() => choose(item().id)}
            class={`min-h-[50px] cursor-pointer flex-row items-center gap-3 rounded-lg border px-3 py-2 ${glide} ${ring}
              ${on() ? 'border-foreground bg-accent/55' : 'border-border/75 bg-background hover:bg-accent/35'}
              ${!ready() && !checking() ? 'opacity-70' : ''}`}>
            <View class="min-w-[48px] shrink-0 items-center justify-center rounded-[5px] border border-border
              bg-muted px-2 py-0.5">
              <Text class="text-[11px] font-semibold text-foreground/85" style={{ fontFamily: mono }}>
                {item().extension.toUpperCase()}</Text>
            </View>
            <View class="min-w-0 flex-1 gap-0.5">
              <View class="flex-row items-center gap-2">
                <Text class="text-[13px] font-medium text-foreground line-clamp-1">{item().name}</Text>
                <View class="rounded bg-muted px-1.5 py-0.5">
                  <Text class="text-[10.5px] font-medium text-muted-foreground">
                    {EXTERNAL_TOOLS[item().tool].label}</Text>
                </View>
              </View>
              <Text class="text-[11.5px] text-muted-foreground line-clamp-1" style={{ fontFamily: mono }}>
                {item().args}</Text>
            </View>
            <If when={on()}>
              <Image src={icons.check} class="size-4 shrink-0 tint-foreground" />
            </If>
          </View>
        }}</Each>
      </Scroll>
    </View>
    <If when={missingTip()}>
      <Text testID="export-other-missing" role="status" class="px-0.5 text-xs leading-[18px] text-warning">
        {missingTip()}</Text>
    </If>
    <View class="mt-0.5 flex-row items-center justify-between gap-2 border-t border-border/60 pt-3">
      <View testID="export-other-settings" role="button" accessibilityLabel={t('导出设置', 'Export Settings')}
        onPress={openSettings}
        class={`cursor-pointer rounded-md px-2 py-1 ${glide} hover:bg-accent ${ring}`}>
        <Text class="text-xs font-medium text-primary">{t('导出设置…', 'Export Settings…')}</Text>
      </View>
      <View class="flex-row items-center gap-2">
        <View testID="export-other-cancel" role="button" accessibilityLabel={t('取消', 'Cancel')} onPress={close}
          class={`h-[30px] cursor-pointer items-center justify-center rounded-[7px] border border-border bg-background
            px-3.5 ${glide} hover:bg-accent/50 active:scale-[0.96] ${ring}`}>
          <Text class="text-xs font-medium text-foreground">{t('取消', 'Cancel')}</Text>
        </View>
        <View testID="export-other-confirm" role="button"
          accessibilityLabel={t('选择文件…', 'Choose File…')} disabled={!canExport()} onPress={confirm}
          class={`h-[30px] cursor-pointer items-center justify-center rounded-[7px] border border-foreground
            bg-foreground px-3.5 ${glide} hover:opacity-90 active:scale-[0.96] disabled:opacity-40 ${ring}`}>
          <Text class="text-xs font-medium text-background">{t('选择文件…', 'Choose File…')}</Text>
        </View>
      </View>
    </View>
  </ModalSheet>
}
