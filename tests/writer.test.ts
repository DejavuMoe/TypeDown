import { randomUUID } from 'crypto'
import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { expect, open, test } from 'nsh/test'

// The writer's commands in the simulated desktop: the clipboard, the file picker, dropped files and a folder on disk.
const size = { platform: 'windows', width: 1090, height: 750, locale: 'zh-CN' } as const
type App = Awaited<ReturnType<typeof open>>
const png = (fill: number) => Uint8Array.from({ length: 48 }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? fill)
async function source(app: App) {
  if (!app.shows('id:source')) await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  return app.value('id:source')
}
// Runs a command by its name in the palette.
async function command(app: App, name: string) {
  await app.keyboard.press('mod+shift+p')
  await app.type('label:搜索命令', name)
  await app.keyboard.press('enter')
}
async function clean(folder: string): Promise<void> {
  for (const name of await readdir(folder))
    await ((await lstat(join(folder, name))).isDirectory() ? clean(join(folder, name)) : unlink(join(folder, name)))
  await rmdir(folder)
}
// A folder of its own for one test, removed when the test ends. `files` are written into it first.
async function inFolder(files: Record<string, string | Uint8Array>, body: (root: string) => Promise<void>) {
  const root = resolve(`.typedown-writer-${randomUUID()}`)
  await mkdir(root, { mode: 0o700 })
  try {
    for (const [name, data] of Object.entries(files)) {
      await mkdir(dirname(join(root, name)), { recursive: true })
      await writeFile(join(root, name), data)
    }
    await body(root)
  } finally {
    if (dirname(root) !== resolve('.') || !basename(root).startsWith('.typedown-writer-')) throw Error('Bad test directory')
    await clean(root)
  }
}
const launched = (root: string, file: string, more: Record<string, unknown> = {}) => open('../App.tsx', { ...size,
  modules: { 'nsh/desktop': { 'Application.launch': { args: [file], cwd: root }, ...more } } })

test('a selection is copied as Markdown, the whole document without one, and clipboard text is pasted as it stands', async () => {
  const app = await open('../App.tsx', { ...size, clipboard: '**not bold**\r\n\r\n\r\n# no heading' })
  await app.type('id:rich', '前')
  await app.keyboard.press('mod+shift+v')
  // Two lines make two paragraphs of plain text, which the file spells with escapes.
  await app.waitUntil(() => app.texts().includes('# no heading'))
  expect(await source(app)).toBe('前\\*\\*not bold\\*\\*\n\n\\# no heading')
  await app.keyboard.press('mod+/')
  await app.keyboard.press('mod+n')
  await app.paste('id:rich', { text: '# 标题\n\n一段 **粗体** 与 ==高亮==。\n\n* 甲\n* 乙' })
  await app.keyboard.press('mod+shift+c')
  await app.waitFor('text:已复制为 Markdown')
  expect(app.clipboard()).toBe('# 标题\n\n一段 **粗体** 与 ==高亮==。\n\n* 甲\n* 乙')
  // The caret stands after 乙. Three characters back the selection crosses into the item before it.
  for (let i = 0; i < 3; i++) await app.keyboard.press('shift+left')
  await app.keyboard.press('mod+shift+c')
  await app.waitUntil(() => app.clipboard() === '* 甲\n* 乙')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  await app.keyboard.press('mod+shift+c')
  await app.waitUntil(() => app.clipboard()?.startsWith('# 标题') === true)
  // In the source the clipboard goes in at the caret, as the text it is.
  await command(app, '粘贴为纯文本')
  await app.waitUntil(() => app.value('id:source')?.split('# 标题').length === 3)
}, 25000)

test('plain paste keeps one line in a table cell and the lines of a code block', async () => {
  const app = await open('../App.tsx', { ...size, clipboard: 'one\n\n  two  \nthree' })
  await command(app, 'Insert Table')
  await app.keyboard.press('mod+shift+v')
  await app.waitUntil(() => app.texts().includes('one two three'))
  await app.keyboard.press('mod+n')
  await app.type('id:rich', '``` ')
  await app.keyboard.press('mod+shift+v')
  await app.waitUntil(() => app.texts().some(text => text.includes('three')))
  expect(await source(app)).toBe('```\none\n\n  two  \nthree\n```')
}, 20000)

test('find in folder lists the matching lines, and a chosen line opens its file with the match selected', async () => {
  await inFolder({ 'a.md': '# A\n\n这里有 needle 一处。\n', 'sub/b.md': '第一行\n\n' + '填充\n\n'.repeat(30) + '深处的 Needle 在此\n',
    'c.txt': 'needle in a text file' }, async root => {
    const app = await launched(root, 'a.md')
    await app.waitFor('id:heading-0')
    await app.type('id:rich', '未保存 ')
    // With no folder open there is nowhere to look: the browser for one comes up, and says why.
    await app.keyboard.press('mod+shift+f')
    await app.waitFor('id:folder-panel')
    expect(app.texts()).toContain('请先打开一个文件夹')
    await app.press('id:folder-cancel')
    await app.waitFor('id:panel', { state: 'gone' })
    await app.press('id:side-files')
    await app.press('id:open-beside')
    await app.waitFor('id:tree')
    await app.keyboard.press('mod+shift+f')
    await app.waitFor('id:chooser')
    expect(app.texts().some(text => text.includes(root))).toBe(true)
    await app.type('label:在文件夹的 Markdown 文稿中查找', 'needle')
    await app.waitFor('text:63  深处的 Needle 在此')
    // The edited tab is searched as it stands, and the text file is not searched at all.
    expect(app.texts().filter(text => /^\d+  /.test(text))).toEqual(['3  这里有 needle 一处。', '63  深处的 Needle 在此'])
    expect(app.texts().includes(join('sub', 'b.md'))).toBe(true)
    await app.keyboard.press('down')
    await app.keyboard.press('enter')
    await app.waitFor('id:tab-1')
    expect(app.shows('id:panel')).toBe(false)
    await app.waitUntil(() => app.texts().includes('深处的 Needle 在此'))
    // The match is selected, so what is typed next takes its place.
    await app.type('id:rich', '针')
    expect((await source(app))?.endsWith('深处的 针 在此\n')).toBe(true)
    await app.keyboard.press('mod+shift+f')
    await app.type('label:在文件夹的 Markdown 文稿中查找', 'needle')
    await app.waitFor('text:3  这里有 needle 一处。')
    expect(app.texts().filter(text => /^\d+  /.test(text))).toEqual(['3  这里有 needle 一处。'])
    await app.keyboard.press('enter')
    await app.waitUntil(() => !app.shows('id:panel'))
    // The first file was open already, with its unsaved words: it is shown again, not read again.
    expect(app.count('id:tab-2')).toBe(0)
    expect(await source(app)).toBe('# 未保存 A\n\n这里有 needle 一处。\n')
  })
}, 30000)

test('a picture is picked, pasted or dropped into assets beside the document and linked from there', async () => {
  await inFolder({ 'doc.md': '图：', 'drop me.png': png(3), 'clip.jpg': Uint8Array.from([0xff, 0xd8, 0xff, 9]) }, async root => {
    const app = await launched(root, 'doc.md')
    await app.waitFor('text:图：')
    app.onPick(() => [{ name: 'Pick 1.png', data: png(1) }, { name: 'Pick 1.png', data: png(1) }, { name: 'Pick 1.png', data: png(2) }])
    await app.keyboard.press('mod+shift+i')
    await app.waitUntil(() => app.picks().length === 1)
    expect(app.picks()[0]).toMatchObject({ multiple: true })
    const stored = async () => (await readdir(join(root, 'assets')).catch(() => [])).sort()
    for (let i = 0; i < 100 && (await stored()).length < 2; i++) await app.wait(20)
    expect(await stored()).toEqual(['Pick-1-2.png', 'Pick-1.png'])
    await app.paste('id:rich', { files: [join(root, 'clip.jpg')] })
    for (let i = 0; i < 100 && (await stored()).length < 3; i++) await app.wait(20)
    await app.dropFiles('id:rich', [pathToFileURL(join(root, 'drop me.png')).href])
    for (let i = 0; i < 100 && (await stored()).length < 4; i++) await app.wait(20)
    expect(await stored()).toEqual(['Pick-1-2.png', 'Pick-1.png', 'clip.jpg', 'drop-me.png'])
    expect(await readFile(join(root, 'assets', 'drop-me.png'))).toEqual(Buffer.from(png(3)))
    await app.waitUntil(() => app.shows('id:dirty'))
    const text = await source(app) ?? ''
    expect(text.startsWith('![](assets/Pick-1.png)![](assets/Pick-1.png)![](assets/Pick-1-2.png)')).toBe(true)
    expect(text.includes('![](assets/clip.jpg)') && text.includes('![](assets/drop-me.png)')).toBe(true)
    // In source mode the picture goes in as its Markdown.
    app.onPick(() => [{ name: 'again.png', data: png(1) }])
    await command(app, '插入图片')
    await app.waitUntil(() => app.value('id:source')?.includes('![](assets/again.png)') === true)
    // The file on disk is the user's to save: importing pictures has not written it.
    expect(await readFile(join(root, 'doc.md'), 'utf8')).toBe('图：')
  })
}, 30000)

test('an untitled document is saved before its first picture, and a cancelled save imports nothing', async () => {
  await inFolder({}, async root => {
    let target: string | null = null
    const app = await open('../App.tsx', { ...size, modules: { 'nsh/desktop': { pickSavePath: () => target } } })
    await app.type('id:rich', '新文稿')
    app.onPick(() => [{ name: 'first.png', data: png(1) }])
    await app.keyboard.press('mod+shift+i')
    await app.waitFor('text:请先保存文稿，图片将存入它旁边的 assets 文件夹')
    await app.waitUntil(() => app.picks().length === 1)
    await app.wait(200)
    expect(await readdir(root)).toEqual([])
    expect(await source(app)).toBe('新文稿')
    await app.keyboard.press('mod+/')
    target = join(root, 'new.md')
    await app.keyboard.press('mod+shift+i')
    for (let i = 0; i < 100 && !(await readdir(root)).includes('assets'); i++) await app.wait(20)
    await app.waitUntil(() => app.texts().includes('new.md'))
    expect((await readdir(root)).sort()).toEqual(['assets', 'new.md'])
    expect(await readdir(join(root, 'assets'))).toEqual(['first.png'])
    expect(await source(app)).toBe('新文稿![](assets/first.png)')
  })
}, 30000)

test('underline, highlight and clearing act from the keyboard and the selection tools, and a typed == pair highlights', async () => {
  const app = await open('../App.tsx', size)
  await app.type('id:rich', '重点 word')
  for (let i = 0; i < 4; i++) await app.keyboard.press('shift+left')
  await app.waitFor('id:do-underline')
  expect(app.shows('id:do-highlight')).toBe(true)
  await app.keyboard.press('mod+u')
  await app.press('id:do-highlight')
  expect(await source(app)).toBe('重点 <u>==word==</u>')
  // The host's own editor decides what Ctrl+A does, so the words are selected with the arrow keys.
  await app.keyboard.press('mod+/')
  await app.keyboard.press('right')
  for (let i = 0; i < 4; i++) await app.keyboard.press('shift+left')
  await app.keyboard.press('mod+\\')
  expect(await source(app)).toBe('重点 word')
  await app.keyboard.press('mod+n')
  await app.type('id:rich', '这是==要点==，而 a == b 不是')
  expect(await source(app)).toBe('这是==要点==，而 a == b 不是')
  await app.keyboard.press('mod+/')
  for (let i = 0; i < 16; i++) await app.keyboard.press('shift+left')
  await app.keyboard.press('mod+shift+h')
  await app.keyboard.press('mod+shift+h')
  expect(await source(app)).toBe('这是要点，而 a == b 不是')
}, 25000)

test('a footnote, a contents marker, metadata, inline math and spacing come from their commands', async () => {
  const app = await open('../App.tsx', size)
  await app.type('id:rich', '正文English')
  await app.keyboard.press('mod+alt+n')
  await app.type('id:rich', '注释Note')
  await app.keyboard.press('mod+alt+n')
  await app.type('id:rich', '续')
  await app.keyboard.press('mod+alt+s')
  // The mark and its note keep their spelling: only the seam in the sentence is spaced.
  await app.waitFor('text:已添加 1 处间距')
  // The formula goes in empty, with its editor open beside it for the TeX.
  await app.keyboard.press('mod+alt+m')
  await app.waitFor('id:math-inline-input')
  await app.type('id:math-inline-input', 'x^2')
  await app.keyboard.press('enter')
  await app.waitFor('id:math-inline-input', { state: 'gone' })
  expect(await source(app)).toBe('正文 English[^1]续$x^2$\n\n[^1]: 注释Note')
  await app.keyboard.press('mod+/')
  await command(app, '插入目录')
  await command(app, '文稿元数据')
  await app.type('id:rich', '题')
  const text = await source(app) ?? ''
  expect(text.startsWith('---\ntitle: 题\n---\n\n')).toBe(true)
  expect(text.includes('\n\n[TOC]\n\n')).toBe(true)
}, 25000)

test('a table column is aligned from the table commands, and drawings follow the appearance', async () => {
  const app = await open('../App.tsx', { ...size, colorScheme: 'dark' })
  await command(app, 'Insert Table')
  await app.type('id:rich', '名称')
  await app.keyboard.press('tab')
  await app.type('id:rich', '数量')
  await command(app, '居中')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  expect(app.value('id:source')?.split('\n')[1]).toBe('| --- | :---: | --- |')
  await app.keyboard.press('mod+n')
  await app.paste('id:rich', { text: ['sequenceDiagram\nA->>B: 你好\nB-->>A: 收到', 'pie title 占比\n"甲": 2\n"乙": 1',
    'flowchart TD\nA --> B', 'gantt\ntitle 不支持'].map(code => '```mermaid\n' + code + '\n```').join('\n\n') })
  await app.keyboard.press('mod+shift+r')
  await app.waitFor('id:reader')
  // Each kind is drawn and named on its card, in the dark as in the light.
  expect(app.count('id:diagram-image')).toBe(4)
  expect(['时序图', '饼图', '流程图', '甘特图'].every(label => app.texts().includes(label))).toBe(true)
  await app.setColorScheme('light')
  expect(app.count('id:diagram-image')).toBe(4)
}, 25000)

test('documents are copied for an assistant: the selection or the document, a file of the tree, or the Markdown of a folder', async () => {
  await inFolder({ 'a.md': '# A\n\n甲 text\n', 'notes/b.md': '# B\n\n```js\nlet x\n```\n', 'notes/.git/c.md': 'hidden',
    'notes/empty.md': ' \n', 'node_modules/d.md': 'noise', 'e.txt': 'not Markdown' }, async root => {
    const app = await launched(root, 'a.md')
    await app.waitFor('id:heading-0')
    await app.type('id:rich', '新')
    await app.waitFor('id:dirty')
    const fence = (text: string) => (text.includes('```') ? '````' : '```')
    const bundle = (...files: [name: string, text: string][]) => '# Context Bundle\n\n' + files.map(([name, text]) =>
      `## File: ${name}\n${fence(text)}markdown\n${text}\n${fence(text)}\n`).join('\n')
    // The toast counts the files and estimates the tokens: a character is taken for two sevenths of one.
    const copied = async (files: number, text: string) => {
      await app.waitUntil(() => app.clipboard() === text)
      await app.waitFor(`text:已复制 AI 上下文：${files} 个文件，约 ${Math.ceil(text.length / 3.5)} tokens`)
    }
    const fromMenu = async () => {
      await app.press('id:menu')
      await app.press('id:menu-tab-edit')
      await app.press('id:menu-copyAiContext')
    }
    // The document as it stands, unsaved words included, from the ⋯ menu and from the palette.
    await fromMenu()
    await copied(1, bundle(['a.md', '# 新A\n\n甲 text']))
    await command(app, '复制为 AI 上下文')
    await copied(1, bundle(['a.md', '# 新A\n\n甲 text']))
    // A selection is copied alone, and says that it is one.
    await app.keyboard.press('shift+left')
    await fromMenu()
    await copied(1, bundle(['a.md（选区）', '新']))
    // A file of the tree, as it is open: the edited tab stands in for what the disk still holds.
    await app.press('id:side-files')
    await app.press('id:open-beside')
    await app.waitFor('id:file-a.md')
    await app.rightClick('id:file-a.md')
    await app.press('id:menu-copyAiContext')
    await copied(1, bundle(['a.md', '# 新A\n\n甲 text']))
    // A folder gives its Markdown, named from the folder. A fence outlasts the backticks of its file, and
    // hidden folders, empty notes and other kinds of file stay out.
    await app.rightClick('id:file-notes')
    await app.press('id:menu-copyAiContext')
    await copied(1, bundle(['b.md', '# B\n\n```js\nlet x\n```']))
    // The open folder itself, from the pane around the tree: nearest files first, dependencies left out.
    await app.rightClick('id:files')
    await app.waitFor('id:menu-copyAiContext')
    expect([app.shows('id:menu-rename'), app.shows('id:menu-trash')]).toEqual([false, false])
    await app.press('id:menu-copyAiContext')
    await copied(2, bundle(['a.md', '# 新A\n\n甲 text'], ['notes/b.md', '# B\n\n```js\nlet x\n```']))
    expect([app.requests().length, app.dialogs().length, app.menu()]).toEqual([0, 0, null])
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe('# A\n\n甲 text\n')
  })
}, 30000)

test('a session whose files went away starts clean: no dead tab, no warning, and unsaved words stay as an untitled draft', async () => {
  await inFolder({ 'gone.md': '# Gone\n', 'kept.md': '# Kept\n', 'lost.md': '# Lost\n' }, async root => {
    const app = await open('../App.tsx', { ...size, modules: { 'nsh/desktop': {
      'Application.launch': { args: ['gone.md', 'kept.md', 'lost.md'], cwd: root } } } })
    await app.waitFor('id:tab-2')
    await app.waitUntil(() => app.texts().includes('Lost'))
    await app.type('id:rich', '没存的 ')
    await app.waitFor('id:dirty')
    await app.quitRequest()
    expect(app.quit()).toBe(true)
    await unlink(join(root, 'gone.md'))
    await unlink(join(root, 'lost.md'))
    // The file that is gone has no tab, and nothing warns about it. The one with unsaved words is a draft now.
    const raw = (texts: string[]) => texts.filter(text => /os error|ENOENT|cannot stat|No such file|磁盘上的文件/i.test(text))
    const next = await open('../App.tsx', { ...size, storage: app.storage() })
    await next.waitFor('text:原文件已移动或删除，已为你保留未保存草稿')
    expect([0, 1, 2].map(i => next.accessibility(`id:tab-${i}`)?.label)).toEqual(['未命名', 'kept.md', undefined])
    expect([next.shows('id:conflict'), next.shows('id:dirty'), raw(next.texts())]).toEqual([false, true, []])
    expect(next.texts().some(text => text.includes('没存的'))).toBe(true)
    // Quick Open offers what is still there: the file that is left, beside its tab, and neither of the others.
    await next.keyboard.press('mod+p')
    await next.waitFor('id:chooser')
    expect(['gone.md', 'kept.md', 'lost.md'].map(name => next.texts().filter(text => text.includes(name)).length)).toEqual([0, 2, 0])
    await next.keyboard.press('escape')
    await next.quitRequest()
    // Started once more, the draft is an untitled one like any other: nothing is said about a file.
    const third = await open('../App.tsx', { ...size, storage: next.storage() })
    await third.waitFor('text:已恢复上次未保存的编辑')
    expect([third.shows('id:conflict'), third.accessibility('id:tab-0')?.label, raw(third.texts())]).toEqual([false, '未命名', []])
  })
}, 30000)

test('a wheel over the tab strip moves it sideways, and a tab that becomes the active one comes back into view', async () => {
  const names = ['一份标题很长很长的中文文稿用来占满标签栏.md', 'quarterly-planning-notes-2026-final.md', '另一份同样很长的文稿标题与路径.md',
    'A long English document title that ends early.md', '最后一份很长很长的文稿标题在这里.md']
  await inFolder(Object.fromEntries(names.map(name => [name, '# ' + name])), async root => {
    const app = await open('../App.tsx', { ...size, reducedMotion: true, modules: { 'nsh/desktop': {
      'Application.launch': { args: names, cwd: root } } } })
    await app.waitFor('id:tab-4')
    const strip = app.layout('id:tab-strip')!, at = (i: number) => app.layout(`id:tab-box-${i}`)!
    const shown = (i: number) => at(i).x > strip.x - 0.5 && at(i).x + at(i).width < strip.x + strip.width + 0.5
    // More tabs than the strip has room for: the last one, which is active, is in view and the first is not.
    await app.waitUntil(() => shown(4))
    expect(shown(0)).toBe(false)
    const before = at(0).x
    await app.wheel('id:tab-strip', { y: -160 })
    await app.waitUntil(() => Math.abs(at(0).x - before - 160) < 1)
    // The strip stops at its ends however far the wheel turns.
    await app.wheel('id:tab-strip', { y: -9000 })
    await app.waitUntil(() => shown(0))
    expect(at(0).x - strip.x).toBeLessThan(6)
    expect(shown(4)).toBe(false)
    await app.wheel('id:tab-strip', { y: 9000 })
    await app.waitUntil(() => shown(4))
    // The wheel moved the strip only: the active tab is the same, and choosing the first one brings it in.
    expect(app.accessibility('id:tab-4')?.selected).toBe(true)
    await app.keyboard.press('ctrl+tab')
    await app.waitUntil(() => app.accessibility('id:tab-0')?.selected === true && shown(0))
  })
}, 30000)
