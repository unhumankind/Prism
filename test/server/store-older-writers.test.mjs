import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { launch, openPage, skip, waitForView } from "./fixtures/kit-browser.mjs";
import { READ_ONLY, browserRequest, checkout, closeServers, isolateGit, reviewBrowser, server, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { settled } from "./fixtures/wait.mjs";

// The review app shows which machines last wrote the store with a release that records no own writes, and when,
// and raises the store's format only when the person confirms after seeing that list, so such releases then refuse to write the store.
const environment = await isolateGit();
const { cancelRecordSyncs, configureRecordSync, syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
const { forgetMigrations } = await import("../../dist/server/workflow/record-store.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

const RELEASE = JSON.parse(await readFile(new URL("../../.claude-plugin/plugin.json", import.meta.url), "utf8")).version;
const STATE = "initiatives/reports/state.json";
const rec = (value) => `${JSON.stringify(value)}\n`;
const git = (cwd, args, env = {}) => execFileSync("git", ["-C", cwd, ...args], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...env } }).toString().trim();
const remoteText = (remote, file) => { try { return `${git(remote, ["show", `main:${file}`])}\n`; } catch { return null; } };

async function put(root, files) {
  for (const [file, contents] of Object.entries(files)) {
    const target = path.join(root, ...file.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
}

// A commit as a sync of an older Prism makes one: its message starts with "prism: " and it carries no trailer, by the given author at the given time.
function olderCommit(root, { name, email, at, message = "prism: update records" }) {
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "--allow-empty", "-m", message], { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
}

// A remote whose history holds a commit made by hand and commits that two older Prism releases' syncs made, this machine's clone synced once, and a checkout of it.
async function project(context, { formatFile = true } = {}) {
  forgetMigrations();
  delete process.env.PRISM_STORE_FORMAT;
  context.after(() => { delete process.env.PRISM_STORE_FORMAT; });
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-older-writers-")));
  context.after(async () => { await closeServers(); await rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  const remote = path.join(parent, "remote.git");
  git(parent, ["clone", "-q", remote, "seed"]);
  const seed = path.join(parent, "seed");
  git(seed, ["checkout", "-q", "-b", "main"]);
  await put(seed, { "README.md": "Prism store\n" });
  olderCommit(seed, { name: "A Person", email: "person@example.invalid", at: "2026-11-01T10:00:00Z", message: "init" });
  await put(seed, { [STATE]: rec({ step: 1 }), ...(formatFile ? { "store-format.json": rec({ schemaVersion: 1, format: 1, release: "0.41.1" }) } : {}) });
  olderCommit(seed, { name: "Laptop", email: "laptop@example.invalid", at: "2026-12-01T09:00:00Z" });
  await put(seed, { [STATE]: rec({ step: 2 }) });
  olderCommit(seed, { name: "Cloud", email: "noreply@example.invalid", at: "2026-12-03T12:00:00Z" });
  await put(seed, { [STATE]: rec({ step: 3 }) });
  olderCommit(seed, { name: "Laptop", email: "laptop@example.invalid", at: "2026-12-05T08:30:00Z", message: "prism: merge records from origin/main" });
  git(seed, ["push", "-q", "origin", "main"]);
  git(parent, ["clone", "-q", remote, "store"]);
  const store = path.join(parent, "store");
  assert.equal((await syncRecordStoreNow(store)).state, "ok");
  const machine = { parent, storeSetting: "../store", app: path.join(parent, "app"), sync: "on" };
  const root = await checkout(machine, "api");
  return { parent, remote, seed, store, root, machine };
}

test("§9 the review app lists each author whose older Prism wrote the store, with the newest such commit and its time", async (context) => {
  const { root } = await project(context);
  const review = await reviewBrowser(context, root);
  const listed = await browserRequest(review, "/api/store/writers");
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.storeFormat, 1);
  assert.equal(listed.body.raised, false);
  assert.equal(listed.body.complete, true);
  assert.equal(typeof listed.body.revision, "string");
  assert.deepEqual(listed.body.writers.map(({ author, lastWrote, commits }) => ({ author, lastWrote, commits })), [
    { author: { name: "Laptop", email: "laptop@example.invalid" }, lastWrote: "2026-12-05T08:30:00.000Z", commits: 2 },
    { author: { name: "Cloud", email: "noreply@example.invalid" }, lastWrote: "2026-12-03T12:00:00.000Z", commits: 1 }
  ], "a commit made by hand is no Prism release's write");
  for (const writer of listed.body.writers) assert.match(writer.commit, /^[0-9a-f]{40,64}$/);
});

test("§9 a commit that this release's sync made is no older writer's", async (context) => {
  const { store, root } = await project(context);
  const review = await reviewBrowser(context, root);
  const before = (await browserRequest(review, "/api/store/writers")).body;
  assert.equal(before.writers?.length, 2, JSON.stringify(before));
  const bytes = rec({ step: "own write" });
  await put(store, { [`.prism-sync/own-writes/2026-12-08T00-00-00-000Z-${randomBytes(4).toString("hex")}.json`]: rec({ schemaVersion: 1, files: [{ path: STATE, sha256: createHash("sha256").update(bytes).digest("hex") }] }), [STATE]: bytes });
  assert.equal((await syncRecordStoreNow(store)).state, "ok");
  const after = (await browserRequest(review, "/api/store/writers")).body;
  assert.deepEqual(after.writers, before.writers);
});

test("§9 the raise needs the person's confirmation of the list that was shown, and refuses a stale one", async (context) => {
  const { seed, store, root } = await project(context);
  const review = await reviewBrowser(context, root);
  const shown = (await browserRequest(review, "/api/store/writers")).body;
  const unwritable = await browserRequest(review, "/api/store/format", { method: "POST", body: { revision: shown.revision }, headers: READ_ONLY });
  assert.equal(unwritable.status, 403);
  assert.equal(unwritable.body.code, "write_forbidden");
  // Another older writer pushes after the list was shown, on top of what this machine's syncs pushed.
  git(seed, ["pull", "-q", "--ff-only", "origin", "main"]);
  await put(seed, { [STATE]: rec({ step: 4 }) });
  olderCommit(seed, { name: "Desktop", email: "desktop@example.invalid", at: "2026-12-07T08:00:00Z" });
  git(seed, ["push", "-q", "origin", "main"]);
  assert.equal((await syncRecordStoreNow(store)).state, "ok");
  const stale = await browserRequest(review, "/api/store/format", { method: "POST", body: { revision: shown.revision }, headers: review.writeHeaders });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "writers_changed");
  assert.equal(stale.body.writers.writers[0].author.name, "Desktop");
  assert.notEqual(stale.body.writers.revision, shown.revision);
  assert.equal(JSON.parse(await readFile(path.join(store, "store-format.json"), "utf8")).format, 1, "nothing was raised");
});

test("§9 a confirmed raise records format 2 with this release, syncs it, and an older release then refuses to write the store", async (context) => {
  const { remote, store, root } = await project(context);
  const review = await reviewBrowser(context, root);
  const shown = (await browserRequest(review, "/api/store/writers")).body;
  const raised = await browserRequest(review, "/api/store/format", { method: "POST", body: { revision: shown.revision }, headers: review.writeHeaders });
  assert.equal(raised.status, 200, JSON.stringify(raised.body));
  assert.deepEqual(raised.body, { storeFormat: 2, release: RELEASE });
  assert.deepEqual(JSON.parse(await readFile(path.join(store, "store-format.json"), "utf8")), { schemaVersion: 1, format: 2, release: RELEASE });
  await closeServers();
  assert.equal((await syncRecordStoreNow(store)).state, "ok");
  assert.deepEqual(JSON.parse(remoteText(remote, "store-format.json")), { schemaVersion: 1, format: 2, release: RELEASE });

  const again = await reviewBrowser(context, root);
  assert.equal((await browserRequest(again, "/api/index")).body.storeFormat, null, "this release keeps writing a store of format 2");
  const twice = await browserRequest(again, "/api/store/format", { method: "POST", body: { revision: (await browserRequest(again, "/api/store/writers")).body.revision }, headers: again.writeHeaders });
  assert.equal(twice.status, 409);
  assert.equal(twice.body.code, "already_raised");
  // PRISM_STORE_FORMAT=1 plays a release that understands format 1, as the releases before this one do.
  process.env.PRISM_STORE_FORMAT = "1";
  const index = (await browserRequest(again, "/api/index")).body.storeFormat;
  assert.equal(index?.readOnly, true);
  assert.equal(index.storeFormat, 2);
});

test("§9 no write records format 2 by itself: a store without a format takes format 1 at its first write", async (context) => {
  const { store, root, machine } = await project(context, { formatFile: false });
  const prism = await server(context, machine, root);
  await writeArtifact(prism, "docs/plans/foo/slice.md", "# Foo\n");
  await closeServers();
  assert.equal(JSON.parse(await readFile(path.join(store, "store-format.json"), "utf8")).format, 1);
});

test("§9 the store details show the older writers and raise the format only after the person confirms", { skip, timeout: 120000 }, async (context) => {
  const { store, root } = await project(context);
  const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");
  const opened = [];
  const review = await startReviewServer({ projectRoot: root, openBrowser: async (url) => { opened.push(url); return true; } });
  context.after(() => review.close());
  await review.open([]);
  const page = await openPage(await launch(context), opened.at(-1));
  await waitForView(page);
  await page.locator("#store-status").click();
  const section = page.locator("#store-dialog [data-older-writers]");
  assert.equal(await settled(() => section.innerText().then((text) => text.includes("Laptop") && text.includes("Cloud")), true), true, "the details list the older writers");
  await page.locator("#store-dialog [data-raise-format]").click();
  const confirm = page.locator("[data-raise-confirm]");
  await confirm.waitFor();
  assert.match(await confirm.innerText(), /Prism releases that do not record their own writes can no longer write this store/);
  assert.equal(JSON.parse(await readFile(path.join(store, "store-format.json"), "utf8")).format, 1, "opening the confirmation raises nothing");
  await confirm.locator("[data-confirm-raise]").click();
  assert.equal(await settled(async () => JSON.parse(await readFile(path.join(store, "store-format.json"), "utf8")).format, 2), 2);
  assert.deepEqual(page.errors, []);
});
