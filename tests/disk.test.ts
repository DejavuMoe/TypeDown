import { createHash, randomUUID } from "crypto";
import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from "fs/promises";
import { afterEach, beforeEach, expect, test } from "nsh/test";
import { join, resolve } from "path";
import {
  digest, basename, documentStamp, isConflict, isFolder, isMarkdownFile,
  listRecoveries, listVersions, parentPath, readDocument, readVersion, recordVersion,
  removeRecovery, sameStamp, saveFile, listFolder, writeRecovery,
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
