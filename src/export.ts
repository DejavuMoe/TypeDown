import { Buffer } from 'buffer'; import { t } from './commands'; import { diagramImage } from './diagram'
import { basename, documentStamp, pickSave, saveFile } from './disk'; import { createDocument } from './markdown'
import type { Tab } from './workspace'
const style = '@page { size: A4; margin: 18mm } body{margin:auto;max-width:46em;line-height:1.6}' +
  'body{overflow-wrap:anywhere}img{max-width:100%}pre{white-space:pre-wrap}table{border-collapse:collapse}' +
  'td,th{padding:.4em;border:1px solid}@media print { body{max-width:none}a{color:inherit}' +
  'h1,h2,h3{break-after:avoid}tr,img{break-inside:avoid} }'
const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
const figure = /<pre><code class="language-mermaid">([\s\S]*?)<\/code><\/pre>/g
const entities: Record<string, string> = { lt: '<', gt: '>', quot: '"', amp: '&' }
export async function renderExport(source: string, title: string, plain = false, draw = diagramImage) {
  const copy = createDocument(source), drawn = new Map<string, string>()
  const html = copy.editor.getHTML().replace(/<img\b[^>]*>/g, tag => /\balt="([^"]*)"/.exec(tag)?.[1] ?? '')
  if (plain) copy.editor.setContent(html, 'html'); const body = plain ? copy.editor.getText() : html
  let left = 4 << 20, kept = 0; copy.dispose(); for (const [block, code] of plain ? [] : body.matchAll(figure)) {
    const text = code.replace(/&(lt|gt|quot|amp);/g, (_, name) => entities[name])
    const bytes = drawn.has(block) || drawn.size === 16 ? undefined : await draw(text)
    if (bytes && bytes.length <= left) { left -= bytes.length
      drawn.set(block, `<img alt="Mermaid" src="data:image/png;base64,${Buffer.from(bytes).toString('base64')}">`)
    } else if (!drawn.has(block)) kept++
  }; const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `<title>${title.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)}</title><style>${style}</style>`
  const page = `<!doctype html><html><head>${head}</head><body>${body.replace(figure, b => drawn.get(b) ?? b)}`
  return { text: plain ? body : page + '</body></html>', kept } }
export async function exportDocument(tab: Tab, format: 'html' | 'txt', confirm: (p: string) => Promise<boolean>) {
  const current = tab.guard(), title = tab.title().replace(/\.[^.]+$/, '')
  const path = tab.closed || tab.composing ? undefined : await pickSave(`${title}.${format}`, [format])
  if (!path || !current()) return
  if (!path.toLowerCase().endsWith('.' + format)) throw Error(t('请保留导出文件的扩展名', 'Keep the export extension'))
  const expected = await documentStamp(path); if (expected && !await confirm(path) || !current()) return
  const { text, kept } = await renderExport(tab.snapshot(), title, format === 'txt')
  await saveFile(path, text, expected, current)
  const note = kept ? t('，保留为源码的图表 ', ' · Diagrams kept as source ') + kept : ''
  return t('已导出 ', 'Exported ') + basename(path) + note
} // Documents as one block of text to paste into an assistant. Each fence outlasts the backticks of its file.
export function contextBundle(files: { name: string; text: string }[]) {
  return '# Context Bundle\n\n' + files.map(({ name, text }) => {
    const body = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\s+$/, '')
    const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) ?? []).map(run => run.length + 1)))
    return `## File: ${name}\n${fence}markdown\n${body}\n${fence}\n` }).join('\n')
}
