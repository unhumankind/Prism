import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Requirements: docs/requirements/store-read-guards.md §1.
// Contract: docs/plans/store-read-hardening/slice.md clauses 14 to 16.
// A fast check fails a change that reads or writes a store file around the store read layer, and names each place.

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(repository, "scripts/check-store-access.mjs");
const run = (root, ...args) => spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], { encoding: "utf8" });

// A source tree with the store read layer and one view module.
async function tree(context, view, known = {}) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-store-access-")));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src/server/workflow"), { recursive: true });
  await mkdir(path.join(root, "src/server/review"), { recursive: true });
  await mkdir(path.join(root, "scripts"), { recursive: true });
  await writeFile(path.join(root, "src/server/workflow/store-reads.mts"), "import { readFile } from \"node:fs/promises\";\nexport const storeReads = (base: string) => ({ file: (relative: string) => readFile(`${base}/${relative}`) });\n");
  await writeFile(path.join(root, "src/server/review/new-view.mts"), view);
  await writeFile(path.join(root, "scripts/store-access-known.json"), `${JSON.stringify(known, null, 2)}\n`);
  return root;
}

const AROUND = [
  "import { readFile, lstat } from \"node:fs/promises\";",
  "import { recordStoreOf } from \"../workflow/record-store.mjs\";",
  "export async function view(root: string) {",
  "  const store = await recordStoreOf(root);",
  "  await lstat(store.base);",
  "  return readFile(`${store.base}/roadmap.json`, \"utf8\");",
  "}",
  ""
].join("\n");
const THROUGH = [
  "import { recordStoreOf } from \"../workflow/record-store.mjs\";",
  "import { storeReads } from \"../workflow/store-reads.mjs\";",
  "export async function view(root: string) {",
  "  return storeReads((await recordStoreOf(root)).base).file(\"roadmap.json\");",
  "}",
  ""
].join("\n");

test("clause 14: a module that locates the store and calls the file system itself fails the check, naming each place", async (context) => {
  const root = await tree(context, AROUND);
  const result = run(root);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /^src\/server\/review\/new-view\.mts:5: lstat$/m);
  assert.match(result.stdout, /^src\/server\/review\/new-view\.mts:6: readFile$/m);
});

test("clause 14: a module that reads the store through the store read layer passes", async (context) => {
  const root = await tree(context, THROUGH);
  const result = run(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("clause 15: calls the known list counts pass, one more fails, and --update lowers the count when calls go", async (context) => {
  const root = await tree(context, AROUND, { "src/server/review/new-view.mts": 2 });
  assert.equal(run(root).status, 0, "the known calls pass");
  await writeFile(path.join(root, "src/server/review/new-view.mts"), AROUND.replace("  await lstat(store.base);\n", "  await lstat(store.base);\n  await lstat(store.contain);\n"));
  const over = run(root);
  assert.equal(over.status, 1);
  assert.match(over.stdout, /src\/server\/review\/new-view\.mts: 3 store file calls, 2 known/);
  await writeFile(path.join(root, "src/server/review/new-view.mts"), AROUND.replace("  await lstat(store.base);\n", ""));
  assert.equal(run(root).status, 1, "a known count above the calls left must be lowered");
  assert.equal(run(root, "--update").status, 0);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, "scripts/store-access-known.json"), "utf8")), { "src/server/review/new-view.mts": 1 });
});

test("clause 16: the repository passes its own check, which the static-checks job of CI runs", async () => {
  const result = spawnSync("npm", ["run", "--silent", "check:store-access"], { cwd: repository, encoding: "utf8", shell: process.platform === "win32" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const workflow = await readFile(path.join(repository, ".github/workflows/validate.yml"), "utf8");
  const start = workflow.indexOf("\n  static-checks:");
  assert.notEqual(start, -1, "CI has a static-checks job");
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z-]*:\n/);
  const checks = next === -1 ? rest : rest.slice(0, next + 1);
  assert.match(checks, /run: npm run check:store-access\n/);
});
