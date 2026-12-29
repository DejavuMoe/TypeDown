import { Image, Scroll, Text, View, appInfo, cleanup, effect, keymap, platform, signal, untracked, type JSX,
  type Signal } from 'nsh'
import { Input, Select, Switch, Tab, Tabs } from 'nsh/base'
import mark from '../resources/icon.png'
import { TEXT, activeLocale, canonical, commands, configure, keysOf, mac, menuGroups, mono, ownerOf, prefs, recording,
  replacingSecret, reserved, resetShortcut, run, setShortcut, t, type ExportDpi, type ExportLongScale,
  type ExportPageSize, type Preferences as Prefs } from './commands'
import { listVersions } from './disk'; import { logsDir, openLogsFolder } from './log'; import { icons, type IconName } from './icons'
import { EXTERNAL_PRESETS, EXTERNAL_TOOLS, cleanExtension, makeExporterId, probeTool, validateExporter,
  type ExporterError, type ExternalExporter, type ExternalPreset, type ExternalTool, type ToolProbe } from './external'
import { SECRET_MASK, deleteSecret, isSecretSlotRef, isUnsetSensitiveValue, secretBackendLabel, secretBackendOf,
  stageSecret } from './secrets'
import { UPLOAD_HTTP_PRESETS, UPLOAD_TOOLS, cleanCustomUploadConfig, cleanPailAccount, cleanPailBucket,
  cleanPailPrefix, cloneCustomUploadConfig, isSensitiveField, isUploadCli, isValidPailBucket, probeUploader,
  testUploader, uploadConfigOf, validateCustomUploadConfig, type CustomUploadBodyMode, type CustomUploadConfig,
  type CustomUploadMethod, type CustomUploadPair, type CustomUploadResponseMode, type ImageUploader,
  type PailConflict, type PailUrlKind, type UploadCli, type UploadHttpPreset, type UploadProbe } from './upload'
import { chrome } from './chrome'
import { Action, ChromeBar, ProgressBar, Segments, Tool, WindowControls, glide, ring, settle, tip } from './panels'
import { pageTurn, sheetMotion } from './motion'
import { Paper, TemplatePicker } from './templates'; import { socialPaletteIds, socialPalettes, templates,
  type EditorialGround, type ExportFontMode, type SocialLayout } from './themes'
import { fontFor, fontPlaceholder, fontPresets, fontSubtitle, presetOf, type FontKind } from './fonts'
import { LANGUAGE_AUTONYMS, LOCALES, type LanguagePreference } from './i18n'
import { RELEASES, updates, type NotePart } from './updates'; import { w, type Section } from './workspace'
type Command = typeof commands[number]
// Preferences take the whole window: the pages at the left, the one chosen at the right. Escape or the way back
// returns to the document as it was left. Seven pages, and no switch that does not earn its place.
const sections: [Section, IconName, string, string][] = [['general', 'sliders', '通用', 'General'],
  ['appearance', 'palette', '外观', 'Appearance'], ['images', 'image', '图片', 'Images'],
  ['export', 'fileOutput', '导出', 'Export'], ['shortcuts', 'keyboard', '快捷键', 'Shortcuts'],
  ['updates', 'circleArrowUp', '更新', 'Updates'], ['about', 'info', '关于', 'About']]
const hint = 'text-xs leading-[18px] text-muted-foreground'
const sectionTitle = 'px-0.5 text-[12.5px] font-semibold text-muted-foreground'
const paperCard = 'rounded-xl border border-border/75 bg-card'
// Every control at the right of a line shares one height and one corner, and the segmented controls and steppers
// one width, so the right edges of the rows stand on one line.
const column = 'w-[196px]'
function Group(p: { title: string; id?: string; bodyClass?: string; footer?: JSX.Element; children: JSX.Element }) {
  return <View testID={p.id} class="gap-2">
    <Text class={sectionTitle}>{p.title}</Text>
    <View class={`${paperCard} ${p.bodyClass ?? 'px-4'}`}>{p.children}</View>
    {p.footer}
  </View>
} // A line of a group: its name and what it means at the left, its control at the right.
function Line(p: { label: string; note?: string; first?: boolean; children?: JSX.Element }) {
  return <View class={`min-h-[52px] flex-row items-center gap-6 py-3 ${p.first ? '' : 'border-t border-border/70'}`}>
    <View class="flex-1 gap-1">
      <Text class="text-[14px] font-medium text-foreground">{p.label}</Text>
      <If when={p.note}><Text class={hint}>{p.note}</Text></If>
    </View>
    {p.children}
  </View>
} const Toggle = (p: { id: string; label: string; on: boolean; change: () => void }) =>
  <Switch testID={p.id} checked={p.on} onChange={() => p.change()} accessibilityLabel={p.label}
    class="cursor-pointer" trackClass={`h-5 w-9 rounded-full bg-input p-0.5 ${settle} checked:bg-primary`}
    thumbClass={`size-4 rounded-full bg-white shadow-sm ${settle} checked:translate-x-4`} />
// Splits a platform shortcut label (`Ctrl+Shift+S` or `⇧⌘S`) into individual keycap tokens.
export function splitKeyLabel(label: string): string[] {
  const trimmed = label.trim()
  if (!trimmed) return []
  const macMods = /^([⌃⌥⇧⌘]+)(.+)?$/.exec(trimmed)
  if (macMods) return [...macMods[1], ...(macMods[2] ? [macMods[2]] : [])]
  if (trimmed.includes('+') && trimmed !== '+') {
    const endsPlus = trimmed.endsWith('++')
    const parts = (endsPlus ? trimmed.slice(0, -1) : trimmed).split('+').filter(Boolean)
    return endsPlus ? [...parts, '+'] : parts
  }
  return [trimmed]
}
// A shortcut chord rendered as crisp keycap chips on the paper surface.
const Keys = (p: { keys: string; id?: string }) => {
  const parts = () => splitKeyLabel(keymap.label(p.keys))
  return <View testID={p.id} class="flex-row items-center gap-1">
    <Each of={parts()}>{part => <View class="min-w-[22px] items-center justify-center rounded-[5px] border
      border-border bg-muted px-1.5 py-0.5">
      <Text class="text-[11px] font-medium leading-[14px] text-foreground/85" style={{ fontFamily: mono }}>
        {part()}</Text>
    </View>}</Each>
  </View>
}
// A number stepped with its two buttons, its unit tucked inside the display.
function Stepper(p: { id: string; label: string; value: number; min: number; max: number; by: number; unit: string;
  change: (value: number) => void }) {
  const go = (by: number) => p.change(Math.max(p.min, Math.min(p.max, p.value + by)))
  const button = (id: string, sign: string, by: number, off: boolean) => <View testID={`${p.id}-${id}`} role="button"
    accessibilityLabel={`${p.label} ${sign}`} disabled={off} focusable={false} onPress={() => go(by)}
    class={`size-[26px] cursor-pointer items-center justify-center rounded-[5px] ${glide} hover:bg-accent
      active:scale-[0.92] disabled:opacity-40`}><Text class="text-[15px] text-muted-foreground">{sign}</Text></View>
  return <View testID={p.id} role="adjustable" focusable accessibilityLabel={p.label}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={e => go(e.actionName === 'increment' ? p.by : -p.by)}
    onKeyDown={e => go(e.key === 'ArrowUp' || e.key === 'ArrowRight' ? p.by : e.key === 'ArrowDown' ||
      e.key === 'ArrowLeft' ? -p.by : 0)}
    class={`h-[30px] w-[124px] flex-row items-center rounded-[7px] border border-border bg-background px-0.5 ${ring}`}>
    {button('minus', '−', -p.by, p.value <= p.min)}
    <Text testID={p.id + '-value'} class="flex-1 text-center text-[12.5px] tabular-nums text-foreground">
      {`${p.value} ${p.unit}`}</Text>
    {button('plus', '+', p.by, p.value >= p.max)}
  </View>
}
// Optional image uploader configuration (local Pail CLI + Custom HTTP API) with independent per-provider
// saved settings and write-only encrypted secret storage; isolated for clean maintenance.
type PairRow = {
  id: number
  key: Signal<string>
  value: Signal<string>
  secretDraft: Signal<string>
  replacing: Signal<boolean>
}
function ImageUploadSection() {
  const probes = signal<Partial<Record<UploadCli, UploadProbe>>>({})
  const checking = signal(false), feedback = signal<{ ok: boolean; text: string } | null>(null)
  const initial = untracked(prefs)
  const bucket = signal(initial.pailBucket), prefix = signal(initial.pailPrefix), account = signal(initial.pailAccount)
  let seenBucket = initial.pailBucket, seenPrefix = initial.pailPrefix, seenAccount = initial.pailAccount

  let nextRowId = 1
  let cancellingRowId = 0
  const toRows = (pairs: CustomUploadPair[]): PairRow[] =>
    pairs.map(item => {
      const sensitive = isSensitiveField(item.key)
      let stored = item.value
      if (sensitive && !isSecretSlotRef(stored)) {
        stored = isUnsetSensitiveValue(item.key, stored) ? '' : stageSecret(stored)
      }
      return {
        id: nextRowId++,
        key: signal(item.key),
        value: signal(stored),
        secretDraft: signal(''),
        replacing: signal(false),
      }
    })
  const materializeRows = (rows: PairRow[], commitSecrets: boolean, includeReplacing: boolean): CustomUploadPair[] =>
    rows.map(row => {
      const key = row.key()
      let val = row.value()
      const hasSlot = isSecretSlotRef(val)
      const sensitive = hasSlot || isSensitiveField(key)
      if (!sensitive) return { key, value: val }
      if (row.replacing()) {
        if (commitSecrets && includeReplacing) {
          const draft = row.secretDraft()
          if (!isUnsetSensitiveValue(key, draft)) {
            val = stageSecret(draft, hasSlot ? val : undefined)
            row.value.set(val)
          }
          row.secretDraft.set('')
          row.replacing.set(false)
        }
        return { key, value: val }
      }
      if (!hasSlot) {
        const draft = row.secretDraft() || val
        if (commitSecrets && !isUnsetSensitiveValue(key, draft)) {
          val = stageSecret(draft)
          row.value.set(val)
          row.secretDraft.set('')
        } else {
          val = ''
        }
      }
      return { key, value: val }
    })

  const customUrl = signal(initial.customUpload.url)
  const customFileField = signal(initial.customUpload.fileField)
  const customJsonTemplate = signal(initial.customUpload.jsonTemplate)
  const customResponsePath = signal(initial.customUpload.responsePath)
  const customUrlTemplate = signal(initial.customUpload.urlTemplate)
  const customUrlPrefix = signal(initial.customUpload.urlPrefix)
  const customHeaders = signal<PairRow[]>(toRows(initial.customUpload.headers))
  const customFormFields = signal<PairRow[]>(toRows(initial.customUpload.formFields))
  let seenCustomJson = JSON.stringify(initial.customUpload)
  let lastProvider: ImageUploader = initial.imageUploader, checkSeq = 0
  let alive = true
  cleanup(() => {
    alive = false
    replacingSecret.set(null)
    untracked(() => commitAll(false))
  })

  function syncEscapeCancel() {
    const active = [...untracked(customHeaders), ...untracked(customFormFields)].find(r => untracked(r.replacing))
    replacingSecret.set(active ? () => cancelReplace(active) : null)
  }

  function cancelReplace(row: PairRow) {
    cancellingRowId = row.id
    row.secretDraft.set('')
    row.replacing.set(false)
    syncEscapeCancel()
    queueMicrotask(() => { if (cancellingRowId === row.id) cancellingRowId = 0 })
  }

  function beginReplace(row: PairRow) {
    cancellingRowId = 0
    row.secretDraft.set('')
    row.replacing.set(true)
    feedback.set(null)
    syncEscapeCancel()
  }

  function finishReplace(row: PairRow, fromBlur = false) {
    if (cancellingRowId === row.id || !untracked(row.replacing)) return
    const runFinish = () => {
      if (!alive || cancellingRowId === row.id || !untracked(row.replacing)) return
      const key = untracked(row.key)
      const draft = untracked(row.secretDraft)
      if (isUnsetSensitiveValue(key, draft)) {
        cancelReplace(row)
        return
      }
      const prevRef = untracked(row.value)
      const nextRef = stageSecret(draft, isSecretSlotRef(prevRef) ? prevRef : undefined)
      row.value.set(nextRef)
      row.secretDraft.set('')
      row.replacing.set(false)
      syncEscapeCancel()
      commitCustom({}, true, false)
    }
    if (fromBlur) queueMicrotask(runFinish)
    else runFinish()
  }

  function syncCustomDraft(next: CustomUploadConfig) {
    seenCustomJson = JSON.stringify(next)
    customUrl.set(next.url)
    customFileField.set(next.fileField)
    customJsonTemplate.set(next.jsonTemplate)
    customResponsePath.set(next.responsePath)
    customUrlTemplate.set(next.urlTemplate)
    customUrlPrefix.set(next.urlPrefix)
    customHeaders.set(toRows(next.headers))
    customFormFields.set(toRows(next.formFields))
    replacingSecret.set(null)
  }
  effect(() => {
    const p = prefs()
    if (p.pailBucket !== seenBucket) { seenBucket = p.pailBucket; bucket.set(p.pailBucket) }
    if (p.pailPrefix !== seenPrefix) { seenPrefix = p.pailPrefix; prefix.set(p.pailPrefix) }
    if (p.pailAccount !== seenAccount) { seenAccount = p.pailAccount; account.set(p.pailAccount) }
    const nextCustomJson = JSON.stringify(p.customUpload)
    if (nextCustomJson !== seenCustomJson) syncCustomDraft(p.customUpload)
  })
  async function checkCli(tool: UploadCli, fresh = false) {
    const seq = ++checkSeq
    checking.set(true)
    const found = await probeUploader(tool, undefined, undefined, fresh)
    if (!alive || seq !== checkSeq) return
    probes.update(prev => ({ ...prev, [tool]: found }))
    checking.set(false)
  }
  const commitBucket = () => {
    const next = cleanPailBucket(bucket())
    bucket.set(next); seenBucket = next
    if (next !== prefs().pailBucket) configure({ pailBucket: next })
  }
  const commitPrefix = () => {
    const next = cleanPailPrefix(prefix())
    prefix.set(next); seenPrefix = next
    if (next !== prefs().pailPrefix) configure({ pailPrefix: next })
  }
  const commitAccount = () => {
    const next = cleanPailAccount(account())
    account.set(next); seenAccount = next
    if (next !== prefs().pailAccount) configure({ pailAccount: next })
  }
  const readCustomDraft = (
    patch: Partial<CustomUploadConfig> = {},
    commitSecrets = false,
    includeReplacing = false,
  ): CustomUploadConfig => cleanCustomUploadConfig({
    ...prefs().customUpload,
    url: customUrl(),
    fileField: customFileField(),
    jsonTemplate: customJsonTemplate(),
    responsePath: customResponsePath(),
    urlTemplate: customUrlTemplate(),
    urlPrefix: customUrlPrefix(),
    headers: materializeRows(customHeaders(), commitSecrets, includeReplacing),
    formFields: materializeRows(customFormFields(), commitSecrets, includeReplacing),
    ...patch,
  })
  const commitCustom = (
    patch: Partial<CustomUploadConfig> = {},
    commitSecrets = true,
    includeReplacing = false,
  ) => {
    const next = readCustomDraft(patch, commitSecrets, includeReplacing)
    syncEscapeCancel()
    const serialized = JSON.stringify(next)
    if (serialized === seenCustomJson) return
    seenCustomJson = serialized
    configure({ customUpload: next })
  }
  const updateCustom = (patch: Partial<CustomUploadConfig>) => {
    feedback.set(null)
    commitCustom(patch, true, false)
  }
  const applyPreset = (preset: UploadHttpPreset) => {
    const next = cloneCustomUploadConfig(preset.config)
    feedback.set(null)
    syncCustomDraft(next)
    configure({ customUpload: next })
  }
  const commitAll = (includeReplacing = true) => {
    commitBucket(); commitPrefix(); commitAccount(); commitCustom({}, true, includeReplacing)
  }
  const switchProvider = (next: ImageUploader) => {
    commitAll(false)
    configure({ imageUploader: next })
  }
  async function runTest() {
    const provider = prefs().imageUploader
    if (provider === 'none') return
    commitAll(true)
    const seq = ++checkSeq
    checking.set(true); feedback.set(null)
    const res = await testUploader(uploadConfigOf(prefs()), undefined, undefined, t)
    if (!alive || seq !== checkSeq) return
    if (res.probe && isUploadCli(provider)) probes.update(prev => ({ ...prev, [provider]: res.probe }))
    feedback.set({ ok: res.ok, text: res.message })
    checking.set(false)
  }
  if (isUploadCli(initial.imageUploader)) void checkCli(initial.imageUploader, false)
  effect(() => {
    const provider = prefs().imageUploader
    if (provider === lastProvider) return
    lastProvider = provider
    checkSeq++
    if (untracked(checking)) checking.set(false)
    if (untracked(feedback)) feedback.set(null)
    if (isUploadCli(provider) && !untracked(() => probes()[provider])) void checkCli(provider, false)
  })
  const activeTool = (): UploadCli | null => { const p = prefs().imageUploader; return isUploadCli(p) ? p : null }
  const activeProbe = () => { const tool = activeTool(); return tool ? probes()[tool] : undefined }
  const cliNote = () => {
    const tool = activeTool(); if (!tool) return ''
    const fb = feedback()
    if (fb) return fb.text
    const p = activeProbe()
    if (!p && checking()) return t('正在检测…', 'Checking…')
    if (p?.ok) return formatToolVersion(p.version)
    if (p?.reason === 'denied') return t('未获得运行权限', 'Permission denied')
    if (p?.reason === 'error') return p.message || t('无法检测', 'Unavailable')
    return t(`未在系统 PATH 中找到 ${UPLOAD_TOOLS[tool].label}`, `${UPLOAD_TOOLS[tool].label} not found in PATH`)
  }
  const customDraftError = () => prefs().imageUploader === 'custom'
    ? validateCustomUploadConfig(readCustomDraft({}, false, false), t) : ''
  const customTestNote = () => {
    const fb = feedback()
    if (fb) return fb.text
    const err = customDraftError()
    if (err) return err
    return t('发送 1×1 测试 PNG 验证接口连通性与链接提取规则。',
      'Uploads a 1×1 test PNG to verify connectivity and URL extraction.')
  }
  const bucketMissing = () => prefs().imageUploader === 'pail' && prefs().imageAutoUpload && !isValidPailBucket(bucket())
  const customInvalid = () => prefs().imageUploader === 'custom' && prefs().imageAutoUpload && !!customDraftError()
  const box = 'h-[30px] w-[224px] rounded-[7px] border border-border bg-background px-2.5 text-[12.5px] text-foreground'
  const fullBox = 'h-[30px] w-full rounded-[7px] border border-border bg-background px-2.5 text-[12.5px] text-foreground'
  const conflictValue = () => {
    const c = prefs().pailConflict
    return c === 'rename' || c === 'overwrite' || c === 'skip' ? c : c === '' ? 'default' : ''
  }
  const overwriteHint = () => t('输入新值以覆盖（留空取消）', 'Enter new value to overwrite (blank cancels)')

  function PairEditor(p: {
    id: string; prefix: string; title: string; note: string; addLabel: string
    keyPlaceholder: string; valuePlaceholder: string; rows: Signal<PairRow[]>
  }) {
    const addRow = () => {
      p.rows.update(list => list.length >= 32 ? list : [...list, {
        id: nextRowId++, key: signal(''), value: signal(''), secretDraft: signal(''), replacing: signal(false),
      }])
      feedback.set(null)
    }
    const removeRow = (row: PairRow) => {
      const stored = untracked(row.value)
      if (isSecretSlotRef(stored)) void deleteSecret(stored)
      if (untracked(row.replacing)) cancelReplace(row)
      p.rows.update(list => list.filter(item => item.id !== row.id))
      feedback.set(null)
      commitCustom({}, true, false)
    }
    return <View testID={p.id} class="gap-2 border-t border-border/70 py-3">
      <View class="flex-row items-center justify-between gap-3">
        <View class="flex-1 gap-0.5">
          <Text class="text-[14px] font-medium text-foreground">{p.title}</Text>
          <Text class={hint}>{p.note}</Text>
        </View>
        <Action compact id={p.prefix + '-add'} disabled={p.rows().length >= 32} label={p.addLabel} onPress={addRow} />
      </View>
      <If when={p.rows().length > 0}>
        <View class="gap-1.5">
          <Each of={p.rows()}>{(row, i) => {
            const lockedRef = () => isSecretSlotRef(row().value()) ? row().value() : ''
            const hasSaved = () => !!lockedRef()
            const sensitive = () => hasSaved() || isSensitiveField(row().key())
            const isReplacing = () => hasSaved() && row().replacing()
            return <View class="flex-row items-center gap-1.5">
              <Input testID={`${p.prefix}-key-${i()}`} value={row().key()} autoCorrect={false} autoCapitalize="none"
                accessibilityLabel={p.keyPlaceholder} placeholder={p.keyPlaceholder}
                onChange={e => { row().key.set(e.value); feedback.set(null) }} onSubmit={() => commitCustom()}
                onBlur={() => commitCustom()}
                class="h-[30px] w-[148px] rounded-[7px] border border-border bg-background px-2 text-[12.5px] text-foreground"
                style={{ fontFamily: mono }} />
              <If when={hasSaved() && !isReplacing()} else={
                <If when={isReplacing()} else={<>
                  <Input testID={`${p.prefix}-value-${i()}`}
                    value={sensitive() ? (row().secretDraft() || row().value()) : row().value()}
                    masked={sensitive()} autoCorrect={false} autoCapitalize="none"
                    accessibilityLabel={p.valuePlaceholder} placeholder={p.valuePlaceholder}
                    onChange={e => {
                      if (sensitive()) { row().secretDraft.set(e.value); if (row().value()) row().value.set('') }
                      else row().value.set(e.value)
                      feedback.set(null)
                    }}
                    onSubmit={() => commitCustom()} onBlur={() => commitCustom()}
                    class="h-[30px] flex-1 rounded-[7px] border border-border bg-background px-2 text-[12.5px] text-foreground"
                    style={{ fontFamily: mono }} />
                  <Tool small icon="trash" id={`${p.prefix}-remove-${i()}`} label={t('删除', 'Remove')}
                    onPress={() => removeRow(row())} />
                </>}>
                  <Input testID={`${p.prefix}-value-${i()}`} value={row().secretDraft()} masked
                    autoFocus autoCorrect={false} autoCapitalize="none"
                    accessibilityLabel={overwriteHint()} placeholder={overwriteHint()}
                    onChange={e => { row().secretDraft.set(e.value); feedback.set(null) }}
                    onKeyDown={e => { if (e.key === 'Escape') cancelReplace(row()) }}
                    onSubmit={() => finishReplace(row(), false)}
                    onBlur={() => finishReplace(row(), true)}
                    class="h-[30px] flex-1 rounded-[7px] border border-primary/60 bg-background px-2 text-[12.5px] text-foreground"
                    style={{ fontFamily: mono }} />
                  <View onTouchStart={() => cancelReplace(row())} onPressDown={() => cancelReplace(row())}>
                    <Action compact id={`${p.prefix}-cancel-${i()}`} label={t('取消', 'Cancel')}
                      onPress={() => cancelReplace(row())} />
                  </View>
                </If>
              }>
                <View testID={`${p.prefix}-locked-${i()}`}
                  class="h-[30px] flex-1 flex-row items-center justify-between gap-2 rounded-[7px] border border-border bg-muted/45 px-2.5">
                  <Text testID={`${p.prefix}-mask-${i()}`} class="text-[12.5px] text-muted-foreground"
                    style={{ fontFamily: mono }}>{SECRET_MASK}</Text>
                  <View testID={`${p.prefix}-backend-${i()}`}
                    class="shrink-0 rounded-[5px] border border-border/80 bg-background px-1.5 py-0.5">
                    <Text class="text-[10.5px] font-medium leading-[13px] text-muted-foreground">
                      {secretBackendLabel(secretBackendOf(lockedRef()), t)}</Text>
                  </View>
                </View>
                <Action compact id={`${p.prefix}-replace-${i()}`} label={t('替换', 'Replace')}
                  onPress={() => beginReplace(row())} />
                <Action compact id={`${p.prefix}-remove-${i()}`} label={t('删除', 'Remove')}
                  onPress={() => removeRow(row())} />
              </If>
            </View>
          }}</Each>
        </View>
      </If>
    </View>
  }

  return <Group id="image-upload" title={t('图片上传', 'Image Upload')}
    footer={prefs().imageUploader !== 'none' ? <Text testID="image-upload-boundary-hint" class={hint + ' px-0.5'}>{
      prefs().imageUploader === 'custom'
        ? t('仅在你启用自动上传或点击测试后向配置接口发送单张图片；敏感凭据加密保存在系统钥匙串或独立保险库中，导出配置备份时自动脱敏。',
          'Sends a single image to your configured endpoint only when enabled or tested; sensitive credentials are stored in your OS credential store or encrypted vault and omitted from backup exports.')
        : t('仅调用本机已安装的 Pail 传入单张图片，凭据由工具自行保管；各方式配置独立保存。',
          'Runs locally installed Pail on a single image path; credentials stay with Pail. Each provider’s config is saved independently.')
    }</Text> : undefined}>
    <Line first label={t('上传方式', 'Uploader')} note={prefs().imageUploader === 'none' ? t(
      '默认仅保存在本地；可选用本机 Pail 或自定义 HTTP 接口，各配置独立保存。',
      'Saved locally by default; optionally upload via Pail or a Custom HTTP API. Each provider’s config is saved independently.') : undefined}>
      <View class="w-[264px]"><Segments id="image-uploader" value={prefs().imageUploader}
        change={v => switchProvider(v as ImageUploader)}
        options={[['none', t('关闭', 'Off')], ['pail', 'Pail'], ['custom', t('自定义 API', 'Custom API')]]} /></View>
    </Line>
    <If when={prefs().imageUploader !== 'none'}>
      <Line label={t('插入或粘贴时自动上传', 'Auto-Upload on Insert & Paste')} note={t(
        '上传失败或取消时自动回退到本地保存，不会丢失图片。',
        'Falls back to local storage if upload fails or is cancelled.')}>
        <Toggle id="image-auto-upload" label={t('插入或粘贴时自动上传', 'Auto-Upload on Insert & Paste')}
          on={prefs().imageAutoUpload} change={() => configure({ imageAutoUpload: !prefs().imageAutoUpload })} />
      </Line>
    </If>
    <If when={prefs().imageUploader === 'pail'}>
      <View class="border-t border-border/70">
        <Line first label={t('存储桶', 'Bucket')} note={t('目标 S3 / R2 存储桶名称。', 'Target S3 / R2 bucket name.')}>
          <Input testID="pail-bucket" value={bucket()} autoCorrect={false} autoCapitalize="none"
            accessibilityLabel={t('Pail 存储桶', 'Pail Bucket')} placeholder="my-bucket"
            onChange={e => { bucket.set(e.value); feedback.set(null) }} onSubmit={commitBucket} onBlur={commitBucket}
            class={box} style={{ fontFamily: mono }} />
        </Line>
        <If when={bucketMissing()}>
          <Text testID="pail-bucket-warning" role="alert" class="pb-2.5 text-xs text-warning">{t(
            '请填写存储桶名称，否则上传将自动回退到本地保存。',
            'Enter a bucket name or uploads will fall back to local storage.')}</Text>
        </If>
      </View>
      <Line label={t('路径前缀', 'Path Prefix')} note={t('可选，留空上传到存储桶根目录。',
        'Optional; leave blank to upload to bucket root.')}>
        <Input testID="pail-prefix" value={prefix()} autoCorrect={false} autoCapitalize="none"
          accessibilityLabel={t('Pail 路径前缀', 'Pail Path Prefix')} placeholder="images/blog"
          onChange={e => { prefix.set(e.value); feedback.set(null) }} onSubmit={commitPrefix} onBlur={commitPrefix}
          class={box} style={{ fontFamily: mono }} />
      </Line>
      <Line label={t('链接类型', 'URL Kind')} note={t('默认跟随 Pail 自身设置。', 'Follows Pail’s default when unset.')}>
        <View class={column}><Segments id="pail-url-kind"
          value={prefs().pailUrlKind || 'default'}
          change={v => configure({ pailUrlKind: (v === 'default' ? '' : v) as PailUrlKind })}
          options={[['default', t('默认', 'Default')], ['cdn', 'CDN'], ['public', t('公开', 'Public')]]} /></View>
      </Line>
      <Line label={t('同名冲突', 'On Conflict')} note={t('默认跟随 Pail 自身策略。', 'Follows Pail’s default policy when unset.')}>
        <View class="w-[264px]"><Segments id="pail-conflict" value={conflictValue()}
          change={v => configure({ pailConflict: (v === 'default' ? '' : v) as PailConflict })}
          options={[['default', t('默认', 'Default')], ['rename', t('重命名', 'Rename')],
            ['overwrite', t('覆盖', 'Overwrite')], ['skip', t('跳过', 'Skip')]]} /></View>
      </Line>
      <Line label={t('账号', 'Account')} note={t('可选，留空使用 Pail 默认账号；凭据由系统钥匙串保管。',
        'Optional; blank uses Pail’s default account. Credentials stay in Pail’s OS keychain.')}>
        <Input testID="pail-account" value={account()} autoCorrect={false} autoCapitalize="none"
          accessibilityLabel={t('Pail 账号', 'Pail Account')} placeholder={t('默认账号', 'Default account')}
          onChange={e => { account.set(e.value); feedback.set(null) }} onSubmit={commitAccount} onBlur={commitAccount}
          class={box} style={{ fontFamily: mono }} />
      </Line>
    </If>
    <If when={prefs().imageUploader === 'custom'}>
      <View testID="custom-upload-presets" class="gap-2 border-t border-border/70 py-3">
        <View class="gap-0.5">
          <Text class="text-[14px] font-medium text-foreground">{t('常用预设', 'Presets')}</Text>
          <Text class={hint}>{t('一键填入常见图床与自建接口模板，随后修改域名与令牌即可。',
            'Fill common image host templates in one click, then enter your endpoint and token.')}</Text>
        </View>
        <View class="flex-row flex-wrap items-center gap-1.5">
          {UPLOAD_HTTP_PRESETS.map(p => <Action compact id={'custom-preset-' + p.id}
            primary={prefs().customUpload.preset === p.id}
            label={t(p.nameZh, p.nameEn)} onPress={() => applyPreset(p)} />)}
        </View>
      </View>
      <View class="gap-1.5 border-t border-border/70 py-3">
        <Text class="text-[14px] font-medium text-foreground">{t('接口地址', 'Endpoint URL')}</Text>
        <Input testID="custom-upload-url" value={customUrl()} autoCorrect={false} autoCapitalize="none"
          accessibilityLabel={t('接口地址', 'Endpoint URL')} placeholder="https://img.example.com/api/v1/upload"
          onChange={e => { customUrl.set(e.value); feedback.set(null) }} onSubmit={() => commitCustom()}
          onBlur={() => commitCustom()} class={fullBox} style={{ fontFamily: mono }} />
        <Text class={hint}>{t('支持 http(s):// 及占位符：{filename} {name} {ext} {uuid} {year} {month} {day} {timestamp}',
          'Supports http(s):// and placeholders: {filename} {name} {ext} {uuid} {year} {month} {day} {timestamp}')}</Text>
        <If when={customInvalid()}>
          <Text testID="custom-upload-warning" role="alert" class="pt-0.5 text-xs text-warning">{customDraftError()}</Text>
        </If>
      </View>
      <Line label={t('请求方法', 'HTTP Method')}>
        <View class={column}><Segments id="custom-upload-method" value={prefs().customUpload.method}
          change={v => updateCustom({ method: v as CustomUploadMethod })}
          options={[['POST', 'POST'], ['PUT', 'PUT']]} /></View>
      </Line>
      <Line label={t('请求体格式', 'Request Body')} note={prefs().customUpload.bodyMode === 'binary' ? t(
        '直接发送图片原始字节，自动附带对应图片的 Content-Type。',
        'Sends raw image bytes directly with the image’s Content-Type.') : undefined}>
        <View class="w-[264px]"><Segments id="custom-upload-body-mode" value={prefs().customUpload.bodyMode}
          change={v => updateCustom({ bodyMode: v as CustomUploadBodyMode })}
          options={[['multipart', 'Multipart'], ['binary', t('二进制', 'Binary')], ['json', 'JSON']]} /></View>
      </Line>
      <If when={prefs().customUpload.bodyMode === 'multipart'}>
        <Line label={t('文件字段名', 'File Field')} note={t('Multipart 表单中的文件字段名，常见如 file、image、smfile、source。',
          'Multipart form field name for the file, e.g. file, image, smfile, or source.')}>
          <Input testID="custom-upload-file-field" value={customFileField()} autoCorrect={false} autoCapitalize="none"
            accessibilityLabel={t('文件字段名', 'File Field')} placeholder="file"
            onChange={e => { customFileField.set(e.value); feedback.set(null) }} onSubmit={() => commitCustom()}
            onBlur={() => commitCustom()} class={box} style={{ fontFamily: mono }} />
        </Line>
        <PairEditor id="custom-upload-form-fields" prefix="custom-form" title={t('附加表单字段', 'Extra Form Fields')}
          note={t('可选，随 Multipart 请求附带的额外文本字段（含 token/key/secret 自动加密保存，只写覆盖）。',
            'Optional extra form fields sent with multipart requests (token/key/secret stored encrypted, write-only).')}
          addLabel={t('+ 添加字段', '+ Add Field')} keyPlaceholder="token" valuePlaceholder={t('字段值', 'Value')}
          rows={customFormFields} />
      </If>
      <If when={prefs().customUpload.bodyMode === 'json'}>
        <View class="gap-1.5 border-t border-border/70 py-3">
          <Text class="text-[14px] font-medium text-foreground">{t('JSON 请求体模板', 'JSON Body Template')}</Text>
          <Input testID="custom-upload-json-template" value={customJsonTemplate()} autoCorrect={false} autoCapitalize="none"
            accessibilityLabel={t('JSON 请求体模板', 'JSON Body Template')} placeholder='{"list":["{path}"]}'
            onChange={e => { customJsonTemplate.set(e.value); feedback.set(null) }} onSubmit={() => commitCustom()}
            onBlur={() => commitCustom()} class={fullBox} style={{ fontFamily: mono }} />
          <Text class={hint}>{t('可用占位符：{base64} {dataUrl} {filename} {name} {ext} {mime} {path}（自动 JSON 转义）。',
            'Placeholders: {base64} {dataUrl} {filename} {name} {ext} {mime} {path} (JSON-escaped automatically).')}</Text>
        </View>
      </If>
      <PairEditor id="custom-upload-headers" prefix="custom-header" title={t('请求头', 'Headers')}
        note={t('例如 Authorization、X-API-Key、Accept（敏感请求头加密保存，支持只写替换）。',
          'e.g. Authorization, X-API-Key, Accept (sensitive headers stored encrypted with write-only replace).')}
        addLabel={t('+ 添加请求头', '+ Add Header')} keyPlaceholder="Authorization" valuePlaceholder="Bearer ..."
        rows={customHeaders} />
      <Line label={t('响应解析', 'Response Mode')}>
        <View class="w-[264px]"><Segments id="custom-upload-response-mode" value={prefs().customUpload.responseMode}
          change={v => updateCustom({ responseMode: v as CustomUploadResponseMode })}
          options={[['json', 'JSON'], ['text', t('纯文本', 'Plain Text')], ['template', t('URL 模板', 'URL Template')]]} /></View>
      </Line>
      <If when={prefs().customUpload.responseMode === 'json'}>
        <Line label={t('JSON 路径', 'JSON Path')} note={t(
          '支持点号、数组下标与 || 回退链（如 data.links.url、result[0]、data.url || images）。',
          'Supports dot notation, array indices and || fallbacks (e.g. data.links.url, result[0], data.url || images).')}>
          <Input testID="custom-upload-response-path" value={customResponsePath()} autoCorrect={false} autoCapitalize="none"
            accessibilityLabel={t('JSON 路径', 'JSON Path')} placeholder="data.links.url"
            onChange={e => { customResponsePath.set(e.value); feedback.set(null) }} onSubmit={() => commitCustom()}
            onBlur={() => commitCustom()} class={box} style={{ fontFamily: mono }} />
        </Line>
      </If>
      <If when={prefs().customUpload.responseMode === 'template'}>
        <View class="gap-1.5 border-t border-border/70 py-3">
          <Text class="text-[14px] font-medium text-foreground">{t('URL 模板', 'URL Template')}</Text>
          <Input testID="custom-upload-url-template" value={customUrlTemplate()} autoCorrect={false} autoCapitalize="none"
            accessibilityLabel={t('URL 模板', 'URL Template')} placeholder="https://cdn.example.com/{year}/{month}/{uuid}.{ext}"
            onChange={e => { customUrlTemplate.set(e.value); feedback.set(null) }} onSubmit={() => commitCustom()}
            onBlur={() => commitCustom()} class={fullBox} style={{ fontFamily: mono }} />
          <Text class={hint}>{t('可用占位符：{filename} {name} {ext} {uuid} {year} {month} {day} {timestamp} {response}',
            'Placeholders: {filename} {name} {ext} {uuid} {year} {month} {day} {timestamp} {response}')}</Text>
        </View>
      </If>
      <Line label={t('URL 前缀', 'URL Prefix')} note={t('可选，仅当接口返回相对路径时自动拼接。',
        'Optional; prepended only when the response returns a relative path.')}>
        <Input testID="custom-upload-url-prefix" value={customUrlPrefix()} autoCorrect={false} autoCapitalize="none"
          accessibilityLabel={t('URL 前缀', 'URL Prefix')} placeholder="https://cdn.example.com/"
          onChange={e => { customUrlPrefix.set(e.value); feedback.set(null) }} onSubmit={() => commitCustom()}
          onBlur={() => commitCustom()} class={box} style={{ fontFamily: mono }} />
      </Line>
      <Line label={t('接口测试', 'API Test')} note={customTestNote()}>
        <View class="flex-row items-center gap-2">
          <View class={`flex-row items-center gap-1.5 rounded-full px-2 py-0.5 ${feedback()?.ok ? 'bg-primary/12' : 'bg-muted'}`}>
            <View class={`size-1.5 rounded-full ${feedback()?.ok ? 'bg-primary' : 'bg-muted-foreground/50'}`} />
            <Text testID="image-upload-status" class={`text-[11px] ${feedback()?.ok ? 'font-medium text-primary' :
              'text-muted-foreground'}`}>
              {checking() ? t('测试中', 'Testing') : feedback()?.ok ? t('通过', 'Passed') :
                feedback() ? t('失败', 'Failed') : customDraftError() ? t('待完善', 'Incomplete') : t('已就绪', 'Ready')}
            </Text>
          </View>
          <Action compact id="image-upload-test" disabled={checking()} onPress={() => void runTest()}
            label={checking() ? t('测试中…', 'Testing…') : t('测试上传', 'Test Upload')} />
        </View>
      </Line>
    </If>
    <If when={isUploadCli(prefs().imageUploader)}>
      <Line label={t('命令行状态', 'CLI Status')} note={cliNote()}>
        <View class="flex-row items-center gap-2">
          <View class={`flex-row items-center gap-1.5 rounded-full px-2 py-0.5 ${activeProbe()?.ok ? 'bg-primary/12' : 'bg-muted'}`}>
            <View class={`size-1.5 rounded-full ${activeProbe()?.ok ? 'bg-primary' : 'bg-muted-foreground/50'}`} />
            <Text testID="image-upload-status" class={`text-[11px] ${activeProbe()?.ok ? 'font-medium text-primary' :
              'text-muted-foreground'}`}>
              {!activeProbe() && checking() ? t('检测中', 'Checking') : activeProbe()?.ok ? t('可用', 'Ready') : t('未找到', 'Not Found')}
            </Text>
          </View>
          <Action compact id="image-upload-test" disabled={checking()} onPress={() => void runTest()}
            label={checking() ? t('检测中…', 'Testing…') : t('检测', 'Test')} />
        </View>
      </Line>
    </If>
  </Group>
}
function ImagesPage() {
  return [<Group id="image-storage" title={t('本地保存', 'Local Storage')}>
    <Line first label={t('文件夹内图片', 'Folder Images')} note={t('单篇文稿的剪贴板截图存入 TypeDown 临时目录。',
      'Standalone screenshots use a temp folder.')}>
      <View class="w-[264px]"><Segments id="image-store" value={prefs().imageStore === 'sibling' ? 'sibling' :
        prefs().imageStore === 'assets' ? 'assets' : 'original'} change={imageStore => configure({ imageStore })}
        options={[['assets', 'assets/'], ['sibling', t('同名.assets', 'Note.assets')],
          ['original', t('原路径', 'Original')]]} /></View>
    </Line>
  </Group>, <Group id="image-remote" title={t('网络图片', 'Remote Images')}>
    <Line first label={t('允许加载远程图片', 'Load Pictures from the Web')}>
      <Toggle id="remote-images" label={t('允许加载远程图片', 'Load Pictures from the Web')} on={prefs().remoteImages}
        change={() => configure({ remoteImages: !prefs().remoteImages })} />
    </Line>
  </Group>, <ImageUploadSection />]
}
function General() { const versions = signal<number>(), path = w.active().path()
  if (path) listVersions(path).then(list => versions.set(list.length), () => {})
  const count = () => !path ? t('保存后开始记录版本', 'Versions start once saved') : versions() == null ? '…' :
    t(`${versions()} 个本地版本`, `${versions()} local ${versions() === 1 ? 'version' : 'versions'}`)
  return [<Group title={t('语言', 'Language')}>
    <Line first label={t('界面语言', 'Interface Language')}>
      <Select value={prefs().language} presentation="popover" cover={false} align="end" offset={4}
        accessibilityLabel={t('界面语言', 'Interface Language')}
        items={[{ value: 'system', title: t('跟随系统', 'Auto'), keywords: ['Auto', 'System'] },
          ...LOCALES.map(code => ({ value: code, title: LANGUAGE_AUTONYMS[code], group: 'locales', keywords: [code] }))]}
        onChange={e => { if (e.value) configure({ language: e.value as LanguagePreference }) }}
        trigger={<View testID="lang" class={`h-[30px] w-[148px] cursor-pointer flex-row items-center justify-between
          gap-2 rounded-[7px] border border-border bg-background px-2.5 ${glide} hover:bg-accent/55 ${ring}`}>
          <Text testID="lang-value" class="flex-1 text-[12.5px] font-medium text-foreground line-clamp-1">
            {(() => { const l = prefs().language; return l === 'system' ? t('跟随系统', 'Auto') : LANGUAGE_AUTONYMS[l] })()}</Text>
          <Image src={icons.chevronRight} class="size-3.5 shrink-0 rotate-90 tint-muted-foreground" />
        </View>}
        popupClass="w-[164px] overflow-hidden rounded-[10px] border border-border bg-popover p-1 shadow-lg transition duration-[140ms] motion-reduce:transition-none"
        popupStartingClass="opacity-0 scale-[0.97]" popupEndingClass="opacity-0 scale-[0.98]"
        itemClass="group h-[30px] cursor-pointer flex-row items-center justify-between gap-2 rounded-[6px] px-2.5 focus:bg-accent"
        renderGroup={() => <View testID="lang-divider" class="mx-1.5 my-1 h-[1px] bg-border/75" />}
        renderItem={item => <View testID={'lang-' + item.value} class="flex-1 flex-row items-center justify-between gap-2">
          <Text class="flex-1 text-[13px] text-popover-foreground group-selected:font-medium group-selected:text-foreground">
            {item.title}</Text>
          <Image src={icons.check} class="size-3.5 shrink-0 opacity-0 tint-primary group-selected:opacity-100" />
        </View>} />
    </Line>
  </Group>, <Group title={t('文稿', 'Documents')}>
    <Line first label={t('自动保存', 'Auto Save')} note={t('停止输入约 2 秒后写回磁盘。',
      'Written back about 2 seconds after you stop typing.')}>
      <Toggle id="autosave" label={t('自动保存', 'Auto Save')} on={prefs().autoSave}
        change={() => configure({ autoSave: !prefs().autoSave })} />
    </Line>
    <Line label={t('回车键', mac ? 'Return Key' : 'Enter Key')} note={prefs().returnKey === 'line' ?
      t('在空行再按一次，另起一段。', 'Pressed again on the empty line, it starts a paragraph.') : undefined}>
      <View class={column}><Segments id="return-key" value={prefs().returnKey}
        change={returnKey => configure({ returnKey })} options={[['paragraph', t('另起一段', 'Paragraph')],
          ['line', t('换行', 'Line Break')]]} /></View>
    </Line>
    <Line label={t('本地版本', 'Local Versions')} note={count()}>
      <Action id="prefs-versions" label={t('查看本地版本…', 'Local Versions…')} disabled={!path}
        onPress={() => run(w, 'versions')} />
    </Line>
  </Group>, <Group id="prefs-transfer" title={t('配置备份', 'Settings Backup')}>
    <Line first label={t('导出或导入偏好设置', 'Export or Import Preferences')} note={t(
      '保存外观、字体、图片、快捷键、导出与更新策略为 JSON；不含运行日志、打开中的文稿及上传凭据。',
      'Saves appearance, fonts, images, shortcuts, export and update settings as JSON; excludes logs, open tabs and upload secrets.')}>
      <View class="flex-row items-center gap-2">
        <Action id="prefs-backup-export" label={t('导出…', 'Export…')} onPress={() => w.invoke(() => w.exportPreferences())} />
        <Action id="prefs-backup-import" label={t('导入…', 'Import…')} onPress={() => w.invoke(() => w.importPreferences())} />
      </View>
    </Line>
  </Group>, <Group id="diagnostics" title={t('诊断', 'Diagnostics')}>
    <Line first label={t('记录运行日志', 'Keep a Log')}>
      <View class="flex-row items-center gap-3">
        <Action id="open-logs" label={t('打开日志文件夹', 'Open Logs Folder')} disabled={!logsDir()}
          onPress={() => w.invoke(() => openLogsFolder())} />
        <Toggle id="log" label={t('记录运行日志', 'Keep a Log')} on={prefs().log}
          change={() => configure({ log: !prefs().log })} />
      </View>
    </Line>
  </Group>]
} // A face of the interface or document: a preset, or a family list typed in, which goes in once Return is pressed or
// the field is left.
const fontKeys = { ui: 'uiFont', body: 'bodyFont', mono: 'monoFont' } as const
const ownKey = { ui: 'ownUi', body: 'ownBody', mono: 'ownMono' } as const
function FontLine(p: { kind: FontKind; label: string; first?: boolean }) {
  const key = fontKeys[p.kind], custom = signal(presetOf(p.kind, prefs()[key]) === 'custom')
  const chosen = () => custom() ? 'custom' : presetOf(p.kind, prefs()[key]), draft = signal(prefs()[key])
  // A preset puts the field away, which leaves it as well: only what was typed while it was the choice goes in.
  const commit = () => { if (custom() && draft() !== prefs()[key]) configure({ [key]: draft() }) }
  const options: [string, string][] = [...fontPresets[p.kind].map(o => [o.id, t(o.zh, o.en)] as [string, string]),
    ['custom', t('自定义', 'Custom')]]
  const note = () => {
    const preset = fontPresets[p.kind].find(o => o.id === chosen())
    return preset ? fontSubtitle(p.kind, preset.id, platform.os, activeLocale()) :
      t('按顺序匹配本机已安装字体，用逗号分隔', 'Matches installed local fonts in order, comma-separated')
  }
  return <View class={p.first ? '' : 'border-t border-border/70'}>
    <Line first label={p.label} note={note()}>
      <View class={column}><Segments id={'font-' + p.kind} value={chosen()} options={options} change={id => {
        if (id === chosen()) return
        // The list typed in before comes back as it was; the first time, the field starts from the face in use.
        if (id === 'custom') { const own = prefs()[ownKey[p.kind]]; draft.set(own || fontFor(p.kind, prefs(), platform.os, activeLocale()))
          custom.set(true); if (own) configure({ [key]: own }); return }
        commit(); custom.set(false); configure({ [key]: fontPresets[p.kind].find(o => o.id === id)?.value ?? '' }) }} /></View>
    </Line>
    <If when={chosen() === 'custom'}>
      <Input testID={'font-' + p.kind + '-input'} value={draft()} autoCorrect={false} autoCapitalize="none"
        accessibilityLabel={p.label} placeholder={fontPlaceholder(p.kind, platform.os, activeLocale())}
        onChange={e => draft.set(e.value)} onSubmit={commit} onBlur={commit}
        class="mb-3 h-[30px] rounded-[7px] border border-border bg-background px-2.5 text-[12.5px] text-foreground"
        style={{ fontFamily: mono }} />
    </If>
  </View>
} function Appearance() {
  // The papers the page can be written on, each as a small sheet of itself. System pairs the light paper chosen
  // below it with Charcoal Ink.
  const themes: [Prefs['appearance'], string][] = [['light', t('暖纸浅色', 'Warm Paper')],
    ['dark', t('炭墨深色', 'Charcoal Ink')], ['kami', t('和纸・印刷', 'Kami Editorial')],
    ['system', t('跟随系统', 'System')]]
  const heights: [string, number, string][] = [['compact', 1.55, t('紧凑', 'Compact')], ['standard', 1.72,
    t('标准', 'Standard')], ['loose', 1.9, t('宽松', 'Loose')]]
  // A width of one's own from before 0.1.27 is none of the four, and none is marked until one is picked.
  const width = () => prefs().followWindow ? 'window' :
    Object.entries(TEXT).find(([, value]) => value === prefs().width)?.[0] ?? ''
  const height = () => heights.find(([, value]) => Math.abs(value - prefs().lineHeight) < 0.005)?.[0] ?? ''
  return [<Group title={t('主题', 'Theme')} footer={<Text testID="theme-export-hint" class={hint + ' px-0.5'}>{t(
    '外观主题仅影响写作界面，导出成品版式请在「导出」中设置。',
    'Appearance themes style the editor only; exported document layouts are configured in Export.')}</Text>}>
    <View class="flex-row flex-wrap gap-3 py-3.5" role="radiogroup" accessibilityLabel={t('主题', 'Theme')}>
      {themes.map(([id, name]) => { const on = () => prefs().appearance === id
        return <View testID={'theme-' + id} role="radio" accessibilityLabel={name}
          accessibilityState={{ checked: on() }} onPress={() => configure({ appearance: id })}
          class={`min-w-[112px] flex-1 cursor-pointer gap-2 rounded-lg p-1.5 ${ring}`}>
          <View class={`h-[84px] flex-row overflow-hidden rounded-md ${glide} ${on() ?
            'border-[1.5px] border-foreground' : 'border border-border'}`}>
            <If when={id === 'light' || id === 'kami'}><Paper look={id === 'kami' ? 'kami' : 'light'} /></If>
            <If when={id === 'system'}><Paper look={prefs().systemLight} /></If>
            <If when={id === 'dark' || id === 'system'}><Paper look="dark" /></If>
          </View>
          <Text class={`text-center text-xs ${on() ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>
            {name}</Text>
        </View> })}
    </View>
    <If when={prefs().appearance === 'system'}>
      <Line label={t('跟随系统时的浅色纸张', 'Light Paper for System')}>
        <View class={column}><Segments id="system-light" value={prefs().systemLight}
          change={systemLight => configure({ systemLight })} options={[['light', t('暖纸浅色', 'Warm Paper')],
          ['kami', t('和纸・印刷', 'Kami Editorial')]]} /></View>
      </Line>
    </If>
  </Group>, <Group title={t('排版', 'Typography')}>
    <Line first label={t('字号', 'Font Size')}>
      <Stepper id="fontSize" label={t('字号', 'Font Size')} value={prefs().fontSize} min={13} max={28} by={1} unit="pt"
        change={fontSize => configure({ fontSize })} /></Line>
    <Line label={t('正文宽度', 'Text Width')}>
      <View class="w-[264px]"><Segments id="width" value={width()} change={id => configure(id === 'window' ?
        { followWindow: true } : { followWindow: false, width: TEXT[id as keyof typeof TEXT] })}
        options={[['window', t('跟随窗口', 'Window')], ['narrow', t('窄', 'Narrow')], ['standard', t('标准', 'Standard')],
          ['wide', t('宽', 'Wide')]]} /></View></Line>
    <Line label={t('行高', 'Line Height')}>
      <View class={column}><Segments id="line" value={height()} change={id => configure({ lineHeight:
        heights.find(([key]) => key === id)![1] })} options={heights.map(([id, , name]) => [id, name])} /></View>
    </Line>
  </Group>, <Group id="fonts" title={t('字体', 'Fonts')}>
    <FontLine first kind="ui" label={t('界面', 'Interface')} />
    <FontLine kind="body" label={t('正文', 'Body')} />
    <FontLine kind="mono" label={t('代码', 'Code')} />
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
  const query = signal(''), filter = signal('all'), note = signal('')
  const clash = signal<{ id: string; key: string; label: string }>()
  const name = (row: Command) => t(row[2], row[3]).replace(/…$/, '')
  const customCount = () => Object.keys(prefs().keymap).length
  const groupOf = (row: Command) => row[0] === 'table' ? 'paragraph' : row[0]
  const chips = () => [{ id: 'all', label: t('全部', 'All') }, ...menuGroups(),
    { id: 'custom', label: t('已自定义', 'Custom') }]
  // By default the page lists the commands that have keys, or whose keys a person is changing: a wall of
  // "None" rows says nothing. Group chips narrow the view; what is typed in the search finds any command.
  const found = (row: Command) => { const q = query().trim().toLowerCase()
    if (q) return [row[1], t(row[2], row[3]), row[2], row[3], ...keysOf(row).flatMap(k => [k, keymap.label(k)])]
      .some(s => s.toLowerCase().includes(q))
    const active = row[1] in prefs().keymap || recording() === row[1] || clash()?.id === row[1]
    if (filter() === 'custom') return active
    if (filter() !== 'all' && groupOf(row) !== filter()) return false
    return keysOf(row).length > 0 || active }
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
    return <View testID={'shortcut-row-' + id} class={first ? '' : 'border-t border-border/60'}>
      <View class={`min-h-[44px] flex-row items-center gap-2.5 px-4 py-1.5 ${glide} hover:bg-accent/45`}>
        <Text class="flex-1 text-[14px] font-medium text-foreground line-clamp-1">{name(row)}</Text>
        <If when={recording() === id} else={<View testID={'shortcut-keys-' + id} role="button"
          accessibilityLabel={t(`修改「${name(row)}」的快捷键`, `Change the shortcut of ${name(row)}`)}
          onPress={() => start(id)} class={`min-h-7 cursor-pointer flex-row items-center justify-end
            gap-2 rounded-[7px] px-1.5 py-0.5 ${glide} hover:bg-accent ${ring}`}>
          <If when={keys().length} else={<Text class="px-1.5 text-[12.5px] text-muted-foreground">{t('未设置', 'None')}</Text>}>
            <Each of={keys()}>{key => <Keys keys={key()} />}</Each>
          </If>
        </View>}>
          <View class="flex-row items-center gap-1.5">
            <View testID="shortcut-recording" class="h-[30px] justify-center rounded-[7px] border border-primary/60
              bg-primary/10 px-2.5"><Text class="text-[12.5px] text-primary">{t('请按下快捷键…', 'Press a shortcut…')}</Text></View>
            <Action id="shortcut-clear" label={t('清除', 'Clear')} onPress={() => { stop(); setShortcut(id, '') }} />
            <Action id="shortcut-stop" label={t('取消', 'Cancel')} onPress={stop} />
          </View>
        </If>
        <If when={own() && recording() !== id}>
          <Tool small icon="reset" id={'shortcut-reset-' + id} label={t('恢复默认', 'Restore Default')}
            onPress={() => resetShortcut(id)} />
        </If>
      </View>
      <If when={recording() === id && note()}>
        <Text testID="shortcut-note" role="alert" class="px-4 pb-2 text-right text-xs text-warning">{note()}</Text>
      </If>
      <If when={clash()?.id === id}>
        <View testID="shortcut-conflict" class="mx-4 mb-2.5 flex-row items-center gap-2 rounded-lg bg-warning/10 px-3 py-2">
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
  return [<View class="gap-2.5">
    <View class="flex-row items-center gap-2">
      <View class="h-[30px] flex-1 flex-row items-center gap-2 rounded-[7px] border border-border bg-card pl-2.5">
        <Image src={icons.search} class="size-4 tint-muted-foreground" />
        <Input testID="shortcut-search" value={query()} onChange={e => query.set(e.value)} autoCorrect={false}
          autoCapitalize="none" placeholder={t('搜索命令或按键', 'Search commands or keys')}
          accessibilityLabel={t('搜索快捷键', 'Search shortcuts')}
          class="h-[30px] flex-1 pr-2.5 text-[12.5px] text-foreground" />
      </View>
      <Action id="shortcuts-reset-all" label={t('恢复默认', 'Restore Defaults')}
        disabled={!customCount()}
        onPress={() => { stop(); clash.set(undefined); resetShortcut() }} />
    </View>
    <View testID="shortcut-filters" role="tablist" accessibilityLabel={t('快捷键分组', 'Shortcut groups')}
      class="flex-row flex-wrap items-center gap-1.5">
      {chips().map(chip => { const on = () => !query().trim() && filter() === chip.id
        return <View testID={'shortcut-filter-' + chip.id} role="tab" accessibilityLabel={chip.label}
          accessibilityState={{ selected: on() }} onPress={() => { filter.set(chip.id); if (query()) query.set('') }}
          class={`h-[26px] cursor-pointer flex-row items-center gap-1 rounded-full border px-2.5 ${glide} ${ring}
            ${on() ? 'border-foreground bg-foreground' : 'border-border bg-card hover:bg-accent/50'}`}>
          <Text class={`text-[12.5px] ${on() ? 'font-medium text-background' : 'text-muted-foreground'}`}>{chip.label}</Text>
          <If when={chip.id === 'custom' && customCount() > 0}>
            <Text class={`text-[11px] tabular-nums ${on() ? 'text-background/80' : 'text-muted-foreground/80'}`}>
              {String(customCount())}</Text>
          </If>
        </View> })}
    </View>
    <Text class={hint + ' px-0.5'}>{t('点按录制 · Esc 取消 · Backspace 清除',
      'Click to record · Esc cancels · Backspace clears')}</Text>
  </View>, ...menuGroups().map(group => { const rows = () => commands.filter(row => groupOf(row) === group.id && found(row))
    return <If when={rows().length}>
      <View testID={'shortcut-group-' + group.id} class="gap-2">
        <Text class={sectionTitle}>{group.label}</Text>
        <View class={`overflow-hidden ${paperCard}`}>
          <Each of={rows()}>{(row, i) => line(row(), i() === 0)}</Each>
        </View>
      </View>
    </If> }), <If when={!commands.some(found)}>
    <Text class="px-1 py-6 text-center text-[13px] text-muted-foreground">
      {!query().trim() && filter() === 'custom' ? t('尚未自定义任何快捷键', 'No customized shortcuts yet') :
        t('没有匹配的命令', 'No matching commands')}</Text>
  </If>]
}
// The project's site, repository, license, notices and author site linked from About and Updates.
const WEBSITE = 'https://typedown.wz.io'
const REPO = 'https://github.com/DejavuMoe/TypeDown'
const RELEASES_LIST = `${REPO}/releases`
const LICENSE = `${REPO}/blob/master/LICENSE`
const NOTICES = `${REPO}/blob/master/THIRD_PARTY_NOTICES.md`
const AUTHOR = 'https://blog.dejavu.moe'
const releaseTagUrl = (version: string, fallback = RELEASES_LIST) =>
  version ? `${REPO}/releases/tag/v${version}` : fallback
const noteSpans = (parts: NotePart[]) => parts.map(part =>
  part.kind === 'code' ? <Text class="rounded bg-muted text-[12px] text-foreground"
    style={{ fontFamily: mono }}>{part.text}</Text> :
  part.kind === 'bold' ? <Text class="font-semibold text-foreground">{part.text}</Text> :
  part.kind === 'italic' ? <Text class="italic text-foreground/90">{part.text}</Text> :
  part.kind === 'strike' ? <Text class="line-through text-muted-foreground/80">{part.text}</Text> : part.text)
// Check for updates, formatted release notes, download progress and installation controls.
function Update() { const u = updates, info = appInfo(), current = (info.version ?? '').trim()
  const version = () => u.found()?.version ?? ''
  const percent = () => `${Math.round(u.share() * 100)}%` as const
  const notesUrl = releaseTagUrl(current, RELEASES)
  return <View testID="update" class="gap-2.5">
    <If when={u.found()} else={<View class={`flex-row items-center gap-4 px-4 py-3.5 ${paperCard}`}>
      <View class="flex-1 gap-0.5">
        <Text class="text-[14px] font-medium tabular-nums text-foreground">
          {current ? `TypeDown v${current}` : 'TypeDown'}</Text>
        <If when={u.phase() === 'current'} else={<Text class={hint}>
          {u.phase() === 'checking' ? t('正在检查新版本…', 'Checking for a newer version…') :
            t('手动检查或开启上方的自动检查', 'Check manually or enable automatic checks above')}</Text>}>
          <View class="flex-row flex-wrap items-center gap-1.5">
            <Text testID="update-current" class={hint}>{t('已是最新版本', 'TypeDown is up to date')}</Text>
            <Text class="text-xs text-muted-foreground/60">·</Text>
            <View testID="update-release-notes" role="link" accessibilityLabel={t('查看发行说明', 'Release Notes')}
              onPress={() => w.invoke(() => w.openLink(notesUrl))}
              class={`group cursor-pointer rounded px-1 py-0.5 ${glide} hover:bg-accent/60 ${ring}`}>
              <Text class="text-xs text-muted-foreground group-hover:text-primary">
                {t('查看发行说明', 'Release Notes')}</Text>
            </View>
          </View>
        </If>
      </View>
      <Action id="update-check" disabled={u.phase() === 'checking'} onPress={() => u.check()}
        label={u.phase() === 'checking' ? t('正在检查…', 'Checking…') : t('检查更新', 'Check for Updates')} />
    </View>}>
      <View class={`gap-3.5 p-4 ${paperCard}`}>
        <View class="gap-0.5">
          <Text class="text-xs font-medium text-primary">{t('发现新版本', 'Update Available')}</Text>
          <Text testID="update-version" class="text-[15px] font-semibold tabular-nums text-foreground">
            {current ? `v${current} → v${version()}` : `v${version()}`}</Text>
        </View>
        <If when={u.noteItems().length}>
          <View testID="update-notes" class="gap-2.5">
            <Each of={u.noteItems()}>{item => item().heading ?
              <Text class="text-[12.5px] font-semibold text-foreground">{noteSpans(item().parts)}</Text> :
              item().bullet ? <View class="flex-row items-start gap-2">
                <View class="mt-[7px] size-1.5 shrink-0 rounded-full bg-muted-foreground/65" />
                <Text class="flex-1 text-[13px] leading-[20px] text-muted-foreground">
                  {noteSpans(item().parts)}</Text>
              </View> :
              <Text class="text-[13px] leading-[20px] text-muted-foreground">{noteSpans(item().parts)}</Text>}
            </Each>
          </View>
        </If>
        <If when={u.phase() === 'loading'}>
          <View class="gap-2 pt-0.5">
            <View class="flex-row items-center justify-between">
              <Text class={hint}>{t('正在下载更新…', 'Downloading update…')}</Text>
              <Text testID="update-percent" class="text-xs tabular-nums text-muted-foreground">{percent()}</Text>
            </View>
            <ProgressBar id="update-progress" fillId="update-progress-fill" value={u.share}
              label={t('下载进度', 'Download progress')}
              trackClass="h-1.5 w-full rounded-full bg-border" fillClass="rounded-full bg-primary" />
          </View>
        </If>
        <If when={u.phase() === 'restarting'}>
          <View testID="update-restarting" class="flex-row items-center gap-2 pt-0.5">
            <View class="size-2 shrink-0 rounded-full bg-primary/85" />
            <Text role="status" class={hint + ' flex-1'}>
              {t('正在安装更新并重启…', 'Installing update and restarting…')}</Text>
          </View>
        </If>
        <If when={u.phase() === 'waiting'}>
          <View class="flex-row items-center gap-3 pt-0.5">
            <Text testID="update-waiting" class={hint + ' flex-1'}>
              {t('退出 TypeDown 时安装', 'Installs when TypeDown quits')}</Text>
            <Action id="update-restart" primary label={t('现在重启', 'Restart Now')} onPress={() => u.install(true)} />
          </View>
        </If>
        <If when={u.phase() === 'found' || u.phase() === 'checking'}>
          <View class="flex-row items-center gap-2 pt-0.5">
            <If when={u.found()?.canInstall} else={<Action id="update-open" primary
              label={t('前往下载页', 'Open the Releases Page')} onPress={() => u.install(true)} />}>
              <Action id="update-now" primary label={t('安装并重启', 'Install and Restart')}
                onPress={() => u.install(true)} />
              <Action id="update-later" label={t('退出时安装', 'Install on Quit')} onPress={() => u.install(false)} />
            </If>
            <View class="flex-1" />
            <Action id="update-skip" label={t('跳过此版本', 'Skip This Version')} onPress={() => u.skip()} />
          </View>
        </If>
      </View>
    </If>
    <If when={u.problem()}>
      <Text testID="update-problem" role="alert" class="px-0.5 text-xs text-warning">{u.problem()}</Text>
    </If>
  </View>
}
function UpdatesPage() {
  return [<Group id="updates" title={t('自动更新', 'Automatic Updates')}>
    <Line first label={t('自动检查更新', 'Check for Updates Automatically')}>
      <Toggle id="check-updates" label={t('自动检查更新', 'Check for Updates Automatically')} on={prefs().checkUpdates}
        change={() => configure({ checkUpdates: !prefs().checkUpdates })} />
    </Line>
    <If when={prefs().checkUpdates}>
      <Line label={t('检查频率', 'How Often')}>
        <View class="w-[264px]"><Segments id="update-every" value={prefs().updateEvery}
          change={updateEvery => configure({ updateEvery })} options={[['start', t('每次启动', 'At Start')],
            ['day', t('每天', 'Daily')], ['week', t('每周', 'Weekly')], ['month', t('每月', 'Monthly')]]} /></View>
      </Line>
    </If>
    <Line label={t('更新来源', 'Update Source')} note={t('连不上时改用另一个。', 'The other is used when this one cannot be reached.')}>
      <View class={column}><Segments id="update-source" value={prefs().updateSource}
        change={updateSource => configure({ updateSource })}
        options={[['mirror', t('官网镜像', 'Website')], ['github', 'GitHub']]} /></View>
    </Line>
  </Group>, <Update />]
}
function About() { const info = appInfo(), rawVersion = (info.version ?? '').trim(), version = rawVersion || '—'
  const versionText = `v${version}` + (info.build ? ` (${info.build})` : '')
  const linkClass = `group cursor-pointer rounded px-1 py-0.5 ${glide} hover:bg-accent/60 ${ring}`
  return [<View class="items-center gap-2 pb-4 pt-8">
    <Image src={mark} accessibilityLabel="TypeDown" class="size-[72px]" />
    <Text class="mt-1 text-[22px] font-semibold text-foreground">TypeDown</Text>
    <View testID="about-version" role="link" accessibilityLabel={versionText}
      onPress={() => w.invoke(() => w.openLink(releaseTagUrl(rawVersion)))} class={linkClass}>
      <Text class="text-[13px] tabular-nums text-muted-foreground group-hover:text-primary">{versionText}</Text>
    </View>
  </View>, <View class="items-center gap-3 border-t border-border/60 pt-5">
    <View class="flex-row flex-wrap items-center justify-center">
      <Text class="text-[13px] text-muted-foreground">Made with ❤️ by </Text>
      <View testID="about-author" role="link" accessibilityLabel="Dejavu Moe"
        onPress={() => w.invoke(() => w.openLink(AUTHOR))} class={linkClass}>
        <Text class="text-[13px] font-medium text-foreground group-hover:text-primary">Dejavu Moe</Text>
      </View>
      <Text class="text-[13px] text-muted-foreground"> · Under </Text>
      <View testID="about-license" role="link" accessibilityLabel="MIT License"
        onPress={() => w.invoke(() => w.openLink(LICENSE))} class={linkClass}>
        <Text class="text-[13px] font-medium text-foreground group-hover:text-primary">MIT License</Text>
      </View>
    </View>
    <View class="flex-row flex-wrap items-center justify-center gap-2">
      <View testID="about-website" role="link" accessibilityLabel={t('官方网站', 'Website')}
        onPress={() => w.invoke(() => w.openLink(WEBSITE))} class={linkClass}>
        <Text class="text-[13px] font-medium text-foreground group-hover:text-primary">
          {t('官方网站', 'Website')}</Text>
      </View>
      <Text class="text-xs text-muted-foreground/60">·</Text>
      <View testID="about-link" role="link" accessibilityLabel={t('开放源码', 'Open Source')}
        onPress={() => w.invoke(() => w.openLink(REPO))} class={linkClass}>
        <Text class="text-[13px] font-medium text-foreground group-hover:text-primary">
          {t('开放源码', 'Open Source')}</Text>
      </View>
      <Text class="text-xs text-muted-foreground/60">·</Text>
      <View testID="about-notices" role="link" accessibilityLabel={t('第三方开源许可', 'Third-Party Notices')}
        onPress={() => w.invoke(() => w.openLink(NOTICES))} class={linkClass}>
        <Text class="text-[13px] font-medium text-foreground group-hover:text-primary">
          {t('第三方开源许可', 'Third-Party Notices')}</Text>
      </View>
    </View>
    <Text testID="about-credit" class="text-center text-xs leading-5 text-muted-foreground/85">{t(
      '本地优先，没有账号、遥测或云同步',
      'Local-first, no account, telemetry or cloud sync')}</Text>
  </View>]
}
// Extracts a clean semver tag (e.g. `v3.15`, `v0.3.2`) from tool `--version` output so verbose banners never clip.
export function formatToolVersion(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const match = /\bv?(\d+\.\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?)\b/.exec(trimmed)
  return match ? `v${match[1]}` : trimmed
}
const exporterError = (code: ExporterError) => code === 'name' ?
  t('请输入 1–60 个字符的名称', 'Enter a name up to 60 characters') : code === 'extension' ?
  t('扩展名仅支持字母和数字，例如 docx 或 pdf', 'Use letters and digits for the extension, e.g. docx or pdf') :
  code === 'quote' ? t('参数模板中有未闭合的引号', 'There is an unclosed quote in the arguments') :
  code === 'input' ? t('参数模板需要包含 {input}', 'Arguments must include {input}') :
  code === 'output' ? t('参数模板需要包含 {output}', 'Arguments must include {output}') :
  t('请输入有效的参数模板', 'Enter valid arguments')
function ExportPage() {
  const probes = signal<Partial<Record<ExternalTool, ToolProbe>>>({}), checking = signal(false)
  const editing = signal<string | null>(null), name = signal(''), tool = signal<ExternalTool>('pandoc')
  const ext = signal(EXTERNAL_TOOLS.pandoc.defaultExtension), args = signal(EXTERNAL_TOOLS.pandoc.defaultArgs), problem = signal('')
  let alive = true; cleanup(() => { alive = false })
  async function detect(fresh = false) {
    checking.set(true)
    const found = await Promise.all((['pandoc', 'weavon'] as ExternalTool[])
      .map(id => probeTool(id, undefined, undefined, fresh)))
    if (!alive) return
    probes.set({ pandoc: found[0], weavon: found[1] }); checking.set(false)
  }
  detect(false)
  const noteOf = (id: ExternalTool) => { const p = probes()[id]
    if (!p && checking()) return t('正在检测…', 'Checking…')
    if (p?.ok) return formatToolVersion(p.version)
    if (p?.reason === 'denied') return t('未获得运行权限', 'Permission denied')
    if (p?.reason === 'error') return p.message || t('无法检测', 'Unavailable')
    return t('未在系统 PATH 中找到', 'Not found in PATH') }
  const statusOf = (id: ExternalTool) => { const p = probes()[id]
    if (!p && checking()) return t('检测中', 'Checking')
    return p?.ok ? t('可用', 'Ready') : t('未找到', 'Not Found') }
  const anyMissing = () => (['pandoc', 'weavon'] as ExternalTool[]).some(id => {
    const p = probes()[id]
    return !!p && !p.ok
  })
  const hasPreset = (p: ExternalPreset) => prefs().exporters.some(item =>
    item.tool === p.tool && item.extension === p.extension && item.args === p.args)
  function addPreset(p: ExternalPreset) {
    if (hasPreset(p) || prefs().exporters.length >= 24) return
    const next: ExternalExporter = { id: makeExporterId(prefs().exporters, p.id), name: t(p.nameZh, p.nameEn),
      tool: p.tool, extension: p.extension, args: p.args }
    configure({ exporters: [...prefs().exporters, next] })
  }
  function openNew() {
    const base = EXTERNAL_TOOLS.pandoc
    editing.set(''); name.set(''); tool.set('pandoc'); ext.set(base.defaultExtension)
    args.set(base.defaultArgs); problem.set('')
  }
  function openEdit(item: ExternalExporter) {
    editing.set(item.id); name.set(item.name); tool.set(item.tool)
    ext.set(item.extension); args.set(item.args); problem.set('')
  }
  function switchTool(next: ExternalTool) {
    const prev = EXTERNAL_TOOLS[tool()], cur = EXTERNAL_TOOLS[next]
    if (editing() === '' && args() === prev.defaultArgs && ext() === prev.defaultExtension) {
      ext.set(cur.defaultExtension); args.set(cur.defaultArgs)
    }
    tool.set(next); problem.set('')
  }
  function saveDraft() {
    const draft = { name: name().trim(), tool: tool(), extension: cleanExtension(ext()), args: args().trim() }
    const err = validateExporter({ ...draft, extension: ext() })
    if (err) return problem.set(exporterError(err))
    const current = prefs().exporters, target = editing()
    if (!target && current.length >= 24) return
    const next = target ? current.map(item => item.id === target ? { id: item.id, ...draft } : item) :
      [...current, { id: makeExporterId(current, `${draft.tool}-${draft.extension}`), ...draft }]
    configure({ exporters: next }); editing.set(null); problem.set('')
  }
  function removeItem(id: string) {
    if (editing() === id) editing.set(null)
    const next = prefs().exporters.filter(item => item.id !== id)
    configure(prefs().lastExporter === id ? { exporters: next, lastExporter: '' } : { exporters: next })
  }
  const box = 'h-[30px] rounded-[7px] border border-border bg-background px-2.5 text-[12.5px] text-foreground'
  return [<View testID="export-builtin" class="gap-3">
    <Group title={t('默认版式', 'Default Template')} bodyClass="p-3"
      footer={<Text testID="export-template-about" class={hint + ' px-0.5'}>
        {t(templates[prefs().exportTemplate].aboutZh, templates[prefs().exportTemplate].aboutEn)}</Text>}>
      <TemplatePicker id="export-default-template" itemPrefix="export-default-template-"
        label={t('默认版式', 'Default Template')} value={prefs().exportTemplate}
        editorialGround={prefs().exportEditorialGround} socialPalette={prefs().exportSocialPalette}
        change={exportTemplate => configure({ exportTemplate })} />
    </Group>
    <If when={prefs().exportTemplate === 'editorial'}>
      <View testID="export-editorial-options" class={`${paperCard} px-4`}>
        <Line first label={t('纸墨长文底色', 'Editorial Ground')} note={t(
          '默认使用温润和纸底色；打印为主时可切换为纯白底色。',
          'Warm Kami parchment by default; switch to pure white for printing.')}>
          <View class={column}><Segments id="export-editorial-ground" value={prefs().exportEditorialGround}
            change={v => configure({ exportEditorialGround: v as EditorialGround })}
            options={[['parchment', t('温润纸面', 'Parchment')], ['white', t('纯白打印', 'Pure White')]]} /></View>
        </Line>
      </View>
    </If>
    <If when={prefs().exportTemplate === 'social'}>
      <View testID="export-social-options" class={`${paperCard} px-4`}>
        <Line first label={t('社媒卡片版式', 'Social Card Layout')} note={t(
          '长图适合单图分享；3:4 卡片适合多图轮播。',
          'Long image for single-sheet sharing; 3:4 cards for multi-slide posts.')}>
          <View class={column}><Segments id="export-social-layout" value={prefs().exportSocialLayout}
            change={v => configure({ exportSocialLayout: v as SocialLayout })}
            options={[['long', t('长图', 'Long Image')], ['cards', t('3:4 卡片', '3:4 Cards')]]} /></View>
        </Line>
        <View class="gap-2.5 border-t border-border/70 py-3">
          <View class="flex-row items-center justify-between gap-4">
            <View class="flex-1 gap-1">
              <Text class="text-[14px] font-medium text-foreground">{t('社媒卡片默认配色', 'Social Card Palette')}</Text>
              <Text class={hint}>{t('八种高对比纸面色板，导出社媒卡片时可随时临时切换。',
                'Eight high-contrast paper palettes; also switchable directly in the Export sheet.')}</Text>
            </View>
            <Text testID="export-social-palette-name" class="text-[12.5px] font-medium text-muted-foreground">
              {t(socialPalettes[prefs().exportSocialPalette].zh, socialPalettes[prefs().exportSocialPalette].en)}</Text>
          </View>
          <View testID="export-social-palette" role="radiogroup"
            accessibilityLabel={t('社媒卡片默认配色', 'Social Card Palette')}
            class="flex-row flex-wrap items-center gap-2.5 pt-0.5">
            {socialPaletteIds.map(id => { const pal = socialPalettes[id], on = () => prefs().exportSocialPalette === id
              return <View testID={'export-social-palette-' + id} role="radio"
                accessibilityLabel={t(pal.zh, pal.en)} accessibilityState={{ checked: on() }}
                tooltip={tip(t(pal.zh, pal.en))}
                onPress={() => configure({ exportSocialPalette: id })}
                class={`size-7 cursor-pointer items-center justify-center rounded-full border ${glide} ${ring} ${on() ?
                  'scale-110 border-[1.5px] border-foreground' : 'border-border/80 hover:scale-105'}`}
                style={{ backgroundColor: pal.paper }}>
                <View class="size-2.5 rounded-full" style={{ backgroundColor: pal.accent }} />
              </View> })}
          </View>
        </View>
      </View>
    </If>
  </View>, <Group id="export-quality" title={t('页面与画质', 'Page & Quality')}>
    <Line first label={t('导出字体', 'Export Fonts')} note={prefs().exportFontMode === 'template' ?
      t('使用各版式推荐的衬线/无衬线字体搭配，代码沿用编辑器等宽字体。',
        'Uses each template’s curated serif/sans pairing; code follows Appearance → Code.') :
      t('正文、标题、代码与图表字体全部跟随「外观 → 字体」设置。',
        'Body, headings, code and diagrams all follow Appearance → Fonts.')}>
      <View class="w-[264px]"><Segments id="export-font-mode" value={prefs().exportFontMode}
        change={v => configure({ exportFontMode: v as ExportFontMode })}
        options={[['template', t('模板推荐', 'Template')], ['editor', t('跟随编辑器字体', 'Editor Fonts')]]} /></View>
    </Line>
    <Line label={t('PDF 清晰度', 'PDF Resolution')} note={t(
      '216 DPI 兼顾高分屏清晰度与体积；300 DPI 适合放大阅读、图表细节与打印。',
      '216 DPI balances crisp HiDPI viewing and size; 300 DPI gives sharp zoom, diagrams and print.')}>
      <View class="w-[264px]"><Segments id="export-dpi" value={String(prefs().exportDpi)}
        change={v => configure({ exportDpi: Number(v) as ExportDpi })}
        options={[['144', '144 DPI'], ['216', '216 DPI'], ['300', '300 DPI']]} /></View>
    </Line>
    <Line label={t('页面尺寸', 'Page Size')}>
      <View class={column}><Segments id="export-page-size" value={prefs().exportPageSize}
        change={v => configure({ exportPageSize: v as ExportPageSize })}
        options={[['a4', 'A4'], ['letter', 'Letter']]} /></View>
    </Line>
    <Line label={t('长图倍率', 'Long Image Scale')} note={t('超过 16,384 像素单边上限时自动安全截断。',
      'Automatically capped safely under the 16,384 px canvas edge limit.')}>
      <View class={column}><Segments id="export-long-scale" value={String(prefs().exportLongScale)}
        change={v => configure({ exportLongScale: Number(v) as ExportLongScale })}
        options={[['2', '2×'], ['3', '3×']]} /></View>
    </Line>
    <Line label={t('页眉与页码', 'Header & Page Numbers')} note={t('控制 PDF 导出时的页眉标题与页码脚注。',
      'Shows the running title and page numbers on exported PDF pages.')}>
      <Toggle id="export-header-footer" label={t('页眉与页码', 'Header & Page Numbers')}
        on={prefs().exportHeaderFooter} change={() => configure({ exportHeaderFooter: !prefs().exportHeaderFooter })} />
    </Line>
  </Group>, <View testID="export-tools" class="gap-2">
    <View class="flex-row items-center justify-between">
      <Text class={sectionTitle}>{t('外部工具', 'External Tools')}</Text>
      <Action compact id="export-recheck" disabled={checking()} onPress={() => detect(true)}
        label={checking() ? t('正在检测…', 'Checking…') : t('重新检测', 'Recheck')} />
    </View>
    <View class="flex-row gap-3">
      {(['pandoc', 'weavon'] as ExternalTool[]).map(id => { const ok = () => !!probes()[id]?.ok
        return <View testID={'tool-card-' + id} class={`flex-1 gap-1.5 px-4 py-3 ${paperCard}`}>
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-[14px] font-medium text-foreground">{EXTERNAL_TOOLS[id].label}</Text>
            <View class={`flex-row items-center gap-1.5 rounded-full px-2 py-0.5 ${ok() ? 'bg-primary/12' : 'bg-muted'}`}>
              <View class={`size-1.5 rounded-full ${ok() ? 'bg-primary' : 'bg-muted-foreground/50'}`} />
              <Text testID={'tool-status-' + id} class={`text-[11px] ${ok() ? 'font-medium text-primary' :
                'text-muted-foreground'}`}>{statusOf(id)}</Text>
            </View>
          </View>
          <Text testID={'tool-note-' + id} class="text-xs text-muted-foreground line-clamp-1"
            style={ok() ? { fontFamily: mono } : undefined}>{noteOf(id)}</Text>
        </View> })}
    </View>
    <If when={anyMissing()}>
      <Text testID="export-tools-hint" class={hint + ' px-0.5'}>{t(
        '仅调用本机已安装的 Pandoc 与 Weavon，传入当前文稿的临时 Markdown 快照，不修改原文。未找到工具时，请确认已安装并在系统 PATH 中（Windows 可用 Scoop / winget，macOS 可用 Homebrew）。',
        'Runs locally installed Pandoc or Weavon on a temp Markdown snapshot without modifying your document. If a tool is missing, install it into your system PATH (Scoop / winget on Windows, Homebrew on macOS).')}</Text>
    </If>
  </View>, <View testID="export-presets" class="gap-2.5">
    <View class="flex-row items-center justify-between gap-2">
      <Text class={sectionTitle}>{t('自定义导出', 'Custom Exports')}</Text>
      <Action compact id="exporter-add" disabled={prefs().exporters.length >= 24}
        label={t('+ 自定义…', '+ Custom…')} onPress={openNew} />
    </View>
    <View testID="exporter-add-bar" class="flex-row flex-wrap items-center gap-2">
      {EXTERNAL_PRESETS.map(p => <Action compact id={'exporter-preset-' + p.id}
        disabled={hasPreset(p) || prefs().exporters.length >= 24} onPress={() => addPreset(p)}
        label={`${hasPreset(p) ? '✓' : '+'} ${EXTERNAL_TOOLS[p.tool].label} · ${p.extension.toUpperCase()}`} />)}
    </View>
    <If when={prefs().exporters.length > 0} else={<Text testID="exporters-empty" class={hint + ' px-0.5 py-1'}>
      {t('尚未添加外部导出。添加后可通过「≡ → 文件 → 导出其他格式…」或命令面板使用。',
        'No external exports yet. Added entries are available via ≡ File → Export Other… or the Command Palette.')}</Text>}>
      <View class={`overflow-hidden ${paperCard}`}>
        <Each of={prefs().exporters}>{(item, i) => <View testID={'exporter-row-' + item().id}
          class={`min-h-[54px] flex-row items-center gap-3 px-4 py-2.5 ${glide} hover:bg-accent/40
            ${i() === 0 ? '' : 'border-t border-border/60'}`}>
          <View class="min-w-[50px] shrink-0 items-center justify-center rounded-[5px] border border-border
            bg-muted px-2 py-1">
            <Text class="text-[11px] font-semibold text-foreground/85" style={{ fontFamily: mono }}>
              {item().extension.toUpperCase()}</Text>
          </View>
          <View class="min-w-0 flex-1 gap-1">
            <View class="flex-row items-center gap-2">
              <Text class="shrink text-[14px] font-medium text-foreground line-clamp-1">{item().name}</Text>
              <View testID={'exporter-engine-' + item().id}
                class="shrink-0 rounded-[5px] border border-border/75 bg-muted/70 px-1.5 py-0.5">
                <Text class="text-[11px] font-medium leading-[14px] text-muted-foreground">
                  {EXTERNAL_TOOLS[item().tool].label}</Text>
              </View>
            </View>
            <Text class="text-xs text-muted-foreground line-clamp-1" style={{ fontFamily: mono }}>
              {item().args}</Text>
          </View>
          <View class="flex-row items-center gap-1">
            <Tool small icon="pencil" id={'exporter-edit-' + item().id} label={t('编辑', 'Edit')}
              onPress={() => openEdit(item())} />
            <Tool small icon="trash" id={'exporter-delete-' + item().id} label={t('删除', 'Delete')}
              onPress={() => removeItem(item().id)} />
          </View>
        </View>}</Each>
      </View>
    </If>
    <If when={editing() !== null}>
      <View testID="exporter-form" class={`gap-3 p-4 ${paperCard}`}>
        <View class="flex-row items-center gap-3">
          <View class="flex-1 gap-1">
            <Text class="text-xs text-muted-foreground">{t('名称', 'Name')}</Text>
            <Input testID="exporter-name" value={name()} autoCorrect={false}
              accessibilityLabel={t('导出名称', 'Export Name')} placeholder={t('例如 Word (DOCX)', 'e.g. Word (DOCX)')}
              onChange={e => { name.set(e.value); problem.set('') }} onSubmit={saveDraft} class={box} />
          </View>
          <View class="w-[108px] gap-1">
            <Text class="text-xs text-muted-foreground">{t('扩展名', 'Extension')}</Text>
            <Input testID="exporter-ext" value={ext()} autoCorrect={false} autoCapitalize="none"
              accessibilityLabel={t('输出扩展名', 'Output Extension')} placeholder="docx"
              onChange={e => { ext.set(e.value); problem.set('') }} onSubmit={saveDraft} class={box}
              style={{ fontFamily: mono }} />
          </View>
        </View>
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{t('工具', 'Tool')}</Text>
          <View class={column}><Segments id="exporter-tool" value={tool()}
            options={[['pandoc', 'Pandoc'], ['weavon', 'Weavon']]} change={switchTool} /></View>
        </View>
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{t('参数模板', 'Arguments')}</Text>
          <Input testID="exporter-args" value={args()} autoCorrect={false} autoCapitalize="none"
            accessibilityLabel={t('参数模板', 'Arguments')} placeholder="{input} -o {output}"
            onChange={e => { args.set(e.value); problem.set('') }} onSubmit={saveDraft} class={box}
            style={{ fontFamily: mono }} />
          <Text class={hint}>{t('占位符：{input} 临时 Markdown · {output} 输出文件 · {title} 标题 · {dir} 文稿目录',
            'Placeholders: {input} temp Markdown · {output} output file · {title} title · {dir} document folder')}</Text>
        </View>
        <If when={problem()}>
          <Text testID="exporter-problem" role="alert" class="text-xs text-destructive">{problem()}</Text>
        </If>
        <View class="flex-row justify-end gap-2 pt-1">
          <Action id="exporter-cancel" label={t('取消', 'Cancel')} onPress={() => editing.set(null)} />
          <Action id="exporter-save" primary label={t('保存', 'Save')} onPress={saveDraft} />
        </View>
      </View>
    </If>
    <If when={prefs().exporters.length > 0}>
      <Text class={hint + ' px-0.5'}>{t(
        '已添加的外部导出可通过「≡ → 文件 → 导出其他格式…」或命令面板快速调用。',
        'Run configured exporters from ≡ File → Export Other… or directly from the Command Palette.')}</Text>
    </If>
  </View>]
}
const pages: Record<Section, () => JSX.Element> = { general: General, appearance: Appearance, images: ImagesPage,
  export: ExportPage, shortcuts: Shortcuts, updates: UpdatesPage, about: About }
export function Preferences(p: { section?: () => Section; leaving?: () => boolean } = {}) {
  const leaving = p.leaving ?? (() => false)
  const section = () => p.section?.() ?? w.settings() ?? 'general'
  const title = () => { const [, , zh, en] = sections.find(([id]) => id === section())!; return t(zh, en) }
  const sheet = sheetMotion(leaving), turn = pageTurn()
  let prevIdx = sections.findIndex(([id]) => id === untracked(section))
  effect(() => {
    const idx = sections.findIndex(([id]) => id === section())
    if (idx === prevIdx) return
    const side = Math.sign(idx - prevIdx)
    prevIdx = idx
    untracked(() => turn.turn(side))
  })
  return <View testID="preferences" accessibilityElementsHidden={leaving()}
    style={{ ...sheet.style(), pointerEvents: leaving() ? 'none' : 'auto' }}
    class="absolute inset-0 z-30 flex-row bg-background">
    <View class="w-[216px] border-r border-border/45">
      <ChromeBar>
        <View class="flex-1 flex-row items-center px-2.5">
          <View testID="prefs-back" role="button" accessibilityLabel={t('返回写作', 'Back to Writing')}
            onPress={() => w.showSettings(null)}
            class={`group h-7 cursor-pointer flex-row items-center gap-1.5 rounded-lg px-2 transition
              duration-[130ms] motion-reduce:transition-none hover:bg-sidebar-accent active:scale-[0.97] ${ring}`}>
            <Image src={icons.arrowLeft} class="size-4 tint-muted-foreground group-hover:tint-foreground" />
            <Text class="text-[12.5px] text-muted-foreground group-hover:text-foreground">
              {t('返回写作', 'Back to Writing')}</Text>
          </View>
        </View>
      </ChromeBar>
      {/* One tile lies under the section shown and glides to the next. */}
      <Tabs orientation="vertical" accessibilityLabel={t('偏好设置', 'Preferences')} class="gap-0.5 px-2.5 pt-2"
        indicatorClass="left-2.5 right-2.5 rounded-lg bg-sidebar-accent">
        {sections.map(([id, icon, zh, en]) => <Tab testID={'prefs-' + id} accessibilityLabel={t(zh, en)}
          selected={section() === id} onPress={() => w.showSettings(id)}
          class={`group h-[34px] cursor-pointer flex-row items-center gap-2.5 rounded-lg px-2.5 ${ring}`}>
          <Image src={icons[icon]} class="size-4 tint-muted-foreground group-selected:tint-foreground" />
          <Text class="flex-1 text-[13.5px] text-sidebar-foreground group-selected:font-medium
            group-selected:text-foreground">{t(zh, en)}</Text>
          <If when={id === 'updates' && updates.pending()}>
            <View testID="prefs-updates-mark" class="size-1.5 rounded-full bg-primary" />
          </If>
        </Tab>)}
      </Tabs>
    </View>
    <View class="flex-1">
      <ChromeBar><View class="flex-1" /><If when={chrome.custom()}><WindowControls /></If></ChromeBar>
      <View class="flex-1" style={turn.style}>
        <Each of={[section()]}>{page => <Scroll testID="preferences-content" smoothWheel class="flex-1"
          contentClass="items-center px-8 pb-16 pt-2">
          <View class="w-full max-w-[620px] gap-6">
            <Text testID="preferences-title" role="header" class="text-[20px] font-semibold tracking-[-0.01em] text-foreground">
              {title()}</Text>
            {pages[page()]()}
          </View>
        </Scroll>}</Each>
      </View>
    </View>
  </View>
}
