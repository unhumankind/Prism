import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkout, closeServers, isolateGit, notes, server, writeArtifact } from "./fixtures/workspace-artifacts.mjs";

// A store sync commits and pushes only the changes that Prism recorded as its own writes on this machine, or that a person took in;
// every other difference between the disk and the branch takes the branch's version, and the disk's bytes are saved and named once.
const environment = await isolateGit();
const { cancelRecordSyncs, configureRecordSync, syncRecordStoreNow, takeHandChanges } = await import("../../dist/server/workflow/record-store-sync.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

const RELEASE = JSON.parse(await readFile(new URL("../../.claude-plugin/plugin.json", import.meta.url), "utf8")).version;
const OWN_WRITES = ".prism-sync/own-writes";
const RECORD_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{8}\.json$/;
const STATE = "initiatives/reports/state.json";
const ROADMAP = "roadmap.json";
const rec = (value) => `${JSON.stringify(value)}\n`;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const remoteText = (remote, file) => { try { return `${git(remote, ["show", `main:${file}`])}\n`; } catch { return null; } };
const diskText = (store, file) => readFile(path.join(store, ...file.split("/")), "utf8").catch(() => null);

async function put(root, files) {
  for (const [file, contents] of Object.entries(files)) {
    const target = path.join(root, ...file.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
}

function push(root, message) {
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", message]);
  git(root, ["push", "-q", "origin", "main"]);
}

// A record of own writes as a Prism process writes it before it changes the files, left on disk as by a process that ended before any sync.
async function ownWriteRecord(store, files) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const name = `${stamp}-${randomBytes(4).toString("hex")}.json`;
  await put(store, { [`${OWN_WRITES}/${name}`]: rec({ schemaVersion: 1, files }) });
  return name;
}

const ownWriteFiles = async (store) => (await readdir(path.join(store, ...OWN_WRITES.split("/"))).catch(() => [])).sort();

// A bare remote, the clone of another machine that pushed a roadmap and a state record, and this machine's clone, synced once so it holds both on disk.
async function stores(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-own-writes-")));
  context.after(async () => { await closeServers(); await rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  const remote = path.join(parent, "remote.git");
  git(parent, ["clone", "-q", remote, "other"]);
  const other = path.join(parent, "other");
  git(other, ["checkout", "-q", "-b", "main"]);
  await put(other, { [ROADMAP]: rec({ initiatives: [] }), [STATE]: rec({ step: 1 }) });
  push(other, "records");
  git(parent, ["clone", "-q", remote, "mine"]);
  const mine = path.join(parent, "mine");
  const first = await syncRecordStoreNow(mine);
  assert.equal(first.state, "ok", first.message);
  return { parent, remote, other, mine };
}

test("§2 §3 a file the branch moved past while the disk kept its older bytes takes the branch's version, and the older bytes are saved, never pushed", async (context) => {
  const { remote, other, mine } = await stores(context);
  await put(other, { [STATE]: rec({ step: 2 }) });
  push(other, "step 2");
  // A Git command run by hand, or an older Prism, moves the branch to the upstream without writing the file to disk.
  git(mine, ["fetch", "-q", "origin"]);
  git(mine, ["update-ref", "HEAD", "origin/main"]);
  git(mine, ["read-tree", "HEAD"]);
  await rm(path.join(mine, ".prism-sync", "disk-records.json"), { force: true });
  await rm(path.join(mine, ".prism-sync", "disk.json"), { force: true });

  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(remoteText(remote, STATE), rec({ step: 2 }), "the remote keeps the newer record");
  assert.equal(await diskText(mine, STATE), rec({ step: 2 }), "the disk takes the branch's version");
  assert.equal(status.setAside?.length, 1, JSON.stringify(status));
  assert.equal(status.setAside[0].path, STATE);
  assert.match(status.setAside[0].savedAs, /^\.prism-sync\/conflicts\/[^/]+\/initiatives\/reports\/state\.json$/);
  assert.equal(await diskText(mine, status.setAside[0].savedAs), rec({ step: 1 }), "the saved copy holds the disk's former bytes");
  assert.match(status.message, /took the branch's version of 1 store file that differed on disk without a change that Prism made on this machine/);
});

test("§1 §2 §3 a store file edited by hand is not pushed: the disk takes the branch's version and the edit is saved", async (context) => {
  const { remote, mine } = await stores(context);
  await put(mine, { [STATE]: rec({ step: "by hand" }) });
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(remoteText(remote, STATE), rec({ step: 1 }), "the hand edit never reaches the remote");
  assert.equal(await diskText(mine, STATE), rec({ step: 1 }));
  assert.deepEqual(status.setAside.map((item) => item.path), [STATE]);
  assert.equal(await diskText(mine, status.setAside[0].savedAs), rec({ step: "by hand" }));
  const again = await syncRecordStoreNow(mine);
  assert.equal(again.setAside, undefined, "a later sync has nothing to set aside");
});

test("§2 §3 a store file added by hand is removed from disk and saved, and the remote never holds it", async (context) => {
  const { remote, mine } = await stores(context);
  const added = "initiatives/reports/claims/extra.json";
  await put(mine, { [added]: rec({ by: "hand" }) });
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(remoteText(remote, added), null);
  assert.equal(await diskText(mine, added), null, "the added file leaves the disk");
  assert.deepEqual(status.setAside.map((item) => item.path), [added]);
  assert.equal(await diskText(mine, status.setAside[0].savedAs), rec({ by: "hand" }));
});

test("§2 a store file removed by hand is written back from the branch and named, and the removal is never pushed", async (context) => {
  const { remote, mine } = await stores(context);
  await rm(path.join(mine, ...STATE.split("/")));
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(remoteText(remote, STATE), rec({ step: 1 }));
  assert.equal(await diskText(mine, STATE), rec({ step: 1 }));
  assert.deepEqual(status.restored, [STATE]);
  assert.equal(status.setAside, undefined, "a file written back leaves nothing to save");
});

test("§2 a README at the store's root edited by hand takes the branch's version like any other store file", async (context) => {
  const { remote, other, mine } = await stores(context);
  await put(other, { "README.md": "Prism store\n" });
  push(other, "readme");
  assert.equal((await syncRecordStoreNow(mine)).state, "ok");
  await put(mine, { "README.md": "Edited by hand\n" });
  const status = await syncRecordStoreNow(mine);
  assert.equal(remoteText(remote, "README.md"), "Prism store\n");
  assert.equal(await diskText(mine, "README.md"), "Prism store\n");
  assert.deepEqual(status.setAside.map((item) => item.path), ["README.md"]);
});

test("§1 a write that Prism makes through a tool call is recorded as this machine's change and pushed", async (context) => {
  const { parent, remote, mine } = await stores(context);
  const machine = { parent, storeSetting: "../mine", app: path.join(parent, "app"), sync: "on" };
  const prism = await server(context, machine, await checkout(machine, "api"));
  const entry = await writeArtifact(prism, "docs/plans/foo/slice.md", "# Foo\n");
  assert.ok(entry.version);
  await closeServers();
  const status = await syncRecordStoreNow(mine);
  assert.ok(["ok"].includes(status.state), status.message);
  const pushed = git(remote, ["ls-tree", "-r", "--name-only", "main"]).split("\n");
  assert.ok(pushed.some((file) => file.startsWith("artifacts/") && file.endsWith("plans/foo/slice.md")), `the remote holds the written artifact: ${pushed.join(", ")}`);
  assert.equal(status.setAside, undefined, JSON.stringify(status.setAside));
});

test("§1 §6 a write that an ended process recorded before any sync committed it is pushed by the next sync, and its record is then removed", async (context) => {
  const { remote, mine } = await stores(context);
  const bytes = rec({ step: 3 });
  const name = await ownWriteRecord(mine, [{ path: STATE, sha256: sha256(bytes) }]);
  assert.match(name, RECORD_NAME);
  await put(mine, { [STATE]: bytes });
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(remoteText(remote, STATE), bytes, "the recorded write reaches the remote");
  assert.equal(status.setAside, undefined);
  assert.deepEqual(await ownWriteFiles(mine), [], "the record is removed once the change was pushed");
});

test("§1 §6 a recorded removal that no sync committed yet is pushed as a removal", async (context) => {
  const { remote, mine } = await stores(context);
  await ownWriteRecord(mine, [{ path: STATE, sha256: null }]);
  await rm(path.join(mine, ...STATE.split("/")));
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(remoteText(remote, STATE), null, "the removal reaches the remote");
  assert.equal(status.restored, undefined);
});

test("§1 §2 a recorded write whose bytes on disk changed since is no write of Prism's: the branch's version stays and the disk's bytes are saved", async (context) => {
  const { remote, mine } = await stores(context);
  await ownWriteRecord(mine, [{ path: STATE, sha256: sha256(rec({ step: 3 })) }]);
  await put(mine, { [STATE]: rec({ step: "changed after Prism wrote" }) });
  const status = await syncRecordStoreNow(mine);
  assert.equal(remoteText(remote, STATE), rec({ step: 1 }));
  assert.equal(await diskText(mine, STATE), rec({ step: 1 }));
  assert.deepEqual(status.setAside.map((item) => item.path), [STATE]);
  assert.deepEqual(await ownWriteFiles(mine), []);
});

test("§1 a record of own writes that cannot be read makes the sync commit, set aside, and push nothing, and stays in place", async (context) => {
  const { remote, mine } = await stores(context);
  const head = git(remote, ["rev-parse", "main"]);
  await put(mine, { [`${OWN_WRITES}/2026-12-08T00-00-00-000Z-0badc0de.json`]: rec({ schemaVersion: 99, files: [] }) });
  await put(mine, { [STATE]: rec({ step: "unknown origin" }) });
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "own_writes_unreadable", JSON.stringify(status));
  assert.deepEqual(status.unreadable, [`${OWN_WRITES}/2026-12-08T00-00-00-000Z-0badc0de.json`]);
  assert.equal(git(remote, ["rev-parse", "main"]), head, "nothing was pushed");
  assert.equal(await diskText(mine, STATE), rec({ step: "unknown origin" }), "nothing was set aside");
  assert.deepEqual(await ownWriteFiles(mine), ["2026-12-08T00-00-00-000Z-0badc0de.json"]);
});

test("§8 another machine's pushed change reaches this machine through the merge and is never set aside, while this machine's own write is pushed beside it", async (context) => {
  const { remote, other, mine } = await stores(context);
  await put(other, { [STATE]: rec({ step: 2 }) });
  push(other, "step 2");
  const roadmap = rec({ initiatives: ["mine"] });
  await ownWriteRecord(mine, [{ path: ROADMAP, sha256: sha256(roadmap) }]);
  await put(mine, { [ROADMAP]: roadmap });
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(await diskText(mine, STATE), rec({ step: 2 }), "the other machine's change reaches the disk");
  assert.equal(remoteText(remote, STATE), rec({ step: 2 }));
  assert.equal(remoteText(remote, ROADMAP), roadmap);
  assert.equal(status.setAside, undefined, JSON.stringify(status.setAside));
});

test("§4 a hand change that a person took in is this machine's change at the next sync", async (context) => {
  const { remote, mine } = await stores(context);
  await put(mine, { [STATE]: rec({ step: "taken by hand" }) });
  await rm(path.join(mine, ROADMAP));
  const taken = await takeHandChanges(mine, [STATE, ROADMAP]);
  assert.deepEqual(taken, [{ path: STATE, change: "changed" }, { path: ROADMAP, change: "removed" }]);
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(remoteText(remote, STATE), rec({ step: "taken by hand" }));
  assert.equal(remoteText(remote, ROADMAP), null);
});

test("§4 taking a hand change refuses a path that is no store file and records none of the named files", async (context) => {
  const { mine } = await stores(context);
  await put(mine, { [STATE]: rec({ step: "taken by hand" }) });
  await assert.rejects(takeHandChanges(mine, [STATE, ".prism-sync/raw-files.json"]), (error) => error.code === "not_a_store_file" && error.path === ".prism-sync/raw-files.json");
  await assert.rejects(takeHandChanges(mine, [STATE, "../outside.json"]), (error) => error.code === "not_a_store_file");
  assert.deepEqual(await ownWriteFiles(mine), []);
});

test("§1 each commit that a sync makes says that a release which pushes only its own writes made it", async (context) => {
  const { remote, mine } = await stores(context);
  const bytes = rec({ step: 4 });
  await ownWriteRecord(mine, [{ path: STATE, sha256: sha256(bytes) }]);
  await put(mine, { [STATE]: bytes });
  assert.equal((await syncRecordStoreNow(mine)).state, "ok");
  const trailers = git(remote, ["log", "-1", "--format=%(trailers:only,unfold)", "main"]);
  assert.match(trailers, /^Prism-Writes: own$/m);
  assert.match(trailers, new RegExp(`^Prism-Release: ${RELEASE.replaceAll(".", "\\.")}$`, "m"));
});

test("§3 the next tool result of a Prism server on the machine names each set-aside file and its saved copy once", { timeout: 200000 }, async (context) => {
  const { parent, mine } = await stores(context);
  await put(mine, { [STATE]: rec({ step: "by hand" }) });
  const status = await syncRecordStoreNow(mine);
  const savedAs = status.setAside[0].savedAs;
  const machine = { parent, storeSetting: "../mine", app: path.join(parent, "app"), sync: "on" };
  const prism = await server(context, machine, await checkout(machine, "api"));
  const first = notes(await prism.call("get_artifact", {}));
  const second = notes(await prism.call("get_artifact", {}));
  assert.match(first, /^Store sync took the branch's version of 1 store file that differed on disk without a change that Prism made on this machine, and saved the disk's bytes/m, first);
  assert.ok(first.includes(`- ${STATE} in the record store at ${mine} (the disk's bytes: ${path.join(mine, ...savedAs.split("/"))})`), first);
  assert.doesNotMatch(second, /state\.json/, "the saved copy is named once");
});

test("§6 a store file above its kind's bound is set aside by moving it, so its bytes are never read", async (context) => {
  const { remote, mine } = await stores(context);
  // A state record may hold at most 1 MiB.
  const oversized = `${"x".repeat(1024 * 1024)}\n`;
  await put(mine, { [STATE]: oversized });
  const before = await lstat(path.join(mine, ...STATE.split("/")), { bigint: true });
  const status = await syncRecordStoreNow(mine);
  assert.equal(remoteText(remote, STATE), rec({ step: 1 }), "the oversized file never reaches the remote");
  assert.ok((await diskText(mine, STATE)) === rec({ step: 1 }), "the disk takes the branch's version");
  assert.deepEqual(status.setAside?.map((item) => item.path), [STATE], JSON.stringify({ ...status, message: undefined }));
  const saved = path.join(mine, ...status.setAside[0].savedAs.split("/"));
  const after = await lstat(saved, { bigint: true });
  assert.equal(after.ino, before.ino, "the saved copy is the file itself, moved rather than copied");
  assert.equal(after.size, BigInt(Buffer.byteLength(oversized)));
});

test("§6 a file whose saved copy cannot be written stays on disk, enters no commit, and is named under notSetAside", async (context) => {
  const { remote, mine } = await stores(context);
  // A file where the saved copies' folder belongs makes every saved copy impossible to write.
  await rm(path.join(mine, ".prism-sync", "conflicts"), { recursive: true, force: true });
  await put(mine, { ".prism-sync/conflicts": "not a folder\n", [STATE]: rec({ step: "by hand" }) });
  const status = await syncRecordStoreNow(mine);
  assert.equal(remoteText(remote, STATE), rec({ step: 1 }), "the file enters no commit");
  assert.equal(await diskText(mine, STATE), rec({ step: "by hand" }), "the file stays on disk as it is");
  assert.equal(status.setAside, undefined, JSON.stringify(status));
  assert.equal(status.notSetAside?.length, 1, JSON.stringify(status));
  assert.equal(status.notSetAside[0].path, STATE);
  assert.equal(typeof status.notSetAside[0].reason, "string");
  assert.ok(status.notSetAside[0].reason.length > 0);
  assert.ok(status.message.includes(STATE), status.message);

  await rm(path.join(mine, ".prism-sync", "conflicts"));
  const later = await syncRecordStoreNow(mine);
  assert.deepEqual(later.setAside?.map((item) => item.path), [STATE], "a later sync sets it aside once the copy can be written");
  assert.equal(later.notSetAside, undefined);
});
