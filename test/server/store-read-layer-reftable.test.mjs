import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Requirements: docs/requirements/store-read-performance.md §8.
// In a repository whose refs live in a reftable, HEAD always names refs/heads/.invalid and a ref update only replaces reftable/tables.list,
// so the layer stamps that file: a ref update moves the revision and drops the folders on the changed paths, and an unchanged store keeps its revision.
// The layout is laid out by hand, so the test needs no Git that writes reftables, and the layer asks the stand-in below what Git would answer.

const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-layer-reftable-data-")));
process.env.PLUGIN_DATA = data;
delete process.env.CLAUDE_PLUGIN_DATA;
const { configureStoreGit, storeReads } = await import("../../dist/server/workflow/store-reads.mjs");
test.after(() => rm(data, { recursive: true, force: true }));

const heads = new Map();
const asked = [];
configureStoreGit({
  head: async (base) => heads.get(base) ?? null,
  changes: async (base, from, to) => { asked.push([from, to]); return from === "1".repeat(40) && to === "2".repeat(40) ? ["d/f"] : null; },
});

async function reftableStore(context, folder = (base) => path.join(base, ".git")) {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-layer-reftable-")));
  context.after(() => rm(base, { recursive: true, force: true }));
  const dir = folder(base);
  await mkdir(path.join(dir, "reftable"), { recursive: true });
  await mkdir(path.join(dir, "refs"));
  await writeFile(path.join(dir, "HEAD"), "ref: refs/heads/.invalid\n");
  // Git makes refs/heads a file in a reftable repository, so a Git that reads loose refs refuses it.
  await writeFile(path.join(dir, "refs", "heads"), "this repository uses the reftable format\n");
  await writeFile(path.join(dir, "reftable", "tables.list"), "0x000000000001-0x000000000001-aaaa.ref\n");
  await mkdir(path.join(base, "d"));
  await mkdir(path.join(base, "e"));
  await writeFile(path.join(base, "d", "f"), "1");
  await writeFile(path.join(base, "e", "g"), "1");
  return { base, tables: path.join(dir, "reftable", "tables.list") };
}

// Git writes tables.list.lock and renames it over tables.list, as here.
async function replaceTables(tables, text) {
  await writeFile(`${tables}.lock`, text);
  await rename(`${tables}.lock`, tables);
}

test("a ref update that replaces tables.list moves the revision and drops the folders on the changed paths", async (context) => {
  const { base, tables } = await reftableStore(context);
  heads.set(base, "1".repeat(40));
  const layer = storeReads(base);
  assert.equal((await layer.file("d/f", 100)).bytes.toString("utf8"), "1");
  const changed = path.join(base, "d");
  const unchanged = path.join(base, "e");
  layer.folders.folders.add(changed);
  layer.folders.folders.add(unchanged);
  const before = await layer.current();
  assert.equal(await layer.current(), before, "an unchanged store keeps its revision");
  assert.equal(layer.folders.folders.has(changed), true);

  heads.set(base, "2".repeat(40));
  await writeFile(path.join(base, "d", "f"), "2");
  await replaceTables(tables, "0x000000000001-0x000000000002-bbbb.ref\n");
  const after = await layer.current();
  assert.notEqual(after, before, "the ref update moves the revision");
  assert.deepEqual(asked.at(-1), ["1".repeat(40), "2".repeat(40)], "the layer lists the changes since the HEAD it last saw");
  assert.equal(layer.folders.folders.has(changed), false, "the folder on the changed path is checked again");
  assert.equal(layer.folders.folders.has(unchanged), true, "a folder on no changed path stays");
  assert.equal((await layer.file("d/f", 100)).bytes.toString("utf8"), "2");
  assert.equal(await layer.current(), after, "the store, unchanged since, keeps its revision");
});

test("a tables.list replaced without moving HEAD, as by a compaction, keeps the revision and the folders", async (context) => {
  const { base, tables } = await reftableStore(context);
  heads.set(base, "1".repeat(40));
  const layer = storeReads(base);
  await layer.file("d/f", 100);
  const folder = path.join(base, "d");
  layer.folders.folders.add(folder);
  const before = await layer.current();
  await replaceTables(tables, "0x000000000001-0x000000000002-cccc.ref\n");
  assert.equal(await layer.current(), before);
  assert.equal(layer.folders.folders.has(folder), true);
});

test("in a worktree of a reftable repository, its own tables.list moving moves the revision", async (context) => {
  const { base } = await reftableStore(context, (root) => path.join(root, "main.git"));
  const own = path.join(base, "main.git", "worktrees", "side");
  await mkdir(path.join(own, "reftable"), { recursive: true });
  await writeFile(path.join(own, "HEAD"), "ref: refs/heads/.invalid\n");
  await writeFile(path.join(own, "commondir"), "../..\n");
  await writeFile(path.join(own, "reftable", "tables.list"), "0x000000000001-0x000000000001-dddd.ref\n");
  await writeFile(path.join(base, ".git"), `gitdir: ${own}\n`);
  heads.set(base, "1".repeat(40));
  const layer = storeReads(base);
  await layer.file("d/f", 100);
  const before = await layer.current();
  assert.equal(await layer.current(), before);
  heads.set(base, "2".repeat(40));
  await replaceTables(path.join(own, "reftable", "tables.list"), "0x000000000001-0x000000000002-eeee.ref\n");
  assert.notEqual(await layer.current(), before);
});
