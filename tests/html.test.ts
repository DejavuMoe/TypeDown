import { setNodeAttribute, setTextSelection, insertText } from "nsh/base";
import { expect, test } from "nsh/test";
import { renderHtml, renderText, snapshotNodes } from "../src/export";
import { htmlNodes, htmlText, isElement, parseHtml, safeHref, safeSrc, type HElement, type HNode } from "../src/html";
import { createDocument, sizeOf } from "../src/markdown";

const readme = '<div align="center">\n\n<img src="resources/icon.png" width="120" alt="图标">\n\n# TypeDown\n\n' +
  "</div>\n\n<table>\n<tr>\n<td width=\"50%\"><img src=\"docs/a.png\" alt=\"甲\"><br><sub><b>和纸</b>，暖纸</sub></td>\n" +
  "<td width=\"50%\"><img src=\"docs/b.png\" alt=\"乙\"><br><sub><b>炭墨</b>，深色</sub></td>\n</tr>\n</table>\n\n" +
  "<details>\n<summary>More</summary>\n\nInside **bold**.\n\n</details>\n\n<!-- prettier-ignore -->\n\nText after.\n";
const tags = (list: HNode[]): string[] => list.flatMap(n => isElement(n) ? [n.tag, ...tags(n.children)] : []);
const find = (list: HNode[], tag: string): HElement | undefined => {
  for (const n of list) if (isElement(n)) { if (n.tag === tag) return n; const inner = find(n.children, tag); if (inner) return inner }
};

test("HTML in a document is read as blocks of its own and written back byte for byte", () => {
  const doc = createDocument(readme);
  expect(doc.snapshot()).toBe(readme);
  const types = doc.editor.doc.content!.map(n => n.type);
  expect(types.filter(type => type === "htmlBlock").length).toBeGreaterThanOrEqual(5);
  expect(types).toContain("heading");
  expect(createDocument(doc.snapshot()).snapshot()).toBe(readme);
  // An edit elsewhere keeps every HTML block as it was typed, CRLF and all.
  const crlf = readme.replace(/\n/g, "\r\n"), other = createDocument("Draft\r\n\r\n" + crlf);
  other.editor.run(setTextSelection(1, 6)); other.editor.run(insertText("Final"));
  expect(other.snapshot()).toBe("Final\r\n\r\n" + crlf);
});

test("an HTML block's source is edited as its own text, and only that block changes", () => {
  const source = "Before.\n\n<p align=\"center\"><b>Old</b></p>\n\nAfter.\n";
  const doc = createDocument(source), at = doc.editor.doc.content!.findIndex(n => n.type === "htmlBlock");
  expect(at).toBe(1);
  const pos = doc.editor.doc.content!.slice(0, at).reduce((sum, n) => sum + sizeOf(n), 0);
  doc.editor.run(setNodeAttribute(pos, "source", "<p align=\"center\"><b>New</b></p>"));
  expect(doc.snapshot()).toBe(source.replace("Old", "New"));
});

test("nothing that runs, loads a frame, styles the page or leaves by a script address survives the reader", () => {
  const tree = parseHtml('<p onclick="x()" style="color:red">Hi <a href="javascript:alert(1)">a</a>' +
    '<a href=" JaVa\tScRiPt:alert(1)">b</a><a href="vbscript:x">c</a><a href="https://example.com">d</a>' +
    '<img src="x.png" onerror="alert(1)" width="80"><img src="data:text/html;base64,PHNjcmlwdD4=">' +
    "<script>alert(1)</script><style>p{}</style><iframe src=\"https://e.com\"></iframe><object data=\"x\">o</object>" +
    "<svg><script>alert(2)</script></svg><form><input value=\"x\"></form>tail</p>");
  const all = tags(tree);
  for (const bad of ["script", "style", "iframe", "object", "svg", "form", "input"]) expect(all).not.toContain(bad);
  const text = htmlText(tree);
  expect(text).not.toContain("alert");
  expect(text).toContain("Hi");
  expect(text).toContain("tail");
  const p = find(tree, "p")!;
  expect(Object.keys(p.attrs)).toEqual([]);
  const links = (p.children.filter(n => isElement(n) && n.tag === "a") as HElement[]).map(a => a.attrs.href);
  expect(links).toEqual([undefined, undefined, undefined, "https://example.com"]);
  const images = (p.children.filter(n => isElement(n) && n.tag === "img") as HElement[]);
  expect(images[0].attrs).toEqual({ src: "x.png", width: "80" });
  expect(images[1].attrs.src).toBe(undefined);
  expect(safeHref("mailto:a@b.c")).toBe("mailto:a@b.c");
  expect(safeHref("#part")).toBe("#part");
  expect(safeHref("file:///etc/passwd")).toBe(undefined);
  expect(safeSrc("//evil.example/x.png")).toBe(undefined);
  expect(safeSrc("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
  expect(safeSrc("https://example.com/a.webp")).toBe("https://example.com/a.webp");
});

test("the reader tolerates broken HTML and stays within its element limit", () => {
  expect(htmlText(parseHtml("<b>open <i>never closed"))).toBe("open never closed");
  expect(htmlText(parseHtml("a &amp; b &lt;c&gt; &#x4e2d;&#25991; &bogus;"))).toBe("a & b <c> 中文 &bogus;");
  expect(htmlText(parseHtml("<p>one<p>two"))).toBe("onetwo");
  const many = "<span>x</span>".repeat(5000), tree = parseHtml(many, 100);
  expect(tags(tree).length).toBe(100);
  expect(htmlText(parseHtml("<script>never</script><!-- note -->"))).toBe("");
});

test("HTML becomes the blocks every export writes: aligned paragraphs, tables, pictures and disclosures", () => {
  const tree = parseHtml('<p align="center"><b>Bold</b> and <a href="https://e.com">link</a><br>next</p><hr>' +
    '<table><tr><th>H</th><th>I</th></tr><tr><td align="right">1</td><td>2</td></tr></table>' +
    '<details><summary>More</summary><p>Hidden</p></details><img src="a.png" alt="A" width="40"><ul><li>x</li></ul>');
  const nodes = htmlNodes(tree, src => ({ src: "/doc/" + src, markdownSrc: src }));
  expect(nodes.map(n => n.type)).toEqual(["paragraph", "horizontalRule", "table", "paragraph", "paragraph",
    "paragraph", "bulletList"]);
  expect(nodes[0].attrs).toEqual({ textAlign: "center" });
  expect(nodes[0].content!.map(n => n.type)).toEqual(["text", "text", "text", "hardBreak", "text"]);
  expect(nodes[0].content![0].marks).toEqual([{ type: "bold" }]);
  expect(nodes[0].content![2].marks).toEqual([{ type: "link", attrs: { href: "https://e.com" } }]);
  const rows = nodes[2].content!;
  expect(rows[0].content!.map(c => c.type)).toEqual(["tableHeader", "tableHeader"]);
  expect(rows[1].content![0].content![0].attrs).toEqual({ textAlign: "right" });
  expect(nodes[3].content!.map(n => n.text).join("")).toBe("▸ More");
  expect(nodes[5].content![0]).toEqual({ type: "image", attrs: { alt: "A", title: null, src: "/doc/a.png",
    markdownSrc: "a.png", width: 40 } });
});

test("exports draw HTML as static content and never write its scripts, handlers or styles", () => {
  const source = '# T\n\n<div align="center"><b>Hello</b> <img src="pic.png" onerror="alert(1)" alt="P"></div>\n\n' +
    "<table><tr><td>cell</td></tr></table>\n\n<script>alert(2)</script>\n\n<p style=\"x\" onclick=\"y\">end</p>\n";
  const nodes = snapshotNodes(source, "/tmp/doc.md");
  expect(nodes.some(n => n.type === "htmlBlock")).toBe(false);
  expect(nodes.map(n => n.type)).toContain("table");
  const page = renderHtml(nodes, "T");
  for (const bad of ["alert", "onerror", "onclick", "<script>alert", "style=\"x\""]) expect(page).not.toContain(bad);
  expect(page).toContain("<table>");
  expect(page).toContain("cell");
  expect(page).toContain("<strong>Hello</strong>");
  const text = renderText(nodes);
  expect(text).toContain("Hello");
  expect(text).toContain("end");
  expect(text).not.toContain("<");
});
