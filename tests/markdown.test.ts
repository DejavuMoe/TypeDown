import { command, deleteRange, insertContentAt, insertText, setNodeAttribute, setTextSelection, undo } from "nsh/base";
import { expect, test } from "nsh/test";
import { buildIndex, findMatches } from "../src/analysis";
import { alertNode, blocksOf, createDocument, isPlainPasteContext, isPlainPasteText, sizeOf } from "../src/markdown";
import { findNote } from "../src/notes";
import { launch } from "./kit";

// The original source-fidelity cases now also preserve the final newline.
const examples = [
  ["adjacent code fences", '```go\nfmt.Println("one")\n```\n```js\nconst x = 2\n```\n'],
  ["adjacent fences with a blank code line", "```go\nfirst\n\n```\n```js\nsecond\n```\n"],
  ["blank lines in code", "```go\nfirst\n\nthird\n```\n"],
  ["tab indentation in code", "```go\nfunc main() {\n\treturn\n}\n```\n"],
  ["inline math", "Euler: $e^{i\\pi}+1=0$.\n"],
  ["display math", "$$\n\\int_0^1 x^2\\,dx\n$$\n"],
  ["footnotes", "A claim.[^note]\n\n[^note]: Supporting text.\n"],
  ["raw HTML", '<div class="note">\n  <strong>Raw</strong> HTML\n</div>\n'],
  ["nested lists", "- first\n    - nested\n    - second nested\n- last\n"],
  ["table", "| Name | Value |\n| --- | --- |\n| alpha | 1 |\n| beta | 2 |\n"],
  ["paragraphs", "First paragraph with plain text.\n\nSecond paragraph.\n"],
  ["BOM, CRLF and whitespace", "\ufeff\r\n# 标题  \r\n\r\n⛄️  \r\n下一行\r\n\t\r\n"],
  ["empty and blank lines", "\n\n \t\r\n"],
  ["mixed line endings", "a\rb\r\r# heading\r\n\n\nmore\n"],
  ["frontmatter", "---\ntitle: Hello\ntags: [one, two]\n---\n\n# Hello\n"],
  ["references", '[a][one]\n\n[one]: /page "example"\n[unused]: /other\n'],
  ["unusual formatting", "##  Heading ##\n\n__strong__ *test* ==marked== <kbd>ok</kbd>\n\n* * *\n"],
  ["task list and blockquote", "+ [x] hello\n+ [ ] next\n\n> one\n>\n> two\n"],
];

for (const [name, source] of examples) {
  test(`reopen and edit next to ${name}`, () => {
    const first = createDocument(source);
    expect(first.snapshot()).toBe(source);
    first.editor.run(setTextSelection(1));
    expect(first.snapshot()).toBe(source);
    expect(createDocument(first.snapshot()).snapshot()).toBe(source);

    const doc = createDocument("Draft\n\n" + source);
    doc.editor.run(setTextSelection(1, 6));
    doc.editor.run(insertText("Final"));
    expect(doc.snapshot()).toBe("Final\n\n" + source);
    expect(doc.snapshot()).toBe("Final\n\n" + source);
    doc.editor.run(undo());
    expect(doc.snapshot()).toBe("Draft\n\n" + source);
  });
}

// Blocks are read many at a time. What stands beside a block, open or ended, changes nothing in what it is read as.
test("a block reads the same among others as alone", async () => {
  const kinds = [
    "# *A* title", "Setext **title**\n===", "#", "a `code` b", "==marked **bold**== and <u>under</u>", "==open", "- a\n- b\n\n  c",
    "1. *one*\n2. two", "* star", "- [ ] open\n- [x] done\n- plain", "> quoted *text*\nlazy", "> - in\n>\n> - quote",
    "> ```\n> open", "```js\nlet a\n```", "~~~\n```\n~~~", "    indented", "| a | b |\n|---|---|\n| 1 | *2* |",
    "| a |\n| - |\n| 1 | 2 |", "costs $5, then $x_1$", "$$\ny\n$$", "a claim[^n]", "[^n]: a note\n    of two lines", "> [^q]: in a quote",
    "- item\n\n  [^l]: in a list", "see [name] and [text][name]", "[name]: https://example.com", "> [name]: /quoted", "![p](a.png) *x*",
    "![name]", "<div>\nhtml\n</div>", "<pre>\nopen", "- <!-- open", "- <div>\n  x", "a <kbd>k</kbd> <b>", "***", "a\\\n*b*",
    "\\* \\[", "[toc]", "-", "+ \n  a", "*open", "open*", "`open", "```\nopen",
  ];
  const nodes = (source: string, index: number) => {
    const doc = createDocument(source), found = doc.editor.doc.content!.filter(n => n.attrs?.sourceIndex === index);
    doc.dispose();
    return JSON.stringify(found, (key, value) => key === "sourceIndex" ? undefined : value);
  };
  // Every kind stands once after each of a few that could reach over to it, and once in one long document.
  const open = ["==open", "> ```\n> open", "- <!-- open", "[name]: https://example.com", "***", "*open"];
  const sources = [kinds.join("\n\n"), ...open.map(first => kinds.slice(0, -1).flatMap(kind => [first, kind]).join("\n\n"))];
  for (const source of sources) {
    // One call may not run for longer than two seconds under debug runners.
    await new Promise(done => setTimeout(done, 0));
    const doc = createDocument(source), blocks = blocksOf(source);
    expect(doc.snapshot()).toBe(source);
    const read = doc.editor.doc.content!;
    for (const [i, block] of blocks.entries()) {
      const here = JSON.stringify(read.filter(n => n.attrs?.sourceIndex === i), (key, value) =>
        key === "sourceIndex" ? undefined : value);
      if (here !== nodes(block, 0)) throw Error(`Read as something else after ${JSON.stringify(blocks[i - 1])}: ${JSON.stringify(block)}\n${here}`);
    }
    doc.dispose();
  }
});

test("a document that takes in a changed file is the one opened from it, to the byte", () => {
  const strip = (v: unknown) => JSON.stringify(v, (key, value) => key === "sourceIndex" ? undefined : value);
  const base = ["# A *b*", "one", "two **bold**", "- a\n- b", "```js\nlet a\n```", "[^n]: a note", "$$\nx\n$$", "last  "];
  const changes: [string, string][] = [
    ...base.map((block, i): [string, string] => [base.join("\n\n"), base.map((b, k) => k === i ? `new ${block} more` : b).join("\n\n")]),
    ...base.map((_, i): [string, string] => [base.join("\n\n"), base.filter((_, k) => k !== i).join("\n\n")]),
    ...base.map((_, i): [string, string] => [base.join("\r\n\r\n"), base.toSpliced(i, 0, "put *in*").join("\r\n\r\n") + "\r\n"]),
    // The space between blocks and at the ends, and the start of a block that takes in what follows it.
    ["a\n\nb\n", "\n\na\n\n\n\nb"], ["# a\nb", "# a\n\nb"], ["a\n\nb\n\nc", "a\n\n```\nb\n\nc"], ["- a\n\nb", "- a\n\n- b"],
    ["\n---\n\na\n\n---\n", "---\n\na\n\n---\n"], ["x\n\n---\na: b\n---\n\nc", "---\na: b\n---\n\nc"], ["\ufeffa", "b"], ["a\nb", "a\r\nb"],
    ["$$\nx\n$$", "$$\nx\n$$\n\nafter"], ["a", ""],
  ];
  let anew = 0;
  for (const [from, to] of changes) {
    const doc = createDocument(from), fresh = createDocument(to);
    expect(doc.snapshot()).toBe(from);
    if (!doc.adopt(to)) anew++;
    else {
      expect(doc.snapshot()).toBe(to);
      expect(strip(doc.editor.doc)).toBe(strip(fresh.editor.doc));
      // It takes in the next change as well, and goes back.
      if (doc.adopt(from)) expect(doc.snapshot()).toBe(from);
    }
    doc.dispose();
    fresh.dispose();
  }
  // A few are made anew: the byte order mark, the line ends, front matter and a page of nothing but cards.
  expect(anew).toBe(5);
});

test("what was written here before a file changed can still be undone, and is written where it stands", () => {
  const doc = createDocument("one\n\ntwo\n\nthree"), { editor } = doc;
  editor.run(setTextSelection(4));
  editor.run(insertText(" more"));
  editor.run(command("splitBlock"));
  editor.run(insertText("typed"));
  expect(doc.snapshot()).toBe("one more\n\ntyped\n\ntwo\n\nthree");
  expect(doc.adopt("one more\n\ntyped\n\ntwo, changed\n\nthree")).toBeTruthy();
  expect(doc.adopt("zero\n\none more\n\ntyped\n\ntwo, changed\n\nthree")).toBeTruthy();
  editor.run(insertText("!"));
  expect(doc.snapshot()).toBe("zero\n\none more\n\ntyped!\n\ntwo, changed\n\nthree");
  for (let i = 0; i < 8 && editor.can(undo()); i++) editor.run(undo());
  expect(doc.snapshot()).toBe("zero\n\none\n\ntwo, changed\n\nthree");
});

test("the caret stays with its words when a file changes in several places, and beside them when they are gone", () => {
  const near = (from: string, caret: number, to: string) => {
    const doc = createDocument(from), { editor } = doc;
    editor.run(setTextSelection(caret));
    expect(doc.adopt(to)).toBeTruthy();
    editor.run(insertText("§"));
    const next = doc.snapshot();
    doc.dispose();
    return next;
  };
  expect(near("a\n\nb\n\nhere it is\n\nc\n\nd", 12, "A\n\nnew\n\nb\n\nhere it is\n\nC\n\nd"))
    .toBe("A\n\nnew\n\nb\n\nhere §it is\n\nC\n\nd");
  expect(near("a\n\n- one\n- two\n\nb", 13, "A\n\n- one\n- two\n\nB")).toBe("A\n\n- one\n- §two\n\nB");
  // Of the same words in several places, the nearest.
  expect(near("a\n\nx\n\nx\n\nx\n\nb", 10, "A\n\nx\n\nx\n\nx\n\nB")).toBe("A\n\nx\n\nx\n\n§x\n\nB");
  // The block with the caret was written anew: it is still the one after the same block. Or it is gone.
  expect(near("a\n\nb\n\nhere it is\n\nc", 12, "A\n\nnew\n\nb\n\nhere it was, longer\n\nC"))
    .toBe("A\n\nnew\n\nb\n\nhere §it was, longer\n\nC");
  expect(near("a\n\ngone\n\nb", 6, "a\n\nb")).toMatch(/^a§?\n\n§?b$/);
});

// NSH 0.11.1 (#7821) splits and reads a list after an item that leaves an HTML comment open.
test("an open comment in a list before another list reads as two lists without failing", () => {
  const raw = "# A title\n\n- <!-- open\n\n1. *one*\n\nand *more*\n";
  const doc = createDocument(raw), content = doc.editor.doc.content!;
  expect(content.map(n => n.type)).toEqual(["heading", "bulletList", "orderedList", "paragraph"]);
  expect(doc.snapshot()).toBe(raw);
  doc.editor.run(setTextSelection(3));
  doc.editor.run(insertText("x"));
  expect(doc.snapshot()).toBe(raw.replace("# A title", "# A xtitle"));
});

// The parser still gives up on a few malformed list/table mixes (wooorm/markdown-rs#301); keep the defensive fallback.
test("a block the parser gives up on opens as its source, and what follows it as it is", () => {
  const raw = "# A title\n\n- | a |\n  | --- |\n- <\n\nand more\n";
  const doc = createDocument(raw), content = doc.editor.doc.content!;
  expect(content.map(n => n.type)).toEqual(["heading", "codeBlock", "paragraph"]);
  expect(content[1].content![0].text).toBe("- | a |\n  | --- |\n- <");
  expect(doc.snapshot()).toBe(raw);
  doc.editor.run(setTextSelection(3));
  doc.editor.run(insertText("x"));
  expect(doc.snapshot()).toBe(raw.replace("# A title", "# A xtitle"));
  // After a parser failure, the shared codec is reset and reads subsequent formatted Markdown cleanly.
  const next = createDocument("and *more*");
  expect(next.editor.doc.content?.[0].content?.[1]).toMatchObject({ text: "more", marks: [{ type: "italic" }] });
  next.dispose();
});

// NSH 0.11.1 (#7822) preserves an empty heading set over a horizontal rule on a single setContent call.
test("an empty heading after a rule is a heading, read and written", () => {
  createDocument("***").dispose();
  expect(createDocument("#").editor.doc.content![0].type).toBe("heading");
  const doc = createDocument("one\n\ntwo\n");
  doc.editor.run(insertContentAt({ from: 0, to: 10 }, [{ type: "horizontalRule" }, { type: "heading", attrs: { level: 2 } }]));
  expect(doc.snapshot()).toBe("---\n\n## \n");
  // Batched serialization (encodeTogether) preserves an empty heading beside other blocks as well.
  const batch = createDocument("one\n\ntwo\n");
  batch.editor.run(insertContentAt({ from: 0, to: 10 }, [
    { type: "horizontalRule" },
    { type: "heading", attrs: { level: 2 } },
    { type: "paragraph", content: [{ type: "text", text: "after" }] },
  ]));
  expect(batch.snapshot()).toBe("---\n\n## \n\nafter\n");
  batch.dispose();
});

test("a space at the edge of a block is written as a space, and as an entity only where it would mean something else", () => {
  const after = (source: string, at: number, typed: string) => {
    const doc = createDocument(source);
    doc.editor.run(setTextSelection(at));
    doc.editor.run(insertText(typed));
    const written = doc.snapshot(), again = createDocument(written);
    // Read again it is the same blocks with the same words, and it is not written otherwise.
    const words = (d: typeof doc) => d.editor.doc.content!.map(n => [n.type, JSON.stringify(n).match(/"text":"[^"]*"/g)
      ?.map(text => text.slice(8, -1).replace(/\\t/g, " ").trim()).filter(Boolean)]);
    expect(words(again)).toEqual(words(doc));
    expect(again.snapshot()).toBe(written);
    doc.dispose(); again.dispose();
    return written;
  };
  const table = "| a | b |\n| --- | --- |\n| c | d |";
  for (const [source, at, typed, written] of [
    ["word", 5, " ", "word "], ["word", 5, "  ", "word  "], ["word", 5, "\t", "word\t"], ["中文", 3, "，好 ", "中文，好 "],
    ["one\n\ntwo", 4, " ", "one \n\ntwo"], ["# word", 5, " ", "# word "], ["- word", 7, " ", "- word "],
    ["> word", 6, " ", "> word "], ["**bold**", 5, " ", "**bold** "], ["word", 5, "\\ ", "word\\\\ "],
    ["word", 1, "  ", "  word"], ["2026", 1, " ", " 2026"], ["# word", 1, " ", "#  word"], ["> word", 2, " ", ">  word"],
    [table, 4, " ", table.replace("a", " a")], [table, 5, " ", table.replace("a", "a ")],
    // Raw, these would be read as code, as a list of their own, or as a heading.
    ["word", 1, "\t", "&#9;word"], ["word", 1, "    ", "&#32;   word"], ["- word", 3, " ", "- &#32;word"],
    ["word", 1, " - ", "&#32;- word"], ["word", 1, " 1. ", "&#32;1. word"],
    // What is typed as text stays that text, in code as well.
    ["word", 5, "&#32;", "word\\&#32;"],
  ] as [string, number, string, string][]) expect([source, typed, after(source, at, typed)]).toEqual([source, typed, written]);
  const code = createDocument("x");
  code.editor.run(insertContentAt(0, [{ type: "codeBlock", content: [{ type: "text", text: "a&#32;\n&#9;" }] },
    { type: "paragraph", content: [{ type: "text", text: "&#32;", marks: [{ type: "code" }] }] }]));
  expect(code.snapshot()).toContain("a&#32;\n&#9;\n");
  expect(code.snapshot()).toContain("`&#32;`");
});

test("a rich edit preserves raw source on both sides and inside the paragraph", () => {
  const source = '\ufeff---\r\ntitle: A\r\n---\r\n\r\n__body__ and [^1]  \r\nnext\r\n\r\n[^1]: <kbd>Ctrl</kbd>\r\n';
  const doc = createDocument(source);
  const yaml = "---\ntitle: A\n---";
  expect(doc.editor.getText()).toContain(yaml);
  expect(doc.editor.getText()).toContain("[^1]");
  // The metadata is one atom of the page, before the paragraph.
  const start = 2;
  doc.editor.run(setTextSelection(start, start + 4));
  doc.editor.run(insertText("正文"));
  expect(doc.snapshot()).toBe(source.replace("body", "正文"));
  const reopened = createDocument(doc.snapshot());
  expect(reopened.editor.doc.content?.[1].content?.[0].marks?.[0].type).toBe("bold");
});

test("a changed code block retains fence metadata and adjacent code", () => {
  const source = '~~~~ts title="example"\r\nconst x = 1\r\n\r\n~~~~\r\n```js\r\nfoo();\r\n```';
  const doc = createDocument(source);
  doc.editor.run(setTextSelection(11, 12));
  doc.editor.run(insertText("2"));
  expect(doc.snapshot()).toBe(source.replace("x = 1", "x = 2"));
});

test("markdown is editable as native heading, tasks, table and code nodes", () => {
  const doc = createDocument("# Title\n\n- [ ] to do\n\nA | B\n:- | -:\n1 | 2\n\n```js\n42\n```");
  expect(doc.editor.doc.content?.map(node => node.type)).toEqual(["heading", "taskList", "table", "codeBlock"]);
  expect(doc.editor.undoDepth).toBe(0);
  doc.editor.run(setTextSelection(1, 6));
  doc.editor.run(command("toggleBold"));
  expect(doc.snapshot()).toContain("# **Title**");
  expect(doc.editor.undoDepth).toBe(1);
});

test("prose optimization leaves single-item lists and hard breaks to Markdown", () => {
  const doc = createDocument("山谷。\n\n1. 早饭\n\n2026.12.09 天晴。\n\nFirst  \nSecond");
  const blocks = doc.editor.doc.content!;
  expect(blocks.map(block => block.type)).toEqual(["paragraph", "orderedList", "paragraph", "paragraph"]);
  expect(blocks.at(-1)?.content?.[1].type).toBe("hardBreak");
  doc.editor.run(insertText("青"));
  expect(doc.snapshot()).toBe("青山谷。\n\n1. 早饭\n\n2026.12.09 天晴。\n\nFirst  \nSecond");
});

for (const [name, spelling] of [
  ["Bold", "**abc**"], ["Italic", "*abc*"], ["Strike", "~~abc~~"], ["Code", "`abc`"],
  ["Underline", "<u>abc</u>"], ["Highlight", "==abc=="],
]) {
  test(`save and reload ${name}`, () => {
    const doc = createDocument("abc");
    doc.editor.run(setTextSelection(1, 4));
    doc.editor.run(command("toggle" + name));
    expect(doc.snapshot()).toBe(spelling);
    const node = createDocument(doc.snapshot()).editor.doc.content?.[0].content?.[0];
    expect(node?.text).toBe("abc");
    expect(node?.marks?.[0].type).toBe(name.toLowerCase());
  });
}

test("formulae, HTML and footnotes remain visible and editable", () => {
  const source = "A[^id] $a_1 \\, b$\n\n[^id]: Note\n\n$$\nx^2\\,dx\n$$\n\n<div>html</div>";
  const doc = createDocument(source);
  const text = doc.editor.getText();
  for (const value of ["[^id]", "[^id]: Note", "$a_1 \\, b$", "x^2\\,dx", "<div>html</div>"]) {
    expect(text).toContain(value);
  }
  doc.editor.run(setTextSelection(1, 2));
  doc.editor.run(command("toggleBold"));
  expect(doc.snapshot()).toBe("**A**" + source.slice(1));
});

test("resolve local images at the document and keep relative URLs on disk", () => {
  const source = '![Local](../assets/a%20b.png "Title") ![Remote](https://example.org/r.png)';
  const doc = createDocument(source, "/docs/folder/a.md");
  const children = doc.editor.doc.content?.[0].content;
  expect(children?.[0].attrs?.src).toBe("/docs/assets/a b.png");
  // A picture on the web keeps its address: whether it loads is for Preferences to say.
  expect(children?.[2].attrs?.src).toBe("https://example.org/r.png");
  // Other schemes, shared drives and protocol-relative addresses are still none.
  // In Markdown a backslash is escaped by another, so `\\\\server` names the share `\\server`.
  const strange = String.raw`![a](ftp://x/a.png) ![b](//host/b.png) ![c](\\\\server\\c.png) ![d](javascript:x)`;
  const odd = createDocument(strange, "/docs/a.md");
  expect(odd.editor.doc.content![0].content!.filter(n => n.type === "image").map(n => n.attrs?.src))
    .toEqual(["", "", "", ""]);
  expect(odd.snapshot()).toBe(strange);
  odd.dispose();
  doc.editor.insertContent({ type: "image", attrs: { src: "assets/new%20image.png", alt: "New" } });
  expect(doc.snapshot()).toBe("![New](assets/new%20image.png)" + source);
  const win = createDocument("![](assets/file.png)", "C:\\notes\\paper.md");
  expect(win.editor.doc.content?.[0].content?.[0].attrs?.src).toBe("C:\\notes\\assets\\file.png");
  win.editor.insertContent("x");
  expect(win.snapshot()).toBe("x![](assets/file.png)");
});

test("metadata-only transactions do not normalize formatting", () => {
  const source = "\ufeffTitle\r\n=====\r\n\r\n___\r\n";
  const doc = createDocument(source);
  doc.editor.setDecorations("typedown-find", [{ from: 1, to: 6, kind: "inline" }]);
  expect(doc.snapshot()).toBe(source);
  expect(doc.editor.getHTML()).not.toContain("sourceIndex");
});

test("a new paragraph does not merge with the one after an ATX heading", () => {
  const doc = createDocument("# Original\r\nBody\r\n");
  doc.editor.run(command("setParagraph"));
  expect(doc.snapshot()).toBe("Original\r\n\r\nBody\r\n");
  expect(createDocument(doc.snapshot()).editor.doc.content?.length).toBe(2);
});

test("an empty fence takes a nested fence and keeps its language", () => {
  const doc = createDocument('```js title="first"\n```');
  expect(doc.snapshot()).toBe('```js title="first"\n```');
  doc.editor.run(insertText("js\n```\nlast"));
  expect(doc.snapshot()).toBe("````js\njs\n```\nlast\n````");
  expect(createDocument(doc.snapshot()).editor.getText()).toBe("js\n```\nlast");
});

test("stacked marks and literal backslashes reopen as entered", () => {
  const doc = createDocument("");
  const path = "C:\\notes\\demo";
  doc.editor.run(insertText(path));
  doc.editor.run(setTextSelection(1, path.length + 1));
  for (const style of ["Bold", "Italic", "Strike"]) doc.editor.run(command("toggle" + style));
  const back = createDocument(doc.snapshot());
  expect(back.editor.getText()).toBe(path);
  expect(back.editor.doc.content?.[0]?.content?.[0]?.marks?.map(m => m.type).sort()).toEqual(["bold", "italic", "strike"]);
  // Marks that neither Markdown nor TypeDown can spell are not part of the schema.
  expect(() => doc.editor.run(command("toggleSubscript"))).toThrow();
  expect(() => doc.editor.run(command("toggleSuperscript"))).toThrow();
});

test("insert a new formula in a paragraph and undo", () => {
  const doc = createDocument("startend");
  const formula = "$$\nx\\,dx\n$$";
  doc.editor.run(insertContentAt(6, {
    type: "codeBlock", attrs: { language: "latex" }, content: [{ type: "text", text: formula }],
  }));
  expect(doc.snapshot()).toBe("start\n\n" + formula + "\n\nend");
  doc.editor.run(undo());
  expect(doc.snapshot()).toBe("startend");
});

test("a malformed link definition is never duplicated into its referring paragraphs", () => {
  const raw = "See [example][link]\n\n[link]: not a link\n";
  const doc = createDocument(raw);
  expect(doc.editor.getText().split("not a link").length).toBe(2);
  doc.editor.run(insertText("A "));
  expect(doc.snapshot()).toBe("A " + raw);
});

test("different relative paths to the same file keep their original spelling", () => {
  const raw = "![a](./img.png) ![b](img.png) ![c](//example.invalid/blocked.png)";
  const doc = createDocument(raw, "/home/notes/draft.md");
  const nodes = doc.editor.doc.content?.[0].content;
  expect(nodes?.[0].attrs?.src).toBe("/home/notes/img.png");
  expect(nodes?.[4].attrs?.src).toBe("");
  doc.editor.insertContent({ type: "image", attrs: { src: "https://example.invalid/also-blocked.png", alt: "d" } });
  expect(doc.snapshot()).toBe("![d](https://example.invalid/also-blocked.png)" + raw);
});

test("excess table cells remain visible for repair without rejecting escaped pipes", () => {
  const raw = "| A | B |\n| --- | --- |\n| One | Two | Extra |";
  const doc = createDocument(raw);
  expect(doc.editor.getText()).toContain("Extra");
  doc.editor.run(setTextSelection(3, 4));
  doc.editor.run(insertText("Title"));
  expect(doc.snapshot()).toBe(raw.replace("A", "Title"));
  const fixed = createDocument(raw.replace("Two | Extra", "Two \\| Extra"));
  expect(fixed.editor.doc.content?.[0].type).toBe("table");
});

test("a note inside a quote or a list is a note, and an edit changes nothing else of what it is in", () => {
  // What the note is in, with @ where its Markdown is, and what stands under it for a note of two paragraphs.
  const places = [["> Quoted[^1] __text__\n>\n> [^1]: @\n>\n> after", ">     "], ["* item[^1]\n\n  [^1]: @\n* next", "      "],
    ["1) one\n\n   [^1]: @\n2) two", "       "], ["- [ ] task\n\n  [^1]: @", "      "], ["> - deep\n>\n>   [^1]: @", ">       "],
    ["> [^0]: _a_\n> [^1]: @\n> [^2]: b", ">     "]];
  for (const [place, under] of places) {
    const source = `Start\n\n${place.replace("@", '_See_ [PC](https://a.b/c "t") $x_1$')}\n\nEnd\n`, doc = createDocument(source);
    const note = findNote(doc.editor.doc, "1")!;
    expect(note.text).toBe('_See_ [PC](https://a.b/c "t") $x_1$');
    doc.editor.run(insertContentAt(1, "New "));
    expect(doc.snapshot()).toBe("New " + source);
    const now = findNote(doc.editor.doc, "1")!;
    doc.editor.run(setNodeAttribute(now.pos, "text", now.text + " *more*"));
    expect(doc.snapshot()).toBe("New " + source.replace("$x_1$", "$x_1$ *more*"));
    // Lines of its own go under the marks of what it is in, and are the same note when read again.
    for (const text of ["one\ntwo", "one\n\n    two\n    three"]) {
      doc.editor.run(setNodeAttribute(now.pos, "text", text));
      const out = doc.snapshot(), back = createDocument(out);
      expect(out).toContain("\n" + under + "two\n");
      expect([findNote(back.editor.doc, "1")?.text, back.snapshot()]).toEqual([text, out]);
    }
  }
  // Code that looks like a note stays code, and the first line of an item stays the item's.
  for (const source of ["> ```\n> [^1]: code\n> ```", "- [^1]: item", "> text\n> [^1]: in it"]) {
    const doc = createDocument(source);
    expect([findNote(doc.editor.doc, "1"), doc.snapshot()]).toEqual([undefined, source]);
  }
});

test("footnote definitions keep labels, continued paragraphs and adjacent definitions", () => {
  const first = "[^One_a]: *literal* $x_i$\n    next\n\n    second paragraph";
  const second = "[^Two]: ";
  const source = "Look[^One_a]\n" + first + "\n" + second + "\n[ref]: /url\n\n[link][ref]";
  const doc = createDocument(source);
  const blocks = doc.editor.doc.content!;
  expect(blocks.map(n => n.type)).toEqual(["paragraph", "footnoteDef", "footnoteDef", "codeBlock", "paragraph"]);
  expect(blocks[0].content).toEqual([{ type: "text", text: "Look" }, { type: "footnoteRef", attrs: { label: "One_a" } }]);
  const text = first.slice("[^One_a]: ".length);
  expect(blocks[1]).toMatchObject({ type: "footnoteDef", attrs: { label: "One_a", text } });
  expect(blocks[2]).toMatchObject({ type: "footnoteDef", attrs: { label: "Two", text: "" } });
  expect(blocks[4].content).toEqual([{ type: "text", text: "[link][ref]" }]);
  // The note's text is its attribute: changed, the note is written with its indented lines as they were.
  doc.editor.run(setNodeAttribute(7, "text", text.replace("literal", "new")));
  expect(doc.snapshot()).toBe(source.replace("literal", "new"));
  expect(createDocument(doc.snapshot()).editor.doc.content?.[1].attrs?.text).toBe(text.replace("literal", "new"));
  doc.editor.run(undo());
  expect(doc.snapshot()).toBe(source);
});

test("inline TeX is one formula through rich edits and reload, and footnote references are atoms", () => {
  const tex = "x_1^2 * x_2^2 + \\sqrt{a_b} \\, \\$5 + **x** + H~2~O + ==x==";
  const source = `A $${tex}$ [^Foo_a*b*] $$ [^Foo]`;
  const doc = createDocument(source);
  expect(doc.editor.doc.content?.[0].content).toEqual([{ type: "text", text: "A " },
    { type: "mathInline", attrs: { tex } }, { type: "text", text: " " }, { type: "footnoteRef", attrs: { label: "Foo_a*b*" } },
    { type: "text", text: " $$ " }, { type: "footnoteRef", attrs: { label: "Foo" } }]);
  doc.editor.run(setTextSelection(1, 2));
  doc.editor.run(command("toggleBold"));
  expect(doc.snapshot()).toBe("**A**" + source.slice(1));
  expect(createDocument(doc.snapshot()).editor.doc.content).toEqual(doc.editor.doc.content);
  doc.editor.run(setNodeAttribute(3, "tex", tex.replace("sqrt", "sin")));
  expect(doc.snapshot()).toBe("**A**" + source.slice(1).replace("sqrt", "sin"));
  expect(createDocument(doc.snapshot()).editor.doc.content?.[0].content?.[2])
    .toEqual({ type: "mathInline", attrs: { tex: tex.replace("sqrt", "sin") } });
});

test("new inline draft delimiters, footnote labels and TOC are never backslash escaped", () => {
  for (const raw of ["$$", "[^Foo]", "x$$y", "[TOC]", "[tOc]", "[toc]"]) {
    const doc = createDocument("");
    doc.editor.run(insertText(raw));
    expect(doc.snapshot()).toBe(raw);
    // A reference read from the file is an atom of its line, written back as it was typed.
    const back = createDocument(doc.snapshot());
    if (/toc/i.test(raw)) expect(back.editor.doc.content?.[0]).toMatchObject({ type: "toc", attrs: { source: raw } });
    else expect(back.editor.doc.content?.[0].content).toEqual(raw === "[^Foo]" ?
      [{ type: "footnoteRef", attrs: { label: "Foo" } }] : [{ type: "text", text: raw }]);
    expect(back.snapshot()).toBe(raw);
  }
  const source = "Text\n[TOC]\n# Title\n\n[toc]: /file";
  const doc = createDocument(source);
  expect(doc.editor.doc.content?.[1]).toMatchObject({ type: "toc", attrs: { source: "[TOC]" } });
  doc.editor.run(setNodeAttribute(6, "source", "[ToC]"));
  expect(doc.snapshot()).toBe(source.replace("TOC", "ToC"));
});

test("a table of contents keeps its line as written, and one typed is made with Return", async () => {
  const source = "# 甲\r\n\r\n  [toc]  \r\n\r\n## 乙\r\n\r\n- [TOC]\r\n\r\n文\r\n";
  const doc = createDocument(source);
  expect(doc.editor.doc.content?.map(n => n.type)).toEqual(["heading", "toc", "heading", "bulletList", "paragraph"]);
  expect(doc.snapshot()).toBe(source);
  doc.editor.run(setTextSelection(2));
  doc.editor.run(insertText("X"));
  expect(doc.snapshot()).toBe(source.replace("甲", "甲X"));
  // The titles it repeats are no words of the document's, and it is a heading of none.
  const plain = buildIndex(createDocument(source.replace("  [toc]  \r\n\r\n", "")).editor), own = buildIndex(createDocument(source).editor);
  expect([own.words, own.characters, own.headings.length]).toEqual([plain.words, plain.characters, 2]);
  const app = await launch({ platform: "macos", reducedMotion: true });
  await app.type("id:rich", "[toc]");
  expect(app.shows("id:toc")).toBe(false);
  await app.keyboard.press("enter");
  await app.waitFor("id:toc");
  await app.type("id:rich", "Text");
  await app.keyboard.press("mod+/");
  await app.waitFor("id:source");
  expect(app.value("id:source")).toBe("[toc]\n\nText");
});

test("a formatting range around a whole formula leaves its source intact", () => {
  const source = "A $x_1 * x_2 \\pi$ [^Long_name]";
  const doc = createDocument(source);
  doc.editor.run(setTextSelection(3, 4));
  doc.editor.run(command("toggleBold"));
  expect(doc.snapshot()).toBe("A **$x_1 * x_2 \\pi$** [^Long_name]");
  const back = createDocument(doc.snapshot());
  expect(back.editor.doc.content?.[0].content?.[1])
    .toEqual({ type: "mathInline", attrs: { tex: "x_1 * x_2 \\pi" }, marks: [{ type: "bold" }] });
  expect(back.snapshot()).toBe(doc.snapshot());
});

test("Typora scripts, highlight and GFM strikethrough remain distinct after a style edit", () => {
  const raw = "H~2~O x^2^ ==高亮== ~~旧~~ a~i_j~";
  const doc = createDocument(raw);
  const marks = doc.editor.doc.content![0].content!.filter(n => n.marks);
  expect(marks.map(n => n.marks![0].type)).toEqual(["highlight", "strike"]);
  expect(doc.editor.getText()).toBe("H~2~O x^2^ 高亮 旧 a~i_j~");
  doc.editor.run(setTextSelection(1, 2));
  doc.editor.run(command("toggleBold"));
  expect(doc.snapshot()).toBe("**H**" + raw.slice(1));
  const reopened = createDocument(doc.snapshot());
  expect(reopened.editor.getText()).toBe(doc.editor.getText());
  expect(reopened.editor.doc.content?.[0].content?.slice(1)).toEqual(doc.editor.doc.content?.[0].content?.slice(1));
});

test("highlight can span bold and subscript runs without consuming escaped or code examples", () => {
  const source = "A ==bold **within** H~2~O== `x^2^` \\~no\\~ \\^no\\^ \\==no\\== `$` $a_b$";
  const doc = createDocument(source);
  const children = doc.editor.doc.content![0].content!;
  expect(children.find(n => n.text === "within")?.marks?.map(m => m.type)).toEqual(["bold", "highlight"]);
  expect(children.filter(n => n.marks?.some(m => m.type === "highlight")).map(n => n.text)).toEqual(["bold ", "within", " H~2~O"]);
  expect(children.find(n => n.text === "x^2^")?.marks).toEqual([{ type: "code" }]);
  expect(doc.editor.getText()).toBe("A bold within H~2~O x^2^ ~no~ ^no^ ==no== $ $a_b$");
  doc.editor.run(setTextSelection(1, 2));
  doc.editor.run(command("toggleBold"));
  expect(createDocument(doc.snapshot()).editor.getText()).toBe(doc.editor.getText());
});

test("metadata preserves multiline YAML, an indented rule and the document terminator", () => {
  const header = "---\n\ntitle: Lake\nsummary: |\n  ---\n  first\n...";
  const source = "\ufeff" + (header + "\n# Title").replace(/\n/g, "\r\n");
  const doc = createDocument(source);
  expect(doc.editor.doc.content?.[0]).toMatchObject({ type: "frontmatter", attrs: { format: "yaml", source: header } });
  doc.editor.run(setNodeAttribute(0, "source", header.replace("Lake", "Valley")));
  expect(doc.snapshot()).toBe(source.replace("Lake", "Valley"));
  expect(createDocument(doc.snapshot()).editor.doc.content?.[1].type).toBe("heading");
});

test("new literal blocks, original formulae and actual code fences coexist", () => {
  const raw = "$$\na * b\n$$\n\n```latex title\n$$\nx\n$$\n```";
  const doc = createDocument(raw);
  const yaml = "---\ntitle: Example\n---";
  const formula = "$$\n\\frac{1}{2}\n$$";
  const note = "[^Foo]: \u4e00";
  doc.editor.run(insertContentAt(0, [
    { type: "codeBlock", attrs: { language: "yaml" }, content: [{ type: "text", text: yaml }] },
    { type: "paragraph", content: [{ type: "text", text: "[ToC]" }] },
    { type: "codeBlock", attrs: { language: "markdown" }, content: [{ type: "text", text: note }] },
    { type: "codeBlock", attrs: { language: "latex" }, content: [{ type: "text", text: formula }] },
  ]));
  const saved = [yaml, "[ToC]", note, formula, raw].join("\n\n");
  expect(doc.snapshot()).toBe(saved);
  const back = createDocument(saved);
  // Both `$$` blocks read as formulas now, and the fenced block stays the code it is.
  expect(back.editor.doc.content?.map(n => n.attrs?.language ?? n.type)).toEqual(["frontmatter", "toc", "footnoteDef", "mathBlock", "mathBlock", "latex"]);
  doc.editor.run(undo());
  expect(doc.snapshot()).toBe(raw);
});

test("hard breaks stay in pipe tables while inline code retains literal HTML", () => {
  const raw = "| A | B |\n| --- | --- |\n| one<br>two | `<br>` |";
  const doc = createDocument(raw);
  const nodes = doc.editor.doc.content!;
  const cells = nodes[0].content![1].content!;
  const para = cells[0].content![0];
  expect(para.content).toEqual([{ type: "text", text: "one<br>two" }]);
  expect(cells[1].content?.[0].content?.[0]).toMatchObject({ text: "<br>", marks: [{ type: "code" }] });
  para.content!.push({ type: "hardBreak" }, { type: "text", text: "three" });
  doc.editor.setContent(nodes);
  expect(doc.snapshot()).toBe(raw.replace("two", "two<br>three"));
  expect(createDocument(doc.snapshot()).snapshot()).toBe(doc.snapshot());
});

test("pasting extended Markdown into the native editor round trips through source view", async () => {
  const app = await launch({ platform: "macos", reducedMotion: true });
  const raw = "---\ntitle: Water\n---\n\n[ToC]\n\nH~2~O x^2^ ==note== $a_1 * b_2 \\pi$ [^Foo]\n\n[^Foo]: **literal**\n\n$$\nx^2\n$$\n";
  // Source view keeps the BOM separately from its editable text.
  await app.paste("id:rich", { text: "\ufeff" + raw });
  await app.keyboard.press("mod+/");
  // A slow runner may still be building the source view when the key returns.
  await app.waitFor("id:source");
  expect(app.value("id:source")).toBe(raw.trimEnd());
  const back = createDocument(app.value("id:source")!);
  expect(back.editor.doc.content?.map(n => n.attrs?.language ?? n.type)).toEqual(["frontmatter", "toc", "paragraph", "footnoteDef", "mathBlock"]);
  expect(back.editor.getText()).toContain("H~2~O x^2^ note ");
  expect(back.editor.doc.content?.[2].content?.filter(n => n.type === "mathInline")).toEqual([{ type: "mathInline", attrs: { tex: "a_1 * b_2 \\pi" } }]);
  expect(back.snapshot()).toBe(raw.trimEnd());
  expect(app.requests().length).toBe(0);
});

test("unmarked literal text stays unmarked when it resembles an extension", () => {
  const value = "<u>hi</u> a^b^ H~2~O <sup>hi</sup> <sub>lo</sub> <mark>yellow</mark> <U>no</U> a == b ==word== ==";
  const doc = createDocument("");
  doc.editor.run(insertText(value));
  // Only the delimiters TypeDown reads as underline and highlight need an escape to stay text.
  expect(doc.snapshot()).toBe(value.replace(/<\/?u>|(?<=\S)==|==(?=\S|$)/g, "\\$&"));
  const reopened = createDocument(doc.snapshot());
  // A pair of other tags is read as a style on its text, and is written back as it was.
  expect(reopened.editor.doc.content?.[0].content?.map(n => n.text).join("")).toBe(value.replace(/<\/?(sup|sub|mark|U)>/g, ""));
  expect(reopened.snapshot()).toBe(doc.snapshot());
  // Text that reads as a formula has its dollars escaped, and a closing one too when it would open another.
  for (const text of ["\\==a\\==", "\\=x ==", "=== a ==b== ===", "$a==b$ c==d== `e==f==`", "==", "a==", "<u>", "x</u>",
    "$a$ and $b$", "$x$$y$", "价格 $5 与 $x$ 元", "**$x$**"]) {
    const typed = createDocument("");
    typed.editor.run(insertText(text));
    expect(createDocument(typed.snapshot()).editor.doc.content?.[0].content).toEqual([{ type: "text", text }]);
  }
});

test("table formatting preserves local and blocked Markdown images without emitting HTML", () => {
  const raw = "| Local | Remote | Name |\n| --- | --- | --- |\n| ![here](./x.png) | ![there](https://example.invalid/x.png) | item |";
  const doc = createDocument(raw, "/home/notes/doc.md");
  const nodes = doc.editor.doc.content!;
  const row = nodes[0].content![1];
  row.content![2].content![0].content![0].marks = [{ type: "bold" }];
  doc.editor.setContent(nodes);
  expect(doc.snapshot()).toBe(raw.replace("item", "**item**"));
  const back = createDocument(doc.snapshot(), "/home/notes/doc.md");
  const cells = back.editor.doc.content![0].content![1].content!;
  expect(cells[0].content![0].content![0].attrs?.src).toBe("/home/notes/x.png");
  expect(cells[1].content![0].content![0].attrs?.src).toBe("https://example.invalid/x.png");
});

test("literal private-use text cannot collide with extension placeholders", () => {
  const markers = "\ue0000\ue0019\ue0000\ue001" + "\ue000".repeat(500);
  const raw = "A " + markers + " $x_i$ H~2~O [^a_b]";
  // A block that already holds the placeholder characters is kept as editable source.
  const doc = createDocument(raw);
  expect(doc.editor.doc.content?.[0]).toMatchObject({ type: "codeBlock", content: [{ text: raw }] });
  doc.editor.run(setTextSelection(1, 2));
  doc.editor.run(insertText("B"));
  expect(doc.snapshot()).toBe("B" + raw.slice(1));
});

test("typing literal math and footnotes preserves asterisks alongside native Markdown shortcuts", async () => {
  const app = await launch({ platform: "linux", reducedMotion: true });
  const raw = "A $x_1 * y * z^2 + \\pi + \\$5 + **b**$ [^A_b*c*] **bold** H~2~O x^2^ ~~old~~ ==yes==";
  await app.type("id:rich", raw);
  // The formula turns as its dollar closes it, though the typing goes on at once.
  await app.waitFor("id:math-inline");
  expect(app.count("id:math-inline")).toBe(1);
  await app.keyboard.press("mod+/");
  await app.waitFor("id:source");
  expect(app.value("id:source")).toBe(raw);
  const doc = createDocument(raw);
  expect(doc.editor.getText()).toBe("A $x_1 * y * z^2 + \\pi + \\$5 + **b**$ [^A_b*c*] bold H~2~O x^2^ old yes");
});

test("fenced Markdown examples are distinct from footnote definitions", () => {
  const value = "[^id]: note";
  const raw = "```markdown\n" + value + "\n```\n\n" + value;
  const doc = createDocument(raw);
  expect(doc.editor.doc.content?.map(node => node.attrs?.fenced ?? node.type)).toEqual([true, "footnoteDef"]);
  expect(doc.editor.getHTML()).not.toContain("fenced");
  doc.editor.run(insertText("A "));
  expect(doc.snapshot()).toBe(raw.replace(value, "A " + value));
  doc.editor.run(undo());
  expect(doc.snapshot()).toBe(raw);
});

test("prices allow ordinary emphasis while spaced math keeps its delimiters", async () => {
  const app = await launch({ platform: "linux", reducedMotion: true });
  const raw = "Only $5 **or** $10. $ x *v* + y $";
  await app.type("id:rich", raw);
  await app.keyboard.press("mod+/");
  await app.waitFor("id:source");
  expect(app.value("id:source")).toBe(raw);
  const doc = createDocument(raw);
  expect(doc.editor.getText()).toBe("Only $5 or $10. $ x *v* + y $");
  expect(doc.editor.doc.content?.[0].content?.[1]).toMatchObject({ text: "or", marks: [{ type: "bold" }] });
  await app.keyboard.press("mod+n");
  const more = "Some $5 and **bold** $x *foo* y$ `H~2~O x^2^` **end**";
  await app.type("id:rich", more);
  await app.waitFor("id:math-inline");
  expect(app.count("id:math-inline")).toBe(1);
  await app.keyboard.press("mod+/");
  await app.waitFor("id:source");
  expect(app.value("id:source")).toBe(more);
  // A digit right after the closing dollar makes a range of prices, which stays text.
  await app.keyboard.press("mod+n");
  await app.type("id:rich", "From $5-$10 a day");
  await app.wait(80);
  expect(app.count("id:math-inline")).toBe(0);
  await app.keyboard.press("mod+/");
  await app.waitFor("id:source");
  expect(app.value("id:source")).toBe("From $5-$10 a day");
});

test("pasting plain paragraphs retains blank lines and the final caret", async () => {
  const app = await launch({ platform: "linux", reducedMotion: true });
  const raw = "Lake\n\nLake and Lake\n\n\nSea";
  await app.paste("id:rich", { text: raw });
  await app.type("id:rich", "!");
  await app.keyboard.press("mod+/");
  await app.waitFor("id:source");
  expect(app.value("id:source")).toBe(raw + "!");
});

test("disposal releases the document editor once", () => {
  const doc = createDocument("temporary");
  expect(doc.snapshot()).toBe("temporary");
  doc.dispose();
  doc.dispose();
  expect(() => doc.editor.getText()).toThrow();
});

test("fast prose and ATX lines keep their spelling", () => {
  const source = "\ufeff# Title, v2.3 ###\r\n\r\n北京 2026: What's next?\r\n\r\nA ==test== H~2~O";
  const doc = createDocument(source);
  const blocks = doc.editor.doc.content!;
  expect(blocks[0].content?.[0].text).toBe("Title, v2.3");
  expect(blocks[2].content?.map(n => [n.text, n.marks?.[0].type])).toEqual([["A ", undefined], ["test", "highlight"], [" H~2~O", undefined]]);
  doc.editor.run(setTextSelection(1));
  doc.editor.run(insertText("!"));
  expect(doc.snapshot()).toBe(source.replace("Title", "!Title"));
  doc.dispose();
});

test("cached text runs never hide edits in a second block, a format change or undo", () => {
  const d=createDocument("# A\r\n\r\nB\n\nC  \n");
  const ed=d.editor;
  try {
    ed.insertContent("one");
    ed.insertContent(" two ");
    expect(d.snapshot()).toBe("# one two A\r\n\r\nB\n\nC  \n");
    ed.run(setTextSelection(1));
    ed.insertContent("X");
    ed.run(setTextSelection(13));
    ed.insertContent("Y");
    const changed=d.snapshot();
    expect(changed).toContain("Xone two A");
    expect(changed).toContain("Y");
    ed.run(setTextSelection(1,2));
    ed.run(command("toggleBold"));
    expect(d.snapshot()).toContain("**X**");
    ed.run(undo());
    expect(d.snapshot()).toBe(changed);
  } finally { d.dispose(); }
});

test("a table is written as a GFM table whatever its rows and cells were given", () => {
  const table = "| A | B |\n| :---: | --- |\n| ab | c |";
  const edited = (pos: number, ...commands: Parameters<ReturnType<typeof createDocument>["editor"]["run"]>[0][]) => {
    const d = createDocument(table);
    d.editor.run(setTextSelection(pos));
    for (const c of commands) expect(d.editor.run(c)).toBe(true);
    try { return d.snapshot(); } finally { d.dispose(); }
  };
  const cell = (text: string) => `| A | B |\n| :---: | --- |\n| ${text} | c |`;
  expect(edited(17, command("splitBlock"))).toBe(cell("a<br>b"));
  expect(edited(17, command("toggleHeading", { level: 2 }))).toBe(cell("ab"));
  expect(edited(17, command("toggleBulletList"))).toBe(cell("ab"));
  expect(edited(17, command("toggleCodeBlock"), insertText("x\ny"))).toBe(cell("ax yb"));
  expect(edited(17, command("setHorizontalRule"))).toBe(cell("a<br><br>b"));
  expect(edited(17, insertContentAt(17, [{ type: "paragraph", content: [{ type: "text", text: "x|y" }] },
    { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "*z*" }] }] }]))).toMatch(
    /^\| A \| B \|\n\| :---: \| --- \|\n\| a(<br>)?x\\\|y<br>\\\*z\\\*(<br>)?b \| c \|$/);
  expect(edited(4, command("addRowBefore")).split("\n").slice(0, 3)).toEqual(["|  |  |", "| --- | --- |", "| A | B |"]);
  expect(edited(4, command("deleteRow"))).toBe("| ab | c |\n| :---: | --- |");
  expect(edited(17, command("deleteRow"))).toBe("| A | B |\n| :---: | --- |");
});

const marked = (doc: ReturnType<typeof createDocument>, type: string) =>
  [...JSON.stringify(doc.editor.doc).matchAll(/"marks":(\[[^\]]*\]),"text":("(?:[^"\\]|\\.)*")/g)]
    .filter(m => m[1].includes(`"type":"${type}"`)).map(m => JSON.parse(m[2]) as string);

test("underline and highlight are marks spelled around their words, in every kind of block", () => {
  const source = "前 <u>下划线 **粗**</u> 与 ==高 亮==、x==a==y [==链==](https://example.com)\n\n# ==标题==\n\n" +
    "- <u>项</u>\n\n| ==甲== | b |\n| --- | --- |\n| <u>c</u> | d |\n\n==<u>both</u>== ==first  \nsecond==\n";
  const doc = createDocument(source);
  expect(marked(doc, "underline")).toEqual(["下划线 ", "粗", "项", "c", "both"]);
  expect(marked(doc, "highlight")).toEqual(["高 亮", "a", "链", "标题", "甲", "both", "first", "second"]);
  expect(doc.editor.getText()).not.toMatch(/==|<\/?u>/);
  expect(doc.snapshot()).toBe(source);
  // A style edit asks the native writer for each block. The marks it cannot spell are written around their runs.
  for (const word of ["前", "标题", "项", "b", "second"]) {
    const { from, to } = findMatches(buildIndex(doc.editor), word)[0];
    doc.editor.run(setTextSelection(from, to));
    doc.editor.run(command("toggleItalic"));
  }
  expect(doc.snapshot()).toBe(source.replace("前", "*前*").replace("==标题==", "*==标题==*").replace("<u>项</u>", "*<u>项</u>*")
    .replace("| b |", "| *b* |").replace(/==<u>both[^]*$/, "<u>==both==</u> ==first==\\\n*==second==*\n"));
  const back = createDocument(doc.snapshot());
  expect(back.editor.doc.content).toEqual(doc.editor.doc.content);
  // Spaces at the ends of a marked range stay outside the delimiters, which would not close around them.
  const spaced = createDocument("a b  c");
  spaced.editor.run(setTextSelection(2, 6));
  spaced.editor.run(command("toggleHighlight"));
  spaced.editor.run(command("toggleUnderline"));
  expect(spaced.snapshot()).toBe("a <u>==b==</u>  c");
  expect(createDocument(spaced.snapshot()).editor.doc.content![0].content![1]).toEqual(
    { type: "text", marks: [{ type: "underline" }, { type: "highlight", attrs: { color: null } }], text: "b" });
  spaced.editor.run(setTextSelection(1, 7));
  spaced.editor.run(command("unsetAllMarks"));
  expect(spaced.snapshot()).toBe("a b  c");
  // The delimiters nest with the other marks: inside those the whole run has, outside those a part of it has.
  for (const [source, ranges, spelling] of [
    ["x a y", [[1, 6, "Bold"], [3, 4, "Highlight"]], "**x ==a== y**"],
    ["a bc", [[1, 4, "Highlight"], [3, 5, "Bold"]], "==a **b**==**c**"],
    ["[ab](https://example.com) z", [[2, 3, "Underline"]], "[a<u>b</u>](https://example.com) z"],
  ] as [string, [number, number, string][], string][]) {
    const nested = createDocument(source);
    for (const [from, to, style] of ranges) {
      nested.editor.run(setTextSelection(from, to));
      nested.editor.run(command("toggle" + style));
    }
    expect(nested.snapshot()).toBe(spelling);
    expect(createDocument(spelling).editor.doc.content![0].content).toEqual(nested.editor.doc.content![0].content);
  }
});

test("delimiters that close nothing, or stand in code and formulae, stay the text they are", () => {
  for (const source of ["a ==b", "<u>x", "==x ==", "== x==", "===x===", "==a===", "<u></u>", "====", "a == b == c",
    "`==x==` $a==b==c$ \\==no\\== \\<u>no\\</u>", "```\n==x== <u>y</u>\n```", "    ==x=="]) {
    const doc = createDocument(source);
    expect(marked(doc, "highlight").concat(marked(doc, "underline"))).toEqual([]);
    expect(doc.snapshot()).toBe(source);
    doc.editor.run(insertContentAt(1, "!"));
    const back = createDocument(doc.snapshot());
    expect(marked(back, "highlight").concat(marked(back, "underline"))).toEqual([]);
    expect(back.editor.getText()).toBe(doc.editor.getText());
  }
});

test("a selection is copied as Markdown in the file's spelling, and a cut block as its selected text", () => {
  const source = "# Title\n\nSome **bold** and ==marked== text.\n\n* one\n* two\n\n```js\nlet a = 1\n```\n";
  const doc = createDocument(source);
  const copy = (first: string, last: string) => doc.slice(findMatches(buildIndex(doc.editor), first)[0].from,
    findMatches(buildIndex(doc.editor), last)[0].to);
  expect(copy("bold", "marked")).toBe("**bold** and ==marked==");
  expect(copy("old", "mark")).toBe("**old** and ==mark==");
  expect(copy("one", "two")).toBe("* one\n* two");
  expect(copy("tle", "one")).toBe("# tle\n\nSome **bold** and ==marked== text.\n\n- one");
  expect(copy("let", "a =")).toBe("let a =");
  expect(copy("two", "let a")).toBe("- two\n\n```js\nlet a\n```");
  expect(doc.slice(0, 1e9)).toBe(source.trimEnd());
  expect(doc.snapshot()).toBe(source);
});

test("a pair of HTML tags in a line is a style on its text, and is written back as it was", () => {
  const lines = ['写于 <abbr title="网名 &amp; 笔名">**Dejavu Moe**</abbr> 之手', "按 <kbd>Ctrl</kbd>+<kbd>K</kbd>",
    '**<span class="x">in</span> bold** H<sub>2</sub>O x<sup>2</sup>', "一行<br>两行 <b>没有结尾", "空的 <a></a> 与 </i> 孤尾",
    '<span style="color:red">红 *斜* $x<y$</span>', "<u>线</u> ==亮== <mark>m & *</mark>"];
  const text = lines.join("\n\n") + "\n", doc = createDocument(text);
  const content = (block: number) => doc.editor.doc.content![block].content!;
  const tagged = (block: number) => content(block).filter(node => node.marks?.some(mark => mark.type === "htmlSpan"))
    .map(node => node.text ?? node.type);
  expect(content(0).map(node => node.text).join("")).toBe("写于 Dejavu Moe 之手");
  expect(content(0)[1].marks?.map(mark => mark.type + (mark.attrs?.tag ?? "")).sort()).toEqual(["bold", "htmlSpanabbr"]);
  expect([tagged(1), tagged(2), tagged(5)]).toEqual([["Ctrl", "K"], ["in", "2", "2"], ["红 ", "斜", " ", "mathInline"]]);
  // A tag that stands alone, one with no end, an end with no start and a pair with nothing in it stay text.
  expect([tagged(3), tagged(4)]).toEqual([[], []]);
  expect(content(3).map(node => node.text ?? "").join("")).toContain("<b>没有结尾");
  expect(doc.snapshot()).toBe(text);
  // Edited, every line is written again with its tags where they stood and nothing in them escaped.
  for (let block = lines.length - 1; block >= 0; block--) {
    let pos = 1; for (let i = 0; i < block; i++) pos += doc.editor.doc.content![i].content!.reduce(
      (sum, node) => sum + (node.text?.length ?? 1), 0) + 2;
    doc.editor.run(insertContentAt(pos, [{ type: "text", text: "改" }]));
  }
  // A letter typed before bold or underlined text joins it; one before a pair of tags stays outside them.
  expect(doc.snapshot()).toBe(lines.map(line => /^(\*\*|<u>)/.test(line) ? line.replace(/^(\*\*|<u>)/, "$1改") :
    "改" + line).join("\n\n") + "\n");
});

test("a note that begins with a card opens with its caret after it, so what is typed takes nothing's place", () => {
  const front = "---\ntitle: 山\n---";
  for (const [source, edited] of [
    [front + "\n\n# 湖\n", front + "\n\n# 改湖\n"],
    [front + "\n\n[TOC]\n\n- 一\n", front + "\n\n[TOC]\n\n- 改一\n"],
    ["$$\nx\n$$\n\n末\n", "$$\nx\n$$\n\n改末\n"],
    // With nothing after the card there is a line to write on, which is no part of the file while it is empty.
    [front + "\n", front + "\n\n改\n"],
    [front, front + "\n\n改"],
    ["---\n\n$$\nx\n$$\n", "---\n\n$$\nx\n$$\n\n改\n"],
  ]) {
    const doc = createDocument(source);
    expect(doc.editor.selection.type).toBe("text");
    expect(doc.snapshot()).toBe(source);
    doc.editor.run(insertText("改"));
    expect(doc.snapshot()).toBe(edited);
    doc.editor.run(undo());
    expect(doc.snapshot()).toBe(source);
  }
  // The card alone edited, the empty line still stays out of the file.
  const doc = createDocument(front + "\n");
  doc.editor.run(setNodeAttribute(0, "source", "---\ntitle: 湖\n---"));
  expect(doc.snapshot()).toBe("---\ntitle: 湖\n---\n");
});

test("a line break at the edge of a style is written outside it, and a blank line inside one round-trips natively", () => {
  const styled = (text: string, from: number, to: number, name = "bold") => {
    const doc = createDocument("");
    doc.editor.run(insertText(text));
    doc.editor.run(setTextSelection(from, to));
    doc.editor.run(command("toggleMark", { name }));
    return doc.snapshot();
  };
  expect(styled("a\nb", 1, 3)).toBe("**a**\nb");
  expect(styled("a\nb", 2, 4)).toBe("a\n**b**");
  // NSH 0.12.0 (#8953) encodes an empty line inside one styled paragraph via &#10; so re-opening keeps one styled paragraph.
  const blankInside = styled("a\n\nb", 1, 5);
  expect(blankInside).toBe("**a\n&#10;b**");
  const reopened = createDocument(blankInside);
  expect(reopened.editor.doc.content).toEqual([
    { type: "paragraph", attrs: { sourceIndex: 0, textAlign: null }, content: [{ type: "text", text: "a\n\nb", marks: [{ type: "bold" }] }] },
  ]);
  reopened.dispose();
  expect(styled("a\nb", 1, 3, "code")).toBe("`a`\nb");
  // One between two styled words stays inside, as it is read.
  expect(styled("a\nb", 1, 4)).toBe("**a\nb**");
});

// What is on the page, block by block, with each empty line as a dot.
const onPage = (doc: ReturnType<typeof createDocument>) =>
  (doc.editor.doc.content ?? []).map((n) =>
    n.type === "paragraph" && !n.content?.length
      ? "·"
      : n.type + JSON.stringify(n.content ?? n.attrs).replace(/"sourceIndex":\d+,?/g, ""),
  );

test("two empty lines more than the one that parts two blocks are an empty line of the page, and one left over is as well", () => {
  for (const eol of ["\n", "\r\n"])
    for (let n = 0; n < 8; n++)
      for (const [source, before] of [
        [eol.repeat(n) + "# a" + eol, 0],
        ["a" + eol.repeat(n + 2) + "b" + eol, 1],
        ["\ufeff---\nt: 1\n---".replace(/\n/g, eol) + eol.repeat(n + 2) + "b", 1],
      ] as const) {
        const doc = createDocument(source), dots = onPage(doc).map((block) => (block === "·" ? block : "#"));
        expect([source, dots.join("")]).toEqual([source, "#".repeat(before) + "·".repeat(Math.ceil(n / 2)) + "#"]);
        expect(doc.snapshot()).toBe(source);
      }
  // As many come back as were left on the page.
  const doc = createDocument("first\n\nsecond\n");
  doc.editor.run(setTextSelection(6));
  for (let i = 0; i < 4; i++) doc.editor.run(command("splitBlock"));
  expect(onPage(createDocument(doc.snapshot()))).toEqual(onPage(doc));
  expect(doc.snapshot()).toBe("first" + "\n".repeat(10) + "second\n");
});

test("whatever is changed among empty lines or beside them, what is written is read back as the page that was left", async () => {
  const blocks = ["词", "# 题", "- 一\n- 二", "> 引", "```js\nx\n```", "$$\nE\n$$", "| a | b |\n| --- | --- |\n| 1 | 2 |", "---",
    "![](a.png)", "<div>x</div>", "```mermaid\ngraph TD\nA-->B\n```", "有 **粗** 的"];
  let seed = 7, ran = 0;
  const pick = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let round = 0; round < 260; round++) {
    // One call may not run for longer than two seconds.
    if (round % 40 === 0) await new Promise((done) => setTimeout(done, 0));
    const gap = (least: number) =>
      Array.from({ length: least + (pick(3) ? pick(7) : 0) }, () => (pick(6) ? "\n" : "  \n")).join("");
    let source = pick(3) ? "" : gap(0);
    for (let i = 0, count = 2 + pick(4); i < count; i++) source += (i ? "\n" + gap(1) : "") + blocks[pick(blocks.length)];
    source = (source + "\n").replace(/\n/g, pick(4) ? "\n" : "\r\n");
    const doc = createDocument(source), { editor } = doc, blanks = doc.blanks();
    expect(doc.snapshot()).toBe(source);
    if (!blanks.length) continue;
    const { pos } = blanks[pick(blanks.length)], content = editor.doc.content!, k = pick(content.length);
    const start = content.slice(0, k).reduce((sum, node) => sum + sizeOf(node as never), 0), how = pick(6);
    ran++;
    if (how === 0) editor.run(insertContentAt(pos, "字"));
    if (how === 1) editor.run(deleteRange({ from: pos - 1, to: pos + 1 }));
    if (how === 2) editor.run(setTextSelection(pos)), editor.run(command("splitBlock"));
    if (how === 3 && content.length > 2) editor.run(deleteRange({ from: start, to: start + sizeOf(content[k] as never) }));
    if (how === 4) editor.run(insertContentAt(start, { type: "paragraph", content: [{ type: "text", text: "新" }] }));
    if (how === 5) {
      editor.run(insertContentAt(pos, "字"));
      editor.run(undo());
      expect(doc.snapshot()).toBe(source);
    }
    const text = doc.snapshot(), again = createDocument(text), lines = text.replace(/\r\n/g, "\n");
    expect([how, source, onPage(again)]).toEqual([how, source, onPage(doc)]);
    // Each is told where it is in the file, and there is an empty line.
    for (const { at } of again.blanks()) expect([lines[at - 1] ?? "\n", /^ *\n/.test(lines.slice(at))]).toEqual(["\n", true]);
    // Written by another program, the same page comes of it.
    const other = createDocument(source);
    if (other.adopt(text)) expect([source, text, onPage(other)]).toEqual([source, text, onPage(again)]);
    for (const one of [doc, again, other]) one.dispose();
  }
  expect(ran).toBeGreaterThan(150);
}, 20000);

test("batched serialization matches single-block serialization across mixed block types and styles", () => {
  const blocks = [
    "# Heading ==mark== and <u>line</u>",
    "Plain paragraph with **bold**, *italic*, ~~strike~~, `code`, ==high **in**== and <u>under</u>.",
    "Inline $E=mc^2$ and [^n1] and [link](https://example.com) and <kbd>Ctrl</kbd>.",
    "Unpaired a == b and <u>open and \\==escaped\\==.",
    "- item **one**\n- item ==two==",
    "1. first\n2. second",
    "- [ ] todo\n- [x] done",
    "> quoted ==text== and <u>line</u>",
    "| A | B |\n| --- | --- |\n| ==1== | <u>2</u> |",
    "```ts\nconst x = 1\n```",
    "---",
  ];
  // Repeat so serialization exercises multi-batch encodeTogether with varied block types.
  const source = Array.from({ length: 40 }, (_, i) => blocks[i % blocks.length] + (i % blocks.length < 4 ? ` ${i}` : "")).join("\n\n");
  const doc = createDocument(source);
  doc.editor.run(command("selectAll"));
  doc.editor.run(command("toggleItalic"));
  const out = doc.snapshot();
  const back = createDocument(out);
  expect(back.editor.getText()).toBe(doc.editor.getText());
  expect(back.snapshot()).toBe(out);
  doc.dispose();
  back.dispose();
});

test("== and <u> in link attrs, image alt, mixed-case img and quoted code fences never leak PUA placeholders", () => {
  const cases = [
    "[a](https://example.com/?t=abc==)",
    '[a](https://example.com "==title==")',
    "![==alt==](a.png)",
    "![<u>alt</u>](a.png)",
    "> ```\n> ==x==\n> <u>y</u>\n> ```",
    "a == b </u>",
    '<Img src="pic.png" alt="ok">',
  ];
  for (const source of cases) {
    const doc = createDocument(source, "/docs/note.md");
    const json = JSON.stringify(doc.editor.doc);
    expect(/[\ue000-\ue005]/.test(json)).toBe(false);
    expect(/[\ue000-\ue005]/.test(doc.snapshot())).toBe(false);
    expect(doc.snapshot()).toBe(source);
    doc.dispose();
  }
  const mixed = createDocument("![a](b.png) <Img src=\"c.png\">", "/docs/note.md");
  expect(mixed.editor.doc.content?.[0].content?.find(n => n.type === "image")?.attrs?.src).toBe("/docs/b.png");
  mixed.dispose();
});

test("standalone template shortcodes sit outside adjacent list items and round-trip with single newlines", () => {
  for (const eol of ["\n", "\r\n"]) {
    const ordered = [
      '{{< details summary="部署步骤" >}}',
      "1. 运行 `hugo`。",
      "2. 检查输出。",
      "3. 部署 `public/` 目录。",
      "{{< /details >}}",
      "",
    ].join(eol);
    const doc = createDocument(ordered);
    const nodes = doc.editor.doc.content!;
    expect(nodes.map(n => n.type)).toEqual(["paragraph", "orderedList", "paragraph"]);
    expect(nodes[0].content?.map(n => n.text).join("")).toBe('{{< details summary="部署步骤" >}}');
    expect(nodes[1].content?.length).toBe(3);
    expect(JSON.stringify(nodes[1])).not.toContain("{{< /details >}}");
    expect(nodes[2].content?.map(n => n.text).join("")).toBe("{{< /details >}}");
    expect(doc.snapshot()).toBe(ordered);

    // Editing an item inside the list keeps single-newline boundaries and top-level shortcodes.
    const match = findMatches(buildIndex(doc.editor), "public/")[0];
    doc.editor.run(setTextSelection(match.from, match.to));
    doc.editor.run(insertText("dist/"));
    const edited = ordered.replace("public/", "dist/");
    expect(doc.snapshot()).toBe(edited);
    const reopened = createDocument(edited);
    expect(reopened.editor.doc.content!.map(n => n.type)).toEqual(["paragraph", "orderedList", "paragraph"]);
    expect(reopened.snapshot()).toBe(edited);
    reopened.dispose();

    doc.editor.run(undo());
    expect(doc.snapshot()).toBe(ordered);

    // Editing the opening shortcode into another shortcode keeps the single newline.
    const label = findMatches(buildIndex(doc.editor), "部署步骤")[0];
    doc.editor.run(setTextSelection(label.from, label.to));
    doc.editor.run(insertText("发布步骤"));
    expect(doc.snapshot()).toBe(ordered.replace("部署步骤", "发布步骤"));
    doc.editor.run(undo());
    expect(doc.snapshot()).toBe(ordered);

    // External file edits adopt cleanly without inserting extra blank lines.
    expect(doc.adopt(edited)).toBeTruthy();
    expect(doc.editor.doc.content!.map(n => n.type)).toEqual(["paragraph", "orderedList", "paragraph"]);
    expect(doc.snapshot()).toBe(edited);
    doc.dispose();
  }

  // Unordered lists, percent shortcodes, nested lists and paragraph-wrapped shortcodes.
  const unordered = "{{% notice tip %}}\n- 第一项\n  - 子项\n- 第二项\n{{% /notice %}}\n";
  const udoc = createDocument(unordered);
  expect(udoc.editor.doc.content!.map(n => n.type)).toEqual(["paragraph", "bulletList", "paragraph"]);
  expect(JSON.stringify(udoc.editor.doc.content![1])).not.toContain("/notice");
  expect(udoc.snapshot()).toBe(unordered);
  udoc.dispose();

  const paraWrap = "{{< details >}}\n一段正文。\n{{< /details >}}\n";
  const pdoc = createDocument(paraWrap);
  expect(pdoc.editor.doc.content!.map(n => n.type)).toEqual(["paragraph", "paragraph", "paragraph"]);
  expect(pdoc.snapshot()).toBe(paraWrap);
  pdoc.dispose();

  // Indented shortcodes inside list items and shortcodes inside code fences remain inside their containers.
  const nested = "- 第一项\n  {{< tip >}}\n- 第二项\n";
  const ndoc = createDocument(nested);
  expect(ndoc.editor.doc.content!.map(n => n.type)).toEqual(["bulletList"]);
  expect(ndoc.snapshot()).toBe(nested);
  ndoc.dispose();

  const fenced = "```md\n1. item\n{{< /details >}}\n```\n";
  const fdoc = createDocument(fenced);
  expect(fdoc.editor.doc.content!.map(n => n.type)).toEqual(["codeBlock"]);
  expect(fdoc.snapshot()).toBe(fenced);
  fdoc.dispose();

  // Normal CommonMark lazy continuation, multiple inline shortcodes, and mismatched delimiters stay untouched.
  for (const lazy of [
    "1. 第一步\n普通延续行\n",
    '1. 第一步\n请参考 {{< ref "guide.md" >}} 文档。\n',
    '1. 第一步\n{{< ref "a" >}} and {{< ref "b" >}}\n',
    '1. 第一步\n{{% ref "a" %}} and {{% ref "b" %}}\n',
    "1. 第一步\n{{< foo %}}\n",
    "1. 第一步\n{{% foo >}}\n",
  ]) {
    const ldoc = createDocument(lazy);
    expect(ldoc.editor.doc.content!.map(n => n.type)).toEqual(["orderedList"]);
    expect(ldoc.snapshot()).toBe(lazy);
    ldoc.dispose();
  }

  // Two inline shortcodes on a line also stay inside a single paragraph when following prose.
  const multiInline = '第一行\n{{< ref "a" >}} and {{< ref "b" >}}\n';
  const mdoc = createDocument(multiInline);
  expect(mdoc.editor.doc.content!.map(n => n.type)).toEqual(["paragraph"]);
  expect(mdoc.snapshot()).toBe(multiInline);
  mdoc.dispose();

  // Turning a closing shortcode line into ordinary prose inserts a blank line so reopening keeps it outside the list.
  const demote = createDocument("1. 第一步\n{{< /details >}}\n");
  const closeMatch = findMatches(buildIndex(demote.editor), "{{< /details >}}")[0];
  demote.editor.run(setTextSelection(closeMatch.from, closeMatch.to));
  demote.editor.run(insertText("普通段落"));
  expect(demote.snapshot()).toBe("1. 第一步\n\n普通段落\n");
  expect(createDocument(demote.snapshot()).editor.doc.content!.map(n => n.type)).toEqual(["orderedList", "paragraph"]);
  demote.dispose();
});

test("#147 shortcodes shield URLs from GFM autolink during parse and round-trip without [url](url) corruption", () => {
  const cases = [
    '{{< link href="https://example.com/a_b" >}}\n',
    '{{< figure src="https://example.com/pic.png" link="https://example.com" caption="see www.example.com" >}}\n',
    '{{% card url="https://example.com" email="dev@example.com" %}}\n',
    '请看 {{< link "https://example.com/docs" >}} 与 **粗体**。\n',
    '{{< figure\n  src="https://example.com/a.png"\n  link="https://example.com/b"\n>}}\n',
  ];
  for (const src of cases) {
    const doc = createDocument(src);
    const hasLink = (n: any): boolean =>
      !!n.marks?.some((m: any) => m.type === "link") || (n.content ?? []).some(hasLink);
    expect([src, hasLink(doc.editor.doc)]).toEqual([src, false]);
    expect(doc.snapshot()).toBe(src);
    // Editing inside a shortcode keeps plain text with no [url](url) or spurious backslash escapes.
    const hit = findMatches(buildIndex(doc.editor), "example.com")[0];
    doc.editor.run(setTextSelection(hit.from, hit.to));
    doc.editor.run(insertText("typedown.wz.io"));
    const expected = src.replace("example.com", "typedown.wz.io");
    expect(doc.snapshot()).toBe(expected);
    expect(doc.snapshot()).not.toContain("](http");
    doc.dispose();
  }
  // Inline code containing a shortcode still parses as inline code.
  const code = createDocument('`{{< link "https://example.com" >}}`\n');
  const node = code.editor.doc.content![0].content![0];
  expect(node.marks?.some(m => m.type === "code")).toBe(true);
  expect(code.snapshot()).toBe('`{{< link "https://example.com" >}}`\n');
  code.dispose();
});

test("#147 isPlainPasteText and isPlainPasteContext recognize literal contexts without false positives on prose", () => {
  // Positive literal contexts:
  expect(isPlainPasteText('{{< link href="', '" >}}')).toBe(true);
  expect(isPlainPasteText("{{< youtube ", " >}}")).toBe(true);
  expect(isPlainPasteText("{{% card url='", "' %}}")).toBe(true);
  expect(isPlainPasteText("{{< ref ", "")).toBe(true);
  expect(isPlainPasteText('<a href="', '">link</a>')).toBe(true);
  expect(isPlainPasteText("data-src='", "'")).toBe(true);
  expect(isPlainPasteText("<img src=", " />")).toBe(true);
  expect(isPlainPasteText("<a ", ">")).toBe(true);
  expect(isPlainPasteText("<a", ">")).toBe(true);
  expect(isPlainPasteText("[label](", ")")).toBe(true);
  expect(isPlainPasteText("[label](https://old", ")")).toBe(true);
  expect(isPlainPasteText("[", "]()")).toBe(true);
  // Negative prose contexts:
  expect(isPlainPasteText("See ", "")).toBe(false);
  expect(isPlainPasteText('He said "', '"')).toBe(false);
  expect(isPlainPasteText("it's a ", " day")).toBe(false);
  expect(isPlainPasteText("a < b and ", "")).toBe(false);
  expect(isPlainPasteText('{{< a >}} text ', "")).toBe(false);
  expect(isPlainPasteText("<kbd>Ctrl</kbd> ", "")).toBe(false);
  expect(isPlainPasteText("[label](https://a.b) ", "")).toBe(false);
  expect(isPlainPasteText('href="https://a.b" ', "")).toBe(false);

  // Editor-level check covers inline code and revealed mdMarker delimiters too.
  const doc = createDocument('a `code` [site](https://old.example) {{< link href="" >}} z\n');
  const codePos = findMatches(buildIndex(doc.editor), "code")[0];
  expect(isPlainPasteContext(doc.editor, codePos.from + 1, codePos.from + 1)).toBe(true);
  const hrefPos = findMatches(buildIndex(doc.editor), 'href=""')[0];
  expect(isPlainPasteContext(doc.editor, hrefPos.from + 6, hrefPos.from + 6)).toBe(true);
  // Reveal link syntax and verify caret inside `](...)` is a plain-paste context.
  const sitePos = findMatches(buildIndex(doc.editor), "site")[0];
  doc.editor.run(setTextSelection(sitePos.from + 1));
  doc.syntax.sync();
  const urlHit = findMatches(buildIndex(doc.editor), "https://old.example")[0];
  expect(isPlainPasteContext(doc.editor, urlHit.from, urlHit.to)).toBe(true);
  expect(isPlainPasteContext(doc.editor, 1, 1)).toBe(false);
  doc.dispose();
});

test("#136 GFM alerts parse all 5 types case-insensitively with custom titles, blank > separators, nested blocks, and clean round-trip", () => {
  const cases: [string, string, string | null, boolean][] = [
    ["> [!NOTE]\n> Useful info.\n", "note", null, false],
    ["> [!tip]\n> Helpful tip.\n", "tip", null, false],
    ["> [!Important]\n> Key detail.\n", "important", null, false],
    ["> [!WARNING] 先备份\n> 操作前请先备份数据。\n", "warning", "先备份", false],
    ["> [!CAUTION] Danger Zone\n>\n> 第一段中文。\n>\n> 第二段 **加粗** 与 `code`。\n", "caution", "Danger Zone", true],
  ];
  for (const [source, kind, title, blank] of cases) {
    const doc = createDocument(source);
    const bq = doc.editor.doc.content![0];
    expect([bq.type, bq.attrs?.alert, bq.attrs?.alertTitle, bq.attrs?.alertBlank]).toEqual(["blockquote", kind, title, blank]);
    // Untouched alert round-trips byte-for-byte.
    expect(doc.snapshot()).toBe(source);
    // Text edit preserves original alert marker, casing, custom title, and blank > separator.
    const pos = findMatches(buildIndex(doc.editor), bq.content![0].content![0].text!.slice(0, 4))[0];
    doc.editor.run(setTextSelection(pos.from, pos.from));
    doc.editor.run(insertText("✓ "));
    expect(doc.snapshot()).toContain("✓ ");
    expect(doc.snapshot().startsWith(source.split("\n")[0])).toBe(true);
    const reopened = createDocument(doc.snapshot());
    expect([reopened.editor.doc.content![0].attrs?.alert, reopened.editor.doc.content![0].attrs?.alertTitle]).toEqual([kind, title]);
    reopened.dispose();
    doc.dispose();
  }

  // Structural edit inside an alert (bold + nested blockquote + new alert node) serializes cleanly back to > [!TYPE].
  const structured = createDocument("> [!WARNING] 先备份\n> 原始内容\n");
  const m = findMatches(buildIndex(structured.editor), "原始内容")[0];
  structured.editor.run(setTextSelection(m.from, m.to));
  structured.editor.run(command("toggleBold"));
  expect(structured.snapshot()).toBe("> [!WARNING] 先备份\n> **原始内容**\n");
  const re = createDocument(structured.snapshot());
  expect(re.editor.doc.content![0].attrs).toMatchObject({ alert: "warning", alertTitle: "先备份" });
  expect(re.editor.doc.content![0].content![0].content![0]).toMatchObject({ text: "原始内容", marks: [{ type: "bold" }] });
  re.dispose();
  structured.dispose();

  // Blank > separator alert survives structural edit (e.g. bolding) with blank > preserved.
  const blankEdit = createDocument("> [!NOTE] 提示\n>\n> 中文段落\n");
  const bm = findMatches(buildIndex(blankEdit.editor), "中文段落")[0];
  blankEdit.editor.run(setTextSelection(bm.from, bm.to));
  blankEdit.editor.run(command("toggleBold"));
  expect(blankEdit.snapshot()).toBe("> [!NOTE] 提示\n>\n> **中文段落**\n");
  blankEdit.dispose();

  // Programmatically inserted alert via alertNode() serializes cleanly and re-parses identically.
  const fresh = createDocument("前文\n");
  fresh.editor.run(insertContentAt(fresh.editor.doc.content![0].content![0].text!.length + 2, [
    { ...alertNode("tip", "快捷建议"), content: [{ type: "paragraph", content: [{ type: "text", text: "试试快捷键。" }] }] },
  ]));
  expect(fresh.snapshot()).toBe("前文\n\n> [!TIP] 快捷建议\n> 试试快捷键。\n");
  expect(createDocument(fresh.snapshot()).editor.doc.content![1].attrs).toMatchObject({ alert: "tip", alertTitle: "快捷建议" });
  fresh.dispose();

  // Nested blockquote inside an alert, and unknown [!UNKNOWN] stays a plain blockquote.
  const nested = "> [!NOTE]\n> 外层说明\n>\n> > 内层普通引用\n\n> [!UNKNOWN]\n> 普通引用\n";
  const ndoc = createDocument(nested);
  expect(ndoc.snapshot()).toBe(nested);
  expect(ndoc.editor.doc.content![0].attrs?.alert).toBe("note");
  expect(ndoc.editor.doc.content![0].content![1].type).toBe("blockquote");
  expect(ndoc.editor.doc.content![0].content![1].attrs?.alert).toBeNull();
  expect(ndoc.editor.doc.content![1].attrs?.alert).toBeNull();
  ndoc.dispose();
});

test("#143 trailing {.align-*} block attribute classes parse into paragraph textAlign and round-trip cleanly", () => {
  const aligns = ["left", "center", "right", "justify"] as const;
  for (const dir of aligns) {
    const source = `一段需要 ${dir} 对齐的正文。\n{.align-${dir}}\n`;
    const doc = createDocument(source);
    const p = doc.editor.doc.content![0];
    expect([p.type, p.attrs?.textAlign]).toEqual(["paragraph", dir]);
    expect(doc.editor.getText()).toBe(`一段需要 ${dir} 对齐的正文。`);
    // Untouched aligned paragraph round-trips byte-for-byte.
    expect(doc.snapshot()).toBe(source);
    // Text edit preserves trailing {.align-*}.
    doc.editor.run(setTextSelection(1));
    doc.editor.run(insertText("新"));
    expect(doc.snapshot()).toBe(`新一段需要 ${dir} 对齐的正文。\n{.align-${dir}}\n`);
    // Structural edit (bold) also preserves trailing {.align-*}.
    doc.editor.run(setTextSelection(1, 3));
    doc.editor.run(command("toggleBold"));
    expect(doc.snapshot()).toBe(`**新一**段需要 ${dir} 对齐的正文。\n{.align-${dir}}\n`);
    const reopened = createDocument(doc.snapshot());
    expect(reopened.editor.doc.content![0].attrs?.textAlign).toBe(dir);
    reopened.dispose();
    doc.dispose();
  }

  // Changing textAlign programmatically serializes the updated {.align-*} attribute.
  const switched = createDocument("居中段落\n{.align-center}\n");
  switched.editor.run(setNodeAttribute(0, "textAlign", "right"));
  expect(switched.snapshot()).toBe("居中段落\n{.align-right}\n");
  switched.dispose();

  // Standalone {.align-center} with no preceding paragraph stays literal text; table alignment never emits {.align-*}.
  const standalone = "{.align-center}\n\n| A | B |\n| :---: | ---: |\n| 1 | 2 |\n";
  const sdoc = createDocument(standalone);
  expect(sdoc.editor.doc.content![0].attrs?.textAlign).toBeNull();
  expect(sdoc.snapshot()).toBe(standalone);
  // Edit table cell to force table re-serialization and verify no {.align-*} leaks into table.
  const cellHit = findMatches(buildIndex(sdoc.editor), "1")[0];
  sdoc.editor.run(setTextSelection(cellHit.from, cellHit.to));
  sdoc.editor.run(insertText("99"));
  expect(sdoc.snapshot()).not.toContain("{.align-right}");
  expect(sdoc.snapshot()).not.toContain("99\n{");
  sdoc.dispose();

  // Aligned paragraph inside a blockquote round-trips cleanly.
  const quotedAlign = "> 居中引用\n> {.align-center}\n";
  const qdoc = createDocument(quotedAlign);
  expect(qdoc.editor.doc.content![0].content![0].attrs?.textAlign).toBe("center");
  expect(qdoc.snapshot()).toBe(quotedAlign);
  const qm = findMatches(buildIndex(qdoc.editor), "居中引用")[0];
  qdoc.editor.run(setTextSelection(qm.from, qm.to));
  qdoc.editor.run(command("toggleBold"));
  expect(qdoc.snapshot()).toBe("> **居中引用**\n> {.align-center}\n");
  qdoc.dispose();
});

test("#137 blocks[] compacts dead replaced entries across repeated external adopt() syncs while preserving undo", () => {
  const make = (n: number) => ["Section 0: stable", ...Array.from({ length: 9 }, (_, i) => `Section ${i + 1}: version ${n}`)].join("\n\n") + "\n";
  const doc = createDocument(make(0));
  expect(doc.blockCount()).toBe(10);
  // Make a local edit first to verify undo remains intact across compaction.
  doc.editor.run(setTextSelection(1));
  doc.editor.run(insertText("Local "));
  expect(doc.snapshot().startsWith("Local Section 0: stable")).toBe(true);
  // Simulate 200 external file syncs replacing middle/tail blocks repeatedly.
  for (let i = 1; i <= 200; i++) {
    const next = "Local " + make(i);
    expect(doc.adopt(next)).toBeTruthy();
    expect(doc.snapshot()).toBe(next);
    // Compaction keeps blocks strictly bounded (threshold active * 2 + 64 = 84).
    expect(doc.blockCount()).toBeLessThanOrEqual(84);
  }
  expect(doc.blockCount()).toBeLessThanOrEqual(84);
  // Undo after compaction still reverts cleanly without corrupting any block.
  expect(doc.editor.can(undo())).toBe(true);
  doc.editor.run(undo());
  expect(doc.snapshot().startsWith("Section 0: stable")).toBe(true);
  expect(doc.snapshot()).toContain("Section 9: version 200");
  doc.dispose();
});

test("#49 NSH 0.12.0 (#8596/#8582) handles CJK punctuation emphasis, bare URLs before CJK punctuation, and double-tilde-only strikethrough", () => {
  // 1. CJK emphasis next to CJK punctuation parses as emphasis (not literal asterisks) and round-trips cleanly.
  const cjkEmphasis = "**注意：**请看，点击**“保存”**继续，这是*（补充）*内容。\n";
  const cjkDoc = createDocument(cjkEmphasis);
  const cjkNodes = cjkDoc.editor.doc.content![0].content!;
  expect(cjkNodes.filter(n => n.marks?.some(m => m.type === "bold")).map(n => n.text)).toEqual(["注意：", "“保存”"]);
  expect(cjkNodes.filter(n => n.marks?.some(m => m.type === "italic")).map(n => n.text)).toEqual(["（补充）"]);
  expect(cjkDoc.snapshot()).toBe(cjkEmphasis);
  // Structural edit on the same paragraph preserves all CJK emphasis marks on re-open (#8582).
  const keepHit = findMatches(buildIndex(cjkDoc.editor), "继续")[0];
  cjkDoc.editor.run(setTextSelection(keepHit.from, keepHit.to));
  cjkDoc.editor.run(command("toggleItalic"));
  const cjkReopened = createDocument(cjkDoc.snapshot());
  expect(cjkReopened.editor.getText()).toBe(cjkDoc.editor.getText());
  expect(cjkReopened.editor.doc.content![0].content!.filter(n => n.marks?.some(m => m.type === "bold")).map(n => n.text))
    .toEqual(["注意：", "“保存”"]);
  expect(cjkReopened.editor.doc.content![0].content!.filter(n => n.marks?.some(m => m.type === "italic")).map(n => n.text))
    .toEqual(["继续", "（补充）"]);
  cjkReopened.dispose();
  cjkDoc.dispose();

  // 2. Bare URLs stop before CJK punctuation and CJK text.
  const cjkUrl = "见 https://example.com。下一句，或访问 https://example.com/docs，然后继续。\n";
  const urlDoc = createDocument(cjkUrl);
  const urlNodes = urlDoc.editor.doc.content![0].content!;
  const links = urlNodes.filter(n => n.marks?.some(m => m.type === "link"));
  expect(links.map(n => [n.text, n.marks!.find(m => m.type === "link")!.attrs?.href])).toEqual([
    ["https://example.com", "https://example.com"],
    ["https://example.com/docs", "https://example.com/docs"],
  ]);
  expect(urlNodes.filter(n => !n.marks?.length).map(n => n.text).join("")).toBe("见 。下一句，或访问 ，然后继续。");
  expect(urlDoc.snapshot()).toBe(cjkUrl);
  urlDoc.dispose();

  // 3. Single-tilde text stays literal (not strikethrough), while double-tilde stays strikethrough.
  const tildes = "1~3天或5~7天，~obsolete~，1 ~ 3天 ~ 5天，以及 ~~obsolete~~。\n";
  const tildeDoc = createDocument(tildes);
  const tildeNodes = tildeDoc.editor.doc.content![0].content!;
  expect(tildeNodes.filter(n => n.marks?.some(m => m.type === "strike")).map(n => n.text)).toEqual(["obsolete"]);
  expect(tildeDoc.editor.getText()).toBe("1~3天或5~7天，~obsolete~，1 ~ 3天 ~ 5天，以及 obsolete。");
  expect(tildeDoc.snapshot()).toBe(tildes);
  // Editing in the same paragraph keeps single-tilde spans unescaped and double-tilde struck through.
  tildeDoc.editor.run(setTextSelection(1, 2));
  tildeDoc.editor.run(command("toggleBold"));
  const tildeReopened = createDocument(tildeDoc.snapshot());
  expect(tildeReopened.editor.getText()).toBe(tildeDoc.editor.getText());
  expect(tildeReopened.editor.doc.content![0].content!.filter(n => n.marks?.some(m => m.type === "strike")).map(n => n.text))
    .toEqual(["obsolete"]);
  tildeReopened.dispose();
  tildeDoc.dispose();
});
