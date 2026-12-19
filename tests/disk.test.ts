import { createHash, randomUUID } from "crypto";
import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from "fs/promises";
import { afterEach, beforeEach, expect, test } from "nsh/test";
import { join, resolve } from "path";
import {
  digest, basename, documentStamp, isConflict, isFolder, isMarkdownFile,
  listRecoveries, listVersions, parentPath, readDocument, readVersion, recordVersion,
  removeRecovery, sameStamp, saveFile, listFolder, writeRecovery, searchFolder, importImage,
} from "../src/disk";

let root: string;
let path: string;

beforeEach(async () => {
  root = resolve(`.typedown-test-${randomUUID()}`);
  path = join(root, "文稿 1.md");
  await mkdir(root, { mode: 0o700 });
});

async function clean(folder: string): Promise<void> {
  for (const entry of await readdir(folder)) {
    const full = join(folder, entry);
    if ((await lstat(full)).isDirectory()) await clean(full);
    else await unlink(full);
  }
  await rmdir(folder);
}

afterEach(async () => {
  if (parentPath(root) !== resolve(".") || !basename(root).startsWith(".typedown-test-")) throw Error("Bad test directory");
  await clean(root);
});

test("folder lists visible directories first, then Markdown files without traversing children", async () => {
  for (const name of ["a.md", "B.mkd", "Z.markDown", "C.mdown", ".draft.md", "img.png", "notes.txt"]) {
    await writeFile(join(root, name), "");
  }
  for (const name of ["sub", "Zoo", ".git", "AppData", "Saved Games", "Searches", "Contacts", "Links", "Favorites",
    "$RECYCLE.BIN", "System Volume Information", "node_modules"]) await mkdir(join(root, name));
  await writeFile(join(root, "sub", "nested.md"), "");
  const entries = await listFolder(root);
  expect(entries.map((e) => e.name)).toEqual(["sub", "Zoo", "a.md", "B.mkd", "C.mdown", "Z.markDown"]);
  expect(entries[0]).toMatchObject({ name: "sub", path: join(root, "sub"), directory: true });
  expect((await listFolder(root, 2)).map(e => e.name)).toEqual(["sub", "Zoo"]);
  expect(await isFolder(entries[0].path)).toBe(true);
  expect(await isFolder(entries[2].path)).toBe(false);
  expect(isMarkdownFile("README.MD")).toBe(true);
  expect(isMarkdownFile("note.md.exe")).toBe(false);
  for (const bad of [".", "//server/share", root + "/../outside"]) await expect(listFolder(bad)).rejects.toMatchObject({ code: "EINVAL" });
  await expect(listFolder(join(root, "missing"))).rejects.toMatchObject({ code: "ENOENT" });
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

test("a picture that is no PNG or JPEG, too large, or without a place beside a saved document is refused", async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1]), big = new Uint8Array((8 << 20) + 1);
  big.set(png);
  for (const bytes of [new TextEncoder().encode("<svg/>"), new Uint8Array(0), Uint8Array.from([0x47, 0x49, 0x46])])
    await expect(importImage(path, bytes, "x.png")).rejects.toMatchObject({ code: "EINVAL" });
  await expect(importImage("", png, "a.png")).rejects.toMatchObject({ code: "ERR_UNSAVED" });
  await expect(importImage("relative.md", png, "a.png")).rejects.toMatchObject({ code: "EINVAL" });
  await expect(importImage(path, join(root, "missing.png"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(importImage(path, root)).rejects.toMatchObject({ code: "EINVAL" });
  expect(await readdir(root)).toEqual([]);
  await expect(importImage(path, big, "big.png")).rejects.toMatchObject({ code: "ERR_OUT_OF_RANGE" });
  expect(await readdir(join(root, "assets"))).toEqual([]);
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

test('SHA-256 matches the standard for empty, UTF-8, padding boundaries and multiple blocks', () => {
  for (const s of ['', 'abc', '旅途🙂', ...[55,56,63,64,119,120,10000].map(n => 'a'.repeat(n))]) {
    expect(digest(s)).toBe(createHash('sha256').update(s).digest('hex'))
  }
})
