import { AnimatedValue, Image, Overlay, Scroll, Text, View, batch, computed, effect, keymap, reduceMotion, signal,
  untracked, windowSize, type JSX, type ViewRef } from 'nsh'
import { Dialog, Input, Tab, Tabs } from 'nsh/base'
import { configure, fileMenu, menuGroups, mono, openMenu, paperMenu, prefs, t, tableMenu, type Item } from './commands'
import { Grow, through } from './grow'; import { icons } from './icons'
import { POPOVER_CLOSE, POPOVER_OPEN, SPRING } from './motion'
import { Action, Segments, card, glide, outlineMenu, ring, tip } from './panels'
import { TemplatePicker, chooseTemplate } from './templates'
import { isSocialPalette, isTemplate, socialPaletteIds, socialPalettes, templates, type EditorialGround,
  type SocialLayout, type SocialPaletteId, type TemplateId } from './themes'
import { w, type Ask } from './workspace'
// What TypeDown asks and offers is drawn on its own paper. Only a file, a folder or the place to save one is chosen in
// the system's own dialog, which knows the bookmarks, the drives and the places a person was at last.
const keys = { scope: 'app', when: 'always', overFocused: true } as const
const input = 'h-8 rounded-lg border border-input bg-background px-2.5 text-[13px] text-foreground'
export const DIALOG_FAST = { duration: 140, easing: [0.22, 1, 0.36, 1] as [number, number, number, number] } as const
export function dialogMotion(leaving: () => boolean = () => false, fast: () => boolean = () => false) {
  const calm = untracked(reduceMotion), progress = new AnimatedValue(calm ? 1 : 0)
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] })
  const lift = progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] })
  effect(() => { const goes = leaving(), still = reduceMotion()
    untracked(() => { if (still) { progress.set(goes ? 0 : 1); return }
      progress.timing(goes ? 0 : 1, goes ? POPOVER_CLOSE : fast() ? DIALOG_FAST : POPOVER_OPEN) }) })
  return {
    progress,
    backdropStyle: () => ({ opacity: progress, pointerEvents: (leaving() ? 'none' : 'auto') as 'none' | 'auto' }),
    style: () => ({ opacity: progress, transform: [{ translateY: lift }, { scale }],
      pointerEvents: (leaving() ? 'none' : 'auto') as 'none' | 'auto' }),
  }
}
export function ModalSheet(p: {
  id: string; role?: 'dialog' | 'alertdialog'; label?: string; description?: string
  backdropClass: string; backdropTestID?: string; autoFocus?: boolean
  leaving: () => boolean; fast?: () => boolean; onCancel: () => void
  dialog?: typeof Dialog
  class: string; placeStyle?: () => Record<string, unknown>; children: JSX.Element
}) {
  const DialogView = p.dialog ?? Dialog
  const motion = dialogMotion(p.leaving, p.fast)
  return <If when={!p.leaving()} else={<View testID={p.id} accessibilityElementsHidden
    class="absolute inset-0 z-40" style={{ pointerEvents: 'none' }}>
    <View class={`absolute inset-0 ${p.backdropClass}`} style={motion.backdropStyle()} />
    <View class={p.class} style={{ ...p.placeStyle?.(), ...motion.style() }}>{p.children}</View>
  </View>}>
    <DialogView testID={p.id} role={p.role} animation="none" backdropClass={p.backdropClass}
      backdropStyle={motion.backdropStyle()} backdropTestID={p.backdropTestID}
      accessibilityLabel={p.label} accessibilityDescription={p.description}
      autoFocus={p.autoFocus === false ? false : !p.leaving()} closeOnEscape={false} closeOnBackdropPress={false}
      onCancel={p.onCancel} onOpenChange={e => { if (!e.open) p.onCancel() }}
      class={p.class} style={{ ...p.placeStyle?.(), ...motion.style() }}>
      {p.children}
    </DialogView>
  </If>
}
// A question in a card. Return takes the primary answer and Escape cancels. A name is typed in its field.
export function Confirm(p: { asked?: () => Ask | undefined; leaving?: () => boolean } = {}) {
  const leaving = p.leaving ?? (() => false)
  let kept = untracked(() => p.asked?.() ?? w.confirmDialog())!
  const asked = () => { const cur = p.asked?.() ?? w.confirmDialog(); if (cur) kept = cur; return kept }
  const initial = untracked(asked)
  const value = signal(initial.input ?? initial.template ?? ''), named = () => asked().input != null
  const answer = (choice: 'primary' | 'discard' | 'cancel') => { if (!leaving()) w.invoke(() => w.answer(choice, value())) }
  const stem = () => asked().stem ?? value().length
  const current = () => isTemplate(value()) ? value() as TemplateId : 'editorial'
  const ground = () => (prefs().exportEditorialGround === 'white' ? 'white' : 'parchment') as EditorialGround
  const palette = () => isSocialPalette(prefs().exportSocialPalette) ? prefs().exportSocialPalette : 'parchment' as SocialPaletteId
  const socialLayout = () => (prefs().exportSocialLayout === 'cards' ? 'cards' : 'long') as SocialLayout
  effect(() => {
    if (leaving() || named()) return
    return keymap.bind('enter', () => answer('primary'), { ...keys, overFocused: 'pointer' })
  })
  return <ModalSheet id="confirm" role="alertdialog" backdropClass="bg-black/25"
    backdropTestID="confirm-backdrop" label={asked().title}
    description={asked().description} autoFocus={false} leaving={leaving} onCancel={() => answer('cancel')}
    class={card + (asked().template ? ' m-auto w-[640px] max-w-[95%] gap-2.5 p-5' :
      ' m-auto w-[420px] max-w-[92%] gap-2.5 p-5')}>
    <Text testID="confirm-title" class="text-[15px] font-semibold leading-[22px] text-foreground">
      {asked().title}</Text>
    <If when={asked().description}>
      <Text testID="confirm-description" class="text-[13px] leading-5 text-muted-foreground">
        {asked().description}</Text>
    </If>
    <If when={asked().template}>
      <View testID="export-sheet" class="gap-2 pt-1">
        <TemplatePicker id="export-templates" value={current()}
          editorialGround={ground()} socialPalette={palette()}
          change={id => { value.set(id); chooseTemplate(id) }} />
        <Text testID="template-about" class="min-h-[34px] px-1 text-xs leading-[18px] text-muted-foreground">
          {t(templates[current()].aboutZh, templates[current()].aboutEn)}
        </Text>
        <If when={current() === 'editorial'}>
          <View testID="export-editorial-controls" class="flex-row items-center justify-between gap-3 px-1">
            <Text class="text-xs text-muted-foreground">{t('纸面底色', 'Paper Ground')}</Text>
            <View class="w-[216px]">
              <Segments id="export-editorial-ground" value={ground()}
                change={v => configure({ exportEditorialGround: v as EditorialGround })}
                options={[['parchment', t('温润和纸', 'Parchment')], ['white', t('纯白打印', 'White Paper')]]} />
            </View>
          </View>
        </If>
        <If when={current() === 'social'}>
          <View testID="export-social-controls" class="flex-row flex-wrap items-center justify-between gap-2 px-1">
            <View testID="export-social-palettes" role="radiogroup" accessibilityLabel={t('卡片纸色', 'Card Palette')}
              class="flex-row items-center gap-1.5">
              {socialPaletteIds.map(id => { const pal = socialPalettes[id], on = () => palette() === id
                return <View testID={'social-palette-' + id} role="radio" accessibilityLabel={t(pal.zh, pal.en)}
                  accessibilityState={{ checked: on() }} tooltip={tip(t(pal.zh, pal.en))}
                  onPress={() => configure({ exportSocialPalette: id })}
                  class={`size-6 cursor-pointer items-center justify-center rounded-full border ${glide} ${ring} ${on() ?
                    'scale-110 border-foreground' : 'border-border/80 hover:scale-105'}`}
                  style={{ backgroundColor: pal.paper }}>
                  <View class="size-2 rounded-full" style={{ backgroundColor: pal.accent }} />
                </View> })}
            </View>
            <If when={asked().exportFormat === 'png'}>
              <View class="w-[184px]">
                <Segments id="export-social-layout" value={socialLayout()}
                  change={v => configure({ exportSocialLayout: v as SocialLayout })}
                  options={[['long', t('长图', 'Long')], ['cards', t('3:4 卡片', '3:4 Cards')]]} />
              </View>
            </If>
          </View>
        </If>
        <View class="flex-row items-center justify-between gap-2 border-t border-border/60 px-1 pt-2">
          <Text testID="export-summary" class="text-xs text-muted-foreground">{(() => {
            const p = prefs(), page = p.exportPageSize === 'letter' ? 'Letter' : 'A4'
            const font = p.exportFontMode === 'editor' ? t('跟随编辑器字体', 'Editor fonts') :
              t('模板推荐字体', 'Template fonts')
            if (asked().exportFormat === 'png') {
              if (current() === 'social' && socialLayout() === 'cards')
                return `${t('3:4 卡片 (1242×1660)', '3:4 Cards (1242×1660)')} · ${font}`
              return `${p.exportLongScale}× · ${font}`
            }
            if (asked().exportFormat === 'html') return `${page} · ${font}`
            return `${page} · ${p.exportDpi} DPI · ${font}`
          })()}</Text>
          <View testID="export-open-settings" role="button" accessibilityLabel={t('导出设置', 'Export Settings')}
            onPress={() => { if (!leaving() && asked().exportFormat)
              w.openExportSettings({ kind: 'export', format: asked().exportFormat!, template: current() }) }}
            class={`cursor-pointer rounded-md px-2 py-0.5 ${glide} hover:bg-accent`}>
            <Text class="text-xs font-medium text-primary">{t('导出设置…', 'Export Settings…')}</Text>
          </View>
        </View>
      </View>
    </If>
    <If when={named()}>
      <Input testID="confirm-input" class={input + ' mt-1'} autoFocus={!leaving()} autoCorrect={false} autoCapitalize="none"
        value={value()} placeholder={asked().placeholder} accessibilityLabel={asked().title}
        ref={ref => { if (!leaving()) ref.setSelection(0, stem()) }} onSubmit={() => answer('primary')}
        onChange={e => { value.set(e.value); if (w.problem()) w.problem.set('') }} />
    </If>
    <If when={w.problem()}>
      <Text testID="confirm-problem" role="alert" class="text-xs leading-5 text-destructive">{w.problem()}</Text>
    </If>
    <View class="mt-2 flex-row justify-end gap-2">
      <If when={asked().discard}>
        <Action id="confirm-discard" danger class="px-3.5" label={asked().discard ?? ''}
          onPress={() => answer('discard')} />
      </If>
      <Action id="confirm-cancel" class="px-3.5" label={t('取消', 'Cancel')} onPress={() => answer('cancel')} />
      <Action id="confirm-primary" primary class="px-3.5" label={asked().primary}
        onPress={() => answer('primary')} />
    </View>
  </ModalSheet>
} // The menu behind the ≡ button, a table's handle and a row of the files. The main one keeps the group it
// was last on. The arrows walk its rows, Return chooses, Escape and a press beside it close it. A table's
// handle starts with how its column lines up, three icons side by side. The menu rises smoothly from what opened it
// and fades back out once closed, letting presses pass through immediately.
let lastGroup = 'file'
export function PaperMenu() {
  const state = w.menuState()!, main = state.kind === 'main', groups = menuGroups(), leaving = () => w.menuState() !== state
  const group = signal(main ? (groups.some(g => g.id === lastGroup) ? lastGroup : 'file') : state.kind), at = signal(-1), refs: (ViewRef | undefined)[] = []
  let box: ViewRef | undefined, chosen = false
  const list = () => state.kind === 'file' ? fileMenu(w, state.target!) : state.kind === 'table' ?
    tableMenu(w) : state.kind === 'outline' ? outlineMenu() : state.kind === 'open' ? openMenu(w) : paperMenu(w, group())
  let last: ReturnType<typeof list> = []; const rows = computed(() => leaving() ? last : last = list())
  const live = () => rows().flatMap((row, i) => row && !row.disabled ? [i] : [])
  const sides = () => rows().flatMap((row, i) => row?.segment ? [{ row, i }] : [])
  const lead = () => rows().some(row => row && !row.segment && (row.icon || row.checked != null))
  const tall = () => rows().reduce((sum, row) => sum + (row?.segment ? 0 : row ? 28 : 9), 12)
  // Where each row starts, for the one tile that lies under the row walked to and glides to the next.
  const tops = computed(() => { let y = 0
    return rows().map(row => { const top = y; y += row?.segment ? 0 : row ? 28 : 9; return top }) })
  const tiled = () => { const row = rows()[at()]; return !!row && !row.segment }
  const room = () => Math.max(96, windowSize().height - (main ? 104 : 24)), close = () => { if (!leaving()) w.showMenu() }
  // The groups of the main menu, or the icons of a table's, stand over the rows, with a line under them.
  const wide = main ? 324 : 232, full = () => Math.min(tall(), room()) + (main ? 41 : 0) + (sides().length ? 45 : 0) + 2
  const up = signal(false), right = signal(false)
  const tileY = signal(0), tileGlide = signal(false)
  const slideX = new AnimatedValue(0), rowInk = new AnimatedValue(1)
  function pointAt(i: number) {
    const nextTiled = i >= 0 && !!rows()[i] && !rows()[i]!.segment
    const wasTiled = tiled()
    if (nextTiled) {
      tileGlide.set(wasTiled && !untracked(reduceMotion))
      tileY.set(tops()[i] ?? 0)
    }
    at.set(i)
  }
  function show(i: number) { pointAt(i)
    refs[i]?.reveal({ vertical: 'nearest', horizontal: 'nearest', animated: false })
  } function move(by: number) { const all = live(), now = all.indexOf(at())
    if (all.length) show(all[now < 0 ? by > 0 ? 0 : all.length - 1 : (now + by + all.length) % all.length])
  } function turn(id: string, walk = false) {
    const prev = untracked(group)
    if (id === prev) return
    const prevIdx = groups.findIndex(g => g.id === prev), nextIdx = groups.findIndex(g => g.id === id)
    const dir = prevIdx >= 0 && nextIdx >= 0 ? Math.sign(nextIdx - prevIdx) : 0
    lastGroup = id; refs.length = 0
    batch(() => {
      group.set(id)
      const first = walk ? live()[0] ?? -1 : -1
      tileGlide.set(false)
      tileY.set(first >= 0 ? (tops()[first] ?? 0) : 0)
      at.set(first)
    })
    if (!dir || untracked(reduceMotion)) {
      slideX.set(0); rowInk.set(1)
    } else {
      slideX.set(dir * 6); slideX.spring(0, SPRING)
      rowInk.set(0.55); rowInk.timing(1, { duration: 140, easing: 'easeOut' })
    }
  } const beside = (by: number) => { const i = groups.findIndex(g => g.id === group())
    turn(groups[(i + by + groups.length) % groups.length].id, true)
  }; const pick = (row?: Item) => { if (!row || row.disabled || chosen) return
    chosen = true; close(); w.invoke(() => row.run()) }
  const bind = () => { keymap.bind({ up: () => move(-1), down: () => move(1), tab: () => move(1), 'shift+tab': () => move(-1),
    home: () => show(live()[0] ?? -1), end: () => show(live().at(-1) ?? -1),
    ...(main ? { left: () => beside(-1), right: () => beside(1) } : state.kind === 'table' ?
      { left: () => move(-1), right: () => move(1) } : {}) }, { ...keys, repeat: true })
  // Return and Space choose the row wherever the keyboard is: in the menu, which takes it as it opens, in a
  // list that had it before, or on the button a press opened the menu with.
  const choose = { enter: () => pick(rows()[at()]), space: () => pick(rows()[at()]) }
  keymap.bind(choose, keys); keymap.bind(choose, { ...keys, overFocused: 'pointer' })
  keymap.bind('escape', close, keys) }
  effect(() => { if (!leaving()) bind() })
  const line = (row: NonNullable<Item>, i: () => number) => <View testID={'menu-' + row.id}
    ref={node => { refs[i()] = node }} role={row.checked == null ? 'menuitem' : 'menuitemcheckbox'}
    accessibilityLabel={row.label} accessibilityState={{ checked: !!row.checked, disabled: !!row.disabled }}
    focusable={false} disabled={row.disabled} onPress={() => pick(row)}
    onMouseEnter={() => { if (!row.disabled) pointAt(i()) }}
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
    onPress={() => pick(row)} onMouseEnter={() => pointAt(i)}
    class={`h-7 flex-1 cursor-pointer items-center justify-center rounded-md transition duration-[130ms]
      motion-reduce:transition-none
      ${row.checked ? 'bg-background shadow-sm' : 'hover:bg-accent'} ${at() === i ? 'ring-2 ring-primary/45' : ''}`}>
    <Image src={icons[row.icon ?? 'check']} class={`size-4 ${row.checked ? 'tint-foreground' :
      'tint-muted-foreground'}`} />
  </View>
  return [<If when={!leaving()}><View testID="menu-backdrop" class="absolute inset-0 z-40" focusable={false}
    accessibilityElementsHidden onPress={close} onContextMenu={close} /></If>,
  <Overlay anchor={state.at} placement="bottom" align="start" offset={main ? 6 : 4} margin={8} closing={leaving()}
    style={through(leaving)} onCancel={close} onPressOutside={close} onPosition={({ placement, bounds }) => {
      up.set(placement === 'top'); if ('x' in state.at) right.set(state.at.x > bounds.origin.x + wide / 2) }}>
    <Grow id="paper-menu" sync class={card} wide={wide} tall={full} rows={rows} up={up} right={right} leaving={leaving}>
      <View focusable ref={node => { box = node }} onLayout={() => { if (!leaving()) box?.focus() }} />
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
      <Scroll testID="menu-rows" role="menu" smoothWheel style={{ height: Math.min(tall(), room()) }}
        onMouseLeave={() => { if (!leaving()) at.set(-1) }}
        contentClass="overflow-hidden p-1.5">
        <View style={{ opacity: rowInk, transform: [{ translateX: slideX }] }}>
          <View testID="menu-tile" class={`absolute inset-x-0 top-0 h-7 rounded-lg bg-accent
            ${tileGlide() ? glide : 'transition-opacity duration-[130ms] motion-reduce:transition-none'}
            ${tiled() ? '' : 'opacity-0'}`} style={{ translate: [0, tileY()] }} />
          <Each of={rows()}>{(row, i) => row()?.segment ? null : row() ? line(row()!, i) :
            <View class="mx-2 my-1 h-px bg-border" />}</Each>
        </View>
      </Scroll>
    </Grow>
  </Overlay>]
}
