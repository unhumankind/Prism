import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { splitEvidence } from "./fixtures/split-evidence.mjs";
import { setupSyncMachines } from "./fixtures/sync-machines.mjs";

const { canonicalJson, exists, getInitiative, getRoadmap, git, listSavedConflicts, machines, MergeConflict, nestedDeeperThan, parseVersions, readSyncStatus, STATE, STATE_FILE, syncRecordStore, syncRecordStoreNow, takeHandChanges, takeSavedConflicts, updateInitiative, updateRoadmap, writeRecord } = await setupSyncMachines();

// Structural merges of roadmap and initiative records that changed on both machines.
const ROADMAP_FILE = "roadmap.json";
const INITIATIVE_FILE = "initiatives/reports/initiative.json";
const add = (id, band, extra = {}) => ({ op: "add_initiative", id, title: `Title ${id}`, intent: `Intent ${id}.`, band, ...extra });
const roadmapOf = (root) => getRoadmap({ projectRoot: root });
const roadmapWrite = async (root, operations) => updateRoadmap({ projectRoot: root, expectedRevision: (await roadmapOf(root)).revision, actor: path.basename(root), operations });
const initiativeOf = (root) => getInitiative({ projectRoot: root, initiative: "reports" });
const initiativeWrite = async (root, operations) => updateInitiative({ projectRoot: root, initiative: "reports", expectedRevision: (await initiativeOf(root)).revision, actor: path.basename(root), operations });
const savedConflicts = (store) => exists(path.join(store, ".prism-sync", "conflicts"));

// Both machines hold one shared base written on A, with a roadmap projection path configured.
async function sharedBase(context, write) {
  const value = await machines(context);
  for (const [root, store] of [[value.a, "store-a"], [value.b, "store-b"]]) await writeFile(path.join(root, ".prism/workflow.md"), `## Paths\n- Roadmap: product/roadmap.md\n- Plans (scratch): docs/plans/\n\n## Workspace\n- Store: ../${store}\n- Repository: project\n- Store sync: on\n`);
  await write(value.a);
  assert.equal((await syncRecordStore(value.storeA)).state, "ok");
  assert.equal((await syncRecordStore(value.storeB)).state, "ok");
  return value;
}

const roadmapBase = (context, extra = []) => sharedBase(context, (root) => updateRoadmap({ projectRoot: root, expectedRevision: null, operations: [add("alpha", "Now"), add("beta", "Now"), add("gamma", "Next"), ...extra] }));
const initiativeBase = (context) => sharedBase(context, async (root) => updateInitiative({ projectRoot: root, initiative: "reports", expectedRevision: null, operations: [
  { op: "create", slug: "reports", title: "Reports", requirements: ["r.md#R1", "r.md#R2"] },
  { op: "split", parent: "reports", children: [{ slug: "s1", title: "First", requirements: ["r.md#R1"] }, { slug: "s2", title: "Second", requirements: ["r.md#R2"] }], evidence: await splitEvidence(root, "docs/plans/reports", "s1") }
] }));

// A pushes first, B merges A's push into its own change, and A then takes B's merge.
async function syncBoth({ storeA, storeB }) {
  assert.equal((await syncRecordStore(storeA)).state, "ok");
  const status = await syncRecordStore(storeB);
  assert.equal((await syncRecordStore(storeA)).state, "ok");
  return status;
}

async function assertMerged(value, status, file, read) {
  assert.equal(status.state, "ok");
  assert.deepEqual(status.conflicts, []);
  assert.equal(await savedConflicts(value.storeB), false);
  const [onA, onB] = [await read(value.a), await read(value.b)];
  assert.equal(onA.valid, true);
  assert.equal(onA.revision, onB.revision);
  assert.equal(git(value.remote, "show", `main:${file}`), (await readFile(path.join(value.storeB, file), "utf8")).trimEnd());
  assert.equal(git(value.storeB, "status", "--porcelain"), "");
  return onB.record;
}

async function assertFellBack(value, status, file, upstreamBytes, localBytes) {
  assert.equal(status.state, "conflicts");
  assert.deepEqual(status.conflicts.map((item) => item.path), [file]);
  assert.equal(await readFile(path.join(value.storeB, file), "utf8"), upstreamBytes);
  assert.equal(await readFile(path.join(value.storeB, status.conflicts[0].savedAs), "utf8"), localBytes);
  const saved = (await takeSavedConflicts()).filter((item) => item.savedAs.startsWith(value.storeB));
  assert.deepEqual(saved.map((item) => item.record), [`.prism/${file}`]);
}

const storeBytes = (store, file) => readFile(path.join(store, file), "utf8");
const historyHas = (record, actor, operation, id) => record.history.some((entry) => entry.actor === actor && entry.operation === operation && (entry.id ?? entry.slug) === id);

test("merges concurrent changes to different roadmap initiatives and keeps both history entries", async (context) => {
  const value = await roadmapBase(context);
  const baseHistory = (await roadmapOf(value.a)).record.history.length;
  await roadmapWrite(value.a, [{ op: "update_initiative", id: "alpha", title: "Alpha from A" }]);
  await roadmapWrite(value.b, [{ op: "update_initiative", id: "beta", title: "Beta from B" }]);
  const status = await syncBoth(value);
  const record = await assertMerged(value, status, ROADMAP_FILE, roadmapOf);
  assert.deepEqual(record.initiatives.map((item) => [item.id, item.title]), [["alpha", "Alpha from A"], ["beta", "Beta from B"], ["gamma", "Title gamma"]]);
  assert.equal(record.history.length, baseHistory + 2);
  assert.ok(historyHas(record, "project-a", "update_initiative", "alpha"));
  assert.ok(historyHas(record, "project-b", "update_initiative", "beta"));
  const bytes = await storeBytes(value.storeB, ROADMAP_FILE);
  assert.equal(`${JSON.stringify(JSON.parse(bytes), null, 2)}\n`, bytes, "the merged roadmap is written as the roadmap tools write it");
});

test("keeps the upstream roadmap when both machines change the same initiative differently", async (context) => {
  const value = await roadmapBase(context);
  await roadmapWrite(value.a, [{ op: "update_initiative", id: "alpha", title: "Alpha from A" }]);
  await roadmapWrite(value.b, [{ op: "update_initiative", id: "alpha", title: "Alpha from B" }]);
  const [upstream, local] = [await storeBytes(value.storeA, ROADMAP_FILE), await storeBytes(value.storeB, ROADMAP_FILE)];
  await assertFellBack(value, await syncBoth(value), ROADMAP_FILE, upstream, local);
});

test("merges concurrent changes to different slices of one initiative", async (context) => {
  const value = await initiativeBase(context);
  await initiativeWrite(value.a, [{ op: "update_slice", slug: "s1", title: "First from A" }]);
  await initiativeWrite(value.b, [{ op: "update_slice", slug: "s2", title: "Second from B" }]);
  const record = await assertMerged(value, await syncBoth(value), INITIATIVE_FILE, initiativeOf);
  assert.deepEqual([record.slices.s1.title, record.slices.s2.title], ["First from A", "Second from B"]);
  assert.ok(historyHas(record, "project-a", "update_slice", "s1"));
  assert.ok(historyHas(record, "project-b", "update_slice", "s2"));
});

test("keeps the upstream initiative when both machines change the same slice differently", async (context) => {
  const value = await initiativeBase(context);
  await initiativeWrite(value.a, [{ op: "update_slice", slug: "s1", title: "First from A" }]);
  await initiativeWrite(value.b, [{ op: "update_slice", slug: "s1", title: "First from B" }]);
  const [upstream, local] = [await storeBytes(value.storeA, INITIATIVE_FILE), await storeBytes(value.storeB, INITIATIVE_FILE)];
  await assertFellBack(value, await syncBoth(value), INITIATIVE_FILE, upstream, local);
});

test("keeps one machine's reordering and places the other machine's new initiative after its predecessor", async (context) => {
  const value = await roadmapBase(context);
  const reordered = await roadmapWrite(value.a, [{ op: "place", id: "gamma", band: "Now", position: 0 }]);
  assert.deepEqual(reordered.record.initiatives.map((item) => item.id), ["gamma", "alpha", "beta"]);
  const added = await roadmapWrite(value.b, [add("delta", "Now", { position: 1 })]);
  assert.deepEqual(added.record.initiatives.map((item) => item.id), ["alpha", "delta", "beta", "gamma"]);
  const record = await assertMerged(value, await syncBoth(value), ROADMAP_FILE, roadmapOf);
  assert.deepEqual(record.initiatives.map((item) => [item.id, item.band]), [["gamma", "Now"], ["alpha", "Now"], ["delta", "Now"], ["beta", "Now"]]);
});

test("keeps the upstream roadmap when both machines reorder it differently", async (context) => {
  const value = await roadmapBase(context);
  await roadmapWrite(value.a, [{ op: "place", id: "beta", band: "Now", position: 0 }]);
  await roadmapWrite(value.b, [{ op: "place", id: "gamma", band: "Now", position: 0 }]);
  const [upstream, local] = [await storeBytes(value.storeA, ROADMAP_FILE), await storeBytes(value.storeB, ROADMAP_FILE)];
  await assertFellBack(value, await syncBoth(value), ROADMAP_FILE, upstream, local);
});

test("keeps the upstream initiative when two valid dependency changes merge into a cycle", async (context) => {
  const value = await initiativeBase(context);
  assert.equal((await initiativeWrite(value.a, [{ op: "set_dependencies", slug: "s1", dependencies: ["s2"] }])).valid, true);
  assert.equal((await initiativeWrite(value.b, [{ op: "set_dependencies", slug: "s2", dependencies: ["s1"] }])).valid, true);
  const [upstream, local] = [await storeBytes(value.storeA, INITIATIVE_FILE), await storeBytes(value.storeB, INITIATIVE_FILE)];
  await assertFellBack(value, await syncBoth(value), INITIATIVE_FILE, upstream, local);
  assert.equal((await initiativeOf(value.b)).valid, true);
});

test("caps a merged roadmap history at 500 entries and keeps both new entries", async (context) => {
  const questions = (count) => Array.from({ length: count }, (_, index) => ({ op: "set_open_questions", questions: [`Question ${index}?`] }));
  const value = await sharedBase(context, async (root) => {
    await updateRoadmap({ projectRoot: root, expectedRevision: null, operations: [add("alpha", "Now"), add("beta", "Now"), ...questions(98)] });
    for (let round = 0; round < 4; round++) await roadmapWrite(root, questions(100));
  });
  assert.equal((await roadmapOf(value.a)).record.history.length, 500);
  await roadmapWrite(value.a, [{ op: "update_initiative", id: "alpha", title: "Alpha from A" }]);
  await roadmapWrite(value.b, [{ op: "update_initiative", id: "beta", title: "Beta from B" }]);
  const record = await assertMerged(value, await syncBoth(value), ROADMAP_FILE, roadmapOf);
  assert.equal(record.history.length, 500);
  assert.ok(historyHas(record, "project-a", "update_initiative", "alpha"));
  assert.ok(historyHas(record, "project-b", "update_initiative", "beta"));
});

test("keeps Git's line merge for a record kind without a structural merge", async (context) => {
  const value = await machines(context);
  const claim = { kind: "claim", initiative: "reports", slice: "s1" };
  const lines = (first, last) => `{\n"first": ${first},\n"second": 0,\n"third": 0,\n"fourth": 0,\n"last": ${last}\n}\n`;
  await writeRecord(value.a, claim, lines(0, 0));
  await syncRecordStore(value.storeA);
  await syncRecordStore(value.storeB);
  await writeRecord(value.a, claim, lines(1, 0));
  await writeRecord(value.b, claim, lines(0, 2));
  const status = await syncBoth(value);
  assert.equal(status.state, "ok");
  assert.equal(await storeBytes(value.storeB, "initiatives/reports/claims/s1.json"), lines(1, 2));
  assert.equal(await savedConflicts(value.storeB), false);
});

test("merges a coordination state by its structure where Git's line merge would conflict", async (context) => {
  const value = await machines(context);
  const entry = (id, at) => ({ id: id.padEnd(32, "0"), action: "initiative.push", target: "initiative:reports", before: "off", after: "on", at, by: { name: "Ada", email: null, checkout: "reports/main on a" }, via: "review-app" });
  const state = (history, extra = {}) => `${JSON.stringify({ schemaVersion: 1, settings: {}, active: [], pending: [], next: [], evidence: [], history, ...extra }, null, 2)}\n`;
  const [a, b] = [entry("a1", "2026-11-05T10:00:00.000Z"), entry("b1", "2026-11-05T10:00:01.000Z")];
  await writeRecord(value.a, STATE, state([]));
  await syncRecordStore(value.storeA);
  await syncRecordStore(value.storeB);
  await writeRecord(value.a, STATE, state([a]));
  await writeRecord(value.b, STATE, state([b], { next: ["Implement reports."] }));
  const status = await syncBoth(value);
  assert.equal(status.state, "ok");
  assert.equal(await storeBytes(value.storeB, STATE_FILE), state([a, b], { next: ["Implement reports."] }));
  assert.equal(await savedConflicts(value.storeB), false);
});

test("keeps the upstream roadmap when both machines add the same initiative differently", async (context) => {
  const value = await roadmapBase(context);
  await roadmapWrite(value.a, [add("delta", "Later", { title: "Delta from A" })]);
  await roadmapWrite(value.b, [add("delta", "Later", { title: "Delta from B" })]);
  const [upstream, local] = [await storeBytes(value.storeA, ROADMAP_FILE), await storeBytes(value.storeB, ROADMAP_FILE)];
  await assertFellBack(value, await syncBoth(value), ROADMAP_FILE, upstream, local);
});

test("keeps the upstream registration whole when both machines change it, even where the lines merge, and reports it nowhere", async (context) => {
  const value = await machines(context);
  const file = "repositories/api.json";
  const registration = (remotes, root) => `${JSON.stringify({ schemaVersion: 1, name: "api", remotes, root, registeredAt: "2026-11-03T00:00:00.000Z" }, null, 2)}\n`;
  const write = (store, bytes) => mkdir(path.join(store, "repositories"), { recursive: true }).then(() => writeFile(path.join(store, file), bytes)).then(() => takeHandChanges(store, [file]));
  await write(value.storeA, registration(["https://github.com/acme/api.git"], null));
  await syncRecordStore(value.storeA);
  await syncRecordStore(value.storeB);
  // One machine fills the root, the other adds a remote: separate lines that Git alone would merge into a registration neither machine wrote.
  const upstream = registration(["https://github.com/acme/api.git"], "abc123");
  const local = registration(["https://github.com/acme/api.git", "https://github.com/acme/platform-api.git"], null);
  await write(value.storeA, upstream);
  await write(value.storeB, local);
  const status = await syncBoth(value);
  assert.equal(status.state, "ok");
  assert.deepEqual(status.conflicts, []);
  assert.deepEqual((await readSyncStatus(value.storeB)).conflicts, []);
  assert.equal(await storeBytes(value.storeB, file), upstream);
  const [stamp] = await readdir(path.join(value.storeB, ".prism-sync", "conflicts"));
  assert.equal(await readFile(path.join(value.storeB, ".prism-sync", "conflicts", stamp, file), "utf8"), local);
  assert.deepEqual(await listSavedConflicts(value.storeB), []);
  assert.deepEqual((await takeSavedConflicts()).filter((item) => item.savedAs.startsWith(value.storeB)), []);
});

test("keeps the upstream registration and saves this machine's when either side nests it deeper than any registration, so every later sync goes on", async (context) => {
  const value = await machines(context);
  const file = "repositories/api.json";
  const registration = (remotes) => `${JSON.stringify({ schemaVersion: 1, name: "api", remotes, root: null, registeredAt: "2026-11-03T00:00:00.000Z" }, null, 2)}\n`;
  const write = (store, name, bytes) => mkdir(path.dirname(path.join(store, name)), { recursive: true }).then(() => writeFile(path.join(store, name), bytes)).then(() => takeHandChanges(store, [name]));
  await write(value.storeA, file, registration(["https://github.com/acme/api.git"]));
  await syncRecordStoreNow(value.storeA);
  await syncRecordStoreNow(value.storeB);
  // Nesting this deep exhausts the call stack of any recursive walk over the parsed value.
  const upstream = `{"schemaVersion":1,"name":"api","remotes":[],"root":null,"registeredAt":"2026-11-03T00:00:00.000Z","x":${"[".repeat(6000)}${"]".repeat(6000)}}\n`;
  const local = registration(["https://github.com/acme/api.git", "git@github.com:acme/api.git"]);
  await write(value.storeA, file, upstream);
  assert.equal((await syncRecordStoreNow(value.storeA)).state, "ok");
  await write(value.storeB, file, local);
  await write(value.storeB, "artifacts/plans/notes.md", "# Notes from B\n");
  const status = await syncRecordStoreNow(value.storeB);
  assert.equal(status.state, "ok", status.message);
  assert.equal(await storeBytes(value.storeB, file), upstream);
  const [stamp] = await readdir(path.join(value.storeB, ".prism-sync", "conflicts"));
  assert.equal(await readFile(path.join(value.storeB, ".prism-sync", "conflicts", stamp, file), "utf8"), local);
  assert.ok(git(value.remote, "ls-tree", "-r", "--name-only", "main").split("\n").includes("artifacts/plans/notes.md"), "this machine's other change reaches the remote");
  assert.equal((await syncRecordStoreNow(value.storeB)).state, "ok");
});

test("compares and merges record versions of any nesting without exhausting the call stack", () => {
  const deep = JSON.parse(`${"[".repeat(100000)}${"]".repeat(100000)}`);
  assert.equal(canonicalJson(deep).length, 200000);
  assert.equal(canonicalJson({ b: [1, { d: null, c: "x" }], a: undefined }), '{"a":null,"b":[1,{"c":"x","d":null}]}');
  assert.equal(nestedDeeperThan(deep), true);
  assert.equal(nestedDeeperThan({ a: [{ b: [1] }] }), false);
  assert.throws(() => parseVersions({ base: null, local: "{}", upstream: JSON.stringify({ x: JSON.parse(`${"[".repeat(100)}${"]".repeat(100)}`) }) }, () => ({})), MergeConflict);
});

test("merges a registration added on both machines into the upstream one instead of failing the merge", async (context) => {
  const value = await machines(context);
  const file = "repositories/api.json";
  const registration = (remote) => `${JSON.stringify({ schemaVersion: 1, name: "api", remotes: [remote], root: null, registeredAt: new Date().toISOString() }, null, 2)}\n`;
  for (const [store, remote] of [[value.storeA, "https://github.com/acme/api.git"], [value.storeB, "https://github.com/beta/api.git"]]) {
    await mkdir(path.join(store, "repositories"), { recursive: true });
    await writeFile(path.join(store, file), registration(remote));
    await takeHandChanges(store, [file]);
  }
  const status = await syncBoth(value);
  assert.equal(status.state, "ok");
  assert.deepEqual(JSON.parse(await storeBytes(value.storeB, file)).remotes, ["https://github.com/acme/api.git"]);
});
