import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { entry, fakeRuntime, manifestPath, project, settled, oncePrepared } from "./fixtures/component-indexes.mjs";
import { READY_WAIT_MS, settled as settledValue } from "./fixtures/wait.mjs";

// The review finding of the component-index-preparation slice that bounds a search's wall-clock time beside a component that another session holds.
// It runs with no other test file beside it, since each search starts several Git processes outside its own wait, and a runner busy with another file's Git work
// can slow each of them past a second on Windows, which the bound would count against the search.
process.env.PLUGIN_DATA ||= mkdtempSync(path.join(os.tmpdir(), "prism-component-index-timing-data-"));
process.env.PRISM_NATIVE_ASSET_MANIFEST ||= manifestPath;
const provider = await import("../../dist/server/repository-intelligence/semantic-native-provider.mjs");

// Without a wait of its own, a search repeats until no component prepares, since one call waits at most 10 seconds.
const search = (root, runtime, input = {}, waitMs) => {
  const once = () => provider.searchRepositoryConcepts({ projectRoot: root, query: "retry the request", ...input }, { runtime, waitMs: waitMs ?? READY_WAIT_MS });
  return waitMs === undefined ? oncePrepared(once) : once();
};
// Repeats a search with a short wait of its own until every component but the held ones has stopped waiting and preparing,
// since a slow runner can still be building the free components when one call's wait ends; returns the last answer and the longest call.
const searchBeside = async (root, runtime, held) => {
  let longest = 0;
  const once = async () => {
    const started = Date.now(), found = await search(root, runtime, {}, 3000);
    longest = Math.max(longest, Date.now() - started);
    return found;
  };
  const free = (found) => (found.components ?? []).every((item) => held.includes(item.component) || !["waiting", "preparing"].includes(item.status));
  const found = await settledValue(once, free, { timeout: READY_WAIT_MS });
  return { found, longest };
};
const NET = { name: "net", identity: "root/net", folder: "packages/net" };

test("CC-3: a component that another session holds is reported preparing and does not hold the other components", async (t) => {
  const { root, storage } = await project(t);
  const { runtime, control } = await fakeRuntime(storage);
  const { directory } = await runtime.location(root, NET);
  await mkdir(path.dirname(directory), { recursive: true });
  // The parent process stands for a live session that holds the component's storage lock.
  await writeFile(`${directory}.lock`, JSON.stringify({ pid: process.ppid, token: "other-session", renewable: true, at: new Date().toISOString() }));
  const { found, longest } = await searchBeside(root, runtime, ["root/net"]);
  // No call waits for the held lock beyond its own wait.
  assert.ok(longest < 10000);
  assert.equal(found.status, "partial");
  assert.deepEqual(found.components.map((item) => [item.component, item.status, item.failure]), [["root/root", "included", null], ["root/net", "preparing", null], ["root/app", "included", null]]);
  assert.deepEqual(control.builds.map((build) => build.files[0]), ["packages/app/client.ts", ".prism/workflow.md"]);
  assert.equal(entry(await runtime.status(root), "root/net").status, "preparing");
  // Once the other session releases the lock, the component is prepared here.
  await rm(`${directory}.lock`);
  await settled(runtime, root);
  assert.equal((await search(root, runtime)).status, "ready");
});
