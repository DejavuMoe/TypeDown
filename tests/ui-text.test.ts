// Writing in the page: shortcuts, styles, tables, code, selections, links and the blocks a slash offers.
// `check` runs it on the simulated desktop and `native` on the system's own.
import { readFile, writeFile } from 'fs/promises'
import { join, resolve } from 'path'
import { AnimatedValue, signal } from 'nsh'
import { expect, test } from 'nsh/test'
import { inflateSync } from 'zlib'
import { codeColors } from '../src/highlight'
import { POPOVER_CLOSE, POPOVER_EXIT, POPOVER_OPEN, popoverMotion } from '../src/motion'
import { readPng } from '../src/pdf'
import { isInlineWithText } from '../src/picture'
import { box, inFolder, launch, menu, openPath, solidPng, source, taken, undo, type App } from './kit'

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

// Types into a draft of its own, `!` before a key and `@` before a pause, and gives the Markdown it makes.
async function draft(app: App, ...steps: string[]) {
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  for (const step of steps) {
    if (step[0] === '!') await app.keyboard.press(step.slice(1))
    else if (step[0] === '@') await new Promise(done => setTimeout(done, +step.slice(1)))
    else await app.type('id:rich', step)
  }
  return source(app)
}
const lines = { storage: { preferences: JSON.stringify({ returnKey: 'line' }) } }

test('Return writes a paragraph until Preferences ask for a line break', async () => {
  const app = await launch()
  expect(await draft(app, 'one', '!enter', 'two')).toBe('one\n\ntwo')
  await app.keyboard.press('mod+,')
  await app.waitFor('id:return-key-paragraph')
  expect(app.accessibility('id:return-key-paragraph')?.selected).toBe(true)
  await app.press('id:return-key-line')
  await app.waitUntil(() => app.accessibility('id:return-key-line')?.selected === true)
  await app.keyboard.press('escape')
  // It holds for the documents that are open already, and for the first key pressed in them.
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await app.keyboard.press('enter')
  await app.type('id:rich', 'three')
  expect(await source(app)).toBe('one\n\ntwo\nthree')
  expect(await draft(app, 'one', '!enter', '!enter', 'two', '!enter', 'three')).toBe('one\n\ntwo\nthree')
}, 20000)

test('a line break of Return keeps the words around it and goes with one undo', async () => {
  const app = await launch(lines)
  // Inside words, over a selection, after styled text, and after a style that is on, which ends as in a paragraph.
  expect(await draft(app, 'onetwo', '!left', '!left', '!left', '!enter', 'x', '!enter', '!enter', 'abcd',
    '!shift+left', '!shift+left', '!enter', 'y')).toBe('one\nx\n\nab\nytwo')
  expect(await draft(app, '**ab**', '!enter', '!mod+b', 'c', '!enter', 'd')).toBe('**ab**\n**c**\nd')
  expect(await draft(app, 'a', '@600', '!enter', '@600', 'b', '@600', '!mod+z')).toBe('a\n')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  for (const key of ['mod+z', 'mod+shift+z']) await app.keyboard.press(key)
  await app.type('id:rich', 'c')
  expect(await source(app)).toBe('a\nc')
}, 30000)

test('blocks still start at the start of a line that Return broke', async () => {
  const app = await launch(lines)
  expect(await draft(app, 'a', '!enter', '- b', '!enter', 'c', '!enter', '!enter', 'd', '!enter', '3. e', '!enter', 'f',
    '!enter', '!enter', 'g', '!enter', '## h', '!enter', 'i', '!enter', '> j', '!enter', 'k', '!enter', '!enter', '!enter',
    'l', '!enter', '---', 'm', '!enter', '[TOC]', '!enter', '@60', 'n', '!enter', '- ', '[x] ', '@60', 'o', '!enter',
    '!enter', 'p', '!enter', '```js', '!enter', 'x', '!enter', 'y')).toBe(`a

- b
- c

d

3. e
4. f

g

## h

i

> j
> k

l

---

m

[TOC]

n

- [x] o

p

\`\`\`js
x
y
\`\`\``)
  // What only looks like the start of one is text, and undo gives the text back.
  expect(await draft(app, 'a', '!enter', '-5', '!enter', '@600', '- ', '@60', '!mod+z')).toBe('a\n\\-5\n\\- ')
}, 30000)

test('commands take the lines that are selected where Return breaks lines', async () => {
  const app = await launch(lines)
  const back = ['!shift+left', '!shift+left', '!shift+left']
  expect(await draft(app, 'a', '!enter', 'b', '!enter', 'c', '!mod+2')).toBe('a\nb\n\n## c')
  expect(await draft(app, 'a', '!enter', 'b', '!enter', 'c', ...back, '!mod+shift+x')).toBe('a\n\n- [ ] b\n- [ ] c')
  // A quote holds the lines as they are, and a `/` offers its blocks on any line. One undo takes its block away.
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  for (const step of ['a', '!enter', 'b', '!enter', 'c', ...back])
    await (step[0] === '!' ? app.keyboard.press(step.slice(1)) : app.type('id:rich', step))
  await menu(app, 'paragraph', 'quote')
  expect(await source(app)).toBe('a\n\n> b\n> c')
  expect(await draft(app, 'a', '!enter', '/h2', '!enter', 'b')).toBe('a\n\n## b')
  expect(await draft(app, 'a', '!enter', '/h2', '@600', '!enter', '@60', '!mod+z')).toBe('a\n/h2')
}, 30000)

test('returning from unchanged source keeps the keyboard and caret in an open file', async () =>
  inFolder(async root => {
    const path = join(root, '湖.md'), text = 'Lake\n\n## 北岸'
    await writeFile(path, text)
    const app = await launch()
    await openPath(app, path)
    await app.waitFor('id:heading-0')
    await app.keyboard.press('right')
    expect(await source(app)).toBe(text)
    await app.keyboard.press('mod+/')
    await app.waitFor('id:rich')
    expect([app.shows('id:dirty'), app.shows('id:doc-dot-0')]).toEqual([false, false])
    // A targeted type would give the editor focus even if the shortcut had lost it.
    await app.keyboard.press('x')
    expect(await source(app)).toBe('Lxake\n\n## 北岸')
  }), 15000)

test('caret follows duplicate lines through source, documents and rich mode', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# 北岸\n\nSummer\n\nSummer' })
  await app.keyboard.press('left')
  // Typing by id would focus the source editor even if the switch left the keyboard elsewhere.
  await source(app)
  await app.keyboard.press('a')
  await app.waitUntil(() => app.value('id:source') === '# 北岸\n\nSummer\n\nSummear')
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  await app.keyboard.press('ctrl+shift+tab')
  await app.waitFor('id:source')
  await app.keyboard.press('b')
  await app.waitUntil(() => app.value('id:source') === '# 北岸\n\nSummer\n\nSummeabr')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await app.keyboard.press('c')
  expect(await source(app)).toBe('# 北岸\n\nSummer\n\nSummeabcr')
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

test('the keys that would align a paragraph, which Markdown cannot say, leave the document as it is', () =>
  inFolder({ 'a.md': '一段文字\n' }, async root => {
    const app = await launch()
    await openPath(app, join(root, 'a.md'))
    await app.waitFor('text:一段文字')
    for (const key of ['mod+shift+e', 'mod+shift+r', 'mod+shift+j']) await app.keyboard.press(key)
    expect([app.shows('id:dirty'), app.shows('id:doc-dot-0')]).toEqual([false, false])
    await app.type('id:rich', '新')
    await app.waitFor('id:doc-dot-0')
    // No dirty dot in the top title bar (#79).
    expect(app.shows('id:dirty')).toBe(false)
  }), 20000)

test('the line being read keeps its place as the text grows and as Typewriter Mode goes, and comes to the middle as it is turned on', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: Array.from({ length: 80 }, (_, i) => `Line ${i} of the page.`).join('\n\n') })
  await app.keyboard.press('mod+home')
  for (let i = 0; i < 40; i++) await app.keyboard.press('down')
  await app.wait(400)
  const rich = () => app.layout('id:rich')!, line = () => app.layout('text:Line 40 of the page.')!
  const middle = () => { const at = line(); return at.y + at.height / 2 }, was = middle()
  // Three sizes up the page is a good deal longer, and the caret's line is where it was, but for the height it gained.
  for (let i = 0; i < 3; i++) { await app.keyboard.press('mod+shift+='); await app.wait(120) }
  expect(line().height).toBeGreaterThan(0)
  expect(Math.abs(middle() - was)).toBeLessThan(8)
  for (let i = 0; i < 3; i++) { await app.keyboard.press('mod+shift+-'); await app.wait(120) }
  expect(Math.abs(middle() - was)).toBeLessThan(4)
  await app.keyboard.press('f9')
  await app.wait(700)
  const center = rich().y + rich().height / 2, still = middle()
  expect(Math.abs(still - center)).toBeLessThan(24)
  await app.keyboard.press('f9')
  await app.wait(400)
  expect(Math.abs(middle() - still)).toBeLessThan(4)
}, 20000)

test('a typed formula stands on its line, and typewriter scrolling leaves the Markdown editable', async () => {
  const app = await launch()
  await app.waitFor('id:rich')
  await app.type('id:rich', 'Area $r^2$')
  await app.waitFor('id:math-inline')
  expect(app.count('id:math-inline')).toBe(1)
  await app.keyboard.press('f9')
  // The count is that of the text just typed: a formula counts as its TeX.
  await app.waitUntil(() => app.texts().includes('3 字 · 1 分钟'))
  expect(['typewriter', 'focus'].map(id => app.accessibility('id:do-' + id)?.pressed)).toEqual(['true', 'false'])
  // With text selected it says how much that is, on the page and in its source, and the whole again after.
  await app.keyboard.press('mod+a')
  await app.waitFor('text:选中 3 字')
  await app.press('id:do-source')
  await app.waitFor('id:source')
  await app.waitFor('text:3 字 · 1 分钟')
  await app.keyboard.press('mod+a')
  await app.waitFor('text:选中 3 字')
  await app.press('id:do-source')
  await app.waitFor('id:math-inline')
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

test('the page has the keys when it comes back from the source, below front matter as well', async () => {
  const app = await launch(), head = '---\ntitle: a\n---\n\n'
  for (const text of ['Body', head + 'Body']) {
    await app.paste('id:rich', { text })
    await source(app)
    await app.keyboard.press('mod+/')
    await app.waitFor('id:rich')
    await app.wait(200)
    await app.keyboard.press('x')
    await app.waitUntil(() => app.texts().includes('Bodyx'))
    expect(await source(app)).toBe(text + 'x')
    await app.keyboard.press('mod+/')
    await app.waitFor('id:rich')
    await app.wait(200)
    await app.keyboard.press('mod+a')
  }
}, 25000)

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
  await app.waitFor('id:table-bar')
  await app.press('id:table-deleteTable')
  await app.waitFor('id:table-delete-confirm')
  await app.press('id:table-delete-confirm')
  await app.waitFor('id:table-bar', { state: 'gone' })
  expect(await source(app)).toBe('Intro')
}, 22000)

test('#107 TableBar keeps clear vertical breathing room, confirms deleting non-empty tables with Undo toast, and deletes empty tables immediately', async () => {
  const app = await launch({ reducedMotion: true })
  const tableMd = '| Header A | Header B |\n| --- | --- |\n| Cell 1 | Cell 2 |'
  await app.paste('id:rich', { text: `Intro line\n\n${tableMd}` })
  await app.waitFor('id:table-bar')
  // Geometry clearance: bar sits strictly above tableTop - 4 (header cell has 9px vertical padding).
  const bar = box(app, 'table-bar'), headerCell = app.layout('text:Header A')!
  const tableTop = headerCell.y - 9
  expect(bar.y + bar.height).toBeLessThanOrEqual(tableTop - 4)
  // First click on a non-empty table arms inline destructive confirmation without deleting.
  await app.press('id:table-deleteTable')
  await app.waitFor('id:table-delete-confirm')
  expect([app.shows('id:table-deleteTable'), app.texts().includes('确认删除')]).toEqual([false, true])
  // Esc cancels confirmation and keeps the table intact.
  await app.keyboard.press('escape')
  await app.waitFor('id:table-delete-confirm', { state: 'gone' })
  await app.waitFor('id:table-deleteTable')
  expect(app.texts()).toContain('Cell 1')
  // Moving the caret while armed also disarms automatically.
  await app.press('id:table-deleteTable')
  await app.waitFor('id:table-delete-confirm')
  await app.keyboard.press('left')
  await app.waitFor('id:table-delete-confirm', { state: 'gone' })
  await app.waitFor('id:table-deleteTable')
  // Second click confirms deletion in one undoable step and surfaces an Undo toast.
  await app.press('id:table-deleteTable')
  await app.waitFor('id:table-delete-confirm')
  await app.press('id:table-delete-confirm')
  await app.waitFor('id:table-bar', { state: 'gone' })
  await app.waitFor('id:toast')
  expect([app.texts().includes('已删除表格'), app.accessibility('id:toast-action')?.label]).toEqual([true, '撤销'])
  // Clicking Undo in the toast restores the table completely.
  await app.press('id:toast-action')
  await app.waitFor('id:toast', { state: 'gone' })
  await app.waitUntil(() => app.texts().includes('Cell 1'))
  expect(await source(app)).toBe(`Intro line\n\n${tableMd}`)
  // Completely empty table deletes immediately on first click without arming confirmation.
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  await app.paste('id:rich', { text: 'Top\n\n|  |  |\n| --- | --- |\n|  |  |' })
  await app.waitFor('id:table-bar')
  await app.press('id:table-deleteTable')
  await app.waitFor('id:table-bar', { state: 'gone' })
  expect(app.shows('id:table-delete-confirm')).toBe(false)
  await app.waitFor('id:toast')
  expect(app.texts()).toContain('已删除表格')
  expect(await source(app)).toBe('Top')
}, 35000)

test('a code block hides its copy button until hovered, keeps it icon-only, and lets its language be edited', async () => {
  const app = await launch(), code = 'const a = 1\n  // 缩进 & <b>'
  await app.paste('id:rich', { text: `Intro\n\n\`\`\`ts\n${code}\n\`\`\`\n\n\`\`\`\nplain\n\`\`\`\n\nEnd` })
  await app.waitFor('id:code-badge-1')
  // At rest the blocks show neither language labels nor visible copy buttons.
  expect([app.texts().includes('TypeScript'), app.shows('id:code-language')]).toEqual([false, false])
  expect(app.viewStyle('id:code-badge-0')?.opacity).toBe(0)
  // Hovering the code block area reveals the icon-only copy button; leaving hides it again.
  await app.hover('text:const a = 1\n  // 缩进 & <b>')
  await app.waitUntil(() => app.viewStyle('id:code-badge-0')?.opacity === 1)
  expect(app.viewStyle('id:code-badge-1')?.opacity).toBe(0)
  await app.hover('text:Intro')
  await app.waitUntil(() => app.viewStyle('id:code-badge-0')?.opacity === 0)
  // Pressing copy copies the code, shows the icon-only copied state (no text label), and keeps focus in the editor.
  await app.press('id:code-copy-0')
  await app.waitUntil(() => app.clipboard() === code)
  expect(app.accessibility('id:code-copy-0')?.label).toBe('已复制')
  expect(app.viewStyle('id:code-badge-0')?.opacity).toBe(1)
  expect(app.texts().some(text => text === '复制' || text === '已复制' || text === 'Copy' || text === 'Copied')).toBe(false)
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

test('a selection gets its tools, a link is edited in a floating card, and tables keep one line per cell', async () => {
  const app = await launch()
  await app.type('id:rich', 'Lake water')
  for (let i = 0; i < 5; i++) await app.keyboard.press('shift+left')
  await app.waitFor('id:do-bold')
  await app.press('id:do-bold')
  await app.press('id:do-link')
  await app.waitFor('id:link-card')
  expect(app.shows('id:panel')).toBe(false)
  await app.type('id:url', 'https://example.org')
  await app.press('id:link-apply')
  await app.waitFor('id:link-card', { state: 'gone' })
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

test('the tools of a selection come once it rests, and never while it is being drawn', async () => {
  const app = await launch(), line = 'Lake `water code` **bold** and more words '
  await app.paste('id:rich', { text: Array.from({ length: 24 }, (_, i) => line.repeat(4) + i).join('\n\n') })
  await app.keyboard.press('mod+home')
  // Each step of a selection puts the tools away, so they come once, where it ends. A step that takes a busy machine
  // as long as a rest says nothing.
  for (let i = 0; i < 6; i++) {
    const from = Date.now(); await app.keyboard.press('shift+right')
    const early = app.shows('id:do-bold'); if (Date.now() - from < 200) expect(early).toBe(false)
  }
  await app.waitFor('id:do-bold')
  // A command leaves the selection and its tools where they are, and the command shows as on.
  await app.press('id:do-bold')
  await app.waitUntil(() => app.shows('id:do-bold') && app.accessibility('id:do-bold')?.pressed === 'true')
  await app.keyboard.press('right')
  await app.waitFor('id:do-bold', { state: 'gone' })
  // Drawn with the mouse, over code and bold words: nothing stands in the way, and no Markdown is put in under it.
  // The simulated desktop, the one that takes a wheel, selects no text with its mouse.
  if (await taken(app.wheel('id:rich', { y: 1 }))) return
  // Once the button is up they may come before the drag is told done: what counts is that they came and went again.
  let went = 0, stood = false, done = false; const written = app.texts().find(text => text.endsWith('20'))
  const drag = app.drag('id:rich', { x: 160, y: 120 }).then(() => { done = true })
  while (!done) {
    const now = app.shows('id:do-bold'); if (stood && !now) went++
    stood = now; await app.wait(16)
  }
  await drag; expect([went, app.texts().find(text => text.endsWith('20'))]).toEqual([0, written])
  await app.waitFor('id:do-bold')
}, 25000)

test('hovering a link shows no floating tooltip, while inline link syntax and settings stay intact', async () => {
  const app = await launch()
  // Every line is link text, so the middle of the editor rests on one.
  const lines = (href: string) => Array.from({ length: 12 }, () => `[${'很长的链接文字'.repeat(20)}](${href})`)
  await app.paste('id:rich', { text: lines('https://example.org/lake').join('\n\n') })
  await app.hover('id:rich')
  await app.wait(200)
  // No floating link-tip popup on hover (#84).
  expect(app.shows('id:link-tip')).toBe(false)
  // Settings for picture storage live in Preferences → Images; open-links toggle is removed (#158).
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  expect(app.shows('id:open-links')).toBe(false)
  await app.press('id:prefs-images')
  await app.waitFor('id:image-store-assets')
  // One compact row decides where a folder's pictures go: three choices, each label on one line and in its segment.
  for (const choice of ['assets', 'sibling', 'original']) expect(box(app, 'image-store-' + choice).width).toBeGreaterThan(70)
  expect(app.layout('text:同名.assets')!.height).toBeLessThan(20)
  await app.press('id:image-store-sibling')
  await app.waitUntil(() => app.accessibility('id:image-store-sibling')?.selected === true)
  await app.press('id:image-store-assets')
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  await app.hover('id:do-settings')
  await app.hover('id:rich')
  await app.wait(200)
  expect([app.shows('id:link-tip'), app.shows('id:link-tip-off')]).toEqual([false, false])
}, 25000)

test('a press on a link in the text follows it with ⌘ or Ctrl held, and with nothing else', async () => {
  const app = await launch(), url = 'https://example.org/lake'
  // Only the desktop of a Linux has a mouse to press the text with and a key to hold; `follows` is tested on its own.
  if (await taken(app.wheel('id:rich', { y: 1 })) || !await taken(app.keyboard.down('control'))) return
  await app.keyboard.up('control')
  // Every line is link text, so a press on the middle of the page lands on one.
  await app.paste('id:rich', { text: Array.from({ length: 12 }, () =>
    `[${'很长的链接文字'.repeat(20)}](${url})`).join('\n\n') })
  const press = async (keys = '') => { if (keys) await app.keyboard.down(keys)
    await app.drag('id:rich', { x: 1, y: 0 }); if (keys) await app.keyboard.up(keys) }
  for (const keys of ['', 'shift', 'alt', 'ctrl+shift', 'ctrl+alt']) await press(keys)
  expect(app.openedUrls()).toEqual([])
  await press('ctrl')
  await app.waitUntil(() => app.openedUrls().length > 0)
  expect(app.openedUrls()).toEqual([url])
}, 25000)

test('editing an existing link in its card saves the new address after the caret leaves', async () =>
  inFolder({ 'note.md': '前文 [TypeDown](https://old.example) 后文' }, async root => {
    const app = await launch(), file = join(root, 'note.md')
    await openPath(app, file)
    await app.waitUntil(() => app.texts().includes('前文 TypeDown 后文'))
    for (let i = 0; i < 6; i++) await app.keyboard.press('right')
    await app.waitUntil(() => app.texts().includes('前文 [TypeDown](https://old.example) 后文'))
    await app.keyboard.press('shift+right'); await app.keyboard.press('shift+right')
    await app.waitFor('id:do-link')
    await app.press('id:do-link')
    await app.waitFor('id:link-card')
    expect(app.value('id:url')).toBe('https://old.example')
    await app.clear('id:url')
    await app.type('id:url', 'https://new.example')
    await app.press('id:link-apply')
    await app.waitFor('id:link-card', { state: 'gone' })
    await app.keyboard.press('mod+end')
    await app.waitFor('id:doc-dot-0')
    await app.keyboard.press('mod+s')
    await app.waitFor('id:doc-dot-0', { state: 'gone' })
    expect(await readFile(file, 'utf8')).toBe('前文 [TypeDown](https://new.example) 后文')
  }), 20000)

test('a web link opens directly in the browser or copies from its card, while non-web schemes omit browser open',
  async () => {
  const app = await launch(), url = 'https://example.org/lake'
  await app.paste('id:rich', { text: `前文 [山湖的网站](${url})` })
  expect(app.openedUrls()).toEqual([])
  // Selecting the link opens SelectionBar; its Link icon opens LinkCard with browser open & copy buttons.
  await app.keyboard.press('shift+left'); await app.keyboard.press('shift+left')
  await app.waitFor('id:do-link')
  await app.press('id:do-link')
  await app.waitFor('id:link-card')
  expect(app.value('id:url')).toBe(url)
  await app.press('id:link-open')
  await app.waitUntil(() => app.openedUrls().includes(url))
  await app.press('id:link-copy')
  await app.waitUntil(() => app.clipboard() === url)
  // Non-web/mailto schemes do not offer the browser open button.
  await app.press('label:关闭')
  await app.waitFor('id:link-card', { state: 'gone' })
  await app.waitFor('id:do-link')
  await app.press('id:do-link')
  await app.waitFor('id:link-card')
  await app.clear('id:url')
  await app.type('id:url', 'ftp://example.org/file')
  await app.waitUntil(() => app.value('id:url') === 'ftp://example.org/file' && !app.shows('id:link-open'))
  expect([app.shows('id:link-open'), app.shows('id:link-copy')]).toEqual([false, true])
  await app.press('label:关闭')
  await app.waitFor('id:link-card', { state: 'gone' })
  expect(await source(app)).toBe(`前文 [山湖的网站](${url})`)
}, 30000)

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
  if (await taken(app.compose('id:rich', '/biao'))) {
    await app.wait(150)
    expect(app.shows('id:slash-menu')).toBe(false)
    await app.compose('id:rich', '')
  }
  await app.type('id:rich', 'a/b')
  await app.wait(150)
  expect(app.shows('id:slash-menu')).toBe(false)
  expect(await source(app)).toBe('/l\n\na/b')
}, 30000)

test('the list of blocks stays where it opened while its query is typed, and stands above a line at the foot of the window',
  async () => {
  const app = await launch(), menu = () => box(app, 'slash-menu'), line = () => box(app, 'rich').y + box(app, 'rich').height
  // Its height once it has settled on this many rows, each 32 points high.
  const settled = (rows: number) => app.waitUntil(() => app.shows('id:slash-menu') && Math.abs(menu().height - rows * 32 - 10) < 0.6)
  await app.type('id:rich', '/ta')
  await settled(3)
  const { x, y } = menu()
  // One that matches no more goes, and the other one keeps its look and takes its place.
  await app.type('id:rich', 'b')
  await settled(1)
  expect([Math.abs(menu().x - x) < 0.6, Math.abs(menu().y - y) < 0.6]).toEqual([true, true])
  // The first place, inside the line and the margin of the card.
  await app.waitUntil(() => app.shows('id:slash-table') && Math.abs(box(app, 'slash-table').y - y - 5) < 0.6)
  // A query that nothing matches takes the list away, and the next one that does brings it back in the same place.
  await app.type('id:rich', 'x')
  await app.waitFor('id:slash-menu', { state: 'gone' })
  await app.keyboard.press('backspace')
  await settled(1)
  expect([Math.abs(menu().x - x) < 0.6, Math.abs(menu().y - y) < 0.6]).toEqual([true, true])
  // Where there is no room under the line the list stands on it, and its lower edge is the one that stays.
  await app.keyboard.press('mod+n')
  await app.paste('id:rich', { text: Array.from({ length: 40 }, (_, i) => 'Line ' + i).join('\n\n') })
  await app.keyboard.press('enter')
  await app.type('id:rich', '/')
  await app.waitFor('id:slash-menu')
  await app.waitUntil(() => menu().height > 290)
  const foot = menu().y + menu().height
  expect(foot).toBeLessThan(line())
  await app.type('id:rich', 'ta')
  await settled(3)
  await app.waitUntil(() => Math.abs(menu().y + menu().height - foot) < 0.6)
  await app.keyboard.press('enter')
  await app.waitFor('id:slash-menu', { state: 'gone' })
  expect(await source(app)).toContain('Line 39\n\n- [ ]')
}, 30000)

test('the Markdown of styled text shows where the caret is, leaves the note clean, and goes for the finder', () =>
  inFolder(async root => {
    const text = '一段 **粗体** 和 [山湖](https://example.org/lake) 末尾', plain = '一段 粗体 和 山湖 末尾'
    await writeFile(join(root, 'styled.md'), text)
    const app = await launch(), page = (line: string) => app.waitUntil(() => app.texts().includes(line))
    await openPath(app, join(root, 'styled.md'))
    await page(plain)
    await app.keyboard.press('home')
    // Outer start boundary of the bold words stays quiet (#140); one more step enters strictly inside and shows its stars.
    for (let i = 0; i < 3; i++) await app.keyboard.press('right')
    await app.wait(120)
    expect(app.texts().includes(plain)).toBe(true)
    await app.keyboard.press('right')
    await page('一段 **粗体** 和 山湖 末尾')
    // Once open, walking to the closing edge keeps the stars visible until leaving the run.
    for (let i = 0; i < 3; i++) await app.keyboard.press('right')
    expect(app.texts().includes('一段 **粗体** 和 山湖 末尾')).toBe(true)
    await app.keyboard.press('right')
    await page(plain)
    // Walking onto the outer start of the link stays quiet; stepping strictly inside reveals its Markdown.
    for (let i = 0; i < 2; i++) await app.keyboard.press('right')
    await app.wait(120)
    expect(app.texts().includes(plain)).toBe(true)
    await app.keyboard.press('right')
    await page('一段 粗体 和 [山湖](https://example.org/lake) 末尾')
    // Walking through is no edit: the note is as clean as it was opened, and there is nothing to undo.
    expect([app.shows('id:dirty'), app.shows('id:doc-dot-0')]).toEqual([false, false])
    // The finder marks its matches in the text as it reads: nothing is shown while it is open.
    await app.keyboard.press('mod+f')
    await app.waitFor('id:query')
    await page(plain)
    await app.keyboard.press('escape')
    await app.waitFor('id:query', { state: 'gone' })
    await page('一段 粗体 和 [山湖](https://example.org/lake) 末尾')
    expect([app.shows('id:dirty'), app.shows('id:doc-dot-0')]).toEqual([false, false])
    // The caret sits between `山` and `湖`; one step right lands after `湖`, before `]`.
    await app.keyboard.press('right')
    // An input method composes in the open run undisturbed, and what is typed there is the writer's change.
    if (await taken(app.compose('id:rich', 'hu'))) {
      await app.wait(150)
      expect(app.texts().some(line => line.includes('](https://example.org/lake)'))).toBe(true)
      await app.compose('id:rich', '')
    }
    await app.type('id:rich', '湖')
    await app.waitFor('id:doc-dot-0')
    expect(app.shows('id:dirty')).toBe(false)
    expect(await source(app)).toBe('一段 **粗体** 和 [山湖湖](https://example.org/lake) 末尾')
  }), 30000)

test('entering a heading reveals inline # markers without a gutter badge, and editing # updates its level', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '## **山湖** 笔记\n\n正文段落' })
  await app.waitFor('id:heading-0')
  // No gutter heading-level indicator exists anymore (#84).
  expect(app.shows('id:heading-level')).toBe(false)
  // Jump to the heading from the outline: `# ` reveals inline while the outline title stays clean.
  await app.press('id:heading-0')
  await app.waitUntil(() => app.texts().some(t => t.startsWith('## ')))
  expect(app.shows('id:heading-level')).toBe(false)
  expect(app.accessibility('id:heading-0')?.label).toBe('山湖 笔记')
  // Move into `# ` prefix and add a `#` to turn H2 into H3, then move down to the body paragraph.
  await app.keyboard.press('home')
  await app.type('id:rich', '#')
  await app.keyboard.press('down')
  await app.waitUntil(() => !app.texts().some(t => t.startsWith('### ')))
  expect(await source(app)).toBe('### **山湖** 笔记\n\n正文段落')
}, 25000)

test('#102 LinkCard anchors near selection, validates plain-text CTA, closes on rename, and persists edits on revealed inline links', async () => {
  const app = await launch({ reducedMotion: true })
  const filler = Array.from({ length: 24 }, (_, i) => `段落 ${i + 1}：山湖之间的安静文字。`).join('\n\n')
  await app.paste('id:rich', { text: `${filler}\n\n结尾选词 [旧链接](https://old.example)` })
  await app.waitUntil(() => app.texts().some(t => t.includes('结尾选词')))
  // Select plain word near bottom of document and open LinkCard via SelectionBar.
  await app.keyboard.press('home')
  await app.keyboard.press('shift+right'); await app.keyboard.press('shift+right')
  await app.waitFor('id:selection-bar')
  const selBox = box(app, 'selection-bar'), shell = box(app, 'shell')
  await app.press('id:do-link')
  await app.waitFor('id:link-card')
  const card = box(app, 'link-card')
  // Card stays inside window bounds and anchors beside the bottom selection when real coordinates are available.
  expect([card.x >= shell.x - 1, card.x + card.width <= shell.x + shell.width + 1,
    card.y >= shell.y - 1, card.y + card.height <= shell.y + shell.height + 1]).toEqual([true, true, true, true])
  if (selBox.y > 260) expect(Math.abs(card.y - selBox.y)).toBeLessThan(200)
  // On plain text with empty URL, CTA says "应用" (never "移除链接") and stays disabled until URL is typed.
  expect([app.accessibility('id:link-apply')?.label, app.accessibility('id:link-apply')?.disabled,
    app.shows('id:link-remove')]).toEqual(['应用', true, false])
  // Pressing doc-title starts inline rename and dismisses LinkCard (never both open together).
  await app.press('id:doc-title')
  await app.waitFor('id:doc-title-input')
  expect(app.shows('id:link-card')).toBe(false)
  await app.keyboard.press('escape')
  await app.waitFor('id:doc-title-input', { state: 'gone' })
  // Move into the existing link, let inline Markdown reveal, then open LinkCard via SelectionBar and verify persistence.
  await app.keyboard.press('end')
  await app.keyboard.press('left'); await app.keyboard.press('left')
  await app.waitUntil(() => app.texts().some(t => t.includes('](https://old.example)')))
  await app.keyboard.press('shift+right')
  await app.waitFor('id:do-link')
  await app.press('id:do-link')
  await app.waitFor('id:link-card')
  expect([app.value('id:url'), app.shows('id:link-remove')]).toEqual(['https://old.example', true])
  await app.clear('id:url')
  await app.type('id:url', 'https://new.example')
  await app.submit('id:url')
  await app.waitFor('id:link-card', { state: 'gone' })
  await app.keyboard.press('home')
  await app.wait(180)
  expect(await source(app)).toContain('[旧链接](https://new.example)')
}, 40000)

test('#103/#104 contextual floating bars stay clamped/sticky, LanguagePill supports arrows, and underline/strike are mutually exclusive', async () => {
  const app = await launch({ reducedMotion: true })
  // 1) Top-line SelectionBar stays clamped inside editor pane, and underline/strike toggle mutually exclusively.
  await app.type('id:rich', 'word')
  await app.keyboard.press('shift+home')
  await app.waitFor('id:selection-bar')
  const rich = box(app, 'rich'), sel = box(app, 'selection-bar')
  expect([sel.y >= rich.y - 2, sel.x >= rich.x - 2, sel.x + sel.width <= rich.x + rich.width + 2])
    .toEqual([true, true, true])
  await app.press('id:do-underline')
  await app.waitUntil(() => app.accessibility('id:do-underline')?.pressed === 'true')
  expect(app.accessibility('id:do-strike')?.pressed).toBe('false')
  await app.press('id:do-strike')
  await app.waitUntil(() => app.accessibility('id:do-strike')?.pressed === 'true')
  expect(app.accessibility('id:do-underline')?.pressed).toBe('false')
  await app.press('id:do-underline')
  await app.waitUntil(() => app.accessibility('id:do-underline')?.pressed === 'true')
  expect(app.accessibility('id:do-strike')?.pressed).toBe('false')
  expect(await source(app)).toBe('<u>word</u>')
  // 2) Inside a top-of-page codeBlock: SelectionBar is suppressed, LanguagePill overlay is unclipped and takes arrows.
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await app.keyboard.press('mod+n')
  await app.paste('id:rich', { text: '```\nconst x = 1\n```' })
  await app.keyboard.press('home')
  await app.keyboard.press('shift+right'); await app.keyboard.press('shift+right')
  await app.wait(320)
  expect(app.shows('id:selection-bar')).toBe(false)
  await app.keyboard.press('right')
  await app.waitFor('id:code-language')
  await app.type('id:code-language', 'j')
  await app.waitFor('id:code-language-list')
  await app.waitFor('id:code-language-java')
  const list = box(app, 'code-language-list'), shell = box(app, 'shell')
  expect(list.y).toBeGreaterThanOrEqual(shell.y - 1)
  // ArrowDown moves selection from `javascript` to `java`, and Enter commits the highlighted option.
  await app.keyboard.press('down')
  await app.submit('id:code-language')
  await app.waitFor('id:code-language-list', { state: 'gone' })
  expect(await source(app)).toContain('```java\n')
  // 3) Tall 30-row table: TableBar stays visible inside the editor viewport when scrolled near the bottom.
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  await app.keyboard.press('mod+n')
  const body = Array.from({ length: 30 }, (_, i) => `| Row ${i + 1} | Val ${i + 1} |`).join('\n')
  await app.paste('id:rich', { text: `| Col A | Col B |\n| --- | --- |\n${body}` })
  await app.waitFor('id:table-bar')
  await app.scroll('id:rich', 900)
  await app.wait(120)
  const bar = box(app, 'table-bar'), view = box(app, 'rich')
  expect([bar.y >= view.y - 2, bar.y + bar.height <= view.y + view.height + 2]).toEqual([true, true])
}, 45000)

test('#121 popoverMotion uses composite directional ±5pt drift, 0.96->1 scale, and clean enter/exit timing', async () => {
  expect(POPOVER_OPEN).toEqual({ duration: 180, easing: [0.22, 1, 0.36, 1] })
  expect(POPOVER_CLOSE).toEqual({ duration: 110, easing: 'easeIn' })
  expect(POPOVER_EXIT).toBe(110)

  const realInterp = AnimatedValue.prototype.interpolate
  const realTiming = AnimatedValue.prototype.timing
  const calls: { to: number; options?: unknown }[] = []
  AnimatedValue.prototype.interpolate = ((range: unknown) => range) as unknown as typeof realInterp
  AnimatedValue.prototype.timing = (function (to: number, options?: unknown) {
    calls.push({ to, options }); return Promise.resolve({ finished: true })
  }) as unknown as typeof realTiming
  try {
    const leaving = signal(false), up = signal(true)
    const m = popoverMotion(leaving, up)
    expect(calls).toEqual([{ to: 1, options: POPOVER_OPEN }])
    expect(m.style()).toEqual({
      opacity: m.progress,
      transform: [
        { translateY: { inputRange: [0, 1], outputRange: [5, 0] } },
        { scale: { inputRange: [0, 1], outputRange: [0.96, 1] } },
      ],
    })
    // Placed below selection/anchor flips drift to -5 -> 0.
    up.set(false)
    expect(m.style().transform[0]).toEqual({ translateY: { inputRange: [0, 1], outputRange: [-5, 0] } })
    leaving.set(true)
    expect(calls.at(-1)).toEqual({ to: 0, options: POPOVER_CLOSE })
    leaving.set(false)
    expect(calls.at(-1)).toEqual({ to: 1, options: POPOVER_OPEN })
  } finally {
    AnimatedValue.prototype.interpolate = realInterp
    AnimatedValue.prototype.timing = realTiming
  }

  // Rise must use composite popoverMotion rather than 24px fadeInUp; #120/#129 configs stay intact.
  const [panelsSrc, appSrc, shellSrc] = await Promise.all([
    readFile(resolve('src/panels.tsx'), 'utf8'),
    readFile(resolve('App.tsx'), 'utf8'),
    readFile(resolve('src/shell.tsx'), 'utf8'),
  ])
  expect(panelsSrc).not.toContain('fadeInUp')
  expect(panelsSrc).toContain('popoverMotion(')
  expect(appSrc).toContain("entrance: 'slideAndFade'")
  expect(shellSrc).toContain('borderLeftWidth: 2.5')
  expect(shellSrc).toContain("kami ? '#BDB8AA'")
  expect(shellSrc).toContain("backgroundColor: '#E8E5DA78'")
})

test('#122 code block shows quiet passive language indicator at rest, avoids 1-line overlap, expands smoothly on focus, and hides in Focus/Reading modes', () =>
  inFolder({
    'code.md': 'Intro\n\n```go\nfmt.Println("hi")\n```\n\n```\nplain\n```\n\n```ts\nconst x = 1\nconst y = 2\nconst z = 3\n```\n\nEnd\n',
    'second.md': '# Second\n\n```python\nprint("hi")\n```\n',
  }, async root => {
    const app = await launch({ reducedMotion: false })
    await openPath(app, join(root, 'code.md'))
    await app.waitFor('id:code-badge-2')
    await app.wait(300)

    const disjoint = (a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number }) =>
      a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 ||
      a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5

    // At rest (caret outside all blocks): quiet passive mono language labels appear with real bounds,
    // no interactive `code-language` input is mounted yet, and 1-line + multi-line blocks never overlap copy & language.
    expect(app.shows('id:code-language')).toBe(false)
    expect(app.shows('id:code-lang-label-0')).toBe(true)
    expect(app.shows('id:code-lang-label-2')).toBe(true)
    expect(app.texts()).toContain('go')
    expect(app.texts()).toContain('ts')
    expect(app.texts()).not.toContain('Go')
    expect(app.texts()).not.toContain('语言')

    const b0 = box(app, 'code-badge-0'), l0 = box(app, 'code-lang-label-0')
    const b2 = box(app, 'code-badge-2'), l2 = box(app, 'code-lang-label-2')
    expect(b0.width).toBeGreaterThan(0); expect(b0.height).toBeGreaterThan(0)
    expect(l0.width).toBeGreaterThan(0); expect(l0.height).toBeGreaterThan(0)
    expect(b2.width).toBeGreaterThan(0); expect(b2.height).toBeGreaterThan(0)
    expect(l2.width).toBeGreaterThan(0); expect(l2.height).toBeGreaterThan(0)
    // 1-line block places copy cleanly to the left of the language chip (zero overlap).
    expect(disjoint(b0, l0)).toBe(true)
    expect(b0.x + b0.width).toBeLessThanOrEqual(l0.x + 0.5)
    // Multi-line block keeps copy at top-right and language at bottom-right (zero overlap).
    expect(disjoint(b2, l2)).toBe(true)
    expect(b2.y + b2.height).toBeLessThanOrEqual(l2.y + 0.5)

    // Hovering the 1-line tagged block reveals copy beside the language chip without overlap.
    await app.hover('text:fmt.Println("hi")')
    await app.waitUntil(() => app.viewStyle('id:code-badge-0')?.opacity === 1)
    expect(disjoint(box(app, 'code-badge-0'), box(app, 'code-lang-label-0'))).toBe(true)
    expect(box(app, 'code-badge-0').x + box(app, 'code-badge-0').width).toBeLessThanOrEqual(box(app, 'code-lang-label-0').x + 0.5)
    await app.hover('text:const x = 1\nconst y = 2\nconst z = 3')
    await app.waitUntil(() => app.viewStyle('id:code-badge-2')?.opacity === 1)
    expect(disjoint(box(app, 'code-badge-2'), box(app, 'code-lang-label-2'))).toBe(true)
    await app.hover('text:Intro')
    await app.waitUntil(() => app.viewStyle('id:code-badge-2')?.opacity === 0)

    // Clicking the quiet passive label opens and focuses `code-language`, expands to editing width (>= 96),
    // and still keeps the 1-line copy button disjoint from the expanded chip.
    await app.press('id:code-lang-label-0')
    await app.waitFor('id:code-language')
    await app.wait(260)
    expect(app.value('id:code-language')).toBe('go')
    const focusedBox = box(app, 'code-language')
    expect(focusedBox.width).toBeGreaterThanOrEqual(96)
    expect(disjoint(box(app, 'code-badge-0'), focusedBox)).toBe(true)

    // Escape discards and returns to the passive indicator.
    await app.keyboard.press('escape')
    await app.waitFor('id:code-lang-label-0')
    expect(app.shows('id:code-language')).toBe(false)

    // Moving caret into the `go` block shows the snug unfocused `code-language` chip (< 44pt wide for short "go").
    await app.press('text:fmt.Println("hi")')
    await app.waitFor('id:code-language')
    await app.wait(220)
    expect(box(app, 'code-language').width).toBeLessThan(44)
    expect(disjoint(box(app, 'code-badge-0'), box(app, 'code-language'))).toBe(true)

    // Focusing `code-language` and typing "ru" opens the Grow-wrapped suggestion list and commits "rust".
    await app.clear('id:code-language')
    await app.waitUntil(() => box(app, 'code-language').width >= 96)
    expect(disjoint(box(app, 'code-badge-0'), box(app, 'code-language'))).toBe(true)
    await app.type('id:code-language', 'ru')
    await app.waitFor('id:code-language-rust')
    await app.waitUntil(() => box(app, 'code-language-list').height <= 40)
    await app.wait(450)
    await app.press('id:code-language-rust')
    await app.waitFor('id:code-language-list', { state: 'gone' })
    await app.wait(220)
    expect(await source(app)).toContain('```rust\nfmt.Println("hi")\n```')
    await app.keyboard.press('mod+/')
    await app.waitFor('id:rich')

    // Move caret back out of the code block and verify Focus (F8) and Reading (F7) modes hide both indicators.
    await app.press('text:Intro')
    await app.waitFor('id:code-lang-label-0')
    expect(app.texts()).toContain('rust')

    await app.keyboard.press('f8')
    await app.wait(180)
    expect(app.shows('id:code-lang-label-0')).toBe(false)
    expect(app.shows('id:code-language')).toBe(false)
    await app.keyboard.press('f8')
    await app.waitFor('id:code-lang-label-0')

    await app.keyboard.press('f7')
    await app.wait(180)
    expect(app.shows('id:code-lang-label-0')).toBe(false)
    expect(app.shows('id:code-language')).toBe(false)
    await app.keyboard.press('f7')
    await app.waitFor('id:code-lang-label-0')
    expect(app.texts()).toContain('rust')

    // Opening a second saved file in the running window also lays out passive language labels at rest (scrollTop 0).
    await openPath(app, join(root, 'second.md'))
    await app.waitFor('id:code-badge-0')
    await app.wait(300)
    const sb0 = box(app, 'code-badge-0'), sl0 = box(app, 'code-lang-label-0')
    expect(sb0.width).toBeGreaterThan(0); expect(sb0.height).toBeGreaterThan(0)
    expect(sl0.width).toBeGreaterThan(0); expect(sl0.height).toBeGreaterThan(0)
    expect(disjoint(sb0, sl0)).toBe(true)
    expect(app.texts()).toContain('python')
  }), 35000)

test('#141 isInlineWithText distinguishes inline-with-text stickers from standalone images and badge-only rows', () => {
  expect(isInlineWithText(undefined)).toBe(false)
  expect(isInlineWithText(null)).toBe(false)
  expect(isInlineWithText([])).toBe(false)
  // Plain text only (no image) -> false.
  expect(isInlineWithText([{ type: 'text', text: '纯文字段落' }])).toBe(false)
  // Standalone single image (with or without surrounding whitespace) -> false.
  expect(isInlineWithText([{ type: 'image', attrs: { src: 'a.png' } }])).toBe(false)
  expect(isInlineWithText([
    { type: 'text', text: '   ' },
    { type: 'image', attrs: { src: 'a.png' } },
    { type: 'text', text: '\t ' },
  ])).toBe(false)
  // Badge-only row (images & linked images separated by whitespace or hardBreak, no prose text) -> false.
  expect(isInlineWithText([
    { type: 'image', attrs: { src: 'b1.svg' }, marks: [{ type: 'link', attrs: { href: 'https://a.example' } }] },
    { type: 'text', text: ' ' },
    { type: 'image', attrs: { src: 'b2.svg' }, marks: [{ type: 'link', attrs: { href: 'https://b.example' } }] },
    { type: 'hardBreak' },
    { type: 'image', attrs: { src: 'b3.svg' } },
  ])).toBe(false)
  // Inline image alongside non-whitespace prose text -> true.
  expect(isInlineWithText([
    { type: 'text', text: '喜欢 Ecoku ' },
    { type: 'image', attrs: { src: 'smoji.png', alt: 'smoji:第1弹 08' } },
    { type: 'text', text: '.' },
  ])).toBe(true)
  expect(isInlineWithText([
    { type: 'image', attrs: { src: 'icon.png' } },
    { type: 'text', text: ' 标签' },
  ])).toBe(true)
})

test('#141 inline-with-text images render at line height with hover preview and floating overlay editor, leaving standalone & badge rows untouched', () =>
  inFolder(async root => {
    await writeFile(join(root, 'smoji.png'), solidPng(128, 128))
    await writeFile(join(root, 'alone.png'), solidPng(600, 300))
    await writeFile(join(root, 'b1.png'), solidPng(120, 24))
    await writeFile(join(root, 'b2.png'), solidPng(120, 24))
    const md = [
      '喜欢 Ecoku ![smoji:第1弹 08](smoji.png)。',
      '',
      '![独图](alone.png)',
      '',
      '[![徽章一](b1.png)](https://a.example) [![徽章二](b2.png)](https://b.example)',
    ].join('\n')
    await writeFile(join(root, 'inline.md'), md)
    const app = await launch({ reducedMotion: true })
    await openPath(app, join(root, 'inline.md'))
    await app.waitFor('id:inline-picture')
    // Only the inline-with-text sticker uses `inline-picture`; standalone + badge-row images stay standard pictures.
    expect(app.count('id:inline-picture')).toBe(1)
    expect(app.count('id:picture') + app.count('id:picture-pending')).toBe(3)
    const inlineBox = box(app, 'inline-picture')
    // Rendered cleanly at ~line height (~24pt at 16pt default fontSize), never blown up into a wide block.
    expect(inlineBox.height).toBeGreaterThanOrEqual(16)
    expect(inlineBox.height).toBeLessThanOrEqual(36)
    expect(inlineBox.width).toBeLessThanOrEqual(100)
    // Hovering the inline image shows the floating preview card without shifting layout; leaving hides it.
    await app.hover('id:inline-picture')
    await app.waitFor('id:inline-picture-preview')
    const preview = box(app, 'inline-picture-preview')
    expect(preview.width).toBeGreaterThan(inlineBox.width)
    expect(preview.height).toBeLessThanOrEqual(220)
    expect(Math.abs(box(app, 'inline-picture').y - inlineBox.y)).toBeLessThan(1)
    await app.hover('id:do-settings')
    await app.waitFor('id:inline-picture-preview', { state: 'gone' })
    // Clicking the inline image opens a floating Overlay editor (`inline-picture-card`), NOT an in-flow `picture-card`.
    await app.press('id:inline-picture')
    await app.waitFor('id:inline-picture-card')
    await app.waitFor('id:picture-source')
    expect(app.shows('id:picture-card')).toBe(false)
    expect(app.value('id:picture-source')).toBe('![smoji:第1弹 08](smoji.png)')
    // Zero vertical shift of the inline image while the floating overlay editor is open.
    expect(Math.abs(box(app, 'inline-picture').y - inlineBox.y)).toBeLessThan(1)
    // Editing the alt text and submitting updates the Markdown cleanly.
    await app.clear('id:picture-source')
    await app.type('id:picture-source', '![新表情](smoji.png)')
    await app.submit('id:picture-source')
    await app.waitFor('id:inline-picture-card', { state: 'gone' })
    expect(await source(app)).toContain('喜欢 Ecoku ![新表情](smoji.png)。')
    await app.keyboard.press('mod+/')
    await app.waitFor('id:inline-picture')
    // In Reading Mode (F7), clicking does not open the editor overlay.
    await app.keyboard.press('f7')
    await app.wait(120)
    await app.press('id:inline-picture')
    await app.wait(120)
    expect(app.shows('id:inline-picture-card')).toBe(false)
    expect(app.shows('id:picture-source')).toBe(false)
    await app.keyboard.press('f7')
  }), 35000)

test('#173/#146 Rich-Mode Ctrl/Cmd+K unifies onto LinkCard (with SelectionBar morph & clipboard prefill) while Source Mode stays inline', async () => {
  const app = await launch({ reducedMotion: true, clipboard: 'https://typedown.wz.io' })
  // 1. Rich mode with CJK selection + valid clipboard URL: opens LinkCard prefilled, Escape returns to SelectionBar, Apply writes link.
  await app.type('id:rich', '前文 山湖 后文')
  for (let i = 0; i < 3; i++) await app.keyboard.press('left')
  await app.keyboard.press('shift+left'); await app.keyboard.press('shift+left')
  await app.keyboard.press('mod+k')
  await app.waitFor('id:link-card')
  await app.waitUntil(() => app.value('id:url') === 'https://typedown.wz.io')
  // Pressing Escape while text remains selected returns directly to SelectionBar.
  await app.keyboard.press('escape')
  expect(app.shows('id:link-card')).toBe(false)
  await app.waitFor('id:selection-bar')
  await app.press('id:do-link')
  await app.waitFor('id:link-card')
  await app.waitUntil(() => app.value('id:url') === 'https://typedown.wz.io')
  await app.clear('id:url')
  await app.type('id:url', 'https://example.org')
  await app.submit('id:url')
  expect(app.shows('id:link-card')).toBe(false)
  expect(await source(app)).toBe('前文 [山湖](https://example.org) 后文')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')

  // 2. Collapsed caret on existing link + Ctrl/Cmd+K opens LinkCard prefilled with existing href.
  await app.keyboard.press('home')
  for (let i = 0; i < 4; i++) await app.keyboard.press('right')
  await app.keyboard.press('mod+k')
  await app.waitFor('id:link-card')
  expect(app.value('id:url')).toBe('https://example.org')
  await app.clear('id:url')
  await app.type('id:url', 'https://new.example')
  await app.submit('id:url')
  expect(await source(app)).toBe('前文 [山湖](https://new.example) 后文')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')

  // 3. Collapsed caret outside a link + Ctrl/Cmd+K opens LinkCard and inserts linked URL on submit.
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  await app.keyboard.press('mod+k')
  await app.waitFor('id:link-card')
  await app.type('id:url', 'https://doc.example')
  await app.submit('id:url')
  expect(await source(app)).toBe('[https://doc.example](https://doc.example)')

  // 4. Source mode: Ctrl/Cmd+K wraps selected text with clipboard URL and inserts `[]()` on collapsed caret.
  await app.keyboard.press('mod+a')
  await app.keyboard.press('backspace')
  await app.type('id:source', '你好 世界')
  await app.keyboard.press('shift+left'); await app.keyboard.press('shift+left')
  await app.keyboard.press('mod+k')
  await app.waitUntil(() => app.value('id:source') === '你好 [世界](https://typedown.wz.io)')
  await app.keyboard.press('end')
  await app.keyboard.press('mod+k')
  await app.waitUntil(() => app.value('id:source') === '你好 [世界](https://typedown.wz.io)[]()')

  // 5. Rich mode with non-URL clipboard: opens LinkCard with empty URL input, ready for pasting/typing URL.
  const plain = await launch({ reducedMotion: true, clipboard: 'just plain words' })
  await plain.type('id:rich', 'Lake water')
  for (let i = 0; i < 5; i++) await plain.keyboard.press('shift+left')
  await plain.keyboard.press('mod+k')
  await plain.waitFor('id:link-card')
  expect(plain.value('id:url')).toBe('')
  await plain.type('id:url', 'https://water.example')
  await plain.submit('id:url')
  expect(await source(plain)).toBe('Lake [water](https://water.example)')
}, 45000)

test('#147 context-aware URL paste inserts plain text inside shortcodes, attributes, inline code, raw HTML, and link destinations', async () => {
  const app = await launch({ reducedMotion: true })
  const url = 'https://example.com/path'
  // 1. Hugo shortcode with empty href="" -> pasting URL inserts plain text without link mark or [url](url).
  await app.paste('id:rich', { text: '{{< link href="" >}}' })
  await app.waitUntil(() => app.texts().includes('{{< link href="" >}}'))
  await app.keyboard.press('end')
  for (let i = 0; i < 5; i++) await app.keyboard.press('left')
  await app.paste('id:rich', { text: url })
  await app.waitUntil(() => app.texts().includes(`{{< link href="${url}" >}}`))
  expect(await source(app)).toBe(`{{< link href="${url}" >}}`)
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')

  // 2. Inline code -> pasting URL keeps code mark and never creates a link mark.
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  await app.paste('id:rich', { text: '`prefix `' })
  await app.keyboard.press('end')
  await app.keyboard.press('left')
  await app.paste('id:rich', { text: url })
  expect(await source(app)).toBe(`\`prefix${url} \``)
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')

  // 3. Raw HTML attribute -> pasting URL inserts plain text without link mark.
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  await app.type('id:rich', 'See <a href="">x')
  for (let i = 0; i < 3; i++) await app.keyboard.press('left')
  await app.paste('id:rich', { text: url })
  expect(await source(app)).toBe(`See <a href="${url}">x`)
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')

  // 4. Revealed inline link `](|)` -> pasting new URL replaces cleanly without nested link mark.
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  await app.paste('id:rich', { text: '看 [站点](https://old.example) 尾' })
  await app.keyboard.press('home')
  for (let i = 0; i < 3; i++) await app.keyboard.press('right')
  await app.waitUntil(() => app.texts().includes('看 [站点](https://old.example) 尾'))
  for (let i = 0; i < 3; i++) await app.keyboard.press('right')
  for (let i = 0; i < 'https://old.example'.length; i++) await app.keyboard.press('shift+right')
  await app.paste('id:rich', { text: url })
  await app.waitUntil(() => app.texts().includes(`看 [站点](${url}) 尾`))
  await app.keyboard.press('home')
  await app.waitUntil(() => app.texts().includes('看 站点 尾'))
  expect(await source(app)).toBe(`看 [站点](${url}) 尾`)
}, 35000)

test('#176 tall 200-line code block pins icon-only Copy button sticky inside the visible upper-right corner while scrolling', async () => {
  const app = await launch({ reducedMotion: true })
  const codeLines = Array.from({ length: 200 }, (_, i) => `const line_${i} = ${i};`).join('\n')
  await app.paste('id:rich', { text: `# Tall Code\n\n\`\`\`ts\n${codeLines}\n\`\`\`\n\nAfter code` })
  await app.waitFor('id:code-badge-0')
  expect(app.texts('id:code-badge-0').join('').trim()).toBe('')
  await app.scroll('id:rich', 1200)
  await app.wait(150)
  const rich = box(app, 'rich'), badge = box(app, 'code-badge-0')
  expect(badge.y).toBeGreaterThanOrEqual(rich.y)
  expect(badge.y).toBeLessThanOrEqual(rich.y + 32)
  expect(app.texts('id:code-badge-0').join('').trim()).toBe('')
}, 25000)

test('#148 Source Mode bold CJK heading keeps exact caret alignment and editing boundaries', async () => {
  const app = await launch({ reducedMotion: true })
  await app.paste('id:rich', { text: '## Hugo Icy 主题\n\n正文段落' })
  await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  await app.waitUntil(() => app.value('id:source') === '## Hugo Icy 主题\n\n正文段落')
  await app.keyboard.press('up'); await app.keyboard.press('up'); await app.keyboard.press('home')
  // Move across the entire bold heading `## Hugo Icy 主题` and insert right before `题` and at EOL.
  for (let i = 0; i < 13; i++) await app.keyboard.press('right')
  await app.type('id:source', '新')
  await app.keyboard.press('end')
  await app.type('id:source', '!')
  await app.waitUntil(() => app.value('id:source') === '## Hugo Icy 主新题!\n\n正文段落')
}, 20000)
