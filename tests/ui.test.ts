import { randomUUID } from 'crypto'
import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { expect, open, test } from 'nsh/test'
import { deflateSync, inflateSync } from 'zlib'
import { codeColors } from '../src/highlight'
import { frontLines } from '../src/notes'
import { readPng } from '../src/pdf'

// Without --target this requests the simulated desktop. A native --target
// uses its own OS, regardless of the desktop platform chosen here.
const launch = () => open('../App.tsx', { platform: 'macos', width: 1090, height: 750, locale: 'zh-CN' })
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
  expect([app.accessibility('id:doc-1')?.selected, app.count('id:doc-mark'), app.shows('id:doc-close-1')])
    .toEqual([true, 1, true])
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
  // The controls stand in reading order on one line, inside the bar.
  const row = ['toggle-replace', 'query', 'find-case-sensitive', 'find-whole-word', 'find-regex', 'find-in-selection',
    'prev', 'next', 'find-close'].map(box)
  row.forEach((item, i) => {
    expect(Math.abs(item.y + item.height / 2 - middle)).toBeLessThan(1.5)
    expect(item.x).toBeGreaterThan(i ? row[i - 1].x + row[i - 1].width - 0.5 : bar.x)
    expect(item.x + item.width).toBeLessThan(bar.x + bar.width)
  })
  expect(bar.width).toBe(496)
  expect(bar.height).toBeLessThan(48)
  expect(query.width).toBeGreaterThan(150)
  await app.press('id:toggle-replace')
  await app.waitFor('id:replacement')
  expect(box('replacement').y).toBeGreaterThan(query.y + query.height - 0.5)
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
  for (const id of ['autosave', 'restore', 'lang-system', 'show-hidden', 'history']) {
    expect(app.shows('id:' + id)).toBe(true)
  }
  expect(app.accessibility('id:show-hidden')?.checked).toBe('false')
  expect(app.accessibility('id:autosave')?.checked).toBe('false')
  await app.press('id:autosave')
  expect(app.accessibility('id:autosave')?.checked).toBe('true')
  await app.press('id:prefs-appearance')
  await app.waitFor('id:theme-dark')
  for (const id of ['fontSize', 'width', 'line-standard', 'motion']) expect(app.shows('id:' + id)).toBe(true)
  expect(app.accessibility('id:theme-system')?.checked).toBe('true')
  await app.press('id:theme-dark')
  expect(app.accessibility('id:theme-dark')?.checked).toBe('true')
  await app.press('id:line-loose')
  await app.press('id:prefs-general')
  await app.press('id:lang-en')
  expect(app.texts().includes('Back to Writing')).toBe(true)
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
  await app.press('id:theme-system')
  await app.press('id:system-light-kami')
  await app.waitUntil(() => app.count('id:swatch-kami') === 2)
  await app.waitUntil(() => /"appearance":"system"/.test(app.storage().preferences ?? '') &&
    /"systemLight":"kami"/.test(app.storage().preferences ?? ''))
  await app.press('id:theme-kami')
  await app.waitUntil(() => /"appearance":"kami"/.test(app.storage().preferences ?? ''))
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  expect(String(app.viewStyle('id:shell')?.backgroundColor)).toMatch(/^#fbf8f1ff$/i)
})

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
  await app.type('id:rich', '写下**第一行**。')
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
  // The counts are those of the text just typed, not of the index before it: a formula counts as its TeX.
  expect(['字数', '3', '字符', '8', '预计阅读', '1 分钟'].every(text => app.texts().includes(text))).toBe(true)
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

test('the command palette inserts a diagram card open for its source, and Mod+Enter draws it', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# Lake\n\n## Water\n\nText' })
  await app.waitFor('id:heading-1')
  await app.keyboard.press('mod+shift+p')
  await app.type('label:搜索命令', 'mermaid')
  await app.keyboard.press('enter')
  expect(app.shows('id:panel')).toBe(false)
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
  await app.press('id:diagram-view')
  await app.waitFor('id:diagram-input')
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
  await app.press('id:math-view')
  await app.waitFor('id:math-input')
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
  await app.press('id:note-text >> text:PC 版')
  await app.waitUntil(() => app.openedUrls().includes('https://example.org/pc'))
  expect(app.shows('id:note-input')).toBe(false)
  // A press on its words opens the Markdown, which goes in as it is typed; Escape shows the note again.
  await app.press('id:note-text', { position: { x: 6, y: 8 } })
  await app.waitFor('id:note-input')
  expect(app.value('id:note-input')).toBe(note)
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

test('front matter shows open on a paper box, edits in place, folds on request, and stays byte for byte until edited', async () => {
  const app = await launch(), head = '---\ntitle: 札记\ndate: 2026-12-01\ntags: [a, b] # two\n---'
  await app.paste('id:rich', { text: `${head}\n\nBody` })
  await app.waitFor('id:frontmatter-body')
  // Open by default: its format at the top left, its keys, values and comment tinted apart, no summary.
  for (const text of ['YAML', '收起 ▴', 'title: 札记\ndate: 2026-12-01\ntags: [a, b] # two']) expect(app.texts()).toContain(text)
  expect(frontLines('title: 札记\n# note\ntags: [a] # two', 'yaml').map(line => line.map(p => p.kind).join())).toEqual([
    'key,mark,value', 'comment', 'key,mark,value,comment'])
  expect(frontLines('[site]\nname = "x"', 'toml').map(line => line.map(p => p.kind).join())).toEqual(['key', 'key,mark,value'])
  expect(app.shows('id:frontmatter-summary')).toBe(false)
  await app.press('id:frontmatter-toggle')
  await app.waitFor('id:frontmatter-summary')
  expect([app.texts().includes('札记 · 2026-12-01 · a, b'), app.shows('id:frontmatter-body')]).toEqual([true, false])
  await app.press('id:frontmatter-toggle')
  await app.waitFor('id:frontmatter-body')
  await app.press('id:frontmatter-body')
  await app.waitFor('id:frontmatter-input')
  expect(app.value('id:frontmatter-input')).toBe('title: 札记\ndate: 2026-12-01\ntags: [a, b] # two')
  await app.keyboard.press('escape')
  await app.waitFor('id:frontmatter-input', { state: 'gone' })
  expect(await source(app)).toBe(`${head}\n\nBody`)
  await app.keyboard.press('mod+/')
  await app.waitFor('id:frontmatter-body')
  await app.press('id:frontmatter-body')
  await app.waitFor('id:frontmatter-input')
  await app.type('id:frontmatter-input', '\nauthor: 我')
  // Escape closes the field and keeps what was typed in the document. (A press on the text below does not take the
  // focus from the field on every test host, so the closing key is used here.)
  await app.keyboard.press('escape')
  await app.waitFor('id:frontmatter-input', { state: 'gone' })
  expect(await source(app)).toBe('---\ntitle: 札记\ndate: 2026-12-01\ntags: [a, b] # two\nauthor: 我\n---\n\nBody')
}, 26000)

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
  await app.keyboard.press('mod+shift+p')
  await app.type('label:搜索命令', 'Insert Table')
  await app.keyboard.press('enter')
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
  // A native run follows its own system: Ctrl on Windows and Linux.
  expect(app.shows('text:· ⌘+点击打开') || app.shows('text:· Ctrl+点击打开')).toBe(true)
  await app.keyboard.press('mod+a')
  await app.paste('id:rich', { text: lines('旁边.md#水位').join('\n\n') })
  await app.hover('id:status')
  await app.hover('id:rich')
  await app.waitFor('text:目标文件 旁边.md#水位')
  await app.keyboard.press('mod+a')
  await app.type('id:rich', 'x')
  expect(app.shows('id:link-tip')).toBe(false)
}, 15000)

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
  expect(app.viewStyle('id:confirm-primary')?.cornerRadii).toEqual([8, 8, 8, 8])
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
  await app.waitFor('id:files-empty')
  // The sidebar folds away from its own header and comes back from the top left of the page.
  await app.press('id:do-sidebar')
  expect(app.shows('id:side')).toBe(false)
  expect(box(app, 'do-sidebar').x).toBeLessThan(box(app, 'menu').x)
  await app.press('id:do-sidebar')
  expect(app.shows('id:files-empty')).toBe(true)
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

test('the corners are quiet: the menu and the title above, two tools at the right, the count, one settings icon',
  async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 雪山\n\ntext\n\n## 山脚\n\nLake\n\n### 湖\n\nmore' })
  await app.waitFor('id:heading-2')
  // The window opens within the screen, so a small one makes it smaller than it asked for: it is measured.
  const { width, height } = box(app, 'shell')
  // Top left of the page: the menu. In the middle the title, with nothing else beside it. Top right: find and
  // the source switch, which end the page's title bar; the outline's rail follows.
  const page = box(app, 'rich'), menu = box(app, 'menu'), title = box(app, 'doc-title')
  const find = box(app, 'do-find'), source = box(app, 'do-source'), rail = box(app, 'outline-rail')
  expect(menu.x - page.x).toBeLessThan(16)
  expect(Math.abs(title.x + title.width / 2 - (page.x + page.width / 2))).toBeLessThan(2)
  expect([title.x > menu.x + menu.width, title.x + title.width < find.x]).toEqual([true, true])
  expect(source.x - (find.x + find.width)).toBeGreaterThan(-0.5)
  expect(source.x - (find.x + find.width)).toBeLessThan(8)
  expect([find.y, source.y].every(y => Math.abs(y - menu.y) < 0.5)).toBe(true)
  expect(rail.x - (source.x + source.width)).toBeLessThan(24)
  expect([rail.width, Math.abs(rail.x + rail.width - width) < 0.5, page.x + page.width < rail.x + 0.5]).toEqual([232,
    true, true])
  expect(['tab-strip', 'do-new', 'do-more', 'do-sidebar'].map(id => app.shows('id:' + id)))
    .toEqual([false, false, false, true])
  expect([app.accessibility('id:doc-title')?.label, app.accessibility('id:do-find')?.label]).toEqual(['未命名', '查找'])
  // The files' header holds only the switch that folds them, and the rail's its name and its own switch, both on
  // the line of the page's. The rail is the page's paper, with no rule between them.
  const fold = box(app, 'do-sidebar'), shut = box(app, 'do-outline'), side = box(app, 'side')
  const middle = (b: { y: number; height: number }) => b.y + b.height / 2
  for (const tool of [fold, shut]) expect(Math.abs(middle(tool) - middle(menu))).toBeLessThan(1)
  expect([fold.x + fold.width < side.x + side.width, shut.x > rail.x, shut.x + shut.width < rail.x + rail.width + 0.5])
    .toEqual([true, true, true])
  expect([app.accessibility('id:do-sidebar')?.label, app.accessibility('id:do-outline')?.label]).toEqual(['文件侧栏',
    '大纲'])
  expect(app.texts()).toContain('大纲')
  expect(app.viewStyle('id:outline-rail')?.borderWidths ?? [0, 0, 0, 0]).toEqual([0, 0, 0, 0])
  expect(app.viewStyle('id:outline-rail')?.backgroundColor).toBe(app.viewStyle('id:shell')?.backgroundColor)
  // Bottom right of the page: the count's capsule and nothing beside it. It alone stays a pill.
  const status = box(app, 'status'), stats = box(app, 'stats')
  expect(app.texts().some(text => /^\d+ 字 · \d+ 分钟$/.test(text))).toBe(true)
  expect(status.width - stats.width).toBeLessThan(3)
  expect(app.viewStyle('id:status')?.cornerRadii?.[0]).toBeGreaterThan(13)
  expect([rail.x - (status.x + status.width), height - (status.y + status.height)].every(gap => gap > 8 && gap < 24))
    .toBe(true)
  // Typewriter Mode says so in the capsule, and a press on its name turns it off.
  await app.keyboard.press('f9')
  await app.waitFor('id:typewriter-badge')
  expect(app.texts()).toContain('打字机')
  await app.press('id:typewriter-badge')
  await app.waitFor('id:typewriter-badge', { state: 'gone' })
  // Bottom left: one settings icon. Versions and the palette are in the menu, the ways of writing in the popover.
  const settings = box(app, 'do-settings')
  expect(settings.x).toBeGreaterThan(side.x)
  expect(settings.y + settings.height).toBeGreaterThan(height - 16)
  expect(app.accessibility('id:do-settings')?.label).toBe('设置')
  for (const id of ['do-read', 'do-versions', 'do-palette', 'do-focus', 'do-typewriter', 'do-stats']) {
    expect(app.shows('id:' + id)).toBe(false)
  }
  await app.press('id:stats')
  await app.waitFor('id:word-count')
  for (const label of ['字数', '字符', '行数', '选区', '预计阅读']) expect(app.texts()).toContain(label)
  expect(['focus', 'typewriter'].map(id => app.accessibility('id:' + id)?.checked)).toEqual(['false', 'false'])
  expect(app.texts().filter(text => /^(专注模式|打字机模式|阅读模式)  \S+$/.test(text))).toEqual(['专注模式  F8',
    '打字机模式  F9'])
  await app.keyboard.press('escape')
  // The outline has no rule down its side: the section of the caret wears a soft rounded pill, its title in bold.
  await app.press('id:heading-1')
  await app.waitUntil(() => app.accessibility('id:heading-1')?.selected === true)
  expect(app.count('id:outline-mark')).toBe(1)
  const rows = [0, 1, 2].map(i => box(app, 'heading-' + i)), mark = box(app, 'outline-mark')
  expect(rows.map(row => [row.x, row.height])).toEqual([[rows[0].x, 30], [rows[0].x, 30], [rows[0].x, 30]])
  expect([rows[1].y - rows[0].y, rows[2].y - rows[1].y]).toEqual([30, 30])
  const fill = (i: number) => app.viewStyle('id:heading-' + i)?.backgroundColor ?? null
  for (const i of [0, 1, 2]) expect(app.viewStyle('id:heading-' + i)?.borderWidths ?? [0, 0, 0, 0]).toEqual([0, 0, 0, 0])
  await app.waitUntil(() => fill(1) != null && fill(0) == null && fill(2) == null)
  expect(app.viewStyle('id:heading-1')?.cornerRadii?.[0]).toBeGreaterThan(5)
  expect([mark.y > rows[1].y, mark.y + mark.height < rows[1].y + 30]).toEqual([true, true])
  await app.press('id:heading-2')
  await app.waitUntil(() => app.accessibility('id:heading-2')?.selected === true)
  const moved = box(app, 'outline-mark')
  expect([app.count('id:outline-mark'), moved.y > rows[2].y, moved.y < rows[2].y + 30]).toEqual([1, true, true])
  await app.waitUntil(() => fill(2) != null && fill(1) == null)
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
      // In the bar the title stays on its line between the menu and the tools, and the dot follows it.
      const bar = box(app, 'doc-title'), menu = box(app, 'menu'), find = box(app, 'do-find'), source = box(app, 'do-source')
      expect(app.accessibility('id:doc-title')?.label).toBe(names[live])
      expect([bar.x > menu.x + menu.width - 0.5, bar.x + bar.width < find.x + 0.5, bar.height < 30]).toEqual([true, true,
        true])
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

test('a folder is chosen in TypeDown’s own browser, left with one press, and its notes are made and renamed in the tree',
  async () => inFolder(async root => {
    await mkdir(join(root, '归档'))
    await writeFile(join(root, '山湖.md'), '# 山湖\n\nLake')
    const app = await launch()
    // No folder is open at first: the pane says so, and offers to open one.
    await app.waitFor('id:files-empty')
    expect([app.shows('id:tree'), app.shows('id:close-folder')]).toEqual([false, false])
    expect(app.texts()).toContain('还没有打开文件夹')
    await app.press('id:open-folder')
    await app.waitFor('id:folder-panel')
    expect(app.texts()).toContain('选择工作文件夹')
    // The places come a moment after the panel, once the disk has been asked for them.
    await app.waitFor('id:place-home')
    for (const id of ['place-home', 'folder-up', 'crumbs', 'folder-list', 'folder-new', 'folder-cancel', 'folder-choose']) {
      expect(app.shows('id:' + id)).toBe(true)
    }
    expect(app.accessibility('id:folder-choose')?.label).toBe('打开此文件夹')
    await app.press('id:folder-cancel')
    await app.waitFor('id:folder-panel', { state: 'gone' })
    expect(app.shows('id:files-empty')).toBe(true)
    // A path opens the folder too. Its name heads the tree beside the four buttons, the last of which leaves it.
    await openPath(app, root)
    await app.waitFor('id:file-山湖.md')
    expect(app.texts()).toContain(basename(root))
    const ids = ['new-note', 'new-folder', 'open-folder', 'close-folder'], tools = ids.map(id => box(app, id))
    tools.forEach((tool, i) => { if (i) expect(tool.x).toBeGreaterThan(tools[i - 1].x + tools[i - 1].width - 0.5) })
    expect(ids.map(id => app.accessibility('id:' + id)?.label)).toEqual(['新建文稿', '新建文件夹', '切换文件夹…',
      '退出文件夹'])
    // The untitled document is not in the folder, so it is listed above it with the open documents.
    expect([app.accessibility('id:doc-0')?.label, app.shows('id:open-new')]).toEqual(['未命名', true])
    // The browser starts in the open folder: its subfolders are listed, a new one is made and entered.
    await app.press('id:open-folder')
    await app.waitFor('id:folder-row-0')
    expect(app.accessibility('id:folder-row-0')?.label).toBe('归档')
    expect(app.texts()).toContain(root + '　·　1 篇 Markdown 文稿')
    await app.press('id:folder-new')
    await app.type('id:folder-name', '草稿')
    await app.press('id:folder-create')
    await app.waitUntil(() => app.texts().includes(join(root, '草稿')))
    expect(app.texts()).toContain('这里没有子文件夹。')
    await app.press('id:folder-up')
    await app.waitFor('id:folder-row-1')
    expect([0, 1].map(i => app.accessibility(`id:folder-row-${i}`)?.label)).toEqual(['归档', '草稿'])
    await app.press('id:folder-row-0')
    await app.waitUntil(() => app.texts().includes(join(root, '归档')))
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
    // The note that is open wears the mark of the tree's active row.
    expect([app.count('id:file-mark'), app.accessibility('id:file-周报.md')?.selected]).toEqual([1, true])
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
    // Leaving the folder is one press. Nothing holds TypeDown in it, and the session remembers none.
    await app.press('id:close-folder')
    await app.waitFor('id:files-empty')
    expect(app.shows('id:tree')).toBe(false)
    await app.waitUntil(() => JSON.parse(app.storage().workspace ?? '{}').folder === '')
    expect(app.accessibility('id:recent-folder-0')?.label).toBe(root)
    await app.press('id:recent-folder-0')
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
    expect([app.accessibility('id:doc-title')?.label, app.count('id:file-mark'), app.shows('id:open-docs')]).toEqual([
      '山湖.md', 1, false])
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
  await app.press('id:prefs-writing')
  await app.waitFor('id:remote-images')
  expect([app.accessibility('id:remote-images')?.checked, app.accessibility('id:open-links')?.checked]).toEqual([
    'false', 'true'])
  await app.press('id:remote-images')
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  if (stubbed) await app.waitUntil(() => app.texts().includes('山 · 图片无法加载'))
  expect(await source(app)).toBe(`前文\n\n![山](${url})\n\n后文`)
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
  await app.press('id:prefs-writing')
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
  const app = await launch()
  await app.type('id:rich', '湖水')
  await app.keyboard.press('mod+,')
  await app.waitFor('id:preferences')
  const pages = ['general', 'appearance', 'writing', 'shortcuts', 'export', 'about']
  expect(pages.map(id => app.accessibility('id:prefs-' + id)?.label)).toEqual(['通用', '外观与排版', '写作与隐私', '快捷键',
    '导出', '关于'])
  expect(pages.map(id => app.accessibility('id:prefs-' + id)?.selected)).toEqual([true, false, false, false, false, false])
  // They cover the whole window, the sidebar too, and the way back is at the top left.
  const whole = box(app, 'shell'), cover = box(app, 'preferences'), back = box(app, 'prefs-back')
  expect([cover.x, cover.y, cover.width, cover.height]).toEqual([whole.x, whole.y, whole.width, whole.height])
  expect([back.x - cover.x < 120, back.y - cover.y < 40, app.accessibility('id:prefs-back')?.label]).toEqual([true,
    true, '返回写作'])
  // Keys of the document wait meanwhile: Bold does nothing to the words under the page.
  await app.keyboard.press('mod+b')
  await app.press('id:prefs-about')
  await app.waitFor('id:about-version')
  expect(app.texts().find(text => text.startsWith('版本'))).toMatch(/^版本 0\.1\.11 \(12\) · NSH \d+\.\d+\.\d+$/)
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
    const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]), count = 6 + 3 * result.pdf.pages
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
