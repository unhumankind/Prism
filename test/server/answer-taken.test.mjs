import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { CLAUDE_CLIENT, CLAUDE_SESSION, INITIATIVE, MACHINE, askGate, askerFixture, askerServer, answer, card, filesBelow, get, result } from "./fixtures/gate-askers.mjs";
import { CLOUD_ENV, actionOf, apply, askedGate, answerNow, continuationRecord, listing, target } from "./fixtures/answer-continues.mjs";
import { settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/late-gate-answers.md §52, §53, §54, §55.
// Contract: docs/plans/answer-continues-work/answer-taken/slice.md clauses 1 to 3, 6 to 10, and 13.
// Prism closes an initiative's gate once a session reads its answer, never on a continuation's start alone, records which session took it beside the gate, accepts an agent's
// later closing without a change, and lists an answer that no session took within 7 days apart from Answered.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const TAKEN_REASON = "Prism closed this question when a session took its answer.";
const TAKEN_NOTE = "Prism closed each answered gate as it gave you the answer, so none needs a resolve operation.";
const WITHDRAWN_REASON = "The person withdrew this question without an answer.";
const CHECKOUT = (root) => `${path.basename(root)}/main`;
const OLD_GATE_KEYS = new Set(["id", "kind", "slice", "question", "context", "artifacts", "options", "recommended", "askedAt", "standing", "answer", "closedAt", "reason"]);
const DAY_MS = 24 * 60 * 60 * 1000;

const stateFile = (root) => path.join(root, ".prism", "initiatives", INITIATIVE, "state.json");
const askerFile = (root, id) => path.join(root, ".prism", "initiatives", INITIATIVE, "askers", `${id}.json`);
const askerRecord = (root, id) => existsSync(askerFile(root, id)) ? JSON.parse(readFileSync(askerFile(root, id), "utf8")) : null;
const attention = async (review) => (await get(review.base, "api/entity?ref=attention", review.headers)).json.data;
const listedIn = (data, id) => ["needsYou", "answered", "notTaken", "earlier"].filter((group) => (data[group] ?? []).some((item) => item.id === id));
const toolText = (response) => response.result.content.map((part) => part.text ?? "").join("\n");

// A Claude Code session on this machine asks a gate whose answer it then waits for, so no continuation runs for it.
async function waitedGate(t) {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server);
  const review = await s.page();
  await settled(async () => (await card(review, id))?.asker, Boolean);
  return { s, server, id, review };
}

// Moves the time of a gate's answer back by days in the checkout's coordination state, as if the person answered then.
function answeredDaysAgo(root, id, days) {
  const state = JSON.parse(readFileSync(stateFile(root), "utf8"));
  const gate = [...state.pending, ...(state.closed ?? [])].find((item) => item.id === id);
  gate.answer.answeredAt = new Date(Date.now() - days * DAY_MS).toISOString();
  writeFileSync(stateFile(root), `${JSON.stringify(state, null, 2)}\n`);
  return gate.answer.answeredAt;
}

test("clauses 1, 2, 3, 8, 9, 10: a wait that returns the answer takes it, closes the gate with its answer, and the card names the session", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, server, id, review } = await waitedGate(t);
  const waiting = server.start("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  await settled(async () => (await card(review, id))?.asker?.state, "waiting");
  assert.equal((await answer(review, id, "keep")).status, 200);
  const returned = await waiting.done;
  assert.equal(returned.result.structuredContent.status, "answered");
  assert.ok(toolText(returned).includes(TAKEN_NOTE), "the wait's text says Prism closed the gate");
  assert.doesNotMatch(toolText(returned), /resolve operation for its id|remove each answered gate/, "the wait no longer asks the agent to resolve the gate");

  const state = result(await server.call("get_coordination_state", { initiative: INITIATIVE })).state;
  assert.equal(state.pending.some((gate) => gate.id === id), false, "the gate left pending");
  const closed = state.closed.find((gate) => gate.id === id);
  assert.equal(closed.reason, TAKEN_REASON);
  assert.equal(closed.answer.choice, "keep", "the closed gate keeps the person's answer");
  assert.deepEqual(Object.keys(closed).filter((key) => !OLD_GATE_KEYS.has(key)), [], "the closed gate holds only fields that earlier releases know");

  const taken = askerRecord(s.root, id).taken;
  assert.match(taken.machineId, /^machine-[0-9a-f]{16}$/);
  assert.ok(!Number.isNaN(Date.parse(taken.at)), "the take names its time");
  assert.equal(closed.closedAt, taken.at, "the gate closed at the take's time");
  assert.deepEqual({ ...taken, machineId: undefined, at: undefined }, { harness: "Claude Code", machine: MACHINE, machineId: undefined, checkout: CHECKOUT(s.root), cloud: null, launched: false, via: "wait", continuation: null, at: undefined });
  assert.equal(askerRecord(s.root, id).harness, "Claude Code", "the asker fields stay beside the take");
  assert.deepEqual(filesBelow(s.root).filter((entry) => entry.text.includes(CLAUDE_SESSION)).map((entry) => entry.file), [], "no shared record holds the session id");

  const item = await settled(async () => (await attention(review)).answered.find((entry) => entry.id === id), (entry) => entry?.taken?.known === true);
  assert.deepEqual(item.taken, { known: true, harness: "Claude Code", machine: MACHINE, checkout: CHECKOUT(s.root), cloud: false, session: null, via: "wait", continuation: null, at: taken.at });
  assert.deepEqual(item.answer.choice, "keep");
  assert.deepEqual(listedIn(await attention(review), id), ["answered"], "the taken gate lists once, under Answered");

  const before = readFileSync(askerFile(s.root, id), "utf8");
  const again = await server.call("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  assert.equal(again.result.structuredContent.status, "answered", "a wait on a taken gate returns its answer");
  assert.deepEqual(again.result.structuredContent.answered.map((gate) => [gate.id, gate.answer.choice]), [[id, "keep"]]);
  assert.equal(readFileSync(askerFile(s.root, id), "utf8"), before, "a later wait keeps the first take");
});

test("clause 7: an agent's resolve of a gate that Prism closed reports it as already closed and changes no record", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, server, id, review } = await waitedGate(t);
  const stale = result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision;
  const waiting = server.start("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  await settled(async () => (await card(review, id))?.asker?.state, "waiting");
  await answer(review, id, "drop");
  await waiting.done;
  const bytes = readFileSync(stateFile(s.root), "utf8");
  const revision = result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision;
  const taken = askerRecord(s.root, id).taken;
  const resolved = result(await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: stale, changes: { gateOperations: [{ op: "resolve", id, reason: "Acted on the answer." }] } }));
  const answeredAt = JSON.parse(bytes).closed.find((gate) => gate.id === id).answer.answeredAt;
  assert.deepEqual(resolved.alreadyClosed, [{ id, answer: { choice: "drop", note: null, answeredAt }, taken: { known: true, harness: "Claude Code", machine: MACHINE, checkout: CHECKOUT(s.root), cloud: false, session: null, via: "wait", continuation: null, at: taken.at } }]);
  assert.equal(readFileSync(stateFile(s.root), "utf8"), bytes, "the state record is not written");
  assert.equal(result(await server.call("get_coordination_state", { initiative: INITIATIVE })).revision, revision);
  assert.deepEqual(askerRecord(s.root, id).taken, taken, "the record of who took the answer stays");
  const unknown = await server.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: revision, changes: { gateOperations: [{ op: "resolve", id: "gate-0123456789ab", reason: "Gone." }] } });
  assert.throws(() => result(unknown), /No pending user gate has the id gate-0123456789ab/, "a gate that was never closed by a take is still unknown");
});

// The answer of a gate on its Attention card and in the shared records while no session has taken it: pending with its answer, and no take.
async function untaken(s, review, id) {
  const item = await settled(async () => (await attention(review)).answered.find((entry) => entry.id === id), Boolean);
  assert.equal(item.taken, null, "the continuation alone takes nothing");
  assert.ok(JSON.parse(readFileSync(stateFile(s.root), "utf8")).pending.find((gate) => gate.id === id)?.answer, "the gate stays pending with its answer");
  assert.equal(askerRecord(s.root, id)?.taken ?? null, null, "the asker record holds no take");
}

test("clause 6: a resume that started takes nothing, and the resumed session takes the answer when it reads the gate", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, id, review } = await askedGate(t);
  const answered = await answerNow(review, id);
  assert.equal(answered.status, 200, answered.text);
  assert.deepEqual([answered.json.continuation.kind, answered.json.continuation.state], ["resume", "started"]);
  const launch = answered.json.continuation.launch;
  await untaken(s, review, id);

  // A read by a session that no continuation of the gate started is no take.
  const other = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: "0c6e2f1a-7d3b-4e9a-8b52-1f4d6a9c3e07" } });
  result(await other.call("get_coordination_state", { initiative: INITIATIVE }));
  await untaken(s, review, id);

  const resumed = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION, PRISM_LAUNCH: launch } });
  const read = result(await resumed.call("get_coordination_state", { initiative: INITIATIVE }));
  assert.equal(read.state.pending.find((gate) => gate.id === id)?.answer?.choice, "drop", "the read gives the session the gate with its answer");
  const taken = askerRecord(s.root, id).taken;
  assert.deepEqual([taken.via, taken.continuation, taken.harness, taken.machine, taken.cloud, taken.launched], ["read", "resume", "Claude Code", MACHINE, null, true]);
  const closed = JSON.parse(readFileSync(stateFile(s.root), "utf8")).closed.find((gate) => gate.id === id);
  assert.deepEqual([closed.reason, closed.answer.choice, closed.closedAt], [TAKEN_REASON, "drop", taken.at]);
  const item = await settled(async () => (await attention(review)).answered.find((entry) => entry.id === id), (entry) => entry?.taken?.known === true);
  assert.deepEqual([item.taken.via, item.taken.continuation, item.taken.at], ["read", "resume", taken.at]);
});

test("clauses 6, 10: a new session that never reads the answer leaves it untaken, so it lists under Not taken until the session reads it", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, id, review } = await askedGate(t, { env: null });
  const answered = await answerNow(review, id);
  assert.equal(answered.status, 200, answered.text);
  assert.deepEqual([answered.json.continuation.kind, answered.json.continuation.state], ["new-session", "started"]);
  const launch = answered.json.continuation.launch;
  await untaken(s, review, id);
  assert.deepEqual(listedIn(await attention(review), id), ["answered"]);

  // The session the continuation started never read the answer, so a week later the answer lists as not taken.
  answeredDaysAgo(s.root, id, 8);
  await settled(async () => listedIn(await attention(review), id), (groups) => groups.length === 1 && groups[0] === "notTaken");

  const launched = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { PRISM_LAUNCH: launch } });
  result(await launched.call("get_coordination_state", { initiative: INITIATIVE }));
  const taken = askerRecord(s.root, id).taken;
  assert.deepEqual([taken.via, taken.continuation, taken.harness, taken.machine, taken.cloud, taken.launched], ["read", "new-session", "Claude Code", MACHINE, null, true]);
  assert.equal(JSON.parse(readFileSync(stateFile(s.root), "utf8")).closed.find((gate) => gate.id === id).reason, TAKEN_REASON);
  await settled(async () => listedIn(await attention(review), id), (groups) => groups.length === 1 && groups[0] === "earlier");
});

test("clauses 9, 10, 13: an answer no session took for 7 days lists apart, and withdrawing it keeps the answer and tells a returning wait", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, server, id, review } = await waitedGate(t);
  // The asking session is open, so the answer starts no continuation, and nothing takes it.
  await s.setAgentsOpen([CLAUDE_SESSION]);
  await settled(async () => (await card(review, id))?.asker?.state, "open");
  await answer(review, id, "keep");
  const fresh = await settled(async () => (await attention(review)).answered.find((entry) => entry.id === id), Boolean);
  assert.equal(fresh.taken, null, "an answer no session took has no take");
  assert.deepEqual(listedIn(await attention(review), id), ["answered"]);
  assert.equal(actionOf(await listing(review.base, target(id), review.headers), "gate.withdraw").reason, "The question already has an answer.", "a week-young answer cannot be withdrawn");

  const answeredAt = answeredDaysAgo(s.root, id, 8);
  const old = await settled(async () => (await attention(review)).notTaken?.find((entry) => entry.id === id), Boolean);
  assert.deepEqual([old.answer.choice, old.answer.answeredAt, old.taken], ["keep", answeredAt, null]);
  assert.deepEqual(listedIn(await attention(review), id), ["notTaken"], "an old answer no session took lists apart from Answered");
  assert.equal(actionOf(await listing(review.base, target(id), review.headers), "gate.withdraw").reason, "The session that asked is open, so withdraw the question only after that session ends.", "Withdraw follows the rule of an unanswered question");

  await s.setAgents({ stdout: "[]\n" });
  const action = await settled(async () => actionOf(await listing(review.base, target(id), review.headers), "gate.withdraw"), (found) => found?.available === true);
  assert.equal((await apply(review.base, { action: "gate.withdraw", target: target(id), input: {}, revision: action.revision }, review.headers)).status, 200);
  const state = JSON.parse(readFileSync(stateFile(s.root), "utf8"));
  const closed = state.closed.find((gate) => gate.id === id);
  assert.equal(closed.reason, WITHDRAWN_REASON);
  assert.deepEqual([closed.answer.choice, closed.answer.answeredAt], ["keep", answeredAt], "the withdrawn gate keeps its answer");
  assert.ok(!askerRecord(s.root, id)?.taken, "a withdrawal takes nothing");
  const returning = await server.call("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  assert.equal(returning.result.structuredContent.status, "withdrawn", "a returning wait learns that the question was withdrawn");
  assert.deepEqual(listedIn(await settled(() => attention(review), (data) => !data.notTaken?.some((entry) => entry.id === id)), id), ["earlier"]);
});

test("clause 10: a taken gate answered more than 7 days ago lists under Earlier questions, and a fresh answer lists under Answered", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, server, id, review } = await waitedGate(t);
  const second = await askGate(server, { question: "Sign the exports?" });
  const waiting = server.start("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  await settled(async () => (await card(review, id))?.asker?.state, "waiting");
  await answer(review, id, "keep");
  await waiting.done;
  answeredDaysAgo(s.root, id, 9);
  await settled(async () => listedIn(await attention(review), id), (groups) => groups.length === 1 && groups[0] === "earlier");
  assert.deepEqual(listedIn(await attention(review), id), ["earlier"], "a taken gate never lists apart as not taken");
  assert.deepEqual(listedIn(await attention(review), second), ["needsYou"]);
});

test("clauses 8, 9: a wait on a gate that a take closed but whose asker record holds no take writes no take", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, server, id, review } = await waitedGate(t);
  const waiting = server.start("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  await settled(async () => (await card(review, id))?.asker?.state, "waiting");
  await answer(review, id, "keep");
  await waiting.done;
  // A store merge kept the closed gate but an asker record without its take.
  const { taken: _, ...record } = askerRecord(s.root, id);
  writeFileSync(askerFile(s.root, id), `${JSON.stringify(record, null, 2)}\n`);
  const asker = readFileSync(askerFile(s.root, id), "utf8");
  const state = readFileSync(stateFile(s.root), "utf8");
  const closed = JSON.parse(state).closed.find((gate) => gate.id === id);
  const again = await server.call("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  assert.equal(again.result.structuredContent.status, "answered");
  assert.deepEqual(again.result.structuredContent.answered.map((gate) => [gate.id, gate.answer.choice]), [[id, "keep"]]);
  assert.equal(readFileSync(askerFile(s.root, id), "utf8"), asker, "the wait writes no take");
  assert.equal(readFileSync(stateFile(s.root), "utf8"), state, "the wait changes no gate");
  const item = await settled(async () => (await attention(review)).answered.find((entry) => entry.id === id), (entry) => entry?.taken?.known === false);
  assert.deepEqual(item.taken, { known: false, harness: null, machine: null, checkout: null, cloud: false, session: null, via: null, continuation: null, at: closed.closedAt });
});

test("clause 10: Continue offers no continuation of a gate whose answer a take closed, and applying it starts nothing", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, server, id, review } = await waitedGate(t);
  const waiting = server.start("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  await settled(async () => (await card(review, id))?.asker?.state, "waiting");
  await answer(review, id, "keep");
  await waiting.done;
  // The session that took the answer has ended, so nothing but the take stands in the way of a resume.
  await s.setAgents({ stdout: "[]\n" });
  await settled(async () => (await attention(review)).answered.find((entry) => entry.id === id)?.taken?.known, true);
  const action = await settled(async () => actionOf(await listing(review.base, target(id), review.headers), "gate.continue"), Boolean);
  assert.deepEqual([action.available, action.reason], [false, "A session already took this answer."]);
  const applied = await apply(review.base, { action: "gate.continue", target: target(id), input: {}, revision: action.revision }, review.headers);
  assert.deepEqual([applied.status, applied.json.code], [409, "action_unavailable"]);
  assert.deepEqual([s.runs(), s.wakes()], [[], []], "no session starts and no wake is sent");
  assert.equal(continuationRecord(s.root, id), null, "no continuation is recorded");
});

test("clause 13: Withdraw stays unavailable for an old untaken answer whose continuation failed, which lists under Needs you", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, id, review } = await askedGate(t, { env: CLOUD_ENV });
  await s.setWake({ code: 1, stderr: "Error: session belongs to another account" });
  const answered = await answerNow(review, id);
  assert.equal(answered.status, 200, answered.text);
  assert.deepEqual([answered.json.continuation.kind, answered.json.continuation.state], ["wake", "failed"]);
  answeredDaysAgo(s.root, id, 8);
  await settled(async () => listedIn(await attention(review), id), (groups) => groups.length === 1 && groups[0] === "needsYou");
  assert.deepEqual(listedIn(await attention(review), id), ["needsYou"], "a failed continuation keeps the card in Needs you, not under Not taken");
  const action = actionOf(await listing(review.base, target(id), review.headers), "gate.withdraw");
  assert.deepEqual([action.available, action.reason], [false, "The question already has an answer."]);
});
