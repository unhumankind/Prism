import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkStoreFormat } from "../../dist/server/workflow/store-format.mjs";

// A store's format check reads the tips of its branch and upstream with Git only when a ref or the configuration changed since Git last answered,
// so a tool call on an unchanged store runs no Git for it, and a fetch, commit, or ref update that could bring a newer format is noticed at the next check.

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Prism Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
const marker = (format) => `${JSON.stringify({ schemaVersion: 1, format, release: `9.${format}.0` })}\n`;

async function traced(context) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "prism-format-cache-"));
  const trace = path.join(folder, "git-trace.log");
  const saved = process.env.GIT_TRACE;
  process.env.GIT_TRACE = trace;
  context.after(async () => {
    if (saved === undefined) delete process.env.GIT_TRACE;
    else process.env.GIT_TRACE = saved;
    await rm(folder, { recursive: true, force: true });
  });
  const commands = async () => (await readFile(trace, "utf8").catch(() => "")).split("\n").filter((line) => /trace: built-in: git /.test(line)).length;
  return { folder, commands };
}

test("a second check of an unchanged store runs no Git and finds the same format", async (context) => {
  const { folder, commands } = await traced(context);
  const store = path.join(folder, "store");
  execFileSync("git", ["init", "-q", "-b", "main", store]);
  await writeFile(path.join(store, "store-format.json"), marker(1));
  git(store, "add", "-A");
  git(store, "commit", "-q", "-m", "format");
  const before = await commands();
  const first = await checkStoreFormat(store);
  const afterFirst = await commands();
  assert.ok(afterFirst > before, "the first check asks Git");
  assert.equal(first.refused, false);
  assert.equal(first.storeFormat, 1);
  const second = await checkStoreFormat(store);
  assert.equal(await commands(), afterFirst, "a check of an unchanged store runs no Git");
  assert.deepEqual(second, first);
});

test("a commit, a ref update, or a fetch that brings a newer format is noticed at the next check", async (context) => {
  const { folder, commands } = await traced(context);
  const origin = path.join(folder, "origin");
  const store = path.join(folder, "store");
  execFileSync("git", ["init", "-q", "-b", "main", origin]);
  await writeFile(path.join(origin, "store-format.json"), marker(1));
  git(origin, "add", "-A");
  git(origin, "commit", "-q", "-m", "format 1");
  execFileSync("git", ["clone", "-q", origin, store]);
  assert.equal((await checkStoreFormat(store)).refused, false);
  const cached = await commands();
  assert.equal((await checkStoreFormat(store)).refused, false);
  assert.equal(await commands(), cached);

  // A fetch moves only the upstream's remote-tracking ref; the store's own files keep format 1.
  await writeFile(path.join(origin, "store-format.json"), marker(3));
  git(origin, "commit", "-q", "-am", "format 3");
  git(store, "fetch", "-q");
  const fetched = await checkStoreFormat(store);
  assert.equal(fetched.refused, true, "the fetched upstream's newer format refuses writes");
  assert.equal(fetched.storeFormat, 3);
  assert.equal(JSON.parse(await readFile(path.join(store, "store-format.json"), "utf8")).format, 1, "the store's own file still records format 1");

  // Back at format 1 upstream, then a ref update of the store's own branch to the commit of format 3, with the working files unchanged.
  await writeFile(path.join(origin, "store-format.json"), marker(1));
  git(origin, "commit", "-q", "-am", "format 1 again");
  git(store, "fetch", "-q");
  assert.equal((await checkStoreFormat(store)).refused, false);
  const newer = git(origin, "rev-parse", "HEAD~1");
  git(store, "update-ref", "refs/heads/main", newer);
  const moved = await checkStoreFormat(store);
  assert.equal(moved.refused, true, "a moved branch tip of a newer format refuses writes");
  assert.equal(moved.storeFormat, 3);
});
