import { command, insertContentAt, insertText, setTextSelection, undo } from "nsh/base";
import { expect, open, test } from "nsh/test";
import { createDocument } from "../src/markdown";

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

test("a rich edit preserves raw source on both sides and inside the paragraph", () => {
  const source = '\ufeff---\r\ntitle: A\r\n---\r\n\r\n__body__ and [^1]  \r\nnext\r\n\r\n[^1]: <kbd>Ctrl</kbd>\r\n';
  const doc = createDocument(source);
  const yaml = "---\ntitle: A\n---";
  expect(doc.editor.getText()).toContain(yaml);
  expect(doc.editor.getText()).toContain("[^1]");
  const start = yaml.length + 3;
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
  expect(children?.[2].attrs?.src).toBe("");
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
  // Marks without a Markdown spelling are not part of the schema.
  expect(() => doc.editor.run(command("toggleUnderline"))).toThrow();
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

test("footnote definitions keep labels, continued paragraphs and adjacent definitions", () => {
  const first = "[^One_a]: *literal* $x_i$\n    next\n\n    second paragraph";
  const second = "[^Two]: ";
  const source = "Look[^One_a]\n" + first + "\n" + second + "\n[ref]: /url\n\n[link][ref]";
  const doc = createDocument(source);
  const blocks = doc.editor.doc.content!;
  expect(blocks.map(n => n.type)).toEqual(["paragraph", "codeBlock", "codeBlock", "codeBlock", "paragraph"]);
  expect(blocks[0].content).toEqual([{ type: "text", text: "Look[^One_a]" }]);
  for (const [i, text] of [first, second].entries()) {
    expect(blocks[i + 1]).toMatchObject({ attrs: { language: "markdown" }, content: [{ text }] });
  }
  expect(blocks[4].content).toEqual([{ type: "text", text: "[link][ref]" }]);
  const pos = "Look[^One_a]".length + 3 + first.indexOf("literal");
  doc.editor.run(setTextSelection(pos, pos + 7));
  doc.editor.run(insertText("new"));
  expect(doc.snapshot()).toBe(source.replace("literal", "new"));
  expect(createDocument(doc.snapshot()).editor.doc.content?.[1].content?.[0].text).toBe(first.replace("literal", "new"));
  doc.editor.run(undo());
  expect(doc.snapshot()).toBe(source);
});

test("inline TeX and footnotes stay ordinary text through rich edits and reload", () => {
  const tex = "$x_1^2 * x_2^2 + \\sqrt{a_b} \\, \\$5 + **x** + H~2~O + ==x==$";
  const source = `A ${tex} [^Foo_a*b*] $$ [^Foo]`;
  const doc = createDocument(source);
  expect(doc.editor.doc.content?.[0].content).toEqual([{ type: "text", text: source }]);
  doc.editor.run(setTextSelection(1, 2));
  doc.editor.run(command("toggleBold"));
  expect(doc.snapshot()).toBe("**A**" + source.slice(1));
  expect(createDocument(doc.snapshot()).editor.getText()).toBe(source);
  const i = source.indexOf("sqrt") + 1;
  doc.editor.run(setTextSelection(i, i + 4));
  doc.editor.run(insertText("sin"));
  expect(createDocument(doc.snapshot()).editor.getText()).toBe(source.replace("sqrt", "sin"));
});

test("new inline draft delimiters, footnote labels and TOC are never backslash escaped", () => {
  for (const raw of ["$$", "[^Foo]", "x$$y", "[TOC]", "[tOc]", "[toc]"]) {
    const doc = createDocument("");
    doc.editor.run(insertText(raw));
    expect(doc.snapshot()).toBe(raw);
    expect(createDocument(doc.snapshot()).editor.doc.content?.[0].content).toEqual([{ type: "text", text: raw }]);
  }
  const source = "Text\n[TOC]\n# Title\n\n[toc]: /file";
  const doc = createDocument(source);
  expect(doc.editor.doc.content?.[1].content).toEqual([{ type: "text", text: "[TOC]" }]);
  doc.editor.run(setTextSelection(8, 11));
  doc.editor.run(insertText("ToC"));
  expect(doc.snapshot()).toBe(source.replace("TOC", "ToC"));
});

test("a formatting range around a whole expression leaves its source intact", () => {
  const source = "A $x_1 * x_2 \\pi$ [^Long_name]";
  const doc = createDocument(source);
  doc.editor.run(setTextSelection(3, 19));
  doc.editor.run(command("toggleBold"));
  expect(doc.snapshot()).toBe("A **$x_1 * x_2 \\pi$** [^Long_name]");
  expect(createDocument(doc.snapshot()).editor.getText()).toBe(source);
});

test("Typora scripts, highlight and GFM strikethrough remain distinct after a style edit", () => {
  const raw = "H~2~O x^2^ ==高亮== ~~旧~~ a~i_j~";
  const doc = createDocument(raw);
  const marks = doc.editor.doc.content![0].content!.filter(n => n.marks);
  expect(marks.map(n => n.marks![0].type)).toEqual(["strike"]);
  expect(doc.editor.getText()).toBe("H~2~O x^2^ ==高亮== 旧 a~i_j~");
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
  expect(children.find(n => n.text === "within")?.marks?.map(m => m.type)).toEqual(["bold"]);
  expect(children.find(n => n.text === "x^2^")?.marks).toEqual([{ type: "code" }]);
  expect(doc.editor.getText()).toBe("A ==bold within H~2~O== x^2^ ~no~ ^no^ ==no== $ $a_b$");
  doc.editor.run(setTextSelection(1, 2));
  doc.editor.run(command("toggleBold"));
  expect(createDocument(doc.snapshot()).editor.getText()).toBe(doc.editor.getText());
});

test("metadata preserves multiline YAML, an indented rule and the document terminator", () => {
  const header = "---\n\ntitle: Lake\nsummary: |\n  ---\n  first\n...";
  const source = "\ufeff" + (header + "\n# Title").replace(/\n/g, "\r\n");
  const doc = createDocument(source);
  expect(doc.editor.doc.content?.[0]).toMatchObject({ type: "codeBlock", attrs: { language: "yaml" }, content: [{ text: header }] });
  const pos = header.indexOf("Lake") + 1;
  doc.editor.run(setTextSelection(pos, pos + 4));
  doc.editor.run(insertText("Valley"));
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
  expect(back.editor.doc.content?.map(n => n.attrs?.language ?? n.type)).toEqual(["yaml", "paragraph", "markdown", "latex", "latex", "latex"]);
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
  const app = await open("../App.tsx", { platform: "macos", reducedMotion: true });
  const raw = "---\ntitle: Water\n---\n\n[ToC]\n\nH~2~O x^2^ ==note== $a_1 * b_2 \\pi$ [^Foo]\n\n[^Foo]: **literal**\n\n$$\nx^2\n$$\n";
  // Source view keeps the BOM separately from its editable text.
  await app.paste("id:rich", { text: "\ufeff" + raw });
  await app.keyboard.press("mod+/");
  expect(app.value("id:source")).toBe(raw.trimEnd());
  const back = createDocument(app.value("id:source")!);
  expect(back.editor.doc.content?.map(n => n.attrs?.language ?? n.type)).toEqual(["yaml", "paragraph", "paragraph", "markdown", "latex"]);
  expect(back.editor.getText()).toContain("H~2~O x^2^ ==note== $a_1 * b_2 \\pi$ [^Foo]");
  expect(app.requests().length).toBe(0);
});

test("unmarked literal text stays unmarked when it resembles an extension", () => {
  const value = "<u>hi</u> a^b^ H~2~O <sup>hi</sup> <sub>lo</sub> <mark>yellow</mark> ==word==";
  const doc = createDocument("");
  doc.editor.run(insertText(value));
  const reopened = createDocument(doc.snapshot());
  expect(reopened.editor.doc.content?.[0].content).toEqual([{ type: "text", text: value }]);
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
  expect(cells[1].content![0].content![0].attrs?.src).toBe("");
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
  const app = await open("../App.tsx", { platform: "linux", reducedMotion: true });
  const raw = "A $x_1 * y * z^2 + \\pi + \\$5 + **b**$ [^A_b*c*] **bold** H~2~O x^2^ ~~old~~ ==yes==";
  await app.type("id:rich", raw);
  await app.keyboard.press("mod+/");
  expect(app.value("id:source")).toBe(raw);
  const doc = createDocument(raw);
  expect(doc.editor.getText()).toBe("A $x_1 * y * z^2 + \\pi + \\$5 + **b**$ [^A_b*c*] bold H~2~O x^2^ old ==yes==");
});

test("fenced Markdown examples are distinct from footnote definitions", () => {
  const value = "[^id]: note";
  const raw = "```markdown\n" + value + "\n```\n\n" + value;
  const doc = createDocument(raw);
  expect(doc.editor.doc.content?.map(node => node.attrs?.fenced)).toEqual([true, null]);
  expect(doc.editor.getHTML()).not.toContain("fenced");
  doc.editor.run(insertText("A "));
  expect(doc.snapshot()).toBe(raw.replace(value, "A " + value));
  doc.editor.run(undo());
  expect(doc.snapshot()).toBe(raw);
});

test("prices allow ordinary emphasis while spaced math keeps its delimiters", async () => {
  const app = await open("../App.tsx", { platform: "linux", reducedMotion: true });
  const raw = "Only $5 **or** $10. $ x *v* + y $";
  await app.type("id:rich", raw);
  await app.keyboard.press("mod+/");
  expect(app.value("id:source")).toBe(raw);
  const doc = createDocument(raw);
  expect(doc.editor.getText()).toBe("Only $5 or $10. $ x *v* + y $");
  expect(doc.editor.doc.content?.[0].content?.[1]).toMatchObject({ text: "or", marks: [{ type: "bold" }] });
  await app.keyboard.press("mod+n");
  const more = "Some $5 and **bold** $x *foo* y$ `H~2~O x^2^` **end**";
  await app.type("id:rich", more);
  await app.keyboard.press("mod+/");
  expect(app.value("id:source")).toBe(more);
});

test("pasting plain paragraphs retains blank lines and the final caret", async () => {
  const app = await open("../App.tsx", { platform: "linux", reducedMotion: true });
  const raw = "Lake\n\nLake and Lake\n\n\nSea";
  await app.paste("id:rich", { text: raw });
  await app.type("id:rich", "!");
  await app.keyboard.press("mod+/");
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
  expect(blocks[2].content).toEqual([{ type: "text", text: "A ==test== H~2~O" }]);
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
