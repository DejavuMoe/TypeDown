import { expect, test } from 'nsh/test'
import { contextBundle, exportDocument, renderExport } from '../src/export'
import { createTab } from '../src/workspace'

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
const figure = (code: string) => '```mermaid\n' + code + '\n```'
const source = '# A & B\n\n![local <b>picture</b>](https://invalid.test/a.png) and ![](b.png)\n\n- [x] done\n\n' +
  '| a | b |\n| --- | --- |\n| 1 | 2 |\n\n$$\nx^2\n$$\n\n```js\n<script>evil()</script>\n```'

test('print HTML is offline, escaped and made for A4 paper', async () => {
  const { text, kept } = await renderExport(source, '</title><script>')
  for (const part of ['<!doctype html>', "default-src 'none'", 'img-src data:', "form-action 'none'", '@media print',
    '@page { size: A4; margin: 18mm }', '<h1>A &amp; B</h1>', 'local &lt;b&gt;picture&lt;/b&gt; and', '<th><p>a</p></th>',
    'x^2', '&lt;script&gt;evil()', '<title>&#60;/title&#62;&#60;script&#62;</title>']) expect(text).toContain(part)
  for (const part of ['<script', '<img', 'invalid.test', 'b.png', 'http-equiv="refresh"']) expect(text.includes(part)).toBe(false)
  expect(kept).toBe(0)
})
test('underline and highlight are exported as their HTML elements, and as plain words in text', async () => {
  const marked = '甲 ==高 *亮*== 与 <u>下划线</u>，\\==字面\\== 和 <mark>原样</mark>'
  const { text } = await renderExport(marked, 'T')
  expect(text).toContain('<p>甲 <mark>高 </mark><em><mark>亮</mark></em> 与 <u>下划线</u>，==字面== 和 &lt;mark&gt;原样&lt;/mark&gt;</p>')
  expect((await renderExport(marked, 'T', true)).text).toBe('甲 高 亮 与 下划线，==字面== 和 <mark>原样</mark>')
})
test('plain text keeps image labels, code examples and table text', async () => {
  const { text, kept } = await renderExport(source + '\n\n' + figure('graph LR\nA-->B'), 'Title', true, async () => png)
  expect(text).toBe('A & B\nlocal <b>picture</b> and\ndone\na\tb\n1\t2\n$$\nx^2\n$$\n<script>evil()</script>\ngraph LR\nA-->B')
  expect(kept).toBe(0)
})
test('Mermaid drawings are drawn once, bounded in number and size, and otherwise stay readable source', async () => {
  let calls = 0
  const draw = async (code: string) => (calls++, code.startsWith('graph') ? png : undefined)
  const page = await renderExport([figure('graph LR\nA-->B'), figure('graph LR\nA-->B'), figure('unknown "x" & <b>')].join('\n\n'),
    'Title', false, draw)
  expect(calls).toBe(2)
  expect(page.kept).toBe(1)
  expect(page.text.split('<img alt="Mermaid" src="data:image/png;base64,iVBORw==">').length).toBe(3)
  expect(page.text).toContain('<pre><code class="language-mermaid">unknown "x" &amp; &lt;b&gt;</code></pre>')
  const many = Array.from({ length: 18 }, (_, i) => figure('graph LR\nA-->B' + i)).join('\n\n')
  expect((await renderExport(many, 'Title', false, draw)).kept).toBe(2)
  const large = await renderExport(figure('graph LR\nA-->B') + '\n\n' + figure('graph TD\nA-->B'), 'Title', false,
    async code => new Uint8Array(code.includes('LR') ? 3 << 20 : (1 << 20) + 1))
  expect(large.kept).toBe(1)
  expect(large.text).toContain('<pre><code class="language-mermaid">graph TD')
})
test('a context bundle names each file over its Markdown, in a fence that its own backticks cannot close', () => {
  expect(contextBundle([{ name: '周报.md', text: '# 周报\n\n本周完成。\n' }])).toBe(
    '# Context Bundle\n\n## File: 周报.md\n```markdown\n# 周报\n\n本周完成。\n```\n')
  // A BOM, Windows line endings and trailing space go, so the bundle reads the same from any disk.
  expect(contextBundle([{ name: 'a.md', text: '\ufeffone\r\ntwo  \r\n\r\n' }, { name: 'sub/b.md', text: 'B' }])).toBe(
    '# Context Bundle\n\n## File: a.md\n```markdown\none\ntwo\n```\n\n## File: sub/b.md\n```markdown\nB\n```\n')
  expect(contextBundle([{ name: 'code.md', text: '```js\nlet a\n```\n\n`````\nfive\n`````' }])).toBe(
    '# Context Bundle\n\n## File: code.md\n``````markdown\n```js\nlet a\n```\n\n`````\nfive\n`````\n``````\n')
  expect(contextBundle([])).toBe('# Context Bundle\n\n')
})
test('a closed or composing tab is not exported and asks for no path', async () => {
  const tab = createTab('text')
  tab.composing = true
  expect(await exportDocument(tab, 'html', async () => true)).toBeUndefined()
  tab.composing = false
  tab.dispose()
  expect(await exportDocument(tab, 'txt', async () => true)).toBeUndefined()
})
