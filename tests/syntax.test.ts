import { command, insertText, redo, setTextSelection, undo } from "nsh/base";
import { expect, test } from "nsh/test";
import { createDocument } from "../src/markdown";
import { QUIET } from "../src/syntax";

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
  ["a heading", "# Title **bold** z\n", "bold", "Title **bold** z"],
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

test("typing at the end of a run goes on in its style, before the Markdown that closes it", () => {
  const doc = createDocument("a **bold** z\n"), e = doc.editor;
  caret(doc, 7);
  expect(shown(doc)).toBe("a **bold** z");
  expect(e.selection.head).toBe(9);
  e.run(insertText("er"));
  doc.syntax.sync();
  expect(shown(doc)).toBe("a **bolder** z");
  caret(doc, 1);
  expect(doc.snapshot()).toBe("a **bolder** z\n");
  // Before the run, the caret stays outside it.
  caret(doc, 3);
  expect(e.selection.head).toBe(3);
  e.run(insertText("x"));
  doc.syntax.sync();
  caret(doc, 1);
  expect(doc.snapshot()).toBe("a x**bolder** z\n");
  doc.dispose();
});

test("a line broken at the end of an open run leaves both lines as they read, with no Markdown left over", () => {
  const doc = createDocument("a **bold**\n"), e = doc.editor;
  caret(doc, 7);
  expect(shown(doc)).toBe("a **bold**");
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
  // The inner pair shows inside the outer one, each as it was written.
  caret(doc, at(doc, "名"));
  expect(shown(doc)).toBe('a CXtrl <abbr title="T">**名**</abbr> z');
  caret(doc, at(doc, "z"));
  expect([shown(doc), markers(doc), doc.snapshot()]).toEqual(["a CXtrl 名 z", "",
    'a <kbd>CXtrl</kbd> <abbr title="T">**名**</abbr> z\n']);
});
