import assert from "node:assert/strict";
import test from "node:test";
import { DECISION_ASK, INITIATIVE, arrive, ask, change, coordination, readJson, refusal, resolutionPath, resolutionProject, result, withdraw } from "./fixtures/gate-resolutions.mjs";

// Requirements: docs/requirements/gate-resolution.md §5, §18, §19, §25.
// When a gate was asked names the asking whose record alone holds its resolution, and its kind decides which resolvers may end it,
// so an agent's pending replacement cannot change them, and neither an agent's closing nor the person's withdrawal reads as another asking's resolution.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const FUTURE = "2099-01-01T00:00:00.000Z";
const WITHDRAWN = "The person withdrew this question without an answer.";

/** Replaces the pending list with the gate's fields changed, as an agent's update can send it. */
async function replaced(server, id, fields) {
  const read = await coordination(server);
  return change(server, { pending: read.state.pending.map((gate) => (gate.id === id ? { ...gate, ...fields } : gate)) });
}

test("a pending replacement that changes when an unanswered gate was asked, or its kind, is refused and writes nothing", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const before = await coordination(server);
  for (const [field, value] of [["askedAt", FUTURE], ["kind", "assistance"]]) {
    const refused = refusal(await replaced(server, id, { [field]: value }));
    assert.equal(refused.code, "invalid_changes", JSON.stringify(refused));
    assert.equal(refused.field, field);
    assert.match(refused.message, new RegExp(`${id} keeps the ${field}`));
  }
  const after = await coordination(server);
  assert.equal(after.revision, before.revision, "nothing was written");
  assert.deepEqual(after.state.pending, before.state.pending);
  assert.equal(readJson(resolutionPath(root, id)), null);
  // The same gate with its fields unchanged, or only reworded, is still accepted.
  result(await replaced(server, id, { context: "Two scripts still read the old layout; one moves next week." }));
});

test("an agent cannot move a gate's asking later and then close it so that its closing reads as a quoted answer", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  assert.equal(refusal(await replaced(server, id, { askedAt: FUTURE })).code, "invalid_changes");
  assert.equal(refusal(await change(server, { gateOperations: [{ op: "resolve", id, reason: "I decided myself.", choice: "drop" }] })).code, "quote_required");
  const closed = result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "I decided myself." }] }));
  const record = readJson(resolutionPath(root, id));
  assert.equal(record.resolver, "agent");
  assert.equal(closed.resolutions[id].resolver, "agent");
  const read = (await coordination(server)).resolutions[id];
  assert.equal(read.resolver, "agent", JSON.stringify(read));
  assert.equal(read.recorded, true);
});

test("an agent can neither move a gate's asking nor close it with the withdrawal reason, and its own closing reads as an agent's", { skip: posixOnly }, async (t) => {
  const { server } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  assert.equal(refusal(await replaced(server, id, { askedAt: FUTURE })).code, "invalid_changes");
  assert.equal(refusal(await change(server, { gateOperations: [{ op: "resolve", id, reason: WITHDRAWN }] })).code, "invalid_changes");
  result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
  const read = (await coordination(server)).resolutions[id];
  assert.equal(read.resolver, "agent", JSON.stringify(read));
  assert.equal(read.outcome, "closed");
});

test("the person's withdrawal of a gate whose id holds an earlier asking's review app answer reads as the withdrawal", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  const earlierAsking = "2026-01-01T00:00:00.000Z";
  const earlier = { schemaVersion: 1, gate: id, askedAt: earlierAsking, target: `gate:${INITIATIVE}/${id}`, kind: "decision", outcome: "answered", choice: "drop", note: null, resolver: "review-app",
    evidence: { entry: "a".repeat(32), by: null }, strength: "recorder-word", identity: null, recordedBy: { machine: "other", harness: null, checkout: null }, at: "2026-01-01T00:05:00.000Z" };
  await arrive(resolutionPath(root, id, { askedAt: earlierAsking }), earlier);
  assert.equal(refusal(await replaced(server, id, { askedAt: FUTURE })).code, "invalid_changes");
  assert.equal((await withdraw(review, id)).status, 200);
  const read = (await coordination(server)).resolutions[id];
  assert.equal(read.resolver, "review-app", JSON.stringify(read));
  assert.equal(read.outcome, "closed", "the person's withdrawal reads as a withdrawal");
  assert.equal(read.choice, null);
  assert.equal(read.recorded, true, "the withdrawal recorded its own asking's resolution");
  assert.deepEqual(readJson(resolutionPath(root, id, { askedAt: earlierAsking })), earlier, "the earlier asking's record stays as it was");
});

test("an ask in the same update still opens a gate of its own kind and time", { skip: posixOnly }, async (t) => {
  const { server } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const read = await coordination(server);
  const value = result(await change(server, { pending: read.state.pending, gateOperations: [DECISION_ASK] }));
  assert.equal(value.openedGates.length, 1);
  assert.equal((await coordination(server)).state.pending.find((gate) => gate.id === id).askedAt, read.state.pending.find((gate) => gate.id === id).askedAt);
});
