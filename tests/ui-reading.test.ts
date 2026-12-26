// The mode for reading: nothing about writing shows, and nothing in the document changes, whatever is pressed.
// `check` runs it on the simulated desktop and `native` on the system's own.
import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { expect, test } from 'nsh/test'
import { box, inFolder, launch, openPath, solidPng, source, taken, type App } from './kit'

const fence = '```', every = ['---', 'title: 雪', '---', '', '# 雪山', '', '有 **粗体**、`代码`、$x^2$ 和 [山脚](b.md)，还有脚注[^1]。', '',
  '- [ ] 看山', '- [x] 看雪', '', '> 引用', '', fence + 'js', 'const a = 1', fence, '', '| a | b |', '| --- | --- |', '| 1 | 2 |', '',
  '$$', 'E = mc^2', '$$', '', '![图](a.png)', '', '<div align="center">居中的字</div>', '', '[^1]: 脚注的话', ''].join('\n')
const files = { 'a.md': every, 'b.md': '# 山脚\n\n湖\n', 'a.png': solidPng(120, 80) }
const writing = ['math-inline-input', 'math-input', 'note-input', 'html-input', 'picture-card', 'code-language', 'table-bar',
  'selection-bar', 'slash-menu', 'paper-menu']
const none = (app: App) => expect(writing.filter(id => app.shows('id:' + id))).toEqual([])
const on = (app: App) => app.accessibility('id:do-reading')?.pressed === 'true'

test('a document that is only read is the same after every press, key, command and drop, and shows nothing of writing', () =>
  inFolder(files, async root => {
    const app = await launch({ reducedMotion: true })
    await openPath(app, join(root, 'a.md'))
    // A picture that is not decoded yet is there as its placeholder.
    const picture = () => ['id:picture', 'id:picture-pending'].find(id => app.shows(id))
    await app.waitUntil(() => !!picture())
    // What the caret brings up while writing is there first, so its going is told from its never coming.
    await app.press('id:rich >> text:const a = 1')
    await app.waitFor('id:code-language')
    await app.keyboard.press('f7')
    await app.waitUntil(() => on(app) && !app.shows('id:code-language'))
    for (const step of ['text:雪山', 'id:math-inline', 'text:看山', 'text:引用', 'text:const a = 1', 'text:1 >> nth=1',
      'id:math-view', picture()!, 'id:html-view', 'id:note-text', 'id:frontmatter-input']) {
      // Press near the top of the picture so headless simulated inline height never lets the next card cover its midpoint.
      await app.press(step.startsWith('text:') ? 'id:rich >> ' + step : step,
        step === picture() ? { position: { x: 20, y: 12 } } : undefined)
      await app.wait(180)
      // Every key on the first, and on the others those that a field would take.
      for (const key of step === 'text:雪山' ? ['x', 'enter', 'backspace', 'mod+b', 'mod+1', 'mod+alt+t', 'mod+z', 'mod+x',
        'mod+v', 'mod+enter', 'alt+up'] : ['x', 'enter', 'backspace']) await app.keyboard.press(key)
      none(app)
    }
    expect(app.texts()).toContain('雪山')
    await taken(app.dropFiles('id:rich', [pathToFileURL(join(root, 'a.png')).href]))
    // Those that would change the document are dimmed in the menu, and what only looks at it is not.
    await app.press('id:menu')
    const dim = async (group: string) => { await app.waitFor('id:menu-tab-' + group); await app.press('id:menu-tab-' + group)
      return (app.accessibility('id:menu-rows')?.children ?? []).filter(row => row.role?.startsWith('menuitem'))
        .map(row => [row.label, !!row.disabled] as const) }
    for (const group of ['paragraph', 'format', 'table']) expect((await dim(group)).every(row => row[1])).toBe(true)
    expect((await dim('edit')).filter(row => !row[1]).map(row => row[0])).toEqual(['复制', '全选', '查找', '查找下一个',
      '查找上一个', '在文件夹中查找…', '复制为 Markdown', '复制为 AI 上下文'])
    expect((await dim('view')).filter(row => row[1]).map(row => row[0])).toEqual(['打字机模式',
      '后退到上一处', '前进到下一处'])
    await app.keyboard.press('escape')
    await app.waitFor('id:paper-menu', { state: 'gone' })
    // Saved, the file is what it was to the byte, with no dirty indicator.
    expect([app.shows('id:dirty'), app.shows('id:doc-dot-0')]).toEqual([false, false])
    await app.keyboard.press('mod+s')
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(every)
    // Source Mode and Reading Mode are mutually exclusive (#87): switching to Source exits Reading, and f7 returns to Reading Rich.
    await app.keyboard.press('mod+/')
    await app.waitFor('id:source')
    expect([on(app), app.accessibility('id:do-source')?.pressed, app.value('id:source') === every])
      .toEqual([false, 'true', true])
    await app.keyboard.press('f7')
    await app.waitFor('id:rich')
    expect([on(app), app.accessibility('id:do-source')?.pressed]).toEqual([true, 'false'])
    // Once Reading Mode ends the page is written in again.
    await app.keyboard.press('f7')
    await app.waitUntil(() => !on(app))
    await app.press('id:rich >> text:雪山')
    await app.keyboard.press('x')
    await app.waitUntil(() => app.texts().some(text => /雪.*x|x.*雪/.test(text)))
  }), 60000)

test('a plain press on a link follows it once, the text can be selected, copied and searched, and the code copied', () =>
  inFolder({ 'a.md': '# 雪山\n\n[山脚](b.md)\n\n[网页](https://example.org/x)\n\n松枝上的雪\n\n' + fence + 'js\nconst a = 1\n' +
    fence + '\n', 'b.md': '# 山脚\n\n湖\n' }, async root => {
    const app = await launch({ reducedMotion: true })
    await openPath(app, join(root, 'a.md'))
    await app.waitFor('text:网页')
    await app.keyboard.press('f7')
    await app.waitUntil(() => on(app))
    await app.press('id:rich >> text:松枝上的雪')
    await app.keyboard.press('mod+a')
    await app.keyboard.press('mod+c')
    await app.waitUntil(() => /松枝上的雪/.test(app.clipboard() ?? ''))
    none(app)
    await app.keyboard.press('mod+f')
    await app.waitFor('id:query')
    await app.type('id:query', '松枝')
    await app.waitFor('text:1/1')
    await app.keyboard.press('escape')
    await app.press('id:code-copy-0')
    await app.waitUntil(() => app.clipboard() === 'const a = 1')
    // The simulated desktop, the one that takes a wheel, presses no text with its mouse.
    if (await taken(app.wheel('id:rich', { y: 1 }))) return
    const press = (text: string, x: number) => { const at = app.layout(`text:${text} >> nth=0`)!, page = box(app, 'rich')
      return app.press('id:rich >> text:' + text, { position: { x: at.x - page.x + x, y: at.y - page.y + 14 } }) }
    // Left of it, past its end, and on its last character.
    for (const x of [-20, 90, 28]) await press('网页', x)
    await app.waitUntil(() => app.openedUrls().length > 0)
    await app.wait(100)
    expect([app.openedUrls(), app.shows('id:link-card')]).toEqual([['https://example.org/x'], false])
    // The document beside it opens here, and is only read as well.
    await press('山脚', 8)
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === 'b.md')
    expect([on(app), app.openedUrls().length]).toEqual([true, 1])
  }), 30000)

test('the mode is there after a restart and follows the file, and a new draft is written in until the book is pressed', () =>
  inFolder({ 'a.md': '# 雪山\n\n湖\n\n$$\nE\n$$\n' }, async root => {
    const file = join(root, 'a.md'), first = await launch({ reducedMotion: true })
    await openPath(first, file)
    await first.press('id:do-reading')
    await first.waitUntil(() => /"reading":true/.test(first.storage().preferences ?? ''))
    const app = await launch({ reducedMotion: true, storage: first.storage() })
    await openPath(app, file)
    await app.waitFor('text:湖')
    expect(on(app)).toBe(true)
    // What stands in an open card goes in before the page is locked.
    await app.keyboard.press('f7')
    await app.press('id:math-view')
    await app.type('id:math-input', 'x')
    await app.keyboard.press('f7')
    await app.waitFor('id:math-input', { state: 'gone' })
    expect(await source(app)).toMatch(/\$\$\n(xE|Ex)\n\$\$/)
    await app.keyboard.press('mod+/')
    await app.waitFor('id:rich')
    await app.keyboard.press('mod+s')
    await app.waitFor('id:doc-dot-0', { state: 'gone' })
    // Re-enter Reading Mode (exited when inspecting source above, since Reading and Source are mutually exclusive).
    await app.keyboard.press('f7')
    await app.waitUntil(() => on(app))
    // Another program writes into the file.
    await writeFile(file, '# 雪山\n\n湖面\n\n新的一段\n')
    await app.waitUntil(() => app.texts().includes('新的一段'), { timeout: 8000 })
    expect([app.shows('id:doc-dot-0'), app.shows('id:dirty'), app.shows('id:conflict')]).toEqual([false, false, false])
    await app.keyboard.press('mod+n')
    await app.waitUntil(() => !on(app))
    await app.type('id:rich', '草稿')
    await app.waitUntil(() => app.texts().includes('草稿'))
    await app.press('id:do-reading')
    await app.waitUntil(() => on(app))
    await app.press('id:rich >> text:草稿')
    await app.keyboard.press('x')
    expect(app.texts()).toContain('草稿')
    // A press on the book in front of any document but a new draft ends the mode for all of them.
    await app.press('id:doc-0')
    await app.waitFor('text:新的一段')
    await app.press('id:do-reading')
    await app.waitUntil(() => !on(app))
    await app.press('id:rich >> text:新的一段')
    await app.keyboard.press('x')
    await app.waitFor('id:doc-dot-0')
    expect(app.shows('id:dirty')).toBe(false)
  }), 30000)

test('the text stays where it is as the mode comes and goes, also with Typewriter Mode, and the keys of a reader scroll it', () => {
  const line = (i: number) => `段${i}号：雪落在松枝上，声音很轻。`
  return inFolder({ 'a.md': Array.from({ length: 90 }, (_, i) => line(i)).join('\n\n') + '\n' }, async root => {
    const app = await launch({ reducedMotion: true })
    await openPath(app, join(root, 'a.md'))
    await app.waitFor('text:' + line(0))
    const top = (i: number) => (app.layout('text:' + line(i))?.y ?? -1e4) - box(app, 'rich').y
    // Asking for the place of a line takes a while on a real desktop, so one that shows is looked for in steps.
    const seen = () => { let i = 0; while (i < 89 && !(top(i) > 0 && top(i) < 500)) i += 5
      while (i > 0 && top(i - 1) > 100) i--
      while (i < 89 && top(i) <= 100) i++
      return i }
    const stays = async (key: string) => { const i = seen(), was = top(i); await app.keyboard.press(key)
      await app.wait(420)
      expect(Math.abs(top(i) - was)).toBeLessThan(1.5) }
    await app.press('text:' + line(4))
    await app.scroll('id:rich', 900)
    await app.waitUntil(() => top(seen()) < 200)
    await stays('f7'); await stays('f7')
    await app.press('text:' + line(seen() + 3))
    await app.keyboard.press('f9'); await app.wait(300)
    await app.scroll('id:rich', 900)
    await stays('f7')
    expect(app.accessibility('id:do-typewriter')).toMatchObject({ pressed: 'false', disabled: true })
    // The caret is far off by now, and the page does not go back to it.
    await stays('f7')
    expect(app.accessibility('id:do-typewriter')?.pressed).toBe('true')
    await app.keyboard.press('f9'); await app.keyboard.press('f7')
    await app.press('text:' + line(seen() + 2))
    const by = async (key: string, move: (y: number) => boolean) => { const i = seen(), was = top(i)
      await app.keyboard.press(key); await app.waitUntil(() => top(i) < -9e3 || move(was - top(i))) }
    const high = box(app, 'rich').height
    await by('down', y => y > 40 && y < 80); await by('up', y => y < -40 && y > -80)
    await by('home', () => top(0) > 0); await by('space', y => y > high * 0.7 && y < high)
    await by('shift+space', () => top(0) > 0); await by('end', () => top(89) > 0 && top(89) < high)
  })
}, 30000)

test('Source Mode pauses and disables Typewriter Mode while keeping Focus Mode combinable, and restores Typewriter on exit', async () => {
  const app = await launch({ reducedMotion: true })
  await app.paste('id:rich', { text: '# 标题\n\n正文段落' })
  await app.waitFor('id:heading-0')
  await app.keyboard.press('f9')
  await app.waitUntil(() => app.accessibility('id:do-typewriter')?.pressed === 'true')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  // Typewriter rests in Source Mode; Focus Mode stays enabled and toggles sidebars cleanly.
  expect(app.accessibility('id:do-typewriter')).toMatchObject({ pressed: 'false', disabled: true })
  expect(app.accessibility('id:do-focus')?.disabled).toBe(false)
  await app.keyboard.press('f8')
  await app.waitFor('id:side', { state: 'gone' })
  expect(app.accessibility('id:do-focus')?.pressed).toBe('true')
  await app.keyboard.press('f8')
  await app.waitFor('id:side')
  // Returning to WYSIWYG restores Typewriter Mode automatically.
  await app.keyboard.press('mod+/')
  await app.waitFor('id:rich')
  expect(app.accessibility('id:do-typewriter')).toMatchObject({ pressed: 'true', disabled: false })
}, 30000)
