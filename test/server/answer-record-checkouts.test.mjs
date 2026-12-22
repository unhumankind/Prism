import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INITIATIVE, command, commitAll, componentProject, update, workflow } from "./fixtures/components.mjs";
import { writePlanFile } from "./fixtures/plan-files.mjs";
import { runLog } from "./fixtures/components.mjs";

// Requirements: docs/requirements/test-discovery.md §16.
// Contract: docs/plans/slice-test-selection/slice.md clauses 30 and 33.
// A person's allow in a review page that Prism serves on this machine counts in every checkout of the machine whose coordination state holds the gate,
// whichever checkout the page reads through, for a slice's approval and for a dependents' run's approval.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-answer-checkouts-data-")));
const application = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-answer-checkouts-app-")));
process.env.PLUGIN_DATA = privateData;
process.env.PRISM_REVIEW_APP_DIR = application;
process.env.PRISM_HARNESS_SANDBOX = "sandboxed";
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
const { verifySlice } = await import("../../dist/server/workflow/verification.mjs");
const { applyAction, listActions } = await import("../../dist/server/workflow/actions.mjs");
const { readCoordinationState } = await import("../../dist/server/workflow/state.mjs");
test.after(async () => {
  await rm(privateData, { recursive: true, force: true });
  await rm(application, { recursive: true, force: true });
});

const DECLARATION = [
  "## Components",
  "- shared: packages/shared",
  `  - Test command: ${command("shared")}`,
  "- billing: packages/billing",
  `  - Test command: ${command("billing")}`,
  ""
].join("\n");
// billing depends on shared through its package.json, as Prism derives it at the tested commit.
const manifest = (name, dependencies = []) => `${JSON.stringify({ name, version: "1.0.0", dependencies: Object.fromEntries(dependencies.map((item) => [item, "*"])) }, null, 2)}\n`;
const MANIFESTS = { "packages/shared/package.json": manifest("@shop/shared"), "packages/billing/package.json": manifest("@shop/billing", ["@shop/shared"]) };

const verify = (root, extra = {}) => verifySlice({ projectRoot: root, initiative: INITIATIVE, slice: INITIATIVE, ...extra });

/** A project whose coordination state lives in a record store, and a linked worktree of it, a second checkout on this machine that reads the same state. */
async function twoCheckouts(context) {
  const store = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-answer-checkouts-store-")));
  context.after(() => rm(store, { recursive: true, force: true }));
  const config = workflow({ components: DECLARATION, workspace: [`- Store: ${store}`, "- Repository: shop"] });
  const root = await componentProject(context, { config, files: MANIFESTS, requirements: ["r.md#2"] });
  await writePlanFile(root, `docs/plans/${INITIATIVE}/slice.md`, "# Work\n\n## Contract\n1. Shared values.\n\n## Changes\n- change `packages/shared/index.mjs`: `shared` (§1)\n");
  commitAll(root, "plan");
  const other = path.join(await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-answer-checkouts-other-"))), "other");
  context.after(() => rm(path.dirname(other), { recursive: true, force: true }));
  execFileSync("git", ["worktree", "add", "-q", "-b", "other", other], { cwd: root });
  await update(root, [{ op: "propose_design", slug: INITIATIVE, operations: [{ op: "accept_design", slug: INITIATIVE, frozenTests: ["packages/shared/test/shared.test.mjs"], review: "none", component: "shared" }] }]);
  await update(root, [{ op: "accept_proposal", slug: INITIATIVE, reviewRequired: [] }]);
  await update(root, [{ op: "set_status", slug: INITIATIVE, status: "in-progress" }]);
  return { root, other: await realpath(other) };
}

/** Answer a gate as the review page does when it reads through the checkout page: list the gate's actions there and apply the answer at the page's revision. */
async function answerOnPage(page, id, choice) {
  const target = `gate:${INITIATIVE}/${id}`;
  const listed = await listActions({ projectRoot: page, target });
  const action = listed.actions.find((item) => item.id === "gate.answer");
  assert.ok(action?.available, `the page offers to answer ${id}: ${JSON.stringify(listed.actions)}`);
  const applied = await applyAction({ projectRoot: page, target, action: "gate.answer", input: { choice }, revision: action.revision, via: "review-app" });
  assert.ok(applied.applied, JSON.stringify(applied));
}

test("clause 30: an allow given on a page that reads through another checkout runs the slice's command in the checkout that verifies", async (context) => {
  const runs = await runLog(context);
  const { root, other } = await twoCheckouts(context);
  const asked = await verify(root);
  assert.equal(asked.status, "approval_needed", asked.message);
  const seen = (await readCoordinationState({ projectRoot: other, initiative: INITIATIVE })).state.pending.find((item) => item.id === asked.gateId);
  assert.ok(seen, "the other checkout reads the same coordination state");
  await answerOnPage(other, asked.gateId, "allow");
  const passed = await verify(root, { approvalGate: asked.gateId });
  assert.equal(passed.status, "passed", passed.outputTail ?? passed.message);
  assert.equal(passed.sandbox.kept, "approved");
  assert.deepEqual((await runs()).map((entry) => entry.name), ["shared"]);
});

test("clause 33: an allow given on a page that reads through another checkout runs the dependents' commands in the checkout that verifies", async (context) => {
  const runs = await runLog(context);
  const { root, other } = await twoCheckouts(context);
  const asked = await verify(root);
  await answerOnPage(root, asked.gateId, "allow");
  assert.equal((await verify(root, { approvalGate: asked.gateId })).status, "passed");
  const dependents = await verify(root, { dependents: true });
  assert.equal(dependents.status, "approval_needed", dependents.message);
  await answerOnPage(other, dependents.gateId, "allow");
  const ran = await verify(root, { dependents: true, approvalGate: dependents.gateId });
  assert.equal(ran.status, "passed", ran.message);
  assert.deepEqual((await runs()).map((entry) => entry.name), ["shared", "billing"]);
});
