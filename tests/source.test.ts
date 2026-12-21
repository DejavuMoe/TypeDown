import { expect, test } from "nsh/test";
import { MARK_LIMIT, SOURCE_LIMIT, sourceMarks } from "../src/source";

// Each mark as the text it covers and whether it is the bold of a heading.
const marks = (text: string) => { const lines = text.split("\n");
  return sourceMarks(text).map(mark => { const { start, end } = mark.range;
    expect(start.line).toBe(end.line);
    return (mark.class === "font-bold" ? "B:" : "") + lines[start.line].slice(start.column, end.column) }) };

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
