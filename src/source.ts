import type { EditorDecoration } from 'nsh/base'
// The Markdown source in two inks: what marks the text up (the # of a heading, fences, list bullets, the stars of
// bold, a link's address) is quiet, and a heading's words are bold. No other color: the source reads as text. A
// long file stays plain past these limits.
export const SOURCE_LIMIT = 256 << 10, MARK_LIMIT = 6000
const quiet = 'text-muted-foreground', strong = 'font-bold'
// Code spans whole, then the pairs that open and close a style, a picture or a link with its address, a footnote's
// reference, a tag of HTML, and the single stars round slanted words.
const INLINE = new RegExp('(`+)[^`\\n]+?\\1|\\*\\*|__|~~|==|(!?\\[)[^\\]\\n]*(\\]\\([^)\\n]*\\))|\\[\\^[^\\]\\n]+\\]|' +
  '<\\/?[a-zA-Z][^>\\n]*>|(?<![*\\\\])(\\*)(?![*\\s])[^*\\n]*[^*\\s](\\*)(?!\\*)', 'g')
export function sourceMarks(text: string): EditorDecoration[] {
  const out: EditorDecoration[] = []; if (text.length > SOURCE_LIMIT) return out
  const put = (line: number, from: number, to: number, look: string) => { if (to > from && out.length < MARK_LIMIT)
    out.push({ range: { start: { line, column: from }, end: { line, column: to } }, class: look }) }
  function inline(n: number, line: string, from: number) { INLINE.lastIndex = from
    for (let m = INLINE.exec(line); m; m = INLINE.exec(line)) { const at = m.index, end = at + m[0].length
      if (m[1]) { put(n, at, at + m[1].length, quiet); put(n, end - m[1].length, end, quiet) }
      else if (m[2]) { put(n, at, at + m[2].length, quiet); put(n, end - m[3].length, end, quiet) }
      else if (m[4]) { put(n, at, at + 1, quiet); put(n, end - 1, end, quiet) }
      else put(n, at, end, quiet) } }
  let fence = '', front = '', n = 0
  for (let start = 0; start <= text.length && out.length < MARK_LIMIT; n++) {
    let stop = text.indexOf('\n', start); if (stop < 0) stop = text.length
    const line = text.slice(start, text.charCodeAt(stop - 1) === 13 && stop > start ? stop - 1 : stop)
    start = stop + 1
    // Metadata at the head of the file: its fences are quiet, its lines are left as they are.
    if (!n && /^(---|\+\+\+)[ \t]*$/.test(line)) { front = line.slice(0, 3); put(n, 0, line.length, quiet); continue }
    if (front) { if (new RegExp(front === '---' ? '^(---|\\.\\.\\.)[ \\t]*$' : '^\\+\\+\\+[ \\t]*$').test(line)) {
      front = ''; put(n, 0, line.length, quiet) } continue }
    const fenced = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) { if (fenced && fenced[1][0] === fence[0] && fenced[1].length >= fence.length &&
      !line.slice(fenced[0].length).trim()) { fence = ''; put(n, 0, line.length, quiet) } continue }
    if (fenced) { fence = fenced[1]; put(n, 0, line.length, quiet); continue }
    const quote = /^(?: {0,3}> ?)+/.exec(line); let at = quote ? quote[0].length : 0; put(n, 0, at, quiet)
    const rest = line.slice(at), head = /^ {0,3}#{1,6}(?=[ \t]|$)/.exec(rest)
    if (head) { put(n, at, at + head[0].length, quiet); put(n, at + head[0].length, line.length, strong)
      inline(n, line, at + head[0].length); continue }
    if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(rest)) { put(n, at, line.length, quiet); continue }
    const item = /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?: +\[[ xX]\])?(?= |$)/.exec(rest)
    if (item) { put(n, at + item[0].length - item[0].trimStart().length, at + item[0].length, quiet)
      at += item[0].length }
    inline(n, line, at)
  }
  return out
}
