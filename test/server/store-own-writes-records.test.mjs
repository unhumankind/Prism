import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isolateGit } from "./fixtures/workspace-artifacts.mjs";

// The records of Prism's own writes stay only as long as a write may still need one: a sync keeps a record whose write its commits do not hold yet,
// a folder that no sync empties stays bounded, and a record file that is no regular file, or too large, is never read.
const environment = await isolateGit();
const { cancelRecordSyncs, configureRecordSync, syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
const { readOwnWrites, registerOwnWriteStore, removeOwnFiles } = await import("../../dist/server/workflow/own-writes.mjs");
const { withFileLock, writeAtomically } = await import("../../dist/server/workflow/artifact-store.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

const OWN_WRITES = ".prism-sync/own-writes";
const ROADMAP = "roadmap.json";
const STATE = "initiatives/reports/state.json";
const rec = (value) => `${JSON.stringify(value)}\n`;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const remoteText = (remote, file) => { try { return `${git(remote, ["show", `main:${file}`])}\n`; } catch { return null; } };
const ownWriteFiles = async (store) => (await readdir(path.join(store, ...OWN_WRITES.split("/"))).catch(() => [])).filter((name) => name.endsWith(".json")).sort();

async function put(root, files) {
  for (const [file, contents] of Object.entries(files)) {
    const target = path.join(root, ...file.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
}

async function ownWriteRecord(store, files, at = new Date()) {
  const name = `${at.toISOString().replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}.json`;
  await put(store, { [`${OWN_WRITES}/${name}`]: rec({ schemaVersion: 1, files }) });
  return name;
}

async function folder(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-own-write-records-")));
  context.after(() => rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  return parent;
}

// A bare remote and this machine's clone, which holds a roadmap that the remote holds too.
async function stores(context) {
  const parent = await folder(context);
  git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  const remote = path.join(parent, "remote.git");
  git(parent, ["clone", "-q", remote, "other"]);
  const other = path.join(parent, "other");
  git(other, ["checkout", "-q", "-b", "main"]);
  await put(other, { [ROADMAP]: rec({ initiatives: [] }) });
  git(other, ["add", "-A"]);
  git(other, ["commit", "-q", "-m", "records"]);
  git(other, ["push", "-q", "origin", "main"]);
  git(parent, ["clone", "-q", remote, "mine"]);
  const mine = path.join(parent, "mine");
  const first = await syncRecordStoreNow(mine);
  assert.equal(first.state, "ok", first.message);
  return { remote, mine };
}

test("a sync keeps a record whose write reaches the disk only after the sync read the files, so the next sync pushes that write", async (context) => {
  const { remote, mine } = await stores(context);
  const written = rec({ initiatives: [{ slug: "late" }] });
  // A writer holds the roadmap's write lock from its record to its rename, and the sync reads the files and the records in between.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let locked;
  const isLocked = new Promise((resolve) => { locked = resolve; });
  const writer = withFileLock(path.join(mine, ROADMAP), async () => {
    await ownWriteRecord(mine, [{ path: ROADMAP, sha256: sha256(written) }]);
    locked();
    await held;
    await put(mine, { [ROADMAP]: written });
  });
  await isLocked;
  // Another own write gives the sync a commit to push, so it reaches its push while the roadmap's write is still on its way.
  const state = rec({ step: "own" });
  await ownWriteRecord(mine, [{ path: STATE, sha256: sha256(state) }]);
  await put(mine, { [STATE]: state });
  const between = await syncRecordStoreNow(mine, { beforePush: () => { setTimeout(release, 100); } });
  await writer;
  assert.equal(between.state, "ok", between.message);
  assert.equal(remoteText(remote, STATE), state);
  assert.equal(remoteText(remote, ROADMAP), rec({ initiatives: [] }));
  assert.equal((await ownWriteFiles(mine)).length, 1, "the record of a write that no commit holds stays");
  const after = await syncRecordStoreNow(mine);
  assert.equal(after.state, "ok", after.message);
  assert.equal(after.setAside, undefined, JSON.stringify(after.setAside));
  assert.equal(remoteText(remote, ROADMAP), written);
  assert.deepEqual(await ownWriteFiles(mine), [], "a record whose write the push holds goes");
});

test("a sync that runs between a writer's record and its write keeps the record, so the next sync pushes that write", async (context) => {
  const { remote, mine } = await stores(context);
  registerOwnWriteStore(mine);
  const written = rec({ initiatives: [{ slug: "late" }] });
  // The writer records its write, and a whole sync runs before the write reaches the disk; the writer holds the roadmap's write lock throughout.
  let between;
  await writeAtomically(path.join(mine, ROADMAP), written, { beforeTemporary: async () => { between = await syncRecordStoreNow(mine); } });
  assert.equal(between.state, "ok", between.message);
  assert.equal((await ownWriteFiles(mine)).length, 1, "the record of a write still on its way stays");
  const after = await syncRecordStoreNow(mine);
  assert.equal(after.state, "ok", after.message);
  assert.equal(after.setAside, undefined, JSON.stringify(after.setAside));
  assert.equal(await readFile(path.join(mine, ROADMAP), "utf8"), written);
  assert.equal(remoteText(remote, ROADMAP), written);
  assert.deepEqual(await ownWriteFiles(mine), []);
});

test("a sync that runs between a writer's record and its write over a hand change leaves the file for the next sync, which pushes the write", async (context) => {
  const { remote, mine } = await stores(context);
  registerOwnWriteStore(mine);
  await put(mine, { [ROADMAP]: rec({ initiatives: [{ slug: "by hand" }] }) });
  const written = rec({ initiatives: [{ slug: "late" }] });
  let between;
  await writeAtomically(path.join(mine, ROADMAP), written, { beforeTemporary: async () => { between = await syncRecordStoreNow(mine); } });
  assert.equal(between.state, "ok", between.message);
  assert.equal(remoteText(remote, ROADMAP), rec({ initiatives: [] }), "the hand change is not pushed");
  assert.equal((await ownWriteFiles(mine)).length, 1);
  const after = await syncRecordStoreNow(mine);
  assert.equal(after.setAside, undefined, JSON.stringify(after.setAside));
  assert.equal(remoteText(remote, ROADMAP), written);
  assert.deepEqual(await ownWriteFiles(mine), []);
});

test("a removal that a later write of the same file superseded leaves with the push, so a hand removal that follows is set aside", async (context) => {
  const { remote, mine } = await stores(context);
  registerOwnWriteStore(mine);
  const target = path.join(mine, ROADMAP);
  await removeOwnFiles(target);
  const written = rec({ initiatives: [{ slug: "again" }] });
  await writeAtomically(target, written);
  const pushed = await syncRecordStoreNow(mine);
  assert.equal(pushed.state, "ok", pushed.message);
  assert.equal(remoteText(remote, ROADMAP), written);
  assert.deepEqual(await ownWriteFiles(mine), [], "no entry outlives the push of the write that superseded it");
  await rm(target);
  const after = await syncRecordStoreNow(mine);
  assert.equal(after.state, "ok", after.message);
  assert.equal(remoteText(remote, ROADMAP), written, "the hand removal is not pushed");
  assert.equal(await readFile(target, "utf8"), written, "the file is written back from the branch");
});

test("a write that a later write of the same file superseded leaves with the push, so a hand revert to it is set aside", async (context) => {
  const { remote, mine } = await stores(context);
  registerOwnWriteStore(mine);
  const target = path.join(mine, ROADMAP);
  const first = rec({ initiatives: [{ slug: "first" }] });
  const second = rec({ initiatives: [{ slug: "second" }] });
  await writeAtomically(target, first);
  await writeAtomically(target, second);
  const pushed = await syncRecordStoreNow(mine);
  assert.equal(pushed.state, "ok", pushed.message);
  assert.deepEqual(await ownWriteFiles(mine), []);
  await put(mine, { [ROADMAP]: first });
  const after = await syncRecordStoreNow(mine);
  assert.equal(after.state, "ok", after.message);
  assert.deepEqual(after.setAside?.map((item) => item.path), [ROADMAP]);
  assert.equal(remoteText(remote, ROADMAP), second);
});

test("a record stamped in the future keeps no entry whose state neither the disk nor the branch holds, so a hand removal is set aside", async (context) => {
  const { remote, mine } = await stores(context);
  await ownWriteRecord(mine, [{ path: ROADMAP, sha256: null }], new Date(Date.now() + 86400000));
  const first = await syncRecordStoreNow(mine);
  assert.equal(first.state, "ok", first.message);
  assert.deepEqual(await ownWriteFiles(mine), [], "the entry goes once the disk holds another state");
  await rm(path.join(mine, ROADMAP));
  const after = await syncRecordStoreNow(mine);
  assert.equal(after.state, "ok", after.message);
  assert.equal(remoteText(remote, ROADMAP), rec({ initiatives: [] }), "the hand removal is not pushed");
  assert.deepEqual(after.restored, [ROADMAP]);
});

test("compaction keeps no entry of a record stamped in the future whose state the disk does not hold", async (context) => {
  const store = await folder(context);
  registerOwnWriteStore(store);
  await ownWriteRecord(store, [{ path: ROADMAP, sha256: sha256("never written\n") }], new Date(Date.now() + 86400000));
  for (let index = 0; index < 70; index++) await writeAtomically(path.join(store, ROADMAP), rec({ index }));
  const { explains } = await readOwnWrites(store);
  assert.ok(!explains.get(ROADMAP).has(sha256("never written\n")));
  assert.ok(explains.get(ROADMAP).has(sha256(rec({ index: 69 }))));
});

test("a sync removes an older record whose write neither the disk nor any commit holds", async (context) => {
  const { mine } = await stores(context);
  await ownWriteRecord(mine, [{ path: ROADMAP, sha256: sha256("superseded\n") }], new Date(Date.now() - 3600000));
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.deepEqual(await ownWriteFiles(mine), []);
});

test("records of a store that no sync empties stay bounded, and a later sync still commits each recorded write", async (context) => {
  const { remote, mine } = await stores(context);
  registerOwnWriteStore(mine);
  const files = Array.from({ length: 40 }, (_, index) => `initiatives/i${index}/state.json`);
  for (let round = 0; round < 5; round++) {
    for (const file of files) {
      await mkdir(path.dirname(path.join(mine, ...file.split("/"))), { recursive: true });
      await writeAtomically(path.join(mine, ...file.split("/")), rec({ round, file }));
    }
  }
  const left = await ownWriteFiles(mine);
  assert.ok(left.length <= 65, `the folder holds ${left.length} record files`);
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(status.setAside, undefined, JSON.stringify(status.setAside));
  for (const file of files) assert.equal(remoteText(remote, file), rec({ round: 4, file }));
  // Only the entries of writes that are no longer on disk and may still be on their way stay, never one that the push holds.
  const { explains } = await readOwnWrites(mine);
  for (const file of files) assert.ok(!explains.get(file)?.has(sha256(rec({ round: 4, file }))), file);
});

test("records of a store that is no Git checkout stay bounded", async (context) => {
  const store = await folder(context);
  registerOwnWriteStore(store);
  for (let index = 0; index < 300; index++) await writeAtomically(path.join(store, ROADMAP), rec({ index }));
  const left = await ownWriteFiles(store);
  assert.ok(left.length <= 65, `the folder holds ${left.length} record files`);
  const { explains } = await readOwnWrites(store);
  assert.ok(explains.get(ROADMAP).has(sha256(rec({ index: 299 }))), "the latest write stays recorded");
});

test("a record file that is a link or a pipe, or too large, is unreadable and never read", async (context) => {
  const store = await folder(context);
  const outside = path.join(store, "outside.json");
  await put(store, { "outside.json": rec({ schemaVersion: 1, files: [{ path: ROADMAP, sha256: null }] }) });
  const records = path.join(store, ...OWN_WRITES.split("/"));
  await mkdir(records, { recursive: true });
  await symlink(outside, path.join(records, "2026-01-01T00-00-00-000Z-0000000b.json"));
  await writeFile(path.join(records, "2026-01-01T00-00-00-000Z-0000000c.json"), `{"schemaVersion":1,"files":[],"pad":"${"x".repeat(1024 * 1024)}"}`);
  if (process.platform !== "win32") execFileSync("mkfifo", [path.join(records, "2026-01-01T00-00-00-000Z-0000000a.json")]);
  const read = await Promise.race([readOwnWrites(store), new Promise((_, reject) => setTimeout(() => reject(new Error("readOwnWrites did not return")), 5000).unref())]);
  assert.deepEqual(read.names, []);
  assert.equal(read.explains.size, 0);
  assert.deepEqual(read.unreadable, [
    ...(process.platform !== "win32" ? [`${OWN_WRITES}/2026-01-01T00-00-00-000Z-0000000a.json`] : []),
    `${OWN_WRITES}/2026-01-01T00-00-00-000Z-0000000b.json`,
    `${OWN_WRITES}/2026-01-01T00-00-00-000Z-0000000c.json`
  ]);
});
