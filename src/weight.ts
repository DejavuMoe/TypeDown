import process from 'process'
// What a document asks of the page, told from its lines alone before anything is made of them. The page keeps a
// native value of every paragraph, item and cell and takes 1,048,576 entries of them at most, and long before that
// one table of thousands of cells, or one list of thousands of items, holds the window for seconds. The source view
// shows all of them at once. `heavy` is what takes about four seconds or more to show and opens in its source, where
// the switch still brings the page; `beyond` is what the page cannot hold, or not within a quarter of a minute.
export type Weight = 'light' | 'heavy' | 'beyond'
type Limits = { entries: number; cells: number; items: number; layout: number }
const heavy: Limits = { entries: 400_000, cells: 6_000, items: 15_000, layout: 1.5e9 }
const beyond: Limits = { entries: 1_500_000, cells: 20_000, items: 30_000, layout: 6e9 }
const kinds = Object.keys(heavy) as (keyof Limits)[]
// The entries each piece was counted to make: a heading 10, a paragraph 9, a cell 18, an item 12 to 15, a style 9 for
// its two marks, a link 12.
const PARAGRAPH = 10, CELL = 18, ITEM = 14, QUOTE = 14, STYLE = 4.5, LINK = 12
const item = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/, opening = /^[ \t>]*(`{3,}|~{3,})/
const underline = /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
// How often a mark stands in a text, a run of it once, and every end of a line and edge of a cell. Nothing is made of
// what is found: the text may be 8 MiB of nothing else, and past `most` the answer is known.
function many(text: string, mark: string, most = Infinity) { let n = 0
  const each = mark === '\n' || mark === '|'
  for (let at = text.indexOf(mark); at >= 0 && n <= most; at = text.indexOf(mark, at)) { n++
    at += mark.length; if (!each) while (text[at] === mark[0]) at++ }
  return n
}
const bytes = (text: string) => new TextEncoder().encode(text).length
// Whether a line begins with a letter, and so is none of a list, a table's first line, a fence or a heading.
const letter = (c: number) => c > 64 && c !== 96 && c !== 124 && c !== 126
export function measure(text: string, linux: boolean): Limits {
  let entries = 0, layout = 0, table = 0, list = 0
  let columns = 0, cells = 0, items = 0, gap = true, above = 0, lines = 0, from = 0, read = 0, bare = 0
  // A paragraph or a block of code is laid out as one, and the time goes with its lines times its bytes. On Linux it
  // is some thirty times that of the other systems.
  const share = linux ? 1 : 1 / 32, settle = (end: number) => {
    if (lines * (end - from) * 3 * share > heavy.layout)
      layout = Math.max(layout, lines * bytes(text.slice(from, end)) * share) }
  // The marks of styles and links count where they are none of a block of code.
  const style = (end: number) => { const part = text.slice(read, end), enough = beyond.entries / STYLE
    for (const mark of ['*', '`', '~~', '==', '$', '</']) entries += many(part, mark, enough) * STYLE
    entries += many(part, '](', enough) * LINK }
  for (let at = 0, end = 0; at < text.length && entries <= beyond.entries && table <= beyond.cells &&
      list <= beyond.items; at = end + 1) {
    end = text.indexOf('\n', at); if (end < 0) end = text.length
    const first = text.charCodeAt(at), words = letter(first), line = words ? '' : text.slice(at, end)
    // Every two empty lines past the first are one of the page.
    if (!words && !line.trim()) { if (lines > 1) settle(at); lines = 0; gap = true; columns = cells = 0
      if (++bare > 1) entries += PARAGRAPH / 2; continue }; bare = 0
    const fence = words ? undefined : opening.exec(line)?.[1]; if (fence) { settle(at); style(at); from = end + 1
      const close = new RegExp(`^[ \\t>]*${fence}+[ \\t]*$`, 'gm'); close.lastIndex = from
      const last = close.exec(text), stop = last?.index ?? text.length; entries += PARAGRAPH
      lines = many(text.slice(from, stop), '\n'); settle(stop)
      read = end = last ? last.index + last[0].length : text.length
      lines = 0; gap = true; columns = cells = 0; continue }
    // A list goes on past an empty line with an item or an indented line, and ends with any other.
    const next = !words && item.test(line); if (gap && !next && first !== 32 && first !== 9) items = 0
    if (columns) { cells += columns; entries += columns * CELL; if (cells > table) table = cells }
    else if (!words && !gap && underline.test(line) && text.slice(above, at).includes('|')) {
      columns = cells = line.trim().replace(/^[>\s]*\|?|\|$/g, '').split('|').length; entries += columns * CELL }
    else if (next || gap || first === 35) { if (lines > 1) settle(at); from = at; lines = 1
      entries += next ? ITEM : PARAGRAPH + (first === 62 ? QUOTE : 0); if (next && ++items > list) list = items }
    else lines++
    gap = first === 35; above = at
  } settle(text.length); if (read < text.length) style(text.length)
  return { entries, cells: table, items: list, layout }
}
// About how many bytes a page takes while its editor is live. Counted in processes that held 2 to 100 of them: 0.45 MB
// for the editor itself, 280 to 340 bytes for an entry, and 9 to 14 for a character, which is kept more than once.
export const footprint = (source: string) =>
  450_000 + measure(source.replace(/\r\n?/g, '\n'), false).entries * 290 + source.length * 10
// Few documents have the lines, the cells or the length to reach a limit, and the others are told by those alone. A
// table of two columns may be written with one bar to a line.
export function weigh(source: string, linux = process.platform === 'linux'): Weight {
  if (source.length < 2 * heavy.cells) return 'light'
  const text = source.includes('\r') ? source.replace(/\r\n?/g, '\n') : source, lines = many(text, '\n', heavy.items)
  if (lines < heavy.items && many(text, '|', heavy.cells) < heavy.cells / 2 && text.length * STYLE < heavy.entries &&
      !(linux && lines * text.length * 3 > heavy.layout)) return 'light'
  const found = measure(text, linux), over = (limit: Limits) => kinds.some(key => found[key] > limit[key])
  return over(beyond) ? 'beyond' : over(heavy) ? 'heavy' : 'light'
}
