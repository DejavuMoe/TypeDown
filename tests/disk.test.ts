import { createHash, randomUUID } from "crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "fs/promises";
import { afterEach, beforeEach, expect, test } from "nsh/test";
import { join, resolve } from "path";
import process from "process";
import { gzipSync } from "zlib";
import {
  digest, basename, documentStamp, isConflict, isFolder, isMarkdownFile, isTextFile,
  listRecoveries, listVersions, readDocument, readVersion, recordVersion,
  removeRecovery, sameStamp, saveFile, listFolder, writeRecovery, searchFolder, importImage,
  collectMarkdown, createEntry, entryName, exists, isMissing, linkExisting, linkOf, moveVersions, nameOf,
  freeName, isTaken, listFolders, moveEntry, renameEntry, stashImage, tempImages,
  EXPORT_LIMIT, PICTURE_LIMIT, PICTURE_WRITE_LIMIT, exportStamp, icoSize, inflateSvgz,
  isApng, isobmffImageInfo, pictureKind, pictureKinds, storedPictureKind,
} from "../src/disk";
import { makeFolder, makeIsoImage, makeJpeg, removeFolder, solidApng, solidIco, solidPng } from "./kit";

let root: string;
let path: string;

beforeEach(async () => {
  root = await makeFolder();
  path = join(root, "文稿 1.md");
});

afterEach(() => removeFolder(root));

test("folder lists the directories that hold Markdown first, then Markdown files, and every text file when asked", async () => {
  for (const name of ["a.md", "B.mkd", "Z.markDown", "C.mdown", ".draft.md", "img.png", "notes.txt"]) {
    await writeFile(join(root, name), "");
  }
  for (const name of ["sub", "Zoo", ".git", "AppData", "Saved Games", "Searches", "Contacts", "Links", "Favorites",
    "$RECYCLE.BIN", "System Volume Information", "node_modules"]) await mkdir(join(root, name));
  await writeFile(join(root, "sub", "nested.md"), "");
  // A folder shows when Markdown lies within six levels of it, and not when it holds none or only deeper.
  await mkdir(join(root, "deep", "1", "2", "3", "4", "5"), { recursive: true });
  await writeFile(join(root, "deep", "1", "2", "3", "4", "5", "far.md"), "");
  await mkdir(join(root, "deeper", "1", "2", "3", "4", "5", "6"), { recursive: true });
  await writeFile(join(root, "deeper", "1", "2", "3", "4", "5", "6", "too-far.md"), "");
  await mkdir(join(root, "code")); await writeFile(join(root, "code", "main.ts"), "");
  const entries = await listFolder(root);
  expect(entries.map((e) => e.name)).toEqual(["deep", "sub", "a.md", "B.mkd", "C.mdown", "Z.markDown"]);
  expect((await listFolder(root, 1000, false, true)).map((e) => e.name)).toEqual(["code", "deep", "deeper", "sub",
    "Zoo", "a.md", "B.mkd", "C.mdown", "img.png", "notes.txt", "Z.markDown"]);
  expect([isTextFile("main.ts"), isTextFile("Cargo.lock"), isTextFile(".gitignore"), isTextFile("img.png")])
    .toEqual([true, true, true, false]);
  expect(entries[1]).toMatchObject({ name: "sub", path: join(root, "sub"), directory: true });
  expect((await listFolder(root, 2)).map(e => e.name)).toEqual(["deep", "sub"]);
  expect(await isFolder(entries[0].path)).toBe(true);
  expect(await isFolder(entries[2].path)).toBe(false);
  expect(isMarkdownFile("README.MD")).toBe(true);
  expect(isMarkdownFile("note.md.exe")).toBe(false);
  for (const bad of [".", "//server/share", root + "/../outside"]) await expect(listFolder(bad)).rejects.toMatchObject({ code: "EINVAL" });
  await expect(listFolder(join(root, "missing"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("build output, dependencies and hidden names join the folder list only when asked for", async () => {
  for (const name of [".git", ".next", ".nsh", ".tools", "__pycache__", "build", "Dist", "node_modules", "target",
    "src", "AppData"]) await mkdir(join(root, name));
  for (const name of [".draft.md", "a.md", "src/b.md", "build/c.md"]) await writeFile(join(root, name), "");
  expect((await listFolder(root)).map(e => e.name)).toEqual(["src", "a.md"]);
  expect((await listFolder(root, 1000, true)).map(e => e.name)).toEqual(["build", "src", ".draft.md", "a.md"]);
  // The system's own folders stay out either way. A hidden note is a note; a name that is only an extension is not.
  expect((await listFolder(root, 1000, true, true)).map(e => e.name)).toEqual([".git", ".next", ".nsh", ".tools",
    "__pycache__", "build", "Dist", "node_modules", "src", "target", ".draft.md", "a.md"]);
  expect(["notes/.md", "a.b\\c", "C:\\x\\.Draft.MD"].map(isMarkdownFile)).toEqual([false, false, true]);
});

test("a picture is known by its first bytes: PNG, JPEG, GIF and WebP, and nothing else", () => {
  const bytes = (...parts: (string | number[])[]) => Uint8Array.from(parts.flatMap(part =>
    typeof part === "string" ? [...part].map(c => c.charCodeAt(0)) : part));
  expect([bytes([0x89], "PNG", [13, 10, 26, 10]), bytes([0xff, 0xd8, 0xff, 0xe0]), bytes("GIF87a"),
    bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 "), bytes("RIFF", [0, 0, 0, 0], "WAVEfmt "), bytes("<svg")]
    .map(pictureKind)).toEqual([".png", ".jpg", ".gif", ".webp", undefined, undefined]);
});

test("folder search reads nested Markdown files only, and finds lines whatever their case", async () => {
  await mkdir(join(root, "sub", "deep"), { recursive: true });
  for (const skipped of [".git", "node_modules"]) {
    await mkdir(join(root, skipped));
    await writeFile(join(root, skipped, "x.md"), "needle");
  }
  await writeFile(join(root, "a.md"), "\ufeff# Alpha\r\n\r\n  The Needle is here.  \r\nnothing\r\nneedle again");
  await writeFile(join(root, "sub", "b.markdown"), "x\n" + "长".repeat(300) + "NEEDLE" + "尾".repeat(300));
  await writeFile(join(root, "sub", "deep", "c.md"), "no match");
  await writeFile(join(root, "notes.txt"), "needle in a text file");
  await writeFile(join(root, ".hidden.md"), "needle in a hidden file");
  await writeFile(join(root, "binary.md"), new Uint8Array([0x6e, 0xff, 0xfe]));
  const found = async (query: string, alive?: () => boolean) => (await searchFolder(root, query, alive))
    .map(hit => [hit.path.slice(root.length + 1).replace(/\\/g, "/"), hit.line, hit.text]);
  expect(await found("needle")).toEqual([["a.md", 2, "The Needle is here."], ["a.md", 4, "needle again"],
    ["sub/b.markdown", 1, "…" + "长".repeat(40) + "NEEDLE" + "尾".repeat(114)]]);
  expect(await found("长长NEEDLE尾")).toHaveLength(1);
  expect(await found("# alpha")).toEqual([["a.md", 0, "# Alpha"]]);
  for (const none of ["", "  ", "absent", "n".repeat(257)]) expect(await found(none)).toEqual([]);
  expect([!!(await searchFolder(root, "needle")).partial, !!(await searchFolder(root, "")).partial]).toEqual([false, false]);
  // The text of a file that is being edited stands in for what the disk still holds.
  const edited = new Map([[join(root, "a.md"), "unsaved\nneedle moved"], [join(root, "sub", "deep", "c.md"), "a new needle"]]);
  expect((await searchFolder(root, "needle", undefined, edited)).map(hit => [hit.line, hit.text])).toEqual(
    [[1, "needle moved"], [1, "…" + "长".repeat(40) + "NEEDLE" + "尾".repeat(114)], [0, "a new needle"]]);
  // With a few lines of each note asked for, the last of them says how many the note has. Names are told apart.
  const few = await searchFolder(root, "needle", undefined, undefined, 1);
  expect(few.map(hit => [hit.line, hit.of])).toEqual([[2, 2], [1, undefined]]);
  await writeFile(join(root, "sub", "deep", "The Needle.md"), "");
  expect((await searchFolder(root, "needle")).names).toEqual([join(root, "sub", "deep", "The Needle.md")]);
  // A search nobody waits for any more ends at the next file.
  expect(await found("needle", () => false)).toEqual([]);
  for (const bad of ["relative", "//server/share"]) await expect(searchFolder(bad, "x")).rejects.toMatchObject({ code: "EINVAL" });
  expect(await searchFolder(join(root, "missing"), "x")).toHaveLength(0);
});

test("folder search stops at 200 hits, 512 files, 2 MiB a file and 12 levels", async () => {
  const search = async (dir = root, query = "needle") => {
    const hits = await searchFolder(dir, query);
    return [hits.length, hits.partial];
  };
  // Whatever cuts a search short marks its result as partial.
  await writeFile(join(root, "many.md"), "needle\n".repeat(300));
  expect(await search()).toEqual([200, true]);
  await writeFile(join(root, "many.md"), "needle\n".repeat(199));
  expect(await search()).toEqual([199, false]);
  await unlink(join(root, "many.md"));
  await writeFile(join(root, "big.md"), "needle\n" + "x".repeat(2 << 20));
  expect(await search()).toEqual([0, true]);
  await unlink(join(root, "big.md"));
  let dir = root;
  for (let level = 1; level <= 12; level++) {
    await mkdir(dir = join(dir, "d" + level));
    await writeFile(join(dir, "note.md"), "needle " + level);
  }
  expect((await searchFolder(root, "needle")).map(hit => hit.text)).toEqual(
    Array.from({ length: 11 }, (_, i) => "needle " + (i + 1)));
  expect(await search()).toEqual([11, true]);
  expect(await search(join(root, "d1"))).toEqual([12, false]);
  await mkdir(join(root, "crowd"));
  await Promise.all(Array.from({ length: 512 }, (_, i) => writeFile(join(root, "crowd", `f${i}.md`), "x")));
  await writeFile(join(root, "crowd", "zzz.md"), "last straw");
  expect(await search(join(root, "crowd"), "straw")).toEqual([0, true]);
  await unlink(join(root, "crowd", "f0.md"));
  expect(await search(join(root, "crowd"), "straw")).toEqual([1, false]);
});

test("a picture is stored once in assets beside the document, under a safe name", async () => {
  const png = (fill: number, size = 64) => Uint8Array.from({ length: size }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? fill);
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  expect(await importImage(path, png(1), "Screen Shot 1.PNG")).toBe("assets/Screen-Shot-1.png");
  // The same bytes under the same name are the same picture. Other bytes, or another size, get a number.
  expect(await importImage(path, png(1), "Screen Shot 1.png")).toBe("assets/Screen-Shot-1.png");
  expect(await importImage(path, png(2), "Screen Shot 1.png")).toBe("assets/Screen-Shot-1-2.png");
  expect(await importImage(path, png(2), "Screen Shot 1.png")).toBe("assets/Screen-Shot-1-2.png");
  expect(await importImage(path, png(1, 65), "Screen Shot 1.png")).toBe("assets/Screen-Shot-1-3.png");
  // The content names the kind, and a name is only ever a file name inside assets.
  expect(await importImage(path, jpg, "照片.jpeg")).toBe("assets/照片.jpg");
  expect(await importImage(path, jpg, "notes.png")).toBe("assets/notes.jpg");
  expect(await importImage(path, jpg)).toBe("assets/image.jpg");
  expect(await importImage(path, jpg, "../../evil/shot.jpg")).toBe("assets/shot.jpg");
  await writeFile(join(root, "from disk.png"), png(3));
  expect(await importImage(path, join(root, "from disk.png"))).toBe("assets/from-disk.png");
  expect(await importImage(path, join(root, "assets", "from-disk.png"))).toBe("assets/from-disk.png");
  expect((await readdir(join(root, "assets"))).sort()).toEqual(["Screen-Shot-1-2.png", "Screen-Shot-1-3.png",
    "Screen-Shot-1.png", "from-disk.png", "image.jpg", "notes.jpg", "shot.jpg", "照片.jpg"]);
  expect(await readFile(join(root, "assets", "Screen-Shot-1-2.png"))).toEqual(Buffer.from(png(2)));
  expect(await readdir(root)).toEqual(["assets", "from disk.png"]);
});

test("a picture goes into a folder of the document's own name, which is linked by its encoded name", async () => {
  const png = (fill: number) => Uint8Array.from({ length: 48 }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? fill);
  expect(await importImage(path, png(1), "shot.png", "文稿 1.assets")).toBe("文稿%201.assets/shot.png");
  expect(await importImage(path, png(1), "shot.png", "文稿 1.assets")).toBe("文稿%201.assets/shot.png");
  expect(await importImage(path, png(2), "shot.png", "文稿 1.assets")).toBe("文稿%201.assets/shot-2.png");
  expect((await readdir(join(root, "文稿 1.assets"))).sort()).toEqual(["shot-2.png", "shot.png"]);
  expect(await readdir(root)).toEqual(["文稿 1.assets"]);
  // A file that is where the folder should be is never replaced.
  await writeFile(join(root, "x.assets"), "mine");
  await expect(importImage(path, png(3), "a.png", "x.assets")).rejects.toMatchObject({ code: "ENOTDIR" });
  expect(await readFile(join(root, "x.assets"), "utf8")).toBe("mine");
});

test("links are written with what would end them encoded, and a picture that is a file is linked where it lies", () => {
  expect(linkOf("a b/(c)/100%/<d>.png")).toBe("a%20b/%28c%29/100%25/%3Cd%3E.png");
  expect(linkOf("C:\\Users\\me\\a b.png")).toBe("C:/Users/me/a%20b.png");
  const document = join(root, "文稿 1.md"), beside = join(root, "pics", "a b.png"), other = resolve(root, "..", "elsewhere", "c.png");
  expect(linkExisting(document, beside)).toBe("pics/a%20b.png");
  expect(linkExisting(document, join(root, "d.png"))).toBe("d.png");
  expect(linkExisting(document, other)).toBe(linkOf(other));
  expect(linkExisting("", beside)).toBe(linkOf(beside));
});

test("local picture links encode whitespace as UTF-8 and keep query and fragment markers in the filename", () => {
  for (const [name, link] of [
    ["示例\u3000图.png", "示例%E3%80%80图.png"],
    ["图\u00a01\u202f号.png", "图%C2%A01%E2%80%AF号.png"],
    ["#封面.png", "%23封面.png"],
    ["?100%.png", "%3F100%25.png"],
  ]) {
    expect(linkExisting(path, join(root, name))).toBe(link);
  }
  expect(linkOf("C:\\图\u3000片\\%20(1).png")).toBe("C:/图%E3%80%80片/%2520%281%29.png");
});

test("a screenshot that belongs to no folder is kept in TypeDown's own, under a name that carries the time", async () => {
  const png = (fill: number) => Uint8Array.from({ length: 48 }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? fill);
  expect(tempImages("/data")).toBe(join("/data", "temp-images"));
  const first = await stashImage(png(1), "Screen Shot.png", root);
  expect(first.startsWith(join(root, "temp-images").replace(/\\/g, "/") + "/Screen-Shot-")).toBe(true);
  expect(first).toMatch(/Screen-Shot-\d{8}-\d{6}(?:-\d+)?\.png$/);
  expect(first).not.toContain("\\");
  expect(await readFile(first)).toEqual(Buffer.from(png(1)));
  // The same bytes pasted again are the same file; others, or an unnamed paste, are files of their own.
  expect(await stashImage(png(1), "Screen Shot.png", root)).toBe(first);
  const second = await stashImage(png(2), "Screen Shot.png", root);
  expect(second).not.toBe(first);
  expect(await stashImage(png(3), "", root)).toMatch(/\/image-\d{8}-\d{6}(?:-\d+)?\.png$/);
  expect((await readdir(join(root, "temp-images"))).length).toBe(3);
  // What is no picture is refused and nothing is kept; a host with no folder of its own says so.
  await expect(stashImage(new TextEncoder().encode("<svg/>"), "x.png", root)).rejects.toMatchObject({ code: "EINVAL" });
  expect((await readdir(join(root, "temp-images"))).length).toBe(3);
  await expect(stashImage(png(1), "a.png", null)).rejects.toMatchObject({ code: "ERR_UNAVAILABLE" });
  // A file named like the folder is never replaced by it.
  await writeFile(join(root, "other"), "mine");
  let refused = false;
  await stashImage(png(1), "a.png", join(root, "other")).catch(() => { refused = true; });
  expect([refused, await readFile(join(root, "other"), "utf8")]).toEqual([true, "mine"]);
});

test("a picture that is no PNG or JPEG, too large, or without a place beside a saved document is refused", async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1]), big = new Uint8Array(PICTURE_LIMIT + 1);
  big.set(png);
  for (const bytes of [new TextEncoder().encode("<svg/>"), new Uint8Array(0), Uint8Array.from([0x47, 0x49, 0x46])])
    await expect(importImage(path, bytes, "x.png")).rejects.toMatchObject({ code: "EINVAL" });
  await expect(importImage("", png, "a.png")).rejects.toMatchObject({ code: "ERR_UNSAVED" });
  await expect(importImage("relative.md", png, "a.png")).rejects.toMatchObject({ code: "EINVAL" });
  await expect(importImage(path, join(root, "missing.png"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(importImage(path, root)).rejects.toMatchObject({ code: "EINVAL" });
  expect(await readdir(root)).toEqual([]);
  await expect(importImage(path, big, "big.png")).rejects.toMatchObject({ code: "ERR_OUT_OF_RANGE" });
  expect(await readdir(root)).toEqual([]);
  // A file named assets is never replaced by a folder.
  await mkdir(join(root, "other"));
  await writeFile(join(root, "other", "assets"), "mine");
  await expect(importImage(join(root, "other", "doc.md"), png, "a.png")).rejects.toMatchObject({ code: "ENOTDIR" });
  expect(await readFile(join(root, "other", "assets"), "utf8")).toBe("mine");
});

test("BOM, Unicode, mixed line endings, trailing space and empty files survive disk round-trips", async () => {
  const source = "\ufeff# 文稿\r\n\r\nA🙂\t  \nx\r";
  const bytes = new TextEncoder().encode(source);
  await writeFile(path, bytes);
  const opened = await readDocument(path);
  expect(opened.source).toBe(source);
  expect(opened.stamp.size).toBe(bytes.length);
  expect(opened.stamp.digest).toBe(createHash("sha256").update(bytes).digest("hex"));
  const saved = await saveFile(path, opened.source, opened.stamp);
  expect(await readFile(path)).toEqual(bytes);
  expect(await documentStamp(path)).toEqual(saved);
  const empty = await saveFile(path, "", saved);
  expect(await readDocument(path)).toEqual({ source: "", stamp: empty });
  expect(await readdir(root)).toEqual([basename(path)]);
});

test("reject invalid UTF-8, binary controls and lossy writes", async () => {
  for (const bytes of [[0xc0, 0x80], [0x80], [0xed, 0xa0, 0x80], [0xef, 0xbb]]) {
    await writeFile(path, new Uint8Array(bytes));
    await expect(readDocument(path)).rejects.toMatchObject({ code: "EILSEQ" });
  }
  await writeFile(path, "a\0b");
  await expect(readDocument(path)).rejects.toMatchObject({ code: "EILSEQ" });
  await expect(saveFile(path, "bad\0data")).rejects.toMatchObject({ code: "ERR_BINARY" });
  await expect(saveFile(path, String.fromCharCode(0xd800))).rejects.toMatchObject({ code: "ERR_BINARY" });
  expect(await readFile(path, "utf8")).toBe("a\0b");
});

test("saving detects creation, equal-length external edits, mismatching hashes and deletions", async () => {
  expect(await documentStamp(path)).toBeUndefined();
  const original = await saveFile(path, "old");
  await expect(saveFile(path, "oops")).rejects.toMatchObject({ code: "ERR_CONFLICT" });
  await writeFile(path, "new");
  const actual = (await readDocument(path)).stamp;
  const stale = { ...original, mtimeMs: actual.mtimeMs };
  expect(sameStamp(stale, actual)).toBe(false);
  await expect(saveFile(path, "overwrite", stale)).rejects.toMatchObject({ code: "ERR_CONFLICT" });
  expect(await readFile(path, "utf8")).toBe("new");
  expect(await readdir(root)).toEqual([basename(path)]);
  await unlink(path);
  await expect(saveFile(path, "recreate", actual)).rejects.toMatchObject({ code: "ERR_CONFLICT" });
  expect(await readdir(root)).toEqual([]);
});

test("two racing saves based on the same stamp commit once and leave no temp file", async () => {
  const stamp = await saveFile(path, "original");
  const saves = await Promise.allSettled([saveFile(path, "first", stamp), saveFile(path, "second", stamp)]);
  expect(saves[0].status).toBe("fulfilled");
  expect(saves[1].status === "rejected" && isConflict(saves[1].reason)).toBe(true);
  expect((await readDocument(path)).source).toBe("first");
  expect(await readdir(root)).toEqual([basename(path)]);
});

test("oversized UTF-8 writes preserve the destination", async () => {
  const stamp = await saveFile(path, "safe");
  await expect(saveFile(path, "图".repeat(3 * 1024 * 1024), stamp)).rejects.toMatchObject({ code: "ERR_OUT_OF_RANGE" });
  expect(await readFile(path, "utf8")).toBe("safe");
  expect(await readdir(root)).toEqual([basename(path)]);
});

test("recover an unsaved tab and a named document with its original conflict stamp", async () => {
  const stamp = await saveFile(path, "disk");
  const named = { id: "../tab/1", path, stamp, source: "\ufeffworking copy\r\n" };
  const untitled = { id: "2", path: "", source: "" };
  expect(await listRecoveries(root)).toEqual([]);
  await Promise.all([writeRecovery(named, root), writeRecovery(untitled, root)]);
  const drafts = await listRecoveries(root);
  expect(drafts).toHaveLength(2);
  expect(drafts.find((d) => d.id === named.id)).toMatchObject(named);
  expect(drafts.find((d) => d.id === untitled.id)).toMatchObject(untitled);
  await writeFile(path, "other");
  await expect(saveFile(path, named.source, drafts.find((d) => d.id === named.id)?.stamp))
    .rejects.toMatchObject({ code: "ERR_CONFLICT" });
  expect(await listRecoveries(root)).toEqual(drafts);
  await removeRecovery(untitled.id, root);
  await removeRecovery(untitled.id, root);
  expect(await listRecoveries(root)).toMatchObject([named]);
  expect(await readFile(path, "utf8")).toBe("other");
});

test("recovery writes replace atomically and a late write cannot undo a discard", async () => {
  const draft = { id: "test", path: "", source: "first" };
  await Promise.all([writeRecovery(draft, root), writeRecovery({ ...draft, source: "second" }, root)]);
  expect(await listRecoveries(root)).toMatchObject([{ source: "second" }]);
  await expect(writeRecovery({ ...draft, source: "x".repeat(8 * 1024 * 1024 + 1) }, root))
    .rejects.toMatchObject({ code: "ERR_OUT_OF_RANGE" });
  expect(await listRecoveries(root)).toMatchObject([{ source: "second" }]);
  await Promise.all([writeRecovery(draft, root), removeRecovery(draft.id, root)]);
  expect(await readdir(join(root, "recovery"))).toEqual([]);
});

test("damaged and incomplete recovery entries do not hide healthy drafts", async () => {
  const dir = join(root, "recovery");
  await writeRecovery({ id: "broken", path: "", source: "original" }, root);
  const broken = join(dir, (await readdir(dir))[0]);
  await writeFile(broken, (await readFile(broken, "utf8")).slice(0, -1));
  await writeFile(join(dir, "a".repeat(64) + ".draft"), "{\npartial");
  await writeFile(join(dir, "b".repeat(64) + ".draft"), new Uint8Array([0x80]));
  await writeFile(join(dir, ".typedown-test.tmp"), "partial");
  await writeRecovery({ id: "good", path: "", source: "restored" }, root);
  expect(await listRecoveries(root)).toMatchObject([{ id: "good", source: "restored" }]);
  expect(await readdir(dir)).toHaveLength(5);
});

test("versions are plain Markdown, ordered, distinct and scoped to their original paths", async () => {
  const other = join(root, "other.md");
  const one = "\ufeff# 初稿\r\n", two = "# 第二稿  \n";
  await Promise.all([recordVersion(path, one, root), recordVersion(path, one, root), recordVersion(path, two, root)]);
  const versions = await listVersions(path, root);
  expect(versions).toHaveLength(2);
  expect(versions[0].updatedAt).toBeGreaterThan(versions[1].updatedAt);
  expect(await readVersion(path, versions[0].id, root)).toBe(two);
  expect(await readVersion(path, versions[1].id, root)).toBe(one);
  expect(await listVersions(other, root)).toEqual([]);
  await expect(readVersion(other, versions[0].id, root)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readVersion(path, "../other.md", root)).rejects.toMatchObject({ code: "EINVAL" });
  const dir = join(root, "versions");
  const file = join(dir, (await readdir(dir))[0], versions[0].id);
  expect(await readFile(file, "utf8")).toBe(two);
  await writeFile(file, "changed");
  await expect(readVersion(path, versions[0].id, root)).rejects.toMatchObject({ code: "EIO" });
});

test("history retains at most 100 snapshots and leaves unrelated files alone", async () => {
  await recordVersion(path, "note 0", root);
  const dir = join(root, "versions");
  const unrelated = join(dir, (await readdir(dir))[0], "readme.md");
  await writeFile(unrelated, "keep");
  for (let n = 1; n < 102; n++) await recordVersion(path, `note ${n}`, root);
  const entries = await listVersions(path, root);
  expect(entries).toHaveLength(100);
  expect(await readVersion(path, entries[99].id, root)).toBe("note 2");
  expect(await readVersion(path, entries[0].id, root)).toBe("note 101");
  expect(await readFile(unrelated, "utf8")).toBe("keep");
});

test("pruning versions older than 90 days still keeps the ten newest snapshots", async () => {
  await recordVersion(path, "today", root);
  const dir = join(root, "versions");
  const history = join(dir, (await readdir(dir))[0]);
  const old = Date.now() - 100 * 24 * 60 * 60 * 1000;
  for (let i = 0; i < 12; i++) {
    const source = `old ${i}`;
    const hash = createHash("sha256").update(source).digest("hex");
    await writeFile(join(history, `${old + i}-${hash}.md`), source);
  }
  await recordVersion(path, "next", root);
  const entries = await listVersions(path, root);
  expect(entries).toHaveLength(10);
  expect(await readVersion(path, entries[9].id, root)).toBe("old 4");
});

test("a host without a data directory keeps recovery and history in NSH Storage", async () => {
  const draft = { id: randomUUID(), path, source: "headless" };
  await writeRecovery(draft, null);
  expect(await listRecoveries(null)).toMatchObject([draft]);
  await removeRecovery(draft.id, null);
  expect(await listRecoveries(null)).toEqual([]);
  await recordVersion(path, draft.source, null);
  const [entry] = await listVersions(path, null);
  expect(await readVersion(path, entry.id, null)).toBe(draft.source);
  expect(await readdir(root)).toEqual([]);
});

test("an edit during export rejects the pending rename and cleans the temporary", async () => {
  const output = join(root, "user.txt");
  await writeFile(output, "first");
  let checks = 0;
  await expect(saveFile(output, "A", await documentStamp(output), () => !++checks))
    .rejects.toMatchObject({ code: "ESTALE" });
  expect(await readFile(output, "utf8")).toBe("first");
  expect(await readdir(root)).toEqual(["user.txt"]);
});

test("a binary export is written whole, its target checked by size and time, and never over a file that changed", async () => {
  const output = join(root, "导出.pdf"), bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 1, 0x1b, 0xff]);
  expect(await exportStamp(output)).toBeUndefined();
  // Control bytes and invalid UTF-8 are what a picture or a PDF is made of: no text check applies to them.
  const saved = await saveFile(output, bytes);
  expect([saved.size, saved.digest]).toEqual([8, ""]);
  expect(Array.from(new Uint8Array(await readFile(output)))).toEqual(Array.from(bytes));
  const stamp = await exportStamp(output);
  expect(stamp).toEqual({ size: 8, mtimeMs: saved.mtimeMs, digest: "" });
  await saveFile(output, bytes.subarray(0, 4), stamp);
  // Replaced since the overwrite was confirmed: the export stops and what is there stays.
  await expect(saveFile(output, bytes, stamp)).rejects.toMatchObject({ code: "ERR_CONFLICT" });
  await expect(saveFile(output, bytes)).rejects.toMatchObject({ code: "ERR_CONFLICT" });
  await expect(saveFile(output, new Uint8Array(EXPORT_LIMIT + 1), await exportStamp(output)))
    .rejects.toMatchObject({ code: "ERR_OUT_OF_RANGE" });
  expect((await readFile(output)).length).toBe(4);
  await expect(exportStamp(root)).rejects.toMatchObject({ code: "EINVAL" });
  await expect(saveFile(join(root, "notes.md"), "\u0000")).rejects.toMatchObject({ code: "ERR_BINARY" });
  expect(await readdir(root)).toEqual(["导出.pdf"]);
});

test("a typed name is one visible path segment that every desktop file system takes", () => {
  for (const good of ["周报", "notes 2026", "a.b.md", "con1", "nul0", "x".repeat(200)]) expect(entryName(`  ${good} `)).toBe(good);
  for (const bad of ["", "   ", ".hidden", "..", "a/b", "a\\b", "a:b", "a*b", "what?", "\"q\"", "<a>", "a|b", "tab\tname", "dot.",
    "con", "NUL", "com1.md", "LPT9", "aux.txt", "x".repeat(201)]) {
    let code = "";
    try { entryName(bad); } catch (e) { code = (e as { code: string }).code; }
    expect([bad, code]).toEqual([bad, "ERR_NAME"]);
  }
});

test("a note or a folder is created under a free name, and never over what is there", async () => {
  const note = await createEntry(root, " 周报 ");
  expect(note).toBe(join(root, "周报.md"));
  expect(await readFile(note, "utf8")).toBe("");
  expect(await createEntry(root, "draft.markdown")).toBe(join(root, "draft.markdown"));
  const folder = await createEntry(root, "v1.2", true);
  expect([folder, await isFolder(folder)]).toEqual([join(root, "v1.2"), true]);
  await writeFile(note, "kept");
  for (const [name, directory] of [["周报", false], ["周报.md", false], ["v1.2", true], ["draft.markdown", true]] as const)
    await expect(createEntry(root, name, directory)).rejects.toMatchObject({ code: "EEXIST" });
  expect(await readFile(note, "utf8")).toBe("kept");
  await expect(createEntry(root, "a/b")).rejects.toMatchObject({ code: "ERR_NAME" });
  await expect(createEntry(join(root, "missing"), "a")).rejects.toMatchObject({ code: "ENOENT" });
  await expect(createEntry("relative", "a")).rejects.toMatchObject({ code: "EINVAL" });
  // Two requests for one name make it once.
  const racing = await Promise.allSettled([createEntry(root, "race"), createEntry(root, "race")]);
  expect(racing.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect((await readdir(root)).sort()).toEqual(["draft.markdown", "race.md", "v1.2", "周报.md"]);
});

test("a rename stays in its folder, keeps a note a note and never lands on another entry", async () => {
  const note = join(root, "草稿.md"), other = join(root, "other.md"), sub = join(root, "sub");
  await writeFile(note, "text");
  await writeFile(other, "other");
  await mkdir(sub);
  await writeFile(join(sub, "inner.md"), "inner");
  // The extension comes back when it is left out, and changes only to another one of Markdown's.
  const renamed = await renameEntry(note, " 周报 ");
  expect(renamed).toBe(join(root, "周报.md"));
  expect(await readFile(renamed, "utf8")).toBe("text");
  const long = await renameEntry(renamed, "周报.markdown");
  expect(long).toBe(join(root, "周报.markdown"));
  expect(await renameEntry(long, "周报.txt")).toBe(join(root, "周报.txt.markdown"));
  const now = join(root, "周报.txt.markdown");
  expect(await renameEntry(now, "周报.txt.markdown")).toBe(now);
  await expect(renameEntry(now, "other.md")).rejects.toMatchObject({ code: "EEXIST" });
  await expect(renameEntry(sub, "other.md")).rejects.toMatchObject({ code: "EEXIST" });
  for (const bad of ["", "a/b", ".hidden", "nul"]) await expect(renameEntry(now, bad)).rejects.toMatchObject({ code: "ERR_NAME" });
  await expect(renameEntry(join(root, "missing.md"), "x")).rejects.toMatchObject({ code: "ENOENT" });
  await expect(renameEntry("relative.md", "x")).rejects.toMatchObject({ code: "EINVAL" });
  expect([await readFile(now, "utf8"), await readFile(other, "utf8")]).toEqual(["text", "other"]);
  // Only the case may change in place. A folder takes its files along.
  expect(await renameEntry(other, "Other.md")).toBe(join(root, "Other.md"));
  expect(await renameEntry(sub, "书稿")).toBe(join(root, "书稿"));
  expect(await readFile(join(root, "书稿", "inner.md"), "utf8")).toBe("inner");
  expect((await readdir(root)).sort()).toEqual(["Other.md", "书稿", "周报.txt.markdown"]);
});

test("Markdown is gathered for one bundle nearest first, within 32 files and 512 KiB, past hidden and dependency folders", async () => {
  const names = (found: { path: string }[], base = root) => found.map(file => file.path.slice(base.length + 1).replace(/\\/g, "/"));
  await mkdir(join(root, "sub", "deep"), { recursive: true });
  for (const skipped of [".git", "node_modules", "target", "Dist", "vendor"]) {
    await mkdir(join(root, skipped));
    await writeFile(join(root, skipped, "x.md"), "skipped");
  }
  await writeFile(join(root, "b.md"), "# B");
  await writeFile(join(root, "a.md"), "\ufeff# A\r\n");
  await writeFile(join(root, "empty.md"), "  \n");
  await writeFile(join(root, "notes.txt"), "text");
  await writeFile(join(root, ".hidden.md"), "hidden");
  await writeFile(join(root, "binary.md"), new Uint8Array([0x6e, 0xff, 0xfe]));
  await writeFile(join(root, "sub", "c.markdown"), "C");
  await writeFile(join(root, "sub", "deep", "d.md"), "D");
  const all = await collectMarkdown(root);
  expect(names(all)).toEqual(["a.md", "b.md", "sub/c.markdown", "sub/deep/d.md"]);
  expect([all.partial, all[0].text]).toEqual([false, "\ufeff# A\r\n"]);
  // The text of a file that is being edited stands in for what the disk still holds.
  const edited = new Map([[join(root, "b.md"), "# B, unsaved"], [join(root, "empty.md"), "now written"]]);
  expect((await collectMarkdown(root, edited)).map(file => file.text).slice(0, 3)).toEqual(["\ufeff# A\r\n", "# B, unsaved", "now written"]);
  // What passes the count or the bytes stays out, and the result admits it.
  const crowd = join(root, "crowd"), heavy = join(root, "heavy"), edge = join(root, "edge");
  for (const dir of [crowd, heavy, edge]) await mkdir(dir);
  await Promise.all(Array.from({ length: 40 }, (_, i) => writeFile(join(crowd, `f${String(i).padStart(2, "0")}.md`), "x" + i)));
  const most = await collectMarkdown(crowd), every = await collectMarkdown(crowd, undefined, 40);
  expect([most.length, most.partial, most.at(-1)!.text, every.length, every.partial]).toEqual([32, true, "x31", 40, false]);
  await writeFile(join(heavy, "a.md"), "a".repeat(300));
  await writeFile(join(heavy, "b.md"), "长".repeat(100));
  await writeFile(join(heavy, "c.md"), "c".repeat(100));
  const fitting = await collectMarkdown(heavy, undefined, 32, 450);
  expect([names(fitting, heavy), fitting.partial]).toEqual([["a.md", "c.md"], true]);
  const unsaved = await collectMarkdown(heavy, new Map([[join(heavy, "c.md"), "x".repeat(1000)]]), 32, 450);
  expect([names(unsaved, heavy), unsaved.partial]).toEqual([["a.md"], true]);
  await writeFile(join(edge, "big.md"), "x".repeat(512 << 10));
  const whole = await collectMarkdown(edge);
  expect([whole.length, whole.partial]).toEqual([1, false]);
  await writeFile(join(edge, "big.md"), "x".repeat((512 << 10) + 1));
  const over = await collectMarkdown(edge);
  expect([over.length, over.partial]).toEqual([0, true]);
  await expect(collectMarkdown("relative")).rejects.toMatchObject({ code: "EINVAL" });
  expect(await collectMarkdown(join(root, "missing"))).toHaveLength(0);
});

test("the versions of a renamed file move with it, beside what its new name already has", async () => {
  const to = join(root, "新名.md");
  for (const base of [root, null]) {
    await recordVersion(path, "one", base);
    await recordVersion(path, "two", base);
    await recordVersion(to, "its own", base);
    await moveVersions(path, to, base);
    expect(await listVersions(path, base)).toEqual([]);
    const moved = await listVersions(to, base);
    expect((await Promise.all(moved.map(version => readVersion(to, version.id, base)))).sort()).toEqual(["its own", "one", "two"]);
    // Moving again finds nothing left to move and loses nothing.
    await moveVersions(path, to, base);
    expect(await listVersions(to, base)).toHaveLength(3);
    await moveVersions(to, path, base);
    expect([(await listVersions(path, base)).length, (await listVersions(to, base)).length]).toEqual([3, 0]);
    await moveVersions(path, to, base);
  }
  expect(await readdir(join(root, "versions"))).toHaveLength(1);
});

test("a root keeps its whole name, and only what is absent is missing", async () => {
  await mkdir(join(root, "Documents"));
  await writeFile(join(root, "Downloads"), "a file, not a folder");
  const top = process.platform === "windows" ? root.slice(0, 3).toUpperCase() : "/";
  expect([nameOf(top), nameOf(join(root, "Documents")), nameOf(root)]).toEqual([top, "Documents", basename(root)]);
  // Only what the system reports as absent counts as missing.
  expect([await exists(root), await exists(join(root, "Downloads")), await exists(join(root, "missing.md")),
    await exists(join(root, "Downloads", "inside.md"))]).toEqual([true, true, false, false]);
  await expect(exists("relative.md")).rejects.toMatchObject({ code: "EINVAL" });
  expect([{ code: "ENOENT" }, { code: "ENOTDIR" }, { code: "EACCES" }, null].map(isMissing)).toEqual([true, true, false, false]);
});

test('SHA-256 matches the standard for empty, UTF-8, padding boundaries and multiple blocks', () => {
  for (const s of ['', 'abc', '旅途🙂', ...[55,56,63,64,119,120,10000].map(n => 'a'.repeat(n))]) {
    expect(digest(s)).toBe(createHash('sha256').update(s).digest('hex'))
  }
})

test('an entry moves into a folder in one step, never onto another one, and a free name is offered beside it', async () => {
  for (const dir of ['草稿', '草稿/旧']) await mkdir(join(root, dir))
  await writeFile(path, '一')
  await writeFile(join(root, '草稿', '文稿 1.md'), '二')
  const drafts = join(root, '草稿'), taken = await moveEntry(path, drafts).catch(e => e)
  expect([isTaken(taken), await readFile(path, 'utf8'), await readFile(join(drafts, '文稿 1.md'), 'utf8')])
    .toEqual([true, '一', '二'])
  expect([await freeName(drafts, '文稿 1.md'), await freeName(root, '草稿', true)]).toEqual(['文稿 1 2.md', '草稿 2'])
  // Another name loses no extension, and a hidden note keeps the name it has.
  expect(await moveEntry(path, drafts, '新的')).toBe(join(drafts, '新的.md'))
  await writeFile(join(root, '.草.md'), '三')
  expect(await moveEntry(join(root, '.草.md'), drafts)).toBe(join(drafts, '.草.md'))
  // A folder goes with everything in it. A folder that is not there takes nothing.
  await mkdir(join(root, '归档'))
  expect(await moveEntry(drafts, join(root, '归档'))).toBe(join(root, '归档', '草稿'))
  expect((await readdir(join(root, '归档', '草稿'))).sort()).toEqual(['.草.md', '文稿 1.md', '新的.md', '旧'].sort())
  const gone = await moveEntry(join(root, '归档', '草稿'), join(root, '没有')).catch(e => e)
  expect([isMissing(gone), await exists(join(root, '归档', '草稿'))]).toEqual([true, true])
})

test('the folders to move to are those of the tree in its order, empty ones too, within a bound', async () => {
  for (const dir of ['b/深/更深', 'A', '.git/objects', 'node_modules/x', 'vendor/y'])
    await mkdir(join(root, dir), { recursive: true })
  await writeFile(join(root, 'A', 'a.md'), '')
  const names = async (all = false, limit?: number) => (await listFolders(root, all, limit))
    .map(place => place.depth + ' ' + place.name)
  expect(await names()).toEqual(['0 ' + basename(root), '1 A', '1 b', '2 深', '3 更深', '1 vendor'])
  // Hidden ones and those of builds are there when the tree shows them, and what lies in them never is.
  expect(await names(true)).toEqual(['0 ' + basename(root), '1 .git', '1 A', '1 b', '2 深', '3 更深', '1 node_modules',
    '1 vendor'])
  expect(await names(false, 4)).toEqual(['0 ' + basename(root), '1 A', '1 b', '1 vendor'])
})

test("concurrent folder search preserves deterministic order and skips binary files containing the query", async () => {
  await Promise.all(Array.from({ length: 60 }, (_, i) =>
    writeFile(join(root, `n${String(i).padStart(2, '0')}.md`), `line0\nmatch-${i} needle\n`)))
  await writeFile(join(root, 'n25-bin.md'), new Uint8Array([0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0x00, 0x61]))
  await writeFile(join(root, 'n30-tr.md'), 'İstanbul kelvin Kelvin\n')
  const hits = await searchFolder(root, 'NEEDLE')
  expect(hits.length).toBe(60)
  expect(hits.map(h => h.text)).toEqual(Array.from({ length: 60 }, (_, i) => `match-${i} needle`))
  expect(hits.every(h => h.line === 1)).toBe(true)
  expect((await searchFolder(root, 'kelvin')).map(h => h.line)).toEqual([0])
})

function makeBmp(w: number, h: number, dib = 40, extra = 0): Uint8Array {
  const row = Math.ceil((w * 3) / 4) * 4
  const pix = row * Math.abs(h)
  const buf = new Uint8Array(14 + dib + pix + extra)
  const dv = new DataView(buf.buffer)
  buf[0] = 0x42; buf[1] = 0x4d
  dv.setUint32(2, buf.length, true)
  dv.setUint32(10, 14 + dib, true)
  dv.setUint32(14, dib, true)
  if (dib === 12) {
    dv.setUint16(18, w, true)
    dv.setUint16(20, Math.abs(h), true)
    dv.setUint16(22, 1, true)
    dv.setUint16(24, 24, true)
  } else {
    dv.setInt32(18, w, true)
    dv.setInt32(22, h, true)
    dv.setUint16(26, 1, true)
    dv.setUint16(28, 24, true)
    dv.setUint32(34, pix, true)
  }
  for (let i = 14 + dib; i < 14 + dib + pix; i++) buf[i] = (i * 31) & 0xff
  return buf
}

function makeTiff(little = true): Uint8Array {
  const buf = new Uint8Array(8 + 2 + 12 * 2 + 4)
  const dv = new DataView(buf.buffer)
  buf[0] = little ? 0x49 : 0x4d; buf[1] = buf[0]
  dv.setUint16(2, 42, little); dv.setUint32(4, 8, little)
  dv.setUint16(8, 2, little)
  dv.setUint16(10, 256, little); dv.setUint16(12, 3, little); dv.setUint32(14, 1, little); dv.setUint16(18, 4, little)
  dv.setUint16(22, 257, little); dv.setUint16(24, 3, little); dv.setUint32(26, 1, little); dv.setUint16(30, 3, little)
  return buf
}

test("#177 BMP, SVG and TIFF are detected accurately and stored byte-for-byte without format conversion, up to 48 MiB", async () => {
  expect(pictureKinds).toEqual([
    "png", "apng", "jpg", "jpeg", "jfif", "jpe", "pjpeg", "pjp",
    "gif", "webp", "bmp", "dib", "svg", "svgz", "tif", "tiff",
    "ico", "avif", "heic", "heif",
  ]);
  expect([PICTURE_LIMIT, PICTURE_WRITE_LIMIT]).toEqual([48 << 20, 48 << 20]);

  // BMP magic + header validation: INFO (40B), V4 (108B), V5 (124B), CORE (12B), top-down negative height, and >8 MiB 2K BMP.
  const bmp24 = makeBmp(4, 3, 40);
  const bmpTopDown = makeBmp(4, -3, 40);
  const bmpV4 = makeBmp(2, 2, 108);
  const bmpV5 = makeBmp(2, 2, 124);
  const bmpCore = makeBmp(2, 2, 12);
  const bmp16M = makeBmp(4, 3, 40, 16 << 20);
  for (const b of [bmp24, bmpTopDown, bmpV4, bmpV5, bmpCore, bmp16M]) expect(pictureKind(b)).toBe(".bmp");

  // Plain text / Markdown starting with "BM", truncated headers, bad DIB sizes, 0 dimensions, or bad planes are rejected.
  const enc = (s: string) => new TextEncoder().encode(s);
  const badPlanes = makeBmp(2, 2); badPlanes[26] = 2;
  const zeroWidth = makeBmp(2, 2); new DataView(zeroWidth.buffer).setInt32(18, 0, true);
  const badOffset = makeBmp(2, 2); new DataView(badOffset.buffer).setUint32(10, 20, true);
  for (const bad of [
    enc("BM"),
    enc("BM notes that start with BM and run well past fifty-four characters of plain Markdown text."),
    badPlanes,
    zeroWidth,
    badOffset,
  ]) expect(pictureKind(bad)).toBeUndefined();

  // SVG root validation: standard XML/SVG, BOM + prolog + comments + <!DOCTYPE svg>, and self-closing <svg viewBox=.../>.
  const svgSimple = enc('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#369"/></svg>\n');
  const svgProlog = enc('\ufeff<?xml version="1.0" encoding="UTF-8"?>\n<!-- icon -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg width="16" height="16"><rect width="16" height="16"/></svg><!-- end -->');
  const svgSelfClosing = enc('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"/>');
  for (const s of [svgSimple, svgProlog, svgSelfClosing]) expect(pictureKind(s)).toBe(".svg");

  // HTML, non-SVG XML, trailing sibling elements, binary/NUL bytes, invalid UTF-8, and empty zero-area <svg/> are rejected.
  for (const bad of [
    enc('<!DOCTYPE html><html><body><svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg></body></html>'),
    enc('<html><body><svg viewBox="0 0 10 10"/></body></html>'),
    enc('<?xml version="1.0"?><note><svg viewBox="0 0 10 10"/></note>'),
    enc('<svg viewBox="0 0 10 10"></svg><script>alert(1)</script>'),
    enc('<svg></svg>'),
    enc('<svg/>'),
    enc('<svg viewBox="0 0 10 10">\0</svg>'),
    Uint8Array.from([...enc('<svg viewBox="0 0 10 10">'), 0xff, 0xfe, ...enc('</svg>')]),
  ]) expect(pictureKind(bad)).toBeUndefined();

  // TIFF little-endian & big-endian headers pass; text starting with "II*" fails.
  const tiffLe = makeTiff(true), tiffBe = makeTiff(false);
  expect([pictureKind(tiffLe), pictureKind(tiffBe), pictureKind(enc("II*\0not a valid tiff ifd offset"))])
    .toEqual([".tif", ".tif", undefined]);

  // importImage & stashImage preserve original .bmp, .svg, and .tif bytes & extensions byte-for-byte (ZERO conversion).
  expect(await importImage(path, bmp24, "Win Shot.bmp")).toBe("assets/Win-Shot.bmp");
  expect(await importImage(path, svgSimple, "diagram.svg")).toBe("assets/diagram.svg");
  expect(await importImage(path, tiffLe, "scan.tiff")).toBe("assets/scan.tif");
  expect(await readFile(join(root, "assets", "Win-Shot.bmp"))).toEqual(Buffer.from(bmp24));
  expect(await readFile(join(root, "assets", "diagram.svg"))).toEqual(Buffer.from(svgSimple));
  expect(await readFile(join(root, "assets", "scan.tif"))).toEqual(Buffer.from(tiffLe));

  const stashedBmp = await stashImage(bmpTopDown, "", root);
  const stashedSvg = await stashImage(svgProlog, " badge ", root);
  expect(stashedBmp).toMatch(/\/image-\d{8}-\d{6}(?:-\d+)?\.bmp$/);
  expect(stashedSvg).toMatch(/\/-badge--\d{8}-\d{6}(?:-\d+)?\.svg$/);
  expect(await readFile(stashedBmp)).toEqual(Buffer.from(bmpTopDown));
  expect(await readFile(stashedSvg)).toEqual(Buffer.from(svgProlog));

  // In-memory > 8 MiB clipboard bitmap (10 MiB) writes cleanly to assets and temp-images under the 48 MiB limit.
  const bmp10M = makeBmp(4, 3, 40, 10 << 20);
  expect(await importImage(path, bmp10M, "clip.bmp")).toBe("assets/clip.bmp");
  expect((await readFile(join(root, "assets", "clip.bmp"))).length).toBe(bmp10M.length);
  const stashed10M = await stashImage(bmp10M, "clip.bmp", root);
  expect(stashed10M).toMatch(/\/clip-\d{8}-\d{6}(?:-\d+)?\.bmp$/);
  expect((await readFile(stashed10M)).length).toBe(bmp10M.length);

  // On-disk > 8 MiB local image (10 MiB) copies cleanly into assets byte-for-byte (no linkExisting fallback).
  const onDiskLarge = join(root, "uhd shot.bmp");
  await writeFile(onDiskLarge, bmp10M);
  expect(await importImage(path, onDiskLarge)).toBe("assets/uhd-shot.bmp");
  expect(await exists(join(root, "assets", "uhd-shot.bmp"))).toBe(true);
  expect((await readFile(join(root, "assets", "uhd-shot.bmp"))).length).toBe(bmp10M.length);

  // Images > 48 MiB reject cleanly with ERR_OUT_OF_RANGE ("Picture exceeds 48 MiB.").
  const over48 = new Uint8Array(PICTURE_LIMIT + 1);
  over48.set(bmp24);
  await expect(importImage(path, over48, "huge.bmp")).rejects.toMatchObject({
    code: "ERR_OUT_OF_RANGE",
    message: "Picture exceeds 48 MiB.",
  });
  await expect(stashImage(over48, "huge.bmp", root)).rejects.toMatchObject({
    code: "ERR_OUT_OF_RANGE",
    message: "Picture exceeds 48 MiB.",
  });
});

test("#183 extension aliases (.jfif/.jpe/.pjpeg/.pjp/.dib/.apng), .svgz bomb ceiling, .ico, and ISOBMFF .avif/.heic/.heif validation & sizing", async () => {
  const enc = (s: string) => new TextEncoder().encode(s);

  // 1. JPEG & BMP extension aliases preserve exact bytes 1:1 with zero re-encoding.
  const jfif = makeJpeg(64, 48);
  const dib = makeBmp(8, 6);
  for (const alias of ["web.jfif", "cam.jpe", "prog.pjpeg", "short.pjp"]) {
    const rel = await importImage(path, jfif, alias);
    expect(rel).toMatch(/^assets\/.+\.jpg$/);
    expect(await readFile(join(root, rel))).toEqual(Buffer.from(jfif));
  }
  const dibRel = await importImage(path, dib, "capture.dib");
  expect(dibRel).toBe("assets/capture.bmp");
  expect(await readFile(join(root, dibRel))).toEqual(Buffer.from(dib));

  // 2. Animated PNG (.apng) detects acTL before IDAT and preserves exact .apng extension + bytes 1:1.
  const apng = solidApng(24, 18, 3);
  const staticPng = new Uint8Array(solidPng(24, 18));
  expect([isApng(apng), isApng(staticPng)]).toEqual([true, false]);
  expect([storedPictureKind(apng, "sticker.apng"), storedPictureKind(apng, "sticker.png")]).toEqual([".apng", ".png"]);
  expect(await importImage(path, apng, "sticker.apng")).toBe("assets/sticker.apng");
  expect(await readFile(join(root, "assets", "sticker.apng"))).toEqual(Buffer.from(apng));
  const stashedApng = await stashImage(apng, "anim.apng", root);
  expect(stashedApng).toMatch(/\/anim-\d{8}-\d{6}(?:-\d+)?\.apng$/);
  expect(await readFile(stashedApng)).toEqual(Buffer.from(apng));

  // 3. Compressed SVG (.svgz): validates gzip header + bounded <= 16 MiB inflation + SVG XML; rejects bombs & non-SVG gzip.
  const rawSvg = enc('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="48" viewBox="0 0 96 48"><rect width="96" height="48" fill="#1b365d"/></svg>');
  const svgz = new Uint8Array(gzipSync(rawSvg));
  expect(pictureKind(svgz)).toBe(".svgz");
  expect(inflateSvgz(svgz)).toEqual(rawSvg);
  expect(await importImage(path, svgz, "vector.svgz")).toBe("assets/vector.svgz");
  expect(await readFile(join(root, "assets", "vector.svgz"))).toEqual(Buffer.from(svgz));
  // Non-SVG gzipped content (HTML, plain text, trailing <script>), truncated gzip, and > 16 MiB decompression bomb all reject.
  const gzHtml = new Uint8Array(gzipSync(enc("<html><body><svg viewBox='0 0 10 10'/></body></html>")));
  const gzText = new Uint8Array(gzipSync(enc("plain text compressed")));
  const gzBadTail = new Uint8Array(gzipSync(enc("<svg viewBox='0 0 10 10'></svg><script>x()</script>")));
  const bomb = new Uint8Array(gzipSync(new Uint8Array(17 << 20)));
  for (const bad of [gzHtml, gzText, gzBadTail, bomb, svgz.subarray(0, 12), Uint8Array.from([0x1f, 0x8b, 0x08, 0xe0, ...new Array(20).fill(0)])]) {
    expect([inflateSvgz(bad), pictureKind(bad)]).toEqual([undefined, undefined]);
  }

  // 4. Windows ICO: validates 00 00 01 00 header, count >= 1, bounds, PNG & DIB sub-images; selects largest entry (0 => 256, PNG IHDR > 256).
  const icoMulti = solidIco([
    { kind: "dib", w: 16, h: 16, bpp: 32 },
    { kind: "dib", w: 48, h: 48, bpp: 32 },
    { kind: "png", png: new Uint8Array(solidPng(256, 256)), dirW: 0, dirH: 0 },
  ]);
  const icoHiResPng = solidIco([
    { kind: "dib", w: 32, h: 32 },
    { kind: "png", png: new Uint8Array(solidPng(512, 384)), dirW: 0, dirH: 0 },
  ]);
  const ico256Dib = solidIco([{ kind: "dib", w: 256, h: 256 }]);
  expect(pictureKind(icoMulti)).toBe(".ico");
  expect(icoSize(icoMulti)).toEqual({ width: 256, height: 256 });
  expect(icoSize(icoHiResPng)).toEqual({ width: 512, height: 384 });
  expect(icoSize(ico256Dib)).toEqual({ width: 256, height: 256 });
  expect(await importImage(path, icoMulti, "favicon.ico")).toBe("assets/favicon.ico");
  expect(await readFile(join(root, "assets", "favicon.ico"))).toEqual(Buffer.from(icoMulti));
  // Reject .cur (type=2), count=0, truncated directory, out-of-bounds offset, overflow offset, and garbage sub-image payload.
  const curBytes = icoMulti.slice(); curBytes[2] = 2;
  const zeroCount = icoMulti.slice(); zeroCount[4] = 0; zeroCount[5] = 0;
  const oobOffset = icoMulti.slice(); new DataView(oobOffset.buffer).setUint32(18, 0xfffffff0, true);
  const badSub = icoMulti.slice(); badSub.fill(0x41, 6 + 3 * 16);
  for (const bad of [curBytes, zeroCount, icoMulti.subarray(0, 18), oobOffset, badSub]) {
    expect([icoSize(bad), pictureKind(bad)]).toEqual([undefined, undefined]);
  }

  // 5. ISOBMFF .avif / .heic / .heif: brand classification, ispe + irot 90/270 axis swap, pitm + ipma primary selection, 64-bit largesize & EOF boxes.
  const avif = makeIsoImage("avif", ["avif", "mif1", "miaf"], { width: 1200, height: 800 });
  const avis = makeIsoImage("avis", ["avif", "avis", "msf1"], { width: 640, height: 360 });
  const heicRot90 = makeIsoImage("heic", ["mif1", "heic"], { width: 1600, height: 900, irot: 1 });
  const heicRot180 = makeIsoImage("heic", ["mif1", "heic"], { width: 1600, height: 900, irot: 2 });
  const heicMultiItem = makeIsoImage("mif1", ["mif1", "heic"], {
    width: 4032, height: 3024, irot: 3, primaryId: 49, extraIspes: [[512, 512], [320, 240]], ipmaFlags: 1,
  });
  const heifPure = makeIsoImage("mif1", ["mif1", "miaf"], { width: 800, height: 600, largeMeta: true });
  const heifEof = makeIsoImage("msf1", ["msf1"], { width: 320, height: 240, toEofMeta: true });
  expect(isobmffImageInfo(avif)).toEqual({ kind: ".avif", mime: "image/avif", width: 1200, height: 800 });
  expect(isobmffImageInfo(avis)).toEqual({ kind: ".avif", mime: "image/avif", width: 640, height: 360 });
  expect(isobmffImageInfo(heicRot90)).toEqual({ kind: ".heic", mime: "image/heic", width: 900, height: 1600 });
  expect(isobmffImageInfo(heicRot180)).toEqual({ kind: ".heic", mime: "image/heic", width: 1600, height: 900 });
  expect(isobmffImageInfo(heicMultiItem)).toEqual({ kind: ".heic", mime: "image/heic", width: 3024, height: 4032 });
  expect(isobmffImageInfo(heifPure)).toEqual({ kind: ".heif", mime: "image/heif", width: 800, height: 600 });
  expect(isobmffImageInfo(heifEof)).toEqual({ kind: ".heif", mime: "image/heif", width: 320, height: 240 });
  expect([pictureKind(avif), pictureKind(heicMultiItem), pictureKind(heifPure)]).toEqual([".avif", ".heic", ".heif"]);
  expect(await importImage(path, avif, "hero.avif")).toBe("assets/hero.avif");
  expect(await importImage(path, heicMultiItem, "IMG_0001.HEIC")).toBe("assets/IMG_0001.heic");
  expect(await importImage(path, heifPure, "photo.heif")).toBe("assets/photo.heif");
  expect(await readFile(join(root, "assets", "hero.avif"))).toEqual(Buffer.from(avif));
  expect(await readFile(join(root, "assets", "IMG_0001.heic"))).toEqual(Buffer.from(heicMultiItem));
  expect(await readFile(join(root, "assets", "photo.heif"))).toEqual(Buffer.from(heifPure));

  // Reject MP4/MOV video containers (even if compatible brands mention hevc/mif1), non-pict hdlr, bare ftyp, and zero ispe.
  const mp4Video = makeIsoImage("mp42", ["isom", "mp42", "hevc"], { width: 1920, height: 1080 });
  const movVideo = makeIsoImage("qt  ", ["qt  ", "heic"], { width: 1920, height: 1080 });
  const isomVideo = makeIsoImage("isom", ["isom", "mp41", "avif"], { width: 1280, height: 720 });
  const mifMp4 = makeIsoImage("mif1", ["mp42"], { width: 1280, height: 720 });
  const videHdlr = makeIsoImage("heic", ["mif1", "heic"], { width: 100, height: 100, hdlr: "vide" });
  const bareFtyp = avif.subarray(0, 28);
  const zeroIspe = makeIsoImage("avif", ["avif"], { width: 0, height: 0 });
  for (const bad of [mp4Video, movVideo, isomVideo, mifMp4, videHdlr, bareFtyp, zeroIspe]) {
    expect([isobmffImageInfo(bad), pictureKind(bad)]).toEqual([undefined, undefined]);
  }

  // 6. Local > 8 MiB (up to 48 MiB) .heic file on disk copies cleanly into assets under the 48 MiB write limit.
  const bigHeicBytes = makeIsoImage("heic", ["mif1", "heic"], { width: 4032, height: 3024, extraBytes: 10 << 20 });
  const bigHeicPath = join(root, "raw apple.heic");
  await writeFile(bigHeicPath, bigHeicBytes);
  expect(await importImage(path, bigHeicPath)).toBe("assets/raw-apple.heic");
  expect(await exists(join(root, "assets", "raw-apple.heic"))).toBe(true);
  expect((await readFile(join(root, "assets", "raw-apple.heic"))).length).toBe(bigHeicBytes.length);
});
