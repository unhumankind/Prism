import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Requirements: docs/requirements/store-read-performance.md §2, §4.
// Contract: docs/plans/store-read-hardening/slice.md clause 6.
// The workflow config is parsed once while its file stays the same, and a changed file shows at the next read.

const configReads = [];
const readFile = fs.promises.readFile;
fs.promises.readFile = function (target, ...rest) {
  if (/[\\/]\.prism[\\/]workflow\.(md|yaml)$/.test(String(target))) configReads.push(String(target));
  return readFile.call(this, target, ...rest);
};
const openFile = fs.promises.open;
fs.promises.open = function (target, ...rest) {
  if (/[\\/]\.prism[\\/]workflow\.(md|yaml)$/.test(String(target))) configReads.push(String(target));
  return openFile.call(this, target, ...rest);
};
syncBuiltinESMExports();
const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-config-reuse-data-")));
process.env.PLUGIN_DATA = data;
delete process.env.CLAUDE_PLUGIN_DATA;
const { withRecordReads } = await import("../../dist/server/workflow/record-store.mjs");
const { getArtifact, updateArtifact } = await import("../../dist/server/workflow/store-artifacts.mjs");
test.after(() => rm(data, { recursive: true, force: true }));

const config = (plans) => `## Paths\n- Plans: ${plans}\n\n## Workspace\n- Store: ../store\n- Repository: project\n`;

async function workspace(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-config-reuse-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, "project");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await mkdir(path.join(parent, "store"));
  await writeFile(path.join(root, ".prism/workflow.md"), config("docs/plans"));
  await updateArtifact({ projectRoot: root, operations: [{ op: "write", path: "docs/plans/a/slice.md", content: "# A\n", expectedVersion: null }] });
  return root;
}

const read = (root, file) => withRecordReads(() => getArtifact({ projectRoot: root, path: file }));

test("clause 6: reads in separate read scopes parse an unchanged workflow config no more", async (context) => {
  const root = await workspace(context);
  await read(root, "docs/plans/a/slice.md");
  configReads.length = 0;
  for (let round = 0; round < 3; round += 1) assert.equal((await read(root, "docs/plans/a/slice.md")).content, "# A\n");
  assert.deepEqual(configReads, [], "an unchanged config file is not read again");
});

test("clause 6: a config file replaced with one of the same size shows at the next read", async (context) => {
  const root = await workspace(context);
  await read(root, "docs/plans/a/slice.md");
  const file = path.join(root, ".prism/workflow.md");
  // docs/plan2 is as long as docs/plans, so only the file's identity and content change.
  await writeFile(`${file}.next`, config("docs/plan2"));
  await rename(`${file}.next`, file);
  assert.equal((await read(root, "docs/plan2/a/slice.md")).content, "# A\n", "the moved Plans folder resolves at once");
  await assert.rejects(read(root, "docs/plans/a/slice.md"), (error) => error.code === "not_an_artifact");
});

test("clause 6: a config file changed in place shows at the next read", async (context) => {
  const root = await workspace(context);
  await read(root, "docs/plans/a/slice.md");
  await writeFile(path.join(root, ".prism/workflow.md"), config("docs/work"));
  assert.equal((await read(root, "docs/work/a/slice.md")).content, "# A\n");
});
