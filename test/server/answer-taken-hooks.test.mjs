import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { CLAUDE_CLIENT, CLAUDE_SESSION, CODEX_CLIENT, CODEX_SESSION, INITIATIVE, MACHINE, askGate, askerFixture, askerServer, answer, card, get } from "./fixtures/gate-askers.mjs";
import { CLOUD_ENV, CLOUD_SESSION, answerNow, askedGate, pointer } from "./fixtures/answer-continues.mjs";
import { settled } from "./fixtures/wait.mjs";

const { deliverGateAnswers } = await import("../../dist/hooks/deliver-gate-answers.mjs");
const { waitForGateAnswers } = await import("../../dist/hooks/wait-for-gate-answers.mjs");
const { NOTICE_FOLDER } = await import("../../dist/server/workflow/change-notices.mjs");

// Requirements: docs/requirements/late-gate-answers.md §52, §55.
// Contract: docs/plans/answer-continues-work/answer-taken/slice.md clauses 1, 2, 4, 5, 6, and 9.
// The prompt hook that hands answers to a session and the Stop hook that continues a deferred wait each take the answers they hand over,
// so the gate closes and its card names the session that took it, and neither asks the agent to resolve the gate any more.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const TAKEN_REASON = "Prism closed this question when a session took its answer.";
const HOOK_NOTE = "Prism closed each of these gates as it gave you the answer, so none needs a resolve operation.";
const TAKEN_NOTE = "Prism closed each answered gate as it gave you the answer, so none needs a resolve operation.";

const stateOf = (root) => JSON.parse(readFileSync(path.join(root, ".prism", "initiatives", INITIATIVE, "state.json"), "utf8"));
const askerFile = (root, id) => path.join(root, ".prism", "initiatives", INITIATIVE, "askers", `${id}.json`);
const takenOf = (root, id) => {
  const file = askerFile(root, id);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).taken ?? null : null;
};
const answeredItem = async (review, id) => (await get(review.base, "api/entity?ref=attention", review.headers)).json.data.answered.find((item) => item.id === id);
const prompt = (root, session, text = "go") => Readable.from([JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: session, cwd: root, prompt: text })]);
const resumeStart = (root, session) => Readable.from([JSON.stringify({ hook_event_name: "SessionStart", source: "resume", session_id: session, cwd: root })]);

test("clauses 1, 2, 5, 9: the prompt hook takes each answer it hands to the session, closes the gate, and hands it only once", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server);
  const review = await s.page();
  // The asking session is open, so the answer starts no continuation, and only the session's next prompt hands it over.
  await s.setAgentsOpen([CLAUDE_SESSION]);
  await settled(async () => (await card(review, id))?.asker?.state, "open");
  await answer(review, id, "drop");
  const environment = { PRISM_REVIEW_APP_DIR: s.app };
  const directory = path.join(s.app, NOTICE_FOLDER);
  const output = await deliverGateAnswers({ input: prompt(s.root, CLAUDE_SESSION), environment, directory });
  const text = output.hookSpecificOutput.additionalContext;
  assert.match(text, new RegExp(`Gate ${id} \\(decision, initiative ${INITIATIVE}\\)`));
  assert.ok(text.includes(HOOK_NOTE), "the hook says Prism closed the gate");
  assert.doesNotMatch(text, /resolve operation for its id|remove the gate/, "the hook no longer asks the agent to resolve the gate");
  const closed = stateOf(s.root).closed.find((gate) => gate.id === id);
  assert.deepEqual([closed.reason, closed.answer.choice], [TAKEN_REASON, "drop"]);
  const taken = takenOf(s.root, id);
  assert.deepEqual([taken.harness, taken.machine, taken.via, taken.continuation, taken.cloud, taken.launched], ["Claude Code", MACHINE, "hook", null, null, false]);
  const item = await settled(() => answeredItem(review, id), (entry) => entry?.taken?.known === true);
  assert.deepEqual([item.taken.via, item.taken.harness, item.taken.at], ["hook", "Claude Code", taken.at]);
  assert.equal(await deliverGateAnswers({ input: prompt(s.root, CLAUDE_SESSION), environment, directory }), null, "the next prompt hands over nothing");
  assert.deepEqual(takenOf(s.root, id), taken, "the take stays as it was");
});

test("clauses 1, 2, 4, 9: the Stop hook that continues a deferred Codex wait takes the answers it returns as Codex", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const codex = await askerServer(t, s, { client: CODEX_CLIENT, meta: { sessionId: CODEX_SESSION } });
  const id = await askGate(codex, { question: "Which retention window?" });
  const review = await s.page();
  const deferred = await codex.call("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  assert.equal(deferred.result.structuredContent.status, "deferred");
  const stopped = waitForGateAnswers({ input: Readable.from([JSON.stringify({ hook_event_name: "Stop", session_id: CODEX_SESSION, turn_id: "turn-1", stop_hook_active: false })]), directory: path.join(s.app, "gate-waits"), pollMs: 20, settleMs: 0 });
  await settled(async () => (await card(review, id))?.asker?.state, "waiting");
  await answer(review, id, "keep");
  const output = await stopped;
  assert.equal(output.decision, "block");
  assert.ok(output.reason.includes(TAKEN_NOTE), "the hook says Prism closed the gate");
  assert.doesNotMatch(output.reason, /resolve operation for its id|remove each answered gate/);
  const closed = stateOf(s.root).closed.find((gate) => gate.id === id);
  assert.deepEqual([closed.reason, closed.answer.choice], [TAKEN_REASON, "keep"]);
  const taken = takenOf(s.root, id);
  assert.deepEqual([taken.harness, taken.machine, taken.via, taken.continuation], ["Codex", MACHINE, "wait", null]);
  const item = await settled(() => answeredItem(review, id), (entry) => entry?.taken?.known === true);
  assert.deepEqual([item.taken.via, item.taken.harness], ["wait", "Codex"]);
});

test("clauses 5, 6: a wake that was delivered takes nothing, and the woken cloud session's prompt hook takes the answer as a wake", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, id, review } = await askedGate(t, { env: CLOUD_ENV });
  const answered = await answerNow(review, id);
  assert.equal(answered.status, 200, answered.text);
  assert.deepEqual([answered.json.continuation.kind, answered.json.continuation.state], ["wake", "delivered"]);
  assert.equal(takenOf(s.root, id), null, "a delivered wake alone takes nothing");
  assert.ok(stateOf(s.root).pending.find((gate) => gate.id === id)?.answer, "the gate stays pending with its answer");
  // The woken cloud session's next prompt is the wake's pointer, and its prompt hook hands it the answer.
  const { CLAUDE_CODE_ACCOUNT_UUID, ...cloud } = CLOUD_ENV;
  const output = await deliverGateAnswers({ input: prompt(s.root, CLOUD_ENV.CLAUDE_CODE_SESSION_ID, pointer(id)), environment: { PRISM_REVIEW_APP_DIR: s.app, ...cloud }, directory: path.join(s.app, NOTICE_FOLDER) });
  assert.match(output.hookSpecificOutput.additionalContext, new RegExp(`Gate ${id} \\(decision, initiative ${INITIATIVE}\\)`));
  const taken = takenOf(s.root, id);
  assert.deepEqual([taken.via, taken.continuation, taken.harness, taken.cloud?.id, taken.launched], ["hook", "wake", "Claude Code", CLOUD_SESSION, false]);
  assert.equal(stateOf(s.root).closed.find((gate) => gate.id === id).reason, TAKEN_REASON);
  const item = await settled(() => answeredItem(review, id), (entry) => entry?.taken?.known === true);
  assert.deepEqual([item.taken.via, item.taken.continuation, item.taken.cloud], ["hook", "wake", true]);
});

test("clauses 5, 6: a resume that started takes nothing, and the resumed session's start hook takes the answer as a resume", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { s, id, review } = await askedGate(t);
  const answered = await answerNow(review, id);
  assert.equal(answered.status, 200, answered.text);
  assert.deepEqual([answered.json.continuation.kind, answered.json.continuation.state], ["resume", "started"]);
  assert.equal(takenOf(s.root, id), null, "a resume that started takes nothing by itself");
  const output = await deliverGateAnswers({ input: resumeStart(s.root, CLAUDE_SESSION), environment: { PRISM_REVIEW_APP_DIR: s.app, PRISM_LAUNCH: answered.json.continuation.launch }, directory: path.join(s.app, NOTICE_FOLDER) });
  assert.match(output.hookSpecificOutput.additionalContext, new RegExp(`Gate ${id} \\(decision, initiative ${INITIATIVE}\\)`));
  const taken = takenOf(s.root, id);
  assert.deepEqual([taken.via, taken.continuation, taken.harness, taken.machine, taken.launched], ["hook", "resume", "Claude Code", MACHINE, true]);
  assert.equal(stateOf(s.root).closed.find((gate) => gate.id === id).reason, TAKEN_REASON);
  assert.ok(await answeredItem(review, id), "the taken gate lists under Answered");
});

test("clauses 1, 2, 5: a take leaves a shared asker record it cannot read as it is, and still closes the gate", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const newer = await askGate(server, { question: "Keep the old export layout?" });
  const broken = await askGate(server, { question: "Sign the exports?" });
  const unknownVia = await askGate(server, { question: "Rotate the keys?" });
  const review = await s.page();
  await s.setAgentsOpen([CLAUDE_SESSION]);
  for (const id of [newer, broken, unknownVia]) {
    await settled(async () => (await card(review, id))?.asker?.state, "open");
    await answer(review, id, "keep");
  }
  // A later release wrote one record in a schema this release does not know, a sync conflict left one that does not parse,
  // and a later release recorded a take of the third by a way of taking that this release does not know.
  const record = (id) => JSON.parse(readFileSync(askerFile(s.root, id), "utf8"));
  const written = {
    [newer]: `${JSON.stringify({ ...record(newer), schemaVersion: 2, sessionKind: "terminal" }, null, 2)}\n`,
    [broken]: "{\"schemaVersion\": 1, \"harness\": \"Claude Code\",\n<<<<<<< ours\n",
    [unknownVia]: `${JSON.stringify({ ...record(unknownVia), taken: { harness: "Claude Code", machine: "studio", machineId: "machine-0123456789abcdef", checkout: "api/main", cloud: null, launched: false, via: "relay", continuation: null, at: "2026-12-01T10:00:00.000Z" } }, null, 2)}\n`
  };
  for (const [id, text] of Object.entries(written)) writeFileSync(askerFile(s.root, id), text);
  const output = await deliverGateAnswers({ input: prompt(s.root, CLAUDE_SESSION), environment: { PRISM_REVIEW_APP_DIR: s.app }, directory: path.join(s.app, NOTICE_FOLDER) });
  for (const id of [newer, broken, unknownVia]) assert.match(output.hookSpecificOutput.additionalContext, new RegExp(`Gate ${id} `), "the hook hands over each answer");
  for (const [id, text] of Object.entries(written)) {
    assert.equal(readFileSync(askerFile(s.root, id), "utf8"), text, `the take leaves the record of ${id} byte for byte as it was`);
    const closed = stateOf(s.root).closed.find((gate) => gate.id === id);
    assert.deepEqual([closed?.reason, closed?.answer.choice], [TAKEN_REASON, "keep"], "the gate still closes with its answer");
  }
});
