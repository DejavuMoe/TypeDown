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
const STYLE_MARKS = ['*', '`', '~~', '==', '$', '</']
const stylePre = /[*`$~=<\]]/
const utf8 = new TextEncoder()
const CHUNK = 65_536
// How often a mark stands in a text, a run of it once, and every end of a line and edge of a cell. Nothing is made of
// what is found: the text may be 8 MiB of nothing else, and past `most` the answer is known.
function many(text: string, mark: string, most = Infinity, from = 0, end = text.length) {
  if (end <= from) return 0
  let n = 0
  const each = mark === '\n' || mark === '|', len = mark.length, m0 = mark.charCodeAt(0)
  for (let at = text.indexOf(mark, from); at >= 0 && at + len <= end && n <= most; at = text.indexOf(mark, at)) {
    n++
    at += len
    if (!each) while (at < end && text.charCodeAt(at) === m0) at++
  }
  return n
}
function isBlankLine(line: string) {
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i)
    if (c > 32 && c < 127) return false
    if (c !== 32 && c !== 9 && c !== 13 && c !== 11 && c !== 12 && c !== 0xa0 && c !== 0xfeff)
      return !line.trim()
  }
  return true
}
function isItem(line: string, q: number, len: number) {
  const ch = line.charCodeAt(q)
  if (ch === 45 || ch === 42 || ch === 43) {
    const next = q + 1
    return next === len || line.charCodeAt(next) === 32 || line.charCodeAt(next) === 9
  }
  if (ch >= 48 && ch <= 57) {
    let j = q + 1; const max = Math.min(len, q + 9)
    while (j < max) { const c = line.charCodeAt(j); if (c < 48 || c > 57) break; j++ }
    if (j < len) {
      const sep = line.charCodeAt(j)
      if (sep === 46 || sep === 41) {
        const next = j + 1
        return next === len || line.charCodeAt(next) === 32 || line.charCodeAt(next) === 9
      }
    }
  }
  return false
}
function underlineCols(line: string, q: number, len: number) {
  let i = q
  if (i < len && line.charCodeAt(i) === 124) i++
  let cells = 0
  for (;;) {
    while (i < len && (line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9)) i++
    if (i === len) return cells
    if (line.charCodeAt(i) === 58) i++
    let dashes = 0
    while (i < len && line.charCodeAt(i) === 45) { dashes++; i++ }
    if (!dashes) return 0
    if (i < len && line.charCodeAt(i) === 58) i++
    cells++
    while (i < len && (line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9)) i++
    if (i === len) return cells
    if (line.charCodeAt(i) !== 124) return 0
    i++
    while (i < len && (line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9)) i++
    if (i === len) return cells
  }
}
function findCloseFence(text: string, from: number, ch: number, flen: number) {
  const needle = String.fromCharCode(ch).repeat(flen)
  for (let pos = text.indexOf(needle, from); pos >= 0; pos = text.indexOf(needle, pos + 1)) {
    let ls = pos
    while (ls > from && text.charCodeAt(ls - 1) !== 10) ls--
    let ok = true
    for (let i = ls; i < pos; i++) {
      const c = text.charCodeAt(i); if (c !== 32 && c !== 9 && c !== 62) { ok = false; break }
    }
    if (!ok) continue
    let end = pos + flen
    while (end < text.length && text.charCodeAt(end) === ch) end++
    while (end < text.length && (text.charCodeAt(end) === 32 || text.charCodeAt(end) === 9)) end++
    if (end === text.length || text.charCodeAt(end) === 10) return [ls, end] as const
  }
  return undefined
}
export function measure(text: string, linux: boolean): Limits {
  let entries = 0, layout = 0, table = 0, list = 0
  let columns = 0, cells = 0, items = 0, gap = true, above = 0, lines = 0, from = 0, read = 0, bare = 0
  const len = text.length
  const maxEntries = beyond.entries, maxCells = beyond.cells, maxItems = beyond.items, maxLayout = beyond.layout
  const heavyLayout = heavy.layout
  // A paragraph or a block of code is laid out as one, and the time goes with its lines times its bytes. On Linux it
  // is some thirty times that of the other systems.
  const share = linux ? 1 : 1 / 32, settle = (end: number) => {
    if (lines * (end - from) * 3 * share > heavyLayout)
      layout = Math.max(layout, lines * utf8.encode(text.slice(from, end)).length * share) }
  // The marks of styles and links count where they are none of a block of code.
  const style = (end: number) => {
    if (end <= read) return
    if (read === 0 && end === len && !stylePre.test(text)) return
    const enough = maxEntries / STYLE
    for (let i = 0; i < STYLE_MARKS.length; i++) {
      entries += many(text, STYLE_MARKS[i], enough, read, end) * STYLE
      if (entries > maxEntries) return
    }
    entries += many(text, '](', enough, read, end) * LINK
  }
  for (let chunkStart = 0; chunkStart < len && entries <= maxEntries && table <= maxCells && list <= maxItems && layout <= maxLayout;) {
    let chunkEnd = chunkStart + CHUNK
    if (chunkEnd >= len) chunkEnd = len
    else {
      const nl = text.indexOf('\n', chunkEnd)
      chunkEnd = nl < 0 ? len : nl + 1
    }
    const slice = chunkStart === 0 && chunkEnd === len ? text : text.slice(chunkStart, chunkEnd)
    const linesArr = slice.split('\n')
    const endsWithNl = chunkEnd > chunkStart && text.charCodeAt(chunkEnd - 1) === 10
    const lineCount = endsWithNl ? linesArr.length - 1 : linesArr.length
    let at = chunkStart, jumped = false
    for (let li = 0; li < lineCount && entries <= maxEntries && table <= maxCells && list <= maxItems && layout <= maxLayout; li++) {
      const line = linesArr[li], lineLen = line.length, end = at + lineLen
      if (lineLen === 0) {
        if (lines > 1) settle(at)
        lines = 0; gap = true; columns = cells = 0
        let run = 1
        while (li + 1 < lineCount && linesArr[li + 1].length === 0) { li++; run++; at++ }
        const was = bare; bare += run
        if (bare > 1) entries += (bare - (was > 1 ? was : 1)) * (PARAGRAPH / 2)
        at++
        continue
      }
      const first = line.charCodeAt(0)
      if (first > 64 && first !== 96 && first !== 124 && first !== 126) {
        bare = 0
        if (gap) items = 0
        if (columns) { cells += columns; entries += columns * CELL; if (cells > table) table = cells }
        else if (gap) { if (lines > 1) settle(at); from = at; lines = 1; entries += PARAGRAPH }
        else lines++
        above = at; at = end + 1
        if (li + 1 < lineCount && linesArr[li + 1].length === 0) {
          if (lines > 1) settle(at)
          lines = 0; gap = true; columns = cells = 0
          let run = 1; li++; at++
          while (li + 1 < lineCount && linesArr[li + 1].length === 0) { li++; run++; at++ }
          bare = run
          if (run > 1) entries += (run - 1) * (PARAGRAPH / 2)
        } else gap = false
        continue
      }
      if (isBlankLine(line)) {
        if (lines > 1) settle(at)
        lines = 0; gap = true; columns = cells = 0
        if (++bare > 1) entries += PARAGRAPH / 2
        at = end + 1
        continue
      }
      bare = 0
      let q = 0
      while (q < lineLen) { const c = line.charCodeAt(q); if (c !== 32 && c !== 9 && c !== 62) break; q++ }
      const ch = q < lineLen ? line.charCodeAt(q) : 0
      if (ch === 96 || ch === 126) {
        let r = q + 1
        while (r < lineLen && line.charCodeAt(r) === ch) r++
        const flen = r - q
        if (flen >= 3) {
          if (lines > 1) settle(at); style(at); from = end + 1
          const last = findCloseFence(text, from, ch, flen), stop = last ? last[0] : len
          entries += PARAGRAPH
          lines = many(text, '\n', Infinity, from, stop); settle(stop)
          read = last ? last[1] : len
          lines = 0; gap = true; columns = cells = 0
          chunkStart = read + 1; jumped = true; break
        }
      }
      // A list goes on past an empty line with an item or an indented line, and ends with any other.
      const next = q < lineLen && isItem(line, q, lineLen)
      if (gap && !next && first !== 32 && first !== 9) items = 0
      if (columns) { cells += columns; entries += columns * CELL; if (cells > table) table = cells }
      else if (!gap && (ch === 124 || ch === 58 || ch === 45)) {
        const cols = underlineCols(line, q, lineLen)
        if (cols > 0) {
          const bar = text.indexOf('|', above)
          if (bar >= 0 && bar < at) {
            columns = cells = cols; entries += columns * CELL
            gap = false; above = at; at = end + 1; continue
          }
        }
        if (next || first === 35) {
          if (lines > 1) settle(at); from = at; lines = 1
          entries += next ? ITEM : PARAGRAPH + (first === 62 ? QUOTE : 0)
          if (next && ++items > list) list = items
        } else lines++
      } else if (next || gap || first === 35) {
        if (lines > 1) settle(at); from = at; lines = 1
        entries += next ? ITEM : PARAGRAPH + (first === 62 ? QUOTE : 0)
        if (next && ++items > list) list = items
      } else lines++
      gap = first === 35; above = at; at = end + 1
    }
    if (!jumped) chunkStart = chunkEnd
  }
  if (entries <= maxEntries && table <= maxCells && list <= maxItems && layout <= maxLayout) {
    if (lines > 1) settle(len)
    if (layout <= maxLayout && read < len) style(len)
  }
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
