import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Requirements: docs/requirements/store-read-performance.md §6, §7, §8, §9.
// Contract: docs/plans/store-read-hardening/slice.md clauses 2 and 7 to 11.
// The store read layer keeps what it read for the store's revision: a sync reads again only what it changed, and own writes and synced changes show at once.
// Another Prism process on the same machine that writes or syncs the same store moves the revision too, so its change shows in this process's next read and derived value.

const opened = [];
for (const name of ["open", "readFile"]) {
  const original = fs.promises[name];
  fs.promises[name] = function (target, ...rest) {
    opened.push(String(target));
    return original.call(this, target, ...rest);
  };
}
syncBuiltinESMExports();
const environment = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-read-layer-env-")));
await writeFile(path.join(environment, "gitconfig"), "");
Object.assign(process.env, {
  HOME: environment, GIT_CONFIG_GLOBAL: path.join(environment, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", PLUGIN_DATA: environment,
  GIT_AUTHOR_NAME: "Prism Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Prism Test", GIT_COMMITTER_EMAIL: "test@example.invalid"
});
delete process.env.CLAUDE_PLUGIN_DATA;
const { cancelRecordSyncs, configureRecordSync, syncRecordStore } = await import("../../dist/server/workflow/record-store-sync.mjs");
const { withRecordReads } = await import("../../dist/server/workflow/record-store.mjs");
const { getArtifact, storeLinkingArtifacts, updateArtifact } = await import("../../dist/server/workflow/store-artifacts.mjs");
const { updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
const config = (store) => `## Paths\n- Plans: docs/plans\n- Roadmap: docs/roadmap.md\n\n## Workspace\n- Store: ../${store}\n- Repository: project\n- Store sync: on\n`;

// Two machines whose synced stores are clones of one bare remote.
async function machines(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-read-layer-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  git(parent, "init", "-q", "--bare", "-b", "main", "remote.git");
  git(parent, "clone", "-q", "remote.git", "store-a");
  const storeA = path.join(parent, "store-a");
  git(storeA, "checkout", "-q", "-b", "main");
  await writeFile(path.join(storeA, "README.md"), "Prism records\n");
  git(storeA, "add", ".");
  git(storeA, "commit", "-q", "-m", "init");
  git(storeA, "push", "-q", "-u", "origin", "main");
  git(parent, "clone", "-q", "remote.git", "store-b");
  const project = async (name, store) => {
    const root = path.join(parent, name);
    await mkdir(path.join(root, ".prism"), { recursive: true });
    await writeFile(path.join(root, ".prism/workflow.md"), config(store));
    return root;
  };
  return { parent, storeA, storeB: path.join(parent, "store-b"), a: await project("project-a", "store-a"), b: await project("project-b", "store-b") };
}

const write = (root, file, content, expectedVersion = null) => updateArtifact({ projectRoot: root, operations: [{ op: "write", path: file, content, expectedVersion }] });
const read = (root, file) => withRecordReads(() => getArtifact({ projectRoot: root, path: file }));
// The store files a reader opened, relative to the store with / separators, leaving out Git's own data and the sync's state.
const storeFiles = (store) => opened.filter((target) => target.startsWith(store + path.sep)).map((target) => path.relative(store, target).split(path.sep).join("/"))
  .filter((relative) => !relative.startsWith(".git/") && !relative.startsWith(".prism-sync/") && !relative.endsWith(".lock"));

test("clause 7: a read over an unchanged store opens no store file that the layer already read", async (context) => {
  const { b } = await machines(context);
  await write(b, "docs/plans/x/slice.md", "# X\n");
  await read(b, "docs/plans/x/slice.md");
  const store = path.join(path.dirname(b), "store-b");
  opened.length = 0;
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X\n");
  assert.deepEqual(storeFiles(store), []);
});

test("clause 8: after a sync that changed files, a read opens again only the files the sync changed", async (context) => {
  const { a, b, storeA, storeB } = await machines(context);
  const x = await write(a, "docs/plans/x/slice.md", "# X\n");
  await write(a, "docs/plans/y/slice.md", "# Y\n");
  assert.equal((await syncRecordStore(storeA)).state, "ok");
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  await read(b, "docs/plans/x/slice.md");
  await read(b, "docs/plans/y/slice.md");
  await write(a, "docs/plans/x/slice.md", "# X two\n", x.artifacts[0].version);
  await syncRecordStore(storeA);
  const before = git(storeB, "rev-parse", "HEAD");
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  const changed = new Set(git(storeB, "diff", "--name-only", before, "HEAD").split("\n").filter(Boolean));
  assert.ok(changed.size > 0, "the sync brought the change");
  opened.length = 0;
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X two\n", "the synced change shows");
  assert.equal((await read(b, "docs/plans/y/slice.md")).content, "# Y\n");
  const outside = storeFiles(storeB).filter((relative) => !changed.has(relative));
  assert.deepEqual(outside, [], "no store file outside the sync's changes is read again");
});

test("clause 9: a write shows in every later read, and a synced removal shows after its sync", async (context) => {
  const { a, b, storeA, storeB } = await machines(context);
  const first = await write(b, "docs/plans/x/slice.md", "# X\n");
  await read(b, "docs/plans/x/slice.md");
  await write(b, "docs/plans/x/slice.md", "# X changed\n", first.artifacts[0].version);
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X changed\n");
  await syncRecordStore(storeB);
  await syncRecordStore(storeA);
  const seen = await read(a, "docs/plans/x/slice.md");
  await updateArtifact({ projectRoot: a, operations: [{ op: "remove", path: "docs/plans/x/slice.md", expectedVersion: seen.version }] });
  await syncRecordStore(storeA);
  await syncRecordStore(storeB);
  await assert.rejects(read(b, "docs/plans/x/slice.md"), (error) => error.code === "artifact_not_found");
});

test("clause 10: a new process reads every store file from disk, so a hand edit shows after a restart", async (context) => {
  const { b, storeB } = await machines(context);
  await write(b, "docs/plans/x/slice.md", "# X\n");
  await read(b, "docs/plans/x/slice.md");
  await writeFile(path.join(storeB, "artifacts/plans/x/slice.md"), "# Edited by hand\n");
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/server/workflow/store-artifacts.mjs");
  const script = `const { getArtifact } = await import(${JSON.stringify(new URL(`file://${dist}`).href)}); process.stdout.write((await getArtifact({ projectRoot: ${JSON.stringify(b)}, path: "docs/plans/x/slice.md" })).content);`;
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: process.env }).toString();
  assert.equal(output, "# Edited by hand\n");
});

// Runs a script in another Prism process of this machine, with this process's environment, and waits for it to end.
function otherProcess(script) {
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/server/workflow");
  const module = (name) => JSON.stringify(new URL(`file://${path.join(dist, name)}`).href);
  const prelude = `const sync = await import(${module("record-store-sync.mjs")}); sync.configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 }); const artifacts = await import(${module("store-artifacts.mjs")});`;
  execFileSync(process.execPath, ["--input-type=module", "-e", `${prelude} ${script} sync.cancelRecordSyncs(); process.exit(0);`], { env: process.env, stdio: "pipe" });
}
const links = async (root) => Object.fromEntries((await storeLinkingArtifacts(root)).map((entry) => [entry.path, entry.links]));

test("clauses 2, 8, and 9: a write or sync of another Prism process on this machine shows in the next read and derived value", async (context) => {
  const { a, b, storeA, storeB } = await machines(context);
  await write(b, "docs/plans/x/slice.md", "# X\n");
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  await read(b, "docs/plans/x/slice.md");
  assert.deepEqual(await links(b), { "docs/plans/x/slice.md": [] });
  // Another process of machine b, such as an agent's MCP server, writes a slice that links x.
  otherProcess(`await artifacts.updateArtifact({ projectRoot: ${JSON.stringify(b)}, operations: [{ op: "write", path: "docs/plans/w/slice.md", content: "# W\\n\\nSee [x](../x/slice.md).\\n", expectedVersion: null }] });`);
  assert.equal((await read(b, "docs/plans/w/slice.md")).content, "# W\n\nSee [x](../x/slice.md).\n");
  assert.deepEqual((await links(b))["docs/plans/w/slice.md"], ["docs/plans/x/slice.md"], "the other process's write shows in a derived value");
  // Machine a writes a slice that links x, and another process of machine b runs b's sync, which brings it.
  await write(a, "docs/plans/y/slice.md", "# Y\n\nSee [x](../x/slice.md).\n");
  assert.equal((await syncRecordStore(storeA)).state, "ok");
  const before = git(storeB, "rev-parse", "HEAD");
  otherProcess(`const outcome = await sync.syncRecordStore(${JSON.stringify(storeB)}); if (outcome.state !== "ok") throw new Error(outcome.state);`);
  const changed = new Set(git(storeB, "diff", "--name-only", before, "HEAD").split("\n").filter(Boolean));
  assert.ok(changed.has("artifacts/plans/y/slice.md"), "the other process's sync brought y");
  opened.length = 0;
  assert.equal((await read(b, "docs/plans/y/slice.md")).content, "# Y\n\nSee [x](../x/slice.md).\n", "the other process's sync shows in a read");
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X\n");
  assert.deepEqual((await links(b))["docs/plans/y/slice.md"], ["docs/plans/x/slice.md"], "the other process's sync shows in a derived value");
  assert.deepEqual(storeFiles(storeB).filter((relative) => !changed.has(relative)), [], "no store file outside that sync's changes is read again");
  // This process's own next sync finds HEAD where the other process left it, and the derived value still shows the synced change.
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  assert.deepEqual((await links(b))["docs/plans/y/slice.md"], ["docs/plans/x/slice.md"]);
});

function get(review, route) {
  return new Promise((resolve, reject) => {
    http.get(new URL(`${review.baseUrl}${route}`), (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
    }).once("error", reject);
  });
}

test("clause 11: an item page over an unchanged store derives its views once and opens no store file again", async (context) => {
  const { b, storeB } = await machines(context);
  await updateInitiative({ projectRoot: b, initiative: "reports", expectedRevision: null, operations: [{ op: "create", slug: "reports", title: "Reports", requirements: ["docs/requirements/r.md#1"] }] });
  await write(b, "docs/plans/reports/slice.md", "# Reports\n\nSee [the decision](../../ADRs/d.md).\n");
  const review = await startReviewServer({ projectRoot: b, openBrowser: async () => true });
  context.after(() => review.close());
  const first = await get(review, "/api/entity?ref=initiative%3Areports");
  assert.equal(first.status, 200, first.body);
  opened.length = 0;
  const second = await get(review, "/api/entity?ref=initiative%3Areports");
  assert.equal(second.body, first.body);
  assert.deepEqual(storeFiles(storeB), [], "the second page reads nothing of the store from disk");
});
