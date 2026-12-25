import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkout, isolateGit, ok, remoteFile, server, syncedWorkspace, writeArtifact } from "./fixtures/workspace-artifacts.mjs";

// A sync commits the removal of a shared file only when a record of Prism's own writes names it.
// A shared file that the disk lacks otherwise, as when an older Prism moved the branch past files its version does not write, is never pushed as a removal:
// the sync writes it back from the branch, and its status names it.
const environment = await isolateGit();
const { cancelRecordSyncs, configureRecordSync, prepareStoreFiles, readSyncStatus, syncRecordStoreNow, takeHandChanges } = await import("../../dist/server/workflow/record-store-sync.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const rec = (value) => `${JSON.stringify(value)}\n`;
const ACCEPTED = `artifact-accepted/${"a".repeat(64)}`;
const STATUS = "artifact-status/requirements/billing.md/status.json";
const IDENTITY = "artifact-identity/requirements/billing.md";
const SHARED = { [ACCEPTED]: "accepted bytes\n", [STATUS]: rec({ status: "Accepted" }), [IDENTITY]: rec({ id: "1".repeat(32) }) };
const remoteFiles = (remote) => git(remote, ["ls-tree", "-r", "--name-only", "main"]).split("\n").filter(Boolean).sort();

async function put(root, files) {
  for (const [file, contents] of Object.entries(files)) {
    const target = path.join(root, ...file.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
}

// A bare remote, the clone of another machine that pushed a roadmap and the shared files, and this machine's clone, synced once so it holds both on disk.
async function stores(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-unreceived-files-")));
  context.after(() => rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  const remote = path.join(parent, "remote.git");
  git(parent, ["clone", "-q", remote, "other"]);
  const other = path.join(parent, "other");
  git(other, ["checkout", "-q", "-b", "main"]);
  await put(other, { "roadmap.json": rec({ initiatives: [] }) });
  git(other, ["add", "-A"]);
  git(other, ["commit", "-q", "-m", "roadmap"]);
  git(other, ["push", "-q", "origin", "main"]);
  git(parent, ["clone", "-q", remote, "mine"]);
  const mine = path.join(parent, "mine");
  return { remote, other, mine };
}

test("files that an older Prism moved the branch past without writing them are written back, not pushed as removals", async (context) => {
  const { remote, other, mine } = await stores(context);
  await put(other, SHARED);
  git(other, ["add", "-A"]);
  git(other, ["commit", "-q", "-m", "status records"]);
  git(other, ["push", "-q", "origin", "main"]);
  // An older Prism's sync moves the branch and index to the upstream commit and writes only the paths that its version shares, so these files never reach the disk.
  git(mine, ["fetch", "-q", "origin"]);
  git(mine, ["update-ref", "HEAD", "origin/main"]);
  git(mine, ["read-tree", "HEAD"]);

  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.deepEqual(remoteFiles(remote), [...Object.keys(SHARED), "roadmap.json"].sort(), "the remote keeps every shared file");
  for (const [file, contents] of Object.entries(SHARED)) assert.equal(await readFile(path.join(mine, ...file.split("/")), "utf8"), contents, `${file} is back on disk`);
  assert.deepEqual(status.restored, Object.keys(SHARED).sort());
  assert.match(status.message, /that the disk lacked without a removal that Prism made on this machine/);
  assert.deepEqual((await readSyncStatus(mine)).restored, Object.keys(SHARED).sort());

  const again = await syncRecordStoreNow(mine);
  assert.equal(again.state, "ok");
  assert.equal(again.restored, undefined, "a later sync has nothing to write back");
});

test("a file removed by hand and taken in syncs as a removal", async (context) => {
  const { remote, other, mine } = await stores(context);
  await put(other, SHARED);
  git(other, ["add", "-A"]);
  git(other, ["commit", "-q", "-m", "status records"]);
  git(other, ["push", "-q", "origin", "main"]);
  assert.equal((await syncRecordStoreNow(mine)).state, "ok");
  // The store's own messages ask a person to remove files from the store by hand, as when a store holds more files than it may, and the next sync commits those removals.
  await rm(path.join(mine, ...ACCEPTED.split("/")));
  await takeHandChanges(mine, [ACCEPTED]);

  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.deepEqual(remoteFiles(remote), [IDENTITY, STATUS, "roadmap.json"].sort());
  assert.equal(status.restored, undefined);
});

test("a clone that no sync of this Prism has recorded keeps every file it lacks, as a clone made by an older Prism does", async (context) => {
  const { remote, other, mine } = await stores(context);
  await put(other, SHARED);
  git(other, ["add", "-A"]);
  git(other, ["commit", "-q", "-m", "status records"]);
  git(other, ["push", "-q", "origin", "main"]);
  git(mine, ["pull", "-q", "origin", "main"]);
  for (const folder of ["artifact-accepted", "artifact-status", "artifact-identity"]) await rm(path.join(mine, folder), { recursive: true, force: true });

  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.deepEqual(remoteFiles(remote), [...Object.keys(SHARED), "roadmap.json"].sort());
  assert.equal(git(remote, ["log", "-1", "--format=%s", "main"]), "status records", "no commit removed them");
  for (const [file, contents] of Object.entries(SHARED)) assert.equal(await readFile(path.join(mine, ...file.split("/")), "utf8"), contents);
  assert.deepEqual(status.restored, Object.keys(SHARED).sort());
});

test("a removal that Prism made still reaches the remote", async (context) => {
  const place = await syncedWorkspace(context);
  const a = { ...place.a, sync: "off" };
  const prism = await server(context, a, await checkout(a, "api"));
  const written = await writeArtifact(prism, "docs/plans/foo/slice.md", "# Foo\n\nLine one.\n");
  assert.equal((await syncRecordStoreNow(place.storeA)).state, "ok");
  assert.ok(remoteFile(place.remote, "artifacts/plans/foo/slice.md"), "the artifact was pushed");
  ok(await prism.call("update_artifact", { operations: [{ op: "remove", path: "docs/plans/foo/slice.md", expectedVersion: written.version }] }));

  const status = await syncRecordStoreNow(place.storeA);
  assert.equal(status.state, "ok", status.message);
  assert.equal(remoteFile(place.remote, "artifacts/plans/foo/slice.md"), null, "the removal reached the remote");
  assert.equal(remoteFile(place.remote, "artifact-identity/plans/foo/slice.md"), null, "with its identity");
  assert.equal(status.restored, undefined);
});

// Another Prism version that shares one clone with this one moves the branch to the upstream's commit, writes only the files its own version shares,
// and records its own disk commit, as every version since disk records began does, so the record this version reads names no commit of its own.
const INITIATIVE = "initiatives/billing/initiative.json";
const ASKER = "initiatives/billing/askers/gate-0123456789ab.json";
const WORK_ITEM = "initiatives/billing/work-item.json";
const RUN = "format-migrations/run-0123456789abcdef.json";
const OLD_RUN = "format-migrations/run-fedcba9876543210.json";

async function otherVersionMoves(mine, layout = "the layout of another Prism version") {
  git(mine, ["fetch", "-q", "origin"]);
  git(mine, ["update-ref", "HEAD", "origin/main"]);
  git(mine, ["read-tree", "HEAD"]);
  await writeFile(path.join(mine, ".prism-sync", "disk.json"), `${JSON.stringify({ commit: git(mine, ["rev-parse", "HEAD"]), layout })}\n`);
}

async function push(other, files, removed = []) {
  await put(other, files);
  for (const file of removed) await rm(path.join(other, ...file.split("/")));
  git(other, ["add", "-A"]);
  git(other, ["commit", "-q", "-m", "other machine's records"]);
  git(other, ["push", "-q", "origin", "main"]);
}

// This machine holds an initiative and a format migration run on disk, so the top folders of every later file exist on its disk.
async function syncedRecords(context) {
  const { remote, other, mine } = await stores(context);
  await push(other, { [INITIATIVE]: rec({ title: "Billing" }), [OLD_RUN]: rec({ status: "failed" }) });
  assert.equal((await syncRecordStoreNow(mine)).state, "ok");
  return { remote, other, mine };
}

test("records that another Prism version moved the branch past are written back, though its disk record names the branch's commit", async (context) => {
  const { remote, other, mine } = await syncedRecords(context);
  const added = { [ASKER]: rec({ asker: 1 }), [WORK_ITEM]: rec({ item: 1 }), [RUN]: rec({ status: "applied" }) };
  await push(other, added);
  await otherVersionMoves(mine);

  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.deepEqual(remoteFiles(remote), [ASKER, INITIATIVE, OLD_RUN, RUN, WORK_ITEM, "roadmap.json"].sort(), "no live record is removed from the remote");
  for (const [file, contents] of Object.entries(added)) assert.equal(await readFile(path.join(mine, ...file.split("/")), "utf8"), contents, `${file} is back on disk`);
  assert.deepEqual(status.restored, Object.keys(added).sort());
});

test("a record that the upstream removed while another Prism version moved the branch is set aside and removed from disk, not committed back", async (context) => {
  const { remote, other, mine } = await syncedRecords(context);
  await push(other, { [ASKER]: rec({ asker: 1 }) });
  assert.equal((await syncRecordStoreNow(mine)).state, "ok");
  await push(other, {}, [ASKER]);
  await otherVersionMoves(mine);

  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.ok(!remoteFiles(remote).includes(ASKER), "the removed record stays removed");
  assert.equal(await readFile(path.join(mine, ...ASKER.split("/")), "utf8").catch(() => null), null, "and the disk takes the removal");
  assert.deepEqual(status.setAside?.map((entry) => entry.path), [ASKER]);
  assert.equal(await readFile(path.join(mine, ...status.setAside[0].savedAs.split("/")), "utf8"), rec({ asker: 1 }), "the disk's bytes are saved");
  assert.match(status.message, /took the branch's version of 1 store file that differed on disk without a change that Prism made on this machine/);
});

test("a record that the upstream changed while another Prism version moved the branch takes the upstream's version, not this disk's older one", async (context) => {
  const { remote, other, mine } = await syncedRecords(context);
  await push(other, { [ASKER]: rec({ renewed: 1 }) });
  assert.equal((await syncRecordStoreNow(mine)).state, "ok");
  await push(other, { [ASKER]: rec({ renewed: 2 }) });
  await otherVersionMoves(mine);

  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(git(remote, ["show", `main:${ASKER}`]), JSON.stringify({ renewed: 2 }), "the remote keeps the upstream's version");
  assert.equal(await readFile(path.join(mine, ...ASKER.split("/")), "utf8"), rec({ renewed: 2 }), "and the disk takes it");
});

test("a clone that only another Prism version synced writes back a record it lacks in a folder it holds, rather than pushing its removal", async (context) => {
  const { remote, other, mine } = await stores(context);
  await push(other, { [INITIATIVE]: rec({ title: "Billing" }), [ASKER]: rec({ asker: 1 }) });
  git(mine, ["pull", "-q", "origin", "main"]);
  await rm(path.join(mine, ...ASKER.split("/")));
  await mkdir(path.join(mine, ".prism-sync"), { recursive: true });
  await writeFile(path.join(mine, ".prism-sync", "disk.json"), `${JSON.stringify({ commit: git(mine, ["rev-parse", "HEAD"]), layout: "the layout of another Prism version" })}\n`);

  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.ok(remoteFiles(remote).includes(ASKER), "no commit removed it");
  assert.deepEqual(status.restored, [ASKER]);
});

test("a clone that no sync of this Prism version recorded never pushes a record that its disk holds at an older version, and saves the disk's bytes", async (context) => {
  const { remote, other, mine } = await stores(context);
  await push(other, { [INITIATIVE]: rec({ title: "Billing" }), [WORK_ITEM]: rec({ ready: null }) });
  git(mine, ["pull", "-q", "origin", "main"]);
  await push(other, { [WORK_ITEM]: rec({ ready: { gate: "gate-0123456789ab" } }) });
  // Another Prism version moves the branch past the work item, which its version does not write, so the disk keeps the older work item and nothing tells it from a change of this machine's.
  await mkdir(path.join(mine, ".prism-sync"), { recursive: true });
  await otherVersionMoves(mine);

  // This version's server prepares the clone before its first record access, as every access does.
  await prepareStoreFiles(mine);
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(git(remote, ["show", `main:${WORK_ITEM}`]), JSON.stringify({ ready: { gate: "gate-0123456789ab" } }), "the remote keeps the newer record");
  assert.equal(await readFile(path.join(mine, ...WORK_ITEM.split("/")), "utf8"), rec({ ready: { gate: "gate-0123456789ab" } }), "and the disk takes it");
  const saved = status.setAside?.find((copy) => copy.path === WORK_ITEM);
  assert.ok(saved, "the disk's older record is saved as a copy");
  assert.equal(await readFile(path.join(mine, ...saved.savedAs.split("/")), "utf8"), rec({ ready: null }), "with the bytes the disk held");

  // A change that a person takes in is pushed as before.
  await writeFile(path.join(mine, ...INITIATIVE.split("/")), rec({ title: "Billing, renamed" }));
  await takeHandChanges(mine, [INITIATIVE]);
  assert.equal((await syncRecordStoreNow(mine)).state, "ok");
  assert.equal(git(remote, ["show", `main:${INITIATIVE}`]), JSON.stringify({ title: "Billing, renamed" }), "a later change of this machine's is pushed");
});
