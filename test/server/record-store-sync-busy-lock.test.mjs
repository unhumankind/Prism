import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isolateGit } from "./fixtures/workspace-artifacts.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// A sync that finds a Git lock file busy, as another Git process on the machine holds it for a moment, reports git_failed and syncs again by itself a few times, so the change reaches the remote once the lock is gone; a lock that stays is left as the status names it.
const environment = await isolateGit();
const { cancelRecordSyncs, configureRecordSync, readSyncStatus, syncRecordStore, syncRecordStoreNow, takeHandChanges } = await import("../../dist/server/workflow/record-store-sync.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15, busyLockRetries: 3, busyLockRetryMs: 50 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const RECORD = "initiatives/busy-lock/initiative.json";

async function store(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sync-busy-")));
  context.after(() => rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  const remote = path.join(parent, "remote.git");
  git(parent, ["clone", "-q", remote, "a"]);
  const a = path.join(parent, "a");
  git(a, ["checkout", "-q", "-b", "main"]);
  await writeFile(path.join(a, "README.md"), "Prism store\n");
  git(a, ["add", "-A"]); git(a, ["commit", "-q", "-m", "init"]); git(a, ["push", "-q", "-u", "origin", "main"]);
  await mkdir(path.join(a, "initiatives", "busy-lock"), { recursive: true });
  await writeFile(path.join(a, ...RECORD.split("/")), `${JSON.stringify({ schemaVersion: 1, id: "busy-lock", slices: {} })}\n`);
  // The record is written by hand, so it is taken in as this machine's change, which a sync commits only through Git's index.
  await takeHandChanges(a, [RECORD]);
  return { a, remote };
}

const onRemote = (remote) => git(remote, ["ls-tree", "-r", "--name-only", "main"]).split("\n").includes(RECORD);

test("a sync stopped by a busy index lock syncs again by itself once the lock is gone", async (context) => {
  const { a, remote } = await store(context);
  const lock = path.join(a, ".git", "index.lock");
  await writeFile(lock, "");
  const first = await syncRecordStore(a);
  assert.equal(first.state, "git_failed", JSON.stringify(first));
  assert.match(first.message, /index\.lock': File exists/);
  assert.equal(onRemote(remote), false);
  await rm(lock);
  const status = await settled(async () => ({ state: (await readSyncStatus(a))?.state, pushed: onRemote(remote) }), { state: "ok", pushed: true });
  assert.deepEqual(status, { state: "ok", pushed: true }, `last sync: ${JSON.stringify(await readSyncStatus(a))}`);
});

test("a lock that stays is tried only a bounded number of times and stays reported", async (context) => {
  const { a, remote } = await store(context);
  await writeFile(path.join(a, ".git", "index.lock"), "");
  const first = await syncRecordStore(a);
  assert.equal(first.state, "git_failed");
  // Three retries at 50, 100, and 150 ms; each that fails writes the status again.
  const seen = new Set([first.at]);
  await settled(async () => { const status = await readSyncStatus(a); if (status?.at) seen.add(status.at); return seen.size; }, (size) => size >= 4);
  assert.equal(seen.size, 4, "the first sync and three retries each report the lock");
  await pause(1000, "checks that no further retry runs once the retries ran out");
  const later = await readSyncStatus(a);
  assert.equal(later.state, "git_failed");
  assert.ok(seen.has(later.at), "no sync ran after the retries ran out");
  assert.equal(onRemote(remote), false);
});

test("a caller that waits for the sync gets its outcome after the busy lock is gone, as the process that finishes an ended server's syncs does", async (context) => {
  const { a, remote } = await store(context);
  const lock = path.join(a, ".git", "index.lock");
  await writeFile(lock, "");
  const outcome = syncRecordStoreNow(a);
  // The first try fails on the lock; the next one waits 50 ms, so the lock goes while the caller waits.
  await settled(async () => (await readSyncStatus(a))?.state, "git_failed");
  await rm(lock);
  const status = await outcome;
  assert.equal(status.state, "ok", JSON.stringify(status));
  assert.equal(onRemote(remote), true);
});
