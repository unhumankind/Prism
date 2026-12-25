import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { launch, openPage, skip, waitForView } from "./fixtures/kit-browser.mjs";
import { READ_ONLY, browserRequest, checkout, closeServers, isolateGit, notes, reviewBrowser, server } from "./fixtures/workspace-artifacts.mjs";
import { settled } from "./fixtures/wait.mjs";

// A person's deliberate change to a store file reaches the store through Prism's command or the review app's action, which take the named files as this machine's change,
// and every message that asks for a change by hand names that command.
const environment = await isolateGit();
const { cancelRecordSyncs, configureRecordSync, syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
const { STORE_TREE_FILES_MAX } = await import("../../dist/server/workflow/record-store.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

const CLI = fileURLToPath(new URL("../../dist/server/cli.mjs", import.meta.url));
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

// Run Prism's command in a checkout: { code, stdout, stderr }.
function prism(cwd, args) {
  return new Promise((resolve) => execFile(process.execPath, [CLI, ...args], { cwd, env: process.env }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));
}

// A bare remote holding a roadmap and a state record, this machine's clone of it synced once, and a checkout whose configuration names that clone with sync on,
// registered in the store by one Prism server call and a sync before any test edits a store file by hand, since that registration's sync would set the hand edits aside.
async function project(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-hand-change-")));
  context.after(async () => { await closeServers(); await rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  const remote = path.join(parent, "remote.git");
  git(parent, ["clone", "-q", remote, "seed"]);
  const seed = path.join(parent, "seed");
  git(seed, ["checkout", "-q", "-b", "main"]);
  await put(seed, { [ROADMAP]: rec({ initiatives: [] }), [STATE]: rec({ step: 1 }) });
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-q", "-m", "records"]);
  git(seed, ["push", "-q", "origin", "main"]);
  git(parent, ["clone", "-q", remote, "store"]);
  const store = path.join(parent, "store");
  assert.equal((await syncRecordStoreNow(store)).state, "ok");
  const machine = { parent, storeSetting: "../store", app: path.join(parent, "app"), sync: "on" };
  const root = await checkout(machine, "api");
  await (await server(context, machine, root)).call("get_artifact", {});
  await closeServers();
  assert.equal((await syncRecordStoreNow(store)).state, "ok");
  return { parent, remote, store, root, machine };
}

test("§4 prism take-hand-change takes a file changed by hand and one removed by hand as this machine's change and syncs them", async (context) => {
  const { remote, store, root } = await project(context);
  await put(store, { [STATE]: rec({ step: "by hand" }) });
  await rm(path.join(store, ROADMAP));
  const run = await prism(root, ["take-hand-change", STATE, ROADMAP]);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.stdout, `taken: ${STATE} (changed)\ntaken: ${ROADMAP} (removed)\nsync: ok\n`);
  assert.equal(remoteText(remote, STATE), rec({ step: "by hand" }));
  assert.equal(remoteText(remote, ROADMAP), null);
});

test("§4 prism take-hand-change takes an absolute path inside the store", async (context) => {
  const { remote, store, root } = await project(context);
  await put(store, { [STATE]: rec({ step: "absolute" }) });
  const run = await prism(root, ["take-hand-change", path.join(store, ...STATE.split("/"))]);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(remoteText(remote, STATE), rec({ step: "absolute" }));
});

test("§4 prism take-hand-change refuses a path that is no store file, takes none of the named files, and exits 1", async (context) => {
  const { remote, store, root } = await project(context);
  await put(store, { [STATE]: rec({ step: "by hand" }) });
  const run = await prism(root, ["take-hand-change", STATE, ".prism-sync/raw-files.json"]);
  assert.equal(run.code, 1);
  assert.equal(run.stdout, "");
  assert.equal(run.stderr, "prism take-hand-change: .prism-sync/raw-files.json is not a file that the record store shares, so no change was taken.\n");
  const status = await syncRecordStoreNow(store);
  assert.equal(remoteText(remote, STATE), rec({ step: 1 }), "the other named file was not taken either");
  assert.deepEqual(status.setAside.map((item) => item.path), [STATE]);
});

test("§4 prism take-hand-change without a file prints its usage and exits 2", async (context) => {
  const { root } = await project(context);
  const run = await prism(root, ["take-hand-change"]);
  assert.equal(run.code, 2);
  assert.match(run.stderr, /^Usage: prism review/m);
  assert.match(run.stderr, /prism take-hand-change <file>\.\.\./);
  assert.match(run.stderr, /prism take-hand-change --saved <saved copy>/);
});

test("§4 prism take-hand-change --saved puts a set-aside copy back and takes it as this machine's change", async (context) => {
  const { remote, store, root } = await project(context);
  await put(store, { [STATE]: rec({ step: "by hand" }) });
  const status = await syncRecordStoreNow(store);
  const { savedAs } = status.setAside[0];
  const run = await prism(root, ["take-hand-change", "--saved", savedAs]);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.stdout, `taken: ${STATE} (changed) from ${savedAs}\nsync: ok\n`);
  assert.equal(await diskText(store, STATE), rec({ step: "by hand" }));
  assert.equal(remoteText(remote, STATE), rec({ step: "by hand" }));
  assert.equal(await diskText(store, savedAs), null, "the saved copy is removed once taken");
});

test("§4 the review app lists unexplained differences and set-aside copies, and takes one as this machine's change", async (context) => {
  const { remote, store, root } = await project(context);
  await put(store, { [STATE]: rec({ step: "set aside" }) });
  const { savedAs } = (await syncRecordStoreNow(store)).setAside[0];
  await put(store, { [ROADMAP]: rec({ initiatives: ["by hand"] }) });
  const review = await reviewBrowser(context, root);
  const listed = await browserRequest(review, "/api/store/hand-changes");
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.differences, [{ path: ROADMAP, change: "changed" }]);
  assert.deepEqual(listed.body.setAside.map(({ path: file, savedAs: copy }) => ({ path: file, savedAs: copy })), [{ path: STATE, savedAs }]);

  const unwritable = await browserRequest(review, "/api/store/hand-changes", { method: "POST", body: { files: [ROADMAP] }, headers: READ_ONLY });
  assert.equal(unwritable.status, 403);
  assert.equal(unwritable.body.code, "write_forbidden");

  const taken = await browserRequest(review, "/api/store/hand-changes", { method: "POST", body: { files: [ROADMAP] }, headers: review.writeHeaders });
  assert.equal(taken.status, 200, JSON.stringify(taken.body));
  assert.deepEqual(taken.body.taken, [{ path: ROADMAP, change: "changed" }]);
  const back = await browserRequest(review, "/api/store/hand-changes", { method: "POST", body: { savedAs }, headers: review.writeHeaders });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.deepEqual(back.body.taken, [{ path: STATE, change: "changed", from: savedAs }]);

  const refused = await browserRequest(review, "/api/store/hand-changes", { method: "POST", body: { files: ["../outside.json"] }, headers: review.writeHeaders });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.code, "not_a_store_file");

  await closeServers();
  assert.equal((await syncRecordStoreNow(store)).state, "ok");
  assert.equal(remoteText(remote, ROADMAP), rec({ initiatives: ["by hand"] }));
  assert.equal(remoteText(remote, STATE), rec({ step: "set aside" }));
});

test("§5 the sync status and the tool result that name a set-aside file name the command that takes a hand change", { timeout: 200000 }, async (context) => {
  const { store, root, machine } = await project(context);
  await put(store, { [STATE]: rec({ step: "by hand" }) });
  const status = await syncRecordStoreNow(store);
  assert.match(status.message, /prism take-hand-change --saved/);
  const prismServer = await server(context, machine, root);
  const said = notes(await prismServer.call("get_artifact", {}));
  assert.match(said, /^Store sync took the branch's version of 1 store file.*run prism take-hand-change --saved with its saved copy/m, said);
});

test("§5 a sync that stops at the bound on a store tree's files names the command that takes a removal made by hand", async (context) => {
  const { store } = await project(context);
  const shared = git(store, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n").length;
  const files = { "initiatives/a/state.json": rec({ a: 1 }), "initiatives/b/state.json": rec({ b: 1 }) };
  for (const [file, bytes] of Object.entries(files)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await put(store, { [`.prism-sync/own-writes/${stamp}-${randomBytes(4).toString("hex")}.json`]: rec({ schemaVersion: 1, files: [{ path: file, sha256: sha256(bytes) }] }), [file]: bytes });
  }
  // One file past what the branch holds, so the two own writes take the tree to sync past the bound while the branch stays within it.
  configureRecordSync({ treeFilesMax: shared + 1 });
  try {
    const status = await syncRecordStoreNow(store);
    assert.notEqual(status.state, "ok");
    assert.match(status.message, /Remove files that the store no longer needs/);
    assert.match(status.message, /prism take-hand-change/);
  } finally { configureRecordSync({ treeFilesMax: STORE_TREE_FILES_MAX }); }
});

test("§4 the store details list each hand change and set-aside copy with an action that takes it", { skip, timeout: 120000 }, async (context) => {
  const { remote, store, root } = await project(context);
  await put(store, { [STATE]: rec({ step: "set aside" }) });
  const { savedAs } = (await syncRecordStoreNow(store)).setAside[0];
  await put(store, { [ROADMAP]: rec({ initiatives: ["by hand"] }) });
  const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");
  const opened = [];
  const review = await startReviewServer({ projectRoot: root, openBrowser: async (url) => { opened.push(url); return true; } });
  context.after(() => review.close());
  await review.open([]);
  const page = await openPage(await launch(context), opened.at(-1));
  await waitForView(page);
  await page.locator("#store-status").click();
  const section = page.locator("#store-dialog [data-hand-changes]");
  assert.equal(await settled(() => section.innerText().then((text) => text.includes(ROADMAP) && text.includes(STATE)), true), true, "the details name the difference and the set-aside copy");
  await section.locator(`[data-take-hand-change="${ROADMAP}"]`).click();
  await section.locator(`[data-take-saved="${savedAs}"]`).click();
  assert.equal(await settled(() => section.innerText().then((text) => !text.includes(ROADMAP) && !text.includes(savedAs)), true), true, "each taken change leaves the list");
  assert.deepEqual(page.errors, []);
  await review.close();
  assert.equal((await syncRecordStoreNow(store)).state, "ok");
  assert.equal(remoteText(remote, ROADMAP), rec({ initiatives: ["by hand"] }));
  assert.equal(remoteText(remote, STATE), rec({ step: "set aside" }));
});

test("§4 the review app names each difference as changed, added, or removed, and lists set-aside copies newest first with the time they were saved", async (context) => {
  const { store, root } = await project(context);
  const older = "initiatives/older/state.json";
  const newer = "initiatives/newer/state.json";
  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  // Two hand-added files set aside by two syncs, the second one later.
  await put(store, { [older]: rec({ which: "older" }) });
  const first = await syncRecordStoreNow(store);
  const olderCopy = first.setAside[0].savedAs;
  const firstSynced = Date.now();
  await settled(() => Date.now() > firstSynced, true);
  await put(store, { [newer]: rec({ which: "newer" }) });
  const second = await syncRecordStoreNow(store);
  const newerCopy = second.setAside[0].savedAs;
  // Differences that the next sync would set aside: one of each change.
  const added = "initiatives/reports/claims/extra.json";
  await put(store, { [STATE]: rec({ step: "by hand" }), [added]: rec({ by: "hand" }) });
  await rm(path.join(store, ROADMAP));
  const review = await reviewBrowser(context, root);
  const listed = await browserRequest(review, "/api/store/hand-changes");
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.deepEqual(listed.body.differences, [
    { path: STATE, change: "changed" },
    { path: added, change: "added" },
    { path: ROADMAP, change: "removed" }
  ].sort((left, right) => (left.path < right.path ? -1 : 1)), "sorted by path");
  assert.deepEqual(listed.body.setAside.map((item) => [item.path, item.savedAs]), [[newer, newerCopy], [older, olderCopy]], "newest first");
  for (const item of listed.body.setAside) assert.match(item.at, ISO);
  assert.ok(Date.parse(listed.body.setAside[0].at) >= Date.parse(listed.body.setAside[1].at));
});
