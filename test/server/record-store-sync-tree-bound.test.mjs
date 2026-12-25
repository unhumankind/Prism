import assert from "node:assert/strict";
import test from "node:test";
import { setupSyncTreeBound } from "./fixtures/sync-tree-bound.mjs";

const { change, git, put, push, remove, remoteFiles, SLICE, stateOf, stopAt, STORE_TREE_FILES_MAX, stores, syncRecordStoreNow, wideCommit, withTreeBound } = await setupSyncTreeBound();

// Its first sync checks out the whole bound of files, which took 100 to 225 s on a Windows runner (31 to 44 s on Linux), so it has more time than the others.
test(`a store's tree takes at most ${STORE_TREE_FILES_MAX} files: an upstream of exactly that many syncs, and one of one more is refused with the count and the bound`, { timeout: 600000 }, async (context) => {
  assert.equal(STORE_TREE_FILES_MAX, 250000);
  const { a, b } = await stores(context);
  const at = wideCommit(a, STORE_TREE_FILES_MAX - 2);
  git(a, ["push", "-q", "origin", `${at}:refs/heads/main`]);
  assert.equal((await syncRecordStoreNow(b)).state, "ok");
  assert.equal(git(b, ["rev-parse", "HEAD"]), at);
  git(a, ["reset", "-q", "--hard", at]);
  const past = wideCommit(a, STORE_TREE_FILES_MAX - 1);
  git(a, ["push", "-q", "-f", "origin", `${past}:refs/heads/main`]);
  await change(b, { [SLICE]: "# Foo\n\nChanged on b.\n" });
  const status = await syncRecordStoreNow(b);
  assert.equal(status.state, "merge_failed", JSON.stringify(status));
  assert.match(status.message, new RegExp(`^The upstream holds a tree of more than ${STORE_TREE_FILES_MAX} files, the most files that a store's tree may hold, .* Remove files from the remote's branch until it holds at most ${STORE_TREE_FILES_MAX}\\.$`), status.message);
  assert.equal(git(b, ["rev-parse", "HEAD~1"]), at, "the store keeps its branch, with this machine's change committed on it");
});

test("a sync whose own changes would take the tree past its bound commits, merges, and pushes nothing and leaves the store as it was, and the first sync after files are removed shares every change, the other machine's too", { timeout: 240000 }, async (context) => {
  const { remote, a, b } = await stores(context);
  await withTreeBound(10, async () => {
    const added = Array.from({ length: 12 }, (_, n) => `artifacts/plans/foo/n${String(n).padStart(2, "0")}.md`);
    await change(b, { ...Object.fromEntries(added.map((file) => [file, "# N\n"])), [SLICE]: "# Foo\n\nChanged on b.\n" });
    await put(a, { "README.md": "Prism store, edited on a\n" });
    push(a, "from a");
    const tip = git(remote, ["rev-parse", "main"]);
    const before = await stateOf(b);
    const status = await syncRecordStoreNow(b);
    assert.equal(status.state, "merge_failed", JSON.stringify(status));
    assert.match(status.message, stopAt(14, 10), status.message);
    assert.equal(status.withheld, undefined, "no file is withheld for the bound");
    assert.deepEqual(await stateOf(b), before, "the branch, the index, and every file on disk stay as they were, and no lock is left");
    assert.equal(git(remote, ["rev-parse", "main"]), tip, "and nothing is pushed");
    await remove(b, added.slice(8));
    const next = await syncRecordStoreNow(b);
    assert.equal(next.state, "ok", JSON.stringify(next));
    const tree = remoteFiles(remote);
    assert.equal(tree.length, 10);
    for (const file of added.slice(0, 8)) assert.ok(tree.includes(file), `${file} is shared`);
    assert.ok(git(remote, ["show", `main:${SLICE}`]).includes("Changed on b."));
    assert.equal(git(remote, ["show", "main:README.md"]), "Prism store, edited on a", "and the other machine's change stays");
    assert.equal(git(b, ["show", "HEAD:README.md"]), "Prism store, edited on a");
  });
});
