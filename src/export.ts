import { Buffer } from 'buffer'; import type { RichNodeJSON as Node } from 'nsh/base'
import { bodyFont, headingFont, monoFont, prefs, t, type ExportDpi, type ExportLongScale,
  type ExportPageSize } from './commands'; import { cssFamily } from './fonts'
import { DIAGRAMS_PER_DOCUMENT, renderMermaidSvg } from './diagram'
import { basename, exportStamp, pickSave, saveFile } from './disk'
import { count } from './analysis'
import { BLOCK_LIMIT, codeColors, codeInk, languageLabel, tokenize, type Kind } from './highlight'
import { htmlNodes, parseHtml } from './html'
import { HTML } from './syntax'; import { createDocument } from './markdown'; import { renderMathSvg } from './math'
import { breaksLines } from './breaks'; import { noteContent } from './notes'
import { depths, hasToc, titlesOf } from './toc'
import { buildPdfAsync } from './pdf'
import { Cancelled, colophonOf, drawLong, drawPages, localPictures, prepareAssets, printOf, releaseAssets, skinOf,
  yieldTurn, type Assets } from './pages'; import type { Look, TemplateId } from './themes'
import type { Tab } from './workspace'
// Exports are made from a snapshot of the document, in a copy of their own: what is edited meanwhile stays out,
// and the open document keeps its caret, its selection and its history. Nothing is fetched while exporting:
// local pictures are read only when the person chose to carry them, and a picture on the web stays its words.
export type Format = 'pdf' | 'png' | 'html' | 'txt'
// `template` asks which of the four templates a PDF, long picture or page is made in; no answer ends the export, and
// without it the Editorial template is used.
export type Asking = { overwrite: (path: string) => Promise<boolean>; near?: string
  embed?: (count: number) => Promise<boolean | undefined>; busy?: (text: string, cancel?: () => void) => void
  clearBusy?: () => void; dark?: boolean; dpi?: ExportDpi; pageSize?: ExportPageSize; longScale?: ExportLongScale
  headerFooter?: boolean; template?: (format: 'pdf' | 'png' | 'html') => Promise<TemplateId | undefined> }
// A string for CSS that is safe inside a style element: the characters that could close it or start an entity are
// written as escapes.
const cssString = (value: string) => '"' + value.replace(/[\\"]/g, c => '\\' + c).replace(/[\r\n\f]/g, ' ')
  .replace(/[<>&]/g, c => '\\' + c.charCodeAt(0).toString(16) + ' ') + '"'
// The style of a page for one template. Every color is written out: nothing here is a variable, so the page reads the
// same in any program that opens it. Editorial and Tech Spec print with a running header and `page / pages` in the
// margin, in the browsers that draw page margin boxes.
function stylesheet(id: TemplateId, title: string, pageSize: ExportPageSize = 'a4', headerFooter = true) {
  // The faces Preferences chose; headings are in the heading face, which is the body's unless chosen otherwise.
  const sansCss = cssFamily(bodyFont()), serifCss = cssFamily(headingFont()), monoCss = cssFamily(monoFont())
  const k = skinOf(id, 'png'), social = id === 'social', tech = id === 'tech', minimal = id === 'minimal'
  const width = tech ? '58em' : social ? '40em' : '46em', size = tech ? 15 : social ? 17 : 16
  const heads = `font-family:${serifCss};`
  const tokens = Object.keys(codeColors).map(kind => `.tk-${kind}{color:${codeInk(kind as Kind, k.look)}` +
    `${kind === 'comment' ? ';font-style:italic' : ''}}`).join('')
  const rule = k.h1 === 'accent' ? `h1{border-bottom:2px solid ${k.accent};padding-bottom:.3em}` +
    `h2{border-bottom:1px solid ` +
    `${k.border};padding-bottom:.3em}` : `h1,h2{border-bottom:1px solid ${k.border};padding-bottom:.3em}` +
    (k.h1 === 'tab' ? `h1{position:relative}h1::after{content:"";position:absolute;left:0;bottom:-1px;width:3.4em;` +
      `height:2px;background:${k.accent}}` : '')
  const label = k.badge === 'pill' ? `pre[data-language]{padding-top:2.6em}pre[data-language]::before{content:` +
    `attr(data-language);position:absolute;top:.7em;left:1em;background:${k.accent};color:#fff;border-radius:99px;` +
    `padding:.1em .75em;font:600 11px/1.6 ${sansCss}}` : `pre[data-language]{padding-top:2em}` +
    `pre[data-language]::before` +
    `{content:attr(data-language);position:absolute;top:.5em;right:.9em;font:12px/1.4 sans-serif;color:${k.muted}}`
  const card = social ? `main{background:${k.paper};padding:3.4em 3em 2em;border-radius:22px;box-shadow:0 1px 0 ` +
    `rgba(120,100,60,.22),0 22px 44px -14px rgba(70,50,20,.32),0 3px 8px rgba(70,50,20,.1)}.colophon{margin-top:3em;` +
    `padding-top:1em;border-top:1px solid ${k.border};text-align:center;color:${k.muted};font-size:.8em}` : ''
  const ground = social ? 'background:radial-gradient(rgba(110,84,40,.10) 1px,transparent 1.2px) 0 0/9px 9px,' +
    'radial-gradient(rgba(110,84,40,.07) 1px,transparent 1.2px) 4px 5px/13px 13px,#E6DCC6;' : `background:${k.paper};`
  const margins = headerFooter && (id === 'editorial' || tech) ? `@page{@top-center{content:${cssString(title)};` +
    `font:11px ${serifCss};color:${k.muted}}@bottom-center{content:counter(page) " / " ` +
    `counter(pages);font:11px ${sansCss};color:${k.muted}}}` +
    (id === 'editorial' ? '@page:first{@top-center{content:none}}' : '') : ''
  const base = ':root{color-scheme:light}' + `body{margin:0 auto;max-width:${width};` +
    `padding:${social ? '3em 1em' : '3em 1.5em'};` +
    `${ground}color:${k.ink};font:${size}px/${k.lh} ${sansCss};overflow-wrap:anywhere}` +
    `h1,h2,h3,h4,h5,h6{color:${k.head};` +
    `${heads}line-height:1.3}${rule}h6{color:${k.muted}}a{color:${k.link}}img{max-width:100%}code,pre{font-family:` +
    `${monoCss}}:not(pre)>code{background:${k.chip};border-radius:4px;padding:.1em .3em;font-size:.9em}` +
    `pre{position:relative;` +
    `background:${k.fill ?? 'none'};${k.outline ? `border:1px solid ${k.border};` : ''}border-radius:8px;` +
    `padding:1em 1.2em;` +
    `white-space:pre-wrap;color:${k.text}}${label}blockquote{margin:1em 0;padding-left:1em;border-left:3px solid ` +
    `${minimal ? k.ink : k.accent};color:${k.quiet}}table{border-collapse:collapse${tech ? ';width:100%' : ''}}td,th{` +
    `padding:${tech ? '.3em .6em' : '.4em .7em'};border:1px solid ${k.border}}th{background:${k.th};${minimal ?
    `border-bottom:2px solid ${k.ink};` : ''}${tech ? `color:${k.head};` +
    `` : ''}}mark{background:${k.marker};border-radius:3px}` +
    `hr{border:0;border-top:1px solid ${k.rule};margin:2em 0}figure{margin:1.4em 0;text-align:center}figure svg{` +
    `max-width:100%;height:auto}.math-display{margin:1em 0;text-align:center;overflow-x:auto}` +
    `.math svg{display:inline}` +
    `ul.tasks{list-style:none;padding-left:1.2em}ul.tasks input{margin:0 .5em 0 -1.3em}sup.fn{line-height:0}sup.fn a{` +
    `text-decoration:none}.footnote{margin:.3em 0;font-size:.9em;color:${k.quiet}}.footnote.first{margin-top:2em;` +
    `padding-top:1em;border-top:1px solid ${k.border}}.footnote b{color:${k.ink};margin-right:.4em}.footnote .back{` +
    `margin-left:.4em}.toc{margin:1em 0}.toc a{display:block;text-decoration:none}pre.frontmatter{font-size:.85em}.missing{color:${k.muted};font-style:italic}.failed{color:` +
    `${k.warning}}${card}${tokens}`
  // Ink is spared where the template says so; the others keep their tints on paper.
  const print = `@media print{html{-webkit-print-color-adjust:${minimal ? 'economy' : 'exact'};print-color-adjust:` +
    `${minimal ? 'economy' : 'exact'}}body{max-width:none;padding:0;background:${social ? '#E6DCC6' : '#fff'}}` +
    `${social ? 'body{padding:1em}main{box-shadow:none}' : ''}a{color:inherit}h1,h2,h3{break-after:avoid}` +
    'tr,img,figure,pre{break-inside:avoid} }'
  return `@page { size: ${pageSize === 'letter' ? 'letter' : 'A4'}; margin: 18mm } ${margins}${base}${print}`
}
const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
const escape = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const tags: Record<string, string> = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', highlight: 'mark',
  code: 'code' }
// A pair of HTML tags in a line is exported as its element when it is one of these, with no attribute but a
// title; any other is written out as the text it was.
const plain = /^(abbr|b|cite|code|del|dfn|em|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|u|var)$/
function open(mark: { type: string; attrs?: Record<string, unknown> }) {
  if (mark.type === HTML) { const raw = String(mark.attrs?.open ?? ''), tag = String(mark.attrs?.tag ?? '')
    if (!plain.test(tag)) return escape(raw)
    const title = /\stitle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(raw)
    return `<${tag}${title ? ` title="${escape((title[1] ?? title[2]).replace(/&(?:amp|quot|lt|gt|#39);/g, c =>
      ({ '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&#39;': "'" })[c]!))}"` : ''}>` }
  if (mark.type !== 'link') return tags[mark.type] ? `<${tags[mark.type]}>` : ''
  const href = String(mark.attrs?.href ?? '')
  return /^(?:https?:|mailto:|#)/i.test(href) ? `<a href="${escape(href)}" rel="noopener noreferrer">` : '<a>'
}
const close = (mark: { type: string; attrs?: Record<string, unknown> }) => mark.type === HTML ?
  plain.test(String(mark.attrs?.tag ?? '')) ? `</${String(mark.attrs?.tag)}>` :
    escape(String(mark.attrs?.close ?? '')) :
  mark.type === 'link' ? '</a>' : tags[mark.type] ? `</${tags[mark.type]}>` : ''
type HtmlAssets = { images: Assets['images']; diagrams: number; look: Look; ink: string; muted: string }
// The body of a page as HTML of its own: marks nest as the editor nests them, code is colored by the same
// scanner, a diagram is its drawing and a formula its picture, both as SVG in the page.
function html(nodes: Node[], assets: HtmlAssets): string { let notes = 0, at = 0
  // Only a page with a table of contents gives its headings names to be linked by.
  const titles = hasToc(nodes) ? titlesOf(nodes) : undefined
  function inline(content: Node[] = []) { let out = ''; const active: Node['marks'] & {} = []
    for (const n of content) { const marks = n.text != null || n.type === 'mathInline' || n.type === 'footnoteRef' ?
      n.marks ?? [] : []
      let keep = 0; while (keep < active.length && keep < marks.length &&
        JSON.stringify(active[keep]) === JSON.stringify(marks[keep])) keep++
      while (active.length > keep) out += close(active.pop()!)
      for (const mark of marks.slice(keep)) { out += open(mark); active.push(mark) }
      if (n.text != null) out += escape(n.text)
      else if (n.type === 'hardBreak') out += '<br>'
      else if (n.type === 'mathInline') out += formula(String(n.attrs?.tex ?? ''), false)
      else if (n.type === 'image') out += picture(n)
      else if (n.type === 'footnoteRef') { const label = escape(String(n.attrs?.label ?? ''))
        out += `<sup class="fn"><a href="#fn-${label}" id="fnref-${label}">${label}</a></sup>` } }
    while (active.length) out += close(active.pop()!); return out }
  function picture(n: Node) { const src = String(n.attrs?.src ?? ''), alt = String(n.attrs?.alt ?? '')
    const pic = assets.images.get(src); if (!pic) return escape(alt)
    return `<img alt="${escape(alt)}" src="data:${pic.mime};base64,${Buffer.from(pic.bytes).toString('base64')}">` }
  function formula(tex: string, display: boolean) {
    const drawn = renderMathSvg(tex, display, { ink: assets.ink, muted: assets.muted }, display ? 18 : 16)
    if (!drawn.ok) return `<code class="failed" title="${escape(drawn.error)}">${escape(display ? `$$${tex}$$` :
      `$${tex}$`)}</code>`
    const svg = drawn.svg.replace('<svg ', `<svg style="vertical-align:${display ? 'middle' :
      `${-(drawn.height - drawn.baseline).toFixed(2)}px`}" `)
    return display ? `<div class="math-display">${svg}</div>` : `<span class="math">${svg}</span>` }
  function code(text: string, language: unknown, kind = '') {
    const lang = String(language ?? ''), label = lang ? ` data-language="${escape(languageLabel(lang))}"` : ''
    let body = '', at = 0; for (const [from, to, kind] of text.length <= BLOCK_LIMIT ? tokenize(text, lang) : []) {
      body += escape(text.slice(at, from)) + `<span class="tk-${kind}">${escape(text.slice(from, to))}</span>`
      at = to }; body += escape(text.slice(at))
    return `<pre${kind ? ` class="${kind}"` : ''}${label}><code${lang ? ` class="language-${escape(lang)}"` : ''}>` +
      `${body}</code></pre>` }
  function block(n: Node): string { const inner = () => (n.content ?? []).map(block).join('')
    const align = n.attrs?.textAlign ? ` style="text-align:${escape(String(n.attrs.textAlign))}"` : ''
    switch (n.type) {
      case 'paragraph': return `<p${align}>${inline(n.content) || '<br>'}</p>`
      case 'heading': { const level = Math.min(6, Math.max(1, Number(n.attrs?.level) || 1))
        const id = titles && titlesOf([n]).length ? ` id="h-${++at}"` : ''
        return `<h${level}${id}${align}>${inline(n.content)}</h${level}>` }
      case 'toc': { const deep = depths(titles ?? [])
        return `<nav class="toc">${titles!.map((h, i) => `<a href="#h-${i + 1}" style="margin-left:${deep[i] * 1.4}em">` +
          `${escape(h.title)}</a>`).join('')}</nav>` }
      case 'blockquote': return `<blockquote>${inner()}</blockquote>`
      case 'bulletList': return `<ul>${inner()}</ul>`
      case 'orderedList': { const start = Number(n.attrs?.start ?? 1)
        return `<ol${start !== 1 ? ` start="${start}"` : ''}>${inner()}</ol>` }
      case 'taskList': return `<ul class="tasks">${inner()}</ul>`
      case 'listItem': return `<li>${inner()}</li>`
      case 'taskItem': return `<li><input type="checkbox" disabled${n.attrs?.checked ? ' checked' : ''}>${inner()}</li>`
      case 'codeBlock': return code((n.content ?? []).map(c => c.text ?? '').join(''), n.attrs?.language)
      case 'horizontalRule': return '<hr>'
      case 'table': return `<table>${inner()}</table>`
      case 'tableRow': return `<tr>${inner()}</tr>`
      case 'tableHeader': case 'tableCell': { const tag = n.type === 'tableHeader' ? 'th' : 'td'
        const span = ['colspan', 'rowspan'].map(k => Number(n.attrs?.[k] ?? 1) > 1 ? ` ${k}="${n.attrs![k]}"` : '')
        return `<${tag}${span.join('')}${align}>${inner()}</${tag}>` }
      case 'mathBlock': return formula(String(n.attrs?.tex ?? ''), true)
      case 'diagram': { const source = String(n.attrs?.source ?? ''), id = assets.diagrams++
        const drawn = id < DIAGRAMS_PER_DOCUMENT ? renderMermaidSvg(source, assets.look, `d${id}-`) : undefined
        return drawn?.ok ? `<figure class="diagram">${drawn.svg}</figure>` :
          code(source, n.attrs?.language || 'mermaid') }
      case 'image': return `<p>${picture(n)}</p>`
      // A note is a row led by its label, whose arrow goes back to where it is referenced; metadata is its source.
      case 'footnoteDef': { const label = escape(String(n.attrs?.label ?? ''))
        const text = inline(noteContent(String(n.attrs?.text ?? '')))
        return `<div class="footnote${!nodes.includes(n) || notes++ ? '' : ' first'}" id="fn-${label}">` +
          `<b>${label}.</b>${text}<a class="back" href="#fnref-${label}">↩</a></div>` }
      case 'frontmatter': { const source = String(n.attrs?.source ?? '')
        return code(source, n.attrs?.format || (source.startsWith('+++') ? 'toml' : 'yaml'), 'frontmatter') }
      default: return n.content ? inner() : n.text != null ? escape(n.text) : '' }
  } return nodes.map(block).join('')
}
// The document as a page that opens anywhere offline: nothing in it loads, runs or sends. The template is marked on the
// page (\`data-template\`), and sets its paper, rules, tables and code; a social card carries its colophon below.
export function renderHtml(nodes: Node[], title: string, images: Assets['images'] = new Map(),
  template: TemplateId = 'editorial', pageSize: ExportPageSize = 'a4', headerFooter = true) {
  const k = skinOf(template, 'png'), mark = escape(template)
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="generator" content="TypeDown">' +
    `<meta name="typedown-template" content="${mark}">` +
    `<title>${title.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)}</title>` +
    `<style>${stylesheet(template, title, pageSize, headerFooter)}</style>`
  const body = html(nodes, { images, diagrams: 0, look: k.look, ink: k.ink, muted: k.muted })
  const colophon = template === 'social' ?
    `<footer class="colophon">${escape(colophonOf(title, wordsOf(nodes)))}</footer>` : ''
  return `<!doctype html><html data-template="${mark}"><head>${head}</head><body class="tpl-${mark}"><main>${body}` +
    `${colophon}</main></body></html>`
}
// The words of a document as the editor counts them: what a colophon says of its length.
const wordsOf = (nodes: Node[]) => count(renderText(nodes.filter(n => n.type !== 'toc'))).words
// The words of the document: one line a paragraph, a table row with its cells between tabs, code and formulas
// as their source, a picture as its description.
export function renderText(nodes: Node[]) { const lines: string[] = []
  const contents = () => { const list = titlesOf(nodes), deep = depths(list)
    lines.push(...list.map((h, i) => '  '.repeat(deep[i]) + h.title)) }
  const inline = (content: Node[] = []) => content.map(n => n.text ?? (n.type === 'hardBreak' ? '\n' :
    n.type === 'mathInline' ? `$${String(n.attrs?.tex ?? '')}$` : n.type === 'image' ? String(n.attrs?.alt ?? '') :
    n.type === 'footnoteRef' ? `[^${String(n.attrs?.label ?? '')}]` : '')).join('').replace(/[ \t]+$/gm, '')
  const cell = (n: Node) => (n.content ?? []).map(p => inline(p.content).replace(/\n/g, ' ')).join(' ')
  function block(n: Node) { switch (n.type) {
    case 'paragraph': case 'heading': return void lines.push(inline(n.content))
    case 'codeBlock': return void lines.push((n.content ?? []).map(c => c.text ?? '').join(''))
    case 'diagram': return void lines.push(String(n.attrs?.source ?? ''))
    case 'mathBlock': return void lines.push(`$$\n${String(n.attrs?.tex ?? '')}\n$$`)
    case 'tableRow': return void lines.push((n.content ?? []).map(cell).join('\t'))
    case 'horizontalRule': return
    case 'toc': return contents()
    case 'footnoteDef': return void lines.push(`[^${String(n.attrs?.label ?? '')}]: ${String(n.attrs?.text ?? '')}`)
    case 'frontmatter': return void lines.push(String(n.attrs?.source ?? ''))
    case 'image': return void lines.push(String(n.attrs?.alt ?? ''))
    default: for (const c of n.content ?? []) block(c) } }
  for (const n of nodes) block(n); return lines.join('\n')
}
// The nodes of a snapshot, read in a copy of their own that is let go at once.
export function snapshotNodes(source: string, path = ''): Node[] {
  const copy = createDocument(source, path, true)
  try { return statics(copy.editor.doc.content ?? [], raw => copy.picture(raw)) } finally { copy.dispose() }
}
// Where Return writes a line break, a single one in the file is a line of the page, and so it is of what is exported.
const broken = (content: Node[]) => content.flatMap(n => !n.text?.includes('\n') ? [n] : n.text.split('\n').flatMap(
  (text, i): Node[] => [...i ? [{ type: 'hardBreak' }] : [], ...text ? [{ ...n, text }] : []]))
// A block of HTML becomes the blocks it draws, so every format writes it as it shows, and nothing of it runs.
function statics(nodes: Node[], picture: (src: string) => Record<string, unknown>): Node[] {
  return nodes.flatMap(n => n.type === 'htmlBlock' ? htmlNodes(parseHtml(String(n.attrs?.source ?? '')), picture) :
    !n.content ? [n] : [{ ...n, content: n.type === 'paragraph' && breaksLines() ? broken(n.content) :
      statics(n.content, picture) }])
}
const labels: Record<Format, [string, string]> = { pdf: ['PDF', 'PDF'], png: ['长图', 'long image'],
  html: ['HTML', 'HTML'], txt: ['纯文本', 'plain text'] }
// Exports the document the tab shows. A closed tab, an answer of no, or a path that changes its kind ends it
// quietly. The message says what was exported and what was left out.
export async function exportDocument(tab: Tab, format: Format, asking: Asking) {
  if (tab.closed || tab.composing) return
  let cancelled = false
  const alive = () => !tab.closed && !cancelled, stop = () => { cancelled = true }
  const source = tab.snapshot(), base = tab.path(), title = tab.title().replace(/\.[^.]+$/, '')
  // The template comes first, so a person who changes their mind about it has not yet chosen a file.
  const template = format === 'txt' ? undefined : asking.template ? await asking.template(format) : 'editorial'
  if (format !== 'txt' && !template || !alive()) return
  const path = await pickSave(`${title}.${format}`, asking.near, [format]); if (!path || !alive()) return
  if (!path.toLowerCase().endsWith('.' + format)) throw Error(t('请保留导出文件的扩展名', 'Keep the export extension'))
  const expected = await exportStamp(path); if (expected && !await asking.overwrite(path) || !alive()) return
  const nodes = snapshotNodes(source, base), count = format === 'txt' ? 0 : localPictures(nodes).size
  const embed = count && asking.embed ? await asking.embed(count) : false; if (embed == null || !alive()) return
  const p = prefs(), dpi = asking.dpi ?? p.exportDpi, pageSize = asking.pageSize ?? p.exportPageSize
  const longScale = asking.longScale ?? p.exportLongScale, headerFooter = asking.headerFooter ?? p.exportHeaderFooter
  const pdfScale = dpi / 72, svgScale = format === 'pdf' ? Math.ceil(pdfScale) : format === 'png' ? longScale : 1
  const notes: string[] = []; let warn = false, data: Uint8Array
  if (format === 'txt') data = new TextEncoder().encode(renderText(nodes))
  else {
    asking.busy?.(t(`正在导出 ${labels[format][0]}…`, `Exporting ${labels[format][1]}…`), stop)
    await yieldTurn()
    if (!alive()) { asking.clearBusy?.(); return }
    // Only the Editorial template follows the editor onto the night page; the others are always on their own paper.
    const dark = format === 'png' && template === 'editorial' && !!asking.dark
    const kind = format === 'pdf' ? 'pdf' as const : 'png' as const, words = template === 'social' ? wordsOf(nodes) : 0
    const print = format === 'html' ? undefined : printOf(template!, kind, { title, words, dim: dark, pageSize })
    const look = print?.skin.look ?? skinOf(template!, 'png').look
    let assets: Assets | undefined
    try {
      assets = await prepareAssets(nodes, embed, format !== 'html', look, svgScale, alive)
      if (!alive()) throw new Cancelled()
      if (format === 'html') {
        data = new TextEncoder().encode(renderHtml(nodes, title, assets.images, template, pageSize, headerFooter))
      } else if (format === 'png') {
        const drawn = await drawLong(nodes, assets, print!.sheet, dark, print, longScale); data = drawn.bytes
        if (drawn.truncated) { warn = true; notes.push(t('内容过长，长图已截断', 'too long: the picture is cut')) }
        if (drawn.omitted) notes.push(t(`${drawn.omitted} 张图表保留为源码`, `${drawn.omitted} diagrams kept as source`))
      } else {
        const drawn = await drawPages(nodes, assets, alive, print!.sheet, undefined, print, {
          scale: pdfScale, headerFooter,
          onProgress: (done, total) => asking.busy?.(
            t(`正在渲染 PDF（${done} / ${total} 页）…`, `Rendering PDF (${done} / ${total})…`), stop),
        })
        data = await buildPdfAsync(drawn.pictures, { title, width: print!.sheet.width, height: print!.sheet.height },
          drawn.layers, {
            alive,
            onProgress: (done, total) => asking.busy?.(
              t(`正在组装 PDF（${done} / ${total} 页）…`, `Building PDF (${done} / ${total})…`), stop),
          })
        notes.unshift(t(`${drawn.pages} 页`, `${drawn.pages} ${drawn.pages === 1 ? 'page' : 'pages'}`))
        if (drawn.truncated) { warn = true; notes.push(t(`仅导出前 ${drawn.pages} 页`, `first ${drawn.pages} pages only`)) }
        if (drawn.omitted) notes.push(t(`${drawn.omitted} 张图表保留为源码`, `${drawn.omitted} diagrams kept as source`))
      }
      if (assets.skipped) notes.push(t(`${assets.skipped} 张图片未能嵌入`, `${assets.skipped} pictures not embedded`))
    } catch (e) {
      asking.clearBusy?.()
      if (e instanceof Cancelled) return cancelled ? { text: t('已取消导出', 'Export cancelled'), warn: false } : undefined
      throw e
    } finally { if (assets) await releaseAssets(assets) }
  }
  if (!alive()) { asking.clearBusy?.(); return cancelled ? { text: t('已取消导出', 'Export cancelled'), warn: false } : undefined }
  await saveFile(path, data, expected, alive)
  return { text: t('已导出 ', 'Exported ') + basename(path) + (notes.length ? ' · ' + notes.join(' · ') : ''), warn }
} // Documents as one block of text to paste into an assistant. Each fence outlasts the backticks of its file.
export function contextBundle(files: { name: string; text: string }[]) {
  return '# Context Bundle\n\n' + files.map(({ name, text }) => {
    const body = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\s+$/, '')
    const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) ?? []).map(run => run.length + 1)))
    return `## File: ${name}\n${fence}markdown\n${body}\n${fence}\n` }).join('\n')
}
