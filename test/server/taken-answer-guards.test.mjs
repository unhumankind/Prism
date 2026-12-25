import assert from "node:assert/strict";
import fs, { readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test from "node:test";
import { CLAUDE_CLIENT, CLAUDE_SESSION, INITIATIVE, MACHINE, actionOf, apply, askGate, askerFixture, askerServer, answer, card, listing, result } from "./fixtures/gate-askers.mjs";
import { ACCOUNT, CLOUD_ENV, IN_CLOUD, answerNow, askedGate, continuationRecord, posixOnly, target } from "./fixtures/answer-continues.mjs";
import { computers, continuationFile, goesTo, machineOf, otherComputer } from "./fixtures/answer-targets.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/late-gate-answers.md §52, §53, §54.
// Contract: docs/plans/answer-continues-work/answer-taken/slice.md clauses 7, 10, and 11.
// Once a session took an answer, nothing continues the work for it again, its card tells the person no way to reach the session,
// and an agent's change made at the revision it read before the take still applies.

const TAKEN_REASON = "Prism closed this question when a session took its answer.";
const REACH = "Prism cannot reach this session, because no wait holds the question. Send any message in that Claude Code session, and it reads the answer.";
const stateFile = (root) => path.join(root, ".prism", "initiatives", INITIATIVE, "state.json");
const ASK = { op: "ask", kind: "decision", question: "Ship the new export layout?", context: "The scripts moved.", artifacts: [], options: [{ id: "yes", label: "Yes", consequence: "Ship it." }, { id: "no", label: "No", consequence: "Hold it." }], recommended: { option: "yes", reason: "The scripts moved." } };

// A take that a session on another machine recorded, as a store sync brings it here: the asker record holds the take and the gate is closed.
async function takeElsewhere(root, id) {
  const { takeGate } = await import("../../dist/server/workflow/gate-askers.mjs");
  const { closeTakenGate } = await import("../../dist/server/workflow/state.mjs");
  const { take } = await takeGate(root, { initiative: INITIATIVE, gate: id }, { harness: "Claude Code", machine: "studio", machineId: null, checkout: "prism/main", cloud: null, launched: false, via: "hook", continuation: null });
  assert.equal(await closeTakenGate(root, INITIATIVE, id, take.at), true);
}

test("clause 10: a targeted continuation of an answer that a session already took starts nothing and leaves its record as it is", { skip: posixOnly, timeout: 120000 }, async (t) => {
  // A cloud session asks, and the person's phone answers it to this computer, which then wakes the cloud session.
  const { s, id } = await askedGate(t, { env: CLOUD_ENV });
  const here = await settled(() => machineOf(s.app), Boolean);
  await settled(() => computers(s.root)[here], Boolean);
  const phone = await otherComputer(t, { env: { ...IN_CLOUD, CLAUDE_CODE_ACCOUNT_UUID: ACCOUNT } });
  await phone.answer(s.root, target(id), { choice: "drop", goesTo: goesTo("wake", here) });
  assert.equal(continuationRecord(s.root, id)?.state, "pending", "the answer waits for this computer");
  await takeElsewhere(s.root, id);
  const before = readFileSync(continuationFile(s.root, id), "utf8");

  const { continueTargeted } = await import("../../dist/server/workflow/actions.mjs");
  const continued = await continueTargeted({ projectRoot: s.root, reference: target(id), env: process.env });
  assert.equal(continued, null);
  await pause(500, "a taken answer must start nothing, which no event signals");
  assert.deepEqual([s.wakes(), s.runs()], [[], []], "no wake is sent and no session starts");
  assert.equal(readFileSync(continuationFile(s.root, id), "utf8"), before, "the continuation record stays as it was");
});

test("clause 11: a taken answer's card tells the person no way to reach the open session, while an untaken one still does", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const taken = await askGate(server);
  const untaken = await askGate(server, { question: "Drop the old import path?" });
  const review = await s.page();
  await settled(async () => (await card(review, taken))?.asker, Boolean);
  const waiting = server.start("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [taken] });
  await settled(async () => (await card(review, taken))?.asker?.state, "waiting");
  assert.equal((await answer(review, taken, "keep")).status, 200);
  assert.equal((await waiting.done).result.structuredContent.status, "answered");
  assert.equal((await answer(review, untaken, "drop")).status, 200);
  // The session that asked both is still open, and no wait holds either question.
  await s.setAgentsOpen([CLAUDE_SESSION]);

  const took = await settled(async () => card(review, taken), (item) => item?.asker?.state === "open" && item?.taken?.known === true);
  assert.deepEqual([took.taken.harness, took.taken.machine, took.taken.via], ["Claude Code", MACHINE, "wait"]);
  assert.equal(took.asker.reach, null, "the session already has the answer, so the card asks the person to send it nothing");
  const open = await settled(async () => card(review, untaken), (item) => item?.asker?.state === "open");
  assert.equal(open.taken, null);
  assert.equal(open.asker.reach, REACH, "an untaken answer still tells the person how the open session reads it");
});

test("clause 7: a resolve of a taken gate made at the revision read before the take applies the change's other operations", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const first = await askGate(server);
  const second = await askGate(server, { question: "Drop the old import path?" });
  const stale = result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision;
  // Two takes close both gates, the later-asked one first, as two sessions might.
  await takeElsewhere(s.root, second);
  await takeElsewhere(s.root, first);
  assert.notEqual(result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision, stale, "the takes moved the revision");

  const changed = result(await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: stale, changes: { gateOperations: [{ op: "resolve", id: first, reason: "Acted on the answer." }, ASK] } }));
  assert.deepEqual(changed.alreadyClosed.map((gate) => gate.id), [first]);
  assert.equal(changed.openedGates.length, 1, "the other operation of the change applies");
  const state = JSON.parse(readFileSync(stateFile(s.root), "utf8"));
  assert.deepEqual(state.pending.map((gate) => gate.id), [changed.openedGates[0].id]);
  assert.deepEqual(state.closed.filter((gate) => gate.reason === TAKEN_REASON).map((gate) => gate.id), [second, first], "both takes' closings stay");
});

test("clause 7: a change made at a revision that another write than a take has since replaced still conflicts", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server);
  const stale = result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision;
  await takeElsewhere(s.root, id);
  // Another agent's write lands after the take.
  await askGate(server, { question: "Drop the old import path?" });
  const bytes = readFileSync(stateFile(s.root), "utf8");
  const refused = await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: stale, changes: { gateOperations: [{ op: "resolve", id, reason: "Acted on the answer." }, ASK] } });
  assert.throws(() => result(refused), /revision/i, "a change since that is not a take keeps the revision conflict");
  assert.equal(readFileSync(stateFile(s.root), "utf8"), bytes, "the state record is not written");
});

// Closes the gates with reasons, as an agent does, so the closed list holds them.
async function closeGates(root, count) {
  const { readCoordinationState, updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");
  const ask = (index) => ({ ...ASK, question: `Earlier question ${index}?` });
  const asked = await updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).revision, changes: { gateOperations: Array.from({ length: count }, (_, index) => ask(index)) } });
  const ids = asked.openedGates.map((gate) => gate.id);
  await updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: asked.revision, changes: { gateOperations: ids.map((id) => ({ op: "resolve", id, reason: "Settled in the conversation." })) } });
}

test("clause 7: a change made before a take still applies once the closed list is at its bound, after many takes", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  await closeGates(s.root, 20);
  const ids = [];
  for (let index = 0; index < 8; index += 1) ids.push(await askGate(server, { question: `Question ${index}?` }));
  const stale = result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision;
  // Each take trims the oldest closed gate, so the state before the takes cannot be rebuilt from the state after them.
  for (const id of ids) await takeElsewhere(s.root, id);
  assert.equal(JSON.parse(readFileSync(stateFile(s.root), "utf8")).closed.length, 20);

  const changed = result(await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: stale, changes: { gateOperations: [{ op: "resolve", id: ids[0], reason: "Acted on the answer." }, ASK] } }));
  assert.deepEqual(changed.alreadyClosed.map((gate) => gate.id), [ids[0]]);
  assert.equal(changed.openedGates.length, 1, "the other operation of the change applies");
  assert.equal("takeClosings" in changed.state, false, "the record of take closings is Prism's own and is not shown");
  assert.equal("takeClosings" in JSON.parse(readFileSync(stateFile(s.root), "utf8")), false, "a write other than a take clears the record");
});

test("clause 7: a change that resolves no taken gate, made at a revision that only take closings moved past, applies", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server);
  const stale = result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision;
  await takeElsewhere(s.root, id);
  const changed = result(await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: stale, changes: { next: ["Draft the export notes."], gateOperations: [ASK] } }));
  assert.deepEqual(changed.state.next, ["Draft the export notes."]);
  assert.equal(changed.openedGates.length, 1, "a new question asked at the read revision opens");
  const state = JSON.parse(readFileSync(stateFile(s.root), "utf8"));
  assert.deepEqual(state.closed.filter((gate) => gate.reason === TAKEN_REASON).map((gate) => gate.id), [id], "the take's closing stays");
  assert.equal("takeClosings" in state, false, "a write other than a take clears the record");
  const replaced = await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: stale, changes: { next: ["Another step."] } });
  assert.throws(() => result(replaced), /revision/i, "the write since that was not a take keeps the revision conflict");
});

test("clause 7: a continuation session's write at the revision its own read returned applies after the read took the answer", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, id, review } = await askedGate(t);
  const answered = await answerNow(review, id);
  assert.equal(answered.status, 200, answered.text);
  assert.equal(answered.json.continuation.kind, "resume");
  const resumed = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION, PRISM_LAUNCH: answered.json.continuation.launch } });
  const read = result(await resumed.call("get_coordination_state", { initiative: INITIATIVE }));
  assert.ok(read.state.pending.find((gate) => gate.id === id)?.answer, "the read shows the gate pending with its answer");
  assert.equal(JSON.parse(readFileSync(stateFile(s.root), "utf8")).closed.find((gate) => gate.id === id)?.reason, TAKEN_REASON, "the read took the answer");

  const changed = result(await resumed.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: read.revision, changes: { next: ["Act on the answer."], gateOperations: [ASK] } }));
  assert.deepEqual(changed.state.next, ["Act on the answer."]);
  assert.equal(changed.openedGates.length, 1);
  assert.equal(changed.state.pending.some((gate) => gate.id === id), false, "the taken gate stays closed");
  const replacing = await resumed.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: read.revision, changes: { pending: [] } });
  assert.throws(() => result(replacing), /revision/i, "a change since, and a change that replaces pending, still conflict");
});

test("clause 7: a change that replaces pending at a revision that only take closings moved past still conflicts", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server);
  const stale = result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision;
  await takeElsewhere(s.root, id);
  const bytes = readFileSync(stateFile(s.root), "utf8");
  const refused = await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: stale, changes: { pending: [] } });
  assert.throws(() => result(refused), /revision/i, "a replaced pending list could bring a taken gate back");
  assert.equal(readFileSync(stateFile(s.root), "utf8"), bytes, "the state record is not written");
});

test("clause 7: a stale change still conflicts after another writer kept the record of take closings", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server);
  const stale = result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision;
  await takeElsewhere(s.root, id);
  // An earlier release's write keeps fields it does not manage, so the record of take closings stays beside its change.
  const state = JSON.parse(readFileSync(stateFile(s.root), "utf8"));
  assert.ok(state.takeClosings, "the take recorded the revision it moved past");
  writeFileSync(stateFile(s.root), `${JSON.stringify({ ...state, next: ["Another writer's step."] }, null, 2)}\n`);
  const bytes = readFileSync(stateFile(s.root), "utf8");
  const refused = await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: stale, changes: { gateOperations: [{ op: "resolve", id, reason: "Acted on the answer." }, ASK] } });
  assert.throws(() => result(refused), /revision/i, "another writer's change since the take keeps the revision conflict");
  assert.equal(readFileSync(stateFile(s.root), "utf8"), bytes, "the state record is not written");
  const forged = await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: null, changes: { takeClosings: { from: [stale], state: "0".repeat(64) } } });
  assert.throws(() => result(forged), /takeClosings cannot be changed/);
});

test("clause 2: an agent's resolve cannot write the reason that only a take writes", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server);
  const read = result(await server.call("get_coordination_state", { initiative: INITIATIVE }));
  const bytes = readFileSync(stateFile(s.root), "utf8");
  for (const reason of [TAKEN_REASON, `  ${TAKEN_REASON} `]) {
    const refused = await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: read.revision, changes: { gateOperations: [{ op: "resolve", id, reason }] } });
    assert.throws(() => result(refused), /invalid_changes|reason Prism records when a session takes an answer/);
  }
  assert.equal(readFileSync(stateFile(s.root), "utf8"), bytes, "the state record is not written");
});

// Once armed, the first write of a claim on the gate's continuation record is followed by a take that a store sync brings here at
// that moment: the gate's state closed with the take's reason, as the claim's confirmation would pull it.
let takeOnClaim = null;
const originalRename = fs.promises.rename;
fs.promises.rename = async function (from, to, ...rest) {
  const renamed = await originalRename.call(this, from, to, ...rest);
  if (takeOnClaim && typeof to === "string" && to === takeOnClaim.file && JSON.parse(readFileSync(to, "utf8")).state === "claimed") {
    const run = takeOnClaim.run;
    takeOnClaim = null;
    run();
  }
  return renamed;
};
syncBuiltinESMExports();
test.after(() => {
  fs.promises.rename = originalRename;
  syncBuiltinESMExports();
});

test("clause 10: Continue starts nothing when the claim's store sync brings a take, and leaves the continuation record as it was", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server);
  const review = await s.page();
  // The session that asked is open, so the answer continues nothing by itself, and then it ends, so the person can continue the work.
  await s.setAgentsOpen([CLAUDE_SESSION]);
  await settled(async () => (await card(review, id))?.asker?.state, "open");
  assert.equal((await answer(review, id, "keep")).status, 200);
  await s.setAgents({ stdout: "[]\n" });
  const action = await settled(async () => actionOf(await listing(review.base, target(id), review.headers), "gate.continue"), (item) => item?.available === true);
  assert.equal(action.available, true, "Continue is offered before the take arrives");
  const file = continuationFile(s.root, id);
  const before = (() => { try { return readFileSync(file, "utf8"); } catch { return null; } })();
  takeOnClaim = { file, run: () => {
    const state = JSON.parse(readFileSync(stateFile(s.root), "utf8"));
    const gate = state.pending.find((item) => item.id === id);
    writeFileSync(stateFile(s.root), `${JSON.stringify({ ...state, pending: state.pending.filter((item) => item.id !== id), closed: [...(state.closed ?? []), { ...gate, closedAt: new Date().toISOString(), reason: TAKEN_REASON }] }, null, 2)}\n`);
  } };

  const applied = await apply(review.base, { action: "gate.continue", target: target(id), input: {}, revision: action.revision }, review.headers);
  assert.equal(takeOnClaim, null, "the take arrived while Continue held its claim");
  assert.deepEqual([applied.status, applied.json.code, applied.json.reason], [409, "action_unavailable", "A session already took this answer."]);
  await pause(500, "a taken answer must start nothing, which no event signals");
  assert.deepEqual([s.wakes(), s.runs()], [[], []], "no wake is sent and no session starts");
  const after = (() => { try { return readFileSync(file, "utf8"); } catch { return null; } })();
  assert.equal(after, before, "the continuation record stays as it was");
});
