import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INITIATIVE, commitAll, derivedProject, finish, oneSlice, packageJson, runDependents, ship, tested, write } from "./fixtures/derived-dependencies.mjs";
import { failing, refusal } from "./fixtures/components.mjs";

// Requirements: docs/requirements/component-dependencies.md §1, §9.
// Contract: docs/plans/derived-component-dependencies/slice.md clause 16; each test names the clauses it checks at the start of its title.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-derived-ship-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
test.after(() => rm(privateData, { recursive: true, force: true }));

const COMPONENTS = tested({ shared: "packages/shared", billing: "packages/billing", docs: "handbook" });
const FILES = {
  "packages/shared/package.json": packageJson("@shop/shared"),
  "packages/billing/package.json": packageJson("@shop/billing", { dependencies: ["@shop/shared"] })
};
const decision = (shipped) => shipped.record.initiatives.find((item) => item.id === INITIATIVE).decision.kind;

async function finished(context, scope) {
  const root = await derivedProject(context, { components: COMPONENTS, files: FILES });
  await oneSlice(root, scope);
  await finish(root);
  return root;
}

test("clause 16: in a repository with components every finished scope needs a dependents' run, even one whose components have no dependents, and a failed dependent blocks", async (context) => {
  const lone = await finished(context, { component: "docs", change: "handbook/guide.md", test: "handbook/test/guide.test.mjs" });
  const notRun = await refusal(ship(lone), "dependents_blocked");
  assert.deepEqual(notRun.scopes, [{ scope: INITIATIVE, blocked: [], reason: "not_run" }]);
  assert.equal((await runDependents(lone)).status, "no_dependents");
  assert.equal(decision(await ship(lone)), "shipped");

  const root = await finished(context, { component: "shared", change: "packages/shared/index.mjs", test: "packages/shared/test/shared.test.mjs" });
  failing(context, "billing");
  assert.equal((await runDependents(root)).status, "failed");
  const red = await refusal(ship(root), "dependents_blocked");
  assert.deepEqual(red.scopes, [{ scope: INITIATIVE, blocked: ["shop/billing"], reason: "failed" }]);
  delete process.env.FAIL_billing;
  assert.equal((await runDependents(root)).status, "passed");
  assert.equal(decision(await ship(root)), "shipped");
});

test("clause 16: ship judges by the latest recorded run and derives nothing itself, so a dependency added after the run does not block it", async (context) => {
  const root = await finished(context, { component: "shared", change: "packages/shared/index.mjs", test: "packages/shared/test/shared.test.mjs" });
  assert.equal((await runDependents(root)).status, "passed");
  await write(root, { "handbook/package.json": packageJson("handbook", { dependencies: ["@shop/shared"] }) });
  commitAll(root, "a new user of shared");
  assert.equal(decision(await ship(root)), "shipped");
});

test("clause 16: a repository that declares no components ships without a dependents' run", async (context) => {
  const root = await derivedProject(context, { components: {}, files: FILES });
  await oneSlice(root, { component: null, change: "packages/shared/index.mjs", test: "test/shared.test.mjs" });
  await finish(root);
  assert.equal(decision(await ship(root)), "shipped");
});
