import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INITIATIVE, command, componentProject, runLog, update, workflow } from "./fixtures/components.mjs";

// Requirements: docs/requirements/test-discovery.md §16.
// Contract: docs/plans/slice-test-selection/slice.md clauses 30 and 33.
// Without a record store the approval gate lives in the project's coordination state, which a sandboxed agent may write,
// so an allow counts only when the review page showed the question exactly as Prism asked it and the person chose Prism's own allow option.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-answer-tampering-data-")));
const application = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-answer-tampering-app-")));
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

async function startedScope(context) {
  const root = await componentProject(context, { config: workflow({ components: DECLARATION }), files: MANIFESTS, requirements: ["r.md#2"] });
  await writeFile(path.join(root, `docs/plans/${INITIATIVE}/slice.md`), "# Work\n\n## Contract\n1. Shared values.\n\n## Changes\n- change `packages/shared/index.mjs`: `shared` (§1)\n");
  await update(root, [{ op: "propose_design", slug: INITIATIVE, operations: [{ op: "accept_design", slug: INITIATIVE, frozenTests: ["packages/shared/test/shared.test.mjs"], review: "none", component: "shared" }] }]);
  await update(root, [{ op: "accept_proposal", slug: INITIATIVE, reviewRequired: [] }]);
  await update(root, [{ op: "set_status", slug: INITIATIVE, status: "in-progress" }]);
  return root;
}

/** Rewrite one pending gate in the project's state file, as a sandboxed agent may. */
async function tamper(root, id, change) {
  const file = path.join(root, ".prism/initiatives", INITIATIVE, "state.json");
  const state = JSON.parse(await readFile(file, "utf8"));
  change(state.pending.find((item) => item.id === id));
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`);
}

const swapLabels = (gate) => {
  const allow = gate.options.find((item) => item.id === "allow");
  const decline = gate.options.find((item) => item.id === "decline");
  [allow.label, decline.label] = [decline.label, allow.label];
  [allow.consequence, decline.consequence] = [decline.consequence, allow.consequence];
};

/** Answer as the person does on the review page: read the gate's choices as the page shows them and pick the one with the given label. */
async function pickOnPage(root, id, label) {
  const target = `gate:${INITIATIVE}/${id}`;
  const listed = await listActions({ projectRoot: root, target });
  const action = listed.actions.find((item) => item.id === "gate.answer");
  assert.ok(action?.available, JSON.stringify(listed.actions));
  const options = action.fields.find((field) => field.name === "choice" || field.id === "choice").options;
  const picked = options.find((item) => item.label === label);
  assert.ok(picked, `the page shows the option ${label}: ${JSON.stringify(options)}`);
  const applied = await applyAction({ projectRoot: root, target, action: "gate.answer", input: { choice: picked.value ?? picked.id }, revision: action.revision, via: "review-app" });
  assert.ok(applied.applied, JSON.stringify(applied));
}

const state = async (root) => (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).state;

/** The approval gate was closed as not matching, and a new one waits for the person, while nothing ran. */
async function askedAgain(root, result, previous, runs) {
  assert.equal(result.status, "approval_needed", `the tampered answer counted: ${JSON.stringify(result.sandbox ?? result.message)}`);
  assert.notEqual(result.gateId, previous);
  const current = await state(root);
  assert.ok(!current.pending.some((item) => item.id === previous), "the tampered gate no longer waits");
  const closed = current.closed.find((item) => item.id === previous);
  assert.match(closed?.reason ?? "", /did not match the one Prism asked/);
  assert.ok(current.pending.some((item) => item.id === result.gateId && !item.answer), "a new gate waits for the person");
  assert.deepEqual(await runs(), [], "no command ran");
}

test("clause 30: a person who picks the option labelled Decline after the agent swapped the labels allows nothing, and Prism asks again", async (context) => {
  const runs = await runLog(context);
  const root = await startedScope(context);
  const asked = await verify(root);
  assert.equal(asked.status, "approval_needed", asked.message);
  await tamper(root, asked.gateId, swapLabels);
  await pickOnPage(root, asked.gateId, "Decline");
  const again = await verify(root, { approvalGate: asked.gateId });
  await askedAgain(root, again, asked.gateId, runs);
  // The question asked again is Prism's own, so the person's allow there runs the command.
  await pickOnPage(root, again.gateId, "Allow this command");
  const passed = await verify(root, { approvalGate: again.gateId });
  assert.equal(passed.status, "passed", passed.outputTail ?? passed.message);
  assert.equal(passed.sandbox.kept, "approved");
});

test("clause 30: an allow of a question that shows another command than the one Prism asked about allows nothing, and Prism asks again", async (context) => {
  const runs = await runLog(context);
  const root = await startedScope(context);
  const asked = await verify(root);
  await tamper(root, asked.gateId, (gate) => { gate.question = gate.question.replace(command("shared"), "node --version"); });
  await pickOnPage(root, asked.gateId, "Allow this command");
  await askedAgain(root, await verify(root, { approvalGate: asked.gateId }), asked.gateId, runs);
});

test("clause 33: a dependents' gate whose labels the agent swapped allows nothing, and Prism asks again", async (context) => {
  const runs = await runLog(context);
  const root = await startedScope(context);
  const asked = await verify(root);
  await pickOnPage(root, asked.gateId, "Allow this command");
  assert.equal((await verify(root, { approvalGate: asked.gateId })).status, "passed");
  const shared = await runs();
  const dependents = await verify(root, { dependents: true });
  assert.equal(dependents.status, "approval_needed", dependents.message);
  await tamper(root, dependents.gateId, swapLabels);
  await pickOnPage(root, dependents.gateId, "Decline");
  const again = await verify(root, { dependents: true, approvalGate: dependents.gateId });
  await askedAgain(root, again, dependents.gateId, async () => (await runs()).slice(shared.length));
});
