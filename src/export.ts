import { Buffer } from 'buffer'; import type { RichNodeJSON as Node } from 'nsh/base'
import { t } from './commands'; import { DIAGRAMS_PER_DOCUMENT, renderMermaidSvg } from './diagram'
import { basename, exportStamp, pickSave, saveFile } from './disk'
import { BLOCK_LIMIT, codeColors, languageLabel, tokenize } from './highlight'
import { createDocument } from './markdown'; import { renderMathSvg } from './math'
import { noteContent } from './notes'
import { buildPdf } from './pdf'
import { A4, Cancelled, LONG, drawLong, drawPages, localPictures, prepareAssets, releaseAssets,
  type Assets } from './pages'
import type { Tab } from './workspace'
// Exports are made from a snapshot of the document, in a copy of their own: what is edited meanwhile stays out,
// and the open document keeps its caret, its selection and its history. Nothing is fetched while exporting:
// local pictures are read only when the person chose to carry them, and a picture on the web stays its words.
export type Format = 'pdf' | 'png' | 'html' | 'txt'
export type Asking = { overwrite: (path: string) => Promise<boolean>
  embed?: (count: number) => Promise<boolean | undefined>; busy?: (text: string) => void; dark?: boolean }
const paperCss = ':root{color-scheme:light}body{margin:0 auto;max-width:46em;padding:3em 1.5em;' +
  'background:#FAF9F5;color:#25282D;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",' +
  '"Microsoft YaHei UI","Noto Sans CJK SC",sans-serif;overflow-wrap:anywhere}h1,h2{border-bottom:1px solid #E4E1D8;' +
  'padding-bottom:.3em}h6{color:#676C75}a{color:#3B62A3}img{max-width:100%}code,pre{font-family:Consolas,Menlo,' +
  '"DejaVu Sans Mono",monospace}:not(pre)>code{background:#ECE9E1;border-radius:4px;padding:.1em .3em;' +
  'font-size:.9em}pre{position:relative;background:#F1EFE9;border-radius:8px;padding:1em 1.2em;white-space:pre-wrap;' +
  'color:#33383F}pre[data-language]{padding-top:2em}pre[data-language]::before{content:attr(data-language);' +
  'position:absolute;top:.5em;right:.9em;font:12px/1.4 sans-serif;color:#676C75}blockquote{margin:1em 0;' +
  'padding-left:1em;border-left:3px solid rgba(74,111,165,.5);color:#565B63}table{border-collapse:collapse}' +
  'td,th{padding:.4em .7em;border:1px solid #DDD9CF}th{background:#F1EFE9}mark{background:#F3E4A4;' +
  'border-radius:3px}hr{border:0;border-top:1px solid #D6D2C7;margin:2em 0}figure{margin:1.4em 0;' +
  'text-align:center}figure svg{max-width:100%;height:auto}.math-display{margin:1em 0;text-align:center;' +
  'overflow-x:auto}.math svg{display:inline}ul.tasks{list-style:none;padding-left:1.2em}' +
  'ul.tasks input{margin:0 .5em 0 -1.3em}sup.fn{line-height:0}sup.fn a{text-decoration:none}' +
  '.footnote{margin:.3em 0;font-size:.9em;color:#565B63}.footnote.first{margin-top:2em;padding-top:1em;' +
  'border-top:1px solid #E4E1D8}.footnote b{color:#25282D;margin-right:.4em}.footnote .back{margin-left:.4em}' +
  'pre.frontmatter{font-size:.85em}.missing{color:#676C75;font-style:italic}.failed{color:#B86E12}' +
  Object.entries(codeColors).map(([kind, [light]]) => `.tk-${kind}{color:${light}${kind === 'comment' ?
    ';font-style:italic' : ''}}`).join('')
const style = '@page { size: A4; margin: 18mm } ' + paperCss + '@media print { body{max-width:none;padding:0;' +
  'background:#fff}a{color:inherit}h1,h2,h3{break-after:avoid}tr,img,figure,pre{break-inside:avoid} }'
const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
const escape = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const tags: Record<string, string> = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', highlight: 'mark',
  code: 'code' }
function open(mark: { type: string; attrs?: Record<string, unknown> }) {
  if (mark.type !== 'link') return tags[mark.type] ? `<${tags[mark.type]}>` : ''
  const href = String(mark.attrs?.href ?? '')
  return /^(?:https?:|mailto:|#)/i.test(href) ? `<a href="${escape(href)}" rel="noopener noreferrer">` : '<a>'
}
const close = (mark: { type: string }) => mark.type === 'link' ? '</a>' : tags[mark.type] ? `</${tags[mark.type]}>` : ''
type HtmlAssets = { images: Assets['images']; diagrams: number }
// The body of a page as HTML of its own: marks nest as the editor nests them, code is colored by the same
// scanner, a diagram is its drawing and a formula its picture, both as SVG in the page.
function html(nodes: Node[], assets: HtmlAssets): string { let notes = 0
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
    const drawn = renderMathSvg(tex, display, { ink: '#25282D', muted: '#676C75' }, display ? 18 : 16)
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
      case 'paragraph': return `<p${align}>${inline(n.content)}</p>`
      case 'heading': { const level = Math.min(6, Math.max(1, Number(n.attrs?.level) || 1))
        return `<h${level}${align}>${inline(n.content)}</h${level}>` }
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
        const drawn = id < DIAGRAMS_PER_DOCUMENT ? renderMermaidSvg(source, false, `d${id}-`) : undefined
        return drawn?.ok ? `<figure class="diagram">${drawn.svg}</figure>` :
          code(source, n.attrs?.language || 'mermaid') }
      case 'image': return `<p>${picture(n)}</p>`
      // A note is a row led by its label, whose arrow goes back to where it is referenced; metadata is its source.
      case 'footnoteDef': { const label = escape(String(n.attrs?.label ?? ''))
        const text = inline(noteContent(String(n.attrs?.text ?? '')))
        return `<div class="footnote${notes++ ? '' : ' first'}" id="fn-${label}"><b>${label}.</b>${text}` +
          `<a class="back" href="#fnref-${label}">↩</a></div>` }
      case 'frontmatter': { const source = String(n.attrs?.source ?? '')
        return code(source, n.attrs?.format || (source.startsWith('+++') ? 'toml' : 'yaml'), 'frontmatter') }
      default: return n.content ? inner() : n.text != null ? escape(n.text) : '' }
  } return nodes.map(block).join('')
}
// The document as a page that opens anywhere offline: nothing in it loads, runs or sends.
export function renderHtml(nodes: Node[], title: string, images: Assets['images'] = new Map()) {
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="generator" content="TypeDown">' +
    `<title>${title.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)}</title><style>${style}</style>`
  return `<!doctype html><html><head>${head}</head><body>${html(nodes, { images, diagrams: 0 })}</body></html>`
}
// The words of the document: one line a paragraph, a table row with its cells between tabs, code and formulas
// as their source, a picture as its description.
export function renderText(nodes: Node[]) { const lines: string[] = []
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
    case 'footnoteDef': return void lines.push(`[^${String(n.attrs?.label ?? '')}]: ${String(n.attrs?.text ?? '')}`)
    case 'frontmatter': return void lines.push(String(n.attrs?.source ?? ''))
    case 'image': return void lines.push(String(n.attrs?.alt ?? ''))
    default: for (const c of n.content ?? []) block(c) } }
  for (const n of nodes) block(n); return lines.join('\n')
}
// The nodes of a snapshot, read in a copy of their own that is let go at once.
export function snapshotNodes(source: string, path = ''): Node[] {
  const copy = createDocument(source, path, true)
  try { return copy.editor.doc.content ?? [] } finally { copy.dispose() }
}
const labels: Record<Format, [string, string]> = { pdf: ['PDF', 'PDF'], png: ['长图', 'long image'],
  html: ['HTML', 'HTML'], txt: ['纯文本', 'plain text'] }
// Exports the document the tab shows. A closed tab, an answer of no, or a path that changes its kind ends it
// quietly. The message says what was exported and what was left out.
export async function exportDocument(tab: Tab, format: Format, asking: Asking) {
  if (tab.closed || tab.composing) return; const alive = () => !tab.closed
  const source = tab.snapshot(), base = tab.path(), title = tab.title().replace(/\.[^.]+$/, '')
  const path = await pickSave(`${title}.${format}`, [format]); if (!path || !alive()) return
  if (!path.toLowerCase().endsWith('.' + format)) throw Error(t('请保留导出文件的扩展名', 'Keep the export extension'))
  const expected = await exportStamp(path); if (expected && !await asking.overwrite(path) || !alive()) return
  const nodes = snapshotNodes(source, base), count = format === 'txt' ? 0 : localPictures(nodes).size
  const embed = count && asking.embed ? await asking.embed(count) : false; if (embed == null || !alive()) return
  const notes: string[] = []; let warn = false, data: Uint8Array
  if (format === 'txt') data = new TextEncoder().encode(renderText(nodes))
  else { asking.busy?.(t(`正在导出${labels[format][0]}…`, `Exporting ${labels[format][1]}…`))
    const dark = format === 'png' && !!asking.dark, assets = await prepareAssets(nodes, embed, format !== 'html', dark)
    try { if (format === 'html') data = new TextEncoder().encode(renderHtml(nodes, title, assets.images))
      else if (format === 'png') { const drawn = await drawLong(nodes, assets, LONG, dark); data = drawn.bytes
        if (drawn.truncated) { warn = true; notes.push(t('内容过长，长图已截断', 'too long: the picture is cut')) }
        if (drawn.omitted) notes.push(t(`${drawn.omitted} 张图表保留为源码`, `${drawn.omitted} diagrams kept as source`))
      } else { const drawn = await drawPages(nodes, assets, alive)
        data = buildPdf(drawn.pictures, { title, width: A4.width, height: A4.height })
        notes.unshift(t(`${drawn.pages} 页`, `${drawn.pages} ${drawn.pages === 1 ? 'page' : 'pages'}`))
        if (drawn.truncated) { warn = true; notes.push(t(`仅导出前 ${drawn.pages} 页`, `first ${drawn.pages} pages only`)) }
        if (drawn.omitted) notes.push(t(`${drawn.omitted} 张图表保留为源码`, `${drawn.omitted} diagrams kept as source`)) }
      if (assets.skipped) notes.push(t(`${assets.skipped} 张图片未能嵌入`, `${assets.skipped} pictures not embedded`))
    } catch (e) { if (e instanceof Cancelled) return; throw e } finally { await releaseAssets(assets) } }
  if (!alive()) return; await saveFile(path, data, expected, alive)
  return { text: t('已导出 ', 'Exported ') + basename(path) + (notes.length ? ' · ' + notes.join(' · ') : ''), warn }
} // Documents as one block of text to paste into an assistant. Each fence outlasts the backticks of its file.
export function contextBundle(files: { name: string; text: string }[]) {
  return '# Context Bundle\n\n' + files.map(({ name, text }) => {
    const body = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\s+$/, '')
    const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) ?? []).map(run => run.length + 1)))
    return `## File: ${name}\n${fence}markdown\n${body}\n${fence}\n` }).join('\n')
}
