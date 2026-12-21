import { expect, test } from 'nsh/test'
import {
  BLOCK_LIMIT, DOCUMENT_LIMIT, TOKEN_LIMIT, canonicalLanguages, codeColors, createHighlighter, languageKnown, languageLabel,
  languageMatches, languageOf, tokenize,
} from '../src/highlight'

// The tokens of a snippet as `kind:text`, in order.
const spans = (code: string, language: string) =>
  tokenize(code, language).map(([from, to, kind]) => `${kind}:${code.slice(from, to)}`)

test('TypeScript, Rust and Python are read as their keywords, types, functions, strings, numbers and comments', () => {
  expect(spans('const n: number = 0x1F // hex\nexport function area(r: Radius) { return `π${r}` }', 'ts')).toEqual([
    'keyword:const', 'operator::', 'type:number', 'operator:=', 'number:0x1F', 'comment:// hex', 'keyword:export',
    'keyword:function', 'function:area', 'punctuation:(', 'operator::', 'type:Radius', 'punctuation:)', 'punctuation:{',
    'keyword:return', 'string:`π${r}`', 'punctuation:}'])
  expect(spans('#[derive(Debug)]\nfn main() { let s: &str = "hi"; println!("{s}"); \'a\' }', 'rust')).toEqual([
    'comment:#[derive(Debug)]', 'keyword:fn', 'function:main', 'punctuation:(', 'punctuation:)', 'punctuation:{',
    'keyword:let', 'operator::', 'operator:&', 'type:str', 'operator:=', 'string:"hi"', 'punctuation:;',
    'function:println!', 'punctuation:(', 'string:"{s}"', 'punctuation:)', 'punctuation:;', "string:'a'", 'punctuation:}'])
  expect(spans('@cache\ndef f(x=1.5e3):  # note\n    return f"{x}" if x else None', 'python')).toEqual([
    'keyword:@cache', 'keyword:def', 'function:f', 'punctuation:(', 'operator:=', 'number:1.5e3', 'punctuation:)',
    'operator::', 'comment:# note', 'keyword:return', 'string:f"{x}"', 'keyword:if', 'keyword:else', 'keyword:None'])
  // A JSX element is a keyword, and a component the type it is.
  expect(spans('<div title="x"><Card /></div>', 'tsx').filter(s => /div|Card/.test(s))).toEqual(['keyword:div',
    'type:Card', 'keyword:div'])
  expect(spans('/* a\nb */ let x = 1', 'js')[0]).toBe('comment:/* a\nb */')
})

test('JSON, shell and SQL are read as data, commands and queries', () => {
  expect(spans('{"name": "TypeDown", "n": -1.5, "ok": true, "x": null}', 'json')).toEqual([
    'punctuation:{', 'property:"name"', 'operator::', 'string:"TypeDown"', 'punctuation:,', 'property:"n"', 'operator::',
    'operator:-', 'number:1.5', 'punctuation:,', 'property:"ok"', 'operator::', 'keyword:true', 'punctuation:,',
    'property:"x"', 'operator::', 'keyword:null', 'punctuation:}'])
  expect(spans('# setup\nexport PATH="$HOME/bin:$PATH" && echo \'done\' | grep -v x', 'bash')).toEqual([
    'comment:# setup', 'keyword:export', 'operator:=', 'string:"$HOME/bin:$PATH"', 'operator:&&', 'function:echo',
    "string:'done'", 'operator:|', 'function:grep', 'operator:-'])
  expect(spans('SELECT name, COUNT(*) AS n FROM "users" -- all\nWHERE id IN (1, 2) AND note = \'it\'\'s\';', 'sql')).toEqual([
    'keyword:SELECT', 'punctuation:,', 'function:COUNT', 'punctuation:(', 'operator:*', 'punctuation:)', 'keyword:AS',
    'keyword:FROM', 'property:"users"', 'comment:-- all', 'keyword:WHERE', 'keyword:IN', 'punctuation:(', 'number:1',
    'punctuation:,', 'number:2', 'punctuation:)', 'keyword:AND', 'operator:=', "string:'it''s'", 'punctuation:;'])
  expect(spans('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n same', 'diff')).toEqual(['comment:--- a/x',
    'comment:+++ b/x', 'keyword:@@ -1 +1 @@', 'removed:-old', 'added:+new'])
  expect(spans('<a href="#">x</a><!-- c -->', 'html')).toEqual(['keyword:<a', 'property:href', 'operator:=',
    'string:"#"', 'keyword:>', 'keyword:</a', 'keyword:>', 'comment:<!-- c -->'])
  expect(spans('key: "v" # c\nlist: [1, true]', 'yaml')).toEqual(['property:key', 'operator::', 'string:"v"',
    'comment:# c', 'property:list', 'operator::', 'punctuation:[', 'number:1', 'punctuation:,', 'keyword:true', 'punctuation:]'])
})

test('every scan is one pass: tokens are in order, never overlap, and an unclosed string ends at its block', () => {
  const samples: [string, string][] = [['ts', 'let a = "x\\"y" + \'z\' + `t${1}` // c'], ['rust', 'r#"raw"# b\'x\' \'life']
    , ['go', 'x := `raw\\n` + "s"'], ['c', '#include <a.h>\nint main() { return 0; }'], ['css', '.a { color: #fff; }'],
    ['pwsh', '$x = Get-Item -Path "a" # c'], ['toml', '[a]\nb = 1'], ['md', '# T\n\n- **b** `c` [l](u)'], ['sql', "'open"]]
  for (const [language, code] of samples) {
    const tokens = tokenize(code, language); let end = 0
    for (const [from, to] of tokens) { expect(from >= end && to > from && to <= code.length).toBe(true); end = to }
    expect(tokens.length > 0).toBe(true)
  }
  // Pathological blocks cost one pass: an unclosed comment, an unclosed string, a long run of escapes.
  for (const code of ['/*' + 'x'.repeat(60_000), '"' + '\\"'.repeat(30_000), "'".repeat(60_000), '`${'.repeat(20_000)]) {
    const start = performance.now(), tokens = tokenize(code, 'ts')
    expect(performance.now() - start < 250).toBe(true)
    expect(tokens.at(-1)![1] <= code.length).toBe(true)
  }
  expect(tokenize('x'.repeat(BLOCK_LIMIT + 1), 'ts')).toEqual([])
  expect(tokenize('let x = 1', 'klingon')).toEqual([])
})

test('a document is decorated block by block, within 64 KiB a block and 256 KiB in all', () => {
  const decorate = createHighlighter(Infinity)
  const first = decorate([{ pos: 10, text: 'let x = 1', language: 'js' }, { pos: 40, text: 'plain', language: '' },
    { pos: 60, text: 'x = 2', language: 'Python' }])
  // Punctuation stays the text's own color; each kind has the light ink and the dark one.
  expect(first.map(d => [d.from, d.to, d.attrs?.class])).toEqual([
    [10, 13, `text-[${codeColors.keyword[0]}] dark:text-[${codeColors.keyword[1]}]`],
    [16, 17, `text-[${codeColors.operator[0]}] dark:text-[${codeColors.operator[1]}]`],
    [18, 19, `text-[${codeColors.number[0]}] dark:text-[${codeColors.number[1]}]`],
    [62, 63, `text-[${codeColors.operator[0]}] dark:text-[${codeColors.operator[1]}]`],
    [64, 65, `text-[${codeColors.number[0]}] dark:text-[${codeColors.number[1]}]`]])
  expect(decorate([{ pos: 0, text: '// c', language: 'ts' }])[0].attrs?.class).toContain('italic')
  // A block over 64 KiB stays plain, and code after the first 256 KiB of a document does too.
  const big = 'let a = 1\n'.repeat(BLOCK_LIMIT / 10 + 1)
  expect(decorate([{ pos: 0, text: big, language: 'ts' }])).toEqual([])
  const block = 'let a = 1\n'.repeat(6000), runs = Array.from({ length: 6 }, (_, i) => ({ pos: i * 100_000, text: block,
    language: 'ts' })), decorated = decorate(runs)
  const blocks = new Set(decorated.map(d => Math.floor(d.from / 100_000)))
  expect([...blocks]).toEqual(Array.from({ length: Math.floor(DOCUMENT_LIMIT / block.length) }, (_, i) => i))
  // The same blocks again are not scanned again: their tokens are kept by text and language. Counted, not timed,
  // so a busy machine cannot fail it; the bench keeps the time.
  const scanned = decorate.scans; decorate(runs); expect(decorate.scans).toBe(scanned)
})

test('the view wears at most 600 colored tokens: the parts given first, and the lines in sight of a tall block', () => {
  // Each line holds three tokens: `let`, `=` and `1`.
  const decorate = createHighlighter(), line = 'let a = 1\n'
  const colored = decorate([{ pos: 5000, text: line.repeat(150), language: 'ts' },
    { pos: 0, text: line.repeat(150), language: 'ts' }])
  // All 450 of the nearer block, then the first 150 of the farther one, in the document's order.
  expect([colored.length, colored.filter(d => d.from! >= 5000).length]).toEqual([TOKEN_LIMIT, 450])
  expect(colored.filter(d => d.from! < 5000).at(-1)!.to).toBe(500 - 1)
  expect(colored.every((d, i) => !i || colored[i - 1].from! < d.from!)).toBe(true)
  // A tall block is colored between `from` and `to` only, and a token across either edge stays plain.
  const tall = decorate([{ pos: 100, text: line.repeat(1000), language: 'ts', from: 2001, to: 3005 }])
  expect([tall.length, tall[0].from, tall.at(-1)!.to]).toEqual([300, 2106, 3103])
  expect(decorate([{ pos: 0, text: line, language: 'ts', from: 4, to: 4 }])).toEqual([])
})

test('a fence name finds its language by any of its usual names', () => {
  expect(['ts', 'TSX', 'mts', 'rs', 'py3', 'zsh', 'PS1', 'c#', 'c++', 'yml', 'svg', 'postgres', 'patch', 'jsonc', 'kt']
    .map(languageLabel)).toEqual(['TypeScript', 'TypeScript', 'TypeScript', 'Rust', 'Python', 'Shell', 'PowerShell', 'C#',
    'C++', 'YAML', 'SVG', 'SQL', 'Diff', 'JSON', 'Kotlin'])
  expect([languageLabel(''), languageLabel(undefined), languageLabel(' mermaid ')]).toEqual(['Text', 'Text', 'mermaid'])
  expect(languageOf('nope')).toBeUndefined()
})

test('the language list names each language once, and every alias that finds it is still a name the page highlights', () => {
  const ids = canonicalLanguages.map(language => language.id), names = canonicalLanguages.flatMap(l => [l.id, ...l.aliases])
  // No language twice, and no name belongs to two languages.
  expect(new Set(ids).size).toBe(ids.length)
  expect(new Set(names).size).toBe(names.length)
  for (const id of ['javascript', 'typescript', 'rust', 'go', 'c', 'cpp', 'csharp', 'java', 'kotlin', 'swift', 'python', 'bash',
    'powershell', 'json', 'yaml', 'toml', 'html', 'xml', 'css', 'sql', 'markdown', 'diff', 'mermaid', 'pele', 'latex'])
    expect(ids).toContain(id)
  // The names the field offers are the languages' own; the aliases are read as typed, and highlight the same.
  for (const alias of ['py', 'py3', 'python3']) expect(canonicalLanguages.find(l => l.id === 'python')!.aliases).toContain(alias)
  for (const [alias, label] of [['py', 'Python'], ['python3', 'Python'], ['ts', 'TypeScript'], ['tsx', 'TypeScript'],
    ['js', 'JavaScript'], ['sh', 'Shell'], ['zsh', 'Shell'], ['yml', 'YAML'], ['c++', 'C++'], ['cs', 'C#']]) {
    expect(languageKnown(alias)).toBe(true)
    expect(languageLabel(alias)).toBe(label)
  }
  for (const { id } of canonicalLanguages) expect(languageKnown(id)).toBe(true)
  expect(languageKnown('nonsense')).toBe(false)
})

test('typing a few letters of a language offers it once, by its own name, whichever of its names was typed', () => {
  // `pytho` is Python and nothing else: not `python` and `python3`.
  expect(languageMatches('pytho')).toEqual(['python'])
  expect(languageMatches('Py')).toEqual(['python'])
  expect(languageMatches('python3')).toEqual(['python'])
  expect(languageMatches('ts')[0]).toBe('typescript')
  expect(languageMatches('type')).toEqual(['typescript'])
  expect(languageMatches('sh')).toEqual(['bash'])
  expect(languageMatches('yml')).toEqual(['yaml'])
  expect(languageMatches('rus')).toEqual(['rust'])
  // A name typed whole is no suggestion, and a name that starts nothing offers nothing.
  expect(languageMatches('python')).toEqual([])
  expect(languageMatches('rust')).toEqual([])
  expect(languageMatches('qqq')).toEqual([])
  // One row a language even when several of its names start with the same letters; at most six rows.
  expect(languageMatches('c').filter(id => id === 'cpp').length).toBe(1)
  expect(new Set(languageMatches('c')).size).toBe(languageMatches('c').length)
  expect(languageMatches('').length).toBe(6)
  expect(languageMatches('', 100).length).toBe(canonicalLanguages.length)
})
