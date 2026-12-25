import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { DECISION_ASK, INITIATIVE, answer, arrive, ask, askedAtOf, card, change, coordination, earlierResolutionPath, readJson, refusal, resolutionPath, resolutionProject, result } from "./fixtures/gate-resolutions.mjs";
import { settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/gate-resolution.md §5, §9, §26.
// An agent's tool calls must not produce a review app resolution for a question the person never answered:
// a gate that reuses the id of a question that already ended is refused, and an agent's closing never reads as the person's withdrawal.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const WITHDRAWN_REASON = "The person withdrew this question without an answer.";

// Closes a gate with the withdrawal reason as an agent of an earlier release could, before Prism refused that reason in an agent's resolve.
async function closedByEarlierRelease(server, root, id) {
  const own = "No longer applies.";
  result(await change(server, { gateOperations: [{ op: "resolve", id, reason: own }] }));
  for (const file of [path.join(root, ".prism", "initiatives", INITIATIVE, "state.json"), resolutionPath(root, id)]) {
    const text = readFileSync(file, "utf8");
    assert.ok(text.includes(own), `${file} holds the agent's reason`);
    writeFileSync(file, text.replaceAll(own, WITHDRAWN_REASON));
  }
}

test("a pending list that re-adds a gate under an answered gate's id is refused and changes no record", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  assert.equal((await answer(review, id, "drop")).status, 200);
  result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "Acted on the answer." }] }));
  const recorded = readJson(resolutionPath(root, id));
  const before = await coordination(server);
  const { op: _, ...asked } = DECISION_ASK;
  const reused = { ...asked, id, question: "Delete the production database?", askedAt: new Date().toISOString() };
  const refused = refusal(await change(server, { pending: [reused] }));
  assert.equal(refused.code, "invalid_changes", refused.message);
  assert.match(refused.message, new RegExp(`${id} belongs to a question that already ended`));
  const after = await coordination(server);
  assert.equal(after.revision, before.revision, "the state stays as it was");
  assert.ok(!after.state.pending.some((gate) => gate.id === id), "no gate takes the ended gate's id");
  assert.deepEqual(readJson(resolutionPath(root, id)), recorded, "the earlier resolution stays as it was");
});

test("one update that re-adds an answered gate's id and resolves it at once is refused and changes no record", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  assert.equal((await answer(review, id, "drop")).status, 200);
  result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "Acted on the answer." }] }));
  const recorded = readJson(resolutionPath(root, id));
  assert.equal(recorded.resolver, "review-app");
  const before = await coordination(server);
  const { op: _, ...asked } = DECISION_ASK;
  const reused = { ...asked, id, question: "Delete the production database?", askedAt: new Date().toISOString() };
  const refused = refusal(await change(server, { pending: [...before.state.pending, reused], gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
  assert.equal(refused.code, "invalid_changes", refused.message);
  const after = await coordination(server);
  assert.equal(after.revision, before.revision, "the state stays as it was");
  assert.equal(after.state.closed.filter((gate) => gate.id === id).length, 1, "only the answered question closed under the id");
  assert.deepEqual(readJson(resolutionPath(root, id)), recorded, "the earlier resolution stays as it was");
});

test("an agent cannot close a pending gate whose own asking already has a resolution record, and the unanswered gate reports none", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  // A record of the pending gate's own asking, as a store sync could bring it before the gate's answer.
  const earlier = { schemaVersion: 1, gate: id, askedAt: askedAtOf(root, id), target: `gate:${INITIATIVE}/${id}`, kind: "decision", outcome: "answered", choice: "drop", note: null, resolver: "review-app",
    evidence: { entry: "a".repeat(32), by: null }, strength: "recorder-word", identity: null, recordedBy: { machine: null, harness: null, checkout: null }, at: new Date().toISOString() };
  await arrive(resolutionPath(root, id), earlier);
  const before = await coordination(server);
  assert.equal(before.resolutions[id], undefined, "an unanswered pending gate has no resolution");
  assert.ok(before.gateKinds[id], "the pending gate still reports its kind");
  const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
  assert.equal(refused.code, "invalid_changes", refused.message);
  const after = await coordination(server);
  assert.equal(after.revision, before.revision, "the state stays as it was");
  assert.ok(after.state.pending.some((gate) => gate.id === id), "the gate stays pending");
  assert.deepEqual(readJson(resolutionPath(root, id)), earlier, "the record stays as it was");
});

test("a gate id that only a resolution record names, after the closed list let go of it, is refused too", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const askedAt = askedAtOf(root, id);
  result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
  // Twenty later closings push the gate out of the closed list, while its resolution record stays.
  for (let index = 0; index < 20; index += 1) {
    const later = await ask(server);
    result(await change(server, { gateOperations: [{ op: "resolve", id: later, reason: "No longer applies." }] }));
  }
  const read = await coordination(server);
  assert.ok(!read.state.closed.some((gate) => gate.id === id), "the closed list no longer holds the gate");
  assert.ok(existsSync(resolutionPath(root, id, { askedAt })));
  const { op: _, ...asked } = DECISION_ASK;
  const refused = refusal(await change(server, { pending: [...read.state.pending, { ...asked, id, askedAt: new Date().toISOString() }] }));
  assert.equal(refused.code, "invalid_changes", refused.message);
});

test("a gate id that only a record without an asking names, as an earlier build wrote it, is refused too", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = "gate-00c0ffee";
  const earlier = { schemaVersion: 1, gate: id, target: `gate:${INITIATIVE}/${id}`, kind: "decision", outcome: "closed", choice: null, note: null, resolver: "agent",
    evidence: { reason: null }, strength: "recorder-word", identity: null, recordedBy: { machine: null, harness: null, checkout: null }, at: "2026-01-01T00:00:00.000Z" };
  await arrive(earlierResolutionPath(root, id), earlier);
  await ask(server);
  const read = await coordination(server);
  const { op: _, ...asked } = DECISION_ASK;
  const refused = refusal(await change(server, { pending: [...read.state.pending, { ...asked, id, askedAt: new Date().toISOString() }] }));
  assert.equal(refused.code, "invalid_changes", refused.message);
  assert.equal(refused.gate, id);
  assert.deepEqual(readJson(earlierResolutionPath(root, id)), earlier, "the record stays as it was");
});

test("an agent's resolve or decide with the withdrawal reason is refused, for an answered gate and an unanswered one", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const answered = await ask(server);
  assert.equal((await answer(review, answered, "drop")).status, 200);
  const unanswered = await ask(server, { ...DECISION_ASK, question: "Drop the old import path?" });
  const before = await coordination(server);
  const { op: _, ...decision } = DECISION_ASK;
  const operations = [answered, unanswered].flatMap((id) => [WITHDRAWN_REASON, `  ${WITHDRAWN_REASON} `].map((reason) => ({ op: "resolve", id, reason })));
  for (const operation of operations) {
    const refused = refusal(await change(server, { gateOperations: [operation] }));
    assert.equal(refused.code, "invalid_changes", refused.message);
    assert.match(refused.message, /the reason Prism records when the person withdraws a question/);
  }
  const { updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");
  const full = result(await change(server, { settings: { autonomy: "full" } }));
  await assert.rejects(updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: full.revision, changes: { gateOperations: [{ op: "decide", ...decision, choice: "drop", reason: WITHDRAWN_REASON }] } }),
    (error) => error.code === "invalid_changes" && /when the person withdraws a question/.test(error.message));
  const after = await coordination(server);
  assert.deepEqual(after.state.pending, before.state.pending, "both gates stay pending as they were");
  assert.deepEqual(after.state.closed ?? [], before.state.closed ?? [], "nothing closed");
});

test("an earlier release's agent closing with the withdrawal reason reads as the agent's closing, also without its record", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  await closedByEarlierRelease(server, root, id);
  assert.equal((await coordination(server)).resolutions[id]?.resolver, "agent");
  // Without its record, the closing reads derived, and with no gate.withdraw history entry behind it, it reads as an agent's.
  rmSync(resolutionPath(root, id));
  const derived = (await coordination(server)).resolutions[id];
  assert.equal(derived?.resolver, "agent", JSON.stringify(derived?.words));
  assert.equal(derived?.recorded, false);
});

test("an agent's closing whose resolution cannot be recorded fails the update and leaves the gate pending", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const before = await coordination(server);
  // A file where the gate's resolutions folder belongs makes every resolution write for it fail.
  const folder = path.dirname(resolutionPath(root, id));
  mkdirSync(path.dirname(folder), { recursive: true });
  writeFileSync(folder, "");
  const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
  assert.equal(refused.code, "resolution_not_recorded", refused.message);
  const after = await coordination(server);
  assert.equal(after.revision, before.revision, "the state stays as it was");
  assert.ok(after.state.pending.some((gate) => gate.id === id), "the gate stays pending");
  assert.equal(after.resolutions[id], undefined);
});

test("a wait on a gate that an earlier release's agent closed with the withdrawal reason does not report the person's withdrawal", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  const waiting = server.call("wait_for_user_gate", { initiative: INITIATIVE, gateId: id, maxWaitMinutes: 1 });
  await settled(async () => (await card(review, id))?.asker?.state, "waiting");
  // The closing arrives in one write while the wait holds the gate, as a store sync would bring it.
  const file = path.join(root, ".prism", "initiatives", INITIATIVE, "state.json");
  const { pending: [gate], ...rest } = readJson(file);
  await arrive(file, { ...rest, pending: [], closed: [{ ...gate, closedAt: new Date().toISOString(), reason: WITHDRAWN_REASON }] });
  const waited = await waiting;
  const value = result(waited);
  assert.equal(value.status, "resolved", JSON.stringify(value));
  const text = waited.result.content.map((entry) => entry.text ?? "").join("\n");
  assert.doesNotMatch(text, /The person withdrew/);
});
