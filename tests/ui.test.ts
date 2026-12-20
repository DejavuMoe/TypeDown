import { randomUUID } from 'crypto'
import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { expect, open, test } from 'nsh/test'
import { inflateSync } from 'zlib'
import { codeColors } from '../src/highlight'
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
// app runs in the background, where Cmd+Z reaches the system menu's Undo only through the window's focus.
async function undo(app: App) {
  await app.press('id:menu')
  await app.press('id:menu-tab-edit')
  await app.press('id:menu-undo')
  await app.waitFor('id:paper-menu', { state: 'gone' })
}
const box = (app: App, id: string) => app.layout('id:' + id)!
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

test('editing shortcuts produce Markdown and survive switching tabs', async () => {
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
  expect(app.shows('id:close-1')).toBe(true)
  await app.press('id:tab-0')
  expect(app.texts().includes('Buy tea')).toBe(true)
  expect(app.texts().includes('Second')).toBe(false)
  await app.keyboard.press('mod+z')
  expect(app.texts().includes('Buy tea')).toBe(false)
  await app.press('id:tab-1')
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
  expect(app.texts().includes('0 词')).toBe(true)
  expect(app.texts().includes('0 词 · 1 分钟')).toBe(false)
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

test('source edits, focus mode, settings and quick open use native controls', async () => {
  const app = await launch()
  await app.press('id:do-source')
  await app.type('id:source', '## 天空')
  await app.press('id:do-source')
  await app.waitFor('id:heading-0')
  expect(app.texts().includes('天空')).toBe(true)
  // The pointer rests on the status pill after pressing its button. Hovering shows the pill, so it moves away first.
  await app.hover('id:rich')
  await app.keyboard.press('f8')
  expect(app.shows('id:side')).toBe(false)
  await app.waitUntil(() => app.viewStyle('id:status')?.opacity === 0)
  await app.keyboard.press('escape')
  expect(app.shows('id:do-settings')).toBe(true)
  await app.press('id:do-settings')
  await app.waitFor('id:settings-panel')
  for (const id of ['fontSize', 'width', 'autosave', 'restore']) expect(app.shows('id:' + id)).toBe(true)
  expect(app.accessibility('id:autosave')?.checked).toBe('false')
  await app.press('id:autosave')
  expect(app.accessibility('id:autosave')?.checked).toBe('true')
  await app.press('id:theme-dark')
  await app.press('id:lang-en')
  expect(app.texts().includes('Settings')).toBe(true)
  await app.press('id:panel-close')
  await app.waitUntil(() => {
    const preferences = app.storage().preferences ?? ''
    return /"appearance":"dark"/.test(preferences) && /"language":"en"/.test(preferences) && /"autoSave":true/.test(preferences)
  })
  expect(JSON.parse(app.storage().preferences)).toMatchObject({ appearance: 'dark', language: 'en', width: 668 })
  await app.keyboard.press('mod+p')
  expect(app.shows('id:chooser')).toBe(true)
  await app.keyboard.press('escape')
  expect(app.shows('id:panel')).toBe(false)
  expect(app.shows('id:rich')).toBe(true)
})

test('caret follows duplicate lines through source, tabs and rich mode', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 北岸\n\nSummer\n\nSummer' })
  await app.keyboard.press('left')
  await app.keyboard.press('mod+/')
  await app.type('id:source', 'A')
  await app.keyboard.press('mod+n')
  await app.press('id:tab-0')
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

test('a typed formula stands on its line, and typewriter scrolling and reading leave the Markdown editable', async () => {
  const app = await launch()
  await app.type('id:rich', 'Area $r^2$')
  await app.waitFor('id:math-inline')
  expect(app.count('id:math-inline')).toBe(1)
  await app.keyboard.press('f9')
  await app.press('id:stats')
  await app.waitFor('id:word-count')
  // The counts are those of the text just typed, not of the index before it: a formula counts as its TeX.
  expect(['词数', '3', '字符', '8'].every(text => app.texts().includes(text))).toBe(true)
  expect(app.accessibility('id:typewriter')?.checked).toBe('true')
  expect(app.accessibility('id:focus')?.checked).toBe('false')
  await app.keyboard.press('escape')
  await app.keyboard.press('mod+shift+r')
  await app.waitFor('id:reader')
  expect(app.shows('id:rich')).toBe(false)
  // Reading is left from the count's popover, where the three ways to see the page are switched.
  await app.press('id:stats')
  await app.waitFor('id:read')
  expect(['focus', 'typewriter', 'read'].map(id => app.accessibility('id:' + id)?.checked)).toEqual(['false', 'true', 'true'])
  await app.press('id:read')
  await app.waitFor('id:rich')
  expect(app.accessibility('id:read')?.checked).toBe('false')
  await app.keyboard.press('escape')
  await app.keyboard.press('f9')
  expect(await source(app)).toBe('Area $r^2$')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await undo(app)
  expect((await source(app))?.includes('r^2')).toBe(false)
}, 20000)

test('the command palette inserts a diagram card open for its source, and Done and reading draw it', async () => {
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
  await app.keyboard.press('mod+shift+r')
  await app.waitFor('id:reader')
  expect(app.count('id:diagram-image')).toBe(1)
  await app.keyboard.press('escape')
  await app.waitFor('id:rich')
  const text = await source(app) ?? ''
  expect(text).toBe('# Lake\n\n## Water\n\nText\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```')
}, 22000)

test('a diagram edited in its card goes into the document as one change, and the source view shows it', async () => {
  const app = await launch(), figure = '```mermaid\nflowchart LR\n  A --> B\n```'
  await app.paste('id:rich', { text: `Intro\n\n${figure}\n\nEnd` })
  await app.waitFor('id:diagram-image')
  await app.press('id:diagram-view')
  await app.waitFor('id:diagram-input')
  await app.type('id:diagram-input', '\n  B --> C')
  await app.press('id:diagram-done')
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
  // Done puts what was typed in. Each key here leaves a formula that draws: on a Mac the popover is a panel of its
  // own, and in a test app running in the background it has closed while the line of a problem came and went.
  await app.type('id:math-inline-input', '+1')
  await app.press('id:math-inline-done')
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

test('a code block wears its language and a button that copies its exact code, leaving the caret where it was', async () => {
  const app = await launch(), code = 'const a = 1\n  // 缩进 & <b>'
  await app.paste('id:rich', { text: `Intro\n\n\`\`\`ts\n${code}\n\`\`\`\n\n\`\`\`\nplain\n\`\`\`\n\nEnd` })
  await app.waitFor('id:code-badge-1')
  expect([app.texts().includes('TypeScript'), app.texts().includes('Text')]).toEqual([true, true])
  await app.press('id:code-copy-0')
  await app.waitUntil(() => app.clipboard() === code)
  expect(app.accessibility('id:code-copy-0')?.label).toBe('已复制')
  // The editor keeps the focus and the caret stays at the end of the document, where the next key goes.
  await app.keyboard.press('x')
  expect(await source(app)).toBe(`Intro\n\n\`\`\`ts\n${code}\n\`\`\`\n\n\`\`\`\nplain\n\`\`\`\n\nEndx`)
  await app.keyboard.press('mod+/')
  await app.waitFor('id:code-badge-0')
  await app.waitUntil(() => app.accessibility('id:code-copy-0')?.label === '复制代码', { timeout: 4000 })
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
    expect(app.texts().includes('TypeScript')).toBe(true)
    // Natively the keywords wear their ink. Headless there is no picture, and the badge above is what shows.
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

test('while a page is read, a row of the outline scrolls what is read and the document keeps its caret', async () => {
  const app = await launch(), figure = '```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```'
  const text = `# Lake\n\nText\n\n${figure}\n\n## Water\n\nMore\n\n## Shore\n\nEnd`
  await app.paste('id:rich', { text })
  await app.waitFor('id:heading-2')
  // The caret is put in the title, and the page is read from there.
  await app.press('id:heading-0')
  await app.waitUntil(() => app.accessibility('id:heading-0')?.selected === true)
  await app.keyboard.press('mod+shift+r')
  await app.waitFor('id:reader')
  expect(app.count('id:diagram-image')).toBe(1)
  // A row takes the mark while its section is read, past the diagram that stands where its code was.
  await app.press('id:heading-2')
  await app.waitUntil(() => app.accessibility('id:heading-2')?.selected === true)
  expect([app.count('id:outline-mark'), app.shows('id:reader')]).toEqual([1, true])
  await app.press('id:heading-1')
  await app.waitUntil(() => app.accessibility('id:heading-1')?.selected === true)
  // Reading ends where the writing was left: the mark is back at the caret's section, and typing goes there.
  await app.keyboard.press('escape')
  await app.waitFor('id:rich')
  await app.waitUntil(() => app.accessibility('id:heading-0')?.selected === true)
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

test('tabs close after asking on a card of TypeDown’s own, and the last one opens Quick Open when pressed', async () => {
  const app = await launch()
  await app.type('id:rich', 'one')
  expect(app.shows('id:dirty')).toBe(true)
  expect(app.shows('id:close-0')).toBe(false)
  await app.keyboard.press('mod+n')
  await app.type('id:rich', 'two')
  await app.press('id:close-1')
  await app.waitFor('id:confirm-title')
  // The card names the document and says what is at stake. Its answers stand at the right, the primary one last.
  expect(app.texts()).toContain('保存对「未命名」的修改？')
  expect(app.texts()).toContain('不保存将丢弃这个标签页中未保存的编辑。')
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
  expect(app.shows('id:tab-1')).toBe(true)
  await app.keyboard.press('z')
  await app.waitUntil(() => app.texts().includes('twoz'))
  await app.press('id:close-1')
  await app.waitFor('id:confirm-cancel')
  await app.press('id:confirm-cancel')
  await app.waitFor('id:confirm-title', { state: 'gone' })
  expect(app.texts().includes('twoz')).toBe(true)
  await app.press('id:close-1')
  await app.waitFor('id:confirm-discard')
  await app.press('id:confirm-discard')
  await app.waitFor('id:tab-1', { state: 'gone' })
  expect(app.texts().includes('one')).toBe(true)
  // Not one dialog or menu of the system's came up.
  expect([app.dialogs().length, app.menu()]).toEqual([0, null])
  await app.press('id:tab-0')
  await app.waitFor('id:chooser')
  await app.keyboard.press('escape')
  await app.press('id:side-files')
  await app.waitFor('id:files-empty')
  await app.press('id:do-sidebar')
  expect(app.shows('id:side')).toBe(false)
  await app.press('id:do-sidebar')
  expect(app.shows('id:files-empty')).toBe(true)
}, 20000)

test('the ⋯ menu is TypeDown’s own: six groups, a key beside each row, and arrows that walk and choose its rows', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 山\n\ntext' })
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  const groups = ['file', 'edit', 'paragraph', 'format', 'table', 'view']
  expect(groups.map(id => app.accessibility('id:menu-tab-' + id)?.label)).toEqual(['文件', '编辑', '段落', '格式', '表格',
    '视图'])
  expect(groups.map(id => app.accessibility('id:menu-tab-' + id)?.selected)).toEqual([true, false, false, false, false,
    false])
  // The menu hangs under its button at the right edge, inside the window. Rows are 28 points tall.
  const card = box(app, 'paper-menu'), button = box(app, 'menu'), row = box(app, 'menu-new')
  expect(card.y).toBeGreaterThan(button.y + button.height)
  expect(Math.abs(card.x + card.width - (button.x + button.width))).toBeLessThan(1.5)
  expect([card.width, row.height]).toEqual([324, 28])
  expect(card.y + card.height).toBeLessThan(750)
  expect(app.viewStyle('id:paper-menu')?.cornerRadii).toEqual([8, 8, 8, 8])
  // Every row shows its key in the platform's words. What cannot act on an untitled document is dimmed.
  const save = app.accessibility('id:menu-save')!
  expect([save.role, save.label, save.disabled]).toEqual(['menuitem', '保存', false])
  expect(app.texts().some(text => /^(⌘S|Ctrl\+S)$/.test(text))).toBe(true)
  expect(['versions', 'compare', 'reload', 'closeFolder'].map(id => app.accessibility('id:menu-' + id)?.disabled)).toEqual([
    true, true, true, true])
  expect(app.enabled('id:menu-reload')).toBe(false)
  // The arrows walk the rows and the groups, and Return chooses: the view group's typewriter row is checked.
  await app.keyboard.press('left')
  expect(app.accessibility('id:menu-tab-view')?.selected).toBe(true)
  expect(app.accessibility('id:menu-typewriter')).toMatchObject({ role: 'menuitemcheckbox', checked: 'false' })
  for (const id of ['palette', 'sidebar', 'outline', 'files', 'source', 'read', 'focus']) expect(app.shows('id:menu-' + id)).toBe(true)
  await app.keyboard.press('end')
  await app.keyboard.press('home')
  for (let i = 0; i < 7; i++) await app.keyboard.press('down')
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

test('the corners are quiet: the count alone at the bottom, the source switch beside the menu, one settings button', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 雪山\n\ntext\n\n## 山脚\n\nLake\n\n### 湖\n\nmore' })
  await app.waitFor('id:heading-2')
  // The window opens within the screen, so a small one makes it smaller than it asked for: it is measured.
  const { width, height } = box(app, 'shell')
  // Top right: the source switch stands beside the menu button, and they end the title bar. Only the buttons
  // the system draws for the window itself may follow them.
  const source = box(app, 'do-source'), menu = box(app, 'menu')
  expect(menu.x - (source.x + source.width)).toBeGreaterThan(-0.5)
  expect(menu.x - (source.x + source.width)).toBeLessThan(8)
  expect(Math.abs(source.y - menu.y)).toBeLessThan(0.5)
  expect(width - (menu.x + menu.width)).toBeLessThan(200)
  // Bottom right: the count's capsule and nothing beside it. It alone stays a pill.
  const status = box(app, 'status'), stats = box(app, 'stats')
  expect(app.texts().some(text => /^\d+ 词 · \d+ 分钟$/.test(text))).toBe(true)
  expect(status.width - stats.width).toBeLessThan(3)
  expect(app.viewStyle('id:status')?.cornerRadii?.[0]).toBeGreaterThan(13)
  expect([width - (status.x + status.width), height - (status.y + status.height)].every(gap => gap > 8 && gap < 24))
    .toBe(true)
  // Bottom left: one settings button. Versions, the palette and reading are in the menu and the popover.
  const settings = box(app, 'do-settings'), side = box(app, 'side')
  expect(settings.x).toBeGreaterThan(side.x)
  expect(settings.y + settings.height).toBeGreaterThan(height - 16)
  expect(app.accessibility('id:do-settings')?.label).toBe('设置')
  for (const id of ['do-read', 'do-versions', 'do-palette', 'do-focus', 'do-typewriter', 'do-stats']) {
    expect(app.shows('id:' + id)).toBe(false)
  }
  await app.press('id:stats')
  await app.waitFor('id:word-count')
  for (const label of ['词数', '字符', '行数', '选区']) expect(app.texts()).toContain(label)
  expect(['focus', 'typewriter', 'read'].map(id => app.accessibility('id:' + id)?.checked)).toEqual(['false', 'false', 'false'])
  expect(app.texts().filter(text => /^(专注模式|打字机模式|阅读模式)  \S+$/.test(text)).length).toBe(3)
  await app.keyboard.press('escape')
  // The outline is a hairline with a short ink mark at the section of the caret. Nothing is filled or tinted.
  await app.press('id:heading-1')
  await app.waitUntil(() => app.accessibility('id:heading-1')?.selected === true)
  expect(app.count('id:outline-mark')).toBe(1)
  const rows = [0, 1, 2].map(i => box(app, 'heading-' + i)), mark = box(app, 'outline-mark')
  expect(rows.map(row => [row.x, row.height])).toEqual([[rows[0].x, 30], [rows[0].x, 30], [rows[0].x, 30]])
  expect([rows[1].y - rows[0].y, rows[2].y - rows[1].y]).toEqual([30, 30])
  for (const i of [0, 1, 2]) {
    const style = app.viewStyle('id:heading-' + i)!
    expect([style.borderWidths, style.backgroundColor ?? null]).toEqual([[0, 0, 0, 1.5], null])
  }
  expect([mark.width, mark.height]).toEqual([2, 18])
  expect(Math.abs(mark.x + 1 - (rows[1].x + 0.75))).toBeLessThan(0.6)
  expect(mark.y).toBe(rows[1].y + 6)
  expect(app.viewStyle('id:outline-mark')?.backgroundColor).toMatch(/^#(25282d|e3e5e8)ff$/i)
  await app.press('id:heading-2')
  await app.waitUntil(() => app.accessibility('id:heading-2')?.selected === true)
  expect([app.count('id:outline-mark'), box(app, 'outline-mark').y]).toEqual([1, rows[2].y + 6])
}, 30000)

test('tabs keep their width and never run into each other, however long their titles or narrow the window', async () =>
  inFolder(async root => {
    const names = ['这是一个非常非常长的中文文稿标题用来检查标签页不会互相重叠.md', 'quarterly-planning-notes-2026-final-v3.md', '短.md',
      'A really long English document title that must end early.md', '另一个很长很长的标题测试文件名称与路径.md']
    for (const name of names) await writeFile(join(root, name), '# ' + name)
    const app = await launch()
    for (const name of names) await openPath(app, join(root, name))
    await app.waitFor('id:tab-4')
    // A note opens with its caret in its title, and the outline marks that section before anything is pressed.
    await app.waitUntil(() => app.accessibility('id:heading-0')?.selected === true)
    expect(app.count('id:outline-mark')).toBe(1)
    await app.type('id:rich', 'x')
    await app.waitFor('id:dirty')
    const check = (width: number, live = names.length - 1) => {
      const tabs = names.map((_, i) => box(app, `tab-box-${i}`))
      tabs.forEach((tab, i) => {
        const title = box(app, `tab-title-${i}`), close = box(app, `close-${i}`)
        expect(tab.width).toBeGreaterThan(111.5)
        expect(tab.width).toBeLessThan(210.5)
        // A tab starts where the one before it ends. Its title ends before its close button, inside the tab.
        if (i) expect(tab.x).toBeGreaterThan(tabs[i - 1].x + tabs[i - 1].width - 0.5)
        expect(title.x).toBeGreaterThan(tab.x + 4)
        expect(title.x + title.width).toBeLessThan(close.x + 0.5)
        expect(close.x + close.width).toBeLessThan(tab.x + tab.width + 0.5)
      })
      expect(names.map((_, i) => app.accessibility(`id:tab-${i}`)?.label)).toEqual(names)
      // The dot of the edited tab stands between its title and its close button.
      const dot = box(app, 'dirty'), last = names.length - 1
      expect(dot.x).toBeGreaterThan(box(app, `tab-title-${last}`).x + box(app, `tab-title-${last}`).width - 0.5)
      expect(dot.x + dot.width).toBeLessThan(box(app, `close-${last}`).x + 0.5)
      // The strip scrolls between the buttons at its ends and never under them.
      const strip = box(app, 'tab-strip'), add = box(app, 'do-new'), source = box(app, 'do-source'), menu = box(app, 'menu')
      expect(strip.x).toBeGreaterThan(add.x + add.width - 0.5)
      expect(strip.x + strip.width).toBeLessThan(source.x + 0.5)
      expect(menu.x + menu.width).toBeLessThan(width + 0.5)
      expect(shown(live)).toBe(true)
    }
    // The active tab is in view: all of it, or its start where the strip is narrower than the tab. The system's
    // own window buttons take room from the title bar on some desktops.
    const shown = (i: number) => {
      const strip = box(app, 'tab-strip'), tab = box(app, `tab-box-${i}`)
      return tab.width > strip.width ? Math.abs(tab.x - strip.x) < 6 :
        tab.x > strip.x - 0.5 && tab.x + tab.width < strip.x + strip.width + 0.5
    }
    // The dot made the active tab wider, and a narrower window takes room from the strip: it stays in view.
    await app.waitUntil(() => shown(4))
    check(1090)
    expect(box(app, 'tab-box-2').width).toBe(112)
    expect(box(app, 'tab-box-0').width).toBe(210)
    await app.setViewport(680, 460)
    await app.waitUntil(() => box(app, 'menu').x < 680 && shown(4))
    check(680)
    // Another tab comes into view when it becomes the active one.
    await app.keyboard.press('ctrl+tab')
    await app.waitUntil(() => app.accessibility('id:tab-0')?.selected === true)
    await app.waitUntil(() => shown(0))
    check(680, 0)
  }), 40000)

test('a folder is chosen in TypeDown’s own browser, left with one press, and its notes are made and renamed in the tree',
  async () => inFolder(async root => {
    await mkdir(join(root, '归档'))
    await writeFile(join(root, '山湖.md'), '# 山湖\n\nLake')
    const app = await launch()
    // No folder is open at first: the pane says so, and offers to open one.
    await app.press('id:side-files')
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
    const tools = ['new-note', 'open-folder', 'parent', 'close-folder'].map(id => box(app, id))
    tools.forEach((tool, i) => { if (i) expect(tool.x).toBeGreaterThan(tools[i - 1].x + tools[i - 1].width - 0.5) })
    expect(['new-note', 'open-folder', 'parent', 'close-folder'].map(id => app.accessibility('id:' + id)?.label)).toEqual([
      '新建文稿…', '切换文件夹…', '上级目录', '退出目录'])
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
    await app.press('id:parent')
    await app.waitFor('id:file-山湖.md')
    // A note is named on a card. A taken name is refused there, and the card stays for another.
    await app.press('id:new-note')
    await app.waitFor('id:confirm-input')
    expect(app.texts()).toContain('新建文稿')
    await app.type('id:confirm-input', '山湖')
    await app.press('id:confirm-primary')
    await app.waitFor('id:confirm-problem')
    expect(app.texts()).toContain('同名文件或文件夹已存在')
    await app.clear('id:confirm-input')
    await app.type('id:confirm-input', '周报')
    await app.submit('id:confirm-input')
    await app.waitFor('id:file-周报.md')
    await app.waitUntil(() => app.accessibility('id:tab-0')?.label === '周报.md')
    expect(app.shows('id:confirm-input')).toBe(false)
    // The menu of a row is TypeDown's too, from the right button and from the row's ⋯.
    await app.rightClick('id:file-周报.md')
    await app.waitFor('id:paper-menu')
    for (const id of ['newNote', 'newFolder', 'rename', 'trash', 'copyPath', 'copyAiContext', 'reveal']) {
      expect(app.accessibility('id:menu-' + id)?.role).toBe('menuitem')
    }
    expect([box(app, 'paper-menu').width, box(app, 'menu-rename').height, app.menu()]).toEqual([264, 28, null])
    await app.press('id:menu-rename')
    await app.waitFor('id:confirm-input')
    expect(app.value('id:confirm-input')).toBe('周报.md')
    await app.clear('id:confirm-input')
    await app.type('id:confirm-input', '月报')
    await app.submit('id:confirm-input')
    await app.waitFor('id:file-月报.md')
    await app.waitUntil(() => app.accessibility('id:tab-0')?.label === '月报.md')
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
    await app.waitUntil(() => app.accessibility('id:tab-0')?.label === '山湖.md')
    await openPath(app, root)
    await app.waitFor('id:file-周报.md')
    expect([app.accessibility('id:tab-0')?.selected, app.shows('id:tab-1')]).toEqual([true, false])
    // With the tree out of sight, these two names are on screen only as rows of Quick Open.
    await app.press('id:side-outline')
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
    await app.waitUntil(() => app.accessibility('id:tab-1')?.selected === true)
    expect(app.accessibility('id:tab-1')?.label).toBe('周报.md')
  }), 30000)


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
  }), 150000)
