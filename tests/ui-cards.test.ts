// What draws as a card in the page and opens for its source: diagrams, formulas, footnotes, front matter and HTML.
// `check` runs it on the simulated desktop and `native` on the system's own.
import { expect, test } from 'nsh/test'
import { box, launch, solidPng, source, taken, undo } from './kit'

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
  // The first diagram of a run also reads the drawing code in, which takes a busy machine of CI its time.
  await app.waitFor('id:diagram-preview', { timeout: 15000 })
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
}, 32000)

test('a diagram edited in its card goes into the document as one change, and the source view shows it', async () => {
  const app = await launch(), figure = '```mermaid\nflowchart LR\n  A --> B\n```'
  await app.paste('id:rich', { text: `Intro\n\n${figure}\n\nEnd` })
  await app.waitFor('id:diagram-image')
  // The copy kept for recovery is made 1.1 s after a change. It takes in what is typed so far, which would make two
  // steps of the typing below: it goes first.
  await app.wait(1200)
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

test('a card opens over its picture, which stays the same one, and a press on it closes the source again', async () => {
  const app = await launch(), md = 'Body\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nEnd'
  await app.paste('id:rich', { text: md })
  await app.waitFor('id:diagram-image')
  const closed = box(app, 'diagram-image'), card = box(app, 'diagram-card').height
  const settled = () => app.waitUntil(() => !app.shows('id:diagram-input') && box(app, 'diagram-card').height === card)
  await app.press('id:diagram-view')
  await app.waitFor('id:diagram-input')
  // Wait for the Collapsible reveal spring to settle so diagram-preview stands fully below diagram-input (#8245).
  await app.waitUntil(() => {
    const open = app.layout('id:diagram-preview'), field = app.layout('id:diagram-input')
    return !!open && !!field && open.y > field.y + field.height
  })
  const open = box(app, 'diagram-preview'), field = box(app, 'diagram-input')
  // It is as large as it was and stands where it stood from side to side, under the source.
  expect([open.x, open.width, open.height, open.y > field.y + field.height, app.count('id:diagram-image')])
    .toEqual([closed.x, closed.width, closed.height, true, 0])
  await app.wait(700)
  await app.press('id:diagram-preview')
  await settled()
  await app.wait(300)
  expect([app.shows('id:diagram-input'), box(app, 'diagram-image')]).toEqual([false, closed])
  // Opened while it still closes, it has the keys at once, at the end of its source.
  await app.press('id:diagram-view')
  await app.waitFor('id:diagram-input')
  await app.keyboard.press('escape')
  await app.press('id:diagram-view')
  await app.waitUntil(() => app.accessibility('id:diagram-input') != null)
  await app.wait(100)
  await app.keyboard.press('c')
  await app.waitUntil(() => !!app.value('id:diagram-input')?.endsWith('A --> Bc'))
  // One that cannot be drawn shows what is wrong and its source once it closes.
  await app.clear('id:diagram-input')
  await app.type('id:diagram-input', 'flowchart LR\n  A --')
  await app.waitFor('id:diagram-problem')
  await app.keyboard.press('escape')
  await app.waitFor('id:diagram-source')
  expect([app.count('id:diagram-problem'), app.shows('id:diagram-preview'), app.shows('id:diagram-image')]).toEqual([1, false, false])
  expect(await source(app)).toContain('A --\n')
}, 30000)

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

test('wide display math fits the page and keeps its last valid preview while editing', async () => {
  const app = await launch({ platform: 'windows', width: 980, reducedMotion: true,
    storage: { preferences: JSON.stringify({ showFiles: false, showOutline: false, width: 900 }) } })
  const term = '\\frac{1}{n}\\sum_{i=1}^{n}(\\hat{y}_i-y_i)^2'
  await app.paste('id:rich', { text: 'Before\n\n$$\n' + Array(9).fill(term).join('+') + '\n$$\n\nAfter' })
  await app.waitFor('id:math-image')
  const image = () => box(app, 'math-image')
  await app.waitUntil(() => image().width > box(app, 'math-view').width * 0.8)
  const wide = image()
  await app.setViewport(700, 660)
  await app.waitUntil(() => image().width < wide.width - 10)
  const narrow = image()
  expect(narrow.width).toBeLessThan(box(app, 'math-view').width)
  expect(Math.abs(narrow.height - wide.height * narrow.width / wide.width)).toBeLessThan(2)
  await app.press('id:math-view')
  await app.waitFor('id:math-preview')
  await app.type('id:math-input', '+\\frac{')
  await app.waitFor('id:math-problem')
  expect(Math.abs(box(app, 'math-preview').width - narrow.width)).toBeLessThan(2)
  await app.type('id:math-input', '1}{2}')
  await app.waitFor('id:math-problem', { state: 'gone' })
  await app.keyboard.press('escape')
  await app.waitFor('id:math-image')
  expect(await source(app)).toContain('+\\frac{1}{2}')
}, 22000)

test('typing standalone single-line $$...$$ and Enter renders a display card with caret below and one-step undo', async () => {
  const app = await launch({ reducedMotion: true })
  await app.type('id:rich', '$$E = mc^2$$')
  await app.keyboard.press('enter')
  await app.waitFor('id:math-image')
  expect(app.shows('id:math-input')).toBe(false)
  // One-step undo restores raw $$E = mc^2$$ text cleanly without losing what was typed.
  await undo(app)
  await app.waitFor('id:math-image', { state: 'gone' })
  expect((await source(app))?.trim()).toBe('$$E = mc^2$$')
  // Typing a fresh single-line display equation and continuing below lands on the paragraph after the card.
  await app.keyboard.press('mod+n')
  await app.type('id:rich', '$$a^2 + b^2 = c^2$$')
  await app.keyboard.press('enter')
  await app.waitFor('id:math-image')
  expect(app.shows('id:math-input')).toBe(false)
  await app.type('id:rich', 'After')
  expect(await source(app)).toBe('$$\na^2 + b^2 = c^2\n$$\n\nAfter')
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

test('a note in a quote or a list opens in place, and nothing else of what it is in changes', async () => {
  const app = await launch()
  await app.paste('id:rich', { text: '> Quoted[^1]\n>\n> [^1]: kept\n\n- item\n\n  [^2]: *two*\n- next' })
  await app.waitUntil(() => app.count('id:note-def') === 2)
  await app.press('id:note-text >> nth=1', { position: { x: 4, y: 8 } })
  await app.waitFor('id:note-input')
  expect(app.value('id:note-input')).toBe('*two*')
  await app.type('id:note-input', '!')
  await app.keyboard.press('escape')
  await app.waitFor('id:note-input', { state: 'gone' })
  const written = await source(app) ?? ''
  expect(written.startsWith('> Quoted[^1]\n>\n> [^1]: kept\n\n- item\n\n  [^2]: ')).toBe(true)
  expect(written.replace('!', '')).toBe('> Quoted[^1]\n>\n> [^1]: kept\n\n- item\n\n  [^2]: *two*\n- next')
}, 22000)

test('a note typed in a quote is a note at once, and opens for its text', async () => {
  const app = await launch()
  await app.type('id:rich', '> Quoted')
  await app.keyboard.press('enter')
  await app.type('id:rich', '[^1]: ')
  await app.waitFor('id:note-input')
  await app.type('id:note-input', 'its text')
  await app.keyboard.press('escape')
  await app.waitFor('id:note-input', { state: 'gone' })
  expect((await source(app))?.trimEnd()).toBe('> Quoted\n>\n> [^1]: its text')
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
  const rest = look(), field = box(app, 'frontmatter-input')
  // Press away from the center where `app.type` clicks next: the macOS test host counts two quick presses at one spot
  // as a double click. NSH 0.11.1 (#7612) fixes focus there, but the second press still selects the word under the
  // pointer and typing would overwrite part of the line (#32).
  await app.press('id:frontmatter-input', { position: { x: field.width / 4, y: field.height / 2 } })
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

test('a picture expands its Markdown bar in flow directly above it without overlapping preceding text', async () => {
  const app = await launch({ storage: { preferences: JSON.stringify({ remoteImages: false }) } })
  const png = 'data:image/png;base64,' + solidPng(600, 300).toString('base64')
  await app.paste('id:rich', { text: `前文\n\n![图](${png})\n\n后文` })
  await app.waitUntil(() => app.shows('id:picture') || app.shows('id:picture-pending'))
  const imgId = app.shows('id:picture') ? 'picture' : 'picture-pending'
  const imgBefore = box(app, imgId), above = app.layout('text:前文')!, after0 = app.layout('text:后文')!
  await app.press('id:' + imgId)
  await app.waitFor('id:picture-source')
  expect(app.value('id:picture-source')).toBe(`![图](${png})`)
  await app.waitUntil(() => box(app, imgId).y > imgBefore.y + 30)
  const imgCard = box(app, 'picture-card'), imgOpen = box(app, imgId), after1 = app.layout('text:后文')!
  // In-flow bar sits directly above the picture, pushing it down without covering the paragraph above.
  expect(imgCard.y + imgCard.height).toBeLessThanOrEqual(imgOpen.y + 1)
  expect(imgCard.y).toBeGreaterThanOrEqual(above.y + above.height - 1)
  expect(imgOpen.y).toBeGreaterThan(imgBefore.y)
  // On native hosts (where inline node views size their line), the paragraph below also moves down.
  if (after0.y > imgBefore.y + 100) expect(after1.y).toBeGreaterThan(after0.y + 30)
  // Clicking the picture again toggles the in-flow bar closed and returns the picture to its original y.
  await app.press('id:' + imgId)
  await app.waitFor('id:picture-source', { state: 'gone' })
  await app.waitUntil(() => Math.abs(box(app, imgId).y - imgBefore.y) < 2)
  // Also verify badge editing: alt/src/title parsing on Enter, invalid text on Escape, empty deletion.
  const url = 'https://example.invalid/hill.webp'
  await app.keyboard.press('mod+n')
  await app.paste('id:rich', { text: `前文\n\n![山](${url})` })
  await app.waitFor('id:picture-badge')
  const before = box(app, 'picture-badge'), badgeAbove = app.layout('text:前文')!
  await app.press('id:picture-badge')
  await app.waitFor('id:picture-source')
  expect(app.value('id:picture-source')).toBe(`![山](${url})`)
  await app.waitUntil(() => box(app, 'picture-badge').y > before.y + 30)
  const card = box(app, 'picture-card'), badge = box(app, 'picture-badge')
  expect(card.y + card.height).toBeLessThanOrEqual(badge.y + 1)
  expect(card.y).toBeGreaterThanOrEqual(badgeAbove.y + badgeAbove.height - 1)
  await app.clear('id:picture-source')
  await app.type('id:picture-source', '![湖 景](<https://example.invalid/a lake.png> "碧 \\"水\\"")')
  await app.submit('id:picture-source')
  await app.waitFor('id:picture-source', { state: 'gone' })
  expect(await source(app)).toBe('前文\n\n![湖 景](<https://example.invalid/a lake.png> "碧 \\"水\\"")')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:picture-badge')
  await app.press('id:picture-badge')
  await app.waitFor('id:picture-source')
  await app.clear('id:picture-source')
  await app.type('id:picture-source', '不是图片')
  await app.keyboard.press('escape')
  await app.waitFor('id:picture-source', { state: 'gone' })
  expect(await source(app)).toBe('前文\n\n![湖 景](<https://example.invalid/a lake.png> "碧 \\"水\\"")')
  await app.keyboard.press('mod+/')
  await app.waitFor('id:picture-badge')
  await app.press('id:picture-badge')
  await app.waitFor('id:picture-source')
  await app.clear('id:picture-source')
  await app.submit('id:picture-source')
  await app.waitFor('id:picture-badge', { state: 'gone' })
  expect(String(await source(app)).includes('![')).toBe(false)
}, 30000)

test('blank document shows clean paper with no placeholder prompt across edits and block insertions', async () => {
  const app = await launch()
  await app.waitFor('id:rich')
  // Fresh blank document shows clean paper without any placeholder text (#133).
  expect(app.texts().some(text => /开始写作|Start writing/.test(text))).toBe(false)
  // Pasting front matter alone keeps placeholder absent.
  await app.paste('id:rich', { text: '---\ntitle: 札记\n---' })
  await app.waitFor('id:frontmatter-input')
  expect(app.texts().some(text => /开始写作|Start writing/.test(text))).toBe(false)
  // A fresh note, lone inline formula, typing, and clearing back to empty never show placeholder text.
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  expect(app.texts().some(text => /开始写作|Start writing/.test(text))).toBe(false)
  await app.paste('id:rich', { text: '$x^2$' })
  await app.waitFor('id:math-inline')
  expect(app.texts().some(text => /开始写作|Start writing/.test(text))).toBe(false)
  await app.keyboard.press('mod+n')
  await app.waitFor('id:rich')
  await app.type('id:rich', 'Hello')
  await app.waitUntil(() => app.texts().includes('Hello'))
  await app.keyboard.press('mod+a')
  await app.keyboard.press('backspace')
  await app.waitUntil(() => !app.texts().includes('Hello'))
  expect(app.texts().some(text => /开始写作|Start writing/.test(text))).toBe(false)
}, 25000)
