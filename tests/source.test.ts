import { expect, test } from "nsh/test";
import { MARK_LIMIT, SOURCE_LIMIT, sourceMarks } from "../src/source";

// Each mark as the text it covers and whether it is the bold of a heading.
const marks = (text: string) => { const lines = text.split("\n");
  return sourceMarks(text).map(mark => { const { start, end } = mark.range;
    expect(start.line).toBe(end.line);
    if (mark.fontWeight === "bold") expect(mark.class).toBeUndefined();
    return (mark.fontWeight === "bold" ? "B:" : "") + lines[start.line].slice(start.column, end.column) }) };

test("the source is quiet where Markdown marks the text up, and bold in a heading’s words", () => {
  expect(marks("# 标题 **重**\n\n正文 *斜* `code` 与 [链接](https://e.x/a) ![图](a.png)[^1]")).toEqual([
    "#", "B: 标题 **重**", "**", "**", "*", "*", "`", "`", "[", "](https://e.x/a)", "![", "](a.png)", "[^1]"]);
  expect(marks("- [x] done\n  1. two\n> quote ~~no~~\n> - nested ==hi==\n***\n<u>u</u>")).toEqual([
    "- [x]", "1.", "> ", "~~", "~~", "> ", "-", "==", "==", "***", "<u>", "</u>"]);
});

test("code between fences and the lines of metadata are left as they are, their fences quiet", () => {
  expect(marks("---\ntitle: **x**\n---\n\n```ts\nconst a = `b` // **c**\n# not a heading\n```\n# real")).toEqual([
    "---", "---", "```ts", "```", "#", "B: real"]);
  expect(marks("~~~\n```\n~~~\n+++\n")).toEqual(["~~~", "~~~"]);
  expect(marks("a\r\n## 二 😀\r\n")).toEqual(["##", "B: 二 😀"]);
});

test("columns count UTF-16 units, and a long file stays plain past the limits", () => {
  const [open] = sourceMarks("😀😀 **b**");
  expect([open.range.start.column, open.range.end.column]).toEqual([5, 7]);
  expect(sourceMarks("# a\n".repeat(MARK_LIMIT)).length).toBe(MARK_LIMIT);
  expect(sourceMarks("# a\n" + "x".repeat(SOURCE_LIMIT))).toEqual([]);
});

test("what the page sets in the code face is so in the source, with tables, and the rest is not", () => {
  const set = (text: string) => { const lines = text.split("\n")
    return sourceMarks(text, { fontFamily: "Mono", fontSize: 15 }).filter(mark => mark.fontFamily).map(mark => {
      expect([mark.fontFamily, mark.fontSize, mark.class]).toEqual(["Mono", 15, undefined])
      const { start, end } = mark.range
      return start.line === end.line ? lines[start.line].slice(start.column, end.column) : `${start.line}-${end.line}` }) }
  expect(set("---\na: 1\n---\n# 题\n正文 `x` 与 ``y`z``\n\n```ts\nlet a = `b`\n```\n字")).toEqual([
    "0-2", "`x`", "``y`z``", "6-8"])
  expect(set("| 名 | `n` |\n| :- | -: |\n| 甲 | 1 |\n\na | b\n字\n\n---\n")).toEqual(["0-2"])
  expect(set("$$\na_1 * b_2 * c\n$$\n~~~\nopen")).toEqual(["0-4"])
  expect(sourceMarks("$$\na *b* c\n$$").length).toBe(2)
})

test("#148 heading bold uses measured EditorDecoration.fontWeight and never metric-altering CSS classes", () => {
  const sample = "## Hugo Icy 主题\n\n### Hugo `code` 主题\n\n正文 **粗体** *斜体* `x`"
  const decs = sourceMarks(sample, { fontFamily: "Mono", fontSize: 15 })
  const bolds = decs.filter(d => d.fontWeight === "bold")
  expect(bolds.length).toBe(2)
  // Heading decorations use measured fontWeight rather than class="font-bold" so caret & hit-test metrics stay exact.
  for (const d of decs) {
    expect(d.class ?? "").not.toMatch(/\b(?:font-bold|font-semibold|font-medium|font-mono|text-(?:xs|sm|base|lg|xl))\b/)
  }
  expect(bolds[0]).toEqual({
    range: { start: { line: 0, column: 2 }, end: { line: 0, column: 14 } },
    fontWeight: "bold",
  })
  const inlineCode = decs.find(d => d.fontFamily === "Mono")
  expect(inlineCode).toEqual({
    range: { start: { line: 2, column: 9 }, end: { line: 2, column: 15 } },
    fontFamily: "Mono",
    fontSize: 15,
  })
})

test("#154 standalone single-line $$...$$ gets dimmed delimiters and monospace face without inline italic false positives", () => {
  const code = { fontFamily: "Mono", fontSize: 15 }
  expect(marks("$$x_1 * y_2 * z_3$$")).toEqual(["$$", "$$"])
  expect(marks("  $$ a * b * c $$  ")).toEqual(["$$", "$$"])
  expect(marks("$$a\\$b * c$$")).toEqual(["$$", "$$"])
  const decs = sourceMarks("Before *em*\n  $$ x_1 * y_2 * z_3 $$  \nAfter", code)
  const mathLine = decs.filter(d => d.range.start.line === 1)
  expect(mathLine).toEqual([
    { range: { start: { line: 1, column: 2 }, end: { line: 1, column: 4 } }, class: "text-muted-foreground" },
    { range: { start: { line: 1, column: 21 }, end: { line: 1, column: 23 } }, class: "text-muted-foreground" },
    { range: { start: { line: 1, column: 0 }, end: { line: 1, column: 25 } }, fontFamily: "Mono", fontSize: 15 },
  ])
  // Pipe inside compact math must not flip table mode on for neighboring lines.
  const pipeDecs = sourceMarks("$$|x| + |y|$$\nplain | text", code)
  expect(pipeDecs.filter(d => d.fontFamily)).toEqual([
    { range: { start: { line: 0, column: 0 }, end: { line: 0, column: 13 } }, fontFamily: "Mono", fontSize: 15 },
  ])
  // Guards: fences, frontmatter, multiline math, indented code, empty or inline $$ stay untouched.
  expect(marks("---\n$$x * y$$\n---\n```tex\n$$x * y$$\n```\n$$\n$$x$$\n$$")).toEqual([
    "---", "---", "```tex", "```", "$$", "$$",
  ])
  for (const nonCompact of ["cost $$x *y*$$", "$$x$$ more", "$$a$$ and $$b$$", "$$  $$", "$$$x$$$",
    "$$x\\$$", "    $$x$$"]) {
    const faceMarks = sourceMarks(nonCompact, code).filter(d => d.fontFamily)
    expect(faceMarks).toEqual([])
  }
})
