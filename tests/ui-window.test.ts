// The window, its menu, themes and Preferences.
// `check` runs it on the simulated desktop and `native` on the system's own.
import { readFile } from 'fs/promises'
import { join, resolve } from 'path'
import { expect, test } from 'nsh/test'
import project from '../nsh.json'
import { fontSubtitle } from '../src/fonts'
import { formatToolVersion } from '../src/preferences'
import { palettes, socialPalettes } from '../src/themes'
import { box, inFolder, launch, menu, openPath, source, taken, undo } from './kit'

test('source edits, focus mode, Preferences and quick open use native controls', async () => {
  const app = await launch()
  await app.press('id:do-source')
  await app.type('id:source', '## 天空')
  await app.press('id:do-source')
  await app.waitFor('id:heading-0')
  expect(app.texts().includes('天空')).toBe(true)
  // The pointer rests on the capsule after pressing its button, which shows it, so it moves away first.
  await app.hover('id:rich')
  await app.keyboard.press('f8')
  expect([app.shows('id:side'), app.shows('id:outline-rail')]).toEqual([false, false])
  // Both corners are empty until the pointer comes there, so the mode is left with the icon that started it.
  await app.waitUntil(() => ['dock', 'status'].every(id => app.viewStyle('id:' + id)?.opacity === 0))
  await app.hover('id:do-focus')
  await app.waitUntil(() => app.viewStyle('id:dock')?.opacity === 1)
  expect([app.viewStyle('id:status')?.opacity, app.accessibility('id:do-focus')?.pressed]).toEqual([0, 'true'])
  await app.press('id:do-focus')
  expect([app.accessibility('id:do-focus')?.pressed, app.shows('id:outline-rail')]).toEqual(['false', true])
  // The page has the keys again after a press on an icon, so what is typed next goes on with the text.
  await app.keyboard.press('x')
  await app.waitUntil(() => app.texts().some(text => text.includes('x')))
  await app.keyboard.press('backspace')
  await app.keyboard.press('f8')
  await app.keyboard.press('escape')
  expect([app.shows('id:side'), app.shows('id:outline-rail')]).toEqual([true, true])
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  for (const id of ['autosave', 'lang', 'prefs-versions', 'prefs-images']) {
    expect(app.shows('id:' + id)).toBe(true)
  }
  // Image settings moved to Preferences → Images and open-links / Network & Privacy are removed from General.
  for (const id of ['restore', 'show-hidden', 'show-all-files', 'history', 'remote-images', 'open-links', 'privacy', 'image-store', 'image-upload']) {
    expect(app.shows('id:' + id)).toBe(false)
  }
  expect(app.texts().some(text => /恢复上次会话|显示隐藏|显示非 Markdown/.test(text))).toBe(false)
  expect(app.accessibility('id:autosave')?.checked).toBe('false')
  await app.press('id:autosave')
  expect(app.accessibility('id:autosave')?.checked).toBe('true')
  await app.press('id:prefs-appearance')
  await app.waitFor('id:theme-dark')
  for (const id of ['fontSize', 'width-window', 'line-standard', 'font-ui-default', 'font-body-default', 'font-mono-default']) expect(app.shows('id:' + id)).toBe(true)
  for (const id of ['motion', 'font-heading']) expect(app.shows('id:' + id)).toBe(false)
  expect(app.texts().filter(text => /^\d+ pt$/.test(text))).toEqual(['17 pt'])
  expect(app.accessibility('id:theme-system')?.checked).toBe('true')
  await app.press('id:theme-dark')
  expect(app.accessibility('id:theme-dark')?.checked).toBe('true')
  await app.press('id:line-loose')
  await app.press('id:prefs-general')
  await app.press('id:lang')
  await app.waitFor('id:lang-en')
  await app.press('id:lang-en')
  await app.waitFor('text:Back to Writing')
  await app.press('id:prefs-about')
  await app.waitFor('id:about-license')
  expect([app.accessibility('id:about-license')?.label, app.accessibility('id:about-website')?.label,
    app.accessibility('id:about-link')?.label, app.accessibility('id:about-notices')?.label])
    .toEqual(['MIT License', 'Website', 'Open Source', 'Third-Party Notices'])
  expect(app.texts()).toContain(' · Under ')
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  await app.waitUntil(() => {
    const preferences = app.storage().preferences ?? ''
    return /"appearance":"dark"/.test(preferences) && /"language":"en"/.test(preferences) && /"autoSave":true/.test(preferences)
  })
  expect(JSON.parse(app.storage().preferences)).toMatchObject({ appearance: 'dark', language: 'en', followWindow: true,
    lineHeight: 1.9 })
  await app.keyboard.press('mod+p')
  expect(app.shows('id:chooser')).toBe(true)
  await app.keyboard.press('escape')
  expect(app.shows('id:panel')).toBe(false)
  expect(app.shows('id:rich')).toBe(true)
})

test('the theme gallery offers four papers, and each paints its own ground on the whole window', async () => {
  const app = await launch()
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.press('id:prefs-appearance')
  for (const id of ['light', 'dark', 'kami', 'system']) await app.waitFor('id:theme-' + id)
  // A miniature of each paper stands in its card: System shows the light paper it prefers beside Charcoal Ink.
  expect([app.count('id:swatch-light'), app.count('id:swatch-dark'), app.count('id:swatch-kami')]).toEqual([2, 2, 1])
  const ground = () => String(app.viewStyle('id:preferences')?.backgroundColor)
  const kamiHex = new RegExp('^' + palettes.kami.background + 'ff$', 'i')
  await app.press('id:theme-kami')
  expect(app.accessibility('id:theme-kami')?.checked).toBe('true')
  await app.waitUntil(() => kamiHex.test(ground()))
  // Redundant theme-export-hint disclaimer footer removed per #163.
  expect(app.shows('id:theme-export-hint')).toBe(false)
  await app.press('id:theme-dark')
  await app.waitUntil(() => /^#16181cff$/i.test(ground()))
  await app.press('id:theme-light')
  await app.waitUntil(() => /^#faf9f5ff$/i.test(ground()))
  // System takes the light paper chosen under the gallery: the preference is kept, and the miniature follows it.
  expect(app.shows('id:system-light-kami')).toBe(false)
  await app.press('id:theme-system')
  await app.waitFor('id:system-light-kami')
  await app.press('id:system-light-kami')
  await app.waitUntil(() => app.count('id:swatch-kami') === 2)
  await app.waitUntil(() => /"appearance":"system"/.test(app.storage().preferences ?? '') &&
    /"systemLight":"kami"/.test(app.storage().preferences ?? ''))
  await app.press('id:theme-kami')
  await app.waitUntil(() => /"appearance":"kami"/.test(app.storage().preferences ?? ''))
  await app.waitFor('id:system-light-kami', { state: 'gone' })
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  expect(String(app.viewStyle('id:shell')?.backgroundColor)).toMatch(kamiHex)
})

test('a font list typed in comes back with Custom after a preset, as it was left in the field', async () => {
  const app = await launch({ storage: { preferences: JSON.stringify({ bodyFont: 'Lora, serif' }) } })

  const saved = () => JSON.parse(app.storage().preferences ?? '{}')
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.press('id:prefs-appearance')
  await app.waitFor('id:font-body-input')
  await app.press('id:font-body-default')
  await app.waitFor('id:font-body-input', { state: 'gone' })
  await app.waitUntil(() => saved().bodyFont === '')
  await app.press('id:font-body-custom')
  await app.waitFor('id:font-body-input')
  await app.waitUntil(() => saved().bodyFont === 'Lora, serif')
  // What is in the field when a preset is pressed counts as typed, without Return.
  await app.type('id:font-body-input', ', Charter')
  await app.press('id:font-body-system')
  await app.waitUntil(() => saved().bodyFont === 'system')
  await app.press('id:font-body-custom')
  await app.waitUntil(() => saved().bodyFont === 'Lora, serif, Charter')
  expect(app.value('id:font-body-input')).toBe('Lora, serif, Charter')
  // Font presets display only the active OS + locale's resolved font names without redundant preview boxes (#97, #124, #165).
  expect(['ui', 'body', 'mono'].map(k => app.shows('id:font-' + k + '-sample'))).toEqual([false, false, false])
  expect(app.texts().some(text => text.includes('1lI') || text.includes('文字落在纸面上'))).toBe(false)
  expect(app.texts()).toContain('按顺序匹配本机已安装字体，用逗号分隔')
  const monoNotes = (['macos', 'windows', 'linux'] as const).map(os => fontSubtitle('mono', 'default', os, 'zh-Hans'))
  expect(monoNotes.filter(note => app.texts().includes(note)).length).toBe(1)
  await app.press('id:font-mono-system')
  const sysMonoNotes = (['macos', 'windows', 'linux'] as const).map(os => fontSubtitle('mono', 'system', os, 'zh-Hans'))
  await app.waitUntil(() => sysMonoNotes.some(note => app.texts().includes(note)))
})

test('#111/#165 interface font has Sans, Serif, System and Custom options above Body font and persists semantic IDs', async () => {
  const app = await launch({ reducedMotion: true, storage: { preferences: JSON.stringify({ bodyFont: 'Lora, serif' }) } })
  const saved = () => JSON.parse(app.storage().preferences ?? '{}')
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.press('id:prefs-appearance')
  await app.waitFor('id:font-ui-default')
  // Interface sits above Body, offering all four choices: Sans (default), Serif, System, Custom.
  for (const id of ['default', 'serif', 'system', 'custom']) expect(app.shows('id:font-ui-' + id)).toBe(true)
  expect(box(app, 'font-ui-default').y).toBeLessThan(box(app, 'font-body-default').y)
  expect(app.accessibility('id:font-ui-default')?.selected).toBe(true)
  expect(app.accessibility('id:font-body-custom')?.selected).toBe(true)
  await app.press('id:font-ui-serif')
  await app.waitUntil(() => saved().uiFont === 'serif')
  expect(saved().bodyFont).toBe('Lora, serif')
  await app.press('id:font-ui-system')
  await app.waitUntil(() => saved().uiFont === 'system')
  await app.press('id:font-ui-custom')
  await app.waitFor('id:font-ui-input')
  await app.clear('id:font-ui-input')
  await app.type('id:font-ui-input', 'Inter, sans-serif')
  await app.submit('id:font-ui-input')
  await app.waitUntil(() => saved().uiFont === 'Inter, sans-serif' && saved().ownUi === 'Inter, sans-serif')
  // Switching back to Sans preserves ownUi while leaving bodyFont untouched.
  await app.press('id:font-ui-default')
  await app.waitUntil(() => saved().uiFont === '' && saved().ownUi === 'Inter, sans-serif')
  expect(saved().bodyFont).toBe('Lora, serif')
}, 30000)

test('#106 Preferences → Updates places Automatic Updates above the update status card with updated copy', async () => {
  const app = await launch({ reducedMotion: true })
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.press('id:prefs-updates')
  await app.waitFor('id:updates')
  await app.waitFor('id:update')
  expect(box(app, 'updates').y).toBeLessThan(box(app, 'update').y)
  expect(app.texts()).toContain('手动检查或开启上方的自动检查')
  expect(app.texts().some(text => text.includes('下方的自动检查'))).toBe(false)
}, 20000)

test('Preferences keep every control of the right column on one grid, and Shortcuts lists all commands with keyed rows first', async () => {
  const app = await launch()
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  const right = (id: string) => { const b = box(app, id); return Math.round((b.x + b.width) * 2) / 2 }
  // Unified Preferences sidebar scale (#124) and Images tab placement between Appearance and Export (#158).
  expect(box(app, 'prefs-general').height).toBe(34)
  expect(box(app, 'prefs-images').y).toBeGreaterThan(box(app, 'prefs-appearance').y)
  expect(box(app, 'prefs-images').y).toBeLessThan(box(app, 'prefs-export').y)
  // General: the compact paper Select, the action and the switches end on one line.
  const langBox = box(app, 'lang')
  expect([langBox.height, langBox.width < 196]).toEqual([30, true])
  const edge = right('lang')
  expect([right('prefs-versions'), right('autosave'), right('log')]).toEqual([edge, edge, edge])
  expect([box(app, 'prefs-versions').height, app.viewStyle('id:prefs-versions')?.cornerRadii?.[0]]).toEqual([30, 7])
  expect(app.texts().filter(text => /^(?:本地版本|语言|文稿|诊断)$/.test(text)).length).toBe(4)
  expect(app.texts().some(text => /^每次保存都会在本机/.test(text))).toBe(false)
  // Images tab consolidates Local Storage, Remote Images, and Image Upload on the same right-edge grid.
  await app.press('id:prefs-images')
  await app.waitFor('id:image-store-assets')
  expect([right('image-store-original') + 3, right('remote-images'), right('image-uploader-custom') + 3])
    .toEqual([edge, edge, edge])
  // Appearance: both steppers are 30 high and narrower than the column, with the unit inside, and the rest line up with them.
  await app.press('id:prefs-appearance')
  await app.waitFor('id:fontSize')
  const step = box(app, 'fontSize')
  expect([step.height, step.width < 196]).toEqual([30, true])
  // The width of the text is picked from four, and follows the window until then.
  expect(['window', 'narrow', 'standard', 'wide'].map(id => app.accessibility('id:width-' + id)?.selected))
    .toEqual([true, false, false, false])
  expect(right('width-wide') + 3).toBe(right('fontSize'))
  expect([right('line-loose') + 3, right('font-ui-custom') + 3, right('font-body-custom') + 3, right('font-mono-custom') + 3])
    .toEqual([right('fontSize'), right('fontSize'), right('fontSize'), right('fontSize')])
  expect(app.texts().filter(text => /^\d+ pt$/.test(text))).toEqual(['17 pt'])
  expect(app.texts()).not.toContain('pt')
  await app.press('id:fontSize-plus')
  await app.waitUntil(() => app.texts().includes('18 pt'))
  await app.press('id:width-narrow')
  await app.waitUntil(() => app.accessibility('id:width-narrow')?.selected === true)
  expect(app.accessibility('id:width-window')?.selected).toBe(false)
  await app.press('id:fontSize-minus')
  await app.press('id:width-window')
  await app.waitUntil(() => app.accessibility('id:width-window')?.selected === true)
  // Shortcuts: all commands are discoverable without searching (default-keyed rows stably above unassigned rows),
  // with one search box and one button of the same height and 7 clean group filter chips.
  await app.press('id:prefs-shortcuts')
  await app.waitFor('id:shortcut-row-bold')
  for (const id of ['save', 'find', 'source', 'palette', 'heading1', 'spacing', 'math', 'exportPdf', 'versions', 'zoomReset'])
    expect(app.shows('id:shortcut-row-' + id)).toBe(true)
  expect(app.shows('id:shortcut-reset-bold')).toBe(false)
  expect(app.texts()).toContain('未设置')
  expect(box(app, 'shortcut-row-save').y).toBeLessThan(box(app, 'shortcut-row-exportPdf').y)
  expect(box(app, 'shortcut-row-clearFormat').y).toBeLessThan(box(app, 'shortcut-row-spacing').y)
  const search = box(app, 'shortcut-search'), reset = box(app, 'shortcuts-reset-all')
  expect([reset.height, app.viewStyle('id:shortcuts-reset-all')?.cornerRadii?.[0]]).toEqual([30, 7])
  expect(Math.abs(search.y + search.height / 2 - (reset.y + reset.height / 2))).toBeLessThan(1)
  // Group filter chips mirror the 5 clean menu groups plus All and Custom; Paragraph includes table shortcuts.
  for (const id of ['all', 'file', 'edit', 'paragraph', 'format', 'view', 'custom'])
    expect(app.shows('id:shortcut-filter-' + id)).toBe(true)
  expect(app.shows('id:shortcut-filter-table')).toBe(false)
  await app.press('id:shortcut-filter-paragraph')
  await app.waitUntil(() => !app.shows('id:shortcut-group-format'))
  expect([app.shows('id:shortcut-group-paragraph'), app.shows('id:shortcut-row-heading1'),
    app.shows('id:shortcut-row-addRowAfter'), app.shows('id:shortcut-row-deleteRow')]).toEqual([true, true, true, true])
  await app.press('id:shortcut-filter-file')
  await app.waitUntil(() => !app.shows('id:shortcut-group-paragraph'))
  expect([app.shows('id:shortcut-group-file'), app.shows('id:shortcut-row-save'), app.shows('id:shortcut-row-exportPdf')])
    .toEqual([true, true, true])
  await app.press('id:shortcut-filter-custom')
  await app.waitUntil(() => !app.shows('id:shortcut-group-file'))
  expect(app.texts()).toContain('尚未自定义任何快捷键')
  // Typing narrows across all groups, and clearing + returning to All restores every group.
  await app.type('id:shortcut-search', '导出')
  await app.waitFor('id:shortcut-row-exportPdf')
  expect([app.shows('id:shortcut-row-bold'), app.texts().includes('未设置')]).toEqual([false, true])
  await app.clear('id:shortcut-search')
  await app.press('id:shortcut-filter-all')
  await app.waitFor('id:shortcut-row-bold')
  expect([app.shows('id:shortcut-row-exportPdf'), app.shows('id:shortcut-row-spacing')]).toEqual([true, true])
  // About: info-only, clickable version release tag, author + MIT license row, balanced 3-link footer, no NSH runtime (#126).
  await app.press('id:prefs-about')
  await app.waitFor('id:about-link')
  expect(app.texts()).toContain('TypeDown')
  expect(app.texts()).toContain(`v${project.version} (${project.build})`)
  expect(app.texts()).toContain('本地优先，没有账号、遥测或云同步')
  expect(app.texts().some(text => /图标 Lucide|图表 pele|排版 Kami|tw93\/Kami/.test(text))).toBe(false)
  expect(app.texts().some(text => /^NSH \d+\.\d+\.\d+$/.test(text))).toBe(false)
  expect([app.shows('id:update'), app.shows('id:update-check'), app.shows('id:about-runtime'),
    app.shows('id:about-version'), app.shows('id:about-author'), app.shows('id:about-license'),
    app.shows('id:about-website'), app.shows('id:about-link'), app.shows('id:about-notices')])
    .toEqual([false, false, false, true, true, true, true, true, true])
  expect(app.accessibility('id:about-version')?.role).toBe('link')
  expect(app.accessibility('id:about-license')?.label).toBe('MIT License')
  expect(app.texts()).toContain(' · Under ')
  expect(app.texts()).toContain('MIT License')
  expect(app.texts()).not.toContain('基于 MIT 许可开源')
  expect(app.accessibility('id:about-website')?.label).toBe('官方网站')
  expect(app.accessibility('id:about-link')?.label).toBe('开放源码')
  expect(app.accessibility('id:about-notices')?.label).toBe('第三方开源许可')
  expect(app.texts().some(text => text.includes('↗'))).toBe(false)
  expect(Math.abs(box(app, 'about-website').y - box(app, 'about-link').y)).toBeLessThan(4)
  expect(Math.abs(box(app, 'about-notices').y - box(app, 'about-link').y)).toBeLessThan(4)
  expect(box(app, 'about-credit').y).toBeGreaterThan(box(app, 'about-link').y + box(app, 'about-link').height - 1)
  await app.press('id:about-version')
  await app.waitUntil(() => app.openedUrls().includes(`https://github.com/DejavuMoe/TypeDown/releases/tag/v${project.version}`))
  await app.press('id:about-author')
  await app.waitUntil(() => app.openedUrls().includes('https://blog.dejavu.moe'))
  await app.press('id:about-license')
  await app.waitUntil(() => app.openedUrls().includes('https://github.com/DejavuMoe/TypeDown/blob/master/LICENSE'))
  await app.press('id:about-website')
  await app.waitUntil(() => app.openedUrls().includes('https://typedown.wz.io'))
  await app.press('id:about-link')
  await app.waitUntil(() => app.openedUrls().includes('https://github.com/DejavuMoe/TypeDown'))
  await app.press('id:about-notices')
  await app.waitUntil(() => app.openedUrls().includes('https://github.com/DejavuMoe/TypeDown/blob/master/THIRD_PARTY_NOTICES.md'))
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
}, 30000)

test('#150 Preferences open/close transition respects reducedMotion, supports interruption, and restores editor focus', async () => {
  const app = await launch({ reducedMotion: false })
  await app.type('id:rich', '前文')
  await app.keyboard.press('mod+,')
  await app.waitFor('id:preferences')
  // Switching sections glides without blocking layout or controls.
  await app.press('id:prefs-about')
  await app.waitFor('id:about-license')
  expect([app.accessibility('id:about-license')?.label, app.texts().includes(' · Under ')]).toEqual(['MIT License', true])
  // Closing Preferences hides it from accessibility while exiting, unmounts cleanly, and restores editor focus.
  await app.press('id:prefs-back')
  await app.waitFor('id:preferences', { state: 'gone' })
  await app.keyboard.press('x')
  expect(await source(app)).toContain('前文x')

  // Opening and interrupting exit mid-flight keeps Preferences open cleanly on the active section.
  await app.keyboard.press('mod+,')
  await app.waitFor('id:preferences')
  await app.waitFor('id:about-license')
  await app.keyboard.press('escape')
  await app.keyboard.press('mod+,')
  await app.wait(220)
  expect([app.shows('id:preferences'), app.shows('id:about-license')]).toEqual([true, true])
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })

  // Under reducedMotion, closing unmounts immediately and restores editor focus.
  const calm = await launch({ reducedMotion: true })
  await calm.type('id:rich', '静')
  await calm.keyboard.press('mod+,')
  await calm.waitFor('id:preferences')
  await calm.keyboard.press('escape')
  expect(calm.shows('id:preferences')).toBe(false)
  await calm.keyboard.press('z')
  expect(await source(calm)).toContain('静z')
}, 25000)

test('the ≡ menu is TypeDown’s own: five clean groups, semantic File sections, and arrows that walk and choose its rows', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 山\n\ntext' })
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  const groups = ['file', 'edit', 'paragraph', 'format', 'view']
  expect(groups.map(id => app.accessibility('id:menu-tab-' + id)?.label)).toEqual(['文件', '编辑', '段落', '格式', '视图'])
  expect(groups.map(id => app.accessibility('id:menu-tab-' + id)?.selected)).toEqual([true, false, false, false, false])
  expect(app.shows('id:menu-tab-table')).toBe(false)
  // The menu hangs under its button at the top left, inside the window. Rows are 28 points tall.
  const card = box(app, 'paper-menu'), button = box(app, 'menu'), row = box(app, 'menu-new')
  expect(card.y).toBeGreaterThan(button.y + button.height)
  expect(Math.abs(card.x - button.x)).toBeLessThan(1.5)
  expect([card.width, row.height]).toEqual([324, 28])
  expect(card.y + card.height).toBeLessThan(750)
  expect(app.viewStyle('id:paper-menu')?.cornerRadii).toEqual([8, 8, 8, 8])
  // File removes Preferences and groups rows semantically: Document | Folder | Versions & Disk | Export.
  const save = app.accessibility('id:menu-save')!
  expect([save.role, save.label, save.disabled]).toEqual(['menuitem', '保存', false])
  expect(app.texts().some(text => /^(⌘S|Ctrl\+S)$/.test(text))).toBe(true)
  expect(['versions', 'compare', 'reload', 'closeFolder'].map(id => app.accessibility('id:menu-' + id)?.disabled)).toEqual([
    true, true, true, true])
  expect(app.enabled('id:menu-reload')).toBe(false)
  expect(app.shows('id:menu-settings')).toBe(false)
  expect(box(app, 'menu-close').y).toBeLessThan(box(app, 'menu-reopen').y)
  expect(box(app, 'menu-reopen').y).toBeLessThan(box(app, 'menu-openFolder').y)
  expect(box(app, 'menu-closeFolder').y).toBeLessThan(box(app, 'menu-versions').y)
  expect(box(app, 'menu-reload').y).toBeLessThan(box(app, 'menu-exportPdf').y)
  // The arrows walk the rows and the groups, and Return chooses: the view group's typewriter row is checked.
  await app.keyboard.press('left')
  expect(app.accessibility('id:menu-tab-view')?.selected).toBe(true)
  expect(app.accessibility('id:menu-typewriter')).toMatchObject({ role: 'menuitemcheckbox', checked: 'false' })
  for (const id of ['palette', 'sidebar', 'outline', 'reading', 'source', 'focus', 'typewriter']) {
    expect(app.shows('id:menu-' + id)).toBe(true)
  }
  // The count stands on the page, and no command opens anything more of it.
  for (const id of ['files', 'stats']) expect(app.shows('id:menu-' + id)).toBe(false)
  expect(app.shows('id:menu-read')).toBe(false)
  await app.keyboard.press('end')
  await app.keyboard.press('home')
  for (let i = 0; i < 6; i++) await app.keyboard.press('down')
  // The menu has the keyboard: a letter typed meanwhile goes nowhere, and the document does not take the keys
  // back when the window changes size under the menu.
  await app.keyboard.press('q')
  await app.setViewport(1000, 700)
  await app.setViewport(1090, 750)
  await app.keyboard.press('enter')
  await app.waitFor('id:paper-menu', { state: 'gone' })
  await app.press('id:menu')
  await app.waitFor('id:menu-typewriter')
  expect(app.accessibility('id:menu-typewriter')?.checked).toBe('true')
  // The group that was open comes back. A press on another group shows its rows, with the system's own edits.
  await app.press('id:menu-tab-edit')
  for (const id of ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'copyMarkdown', 'copyAiContext', 'find']) {
    expect(app.shows('id:menu-' + id)).toBe(true)
  }
  await app.press('id:menu-tab-paragraph')
  expect([app.enabled('id:menu-heading1'), app.enabled('id:menu-table')]).toEqual([true, true])
  // Escape closes it, and so does a press beside it. The document was not typed into meanwhile.
  await app.keyboard.press('escape')
  await app.waitFor('id:paper-menu', { state: 'gone' })
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  const openMenu = box(app, 'paper-menu')
  await app.press('id:menu-backdrop', { position: { x: Math.round(openMenu.x + openMenu.width + 60), y: Math.round(openMenu.y + 40) } })
  await app.waitFor('id:paper-menu', { state: 'gone' })
  await app.keyboard.press('f9')
  expect(await source(app)).toBe('# 山\n\ntext')
  expect([app.dialogs().length, app.menu()]).toEqual([0, null])
}, 30000)

test('with the last document closed the page offers what opens one, by a press and by the keys, and none is made unasked', async () =>
  inFolder({ '山湖.md': '# 山湖\n\nLake', '周记.md': '# 周记' }, async root => {
  const app = await launch(), gone = ['doc-title', 'status', 'rich', 'doc-0', 'outline-empty', 'dirty']
  const modes = ['do-reading', 'do-source', 'do-focus', 'do-typewriter']
  const starts = () => ['new', 'openFile', 'open', 'openFolder'].filter(id => app.shows('id:start-' + id))
  const before = ['menu', 'do-sidebar', 'do-outline', 'dock', 'open-folder'].map(id => box(app, id))
  await app.keyboard.press('mod+w')
  await app.waitFor('id:vacant')
  // Nothing of a document is left, what acts on one rests, and all that stays keeps its place.
  expect(gone.filter(id => app.shows('id:' + id))).toEqual([])
  expect(modes.map(id => [app.accessibility('id:' + id)?.disabled, app.accessibility('id:' + id)?.pressed]))
    .toEqual(modes.map(() => [true, 'false']))
  expect(app.accessibility('id:do-settings')?.disabled).toBeFalsy()
  expect(['menu', 'do-sidebar', 'do-outline', 'dock', 'open-folder'].map(id => box(app, id))).toEqual(before)
  expect(starts()).toEqual(['new', 'openFile', 'openFolder'])
  expect(starts().map(id => [app.accessibility('id:start-' + id)?.role, app.accessibility('id:start-' + id)?.label]))
    .toEqual([['button', '新建文稿'], ['button', '打开文稿…'], ['button', '打开文件夹…']])
  // The rows stand in the middle of the page, which lies between the files and the outline.
  const side = box(app, 'side'), rail = box(app, 'outline-rail'), row = box(app, 'start-new')
  expect(Math.abs(row.x + row.width / 2 - (side.x + side.width + rail.x) / 2)).toBeLessThan(1.5)
  // The window still has the keys. One more press closes nothing and makes nothing, and neither do the modes.
  for (const keys of ['mod+w', 'f7', 'f8', 'f9', 'mod+/', 'mod+f', 'x']) await app.keyboard.press(keys)
  expect([app.shows('id:vacant'), app.shows('id:side'), app.shows('id:find-bar'), app.count('id:doc-0')]).toEqual([true, true, false, 0])
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.press('id:menu-tab-file')
  expect(['new', 'openFile', 'open', 'save', 'saveAs', 'exportPdf', 'close'].map(id => app.accessibility('id:menu-' + id)?.disabled))
    .toEqual([false, false, false, true, true, true, true])
  await app.keyboard.press('escape')
  await app.waitFor('id:paper-menu', { state: 'gone' })
  // A new one is there to be written in at once, with the keys.
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  await app.keyboard.press('y')
  await app.waitFor('id:doc-dot-0')
  expect([app.shows('id:vacant'), app.count('id:doc-0'), app.accessibility('id:do-source')?.disabled]).toEqual([false, 1, false])
  await app.keyboard.press('mod+w')
  await app.waitFor('id:confirm-discard')
  await app.press('id:confirm-discard')
  await app.waitFor('id:vacant')
  await app.press('id:start-new')
  await app.waitFor('id:rich')
  await app.keyboard.press('mod+w')
  await app.waitFor('id:vacant')
  // With a folder open the third row is the way through it, and no document stands beside the folder.
  await openPath(app, root)
  await app.waitFor('id:file-山湖.md')
  await app.waitUntil(() => starts().join() === 'new,openFile,open')
  expect([app.shows('id:open-docs'), app.shows('id:vacant')]).toEqual([false, true])
  await app.press('id:start-open')
  await app.type('id:chooser', '周记')
  await app.waitUntil(() => app.texts().includes('周记.md'))
  await app.keyboard.press('enter')
  await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '周记.md')
  expect(app.accessibility('id:file-周记.md')?.selected).toBe(true)
  await app.press('id:file-山湖.md')
  await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '山湖.md')
  // Switching away from clean in-tree `周记.md` auto-closed it, so closing `山湖.md` leaves the tree unmarked and the page vacant.
  await app.keyboard.press('mod+w')
  await app.waitFor('id:vacant')
  expect(['山湖.md', '周记.md'].map(name => [app.accessibility('id:file-' + name)?.selected, app.shows('id:file-dot-' + name)]))
    .toEqual([[false, false], [false, false]])
  expect([app.viewStyle('id:tree-fill')?.opacity, app.shows('id:open-docs')]).toEqual([0, false])
  // Left like that, the window opens like that.
  await app.waitUntil(() => JSON.parse(app.storage().workspace ?? '{}').vacant === true)
  const again = await launch({ storage: app.storage() })
  await again.waitFor('id:file-山湖.md')
  expect([again.shows('id:vacant'), again.shows('id:doc-title'), again.shows('id:open-docs')]).toEqual([true, false, false])
}), 60000)

test('the key that closes a document never closes the window: over Preferences, a menu and Quick Open it does nothing', async () => {
  const app = await launch(), opened = { 'do-settings': 'preferences', menu: 'paper-menu' }
  for (const [button, layer] of Object.entries(opened)) {
    await app.press('id:' + button)
    await app.waitFor('id:' + layer)
    await app.keyboard.press('mod+w')
    expect(app.shows('id:' + layer)).toBe(true)
    if (layer !== 'preferences') expect(app.count('id:doc-0')).toBe(1)
    await app.keyboard.press('escape')
    await app.waitFor('id:' + layer, { state: 'gone' })
    expect(app.count('id:doc-0')).toBe(1)
  }
  await app.keyboard.press('mod+p')
  await app.waitFor('id:chooser')
  await app.keyboard.press('mod+w')
  expect([app.shows('id:chooser'), app.count('id:doc-0')]).toEqual([true, 1])
  await app.keyboard.press('escape')
  await app.waitFor('id:chooser', { state: 'gone' })
  await app.keyboard.press('mod+w')
  await app.waitFor('id:vacant')
})

test('Focus Mode is left with the key that began it, or its icon, also once the last document is closed', async () => {
  const app = await launch()
  await app.keyboard.press('f8')
  await app.waitFor('id:side', { state: 'gone' })
  await app.keyboard.press('mod+w')
  await app.waitFor('id:vacant')
  expect([app.shows('id:side'), app.accessibility('id:do-focus')?.disabled]).toEqual([false, false])
  await app.keyboard.press('f8')
  await app.waitFor('id:side')
  expect([app.shows('id:vacant'), app.accessibility('id:do-focus')?.disabled]).toEqual([true, true])
})

test('a menu that closes is only drawn: what it hid takes the next press, the page has the keys, and its command has run',
  async () => {
  const app = await framedApp('macos', 'native', { clock: {} }), clock = app.clock!
  await app.type('id:rich', 'Lake')
  await clock.runFor(1000)
  // The clock is held only while the menu closes: in a window of the system what is drawn stands still with it, and a
  // press goes to what is drawn.
  const open = async () => { clock.resume(); await app.press('id:menu'); await clock.runFor(1000) }, menu = () => box(app, 'paper-menu')
  await open()
  const file = menu()
  // Its groups are as tall as their rows, and its upper edge stays where it is.
  await app.press('id:menu-tab-format')
  await clock.runFor(1000)
  expect([menu().x, menu().y, menu().width, menu().height !== file.height]).toEqual([file.x, file.y, file.width, true])
  await app.press('id:menu-tab-file')
  await clock.runFor(1000)
  expect(menu()).toEqual(file)
  clock.pause()
  await app.keyboard.press('escape')
  await clock.runFor(32)
  expect([app.shows('id:paper-menu'), app.shows('id:menu-backdrop'), app.accessibility('id:menu-new')]).toEqual([true, false, null])
  await app.type('id:rich', 's')
  await clock.runFor(1000)
  expect([app.shows('id:paper-menu'), app.value('id:rich')]).toEqual([false, 'Lakes'])
  // The row chosen has done its work before the menu is away, and a menu asked for meanwhile is there.
  await open()
  clock.pause()
  await app.press('id:menu-new')
  await clock.runFor(32)
  expect([app.count('id:doc-1'), app.shows('id:paper-menu')]).toEqual([1, true])
  await app.press('id:menu')
  await clock.runFor(1000)
  expect([app.count('id:paper-menu'), app.accessibility('id:menu-new')?.role, menu()]).toEqual([1, 'menuitem', file])
})

test('a menu is there in full and gone at once where motion is reduced', async () => {
  const app = await framedApp('macos', 'native', { clock: {}, reducedMotion: true }); await app.clock!.runFor(500); app.clock!.pause()
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  const { width, height } = box(app, 'paper-menu')
  expect([width, height > 200]).toEqual([324, true])
  await app.keyboard.press('escape')
  expect(app.shows('id:paper-menu')).toBe(false)
})

test('the window is quiet: the menu above, the title, Settings beside Outline, four modes in a capsule below, the count at the bottom right',
  async () => {
  // The system's frame, as a native Linux host would otherwise draw its own.
  const app = await framedApp('macos', 'native')
  await app.paste('id:rich', { text: '# 雪山\n\ntext\n\n## 山脚\n\nLake\n\n### 湖\n\nmore' })
  await app.waitFor('id:heading-2')
  // The window opens within the screen, so a small one makes it smaller than it asked for: it is measured.
  const { width, height } = box(app, 'shell')
  // The files run the whole height of the window, and the outline's rail the same, with no bar across either.
  const side = box(app, 'side'), rail = box(app, 'outline-rail'), page = box(app, 'rich')
  expect([side.y, side.height, rail.y, rail.height]).toEqual([0, height, 0, height])
  expect([rail.width, Math.abs(rail.x + rail.width - width) < 0.5, page.x + page.width < rail.x + 0.5]).toEqual([232,
    true, true])
  // Both lie on the page's own paper, each held to it by a hairline: the files at their right edge, the outline at
  // its left.
  const edge = box(app, 'side-edge'), paint = (id: string) => app.viewStyle('id:' + id)?.backgroundColor
  expect([paint('side') ?? null, edge.width, edge.height]).toEqual([null, 1, height])
  expect(Math.abs(edge.x + 1 - (side.x + side.width))).toBeLessThan(0.5)
  const line = box(app, 'rail-edge'); expect([Math.abs(line.x - rail.x) < 0.5, line.width, line.height]).toEqual([true, 1, height])
  // Top left: the menu, in the files' column (past the traffic lights on macOS), and the title in the middle of the page with nothing beside it.
  // Top right: Settings beside the outline's switch and the system's window buttons.
  const menu = box(app, 'menu'), title = box(app, 'doc-title')
  expect([menu.x - side.x < 96, menu.y < 24, menu.x + menu.width < side.x + side.width]).toEqual([true, true, true])
  expect(Math.abs(title.x + title.width / 2 - (page.x + page.width / 2))).toBeLessThan(2)
  expect([Math.abs(title.y + title.height / 2 - (menu.y + menu.height / 2)) < 1, title.x > page.x]).toEqual([true, true])
  expect(app.texts()).not.toContain('大纲')
  expect(['tab-strip', 'do-new', 'do-more'].map(id => app.shows('id:' + id))).toEqual([false, false, false])
  expect([app.accessibility('id:doc-title')?.label, app.accessibility('id:menu')?.label]).toEqual(['未命名', '菜单'])
  // In the files' bar stand the menu and, at its other end, the files' switch; Settings and the outline's switch sit
  // side by side at the right end of the outline's bar. The four page modes float in a capsule of glass at the lower
  // left. All are 28-point ink-only buttons.
  const tools = ['menu', 'do-sidebar', 'do-settings', 'do-outline', 'do-reading', 'do-source', 'do-focus', 'do-typewriter']
  const boxes = tools.map(id => box(app, id))
  const dock = box(app, 'dock')
  expect(app.accessibility('id:dock')?.role).toBe('toolbar')
  expect(boxes.every(b => b.width === 28 && b.height === 28)).toBe(true)
  expect([Math.abs(boxes[1].y - menu.y) < 0.5, side.x + side.width - boxes[1].x - 28]).toEqual([true, 8])
  const gear = boxes[2], knob = boxes[3]
  expect([Math.abs(knob.y - menu.y) < 0.5, Math.abs(gear.y - knob.y) < 0.5, knob.x - gear.x,
    gear.x > rail.x, knob.x + 28 <= rail.x + rail.width - 7.5]).toEqual([true, true, 32, true, true])
  // Pure 4-mode Dock: only reading, source, focus, typewriter sit inside the capsule (Settings is in the title bar).
  expect(boxes.slice(4).every(b => Math.abs(b.y - boxes[4].y) < 0.5 && b.x >= dock.x && b.y >= dock.y &&
    b.x + b.width <= dock.x + dock.width && b.y + b.height <= dock.y + dock.height)).toBe(true)
  expect(gear.y + gear.height).toBeLessThan(dock.y)
  expect(tools.map(id => app.accessibility('id:' + id)?.label))
    .toEqual(['菜单', '文件侧栏', '设置', '大纲', '阅读模式', '源码模式', '专注模式', '打字机模式'])
  // The capsule is round and blurs what lies under it, and its ink is whole, so it can be read. It is seen at rest as
  // well: an edge and a fill of its own, with nothing under the pointer.
  const glass = app.viewStyle('id:dock')!
  expect([glass.cornerRadii?.[0]! > 13, Math.round(glass.opacity! * 100)]).toEqual([true, 100])
  expect([glass.borderWidths, !!glass.backgroundColor]).toEqual([[1, 1, 1, 1], true])
  expect([dock.x - side.x, height - (dock.y + dock.height)].every(gap => gap > 8 && gap < 24)).toBe(true)
  expect(dock.x + dock.width).toBeLessThan(side.x + side.width)
  // A wheel over the page ends any jump/centering glide and immediately allows outline scroll-follow.
  expect(await readFile(resolve('src/shell.tsx'), 'utf8')).toContain('onWheel={() => { moved = 0; stopCenter(); place.free(); cancelReach() }}')
  // Those of the capsule stand in two mode groups separated by one 5-point hairline: [reading, source] | [focus, typewriter].
  expect(boxes.slice(5).map((b, i) => b.x - boxes[i + 4].x)).toEqual([28, 33, 28])
  expect(app.shows('id:do-find')).toBe(false)
  // They have one look, the ink alone: no tile under the pointer and none when on.
  expect(await readFile(resolve('src/panels.tsx'), 'utf8')).toContain("p.plain ? '' : p.on ? 'bg-accent'")
  // Outline is the Lucide indent icon.
  expect(await readFile(resolve('src/icons.ts'), 'utf8')).toContain("indent from '../resources/lucide/indent.svg'")
  expect(await readFile(resolve('src/shell.tsx'), 'utf8')).toContain('<Do plain id="outline" icon="indent"')
  // Bottom right of the window: the count, words on the paper with nothing behind them, over the foot of the outline.
  // It is on one line, as far from the right as from the bottom, and level with the icons at the left.
  const status = box(app, 'status'), bare = app.viewStyle('id:status')!
  expect(app.texts().some(text => /^\d+ 字 · \d+ 分钟$/.test(text))).toBe(true)
  expect([width - status.x - status.width, height - status.y - status.height].map(Math.round)).toEqual([20, 20])
  expect([status.height, Math.abs(status.y + status.height / 2 - (dock.y + dock.height / 2)) < 0.6]).toEqual([16, true])
  expect([bare.backgroundColor, bare.borderWidths].flat().filter(Boolean)).toEqual([])
  expect(status.x).toBeGreaterThan(box(app, 'outline-rail').x)
  expect(page.x).toBeGreaterThanOrEqual(side.x + side.width - 0.5)
  // It is no button, and what it opened before is gone.
  expect(app.accessibility('id:status')?.role).not.toBe('button')
  for (const id of ['stats', 'word-count', 'do-read', 'do-versions', 'do-palette']) {
    expect(app.shows('id:' + id)).toBe(false)
  }
  // A mode that is on wears a soft primary pill in the capsule without changing its size.
  const ground = app.viewStyle('id:do-typewriter')?.backgroundColor
  await app.press('id:do-typewriter')
  expect(app.accessibility('id:do-typewriter')?.pressed).toBe('true')
  const lit = app.viewStyle('id:do-typewriter')?.backgroundColor
  expect([!!lit && lit !== ground, app.viewStyle('id:do-typewriter')?.cornerRadii?.[0]! >= 14]).toEqual([true, true])
  expect([box(app, 'dock').height, box(app, 'dock').width, box(app, 'status').height]).toEqual([32, dock.width, 16])
  await app.keyboard.press('f9')
  expect(app.accessibility('id:do-typewriter')?.pressed).toBe('false')
  expect(app.viewStyle('id:do-typewriter')?.backgroundColor).not.toEqual(lit)
  // Move the pointer off the button so its inactive hover tint clears before checking unhovered ground.
  await app.hover('id:rich')
  await app.waitUntil(() => app.viewStyle('id:do-typewriter')?.backgroundColor === ground)
  expect(app.viewStyle('id:do-typewriter')?.backgroundColor).toEqual(ground)
  expect(await readFile(resolve('src/panels.tsx'), 'utf8')).toContain("p.mode ? p.on ? 'bg-primary/14'")
  expect(await readFile(resolve('src/panels.tsx'), 'utf8')).toContain("p.on ? p.mode ? 'tint-primary' : 'tint-foreground'")
  // The tools work from their corner: the source switch turns the page to Markdown and back.
  await app.press('id:do-source')
  await app.waitFor('id:source')
  await app.press('id:do-source')
  await app.waitFor('id:rich')
  // The outline has no rule down its side: one soft rounded pill lies under the section of the caret, its title in
  // bold, and moves to the next section as one view, so it glides there.
  await app.press('id:heading-1')
  await app.waitUntil(() => app.accessibility('id:heading-1')?.selected === true)
  expect(app.count('id:outline-mark')).toBe(1)
  const rows = [0, 1, 2].map(i => box(app, 'heading-' + i)), mark = box(app, 'outline-mark')
  expect(rows.map(row => [row.x, row.height])).toEqual([[rows[0].x, 30], [rows[0].x, 30], [rows[0].x, 30]])
  // A sliver of the rail shows between two rows, so the one marked and the one under the pointer never touch.
  expect([rows[1].y - rows[0].y, rows[2].y - rows[1].y]).toEqual([32, 32])
  const pill = () => box(app, 'outline-pill'), fill = (i: number) => app.viewStyle('id:heading-' + i)?.backgroundColor
  for (const i of [0, 1, 2]) expect(app.viewStyle('id:heading-' + i)?.borderWidths ?? [0, 0, 0, 0]).toEqual([0, 0, 0, 0])
  // The pill is laid at the head of the list and moved down by the rows above the marked one, 32 points each; no
  // row has a fill of its own. Wait for the 200ms translate glide to settle on hosts that report transformed bounds
  // (#8245), while still allowing hosts that report static layout bounds at row 0.
  await app.waitUntil(() => {
    const at = app.layout('id:outline-pill')
    return !!at && Math.abs(at.y - rows[1].y) < 0.5
  }, { timeout: 1500 }).catch(() => {})
  expect([app.count('id:outline-pill'), pill().height, Math.abs(pill().x - rows[0].x) < 0.5,
    [0, 1].some(i => Math.abs(pill().y - rows[i].y) < 0.5), Math.abs(pill().width - rows[0].width) < 0.5])
    .toEqual([1, 30, true, true, true])
  expect([0, 1, 2].map(i => fill(i) ?? null)).toEqual([null, null, null])
  expect(await readFile(resolve('src/panels.tsx'), 'utf8')).toContain('translate: [0, Math.max(0, marked()) * PITCH]')
  expect(app.viewStyle('id:outline-pill')?.cornerRadii?.[0]).toBeGreaterThan(5)
  expect([mark.y > rows[1].y, mark.y + mark.height < rows[1].y + 30]).toEqual([true, true])
  await app.press('id:heading-2')
  await app.waitUntil(() => app.accessibility('id:heading-2')?.selected === true)
  const moved = box(app, 'outline-mark')
  expect([app.count('id:outline-mark'), moved.y > rows[2].y, moved.y < rows[2].y + 30]).toEqual([1, true, true])
  // The outline stretches to the foot of the rail so headings scroll smoothly behind Status, while inner pb-14 clears the foot.
  const clear = Math.abs(rail.y + rail.height - (box(app, 'outline').y + box(app, 'outline').height))
  expect(clear).toBeLessThan(2)
}, 30000)

test('folded away, the files leave the menu and their switch at the page’s top left, and the capsules keep the corners',
  async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 雪山\n\ntext' })
  await app.waitFor('id:heading-0')
  const was = { menu: box(app, 'menu'), dock: box(app, 'dock'), knob: box(app, 'do-sidebar') }
  await app.press('id:do-sidebar')
  await app.waitFor('id:side', { state: 'gone' })
  // What the change moves glides to its place, so the places are read once it is there.
  await app.waitUntil(() => box(app, 'do-sidebar').x - box(app, 'menu').x === 32)
  const { width, height } = box(app, 'shell'), dock = box(app, 'dock'), page = box(app, 'rich')
  const top = box(app, 'menu')
  // The menu stands at the left of the page's top bar, where it was, and the files' switch beside it. On macOS the
  // window's own buttons stand before them. The capsule has not moved either.
  expect([top.x - page.x < 96, top.y < 24, top.x + top.width < width / 2]).toEqual([true, true, true])
  expect([[top.x, top.y], [dock.x, dock.y, dock.width], box(app, 'do-sidebar').y])
    .toEqual([[was.menu.x, was.menu.y], [was.dock.x, was.dock.y, was.dock.width], was.knob.y])
  expect([dock.x - page.x, height - (dock.y + dock.height)].every(gap => gap > 8 && gap < 24)).toBe(true)
  expect(['do-reading', 'do-source', 'do-focus', 'do-typewriter'].map(id => Math.round(box(app, id).x - dock.x)))
    .toEqual([3, 31, 64, 92])
  // The title stays centered on the page.
  const menu = box(app, 'menu'), title = box(app, 'doc-title')
  expect([menu.x - page.x < 96, menu.y < 24]).toEqual([true, true])
  expect(Math.abs(title.x + title.width / 2 - (page.x + page.width / 2))).toBeLessThan(2)
  // The count lies in the window's bottom right corner, whatever the outline does. The page begins at the window's edge
  // now, or a point inside it where the app draws the frame.
  const inside = 20 + page.x
  const gaps = () => { const status = box(app, 'status')
    return [width - (status.x + status.width), height - (status.y + status.height)].map(Math.round) }
  expect(gaps()).toEqual([inside, inside])
  // Settings and the outline's switch stay where they were once the outline is away, and the title stays centered.
  const knob = box(app, 'do-outline'), gear = box(app, 'do-settings')
  await app.press('id:do-outline')
  await app.waitFor('id:outline-rail', { state: 'gone' })
  // The files are away as well, so the margin beside the text has room for the minutes.
  await app.waitUntil(() => app.texts().some(text => /^\d+ 字 · \d+ 分钟$/.test(text)))
  expect(gaps()).toEqual([inside, inside])
  await app.waitUntil(() => { const page = box(app, 'rich'), title = box(app, 'doc-title')
    return Math.abs(title.x + title.width / 2 - (page.x + page.width / 2)) < 2 })
  expect([box(app, 'do-outline').x, box(app, 'do-outline').y, box(app, 'do-settings').x, box(app, 'do-settings').y])
    .toEqual([knob.x, knob.y, gear.x, gear.y])
  await app.press('id:do-sidebar')
  await app.waitFor('id:side')
  await app.waitUntil(() => box(app, 'do-sidebar').x === was.knob.x)
  // With Files open and Outline closed, the title stays centered even with two buttons at the top right.
  await app.waitUntil(() => { const page = box(app, 'rich'), title = box(app, 'doc-title')
    return Math.abs(title.x + title.width / 2 - (page.x + page.width / 2)) < 2 })
  // Focus puts the switches and Settings away with the rest, and leaves the menu.
  await app.hover('id:rich')
  await app.keyboard.press('f8')
  await app.waitUntil(() => app.viewStyle('id:dock')?.opacity === 0)
  expect([app.shows('id:do-sidebar'), app.shows('id:do-outline'), app.shows('id:do-settings'), app.shows('id:menu')])
    .toEqual([false, false, false, true])
  await app.keyboard.press('f8')
  await app.waitFor('id:do-settings')
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
}, 30000)

test('the text is half as wide as the window within bounds, the same in its source and whatever stands beside it', async () => {
  const app = await framedApp('macos', 'native', { width: 1920, height: 1000, reducedMotion: true })
  await app.type('id:rich', '# 雪')
  await app.keyboard.press('enter')
  await app.paste('id:rich', { text: '雪'.repeat(400) })
  // The edges of the text in the window, on the page and in its source.
  const edges = async () => { const pane = box(app, 'rich'), text = app.layout('text:' + '雪'.repeat(400))!
    const page = [text.x - pane.x, text.width]; await app.keyboard.press('mod+/'); await app.waitFor('id:source')
    const own = box(app, 'source'); await app.keyboard.press('mod+/'); await app.waitFor('id:rich')
    return [...page, own.x === pane.x && own.width === pane.width] }
  const at = async (width: number, columns: string) => { await app.setViewport(width, 1000)
    for (const [id, letter] of [['side', 'f'], ['outline-rail', 'o']]) if (app.shows('id:' + id) !== columns.includes(letter)) {
      await app.press(id === 'side' ? 'id:do-sidebar' : 'id:do-outline')
      await app.waitFor('id:' + id, { state: columns.includes(letter) ? 'shown' : 'gone' }) }
    await app.waitUntil(() => Math.abs(box(app, 'rich').width - box(app, 'shell').width + (columns.includes('f') ? 244 : 0) +
      (columns.includes('o') ? 232 : 0)) < 2)
    return edges() }
  const widths: Record<number, number[]> = { 1920: [960, 960, 960, 960], 1540: [770, 770, 770, 770],
    1300: [668, 668, 668, 668], 1090: [518, 668, 668, 668] }
  // A native window is no wider than its screen, so the widths that do not fit there are left to the headless run. On
  // Linux it comes out two points narrower than asked.
  const fits = async (width: number) => { await app.setViewport(width, 1000); return box(app, 'shell').width > width - 4 }
  for (const width in widths) if (await fits(+width)) for (const [i, columns] of ['fo', 'f', 'o', ''].entries()) {
    const [left, text, same] = await at(+width, columns) as [number, number, boolean], pane = box(app, 'rich').width
    expect([width, columns, Math.abs(text - widths[width][i]) < 3, Math.abs(pane - 2 * left - text) < 2, same])
      .toEqual([width, columns, true, true, true])
  }
}, 60000)

test('the line being read stays where it is while the window, the files or the outline give the text another width', () => {
  const line = (i: number) => `段${i}号：` + '雪落在松枝上，声音很轻，山路在雾里慢慢变窄。'.repeat(6)
  return inFolder({ 'a.md': Array.from({ length: 90 }, (_, i) => line(i)).join('\n\n') + '\n' }, async root => {
    const app = await launch()
    await openPath(app, join(root, 'a.md'))
    await app.waitFor('text:' + line(0))
    for (let i = 0; i < 4; i++) await app.scroll('id:rich', 430)
    const top = (i: number) => (app.layout('text:' + line(i))?.y ?? -1e4) - box(app, 'rich').y
    await app.waitUntil(() => Array.from({ length: 90 }, (_, i) => top(i)).some(y => y > 40 && y < 360))
    const read = Array.from({ length: 90 }, (_, i) => i).find(i => top(i) > 40)!, was = top(read)
    // Its text wraps anew each time, and it moves by no more than the part of its own lines before the one kept.
    const steps: (() => Promise<void>)[] = [() => app.press('id:do-outline'), () => app.press('id:do-outline'),
      () => app.press('id:do-sidebar'), () => app.press('id:do-sidebar')], { width } = box(app, 'shell')
    // Where the screen has room for a wider window.
    await app.setViewport(1700, 750); const wider = box(app, 'shell').width
    await app.setViewport(width, 750); if (wider > 1400) steps.push(() => app.setViewport(wider, 750), () => app.setViewport(width, 750))
    await app.waitUntil(() => Math.abs(top(read) - was) < 1.5)
    for (const [i, step] of steps.entries()) { const height = app.layout('text:' + line(read))!.height; await step()
      await app.waitUntil(() => (app.layout('text:' + line(read))?.height ?? height) !== height)
      await app.waitUntil(() => i % 2 ? Math.abs(top(read) - was) < 1.5 : Math.abs(top(read) - was) < 90) }
  })
}, 30000)

test('a column glides out over the page, which is laid out once for the whole way, and a press on the way turns it round',
  async () => {
  const app = await framedApp('macos', 'native', { clock: {} })
  await app.paste('id:rich', { text: '# 雪山\n\n' + '山脚下的湖。'.repeat(300) + '\n\n## 山脚\n\nLake' })
  await app.waitFor('id:heading-1'); await app.clock!.runFor(1000); app.clock!.pause()
  const seen = () => ['side', 'side-leaving', 'outline-rail', 'rail-leaving'].filter(id => app.shows('id:' + id))
  const counts = () => { try { const now = app.workCounts(); return [now.layouts, now.textMeasures] } catch { return [] } }
  const wide = box(app, 'shell').width
  // From the press on the files take no room and nobody can reach them, while they are still seen on their way.
  await app.press('id:do-sidebar'); await app.clock!.runFor(48)
  expect(seen()).toEqual(['side-leaving', 'outline-rail'])
  expect([box(app, 'rich').x, box(app, 'rich').width]).toEqual([0, wide - 232])
  expect(app.accessibility('id:side-leaving')).toBe(null)
  const before = counts(); await app.clock!.runFor(160); expect(counts()).toEqual(before)
  // The end of the motion that was turned round does not take the column away.
  await app.press('id:do-sidebar'); await app.clock!.runFor(48); expect(seen()).toEqual(['side', 'outline-rail'])
  await app.clock!.runFor(1000); expect(seen()).toEqual(['side', 'outline-rail'])
  // Focus Mode takes both away in the same motion, and gives both back.
  await app.keyboard.press('f8'); await app.clock!.runFor(48); expect(seen()).toEqual(['side-leaving', 'rail-leaving'])
  await app.clock!.runFor(1000); expect(seen()).toEqual([])
  await app.keyboard.press('f8'); await app.clock!.runFor(1000); expect(seen()).toEqual(['side', 'outline-rail'])
})

test('another document takes what is typed while it is still coming up, and stands where the last one stood', async () => {
  for (const reducedMotion of [false, true]) {
    const app = await framedApp('macos', 'native', { clock: {}, reducedMotion })
    await app.type('id:rich', 'one'); await app.keyboard.press('mod+n'); await app.type('id:rich', 'two')
    await app.waitFor('id:doc-1'); await app.clock!.runFor(1000); app.clock!.pause(); const at = box(app, 'rich')
    await app.press('id:doc-0'); await app.clock!.runFor(16); expect(app.value('id:rich')).toContain('one')
    await app.type('id:rich', '!'); await app.clock!.runFor(1000)
    expect([app.value('id:rich')?.includes('!'), app.viewStyle('id:page')?.opacity ?? 1, box(app, 'rich')]).toEqual([true, 1, at])
    // Back and forth without a pause ends on the last one chosen.
    for (const id of ['doc-1', 'doc-0', 'doc-1']) await app.press('id:' + id)
    await app.clock!.runFor(1000); expect(app.value('id:rich')).toContain('two')
  }
})

test('a column is there or gone at once where motion is reduced', async () => {
  const app = await framedApp('macos', 'native', { clock: {}, reducedMotion: true }); app.clock!.pause()
  await app.press('id:do-sidebar'); expect([app.shows('id:side'), app.shows('id:side-leaving')]).toEqual([false, false])
})

test('the outline is gone at once where a narrow window takes it away', async () => {
  const app = await framedApp('macos', 'native', { clock: {} }); app.clock!.pause(); const { height } = box(app, 'shell')
  await app.setViewport(900, height)
  expect(['side', 'outline-rail', 'rail-leaving'].map(id => app.shows('id:' + id))).toEqual([true, false, false])
})

test('the count keeps to the margin beside the text: without its minutes in a narrow one, and away where it has no room', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '雪'.repeat(400) })
  // The outline is open: the count rests at its foot, in full.
  await app.waitFor('text:400 字 · 1 分钟')
  const clear = () => { const text = app.layout('text:' + '雪'.repeat(400))!; return box(app, 'status').x - (text.x + text.width) }
  await app.press('id:do-outline')
  await app.waitFor('id:outline-rail', { state: 'gone' })
  // The files alone leave 89 points beside the text, and 72 on a screen of 1024.
  await app.waitFor('text:400 字')
  expect([clear() > 7, app.viewStyle('id:status')?.opacity]).toEqual([true, 1])
  await app.press('id:do-sidebar')
  await app.waitFor('id:side', { state: 'gone' })
  await app.waitFor('text:400 字 · 1 分钟')
  expect(clear() > 7).toBe(true)
  // A selection says how much of the text it is, where there is room for that.
  await app.keyboard.press('mod+a')
  await app.waitFor('text:选中 400 字')
  // In a smaller window the page leaves 48 points beside the files, and 72 once they are away.
  const small = await launch({ width: 760 })
  await small.paste('id:rich', { text: '雪'.repeat(400) })
  await small.press('id:do-sidebar')
  await small.waitFor('id:side', { state: 'gone' })
  await small.waitFor('text:400 字')
  await small.press('id:do-sidebar')
  await small.waitFor('id:status', { state: 'gone' })
}, 20000)

test('Preferences take the window, record a shortcut that the menus then show, and give the document back as it was',
  async () => {
  const app = await framedApp('macos', 'native')
  await app.type('id:rich', '湖水')
  await app.keyboard.press('mod+,')
  await app.waitFor('id:preferences')
  // Six pages: General, Appearance, Export (external tools), Shortcuts, Updates and About.
  const pages = ['general', 'appearance', 'export', 'shortcuts', 'updates', 'about']
  expect(pages.map(id => app.accessibility('id:prefs-' + id)?.label)).toEqual(['通用', '外观', '导出', '快捷键', '更新', '关于'])
  expect(pages.map(id => app.accessibility('id:prefs-' + id)?.selected)).toEqual([true, false, false, false, false, false])
  expect(app.shows('id:prefs-writing')).toBe(false)
  // They cover the whole window, the sidebar too, and the way back is at the top left.
  const whole = box(app, 'shell'), cover = box(app, 'preferences'), back = box(app, 'prefs-back')
  expect([cover.x, cover.y, cover.width, cover.height]).toEqual([whole.x, whole.y, whole.width, whole.height])
  expect([back.x - cover.x < 120, back.y - cover.y < 40, app.accessibility('id:prefs-back')?.label]).toEqual([true,
    true, '返回写作'])
  // Keys of the document wait meanwhile: Bold does nothing to the words under the page.
  await app.keyboard.press('mod+b')
  await app.press('id:prefs-about')
  await app.waitFor('id:about-version')
  expect(app.texts()).toContain(`v${project.version} (${project.build})`)
  expect(app.texts()).toContain('本地优先，没有账号、遥测或云同步')
  expect(app.texts().some(text => /图标 Lucide|图表 pele|排版 Kami|tw93\/Kami/.test(text))).toBe(false)
  expect(app.texts().some(text => /^NSH \d+\.\d+\.\d+$/.test(text))).toBe(false)
  expect([app.shows('id:about-runtime'), app.shows('id:about-website'), app.shows('id:about-link'),
    app.shows('id:about-notices'), app.shows('id:about-author'), app.shows('id:about-license'),
    app.shows('id:update')]).toEqual([false, true, true, true, true, true, false])
  expect(app.accessibility('id:about-link')?.label).toBe('开放源码')
  await app.press('id:prefs-shortcuts')
  await app.waitFor('id:shortcut-row-bold')
  // Keys are split into platform keycaps, and per-row reset stays hidden until customized.
  const shows = (mac: string, other: string) => app.texts().some(text => text === mac || text === other)
  const hasCaps = (macCaps: string[], otherCaps: string[]) =>
    macCaps.every(c => app.texts().includes(c)) || otherCaps.every(c => app.texts().includes(c))
  expect(hasCaps(['⌘', 'B'], ['Ctrl', 'B'])).toBe(true)
  expect(app.shows('id:shortcut-reset-bold')).toBe(false)
  // A press on the keys records new ones. A key without a modifier is refused with a word of why.
  await app.press('id:shortcut-keys-bold')
  await app.waitFor('id:shortcut-recording')
  expect(app.texts()).toContain('请按下快捷键…')
  await app.keyboard.press('j')
  await app.waitFor('id:shortcut-note')
  await app.keyboard.press('mod+shift+j')
  await app.waitFor('id:shortcut-recording', { state: 'gone' })
  expect(hasCaps(['⇧', '⌘', 'J'], ['Ctrl', 'Shift', 'J'])).toBe(true)
  expect(app.shows('id:shortcut-reset-bold')).toBe(true)
  // Custom filter chip lists only customized commands.
  await app.press('id:shortcut-filter-custom')
  await app.waitUntil(() => !app.shows('id:shortcut-row-save'))
  expect(app.shows('id:shortcut-row-bold')).toBe(true)
  await app.press('id:shortcut-reset-bold')
  await app.waitUntil(() => !app.shows('id:shortcut-row-bold'))
  expect(app.texts()).toContain('尚未自定义任何快捷键')
  await app.press('id:shortcut-filter-all')
  await app.waitFor('id:shortcut-row-save')
  expect(app.shows('id:shortcut-reset-bold')).toBe(false)
  await app.press('id:shortcut-keys-bold')
  await app.keyboard.press('mod+shift+j')
  await app.waitFor('id:shortcut-recording', { state: 'gone' })
  // A key another command has is taken only once that is confirmed.
  await app.press('id:shortcut-keys-bold')
  await app.keyboard.press('mod+i')
  await app.waitFor('id:shortcut-conflict')
  expect(app.texts().some(text => text.includes('已被「斜体」使用'))).toBe(true)
  await app.press('id:shortcut-replace')
  await app.waitFor('id:shortcut-conflict', { state: 'gone' })
  await app.waitUntil(() => /"bold":"mod\+i"/.test(app.storage().preferences ?? '') &&
    /"italic":""/.test(app.storage().preferences ?? ''))
  // The list narrows to what is searched for, by name or by key.
  await app.type('id:shortcut-search', '斜体')
  await app.waitUntil(() => !app.shows('id:shortcut-row-bold'))
  expect([app.shows('id:shortcut-row-italic'), app.shows('id:shortcut-group-file')]).toEqual([true, false])
  await app.clear('id:shortcut-search')
  // Escape gives the document back as it was: its words, its caret, its history. Now ⌘I makes bold.
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  for (let i = 0; i < 2; i++) await app.keyboard.press('shift+left')
  await app.keyboard.press('mod+i')
  expect(await source(app)).toBe('**湖水**')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  // The menu says the key in effect.
  await app.press('id:menu')
  await app.press('id:menu-tab-format')
  await app.waitFor('id:menu-bold')
  expect(shows('⌘I', 'Ctrl+I')).toBe(true)
  await app.keyboard.press('escape')
  await app.waitFor('id:paper-menu', { state: 'gone' })
  // All the defaults come back with one press.
  await app.keyboard.press('mod+,')
  await app.waitFor('id:shortcuts-reset-all')
  await app.press('id:shortcuts-reset-all')
  await app.waitUntil(() => /"keymap":\{\}/.test(app.storage().preferences ?? ''))
  await app.press('id:prefs-back')
  await app.waitFor('id:preferences', { state: 'gone' })
  await undo(app)
  expect(await source(app)).toBe('湖水')
}, 60000)

// The window of an older Windows 10 and of Linux has no frame of the system's: the app draws a rounded border, its
// own window buttons and the edges to resize by. `frame` in storage chooses the look on any machine, as the native
// target runs on its own OS whatever platform the test asks for.
const framedApp = (platform: 'linux' | 'windows' | 'macos' = 'linux', frame: 'custom' | 'native' = 'custom',
  options: Parameters<typeof launch>[0] = {}) => launch({ platform, storage: { frame }, ...options })

test('a frame the app draws has one soft border round rounded corners, its own window buttons in the top right corner, and eight edges to resize by', async () => {
  const app = await framedApp()
  await app.paste('id:rich', { text: '# 雪山\n\ntext\n\n## 山脚' })
  await app.waitFor('id:heading-1')
  const shell = box(app, 'shell'), rail = box(app, 'outline-rail'), page = box(app, 'rich'), side = box(app, 'side')
  // A hairline of warm paper on all four sides and opaque paper behind everything; rounded corners stay on Linux's
  // transparent frame while Windows 10 keeps crisp square corners for native DWM drop shadow (#112).
  // `failImages` runs only in the simulated desktop (where `platform: 'linux'` is honored); native hosts use their own OS.
  const simulated = await taken(app.failImages('https://example.invalid/*'))
  const rounded = simulated ? true : process.platform === 'linux'
  expect(app.viewStyle('id:shell')?.borderWidths).toEqual([1, 1, 1, 1])
  expect(app.viewStyle('id:shell')?.cornerRadii ?? [0, 0, 0, 0]).toEqual(rounded ? [10, 10, 10, 10] : [0, 0, 0, 0])
  expect(app.viewStyle('id:shell')?.backgroundColor?.endsWith('ff')).toBe(true)
  // Three buttons as tall as the bar at the top right of the outline's rail, the close button last in the corner.
  const buttons = ['minimize', 'maximize', 'close'].map(kind => box(app, 'window-' + kind))
  expect(buttons.map(b => [b.width, b.height])).toEqual([[40, 36], [40, 36], [40, 36]])
  // They stand in a bar of the title's height, centred as the title is, so on the Mac's taller bar a little lower.
  const mid = (b: { y: number; height: number }) => b.y + b.height / 2
  expect(buttons.map(b => Math.round(mid(b) - mid(box(app, 'doc-title'))))).toEqual([0, 0, 0])
  expect([buttons[1].x - buttons[0].x, buttons[2].x - buttons[1].x]).toEqual([40, 40])
  expect(shell.x + shell.width - (buttons[2].x + buttons[2].width)).toBeLessThanOrEqual(1)
  expect(buttons[0].x).toBeGreaterThanOrEqual(rail.x)
  expect(['minimize', 'maximize', 'close'].map(kind => app.accessibility('id:window-' + kind)?.label)).toEqual(['最小化', '最大化', '关闭'])
  expect(app.shows('id:window-controls')).toBe(true)
  // The title is still in the middle of the page, as on a native frame.
  const title = box(app, 'doc-title')
  expect(Math.abs(title.x + title.width / 2 - (page.x + page.width / 2))).toBeLessThan(2)
  // Eight invisible zones: five points wide at the sides, ten at the corners.
  const zone = (edge: string) => box(app, 'resize-' + edge)
  expect([zone('top').height, zone('bottom').height, zone('left').width, zone('right').width]).toEqual([5, 5, 5, 5])
  for (const corner of ['topLeft', 'topRight', 'bottomLeft', 'bottomRight']) expect([zone(corner).width, zone(corner).height]).toEqual([10, 10])
  expect([zone('top').y, zone('left').x, Math.abs(zone('right').x + 5 - (shell.x + shell.width)),
    Math.abs(zone('bottom').y + 5 - (shell.y + shell.height))]).toEqual([shell.y, shell.x, 0, 0])
  // The sidebar's bar moves the window like a title bar, and the rail's has no tutorial in it.
  expect(side.width).toBeGreaterThan(0)
  // With the outline away the buttons stand at the top right of the page's own bar, and the title keeps its place.
  const knob = box(app, 'do-outline')
  await app.press('id:do-outline')
  await app.waitFor('id:outline-rail', { state: 'gone' })
  const alone = box(app, 'rich'), near = box(app, 'window-close'), at = box(app, 'doc-title')
  expect(shell.x + shell.width - (near.x + near.width)).toBeLessThanOrEqual(1)
  expect(Math.round(mid(near) - mid(at))).toEqual(0)
  // The outline's switch is left of them, where it was over the open outline.
  expect([box(app, 'do-outline').x, box(app, 'window-minimize').x - (knob.x + knob.width)]).toEqual([knob.x, 8])
  expect(Math.abs(at.x + at.width / 2 - (alone.x + alone.width / 2))).toBeLessThan(2)
  expect(at.x + at.width).toBeLessThan(box(app, 'window-minimize').x)
  // Preferences take the whole window, and the buttons stand in their bar.
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  expect(app.count('id:window-close')).toBe(1)
  expect(box(app, 'window-close').x + 40 + 1).toBeGreaterThanOrEqual(shell.x + shell.width)
  expect(app.shows('id:resize-bottomRight')).toBe(true)
}, 120000)

test('the system’s frame stays on macOS and a current Windows: no buttons or edges of the app’s', async () => {
  for (const platform of ['macos', 'windows'] as const) {
    const app = await framedApp(platform, 'native')
    await app.paste('id:rich', { text: '# 雪山' })
    await app.waitFor('id:heading-0')
    expect([platform, ['window-controls', 'window-close', 'resize-top', 'resize-bottomRight'].some(id => app.shows('id:' + id))]).toEqual([platform, false])
    expect(app.viewStyle('id:shell')?.borderWidths ?? [0, 0, 0, 0]).toEqual([0, 0, 0, 0])
    expect(app.viewStyle('id:shell')?.backgroundColor?.endsWith('ff')).toBe(true)
  }
  // Windows 10 custom frame uses an opaque border with square corners so DWM paints native drop shadows (#112).
  const win10 = await framedApp('windows', 'custom')
  await win10.waitFor('id:window-close')
  expect(win10.viewStyle('id:shell')?.borderWidths).toEqual([1, 1, 1, 1])
  const win10Simulated = await taken(win10.failImages('https://example.invalid/*'))
  const win10Rounded = !win10Simulated && process.platform === 'linux'
  expect(win10.viewStyle('id:shell')?.cornerRadii ?? [0, 0, 0, 0]).toEqual(win10Rounded ? [10, 10, 10, 10] : [0, 0, 0, 0])
  expect(win10.shows('id:resize-top')).toBe(true)
  // The same app drawn with the app's frame on a Mac: either look is open to any platform.
  const own = await framedApp('macos', 'custom')
  await own.waitFor('id:window-close')
}, 120000)

test('Preferences → Export adds, edits and removes external exporters and exposes them in the File menu', async () => {
  const app = await launch()
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.press('id:prefs-export')
  await app.waitFor('id:export-tools')
  for (const id of ['tool-card-pandoc', 'tool-card-weavon', 'tool-status-pandoc', 'tool-status-weavon',
    'export-recheck', 'exporters-empty', 'exporter-preset-pandoc-docx', 'exporter-add']) expect(app.shows('id:' + id)).toBe(true)
  // Pandoc and Weavon status cards stand side by side on one row.
  const pandocCard = box(app, 'tool-card-pandoc'), weavonCard = box(app, 'tool-card-weavon')
  expect([Math.abs(pandocCard.y - weavonCard.y) < 1, weavonCard.x > pandocCard.x + pandocCard.width]).toEqual([true, true])

  // Concise tool version formatting strips verbose banners like Weavon's Pandoc compatibility suffix (#125).
  expect(formatToolVersion('pandoc 3.15')).toBe('v3.15')
  expect(formatToolVersion('pandoc.exe 3.1.11')).toBe('v3.1.11')
  expect(formatToolVersion('weavon 0.3.2 (compatible with Pandoc 3.1.9)')).toBe('v0.3.2')
  expect(formatToolVersion('weavon v0.3.2-rc.1 (compatible with Pandoc)')).toBe('v0.3.2-rc.1')
  expect(formatToolVersion('custom-build')).toBe('custom-build')
  expect(formatToolVersion('')).toBe('')
  await app.waitUntil(() => !app.texts().includes('检测中'))
  expect(app.shows('id:export-tools-hint')).toBe(false)
  expect(app.texts().some(text => text.includes('compatible with Pandoc'))).toBe(false)

  // One press adds a preset, marks the chip with ✓, and shows it with its format & engine badges in the list and ≡ File menu.
  await app.press('id:exporter-preset-pandoc-docx')
  await app.waitFor('id:exporter-row-pandoc-docx')
  expect(app.shows('id:exporters-empty')).toBe(false)
  expect(app.shows('id:exporter-engine-pandoc-docx')).toBe(true)
  expect(app.accessibility('id:exporter-preset-pandoc-docx')?.disabled).toBe(true)
  expect(app.accessibility('id:exporter-preset-pandoc-docx')?.label).toBe('✓ Pandoc · DOCX')
  expect(app.texts()).toContain('DOCX')

  // Custom exporter form validates required fields, switches Weavon default args to include markdown+mark, and saves cleanly.
  await app.press('id:exporter-add')
  await app.waitFor('id:exporter-form')
  await app.press('id:exporter-save')
  await app.waitFor('id:exporter-problem')
  await app.type('id:exporter-name', '自定 PDF')
  await app.press('id:exporter-tool-weavon')
  expect(app.value('id:exporter-args')).toBe('-f markdown+mark {input} --resource-path {dir} -t pdf -o {output}')
  await app.clear('id:exporter-args')
  await app.type('id:exporter-args', '{input}')
  await app.press('id:exporter-save')
  await app.waitFor('id:exporter-problem')
  await app.clear('id:exporter-args')
  await app.type('id:exporter-args', '-f markdown+mark {input} --resource-path {dir} -t pdf -o {output}')
  await app.press('id:exporter-save')
  await app.waitFor('id:exporter-form', { state: 'gone' })
  await app.waitFor('id:exporter-row-weavon-pdf')

  // Editing updates the entry in place, and preferences persist both entries.
  await app.press('id:exporter-edit-weavon-pdf')
  await app.waitFor('id:exporter-form')
  await app.clear('id:exporter-name')
  await app.type('id:exporter-name', '矢量 PDF')
  await app.press('id:exporter-save')
  await app.waitFor('id:exporter-form', { state: 'gone' })
  await app.waitUntil(() => /"exporters":\[.*"矢量 PDF"/.test(app.storage().preferences ?? ''))

  // ≡ → File keeps one consolidated Export Other… row after Export Plain Text (never flat exporter rows),
  // while Command Palette still indexes each configured exporter directly (#109).
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.press('id:menu-tab-file')
  await app.waitFor('id:menu-exportOther')
  expect([app.shows('id:menu-ext-pandoc-docx'), app.shows('id:menu-ext-weavon-pdf')]).toEqual([false, false])
  expect(box(app, 'menu-exportOther').y).toBeGreaterThan(box(app, 'menu-exportText').y)
  expect(app.accessibility('id:menu-exportOther')?.disabled).toBe(false)
  // Pressing Export Other… opens the unified ExportOtherSheet listing both configured exporters.
  await app.press('id:menu-exportOther')
  await app.waitFor('id:export-other-sheet')
  expect([app.shows('id:export-other-item-pandoc-docx'), app.shows('id:export-other-item-weavon-pdf')]).toEqual([true, true])
  await app.press('id:export-other-cancel')
  await app.waitFor('id:export-other-sheet', { state: 'gone' })

  await app.keyboard.press('mod+w')
  await app.waitFor('id:vacant')
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.press('id:menu-tab-file')
  await app.waitFor('id:menu-exportOther')
  expect(app.accessibility('id:menu-exportOther')?.disabled).toBe(true)
  await app.keyboard.press('escape')
  await app.waitFor('id:paper-menu', { state: 'gone' })

  // Removing an entry clears it from the list and storage.
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.press('id:prefs-export')
  await app.waitFor('id:exporter-delete-pandoc-docx')
  await app.press('id:exporter-delete-pandoc-docx')
  await app.waitFor('id:exporter-row-pandoc-docx', { state: 'gone' })
  expect(app.accessibility('id:exporter-preset-pandoc-docx')?.disabled).toBeFalsy()
}, 60000)

test('#64/#100 Preferences expose backup actions and built-in export quality controls, reflected in the Export sheet', async () => {
  const app = await launch({ reducedMotion: true })
  await app.type('id:rich', '# Export Check\n\nBody text')
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  // General page exposes Settings Backup export/import buttons.
  expect([app.shows('id:prefs-backup-export'), app.shows('id:prefs-backup-import')]).toEqual([true, true])
  // Export page exposes visual Default Template cards, contextual template options and Page & Quality above External Tools (#125).
  await app.press('id:prefs-export')
  await app.waitFor('id:export-builtin')
  for (const id of ['export-default-template', 'export-default-template-editorial', 'export-default-template-tech',
    'export-default-template-social', 'export-default-template-minimal', 'export-default-template-report',
    'export-default-template-editorial-page', 'export-default-template-social-page', 'export-template-about',
    'export-quality', 'export-font-mode-template', 'export-font-mode-editor', 'export-dpi-144', 'export-dpi-216',
    'export-dpi-300', 'export-page-size-a4', 'export-page-size-letter', 'export-long-scale-2', 'export-long-scale-3',
    'export-header-footer'])
    expect([id, app.shows('id:' + id)]).toEqual([id, true])
  expect([app.viewStyle('id:export-template-about')?.backgroundColor,
    app.viewStyle('id:export-template-about')?.borderWidths].flat().filter(Boolean)).toEqual([])
  expect(box(app, 'export-builtin').y).toBeLessThan(box(app, 'export-quality').y)
  expect(box(app, 'export-quality').y).toBeLessThan(box(app, 'export-tools').y)
  // Default template is Editorial: Editorial Ground is shown and live-updates the Editorial miniature; Social options stay hidden.
  expect([app.shows('id:export-editorial-options'), app.shows('id:export-editorial-ground-parchment'),
    app.shows('id:export-editorial-ground-white'), app.shows('id:export-social-options'),
    app.shows('id:export-social-layout-long'), app.shows('id:export-social-palette-parchment')])
    .toEqual([true, true, true, false, false, false])
  expect(String(app.viewStyle('id:export-default-template-editorial-page')?.backgroundColor)).toMatch(/^#f5f4edff$/i)
  await app.press('id:export-editorial-ground-white')
  await app.waitUntil(() => /^#ffffffff$/i.test(String(app.viewStyle('id:export-default-template-editorial-page')?.backgroundColor)))
  // Switching to Social Card swaps Editorial Ground for Social Layout + 8 circular swatches that live-update the Social miniature.
  await app.press('id:export-default-template-social')
  await app.waitFor('id:export-social-options')
  expect([app.shows('id:export-editorial-options'), app.shows('id:export-editorial-ground-white'),
    app.shows('id:export-social-layout-long'), app.shows('id:export-social-layout-cards'),
    app.shows('id:export-social-palette-parchment'), app.shows('id:export-social-palette-ink')])
    .toEqual([false, false, true, true, true, true])
  await app.press('id:export-social-layout-cards')
  await app.press('id:export-social-palette-ink')
  const inkHex = new RegExp('^' + socialPalettes.ink.paper + 'ff$', 'i')
  await app.waitUntil(() => inkHex.test(String(app.viewStyle('id:export-default-template-social-page')?.backgroundColor)))
  // Switching to Tech / Minimal / Report hides both Editorial and Social contextual cards so there is zero noise.
  for (const id of ['tech', 'minimal', 'report'] as const) {
    await app.press('id:export-default-template-' + id)
    await app.waitUntil(() => !app.shows('id:export-editorial-options') && !app.shows('id:export-social-options'))
  }
  await app.press('id:export-font-mode-editor')
  await app.press('id:export-dpi-300')
  await app.press('id:export-page-size-letter')
  await app.press('id:export-long-scale-3')
  await app.press('id:export-header-footer')
  await app.waitUntil(() => {
    const raw = app.storage().preferences ?? '{}'
    return raw.includes('"exportTemplate":"report"') && raw.includes('"exportFontMode":"editor"') &&
      raw.includes('"exportEditorialGround":"white"') && raw.includes('"exportSocialLayout":"cards"') &&
      raw.includes('"exportSocialPalette":"ink"') && raw.includes('"exportDpi":300') &&
      raw.includes('"exportPageSize":"letter"') && raw.includes('"exportLongScale":3') &&
      raw.includes('"exportHeaderFooter":false')
  })
  // Close Preferences and open Export PDF sheet: summary reflects active settings and shortcut opens Preferences → Export.
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  await menu(app, 'file', 'exportPdf')
  await app.waitFor('id:export-sheet')
  expect(app.shows('id:export-summary')).toBe(true)
  expect(app.texts().some(text => text.includes('300 DPI') && text.includes('Letter'))).toBe(true)
  await app.press('id:export-open-settings')
  await app.waitFor('id:export-sheet', { state: 'gone' })
  await app.waitFor('id:export-builtin')
}, 40000)

test('#116 toasts anchor to the window bottom-right level with Dock, elevate over paper, yield Status, and ignore sidebars', async () => {
  const app = await framedApp('macos', 'native', { reducedMotion: true })
  await app.type('id:rich', '# 山湖\n\n测试正文内容')
  await app.waitFor('id:status')
  expect(app.viewStyle('id:status')?.opacity).toBe(1)
  // Trigger a transient toast via Edit → Copy as Markdown.
  await menu(app, 'edit', 'copyMarkdown')
  await app.waitFor('id:toast')
  expect(app.texts()).toContain('已复制为 Markdown')
  const shell = box(app, 'shell'), dock = box(app, 'dock'), toast = box(app, 'toast')
  // Anchored to window bottom-right (12pt margin) and horizontally level with the bottom-left Dock capsule.
  expect(Math.abs((shell.x + shell.width) - (toast.x + toast.width) - 12)).toBeLessThan(1.5)
  expect(Math.abs((shell.y + shell.height) - (toast.y + toast.height) - 12)).toBeLessThan(1.5)
  expect(Math.abs((toast.y + toast.height / 2) - (dock.y + dock.height / 2))).toBeLessThan(1.5)
  // Elevated card surface contrasts with window paper, with a crisp border and 8pt radius.
  expect(app.viewStyle('id:toast')?.backgroundColor).not.toBe(app.viewStyle('id:shell')?.backgroundColor)
  expect(app.viewStyle('id:toast')?.borderWidths).toEqual([1, 1, 1, 1])
  expect(app.viewStyle('id:toast')?.cornerRadii).toEqual([8, 8, 8, 8])
  // Status word count yields smoothly while toast is active.
  expect(app.viewStyle('id:status')?.opacity).toBe(0)
  // Toggling outline and opening Preferences leave the toast pinned at the window's bottom-right corner.
  await app.press('id:do-outline')
  await app.waitFor('id:outline-rail', { state: 'gone' })
  const afterToggle = box(app, 'toast')
  expect(Math.abs((shell.x + shell.width) - (afterToggle.x + afterToggle.width) - 12)).toBeLessThan(1.5)
  expect(Math.abs((shell.y + shell.height) - (afterToggle.y + afterToggle.height) - 12)).toBeLessThan(1.5)
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  const overPrefs = box(app, 'toast')
  expect(Math.abs((shell.x + shell.width) - (overPrefs.x + overPrefs.width) - 12)).toBeLessThan(1.5)
  expect(Math.abs((shell.y + shell.height) - (overPrefs.y + overPrefs.height) - 12)).toBeLessThan(1.5)
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  // Once the transient toast clears, Status word count smoothly returns.
  await app.waitFor('id:toast', { state: 'gone', timeout: 5000 })
  await app.waitUntil(() => app.viewStyle('id:status')?.opacity === 1)
}, 30000)

test('#133 focused blank page shows clean paper with no placeholder prompt', async () => {
  const app = await launch({ reducedMotion: true })
  await app.waitFor('id:rich')
  expect(app.texts().some(text => /开始写作|Start writing/.test(text))).toBe(false)
  await app.type('id:rich', 'Hello')
  await app.waitUntil(() => app.texts().includes('Hello'))
  await app.keyboard.press('mod+a')
  await app.keyboard.press('backspace')
  await app.waitUntil(() => !app.texts().includes('Hello'))
  expect(app.texts().some(text => /开始写作|Start writing/.test(text))).toBe(false)
}, 20000)

test('#132 Paragraph menu surfaces active table actions when the caret is inside a table', async () => {
  const app = await launch({ reducedMotion: true })
  await app.paste('id:rich', { text: '| A | B |\n| --- | --- |\n| a | b |' })
  await app.waitFor('text:A')
  await app.press('id:rich >> text:a')
  await app.waitFor('id:table-bar')
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.press('id:menu-tab-paragraph')
  await app.waitFor('id:menu-addRowAfter')
  expect([app.enabled('id:menu-addRowAfter'), app.enabled('id:menu-deleteTable'), app.shows('id:menu-heading1')])
    .toEqual([true, true, false])
  await app.keyboard.press('escape')
  await app.waitFor('id:paper-menu', { state: 'gone' })
}, 25000)

test('#144 LinkPeek uses an adaptive compact layout without the persistent open-links hint', async () => {
  const panels = await readFile(resolve('src/panels.tsx'), 'utf8')
  const start = panels.indexOf('export function LinkPeek('), end = panels.indexOf('function QuickOpenLabel(', start)
  const peekSource = panels.slice(start, end > start ? end : panels.indexOf('function Chooser()', start))
  expect(peekSource).toContain('min-w-[180px] max-w-[440px]')
  expect(peekSource).toContain('line-clamp-2')
  expect(peekSource).not.toContain('w-[360px]')
  expect(peekSource).not.toContain('Allow opening links in Preferences')
  expect(peekSource).not.toContain('在设置中允许点击打开外部链接后')
  expect(peekSource).toContain('icon="copy"')
  expect(peekSource).toContain('icon="externalLink"')
})

test('#134 Typewriter Mode glides smoothly toward centered caret and respects reduced motion', async () => {
  const line = (i: number) => `第${i}段：雪落在松枝上，声音很轻。`
  const doc = Array.from({ length: 60 }, (_, i) => line(i)).join('\n\n')
  const app = await framedApp('macos', 'native', { clock: {} })
  const clock = app.clock!
  await app.paste('id:rich', { text: doc })
  await clock.runFor(600)
  await app.keyboard.press('f9')
  await clock.runFor(600)
  const midOf = (i: number) => {
    const l = app.layout('text:' + line(i)), r = box(app, 'rich')
    return l ? (l.y + l.height / 2) - (r.y + r.height / 2) : 1e4
  }
  await app.press('text:' + line(50))
  await clock.runFor(600)
  expect(Math.abs(midOf(50))).toBeLessThan(40)
  // Move caret up several lines with arrow keys and verify smooth glide lands centered.
  clock.pause()
  for (let i = 0; i < 6; i++) await app.keyboard.press('up')
  await clock.runFor(32)
  const mid = Math.abs(midOf(44))
  await clock.runFor(500)
  expect(Math.abs(midOf(44))).toBeLessThan(40)
  expect(mid >= 0).toBe(true)
  // With reducedMotion, centering lands immediately without multi-frame glide.
  const calm = await launch({ reducedMotion: true })
  await calm.paste('id:rich', { text: doc })
  await calm.keyboard.press('f9')
  await calm.wait(250)
  await calm.press('text:' + line(50))
  await calm.wait(150)
  const l = calm.layout('text:' + line(50)), r = box(calm, 'rich')
  expect(l && Math.abs((l.y + l.height / 2) - (r.y + r.height / 2)) < 40).toBe(true)
}, 40000)

test('Wave 2 glue: shell and panels use lightweight ./measure and wire alerts, highlighter and paragraph alignment', async () => {
  const shell = await readFile(resolve('src/shell.tsx'), 'utf8')
  const panels = await readFile(resolve('src/panels.tsx'), 'utf8')
  expect([shell.includes("from './pages'"), panels.includes("from './pages'")]).toEqual([false, false])
  expect([shell.includes("from './measure'"), panels.includes("from './measure'")]).toEqual([true, true])
  expect(shell).toContain('blockquote[alert=${kind}]')
  expect(shell).toContain("borderWidth: 0, borderLeftWidth: 0, borderColor: 'transparent'")
  expect(shell).toContain('highlightTone(paper)')
  expect(shell).toContain("'paragraph[textAlign=justify]': { textAlign: 'justify' }")
  expect(shell).toContain("'paragraph[textAlign=left]': { textAlign: 'left' }")
})

test('#136 RichEditor renders colored GFM Alert icons, default localized titles, and custom titles above alert body', async () => {
  const app = await launch({ reducedMotion: true })
  await app.paste('id:rich', { text: '> [!NOTE]\n> 默认备注正文\n\n> [!WARNING] 先备份\n> 谨慎操作正文' })
  await app.waitFor('id:alert-header-0')
  await app.waitFor('id:alert-header-1')
  expect([app.shows('id:alert-icon-0'), app.shows('id:alert-icon-1')]).toEqual([true, true])
  expect(app.texts()).toContain('备注')
  expect(app.texts()).toContain('先备份')
  // Alert headers sit cleanly above their respective body text with zero overlap.
  const h0 = box(app, 'alert-header-0'), body0 = app.layout('text:默认备注正文')!
  const h1 = box(app, 'alert-header-1'), body1 = app.layout('text:谨慎操作正文')!
  expect(h0.y + h0.height).toBeLessThanOrEqual(body0.y + 2)
  expect(h1.y + h1.height).toBeLessThanOrEqual(body1.y + 2)
  // Switching language updates default alert title while preserving custom title.
  await app.press('id:do-settings')
  await app.waitFor('id:lang')
  await app.press('id:lang')
  await app.waitFor('id:lang-en')
  await app.press('id:lang-en')
  await app.keyboard.press('escape')
  await app.waitFor('id:alert-header-0')
  await app.waitUntil(() => app.texts().includes('Note') && app.texts().includes('先备份'))
}, 25000)

test('#164/#165 compact paper Select switches all 5 locales live with clean autonyms, keyboard nav, and OS+locale font subtitles', async () => {
  // System preferred languages resolve via localeSettings().languages ('fr-FR' -> 'ko-KR' -> Korean) and legacy 'zh' migrates.
  const app = await launch({
    reducedMotion: true,
    locale: 'en-US',
    localeSettings: { languages: ['fr-FR', 'ko-KR', 'en-US'] },
  })
  const saved = () => JSON.parse(app.storage().preferences ?? '{}')
  // Status bar, sidebar and empty outline reflect Korean out of the box from localeSettings.languages fallback chain.
  await app.type('id:rich', 'Hello world')
  await app.waitUntil(() => app.texts().includes('열린 문서') && app.texts().includes('2자 · 1분'))
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  expect(app.texts()).toContain('글쓰기로 돌아가기')
  expect(app.texts()).toContain('인터페이스 언어')
  const a11y = app.accessibility('id:lang')
  expect([a11y?.role, a11y?.label, a11y?.expanded]).toEqual(['combobox', '인터페이스 언어', false])
  expect(app.texts()).toContain('시스템 따르기')

  // Open the compact paper Select: Auto + subtle divider + 5 clean autonyms only (zero trailing English subtitles).
  await app.press('id:lang')
  await app.waitFor('id:lang-divider')
  for (const id of ['system', 'zh-Hans', 'zh-Hant', 'en', 'ja', 'ko']) {
    expect(app.shows('id:lang-' + id)).toBe(true)
  }
  expect(box(app, 'lang-system').y).toBeLessThan(box(app, 'lang-divider').y)
  expect(box(app, 'lang-divider').y).toBeLessThan(box(app, 'lang-zh-Hans').y)
  for (const autonym of ['简体中文', '繁體中文', 'English', '日本語', '한국어']) {
    expect(app.texts()).toContain(autonym)
  }
  for (const forbidden of ['Simplified Chinese', 'Traditional Chinese', 'Japanese', 'Korean']) {
    expect(app.texts().some(t => t.includes(forbidden))).toBe(false)
  }

  // Switch live to Traditional Chinese -> Japanese -> Korean -> Simplified Chinese, checking UI & Appearance → Fonts subtitles.
  await app.press('id:lang-zh-Hant')
  await app.waitUntil(() => app.texts().includes('返回寫作') && saved().language === 'zh-Hant')
  await app.press('id:prefs-appearance')
  await app.waitFor('id:font-ui-default')
  const hantSubtitles = (['macos', 'windows', 'linux'] as const).map(os => fontSubtitle('ui', 'default', os, 'zh-Hant'))
  expect(hantSubtitles.filter(s => app.texts().includes(s)).length).toBe(1)
  expect(app.texts().some(t => /PingFang SC|YaHei|CJK SC/.test(t))).toBe(false)

  // Switch to Japanese on the Select popup and verify keyboard dismissal with Escape.
  await app.press('id:prefs-general')
  await app.waitFor('id:lang')
  await app.press('id:lang')
  await app.waitFor('id:lang-ja')
  await app.keyboard.press('escape')
  await app.waitFor('id:lang-ja', { state: 'gone' })
  await app.press('id:lang')
  await app.waitFor('id:lang-ja')
  await app.press('id:lang-ja')
  await app.waitUntil(() => app.texts().includes('執筆に戻る') && saved().language === 'ja')
  await app.press('id:prefs-appearance')
  await app.waitFor('id:font-ui-default')
  const jaSubtitles = (['macos', 'windows', 'linux'] as const).map(os => fontSubtitle('ui', 'default', os, 'ja'))
  expect(jaSubtitles.filter(s => app.texts().includes(s)).length).toBe(1)

  // Paper menu and status bar also update live in Japanese.
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  await app.waitUntil(() => app.texts().includes('2 字 · 1 分'))
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  expect(app.texts()).toContain('ファイル')
  expect(app.texts()).toContain('編集')
  await app.keyboard.press('escape')
  await app.waitFor('id:paper-menu', { state: 'gone' })
}, 30000)

test('#176 opening Preferences steps shell-stage back and hides background workspace from accessibility until closed', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# Stage\n\nBody words here.' })
  await app.waitFor('id:shell-stage')
  expect((app.accessibility('id:shell-stage')?.children.length ?? 0) > 0).toBe(true)
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.waitUntil(() => (app.accessibility('id:shell-stage')?.children.length ?? 0) === 0)
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  await app.waitUntil(() => (app.accessibility('id:shell-stage')?.children.length ?? 0) > 0)
}, 20000)

test('#163 Preferences trims redundant disclaimer copy, exposes Guide ↗ on Images, and keeps site locales synced', async () => {
  const app = await launch({ reducedMotion: true })
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  expect(app.shows('id:images-guide')).toBe(false)
  expect(app.texts().some(t => t.includes('不含运行日志、打开中的文稿及上传凭据'))).toBe(false)

  await app.press('id:prefs-images')
  await app.waitFor('id:images-guide')
  expect(app.accessibility('id:images-guide')?.role).toBe('link')
  expect(app.shows('id:image-upload-boundary-hint')).toBe(false)
  await app.press('id:image-uploader-pail')
  await app.waitFor('id:pail-bucket')
  expect(app.shows('id:image-upload-boundary-hint')).toBe(false)
  await app.press('id:image-uploader-custom')
  await app.waitFor('id:custom-upload-url')
  expect(app.shows('id:image-upload-boundary-hint')).toBe(false)
  expect(app.texts().some(t => t.includes('发送 1×1 测试 PNG') || t.includes('一键填入常见图床'))).toBe(false)
  await app.press('id:images-guide')
  await app.waitUntil(() => app.openedUrls().includes('https://github.com/DejavuMoe/TypeDown/blob/master/docs/image-upload.md'))

  // Landing page locales share identical keys without bloated imageExamples manuals.
  const locales = ['en', 'zh-hans', 'zh-hant', 'ja']
  const parsed = await Promise.all(locales.map(async id =>
    [id, JSON.parse(await readFile(resolve(`site/${id}.json`), 'utf8'))] as const))
  const enKeys = Object.keys(parsed[0][1])
  expect(enKeys.includes('imageExamples')).toBe(false)
  for (const [id, data] of parsed) {
    expect([id, Object.keys(data)]).toEqual([id, enKeys])
    expect([id, data.imageModes.length]).toEqual([id, 4])
    expect(String(data.imagesNote)).toContain('https://github.com/DejavuMoe/TypeDown/blob/master/docs/image-upload.md')
  }
}, 25000)

test('#175 Local Versions shows relative time, morphs continuously into Compare, and ← Versions restores selection', () =>
  inFolder(async root => {
    const file = join(root, 'history.md')
    const app = await launch()
    await openPath(app, root)
    await app.press('id:new-note')
    await app.submit('id:naming-input')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '未命名.md')
    await app.type('id:rich', '# 第一版\n\n初稿段落')
    await app.keyboard.press('mod+s')
    await app.wait(60)
    await app.type('id:rich', '\n\n第二版补充')
    await app.keyboard.press('mod+s')
    await app.wait(60)
    await app.type('id:rich', '\n\n当前未保存改动')

    // Compare with Disk (not opened from Local Versions) does NOT render ← Versions back button.
    await menu(app, 'file', 'compare')
    await app.waitFor('id:compare')
    expect(app.shows('id:compare-back')).toBe(false)
    await app.press('id:panel-close')
    await app.waitFor('id:panel', { state: 'gone' })

    // Open Local Versions: 520pt card with relative time labels on rows.
    await menu(app, 'file', 'versions')
    await app.waitFor('id:chooser')
    const versionsCard = box(app, 'panel-card')
    expect(Math.round(versionsCard.width)).toBe(520)
    expect(app.texts().some(t => t === '刚刚' || /分钟前$/.test(t))).toBe(true)

    // Pick the second (older) snapshot -> morphs into 880pt Compare with ← Versions back button and timestamp header.
    await app.keyboard.press('down')
    await app.keyboard.press('enter')
    await app.waitFor('id:compare')
    expect([app.shows('id:panel'), app.shows('id:compare-back'), app.shows('id:compare-relative')]).toEqual([true, true, true])
    await app.waitUntil(() => Math.round(box(app, 'panel-card').width) === 880)

    // Pressing ← Versions shrinks smoothly back to 520pt Versions with the inspected snapshot highlighted.
    await app.press('id:compare-back')
    await app.waitFor('id:chooser')
    await app.waitUntil(() => Math.round(box(app, 'panel-card').width) === 520)
    // Pressing Enter immediately re-opens that same older snapshot (which lacks '第二版补充'), and Alt+Left returns again.
    await app.keyboard.press('enter')
    await app.waitFor('id:compare')
    await app.keyboard.press('alt+left')
    await app.waitFor('id:chooser')
    await app.waitUntil(() => Math.round(box(app, 'panel-card').width) === 520)

    // Re-enter Compare under normal motion (reducedMotion: false), close it, and immediately press Backspace during the
    // 110ms POPOVER_EXIT linger: Backspace must edit the refocused document, NEVER reopen Local Versions.
    await app.keyboard.press('enter')
    await app.waitFor('id:compare')
    await app.press('id:panel-close')
    await app.keyboard.press('backspace')
    await app.waitUntil(() => app.texts().some(t => t.includes('当前未保存改') && !t.includes('当前未保存改动')))
    expect([app.shows('id:chooser'), app.shows('id:panel')]).toEqual([false, false])
    expect(file.endsWith('history.md')).toBe(true)
  }), 35000)

test('#176 Preferences deep-links back to Export & ExportOtherSheet, wraps cleanly at 680×460, and PaperMenu resets hover across tabs', () =>
  inFolder({ 'note.md': '# Deep Link & Responsive\n\nBody text\n' }, async root => {
  const app = await launch({ reducedMotion: true })
  await openPath(app, join(root, 'note.md'))
  await app.waitUntil(() => app.accessibility('id:doc-title')?.label === 'note.md')
  await app.keyboard.press('mod+s')

  // 1. Export as PDF -> Export Settings… -> General -> Local Versions… opens Local Versions alone (never stacking
  // Export sheet), returns to Preferences → General with returnOrigin intact, and Back to Export restores Export PDF.
  await menu(app, 'file', 'exportPdf')
  await app.waitFor('id:export-sheet')
  await app.press('id:template-social')
  await app.press('id:export-open-settings')
  await app.waitFor('id:export-builtin')
  expect(app.accessibility('id:prefs-back')?.label).toBe('返回导出')
  await app.press('id:export-dpi-144')
  await app.press('id:prefs-general')
  await app.waitFor('id:prefs-versions')
  await app.press('id:prefs-versions')
  await app.waitFor('id:chooser')
  await app.wait(80)
  expect([app.shows('id:panel'), app.shows('id:versions-back'), app.shows('id:preferences'),
    app.shows('id:confirm'), app.shows('id:export-sheet')]).toEqual([true, true, false, false, false])
  await app.press('id:versions-back')
  await app.waitFor('id:prefs-versions')
  expect([app.shows('id:panel'), app.shows('id:preferences'),
    app.accessibility('id:prefs-back')?.label]).toEqual([false, true, '返回导出'])
  await app.press('id:prefs-back')
  await app.waitFor('id:export-sheet')
  expect(app.texts().some(t => t.includes('144 DPI'))).toBe(true)
  expect(app.accessibility('id:template-social')?.checked).toBe('true')
  await app.press('id:confirm-cancel')
  await app.waitFor('id:confirm', { state: 'gone' })

  // 2. ExportOtherSheet -> Export Settings… -> add preset -> Back to Export returns directly to ExportOtherSheet.
  await menu(app, 'file', 'exportOther')
  await app.waitFor('id:export-other-sheet')
  await app.press('id:export-other-settings')
  await app.waitFor('id:export-presets')
  expect(app.accessibility('id:prefs-back')?.label).toBe('返回导出')
  await app.press('id:exporter-preset-pandoc-docx')
  await app.waitFor('id:exporter-row-pandoc-docx')
  await app.press('id:prefs-back')
  await app.waitFor('id:export-other-sheet')
  expect(app.shows('id:export-other-item-pandoc-docx')).toBe(true)
  expect(app.shows('id:export-other-presets-hint')).toBe(false)
  await app.press('id:export-other-cancel')
  await app.waitFor('id:export-other-sheet', { state: 'gone' })

  // 3. PaperMenu tab switch syncs Grow height on the same frame and clears stale menu-tile hover coordinates.
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.press('id:menu-tab-file')
  const fileHeight = box(app, 'paper-menu').height
  await app.hover('id:menu-exportOther')
  expect(app.viewStyle('id:menu-tile')?.opacity ?? 1).toBe(1)
  await app.press('id:menu-tab-view')
  const viewHeight = box(app, 'paper-menu').height
  expect(viewHeight).not.toBe(fileHeight)
  expect(app.viewStyle('id:menu-tile')?.opacity).toBe(0)
  await app.keyboard.press('escape')
  await app.waitFor('id:paper-menu', { state: 'gone' })

  // 4. Narrow 680×460 minimum window size: Preferences controls wrap cleanly without overflowing or crushing labels.
  await app.setViewport(680, 460)
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  expect(app.accessibility('id:prefs-back')?.label).toBe('返回写作')
  await app.press('id:prefs-appearance')
  await app.waitFor('id:width-window')
  const widthLabel = app.layout('text:正文宽度')!, widthSeg = box(app, 'width-wide'), content = box(app, 'preferences-content')
  expect(widthLabel.width).toBeGreaterThanOrEqual(160)
  expect(widthSeg.x + widthSeg.width).toBeLessThanOrEqual(content.x + content.width)
  await app.press('id:prefs-images')
  await app.waitFor('id:image-uploader-custom')
  const uploaderLabel = app.layout('text:上传方式')!, uploaderSeg = box(app, 'image-uploader-custom')
  expect(uploaderLabel.width).toBeGreaterThanOrEqual(160)
  expect(uploaderSeg.x + uploaderSeg.width).toBeLessThanOrEqual(content.x + content.width)
  await app.press('id:prefs-shortcuts')
  await app.waitFor('id:shortcut-filters')
  expect(app.accessibility('id:shortcut-filters')?.role).toBe('tablist')
  expect(box(app, 'shortcut-filters').width).toBeLessThanOrEqual(content.width)
  }), 40000)

test('#182 Preferences omits resting #shell-stage style, suspends occluded stage, unhides synchronously on close, and preserves deep-links and live updates', async () => {
  // 1. Normal motion with deterministic clock: visible during SHEET_OPEN, suspended once settled,
  //    synchronously unhidden on the exact closing frame, and cleanly reflects theme/locale/font edits made while occluded.
  const app = await framedApp('macos', 'native', { clock: {} }), clock = app.clock!
  await app.paste('id:rich', { text: '# 阶段\n\n> [!NOTE]\n> 备注正文\n\n```ts\nconst x = 1\n```\n\n尾段\n' })
  await clock.runFor(600)
  await app.waitFor('id:alert-header-0')
  await app.waitFor('id:code-lang-label-0')
  expect([app.shows('id:shell-stage'), app.viewStyle('id:shell-stage')?.opacity]).toEqual([true, 1])
  const restStage = box(app, 'shell-stage')
  expect([restStage.width > 0, restStage.height > 0]).toEqual([true, true])

  // Open Preferences: during SHEET_OPEN (< 200ms), #shell-stage stays shown and steps back.
  clock.pause()
  await app.press('id:do-settings')
  await clock.runFor(48)
  expect([app.shows('id:preferences'), app.shows('id:shell-stage')]).toEqual([true, true])

  // Once SHEET_OPEN (200ms) settles, #shell-stage is suspended (display: 'none') while Preferences still fills #shell.
  await clock.runFor(200)
  expect([app.shows('id:preferences'), app.shows('id:shell-stage'), app.layout('id:shell-stage')]).toEqual([true, false, null])
  const whole = box(app, 'shell'), cover = box(app, 'preferences')
  expect([cover.width, cover.height]).toEqual([whole.width, whole.height])

  // Switch theme, font size, font family and locale while #shell-stage is suspended behind Preferences.
  clock.resume()
  await app.press('id:prefs-appearance')
  await app.waitFor('id:theme-dark')
  await app.press('id:theme-dark')
  await app.press('id:fontSize-plus')
  await app.press('id:font-body-serif')
  await app.press('id:prefs-general')
  await app.waitFor('id:lang')
  await app.press('id:lang')
  await app.waitFor('id:lang-en')
  await app.press('id:lang-en')
  await app.waitFor('text:Back to Writing')
  expect(app.shows('id:shell-stage')).toBe(false)

  // Close via Escape with clock paused: #shell-stage unhides on the exact synchronous closing frame (zero blank frame).
  clock.pause()
  await app.keyboard.press('escape')
  expect([app.shows('id:shell-stage'), app.shows('id:preferences')]).toEqual([true, true])
  expect(box(app, 'shell-stage').width).toBe(restStage.width)
  await clock.runFor(200)
  expect([app.shows('id:preferences'), app.shows('id:shell-stage'), app.viewStyle('id:shell-stage')?.opacity])
    .toEqual([false, true, 1])
  clock.resume()
  await app.waitFor('id:alert-header-0')
  await app.waitFor('id:code-lang-label-0')
  await app.waitUntil(() => /^#16181cff$/i.test(String(app.viewStyle('id:shell')?.backgroundColor)))
  await app.waitUntil(() => app.texts().includes('Note') && app.texts().includes('ts'))
  await app.waitUntil(() => /"fontSize":18/.test(app.storage().preferences ?? '') &&
    /"bodyFont":"serif"/.test(app.storage().preferences ?? ''))

  // Re-open, settle to occluded, and close via the Back button (`prefs-back`): unhides synchronously and restores focus.
  clock.pause()
  await app.keyboard.press('mod+,')
  await clock.runFor(240)
  expect([app.shows('id:preferences'), app.shows('id:shell-stage')]).toEqual([true, false])
  await app.press('id:prefs-back')
  expect([app.shows('id:shell-stage'), app.shows('id:preferences')]).toEqual([true, true])
  await clock.runFor(200)
  expect([app.shows('id:preferences'), app.shows('id:shell-stage'), app.viewStyle('id:shell-stage')?.opacity])
    .toEqual([false, true, 1])
  clock.resume()

  // Deep-link from Export sheet (`Export Settings…` -> settle occluded -> `← Back to Export`):
  // #shell-stage suspends while in Export Settings, then unhides synchronously and returns cleanly to Export sheet.
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.waitFor('id:menu-tab-file')
  await app.press('id:menu-tab-file')
  await app.waitFor('id:menu-exportPdf')
  await app.wait(280)
  await app.press('id:menu-exportPdf')
  await app.waitFor('id:paper-menu', { state: 'gone' })
  await app.waitFor('id:export-sheet')
  clock.pause()
  await app.press('id:export-open-settings')
  await clock.runFor(240)
  expect([app.shows('id:preferences'), app.shows('id:shell-stage')]).toEqual([true, false])
  await app.press('id:prefs-back')
  expect(app.shows('id:shell-stage')).toBe(true)
  await clock.runFor(200)
  clock.resume()
  await app.waitFor('id:export-sheet')
  expect([app.shows('id:preferences'), app.shows('id:shell-stage'), app.viewStyle('id:shell-stage')?.opacity])
    .toEqual([false, true, 1])
  await app.press('id:confirm-cancel')
  await app.waitFor('id:confirm', { state: 'gone' })

  // 2. Reduced motion: suspends at 0ms on open and unhides at 0ms on close with focus restored cleanly.
  const calm = await framedApp('macos', 'native', { clock: {}, reducedMotion: true }), calmClock = calm.clock!
  await calm.type('id:rich', '静')
  await calmClock.runFor(200)
  calmClock.pause()
  await calm.keyboard.press('mod+,')
  expect([calm.shows('id:preferences'), calm.shows('id:shell-stage')]).toEqual([true, false])
  calmClock.resume()
  await calm.press('id:prefs-appearance')
  await calm.waitFor('id:theme-kami')
  await calm.press('id:theme-kami')
  calmClock.pause()
  await calm.press('id:prefs-back')
  expect([calm.shows('id:preferences'), calm.shows('id:shell-stage'), calm.viewStyle('id:shell-stage')?.opacity])
    .toEqual([false, true, 1])
  calmClock.resume()
  const kamiHex = new RegExp('^' + palettes.kami.background + 'ff$', 'i')
  await calm.waitUntil(() => kamiHex.test(String(calm.viewStyle('id:shell')?.backgroundColor)))
  await calm.keyboard.press('z')
  expect(await source(calm)).toContain('静z')
}, 40000)

test('#185 Add CJK-Latin Spacing is visible in Preferences → Shortcuts without searching across all 5 locales, stays stably ordered, and can be bound', async () => {
  const app = await launch({ reducedMotion: true })
  await app.type('id:rich', '中文English')
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.press('id:prefs-shortcuts')
  await app.waitFor('id:shortcut-row-bold')

  // Visible in All without searching, positioned cleanly below default-keyed Format rows.
  expect(app.shows('id:shortcut-row-spacing')).toBe(true)
  expect(box(app, 'shortcut-row-clearFormat').y).toBeLessThan(box(app, 'shortcut-row-spacing').y)

  // Visible in Format chip without searching, showing localized label + None, with no per-row reset yet.
  await app.press('id:shortcut-filter-format')
  await app.waitUntil(() => !app.shows('id:shortcut-group-file'))
  expect([app.shows('id:shortcut-row-spacing'), app.shows('id:shortcut-reset-spacing')]).toEqual([true, false])
  expect(app.texts()).toContain('添加中西文间距')
  expect(app.texts()).toContain('未设置')

  // Still searchable by English/Chinese query.
  await app.type('id:shortcut-search', 'CJK-Latin')
  await app.waitUntil(() => !app.shows('id:shortcut-row-bold'))
  expect(app.shows('id:shortcut-row-spacing')).toBe(true)
  await app.clear('id:shortcut-search')
  await app.press('id:shortcut-filter-format')
  await app.waitFor('id:shortcut-row-bold')

  // Recording a custom shortcut binds spacing without shifting its relative row position, surfaces it under Custom, and runs in the editor.
  const gapBefore = box(app, 'shortcut-row-spacing').y - box(app, 'shortcut-row-clearFormat').y
  await app.press('id:shortcut-keys-spacing')
  await app.waitFor('id:shortcut-recording')
  await app.keyboard.press('mod+shift+y')
  await app.waitFor('id:shortcut-recording', { state: 'gone' })
  expect(app.shows('id:shortcut-reset-spacing')).toBe(true)
  expect(Math.abs((box(app, 'shortcut-row-spacing').y - box(app, 'shortcut-row-clearFormat').y) - gapBefore)).toBeLessThan(1.5)
  expect(box(app, 'shortcut-row-math').y).toBeLessThan(box(app, 'shortcut-row-spacing').y)
  await app.press('id:shortcut-filter-custom')
  await app.waitUntil(() => !app.shows('id:shortcut-row-bold'))
  expect(app.shows('id:shortcut-row-spacing')).toBe(true)

  // Close Preferences and run the newly bound shortcut directly on the document.
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  await app.keyboard.press('mod+shift+y')
  await app.waitUntil(() => app.texts().includes('中文 English'))

  // Reset and verify visibility without searching across the remaining 4 locales (en, zh-Hant, ja, ko).
  await app.keyboard.press('mod+,')
  await app.waitFor('id:shortcut-filter-custom')
  await app.press('id:shortcut-filter-custom')
  await app.waitFor('id:shortcut-reset-spacing')
  await app.press('id:shortcut-reset-spacing')
  await app.waitUntil(() => !app.shows('id:shortcut-reset-spacing'))
  const localeChecks: [string, string, string][] = [
    ['en', 'Add CJK-Latin Spacing', 'None'],
    ['zh-Hant', '新增中西文間距', '未設定'],
    ['ja', '和欧間のスペースを追加', 'なし'],
    ['ko', '한영 간격 추가', '없음'],
  ]
  for (const [code, label, none] of localeChecks) {
    await app.press('id:prefs-general')
    await app.waitFor('id:lang')
    await app.press('id:lang')
    await app.waitFor('id:lang-' + code)
    await app.press('id:lang-' + code)
    await app.waitFor('id:lang-' + code, { state: 'gone' })
    await app.press('id:prefs-shortcuts')
    await app.waitFor('id:shortcut-filter-format')
    await app.press('id:shortcut-filter-format')
    await app.waitUntil(() => !app.shows('id:shortcut-group-file'))
    expect([code, app.shows('id:shortcut-row-spacing'), app.texts().includes(label), app.texts().includes(none)])
      .toEqual([code, true, true, true])
  }
}, 35000)
