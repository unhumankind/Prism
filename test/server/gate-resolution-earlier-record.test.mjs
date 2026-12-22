import assert from "node:assert/strict";
import test from "node:test";
import { DECISION_ASK, INITIATIVE, answer, arrive, ask, change, coordination, earlierResolutionPath, readJson, refusal, resolutionPath, resolutionProject, result, withdraw } from "./fixtures/gate-resolutions.mjs";

// Requirements: docs/requirements/gate-resolution.md §5, §18, §19, §25.
// A resolution record of an earlier asking under a pending gate's id, or one an earlier build wrote without its asking, as a store sync can bring them, is not the current asking's:
// the person's answer and an agent's closing of the current asking read as their own, and the earlier records stay exactly as they were.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const EARLIER_AT = "2026-01-01T00:00:00.000Z";

const earlierRecord = (id, fields) => ({
  schemaVersion: 1, gate: id, askedAt: EARLIER_AT, target: `gate:${INITIATIVE}/${id}`, kind: "decision", outcome: "closed", choice: null, note: null, resolver: "agent",
  evidence: { reason: "An earlier asking." }, strength: "recorder-word", identity: null, recordedBy: { machine: "other", harness: null, checkout: null }, at: EARLIER_AT, ...fields
});
// The same record as an earlier build wrote it, under the gate's id without its asking.
const withoutAsking = ({ askedAt: _, ...record }) => record;
const earlierPath = (root, id) => resolutionPath(root, id, { askedAt: EARLIER_AT });

/** Lays an earlier asking's record and the same record without an asking beside a gate, as a store sync could bring them. */
async function earlierRecords(root, id, fields) {
  const earlier = earlierRecord(id, fields);
  await arrive(earlierPath(root, id), earlier);
  await arrive(earlierResolutionPath(root, id), withoutAsking(earlier));
  return earlier;
}

/** Both earlier records stay exactly as they arrived. */
function unchanged(root, id, earlier) {
  assert.deepEqual(readJson(earlierPath(root, id)), earlier, "the earlier asking's record stays as it was");
  assert.deepEqual(readJson(earlierResolutionPath(root, id)), withoutAsking(earlier), "the record without an asking stays as it was");
}

test("the person's review app answer to a gate whose id holds an earlier agent closing reads as the review app's", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  const earlier = await earlierRecords(root, id);
  assert.equal((await answer(review, id, "keep")).status, 200);
  const read = await coordination(server);
  const resolution = read.resolutions[id];
  assert.equal(resolution?.resolver, "review-app", JSON.stringify(resolution));
  assert.equal(resolution.outcome, "answered");
  assert.equal(resolution.choice, "keep");
  assert.equal(resolution.recorded, true, "the answer recorded its own asking's resolution");
  assert.equal(readJson(resolutionPath(root, id)).resolver, "review-app");
  unchanged(root, id, earlier);
});

test("the person's answer to a gate whose id holds an earlier review app answer reads with its own choice", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  const earlier = await earlierRecords(root, id, { outcome: "answered", choice: "drop", resolver: "review-app", evidence: { entry: "a".repeat(32), by: null } });
  assert.equal((await answer(review, id, "keep")).status, 200);
  const resolution = (await coordination(server)).resolutions[id];
  assert.equal(resolution?.resolver, "review-app");
  assert.equal(resolution.choice, "keep", "the current answer's choice, not the earlier one's");
  unchanged(root, id, earlier);
});

test("an agent closes an unanswered gate whose id holds an earlier asking's agent closing, and the closing reads as its own", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const earlier = await earlierRecords(root, id);
  const closed = result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
  assert.equal(closed.resolutions[id]?.resolver, "agent", JSON.stringify(closed.resolutions[id]));
  assert.equal(closed.resolutions[id].evidence.reason, "No longer applies.");
  const read = await coordination(server);
  assert.ok(!read.state.pending.some((gate) => gate.id === id), "the gate is closed");
  assert.equal(read.resolutions[id]?.evidence.reason, "No longer applies.", "the closing reads as its own, not the earlier asking's");
  unchanged(root, id, earlier);
});

test("an agent's closing of a gate whose id holds an earlier asking's review app answer reads as the agent's closing, never as the person's answer", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const earlier = await earlierRecords(root, id, { outcome: "answered", choice: "drop", resolver: "review-app", evidence: { entry: "a".repeat(32), by: null } });
  const closed = result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
  for (const resolution of [closed.resolutions[id], (await coordination(server)).resolutions[id]]) {
    assert.deepEqual([resolution?.resolver, resolution?.outcome, resolution?.choice, resolution?.recorded], ["agent", "closed", null, true], JSON.stringify(resolution));
  }
  unchanged(root, id, earlier);
});

test("the person's withdrawal of a gate whose id holds an earlier asking's review app answer reads as the withdrawal", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  const earlier = await earlierRecords(root, id, { outcome: "answered", choice: "drop", resolver: "review-app", evidence: { entry: "a".repeat(32), by: null } });
  assert.equal((await withdraw(review, id)).status, 200);
  const resolution = (await coordination(server)).resolutions[id];
  assert.equal(resolution?.resolver, "review-app");
  assert.equal(resolution.outcome, "closed", "the person's withdrawal, not the earlier answer");
  assert.equal(resolution.choice, null);
  unchanged(root, id, earlier);
});

test("an agent still cannot re-add an answered or withdrawn gate's id, nor inherit the person's resolution", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const { op: _, ...asked } = DECISION_ASK;
  const answered = await ask(server);
  assert.equal((await answer(review, answered, "drop")).status, 200);
  result(await change(server, { gateOperations: [{ op: "resolve", id: answered, reason: "Acted on the answer." }] }));
  const withdrawn = await ask(server);
  assert.equal((await withdraw(review, withdrawn)).status, 200);
  for (const id of [answered, withdrawn]) {
    const recorded = readJson(resolutionPath(root, id));
    assert.equal(recorded.resolver, "review-app");
    const before = await coordination(server);
    const reused = { ...asked, id, question: "Delete the production database?", askedAt: new Date().toISOString() };
    const refused = refusal(await change(server, { pending: [...before.state.pending, reused], gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
    assert.equal(refused.code, "invalid_changes", refused.message);
    const after = await coordination(server);
    assert.equal(after.revision, before.revision, "the state stays as it was");
    assert.equal(after.resolutions[id]?.resolver, "review-app");
    assert.deepEqual(readJson(resolutionPath(root, id)), recorded, "the person's resolution stays as it was");
  }
});
