import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Requirements: docs/requirements/store-read-performance.md §10, §11.
// Contract: docs/plans/store-read-hardening/slice.md clauses 3 to 5.
// Folder checks hold for the store's revision, while the file itself is checked at every read.

const calls = [];
for (const name of ["lstat", "realpath", "open"]) {
  const original = fs.promises[name];
  fs.promises[name] = function (target, ...rest) {
    calls.push({ name, target: String(target) });
    return original.call(this, target, ...rest);
  };
}
syncBuiltinESMExports();
const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-folder-checks-data-")));
process.env.PLUGIN_DATA = data;
delete process.env.CLAUDE_PLUGIN_DATA;
const { withRecordReads } = await import("../../dist/server/workflow/record-store.mjs");
const { getArtifact, updateArtifact } = await import("../../dist/server/workflow/store-artifacts.mjs");
test.after(() => rm(data, { recursive: true, force: true }));

const FILE = "docs/plans/a/b/slice.md";
const noLinks = process.platform === "win32" ? "creating a symlink needs a privilege Windows runners do not grant" : false;

async function workspace(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-folder-checks-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, "project");
  const store = path.join(parent, "store");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await mkdir(store);
  await writeFile(path.join(root, ".prism/workflow.md"), "## Paths\n- Plans: docs/plans\n\n## Workspace\n- Store: ../store\n- Repository: project\n");
  await updateArtifact({ projectRoot: root, operations: [{ op: "write", path: FILE, content: "# A\n", expectedVersion: null }] });
  return { parent, root, store };
}

const read = (root, file = FILE) => withRecordReads(() => getArtifact({ projectRoot: root, path: file }));

test("clause 3: a warm read of an unchanged store checks no folder above the file again and still checks the file", async (context) => {
  const { root, store } = await workspace(context);
  await read(root);
  calls.length = 0;
  const result = await read(root);
  assert.equal(result.content, "# A\n");
  const leaf = path.join(store, "artifacts", "plans", "a", "b", "slice.md");
  const folders = [store, path.join(store, "artifacts"), path.join(store, "artifacts", "plans"), path.join(store, "artifacts", "plans", "a"), path.join(store, "artifacts", "plans", "a", "b")];
  const again = calls.filter((call) => call.name !== "open" && folders.includes(call.target));
  assert.deepEqual(again, [], "no folder above the file is looked at again");
  assert.ok(calls.some((call) => call.target === leaf && call.name === "lstat"), "the file itself is checked at this read");
});

test("clause 4: a store file replaced by a symbolic link is refused at the next read, naming the file", { skip: noLinks }, async (context) => {
  const { parent, root, store } = await workspace(context);
  await read(root);
  const leaf = path.join(store, "artifacts/plans/a/b/slice.md");
  await writeFile(path.join(parent, "outside.md"), "# Outside\n");
  await rm(leaf);
  await symlink(path.join(parent, "outside.md"), leaf);
  await assert.rejects(read(root), (error) => error.code === "invalid_path" && /store file artifacts\/plans\/a\/b\/slice\.md is a symbolic link/.test(error.message));
});

test("clause 5: a folder that is a link at its first check is refused, naming the folder", { skip: noLinks }, async (context) => {
  const { parent, root, store } = await workspace(context);
  await rename(path.join(store, "artifacts/plans/a"), path.join(parent, "elsewhere"));
  await symlink(path.join(parent, "elsewhere"), path.join(store, "artifacts/plans/a"));
  await assert.rejects(read(root), (error) => error.code === "invalid_path" && /store folder artifacts\/plans\/a /.test(error.message));
});

test("clause 5: a write below a folder that a link replaced checks it again, so later reads through it are refused", { skip: noLinks }, async (context) => {
  const { parent, root, store } = await workspace(context);
  await read(root);
  await rename(path.join(store, "artifacts/plans/a"), path.join(parent, "elsewhere"));
  await symlink(path.join(parent, "elsewhere"), path.join(store, "artifacts/plans/a"));
  await updateArtifact({ projectRoot: root, operations: [{ op: "write", path: "docs/plans/a/c/slice.md", content: "# C\n", expectedVersion: null }] }).catch(() => null);
  assert.equal(fs.existsSync(path.join(parent, "elsewhere", "c")), false, "nothing was written through the link");
  await assert.rejects(read(root), (error) => error.code === "invalid_path" && /store folder artifacts\/plans\/a /.test(error.message));
});
