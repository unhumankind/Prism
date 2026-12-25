import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pause } from "./fixtures/wait.mjs";
import { setupSyncMachines } from "./fixtures/sync-machines.mjs";

const {
  configureRecordSync, confirmSavedConflicts, exists, fetchJson, folder, getInitiative, git, listInitiatives, listSavedConflicts,
  machines, project, readRecord, readSavedConflict, readSyncStatus, remoteFile, startReviewServer, STATE, STATE_FILE,
  syncConfig, syncRecordStore, takeHandChanges, takeSavedConflicts, updateInitiative, withFileLock, writeRecord
} = await setupSyncMachines();

test("shares an initiative created on one machine with another through the remote", async (context) => {
  const { a, b, storeA, storeB } = await machines(context);
  const created = await updateInitiative({ projectRoot: a, initiative: "reports", expectedRevision: null, operations: [{ op: "create", slug: "reports", title: "Reports", requirements: ["r.md#1"] }] });
  assert.equal((await syncRecordStore(storeA)).state, "ok");
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  assert.deepEqual(await listInitiatives(b), ["reports"]);
  assert.equal((await getInitiative({ projectRoot: b, initiative: "reports" })).revision, created.revision);
  assert.match(git(storeA, "log", "-1", "--format=%B", "HEAD~0"), /prism: update records/);
});

test("creates no commits when store sync is off", async (context) => {
  const { storeA, parent } = await machines(context);
  const root = await project(parent, "project-off", syncConfig("store-a", "off"));
  await writeRecord(root, STATE, "{}\n");
  await pause(100, "sync is off, so no commit may follow, and a change that must not happen leaves nothing to wait for");
  assert.equal(git(storeA, "rev-list", "--count", "HEAD"), "1");
  assert.equal(await exists(path.join(storeA, ".prism-sync", "status.json")), false, "no sync ran");
  assert.match(git(storeA, "status", "--porcelain"), /initiatives\//);
});

test("keeps the first pushed version of a concurrently edited record and saves the local one", async (context) => {
  const { a, b, storeA, storeB, remote } = await machines(context);
  await writeRecord(a, STATE, "{\"v\":0}\n");
  await syncRecordStore(storeA);
  await syncRecordStore(storeB);
  await writeRecord(a, STATE, "{\"v\":\"a\"}\n");
  await writeRecord(b, STATE, "{\"v\":\"b\"}\n");
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  const status = await syncRecordStore(storeA);
  assert.equal(status.state, "conflicts");
  assert.equal(status.conflicts.length, 1);
  assert.equal(status.conflicts[0].path, "initiatives/reports/state.json");
  assert.equal(await readFile(path.join(storeA, "initiatives/reports/state.json"), "utf8"), "{\"v\":\"b\"}\n");
  assert.equal(await readFile(path.join(storeA, status.conflicts[0].savedAs), "utf8"), "{\"v\":\"a\"}\n");
  assert.deepEqual((await readSyncStatus(storeA)).conflicts, status.conflicts);
  const saved = (await takeSavedConflicts()).filter((item) => item.savedAs.startsWith(storeA));
  assert.deepEqual(saved.map((item) => [item.record, item.savedAs]), [[".prism/initiatives/reports/state.json", path.join(storeA, status.conflicts[0].savedAs)]]);
  assert.deepEqual((await takeSavedConflicts()).filter((item) => item.savedAs.startsWith(storeA)), []);
  assert.equal(git(remote, "rev-parse", "main"), git(storeA, "rev-parse", "HEAD"));
  assert.equal(git(storeA, "status", "--porcelain"), "");
});

test("retries a push that another machine beat and ends in sync", async (context) => {
  const { a, b, storeA, storeB, remote } = await machines(context);
  await writeRecord(a, { kind: "state", initiative: "first" }, "{}\n");
  await writeRecord(b, { kind: "state", initiative: "second" }, "{}\n");
  let raced = false;
  const status = await syncRecordStore(storeA, { beforePush: async () => {
    if (raced) return;
    raced = true;
    assert.equal((await syncRecordStore(storeB)).state, "ok");
  } });
  assert.equal(status.state, "ok");
  assert.equal(git(remote, "rev-parse", "main"), git(storeA, "rev-parse", "HEAD"));
  assert.deepEqual(await listInitiatives(a), ["first", "second"]);
});

test("keeps records working in a store that is not a Git repository", async (context) => {
  const parent = await folder(context);
  await mkdir(path.join(parent, "store"));
  const root = await project(parent, "project", syncConfig("store"));
  await writeRecord(root, STATE, "{}\n");
  assert.equal((await readRecord(root, STATE)).bytes.toString(), "{}\n");
  assert.equal((await syncRecordStore(path.join(parent, "store"))).state, "not_a_repository");
  assert.equal((await readSyncStatus(path.join(parent, "store"))).state, "not_a_repository");
});

test("commits locally when the store's branch has no upstream", async (context) => {
  const parent = await folder(context);
  git(parent, "init", "-q", "-b", "main", "store");
  const store = path.join(parent, "store");
  const root = await project(parent, "project", syncConfig("store"));
  await writeRecord(root, STATE, "{}\n");
  assert.equal((await syncRecordStore(store)).state, "no_upstream");
  assert.match(git(store, "ls-files"), /initiatives\/reports\/state\.json/);
  assert.equal(git(store, "status", "--porcelain"), "");
});

test("makes a record read wait while the merge step replaces record files", async (context) => {
  const { a, b, storeA, storeB } = await machines(context);
  await writeRecord(a, STATE, "{\"v\":1}\n");
  await syncRecordStore(storeA);
  await syncRecordStore(storeB);
  const complete = `${JSON.stringify({ v: 2, padding: "x".repeat(200000) })}\n`;
  await writeRecord(b, STATE, complete);
  await syncRecordStore(storeB);
  let read;
  await syncRecordStore(storeA, { beforeApply: async () => {
    let settled = false;
    read = readRecord(a, STATE).then((result) => { settled = true; return result; });
    await pause(200, "the read must keep waiting for the merge step, and a change that must not happen leaves nothing to wait for");
    assert.equal(settled, false, "the read waits for the merge step");
  } });
  assert.equal((await read).bytes.toString(), complete);
});

test("keeps counting a saved conflict copy after a later sync and after a tool result told an agent", async (context) => {
  const { a, b, storeA, storeB } = await machines(context);
  await writeRecord(a, STATE, "{\"v\":0}\n");
  await syncRecordStore(storeA);
  await syncRecordStore(storeB);
  await writeRecord(a, STATE, "{\"v\":\"a\"}\n");
  await writeRecord(b, STATE, "{\"v\":\"b\"}\n");
  await syncRecordStore(storeB);
  assert.equal((await syncRecordStore(storeA)).state, "conflicts");
  // A tool result carries the conflict to an agent, which clears its pending notice, and the next sync finds nothing new.
  await confirmSavedConflicts(await takeSavedConflicts());
  assert.deepEqual(await readdir(path.join(storeA, ".prism-sync/notices")).catch(() => []), []);
  const later = await syncRecordStore(storeA);
  assert.equal(later.state, "ok");
  assert.deepEqual(later.conflicts, []);
  const review = await startReviewServer({ projectRoot: a });
  try {
    assert.equal((await fetchJson(`${review.baseUrl}/api/index`)).storeSync.savedCopies, 1, "the copy still waits for the person");
    // Once the person removes the copy, nothing waits and the count drops.
    await rm(path.join(storeA, ".prism-sync/conflicts"), { recursive: true, force: true });
    assert.equal((await fetchJson(`${review.baseUrl}/api/index`)).storeSync.savedCopies, 0);
  } finally {
    await review.close();
  }
});

test("lists saved conflicts and serves each saved copy beside its current record, and nothing else", async (context) => {
  const { a, b, storeA, storeB } = await machines(context);
  await writeRecord(a, STATE, "{\"v\":0}\n");
  await syncRecordStore(storeA);
  await syncRecordStore(storeB);
  await writeRecord(a, STATE, "{\"v\":\"a\"}\n");
  await writeRecord(b, STATE, "{\"v\":\"b\"}\n");
  await syncRecordStore(storeB);
  const status = await syncRecordStore(storeA);
  const listed = await listSavedConflicts(storeA);
  assert.deepEqual(listed.map((item) => [item.path, item.savedAs]), [["initiatives/reports/state.json", status.conflicts[0].savedAs]]);
  assert.deepEqual(await readSavedConflict(storeA, listed[0].savedAs), { path: "initiatives/reports/state.json", saved: "{\"v\":\"a\"}\n", current: "{\"v\":\"b\"}\n" });
  const stamp = listed[0].savedAs.split("/")[2];
  for (const name of [".prism-sync/status.json", `.prism-sync/conflicts/${stamp}/../../status.json`, `.prism-sync/conflicts/${stamp}/README.md`, "initiatives/reports/state.json", `.prism-sync/conflicts/not-a-stamp/initiatives/reports/state.json`, null]) {
    assert.equal(await readSavedConflict(storeA, name), null, String(name));
  }
  const review = await startReviewServer({ projectRoot: a });
  try {
    const index = await fetchJson(`${review.baseUrl}/api/index`);
    const { watching, ...recordStore } = index.recordStore;
    assert.deepEqual(recordStore, { kind: "folder", label: "../store-a", location: storeA, sync: true, workspaceName: null });
    assert.ok(Array.isArray(watching?.unwatched), "the index says which record folders are checked instead of watched");
    assert.deepEqual(await fetchJson(`${review.baseUrl}/api/store/conflicts`), { conflicts: listed, others: [] });
    assert.equal((await fetchJson(`${review.baseUrl}/api/store/conflict?savedAs=${encodeURIComponent(listed[0].savedAs)}`)).saved, "{\"v\":\"a\"}\n");
  } finally {
    await review.close();
  }
});

test("includes the store's sync status in the review index", async (context) => {
  const { a, storeA } = await machines(context);
  await writeRecord(a, STATE, "{}\n");
  await syncRecordStore(storeA);
  const review = await startReviewServer({ projectRoot: a });
  try {
    const index = await fetchJson(`${review.baseUrl}/api/index`);
    assert.equal(index.storeSync.state, "ok");
    assert.equal(index.storeSync.ahead, 0);
  } finally {
    await review.close();
  }
});

// Both machines hold the same state record, and B has pushed its own change to it.
async function upstreamChange(context) {
  const machinesValue = await machines(context);
  const { a, b, storeA, storeB } = machinesValue;
  await writeRecord(a, STATE, "{\"v\":0}\n");
  await syncRecordStore(storeA);
  await syncRecordStore(storeB);
  await writeRecord(b, STATE, "{\"v\":\"b\"}\n");
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  return machinesValue;
}

test("keeps the branch and the upstream change when a record stays locked during the merge", async (context) => {
  const { storeA, remote } = await upstreamChange(context);
  const head = git(storeA, "rev-parse", "HEAD");
  configureRecordSync({ applyLockMs: 100 });
  let status;
  try {
    await withFileLock(path.join(storeA, STATE_FILE), async () => { status = await syncRecordStore(storeA); });
  } finally {
    configureRecordSync({ applyLockMs: 2000 });
  }
  assert.equal(status.state, "merge_failed");
  assert.equal(git(storeA, "rev-parse", "HEAD"), head);
  assert.equal(await readFile(path.join(storeA, STATE_FILE), "utf8"), "{\"v\":0}\n");
  assert.equal((await syncRecordStore(storeA)).state, "ok");
  assert.equal(await readFile(path.join(storeA, STATE_FILE), "utf8"), "{\"v\":\"b\"}\n");
  assert.equal(remoteFile(remote, STATE_FILE), "{\"v\":\"b\"}");
});

test("turns a local write that lands before the merge step into a saved conflict", async (context) => {
  const { storeA, remote } = await upstreamChange(context);
  let injected = false;
  const status = await syncRecordStore(storeA, { beforeApply: async () => {
    if (injected) return;
    injected = true;
    await writeFile(path.join(storeA, STATE_FILE), "{\"v\":\"a\"}\n");
    await takeHandChanges(storeA, [STATE_FILE]);
  } });
  assert.equal(status.state, "conflicts");
  assert.deepEqual(status.conflicts.map((item) => item.path), [STATE_FILE]);
  assert.equal(await readFile(path.join(storeA, status.conflicts[0].savedAs), "utf8"), "{\"v\":\"a\"}\n");
  assert.equal(await readFile(path.join(storeA, STATE_FILE), "utf8"), "{\"v\":\"b\"}\n");
  assert.equal(remoteFile(remote, STATE_FILE), "{\"v\":\"b\"}");
  assert.equal(git(storeA, "status", "--porcelain"), "");
});

test("syncs again when a write is scheduled while a sync is running", async (context) => {
  const { a, storeA, remote } = await machines(context);
  await writeRecord(a, STATE, "{}\n");
  configureRecordSync({ debounceMs: 20 });
  try {
    await syncRecordStore(storeA, { beforePush: async () => {
      await writeRecord(a, { kind: "state", initiative: "later" }, "{}\n");
      await new Promise((resolve) => setTimeout(resolve, 150));
    } });
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && !git(remote, "ls-tree", "-r", "--name-only", "main").includes("initiatives/later/state.json")) await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    configureRecordSync({ debounceMs: 3600000 });
  }
  // The follow-up sync may still be writing its status, so it finishes before the folder goes.
  await syncRecordStore(storeA);
  assert.match(git(remote, "ls-tree", "-r", "--name-only", "main"), /initiatives\/later\/state\.json/);
});
