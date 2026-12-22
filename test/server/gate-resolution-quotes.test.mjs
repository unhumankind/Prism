import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MACHINE, answer, ask, change, coordination, readJson, refusal, resolutionPath, resolutionProject, result } from "./fixtures/gate-resolutions.mjs";

// Requirements: docs/requirements/gate-resolution.md §9, §10, §12, §13, §14.
// Contract: docs/plans/shared-gate-resolution/slice.md clauses 9, 13 to 15, and 34.
// An agent records a person's chat answer only where its session cannot reach a review app, which Prism reads from sources any
// harness can give, and a gate kind that takes only a review app answer refuses the quote.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const QUOTE = "Keep it, the two scripts still need it.";
const QUOTE_REFUSED = "This session can reach a review app, or Prism cannot tell whether it can, so the person answers this gate in a review app on this or any machine that shares the records; Prism takes a quote only where no review app is reachable.";
const skill = (name) => readFileSync(fileURLToPath(new URL(`../../skills/${name}/SKILL.md`, import.meta.url)), "utf8");

test("clauses 13, 15: in a Claude Code cloud session a quoted answer closes the gate with its words and records a quoted answer", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { env: { CLAUDE_CODE_REMOTE: "true" }, page: false });
  const id = await ask(server);
  const closed = result(await change(server, { gateOperations: [{ op: "resolve", id, quote: QUOTE, choice: "keep" }] }));
  const gate = (await coordination(server)).state.closed.find((item) => item.id === id);
  assert.equal(gate.reason, `The person answered in the conversation, as the agent quoted: "${QUOTE}"`);
  assert.equal(gate.choice, "keep");
  assert.equal(gate.answer, undefined, "a quote is never a review app answer");
  const record = readJson(resolutionPath(root, id));
  assert.deepEqual([record.resolver, record.outcome, record.choice, record.evidence, record.strength], ["quoted-answer", "answered", "keep", { quote: QUOTE }, "recorder-word"]);
  assert.deepEqual(closed.resolutions[id].words, {
    resolver: `An agent on ${MACHINE} recorded the person's answer from the conversation.`,
    evidence: `Quote: “${QUOTE}”`,
    strength: `Not proven: this rests on the word of the agent on ${MACHINE}.`
  });
});

test("clause 15: the cloud session's id alone, and a harness's own setting, also read as unreachable", { skip: posixOnly }, async (t) => {
  for (const env of [{ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01QuotedAnswerCloud" }, { PRISM_REVIEW_APP_REACHABLE: "no" }]) {
    const { server, root } = await resolutionProject(t, { env, page: false });
    const id = await ask(server);
    result(await change(server, { gateOperations: [{ op: "resolve", id, quote: QUOTE, choice: "keep" }] }));
    assert.equal(readJson(resolutionPath(root, id)).resolver, "quoted-answer", JSON.stringify(env));
  }
});

test("clauses 14, 15: where Prism cannot tell whether a review app is reachable, a quote is refused and the gate stays open", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, quote: QUOTE, choice: "keep" }] }));
  assert.equal(refused.code, "quote_refused");
  assert.equal(refused.message, QUOTE_REFUSED);
  assert.deepEqual(refused.reviewApp, { reachable: "unknown", source: "none" });
  assert.ok((await coordination(server)).state.pending.some((gate) => gate.id === id), "the gate stays open");
  assert.equal(existsSync(resolutionPath(root, id)), false);
});

test("clause 15: the harness's own setting comes first, and a session this machine's review app launched reads reachable", { skip: posixOnly }, async (t) => {
  const cases = [
    [{ PRISM_REVIEW_APP_REACHABLE: "yes", CLAUDE_CODE_REMOTE: "true" }, { reachable: "reachable", source: "environment" }],
    [{ PRISM_LAUNCH: "launch-00000000000000000000000000000000" }, { reachable: "reachable", source: "launched" }]
  ];
  for (const [env, reviewApp] of cases) {
    const { server } = await resolutionProject(t, { env, page: false });
    const id = await ask(server);
    const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, quote: QUOTE, choice: "keep" }] }));
    assert.deepEqual([refused.code, refused.reviewApp], ["quote_refused", reviewApp], JSON.stringify(env));
  }
});

test("clause 14: a choice on an unanswered gate needs the person's quoted words", { skip: posixOnly }, async (t) => {
  for (const env of [{}, { CLAUDE_CODE_REMOTE: "true" }]) {
    const { server } = await resolutionProject(t, { env, page: false });
    const id = await ask(server);
    const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, choice: "keep", reason: "The user chose keep in chat." }] }));
    assert.equal(refused.code, "quote_required", JSON.stringify(env));
    assert.ok((await coordination(server)).state.pending.some((gate) => gate.id === id));
  }
});

test("clauses 9, 10: a correctness gate refuses a quoted answer even where no review app is reachable, and changes nothing", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { env: { CLAUDE_CODE_REMOTE: "true" }, page: false });
  const id = await ask(server, { op: "ask", kind: "correctness", question: "Ship the export reports?", artifacts: [] });
  const before = (await coordination(server)).revision;
  const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, quote: "Yes, ship it." }] }));
  assert.equal(refused.code, "resolution_not_accepted");
  assert.deepEqual([refused.gate, refused.kind, refused.resolver, refused.accepts], [id, "correctness", "quoted-answer", ["review-app", "agent"]]);
  assert.match(refused.message, /review-app/);
  assert.equal((await coordination(server)).revision, before);
  assert.equal(existsSync(resolutionPath(root, id)), false);
});

test("clause 13: a quote on a gate the person already answered in the review app is refused", { skip: posixOnly }, async (t) => {
  const { server, review } = await resolutionProject(t, { env: { CLAUDE_CODE_REMOTE: "true" } });
  const id = await ask(server);
  assert.equal((await answer(review, id, "drop")).status, 200);
  const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, quote: QUOTE, choice: "keep" }] }));
  assert.equal(refused.code, "gate_answered");
  assert.equal((await coordination(server)).resolutions[id].resolver, "review-app");
});

test("clause 34: orchestration quotes a chat answer only where the review app is unreachable, and the terms define reachability", () => {
  const orchestrate = skill("orchestrate");
  assert.match(orchestrate, /`quote`/);
  assert.match(orchestrate, /unreachable/);
  assert.doesNotMatch(orchestrate, /for a decision answered in conversation with the chosen option's id as `choice`/);
  const workflow = `${skill("workflow")}\n${readFileSync(fileURLToPath(new URL("../../skills/workflow/references/common-terms.md", import.meta.url)), "utf8")}`;
  assert.match(workflow, /\| Review app reachability \|/);
  assert.match(workflow, /PRISM_REVIEW_APP_REACHABLE/);
});

test("clause 15: the test fixtures start servers without the host's reachability setting", async () => {
  const { isolatedEnv } = await import("./fixtures/isolated-env.mjs");
  const saved = process.env.PRISM_REVIEW_APP_REACHABLE;
  process.env.PRISM_REVIEW_APP_REACHABLE = "no";
  try {
    assert.equal(isolatedEnv().PRISM_REVIEW_APP_REACHABLE, undefined);
  } finally {
    if (saved === undefined) delete process.env.PRISM_REVIEW_APP_REACHABLE;
    else process.env.PRISM_REVIEW_APP_REACHABLE = saved;
  }
});
