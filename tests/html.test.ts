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
  expect(safeSrc("data:image/bmp;base64,Qk0=")).toBe("data:image/bmp;base64,Qk0=");
  expect(safeSrc("data:image/svg+xml;base64,PHN2Zz4=")).toBe("data:image/svg+xml;base64,PHN2Zz4=");
  expect(safeSrc("data:image/tiff;base64,SUkqAA==")).toBe("data:image/tiff;base64,SUkqAA==");
  expect(safeSrc("data:image/svg+xml,<svg onload=alert(1)>")).toBe(undefined);
  expect(safeSrc("diagram.svg")).toBe("diagram.svg");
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
  for (const bad of ["alert(", "onerror", "onclick", "<script>alert", "style=\"x\""]) expect(page).not.toContain(bad);
  expect(page).toContain("<table>");
  expect(page).toContain("cell");
  expect(page).toContain("<strong>Hello</strong>");
  const text = renderText(nodes);
  expect(text).toContain("Hello");
  expect(text).toContain("end");
  expect(text).not.toContain("<");
});

const centered = '<div align="center">\n\n<img src="resources/icon.png" width="120" alt="TypeDown 图标">\n\n<h1>TypeDown</h1>\n\n</div>';

test("a container of HTML that holds only HTML and short text is one block across its blank lines, written back as it was", () => {
  const source = centered + "\n\nAfter the header.\n";
  const doc = createDocument(source);
  const nodes = doc.editor.doc.content!;
  expect(nodes.map(n => n.type)).toEqual(["htmlBlock", "paragraph"]);
  expect(nodes[0].attrs!.source).toBe(centered);
  expect(doc.snapshot()).toBe(source);
  // The same with CRLF, a BOM, nested containers and an inline mix, and with edits made elsewhere.
  const nested = '<center>\n\n<div style="text-align: right">\n\nPlain words.\n\n<b>Bold</b> and <a href="a.md">a link</a>\n\n</div>\n\n</center>';
  for (const text of [source, source.replace(/\n/g, "\r\n"), "\ufeff" + source, nested + "\n"]) {
    expect(createDocument(text).snapshot()).toBe(text);
  }
  expect(createDocument(nested + "\n\nAfter").editor.doc.content!.map(n => n.type)).toEqual(["htmlBlock", "paragraph"]);
  const other = createDocument("Draft\n\n" + centered + "\n");
  other.editor.run(setTextSelection(1, 6)); other.editor.run(insertText("Final"));
  expect(other.snapshot()).toBe("Final\n\n" + centered + "\n");
  // A table, a details and a figure hold their blank lines too.
  for (const tag of ["table", "details", "figure", "header", "section", "blockquote", "p"]) {
    const html = `<${tag}>\n\n<img src="a.png">\n\n</${tag}>`;
    expect(createDocument(html + "\n\nNext").editor.doc.content!.map(n => n.type)).toEqual(["htmlBlock", "paragraph"]);
  }
});

test("a container that holds Markdown, never closes, or is too long still ends at the blank line as CommonMark ends it", () => {
  const types = (text: string) => createDocument(text).editor.doc.content!.map(n => n.type);
  // Markdown inside is Markdown: a heading, a list, a link, emphasis, code.
  for (const inside of ["# Title", "- item", "[link](a.md)", "**bold** words", "`code`", "![pic](a.png)", "> quote"]) {
    const text = `<div align="center">\n\n${inside}\n\n</div>`;
    expect(types(text).length).toBeGreaterThan(1);
    expect(createDocument(text).snapshot()).toBe(text);
  }
  // A container that is never closed, or closes on its own line.
  expect(types('<div align="center">\n\n<img src="a.png">\n\nText')).toEqual(["htmlBlock", "htmlBlock", "paragraph"]);
  expect(types("<div>one</div>\n\nText")).toEqual(["htmlBlock", "paragraph"]);
  // One that runs past the line limit is not searched to its end.
  const far = '<div>\n\n' + '<br>\n\n'.repeat(120) + "</div>";
  expect(types(far).length).toBeGreaterThan(1);
  expect(createDocument(far).snapshot()).toBe(far);
  // A block without a blank line inside keeps what follows it up to the next blank line, as before.
  expect(types("<div>\n<b>x</b>\n</div>\ntext right after\n\nEnd")).toEqual(["htmlBlock", "paragraph"]);
});

test("the alignment of a container reaches what it holds, from the align attribute or a text-align style", () => {
  const aligned = (html: string, tag: string) => find(parseHtml(html), tag)!.attrs.align;
  expect(aligned('<div align="center"><p>x</p></div>', "div")).toBe("center");
  expect(aligned('<p style="text-align: center">x</p>', "p")).toBe("center");
  expect(aligned('<h2 style="color: red; text-align:RIGHT;">x</h2>', "h2")).toBe("right");
  expect(aligned('<div style="TEXT-ALIGN : left">x</div>', "div")).toBe("left");
  // The attribute wins over the style, and other properties or values say nothing.
  expect(aligned('<p align="right" style="text-align: center">x</p>', "p")).toBe("right");
  expect(aligned('<p style="text-align: start">x</p>', "p")).toBeUndefined();
  expect(aligned('<p style="margin: 0 auto; background: url(x)">x</p>', "p")).toBeUndefined();
  expect(find(parseHtml('<p style="color:red">x</p>'), "p")!.attrs.style).toBeUndefined();
  // Exports carry it to the paragraphs, headings and pictures inside: the README's icon and title are centered.
  const nodes = htmlNodes(parseHtml(centered), raw => ({ src: raw }));
  expect(nodes.map(n => [n.type, n.attrs?.textAlign])).toEqual([["paragraph", "center"], ["heading", "center"]]);
  expect(nodes[0].content![0]).toMatchObject({ type: "image", attrs: { src: "resources/icon.png" } });
  const styled = htmlNodes(parseHtml('<div style="text-align:center"><p>One</p><h3>Two</h3><p style="text-align: right">Three</p></div>'),
    raw => ({ src: raw }));
  expect(styled.map(n => n.attrs?.textAlign)).toEqual(["center", "center", "right"]);
});
