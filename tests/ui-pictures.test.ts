// Pictures in the page, and what is exported as one or as a PDF.
// `check` runs it on the simulated desktop and `native` on the system's own.
import { readFile, readdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { gzipSync } from 'zlib'
import { expect, open, test } from 'nsh/test'
import { cardPaths } from '../src/export'
import { readPng } from '../src/pdf'
import { templateIds } from '../src/themes'
import { box, inFolder, launch, makeIsoImage, menu, openPath, solidApng, solidIco, solidPng, source, taken } from './kit'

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

test('reopening a pasted picture with an ideographic space loads the right file beside the note', () =>
  inFolder({ 'note.md': '', '示例\u3000图.png': solidPng(320, 80), '示例000图.png': solidPng(80, 320) }, async root => {
    const note = join(root, 'note.md')
    const app = await launch({ reducedMotion: true, storage: { workspace: JSON.stringify({ paths: [note] }) } })
    await app.waitUntil(() => app.accessibility('id:doc-title')?.label === 'note.md')
    await app.waitFor('id:rich')
    await app.paste('id:rich', { uris: [pathToFileURL(join(root, '示例\u3000图.png')).href] })
    await app.waitFor('id:doc-dot-0')
    await app.keyboard.press('mod+s')
    await app.waitFor('id:doc-dot-0', { state: 'gone' })
    await app.keyboard.press('mod+w')
    await app.waitFor('id:vacant')
    // The simulator doesn't decode images. Fail just the intended file to check which path it requests.
    const stubbed = await taken(app.failImages('*示例\u3000图.png'))
    await menu(app, 'file', 'reopen')
    if (stubbed) await app.waitFor('id:picture-badge')
    else {
      // The old %3000 decoded to 000, silently loading the portrait PNG instead of the landscape one.
      await app.waitFor('id:picture')
      const picture = box(app, 'picture')
      expect(picture.width).toBeGreaterThan(picture.height)
    }
    expect(await readFile(note, 'utf8')).toBe('![](示例%E3%80%80图.png)')
  }), 30000)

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

test('#177 Rich Mode and Source Mode paste BMP screenshots and local SVG images, and render block/inline/HTML SVG & BMP pictures', () =>
  inFolder(async root => {
    const row = 12, pix = row * 3, bmp = new Uint8Array(54 + pix), dv = new DataView(bmp.buffer)
    bmp[0] = 0x42; bmp[1] = 0x4d
    dv.setUint32(2, bmp.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true)
    dv.setInt32(18, 4, true); dv.setInt32(22, 3, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true)
    dv.setUint32(34, pix, true); bmp.fill(0x66, 54)
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" viewBox="0 0 80 40">' +
      '<rect width="80" height="40" rx="6" fill="#2563eb"/></svg>'
    const clipBmp = join(root, 'clip.bmp'), shotPng = join(root, 'shot.png')
    const iconSvg = join(root, 'icon.svg'), note = join(root, 'note.md')
    await writeFile(clipBmp, bmp)
    await writeFile(shotPng, solidPng(16, 12))
    await writeFile(iconSvg, svg)
    await writeFile(note, '\n\nHello ![s](icon.svg) world\n\n<div align="center">\n<img src="icon.svg" width="80" alt="icon">\n</div>\n')

    const app = await launch()
    // Open folder + note so assets/ storage beside the note is active and SVG renders inline + inside HtmlCard.
    await openPath(app, root)
    await openPath(app, note)
    await app.waitFor('id:inline-picture')
    await app.waitFor('id:html-card')

    // Paste BMP in Rich Mode -> saved as .bmp without format conversion and rendered as picture.
    // NSH's macOS AppKit test pasteboard maps PNG/JPEG/GIF for `files`, while `uris` exercises `public.file-url` there.
    const bmpPaste = process.platform === 'macos' ? { uris: [pathToFileURL(clipBmp).href] } : { files: [clipBmp] }
    await app.paste('id:rich', bmpPaste)
    await app.waitUntil(() => app.shows('id:picture') || app.shows('id:picture-pending'))
    expect(await readFile(join(root, 'assets', 'clip.bmp'))).toEqual(Buffer.from(bmp))

    // Switch to Source Code Mode (`Mod+/`), paste screenshot bytes + BMP/SVG file URIs directly into `<Editor testID="source">`.
    await app.keyboard.press('mod+/')
    await app.waitFor('id:source')
    if (process.platform === 'macos') {
      await app.paste('id:source', { files: [shotPng] })
      await app.waitUntil(() => /!\[\]\(assets\/(?:shot|image)\.png\)/.test(app.value('id:source') ?? ''))
      await app.paste('id:source', { uris: [pathToFileURL(clipBmp).href] })
    } else {
      await app.paste('id:source', { files: [clipBmp] })
    }
    await app.waitUntil(() => ((app.value('id:source') ?? '').match(/assets\/clip\.bmp/g)?.length ?? 0) >= 2)
    await app.paste('id:source', { uris: [pathToFileURL(iconSvg).href] })
    await app.waitUntil(() => (app.value('id:source') ?? '').includes('![](assets/icon.svg)'))
    expect(await readFile(join(root, 'assets', 'icon.svg'), 'utf8')).toBe(svg)
  }), 30000)

test('#183 .svgz/.dib/.apng/.ico paste/render cleanly, and missing-OS-codec vs missing-file badges render calmly in PictureView & HtmlCard without retry loops', () =>
  inFolder(async root => {
    const dib = (() => {
      const row = 12, pix = row * 3, buf = new Uint8Array(54 + pix), dv = new DataView(buf.buffer)
      buf[0] = 0x42; buf[1] = 0x4d
      dv.setUint32(2, buf.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true)
      dv.setInt32(18, 4, true); dv.setInt32(22, 3, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true)
      dv.setUint32(34, pix, true); buf.fill(0x55, 54)
      return buf
    })()
    const svgz = new Uint8Array(gzipSync(new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" viewBox="0 0 80 40">' +
      '<rect width="80" height="40" rx="6" fill="#1b365d"/></svg>')))
    const apng = solidApng(24, 24, 2)
    const ico = solidIco([{ kind: 'dib', w: 32, h: 32 }, { kind: 'png', png: new Uint8Array(solidPng(64, 64)), dirW: 64, dirH: 64 }])
    const heic = makeIsoImage('heic', ['mif1', 'heic'], { width: 1200, height: 800, irot: 1 })
    const avif = makeIsoImage('avif', ['avif', 'mif1'], { width: 640, height: 480 })

    const dibPath = join(root, 'win.dib'), svgzPath = join(root, 'vec.svgz'), apngPath = join(root, 'anim.apng')
    const icoPath = join(root, 'fav.ico'), heicPath = join(root, 'apple.heic'), avifPath = join(root, 'inline.avif')
    const note = join(root, 'formats.md')
    await writeFile(dibPath, dib)
    await writeFile(svgzPath, svgz)
    await writeFile(apngPath, apng)
    await writeFile(icoPath, ico)
    await writeFile(heicPath, heic)
    await writeFile(avifPath, avif)
    await writeFile(note, [
      '![矢量](vec.svgz)',
      '![苹果照片](apple.heic)',
      '![缺失](missing.heic)',
      '行内 ![现代图](inline.avif) 文字',
      '<div align="center">\n<img src="apple.heic" alt="HTML照片">\n</div>',
    ].join('\n\n') + '\n')

    const app = await launch()
    // Headless test engine stubs local image errors; on native hosts, header-only heic/avif & missing file fire real onError.
    const stubbed = await taken(app.failImages('*apple.heic*'))
    if (stubbed) {
      await taken(app.failImages('*missing.heic*'))
      await taken(app.failImages('*inline.avif*'))
    }
    await openPath(app, root)
    await openPath(app, note)

    // Valid local .svgz renders cleanly as a picture; header-only .heic/.avif & missing.heic transition cleanly to badges.
    await app.waitUntil(() => app.shows('id:picture') || app.shows('id:picture-pending'))
    await app.waitUntil(() => app.texts().includes('苹果照片 · 当前系统缺少 HEIC 解码器'))
    await app.waitUntil(() => app.texts().includes('缺失 · 图片文件不存在'))
    await app.waitUntil(() => app.texts().includes('▧ HTML照片 · 当前系统缺少 HEIC 解码器'))
    await app.waitFor('id:inline-picture-badge')
    await app.waitUntil(() => app.texts().includes('现代图 · 当前系统缺少 AVIF 解码器'))

    // Click-to-edit Markdown source remains intact on the missing-codec badge.
    await app.press('id:picture-badge >> nth=0')
    await app.waitFor('id:picture-source')
    expect(app.value('id:picture-source')).toBe('![苹果照片](apple.heic)')
    await app.keyboard.press('escape')
    await app.waitFor('id:picture-source', { state: 'gone' })

    // Source Mode file URI pastes preserve .dib (as .bmp), .svgz, .apng, and .ico bytes 1:1.
    await app.keyboard.press('mod+/')
    await app.waitFor('id:source')
    for (const file of [dibPath, svgzPath, apngPath, icoPath]) {
      await app.paste('id:source', { uris: [pathToFileURL(file).href] })
    }
    await app.waitUntil(() => {
      const val = app.value('id:source') ?? ''
      return val.includes('assets/win.bmp') && val.includes('assets/vec.svgz') &&
        val.includes('assets/anim.apng') && val.includes('assets/fav.ico')
    })
    expect(await readFile(join(root, 'assets', 'win.bmp'))).toEqual(Buffer.from(dib))
    expect(await readFile(join(root, 'assets', 'vec.svgz'))).toEqual(Buffer.from(svgz))
    expect(await readFile(join(root, 'assets', 'anim.apng'))).toEqual(Buffer.from(apng))
    expect(await readFile(join(root, 'assets', 'fav.ico'))).toEqual(Buffer.from(ico))

    // Verify English locale renders localized missing-codec and missing-file reasons cleanly.
    const enApp = await launch({ locale: 'en-US' })
    const enStubbed = await taken(enApp.failImages('*apple.heic*'))
    if (enStubbed) {
      await taken(enApp.failImages('*missing.heic*'))
      await taken(enApp.failImages('*inline.avif*'))
    }
    await openPath(enApp, note)
    await enApp.waitUntil(() => enApp.texts().includes('苹果照片 · System HEIC decoder unavailable'))
    await enApp.waitUntil(() => enApp.texts().includes('缺失 · Picture file not found'))
    await enApp.waitUntil(() => enApp.texts().includes('现代图 · System AVIF decoder unavailable'))
    await enApp.waitUntil(() => enApp.texts().includes('▧ HTML照片 · System HEIC decoder unavailable'))

    // Native OffscreenCanvas export degrades gracefully on undecodable HEIC/AVIF while keeping .svgz/.dib/.apng intact.
    await writeFile(note, [
      '![矢量](vec.svgz)',
      '![位图](win.dib)',
      '![动图](anim.apng)',
      '![苹果照片](apple.heic)',
      '![现代图](inline.avif)',
    ].join('\n\n') + '\n')
    const opts: NonNullable<Parameters<typeof open>[1]> = { width: 640, height: 360, locale: 'zh-CN', localeSettings: { languages: ['zh-CN'] } }
    let native = false
    const exp = await open('./export-app.tsx', { ...opts, modules: { nsh: {} } }).catch(e => {
      if ((e as { code?: string })?.code !== 'ERR_NSH_TEST_UNSUPPORTED') throw e
      native = true; return open('./export-app.tsx', opts)
    })
    const st = () => exp.texts().find(text => /^(?:working|done|unavailable|error)/.test(text)) ?? ''
    await exp.type('id:folder', root)
    await exp.press('id:run')
    await exp.waitUntil(() => /^(?:done|unavailable|error)/.test(st()), { timeout: 60000 })
    if (native) {
      expect(st()).toMatch(/^done /)
      const res = JSON.parse(st().slice(5))
      expect(res.pdf.pages).toBeGreaterThanOrEqual(1)
      expect(res.pdf.skipped).toBe(2) // undecodable apple.heic + inline.avif skipped gracefully
      expect(res.pdf.embedded).toEqual(['image/apng', 'image/bmp', 'image/svg+xml'])
      expect(res.png.skipped).toBe(2)
      expect(res.png.embedded).toEqual(['image/apng', 'image/bmp', 'image/svg+xml'])
      const pdfBytes = new Uint8Array(await readFile(join(root, 'formats.pdf')))
      expect(latin(pdfBytes).startsWith('%PDF-1.4\n')).toBe(true)
      const pngInfo = readPng(new Uint8Array(await readFile(join(root, 'formats.png'))))
      expect(pngInfo.width).toBe(1560)
    }
  }), 90000)

test('a picture from the web loads only while Preferences allow it, and a blocked one is a badge with its address',
  async () => {
  const app = await launch({ storage: { preferences: JSON.stringify({ remoteImages: false }) } })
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
  await app.press('id:prefs-images')
  await app.waitFor('id:remote-images')
  expect(app.accessibility('id:remote-images')?.checked).toBe('false')
  await app.press('id:remote-images')
  await app.keyboard.press('escape')
  await app.waitFor('id:preferences', { state: 'gone' })
  if (stubbed) await app.waitUntil(() => app.texts().includes('山 · 图片无法加载'))
  expect(await source(app)).toBe(`前文\n\n![山](${url})\n\n后文`)
}, 30000)

test('a press on a picture expands its Markdown bar in flow directly above it to type over', async () => {
  const app = await launch({ storage: { preferences: JSON.stringify({ remoteImages: false }) } })
  const url = 'https://example.invalid/hill.webp'
  await app.paste('id:rich', { text: `前文\n\n![山](${url})\n\n后文` })
  await app.waitFor('id:picture-badge')
  const before = box(app, 'picture-badge'), above = app.layout('text:前文')!
  await app.press('id:picture-badge')
  await app.waitFor('id:picture-source')
  expect(app.value('id:picture-source')).toBe(`![山](${url})`)
  await app.waitUntil(() => box(app, 'picture-badge').y > before.y + 30)
  const card = box(app, 'picture-card'), badge = box(app, 'picture-badge')
  expect([badge.x, badge.height]).toEqual([before.x, before.height])
  expect(badge.y).toBeGreaterThan(before.y)
  expect(card.y + card.height).toBeLessThanOrEqual(badge.y + 1)
  expect(card.y).toBeGreaterThanOrEqual(above.y + above.height - 1)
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

// A desensitized note with every kind of block an export draws, long enough for more than one page.
const showcase = ['---\ntitle: 季度笔记 Quarterly Notes\nsubtitle: 排版与导出回归测试\nauthor: TypeDown\ndate: 2026-12-27\ncategory: Report\ntags: [Markdown, Print]\n---',
  '# 季度笔记 Quarterly Notes',
  '这是一份**中英混排**的示例：*Typography*、==自然水彩高亮== 与 `code`，行内公式 $A = \\pi r^2$，以及行内贴纸 ![sticker](sticker.png) 效果。',
  '> [!NOTE]\n> 备注信息：支持五种 GitHub 风格提示块与平滑圆角纸感。',
  '> [!TIP]\n> 提示信息。\n>\n> > 支持在提示块内嵌套普通引用。',
  '> [!IMPORTANT]\n> 重要说明。',
  '> [!WARNING] 先备份\n>\n> 操作前请先备份数据（支持 Hugo/Goldmark 空 `>` 分隔）。',
  '> [!CAUTION]\n> 谨慎操作。',
  '居中展示的一行段落。\n{.align-center}',
  '右对齐署名。\n{.align-right}',
  '这是一段两端对齐的长段落，包含足够多的中英文混排内容，用来检验 Canvas2D 在 PDF 与 PNG 导出中对英文单词空格与汉字字距的自然分配效果。\n{.align-justify}',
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
    await writeFile(join(root, 'sticker.png'), solidPng(64, 64))
    await writeFile(join(root, 'doc.md'), showcase)
    await writeFile(join(root, 'long.md'), Array.from({ length: 700 }, (_, i) =>
      `第 ${i + 1} 段 Paragraph ${i + 1} of a very long note.`).join('\n\n'))
    // A native target refuses stand-ins for its modules: only there is there a canvas that draws.
    const options: NonNullable<Parameters<typeof open>[1]> = { width: 640, height: 360, locale: 'zh-CN', localeSettings: { languages: ['zh-CN'] } }
    let native = false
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
      expect((await readdir(root)).sort()).toEqual(['doc.md', 'long.md', 'sticker.png'])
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
    const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1])
    const count = Number(/^xref\n0 (\d+)\n/.exec(text.slice(xref))?.[1])
    expect(count).toBe(4 + 3 * result.pdf.pages + 6 + text.split('/Subtype /Link').length - 1)
    const offsets = text.slice(xref).split('\n').slice(3, 2 + count).map(line => Number(line.slice(0, 10)))
    expect(offsets.every((at, i) => text.startsWith(`${i + 1} 0 obj\n`, at))).toBe(true)
    expect(text).toContain(`/Type /Pages /Kids [`)
    expect(text).toContain(`/Count ${result.pdf.pages} >>`)
    expect(text.match(/\/Subtype \/Image \/Width 1190 \/Height 1684 /g)?.length).toBe(result.pdf.pages)
    expect(text).toContain('/Title (doc) /Creator (TypeDown)')
    // Higher PDF resolution (216 DPI = 3x) renders sharper 1785 x 2526 images while preserving A4 MediaBox, and Letter sets 612 x 792.
    const pdf216 = latin(new Uint8Array(await readFile(join(root, 'doc-216.pdf'))))
    expect(pdf216.match(/\/Subtype \/Image \/Width 1785 \/Height 2526 /g)?.length).toBe(result.pdf216.pages)
    expect(pdf216).toContain('/MediaBox [0 0 595 842]')
    const pdfLetter = latin(new Uint8Array(await readFile(join(root, 'doc-letter.pdf'))))
    expect(pdfLetter).toContain('/MediaBox [0 0 612 792]')
    expect(pdfLetter.match(/\/Subtype \/Image \/Width 1224 \/Height 1584 /g)?.length).toBe(result.pdfLetter.pages)
    // What the pages say goes with them, in a face that is never drawn.
    expect(text).toContain('/Subtype /Type0 /BaseFont /TypeDownText')
    expect(text.split('/Font << /F ').length - 1).toBe(result.pdf.pages)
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
    // Each of the five templates (including Report) draws the same note as PDF pages and as a long picture of its own sheet.
    const sizes: Record<string, number[]> = {}
    for (const id of templateIds) { const one = result.templates[id]
      expect(one.pdf).toMatchObject({ truncated: false, omitted: 0 })
      expect(one.pdf.pages).toBeGreaterThan(id === 'report' ? 2 : 1)
      const file = latin(new Uint8Array(await readFile(join(root, `doc-${id}.pdf`))))
      expect(file.startsWith('%PDF-1.4\n') && file.endsWith('%%EOF\n')).toBe(true)
      expect(file).toContain(`/Count ${one.pdf.pages} >>`)
      const picture = readPng(new Uint8Array(await readFile(join(root, `doc-${id}.png`))))
      expect([picture.width, one.png.truncated, one.png.omitted]).toEqual([id === 'tech' ? 1720 : 1560, false, 0])
      expect(picture.height).toBe(one.png.height)
      expect(picture.data.length).toBeGreaterThan(20000)
      sizes[id] = [picture.height, picture.data.length] }
    expect(sizes.social[0]).toBeGreaterThan(sizes.editorial[0])
    expect(sizes.social[1]).toBeGreaterThan(sizes.minimal[1])
    // Native Canvas2D 3:4 Social Cards PNGs (parchment & pine dark palette) render exact 1242 x 1660 cards.
    for (const [key, stem] of [['cards', 'doc-cards'], ['cardsPine', 'doc-cards-pine']] as const) {
      const cards = result[key]
      expect(cards).toMatchObject({ width: 1242, height: 1660, truncated: false, omitted: 0 })
      expect(cards.pages).toBeGreaterThan(1)
      expect(cards.progressCount).toBe(cards.pages)
      for (const file of cardPaths(join(root, stem + '.png'), cards.pages)) {
        const card = readPng(new Uint8Array(await readFile(file)))
        expect([card.width, card.height]).toEqual([1242, 1660])
        expect(card.data.length).toBeGreaterThan(10000)
      }
    }
  }), 300000)
