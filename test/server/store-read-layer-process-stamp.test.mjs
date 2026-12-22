import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Requirements: docs/requirements/store-read-performance.md §7, §8, §9.
// The store read layer hands each caller bytes of its own, answers current() after its check of the store's HEAD and write token,
// and moves its revision when another process replaces the write token, without moving it for a write of its own a second time.
// It never opens a HEAD that is a link, a special file, or too large to be Git's, and treats it as unknown, and it follows a .git file to the Git directory it names.

const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-layer-stamp-data-")));
process.env.PLUGIN_DATA = data;
delete process.env.CLAUDE_PLUGIN_DATA;
const { storeReads, withStoreReadScope } = await import("../../dist/server/workflow/store-reads.mjs");
test.after(() => rm(data, { recursive: true, force: true }));

async function store(context) {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-layer-stamp-")));
  context.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

test("a caller that changes the bytes it got changes no later read of the unchanged file", async (context) => {
  const base = await store(context);
  await writeFile(path.join(base, "record.md"), "secret-A");
  const layer = storeReads(base);
  const first = await layer.file("record.md", 1024);
  first.bytes[0] = 0x58;
  const second = await layer.file("record.md", 1024);
  assert.equal(second.bytes.toString("utf8"), "secret-A");
  second.bytes[1] = 0x58;
  assert.equal((await layer.file("record.md", 1024)).bytes.toString("utf8"), "secret-A");
});

test("a write token that another process replaces moves the revision at the next check, and an own write moves it once", async (context) => {
  const base = await store(context);
  const layer = storeReads(base);
  const start = await layer.current();
  assert.equal(await layer.current(), start, "an unchanged store keeps its revision");
  await layer.write("a.md", "a");
  const written = await layer.current();
  assert.notEqual(written, start);
  assert.equal(await layer.current(), written, "the layer's own token does not move it again");
  let computed = 0;
  assert.equal(await layer.derived("count", () => ++computed), 1);
  assert.equal(await layer.derived("count", () => ++computed), 1);
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/server/workflow/store-reads.mjs");
  const script = `const { storeReads } = await import(${JSON.stringify(new URL(`file://${dist}`).href)}); await storeReads(${JSON.stringify(base)}).write("b.md", "b");`;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: process.env });
  assert.notEqual(await layer.current(), written, "another process's write moves the revision");
  assert.equal(await layer.derived("count", () => ++computed), 2, "a derived value is computed again after it");
});

test("a read scope checks the stamp once, so a token replaced inside it shows in the next scope", async (context) => {
  const base = await store(context);
  const layer = storeReads(base);
  await layer.current();
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/server/workflow/store-reads.mjs");
  const script = `const { storeReads } = await import(${JSON.stringify(new URL(`file://${dist}`).href)}); storeReads(${JSON.stringify(base)}).changed([]);`;
  const [inside, after] = await withStoreReadScope(async () => {
    const before = await layer.current();
    execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: process.env });
    return [before, await layer.current()];
  });
  assert.equal(after, inside, "one scope checks once");
  assert.notEqual(await layer.current(), inside, "the next call checks again");
});

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: "pipe" }).toString().trim();

// An unknown HEAD keeps the revision and the kept entries while nothing the layer checks has changed.
async function assertUnknownHead(layer) {
  assert.equal((await layer.file("a.json", 100)).bytes.toString("utf8"), "A");
  let computed = 0;
  const revisions = [];
  for (let scope = 0; scope < 4; scope += 1) {
    revisions.push(await withStoreReadScope(async () => {
      await layer.derived("count", () => ++computed);
      return layer.current();
    }));
  }
  assert.deepEqual(new Set(revisions).size, 1, "an unknown HEAD that stays unknown keeps the revision");
  assert.equal(computed, 1, "a derived value is computed once over the unchanged store");
  assert.equal((await layer.file("a.json", 100)).bytes.toString("utf8"), "A");
}

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/server/workflow/store-reads.mjs");
const inOtherProcess = (body) => execFileSync(process.execPath, ["--input-type=module", "-e", `const layers = await import(${JSON.stringify(new URL(`file://${dist}`).href)}); ${body}`], { env: process.env });

for (const kind of ["pipe", "link"]) {
  test(`a HEAD that is a ${kind} is never opened, so every read of the store answers at once`, { skip: process.platform === "win32" && "Windows makes neither pipes nor links here" }, async (context) => {
    const base = await store(context);
    await writeFile(path.join(base, "a.json"), "A");
    await mkdir(path.join(base, ".git"));
    const head = path.join(base, ".git", "HEAD");
    if (kind === "pipe") execFileSync("mkfifo", [head]);
    else await symlink("/dev/zero", head);
    await assertUnknownHead(storeReads(base));
  });
}

test("a HEAD too large to be Git's is never read and counts as unknown", async (context) => {
  const base = await store(context);
  await writeFile(path.join(base, "a.json"), "A");
  await mkdir(path.join(base, ".git"));
  await writeFile(path.join(base, ".git", "HEAD"), `ref: refs/heads/main${" ".repeat(8192)}\n`);
  await assertUnknownHead(storeReads(base));
});

test("in a store whose .git is a file, as in a worktree, a HEAD that moves drops the folders the layer checked", async (context) => {
  const root = await store(context);
  const main = path.join(root, "main");
  await mkdir(path.join(main, "d"), { recursive: true });
  git(main, "init", "-q", "-b", "main");
  await writeFile(path.join(main, "d", "f"), "1");
  git(main, "add", ".");
  git(main, "commit", "-q", "-m", "one");
  const base = path.join(root, "worktree");
  git(main, "worktree", "add", "-q", "-b", "side", base);
  const layer = storeReads(base);
  assert.equal((await layer.file("d/f", 100)).bytes.toString("utf8"), "1");
  const folder = path.join(base, "d");
  layer.folders.folders.add(folder);
  const before = await layer.current();
  assert.equal(await layer.current(), before, "an unchanged worktree keeps its revision");
  await writeFile(path.join(base, "d", "f"), "2");
  git(base, "commit", "-q", "-am", "two");
  assert.notEqual(await layer.current(), before, "a commit in the worktree moves the revision");
  assert.equal(layer.folders.folders.has(folder), false, "the folder table no longer holds the changed folder");
  assert.equal((await layer.file("d/f", 100)).bytes.toString("utf8"), "2");
});

test("a store whose HEAD becomes unknown drops every entry once, and again when the HEAD entry or the write token moves", { skip: process.platform === "win32" && "Windows makes no links here" }, async (context) => {
  const base = await store(context);
  await mkdir(path.join(base, "d"));
  await writeFile(path.join(base, "d", "f"), "1");
  git(base, "init", "-q", "-b", "main");
  git(base, "add", ".");
  git(base, "commit", "-q", "-m", "one");
  const layer = storeReads(base);
  assert.equal((await layer.file("d/f", 100)).bytes.toString("utf8"), "1");
  const folder = path.join(base, "d");
  const known = await layer.current();
  const head = path.join(base, ".git", "HEAD");
  await rm(head);
  await symlink("/dev/zero", head);
  layer.folders.folders.add(folder);
  const unknown = await layer.current();
  assert.notEqual(unknown, known, "HEAD becoming unknown moves the revision");
  assert.equal(layer.folders.folders.has(folder), false, "and drops every entry");
  layer.folders.folders.add(folder);
  assert.equal(await layer.current(), unknown, "an unknown HEAD that stays as it was keeps the revision");
  assert.equal(layer.folders.folders.has(folder), true, "and the kept entries");

  inOtherProcess(`layers.storeSynced(${JSON.stringify(base)}, null);`);
  const synced = await layer.current();
  assert.notEqual(synced, unknown, "another process's sync, which replaces the write token, moves the revision");
  assert.equal(layer.folders.folders.has(folder), false, "and drops every entry, since an unknown HEAD cannot tell what it changed");
  layer.folders.folders.add(folder);
  assert.equal(await layer.current(), synced);

  await rm(head);
  await symlink("/dev/null", head);
  const relinked = await layer.current();
  assert.notEqual(relinked, synced, "a HEAD entry replaced by another moves the revision");
  assert.equal(layer.folders.folders.has(folder), false);
  layer.folders.folders.add(folder);

  await layer.write("e.md", "own");
  const written = await layer.current();
  assert.equal(layer.folders.folders.has(folder), true, "the layer's own write keeps the entries it did not change");
  assert.equal(await layer.current(), written, "and moves the revision once");
});

test("a sync in a process that holds no layer of the store replaces its write token", async (context) => {
  const base = await store(context);
  const layer = storeReads(base);
  const before = await layer.current();
  inOtherProcess(`await layers.storeSynced(${JSON.stringify(base)}, [], { before: "a", after: "b" });`);
  assert.notEqual(await layer.current(), before);
});
