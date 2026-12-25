import { defer } from "./fixtures/teardown.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Requirements: docs/requirements/review-loop-decisions.md §4, §5; docs/requirements/gate-resolution.md §12, §13.
// Only the person's recorded choice of continue-review allows a review wave past the limit: an agent's closing of the review loop gate
// without an answer, or the person's withdrawal of it, carries no choice and allows none, so an agent cannot decide it by itself.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-loop-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
delete process.env.CLAUDE_CODE_REMOTE_SESSION_ID;
delete process.env.PRISM_REVIEW_APP_REACHABLE;
delete process.env.PRISM_LAUNCH;
const { getInitiative, updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
const { verifySlice } = await import("../../dist/server/workflow/verification.mjs");
const { getReview, updateReview } = await import("../../dist/server/review/review-ledger.mjs");
const { answerUserGate, readCoordinationState, updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");
test.after(() => rm(privateData, { recursive: true, force: true }));

const INITIATIVE = "reports";
const coordinator = { id: "orchestrator", role: "coordinator" };
const delivery = { id: "Develop download", role: "delivery" };
const reviewerOf = (wave) => ({ id: `Review ${wave}`, role: "reviewer" });
const lanes = (wave) => [{ id: "correctness", reviewer: `Review ${wave}`, coverage: ["."] }];
const findingId = (local) => `implementation-review/correctness/${local}`;
const CONSEQUENCES = {
  "continue-review": ["Continue the review", "Prism allows one more review wave with fresh reviewers after the implementer fixes the open findings."],
  "return-to-design": ["Return the slice to design", "The slice is blocked, and design revises its contract with every unresolved finding as a defect."],
  "accept-deferred": ["Accept with deferred low findings", "The review wave is accepted, and each low finding stays on record as deferred with a follow-up in the project's tracker."]
};
const options = (...ids) => ids.map((id) => ({ id, label: CONSEQUENCES[id][0], consequence: CONSEQUENCES[id][1] }));

// A project whose root slice requires review and has passed verification.
async function verified(context) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-loop-")));
  defer(context, () => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await mkdir(path.join(root, "test"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.md"), `## Paths\n- Plans: docs/plans\n\n## Stack\n- Test command: ${process.execPath} check.mjs\n`);
  await writeFile(path.join(root, "check.mjs"), "process.exit(0);\n");
  await writeFile(path.join(root, "test", "acceptance.test.mjs"), "// frozen acceptance test\n");
  await writeFile(path.join(root, "source.mjs"), "export const value = 1;\n");
  execFileSync("git", ["init", "-q"], { cwd: root });
  await updateInitiative({ projectRoot: root, initiative: INITIATIVE, expectedRevision: null, operations: [{ op: "create", slug: INITIATIVE, title: "Signed reports", requirements: ["req.md#R1"] }] });
  const current = await getInitiative({ projectRoot: root, initiative: INITIATIVE });
  await updateInitiative({ projectRoot: root, initiative: INITIATIVE, expectedRevision: current.revision, operations: [{ op: "set_status", slug: INITIATIVE, status: "in-progress" }, { op: "accept_design", slug: INITIATIVE, frozenTests: ["test/acceptance.test.mjs"], review: "required" }] });
  const slice = { projectRoot: root, initiative: INITIATIVE, slice: INITIATIVE };
  const asked = await verifySlice(slice);
  assert.equal(asked.status, "approval_needed");
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: asked.gateId, choice: "allow" });
  assert.equal((await verifySlice({ ...slice, approvalGate: asked.gateId })).status, "passed");
  const review = async (actor, operations, extra = {}) => updateReview({ ...slice, expectedRevision: (await getReview(slice)).revision, actor, operations, ...extra });
  // One wave: its reviewer verifies the findings named in verify, opens the findings given, and submits the lane; fix names findings the implementer then fixes.
  const wave = async (id, { open = [], verify = [], fix = [], status = open.length ? "FINDINGS" : "CLEAN", extra = {} } = {}) => {
    await review(coordinator, [{ op: "start_wave", id, mode: "implementation-review", lanes: lanes(id), ...extra }], id === "w1" ? { delivery: delivery.id } : {});
    await review(reviewerOf(id), [
      ...verify.map((local) => ({ op: "set_finding_status", id: findingId(local), status: "VERIFIED", evidence: "Checked." })),
      ...open.map((finding) => ({ op: "open_finding", lane: "correctness", affectedPath: "source.mjs", evidence: "Seen in the diff.", conditionToClose: "The case is handled.", ...finding })),
      { op: "submit_lane", lane: "correctness", status }
    ]);
    if (fix.length) await review(delivery, fix.map((local) => ({ op: "set_finding_status", id: findingId(local), status: "FIXED", evidence: "Fixed." })));
  };
  return { root, slice, review, wave };
}

const state = async (root) => (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).state;
const loopGates = async (root) => ((await state(root))?.pending ?? []).filter((gate) => gate.kind === "decision" && (gate.options ?? []).some((option) => option.id === "continue-review"));
const answer = (root, id, choice) => answerUserGate({ projectRoot: root, initiative: INITIATIVE, id, choice });

// The refusal at the limit, returning the error after checking clause 12's shape.
async function limitRefusal(review, id = "w3", waves = 2) {
  let refusal;
  await assert.rejects(review(coordinator, [{ op: "start_wave", id, mode: "implementation-review", lanes: lanes(id) }]), (error) => {
    refusal = error;
    return true;
  });
  assert.equal(refusal.code, "gate_blocked", refusal.message);
  assert.equal(refusal.problems.length, 1);
  assert.equal(refusal.problems[0].code, "review_loop_limit");
  assert.equal(refusal.problems[0].waves, waves);
  assert.ok(/^gate-[0-9a-f]{8,32}$/.test(refusal.problems[0].gate ?? ""), `the refusal names the review loop gate: ${JSON.stringify(refusal.problems)}`);
  return refusal;
}

const M1 = { localId: "M1", title: "Retry count is off by one", severity: "medium" };
const H1 = { localId: "H1", title: "Signature is not checked", severity: "high" };

const resolve = async (root, operation) => {
  const current = await readCoordinationState({ projectRoot: root, initiative: INITIATIVE });
  return updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: current.revision, changes: { gateOperations: [{ op: "resolve", ...operation }] } });
};
const startThird = (review, gate) => review(coordinator, [{ op: "start_wave", id: "w3", mode: "implementation-review", lanes: lanes("w3"), afterGate: gate }]);

test("an agent's closing of the review loop gate without an answer allows no further wave", async (context) => {
  const { root, review, wave } = await verified(context);
  await wave("w1", { open: [H1], fix: ["H1"] });
  await wave("w2", { verify: ["H1"], open: [M1] });
  const gate = (await limitRefusal(review)).problems[0].gate;
  await assert.rejects(resolve(root, { id: gate, choice: "continue-review", reason: "The user wants another wave." }), (error) => error.code === "quote_required");
  await resolve(root, { id: gate, reason: "The question no longer applies." });
  await assert.rejects(startThird(review, gate), (error) => error.code === "gate_blocked" && /that the user answered/.test(error.message));
  assert.ok((await getReview({ projectRoot: root, initiative: INITIATIVE, slice: INITIATIVE, section: "waves" })).entries.every((item) => item.id !== "w3"), "no third wave started");
});

test("the person's quoted continue-review, where no review app is reachable, allows the next wave", async (context) => {
  const { root, review, wave } = await verified(context);
  await wave("w1", { open: [H1], fix: ["H1"] });
  await wave("w2", { verify: ["H1"], open: [M1] });
  const gate = (await limitRefusal(review)).problems[0].gate;
  process.env.PRISM_REVIEW_APP_REACHABLE = "no";
  try {
    await resolve(root, { id: gate, choice: "continue-review", quote: "Run one more review." });
  } finally {
    delete process.env.PRISM_REVIEW_APP_REACHABLE;
  }
  await startThird(review, gate);
  assert.ok((await getReview({ projectRoot: root, initiative: INITIATIVE, slice: INITIATIVE, section: "waves" })).entries.some((item) => item.id === "w3"));
});
