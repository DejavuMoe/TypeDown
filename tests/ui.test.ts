import { randomUUID } from 'crypto'
import process from 'process'
import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { expect, open, test } from 'nsh/test'
import { deflateSync, inflateSync } from 'zlib'
import { codeColors } from '../src/highlight'
import { readPng } from '../src/pdf'
import project from '../nsh.json'

// Without --target this requests the simulated desktop. A native --target
// uses its own OS, regardless of the desktop platform chosen here.
// The window opens once its chrome is known, a moment after the app starts, so a test waits for the shell first.
const launch = async () => {
  const app = await open('../App.tsx', { platform: 'macos', width: 1090, height: 750, locale: 'zh-CN' })
  await app.waitFor('id:shell'); return app
}
type App = Awaited<ReturnType<typeof launch>>
// The Markdown of the document, read in source mode and left there.
async function source(app: App) {
  if (!app.shows('id:source')) await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  return app.value('id:source')
}
// Undo from the menu TypeDown draws: it acts on the document itself, wherever the keyboard focus is. A Mac test
// app runs in the background, where Cmd+Z reaches the system menu's Undo only through the window's focus. The
// menu is a panel of its own on a Mac, so each step waits for what it presses to show.
async function undo(app: App) {
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.waitFor('id:menu-tab-edit')
  await app.press('id:menu-tab-edit')
  await app.waitFor('id:menu-undo')
  await app.press('id:menu-undo')
  await app.waitFor('id:paper-menu', { state: 'gone' })
}
const box = (app: App, id: string) => app.layout('id:' + id)!
// A grey RGB PNG of the given size, for a picture a native host can draw.
function solidPng(width: number, height: number) {
  const crcs = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1
    return n >>> 0 })
  const crc = (bytes: Buffer) => { let c = ~0; for (const b of bytes) c = crcs[(c ^ b) & 255] ^ c >>> 8; return ~c >>> 0 }
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4); return out }
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2], 8)
  const row = Buffer.alloc(1 + width * 3, 0x9a); row[0] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
// A step a native host does not take yet resolves false, so what needs it is left to the headless run.
const taken = (step: Promise<void>) => step.then(() => true, (e: { code?: string }) => {
  if (e?.code === 'ERR_NSH_TEST_UNSUPPORTED') return false; throw e })
// A folder of documents for one test, beside the project and removed when the test ends.
async function inFolder(body: (root: string) => Promise<void>) {
  const root = resolve(`.typedown-ui-${randomUUID()}`)
  const clean = async (folder: string): Promise<void> => {
    for (const name of await readdir(folder))
      await ((await lstat(join(folder, name))).isDirectory() ? clean(join(folder, name)) : unlink(join(folder, name)))
    await rmdir(folder)
  }
  await mkdir(root, { mode: 0o700 })
  try { await body(root) } finally {
    if (dirname(root) !== resolve('.') || !basename(root).startsWith('.typedown-ui-')) throw Error('Bad test directory')
    await clean(root)
  }
}
// Opens a file, or a folder in the tree, by its path in Quick Open.
async function openPath(app: App, path: string) {
  await app.keyboard.press('mod+p')
  await app.type('label:搜索文件名，或输入完整路径', path)
  await app.keyboard.press('enter')
  await app.waitFor('id:panel', { state: 'gone' })
}

test('editing shortcuts produce Markdown and survive switching documents', async () => {
  const app = await launch()
  expect(app.window('main').state()?.visible).toBe(true)
  await app.type('id:rich', 'Draft')
  await app.keyboard.press('mod+1')
  await app.keyboard.press('enter')
  await app.keyboard.press('mod+b')
  await app.type('id:rich', 'Hello')
  await app.keyboard.press('mod+b')
  await app.keyboard.press('enter')
  await app.keyboard.press('mod+shift+x')
  await app.type('id:rich', 'Buy tea')
  expect(await source(app)).toBe('# Draft\n\n**Hello**\n\n- [ ] Buy tea')
  await app.keyboard.press('mod+/')
  await app.keyboard.press('mod+n')
  await app.type('id:rich', 'Second')
  // There is no strip of tabs: the open documents are listed above the files, the active one marked.
  expect(app.shows('id:tab-strip')).toBe(false)
  await app.waitFor('id:doc-1')
  expect([app.accessibility('id:doc-1')?.selected, app.shows('id:doc-close-1')]).toEqual([true, true])
  await app.press('id:doc-0')
  expect(app.texts().includes('Buy tea')).toBe(true)
  expect(app.texts().includes('Second')).toBe(false)
  await app.keyboard.press('mod+z')
  expect(app.texts().includes('Buy tea')).toBe(false)
  await app.press('id:doc-1')
  expect(app.texts().includes('Second')).toBe(true)
})

test('outline, find and replace in the focused native document', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 雪山\n\nSome **snow**, some rain.\n\n## 山脚\n\nLake' })
  await app.waitFor('id:heading-1')
  expect(app.accessibility('id:heading-1')?.label).toBe('山脚')
  await app.press('id:heading-0')
  await app.keyboard.press('mod+f')
  // Nothing is counted before a query is typed, and a query without a match shows a quiet zero.
  expect(app.texts().some(text => /^\d+(\/\d+)?$/.test(text))).toBe(false)
  await app.type('id:query', 'zebra')
  await app.waitFor('text:0')
  await app.clear('id:query')
  await app.type('id:query', 'some')
  await app.waitFor('text:1/2')
  // A formatting key belongs to the document. It must not turn the match into a heading from the find field.
  await app.keyboard.press('mod+1')
  await app.press('id:next')
  expect(app.texts().includes('2/2')).toBe(true)
  await app.press('id:toggle-replace')
  await app.type('id:replacement', 'More')
  await app.press('id:replace-all')
  await app.waitFor('text:0')
  await app.keyboard.press('escape')
  expect(app.shows('id:query')).toBe(false)
  await app.press('id:do-source')
  expect(app.value('id:source')).toBe('# 雪山\n\nMore **snow**, More rain.\n\n## 山脚\n\nLake')
  await app.press('id:do-source')
  await app.keyboard.press('mod+z')
  expect(app.texts().includes('Some snow, some rain.')).toBe(true)
})

test('find options are visible, and an empty document has no reading-time claim', async () => {
  const app = await launch()
  expect(app.texts().includes('0 字')).toBe(true)
  expect(app.texts().includes('0 字 · 1 分钟')).toBe(false)
  await app.paste('id:rich', { text: 'Alpha alpha alphabet ALPHA' })
  await app.keyboard.press('mod+f')
  for (const id of ['find-case-sensitive', 'find-whole-word', 'find-regex']) expect(app.shows('id:' + id)).toBe(true)
  await app.press('id:find-case-sensitive')
  await app.press('id:find-whole-word')
  await app.press('id:find-regex')
  await app.keyboard.press('escape')
  for (let i = 0; i < 4; i++) await app.keyboard.press('shift+left')
  await app.keyboard.press('mod+f')
  expect(app.shows('id:find-in-selection')).toBe(true)
})

test('the find bar is one row with its options beside the query, and Replace opens the second row', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: 'Alpha alpha alphabet ALPHA' })
  for (let i = 0; i < 4; i++) await app.keyboard.press('shift+left')
  await app.keyboard.press('mod+f')
  await app.waitFor('id:find-in-selection')
  const box = (id: string) => app.layout('id:' + id)!
  const bar = box('find-bar'), query = box('query'), middle = query.y + query.height / 2
  // The controls of the first row stand in reading order on one line, inside the bar, after the chevron.
  const row = ['query', 'find-case-sensitive', 'find-whole-word', 'find-regex', 'find-in-selection',
    'prev', 'next', 'find-close'].map(box), chevron = box('toggle-replace')
  row.forEach((item, i) => {
    expect(Math.abs(item.y + item.height / 2 - middle)).toBeLessThan(1.5)
    expect(item.x).toBeGreaterThan(i ? row[i - 1].x + row[i - 1].width - 0.5 : chevron.x + chevron.width - 0.5)
    expect(item.x + item.width).toBeLessThan(bar.x + bar.width)
  })
  expect(chevron.x).toBeLessThan(query.x)
  expect(Math.abs(chevron.y + chevron.height / 2 - middle)).toBeLessThan(1.5)
  expect(bar.width).toBe(460)
  expect(bar.height).toBeLessThan(48)
  expect(query.width).toBeGreaterThan(120)
  await app.press('id:toggle-replace')
  await app.waitFor('id:replacement')
  // The second row is on the grid of the first: its field begins at the query's edge and is as tall, and the
  // two buttons are as tall as the field. The chevron stays where it was, beside the query, and is no taller.
  const replacement = box('replacement'), replace = box('replace'), all = box('replace-all')
  expect(replacement.y).toBeGreaterThan(query.y + query.height - 0.5)
  expect(Math.abs(replacement.x - query.x)).toBeLessThan(0.5)
  expect([replacement.height, replace.height, all.height]).toEqual([query.height, query.height, query.height])
  expect(replace.x).toBeGreaterThan(replacement.x + replacement.width - 0.5)
  expect(all.x).toBeGreaterThan(replace.x + replace.width - 0.5)
  expect(box('toggle-replace')).toEqual(chevron)
  expect(chevron.height).toBe(query.height)
  expect(box('find-bar').height).toBeGreaterThan(bar.height + 24)
  await app.press('id:toggle-replace')
  await app.waitFor('id:replacement', { state: 'gone' })
  expect(box('find-bar').height).toBe(bar.height)
})

test('what is typed in the find bar stays in its field when the window changes size, and never lands in the document', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: 'Alpha beta' })
  await app.keyboard.press('mod+f')
  await app.type('id:query', 'Alph')
  await app.waitFor('text:1/1')
  // The match is selected in the document. A letter that went there would take its place.
  await app.setViewport(1000, 700)
  await app.keyboard.press('a')
  await app.waitUntil(() => app.value('id:query') === 'Alpha')
  await app.press('id:toggle-replace')
  await app.waitFor('id:replacement')
  await app.type('id:replacement', 'B')
  await app.setViewport(1090, 750)
  await app.keyboard.press('b')
  await app.waitUntil(() => app.value('id:replacement') === 'Bb')
  await app.keyboard.press('escape')
  expect(await source(app)).toBe('Alpha beta')
})

test('source edits, focus mode, Preferences and quick open use native controls', async () => {
  const app = await launch()
  await app.press('id:do-source')
  await app.type('id:source', '## 天空')
  await app.press('id:do-source')
  await app.waitFor('id:heading-0')
  expect(app.texts().includes('天空')).toBe(true)
  // The pointer rests on the status pill after pressing its button. Hovering shows the pill, so it moves away first.
  await app.hover('id:rich')
  await app.keyboard.press('f8')
  expect([app.shows('id:side'), app.shows('id:outline-rail')]).toEqual([false, false])
  await app.waitUntil(() => app.viewStyle('id:status')?.opacity === 0)
  await app.keyboard.press('escape')
  expect([app.shows('id:do-settings'), app.shows('id:outline-rail')]).toEqual([true, true])
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  for (const id of ['autosave', 'lang-system', 'prefs-versions', 'remote-images', 'open-links']) {
    expect(app.shows('id:' + id)).toBe(true)
  }
  // No switch that is not needed: the session always comes back, and the files' toggles live in the files' header.
  for (const id of ['restore', 'show-hidden', 'show-all-files', 'history']) expect(app.shows('id:' + id)).toBe(false)
  expect(app.texts().some(text => /恢复上次会话|显示隐藏|显示非 Markdown/.test(text))).toBe(false)
  expect(app.accessibility('id:autosave')?.checked).toBe('false')
  await app.press('id:autosave')
  expect(app.accessibility('id:autosave')?.checked).toBe('true')
  await app.press('id:prefs-appearance')
  await app.waitFor('id:theme-dark')
  for (const id of ['fontSize', 'width', 'line-standard', 'font-body-default', 'font-mono-default']) expect(app.shows('id:' + id)).toBe(true)
  for (const id of ['motion', 'font-heading']) expect(app.shows('id:' + id)).toBe(false)
  expect(app.texts().filter(text => /^\d+ pt$/.test(text))).toEqual(['17 pt', '668 pt'])
  expect(app.accessibility('id:theme-system')?.checked).toBe('true')
  await app.press('id:theme-dark')
  expect(app.accessibility('id:theme-dark')?.checked).toBe('true')
  await app.press('id:line-loose')
  await app.press('id:prefs-general')
  await app.press('id:lang-en')
  await app.waitFor('text:Back to Writing')
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  await app.waitUntil(() => {
    const preferences = app.storage().preferences ?? ''
    return /"appearance":"dark"/.test(preferences) && /"language":"en"/.test(preferences) && /"autoSave":true/.test(preferences)
  })
  expect(JSON.parse(app.storage().preferences)).toMatchObject({ appearance: 'dark', language: 'en', width: 668,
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
  await app.press('id:theme-kami')
  expect(app.accessibility('id:theme-kami')?.checked).toBe('true')
  await app.waitUntil(() => /^#fbf8f1ff$/i.test(ground()))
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
  expect(app.shows('id:system-light-kami')).toBe(false)
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  expect(String(app.viewStyle('id:shell')?.backgroundColor)).toMatch(/^#fbf8f1ff$/i)
})

test('a font list typed in comes back with Custom after a preset, as it was left in the field', async () => {
  const app = await open('../App.tsx', { platform: 'macos', width: 1090, height: 750, locale: 'zh-CN',
    storage: { preferences: JSON.stringify({ bodyFont: 'Lora, serif' }) } })
  await app.waitFor('id:shell')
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
  await app.waitUntil(() => saved().bodyFont === 'system-ui, sans-serif')
  await app.press('id:font-body-custom')
  await app.waitUntil(() => saved().bodyFont === 'Lora, serif, Charter')
  expect(app.value('id:font-body-input')).toBe('Lora, serif, Charter')
})

test('Preferences keep every control of the right column on one grid, and the shortcuts list only what has keys', async () => {
  const app = await launch()
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  const right = (id: string) => { const b = box(app, id); return Math.round((b.x + b.width) * 2) / 2 }
  // General: the segmented control (inside its 3 point rail), the action and the switches end on one line.
  const edge = right('lang-en') + 3
  expect([right('prefs-versions'), right('autosave'), right('remote-images'), right('open-links')])
    .toEqual([edge, edge, edge, edge])
  expect([box(app, 'prefs-versions').height, app.viewStyle('id:prefs-versions')?.cornerRadii?.[0]]).toEqual([30, 7])
  expect(app.texts().filter(text => /^(?:本地版本|网络与隐私|语言|文稿)$/.test(text)).length).toBe(4)
  expect(app.texts().some(text => /^每次保存都会在本机/.test(text))).toBe(false)
  // Appearance: both steppers are 30 high and narrower than the column, with the unit inside, and the rest line up with them.
  await app.press('id:prefs-appearance')
  await app.waitFor('id:fontSize')
  const steps = ['fontSize', 'width'].map(id => box(app, id))
  expect(steps.map(b => b.height)).toEqual([30, 30])
  expect(steps[0].width).toBe(steps[1].width)
  expect(steps[0].width).toBeLessThan(196)
  expect(steps[0].x + steps[0].width).toBe(steps[1].x + steps[1].width)
  expect([right('line-loose') + 3, right('font-body-custom') + 3, right('font-mono-custom') + 3])
    .toEqual([right('fontSize'), right('fontSize'), right('fontSize')])
  expect(app.texts().filter(text => /^\d+ pt$/.test(text))).toEqual(['17 pt', '668 pt'])
  expect(app.texts()).not.toContain('pt')
  await app.press('id:fontSize-plus')
  await app.waitUntil(() => app.texts().includes('18 pt'))
  await app.press('id:width-minus')
  await app.waitUntil(() => app.texts().includes('648 pt'))
  await app.press('id:fontSize-minus')
  await app.press('id:width-plus')
  // Shortcuts: the keys of what has them, one search box and one button of the same height, no wall of "None".
  await app.press('id:prefs-shortcuts')
  await app.waitFor('id:shortcut-row-bold')
  for (const id of ['save', 'find', 'source', 'palette', 'heading1']) expect(app.shows('id:shortcut-row-' + id)).toBe(true)
  for (const id of ['exportPdf', 'exportPng', 'exportHtml', 'exportText', 'versions', 'compare', 'reload', 'openFolder',
    'zoomReset']) expect(app.shows('id:shortcut-row-' + id)).toBe(false)
  expect(app.texts()).not.toContain('未设置')
  const search = box(app, 'shortcut-search'), reset = box(app, 'shortcuts-reset-all')
  expect([reset.height, app.viewStyle('id:shortcuts-reset-all')?.cornerRadii?.[0]]).toEqual([30, 7])
  expect(Math.abs(search.y + search.height / 2 - (reset.y + reset.height / 2))).toBeLessThan(1)
  // Typing finds any command, including those without keys, to give them keys of their own.
  await app.type('id:shortcut-search', '导出')
  await app.waitFor('id:shortcut-row-exportPdf')
  expect(app.texts()).toContain('未设置')
  await app.clear('id:shortcut-search')
  await app.waitUntil(() => !app.shows('id:shortcut-row-exportPdf'))
  // About: the icon, the title, the versions, two lines of credit and the project's address.
  await app.press('id:prefs-about')
  await app.waitFor('id:about-link')
  expect(app.texts()).toContain('TypeDown')
  expect(app.accessibility('id:about-link')?.label).toBe('https://github.com/DejavuMoe/TypeDown')
  await app.press('id:about-link')
  await app.waitUntil(() => app.openedUrls().includes('https://github.com/DejavuMoe/TypeDown'))
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
}, 30000)

test('caret follows duplicate lines through source, documents and rich mode', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 北岸\n\nSummer\n\nSummer' })
  await app.keyboard.press('left')
  await app.keyboard.press('mod+/')
  await app.type('id:source', 'A')
  await app.keyboard.press('mod+n')
  await app.keyboard.press('ctrl+shift+tab')
  await app.waitUntil(() => app.shows('id:source'))
  await app.type('id:source', 'B')
  await app.keyboard.press('mod+/')
  await app.type('id:rich', 'C')
  expect(await source(app)).toBe('# 北岸\n\nSummer\n\nSummeABCr')
}, 15000)

test('typing Markdown directly formats a heading, emphasis and GFM tasks', async () => {
  const app = await launch()
  await app.type('id:rich', '# 晨雾')
  await app.keyboard.press('enter')
  // The page has time to show the Markdown of the bold words before the full stop is typed: it is not bold.
  await app.type('id:rich', '写下**第一行**')
  await app.wait(160)
  await app.type('id:rich', '。')
  await app.keyboard.press('enter')
  await app.type('id:rich', '- [ ] 带相机')
  expect(await source(app)).toBe('# 晨雾\n\n写下**第一行**。\n\n- [ ] 带相机')
  await app.keyboard.press('mod+n')
  await app.type('id:rich', '- [x] Done')
  expect(await source(app)).toBe('- [x] Done')
}, 25000)

test('a typed formula stands on its line, and typewriter scrolling leaves the Markdown editable', async () => {
  const app = await launch()
  await app.type('id:rich', 'Area $r^2$')
  await app.waitFor('id:math-inline')
  expect(app.count('id:math-inline')).toBe(1)
  await app.keyboard.press('f9')
  await app.press('id:stats')
  await app.waitFor('id:word-count')
  // The count is that of the text just typed: a formula counts as its TeX.
  await app.waitUntil(() => app.texts().includes('3 字 · 1 分钟'))
  expect(app.accessibility('id:typewriter')?.checked).toBe('true')
  expect(app.accessibility('id:focus')?.checked).toBe('false')
  // Writing has two ways to see the page besides the source: there is no reading mode to switch to.
  expect([app.shows('id:read'), app.texts().some(text => text.startsWith('阅读模式'))]).toEqual([false, false])
  await app.keyboard.press('mod+shift+r')
  expect(app.shows('id:rich')).toBe(true)
  await app.keyboard.press('escape')
  await app.keyboard.press('f9')
  expect(await source(app)).toBe('Area $r^2$')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await undo(app)
  expect((await source(app))?.includes('r^2')).toBe(false)
}, 20000)

test('the ≡ menu inserts a diagram card open for its source, and Mod+Enter draws it', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# Lake\n\n## Water\n\nText' })
  await app.waitFor('id:heading-1')
  // The palette no longer lists the paragraph commands: the menu's paragraph group has this one.
  await app.keyboard.press('mod+shift+p')
  await app.type('label:搜索命令', 'mermaid')
  await app.waitFor('text:没有匹配项')
  await app.keyboard.press('escape')
  await app.keyboard.press('escape')
  await app.waitFor('id:panel', { state: 'gone' })
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.press('id:menu-tab-paragraph')
  await app.press('id:menu-mermaid')
  await app.waitFor('id:paper-menu', { state: 'gone' })
  await app.waitFor('id:diagram-input')
  expect(app.value('id:diagram-input')).toBe('flowchart LR\n  A[Start] --> B[Finish]')
  await app.waitFor('id:diagram-preview')
  // A broken source keeps the last good drawing, dimmed, and says what is wrong in a line.
  await app.type('id:diagram-input', ' -->')
  await app.waitFor('id:diagram-problem')
  expect(app.count('id:diagram-preview')).toBe(1)
  for (let i = 0; i < 4; i++) await app.keyboard.press('backspace')
  await app.waitFor('id:diagram-problem', { state: 'gone' })
  await app.keyboard.press('mod+enter')
  await app.waitFor('id:diagram-input', { state: 'gone' })
  await app.waitFor('id:diagram-image')
  expect(app.count('id:diagram-image')).toBe(1)
  const text = await source(app) ?? ''
  expect(text).toBe('# Lake\n\n## Water\n\nText\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```')
}, 22000)

test('a diagram edited in its card goes into the document as one change, and the source view shows it', async () => {
  const app = await launch(), figure = '```mermaid\nflowchart LR\n  A --> B\n```'
  await app.paste('id:rich', { text: `Intro\n\n${figure}\n\nEnd` })
  await app.waitFor('id:diagram-image')
  // At rest the drawing stands on the paper alone: no badge with its kind, no button to edit it. A press on it opens it.
  await app.hover('id:diagram-view')
  expect([app.shows('id:diagram-edit'), app.texts().includes('流程图'), app.texts().includes('编辑')]).toEqual([false, false, false])
  await app.press('id:diagram-view')
  await app.waitFor('id:diagram-input')
  // Open, it has no header and no line about saving: the source, and the drawing beneath it.
  expect([app.shows('id:diagram-hint'), app.texts().includes('图表 · 源码'),
    app.texts().some(text => text.includes('自动保存') || text.includes('Esc 收起'))]).toEqual([false, false, false])
  expect(app.shows('id:diagram-preview')).toBe(true)
  // No button to finish: what is typed goes in a moment later, and Escape shows the drawing again.
  expect(app.shows('id:diagram-done')).toBe(false)
  await app.type('id:diagram-input', '\n  B --> C')
  await app.wait(400)
  expect(app.shows('id:diagram-input')).toBe(true)
  await app.keyboard.press('escape')
  await app.waitFor('id:diagram-input', { state: 'gone' })
  expect(await source(app)).toBe('Intro\n\n```mermaid\nflowchart LR\n  A --> B\n  B --> C\n```\n\nEnd')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await undo(app)
  expect(await source(app)).toBe(`Intro\n\n${figure}\n\nEnd`)
  // What is typed in an open card is never lost to a switch of view: the source takes it in first.
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await app.press('id:diagram-view')
  await app.waitFor('id:diagram-input')
  await app.type('id:diagram-input', '\n  B --> D')
  await app.keyboard.press('mod+/')
  expect(await source(app)).toBe('Intro\n\n```mermaid\nflowchart LR\n  A --> B\n  B --> D\n```\n\nEnd')
}, 22000)

test('a typed Mermaid fence or $$ and Return opens a card for the source in its place', async () => {
  const app = await launch()
  await app.type('id:rich', '```mermaid')
  await app.keyboard.press('enter')
  await app.waitFor('id:diagram-input')
  expect(app.value('id:diagram-input')).toBe('')
  await app.type('id:diagram-input', 'flowchart LR\n  A --> B')
  await app.keyboard.press('mod+enter')
  await app.waitFor('id:diagram-image')
  expect(await source(app)).toBe('```mermaid\nflowchart LR\n  A --> B\n```')
  await app.keyboard.press('mod+n')
  await app.type('id:rich', '$$')
  await app.keyboard.press('enter')
  await app.waitFor('id:math-input')
  await app.type('id:math-input', '\\sqrt{2}')
  await app.keyboard.press('escape')
  await app.waitFor('id:math-image')
  expect(await source(app)).toBe('$$\n\\sqrt{2}\n$$')
}, 22000)

test('pressing a formula edits its TeX in a popover beside it, as one change', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: 'Area $r^2$ end\n\n$$\nE = mc^2\n$$' })
  await app.waitFor('id:math-inline')
  await app.waitFor('id:math-image')
  await app.press('id:math-inline')
  await app.waitFor('id:math-inline-input')
  expect(app.value('id:math-inline-input')).toBe('r^2')
  // What is typed goes in as it is typed, and Return closes the popover. Each key here leaves a formula that
  // draws: on a Mac the popover is a panel of its own, and in a test app running in the background it has closed
  // while the line of a problem came and went.
  expect(app.shows('id:math-inline-done')).toBe(false)
  await app.type('id:math-inline-input', '+1')
  await app.wait(400)
  await app.keyboard.press('enter')
  await app.waitFor('id:math-inline-input', { state: 'gone' })
  expect(await source(app)).toBe('Area $r^2+1$ end\n\n$$\nE = mc^2\n$$')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await undo(app)
  expect(await source(app)).toBe('Area $r^2$ end\n\n$$\nE = mc^2\n$$')
  // A display formula opens in its card. One left open says what is wrong until it is closed, and Escape puts
  // what was typed in.
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  expect([app.shows('id:math-edit'), app.texts().includes('TeX')]).toEqual([false, false])
  await app.press('id:math-view')
  await app.waitFor('id:math-input')
  expect([app.shows('id:math-hint'), app.texts().includes('公式 · 源码')]).toEqual([false, false])
  await app.type('id:math-input', ' + \\frac{')
  await app.waitFor('id:math-problem')
  await app.type('id:math-input', '1}{2}')
  await app.waitFor('id:math-problem', { state: 'gone' })
  await app.keyboard.press('escape')
  await app.waitFor('id:math-input', { state: 'gone' })
  expect(await source(app)).toBe('Area $r^2$ end\n\n$$\nE = mc^2 + \\frac{1}{2}\n$$')
}, 22000)

test('footnotes read as raised labels and quiet notes whose links work, and a note opens for its Markdown', async () => {
  const app = await launch(), note = 'See [PC 版](https://example.org/pc) and **bold**'
  await app.paste('id:rich', { text: `Body[^1] here.\n\n[^1]: ${note}` })
  await app.waitFor('id:note-def')
  // The page shows the note's words and a label, not its Markdown, a grey box or a badge.
  expect([app.count('id:note-ref'), app.shows('id:note-input'), app.shows('id:code-badge-0')])
    .toEqual([1, false, false])
  expect(app.texts().some(s => s.includes('[^1]') || s.includes('**'))).toBe(false)
  // A link in a note is followed as one in the text is, with ⌘ or Ctrl held: a bare press on it opens the note's
  // Markdown as a press on any of its words does, and no page.
  await app.press('id:note-text >> text:PC 版')
  await app.waitFor('id:note-input')
  expect(app.openedUrls()).toEqual([])
  await app.keyboard.press('escape')
  await app.waitFor('id:note-input', { state: 'gone' })
  // ⌘ on a Mac and Ctrl elsewhere: both are held, so the test reads the same on every host. A host that cannot
  // hold a key leaves this to the others.
  if (await taken(app.keyboard.down('meta'))) { await app.keyboard.down('control')
    await app.press('id:note-text >> text:PC 版')
    await app.keyboard.up('control'); await app.keyboard.up('meta')
    await app.waitUntil(() => app.openedUrls().includes('https://example.org/pc'))
    expect(app.shows('id:note-input')).toBe(false) }
  // A press on its words opens the Markdown, which goes in as it is typed; Escape shows the note again.
  const label0 = box(app, 'note-label'), back0 = box(app, 'note-back')
  await app.press('id:note-text', { position: { x: 6, y: 8 } })
  await app.waitFor('id:note-input')
  expect(app.value('id:note-input')).toBe(note)
  // It opens in place with no box: its label and its arrow stay where they were. The field is raised a little over
  // the label's top, by what brings its line to where the words were. Nothing is said about closing it.
  const label = box(app, 'note-label'), field = box(app, 'note-input'), back = box(app, 'note-back')
  expect([Math.abs(label.y - label0.y) < 0.5, Math.abs(back.y - back0.y) < 0.5]).toEqual([true, true])
  expect([label.y - field.y >= 0, label.y - field.y < 6]).toEqual([true, true])
  expect(app.texts().some(text => text.includes('自动保存') || text.includes('Esc 收起'))).toBe(false)
  await app.type('id:note-input', ' too')
  await app.wait(400)
  expect(app.shows('id:note-input')).toBe(true)
  await app.keyboard.press('escape')
  await app.waitFor('id:note-input', { state: 'gone' })
  expect(await source(app)).toBe(`Body[^1] here.\n\n[^1]: ${note} too`)
  await app.keyboard.press('mod+/')
  await app.waitFor('id:note-back')
  // The arrow goes back to the reference, with the caret after it.
  await app.press('id:note-back')
  await app.keyboard.press('x')
  expect(await source(app)).toBe(`Body[^1]x here.\n\n[^1]: ${note} too`)
}, 22000)

test('front matter is one field on a paper box, read and typed in alike, and stays byte for byte until edited', async () => {
  const app = await launch(), head = '---\ntitle: 札记\ndate: 2026-12-01\ntags: [a, b] # two\n---'
  await app.paste('id:rich', { text: `${head}\n\nBody` })
  await app.waitFor('id:frontmatter-input')
  // It has no head row: no format name, no fold, no summary.
  expect(['frontmatter-head', 'frontmatter-toggle', 'frontmatter-summary'].map(id => app.shows('id:' + id)))
    .toEqual([false, false, false])
  expect(['YAML', 'TOML', '收起 ▴'].some(text => app.texts().includes(text))).toBe(false)
  // Its box is a shade deeper while the caret is in it.
  const paper = () => app.viewStyle('id:frontmatter')?.backgroundColor, quiet = paper(), focused = () => paper() !== quiet
  const look = () => [box(app, 'frontmatter'), box(app, 'frontmatter-input')]
  const text = 'title: 札记\ndate: 2026-12-01\ntags: [a, b] # two'
  expect([app.value('id:frontmatter-input'), focused()]).toEqual([text, false])
  // The field that is read is the one typed in: a press puts the caret there, and no line moves.
  const rest = look()
  await app.press('id:frontmatter-input')
  await app.waitUntil(focused)
  expect(look()).toEqual(rest)
  expect(app.value('id:frontmatter-input')).toBe(text)
  expect(app.texts().some(text => text.includes('自动保存') || text.includes('Esc 收起'))).toBe(false)
  // The field has no border of its own: it opens in the card's place.
  expect(app.viewStyle('id:frontmatter-input')?.borderWidths ?? [0, 0, 0, 0]).toEqual([0, 0, 0, 0])
  await app.keyboard.press('escape')
  await app.waitUntil(() => !focused())
  expect(look()).toEqual(rest)
  expect(await source(app)).toBe(`${head}\n\nBody`)
  await app.keyboard.press('mod+/')
  await app.waitFor('id:frontmatter-input')
  await app.type('id:frontmatter-input', '\nauthor: 我')
  await app.waitUntil(focused)
  // Escape closes the field and keeps what was typed in the document. (A press on the text below does not take the
  // focus from the field on every test host, so the closing key is used here.)
  await app.keyboard.press('escape')
  await app.waitUntil(() => !focused())
  // A real window types at the end of the line it pressed, and a headless one at the end of the field: the line is
  // there once, and the rest is byte for byte what it was.
  const typed = await source(app) ?? ''
  expect(typed.split('\nauthor: 我\n').length).toBe(2)
  expect(typed.replace('\nauthor: 我\n', '\n')).toBe(`${head}\n\nBody`)
}, 26000)

test('what is typed in a field of the page stays in it when the window changes size, and replaces nothing', async () => {
  const app = await launch(), pages: [text: string, press: string, field: string][] = [
    ['---\ntitle: a\n---\n\nBody', 'id:frontmatter-input', 'id:frontmatter-input'],
    ['Body\n\n<p align="right">a</p>\n\nEnd', 'id:html-view >> nth=0', 'id:html-input'],
    ['Body\n\n$$\na\n$$\n\nEnd', 'id:math-view', 'id:math-input'],
    ['Body\n\n![a](none.png)\n\nEnd', 'id:picture-badge', 'id:picture-source'],
    ['Body\n\n```ts\na\n```', 'id:code-language', 'id:code-language']]
  for (const [i, [text, press, field]] of pages.entries()) {
    if (i) await app.keyboard.press('mod+n')
    await app.paste('id:rich', { text })
    await app.waitFor(press)
    await app.press(press)
    await app.waitFor(field)
    // The field is typed in before the window changes, so it is known to have the keys.
    await app.type(field, 'x')
    await app.waitUntil(() => app.value(field)?.includes('x') === true)
    await app.setViewport(1000, 700)
    await app.wait(200)
    await app.keyboard.press('y')
    await app.waitUntil(() => app.value(field)?.includes('xy') === true)
    await app.setViewport(1090, 750)
    await app.wait(200)
    await app.keyboard.press('z')
    await app.waitUntil(() => app.value(field)?.includes('xyz') === true)
    await app.keyboard.press('escape')
    // Typed where the press put the caret, and nothing else of the document changed. (Words that name no picture leave
    // it as it was.)
    const now = await source(app) ?? ''
    expect([i, now.replace('xyz', '')]).toEqual([i, text])
    await app.keyboard.press('mod+/')
  }
}, 60000)

test('HTML draws as static content: a table, a disclosure and a link work, a script shows as words, and its source edits in place',
  async () => {
  const app = await launch(), url = 'https://example.org/paper'
  const table = '<table>\n<tr><th>名称</th><th>说明</th></tr>\n<tr><td align="center"><b>和纸</b></td>' +
    `<td><a href="${url}">链接</a> 与 <code>code</code></td></tr>\n</table>`
  const rest = '<details>\n<summary>更多</summary>\n<p>藏起的话</p>\n</details>\n\n<script>alert(1)</script>'
  await app.paste('id:rich', { text: `前文\n\n${table}\n\n${rest}\n\n后文` })
  await app.waitFor('id:html-table')
  expect([app.texts().includes('名称'), app.texts().includes('和纸'), app.texts().includes('藏起的话')])
    .toEqual([true, true, false])
  // Nothing ran: the script is shown as its own words, quietly, and the page only reads it.
  expect(app.count('id:html-source')).toBe(1)
  await app.press('id:html-summary')
  await app.waitUntil(() => app.texts().includes('藏起的话'))
  expect(app.shows('id:html-input')).toBe(false)
  await app.press('id:html-table >> text:链接')
  await app.waitUntil(() => app.openedUrls().includes(url))
  expect(app.shows('id:html-input')).toBe(false)
  // A press elsewhere on the block opens its HTML with a preview, and what is typed goes into the document.
  await app.press('id:html-view >> nth=0')
  await app.waitFor('id:html-input')
  expect(app.value('id:html-input')).toBe(table)
  expect([app.shows('id:html-hint'), app.texts().includes('HTML · 源码')]).toEqual([false, false])
  await app.type('id:html-input', '\n<p align="right">尾注</p>')
  await app.wait(400)
  await app.waitUntil(() => app.texts().includes('尾注'))
  await app.keyboard.press('escape')
  await app.waitFor('id:html-input', { state: 'gone' })
  expect(await source(app)).toBe(`前文\n\n${table}\n<p align="right">尾注</p>\n\n${rest}\n\n后文`)
}, 26000)

test('themes, views, sidebars and documents change many times over while cards are edited, and nothing breaks', () =>
  inFolder(async root => {
    const names = ['sample.en.md', 'README_CN.md', 'AGENTS.md'], from = ['docs/sample.en.md', 'README_CN.md', 'AGENTS.md']
    // The pictures of the copies are one local picture; those from the web stay off, so nothing waits on the network.
    await writeFile(join(root, 'pic.png'), solidPng(320, 180))
    for (const [i, name] of names.entries()) await writeFile(join(root, name), (await readFile(resolve(from[i]), 'utf8'))
      .replace(/src="(?:docs|resources)\/[^"]+"/g, 'src="pic.png"'))
    const app = await open('../App.tsx', { platform: 'macos', width: 1090, height: 750, locale: 'zh-CN',
      storage: { preferences: JSON.stringify({ remoteImages: false }) } })
    for (const name of names) await openPath(app, join(root, name))
    await app.waitUntil(() => app.texts().includes('产品边界'))
    async function theme(id: string) {
      await app.keyboard.press('mod+,')
      await app.waitFor('id:preferences')
      await app.press('id:prefs-appearance')
      await app.press('id:theme-' + id)
      await app.keyboard.press('escape')
      await app.waitFor('id:preferences', { state: 'gone' })
    }
    for (let round = 0; round < 2; round++) {
      for (const id of ['light', 'kami', 'dark', 'system', 'light']) {
        await theme(id)
        await app.keyboard.press('mod+/')
        await app.waitFor('id:source')
        await app.keyboard.press('mod+/')
        await app.waitFor('id:rich')
        await app.keyboard.press('ctrl+tab')
        await app.wait(30)
      }
      for (const keys of ['mod+shift+l', 'mod+shift+o', 'mod+shift+l', 'mod+shift+o']) await app.keyboard.press(keys)
      await app.waitFor('id:side')
      await app.waitFor('id:outline-rail')
    }
    // More documents than stay awake: the first ones rest and wake again with their words.
    for (const i of [1, 2, 3, 4]) await openPath(app, join(root, names[i % 3]))
    await app.keyboard.press('mod+n')
    await app.type('id:rich', 'Spare')
    await app.keyboard.press('mod+n')
    await openPath(app, join(root, 'sample.en.md'))
    await app.waitFor('id:diagram-view')
    // Each kind of card is edited in the document that just woke up.
    await app.press('id:diagram-view >> nth=0')
    await app.waitFor('id:diagram-input')
    await app.type('id:diagram-input', '\n D --> E[Rest]')
    await app.keyboard.press('escape')
    await app.waitFor('id:diagram-input', { state: 'gone' })
    await app.press('id:math-view')
    await app.waitFor('id:math-input')
    await app.type('id:math-input', ' + 1')
    await app.keyboard.press('escape')
    await app.waitFor('id:math-input', { state: 'gone' })
    await app.press('id:note-text', { position: { x: 6, y: 8 } })
    await app.waitFor('id:note-input')
    await app.type('id:note-input', ' Again.')
    await app.keyboard.press('escape')
    await app.waitFor('id:note-input', { state: 'gone' })
    // A word typed in the code, with its colors drawn again around it.
    await app.keyboard.press('mod+f')
    await app.type('id:query', 'radius in metres')
    await app.waitFor('text:1/1')
    await app.keyboard.press('escape')
    await app.waitFor('id:query', { state: 'gone' })
    await app.keyboard.press('right')
    await app.keyboard.press('q')
    await theme('kami')
    await theme('dark')
    const text = await source(app)
    for (const part of ['D --> E[Rest]', 'A_2}\\right) + 1', 'around the shore. Again.', 'def area(r: float)'])
      expect(text).toContain(part)
    expect(text).toContain('# radius in metresq\n')
    await app.keyboard.press('mod+/')
    await app.waitFor('id:rich')
    await theme('light')
    await openPath(app, join(root, 'README_CN.md'))
    await app.waitFor('id:html-table')
    expect(app.texts().some(s => s.includes('和纸・印刷'))).toBe(true)
  }), 240000)

test('an arrow from the line below opens a diagram for its source, and Escape leaves the page as it was', async () => {
  const app = await launch(), text = 'Intro\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nEnd'
  await app.paste('id:rich', { text })
  await app.waitFor('id:diagram-image')
  await app.keyboard.press('home')
  await app.keyboard.press('up')
  await app.waitFor('id:diagram-input')
  await app.keyboard.press('escape')
  await app.waitFor('id:diagram-input', { state: 'gone' })
  expect(await source(app)).toBe(text)
}, 22000)

test('a table shows a quiet bar of its commands while the caret is in it, and no grip to drag', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: 'Intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |' })
  await app.waitFor('id:table-bar')
  await app.press('id:table-addRowAfter')
  await app.press('id:table-alignCenter')
  const text = await source(app) ?? ''
  expect(text.split('\n').filter(line => line.startsWith('|')).length).toBe(4)
  expect(text).toContain(':---:')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await app.press('id:table-deleteTable')
  await app.waitFor('id:table-bar', { state: 'gone' })
  expect(await source(app)).toBe('Intro')
}, 22000)

test('a code block keeps a quiet copy button, and the caret in it shows its language to type over as one change', async () => {
  const app = await launch(), code = 'const a = 1\n  // 缩进 & <b>'
  await app.paste('id:rich', { text: `Intro\n\n\`\`\`ts\n${code}\n\`\`\`\n\n\`\`\`\nplain\n\`\`\`\n\nEnd` })
  await app.waitFor('id:code-badge-1')
  // At rest the blocks show only their copy buttons, above the code's first line.
  expect([app.texts().includes('TypeScript'), app.shows('id:code-language')]).toEqual([false, false])
  await app.press('id:code-copy-0')
  await app.waitUntil(() => app.clipboard() === code)
  expect(app.accessibility('id:code-copy-0')?.label).toBe('已复制')
  // The editor keeps the focus and the caret stays at the end of the document, where the next key goes.
  await app.keyboard.press('x')
  expect(await source(app)).toBe(`Intro\n\n\`\`\`ts\n${code}\n\`\`\`\n\n\`\`\`\nplain\n\`\`\`\n\nEndx`)
  await app.keyboard.press('mod+/')
  await app.waitFor('id:code-badge-0')
  await app.waitUntil(() => app.accessibility('id:code-copy-0')?.label === '复制代码', { timeout: 4000 })
  // The caret in a block shows its language at the block's foot, to be typed over or picked from a list.
  await app.keyboard.press('up')
  await app.waitFor('id:code-language')
  expect(app.value('id:code-language')).toBe('')
  await app.type('id:code-language', 'rus')
  await app.waitFor('id:code-language-rust')
  await app.press('id:code-language-rust')
  await app.waitFor('id:code-language-list', { state: 'gone' })
  expect(await source(app)).toBe(`Intro\n\n\`\`\`ts\n${code}\n\`\`\`\n\n\`\`\`rust\nplain\n\`\`\`\n\nEndx`)
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await undo(app)
  expect((await source(app))?.includes('\`\`\`rust')).toBe(false)
}, 22000)

// How many pixels of the window are near one of the inks (#rrggbb) on a real platform; a headless run draws
// nothing and gives undefined. The rows are read a turn at a time, as a script call has a time budget.
async function inked(app: App, inks: string[], near = 48) {
  const shot = await app.screenshot().catch((e: Error) => { if (/--target/.test(e?.message ?? '')) return; throw e })
  if (!shot) return
  const { width, height, colors: n, data } = readPng(shot), raw = inflateSync(data), stride = width * n
  const want = inks.map(ink => [1, 3, 5].map(i => parseInt(ink.slice(i, i + 2), 16)))
  let row = new Uint8Array(stride), prior = new Uint8Array(stride), found = 0
  for (let y = 0, at = 0; y < height; y++) {
    if (y % 128 === 127) await new Promise(resolve => setTimeout(resolve, 0))
    const filter = raw[at++], line = raw.subarray(at, at + stride); at += stride
    if (filter === 0) row.set(line)
    else if (filter === 2) for (let x = 0; x < stride; x++) row[x] = (line[x] + prior[x]) & 255
    else for (let x = 0; x < stride; x++) {
      const a = x < n ? 0 : row[x - n], b = prior[x], c = x < n ? 0 : prior[x - n], p = a + b - c
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
      row[x] = (line[x] + (filter === 1 ? a : filter === 3 ? (a + b) >> 1 :
        pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255 }
    for (let i = 0; i < stride; i += n) {
      const r = row[i], g = row[i + 1], b = row[i + 2]
      if (Math.max(r, g, b) - Math.min(r, g, b) < 32) continue // Ink, paper and gray rules.
      if (want.some(([r0, g0, b0]) => Math.abs(r - r0) + Math.abs(g - g0) + Math.abs(b - b0) < near)) found++ }
    const t = prior; prior = row; row = t
  }
  return found
}

test('code is colored where it shows: in a file just opened, after the caret moves and far down the page', () =>
  inFolder(async root => {
    const code = '```ts\nexport function area(r: number): string {\n  const half = r / 2\n  return `${half}` // 面积\n}\n```'
    const far = '```rust\npub fn main() {\n    let mut total = 0;\n    for i in 0..3 { if i > 1 { return } total += i }\n}\n```'
    await writeFile(join(root, 'code.md'), ['# Code', code, ...Array.from({ length: 80 }, (_, i) => `Line ${i}.`),
      '## Far', far].join('\n\n'))
    const app = await launch(), keyword = [...codeColors.keyword]
    await openPath(app, join(root, 'code.md'))
    await app.waitFor('id:code-badge-0')
    // Natively the keywords wear their ink. Headless there is no picture, and the copy button above is what shows.
    const colored = async (least: number) => { for (let i = 0; i < 20; i++) {
      const found = await inked(app, keyword); if (found == null || found > least) return true; await app.wait(250) }
      return false }
    expect(await colored(40)).toBe(true)
    await app.keyboard.press('right')
    await app.keyboard.press('right')
    await app.wait(400)
    expect(await colored(40)).toBe(true)
    await app.press('id:heading-1')
    await app.wait(900)
    expect(await colored(20)).toBe(true)
  }), 60000)

test('a row of the outline takes the caret to its section, past a diagram that stands where its code was', async () => {
  const app = await launch(), figure = '```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```'
  const text = `# Lake\n\nText\n\n${figure}\n\n## Water\n\nMore\n\n## Shore\n\nEnd`
  await app.paste('id:rich', { text })
  await app.waitFor('id:heading-2')
  expect(app.count('id:diagram-image')).toBe(1)
  await app.press('id:heading-2')
  await app.waitUntil(() => app.accessibility('id:heading-2')?.selected === true)
  expect(app.count('id:outline-mark')).toBe(1)
  await app.press('id:heading-0')
  await app.waitUntil(() => app.accessibility('id:heading-0')?.selected === true)
  // The caret went with the mark, and typing goes there.
  await app.type('id:rich', 'X')
  expect(await source(app)).toBe('# XLake' + text.slice(6))
}, 22000)

test('a selection gets its tools, a link is edited in a floating card, and tables keep one line per cell', async () => {
  const app = await launch()
  await app.type('id:rich', 'Lake water')
  for (let i = 0; i < 5; i++) await app.keyboard.press('shift+left')
  await app.waitFor('id:do-bold')
  await app.press('id:do-bold')
  await app.keyboard.press('mod+k')
  await app.waitFor('id:link-card')
  expect(app.shows('id:panel')).toBe(false)
  await app.type('id:url', 'https://example.org')
  await app.press('id:link-apply')
  expect(app.shows('id:link-card')).toBe(false)
  expect(await source(app)).toBe('Lake [**water**](https://example.org)')
  await app.keyboard.press('mod+n')
  await app.type('id:rich', '/table')
  await app.waitFor('id:slash-table')
  await app.keyboard.press('enter')
  await app.waitFor('id:slash-menu', { state: 'gone' })
  await app.type('id:rich', 'Place')
  await app.keyboard.press('enter')
  await app.type('id:rich', 'Time')
  // Paragraph commands rest in a table, and Enter moves on as Tab does.
  await app.keyboard.press('mod+2')
  for (let i = 0; i < 8; i++) await app.keyboard.press('enter')
  await app.type('id:rich', 'Lake')
  expect(await source(app)).toBe('| Place | Time |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n| Lake |  |  |')
}, 22000)

test('the pointer over a link is told where it goes and how to follow it', async () => {
  const app = await launch()
  // Every line is link text, so the middle of the editor rests on one.
  const lines = (href: string) => Array.from({ length: 12 }, () => `[${'很长的链接文字'.repeat(20)}](${href})`)
  await app.paste('id:rich', { text: lines('https://example.org/lake').join('\n\n') })
  await app.hover('id:rich')
  await app.waitFor('id:link-tip')
  expect(app.shows('text:https://example.org/lake')).toBe(true)
  // How to follow a link is known to anyone: the tip says nothing of it.
  expect(app.texts().some(text => text.includes('点击打开') || text.includes('Ctrl') || text.includes('⌘'))).toBe(false)
  expect(app.shows('id:link-tip-off')).toBe(false)
  await app.keyboard.press('mod+a')
  await app.paste('id:rich', { text: lines('旁边.md#水位').join('\n\n') })
  await app.hover('id:status')
  await app.hover('id:rich')
  await app.waitFor('text:旁边.md#水位')
  expect(app.texts().some(text => text.includes('目标文件'))).toBe(false)
  // Only what cannot be guessed is said: a web link that Preferences no longer open.
  await app.keyboard.press('mod+a')
  await app.paste('id:rich', { text: lines('https://example.org/lake').join('\n\n') })
  await app.press('id:do-settings')
  await app.waitFor('id:open-links')
  // One compact row decides where a folder's pictures go: three choices, each label on one line and in its segment.
  for (const choice of ['assets', 'sibling', 'original']) expect(box(app, 'image-store-' + choice).width).toBeGreaterThan(70)
  expect(app.layout('text:同名.assets')!.height).toBeLessThan(20)
  await app.press('id:image-store-sibling')
  await app.waitUntil(() => app.accessibility('id:image-store-sibling')?.selected === true)
  await app.press('id:image-store-assets')
  await app.press('id:open-links')
  await app.keyboard.press('escape')
  await app.waitFor('id:open-links', { state: 'gone' })
  await app.hover('id:status')
  await app.hover('id:rich')
  await app.waitFor('id:link-tip-off')
  expect(app.texts()).toContain('· 已在设置中关闭')
  await app.keyboard.press('mod+a')
  await app.type('id:rich', 'x')
  expect(app.shows('id:link-tip')).toBe(false)
}, 25000)

test('replacing one match at a time follows the caret, and the source editor replaces with UTF-16 columns', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: 'Lake\n\nLake and Lake' })
  await app.keyboard.press('mod+f')
  await app.type('id:query', 'lake')
  await app.waitFor('text:1/3')
  await app.press('id:next')
  await app.press('id:toggle-replace')
  await app.type('id:replacement', 'Sea')
  await app.press('id:replace')
  await app.waitFor('text:2/2')
  await app.press('id:find-close')
  expect(await source(app)).toBe('Lake\n\nSea and Lake')
  await app.keyboard.press('mod+n')
  await app.keyboard.press('mod+/')
  await app.paste('id:source', { text: '山 🌊山山' })
  await app.keyboard.press('mod+f')
  // The last query comes back selected, so the first key typed replaces it.
  await app.keyboard.press('x')
  await app.waitUntil(() => app.value('id:query') === 'x')
  await app.clear('id:query')
  await app.type('id:query', '山')
  await app.waitFor('text:3')
  await app.press('id:next')
  await app.waitUntil(() => app.texts().some(text => /^[123]\/3$/.test(text)))
  await app.press('id:toggle-replace')
  await app.clear('id:replacement')
  await app.type('id:replacement', '海岸')
  await app.press('id:replace-all')
  await app.press('id:find-close')
  expect(app.value('id:source')).toBe('海岸 🌊海岸海岸')
}, 20000)

test('documents close from their list after asking on a card of TypeDown’s own, and the title is typed over in place',
  async () => {
  const app = await launch()
  await app.type('id:rich', 'one')
  expect(app.shows('id:dirty')).toBe(true)
  await app.keyboard.press('mod+n')
  await app.type('id:rich', 'two')
  await app.waitFor('id:doc-1')
  // The edited documents wear the amber dot in the list and beside the title.
  expect(['doc-dirty-0', 'doc-dirty-1', 'dirty'].map(id => app.shows('id:' + id))).toEqual([true, true, true])
  await app.hover('id:doc-1')
  await app.press('id:doc-close-1')
  await app.waitFor('id:confirm-title')
  // The card names the document and says what is at stake. Its answers stand at the right, the primary one last.
  expect(app.texts()).toContain('保存对「未命名」的修改？')
  expect(app.texts()).toContain('不保存将丢弃这个文稿中未保存的编辑。')
  const answers = ['confirm-discard', 'confirm-cancel', 'confirm-primary']
  expect(answers.map(id => app.accessibility('id:' + id)?.label)).toEqual(['不保存', '取消', '保存'])
  const [discard, cancel, save] = answers.map(id => box(app, id)), title = box(app, 'confirm-title')
  expect(discard.x + discard.width).toBeLessThan(cancel.x)
  expect(cancel.x + cancel.width).toBeLessThan(save.x)
  expect(discard.x).toBeGreaterThan(title.x + 120)
  expect(Math.abs(save.x + save.width - (title.x + title.width))).toBeLessThan(1)
  expect(Math.abs(save.y - cancel.y) + Math.abs(save.y - discard.y)).toBeLessThan(1)
  expect(save.y).toBeGreaterThan(title.y + title.height)
  // Paper, one radius, a hairline: the same card in every corner of the app.
  expect(app.viewStyle('id:confirm-primary')?.cornerRadii).toEqual([7, 7, 7, 7])
  // The card has the keyboard. What is typed while it is up goes nowhere, also when the window changes size
  // under it. Escape cancels it, and the document has the keyboard again.
  await app.keyboard.press('x')
  await app.setViewport(1000, 700)
  await app.keyboard.press('y')
  await app.setViewport(1090, 750)
  expect(app.texts().includes('two')).toBe(true)
  await app.keyboard.press('escape')
  await app.waitFor('id:confirm-title', { state: 'gone' })
  expect(app.shows('id:doc-1')).toBe(true)
  await app.keyboard.press('z')
  await app.waitUntil(() => app.texts().includes('twoz'))
  await app.press('id:doc-close-1')
  await app.waitFor('id:confirm-cancel')
  await app.press('id:confirm-cancel')
  await app.waitFor('id:confirm-title', { state: 'gone' })
  expect(app.texts().includes('twoz')).toBe(true)
  await app.press('id:doc-close-1')
  await app.waitFor('id:confirm-discard')
  await app.press('id:confirm-discard')
  await app.waitFor('id:doc-1', { state: 'gone' })
  expect(app.texts().includes('one')).toBe(true)
  // Not one dialog or menu of the system's came up.
  expect([app.dialogs().length, app.menu()]).toEqual([0, null])
  // The title in the bar is typed over in place. Escape leaves it as it was; Return names the draft, which its
  // first save then offers.
  expect(app.accessibility('id:doc-title')?.label).toBe('未命名')
  await app.press('id:doc-title')
  await app.waitFor('id:doc-title-input')
  expect(app.value('id:doc-title-input')).toBe('未命名')
  await app.keyboard.press('escape')
  await app.waitFor('id:doc-title-input', { state: 'gone' })
  expect(app.accessibility('id:doc-title')?.label).toBe('未命名')
  await app.press('id:doc-title')
  await app.waitFor('id:doc-title-input')
  await app.clear('id:doc-title-input')
  await app.type('id:doc-title-input', '周记')
  await app.submit('id:doc-title-input')
  await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '周记')
  expect([app.accessibility('id:doc-0')?.label, app.shows('id:doc-title-input')]).toEqual(['周记', false])
  await app.waitFor('id:open-folder')
  // The sidebar folds away from its switch in the capsule, which stays where it was, and comes back from it.
  const at = box(app, 'do-sidebar')
  await app.press('id:do-sidebar')
  expect(app.shows('id:side')).toBe(false)
  expect([box(app, 'do-sidebar').x, box(app, 'do-sidebar').y]).toEqual([at.x, at.y])
  await app.press('id:do-sidebar')
  expect(app.shows('id:open-folder')).toBe(true)
}, 20000)

test('the ≡ menu is TypeDown’s own: six groups, keys in one column, and arrows that walk and choose its rows', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 山\n\ntext' })
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  const groups = ['file', 'edit', 'paragraph', 'format', 'table', 'view']
  expect(groups.map(id => app.accessibility('id:menu-tab-' + id)?.label)).toEqual(['文件', '编辑', '段落', '格式', '表格',
    '视图'])
  expect(groups.map(id => app.accessibility('id:menu-tab-' + id)?.selected)).toEqual([true, false, false, false, false,
    false])
  // The menu hangs under its button at the top left, inside the window. Rows are 28 points tall.
  const card = box(app, 'paper-menu'), button = box(app, 'menu'), row = box(app, 'menu-new')
  expect(card.y).toBeGreaterThan(button.y + button.height)
  expect(Math.abs(card.x - button.x)).toBeLessThan(1.5)
  expect([card.width, row.height]).toEqual([324, 28])
  expect(card.y + card.height).toBeLessThan(750)
  expect(app.viewStyle('id:paper-menu')?.cornerRadii).toEqual([8, 8, 8, 8])
  // Every row with a key shows it in the platform's words, and those rows come first, so the keys stand in one
  // column. What cannot act on an untitled document is dimmed.
  const save = app.accessibility('id:menu-save')!
  expect([save.role, save.label, save.disabled]).toEqual(['menuitem', '保存', false])
  expect(app.texts().some(text => /^(⌘S|Ctrl\+S)$/.test(text))).toBe(true)
  expect(['versions', 'compare', 'reload', 'closeFolder'].map(id => app.accessibility('id:menu-' + id)?.disabled)).toEqual([
    true, true, true, true])
  expect(app.enabled('id:menu-reload')).toBe(false)
  expect(box(app, 'menu-settings').y).toBeLessThan(box(app, 'menu-openFolder').y)
  expect(app.texts().some(text => /^(⌘,|Ctrl\+,)$/.test(text))).toBe(true)
  // The arrows walk the rows and the groups, and Return chooses: the view group's typewriter row is checked.
  await app.keyboard.press('left')
  expect(app.accessibility('id:menu-tab-view')?.selected).toBe(true)
  expect(app.accessibility('id:menu-typewriter')).toMatchObject({ role: 'menuitemcheckbox', checked: 'false' })
  for (const id of ['palette', 'sidebar', 'outline', 'source', 'focus', 'stats']) {
    expect(app.shows('id:menu-' + id)).toBe(true)
  }
  expect(app.shows('id:menu-files')).toBe(false)
  expect(app.shows('id:menu-read')).toBe(false)
  await app.keyboard.press('end')
  await app.keyboard.press('home')
  for (let i = 0; i < 5; i++) await app.keyboard.press('down')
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
  await app.press('id:menu-tab-table')
  expect(app.enabled('id:menu-addRowAfter')).toBe(false)
  // Escape closes it, and so does a press beside it. The document was not typed into meanwhile.
  await app.keyboard.press('escape')
  await app.waitFor('id:paper-menu', { state: 'gone' })
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.press('id:menu-backdrop', { position: { x: 40, y: 400 } })
  await app.waitFor('id:paper-menu', { state: 'gone' })
  await app.keyboard.press('f9')
  expect(await source(app)).toBe('# 山\n\ntext')
  expect([app.dialogs().length, app.menu()]).toEqual([0, null])
}, 30000)

test('the window is quiet: the menu above, the title, four tools in a capsule below, the count at the bottom right',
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
  // The files have no rule beside them; the rail is held to the page by a hairline at its left edge alone.
  expect(app.viewStyle('id:side')?.borderWidths ?? [0, 0, 0, 0]).toEqual([0, 0, 0, 0])
  expect(app.viewStyle('id:outline-rail')?.borderWidths).toEqual([0, 0, 0, 1])
  // Top left: the menu, in the files' column (past the traffic lights on macOS), and the title in the middle of the page with nothing beside it. The
  // top right is the system's window buttons alone: no find, no source, no outline switch, no name for the rail.
  const menu = box(app, 'menu'), title = box(app, 'doc-title')
  expect([menu.x - side.x < 96, menu.y < 24, menu.x + menu.width < side.x + side.width]).toEqual([true, true, true])
  expect(Math.abs(title.x + title.width / 2 - (page.x + page.width / 2))).toBeLessThan(2)
  expect([Math.abs(title.y + title.height / 2 - (menu.y + menu.height / 2)) < 1, title.x > page.x]).toEqual([true, true])
  expect(app.texts()).not.toContain('大纲')
  expect(app.viewStyle('id:outline-rail')?.backgroundColor).toBe(app.viewStyle('id:shell')?.backgroundColor)
  expect(['tab-strip', 'do-new', 'do-more'].map(id => app.shows('id:' + id))).toEqual([false, false, false])
  expect([app.accessibility('id:doc-title')?.label, app.accessibility('id:menu')?.label]).toEqual(['未命名', '菜单'])
  // In the files' bar stands the menu alone. The files' switch, the outline's, the source's and Preferences float
  // in a capsule of glass at the window's lower left, side by side. All are 28-point ink-only buttons.
  const tools = ['menu', 'do-sidebar', 'do-outline', 'do-source', 'do-settings'], boxes = tools.map(id => box(app, id))
  const dock = box(app, 'dock')
  expect(app.accessibility('id:dock')?.role).toBe('toolbar')
  expect(boxes.every(b => b.width === 28 && b.height === 28)).toBe(true)
  expect(boxes.slice(1).every(b => Math.abs(b.y - boxes[1].y) < 0.5 && b.x >= dock.x && b.y >= dock.y &&
    b.x + b.width <= dock.x + dock.width && b.y + b.height <= dock.y + dock.height)).toBe(true)
  expect(tools.map(id => app.accessibility('id:' + id)?.label)).toEqual(['菜单', '文件侧栏', '大纲', '源码模式', '设置'])
  // The capsule is round and blurs what lies under it, and its ink is whole, so it can be read; so is the count's.
  for (const id of ['dock', 'status']) expect([app.viewStyle('id:' + id)?.cornerRadii?.[0]! > 13,
    Math.round(app.viewStyle('id:' + id)!.opacity! * 100)]).toEqual([true, 100])
  // It is seen at rest as well: an edge and a fill of its own, with nothing under the pointer.
  for (const id of ['dock', 'status']) {
    const style = app.viewStyle('id:' + id)!
    expect(style.borderWidths).toEqual([1, 1, 1, 1])
    expect(style.backgroundColor).toBeTruthy()
  }
  expect([dock.x - side.x, height - (dock.y + dock.height)].every(gap => gap > 8 && gap < 24)).toBe(true)
  expect(dock.x + dock.width).toBeLessThan(side.x + side.width)
  // A wheel over the page ends a jump that is on its way.
  expect(await readFile(resolve('src/shell.tsx'), 'utf8')).toContain('onLayout={relayout} onWheel={cancelReach}')
  // The four of the capsule stand side by side with no gap, and find is not among them.
  expect([2, 3, 4].map(i => boxes[i].x - boxes[i - 1].x)).toEqual([28, 28, 28])
  expect(app.shows('id:do-find')).toBe(false)
  // They have one look, the ink alone: no tile under the pointer and none when on.
  expect(await readFile(resolve('src/panels.tsx'), 'utf8')).toContain("p.plain ? '' : p.on ? 'bg-accent'")
  // Outline is the Lucide indent icon, and nothing else is drawn on the top right of the page.
  expect(await readFile(resolve('src/icons.ts'), 'utf8')).toContain("indent from '../resources/lucide/indent.svg'")
  expect(await readFile(resolve('src/shell.tsx'), 'utf8')).toContain('<Do plain id="outline" icon="indent"')
  // Bottom right of the window: the count's capsule, on one line, over the foot of the outline.
  const status = box(app, 'status'), stats = box(app, 'stats'), shell = box(app, 'shell')
  expect(app.texts().some(text => /^\d+ 字 · \d+ 分钟$/.test(text))).toBe(true)
  expect(status.width - stats.width).toBeLessThan(3)
  // The foot of the window has one baseline for the count's capsule: 12 points above it.
  expect(height - status.y - status.height).toBe(12)
  expect(stats.height).toBeLessThan(30)
  expect(app.viewStyle('id:status')?.cornerRadii?.[0]).toBeGreaterThan(13)
  expect([shell.x + shell.width - (status.x + status.width), height - (status.y + status.height)]
    .every(gap => gap > 8 && gap < 24)).toBe(true)
  expect(status.x).toBeGreaterThan(box(app, 'outline-rail').x)
  expect(page.x).toBeGreaterThanOrEqual(side.x + side.width - 0.5)
  // Typewriter Mode says so in the capsule, and a press on its name turns it off.
  await app.keyboard.press('f9')
  await app.waitFor('id:typewriter-badge')
  expect(app.texts()).toContain('打字机')
  expect(box(app, 'status').height).toBe(32)
  await app.press('id:typewriter-badge')
  await app.waitFor('id:typewriter-badge', { state: 'gone' })
  for (const id of ['do-read', 'do-versions', 'do-palette', 'do-focus', 'do-typewriter', 'do-stats']) {
    expect(app.shows('id:' + id)).toBe(false)
  }
  await app.press('id:stats')
  await app.waitFor('id:word-count')
  // The capsule has the numbers of the document, so they are not said again.
  for (const label of ['字数', '字符', '行数', '预计阅读']) expect(app.texts()).not.toContain(label)
  // With nothing selected there is no row for the selection.
  expect(app.texts()).not.toContain('选区')
  expect(['focus', 'typewriter'].map(id => app.accessibility('id:' + id)?.checked)).toEqual(['false', 'false'])
  expect(app.texts().filter(text => /^(专注模式|打字机模式|阅读模式)  \S+$/.test(text))).toEqual([])
  expect(['专注模式', '打字机模式'].every(name => app.texts().includes(name))).toBe(true)
  await app.keyboard.press('escape')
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
  // The pill is laid at the head of the list and moved down by the rows above the marked one, 30 points each; no
  // row has a fill of its own. A host that reports a view where it is drawn has it on the marked row, one that
  // reports where it is laid out on the first.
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
  // The rail keeps room at its foot for the count, so no heading lies under the capsule.
  const clear = rail.y + rail.height - (box(app, 'outline').y + box(app, 'outline').height)
  expect(clear).toBeGreaterThanOrEqual(44)
}, 30000)

test('folded away, the files leave the menu at the page’s top left, and the capsules keep the corners',
  async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 雪山\n\ntext' })
  await app.waitFor('id:heading-0')
  await app.press('id:do-sidebar')
  await app.waitFor('id:side', { state: 'gone' })
  const { width, height } = box(app, 'shell'), dock = box(app, 'dock'), page = box(app, 'rich')
  const top = box(app, 'menu')
  // The menu stands alone at the left of the page's top bar. On macOS the window's own buttons stand before it.
  // The capsule of the four floats over the page's lower left corner.
  expect([top.x - page.x < 96, top.y < 24, top.x + top.width < width / 2]).toEqual([true, true, true])
  expect([top.width, top.height]).toEqual([28, 28])
  expect([dock.x - page.x, height - (dock.y + dock.height)].every(gap => gap > 8 && gap < 24)).toBe(true)
  expect(['do-sidebar', 'do-outline', 'do-source', 'do-settings'].map(id => box(app, id).x - dock.x).map(Math.round))
    .toEqual([3, 31, 59, 87])
  // The title stays centered on the page.
  const menu = box(app, 'menu'), title = box(app, 'doc-title')
  expect([menu.x - page.x < 96, menu.y < 24]).toEqual([true, true])
  expect(Math.abs(title.x + title.width / 2 - (page.x + page.width / 2))).toBeLessThan(2)
  // The count lies in the window's bottom right corner, whatever the outline does.
  const gaps = () => { const status = box(app, 'status')
    return [width - (status.x + status.width), height - (status.y + status.height)].every(gap => gap > 8 && gap < 24) }
  expect(gaps()).toBe(true)
  await app.press('id:do-outline')
  await app.waitFor('id:outline-rail', { state: 'gone' })
  expect(gaps()).toBe(true)
  await app.press('id:do-sidebar')
  await app.waitFor('id:side')
  expect(app.shows('id:do-settings')).toBe(true)
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
}, 30000)

test('long titles stay on one line in the bar and in the list of open documents, however narrow the window', async () =>
  inFolder(async root => {
    const names = ['这是一个非常非常长的中文文稿标题用来检查列表与标题栏不会互相重叠.md', 'quarterly-planning-notes-2026-final-v3.md',
      '短.md', 'A really long English document title that must end early.md', '另一个很长很长的标题测试文件名称与路径.md']
    for (const name of names) await writeFile(join(root, name), '# ' + name)
    const app = await launch()
    for (const name of names) await openPath(app, join(root, name))
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === names[4])
    // A note opens with its caret in its title, and the outline marks that section before anything is pressed.
    await app.waitUntil(() => app.accessibility('id:heading-0')?.selected === true)
    expect(app.count('id:outline-mark')).toBe(1)
    await app.type('id:rich', 'x')
    await app.waitFor('id:dirty')
    await app.waitFor('id:doc-4')
    const check = (width: number, live: number) => {
      const side = box(app, 'side'), rows = names.map((_, i) => box(app, `doc-${i}`))
      rows.forEach((row, i) => {
        const title = box(app, `doc-title-${i}`), close = box(app, `doc-close-${i}`)
        // Rows of 30 points, two apart. A title ends in an ellipsis before the close button, inside the pane.
        expect(row.height).toBe(30)
        if (i) expect(row.y - rows[i - 1].y).toBe(32)
        expect(title.height).toBeLessThan(24)
        expect(title.x + title.width).toBeLessThan(close.x + 0.5)
        expect(close.x + close.width).toBeLessThan(side.x + side.width + 0.5)
      })
      expect(names.map((_, i) => app.accessibility(`id:doc-${i}`)?.label)).toEqual(names)
      expect(names.map((_, i) => app.accessibility(`id:doc-${i}`)?.selected)).toEqual(names.map((_, i) => i === live))
      // The dot of the edited document stands between its title and its close button.
      const dot = box(app, 'doc-dirty-4'), last = box(app, 'doc-title-4')
      expect(dot.x).toBeGreaterThan(last.x + last.width - 0.5)
      expect(dot.x + dot.width).toBeLessThan(box(app, 'doc-close-4').x + 0.5)
      // In the bar the title stays on its line inside the page, and the dot follows it. The tools at the foot of
      // the files stay inside the window.
      const bar = box(app, 'doc-title'), page = box(app, 'rich'), source = box(app, 'do-source')
      expect(app.accessibility('id:doc-title')?.label).toBe(names[live])
      expect([bar.x > page.x - 0.5, bar.x + bar.width < page.x + page.width + 0.5, bar.height < 30]).toEqual([true,
        true, true])
      expect(source.x + source.width).toBeLessThan(width + 0.5)
    }
    check(1090, 4)
    await app.setViewport(680, 460)
    await app.waitUntil(() => box(app, 'do-source').x + box(app, 'do-source').width < 680)
    check(680, 4)
    // Ctrl+Tab goes on to the next document, the first after the last, and the list marks it.
    await app.keyboard.press('ctrl+tab')
    await app.waitUntil(() => app.accessibility('id:doc-0')?.selected === true)
    check(680, 0)
  }), 40000)

// A row drawn in a cell used before once slid in from far above the list, so a folder opened a second time showed
// a gap where its first row belongs. The clock stands still here: a row that is on its way is seen on its way.
// The native hosts of macOS and Linux cannot stop it, and there only where the rows end up is asked.
test('a folder opened again shows every row in its place at once', async () => inFolder(async root => {
  for (const dir of ['甲', '乙']) { await mkdir(join(root, dir))
    for (const n of [1, 2, 3]) await writeFile(join(root, dir, `${dir}${n}.md`), '# x') }
  await writeFile(join(root, '末.md'), '# x')
  const app = await open('../App.tsx', { platform: 'macos', width: 1090, height: 750, locale: 'zh-CN', clock: {} })
  await app.waitFor('id:shell')
  await openPath(app, root)
  await app.waitFor('id:file-甲')
  const inPlace = (dir: string, shown: boolean) => { const top = box(app, 'file-' + dir).y
    expect([1, 2, 3].map(n => app.layout(`id:file-${dir}${n}.md`)).map(row => row && Math.round(row.y - top)))
      .toEqual(shown ? [30, 60, 90] : [null, null, null]) }
  // What is under the folders is read ahead, a moment after they are listed.
  await app.wait(1000)
  const stops = await (async () => { await app.clock!.pause(); await app.clock!.resume(); return true })().catch(e => {
    if (e?.code === 'ERR_NSH_TEST_UNSUPPORTED' || /unsupported here/.test(String(e?.message))) return false; throw e })
  for (const dir of ['甲', '乙', '甲']) for (const shown of [true, false]) {
    if (stops) app.clock!.pause()
    await app.press('id:file-' + dir)
    if (stops) { inPlace(dir, shown); app.clock!.resume() }
    await app.wait(stops ? 400 : 1000)
    inPlace(dir, shown)
  }
}), 40000)

test('a folder is chosen in TypeDown’s own browser, left with one press, and its notes are made and renamed in the tree',
  async () => inFolder(async root => {
    await mkdir(join(root, '归档'))
    await writeFile(join(root, '山湖.md'), '# 山湖\n\nLake')
    const app = await launch()
    // No folder is open at first: the pane lists the open documents, and the one way to a folder is the button at
    // their head. Nothing under them says it a second time.
    await app.waitFor('id:open-folder')
    expect([app.shows('id:tree'), app.shows('id:close-folder'), app.shows('id:open-folder-row'),
      app.texts().filter(text => text.includes('打开文件夹')).length]).toEqual([false, false, false, 0])
    expect(app.texts()).not.toContain('还没有打开文件夹')
    await app.press('id:open-folder')
    await app.waitFor('id:folder-panel')
    expect(app.texts()).toContain('选择工作文件夹')
    // The places and the path come a moment after the panel, each once the disk has answered, in either order.
    await app.waitFor('id:place-home')
    await app.waitFor('id:crumb-0')
    for (const id of ['place-home', 'folder-up', 'crumbs', 'folder-list', 'folder-new', 'folder-cancel', 'folder-choose']) {
      expect(app.shows('id:' + id)).toBe(true)
    }
    expect(app.accessibility('id:folder-choose')?.label).toBe('打开此文件夹')
    await app.press('id:folder-cancel')
    await app.waitFor('id:folder-panel', { state: 'gone' })
    expect(app.shows('id:open-folder')).toBe(true)
    // A path opens the folder too. Its name heads the tree beside the four buttons, the last of which leaves it.
    await openPath(app, root)
    await app.waitFor('id:file-山湖.md')
    expect(app.texts()).toContain(basename(root))
    const ids = ['new-note', 'new-folder', 'open-folder', 'all-files', 'close-folder'], tools = ids.map(id => box(app, id))
    tools.forEach((tool, i) => { if (i) expect(tool.x).toBeGreaterThan(tools[i - 1].x + tools[i - 1].width - 0.5) })
    expect(ids.map(id => app.accessibility('id:' + id)?.label)).toEqual(['新建文稿', '新建文件夹', '切换文件夹…',
      '显示非 Markdown 文件', '退出文件夹'])
    // The five tools are compact (24 points), so the folder's name keeps room to be read.
    expect(tools.map(tool => [tool.width, tool.height])).toEqual(ids.map(() => [24, 24]))
    expect(box(app, 'folder-name').width).toBeGreaterThan(70)
    // The untitled document is not in the folder, so it is listed above it with the open documents.
    expect([app.accessibility('id:doc-0')?.label, app.shows('id:open-new')]).toEqual(['未命名', true])
    // The browser starts in the open folder: its subfolders are listed, a new one is made and entered.
    await app.press('id:open-folder')
    await app.waitFor('id:folder-row-0')
    expect(app.accessibility('id:folder-row-0')?.label).toBe('归档')
    expect(app.texts()).toContain('1 篇 Markdown 文稿')
    await app.press('id:folder-new')
    await app.type('id:folder-name', '草稿')
    await app.press('id:folder-create')
    await app.waitUntil(() => app.texts().includes('这里没有子文件夹。') && !app.shows('id:folder-row-0'))
    await app.press('id:folder-up')
    await app.waitFor('id:folder-row-1')
    expect([0, 1].map(i => app.accessibility(`id:folder-row-${i}`)?.label)).toEqual(['归档', '草稿'])
    await app.press('id:folder-row-0')
    await app.waitUntil(() => app.texts().includes('这里没有子文件夹。') && !app.shows('id:folder-row-0'))
    await app.press('id:folder-choose')
    await app.waitFor('id:folder-panel', { state: 'gone' })
    await app.waitUntil(() => app.texts().includes('这个文件夹里没有 Markdown 文件。'))
    // The folder around it is a row of the menu of the open folder.
    await app.rightClick('id:folder-name')
    await app.waitFor('id:menu-parent')
    expect(app.accessibility('id:menu-parent')?.label).toBe('打开上级文件夹')
    await app.press('id:menu-parent')
    await app.waitFor('id:file-山湖.md')
    // A note is named in a row of its own in the tree, the name chosen up to its extension, so a key typed takes
    // its place. A taken name is refused under the folder's name, and the row stays for another.
    await app.press('id:new-note')
    await app.waitFor('id:naming-input')
    expect([app.value('id:naming-input'), app.shows('id:confirm-input')]).toEqual(['未命名.md', false])
    await app.keyboard.press('x')
    await app.waitUntil(() => app.value('id:naming-input') === 'x.md')
    await app.clear('id:naming-input')
    await app.type('id:naming-input', '山湖')
    await app.submit('id:naming-input')
    await app.waitFor('id:naming-problem')
    expect(app.texts()).toContain('同名文件或文件夹已存在')
    await app.clear('id:naming-input')
    await app.type('id:naming-input', '周报')
    await app.submit('id:naming-input')
    await app.waitFor('id:file-周报.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '周报.md')
    expect([app.shows('id:naming-input'), app.shows('id:naming-problem')]).toEqual([false, false])
    // A folder is named the same way, and Escape leaves nothing made.
    await app.press('id:new-folder')
    await app.waitFor('id:naming-input')
    expect(app.value('id:naming-input')).toBe('新建文件夹')
    await app.keyboard.press('escape')
    await app.waitFor('id:naming-input', { state: 'gone' })
    expect((await readdir(root)).sort()).toEqual(['山湖.md', '归档', '周报.md', '草稿'].sort())
    // The note that is open is the tree's selected row, with no bar beside it.
    expect([app.count('id:file-mark'), app.accessibility('id:file-周报.md')?.selected]).toEqual([0, true])
    // The menu of a row is TypeDown's too, from the right button and from the row's ⋯.
    await app.rightClick('id:file-周报.md')
    await app.waitFor('id:paper-menu')
    for (const id of ['newNote', 'newFolder', 'rename', 'trash', 'copyPath', 'copyAiContext', 'reveal']) {
      expect(app.accessibility('id:menu-' + id)?.role).toBe('menuitem')
    }
    expect([box(app, 'paper-menu').width, box(app, 'menu-rename').height, app.menu()]).toEqual([232, 28, null])
    await app.press('id:menu-rename')
    await app.waitFor('id:confirm-input')
    expect(app.value('id:confirm-input')).toBe('周报.md')
    await app.clear('id:confirm-input')
    await app.type('id:confirm-input', '月报')
    await app.submit('id:confirm-input')
    await app.waitFor('id:file-月报.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '月报.md')
    expect([app.shows('id:file-周报.md'), (await readdir(root)).sort()]).toEqual([false, ['山湖.md', '归档', '月报.md',
      '草稿'].sort()])
    await app.hover('id:file-月报.md')
    await app.press('id:file-menu-月报.md')
    await app.waitFor('id:menu-newFolder')
    await app.keyboard.press('escape')
    await app.waitFor('id:paper-menu', { state: 'gone' })
    // Reloading over an edit asks on the card, and Return takes its primary answer.
    await app.type('id:rich', 'unsaved')
    await app.waitFor('id:dirty')
    await app.press('id:menu')
    await app.waitFor('id:paper-menu')
    await app.press('id:menu-tab-file')
    await app.press('id:menu-reload')
    await app.waitFor('id:confirm-title')
    expect(app.texts()).toContain('放弃编辑并重新载入？')
    await app.keyboard.press('enter')
    await app.waitFor('id:dirty', { state: 'gone' })
    expect([app.texts().includes('unsaved'), await readFile(join(root, '月报.md'), 'utf8')]).toEqual([false, ''])
    // One press on a note opens it; one on a folder opens or closes it.
    await app.press('id:file-山湖.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '山湖.md')
    expect(app.accessibility('id:file-山湖.md')?.selected).toBe(true)
    await app.press('id:file-月报.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '月报.md')
    // Leaving the folder takes its documents along. One with edits asks first, and a question left unanswered
    // keeps the folder and the documents as they were.
    await app.type('id:rich', 'kept?')
    await app.waitFor('id:dirty')
    await app.press('id:close-folder')
    await app.waitFor('id:confirm-title')
    expect(app.texts()).toContain('保存对「月报.md」的修改？')
    await app.press('id:confirm-cancel')
    await app.waitFor('id:confirm-title', { state: 'gone' })
    expect([app.shows('id:tree'), app.accessibility('id:doc-title')?.label]).toEqual([true, '月报.md'])
    await app.press('id:close-folder')
    await app.waitFor('id:confirm-discard')
    await app.press('id:confirm-discard')
    await app.waitFor('id:tree', { state: 'gone' })
    // Those as they are on disk close without a word: what is left is one empty page, and nothing was written.
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '未命名')
    expect([app.count('id:doc-1'), app.shows('id:recent-folders'), await readFile(join(root, '月报.md'), 'utf8')])
      .toEqual([0, false, ''])
    await app.waitUntil(() => JSON.parse(app.storage().workspace ?? '{}').folder === '')
    // The folders opened before are offered where a folder is chosen, not in the sidebar.
    await app.press('id:open-folder')
    await app.waitFor('id:recent-place-0')
    expect(app.accessibility('id:recent-place-0')?.label).toBe(basename(root))
    await app.press('id:recent-place-0')
    await app.waitUntil(() => [0, 1, 2, 3].some(i => app.accessibility('id:crumb-' + i)?.label === root))
    await app.press('id:folder-choose')
    await app.waitFor('id:file-山湖.md')
    expect([app.dialogs().length, app.menu()]).toEqual([0, null])
  }), 60000)

test('a row of the tree is as wide as the pane: a long name ends before the ⋯ at its end, at any width of the sidebar',
  async () => inFolder(async root => {
    const names = ['2026 年度产品路线图与季度复盘（完整长标题版本，用于检查文件树的行宽）.md', '短.md']
    for (const name of names) await writeFile(join(root, name), '# ' + name)
    const app = await launch()
    await openPath(app, root)
    await app.waitFor('id:file-短.md')
    const check = () => {
      const tree = box(app, 'tree')
      for (const name of names) {
        const row = box(app, 'file-' + name), more = box(app, 'file-menu-' + name)
        // The row lies inside the tree and its button is at the end of it: at the edge of the pane beside a short
        // name too, and never past that edge, where a long name used to push it out of reach.
        expect(row.x).toBeGreaterThan(tree.x)
        expect(row.x + row.width).toBeLessThan(tree.x + tree.width + 0.5)
        expect(more.x + more.width).toBeLessThan(row.x + row.width + 0.5)
        expect(tree.x + tree.width - (more.x + more.width)).toBeLessThan(12)
      }
    }
    check()
    // The rows follow the sidebar when it is made wider.
    const before = box(app, 'side').width
    await app.drag('id:splitter', { x: 60 })
    await app.waitUntil(() => box(app, 'side').width > before + 40)
    await app.waitUntil(() => box(app, 'file-短.md').width > before + 24)
    check()
  }), 30000)

test('Quick Open narrows to the notes that hold the query, and Return on a typed path opens it, a folder of open notes too',
  async () => inFolder(async root => {
    for (const name of ['山湖.md', '周报.md', '月报.md']) await writeFile(join(root, name), '')
    const app = await launch(), ask = 'label:搜索文件名，或输入完整路径'
    // A note of the folder is open and recent. The folder is what was typed, and it is what Return opens.
    await openPath(app, join(root, '山湖.md'))
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '山湖.md')
    await openPath(app, root)
    await app.waitFor('id:file-周报.md')
    // Opening the folder opened no other note: the one in it is marked in the tree, and no other is open.
    expect([app.accessibility('id:doc-title')?.label, app.shows('id:open-docs')]).toEqual(['山湖.md', false])
    // With the files folded away, these two names are on screen only as rows of Quick Open.
    await app.press('id:do-sidebar')
    await app.waitFor('id:tree', { state: 'gone' })
    const rows = () => ['周报.md', '月报.md'].filter(name => app.texts().includes(name)).join()
    expect(rows()).toBe('')
    await app.keyboard.press('mod+p')
    await app.waitUntil(() => rows() === '周报.md,月报.md')
    // A query that no name or path holds leaves no row, and one that a name holds leaves that note's.
    await app.type(ask, '周末')
    await app.waitUntil(() => rows() === '' && app.texts().includes('没有匹配项'))
    await app.clear(ask)
    await app.type(ask, '周')
    await app.waitUntil(() => rows() === '周报.md')
    await app.keyboard.press('enter')
    await app.waitFor('id:panel', { state: 'gone' })
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '周报.md')
    // Both notes are open now. Quick Open lists them first, the one shown included, before the recent files.
    await app.keyboard.press('mod+p')
    await app.waitFor('id:chooser')
    expect(app.texts()).toContain('已打开文稿')
    await app.keyboard.press('escape')
  }), 30000)

test('the files and the outline fold on their own, and a narrow window or Focus Mode puts the outline away',
  async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 雪山\n\ntext\n\n## 山脚\n\nLake' })
  await app.waitFor('id:heading-1')
  // The page stands between the two, and the source's scroll bar runs down the page's right edge.
  const side = box(app, 'side'), rail = box(app, 'outline-rail'), page = box(app, 'rich')
  expect([page.x > side.x + side.width - 3, page.x + page.width < rail.x + 0.5]).toEqual([true, true])
  await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  const source = box(app, 'source')
  expect([Math.abs(source.x - page.x) < 0.5, Math.abs(source.x + source.width - rail.x) < 0.5]).toEqual([true, true])
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  // Each folds with its key or its switch, and the other stays.
  await app.keyboard.press('mod+shift+o')
  await app.waitFor('id:outline-rail', { state: 'gone' })
  expect([app.shows('id:side'), app.shows('id:do-outline')]).toEqual([true, true])
  await app.press('id:do-outline')
  await app.waitFor('id:outline-rail')
  await app.keyboard.press('mod+shift+l')
  await app.waitFor('id:side', { state: 'gone' })
  expect(app.shows('id:outline-rail')).toBe(true)
  await app.press('id:do-sidebar')
  await app.waitFor('id:side')
  await app.waitUntil(() => /"showFiles":true/.test(app.storage().preferences ?? '') &&
    /"showOutline":true/.test(app.storage().preferences ?? ''))
  // A window narrower than 980 points leaves the rail out; its switch shows it for a while, and that is not kept.
  await app.setViewport(900, 700)
  await app.waitFor('id:outline-rail', { state: 'gone' })
  await app.press('id:do-outline')
  await app.waitFor('id:outline-rail')
  await app.press('id:do-outline')
  await app.waitFor('id:outline-rail', { state: 'gone' })
  await app.setViewport(1090, 750)
  await app.waitFor('id:outline-rail')
  // Focus Mode puts both away, and brings them back as they were.
  await app.keyboard.press('f8')
  await app.waitFor('id:outline-rail', { state: 'gone' })
  expect(app.shows('id:side')).toBe(false)
  await app.keyboard.press('f8')
  await app.waitFor('id:outline-rail')
  expect(app.shows('id:side')).toBe(true)
}, 30000)

test('the outline is as wide as it is dragged, a title it cuts is told whole, and a small window keeps its page',
  async () => {
  const app = await launch(), long = '正文版本 A: for the first release of all'
  await app.paste('id:rich', { text: `# 短\n\ntext\n\n## ${long}\n\nLake` })
  await app.waitFor('id:heading-1')
  const width = () => box(app, 'outline-rail').width, before = width()
  await app.hover('id:heading-0')
  await new Promise(done => setTimeout(done, 700))
  expect(app.shows('id:outline-title')).toBe(false)
  await app.hover('id:heading-1')
  await app.waitFor('id:outline-title')
  await app.hover('id:rich')
  await app.waitFor('id:outline-title', { state: 'gone' })
  // Its edge moves with the pointer: to the left makes it wider, and the rows and the page follow. The window of a
  // CI host is 1024 points wide, where the page leaves the rail 360 at most: the title is one that fits there.
  const row = box(app, 'heading-1').width
  await app.drag('id:rail-splitter', { x: -200 })
  await app.waitUntil(() => width() > before + 100)
  await app.waitUntil(() => box(app, 'heading-1').width > row + 100)
  const page = box(app, 'rich'), rail = box(app, 'outline-rail')
  expect(page.x + page.width).toBeLessThan(rail.x + 0.5)
  await app.waitUntil(() => /"railWidth":4\d\d/.test(app.storage().preferences ?? ''))
  // Wide enough, the title is whole in its row and nothing comes up beside it.
  await app.hover('id:heading-1')
  await new Promise(done => setTimeout(done, 700))
  expect(app.shows('id:outline-title')).toBe(false)
  // Two presses on the edge make the rail as wide as its longest title, no wider, and that title is whole.
  await app.drag('id:rail-splitter', { x: 400 })
  await app.waitUntil(() => width() < before - 20)
  const narrow = width()
  // They count as two presses only when the second comes soon, which a busy host can miss: pressed again then.
  const apart: number[] = []
  for (let i = 0; i < 5 && width() <= narrow + 10; i++) {
    const first = Date.now()
    await app.drag('id:rail-splitter', { x: 1 })
    apart.push(Date.now() - first)
    await app.drag('id:rail-splitter', { x: 1 })
    await new Promise(done => setTimeout(done, 600))
  }
  if (width() <= narrow + 10) throw new Error(`two presses left the rail ${width()} wide, ${apart.join(', ')} ms apart`)
  await app.hover('id:heading-1')
  await new Promise(done => setTimeout(done, 700))
  expect(app.shows('id:outline-title')).toBe(false)
  await app.drag('id:rail-splitter', { x: -400 })
  await app.waitUntil(() => width() > before + 100)
  // A smaller window narrows the rail, not the page, and gives the width back when it grows.
  const wide = width()
  await app.setViewport(990, 700)
  await app.waitUntil(() => width() < wide - 20)
  expect(box(app, 'rich').width).toBeGreaterThan(400)
  await app.setViewport(1090, 750)
  await app.waitUntil(() => width() > wide - 1)
}, 30000)

// Eight sections of thirty lines, for jumps across a page that has to scroll.
const long = (titles: string[], lead = '') => lead + titles.map(title => title + '\n\n' + Array.from({ length: 30 },
  (_, i) => `${title.replace(/^#+ /, '')} 的第 ${i + 1} 段。`).join('\n\n')).join('\n\n')

test('the level of the heading the caret is in stands in the margin, moves no text, and goes with the caret', async () => {
  const app = await launch(), shown = () => app.shows('id:heading-level') && app.viewStyle('id:heading-level')?.opacity === 1
  const text = '# 湖\n\n正文\n\n#### 水位\n\n> ## 引用里的\n\n尾'
  await app.paste('id:rich', { text })
  await app.waitFor('id:heading-2')
  expect(shown()).toBe(false)
  const page = box(app, 'rich')
  await app.press('id:heading-1')
  await app.waitUntil(() => shown() && app.texts().includes('H4'))
  const mark = box(app, 'heading-level')
  expect(mark.x).toBeGreaterThan(page.x - 0.5)
  // In a quote it stays in the margin of the page, clear of the quote's rule.
  await app.press('id:heading-2')
  await app.waitUntil(() => shown() && app.texts().includes('H2'))
  expect([box(app, 'heading-level').x, box(app, 'heading-level').width]).toEqual([mark.x, mark.width])
  expect(box(app, 'heading-level').y).toBeGreaterThan(mark.y)
  // The level follows a command that changes it, and a paragraph has none.
  await app.keyboard.press('mod+3')
  await app.waitUntil(() => app.texts().includes('H3'))
  await app.keyboard.press('mod+0')
  await app.waitUntil(() => app.viewStyle('id:heading-level')?.opacity === 0)
  // In the narrowest window it is still whole within the margin.
  await app.press('id:heading-0')
  await app.waitUntil(() => shown() && app.texts().includes('H1'))
  await app.setViewport(680, 700)
  await app.waitUntil(() => box(app, 'heading-level').width < mark.width)
  expect(box(app, 'heading-level').width).toBeGreaterThan(14)
  // None of it is in the document.
  expect(await source(app)).toBe('# 湖\n\n正文\n\n#### 水位\n\n> 引用里的\n\n尾')
}, 20000)

test('Go Back returns from a jump to the caret and the lines that were read, across views and notes, and Go Forward undoes it',
  () => inFolder(async root => {
  // The keys differ by system, and a native run is on its own: a headless one takes the same. On Linux the test host
  // runs a key with Alt alone at every other press, which only the packaged app mends (scripts/linux-ime.c): the
  // menu goes there instead.
  const platform = process.platform as string as 'windows' | 'macos' | 'linux'
  const go = async (id: 'back' | 'forward') => {
    if (platform !== 'linux') return app.keyboard.press({ back: ['alt+left', 'mod+['], forward: ['alt+right', 'mod+]'] }[id][
      +(platform === 'macos')])
    await app.press('id:menu')
    await app.waitFor('id:menu-tab-view')
    await app.press('id:menu-tab-view')
    await app.waitFor('id:menu-' + id)
    await app.press('id:menu-' + id)
    await app.waitFor('id:paper-menu', { state: 'gone' })
  }
  const app = await open('../App.tsx', { platform, width: 1090, height: 750, locale: 'zh-CN' })
  await app.waitFor('id:shell')
  const other = join(root, 'other.md'), first = join(root, 'first.md')
  await writeFile(other, '# 别处\n\nThere')
  await writeFile(first, long(['# 甲', '# 乙', '# 丙', '# 丁'], '[去别处](other.md)\n\n'))
  await openPath(app, first)
  await app.waitFor('id:heading-3')
  const at = (i: number) => app.waitUntil(() => app.accessibility('id:heading-' + i)?.selected === true)
  await app.press('id:heading-1')
  await at(1)
  await app.type('id:rich', '甲')
  await app.press('id:heading-3')
  await at(3)
  await app.wait(1200)
  // What was typed here moves nothing before it, and the caret is where it was: typing goes on there.
  await app.type('id:rich', '丁')
  await go('back')
  await at(1)
  await app.wait(900)
  await app.type('id:rich', '乙')
  await go('forward')
  await at(3)
  await app.wait(900)
  await app.type('id:rich', '戊')
  const text = await source(app)
  expect(text).toContain('# 甲乙乙\n')
  expect(text).toContain('# 丁戊丁\n')
  // In the other view the place is found again, and a search leaves one mark however many matches it goes through.
  await go('back')
  await app.waitUntil(() => app.accessibility('id:heading-1')?.selected === true)
}), 40000)

test('a jump lets go of the page when the reader takes it elsewhere on the way', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: long(['# 甲', '# 乙', '# 丙', '# 丁']) })
  await app.waitFor('id:heading-3')
  await app.press('id:heading-0')
  await app.wait(1500)
  await app.press('id:heading-1')
  await app.wait(150)
  await app.scroll('id:rich', 1500)
  await app.wait(1200)
  // Reading on marks the section the page was taken to. Had the jump pulled it back, its own would be marked.
  await app.scroll('id:rich', 40)
  await app.waitUntil(() => app.accessibility('id:heading-2')?.selected === true)
}, 30000)

test('a table of contents lists the headings, follows them as they are typed and goes to the one pressed', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '[TOC]\n\n' + long(['# 甲', '## 乙', '# 丙']) })
  await app.waitFor('id:toc-2')
  expect(box(app, 'toc-1').x).toBeGreaterThan(box(app, 'toc-0').x + 8)
  expect(Math.abs(box(app, 'toc-2').x - box(app, 'toc-0').x)).toBeLessThan(0.5)
  await app.press('id:toc-2')
  await app.waitUntil(() => app.accessibility('id:heading-2')?.selected === true)
  await app.type('id:rich', '新')
  await app.waitUntil(() => app.accessibility('id:toc-2')?.label === '新丙')
  expect((await source(app))?.startsWith('[TOC]\n\n# 甲\n')).toBe(true)
}, 30000)

test('a right press on the outline folds it to a level, and each heading opens on its own again', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 甲\n\n## 甲一\n\n### 细\n\n## 甲二\n\n# 乙\n\ntext' })
  await app.waitFor('id:heading-4')
  const shown = () => [0, 1, 2, 3, 4].filter(i => app.shows('id:heading-' + i))
  const fold = async (id: string) => { await app.rightClick('id:heading-0'); await app.waitFor('id:menu-' + id)
    await app.press('id:menu-' + id); await app.waitFor('id:paper-menu', { state: 'gone' }) }
  await fold('fold-1')
  await app.waitUntil(() => shown().join() === '0,4')
  await app.press('id:heading-fold-0')
  await app.waitUntil(() => shown().join() === '0,1,3,4')
  await app.rightClick('id:heading-0')
  await app.waitFor('id:menu-fold-2')
  expect(app.shows('id:menu-fold-3')).toBe(false)
  await app.keyboard.press('escape')
  await fold('fold-none')
  await app.waitUntil(() => shown().join() === '0,1,2,3,4')
}, 30000)

test('a heading with headings under it folds them in the outline, and the mark follows the page as it is read',
  async () => {
  const app = await launch()
  const filler = (name: string) => Array.from({ length: 30 }, (_, i) => `${name} 的第 ${i + 1} 段。`).join('\n\n')
  await app.paste('id:rich', { text: ['# 甲', filler('甲'), '## 甲一', filler('甲一'), '## 甲二', filler('甲二'), '# 乙',
    filler('乙')].join('\n\n') })
  await app.waitFor('id:heading-3')
  // The chevron of a parent folds what is under it, and the rows that stay keep their places in the document.
  expect(app.accessibility('id:heading-0')?.expanded).toBe(true)
  await app.press('id:heading-fold-0')
  await app.waitFor('id:heading-1', { state: 'gone' })
  expect([app.shows('id:heading-2'), app.shows('id:heading-3'), app.accessibility('id:heading-0')?.expanded])
    .toEqual([false, true, false])
  await app.press('id:heading-fold-0')
  await app.waitFor('id:heading-2')
  // Pressing a row takes the page there; reading on moves the mark with the page, the caret left behind.
  await app.press('id:heading-0')
  await app.waitUntil(() => app.accessibility('id:heading-0')?.selected === true)
  // The jump lands in a few steps, and reading starts once it has. A wheel scrolls without moving the caret.
  await app.wait(1600)
  if (!await taken(app.wheel('id:rich', { x: 0, y: 2400 }))) return
  await app.waitUntil(() => [1, 2].some(i => app.accessibility('id:heading-' + i)?.selected === true),
    { timeout: 4000 })
  expect(app.count('id:outline-mark')).toBe(1)
}, 30000)

test('a picture stays within the text of a narrow window, where both sidebars leave less than its 640 points', () =>
  inFolder(async root => {
    await writeFile(join(root, 'p.md'), 'Intro\n\n![wide](wide.png)\n\nEnd')
    // A real picture, so a native host draws it too: headless it may stay pending, which is sized the same.
    await writeFile(join(root, 'wide.png'), solidPng(1200, 300))
    const app = await launch()
    await openPath(app, join(root, 'p.md'))
    await app.waitUntil(() => app.shows('id:picture-pending') || app.shows('id:picture'))
    // The pane is 614 points wide here, with 48 on each side of the text.
    const rich = box(app, 'rich'), picture = box(app, app.shows('id:picture') ? 'picture' : 'picture-pending')
    expect(picture.width).toBeLessThanOrEqual(rich.width - 96)
    expect(picture.x + picture.width).toBeLessThanOrEqual(rich.x + rich.width - 48)
  }), 20000)

test('a picture keeps its place and size while the sidebar and the outline come and go', () =>
  inFolder(async root => {
    await writeFile(join(root, 'p.md'), 'Intro\n\n![wide](wide.png)\n\nEnd')
    await writeFile(join(root, 'wide.png'), solidPng(1200, 300))
    const app = await launch()
    await openPath(app, join(root, 'p.md'))
    const id = () => app.shows('id:picture') ? 'picture' : 'picture-pending'
    await app.waitUntil(() => app.shows('id:picture') || app.shows('id:picture-pending'))
    // Once it has been read, the picture is not pending again, and it is as tall as it was.
    if (app.shows('id:picture')) await app.waitFor('id:picture')
    const first = box(app, id()).height
    // A wider pane gives the picture more room, so the size is compared once each tool is back as it was.
    for (const tool of ['do-sidebar', 'do-outline']) {
      await app.press('id:' + tool)
      await app.wait(60)
      if (app.shows('id:picture')) expect(app.shows('id:picture-pending')).toBe(false)
      await app.press('id:' + tool)
      await app.wait(60)
      expect(Math.abs(box(app, id()).height! - first!)).toBeLessThan(1)
    }
  }), 30000)

test('a centered header of HTML puts its icon in the middle of the card', () => inFolder(async root => {
  const html = '<div align="center">\n<img src="icon.png" width="120" alt="icon">\n<h1>Title</h1>\n' +
    '<p><strong>Line</strong></p>\n</div>'
  await writeFile(join(root, 'h.md'), html + '\n\n## After\n')
  await writeFile(join(root, 'icon.png'), solidPng(240, 240))
  const app = await launch()
  await openPath(app, join(root, 'h.md'))
  await app.waitFor('id:html-card')
  if (!app.shows('id:html-picture')) return
  const card = box(app, 'html-card'), picture = box(app, 'html-picture')
  expect(Math.abs(picture.x + picture.width / 2 - (card.x + card.width / 2))).toBeLessThan(4)
}), 20000)

test('a picture from the web loads only while Preferences allow it, and a blocked one is a badge with its address',
  async () => {
  const app = await open('../App.tsx', { platform: 'macos', width: 1090, height: 750, locale: 'zh-CN',
    storage: { preferences: JSON.stringify({ remoteImages: false }) } })
  const url = 'https://example.invalid/hill.webp'
  // Headless, the picture fails as a device would report it; a native host asks the web, which never answers.
  const stubbed = await taken(app.failImages('https://example.invalid/*'))
  await app.paste('id:rich', { text: `前文\n\n![山](${url})\n\n后文` })
  await app.waitFor('id:picture-badge')
  // Views inside the document are read out as its text, so the badge is checked by what it shows.
  expect(app.texts()).toContain('山 · 远程图片已在设置中关闭')
  if (stubbed) expect(app.requests().some(request => request.url.includes('example.invalid'))).toBe(false)
  await app.press('id:picture-copy')
  await app.waitUntil(() => app.clipboard() === url)
  // Allowed, it is asked for, and one that does not come is the same badge saying so. The Markdown stays.
  await app.keyboard.press('mod+,')
  await app.waitFor('id:preferences')
  await app.press('id:prefs-general')
  await app.waitFor('id:remote-images')
  expect([app.accessibility('id:remote-images')?.checked, app.accessibility('id:open-links')?.checked]).toEqual([
    'false', 'true'])
  await app.press('id:remote-images')
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  if (stubbed) await app.waitUntil(() => app.texts().includes('山 · 图片无法加载'))
  expect(await source(app)).toBe(`前文\n\n![山](${url})\n\n后文`)
}, 30000)

test('a press on a picture shows its Markdown on a card to type over, and nothing on the page moves', async () => {
  const app = await open('../App.tsx', { platform: 'macos', width: 1090, height: 750, locale: 'zh-CN',
    storage: { preferences: JSON.stringify({ remoteImages: false }) } })
  const url = 'https://example.invalid/hill.webp'
  await app.paste('id:rich', { text: `前文\n\n![山](${url})\n\n后文` })
  await app.waitFor('id:picture-badge')
  const before = box(app, 'picture-badge')
  await app.press('id:picture-badge')
  await app.waitFor('id:picture-source')
  expect(app.value('id:picture-source')).toBe(`![山](${url})`)
  const card = box(app, 'picture-card'), badge = box(app, 'picture-badge')
  expect([badge.x, badge.y, badge.height]).toEqual([before.x, before.y, before.height])
  expect(card.y).toBeGreaterThan(badge.y + badge.height)
  // Return reads what was typed as the picture it names: its description, address and title.
  await app.clear('id:picture-source')
  await app.type('id:picture-source', '![湖 景](<https://example.invalid/a lake.png> "碧 \\"水\\"")')
  await app.submit('id:picture-source')
  await app.waitFor('id:picture-source', { state: 'gone' })
  expect(await source(app)).toBe('前文\n\n![湖 景](<https://example.invalid/a lake.png> "碧 \\"水\\"")\n\n后文')
  // Words that name no picture leave it as it was, and Escape puts the card away the same.
  await app.keyboard.press('mod+/')
  await app.waitFor('id:picture-badge')
  await app.press('id:picture-badge')
  await app.waitFor('id:picture-source')
  await app.clear('id:picture-source')
  await app.type('id:picture-source', '不是图片')
  await app.keyboard.press('escape')
  await app.waitFor('id:picture-source', { state: 'gone' })
  expect(await source(app)).toBe('前文\n\n![湖 景](<https://example.invalid/a lake.png> "碧 \\"水\\"")\n\n后文')
  // Emptied, the picture is taken out.
  await app.keyboard.press('mod+/')
  await app.waitFor('id:picture-badge')
  await app.press('id:picture-badge')
  await app.waitFor('id:picture-source')
  await app.clear('id:picture-source')
  await app.submit('id:picture-source')
  await app.waitFor('id:picture-badge', { state: 'gone' })
  expect(String(await source(app)).includes('![')).toBe(false)
}, 30000)

test('a link opens in the browser from its card while Preferences allow it, and offers its address to copy when not',
  async () => {
  const app = await launch(), url = 'https://example.org/lake'
  await app.paste('id:rich', { text: `前文 [山湖的网站](${url})` })
  expect(app.openedUrls()).toEqual([])
  // With the caret in the link, its card has the browser beside the address.
  await app.keyboard.press('left')
  await app.keyboard.press('mod+k')
  await app.waitFor('id:link-card')
  expect(app.value('id:url')).toBe(url)
  await app.press('id:link-open')
  await app.waitUntil(() => app.openedUrls().includes(url))
  await app.press('label:关闭')
  await app.keyboard.press('mod+,')
  await app.waitFor('id:preferences')
  await app.press('id:prefs-general')
  await app.press('id:open-links')
  expect(app.accessibility('id:open-links')?.checked).toBe('false')
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  // Turned off, nothing leaves the window: the address is there to copy.
  await app.keyboard.press('mod+k')
  await app.waitFor('id:link-card')
  expect([app.shows('id:link-open'), app.shows('id:link-copy'), app.openedUrls().length]).toEqual([false, true, 1])
  await app.press('id:link-copy')
  await app.waitUntil(() => app.clipboard() === url)
  await app.press('label:关闭')
  await app.waitFor('id:link-card', { state: 'gone' })
  expect(await source(app)).toBe(`前文 [山湖的网站](${url})`)
}, 30000)

test('the title in the bar renames a saved note on disk, and the tree and the list follow', () =>
  inFolder(async root => {
    await writeFile(join(root, '旧名.md'), '# 旧名\n\nText')
    const app = await launch()
    await openPath(app, root)
    await app.waitFor('id:file-旧名.md')
    await app.press('id:file-旧名.md')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '旧名.md')
    await app.press('id:doc-title')
    await app.waitFor('id:doc-title-input')
    // The name is chosen up to its extension.
    expect(app.value('id:doc-title-input')).toBe('旧名.md')
    await app.keyboard.press('x')
    await app.waitUntil(() => app.value('id:doc-title-input') === 'x.md')
    await app.clear('id:doc-title-input')
    await app.type('id:doc-title-input', '新名')
    await app.submit('id:doc-title-input')
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '新名.md')
    await app.waitFor('id:file-新名.md')
    expect([await readdir(root), app.shows('id:file-旧名.md'), await readFile(join(root, '新名.md'), 'utf8')])
      .toEqual([['新名.md'], false, '# 旧名\n\nText'])
    // A taken name is said, and the file stays as it was.
    await writeFile(join(root, '别的.md'), '')
    await app.press('id:doc-title')
    await app.waitFor('id:doc-title-input')
    await app.clear('id:doc-title-input')
    await app.type('id:doc-title-input', '别的')
    await app.submit('id:doc-title-input')
    await app.waitFor('id:toast')
    expect((await readdir(root)).sort()).toEqual(['别的.md', '新名.md'])
    expect(app.accessibility('id:doc-title')?.label).toBe('新名.md')
  }), 30000)

test('finding in the folder lists each line with the words found marked, and a press opens the note there', () =>
  inFolder(async root => {
    const lines = Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 段。`).join('\n\n')
    await writeFile(join(root, '湖.md'), `# 湖\n\n${lines}\n\n湖面上有雾 Mist on the lake\n\n${lines}`)
    await writeFile(join(root, '山.md'), '# 山\n\nNo fog here')
    const app = await launch()
    await openPath(app, root)
    await app.waitFor('id:file-湖.md')
    await app.keyboard.press('mod+shift+f')
    await app.waitFor('id:chooser')
    await app.type('label:在文件夹的 Markdown 文稿中查找', 'mist')
    await app.waitFor('id:hit-0')
    expect([app.shows('id:hit-1'), app.texts().includes('123')]).toEqual([false, true])
    expect(app.texts().some(text => text.includes('Mist') && text.includes('湖面上有雾'))).toBe(true)
    await app.keyboard.press('enter')
    await app.waitFor('id:panel', { state: 'gone' })
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '湖.md')
    // The words found are selected where they stand, far down the note: a key typed takes their place.
    await app.wait(300)
    await app.keyboard.press('x')
    expect((await source(app))?.includes('湖面上有雾 x on the lake')).toBe(true)
  }), 30000)

test('a slash at the start of a line offers blocks in either language, and Return puts the chosen one in', async () => {
  const app = await launch()
  await app.type('id:rich', '前文')
  await app.keyboard.press('enter')
  await app.type('id:rich', '/')
  await app.waitFor('id:slash-menu')
  expect(['heading1', 'taskList', 'mathBlock', 'mermaid', 'table', 'rule'].every(id => app.shows('id:slash-' + id)))
    .toBe(true)
  expect([app.accessibility('id:slash-heading1')?.selected, app.accessibility('id:slash-table')?.label]).toEqual([true,
    '表格'])
  // The list hangs under the line, inside the window.
  const menu = box(app, 'slash-menu')
  expect([menu.width, menu.y + menu.height < 750]).toEqual([248, true])
  // What follows the slash narrows it, in Chinese or in English, and the arrows walk what is left.
  await app.type('id:rich', '表')
  await app.waitUntil(() => !app.shows('id:slash-heading1'))
  expect(app.accessibility('id:slash-table')?.selected).toBe(true)
  await app.keyboard.press('enter')
  await app.waitFor('id:slash-menu', { state: 'gone' })
  expect(await source(app)).toBe('前文\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |')
  // The slash and its query went with the block in one step: one undo brings them back.
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await undo(app)
  expect(await source(app)).toBe('前文\n\n/表')
  await app.keyboard.press('mod+n')
  await app.type('id:rich', '/math')
  await app.waitFor('id:slash-mathBlock')
  await app.keyboard.press('enter')
  await app.waitFor('id:math-input')
  await app.keyboard.press('escape')
  await app.waitFor('id:math-input', { state: 'gone' })
  expect(await source(app)).toBe('$$\nE = mc^2\n$$')
  await app.keyboard.press('mod+/')
  // Escape leaves what was typed as it is, and Return after it starts a new line.
  await app.keyboard.press('mod+n')
  await app.type('id:rich', '/l')
  await app.waitFor('id:slash-bulletList')
  await app.keyboard.press('down')
  expect(app.accessibility('id:slash-orderedList')?.selected).toBe(true)
  await app.keyboard.press('escape')
  await app.waitFor('id:slash-menu', { state: 'gone' })
  await app.keyboard.press('enter')
  // A slash an input method is still composing offers nothing, nor does one inside a sentence. The native runner
  // cannot compose on Linux yet: there the headless runs check the composing half.
  const composing = await app.compose('id:rich', '/biao').then(() => true, (e: { code?: string; message?: string }) => {
    if (e?.code === 'ERR_NSH_TEST_UNSUPPORTED' || /runs headless/.test(String(e?.message))) return false
    throw e })
  if (composing) {
    await app.wait(150)
    expect(app.shows('id:slash-menu')).toBe(false)
    await app.compose('id:rich', '')
  }
  await app.type('id:rich', 'a/b')
  await app.wait(150)
  expect(app.shows('id:slash-menu')).toBe(false)
  expect(await source(app)).toBe('/l\n\na/b')
}, 30000)

test('Preferences take the window, record a shortcut that the menus then show, and give the document back as it was',
  async () => {
  const app = await framedApp('macos', 'native')
  await app.type('id:rich', '湖水')
  await app.keyboard.press('mod+,')
  await app.waitFor('id:preferences')
  // Four pages: no essay on writing and privacy, no page of exports.
  const pages = ['general', 'appearance', 'shortcuts', 'about']
  expect(pages.map(id => app.accessibility('id:prefs-' + id)?.label)).toEqual(['通用', '外观', '快捷键', '关于'])
  expect(pages.map(id => app.accessibility('id:prefs-' + id)?.selected)).toEqual([true, false, false, false])
  expect(['writing', 'export'].map(id => app.shows('id:prefs-' + id))).toEqual([false, false])
  // They cover the whole window, the sidebar too, and the way back is at the top left.
  const whole = box(app, 'shell'), cover = box(app, 'preferences'), back = box(app, 'prefs-back')
  expect([cover.x, cover.y, cover.width, cover.height]).toEqual([whole.x, whole.y, whole.width, whole.height])
  expect([back.x - cover.x < 120, back.y - cover.y < 40, app.accessibility('id:prefs-back')?.label]).toEqual([true,
    true, '返回写作'])
  // Keys of the document wait meanwhile: Bold does nothing to the words under the page.
  await app.keyboard.press('mod+b')
  await app.press('id:prefs-about')
  await app.waitFor('id:about-version')
  expect(app.texts().find(text => text.startsWith('版本'))).toMatch(new RegExp(`^版本 ${project.version.replaceAll('.', '\\.')} \\(${project.build}\\) · NSH \\d+\\.\\d+\\.\\d+$`))
  expect(app.shows('id:about-link')).toBe(true)
  expect(app.accessibility('id:about-link')?.label).toBe('https://github.com/DejavuMoe/TypeDown')
  await app.press('id:prefs-shortcuts')
  await app.waitFor('id:shortcut-row-bold')
  // Keys are named as the platform names them.
  const shows = (mac: string, other: string) => app.texts().some(text => text === mac || text === other)
  expect(shows('⌘B', 'Ctrl+B')).toBe(true)
  // A press on the keys records new ones. A key without a modifier is refused with a word of why.
  await app.press('id:shortcut-keys-bold')
  await app.waitFor('id:shortcut-recording')
  expect(app.texts()).toContain('请按下快捷键…')
  await app.keyboard.press('j')
  await app.waitFor('id:shortcut-note')
  await app.keyboard.press('mod+shift+j')
  await app.waitFor('id:shortcut-recording', { state: 'gone' })
  expect(shows('⇧⌘J', 'Ctrl+Shift+J')).toBe(true)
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
}, 40000)

// A desensitized note with every kind of block an export draws, long enough for more than one page.
const showcase = ['# 季度笔记 Quarterly Notes', '这是一份**中英混排**的示例：*Typography* 与 `code`，行内公式 $A = \\pi r^2$。',
  '## 表格 Table', '| 项目 Item | 数量 Count | 说明 Note |\n| --- | :---: | --- |\n| 苹果 Apple | 3 | 新鲜 fresh |\n' +
  '| 香蕉 Banana | 12 | 很长的一段说明文字，用来检查单元格换行 wrapping in a cell |',
  '- [x] 完成草稿 Draft done\n- [ ] 校对 Proofread\n  - 嵌套 Nested item', '> 引用一段话 A quoted line.\n> 第二行 Second line.',
  '```mermaid\nflowchart LR\n  A[开始 Start] --> B{检查 Check}\n  B -->|是 yes| C[完成 Done]\n  B -->|否 no| A\n```',
  '```mermaid\nsequenceDiagram\n  participant 甲\n  participant B\n  甲->>B: 你好 hello\n  B-->>甲: 收到 ok\n```',
  '$$\n\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}\n$$',
  '$$\n\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}\n$$',
  '```ts\nexport function area(r: number): number {\n  return Math.PI * r ** 2 // 面积\n}\n```',
  '```rust\nfn main() {\n    let v = vec![1, 2, 3];\n    println!("{}", v.len());\n}\n```',
  ...Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 段：这一段文字用来把内容推到第二页。Paragraph ${i + 1} pushes the ` +
    'content onto a second page, with enough words to wrap across the measure of an A4 page.')].join('\n\n')
const latin = (bytes: Uint8Array) => Array.from(bytes, b => String.fromCharCode(b)).join('')

test('a PDF is drawn page by page and a long picture up to its limit, by the platform’s own canvas', () =>
  inFolder(async root => {
    await writeFile(join(root, 'doc.md'), showcase)
    await writeFile(join(root, 'long.md'), Array.from({ length: 700 }, (_, i) =>
      `第 ${i + 1} 段 Paragraph ${i + 1} of a very long note.`).join('\n\n'))
    // A native target refuses stand-ins for its modules: only there is there a canvas that draws.
    const options = { width: 640, height: 360, locale: 'zh-CN' } as const; let native = false
    let app = await open('./export-app.tsx', { ...options, modules: { nsh: {} } }).catch(e => {
      if ((e as { code?: string })?.code !== 'ERR_NSH_TEST_UNSUPPORTED') throw e
      native = true; return open('./export-app.tsx', options) })
    const status = () => app.texts().find(text => /^(?:working|done|unavailable|error)/.test(text)) ?? ''
    await app.type('id:folder', root)
    await app.press('id:run')
    await app.waitUntil(() => /^(?:done|unavailable|error)/.test(status()), { timeout: 100000 })
    if (!native) {
      // A headless engine has no canvas: the export says so, and writes nothing.
      expect(status()).toBe('unavailable')
      expect((await readdir(root)).sort()).toEqual(['doc.md', 'long.md'])
      return
    }
    expect(status()).toMatch(/^done /)
    const result = JSON.parse(status().slice(5))
    expect(result.pdf).toMatchObject({ truncated: false, omitted: 0 })
    expect(result.pdf.pages).toBeGreaterThan(1)
    // A PDF 1.4 whose cross-reference table points at each of its objects, one picture of 2× A4 a page.
    const pdf = new Uint8Array(await readFile(join(root, 'doc.pdf'))), text = latin(pdf)
    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text.endsWith('%%EOF\n')).toBe(true)
    const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]), count = 4 + 3 * result.pdf.pages
    expect(text.startsWith(`xref\n0 ${count}\n`, xref)).toBe(true)
    const offsets = text.slice(xref).split('\n').slice(3, 2 + count).map(line => Number(line.slice(0, 10)))
    expect(offsets.every((at, i) => text.startsWith(`${i + 1} 0 obj\n`, at))).toBe(true)
    expect(text).toContain(`/Type /Pages /Kids [`)
    expect(text).toContain(`/Count ${result.pdf.pages} >>`)
    expect(text.match(/\/Subtype \/Image \/Width 1190 \/Height 1684 /g)?.length).toBe(result.pdf.pages)
    expect(text).toContain('/Title (doc) /Creator (TypeDown)')
    // The long picture is 780 points wide at twice the scale, as tall as the note; a longer one stops at 16384 pixels.
    const png = readPng(new Uint8Array(await readFile(join(root, 'doc.png'))))
    expect([png.width, result.png.width, result.png.truncated, result.png.omitted]).toEqual([1560, 1560, false, 0])
    expect(png.height).toBe(result.png.height)
    expect(png.height).toBeGreaterThan(2400)
    expect(png.height).toBeLessThan(16384)
    // Drawn pixels compress far less than an empty sheet would.
    expect(png.data.length).toBeGreaterThan(60000)
    const long = readPng(new Uint8Array(await readFile(join(root, 'long.png'))))
    expect([long.width, long.height, result.long.truncated]).toEqual([1560, 16384, true])
    // Each of the four templates draws the same note as PDF pages and as a long picture of its own sheet.
    const sizes: Record<string, number[]> = {}
    for (const id of ['editorial', 'tech', 'social', 'minimal']) { const one = result.templates[id]
      expect(one.pdf).toMatchObject({ truncated: false, omitted: 0 })
      expect(one.pdf.pages).toBeGreaterThan(1)
      const file = latin(new Uint8Array(await readFile(join(root, `doc-${id}.pdf`))))
      expect(file.startsWith('%PDF-1.4\n') && file.endsWith('%%EOF\n')).toBe(true)
      expect(file).toContain(`/Count ${one.pdf.pages} >>`)
      const picture = readPng(new Uint8Array(await readFile(join(root, `doc-${id}.png`))))
      expect([picture.width, one.png.truncated, one.png.omitted]).toEqual([id === 'tech' ? 1720 : 1560, false, 0])
      expect(picture.height).toBe(one.png.height)
      // Pixels were drawn, and a card on its speckled frame compresses worst of the four.
      expect(picture.data.length).toBeGreaterThan(20000)
      sizes[id] = [picture.height, picture.data.length] }
    expect(sizes.social[0]).toBeGreaterThan(sizes.editorial[0])
    expect(sizes.social[1]).toBeGreaterThan(sizes.minimal[1])
  }), 300000)

// The window of an older Windows 10 and of Linux has no frame of the system's: the app draws a rounded border, its
// own window buttons and the edges to resize by. `frame` in storage chooses the look on any machine, as the native
// target runs on its own OS whatever platform the test asks for.
const framedApp = async (platform: 'linux' | 'windows' | 'macos' = 'linux', frame: 'custom' | 'native' = 'custom') => {
  const app = await open('../App.tsx', { platform, width: 1090, height: 750, locale: 'zh-CN', storage: { frame } })
  await app.waitFor('id:shell'); return app
}
test('a frame the app draws has one soft border round rounded corners, its own window buttons in the top right corner, and eight edges to resize by', async () => {
  const app = await framedApp()
  await app.paste('id:rich', { text: '# 雪山\n\ntext\n\n## 山脚' })
  await app.waitFor('id:heading-1')
  const shell = box(app, 'shell'), rail = box(app, 'outline-rail'), page = box(app, 'rich'), side = box(app, 'side')
  // A hairline of warm paper on all four sides and ten points of corner, and opaque paper in the sidebar.
  expect(app.viewStyle('id:shell')?.borderWidths).toEqual([1, 1, 1, 1])
  expect(app.viewStyle('id:shell')?.cornerRadii).toEqual([10, 10, 10, 10])
  expect(app.viewStyle('id:side')?.backgroundColor?.endsWith('ff')).toBe(true)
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
  await app.press('id:do-outline')
  await app.waitFor('id:outline-rail', { state: 'gone' })
  const alone = box(app, 'rich'), near = box(app, 'window-close'), at = box(app, 'doc-title')
  expect(shell.x + shell.width - (near.x + near.width)).toBeLessThanOrEqual(1)
  expect(Math.round(mid(near) - mid(at))).toEqual(0)
  expect(Math.abs(at.x + at.width / 2 - (alone.x + alone.width / 2))).toBeLessThan(2)
  expect(at.x + at.width).toBeLessThan(box(app, 'window-minimize').x)
  // Preferences take the whole window, and the buttons stand in their bar.
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  expect(app.count('id:window-close')).toBe(1)
  expect(box(app, 'window-close').x + 40 + 1).toBeGreaterThanOrEqual(shell.x + shell.width)
  expect(app.shows('id:resize-bottomRight')).toBe(true)
}, 120000)
test('the system’s frame stays on macOS and a current Windows: no buttons or edges of the app’s, translucent sidebar paper', async () => {
  for (const platform of ['macos', 'windows'] as const) {
    const app = await framedApp(platform, 'native')
    await app.paste('id:rich', { text: '# 雪山' })
    await app.waitFor('id:heading-0')
    expect([platform, ['window-controls', 'window-close', 'resize-top', 'resize-bottomRight'].some(id => app.shows('id:' + id))]).toEqual([platform, false])
    expect(app.viewStyle('id:shell')?.borderWidths ?? [0, 0, 0, 0]).toEqual([0, 0, 0, 0])
    // Paper that lets the system's material through where the host has one; a Linux host has none of its own.
    const host = { win32: 'windows', darwin: 'macos' }[process.platform as string]
    const alpha = app.viewStyle('id:side')?.backgroundColor?.slice(-2)
    expect(platform === host ? ['e6'] : ['e6', 'ff']).toContain(alpha)
  }
  // The same app drawn with the app's frame on a Mac: either look is open to any platform.
  const own = await framedApp('macos', 'custom')
  await own.waitFor('id:window-close')
  expect(own.viewStyle('id:side')?.backgroundColor?.endsWith('ff')).toBe(true)
}, 120000)
test('a document with no headings leaves the outline rail quiet: a faint “No outline” in its middle and no lesson', async () => {
  const app = await launch()
  await app.waitFor('id:outline-rail')
  await app.waitFor('id:outline-empty')
  expect(app.texts()).toContain('暂无大纲')
  expect(app.texts().some(text => /输入 #|创建标题|没有大纲/.test(text))).toBe(false)
  const rail = box(app, 'outline-rail'), note = box(app, 'outline-empty')
  expect(Math.abs(note.x + note.width / 2 - (rail.x + rail.width / 2))).toBeLessThan(3)
  expect(Math.abs((app.viewStyle('id:outline-empty')?.effectiveOpacity ?? 1) - 0.6)).toBeLessThan(0.05)
  await app.paste('id:rich', { text: '# 雪山\n\ntext' })
  await app.waitFor('id:heading-0')
  expect(app.shows('id:outline-empty')).toBe(false)
}, 120000)

test('the Markdown of styled text shows where the caret is, leaves the note clean, and goes for the finder', () =>
  inFolder(async root => {
    const text = '一段 **粗体** 和 [山湖](https://example.org/lake) 末尾', plain = '一段 粗体 和 山湖 末尾'
    await writeFile(join(root, 'styled.md'), text)
    const app = await launch(), page = (line: string) => app.waitUntil(() => app.texts().includes(line))
    await openPath(app, join(root, 'styled.md'))
    await page(plain)
    await app.keyboard.press('home')
    // The caret reaches the bold words: their stars stand there. It walks on through them and out, and they go.
    for (let i = 0; i < 3; i++) await app.keyboard.press('right')
    await page('一段 **粗体** 和 山湖 末尾')
    for (let i = 0; i < 3; i++) await app.keyboard.press('right')
    expect(app.texts().includes('一段 **粗体** 和 山湖 末尾')).toBe(true)
    for (let i = 0; i < 5; i++) await app.keyboard.press('right')
    await page(plain)
    // A link shows its address the same way.
    for (let i = 0; i < 2; i++) await app.keyboard.press('right')
    await page('一段 粗体 和 [山湖](https://example.org/lake) 末尾')
    // Walking through is no edit: the note is as clean as it was opened, and there is nothing to undo.
    expect(app.shows('id:dirty')).toBe(false)
    // The finder marks its matches in the text as it reads: nothing is shown while it is open.
    await app.keyboard.press('mod+f')
    await app.waitFor('id:query')
    await page(plain)
    await app.keyboard.press('escape')
    await app.waitFor('id:query', { state: 'gone' })
    await page('一段 粗体 和 [山湖](https://example.org/lake) 末尾')
    expect(app.shows('id:dirty')).toBe(false)
    // The caret stood before the link, before its bracket. Two steps on it is among the link's words.
    for (let i = 0; i < 2; i++) await app.keyboard.press('right')
    // An input method composes in the open run undisturbed, and what is typed there is the writer's change.
    const composing = await app.compose('id:rich', 'hu').then(() => true, (e: { code?: string; message?: string }) => {
      if (e?.code === 'ERR_NSH_TEST_UNSUPPORTED' || /runs headless/.test(String(e?.message))) return false
      throw e })
    if (composing) {
      await app.wait(150)
      expect(app.texts().some(line => line.includes('](https://example.org/lake)'))).toBe(true)
      await app.compose('id:rich', '')
    }
    await app.type('id:rich', '湖')
    await app.waitFor('id:dirty')
    expect(await source(app)).toBe('一段 **粗体** 和 [山湖湖](https://example.org/lake) 末尾')
  }), 30000)
