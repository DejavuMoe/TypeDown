// Markdown as TypeDown shows it while it is written: the marks are characters of the text, folded away unless the
// caret is with them. The site's generator and the page to write on in the browser both draw with this.
export const escape = text => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const tags = { '**': 'strong', '*': 'em', '`': 'code', '~~': 's', '==': 'mark' }
// The text of a line with its styled runs. A run the caret is in or against is open.
export function runs(text, caret = -1, from = 0) { let html = '', at = 0
  for (const m of text.matchAll(/(\*\*|~~|==|`|\*)(?=[^\s*])(.+?)(?<=\S)\1/g)) { const start = from + m.index, end = start + m[0].length
    const mark = `<span class="m">${m[1]}</span>`
    html += `${escape(text.slice(at, m.index))}<span class="run${caret >= start && caret <= end ? ' open' : ''}" data-at="${start}" data-to="${end}">${
      mark}<${tags[m[1]]}>${escape(m[2])}</${tags[m[1]]}>${mark}</span>`
    at = m.index + m[0].length }
  return html + escape(text.slice(at)) }
// A line: what it is, and its text with the mark that makes it so.
export function line(text, caret = -1) {
  const m = /^(#{1,6} |> |- \[[ x]\] |[-*] )/.exec(text)
  const kind = !m ? 'p' : m[1][0] === '#' ? 'h' + (m[1].length - 1) : m[1][0] === '>' ? 'quote' : m[1].includes('[x') ? 'task done' :
    m[1].includes('[') ? 'task' : 'item'
  return { kind, html: (m ? `<span class="m">${escape(m[1])}</span>` : '') + runs(text.slice(m?.[1].length ?? 0), caret, m?.[1].length ?? 0) || '<br>' }
}
