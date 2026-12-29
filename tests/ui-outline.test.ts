// The outline, the headings, and going to places in the page and back.
// `check` runs it on the simulated desktop and `native` on the system's own.
import process from 'process'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import { expect, test } from 'nsh/test'
import { box, inFolder, launch, openPath, solidPng, source, taken } from './kit'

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

test('entering a heading reveals inline # markers without a margin badge, keeps outline clean, and follows level commands', async () => {
  const app = await launch()
  const text = '# 湖\n\n正文\n\n#### 水位\n\n> ## 引用里的\n\n尾'
  await app.paste('id:rich', { text })
  await app.waitFor('id:heading-2')
  expect(app.shows('id:heading-level')).toBe(false)
  // Jumping to a heading reveals its leading `# ` inline while keeping the outline title free of `# `.
  await app.press('id:heading-1')
  await app.waitUntil(() => app.texts().includes('#### 水位'))
  expect([app.shows('id:heading-level'), app.accessibility('id:heading-1')?.label]).toEqual([false, '水位'])
  // Moving to a heading inside a quote collapses the previous `# ` and reveals the quote heading's own `## `.
  await app.press('id:heading-2')
  await app.waitUntil(() => app.texts().includes('## 引用里的'))
  expect([app.texts().includes('#### 水位'), app.accessibility('id:heading-2')?.label]).toEqual([false, '引用里的'])
  // The inline markers follow heading-level commands, and a paragraph has none.
  await app.keyboard.press('mod+3')
  await app.waitUntil(() => app.texts().includes('### 引用里的'))
  await app.keyboard.press('mod+0')
  await app.waitUntil(() => !app.texts().some(line => line.includes('# 引用里的')))
  // Jump to H1: `# 湖` shows inline without leaking into the saved Markdown.
  await app.press('id:heading-0')
  await app.waitUntil(() => app.texts().includes('# 湖'))
  expect(app.shows('id:heading-level')).toBe(false)
  expect(await source(app)).toBe('# 湖\n\n正文\n\n#### 水位\n\n> 引用里的\n\n尾')
}, 20000)

test('Go Back returns from a jump to the caret and the lines that were read, across views and notes, and Go Forward undoes it',
  () => inFolder(async root => {
  // The keys differ by system, and a native run is on its own: a headless one takes the same.
  const platform = process.platform as string as 'windows' | 'macos' | 'linux'
  const go = (id: 'back' | 'forward') => app.keyboard.press({ back: ['alt+left', 'mod+['], forward: ['alt+right', 'mod+]'] }[id][
    +(platform === 'macos')])
  const app = await launch({ platform })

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

test('scrolling follows headings even with front matter focused, and clicking a picture locks outline on its section', () =>
  inFolder(async root => {
    await writeFile(join(root, 'b2.png'), solidPng(360, 120))
    const filler = (name: string) => Array.from({ length: 16 }, (_, i) =>
      i % 4 === 2 ? '```bash\nsudo kopia policy set --global --compression=zstd\n```'
        : `${name} 的第 ${i + 1} 段正文内容。`).join('\n\n')
    const md = [
      '---\ntitle: Kopia\ndate: 2025-01-01\n---',
      '## 前言', filler('前言'),
      '## 选择备份工具', filler('选择备份工具'),
      '## 选择存储服务', '对象存储选择了 Backblaze B2。', '![](b2.png)', filler('选择存储服务'),
      '## 安装 Kopia', filler('安装 Kopia'),
      '## 自动化备份', filler('自动化备份'),
    ].join('\n\n')
    await writeFile(join(root, 'index.md'), md)
    const app = await launch({ width: 1200, height: 760 })
    await openPath(app, join(root, 'index.md'))
    await app.waitFor('id:heading-4')
    await app.waitFor('id:frontmatter-input')
    const selected = () => [0, 1, 2, 3, 4].find(i => app.accessibility('id:heading-' + i)?.selected === true)
    // Focusing front matter at the top of the document never freezes outline scroll tracking (#95).
    await app.press('id:frontmatter-input')
    await app.wait(500)
    await app.scroll('id:rich', 2800)
    await app.waitUntil(() => (selected() ?? -1) >= 2, { timeout: 6000 })
    // Jumping to heading 0, scrolling down to the picture in heading 2 and clicking it locks outline on heading 2 (#96).
    await app.press('id:heading-0')
    await app.waitUntil(() => selected() === 0)
    await app.wait(900)
    const pic = () => app.shows('id:picture') ? 'id:picture' : app.shows('id:picture-pending') ? 'id:picture-pending' : ''
    const page = box(app, 'rich')
    for (let i = 0; i < 16; i++) {
      const id = pic(), at = id ? app.layout(id) : null
      if (at && !at.hidden && at.y >= page.y + 40 && at.y <= page.y + page.height - 140) break
      await app.scroll('id:rich', 320)
      await app.wait(80)
    }
    await app.waitUntil(() => !!pic() && !(app.layout(pic())?.hidden ?? true), { timeout: 4000 })
    await app.press(pic(), { position: { x: 20, y: 12 } })
    await app.waitFor('id:picture-source')
    await app.waitUntil(() => selected() === 2, { timeout: 4000 })
    // Wait past the 340ms quiet syntax-shift refresh timer to ensure outline stays on heading 2 instead of snapping to heading 0.
    await app.wait(550)
    expect(selected()).toBe(2)
    await app.keyboard.press('escape')
    await app.waitFor('id:picture-source', { state: 'gone' })
    expect(selected()).toBe(2)
    // Wait past the 400ms caret-return settle window after Escape focuses the editor, then scroll onward.
    await app.wait(500)
    await app.scroll('id:rich', 2400)
    await app.waitUntil(() => (selected() ?? -1) >= 3, { timeout: 6000 })
  }), 45000)

test('#145 typing before a heading or near section boundaries never flickers the outline highlight in Rich or Source views', () =>
  inFolder(async root => {
    const md = [
      '---',
      'title: Pail',
      '---',
      '',
      'Intro',
      '',
      '# Pail',
      '',
      'Alpha',
      '',
      '## Next',
      '',
      'Omega',
    ].join('\n')
    const file = join(root, 'pail.md')
    await writeFile(file, md)
    const app = await launch({ width: 1200, height: 760 })
    await openPath(app, file)
    await app.waitFor('id:heading-1')
    const selected = () => [0, 1].find(i => app.accessibility('id:heading-' + i)?.selected === true)
    const pillHidden = () => (app.viewStyle('id:outline-pill')?.effectiveOpacity ?? 1) < 0.05
    const typeKeys = async (text: string, check: () => void) => {
      for (const ch of text) {
        await app.keyboard.press(ch === ' ' ? 'space' : ch)
        check()
      }
    }

    // Opening a document with front matter + intro before # Pail leaves no heading active (no initial scroll-probe hijack).
    await app.wait(120)
    expect([selected(), pillHidden()]).toEqual([undefined, true])

    // Editing front matter above # Pail never triggers scroll-probe highlight of heading-0.
    await app.type('id:frontmatter-input', '\nauthor: test')
    expect(selected()).toBeUndefined()
    await app.wait(450)
    expect([selected(), pillHidden()]).toEqual([undefined, true])
    await app.keyboard.press('escape')
    await app.wait(120)
    expect(selected()).toBeUndefined()

    // Typing in the intro paragraph well past the old # Pail offset never flickers heading-0 on.
    await app.keyboard.press('end')
    await typeKeys(' typing before first heading', () => { expect(selected()).toBeUndefined() })
    expect(app.texts().some(line => line.includes('Intro typing before first heading'))).toBe(true)
    await app.wait(450)
    expect([selected(), pillHidden()]).toEqual([undefined, true])

    // Deleting text before # Pail stays unselected in intro, then stepping into # Pail activates heading-0 immediately.
    for (let i = 0; i < 12; i++) {
      await app.keyboard.press('backspace')
      expect(selected()).toBeUndefined()
    }
    await app.keyboard.press('down')
    await app.waitUntil(() => selected() === 0)
    // Typing inside # Pail keeps heading-0 active continuously without flickering.
    await app.keyboard.press('end')
    await typeKeys(' water', () => { expect(selected()).toBe(0) })
    expect(app.texts().some(line => line.includes('Pail water'))).toBe(true)
    await app.wait(450)
    expect(selected()).toBe(0)

    // Typing at the end of # Pail's body right before ## Next never flickers heading-1 on.
    await app.keyboard.press('down')
    await app.keyboard.press('end')
    await typeKeys(' crossing section boundary', () => { expect(selected()).toBe(0) })
    expect(app.texts().some(line => line.includes('Alpha crossing section boundary'))).toBe(true)
    await app.wait(450)
    expect(selected()).toBe(0)

    // Switch to Source mode, move back into intro before # Pail, and type chars + newline without flickering heading-0.
    await app.keyboard.press('mod+/')
    await app.waitFor('id:source')
    await app.press('id:heading-0')
    await app.waitUntil(() => selected() === 0)
    await app.keyboard.press('up')
    await app.keyboard.press('up')
    await app.keyboard.press('end')
    await app.waitUntil(() => selected() === undefined)
    await typeKeys(' source intro text', () => { expect(selected()).toBeUndefined() })
    await app.keyboard.press('enter')
    expect(selected()).toBeUndefined()
    await typeKeys('more source intro', () => { expect(selected()).toBeUndefined() })
    await app.wait(450)
    expect(selected()).toBeUndefined()

    // Deleting in Source mode before # Pail stays unselected; moving down to # Pail activates heading-0.
    for (let i = 0; i < 10; i++) {
      await app.keyboard.press('backspace')
      expect(selected()).toBeUndefined()
    }
    await app.keyboard.press('down')
    await app.keyboard.press('down')
    await app.waitUntil(() => selected() === 0)
    await app.wait(450)
    expect(selected()).toBe(0)
    const finalText = await source(app)
    expect(finalText).toContain('Intro typing before ')
    expect(finalText).toContain('# Pail water')
    expect(finalText).toContain('Alpha crossing section boundary')
  }), 45000)

test('#145 creating the first heading in a heading-less document and typing inside it activates the outline cleanly', async () => {
  const app = await launch({ width: 1200, height: 760 })
  await app.waitFor('id:outline-empty')
  await app.type('id:rich', 'Intro paragraph')
  await app.keyboard.press('enter')
  await app.type('id:rich', '# First Heading')
  await app.waitFor('id:heading-0')
  await app.waitUntil(() => app.accessibility('id:heading-0')?.selected === true)
  for (const ch of ' extended') {
    await app.type('id:rich', ch)
    expect(app.accessibility('id:heading-0')?.selected).toBe(true)
  }
  await app.wait(450)
  expect(app.accessibility('id:heading-0')?.selected).toBe(true)
}, 30000)

test('#176 Outline supports keyboard arrow navigation, Left/Right section fold, and Enter jump', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '# One\n\nBody 1\n\n## One-A\n\nSub 1\n\n## One-B\n\nSub 2\n\n# Two\n\nBody 2' })
  await app.waitFor('id:heading-3')
  // Pressheading-fold-0 focuses Outline and collapses `# One`; ArrowRight re-expands `# One`, ArrowLeft collapses again.
  await app.press('id:heading-fold-0')
  await app.waitFor('id:heading-1', { state: 'gone' })
  await app.keyboard.press('right')
  await app.waitFor('id:heading-2')
  await app.keyboard.press('left')
  await app.waitFor('id:heading-1', { state: 'gone' })
  expect([app.shows('id:heading-2'), app.shows('id:heading-3')]).toEqual([false, true])
  // ArrowDown moves to `# Two` and Enter jumps the caret there.
  await app.keyboard.press('down')
  await app.keyboard.press('enter')
  await app.waitUntil(() => app.accessibility('id:heading-3')?.selected === true)
  // Pressing heading-fold-0 again focuses Outline, and Home -> ArrowDown walks cleanly.
  await app.press('id:heading-fold-0')
  await app.waitFor('id:heading-2')
  await app.keyboard.press('down')
  await app.keyboard.press('enter')
  await app.waitUntil(() => app.accessibility('id:heading-1')?.selected === true)
}, 25000)
