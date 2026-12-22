import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { isolateGit, requirementFile } from "./fixtures/workspace-artifacts.mjs";
import { CLAUDE_SESSION, INITIATIVE, PLAN, QUESTION, actionOf, apply, askQuestion, continueNow, continueOf, deliveryOf, listing, noteOf, noteTarget, personNote, posixOnly, questionTarget, reply, replyProject, result, sessionTargets } from "./fixtures/reply-continues.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/note-answers.md §9, §10, §11, §12, §13.
// Contract: docs/plans/note-answers-one-press/slice.md clauses 17 to 21.
// While the session that a reply reaches asked a gate about the note's document, the reply is preset to go with the answer to that
// gate: it waits, starts nothing, and reaches the session together with the answer, in that answer's one continuation.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

const HOLD = { claude: [{ hold: "forever" }] };
const CONSEQUENCE = `Goes with your answer to “${QUESTION.question}”; nothing starts now.`;
// The notes that an answered gate carries to the session, as [text, held].
const carried = (gate) => (gate.notes ?? gate.answer?.notes ?? []).map((item) => [item.text, item.held]);

async function answerQuestion(review, gate, choice = "first", goesTo = undefined) {
  const action = actionOf(await listing(review.base, questionTarget(gate), review.headers), "gate.answer");
  return apply(review.base, { action: "gate.answer", target: questionTarget(gate), input: { choice, ...(goesTo ? { goesTo } : {}) }, revision: action.revision }, review.headers);
}

test("clause 17: while the session asked a question about the note's document, a reply is preset to go with the answer", { skip: posixOnly }, async (context) => {
  const { review, agent, note, holder, version } = await replyProject(context);
  const { gate } = await askQuestion(agent, version);
  const own = await sessionTargets(review, noteTarget(note), holder);
  const first = own.options[0];
  assert.deepEqual([first.value, first.group, first.kind, first.reason], [`with-answer@${questionTarget(gate)}`, "answer", "with-answer", null]);
  assert.equal(first.consequence, CONSEQUENCE);
  assert.equal(own.preset, first.value);
  assert.ok(own.options.slice(1).some((option) => option.kind === "resume"), "sending it now stays a target");
});

test("clause 18: a held reply starts nothing and reaches the session in no result, wait, or hook while the gate waits", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder, version } = await replyProject(context);
  const { gate } = await askQuestion(agent, version);
  const waiting = agent.start("wait_for_user_gate", { artifact: PLAN, gateIds: [gate], maxWaitMinutes: 0.05 });
  await pause(500, "the wait must be running before the reply arrives");
  const applied = await reply(review, note, "Two days.");
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const delivery = await deliveryOf(agent, note, "Two days.", holder);
  assert.equal(delivery.state, "pending");
  assert.deepEqual(delivery.goesTo, { kind: "with-answer", gate: questionTarget(gate), question: QUESTION.question });
  const waited = result(await waiting.done);
  assert.equal(waited.status, "timeout", "a held reply does not end the wait as noted");
  assert.deepEqual(result(await agent.call("get_roadmap", {})).deliveredNotes ?? [], [], "a held reply is not in the session's next result");
  assert.deepEqual([s.starts(), s.runs(), s.wakes()], [[], [], []]);
});

test("clause 19: the answer reaches the waiting session with every held reply and every note people wrote on the document since the question", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder, version } = await replyProject(context);
  const { gate } = await askQuestion(agent, version);
  const waiting = agent.call("wait_for_user_gate", { artifact: PLAN, gateIds: [gate], maxWaitMinutes: 1 });
  await pause(500, "the wait must be running before the replies arrive");
  assert.equal((await reply(review, note, "Two days.")).status, 200);
  assert.equal((await personNote(review, version, 3, "Rename the second item.")).status, 200);
  assert.equal((await reply(review, note, "Or three.")).status, 200);
  assert.equal((await answerQuestion(review, gate)).status, 200);
  const waited = result(await waiting);
  assert.equal(waited.status, "answered");
  const answered = waited.answered.find((item) => item.id === gate);
  assert.deepEqual(carried(answered), [["Two days.", true], ["Rename the second item.", false], ["Or three.", true]]);
  for (const text of ["Two days.", "Or three."]) {
    const delivery = await deliveryOf(agent, note, text, holder);
    assert.deepEqual([delivery.state, delivery.reason], ["delivered", "with the answer to its question"]);
  }
  assert.deepEqual(result(await agent.call("get_roadmap", {})).deliveredNotes ?? [], [], "the notes the answer carried are not given again");
  assert.deepEqual([s.starts(), s.runs(), s.wakes()], [[], [], []], "a waiting session is continued by its wait alone");
});

test("clause 19: an answer that resumes the session is the one continuation, and the session reads the held replies with the answer", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder, version } = await replyProject(context, { plans: HOLD });
  const { note: questionNote, gate } = await askQuestion(agent, version);
  assert.equal((await reply(review, note, "Two days.")).status, 200);
  assert.equal((await reply(review, note, "Or three.")).status, 200);
  await pause(500, "held replies must start nothing, which no event signals");
  assert.deepEqual(s.starts(), []);
  assert.equal((await answerQuestion(review, gate)).status, 200);
  await settled(() => s.starts(), (list) => list.length === 1);
  await pause(1000, "no second continuation may start for the held replies");
  assert.equal(s.starts().length, 1, "the answer's resume is the only continuation");
  assert.deepEqual(s.runs("claude").filter((run) => !run.argv.includes(CLAUDE_SESSION)), [], "no claude run starts beside the resume");
  const question = await noteOf(agent, questionNote);
  assert.deepEqual(carried(question.gate), [["Two days.", true], ["Or three.", true]]);
  const delivery = await deliveryOf(agent, note, "Two days.", holder);
  assert.deepEqual([delivery.state, delivery.reason], ["delivered", "with the answer to its question"]);
});

test("clause 19: a reply held for an approval of the document goes with the approval, which the file's latest answer carries", { skip: posixOnly }, async (context) => {
  const { review, agent, holder } = await replyProject(context);
  const file = "docs/requirements/billing.md";
  result(await agent.call("update_artifact", { operations: [{ op: "write", path: file, content: requirementFile("Billing"), expectedVersion: null }] }));
  const asked = result(await agent.call("update_artifact", { operations: [{ op: "ask_approval", path: file, context: "Billing." }] })).artifacts[0];
  const before = result(await agent.call("get_artifact", { path: file }));
  const agentNote = result(await agent.call("update_notes", { path: file, operations: [{ op: "write", version: before.version, line: 1, text: "Is the title right?" }] })).results[0].note;
  // A note is named by its artifact's scope label and its location below that scope's folder.
  const below = before.location.split("/").slice(before.scope.kind === "workspace" ? 0 : 2).join("/");
  const target = `note:${before.scope.label}:${below}#${agentNote}`;
  const replyAction = actionOf(await listing(review.base, target, review.headers), "note.reply");
  const own = await sessionTargets(review, target, holder);
  assert.equal(own.preset, `with-answer@approval:${asked.gate}`);
  assert.equal((await apply(review.base, { action: "note.reply", target, input: { text: "Yes.", mentions: "[]" }, revision: replyAction.revision }, review.headers)).status, 200);
  const approve = actionOf(await listing(review.base, `approval:${asked.gate}`, review.headers), "gate.answer");
  assert.equal((await apply(review.base, { action: "gate.answer", target: `approval:${asked.gate}`, input: { choice: "approve" }, revision: approve.revision }, review.headers)).status, 200);
  const read = result(await agent.call("get_artifact", { path: file }));
  assert.deepEqual(carried(read.latestAnswer), [["Yes.", true]]);
});

test("clause 19: a reply held for an initiative's decision that names the document goes with its answer in the coordination state", { skip: posixOnly }, async (context) => {
  const { review, agent, note, holder } = await replyProject(context);
  const state = result(await agent.call("get_coordination_state", { initiative: INITIATIVE }));
  const changed = result(await agent.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: state.exists ? state.revision : null, changes: { gateOperations: [
    { op: "ask", kind: "decision", question: "Ship the billing plan?", context: "It is ready.", artifacts: [PLAN], options: [{ id: "ship", label: "Ship", consequence: "It ships." }, { id: "wait", label: "Wait", consequence: "It waits." }], recommended: { option: "ship", reason: "It is ready." } }
  ] } }));
  const id = changed.openedGates[0].id;
  const own = await sessionTargets(review, noteTarget(note), holder);
  assert.equal(own.preset, `with-answer@gate:${INITIATIVE}/${id}`);
  assert.equal((await reply(review, note, "Two days.")).status, 200);
  const answer = actionOf(await listing(review.base, `gate:${INITIATIVE}/${id}`, review.headers), "gate.answer");
  assert.equal((await apply(review.base, { action: "gate.answer", target: `gate:${INITIATIVE}/${id}`, input: { choice: "ship" }, revision: answer.revision }, review.headers)).status, 200);
  const read = result(await agent.call("get_coordination_state", { initiative: INITIATIVE }));
  const gate = (read.state?.pending ?? []).find((item) => item.id === id);
  assert.deepEqual(carried(gate), [["Two days.", true]]);
});

test("clause 20: Send now sends a held reply at once on a target without the gate, and the question still waits", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder, version } = await replyProject(context, { plans: HOLD });
  const { note: questionNote } = await askQuestion(agent, version);
  assert.equal((await reply(review, note, "Two days.")).status, 200);
  const replyId = (await noteOf(agent, note)).replies[0].id;
  const action = await continueOf(review, note, holder, replyId);
  assert.equal(action?.label, "Send now");
  const field = action.fields.find((item) => item.name === "goesTo");
  assert.ok(field.options.length > 0);
  assert.equal(field.options.some((option) => option.group === "answer"), false, "Send now offers no gate");
  const sent = await continueNow(review, note, holder, replyId);
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  await settled(() => s.starts(), (list) => list.length === 1);
  const delivery = await deliveryOf(agent, note, replyId, holder);
  assert.deepEqual([delivery.state, delivery.reason, delivery.goesTo.kind], ["delivered", "by a resume on this computer", "resume"]);
  assert.equal((await noteOf(agent, questionNote)).gate.status, "pending");
});

test("clause 21: when the gate closes without an answer, each held reply is sent on the target it would have had without the gate, once", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder, version } = await replyProject(context, { plans: HOLD });
  const { gate } = await askQuestion(agent, version);
  assert.equal((await reply(review, note, "Two days.")).status, 200);
  const withdraw = actionOf(await listing(review.base, questionTarget(gate), review.headers), "gate.withdraw");
  assert.equal((await apply(review.base, { action: "gate.withdraw", target: questionTarget(gate), input: {}, revision: withdraw.revision }, review.headers)).status, 200);
  await settled(() => s.starts(), (list) => list.length === 1);
  const delivery = await settled(() => deliveryOf(agent, note, "Two days.", holder), (found) => found?.state === "delivered");
  assert.deepEqual([delivery.reason, delivery.goesTo.kind], ["by a resume on this computer", "resume"]);
  await listing(review.base, noteTarget(note), review.headers);
  await pause(1000, "a sent reply must not be sent again, which no event signals");
  assert.equal(s.starts().length, 1);
});
