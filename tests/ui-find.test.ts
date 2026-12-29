// Finding and replacing, in the document and in the folder.
// `check` runs it on the simulated desktop and `native` on the system's own.
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { expect, test } from 'nsh/test'
import { box, inFolder, launch, menu, openPath, source } from './kit'

for (const find of ['', 'mod+shift+j']) {
  test(`the empty window still takes presses after the Find shortcut is ${find ? 'changed' : 'cleared'}`, async () => {
    const app = await launch({ storage: { preferences: JSON.stringify({ keymap: { find } }) } })
    await app.keyboard.press('mod+w')
    await app.waitFor('id:vacant')
    await app.keyboard.press('mod+f')
    expect(app.shows('id:find-bar')).toBe(false)
    // On macOS the next press could be lost even though the keyboard still worked (#80).
    await app.press('id:start-new')
    await app.waitFor('id:rich')
    await app.keyboard.press('mod+f')
    expect(app.shows('id:find-bar')).toBe(false)
    if (find) {
      await app.keyboard.press(find)
      await app.waitFor('id:query')
    }
  })
}

test('the empty window honors the Find shortcut assigned to New', async () => {
  const keymap = { find: '', new: 'mod+f' }
  const app = await launch({ storage: { preferences: JSON.stringify({ keymap }) } })
  await app.keyboard.press('mod+w')
  await app.waitFor('id:vacant')
  await app.keyboard.press('mod+f')
  await app.waitFor('id:rich')
  expect(app.shows('id:find-bar')).toBe(false)
})

test('the source editor still takes presses after the Find shortcut is cleared', async () => {
  const app = await launch({ storage: { preferences: JSON.stringify({ keymap: { find: '' } }) } })
  await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  await app.keyboard.press('mod+f')
  expect(app.shows('id:find-bar')).toBe(false)
  await app.press('id:do-source')
  await app.waitFor('id:rich')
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

test('Return goes from match to match and keeps the keyboard in the field, and each match is brought near the middle', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: Array.from({ length: 90 }, (_, i) => i % 30 ? `Line ${i}.` : `Lake ${i}.`).join('\n\n') })
  await app.keyboard.press('mod+home')
  await app.keyboard.press('mod+f')
  await app.type('id:query', 'lake')
  await app.waitFor('text:1/3')
  for (const at of ['2/3', '3/3', '1/3', '2/3']) {
    await app.keyboard.press('enter')
    await app.waitFor('text:' + at)
    await app.wait(400)
  }
  const rich = app.layout('id:rich')!, line = app.layout('text:Lake 30.')!
  expect(Math.abs(line.y + line.height / 2 - rich.y - rich.height / 2)).toBeLessThan(rich.height / 4)
  // A field that is still typed in after Return.
  await app.keyboard.press('s')
  await app.waitUntil(() => app.value('id:query') === 'lakes')
}, 20000)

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

test('source takes the keyboard from its button and leaves it in Find on resize', async () => {
  const app = await launch()
  await app.type('id:rich', 'ab')
  await app.press('id:do-source')
  await app.waitFor('id:source')
  await app.keyboard.press('c')
  await app.waitUntil(() => app.value('id:source') === 'abc')
  await app.keyboard.press('mod+f')
  await app.type('id:query', 'ab')
  await app.setViewport(760, 650)
  await app.keyboard.press('c')
  await app.waitUntil(() => app.value('id:query') === 'abc')
  expect(app.value('id:source')).toBe('abc')
})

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

test('the find bar gives the page its keys back as it goes, comes back when it is asked for on its way, and grows by a row', async () => {
  const app = await launch({ clock: {} }), clock = app.clock!, bar = () => box(app, 'find-bar'), told = () => app.accessibility('id:query')
  await app.type('id:rich', 'Lake and lake')
  await app.keyboard.press('mod+f')
  await app.waitFor('id:query')
  await app.type('id:query', 'lake')
  await clock.runFor(1000)
  const at = bar()
  clock.pause()
  // On its way out it is still drawn, but nobody can reach it, and what is typed goes into the page.
  await app.keyboard.press('escape')
  await clock.runFor(32)
  expect([app.shows('id:find-bar'), told()]).toEqual([true, null])
  // Asked for again it turns round, with what it held, and has the keys.
  await app.keyboard.press('mod+f')
  await clock.runFor(1000)
  expect([app.value('id:query'), told() != null, app.count('id:find-bar'), bar()]).toEqual(['lake', true, 1, at])
  await app.keyboard.press('escape')
  await clock.runFor(1000)
  expect(app.shows('id:find-bar')).toBe(false)
  // The row to replace with stands under the first one, which does not move.
  await app.keyboard.press('mod+f')
  await clock.runFor(1000)
  const field = box(app, 'query')
  await app.press('id:toggle-replace')
  await clock.runFor(1000)
  expect([bar().height > at.height + 24, box(app, 'query')]).toEqual([true, field])
  await app.press('id:toggle-replace')
  await clock.runFor(1000)
  expect([app.shows('id:replacement'), bar()]).toEqual([false, at])
})

test('the find bar and the card of a link are there and gone at once where motion is reduced', async () => {
  const app = await launch({ clock: {}, reducedMotion: true })
  await app.type('id:rich', 'Lake')
  await app.clock!.runFor(500)
  app.clock!.pause()
  await app.keyboard.press('mod+f')
  expect(['find-bar', app.shows('id:find-bar')]).toEqual(['find-bar', true])
  await app.keyboard.press('escape')
  expect(['find-bar', app.shows('id:find-bar')]).toEqual(['find-bar', false])
  // SelectionBar's Link button opens LinkCard immediately with reduced motion.
  await app.keyboard.press('shift+home')
  await app.clock!.runFor(300)
  await app.waitFor('id:do-link')
  app.clock!.pause()
  await app.press('id:do-link')
  expect(['link-card', app.shows('id:link-card')]).toEqual(['link-card', true])
  await app.keyboard.press('escape')
  expect(['link-card', app.shows('id:link-card')]).toEqual(['link-card', false])
})

test('the field of a card to choose from stays where it is, however many rows its text leaves', () => inFolder(async root => {
  await writeFile(join(root, '湖.md'), '# 湖\n\n' + Array.from({ length: 30 }, (_, i) => `Mist ${i}.`).join('\n\n'))
  const app = await launch()
  await openPath(app, root)
  await app.waitFor('id:file-湖.md')
  const at = () => app.layout('id:chooser')!, bottom = () => { const b = app.layout('id:panel-card')!; return b.y + b.height }
  await app.keyboard.press('mod+shift+p')
  await app.waitFor('id:chooser')
  await app.wait(300)
  const top = at().y, full = bottom()
  await app.type('id:chooser', '大纲')
  await app.wait(400)
  expect(at().y).toBe(top)
  expect(bottom()).toBeLessThan(full - 100)
  await app.keyboard.press('escape')
  await app.keyboard.press('escape')
  await app.waitFor('id:panel', { state: 'gone' })
  // The one that opens with nothing to list stands as high, and grows down from there.
  await app.keyboard.press('mod+shift+f')
  await app.waitFor('id:chooser')
  await app.wait(300)
  const bare = bottom()
  expect(at().y).toBe(top)
  await app.type('id:chooser', 'mist')
  await app.waitFor('id:hit-9')
  await app.wait(400)
  expect(at().y).toBe(top)
  expect(bottom()).toBeGreaterThan(bare + 100)
}), 30000)

test('Quick Open finds a note by its name anywhere in the folder, and by its words, and goes to them', () =>
  inFolder(async root => {
    await mkdir(join(root, '旧', '笔记'), { recursive: true })
    await writeFile(join(root, '旧', '笔记', '雾.md'), '# 山\n\n空')
    await writeFile(join(root, '湖.md'), `# 湖\n\n${'雾一\n\n'.repeat(5)}湖面有雾 Mist`)
    const app = await launch(), ask = 'label:搜索文稿名和内容，或输入完整路径'
    await openPath(app, root)
    await app.waitFor('id:file-湖.md')
    await app.keyboard.press('mod+p')
    await app.waitFor('id:chooser')
    await app.type(ask, '雾')
    // The note of that name comes first, though nobody opened its folder. Of the other, three lines of six show.
    await app.waitFor('id:hit-2')
    expect([app.texts().includes('雾.md'), app.shows('id:hit-3')]).toEqual([true, false])
    expect(app.texts().some(text => text.includes('湖.md') && text.includes('共 6 行'))).toBe(true)
    await app.keyboard.press('enter')
    await app.waitFor('id:panel', { state: 'gone' })
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '雾.md')
    await app.keyboard.press('mod+p')
    await app.waitFor('id:chooser')
    await app.type(ask, 'mist')
    await app.waitFor('id:hit-0')
    await app.keyboard.press('enter')
    await app.waitFor('id:panel', { state: 'gone' })
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === '湖.md')
    await app.wait(300)
    await app.keyboard.press('x')
    expect((await source(app))?.includes('湖面有雾 x')).toBe(true)
  }), 30000)

test('#176 FindBar keeps query and replacement inputs >= 120pt and all controls reachable in narrow split panes', async () => {
  const app = await launch({ width: 680, height: 460, reducedMotion: true })
  await app.paste('id:rich', { text: 'Alpha beta alpha gamma alpha' })
  await app.keyboard.press('mod+f')
  await app.waitFor('id:find-bar')
  await app.press('id:toggle-replace')
  await app.waitFor('id:replacement')
  await app.type('id:query', 'alpha')
  await app.waitUntil(() => app.texts('id:find-count')[0] === '1/3')
  const bar = box(app, 'find-bar'), query = box(app, 'query'), rep = box(app, 'replacement')
  expect(query.width).toBeGreaterThanOrEqual(120)
  expect(rep.width).toBeGreaterThanOrEqual(120)
  for (const id of ['find-case-sensitive', 'find-whole-word', 'find-regex', 'prev', 'next', 'find-close', 'replace', 'replace-all']) {
    const c = box(app, id)
    expect(c.x + c.width).toBeLessThanOrEqual(bar.x + bar.width + 1)
    expect(c.y + c.height).toBeLessThanOrEqual(bar.y + bar.height + 1)
  }
}, 20000)

test('#175 Find in Folder preserves query & hits across closes, replaces on typing, and pins partial-limit status above scroll', () =>
  inFolder(async root => {
    const body = Array.from({ length: 215 }, (_, i) => `Beacon match line ${i + 1}`).join('\n')
    await writeFile(join(root, 'a.md'), `# A\n\n${body}`)
    await writeFile(join(root, 'b.md'), '# B\n\nQuiet harbor note')
    const app = await launch({ reducedMotion: true })
    await openPath(app, root)
    await app.waitFor('id:file-a.md')

    // Search hitting the 200-item limit shows pinned status strip directly above scrollable hits.
    await app.keyboard.press('mod+shift+f')
    await app.waitFor('id:chooser')
    await app.type('label:在文件夹的 Markdown 文稿中查找', 'beacon')
    await app.waitFor('id:search-partial')
    await app.waitFor('id:hit-0')
    const stripBefore = box(app, 'search-partial'), hit0 = box(app, 'hit-0')
    expect(stripBefore.y + stripBefore.height).toBeLessThanOrEqual(hit0.y + 4)
    await app.scroll('id:chooser', 320)
    expect(box(app, 'search-partial').y).toBe(stripBefore.y)

    // Choose a hit -> panel closes & target doc opens -> reopening Find in Folder restores previous query and results immediately.
    await app.keyboard.press('enter')
    await app.waitFor('id:panel', { state: 'gone' })
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === 'a.md')
    await app.keyboard.press('mod+shift+f')
    await app.waitFor('id:chooser')
    await app.waitFor('id:hit-0')
    expect(app.shows('id:search-partial')).toBe(true)

    // Typing immediately on reopen replaces the restored query rather than appending to 'beacon'.
    await app.type('label:在文件夹的 Markdown 文稿中查找', 'harbor')
    await app.waitUntil(() => !app.shows('id:search-partial') && app.texts('id:chooser').some(t => t.includes('Quiet')))
    expect(app.shows('id:hit-0')).toBe(true)
    await app.keyboard.press('escape')
    await app.keyboard.press('escape')
    await app.waitFor('id:panel', { state: 'gone' })

    // Closing the folder clears the session search cache.
    await menu(app, 'file', 'closeFolder')
    await openPath(app, root)
    await app.waitFor('id:file-a.md')
    await app.keyboard.press('mod+shift+f')
    await app.waitFor('id:chooser')
    expect(app.shows('id:hit-0')).toBe(false)
  }), 35000)
