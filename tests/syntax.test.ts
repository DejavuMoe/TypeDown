import { command, insertText, redo, setTextSelection, undo } from "nsh/base";
import { expect, test } from "nsh/test";
import { buildIndex } from "../src/analysis";
import { createDocument } from "../src/markdown";
import { QUIET, selectionInMarker } from "../src/syntax";

type Doc = ReturnType<typeof createDocument>;
// The text of a block as the page shows it, and the part of it that stands there as shown Markdown.
const nodes = (doc: Doc, block = 0) => ((doc.editor as any).doc.content[block].content ?? []) as
  { text?: string; marks?: { type: string }[] }[];
const shown = (doc: Doc, block = 0) => nodes(doc, block).map(node => node.text ?? "").join("");
const markers = (doc: Doc, block = 0) => nodes(doc, block)
  .filter(node => node.marks?.some(mark => mark.type === "mdMarker")).map(node => node.text).join("|");
function caret(doc: Doc, anchor: number, head = anchor) {
  doc.editor.run(setTextSelection(anchor, head)); doc.syntax.sync();
}
// Where the first `needle` of the shown text starts, as a position in a document of one paragraph before it.
const at = (doc: Doc, needle: string, block = 0) => {
  let pos = 1; for (let i = 0; i < block; i++) pos += shown(doc, i).length + 2;
  return pos + shown(doc, block).indexOf(needle);
};

const styles: [string, string, string, string][] = [
  ["bold", "a **bold** z\n", "bold", "a **bold** z"],
  ["bold spelled with underscores", "a __bold__ z\n", "bold", "a __bold__ z"],
  ["italic", "a *slant* z\n", "slant", "a *slant* z"],
  ["italic spelled with an underscore", "a _slant_ z\n", "slant", "a _slant_ z"],
  ["both", "a ***both*** z\n", "both", "a ***both*** z"],
  ["code", "a `let x` z\n", "let", "a `let x` z"],
  ["strike", "a ~~gone~~ z\n", "gone", "a ~~gone~~ z"],
  ["highlight", "a ==seen== z\n", "seen", "a ==seen== z"],
  ["underline", "a <u>under</u> z\n", "under", "a <u>under</u> z"],
  ["link", "a [site](http://x.y) z\n", "site", "a [site](http://x.y) z"],
  ["link with a title", 'a [site](http://x.y "T") z\n', "site", 'a [site](http://x.y "T") z'],
  ["bold in a link", "a [**site**](http://x.y) z\n", "site", "a [**site**](http://x.y) z"],
  ["bold beside italic", "a **one***two* z\n", "one", "a **one***two* z"],
  ["Chinese", "中 **粗体** 文\n", "粗", "中 **粗体** 文"],
  ["emoji", "a **b😀d** z\n", "b", "a **b😀d** z"],
];

for (const [name, source, word, literal] of styles) {
  test(`the caret in ${name} shows its Markdown, and leaving puts it away with nothing changed`, () => {
    const doc = createDocument(source), e = doc.editor, plain = shown(doc);
    caret(doc, at(doc, word) + 1);
    expect(shown(doc)).toBe(literal);
    expect(doc.syntax.shown()).toBe(true);
    // What is saved or copied meanwhile is the document, not the page.
    expect(doc.snapshot()).toBe(source);
    expect(e.undoDepth).toBe(0);
    caret(doc, 1);
    expect(shown(doc)).toBe(plain);
    expect(markers(doc)).toBe("");
    expect(doc.syntax.shown()).toBe(false);
    expect(doc.snapshot()).toBe(source);
    expect([e.undoDepth, e.redoDepth]).toEqual([0, 0]);
    doc.dispose();
  });
}

test("the caret keeps its place among the letters while their Markdown comes and goes", () => {
  const doc = createDocument("a **bold** z\n"), e = doc.editor;
  caret(doc, 5);
  expect(e.selection.head).toBe(7);
  expect(shown(doc).slice(0, 6)).toBe("a **bo");
  caret(doc, 12);
  expect(e.selection.head).toBe(8);
  expect(shown(doc)).toBe("a bold z");
  doc.dispose();
});

test("outer start and end boundaries stay quiet while strict interior reveals, open runs stay open on outer edges, and 1-char runs reveal at their end (#140)", () => {
  const cases: [string, string, string][] = [
    ["bold", "a **bold** z\n", "bold"],
    ["italic", "a *slant* z\n", "slant"],
    ["strike", "a ~~gone~~ z\n", "gone"],
    ["highlight", "a ==seen== z\n", "seen"],
    ["underline", "a <u>under</u> z\n", "under"],
    ["code", "a `let x` z\n", "let x"],
    ["link", "a [site](http://x.y) z\n", "site"],
    ["htmlSpan", "a <kbd>Ctrl</kbd> z\n", "Ctrl"],
  ];
  for (const [, source, word] of cases) {
    const doc = createDocument(source), plain = shown(doc);
    const start = at(doc, word), end = start + word.length;
    // Outer start and outer end boundaries stay quiet so lines do not jump.
    caret(doc, start);
    expect([shown(doc), doc.syntax.shown()]).toEqual([plain, false]);
    caret(doc, end);
    expect([shown(doc), doc.syntax.shown()]).toEqual([plain, false]);
    // Strictly inside reveals the raw Markdown delimiters.
    caret(doc, start + 1);
    expect(doc.syntax.shown()).toBe(true);
    expect(shown(doc)).toBe(source.trimEnd());
    // Once open, moving to the outer opening or closing delimiter keeps it open for editing/deleting.
    const openStart = at(doc, shown(doc).slice(2, -2)), openEnd = openStart + shown(doc).length - 4;
    caret(doc, openStart);
    expect(doc.syntax.shown()).toBe(true);
    caret(doc, openEnd);
    expect(doc.syntax.shown()).toBe(true);
    // Moving one step outside collapses it cleanly.
    caret(doc, openEnd + 1);
    expect([shown(doc), doc.syntax.shown()]).toEqual([plain, false]);
    expect(doc.snapshot()).toBe(source);
    expect([doc.editor.undoDepth, doc.editor.redoDepth]).toEqual([0, 0]);
    doc.dispose();
  }

  // Single-character runs (ASCII, CJK, surrogate-pair emoji) stay quiet at outer start and reveal at outer end.
  for (const [source, ch] of [["a **x** z\n", "x"], ["a `k` z\n", "k"], ["a **名** z\n", "名"], ["a **😀** z\n", "😀"]]) {
    const doc = createDocument(source), plain = shown(doc);
    const start = at(doc, ch), end = start + ch.length;
    caret(doc, start);
    expect([shown(doc), doc.syntax.shown()]).toEqual([plain, false]);
    caret(doc, end);
    expect([shown(doc), doc.syntax.shown()]).toEqual([source.trimEnd(), true]);
    caret(doc, 1);
    expect([shown(doc), doc.syntax.shown()]).toEqual([plain, false]);
    doc.dispose();
  }

  // Headings remain the explicit exception: offset 0 still reveals `# ` immediately.
  const h = createDocument("## Title\n\nbody\n");
  caret(h, 1);
  expect([shown(h, 0), h.syntax.shown()]).toEqual(["## Title", true]);
  h.dispose();
});

test("typing at the end of a run goes on in its style, before the Markdown that closes it", () => {
  const doc = createDocument("a **bold** z\n"), e = doc.editor;
  // Directly landing on the outer end stays quiet; entering strictly inside reveals, then moving to the end of the words stays inside before `**`.
  caret(doc, 7);
  expect([shown(doc), doc.syntax.shown()]).toEqual(["a bold z", false]);
  caret(doc, 5);
  expect(shown(doc)).toBe("a **bold** z");
  caret(doc, 9);
  expect(e.selection.head).toBe(9);
  e.run(insertText("er"));
  doc.syntax.sync();
  expect(shown(doc)).toBe("a **bolder** z");
  caret(doc, 1);
  expect(doc.snapshot()).toBe("a **bolder** z\n");
  // Before the run, the caret stays outside it and quiet.
  caret(doc, 3);
  expect([e.selection.head, doc.syntax.shown()]).toEqual([3, false]);
  e.run(insertText("x"));
  doc.syntax.sync();
  caret(doc, 1);
  expect(doc.snapshot()).toBe("a x**bolder** z\n");
  doc.dispose();
});

test("a line broken at the end of an open run leaves both lines as they read, with no Markdown left over", () => {
  const doc = createDocument("a **bold**\n"), e = doc.editor;
  caret(doc, 5);
  expect(shown(doc)).toBe("a **bold**");
  caret(doc, 9);
  e.run(command("splitBlock"));
  doc.syntax.sync();
  e.run(insertText("next"));
  doc.syntax.sync();
  caret(doc, 1);
  expect([shown(doc, 0), shown(doc, 1).replace(/\*/g, "?")]).toEqual(["a bold", "next"]);
  expect(doc.snapshot().startsWith("a **bold**\n\n")).toBe(true);
  expect(doc.snapshot().includes("\\*")).toBe(false);
  doc.dispose();
});

test("only one run is open at a time, and plain text shows nothing", () => {
  const doc = createDocument("a **bold** and *slant* z\n");
  caret(doc, 1);
  expect(doc.syntax.shown()).toBe(false);
  caret(doc, at(doc, "bold") + 1);
  expect(markers(doc)).toBe("**|**");
  caret(doc, at(doc, "slant") + 1);
  expect(shown(doc)).toBe("a bold and *slant* z");
  expect(markers(doc)).toBe("*|*");
  doc.dispose();
});

test("typing in an open run is an edit that undo takes back, and the run closes on what was typed", () => {
  const source = "a **bold** z\n", doc = createDocument(source), e = doc.editor;
  caret(doc, at(doc, "bold") + 2);
  expect(shown(doc)).toBe("a **bold** z");
  e.run(insertText("er"));
  doc.syntax.sync();
  expect(shown(doc)).toBe("a **boerld** z");
  expect(doc.snapshot()).toBe("a **boerld** z\n");
  caret(doc, 1);
  expect(shown(doc)).toBe("a boerld z");
  expect(doc.snapshot()).toBe("a **boerld** z\n");
  expect(e.undoDepth).toBe(1);
  e.run(undo());
  doc.syntax.sync();
  expect(doc.snapshot()).toBe(source);
  e.run(redo());
  doc.syntax.sync();
  expect(doc.snapshot()).toBe("a **boerld** z\n");
  doc.dispose();
});

test("an address typed over in the open link is the link’s address once the caret leaves", () => {
  const doc = createDocument("a [site](http://x.y) z\n"), e = doc.editor;
  caret(doc, at(doc, "site") + 1);
  const end = at(doc, ".y)") + 2;
  e.run(setTextSelection(end));
  doc.syntax.sync();
  expect(doc.syntax.shown()).toBe(true);
  e.run(insertText("z"));
  doc.syntax.sync();
  expect(shown(doc)).toBe("a [site](http://x.yz) z");
  caret(doc, 1);
  expect(shown(doc)).toBe("a site z");
  expect(doc.snapshot()).toBe("a [site](http://x.yz) z\n");
  const link = nodes(doc).find(node => node.text === "site") as any;
  expect(link.marks[0].attrs.href).toBe("http://x.yz");
  // Undo brings the open link back as it was typed in, then the address before it.
  e.run(undo());
  doc.syntax.sync();
  e.run(undo());
  doc.syntax.sync();
  expect(doc.snapshot()).toBe("a [site](http://x.y) z\n");
  doc.dispose();
});

test("taking the Markdown of a run away takes its style, and what is left is read as Markdown reads it", () => {
  const doc = createDocument("a **bold** z\n"), e = doc.editor;
  caret(doc, at(doc, "bold") + 1);
  // Both ends gone: plain text.
  e.dispatch({ steps: [{ stepType: "replace", from: 9, to: 11 }, { stepType: "replace", from: 3, to: 5 }] } as never);
  doc.syntax.sync();
  caret(doc, 1);
  expect(shown(doc)).toBe("a bold z");
  expect(doc.snapshot()).toBe("a bold z\n");
  expect(nodes(doc).every(node => !node.marks?.length)).toBe(true);
  doc.dispose();
  // One star of each end gone: italic.
  const next = createDocument("a **bold** z\n");
  caret(next, at(next, "bold") + 1);
  next.editor.dispatch({ steps: [{ stepType: "replace", from: 10, to: 11 },
    { stepType: "replace", from: 3, to: 4 }] } as never);
  next.syntax.sync();
  caret(next, 1);
  expect(shown(next)).toBe("a bold z");
  expect(next.snapshot()).toBe("a *bold* z\n");
  // What it saves reads back as what it shows.
  const again = createDocument(next.snapshot());
  expect(JSON.stringify(nodes(again))).toBe(JSON.stringify(nodes(next)));
  again.dispose(); next.dispose();
});

test("a selection inside the open run keeps it open, either way round; one that reaches out of it closes it", () => {
  const source = "a **bold** z\n", doc = createDocument(source);
  caret(doc, at(doc, "bold") + 1);
  caret(doc, 8, 6);
  expect(shown(doc)).toBe("a **bold** z");
  caret(doc, 6, 8);
  expect(shown(doc)).toBe("a **bold** z");
  caret(doc, 8, 1);
  expect(shown(doc)).toBe("a bold z");
  expect(doc.snapshot()).toBe(source);
  // A selection made from outside opens nothing.
  caret(doc, 1, 5);
  expect(doc.syntax.shown()).toBe(false);
  doc.dispose();
});

test("the finder and a command put the Markdown away: nothing shows while showing is not allowed", () => {
  const source = "a **bold** z\n", doc = createDocument(source);
  caret(doc, at(doc, "bold") + 1);
  doc.syntax.sync(false);
  expect(shown(doc)).toBe("a bold z");
  doc.syntax.sync(false);
  expect(doc.syntax.shown()).toBe(false);
  doc.syntax.sync();
  expect(shown(doc)).toBe("a **bold** z");
  doc.syntax.settle();
  expect(shown(doc)).toBe("a bold z");
  expect(doc.snapshot()).toBe(source);
  expect(doc.editor.undoDepth).toBe(0);
  doc.dispose();
});

test("walking through every styled run of a long note leaves it byte for byte and leaves no history", () => {
  const line = "one **two** _three_ `four` ~~five~~ ==six== [seven](http://e.x/8) <u>nine</u> 十 __十一__ end";
  const source = Array.from({ length: 40 }, (_, i) => `${line} ${i}`).join("\n\n") + "\n";
  const doc = createDocument(source), e = doc.editor;
  let pos = 1; const plain = shown(doc, 0).length;
  for (let block = 0; block < 40; block++, pos += plain + 2 + (block > 10 ? 1 : 0))
    for (let offset = 0; offset < plain; offset += 3) caret(doc, pos + offset);
  caret(doc, 1);
  expect(doc.syntax.shown()).toBe(false);
  expect(doc.snapshot()).toBe(source);
  expect([e.undoDepth, e.redoDepth]).toEqual([0, 0]);
  doc.dispose();
});

test("showing and putting away go under an origin of their own, and a run that was changed is the writer’s change",
  async () => {
  const doc = createDocument("a **bold** z\n"), e = doc.editor, seen: string[] = [];
  e.on("transaction", value => { const change = value as { origin?: string; docChanged?: boolean };
    if (change.docChanged) seen.push(change.origin ?? "") });
  caret(doc, at(doc, "bold") + 1);
  caret(doc, 1);
  await new Promise(done => setTimeout(done, 20));
  expect(seen).toEqual([QUIET, QUIET]);
  caret(doc, at(doc, "bold") + 1);
  e.dispatch({ steps: [{ stepType: "replace", from: 9, to: 11 }] } as never);
  doc.syntax.sync();
  caret(doc, 1);
  await new Promise(done => setTimeout(done, 20));
  expect(seen.slice(2, 4)).toEqual([QUIET, "api"]);
  expect(seen.length).toBe(5);
  expect(seen[4]).not.toBe(QUIET);
  doc.dispose();
});

test("a pair of HTML tags shows itself around its text at the caret, and what is typed there is read again", () => {
  const text = 'a <kbd>Ctrl</kbd> <abbr title="T">**名**</abbr> z\n', doc = createDocument(text);
  expect([shown(doc), markers(doc)]).toEqual(["a Ctrl 名 z", ""]);
  caret(doc, at(doc, "trl"));
  expect([shown(doc), markers(doc)]).toEqual(["a <kbd>Ctrl</kbd> 名 z", "<kbd>|</kbd>"]);
  doc.editor.run(insertText("X")); doc.syntax.sync();
  expect(shown(doc)).toBe("a <kbd>CXtrl</kbd> 名 z");
  // The inner single-char pair stays quiet at its start and shows at its end, each as it was written.
  caret(doc, at(doc, "名"));
  expect(shown(doc)).toBe("a CXtrl 名 z");
  caret(doc, at(doc, "名") + 1);
  expect(shown(doc)).toBe('a CXtrl <abbr title="T">**名**</abbr> z');
  caret(doc, at(doc, "z"));
  expect([shown(doc), markers(doc), doc.snapshot()]).toEqual(["a CXtrl 名 z", "",
    'a <kbd>CXtrl</kbd> <abbr title="T">**名**</abbr> z\n']);
  doc.dispose();
});

test("entering a heading reveals its # markers for levels 1..6, keeps outline clean, and leaves no history", () => {
  for (let level = 1; level <= 6; level++) {
    const hashes = "#".repeat(level);
    const source = `${hashes} Title ${level}\n\nbody\n`;
    const doc = createDocument(source), e = doc.editor;
    caret(doc, 1);
    expect(shown(doc, 0)).toBe(`${hashes} Title ${level}`);
    expect(markers(doc, 0)).toBe(`${hashes} `);
    expect(doc.syntax.shown()).toBe(true);
    // Caret stays at the start of the heading text (right after `# `).
    expect(e.selection.head).toBe(1 + level + 1);
    // Snapshot and outline titles strip the revealed `# ` marker.
    expect(doc.snapshot()).toBe(source);
    expect(buildIndex(e).headings.map(h => h.title)).toEqual([`Title ${level}`]);
    expect(e.undoDepth).toBe(0);
    // Leaving the heading collapses `# ` cleanly with no history.
    caret(doc, at(doc, "body", 1));
    expect(shown(doc, 0)).toBe(`Title ${level}`);
    expect(markers(doc, 0)).toBe("");
    expect(doc.syntax.shown()).toBe(false);
    expect(doc.snapshot()).toBe(source);
    expect([e.undoDepth, e.redoDepth]).toEqual([0, 0]);
    doc.dispose();
  }
});

test("a heading with inline marks reveals both # markers and inline delimiters cleanly", () => {
  for (const source of ["# Title **bold** z\n\nbody\n", "## **Bold** title\n\nbody\n"]) {
    const doc = createDocument(source), e = doc.editor;
    const plain = shown(doc, 0), prefix = source.startsWith("##") ? "## " : "# ";
    const word = source.startsWith("##") ? "Bold" : "bold";
    caret(doc, at(doc, word) + 1);
    expect(shown(doc, 0)).toBe(source.split("\n")[0]);
    expect(doc.syntax.shown()).toBe(true);
    expect(doc.snapshot()).toBe(source);
    expect(buildIndex(e).headings.map(h => h.title)).toEqual([plain]);
    expect(e.undoDepth).toBe(0);
    // Moving to plain text inside the same heading collapses only the inline delimiters, keeping `# `.
    const rest = source.startsWith("##") ? "title" : "Title";
    caret(doc, at(doc, rest) + 1);
    expect(shown(doc, 0)).toBe(prefix + plain);
    expect(markers(doc, 0)).toBe(prefix);
    expect(doc.syntax.shown()).toBe(true);
    expect(doc.snapshot()).toBe(source);
    // Leaving the heading puts `# ` away too.
    caret(doc, at(doc, "body", 1));
    expect(shown(doc, 0)).toBe(plain);
    expect(markers(doc, 0)).toBe("");
    expect(doc.syntax.shown()).toBe(false);
    expect(doc.snapshot()).toBe(source);
    expect([e.undoDepth, e.redoDepth]).toEqual([0, 0]);
    doc.dispose();
  }
});

test("adding or deleting # in an open heading updates its level on leave or settle as an undoable change", () => {
  const doc = createDocument("# Title\n\nbody\n"), e = doc.editor;
  caret(doc, 1);
  expect(shown(doc, 0)).toBe("# Title");
  // Add two `#` at the start -> H3.
  e.run(setTextSelection(1));
  doc.syntax.sync();
  e.run(insertText("##"));
  doc.syntax.sync();
  expect(shown(doc, 0)).toBe("### Title");
  // Even while still in the heading, snapshot reflects the edited level.
  expect(doc.snapshot()).toBe("### Title\n\nbody\n");
  caret(doc, at(doc, "body", 1));
  expect((e.doc.content![0] as any)).toMatchObject({ type: "heading", attrs: { level: 3 } });
  expect(shown(doc, 0)).toBe("Title");
  expect(doc.snapshot()).toBe("### Title\n\nbody\n");
  expect(e.undoDepth).toBeGreaterThan(0);
  // Undo restores level 1.
  while (e.undoDepth > 0) { e.run(undo()); doc.syntax.sync(); }
  expect(doc.snapshot()).toBe("# Title\n\nbody\n");
  // Redo brings level 3 back.
  while (e.redoDepth > 0) { e.run(redo()); doc.syntax.sync(); }
  expect(doc.snapshot()).toBe("### Title\n\nbody\n");
  // Deleting one `#` drops level from 3 to 2 on settle.
  caret(doc, 1);
  expect(shown(doc, 0)).toBe("### Title");
  e.dispatch({ steps: [{ stepType: "replace", from: 1, to: 2 }] } as never);
  doc.syntax.sync();
  expect(shown(doc, 0)).toBe("## Title");
  doc.syntax.settle();
  expect((e.doc.content![0] as any)).toMatchObject({ type: "heading", attrs: { level: 2 } });
  expect(doc.snapshot()).toBe("## Title\n\nbody\n");
  doc.dispose();
});

test("deleting all # or the space in an open heading converts it to a paragraph as an undoable change", () => {
  // 1. Delete all `## ` (both `#` and space) -> paragraph `Title`.
  const a = createDocument("## Title\n\nbody\n");
  caret(a, 1);
  expect(shown(a, 0)).toBe("## Title");
  a.editor.dispatch({ steps: [{ stepType: "replace", from: 1, to: 4 }] } as never);
  a.syntax.sync();
  caret(a, at(a, "body", 1));
  expect(a.editor.doc.content![0].type).toBe("paragraph");
  expect(shown(a, 0)).toBe("Title");
  expect(a.snapshot()).toBe("Title\n\nbody\n");
  // Undo brings the heading back.
  while (a.editor.undoDepth > 0) { a.editor.run(undo()); a.syntax.sync(); }
  expect(a.snapshot()).toBe("## Title\n\nbody\n");
  a.dispose();

  // 2. Delete only `##` leaving the marker space -> paragraph `Title` (no stray leading space).
  const b = createDocument("## Title\n\nbody\n");
  caret(b, 1);
  b.editor.dispatch({ steps: [{ stepType: "replace", from: 1, to: 3 }] } as never);
  b.syntax.sync();
  caret(b, at(b, "body", 1));
  expect(b.editor.doc.content![0].type).toBe("paragraph");
  expect(shown(b, 0)).toBe("Title");
  expect(b.snapshot()).toBe("Title\n\nbody\n");
  b.dispose();

  // 3. Delete the space leaving `##Title` -> paragraph keeping visible text.
  const c = createDocument("## Title\n\nbody\n");
  caret(c, 1);
  c.editor.dispatch({ steps: [{ stepType: "replace", from: 3, to: 4 }] } as never);
  c.syntax.sync();
  caret(c, at(c, "body", 1));
  expect(c.editor.doc.content![0].type).toBe("paragraph");
  expect(shown(c, 0)).toBe("##Title");
  expect(markers(c, 0)).toBe("");
  c.dispose();

  // 4. Adding a 7th `#` turns level 6 into a paragraph.
  const d = createDocument("###### Title\n\nbody\n");
  caret(d, 1);
  d.editor.run(setTextSelection(1));
  d.syntax.sync();
  d.editor.run(insertText("#"));
  d.syntax.sync();
  caret(d, at(d, "body", 1));
  expect(d.editor.doc.content![0].type).toBe("paragraph");
  expect(shown(d, 0)).toBe("####### Title");
  d.dispose();
});

test("heading # markers work with quotes, #tag titles, bare(), sync(false), and origins", async () => {
  // Heading inside blockquote
  const q = createDocument("> ## Quoted\n\nbody\n");
  q.editor.run(setTextSelection(2));
  q.syntax.sync();
  const qNode = () => (q.editor.doc.content![0].content![0] as any);
  expect(qNode().content.map((n: any) => n.text).join("")).toBe("## Quoted");
  q.editor.run(setTextSelection(2));
  q.syntax.sync();
  q.editor.run(insertText("#"));
  q.syntax.sync();
  q.syntax.settle();
  expect(qNode()).toMatchObject({ type: "heading", attrs: { level: 3 } });
  expect(q.snapshot()).toBe("> ### Quoted\n\nbody\n");
  q.dispose();

  // Heading whose title begins with `#tag`, bare() offset, sync(false), and transaction origins
  const doc = createDocument("# #tag\n\nbody\n"), e = doc.editor, seen: string[] = [];
  e.on("transaction", value => { const change = value as { origin?: string; docChanged?: boolean };
    if (change.docChanged) seen.push(change.origin ?? ""); });
  caret(doc, 1);
  expect(shown(doc, 0)).toBe("# #tag");
  // bare() removes the 2-char `# ` marker from positions after it.
  expect(doc.syntax.bare(3)).toBe(1);
  expect(doc.syntax.bare(7)).toBe(5);
  doc.syntax.sync(false);
  expect(shown(doc, 0)).toBe("#tag");
  expect(doc.syntax.shown()).toBe(false);
  await new Promise(done => setTimeout(done, 20));
  expect(seen).toEqual([QUIET, QUIET]);
  expect(doc.snapshot()).toBe("# #tag\n\nbody\n");
  doc.dispose();
});

test("#146 insertInlineLink wraps selections with clipboard URL or empty parens, supports CJK, bold, collapse, reveal, and 1-step undo", () => {
  // 1. Selection with valid URL: wraps `[selected](url)`, selects URL inside `()`, suppresses SelectionBar, settles cleanly, 1-step undo.
  const a = createDocument("Lake water end\n"), ea = a.editor;
  expect(a.syntax.insertInlineLink(at(a, "water"), at(a, "water") + 5, "https://example.org")).toBe(true);
  expect(shown(a)).toBe("Lake [water](https://example.org) end");
  expect(selectionInMarker(ea)).toBe(true);
  expect(ea.textBetween(ea.selection.anchor!, ea.selection.head!)).toBe("https://example.org");
  expect(a.snapshot()).toBe("Lake [water](https://example.org) end\n");
  expect(ea.undoDepth).toBe(1);
  // Leaving without editing settles cleanly outside history so undo stays 1 step.
  caret(a, 1);
  expect([shown(a), a.syntax.shown(), a.snapshot(), ea.undoDepth]).toEqual([
    "Lake water end", false, "Lake [water](https://example.org) end\n", 1,
  ]);
  ea.run(undo()); a.syntax.sync();
  expect(a.snapshot()).toBe("Lake water end\n");
  a.dispose();

  // 2. Immediate undo right after Ctrl+K also removes delimiters & link in 1 step.
  const a2 = createDocument("Lake water end\n");
  expect(a2.syntax.insertInlineLink(at(a2, "water"), at(a2, "water") + 5, "https://example.org")).toBe(true);
  a2.editor.run(undo()); a2.syntax.sync();
  expect([shown(a2), a2.snapshot()]).toEqual(["Lake water end", "Lake water end\n"]);
  a2.dispose();

  // 3. CJK selection without clipboard URL: wraps `[山湖]()`, places caret inside `()`, typing URL + leaving settles into link.
  const b = createDocument("你好 山湖 世界\n"), eb = b.editor;
  const cjk = at(b, "山湖");
  expect(b.syntax.insertInlineLink(cjk, cjk + 2, "")).toBe(true);
  expect(shown(b)).toBe("你好 [山湖]() 世界");
  expect(eb.selection.anchor).toBe(eb.selection.head);
  eb.run(insertText("https://typedown.wz.io")); b.syntax.sync();
  expect(shown(b)).toBe("你好 [山湖](https://typedown.wz.io) 世界");
  caret(b, 1);
  expect([shown(b), b.snapshot()]).toEqual(["你好 山湖 世界", "你好 [山湖](https://typedown.wz.io) 世界\n"]);
  b.dispose();

  // 4. Styled selection (whole bold & partial bold) preserves inner marks cleanly.
  const c = createDocument("前 **粗体文字** 后\n");
  const boldStart = at(c, "粗体");
  expect(c.syntax.insertInlineLink(boldStart, boldStart + 2, "https://a.b")).toBe(true);
  expect(shown(c)).toBe("前 [**粗体**](https://a.b)**文字** 后");
  caret(c, 1);
  expect([shown(c), c.snapshot()]).toEqual(["前 粗体文字 后", "前 [**粗体**](https://a.b)**文字** 后\n"]);
  c.dispose();

  // 5. Collapsed caret outside a link inserts `[]()` with caret inside `[]`; typing text + URL + leaving settles into a link.
  const d = createDocument("前文 后文\n"), ed = d.editor;
  expect(d.syntax.insertInlineLink(4, 4)).toBe(true);
  expect(shown(d)).toBe("前文 []()后文");
  expect([ed.selection.anchor, ed.selection.head, ed.undoDepth]).toEqual([5, 5, 1]);
  // Undo removes `[]()` in 1 step.
  ed.run(undo()); d.syntax.sync();
  expect(shown(d)).toBe("前文 后文");
  // Re-insert, type label + URL, and leave -> real link.
  expect(d.syntax.insertInlineLink(4, 4)).toBe(true);
  ed.run(insertText("文档")); d.syntax.sync();
  expect(shown(d)).toBe("前文 [文档]()后文");
  // Label text typed inside `[]` is normal text, not mdMarker.
  expect(nodes(d).find(n => n.text === "文档")?.marks).toBeUndefined();
  const parenPos = ed.selection.head! + 2;
  ed.run(setTextSelection(parenPos)); d.syntax.sync();
  ed.run(insertText("https://example.com")); d.syntax.sync();
  caret(d, 1);
  expect([shown(d), d.snapshot()]).toEqual(["前文 文档后文", "前文 [文档](https://example.com)后文\n"]);
  d.dispose();

  // 6. Collapsed caret on an existing link (interior or closing edge) reveals `[text](url)` with URL selected and 0 undo steps.
  const e = createDocument("a [site](https://old.example) z\n"), ee = e.editor;
  const linkEnd = at(e, "site") + 4;
  expect(e.syntax.insertInlineLink(linkEnd, linkEnd)).toBe(true);
  expect(shown(e)).toBe("a [site](https://old.example) z");
  expect(ee.textBetween(ee.selection.anchor!, ee.selection.head!)).toBe("https://old.example");
  expect(ee.undoDepth).toBe(0);
  ee.run(insertText("https://new.example")); e.syntax.sync();
  caret(e, 1);
  expect([shown(e), e.snapshot()]).toEqual(["a site z", "a [site](https://new.example) z\n"]);
  e.dispose();

  // 7. Remaps from/to cleanly when inline syntax (or heading + inline syntax) is ALREADY revealed before insertInlineLink.
  // Repro 1a: selecting inside already-revealed `**山湖**` in a paragraph.
  const r1 = createDocument("前 **山湖** 后\n"), er1 = r1.editor;
  caret(r1, at(r1, "山湖") + 1);
  expect(shown(r1)).toBe("前 **山湖** 后");
  const r1Start = at(r1, "山湖");
  er1.run(setTextSelection(r1Start, r1Start + 2));
  expect(r1.syntax.insertInlineLink(r1Start, r1Start + 2, "https://bold.example")).toBe(true);
  expect(shown(r1)).toBe("前 [**山湖**](https://bold.example) 后");
  expect(er1.textBetween(er1.selection.anchor!, er1.selection.head!)).toBe("https://bold.example");
  caret(r1, 1);
  expect(r1.snapshot()).toBe("前 [**山湖**](https://bold.example) 后\n");
  r1.dispose();

  // Repro 1b: selecting inside already-revealed `**山湖**` inside a heading with `# ` also revealed.
  const r1h = createDocument("## 前 **山湖** 后\n\nbody\n"), er1h = r1h.editor;
  caret(r1h, at(r1h, "山湖") + 1);
  expect(shown(r1h, 0)).toBe("## 前 **山湖** 后");
  const r1hStart = at(r1h, "山湖");
  expect(r1h.syntax.insertInlineLink(r1hStart, r1hStart + 2, "https://heading.example")).toBe(true);
  expect(shown(r1h, 0)).toBe("## 前 [**山湖**](https://heading.example) 后");
  expect(er1h.textBetween(er1h.selection.anchor!, er1h.selection.head!)).toBe("https://heading.example");
  caret(r1h, at(r1h, "body", 1));
  expect(r1h.snapshot()).toBe("## 前 [**山湖**](https://heading.example) 后\n\nbody\n");
  r1h.dispose();

  // Repro 2: pressing Ctrl/Cmd+K at the closing edge of an already-revealed link `[站点|](https://old.example)`
  // remaps onto the link and re-reveals with the URL selected instead of inserting `[]()` after it.
  const r2 = createDocument("前 [站点](https://old.example) 后\n"), er2 = r2.editor;
  caret(r2, at(r2, "站点") + 1);
  expect(shown(r2)).toBe("前 [站点](https://old.example) 后");
  const edge = at(r2, "站点") + 2;
  er2.run(setTextSelection(edge));
  expect(r2.syntax.insertInlineLink(edge, edge)).toBe(true);
  expect(shown(r2)).toBe("前 [站点](https://old.example) 后");
  expect(er2.textBetween(er2.selection.anchor!, er2.selection.head!)).toBe("https://old.example");
  expect(er2.undoDepth).toBe(0);
  r2.dispose();
});
