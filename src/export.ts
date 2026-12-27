import { Buffer } from 'buffer'; import type { RichNodeJSON as Node } from 'nsh/base'
import { bodyFont, headingFont, monoFont, prefs, t, type ExportDpi, type ExportLongScale,
  type ExportPageSize } from './commands'; import { cssFamily } from './fonts'
import { DIAGRAMS_PER_DOCUMENT, renderMermaidSvg } from './diagram'
import { basename, exportStamp, pickSave, saveFile } from './disk'
import { count } from './analysis'
import { BLOCK_LIMIT, codeColors, codeInk, languageLabel, tokenize, type Kind } from './highlight'
import { htmlNodes, parseHtml } from './html'
import { HTML } from './syntax'; import { createDocument, isBlockAlign } from './markdown'; import { renderMathSvg } from './math'
import { breaksLines } from './breaks'; import { noteContent } from './notes'
import { depths, hasToc, titlesOf } from './toc'
import { buildPdfAsync } from './pdf'
import { Cancelled, TEMPLATE_MONO, TEMPLATE_SANS, colophonOf, drawCards, drawLong, drawPages,
  localPictures, numericCell, parseFrontMatter, prepareAssets, printOf, releaseAssets, resolvedTemplateSerif,
  skinOf, yieldTurn, type Assets, type FrontMatterMeta } from './pages'
import { isInlineWithText } from './picture'
import { alertKinds, alertMeta, alertTone, highlightTone, isAlertKind, isSocialPalette, type AlertKind,
  type EditorialGround, type ExportFontMode, type Look, type SocialLayout, type SocialPaletteId,
  type TemplateId } from './themes'
import type { Tab } from './workspace'
// Exports are made from a snapshot of the document, in a copy of their own: what is edited meanwhile stays out,
// and the open document keeps its caret, its selection and its history. Nothing is fetched while exporting:
// local pictures are read only when the person chose to carry them, and a picture on the web stays its words.
export type Format = 'pdf' | 'png' | 'html' | 'txt'
export type Asking = { overwrite: (path: string) => Promise<boolean>; near?: string
  embed?: (count: number) => Promise<boolean | undefined>
  busy?: (text: string, cancel?: () => void, progress?: number) => void
  clearBusy?: () => void; dark?: boolean; dpi?: ExportDpi; pageSize?: ExportPageSize; longScale?: ExportLongScale
  headerFooter?: boolean; template?: (format: 'pdf' | 'png' | 'html') => Promise<TemplateId | undefined>
  fontMode?: ExportFontMode; editorialGround?: EditorialGround; socialPalette?: SocialPaletteId
  socialLayout?: SocialLayout }
export type HtmlOptions = { fontMode?: ExportFontMode; editorialGround?: EditorialGround
  socialPalette?: SocialPaletteId; socialLayout?: SocialLayout }
// Numbered sibling paths for multi-card 3:4 PNG exports (`name-1.png`, `name-2.png`, ...).
export function cardPaths(path: string, count: number): string[] {
  if (count <= 1) return [path]
  const dot = path.lastIndexOf('.'), sep = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const hasExt = dot > sep + 1
  const stem = hasExt ? path.slice(0, dot) : path, ext = hasExt ? path.slice(dot) : '.png'
  return Array.from({ length: count }, (_, i) => `${stem}-${i + 1}${ext}`)
}
const cssString = (value: string) => '"' + value.replace(/[\\"]/g, c => '\\' + c).replace(/[\r\n\f]/g, ' ')
  .replace(/[<>&]/g, c => '\\' + c.charCodeAt(0).toString(16) + ' ') + '"'
// Concrete, offline CSS stylesheet for one of the five publication templates.
function stylesheet(id: TemplateId, title: string, pageSize: ExportPageSize = 'a4', headerFooter = true,
  options: HtmlOptions = {}) {
  const fontMode: ExportFontMode = options.fontMode === 'editor' ? 'editor' : 'template'
  const editorialGround: EditorialGround = options.editorialGround === 'white' ? 'white' : 'parchment'
  const socialPalette: SocialPaletteId = isSocialPalette(options.socialPalette) ? options.socialPalette : 'parchment'
  const k = skinOf(id, 'png', false, { editorialGround, socialPalette, fontMode })
  const serifStack = resolvedTemplateSerif()
  const bodyCss = fontMode === 'editor' ? cssFamily(bodyFont()) : cssFamily(k.bodySerif ? serifStack : TEMPLATE_SANS)
  const headCss = fontMode === 'editor' ? cssFamily(headingFont()) : cssFamily(k.serif ? serifStack : TEMPLATE_SANS)
  const monoCss = fontMode === 'editor' ? cssFamily(monoFont()) : cssFamily(TEMPLATE_MONO)
  const social = id === 'social', tech = id === 'tech', minimal = id === 'minimal', report = id === 'report'
  const socialDark = social && socialPalette !== 'parchment'
  const width = tech ? '56em' : social ? '42em' : '44em', size = tech ? 14.5 : social ? 16 : 15.5
  const printLh = id === 'tech' ? 1.45 : id === 'minimal' ? 1.52 : 1.54
  const tokens = Object.keys(codeColors).map(kind => `.tk-${kind}{color:${codeInk(kind as Kind, k.look)}` +
    `${kind === 'comment' ? ';font-style:italic' : ''}}`).join('')
  const label = `pre[data-language]{padding-top:2.1em}pre[data-language]::before{content:attr(data-language);` +
    `position:absolute;top:.55em;right:.95em;font:400 11px/1.4 ${monoCss};color:${k.muted};letter-spacing:0}`
  const quoteCss = k.quoteRail ? `margin:1.1em 0;padding-left:1.1em;border-left:${k.quoteRailWidth}px solid ${k.bar};color:${k.quiet}` :
    `margin:1.2em 0;padding-left:1.5em;border-left:none;color:${k.quiet}`
  const hl = highlightTone(k.look)
  const markCss = k.look === 'mono' ?
    `mark{background:linear-gradient(180deg,transparent 62%,${hl.base} 62%,${hl.base} 96%,transparent 96%);` +
    `border-bottom:0.8pt solid ${hl.monoRule ?? hl.edge};padding:0 .12em;color:inherit}` :
    `mark{background:linear-gradient(104deg,transparent .8%,${hl.base} 2.4%,${hl.wash} 18%,${hl.wash} 84%,${hl.edge} 96%,transparent 99.2%),` +
    `linear-gradient(180deg,transparent 38%,${hl.wash} 42%,${hl.base} 94%,transparent 98%);` +
    `border-radius:.42em .18em .36em .14em;padding:.04em .24em;margin:0 -.06em;color:inherit;` +
    `-webkit-box-decoration-break:clone;box-decoration-break:clone}`
  const alertCss = `.alert{margin:1.25em 0;padding:.85em 1.15em;border-radius:8px;border:1px solid transparent;color:${k.ink}}` +
    `.alert-title{display:flex;align-items:center;gap:.45em;font-weight:${k.weight};font-size:.92em;line-height:1.4;margin-bottom:.4em}` +
    `.alert-title svg{width:15px;height:15px;flex:none;stroke:currentColor;fill:none;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}` +
    `.alert-body>:first-child{margin-top:0}.alert-body>:last-child{margin-bottom:0}` +
    alertKinds.map(kind => {
      const tone = alertTone(kind, k.look)
      return tone.bg ?
        `.alert-${kind}{background:${tone.bg};border-color:${tone.border}}.alert-${kind} .alert-title{color:${tone.title}}` :
        `.alert-${kind}{background:none;border-color:${tone.border};border-left:2.5px solid ${tone.border}}.alert-${kind} .alert-title{color:${tone.title}}`
    }).join('')
  const inlineCode = k.chip ? `background:${k.chip};border-radius:3px;padding:.1em .32em;color:${k.code}` :
    `background:none;border:0.5pt solid ${k.border};border-radius:3px;padding:.05em .28em;color:${k.code}`
  const tagStyle = k.tagBg ? `background:${k.tagBg};color:${k.tagInk};border:none` :
    `background:none;color:${k.tagInk};border:0.5pt solid ${k.border}`
  const tableCss = `table{border-collapse:collapse;width:100%;margin:1.25em 0;font-variant-numeric:tabular-nums}` +
    `th,td{padding:${tech ? '.38em .65em' : '.46em .75em'};border:0;text-align:left;vertical-align:top}` +
    `th:first-child,td:first-child{padding-left:0}th:last-child,td:last-child{padding-right:0}` +
    `tr:first-child th{border-top:.6pt solid ${k.tableHeadRule}}` +
    `th{font-weight:${k.weight};color:${k.head};background:${k.th ?? 'transparent'};border-bottom:.6pt solid ${k.tableHeadRule}}` +
    `td{border-bottom:.25pt solid ${k.border}}tr:last-child td{border-bottom:.6pt solid ${k.tableHeadRule}}` +
    (k.zebra ? `tr:nth-child(odd) td{background:${k.zebra}}` : '') +
    `th.num,td.num{text-align:right;font-variant-numeric:tabular-nums;letter-spacing:0}`
  const galleryCss = social ? `.gallery-meta{display:flex;justify-content:space-between;align-items:baseline;` +
    `margin-bottom:2em;font-size:.78em;color:${k.muted};letter-spacing:.02em}.gallery-meta-right{color:${k.accent}}` +
    `.colophon{margin-top:2.8em;padding-top:1em;border-top:1px solid ${k.border};text-align:center;` +
    `color:${k.muted};font-size:.8em;letter-spacing:.01em}` : ''
  const coverCss = report ? `.cover{min-height:82vh;display:flex;flex-direction:column;justify-content:space-between;` +
    `padding:4.5em 0 2.5em;margin-bottom:3em;border-bottom:.6pt solid ${k.border};page:cover;break-after:page;page-break-after:always}` +
    `.cover-eyebrow{font-size:.82em;font-weight:${k.weight};letter-spacing:.12em;text-transform:uppercase;color:${k.accent}}` +
    `.cover-bar{width:28pt;height:1.5pt;background:${k.accent};margin:1em 0 2.2em}` +
    `.cover-title{margin:0;font-family:${headCss};font-size:36pt;font-weight:${k.weight};line-height:1.16;color:${k.head};letter-spacing:.01em}` +
    `.cover-subtitle{margin:1em 0 0;font-size:1.15em;line-height:1.52;color:${k.quiet}}` +
    `.cover-meta{margin-top:3.5em;padding-top:1.2em;border-top:.6pt solid ${k.border};display:grid;gap:.45em;font-size:.9em}` +
    `.cover-row{display:flex;gap:1.5em}.cover-key{min-width:4.5em;color:${k.muted}}.cover-val{color:${k.ink}}` +
    `.toc-standalone{margin:0 0 2.5em;break-after:page;page-break-after:always}` +
    `.chapter-break{break-before:page;page-break-before:always}` : ''
  const mastheadCss = `.masthead{margin-bottom:2em;padding-bottom:1.4em;border-bottom:.6pt solid ${k.border}}` +
    `.masthead-eyebrow{font-size:.78em;font-weight:${k.weight};letter-spacing:.1em;text-transform:uppercase;color:${k.accent};margin-bottom:.45em}` +
    `.masthead-title{margin:0;font-family:${headCss};font-size:1.9em;font-weight:${k.weight};line-height:1.18;color:${k.head}}` +
    `.masthead-sub{margin:.55em 0 0;font-size:1.05em;line-height:1.5;color:${k.quiet}}` +
    `.masthead-info{margin:.75em 0 0;font-size:.84em;color:${k.muted}}` +
    `.tags{display:flex;flex-wrap:wrap;gap:.45em;margin-top:.8em}` +
    `.tag{display:inline-block;padding:.16em .6em;border-radius:3px;font-size:.78em;font-weight:${k.weight};${tagStyle};letter-spacing:0}`
  const tocCss = `.toc{margin:1.4em 0}.toc-title{font-size:.8em;font-weight:${k.weight};letter-spacing:.1em;` +
    `text-transform:uppercase;color:${k.muted};padding-bottom:.5em;margin-bottom:.7em;border-bottom:.6pt solid ${k.border}}` +
    `.toc-item{display:flex;align-items:baseline;gap:.55em;padding:.24em 0;text-decoration:none;color:${k.ink}}` +
    `.toc-d0{font-weight:${k.weight};font-family:${headCss}}.toc-sub{font-size:.92em;color:${k.quiet}}` +
    `.toc-num{color:${k.accent};font-weight:${k.weight};font-variant-numeric:tabular-nums;min-width:1.8em;letter-spacing:0}` +
    `.toc-label{flex:0 1 auto}.toc-leader{flex:1;border-bottom:1px dotted ${k.rule};min-width:1.2em;transform:translateY(-3px)}`
  const margins = headerFooter && (id === 'editorial' || tech || report) ?
    `@page{@top-right{content:${cssString(title)};font:400 8.5pt ${bodyCss};color:${k.muted}}` +
    `@bottom-center{content:counter(page) " · " ${cssString(title)};font:400 8.5pt ${bodyCss};color:${k.muted}}}` +
    `@page:first{@top-right{content:none}}` +
    (report ? '@page cover{@top-right{content:none}@bottom-center{content:none}}' : '') : ''
  const base = `:root{color-scheme:${socialDark ? 'dark' : 'light'}}` +
    `body{margin:0 auto;max-width:${width};padding:${social ? '3.4em 3.2em 2.8em' : '3em 1.8em'};background:${k.paper};` +
    `color:${k.ink};font:400 ${size}px/${k.lh} ${bodyCss};letter-spacing:0.025em;overflow-wrap:anywhere}` +
    `h1,h2,h3,h4,h5,h6{color:${k.head};font-family:${headCss};font-weight:${k.weight};line-height:${k.hlh};` +
    `margin:1.5em 0 .72em;letter-spacing:.015em}h1{font-size:1.75em}h2{font-size:1.38em}` +
    `h3{font-size:1.18em}h4{font-size:1.06em}h5{font-size:1em}h6{font-size:.94em;color:${k.muted}}` +
    `strong,b{font-weight:${k.weight}}a{color:${k.link};text-decoration-thickness:0.06em;text-underline-offset:0.16em}` +
    `img{max-width:100%}.inline-img{height:1.45em;width:auto;max-width:6em;vertical-align:-0.25em;display:inline;border-radius:3px}` +
    `code,pre{font-family:${monoCss};letter-spacing:0}` +
    `:not(pre)>code{${inlineCode};font-size:.88em}` +
    `pre{position:relative;background:${k.fill ?? 'none'};${k.outline ? `border:.6pt solid ${k.border};` : ''}` +
    `border-radius:4px;padding:1em 1.2em;white-space:pre-wrap;color:${k.text};line-height:1.52}${label}` +
    `blockquote{${quoteCss}}${alertCss}${tableCss}${markCss}` +
    `hr{border:0;border-top:.6pt solid ${k.rule};margin:2em 0}figure{margin:1.4em 0;text-align:center}` +
    `figure svg{max-width:100%;height:auto}.math-display{margin:1em 0;text-align:center;overflow-x:auto}` +
    `.math svg{display:inline}ul.tasks{list-style:none;padding-left:1.2em}ul.tasks input{margin:0 .5em 0 -1.3em}` +
    `sup.fn{line-height:0}sup.fn a{text-decoration:none}.footnote{margin:.3em 0;font-size:.88em;color:${k.quiet}}` +
    `.footnote.first{margin-top:2em;padding-top:1em;border-top:.6pt solid ${k.border}}.footnote b{color:${k.ink};` +
    `margin-right:.4em;font-weight:${k.weight}}.footnote .back{margin-left:.4em}pre.frontmatter{font-size:.85em}` +
    `.missing{color:${k.muted}}.failed{color:${k.warning}}${mastheadCss}${coverCss}${tocCss}${galleryCss}${tokens}`
  const print = `@media print{html{-webkit-print-color-adjust:${minimal ? 'economy' : 'exact'};print-color-adjust:` +
    `${minimal ? 'economy' : 'exact'}}body{max-width:none;padding:${social ? '2.4em 2.2em' : '0'};` +
    `font-size:${tech ? '10pt' : '10.2pt'};line-height:${printLh};background:${minimal ? '#FFFFFF' : k.paper}}` +
    `.cover{min-height:230mm;border-bottom:none;margin-bottom:0}a{color:${minimal ? 'inherit' : k.link}}` +
    `p,li,blockquote{orphans:2;widows:2}h1,h2,h3,h4,h5,h6,.alert-title{break-after:avoid;page-break-after:avoid}` +
    `tr,img,figure,pre{break-inside:avoid;page-break-inside:avoid}}`
  return `@page { size: ${pageSize === 'letter' ? 'letter' : 'A4'}; margin: 18mm } ${margins}${base}${print}`
}
const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
const escape = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const tags: Record<string, string> = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', highlight: 'mark',
  code: 'code' }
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
type HtmlAssets = { images: Assets['images']; diagrams: number; look: Look; ink: string; muted: string
  template: TemplateId; title: string }
const cellPlain = (n: Node): string => (n.content ?? []).map(p => (p.content ?? [])
  .map(c => c.text ?? (c.type === 'hardBreak' ? ' ' : '')).join('')).join(' ').trim()
function renderTagsHtml(tagList: string[]) {
  if (!tagList.length) return ''
  return `<div class="tags">${tagList.map(item => `<span class="tag">${escape(item)}</span>`).join('')}</div>`
}
function renderMastheadHtml(meta: FrontMatterMeta) {
  const parts: string[] = []
  if (meta.category) parts.push(`<div class="masthead-eyebrow">${escape(meta.category)}</div>`)
  if (meta.title) parts.push(`<div class="masthead-title">${escape(meta.title)}</div>`)
  if (meta.subtitle) parts.push(`<p class="masthead-sub">${escape(meta.subtitle)}</p>`)
  const info = [meta.author, meta.date, meta.version].filter(Boolean).join(' · ')
  if (info) parts.push(`<div class="masthead-info">${escape(info)}</div>`)
  parts.push(renderTagsHtml(meta.tags))
  return `<header class="masthead">${parts.join('')}</header>`
}
function renderCoverHtml(meta: FrontMatterMeta | null, fallbackTitle: string) {
  const title = meta?.title || fallbackTitle || t('未命名文稿', 'Untitled')
  const eyebrow = meta?.category || t('专刊报告', 'REPORT')
  const rows: [string, string][] = []
  if (meta?.author) rows.push([t('作者', 'Author'), meta.author])
  if (meta?.date) rows.push([t('日期', 'Date'), meta.date])
  if (meta?.version) rows.push([t('版本', 'Version'), meta.version])
  const metaHtml = rows.length || meta?.tags.length ?
    `<div class="cover-meta">${rows.map(([k, v]) => `<div class="cover-row"><span class="cover-key">${escape(k)}</span>` +
      `<span class="cover-val">${escape(v)}</span></div>`).join('')}${renderTagsHtml(meta?.tags ?? [])}</div>` : ''
  return `<section class="cover"><div class="cover-head"><div class="cover-eyebrow">${escape(eyebrow)}</div>` +
    `<div class="cover-bar"></div><div class="cover-title">${escape(title)}</div>` +
    `${meta?.subtitle ? `<p class="cover-subtitle">${escape(meta.subtitle)}</p>` : ''}</div>${metaHtml}</section>`
}
function renderTocHtml(titles: { level: number; title: string }[], standalone = false) {
  if (!titles.length) return ''
  const deep = depths(titles); let major = 0
  const items = titles.map((h, i) => {
    const d = deep[i] ?? 0, isMajor = d === 0
    if (isMajor) major++
    const num = isMajor ? `<span class="toc-num">${String(major).padStart(2, '0')}</span>` : ''
    const indent = isMajor ? '' : ` style="padding-left:${(2.35 + Math.max(0, d - 1) * 1.2).toFixed(2)}em"`
    return `<a class="toc-item ${isMajor ? 'toc-d0' : 'toc-sub'}" href="#h-${i + 1}"${indent}>${num}` +
      `<span class="toc-label">${escape(h.title)}</span><span class="toc-leader"></span></a>`
  }).join('')
  return `<nav class="toc${standalone ? ' toc-standalone' : ''}"><div class="toc-title">${escape(t('目录', 'Contents'))}</div>${items}</nav>`
}
const alertPaths: Record<AlertKind, string> = {
  note: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  tip: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  important: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v4"/><path d="M12 15h.01"/>',
  warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  caution: '<path d="M12 16h.01"/><path d="M12 8v4"/><path d="M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z"/>',
}
const alertSvg = (kind: AlertKind) => `<svg viewBox="0 0 24 24" aria-hidden="true">${alertPaths[kind]}</svg>`
const alignStyle = (value: unknown) => isBlockAlign(value) ?
  ` style="text-align:${value}${value === 'justify' ? ';text-justify:inter-ideograph' : ''}"` : ''
function html(nodes: Node[], assets: HtmlAssets): string { let notes = 0, at = 0, bodyBlocks = 0
  const isReport = assets.template === 'report'
  const leading = nodes[0]?.type === 'frontmatter' ? parseFrontMatter(String(nodes[0].attrs?.source ?? ''),
    nodes[0].attrs?.format) : null
  const bodyNodes = leading ? nodes.slice(1) : nodes
  const allTitles = titlesOf(bodyNodes)
  const titles = hasToc(bodyNodes) || isReport && allTitles.length > 0 ? allTitles : undefined
  function inline(content: Node[] = [], inlineImg = false) { let out = ''; const active: Node['marks'] & {} = []
    for (const n of content) { const marks = n.text != null || n.type === 'mathInline' || n.type === 'footnoteRef' ?
      n.marks ?? [] : []
      let keep = 0; while (keep < active.length && keep < marks.length &&
        JSON.stringify(active[keep]) === JSON.stringify(marks[keep])) keep++
      while (active.length > keep) out += close(active.pop()!)
      for (const mark of marks.slice(keep)) { out += open(mark); active.push(mark) }
      if (n.text != null) out += escape(n.text)
      else if (n.type === 'hardBreak') out += '<br>'
      else if (n.type === 'mathInline') out += formula(String(n.attrs?.tex ?? ''), false)
      else if (n.type === 'image') out += picture(n, inlineImg)
      else if (n.type === 'footnoteRef') { const label = escape(String(n.attrs?.label ?? ''))
        out += `<sup class="fn"><a href="#fn-${label}" id="fnref-${label}">${label}</a></sup>` } }
    while (active.length) out += close(active.pop()!); return out }
  function picture(n: Node, inlineImg = false) { const src = String(n.attrs?.src ?? ''), alt = String(n.attrs?.alt ?? '')
    const pic = assets.images.get(src); if (!pic) return escape(alt)
    return `<img${inlineImg ? ' class="inline-img"' : ''} alt="${escape(alt)}" src="data:${pic.mime};base64,${Buffer.from(pic.bytes).toString('base64')}">` }
  function formula(tex: string, display: boolean) {
    const drawn = renderMathSvg(tex, display, { ink: assets.ink, muted: assets.muted }, display ? 18 : 16)
    if (!drawn.ok) return `<code class="failed" title="${escape(drawn.error)}">${escape(display ? `$$${tex}$$` :
      `$${tex}$`)}</code>`
    const svg = drawn.svg.replace('<svg ', `<svg style="vertical-align:${display ? 'middle' :
      `${-(drawn.height - drawn.baseline).toFixed(2)}px`}" `)
    return display ? `<div class="math-display">${svg}</div>` : `<span class="math">${svg}</span>` }
  function code(text: string, language: unknown, kind = '') {
    const lang = String(language ?? ''), label = lang ? ` data-language="${escape(languageLabel(lang))}"` : ''
    let body = '', pos = 0; for (const [from, to, tk] of text.length <= BLOCK_LIMIT ? tokenize(text, lang) : []) {
      body += escape(text.slice(pos, from)) + `<span class="tk-${tk}">${escape(text.slice(from, to))}</span>`
      pos = to }; body += escape(text.slice(pos))
    return `<pre${kind ? ` class="${kind}"` : ''}${label}><code${lang ? ` class="language-${escape(lang)}"` : ''}>` +
      `${body}</code></pre>` }
  function renderTable(n: Node) {
    const rows = (n.content ?? []).map(r => r.content ?? []), cols = Math.max(1, ...rows.map(r => r.length))
    const numericCol = Array<boolean>(cols).fill(false)
    for (let c = 0; c < cols; c++) { let seen = 0, allNum = true
      for (const r of rows) { const cell = r[c]; if (!cell || cell.type === 'tableHeader') continue
        const txt = cellPlain(cell); if (!txt) continue; seen++
        if (!numericCell.test(txt)) { allNum = false; break } }
      numericCol[c] = seen > 0 && allNum }
    return `<table>${rows.map(r => `<tr>${r.map((cell, c) => {
      const tag = cell.type === 'tableHeader' ? 'th' : 'td'
      const span = ['colspan', 'rowspan'].map(k => Number(cell.attrs?.[k] ?? 1) > 1 ? ` ${k}="${cell.attrs![k]}"` : '').join('')
      const explicit = cell.attrs?.textAlign ?? cell.content?.[0]?.attrs?.textAlign
      const cls = !explicit && numericCol[c] ? ' class="num"' : ''
      const align = alignStyle(explicit)
      return `<${tag}${cls}${span}${align}>${(cell.content ?? []).map(c => block(c)).join('')}</${tag}>`
    }).join('')}</tr>`).join('')}</table>`
  }
  function block(n: Node, topLevel = false): string { const inner = () => (n.content ?? []).map(c => block(c)).join('')
    const align = alignStyle(n.attrs?.textAlign)
    switch (n.type) {
      case 'paragraph': return `<p${align}>${inline(n.content, isInlineWithText(n.content)) || '<br>'}</p>`
      case 'heading': { const level = Math.min(6, Math.max(1, Number(n.attrs?.level) || 1))
        const id = titles && titlesOf([n]).length ? ` id="h-${++at}"` : ''
        const brk = isReport && topLevel && level === 1 && bodyBlocks > 0 ? ' class="chapter-break"' : ''
        return `<h${level}${id}${brk}${align}>${inline(n.content, isInlineWithText(n.content))}</h${level}>` }
      case 'toc': return isReport ? '' : renderTocHtml(titles ?? [])
      case 'blockquote': {
        if (isAlertKind(n.attrs?.alert)) {
          const kind = n.attrs!.alert
          const title = typeof n.attrs?.alertTitle === 'string' && n.attrs.alertTitle.trim() ?
            n.attrs.alertTitle.trim() : t(alertMeta[kind].zh, alertMeta[kind].en)
          return `<blockquote class="alert alert-${kind}"><div class="alert-title">${alertSvg(kind)}` +
            `<span>${escape(title)}</span></div><div class="alert-body">${inner()}</div></blockquote>`
        }
        return `<blockquote>${inner()}</blockquote>`
      }
      case 'bulletList': return `<ul>${inner()}</ul>`
      case 'orderedList': { const start = Number(n.attrs?.start ?? 1)
        return `<ol${start !== 1 ? ` start="${start}"` : ''}>${inner()}</ol>` }
      case 'taskList': return `<ul class="tasks">${inner()}</ul>`
      case 'listItem': return `<li>${inner()}</li>`
      case 'taskItem': return `<li><input type="checkbox" disabled${n.attrs?.checked ? ' checked' : ''}>${inner()}</li>`
      case 'codeBlock': return code((n.content ?? []).map(c => c.text ?? '').join(''), n.attrs?.language)
      case 'horizontalRule': return '<hr>'
      case 'table': return renderTable(n)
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
      case 'footnoteDef': { const label = escape(String(n.attrs?.label ?? ''))
        const text = inline(noteContent(String(n.attrs?.text ?? '')))
        return `<div class="footnote${!bodyNodes.includes(n) || notes++ ? '' : ' first'}" id="fn-${label}">` +
          `<b>${label}.</b>${text}<a class="back" href="#fnref-${label}">↩</a></div>` }
      case 'frontmatter': { const source = String(n.attrs?.source ?? '')
        return code(source, n.attrs?.format || (source.startsWith('+++') ? 'toml' : 'yaml'), 'frontmatter') }
      default: return n.content ? inner() : n.text != null ? escape(n.text) : '' }
  }
  const prelude: string[] = []
  if (assets.template === 'social') {
    const left = leading?.category || assets.title, right = leading?.date || ''
    if (left || right) prelude.push(`<header class="gallery-meta"><span>${escape(left)}</span>` +
      `${right ? `<span class="gallery-meta-right">${escape(right)}</span>` : ''}</header>`)
  }
  if (isReport) {
    prelude.push(renderCoverHtml(leading, allTitles[0]?.title || assets.title))
    if (allTitles.length) prelude.push(renderTocHtml(allTitles, true))
  } else if (leading) {
    prelude.push(renderMastheadHtml(leading))
  }
  const rendered = bodyNodes.map(n => { const out = block(n, true); if (out) bodyBlocks++; return out }).join('')
  return prelude.join('') + rendered
}
export function renderHtml(nodes: Node[], title: string, images: Assets['images'] = new Map(),
  template: TemplateId = 'editorial', pageSize: ExportPageSize = 'a4', headerFooter = true,
  options: HtmlOptions = {}) {
  const editorialGround: EditorialGround = options.editorialGround === 'white' ? 'white' : 'parchment'
  const socialPalette: SocialPaletteId = isSocialPalette(options.socialPalette) ? options.socialPalette : 'parchment'
  const fontMode: ExportFontMode = options.fontMode === 'editor' ? 'editor' : 'template'
  const k = skinOf(template, 'png', false, { editorialGround, socialPalette, fontMode }), mark = escape(template)
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="generator" content="TypeDown">' +
    `<meta name="typedown-template" content="${mark}">` +
    `<title>${title.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)}</title>` +
    `<style>${stylesheet(template, title, pageSize, headerFooter, { fontMode, editorialGround, socialPalette })}</style>`
  const body = html(nodes, { images, diagrams: 0, look: k.look, ink: k.ink, muted: k.muted, template, title })
  const colophon = template === 'social' ?
    `<footer class="colophon">${escape(colophonOf(title, wordsOf(nodes)))}</footer>` : ''
  return `<!doctype html><html data-template="${mark}"><head>${head}</head><body class="tpl-${mark}"><main>${body}` +
    `${colophon}</main></body></html>`
}
const wordsOf = (nodes: Node[]) => count(renderText(nodes.filter(n => n.type !== 'toc'))).words
export function renderText(nodes: Node[]) { const lines: string[] = []
  const contents = () => { const list = titlesOf(nodes), deep = depths(list)
    lines.push(...list.map((h, i) => '  '.repeat(deep[i]) + h.title)) }
  const inline = (content: Node[] = []) => content.map(n => n.text ?? (n.type === 'hardBreak' ? '\n' :
    n.type === 'mathInline' ? `$${String(n.attrs?.tex ?? '')}$` : n.type === 'image' ? String(n.attrs?.alt ?? '') :
    n.type === 'footnoteRef' ? `[^${String(n.attrs?.label ?? '')}]` : '')).join('').replace(/[ \t]+$/gm, '')
  const cell = (n: Node) => (n.content ?? []).map(p => inline(p.content).replace(/\n/g, ' ')).join(' ')
  function block(n: Node) { switch (n.type) {
    case 'paragraph': case 'heading': return void lines.push(inline(n.content))
    case 'blockquote': {
      if (isAlertKind(n.attrs?.alert)) {
        const kind = n.attrs!.alert
        const title = typeof n.attrs?.alertTitle === 'string' && n.attrs.alertTitle.trim() ?
          n.attrs.alertTitle.trim() : t(alertMeta[kind].zh, alertMeta[kind].en)
        lines.push(`[${title}]`)
      }
      for (const c of n.content ?? []) block(c)
      return
    }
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
export function snapshotNodes(source: string, path = ''): Node[] {
  const copy = createDocument(source, path, true)
  try { return statics(copy.editor.doc.content ?? [], raw => copy.picture(raw)) } finally { copy.dispose() }
}
const broken = (content: Node[]) => content.flatMap(n => !n.text?.includes('\n') ? [n] : n.text.split('\n').flatMap(
  (text, i): Node[] => [...i ? [{ type: 'hardBreak' }] : [], ...text ? [{ ...n, text }] : []]))
function statics(nodes: Node[], picture: (src: string) => Record<string, unknown>): Node[] {
  return nodes.flatMap(n => n.type === 'htmlBlock' ? htmlNodes(parseHtml(String(n.attrs?.source ?? '')), picture) :
    !n.content ? [n] : [{ ...n, content: n.type === 'paragraph' && breaksLines() ? broken(n.content) :
      statics(n.content, picture) }])
}
const labels: Record<Format, [string, string]> = { pdf: ['PDF', 'PDF'], png: ['图片', 'image'],
  html: ['HTML', 'HTML'], txt: ['纯文本', 'plain text'] }
export async function exportDocument(tab: Tab, format: Format, asking: Asking) {
  if (tab.closed || tab.composing) return
  let cancelled = false
  const alive = () => !tab.closed && !cancelled, stop = () => { cancelled = true }
  const source = tab.snapshot(), base = tab.path(), title = tab.title().replace(/\.[^.]+$/, '')
  const template = format === 'txt' ? undefined : asking.template ? await asking.template(format) : 'editorial'
  if (format !== 'txt' && !template || !alive()) return
  const path = await pickSave(`${title}.${format}`, asking.near, [format]); if (!path || !alive()) return
  if (!path.toLowerCase().endsWith('.' + format)) throw Error(t('请保留导出文件的扩展名', 'Keep the export extension'))
  const expected = await exportStamp(path); if (expected && !await asking.overwrite(path) || !alive()) return
  const nodes = snapshotNodes(source, base), picCount = format === 'txt' ? 0 : localPictures(nodes).size
  const embed = picCount && asking.embed ? await asking.embed(picCount) : false; if (embed == null || !alive()) return
  const p = prefs(), dpi = asking.dpi ?? p.exportDpi, pageSize = asking.pageSize ?? p.exportPageSize
  const longScale = asking.longScale ?? p.exportLongScale, headerFooter = asking.headerFooter ?? p.exportHeaderFooter
  const fontMode: ExportFontMode = asking.fontMode ?? (p.exportFontMode === 'editor' ? 'editor' : 'template')
  const editorialGround: EditorialGround = asking.editorialGround ?? (p.exportEditorialGround === 'white' ? 'white' : 'parchment')
  const socialPalette: SocialPaletteId = asking.socialPalette ?? (isSocialPalette(p.exportSocialPalette) ? p.exportSocialPalette : 'parchment')
  const socialLayout: SocialLayout = asking.socialLayout ?? (p.exportSocialLayout === 'cards' ? 'cards' : 'long')
  const isCards = format === 'png' && template === 'social' && socialLayout === 'cards'
  const pdfScale = dpi / 72, svgScale = format === 'pdf' ? Math.ceil(pdfScale) : format === 'png' ? (isCards ? 2 : longScale) : 1
  const notes: string[] = []; let warn = false, data: Uint8Array | undefined, cardBytes: Uint8Array[] | undefined
  if (format === 'txt') {
    data = new TextEncoder().encode(renderText(nodes))
    await saveFile(path, data, expected, alive)
    return { text: t('已导出 ', 'Exported ') + basename(path), warn }
  }
  asking.busy?.(t(`正在导出 ${labels[format][0]}…`, `Exporting ${labels[format][1]}…`), stop)
  try {
    await yieldTurn()
    if (!alive()) return cancelled ? { text: t('已取消导出', 'Export cancelled'), warn: false } : undefined
    const kind = format === 'pdf' ? 'pdf' as const : 'png' as const, words = template === 'social' ? wordsOf(nodes) : 0
    const print = format === 'html' ? undefined : printOf(template!, kind, { title, words, pageSize,
      fontMode, editorialGround, socialPalette, socialLayout })
    const look = print?.skin.look ?? skinOf(template!, 'png', false, { editorialGround, socialPalette, fontMode }).look
    let assets: Assets | undefined
    try {
      assets = await prepareAssets(nodes, embed, format !== 'html', look, svgScale, alive)
      if (!alive()) throw new Cancelled()
      if (format === 'html') {
        data = new TextEncoder().encode(renderHtml(nodes, title, assets.images, template, pageSize, headerFooter,
          { fontMode, editorialGround, socialPalette, socialLayout }))
      } else if (isCards) {
        const drawn = await drawCards(nodes, assets, alive, print!, {
          onProgress: (done, total) => asking.busy?.(
            t(`正在渲染社媒卡片（${done} / ${total} 张）…`, `Rendering social cards (${done} / ${total})…`),
            stop, total > 0 ? done / total : undefined),
        })
        cardBytes = drawn.pictures
        if (drawn.truncated) { warn = true; notes.push(t(`仅导出前 ${drawn.pages} 张卡片`, `first ${drawn.pages} cards only`)) }
        if (drawn.omitted) notes.push(t(`${drawn.omitted} 张图表保留为源码`, `${drawn.omitted} diagrams kept as source`))
      } else if (format === 'png') {
        const drawn = await drawLong(nodes, assets, print!.sheet, false, print, longScale); data = drawn.bytes
        if (drawn.truncated) { warn = true; notes.push(t('内容过长，长图已截断', 'too long: the picture is cut')) }
        if (drawn.omitted) notes.push(t(`${drawn.omitted} 张图表保留为源码`, `${drawn.omitted} diagrams kept as source`))
      } else {
        const drawn = await drawPages(nodes, assets, alive, print!.sheet, undefined, print, {
          scale: pdfScale, headerFooter,
          onProgress: (done, total) => asking.busy?.(
            t(`正在渲染 PDF（${done} / ${total} 页）…`, `Rendering PDF (${done} / ${total})…`),
            stop, total > 0 ? (done / total) * 0.6 : undefined),
        })
        data = await buildPdfAsync(drawn.pictures, { title, width: print!.sheet.width, height: print!.sheet.height },
          drawn.layers, {
            alive,
            onProgress: (done, total) => asking.busy?.(
              t(`正在组装 PDF（${done} / ${total} 页）…`, `Building PDF (${done} / ${total})…`),
              stop, total > 0 ? 0.6 + (done / total) * 0.4 : undefined),
          })
        notes.unshift(t(`${drawn.pages} 页`, `${drawn.pages} ${drawn.pages === 1 ? 'page' : 'pages'}`))
        if (drawn.truncated) { warn = true; notes.push(t(`仅导出前 ${drawn.pages} 页`, `first ${drawn.pages} pages only`)) }
        if (drawn.omitted) notes.push(t(`${drawn.omitted} 张图表保留为源码`, `${drawn.omitted} diagrams kept as source`))
      }
      if (assets.skipped) notes.push(t(`${assets.skipped} 张图片未能嵌入`, `${assets.skipped} pictures not embedded`))
    } catch (e) {
      if (e instanceof Cancelled) return cancelled ? { text: t('已取消导出', 'Export cancelled'), warn: false } : undefined
      throw e
    } finally { if (assets) await releaseAssets(assets) }
    if (!alive()) return cancelled ? { text: t('已取消导出', 'Export cancelled'), warn: false } : undefined
    if (cardBytes) {
      const targets = cardPaths(path, cardBytes.length)
      if (targets.length === 1) {
        await saveFile(targets[0], cardBytes[0], expected, alive)
        return { text: t('已导出 ', 'Exported ') + basename(targets[0]) +
          t(' · 1 张卡片', ' · 1 card') + (notes.length ? ' · ' + notes.join(' · ') : ''), warn }
      }
      const stamps = await Promise.all(targets.map(p => exportStamp(p)))
      const existing = targets.filter((_, i) => stamps[i])
      if (existing.length && !await asking.overwrite(existing[0])) return undefined
      if (!alive()) return cancelled ? { text: t('已取消导出', 'Export cancelled'), warn: false } : undefined
      for (let i = 0; i < targets.length; i++) await saveFile(targets[i], cardBytes[i], stamps[i], alive)
      const range = `${basename(targets[0])} … ${basename(targets.at(-1)!)}`
      return { text: t(`已导出 ${targets.length} 张卡片（${range}）`, `Exported ${targets.length} cards (${range})`) +
        (notes.length ? ' · ' + notes.join(' · ') : ''), warn }
    }
    await saveFile(path, data!, expected, alive)
    return { text: t('已导出 ', 'Exported ') + basename(path) + (notes.length ? ' · ' + notes.join(' · ') : ''), warn }
  } finally {
    asking.clearBusy?.()
  }
}
export function contextBundle(files: { name: string; text: string }[]) {
  return '# Context Bundle\n\n' + files.map(({ name, text }) => {
    const body = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\s+$/, '')
    const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) ?? []).map(run => run.length + 1)))
    return `## File: ${name}\n${fence}markdown\n${body}\n${fence}\n` }).join('\n')
}
