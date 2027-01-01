import type { RichNodeJSON as Node } from 'nsh/base'
// HTML written in a Markdown file, read as static content and nothing more. A small tolerant reader turns it into
// a tree; what may run, load a frame or style the page (scripts, styles, frames, objects, forms, event handlers,
// `javascript:` and other addresses) is dropped, and elements TypeDown does not draw keep only their text. The
// page then draws the tree with native views, and exports turn it into the blocks every format already writes.
export type HElement = { tag: string; attrs: Record<string, string>; children: HNode[] }
export type HNode = HElement | { text: string }
export const isElement = (n: HNode): n is HElement => 'tag' in n
// Elements that never hold anything, and those whose whole content is dropped with them.
const voids = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source',
  'track', 'wbr'])
const raw = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'noscript', 'noembed', 'noframes', 'plaintext',
  'template', 'iframe'])
const dropped = new Set([...raw, 'object', 'embed', 'applet', 'frame', 'frameset', 'form', 'input', 'button',
  'select', 'option', 'optgroup', 'svg', 'math', 'canvas', 'audio', 'video', 'head', 'meta', 'link', 'base', 'dialog',
  'portal', 'source', 'track', 'param', 'area', 'map'])
// What is drawn. Anything else is unwrapped: its children stay, the element goes.
const drawn = new Set(['div', 'p', 'span', 'center', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside',
  'figure', 'figcaption', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'img', 'a', 'b', 'strong',
  'i', 'em', 'u', 'ins', 's', 'del', 'strike', 'code', 'kbd', 'samp', 'tt', 'var', 'sub', 'sup', 'small', 'big', 'mark',
  'br', 'hr', 'details', 'summary', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'blockquote', 'pre', 'abbr', 'cite', 'q', 'font', 'picture'])
export const inlineTags = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 'ins', 's', 'del', 'strike', 'code', 'kbd',
  'samp', 'tt', 'var', 'sub', 'sup', 'small', 'big', 'mark', 'span', 'abbr', 'cite', 'q', 'font', 'br', 'img',
  'picture'])
const attributes = new Set(['align', 'width', 'height', 'src', 'alt', 'href', 'title', 'colspan', 'rowspan', 'open',
  'start'])
// Opening one of these closes an open paragraph, as browsers do.
const closesParagraph = new Set(['div', 'p', 'table', 'ul', 'ol', 'dl', 'blockquote', 'pre', 'hr', 'details',
  'section', 'article', 'header', 'footer', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'center', 'aside', 'nav'])
const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  copy: '©', reg: '®', trade: '™', middot: '·', mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', bull: '•', times: '×', divide: '÷', ensp: '\u2002',
  emsp: '\u2003', thinsp: '\u2009', zwj: '\u200d', zwnj: '\u200c', deg: '°', plusmn: '±', larr: '←', rarr: '→',
  uarr: '↑', darr: '↓', hearts: '♥', star: '☆', check: '✓' }
export function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});/gi, (all, body: string) => {
    if (body[0] !== '#') return named[body.toLowerCase()] ?? all
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd'
  })
}
// Addresses a link may go to: the web, mail, a place in the document, or a path beside it. A picture may come from
// the web, beside the document, or a picture's own data. Nothing else survives; the attribute is dropped.
const scheme = /^\s*([a-z][\w+.-]*):/i
export function safeHref(value: string) {
  const url = value.replace(/[\u0000-\u001f\u007f\s]+/g, ''), kind = scheme.exec(url)?.[1]?.toLowerCase()
  return !kind ? value.trim() : ['http', 'https', 'mailto'].includes(kind) ? value.trim() : undefined
}
export function safeSrc(value: string) {
  const url = value.replace(/[\u0000-\u001f\u007f\s]+/g, ''), kind = scheme.exec(url)?.[1]?.toLowerCase()
  if (!kind) return url.startsWith('//') ? undefined : value.trim()
  if (kind === 'http' || kind === 'https') return value.trim()
  return /^data:image\/(?:png|apng|jpe?g|pjpeg|gif|webp|bmp|svg\+xml|tiff|x-icon|vnd\.microsoft\.icon|avif|heic|heif);base64,[a-z0-9+/=]+$/i.test(url) ? url : undefined
}
function cleanAttrs(tag: string, found: Record<string, string>) { const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(found)) { if (!attributes.has(name)) continue
    if (name === 'href') { if (tag === 'a') { const safe = safeHref(value); if (safe != null) out.href = safe } }
    else if (name === 'src') { if (tag === 'img') { const safe = safeSrc(value); if (safe != null) out.src = safe } }
    else if (name === 'align') { const a = value.trim().toLowerCase()
      if (['left', 'center', 'right', 'justify'].includes(a)) out.align = a }
    else if (name === 'width' || name === 'height') { const size = value.trim().toLowerCase().replace(/px$/, '')
      if (/^\d{1,4}(?:\.\d+)?%?$/.test(size)) out[name] = size }
    else if (name === 'colspan' || name === 'rowspan' || name === 'start') {
      if (/^\d{1,3}$/.test(value.trim())) out[name] = value.trim() }
    else out[name] = value.slice(0, 1000) }
  // A `text-align` in a style says what the `align` attribute does, and the attribute wins when both are given.
  const styled = !out.align && found.style ?
    /(?:^|;)\s*text-align\s*:\s*(left|center|right|justify)\b/i.exec(found.style) :
    null
  if (styled) out.align = styled[1].toLowerCase()
  return out
}
// A comment, a declaration, an end tag, or a start tag with its attributes.
const token = new RegExp([String.raw`<!--[\s\S]*?(?:-->|$)`, String.raw`<!\[CDATA\[[\s\S]*?(?:\]\]>|$)`, '<[!?][^>]*>?',
  String.raw`<\/([a-zA-Z][\w:-]*)\s*>`,
  String.raw`<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>\`]+))?)*)\s*(\/?)>`]
  .join('|'), 'g')
const attribute = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
// The tree of a piece of HTML, safe to draw: at most `limit` elements, the rest left out.
export function parseHtml(source: string, limit = 4000): HNode[] {
  const root: HElement = { tag: '#root', attrs: {}, children: [] }, stack: HElement[] = [root]; let count = 0
  let at = 0, skip = 0, skipDepth = 0, match: RegExpExecArray | null
  const top = () => stack[stack.length - 1]
  const text = (s: string) => { if (!s || skip) return; const value = decodeEntities(s), list = top().children
    const last = list[list.length - 1]
    if (last && !isElement(last)) last.text += value; else list.push({ text: value }) }
  const close = (tag: string) => { const i = stack.map(e => e.tag).lastIndexOf(tag); if (i > 0) stack.length = i }
  token.lastIndex = 0
  while ((match = token.exec(source))) {
    text(source.slice(at, match.index)); at = token.lastIndex
    const [, end, open, attrText = '', selfClosing] = match
    if (end) { const tag = end.toLowerCase()
      if (skip) { if (tag === stack[skip]?.tag) { if (skipDepth > 0) skipDepth--; else { stack.length = skip; skip = 0 } }
        continue }
      close(tag); continue }
    if (!open) continue; const tag = open.toLowerCase()
    // Raw text elements are skipped to their end tag, whatever they hold.
    if (raw.has(tag) && !selfClosing) { const end = new RegExp(`</${tag}\\s*>`, 'ig'); end.lastIndex = at
      const found = end.exec(source); at = token.lastIndex = found ? end.lastIndex : source.length; continue }
    const attrs: Record<string, string> = {}
    for (const a of attrText.matchAll(attribute)) { const name = a[1].toLowerCase()
      if (!(name in attrs)) attrs[name] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '') }
    if (skip) { if (!voids.has(tag) && !selfClosing && tag === stack[skip]?.tag) skipDepth++
      continue }
    if (closesParagraph.has(tag) && stack.some(e => e.tag === 'p')) close('p')
    if (tag === 'li') { const i = stack.map(e => e.tag).lastIndexOf('li')
      if (i > 0 && !stack.slice(i).some(e => e.tag === 'ul' || e.tag === 'ol')) stack.length = i }
    if (tag === 'tr') { const i = stack.map(e => e.tag).lastIndexOf('tr')
      if (i > 0 && !stack.slice(i).some(e => e.tag === 'table')) stack.length = i }
    if (tag === 'td' || tag === 'th') { const i = Math.max(stack.map(e => e.tag).lastIndexOf('td'),
      stack.map(e => e.tag).lastIndexOf('th'))
      if (i > 0 && !stack.slice(i).some(e => e.tag === 'table')) stack.length = i }
    if (dropped.has(tag)) { if (!voids.has(tag) && !selfClosing) {
      const holder: HElement = { tag, attrs: {}, children: [] }
      stack.push(holder); skip = stack.length - 1 } continue }
    if (++count > limit) break
    const element: HElement = { tag, attrs: cleanAttrs(tag, attrs), children: [] }; top().children.push(element)
    if (!voids.has(tag) && !selfClosing) stack.push(element)
  }
  if (at < source.length && (!match || count <= limit)) text(source.slice(at))
  return unwrap(root.children)
}
// Elements that are not drawn give their children to their parent.
function unwrap(list: HNode[]): HNode[] {
  return list.flatMap(n => !isElement(n) ? [n] : drawn.has(n.tag) ? [{ ...n, children: unwrap(n.children) }] :
    unwrap(n.children))
}
// The text of a tree, as a reader would say it.
export function htmlText(list: HNode[]): string {
  return list.map(n => !isElement(n) ? n.text : n.tag === 'br' ? '\n' : n.tag === 'img' ? n.attrs.alt ?? '' :
    htmlText(n.children)).join('')
}
// Whitespace as a page lays it out: runs of it are one space, outside preformatted text.
const collapse = (s: string) => s.replace(/[ \t\r\n\f]+/g, ' ')
const marksOf: Record<string, Node['marks'] & {}> = { b: [{ type: 'bold' }], strong: [{ type: 'bold' }],
  i: [{ type: 'italic' }], em: [{ type: 'italic' }], cite: [{ type: 'italic' }], u: [{ type: 'underline' }],
  ins: [{ type: 'underline' }], s: [{ type: 'strike' }], del: [{ type: 'strike' }], strike: [{ type: 'strike' }],
  code: [{ type: 'code' }], kbd: [{ type: 'code' }], samp: [{ type: 'code' }], tt: [{ type: 'code' }],
  mark: [{ type: 'highlight' }] }
// The tree as the blocks of a document, for every export: paragraphs keep their alignment, a table its rows and
// cells, a picture its address as the page resolves it (`picture`), a disclosure its summary over its content.
export function htmlNodes(list: HNode[], picture: (src: string) => Record<string, unknown>): Node[] {
  const out: Node[] = []
  function inline(nodes: HNode[], marks: Node['marks'] & {}, into: Node[], pre = false) {
    for (const n of nodes) {
      if (!isElement(n)) { const text = pre ? n.text : collapse(n.text)
        if (text) into.push({ type: 'text', text, ...marks.length ? { marks } : {} }); continue }
      if (n.tag === 'br') { into.push({ type: 'hardBreak' }); continue }
      if (n.tag === 'img') { const src = n.attrs.src ?? '', alt = n.attrs.alt ?? ''
        into.push({ type: 'image', attrs: { alt, title: n.attrs.title ?? null, ...picture(src),
          ...Number(n.attrs.width) ? { width: Number(n.attrs.width) } : {} } }); continue }
      const own = n.tag === 'a' && n.attrs.href ? [{ type: 'link', attrs: { href: n.attrs.href } }] :
        marksOf[n.tag] ?? []
      inline(n.children, [...marks, ...own.filter(m => !marks.some(o => o.type === m.type))], into, pre)
    }
  }
  function blocks(nodes: HNode[], align: string | undefined, target: Node[]) { let run: HNode[] = []
    const flush = () => { if (!run.length) return; const content: Node[] = []; inline(run, [], content); run = []
      trim(content); if (content.length) target.push({ type: 'paragraph', attrs: align && align !== 'left' ?
        { textAlign: align } : {}, content }) }
    for (const n of nodes) {
      if (!isElement(n) || inlineTags.has(n.tag)) { run.push(n); continue }; flush()
      const here = n.attrs.align ?? (n.tag === 'center' ? 'center' : align)
      switch (n.tag) {
        case 'hr': target.push({ type: 'horizontalRule' }); break
        case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': { const content: Node[] = []
          inline(n.children, [], content); trim(content)
          if (content.length) target.push({ type: 'heading', attrs: { level: Number(n.tag[1]),
            ...here && here !== 'left' ? { textAlign: here } : {} }, content }); break }
        case 'pre': { const text = htmlText(n.children).replace(/^\n/, '').replace(/\n$/, '')
          target.push({ type: 'codeBlock', attrs: { language: '' },
            ...text ? { content: [{ type: 'text', text }] } : {} })
          break }
        case 'blockquote': { const inner: Node[] = []; blocks(n.children, here, inner)
          if (inner.length) target.push({ type: 'blockquote', content: inner }); break }
        case 'ul': case 'ol': { const items = n.children.filter(c => isElement(c) && c.tag === 'li') as HElement[]
          const content = items.map(li => { const inner: Node[] = []; blocks(li.children, undefined, inner)
            return { type: 'listItem', content: inner.length ? inner : [{ type: 'paragraph' }] } })
          if (content.length) target.push({ type: n.tag === 'ul' ? 'bulletList' : 'orderedList',
            ...n.tag === 'ol' ? { attrs: { start: Number(n.attrs.start) || 1 } } : {}, content }); break }
        case 'table': { const table = tableOf(n, here); if (table) target.push(table); break }
        case 'details': {
          const summary = n.children.find(c => isElement(c) && c.tag === 'summary') as HElement | undefined
          if (summary) { const content: Node[] = []
            inline(summary.children, [{ type: 'bold' }], content); trim(content)
            if (content.length) target.push({ type: 'paragraph', content: [{ type: 'text', text: '▸ ',
              marks: [{ type: 'bold' }] }, ...content] }) }
          blocks(n.children.filter(c => c !== summary), here, target); break }
        default: blocks(n.children, here, target) }
    }; flush()
  }
  function tableOf(table: HElement, align: string | undefined): Node | undefined {
    const rows: HElement[] = []; const gather = (list: HNode[]) => { for (const c of list) if (isElement(c)) {
      if (c.tag === 'tr') rows.push(c); else if (['thead', 'tbody', 'tfoot'].includes(c.tag)) gather(c.children) } }
    gather(table.children); if (!rows.length) return
    const content = rows.map(row => ({ type: 'tableRow', content: (row.children.filter(c => isElement(c) &&
      (c.tag === 'td' || c.tag === 'th')) as HElement[]).map(cell => { const inner: Node[] = []
      blocks(cell.children, cell.attrs.align ?? align, inner)
      return { type: cell.tag === 'th' ? 'tableHeader' : 'tableCell', attrs: { colspan: Number(cell.attrs.colspan) || 1,
        rowspan: Number(cell.attrs.rowspan) || 1 }, content: inner.length ? inner : [{ type: 'paragraph' }] } }) }))
      .filter(row => row.content.length)
    return content.length ? { type: 'table', content } : undefined
  }
  blocks(list, undefined, out); return out
}
// A paragraph's text starts and ends with no space, and keeps no empty run.
function trim(content: Node[]) {
  while (content.length && content[0].text != null && !(content[0].text = content[0].text.replace(/^ +/, '')))
    content.shift()
  while (content.length && content.at(-1)!.text != null &&
    !(content.at(-1)!.text = content.at(-1)!.text!.replace(/ +$/, ''))) content.pop()
  for (let i = 0; i < content.length; i++) if (content[i].type === 'hardBreak') {
    const before = content[i - 1], after = content[i + 1]
    if (before?.text != null) before.text = before.text.replace(/ +$/, '')
    if (after?.text != null) after.text = after.text.replace(/^ +/, '') }
  for (let i = content.length - 1; i >= 0; i--) if (content[i].text === '') content.splice(i, 1)
}
