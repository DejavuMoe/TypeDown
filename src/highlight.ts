import type { RichDecoration } from 'nsh/base'; import { lookName, type Look } from './themes'
// Code is colored by a scanner that reads each character once: comments, strings, numbers, words that are
// keywords, types, functions or properties, and operators. A block is scanned again only when its text or its
// language changed, and what is too large is left plain.
export type Kind = 'keyword' | 'string' | 'comment' | 'number' | 'type' | 'function' | 'operator' | 'property' |
  'punctuation' | 'added' | 'removed'
export type Token = [from: number, to: number, kind: Kind]
export const BLOCK_LIMIT = 64 << 10, DOCUMENT_LIMIT = 256 << 10
// The two papers' inks for each kind: muted, warm, and legible on the code background of either theme.
export const codeColors: Record<Kind, [light: string, dark: string]> = {
  keyword: ['#9A3E8E', '#D49BD8'], string: ['#4F7A28', '#A8C97F'], comment: ['#8B9099', '#7D8590'],
  number: ['#B5562B', '#F0A070'], type: ['#22789A', '#79C0D9'], function: ['#3657A8', '#8DB2F2'],
  operator: ['#6E737B', '#A9AFB8'], property: ['#9A6A1F', '#E2B66E'], punctuation: ['#7C8088', '#9399A3'],
  added: ['#2F7D3B', '#7CC48A'], removed: ['#B23A3A', '#F08A8A'] }
// Kami Editorial and the Minimal print wear their own inks: the first leans to ink-blue and sand, the second is
// black and grays only, with comments and the quietest tokens set lighter.
export const kamiColors: Record<Kind, string> = {
  keyword: '#7A3B72', string: '#4A6B2A', comment: '#8A8678', number: '#A4502A', type: '#1F6F8B', function: '#1B365D',
  operator: '#6A6759', property: '#8F6420', punctuation: '#7A776B', added: '#2F7D3B', removed: '#A63A32' }
export const monoColors: Record<Kind, string> = {
  keyword: '#000000', string: '#2B2B2B', comment: '#767676', number: '#1A1A1A', type: '#111111', function: '#000000',
  operator: '#444444', property: '#222222', punctuation: '#555555', added: '#1A1A1A', removed: '#1A1A1A' }
// The ink of a kind on a paper: Warm Paper and Charcoal Ink have one each, the others one that is the same by day.
export const codeInk = (kind: Kind, look: Look | boolean) => { const name = lookName(look)
  return name === 'kami' ? kamiColors[kind] : name === 'mono' ? monoColors[kind] :
    codeColors[kind][+(name === 'dark')] }
const italic = (kind: string) => kind === 'comment' ? ' italic' : ''
const classes = Object.fromEntries(Object.entries(codeColors).map(([kind, [light, dark]]) =>
  [kind, `text-[${light}] dark:text-[${dark}]${italic(kind)}`])) as Record<Kind, string>
// Kami Editorial is a light paper: its ink stands in for the light one, and the dark paper is still Charcoal Ink's.
const kamiClasses = Object.fromEntries(Object.entries(codeColors).map(([kind, [, dark]]) =>
  [kind, `text-[${kamiColors[kind as Kind]}] dark:text-[${dark}]${italic(kind)}`])) as Record<Kind, string>
type Family = 'c' | 'py' | 'sh' | 'pwsh' | 'json' | 'yaml' | 'toml' | 'xml' | 'css' | 'sql' | 'md' | 'diff'
type Language = { id: string; label: string; family: Family; keywords: Set<string>; types: Set<string>
  literals: Set<string>; capitalTypes?: boolean; hash?: boolean; backtick?: 'template' | 'raw'; jsx?: boolean
  rust?: boolean; triple?: boolean; nocase?: boolean }
const words = (s: string) => new Set(s.split(' ').filter(Boolean))
const jsKeywords = 'break case catch class const continue debugger default delete do else export extends finally ' +
  'for from function if import in instanceof let new of return static super switch this throw try typeof var void ' +
  'while with yield async await get set as'
const tsKeywords = jsKeywords + ' abstract declare enum implements interface keyof namespace private protected ' +
  'public readonly type infer is satisfies module override unique asserts'
const cTypes = 'int long short char float double void unsigned signed bool size_t int8_t int16_t int32_t int64_t ' +
  'uint8_t uint16_t uint32_t uint64_t wchar_t auto'
const table: [ids: string, label: string, family: Family, keywords: string, types: string, literals: string,
  extra?: Partial<Language>][] = [
  ['js javascript jsx mjs cjs node', 'JavaScript', 'c', jsKeywords, '', 'true false null undefined NaN Infinity',
    { capitalTypes: true, backtick: 'template', jsx: true }],
  ['ts typescript tsx mts cts', 'TypeScript', 'c', tsKeywords, 'string number boolean any unknown never object ' +
    'symbol bigint void', 'true false null undefined', { capitalTypes: true, backtick: 'template', jsx: true }],
  ['rs rust', 'Rust', 'c', 'as async await break const continue crate dyn else enum extern fn for if impl in let ' +
    'loop match mod move mut pub ref return self static struct super trait type unsafe use where while macro_rules',
    'i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Self', 'true false None Some ' +
    'Ok Err', { capitalTypes: true, rust: true }],
  ['go golang', 'Go', 'c', 'break case chan const continue default defer else fallthrough for func go goto if ' +
    'import interface map package range return select struct switch type var', 'bool byte complex64 complex128 ' +
    'error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any',
    'true false nil iota', { backtick: 'raw' }],
  ['c h', 'C', 'c', 'break case const continue default do else enum extern for goto if inline register restrict ' +
    'return sizeof static struct switch typedef union volatile while #include #define #ifdef #ifndef #endif #if ' +
    '#else #elif #pragma #undef', cTypes, 'true false NULL'],
  ['cpp c++ cc cxx hpp hh hxx', 'C++', 'c', 'alignas alignof break case catch class const constexpr const_cast ' +
    'continue decltype default delete do dynamic_cast else enum explicit export extern for friend goto if inline ' +
    'mutable namespace new noexcept operator private protected public reinterpret_cast return sizeof static ' +
    'static_assert static_cast struct switch template this throw try typedef typeid typename union using virtual ' +
    'volatile while co_await co_return co_yield concept requires #include #define #ifdef #ifndef #endif #if #else ' +
    '#pragma', cTypes + ' std string vector map', 'true false nullptr NULL', { capitalTypes: true }],
  ['cs csharp c#', 'C#', 'c', 'abstract as base break case catch checked class const continue default delegate do ' +
    'else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock ' +
    'namespace new operator out override params private protected public readonly ref return sealed sizeof ' +
    'stackalloc static struct switch this throw try typeof unchecked unsafe using virtual volatile while async ' +
    'await var record init get set yield when where', 'bool byte char decimal double float int long object sbyte ' +
    'short string uint ulong ushort void dynamic', 'true false null', { capitalTypes: true }],
  ['java', 'Java', 'c', 'abstract assert break case catch class const continue default do else enum extends final ' +
    'finally for goto if implements import instanceof interface native new package private protected public return ' +
    'static strictfp super switch synchronized this throw throws transient try volatile while var record sealed ' +
    'permits yield', 'boolean byte char double float int long short void String', 'true false null',
    { capitalTypes: true, triple: true }],
  ['kt kotlin kts', 'Kotlin', 'c', 'as break class continue do else for fun if in interface is object package ' +
    'return super this throw try typealias typeof val var when while by catch constructor finally get import init ' +
    'set where abstract annotation companion data enum external final inline inner internal lateinit open operator ' +
    'out override private protected public sealed suspend vararg', 'Int Long Short Byte Double Float Boolean Char ' +
    'String Unit Any Nothing', 'true false null', { capitalTypes: true, triple: true }],
  ['swift', 'Swift', 'c', 'class deinit enum extension func import init let protocol struct subscript typealias var ' +
    'break case continue default defer do else fallthrough for guard if in repeat return switch where while as ' +
    'catch is rethrows throw throws try async await self Self static private public internal open', 'Int Double ' +
    'Float String Bool Character', 'true false nil', { capitalTypes: true }],
  ['py python py3 python3', 'Python', 'py', 'and as assert async await break class continue def del elif else ' +
    'except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield ' +
    'match case', 'int float str bool list dict set tuple bytes object type', 'True False None self cls',
    { capitalTypes: true }],
  ['sh bash shell zsh console shellscript', 'Shell', 'sh', 'if then else elif fi for while until do done case esac ' +
    'function in select return break continue local export readonly declare unset shift source alias exit', '',
    'true false'],
  ['ps1 pwsh powershell ps', 'PowerShell', 'pwsh', 'begin break catch class continue data define do dynamicparam ' +
    'else elseif end enum exit filter finally for foreach from function hidden if in param process return static ' +
    'switch throw trap try until using var while', 'string int bool hashtable array object datetime', '$true $false ' +
    '$null', { nocase: true }],
  ['json jsonc json5 geojson', 'JSON', 'json', '', '', 'true false null'],
  ['yaml yml', 'YAML', 'yaml', '', '', 'true false null yes no on off ~'],
  ['toml', 'TOML', 'toml', '', '', 'true false'],
  ['html htm xhtml vue svelte', 'HTML', 'xml', '', '', ''], ['xml xsd xsl xslt plist', 'XML', 'xml', '', '', ''],
  ['svg', 'SVG', 'xml', '', '', ''],
  ['css', 'CSS', 'css', '', '', ''], ['scss sass less', 'SCSS', 'css', '', '', ''],
  ['sql mysql postgres postgresql sqlite plsql tsql', 'SQL', 'sql', 'select from where and or not insert into ' +
    'values update set delete create table drop alter add column index view primary key foreign references join ' +
    'inner left right full outer cross on as group by order having limit offset union all distinct case when then ' +
    'else end is null like in between exists with returning default constraint unique check begin commit rollback ' +
    'transaction if replace asc desc trigger procedure function returns declare cascade', 'int integer bigint ' +
    'smallint varchar char text boolean bool date time timestamp timestamptz numeric decimal real float double ' +
    'serial uuid json jsonb blob', 'true false null', { nocase: true }],
  ['md markdown mdx', 'Markdown', 'md', '', '', ''], ['diff patch', 'Diff', 'diff', '', '', ''],
]
const languages = new Map<string, Language>()
for (const [ids, label, family, keywords, types, literals, extra] of table) {
  const language: Language = { id: ids.split(' ')[0], label, family, keywords: words(keywords), types: words(types),
    literals: words(literals), hash: family === 'py', ...extra }
  for (const id of ids.split(' ')) languages.set(id, language)
}
// The languages a code block's language field offers, each once under the one name it is best known by; the other
// fence names it reads (`py`, `ts`, `sh`, `yml`) stay as aliases that find it and are still taken as typed.
const canonicalIds: Record<string, string> = { JavaScript: 'javascript', TypeScript: 'typescript', Rust: 'rust',
  Go: 'go', C: 'c', 'C++': 'cpp', 'C#': 'csharp', Java: 'java', Kotlin: 'kotlin', Swift: 'swift', Python: 'python',
  Shell: 'bash', PowerShell: 'powershell', JSON: 'json', YAML: 'yaml', TOML: 'toml', HTML: 'html', XML: 'xml',
  SVG: 'svg', CSS: 'css', SCSS: 'scss', SQL: 'sql', Markdown: 'markdown', Diff: 'diff' }
export type CanonicalLanguage = { id: string; aliases: string[] }
export const canonicalLanguages: CanonicalLanguage[] = [{ id: 'text', aliases: ['txt', 'plain', 'plaintext'] },
  ...table.map(([ids, label]) => { const all = ids.split(' '), id = canonicalIds[label] ?? all[0]
    return { id, aliases: all.filter(name => name !== id) } }),
  { id: 'mermaid', aliases: ['mmd'] }, { id: 'pele', aliases: [] }, { id: 'latex', aliases: ['tex'] }]
// Whether a name is one the field knows, by its own name or an alias.
export const languageKnown = (name: string) => { const q = name.trim().toLowerCase()
  return canonicalLanguages.some(l => l.id === q || l.aliases.includes(q)) }
// The languages whose name or an alias starts with what is typed, one row each; the name typed whole is no suggestion.
export const languageMatches = (query: string, limit = 6) => { const q = query.trim().toLowerCase()
  return canonicalLanguages.filter(l => l.id !== q && (l.id.startsWith(q) || l.aliases.some(a => a.startsWith(q))))
    .map(l => l.id).slice(0, limit) }
export const languageOf = (name: unknown) => languages.get(String(name ?? '').trim().toLowerCase())
// The name a code block shows on its badge: the language's own, or what its fence says.
export const languageLabel = (name: unknown) => languageOf(name)?.label ?? (String(name ?? '').trim() || 'Text')
const number = new RegExp(String.raw`(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|` +
  String.raw`(?:\d[\d_]*(?:\.\d[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?)[a-zA-Z\d_]*`, 'y')
// The spans of a line of Markdown: code, strong text, a link and an autolink.
const inline = /(`+)[^`]+?\1|\*\*[^*\n]+\*\*|__[^_\n]+__|\[[^\]\n]*\]\([^)\n]*\)|<https?:[^>\s]+>/g
const xmlTag = /<\/?([!?]?[A-Za-z][\w:.-]*)/y
const xmlAttr = /[^\s=>"'/]+/y
const rustChar = /'(?:\\(?:x[\da-fA-F]{2}|u\{[\da-fA-F]{1,6}\}|.)|[^\\'\n])'/y
const rustRaw = /b?r(#*)"/y
const shellVar = /\$(?:[\w:]+|[@*#?$!0-9-])/y
const cssHex = /#[\da-fA-F]{3,8}\b/y
const cssWord = /[-@][\w-]+/y
const pwshCmdlet = /^[a-z]+-[a-z]+$/i
const opRegex = /(?:===|!==|\*\*=|<<=|>>=|>>>|\.\.\.|=>|->|::|\+\+|--|&&|\|\||\?\?|[-+*/%=!<>&|^~?:]=?)/y
const space = (c: number) => c === 32 || c === 9 || c === 13
const isSpaceOrNl = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12
const isHex = (c: number) => c >= 48 && c <= 57 || c >= 65 && c <= 70 || c >= 97 && c <= 102
const isAlpha = (c: number) => c >= 65 && c <= 90 || c >= 97 && c <= 122
const isWord = (c: number) => c >= 97 && c <= 122 || c >= 65 && c <= 90 || c >= 48 && c <= 57 || c === 95
const isWordDollar = (c: number) => isWord(c) || c === 36
const isIdentStart = (c: number) => c >= 97 && c <= 122 || c >= 65 && c <= 90 || c === 95 || c === 36 || c >= 0xc0
const isIdentPart = (c: number) => c >= 97 && c <= 122 || c >= 65 && c <= 90 || c >= 48 && c <= 57 || c === 95 || c === 36 || c >= 0xc0
const isPrefix = (c: number) => c === 114 || c === 82 || c === 98 || c === 66 || c === 102 || c === 70 || c === 117 || c === 85 || c === 64 || c === 36
function tokenizeFor(code: string, lang: Language, keepPunct: boolean): Token[] {
  switch (lang.family) {
    case 'diff': return lines(code, line => line.startsWith('+++') || line.startsWith('---') ||
      /^(?:diff|index|similarity|rename|new file|deleted file) /.test(line) ? 'comment' : line[0] === '+' ? 'added' :
      line[0] === '-' ? 'removed' : line.startsWith('@@') ? 'keyword' : undefined)
    case 'md': return markdown(code)
    case 'xml': return markup(code)
    default: return scan(code, lang, keepPunct)
  }
}
// The tokens of `code` in `language` (by its fence name), in order. Unknown languages have none.
export function tokenize(code: string, language: unknown): Token[] {
  const lang = languageOf(language); if (!lang || code.length > BLOCK_LIMIT) return []
  return tokenizeFor(code, lang, true)
}
function lines(code: string, kind: (line: string) => Kind | undefined): Token[] {
  const out: Token[] = []; for (let at = 0; at <= code.length;) { let end = code.indexOf('\n', at)
    if (end < 0) end = code.length; const k = end > at ? kind(code.slice(at, end)) : undefined
    if (k) out.push([at, end, k]); at = end + 1 }; return out
}
function markdown(code: string): Token[] {
  const out: Token[] = []; let fence = ''
  for (let at = 0; at <= code.length;) { let end = code.indexOf('\n', at); if (end < 0) end = code.length
    const line = code.slice(at, end), mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (mark && (!fence || mark.startsWith(fence))) { fence = fence ? '' : mark; out.push([at, end, 'comment']) }
    else if (fence) out.push([at, end, 'string'])
    else if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) out.push([at, end, 'keyword'])
    else { const lead = /^(\s*(?:>\s*)*)([-+*]|\d{1,9}[.)])?\s/.exec(line)
      if (lead?.[2]) out.push([at + lead[1].length, at + lead[1].length + lead[2].length, 'operator'])
      else if (/^\s*>/.test(line)) out.push([at, at + line.indexOf('>') + 1, 'operator'])
      for (const m of line.matchAll(inline)) {
        const from = at + m.index, to = from + m[0].length, c = m[0][0]
        if (c === '`') out.push([from, to, 'string']); else if (c === '[' || c === '<') {
          const split = m[0].indexOf('](')
          if (split > 0) { out.push([from, from + split + 1, 'function']); out.push([from + split + 1, to, 'string']) }
          else out.push([from, to, 'string'])
        } else out.push([from, to, 'keyword']) }
    }; at = end + 1 }; return out
}
function markup(code: string): Token[] {
  const out: Token[] = [], n = code.length; let i = 0
  while (i < n) { const lt = code.indexOf('<', i); if (lt < 0) break; i = lt
    if (code.startsWith('<!--', i)) { const end = code.indexOf('-->', i + 4), to = end < 0 ? n : end + 3
      out.push([i, to, 'comment']); i = to; continue }
    if (code.startsWith('<![CDATA[', i)) { const end = code.indexOf(']]>', i), to = end < 0 ? n : end + 3
      out.push([i, to, 'string']); i = to; continue }
    xmlTag.lastIndex = i; const m = xmlTag.exec(code)
    if (!m) { i++; continue }; out.push([i, i + m[0].length, 'keyword']); i += m[0].length
    for (;;) { while (i < n && isSpaceOrNl(code.charCodeAt(i))) i++; if (i >= n) break
      const c = code.charCodeAt(i)
      if (c === 62 || (c === 47 || c === 63) && code.charCodeAt(i + 1) === 62) {
        const w = c === 62 ? 1 : 2; out.push([i, i + w, 'keyword']); i += w; break }
      xmlAttr.lastIndex = i; const a = xmlAttr.exec(code)
      if (a) { out.push([i, i + a[0].length, 'property']); i += a[0].length; continue }
      if (c === 61) { out.push([i, i + 1, 'operator']); i++; continue }
      if (c === 34 || c === 39) { const end = code.indexOf(c === 34 ? '"' : "'", i + 1), to = end < 0 ? n : end + 1
        out.push([i, to, 'string']); i = to; continue }; i++ }
  }; return out
}
function scan(code: string, lang: Language, keepPunct: boolean): Token[] {
  const out: Token[] = [], n = code.length, family = lang.family, c = family === 'c', css = family === 'css'
  const sharp = family === 'py' || family === 'sh' || family === 'pwsh' || family === 'yaml' || family === 'toml'
  const slashes = c || css || family === 'json', blocks = c || css || family === 'json' || family === 'sql'
  const lineSlashes = slashes && (c || family === 'json' || lang.id === 'scss')
  const tripleLang = !!lang.triple || family === 'py' || family === 'toml'
  const sql = family === 'sql', sh = family === 'sh', pwsh = family === 'pwsh', yaml = family === 'yaml', toml = family === 'toml', json = family === 'json'
  let i = 0, depth = 0, lineStart = true, command = true
  const until = (from: number, end: string) => {
    const at = code.indexOf(end, from); return at < 0 ? n : at + end.length }
  function quoted(from: number, qch: number, triple: boolean, escapes = true) {
    let j = from + (triple ? 3 : 1)
    if (!triple) {
      while (j < n) {
        const ch = code.charCodeAt(j)
        if (escapes && ch === 92) { j += 2; continue }
        if (ch === qch) {
          j++
          if (qch === 39 && sql && code.charCodeAt(j) === 39) { j++; continue }
          return j
        }
        if (ch === 10 && qch !== 96) return j
        j++
      }
      return n
    }
    while (j < n) {
      const ch = code.charCodeAt(j)
      if (escapes && ch === 92) { j += 2; continue }
      if (ch === qch && code.charCodeAt(j + 1) === qch && code.charCodeAt(j + 2) === qch) return j + 3
      j++
    }
    return n
  }
  while (i < n) {
    const cc = code.charCodeAt(i)
    if (cc === 32 || cc === 9 || cc === 13) { i++; continue }
    if (cc === 10) { i++; lineStart = true; command = true; continue }
    const start = i, wasLineStart = lineStart; lineStart = false
    const c1 = i + 1 < n ? code.charCodeAt(i + 1) : 0
    // Fast-path identifiers (the most common token kind); prefixed strings checked inside only when followed by quote/#.
    if (cc >= 97 && cc <= 122 || cc >= 65 && cc <= 90 || cc === 95 || cc >= 0xc0) {
      if ((family === 'py' || c && cc !== 102) && (c1 === 34 || c1 === 39 || c1 === 35 ||
          (c1 === 114 || c1 === 82 || c1 === 98 || c1 === 66 || c1 === 102 || c1 === 70) &&
          (i + 2 < n && (code.charCodeAt(i + 2) === 34 || code.charCodeAt(i + 2) === 39 || code.charCodeAt(i + 2) === 35))) &&
          isPrefix(cc)) {
        if (lang.rust && (cc === 114 || cc === 82 || cc === 98 && c1 === 114)) {
          rustRaw.lastIndex = i; const m = rustRaw.exec(code)
          if (m) { i = until(rustRaw.lastIndex, '"' + m[1]); out.push([start, i, 'string']); continue }
        }
        if (family === 'py' || cc === 98 || cc === 117) {
          let j = i, isRaw = false
          while (j < n && isPrefix(code.charCodeAt(j))) {
            const pc = code.charCodeAt(j); if (pc === 114 || pc === 82 || pc === 64) isRaw = true; j++
          }
          const qch = code.charCodeAt(j)
          if (qch === 34 || qch === 39) {
            const triple = family === 'py' && code.charCodeAt(j + 1) === qch && code.charCodeAt(j + 2) === qch
            i = quoted(j, qch, triple, !isRaw)
            out.push([start, i, 'string']); continue
          }
        }
      }
      i++
      while (i < n) {
        const ch = code.charCodeAt(i)
        if (ch >= 97 && ch <= 122 || ch >= 65 && ch <= 90 || ch >= 48 && ch <= 57 || ch === 95 || ch === 36 || ch >= 0xc0) i++
        else break
      }
      if (sh || pwsh || css) {
        while (i < n) {
          const ch = code.charCodeAt(i)
          if (ch >= 97 && ch <= 122 || ch >= 65 && ch <= 90 || ch >= 48 && ch <= 57 || ch === 95 || ch === 45) i++
          else break
        }
      }
      const text = code.slice(start, i), key = lang.nocase ? text.toLowerCase() : text
      let j = i; while (j < n) { const ch = code.charCodeAt(j); if (ch === 32 || ch === 9 || ch === 13) j++; else break }
      const next = j < n ? code.charCodeAt(j) : 0
      const after = start > 0 ? code.charCodeAt(start - 1) : 0
      const dotted = after === 46 && (start < 2 || code.charCodeAt(start - 2) !== 46)
      let kind: Kind | undefined
      if (json) kind = lang.literals.has(text) ? 'keyword' : undefined
      else if (yaml || toml) kind = (next === 58 && yaml || next === 61 && toml) ? 'property' :
        lang.literals.has(text.toLowerCase()) ? 'keyword' : undefined
      else if (css) kind = next === 40 ? 'function' : depth > 0 && next === 58 &&
        code.charCodeAt(j + 1) !== 58 ? 'property' : depth === 0 && (after === 46 || after === 35) ? 'type' :
        after === 58 ? 'keyword' : undefined
      else if (pwsh && pwshCmdlet.test(text)) kind = 'function'
      else if (!dotted && lang.keywords.has(key)) kind = 'keyword'
      else if (lang.literals.has(key)) kind = 'keyword'
      else if (lang.types.has(key)) kind = 'type'
      else if (sh && command) kind = 'function'
      else if (next === 40 || lang.rust && next === 33 && code.charCodeAt(j + 1) !== 61) kind = 'function'
      else if (lang.capitalTypes && !dotted && cc >= 65 && cc <= 90 && i - start >= 2 &&
        (code.charCodeAt(start + 1) >= 97 && code.charCodeAt(start + 1) <= 122 ||
          code.charCodeAt(start + 1) >= 48 && code.charCodeAt(start + 1) <= 57))
        kind = 'type'
      else if (dotted) kind = 'property'
      else if (lang.jsx && (after === 60 || after === 47 && start >= 2 && code.charCodeAt(start - 2) === 60))
        kind = 'keyword'
      else if (c && next === 58 && code.charCodeAt(j + 1) !== 58) {
        let b = start - 1; const minB = start > 40 ? start - 40 : 0
        while (b >= minB && isSpaceOrNl(code.charCodeAt(b))) b--
        if (b >= minB && (code.charCodeAt(b) === 123 || code.charCodeAt(b) === 44)) kind = 'property'
      }
      if (lang.rust && kind === 'function' && next === 33) i = j + 1
      if (kind) out.push([start, i, kind])
      if (sh) command = false
      continue
    }
    // Fast-path pure punctuation (never matches opRegex or comments/strings).
    if (cc === 40 || cc === 91 || cc === 123) {
      depth++; if (sh && (cc === 40 || cc === 123)) command = true
      i++; if (keepPunct) out.push([start, i, 'punctuation']); continue
    }
    if (cc === 41 || cc === 93 || cc === 125) {
      if (depth > 0) depth--
      i++; if (keepPunct) out.push([start, i, 'punctuation']); continue
    }
    if (cc === 59 || cc === 44) {
      if (sh && cc === 59) command = true
      i++; if (keepPunct) out.push([start, i, 'punctuation']); continue
    }
    // Comments.
    if (cc === 47) {
      if (lineSlashes && c1 === 47) {
        const end = code.indexOf('\n', i + 2); i = end < 0 ? n : end
        out.push([start, i, 'comment']); continue
      }
      if (blocks && c1 === 42) { i = until(i + 2, '*/'); out.push([start, i, 'comment']); continue }
    }
    if (sql && cc === 45 && c1 === 45) {
      const end = code.indexOf('\n', i + 2); i = end < 0 ? n : end
      out.push([start, i, 'comment']); continue
    }
    if (pwsh && cc === 60 && c1 === 35) { i = until(i + 2, '#>'); out.push([start, i, 'comment']); continue }
    if (cc === 35) {
      if (sharp && (!sh || wasLineStart || space(code.charCodeAt(i - 1))) &&
          !(yaml && i > 0 && !space(code.charCodeAt(i - 1)) && code.charCodeAt(i - 1) !== 10)) {
        const end = code.indexOf('\n', i + 1); i = end < 0 ? n : end
        out.push([start, i, 'comment']); continue
      }
      if (c && wasLineStart) {
        if (isIdentStart(c1)) {
          let j = i + 2; while (j < n && isIdentPart(code.charCodeAt(j))) j++
          if (lang.keywords.has(code.slice(i, j))) { i = j; out.push([start, i, 'keyword']); continue }
        }
        if (lang.rust && (c1 === 91 || c1 === 33)) {
          let level = 0, j = i + 1
          for (; j < n; j++) { const ch = code.charCodeAt(j); if (ch === 91) level++; else if (ch === 93 && !--level) { j++; break } }
          i = j; out.push([start, i, 'comment']); continue
        }
      }
      if (css && isHex(c1) && depth > 0) {
        cssHex.lastIndex = i
        if (cssHex.exec(code)) { i = cssHex.lastIndex; out.push([start, i, 'number']); continue }
      }
    }
    // Strings.
    if (cc === 34 || cc === 39 || cc === 96) {
      if (cc === 39 && lang.rust) {
        rustChar.lastIndex = i
        if (rustChar.exec(code)) { i = rustChar.lastIndex; out.push([start, i, 'string']); continue }
        if (isIdentStart(c1)) {
          let j = i + 2; while (j < n && isIdentPart(code.charCodeAt(j))) j++
          i = j; out.push([start, i, 'type']); continue
        }
      }
      if (cc === 96 && !lang.backtick) {
        if (sql) { i = quoted(i, 96, false, false); out.push([start, i, 'property']); continue }
        i++; if (keepPunct) out.push([start, i, 'punctuation']); continue
      }
      const triple = tripleLang && c1 === cc && code.charCodeAt(i + 2) === cc
      const raw = cc === 96 && lang.backtick === 'raw' || (sh || toml || pwsh) && cc === 39
      i = quoted(i, cc, triple, !raw)
      if (json || yaml) {
        let j = i; while (j < n && space(code.charCodeAt(j))) j++
        if (code.charCodeAt(j) === 58) { out.push([start, i, 'property']); continue }
      }
      out.push([start, i, sql && cc === 34 ? 'property' : 'string']); continue
    }
    // Prefixed strings starting with @ or $ (@"...", $"...").
    if ((cc === 64 || cc === 36) && c && (c1 === 34 || c1 === 39 || (c1 === 64 || c1 === 36) &&
        i + 2 < n && (code.charCodeAt(i + 2) === 34 || code.charCodeAt(i + 2) === 39))) {
      let j = i, isRaw = false
      while (j < n && isPrefix(code.charCodeAt(j))) {
        const pc = code.charCodeAt(j); if (pc === 114 || pc === 82 || pc === 64) isRaw = true; j++
      }
      const qch = code.charCodeAt(j)
      if (qch === 34 || qch === 39) {
        i = quoted(j, qch, false, !isRaw)
        out.push([start, i, 'string']); continue
      }
    }
    // Variables of shells and SCSS.
    if (cc === 36 && (sh || pwsh || css)) {
      if (c1 === 123) i = until(i + 2, '}')
      else if (c1 === 40) { i += 2; out.push([start, i, 'operator']); command = true; continue }
      else { shellVar.lastIndex = i; i = shellVar.exec(code) ? shellVar.lastIndex : i + 1 }
      const name = code.slice(start, i).toLowerCase()
      out.push([start, i, lang.literals.has(name) ? 'keyword' : 'property'])
      command = false; continue
    }
    // Numbers.
    if (cc >= 48 && cc <= 57 || cc === 46 && c1 >= 48 && c1 <= 57) {
      if (i === 0 || !isWordDollar(code.charCodeAt(i - 1))) {
        number.lastIndex = i
        if (number.exec(code)) {
          i = number.lastIndex; if (css && code.charCodeAt(i) === 37) i++
          out.push([start, i, 'number']); continue
        }
      }
    }
    // `$`-prefixed identifiers, CSS -/@ words, and PowerShell -Parameter flags.
    if (cc === 36 || css && (cc === 45 || cc === 64) || pwsh && cc === 45 && isAlpha(c1)) {
      if (cc === 36) { i++; while (i < n && isIdentPart(code.charCodeAt(i))) i++ }
      else { cssWord.lastIndex = i; cssWord.exec(code); i = cssWord.lastIndex || i + 1 }
      if (sh || pwsh || css) while (i < n && (isWord(code.charCodeAt(i)) || code.charCodeAt(i) === 45)) i++
      const text = code.slice(start, i), key = lang.nocase ? text.toLowerCase() : text
      let j = i; while (j < n && space(code.charCodeAt(j))) j++
      const next = j < n ? code.charCodeAt(j) : 0
      const after = start > 0 ? code.charCodeAt(start - 1) : 0
      const dotted = after === 46 && (start < 2 || code.charCodeAt(start - 2) !== 46)
      let kind: Kind | undefined
      if (css) kind = cc === 64 ? 'keyword' : next === 40 ? 'function' : depth > 0 && next === 58 &&
        code.charCodeAt(j + 1) !== 58 ? 'property' : depth === 0 && (after === 46 || after === 35) ? 'type' :
        after === 58 ? 'keyword' : undefined
      else if (pwsh && cc === 45) kind = 'operator'
      else if (!dotted && lang.keywords.has(key)) kind = 'keyword'
      else if (lang.literals.has(key)) kind = 'keyword'
      else if (lang.types.has(key)) kind = 'type'
      else if (next === 40) kind = 'function'
      else if (dotted) kind = 'property'
      if (kind) out.push([start, i, kind])
      if (sh) command = false
      continue
    }
    // Decorators and annotations.
    if (cc === 64 && (family === 'py' || c) && isIdentStart(c1)) {
      let j = i + 2; while (j < n && isIdentPart(code.charCodeAt(j))) j++
      i = j; out.push([start, i, 'keyword']); continue
    }
    if (cc === 46 && !(c1 === 46 && code.charCodeAt(i + 2) === 46)) {
      i++; if (keepPunct) out.push([start, i, 'punctuation']); continue
    }
    // Operators and remaining punctuation.
    opRegex.lastIndex = i
    if (opRegex.exec(code)) {
      i = opRegex.lastIndex; out.push([start, i, 'operator'])
      if (sh && (cc === 124 || cc === 38)) command = true
      continue
    }
    i++; if (keepPunct) out.push([start, i, 'punctuation'])
  }
  return out
}
// A code block to color, or the part of it from `from` to `to` (offsets in its text).
export type Part = { pos: number; text: string; language?: unknown; from?: number; to?: number }
// Each colored token costs the native editor a little on every keystroke in a code block, so a document wears at
// most this many: given the parts nearest the view first, the colors go where they are seen.
export const TOKEN_LIMIT = 600
export const HIGHLIGHT_CACHE = 256, HIGHLIGHT_CACHE_BYTES = 4 << 20
// Decorations for parts of a document's code, in the order given, up to `limit` tokens. A block over 64 KiB stays
// plain, and so does what comes after 256 KiB of code. The tokens of recent blocks are kept by text and language
// within both entry-count and byte budgets, so scrolling back and recoloring after an edit scan only what changed.
// `scans` counts the blocks it had to scan, for a check that the same blocks again are not scanned again.
export function createHighlighter(limit = TOKEN_LIMIT, kami: () => boolean = () => false,
  maxEntries = HIGHLIGHT_CACHE, maxBytes = HIGHLIGHT_CACHE_BYTES) {
  const kept = new Map<string, { tokens: Token[]; bytes: number }>()
  let usedBytes = 0
  const drop = (key: string) => { const hit = kept.get(key); if (hit) { usedBytes -= hit.bytes; kept.delete(key) } }
  const weigh = (key: string, tokens: Token[]) => 64 + key.length * 2 + tokens.length * 32
  function tokensOf(part: Part, lang: Language) {
    const key = lang.id + '\n' + part.text, hit = kept.get(key)
    if (hit) { kept.delete(key); kept.set(key, hit); return hit.tokens }
    decorate.scans++
    const tokens = tokenizeFor(part.text, lang, false)
    const bytes = weigh(key, tokens)
    if (bytes <= maxBytes) {
      kept.set(key, { tokens, bytes }); usedBytes += bytes
      for (const [old] of kept) if (kept.size > maxEntries || usedBytes > maxBytes) drop(old); else break
    }
    return tokens
  }
  function decorate(parts: Part[]): RichDecoration[] {
    const out: RichDecoration[] = [], classMap = kami() ? kamiClasses : classes
    let budget = DOCUMENT_LIMIT, room = limit
    for (const part of parts) {
      if (part.text.length > BLOCK_LIMIT) continue
      const lang = languageOf(part.language); if (!lang) continue
      budget -= part.text.length; if (budget < 0 || room <= 0) break
      const start = part.from ?? 0, end = part.to ?? part.text.length
      for (const [from, to, kind] of tokensOf(part, lang)) { if (to > end || room <= 0) break
        if (from < start) continue
        room--
        out.push({ from: part.pos + from, to: part.pos + to, kind: 'inline', attrs: { class: classMap[kind] } })
      }
    }; return out.sort((a, b) => a.from! - b.from!)
  }
  decorate.scans = 0
  decorate.cacheSize = () => kept.size
  decorate.cacheBytes = () => usedBytes
  return decorate
}
