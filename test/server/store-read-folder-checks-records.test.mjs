import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Requirements: docs/requirements/store-read-performance.md §10, §11.
// Folder checks of records read through a record key: a checkout's results last one read scope, a check that a drop overtook records nothing,
// and a record of an external store passes the same link checks as a store artifact.

const calls = [];
// While set, called with each lstat or realpath target before the call runs, as a change made while a check is in flight.
let during = null;
for (const name of ["lstat", "realpath"]) {
  const original = fs.promises[name];
  fs.promises[name] = function (target, ...rest) {
    calls.push({ name, target: String(target) });
    during?.(name, String(target));
    return original.call(this, target, ...rest);
  };
}
syncBuiltinESMExports();
const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-record-checks-data-")));
process.env.PLUGIN_DATA = data;
delete process.env.CLAUDE_PLUGIN_DATA;
const { appendRecord, forgetMigrations, listClaimRecords, listComputerRecords, listFormatFindingRecords, listFormatMigrationRecords, listRecordEntries, locateRecord, readRecord, sliceDocumentFolder, storePathsChanged, withRecordReads, writeRecord } = await import("../../dist/server/workflow/record-store.mjs");
test.after(() => rm(data, { recursive: true, force: true }));

const noLinks = process.platform === "win32" ? "creating a symlink needs a privilege Windows runners do not grant" : false;
const KEY = { kind: "format-migration", id: "run-0123456789abcdef" };
const RECORD = "format-migrations/run-0123456789abcdef.json";

async function workspace(context, { external = true } = {}) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-record-checks-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, "project");
  const store = path.join(parent, "store");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await mkdir(store);
  const config = "## Paths\n- Plans (scratch): docs/plans/\n- Roadmap: docs/roadmap.md\n";
  await writeFile(path.join(root, ".prism/workflow.md"), external ? `${config}\n## Workspace\n- Store: ../store\n- Repository: project\n` : config);
  forgetMigrations();
  await writeRecord(root, KEY, "{\"inside\":true}\n");
  return { parent, root, store, base: external ? store : path.join(root, ".prism") };
}

const read = (root) => withRecordReads(() => readRecord(root, KEY));

test("a checkout record folder that a pull replaces with a link outside the project is refused in the next read scope", { skip: noLinks }, async (context) => {
  const { parent, root, base } = await workspace(context, { external: false });
  assert.equal((await read(root)).bytes.toString("utf8"), "{\"inside\":true}\n");
  const folder = path.join(base, "format-migrations");
  await mkdir(path.join(parent, "outside"));
  await writeFile(path.join(parent, "outside", "run-0123456789abcdef.json"), "{\"outside\":true}\n");
  await rm(folder, { recursive: true });
  await symlink(path.join(parent, "outside"), folder);
  await assert.rejects(read(root), { code: "invalid_path" });
});

test("a folder check that a drop of its path overtakes records nothing, so the next read scope checks the folder again", async (context) => {
  const { root, base } = await workspace(context);
  const folder = path.join(base, "format-migrations");
  during = (name, target) => { if (target === folder) storePathsChanged([folder]); };
  try { await read(root); } finally { during = null; }
  calls.length = 0;
  await read(root);
  assert.ok(calls.some((call) => call.name === "lstat" && call.target === folder), "the folder's link check is made again");
  assert.ok(calls.some((call) => call.name === "realpath" && call.target === folder), "the folder's containment check is made again");
  calls.length = 0;
  await read(root);
  assert.deepEqual(calls.filter((call) => call.target === folder), [], "a check that no drop overtook is kept");
});

test("a store record replaced by a symbolic link is refused at the next read, naming the file", { skip: noLinks }, async (context) => {
  const { root, store } = await workspace(context);
  await read(root);
  const leaf = path.join(store, RECORD);
  await writeFile(path.join(store, "copy.json"), await readFile(leaf));
  await rm(leaf);
  await symlink(path.join(store, "copy.json"), leaf);
  const message = `The store file ${RECORD} is a symbolic link, which Prism does not follow.`;
  await assert.rejects(read(root), { code: "invalid_path", message });
  await assert.rejects(withRecordReads(() => locateRecord(root, KEY)), { code: "invalid_path", message });
});

test("a store record folder that is a link, also one that resolves inside the store, is refused, naming the folder", { skip: noLinks }, async (context) => {
  const { root, store } = await workspace(context);
  await rename(path.join(store, "format-migrations"), path.join(store, "elsewhere"));
  await symlink(path.join(store, "elsewhere"), path.join(store, "format-migrations"));
  const refused = (error) => error.code === "invalid_path" && error.message.startsWith("The store folder format-migrations ");
  await assert.rejects(read(root), refused);
  await assert.rejects(withRecordReads(() => locateRecord(root, KEY)), refused);
  await assert.rejects(readRecord(root, KEY), refused);
});

// Each listing reader of an external store, the record it lists, and how it names that record.
const RUNS = { kind: "runs", initiative: "demo", slice: "first" };
const LISTINGS = [
  { name: "listRecordEntries", file: "initiatives/demo/slices/first/runs/run-1.json", add: (root) => appendRecord(root, RUNS, "run-1", { run: 1 }), list: (root) => listRecordEntries(root, RUNS), ids: (listed) => listed.map((entry) => entry.id), id: "run-1" },
  { name: "listClaimRecords", file: "initiatives/demo/claims/first.json", add: (root) => writeRecord(root, { kind: "claim", initiative: "demo", slice: "first" }, "{}\n"), list: (root) => listClaimRecords(root, "demo"), ids: (listed) => listed.map((claim) => claim.slice), id: "first" },
  { name: "listComputerRecords", file: "computers/machine-0123456789abcdef.json", add: (root) => writeRecord(root, { kind: "computer", id: "machine-0123456789abcdef" }, "{}\n"), list: listComputerRecords, ids: (listed) => listed.map((record) => record.id), id: "machine-0123456789abcdef" },
  { name: "listFormatMigrationRecords", file: RECORD, add: async () => {}, list: listFormatMigrationRecords, ids: (listed) => listed.map((record) => record.id), id: "run-0123456789abcdef" },
  { name: "listFormatFindingRecords", file: "format-findings/finding-0123456789abcdef.json", add: (root) => writeRecord(root, { kind: "format-finding", id: "finding-0123456789abcdef" }, "{}\n"), list: listFormatFindingRecords, ids: (listed) => listed.map((record) => record.id), id: "finding-0123456789abcdef" },
];

for (const listing of LISTINGS) {
  test(`${listing.name} lists a regular store record and refuses one replaced by a symbolic link, naming the file`, { skip: noLinks }, async (context) => {
    const { root, store } = await workspace(context);
    await listing.add(root);
    const leaf = path.join(store, listing.file);
    assert.ok(fs.existsSync(leaf), `the record lies at ${listing.file}`);
    assert.deepEqual(listing.ids(await withRecordReads(() => listing.list(root))), [listing.id]);
    await writeFile(path.join(store, "copy.json"), await readFile(leaf));
    await rm(leaf);
    await symlink(path.join(store, "copy.json"), leaf);
    const message = `The store file ${listing.file} is a symbolic link, which Prism does not follow.`;
    await assert.rejects(withRecordReads(() => listing.list(root)), { code: "invalid_path", message });
    await assert.rejects(listing.list(root), { code: "invalid_path", message });
  });
}

test("a runs folder that is a link, also one that resolves inside the store, is refused naming the folder", { skip: noLinks }, async (context) => {
  const { root, store } = await workspace(context);
  await appendRecord(root, RUNS, "run-1", { run: 1 });
  const folder = "initiatives/demo/slices/first/runs";
  assert.deepEqual((await withRecordReads(() => listRecordEntries(root, RUNS))).map((entry) => entry.id), ["run-1"]);
  await rename(path.join(store, folder), path.join(store, "elsewhere"));
  await symlink(path.join(store, "elsewhere"), path.join(store, folder));
  const refused = (error) => error.code === "invalid_path" && error.message.startsWith(`The store folder ${folder} `);
  await assert.rejects(withRecordReads(() => listRecordEntries(root, RUNS)), refused);
  await assert.rejects(listRecordEntries(root, RUNS), refused);
  await assert.rejects(appendRecord(root, RUNS, "run-2", { run: 2 }), refused);
  assert.ok(!fs.existsSync(path.join(store, "elsewhere", "run-2.json")), "nothing is written through the link");
});

test("a checkout runs folder that is replaced with a link outside the project is refused in the next read scope", { skip: noLinks }, async (context) => {
  const { parent, root, base } = await workspace(context, { external: false });
  await appendRecord(root, RUNS, "run-1", { inside: true });
  assert.deepEqual((await withRecordReads(() => listRecordEntries(root, RUNS))).map((entry) => entry.id), ["run-1"]);
  const folder = path.join(base, "initiatives/demo/slices/first/runs");
  await mkdir(path.join(parent, "outside"));
  await writeFile(path.join(parent, "outside", "run-9.json"), "{\"outside\":true}\n");
  await rm(folder, { recursive: true });
  await symlink(path.join(parent, "outside"), folder);
  await assert.rejects(withRecordReads(() => listRecordEntries(root, RUNS)), { code: "invalid_path" });
  await assert.rejects(listRecordEntries(root, RUNS), { code: "invalid_path" });
});

test("an initiative folder of an external store replaced with a link outside the store gives sliceDocumentFolder no record from outside the store", { skip: noLinks }, async (context) => {
  const { parent, root } = await workspace(context);
  const key = { kind: "initiative", initiative: "ini" };
  await writeRecord(root, key, JSON.stringify({ slices: { good: { parent: null } } }));
  const file = (await locateRecord(root, key)).target;
  assert.equal(await withRecordReads(() => sliceDocumentFolder(root, "ini", "good")), "docs/plans/ini");
  assert.equal(await withRecordReads(() => sliceDocumentFolder(root, "ini", "evil")), "docs/plans/ini/evil");
  await mkdir(path.join(parent, "outside"));
  await writeFile(path.join(parent, "outside", path.basename(file)), JSON.stringify({ slices: { evil: { parent: null } } }));
  const folder = path.dirname(file);
  await rename(folder, `${folder}.moved`);
  await symlink(path.join(parent, "outside"), folder);
  // A sync that changed the folder reports it, as a start would find it unchecked.
  storePathsChanged([folder]);
  assert.equal(await withRecordReads(() => sliceDocumentFolder(root, "ini", "evil")), "docs/plans/ini/evil", "the outside record does not make evil the root slice");
  await assert.rejects(withRecordReads(() => readRecord(root, key)), { code: "invalid_path" });
  assert.equal(await sliceDocumentFolder(root, "ini", "evil"), "docs/plans/ini/evil");
});
