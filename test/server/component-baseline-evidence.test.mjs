import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { FILES, fakeRuntime, manifestPath, oncePrepared, project, settled } from "./fixtures/component-indexes.mjs";

// A component index reused between a retained baseline and the live project must be the index its own content builds.
process.env.PLUGIN_DATA ||= mkdtempSync(path.join(os.tmpdir(), "prism-component-baseline-evidence-data-"));
process.env.PRISM_NATIVE_ASSET_MANIFEST ||= manifestPath;
const { conservationStore } = await import("../../dist/server/conservation/conservation-store.mjs");
const { searchRepositoryConcepts } = await import("../../dist/server/repository-intelligence/semantic-native-provider.mjs");

const until = async (runtime, root, call, waiting) => {
  let result = await call();
  for (let attempt = 0; attempt < 20 && waiting(result); attempt++) { await settled(runtime, root); result = await call(); }
  return result;
};
// A search of the baseline prepares the baseline's component indexes, which a later live search may reuse; it is read again until no component is still preparing,
// since a slow runner can finish one component within the wait and leave the other preparing, which answers partial.
const prepareBaseline = (runtime, root, snapshotId) => until(runtime, root, () => searchRepositoryConcepts({ projectRoot: root, query: "retry the request", snapshotId }, { runtime, waitMs: 2000 }), result => result.status === "preparing" || result.status === "partial");
// The live search of net alone, repeated until net's index is ready: on a slow runner net can still be preparing when a call's wait ends,
// and that answer has none of the index's diagnostics.
const searchNet = async (runtime, root) => {
  const live = await oncePrepared(() => searchRepositoryConcepts({ projectRoot: root, query: "retry the request", filters: { paths: ["packages/net"] } }, { runtime, waitMs: 2000 }));
  assert.equal(live.status, "ready");
  return live.diagnostics.filter(item => item.component === "root/net").map(item => item.code);
};

test("a component index reused between a baseline and the live project is as complete as the component's own content", async (t) => {
  const search = async (baselineFirst) => {
    // A file above the 2 MiB per-file limit in app makes the whole baseline incomplete, but not net, whose files are all retained.
    const { root, storage } = await project(t, { files: { ...FILES, "packages/app/big.txt": "x".repeat(3 * 1024 * 1024) } });
    const { runtime } = await fakeRuntime(storage);
    if (baselineFirst) {
      const snapshotId = (await conservationStore.capture(root)).snapshotId;
      assert.equal((await prepareBaseline(runtime, root, snapshotId)).status, "ready");
    }
    return searchNet(runtime, root);
  };
  assert.deepEqual(await search(true), await search(false));
});

test("a tracked ignored file above the per-file limit keeps a reused component index as incomplete as the live scan of its component", async (t) => {
  const search = async (baselineFirst) => {
    // The baseline drops a tracked ignored file from its omissions, while the live scan of net still enumerates it and stops at its size.
    const { root, storage } = await project(t, { files: { ...FILES, ".gitignore": "packages/net/big.dat\n", "packages/net/big.dat": "x".repeat(3 * 1024 * 1024) } });
    execFileSync("git", ["add", "-f", "packages/net/big.dat"], { cwd: root });
    const { runtime } = await fakeRuntime(storage);
    if (baselineFirst) {
      const snapshotId = (await conservationStore.capture(root)).snapshotId;
      assert.equal((await prepareBaseline(runtime, root, snapshotId)).status, "ready");
    }
    return searchNet(runtime, root);
  };
  const fresh = await search(false);
  assert.ok(fresh.includes("resource_limit"));
  assert.deepEqual(await search(true), fresh);
});
