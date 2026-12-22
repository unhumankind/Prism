import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { earlierShippedProject } from "./fixtures/shipped-work.mjs";
import { DECISION_ASK, INITIATIVE, MACHINE, answer, askedAtOf, askingOf, card, arrive, ask, change, coordination, earlierResolutionPath, readJson, refusal, resolutionPath, resolutionProject, result, withdraw } from "./fixtures/gate-resolutions.mjs";
import { authorOf } from "./fixtures/review-actions.mjs";
import { settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/gate-resolution.md §1-§9, §19, §20, §22, §23, §25, §26.
// Contract: docs/plans/shared-gate-resolution/slice.md clauses 1 to 12, 16, 18 to 20, and 31.
// Every coordination gate ends in one resolution beside the gate, with its resolver, evidence, strength, and recording machine;
// each resolution belongs to one asking of its gate, its id with the askedAt its ask set, and a gate reads only its own asking's record;
// gates that ended before this capability, and a shipped initiative's gates, read in the same form without any write.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const RESOLVERS = ["review-app", "quoted-answer", "policy", "agent"];
const NOT_PROVEN_AGENT = `Not proven: this rests on the word of the agent on ${MACHINE}.`;
const NOT_PROVEN_APP = `Not proven: this rests on the word of the review app on ${MACHINE}.`;

test("clauses 1, 2, 3, 5, 12, 31: an answer on the review page records one review app resolution with its history entry, author, and machine", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  const answered = await answer(review, id, "keep");
  assert.equal(answered.status, 200, answered.text);
  const record = readJson(resolutionPath(root, id));
  assert.ok(record, "the resolution sits in a record of its own asking beside the gate");
  assert.equal(existsSync(earlierResolutionPath(root, id)), false, "no record lies under the gate's id without its asking");
  const read = await coordination(server);
  const askedAt = read.state.pending.find((gate) => gate.id === id).askedAt;
  const entry = read.state.history.find((item) => item.action === "gate.answer");
  assert.ok(entry, "the answer's history entry stays");
  assert.deepEqual(Object.keys(read.state.pending.find((gate) => gate.id === id)).sort(), ["answer", "artifacts", "askedAt", "context", "id", "kind", "options", "question", "recommended"], "the gate holds no field earlier releases do not know");
  const author = authorOf(root);
  assert.equal(record.schemaVersion, 1);
  assert.deepEqual({ ...record, at: undefined, recordedBy: { ...record.recordedBy, checkout: undefined } }, {
    schemaVersion: 1, gate: id, askedAt, target: `gate:${INITIATIVE}/${id}`, kind: "decision", outcome: "answered", choice: "keep", note: null,
    resolver: "review-app", evidence: { entry: entry.id, by: entry.by }, strength: "recorder-word", identity: null,
    recordedBy: { machine: MACHINE, harness: null, checkout: undefined }, at: undefined
  });
  assert.deepEqual(entry.by, author);
  assert.ok(Number.isFinite(Date.parse(record.at)));
  const reported = read.resolutions[id];
  assert.equal(reported.recorded, true);
  assert.equal(reported.askedAt, askedAt, "the resolution names the asking it ends");
  assert.equal(reported.resolver, "review-app");
  assert.deepEqual(reported.words, {
    resolver: `${author.name} answered in the review app on ${MACHINE}.`,
    evidence: "The review app's history keeps this answer.",
    strength: NOT_PROVEN_APP
  });
});

test("clauses 3, 16, 18: closing an answered gate keeps its review app resolution, which a later write never changes", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  await answer(review, id, "drop");
  const before = readJson(resolutionPath(root, id));
  const closed = result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "Acted on the answer." }] }));
  assert.equal(closed.resolutions[id].resolver, "review-app", "the update reports the resolution of the gate it closed");
  assert.deepEqual(readJson(resolutionPath(root, id)), before, "the resolution record is written once");
  assert.equal((await coordination(server)).resolutions[id].choice, "drop");
});

test("clauses 2, 7, 12, 31: a withdrawal on the review page records a closed review app resolution", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  const id = await ask(server);
  await settled(async () => (await card(review, id))?.asker?.state, "not-running");
  const withdrawn = await withdraw(review, id);
  assert.equal(withdrawn.status, 200, withdrawn.text);
  const record = readJson(resolutionPath(root, id));
  const entry = (await coordination(server)).state.history.find((item) => item.action === "gate.withdraw");
  assert.deepEqual([record.resolver, record.outcome, record.choice, record.evidence.entry], ["review-app", "closed", null, entry.id]);
  assert.equal((await coordination(server)).resolutions[id].words.resolver, `${authorOf(root).name} withdrew this question in the review app on ${MACHINE} without an answer.`);
});

test("clauses 1, 2, 7, 16, 18, 31: an agent's closing without an answer records an agent resolution with its reason, harness, and checkout", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const closed = result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "The export layout question no longer applies." }] }));
  const record = readJson(resolutionPath(root, id));
  assert.deepEqual([record.resolver, record.outcome, record.choice, record.evidence], ["agent", "closed", null, { reason: "The export layout question no longer applies." }]);
  assert.equal(record.recordedBy.machine, MACHINE);
  assert.equal(record.recordedBy.harness, "Claude Code");
  assert.match(record.recordedBy.checkout, /\//);
  assert.deepEqual(closed.resolutions[id].words, {
    resolver: `An agent on ${MACHINE} closed this without an answer.`,
    evidence: "Reason: The export layout question no longer applies.",
    strength: NOT_PROVEN_AGENT
  });
});

test("clause 8: get_coordination_state states each pending gate's kind, the resolvers it accepts, and its lowest strength", { skip: posixOnly }, async (t) => {
  const { server } = await resolutionProject(t, { page: false });
  const decision = await ask(server);
  const correctness = await ask(server, { op: "ask", kind: "correctness", question: "Ship the export reports?", artifacts: [] });
  const read = await coordination(server);
  assert.deepEqual(read.gateKinds[decision], { kind: "decision", accepts: RESOLVERS, lowestStrength: "recorder-word" });
  assert.deepEqual(read.gateKinds[correctness], { kind: "correctness", accepts: ["review-app", "agent"], lowestStrength: "recorder-word" });
  assert.equal(read.resolutions[decision], undefined, "an open gate has no resolution yet");
});

test("clauses 6, 7, 8: a gate that a shaping record names reads as a work item, and every other gate keeps its own kind", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const question = await ask(server);
  const proposal = await ask(server, { ...DECISION_ASK, question: "Split the export reports into two items?" });
  const assistance = await ask(server, { op: "ask", kind: "assistance", question: "Install the signing key.", context: "Signing needs a key that only you can add.", artifacts: [] });
  const design = await ask(server, { op: "ask", kind: "visual-review", question: "Does the diagram look right?", context: "Only the layout.", artifacts: [] });
  const plain = await ask(server, { ...DECISION_ASK, question: "Keep the CSV export?" });
  // The initiative's shaping record names one gate as a question's and another as its pending proposal's, as a work item's rounds and proposals do.
  const shaping = {
    inputs: [], findings: [], gaps: [], adrs: [], ready: null, origin: null, merges: [], splitInto: null, mergedInto: null, kill: null, changedAt: "2026-11-01T10:00:00.000Z",
    questions: [{ id: "question-0000000a", round: 1, question: "Which formats matter?", recommended: null, settles: "Scope.", blocking: true, gate: question, askedAt: "2026-11-01T10:00:00.000Z", answer: null, withdrawn: false }],
    proposal: { kind: "split", gate: proposal, parts: [] }
  };
  await writeFile(path.join(root, ".prism/initiatives", INITIATIVE, "work-item.json"), `${JSON.stringify(shaping, null, 2)}\n`);
  const kinds = (await coordination(server)).gateKinds;
  const onlyReviewApp = { kind: "work-item", accepts: ["review-app", "agent"], lowestStrength: "recorder-word" };
  assert.deepEqual(kinds[question], onlyReviewApp, "a question's gate is a work item gate");
  assert.deepEqual(kinds[proposal], onlyReviewApp, "a proposal's gate is a work item gate");
  assert.deepEqual(kinds[assistance], { kind: "assistance", accepts: RESOLVERS, lowestStrength: "recorder-word" });
  assert.deepEqual(kinds[design], { kind: "visual-review", accepts: RESOLVERS, lowestStrength: "recorder-word" });
  assert.deepEqual(kinds[plain], { kind: "decision", accepts: RESOLVERS, lowestStrength: "recorder-word" }, "a gate no shaping record names keeps its own kind");
});

test("clause 10: an agent cannot record a review app answer or a proven resolution, and nothing changes", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const before = await coordination(server);
  for (const extra of [{ resolver: "review-app" }, { strength: "signed-in" }, { identity: { id: "u1", name: "Ada", signIn: "hosted Prism" } }, { via: "browser" }, { answer: { choice: "keep" } }]) {
    const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, reason: "The person said keep.", ...extra }] }));
    assert.equal(refused.code, "resolution_refused", JSON.stringify(extra));
    assert.equal(refused.message, "Only the review app's page records a person's answer in a review app, and only a sign-in records a proven resolution; an agent records a quoted answer with quote, a policy with decide, or a closing with reason.");
  }
  const after = await coordination(server);
  assert.equal(after.revision, before.revision);
  assert.equal(existsSync(resolutionPath(root, id)), false);
});

// A coordination state as an earlier release left it: a browser answer with its entry, a withdrawal, an autonomous decision,
// a conversation choice, a chat approval of a test command, and a bare closing.
const AT = "2026-11-01T10:00:00.000Z";
const LATER = "2026-11-01T11:00:00.000Z";
const BY = { name: "Grace Hopper", email: "grace@example.com", checkout: "reports/main on far" };
const gate = (id, extra = {}) => ({ id, kind: "decision", question: `Question ${id}?`, context: "Context.", artifacts: [], options: [{ id: "keep", label: "Keep", consequence: "Keeps it." }, { id: "drop", label: "Drop", consequence: "Drops it." }], recommended: { option: "keep", reason: "Safer." }, askedAt: AT, ...extra });
const EARLIER = {
  schemaVersion: 1, settings: {}, active: [], pending: [], next: [], evidence: [],
  closed: [
    gate("gate-0000000a", { answer: { choice: "keep", note: null, via: "browser", answeredAt: LATER, by: BY, entry: "a".repeat(32) }, closedAt: LATER }),
    gate("gate-0000000b", { closedAt: LATER, reason: "The person withdrew this question without an answer." }),
    gate("gate-0000000c", { closedAt: AT, reason: "Decided under full autonomy.", choice: "drop" }),
    gate("gate-0000000d", { closedAt: LATER, reason: "The user said to drop it in chat.", choice: "drop" }),
    gate("gate-0000000e", { closedAt: LATER, reason: "The user allowed this command in chat, as recorded by the agent: \"yes, run npm test\"" }),
    gate("gate-0000000f", { closedAt: LATER })
  ],
  history: [{ id: "b".repeat(32), action: "gate.withdraw", target: `gate:${INITIATIVE}/gate-0000000b`, before: null, after: "withdrawn", at: LATER, by: BY }]
};

async function earlierState(root, initiative = INITIATIVE) {
  await mkdir(path.join(root, ".prism/initiatives", initiative), { recursive: true });
  await writeFile(path.join(root, ".prism/initiatives", initiative, "state.json"), `${JSON.stringify(EARLIER, null, 2)}\n`);
}

const shape = (resolution) => ({ resolver: resolution.resolver, outcome: resolution.outcome, choice: resolution.choice, evidence: resolution.evidence, strength: resolution.strength, machine: resolution.recordedBy.machine, at: resolution.at, recorded: resolution.recorded });

test("clauses 4, 11, 20, 31: gates that ended before resolutions existed read in the shared form, and reading writes nothing", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  await earlierState(root);
  const { resolutions } = await coordination(server);
  assert.deepEqual(shape(resolutions["gate-0000000a"]), { resolver: "review-app", outcome: "answered", choice: "keep", evidence: { entry: "a".repeat(32), by: BY }, strength: "recorder-word", machine: "far", at: LATER, recorded: false });
  assert.equal(resolutions["gate-0000000a"].askedAt, AT, "a derived resolution names its gate's asking too");
  assert.deepEqual(shape(resolutions["gate-0000000b"]), { resolver: "review-app", outcome: "closed", choice: null, evidence: { entry: "b".repeat(32), by: BY }, strength: "recorder-word", machine: "far", at: LATER, recorded: false });
  assert.deepEqual(shape(resolutions["gate-0000000c"]), { resolver: "policy", outcome: "answered", choice: "drop", evidence: { policy: "autonomy", value: "full", setting: null }, strength: "recorder-word", machine: null, at: AT, recorded: false });
  assert.deepEqual(shape(resolutions["gate-0000000d"]), { resolver: "quoted-answer", outcome: "answered", choice: "drop", evidence: { quote: "The user said to drop it in chat." }, strength: "recorder-word", machine: null, at: LATER, recorded: false });
  assert.deepEqual(shape(resolutions["gate-0000000e"]), { resolver: "quoted-answer", outcome: "answered", choice: null, evidence: { quote: "yes, run npm test" }, strength: "recorder-word", machine: null, at: LATER, recorded: false });
  assert.deepEqual(shape(resolutions["gate-0000000f"]), { resolver: "agent", outcome: "closed", choice: null, evidence: { reason: null }, strength: "recorder-word", machine: null, at: LATER, recorded: false });
  assert.deepEqual(resolutions["gate-0000000a"].words, { resolver: "Grace Hopper answered in the review app on far.", evidence: "The review app's history keeps this answer.", strength: "Not proven: this rests on the word of the review app on far." });
  assert.deepEqual(resolutions["gate-0000000c"].words, { resolver: "Full autonomy settled this without asking.", evidence: "Prism did not record who set autonomy then.", strength: "Not proven: this rests on the word of the agent." });
  assert.equal(resolutions["gate-0000000d"].words.evidence, "Quote: “The user said to drop it in chat.”");
  assert.equal(resolutions["gate-0000000f"].words.evidence, "The agent gave no reason.");
  assert.equal(existsSync(path.join(root, ".prism/initiatives", INITIATIVE, "resolutions")), false, "a read writes no resolution");
});

// The resolution record of one asking, as a machine writes it.
const recordOf = (id, askedAt, fields = {}) => ({
  schemaVersion: 1, gate: id, askedAt, target: `gate:${INITIATIVE}/${id}`, kind: "decision", outcome: "closed", choice: null, note: null, resolver: "agent", evidence: { reason: null },
  strength: "recorder-word", identity: null, recordedBy: { machine: "far", harness: null, checkout: "reports/main" }, at: "2026-11-02T09:00:00.000Z", ...fields
});
const bytesOf = (value) => `${JSON.stringify(value, null, 2)}\n`;

test("clauses 3, 4, 25, 31: a sync that meets another machine's resolution of the same asking keeps the person's, which reads exactly as that machine wrote it", { skip: posixOnly }, async (t) => {
  const { recordMergeFor } = await import("../../dist/server/workflow/record-merge.mjs");
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const askedAt = askedAtOf(root, id);
  // This machine's agent closed the gate while the person answered the same asking on another machine, signed in there.
  result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "The question no longer applies." }] }));
  const file = resolutionPath(root, id, { askedAt });
  const local = readFileSync(file, "utf8");
  const proven = recordOf(id, askedAt, { outcome: "answered", choice: "keep", note: "Fine by me.", resolver: "review-app", evidence: { entry: "c".repeat(32), by: { name: "Ada Lovelace", email: null, checkout: "reports/main on far" } }, strength: "signed-in", identity: { id: "user-17", name: "Ada Lovelace", signIn: "hosted Prism" }, at: "2099-01-01T00:00:00.000Z" });
  const merge = await recordMergeFor(`initiatives/${INITIATIVE}/resolutions/${id}/${askingOf(askedAt)}.json`);
  assert.equal(typeof merge, "function", "an asking's resolution record has a structural merge");
  const merged = await merge({ path: `initiatives/${INITIATIVE}/resolutions/${id}/${askingOf(askedAt)}.json`, base: null, local, upstream: bytesOf(proven) });
  assert.deepEqual(JSON.parse(merged.contents), proven, "the person's resolution stands over the agent's, though it was recorded later");
  await arrive(file, proven);
  const read = (await coordination(server)).resolutions[id];
  const { schemaVersion, ...written } = proven;
  assert.deepEqual({ ...read, words: undefined, recorded: undefined }, { ...written, words: undefined, recorded: undefined }, "a resolution in a tool result has no schemaVersion");
  assert.equal(read.recorded, true);
  assert.deepEqual(read.words, { resolver: "Ada Lovelace answered in the review app on far.", evidence: "The review app's history keeps this answer.", strength: "Proven by the sign-in of Ada Lovelace through hosted Prism." });
  result(await change(server, { gateOperations: [DECISION_ASK] }));
  assert.deepEqual(readJson(file), proven, "a later write changed nothing of the arrived resolution");
});

test("clause 3: a store sync that meets two versions of one asking's resolution keeps the same one on every machine, whatever their times", async () => {
  const { recordMergeFor } = await import("../../dist/server/workflow/record-merge.mjs");
  const id = "gate-00000011";
  const askedAt = "2026-11-02T08:00:00.000Z";
  const file = `initiatives/${INITIATIVE}/resolutions/${id}/${askingOf(askedAt)}.json`;
  const merge = await recordMergeFor(file);
  assert.equal(typeof merge, "function", "an asking's resolution record has a structural merge");
  const both = async (one, other) => {
    const left = JSON.parse((await merge({ path: file, base: null, local: bytesOf(one), upstream: bytesOf(other) })).contents);
    const right = JSON.parse((await merge({ path: file, base: null, local: bytesOf(other), upstream: bytesOf(one) })).contents);
    assert.deepEqual(left, right, "both machines keep the same version");
    return left;
  };
  const agent = recordOf(id, askedAt, { evidence: { reason: "No longer applies." }, at: "2026-11-02T09:00:00.000Z" });
  const person = recordOf(id, askedAt, { outcome: "answered", choice: "drop", resolver: "review-app", evidence: { entry: "d".repeat(32), by: null }, at: "2026-11-02T10:00:00.000Z" });
  const quoted = recordOf(id, askedAt, { outcome: "answered", choice: "drop", resolver: "quoted-answer", evidence: { quote: "Drop it." }, at: "2026-11-02T08:30:00.000Z" });
  const asked = { schemaVersion: 1, gate: id, askedAt, target: `gate:${INITIATIVE}/${id}`, kind: "sandbox-exit", allows: [{ command: "npm test", folder: "" }] };
  assert.equal((await both(agent, person)).resolver, "review-app", "the review app's resolution stands over an agent's recorded earlier");
  assert.equal((await both(quoted, person)).resolver, "review-app");
  assert.equal((await both(agent, quoted)).resolver, "quoted-answer");
  assert.equal((await both(asked, agent)).resolver, "agent", "a resolution stands over a record that only asks");
  const later = recordOf(id, askedAt, { evidence: { reason: "Superseded." }, at: "2026-11-02T11:00:00.000Z" });
  await both(agent, later);
  assert.equal(typeof await recordMergeFor(`initiatives/${INITIATIVE}/resolutions/${id}.json`), "function", "a record without an asking keeps its merge too");
});

test("clauses 3, 4, 16: an agent's closing reads as its own, never as another asking's record or one without an asking, which stay as they were", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const askedAt = askedAtOf(root, id);
  // An earlier asking under the same id, from another machine, answered by the person before this gate was asked, and a record of the same answer without an asking.
  const earlierAsking = recordOf(id, "2026-01-01T00:00:00.000Z", { outcome: "answered", choice: "drop", resolver: "review-app", evidence: { entry: "e".repeat(32), by: { name: "Ada", email: null, checkout: "reports/main on other" } }, recordedBy: { machine: "other", harness: null, checkout: "reports/main" }, at: "2026-01-01T00:05:00.000Z" });
  const { askedAt: _, ...withoutAsking } = earlierAsking;
  await arrive(resolutionPath(root, id, { askedAt: earlierAsking.askedAt }), earlierAsking);
  await arrive(earlierResolutionPath(root, id), withoutAsking);
  const closed = result(await change(server, { gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
  // A third asking's record that a sync brings after the closing changes nothing either.
  const laterAsking = recordOf(id, "2099-01-01T00:00:00.000Z", { outcome: "answered", choice: "keep", resolver: "review-app", evidence: { entry: "f".repeat(32), by: null } });
  await arrive(resolutionPath(root, id, { askedAt: laterAsking.askedAt }), laterAsking);
  const own = readJson(resolutionPath(root, id, { askedAt }));
  assert.deepEqual([own.resolver, own.outcome, own.askedAt, own.evidence], ["agent", "closed", askedAt, { reason: "No longer applies." }]);
  for (const read of [closed.resolutions[id], (await coordination(server)).resolutions[id]]) {
    assert.deepEqual([read.resolver, read.outcome, read.choice, read.askedAt, read.recorded, read.recordedBy.machine], ["agent", "closed", null, askedAt, true, MACHINE]);
    assert.equal(read.words.resolver, `An agent on ${MACHINE} closed this without an answer.`);
  }
  assert.deepEqual(readJson(resolutionPath(root, id, { askedAt: earlierAsking.askedAt })), earlierAsking, "another asking's record stays exactly as it arrived");
  assert.deepEqual(readJson(earlierResolutionPath(root, id)), withoutAsking, "a record without an asking stays exactly as it arrived");
  assert.deepEqual(readJson(resolutionPath(root, id, { askedAt: laterAsking.askedAt })), laterAsking);
});

test("clauses 4, 16: an agent's closing reads as its own when the gate was asked on a machine whose clock runs ahead", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const plain = await ask(server);
  const chat = await ask(server, { ...DECISION_ASK, question: "Run the export check?" });
  // A sync from a machine whose clock runs ten minutes ahead leaves its gates asked after this machine's now.
  const file = path.join(root, ".prism/initiatives", INITIATIVE, "state.json");
  const state = readJson(file);
  const ahead = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  for (const gate of state.pending) gate.askedAt = ahead;
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`);
  const reasons = { [plain]: "No longer applies.", [chat]: "The user allowed this command in chat, as recorded by the agent: \"yes\"" };
  const closed = result(await change(server, { gateOperations: Object.entries(reasons).map(([id, reason]) => ({ op: "resolve", id, reason })) }));
  const read = (await coordination(server)).resolutions;
  for (const [id, reason] of Object.entries(reasons)) {
    const record = readJson(resolutionPath(root, id, { askedAt: ahead }));
    assert.deepEqual([record.resolver, record.askedAt, record.evidence], ["agent", ahead, { reason }]);
    for (const reported of [closed.resolutions[id], read[id]]) {
      assert.deepEqual([reported.resolver, reported.outcome, reported.recorded, reported.askedAt], ["agent", "closed", true, ahead], id);
      assert.equal(reported.words.resolver, `An agent on ${MACHINE} closed this without an answer.`);
    }
  }
});

test("clause 16: an agent cannot close a gate whose own asking already holds the person's resolution, and nothing changes", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const id = await ask(server);
  const askedAt = askedAtOf(root, id);
  // The person's answer of this asking reached this machine through a sync before the gate's answer did.
  const person = recordOf(id, askedAt, { outcome: "answered", choice: "keep", resolver: "review-app", evidence: { entry: "9".repeat(32), by: null } });
  await arrive(resolutionPath(root, id, { askedAt }), person);
  const before = await coordination(server);
  const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
  assert.equal(refused.code, "invalid_changes");
  assert.equal(refused.gate, id);
  assert.equal((await coordination(server)).revision, before.revision);
  assert.deepEqual(readJson(resolutionPath(root, id, { askedAt })), person);
});

test("clause 4: a record without an asking reads only where it states its gate's own ending", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  await earlierState(root);
  const legacy = (id, fields) => { const { askedAt: _, ...value } = recordOf(id, AT, fields); return value; };
  // The person's answer with the gate's own history entry, an agent's closing at the gate's closedAt, and a review app answer that a gate closed by an agent never had.
  const answered = legacy("gate-0000000a", { outcome: "answered", choice: "keep", resolver: "review-app", evidence: { entry: "a".repeat(32), by: BY }, at: LATER });
  const closing = legacy("gate-0000000f", { at: LATER });
  const foreign = legacy("gate-0000000d", { outcome: "answered", choice: "keep", resolver: "review-app", evidence: { entry: "e".repeat(32), by: BY }, at: AT });
  for (const value of [answered, closing, foreign]) await arrive(earlierResolutionPath(root, value.gate), value);
  const { resolutions } = await coordination(server);
  assert.deepEqual([resolutions["gate-0000000a"].recorded, resolutions["gate-0000000a"].recordedBy, resolutions["gate-0000000a"].askedAt], [true, answered.recordedBy, null], "a record that names the gate's own answer and entry reads as written");
  assert.deepEqual([resolutions["gate-0000000f"].resolver, resolutions["gate-0000000f"].recorded, resolutions["gate-0000000f"].recordedBy.machine], ["agent", true, "far"], "an agent's record at the gate's closing reads as written");
  assert.deepEqual(shape(resolutions["gate-0000000d"]), { resolver: "quoted-answer", outcome: "answered", choice: "drop", evidence: { quote: "The user said to drop it in chat." }, strength: "recorder-word", machine: null, at: LATER, recorded: false }, "a record that states another ending is set aside");
  assert.deepEqual(readJson(earlierResolutionPath(root, "gate-0000000d")), foreign, "a record set aside stays as it was");
});

test("clause 19: wait_for_user_gate returns each answer with its resolution and names its resolver and strength", { skip: posixOnly }, async (t) => {
  const { server, review } = await resolutionProject(t);
  const id = await ask(server);
  await answer(review, id, "keep");
  const waited = await server.call("wait_for_user_gate", { initiative: INITIATIVE, gateId: id, maxWaitMinutes: 1 });
  const value = result(waited);
  assert.equal(value.status, "answered");
  const returned = value.answered.find((item) => item.id === id);
  assert.equal(returned.resolution.resolver, "review-app");
  assert.equal(returned.resolution.strength, "recorder-word");
  const text = waited.result.content.map((item) => item.text ?? "").join("\n");
  assert.ok(text.includes(`Resolved by: ${returned.resolution.words.resolver} ${NOT_PROVEN_APP}`), text);
});

test("clauses 11, 20, 22: a shipped initiative's gates read in the shared form, and reading them writes no record", async (t) => {
  const { root, call } = await earlierShippedProject(t);
  await earlierState(root, "reports");
  const read = await call("get_coordination_state", { initiative: "reports" });
  assert.equal(read.error, null, read.text);
  assert.equal(read.value.resolutions["gate-0000000a"].resolver, "review-app");
  assert.equal(read.value.resolutions["gate-0000000e"].resolver, "quoted-answer");
  assert.equal(existsSync(path.join(root, ".prism/initiatives/reports/resolutions")), false);
  assert.equal(existsSync(path.join(root, ".prism/initiatives/reports/settings")), false);
  const refused = await call("update_coordination_state", { initiative: "reports", expectedRevision: read.value.revision, changes: { gateOperations: [{ ...DECISION_ASK }] } });
  assert.equal(refused.value?.code, "initiative_shipped");
  assert.equal(existsSync(path.join(root, ".prism/initiatives/reports/resolutions")), false);
});
