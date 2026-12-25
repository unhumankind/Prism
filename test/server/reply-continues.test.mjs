import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { isolateGit } from "./fixtures/workspace-artifacts.mjs";
import { CLAUDE_CLIENT, CLAUDE_SESSION, CLOUD_ASKER_ENV, INITIATIVE, LOCATION, PLAN, TEAMMATE_REPLY, askQuestion, continueNow, continueOf, deliveryOf, noteOf, noteTarget, artifactTarget, personNote, posixOnly, reply, replyProject, result, sessionTargets, targetsOf, teammateReply } from "./fixtures/reply-continues.mjs";
import { askerServer } from "./fixtures/gate-askers.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/note-answers.md §1, §2, §4, §8.
// Contract: docs/plans/note-answers-one-press/slice.md clauses 7 to 16.
// A person's reply to an agent's note, or a note that mentions an agent session, continues that session's work in the same press,
// on the target its Goes to names, with no confirmation outside the page, and reaches only the session it is aimed at.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

const OTHER_SESSION = "5b1d7e2a-0000-4a8e-9d21-7f0c3b9e4a16";
// A resumed session that keeps running, so the test sees one start and no second one.
const HOLD = { claude: [{ hold: "forever" }] };
const resumes = (s, id = CLAUDE_SESSION) => s.starts().filter((entry) => entry.argv.includes(id));
// Every resume is itself a claude run, so a new session is a claude run that resumes no session.
const freshRuns = (s, id = CLAUDE_SESSION) => s.runs("claude").filter((run) => !run.argv.includes(id));

test("clauses 7 and 9: a reply's targets name the note's session first, and Reply resumes that session under its own id in the same press", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder } = await replyProject(context, { plans: HOLD });
  const own = await sessionTargets(review, noteTarget(note), holder);
  assert.equal(own.owner, "own");
  assert.equal(own.running, false);
  const kinds = own.options.map((option) => [option.kind, option.group, option.reason === null]);
  assert.deepEqual(kinds[0], ["resume", "asker", true], "the first target is a resume of the session that wrote the note");
  assert.ok(kinds.some(([kind, , available]) => kind === "new-session" && available), "a new orchestration session of the note's work item is offered");
  assert.equal(own.preset, own.options[0].value);
  for (const option of own.options) assert.equal(typeof option.consequence, "string", "each target says what sending does");
  const applied = await reply(review, note, "Two days.");
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  assert.deepEqual(applied.json.deliveries.map((delivery) => [delivery.session, delivery.state, delivery.goesTo?.kind]), [[holder, "delivered", "resume"]]);
  assert.equal(resumes(s).length, 1, "the resume started within the press");
  assert.deepEqual(s.dialogs(), [], "nothing asked outside the page");
  const delivery = await deliveryOf(agent, note, "Two days.", holder);
  assert.deepEqual([delivery.state, delivery.reason, delivery.goesTo.kind], ["delivered", "by a resume on this computer", "resume"]);
  assert.equal(typeof delivery.at, "string");
  await pause(1000, "a continued reply must not be continued again, which no event signals");
  assert.equal(resumes(s).length, 1, "exactly one resume");
  assert.equal(freshRuns(s).length, 0, "no new session starts beside it");
});

test("clause 10: a reply sent to a new orchestration session starts one for the note's work item, and the reply waits for it", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder } = await replyProject(context, { plans: HOLD });
  const own = await sessionTargets(review, noteTarget(note), holder);
  const fresh = own.options.find((option) => option.kind === "new-session" && option.machine?.thisMachine);
  assert.ok(fresh, "a new session on this computer is a target");
  const applied = await reply(review, note, "Start over.", { goesTo: { [holder]: fresh.value } });
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const [run] = await settled(() => s.runs("claude"), (runs) => runs.length === 1);
  const prompt = await settled(() => s.inputs(run.pid).find((message) => message.type === "user"), Boolean);
  assert.equal(prompt.message.content, `/prism:orchestrate ${INITIATIVE}`);
  assert.deepEqual(resumes(s), [], "the session that wrote the note is not resumed as well");
  assert.deepEqual(s.dialogs(), []);
  const delivery = await deliveryOf(agent, note, "Start over.", holder);
  assert.equal(delivery.state, "pending");
  assert.equal(delivery.goesTo.kind, "new-session");
  assert.match(delivery.reason, /new orchestration session/i);
});

test("clause 9: a reply to a cloud session's note wakes that cloud session in the same press", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder } = await replyProject(context, { env: CLOUD_ASKER_ENV });
  const own = await sessionTargets(review, noteTarget(note), holder);
  assert.equal(own.options[0].kind, "wake");
  assert.equal(own.preset, own.options[0].value);
  const applied = await reply(review, note, "Two days.");
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const [wake] = await settled(() => s.wakes(), (list) => list.length === 1);
  assert.deepEqual(wake.argv.slice(-2), ["--cloud", CLOUD_ASKER_ENV.CLAUDE_CODE_REMOTE_SESSION_ID]);
  assert.match(wake.argv[1], new RegExp(`note ${note}`), "the wake points the session at the note");
  assert.deepEqual(s.dialogs(), []);
  const delivery = await deliveryOf(agent, note, "Two days.", holder);
  assert.deepEqual([delivery.state, delivery.reason], ["delivered", "by a wake of its cloud session"]);
});

test("clause 7 and 9: a person's note that mentions a session that is not running continues that session in the same press", { skip: posixOnly }, async (context) => {
  const { s, review, agent, holder, version } = await replyProject(context, { plans: HOLD });
  const mentioned = await sessionTargets(review, artifactTarget(), holder, [holder]);
  assert.equal(mentioned.options[0].kind, "resume");
  const applied = await personNote(review, version, 3, `Over to you @session:${holder}`, { mentions: [{ kind: "session", id: holder }] });
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  assert.equal(resumes(s).length, 1);
  assert.deepEqual(s.dialogs(), []);
  const written = result(await agent.call("get_artifact", { path: PLAN })).notes.find((item) => item.text.startsWith("Over to you"));
  assert.deepEqual(written.deliveries.map((delivery) => [delivery.session, delivery.state]), [[holder, "delivered"]]);
});

test("clause 7: a free note and a work item mention reach no session, so their targets list none", { skip: posixOnly }, async (context) => {
  const { review, holder } = await replyProject(context);
  const read = await targetsOf(review, artifactTarget(), []);
  assert.equal(read.status, 200, read.text);
  assert.deepEqual(read.json.sessions, []);
  const own = await targetsOf(review, artifactTarget(), [holder]);
  assert.deepEqual(own.json.sessions.map((entry) => entry.session), [holder]);
});

test("clause 8: a Goes to that names no offered target is refused, and nothing is stored or started", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder } = await replyProject(context, { plans: HOLD });
  const refused = await reply(review, note, "Two days.", { goesTo: { [holder]: "resume@machine-ffffffffffffffff" } });
  assert.equal(refused.status >= 400 && refused.status < 500, true, JSON.stringify(refused.json));
  assert.equal(refused.json.error?.code ?? refused.json.code, "not_offered");
  assert.deepEqual((await noteOf(agent, note)).replies, [], "the refused reply is not stored");
  await pause(500, "a refused reply must start nothing, which no event signals");
  assert.deepEqual([resumes(s), s.runs("claude")], [[], []]);
});

test("clause 11: a reply that no target can carry is stored, says why nothing continued it, keeps the note open, and starts nothing", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder } = await replyProject(context);
  // This computer's claude and codex are gone, so neither a resume nor a new session can start.
  for (const name of ["claude", "claude-session", "codex"]) await rm(path.join(s.bin, name), { force: true });
  const own = await sessionTargets(review, noteTarget(note), holder);
  assert.equal(own.preset, null);
  assert.equal(typeof own.reason, "string");
  const applied = await reply(review, note, "Two days.");
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const delivery = await deliveryOf(agent, note, "Two days.", holder);
  assert.equal(delivery.state, "not-reached");
  assert.ok(delivery.reason.length > 0);
  assert.equal((await noteOf(agent, note)).state, "open");
  assert.deepEqual([s.starts(), s.runs(), s.wakes()], [[], [], []]);
});

test("clause 12: while the session waits on a gate, the reply goes to it there and no session is started, woken, or resumed", { skip: posixOnly }, async (context) => {
  const { s, review, agent, note, holder } = await replyProject(context);
  // The session waits on a question about another document, so no gate on the plan holds the reply.
  const other = result(await agent.call("update_artifact", { operations: [{ op: "write", path: "docs/plans/billing/other.md", content: "# Other\n\nAnother page.\n", expectedVersion: null }] })).artifacts[0];
  const asked = result(await agent.call("update_notes", { path: "docs/plans/billing/other.md", operations: [{ op: "ask", version: other.version, line: 3, question: "Keep it?", context: "It is old.", options: [{ id: "yes", label: "Yes", consequence: "Kept." }], recommended: { option: "yes", reason: "Old is fine." } }] })).results[0];
  const waiting = agent.call("wait_for_user_gate", { artifact: "docs/plans/billing/other.md", gateIds: [asked.gate], maxWaitMinutes: 1 });
  const own = await settled(() => sessionTargets(review, noteTarget(note), holder), (entry) => entry?.running === true);
  assert.deepEqual(own.options.map((option) => option.group), ["running"]);
  assert.equal(own.preset, own.options[0].value);
  assert.equal((await reply(review, note, "Two days.")).status, 200);
  const waited = result(await waiting);
  assert.equal(waited.status, "noted");
  assert.match(JSON.stringify(waited), /Two days\./);
  assert.deepEqual([s.starts(), s.runs(), s.wakes()], [[], [], []]);
  const delivery = await deliveryOf(agent, note, "Two days.", holder);
  assert.deepEqual([delivery.state, delivery.reason], ["delivered", "in its gate wait"]);
});

test("clause 13: a teammate's reply that a store sync brings starts nothing, and Continue on this computer resumes the session in one press", { skip: posixOnly }, async (context) => {
  const { s, store, review, agent, note, holder } = await replyProject(context, { plans: HOLD });
  const replyId = await teammateReply(store, note, holder, "From a teammate.");
  const before = await deliveryOf(agent, note, replyId, holder);
  assert.deepEqual([before.state, before.reason], ["pending", TEAMMATE_REPLY]);
  const action = await continueOf(review, note, holder, replyId);
  assert.ok(action, "the teammate's delivery lists note.continue on this computer");
  assert.equal(action.label, "Continue");
  assert.equal(action.available, true);
  await pause(1000, "a teammate's reply must start nothing by itself, which no event signals");
  assert.deepEqual([s.starts(), s.runs(), s.wakes()], [[], [], []]);
  const continued = await continueNow(review, note, holder, replyId);
  assert.equal(continued.status, 200, JSON.stringify(continued.json));
  assert.equal(resumes(s).length, 1);
  assert.deepEqual(s.dialogs(), []);
  const after = await deliveryOf(agent, note, replyId, holder);
  assert.deepEqual([after.state, after.reason], ["delivered", "by a resume on this computer"]);
});

test("clause 13: on a computer where the session is a teammate's, the targets offer nothing and the reply is only recorded", { skip: posixOnly }, async (context) => {
  // The agent ran as a cloud session of another Claude account, which this computer is not signed in to.
  const { s, review, agent, note, holder } = await replyProject(context, { env: { ...CLOUD_ASKER_ENV, CLAUDE_CODE_ACCOUNT_UUID: "9d3b7e21-5a4c-4f08-b6e2-1c7a9f3d5e80" } });
  const own = await sessionTargets(review, noteTarget(note), holder);
  assert.deepEqual([own.owner, own.options, own.preset], ["teammate", [], null]);
  assert.equal(own.reason, TEAMMATE_REPLY);
  assert.equal((await reply(review, note, "Two days.")).status, 200);
  const delivery = await deliveryOf(agent, note, "Two days.", holder);
  assert.deepEqual([delivery.state, delivery.reason], ["pending", TEAMMATE_REPLY]);
  await pause(800, "a teammate's session must start nothing here, which no event signals");
  assert.deepEqual([s.starts(), s.runs(), s.wakes()], [[], [], []]);
});

test("clause 14: each sent reply has a route file in the note's folder that names where it went and who sent it, and nothing of the text or the session id", { skip: posixOnly }, async (context) => {
  const { store, review, note, holder } = await replyProject(context, { plans: HOLD });
  assert.equal((await reply(review, note, "Two days.")).status, 200);
  const folder = path.join(store, "artifact-notes", ...LOCATION.split("/"), note);
  const routes = [];
  for (const name of await readdir(folder)) {
    const value = JSON.parse(await readFile(path.join(folder, name), "utf8"));
    if (value.kind === "route") routes.push(value);
  }
  assert.equal(routes.length, 1);
  const [route] = routes;
  assert.deepEqual(Object.keys(route).sort(), ["at", "by", "goesTo", "kind", "reply", "to"]);
  assert.deepEqual(route.to, { kind: "session", id: holder });
  assert.match(route.goesTo, /^resume@machine-[0-9a-f]{16}$/);
  assert.match(route.by.machine.id, /^machine-[0-9a-f]{16}$/);
  assert.doesNotMatch(JSON.stringify(route), new RegExp(`${CLAUDE_SESSION}|Two days`), "the route holds no session id and no text");
});

test("clause 15: a delivery reads with where it went, and one sent to another computer waits for that computer and starts nothing here", { skip: posixOnly }, async (context) => {
  const { s, store, review, agent, note, holder } = await replyProject(context, { plans: HOLD });
  const id = "machine-a0000000000000f1";
  await mkdir(path.join(store, "computers"), { recursive: true });
  await writeFile(path.join(store, "computers", `${id}.json`), `${JSON.stringify({ schemaVersion: 1, machine: { id, host: "studio" }, account: "4f1c2a9e-0b7d-4c3e-9a51-6d2e8f0b1c34", can: { wake: true, newSession: true }, seenAt: new Date().toISOString() }, null, 2)}\n`);
  const own = await sessionTargets(review, noteTarget(note), holder);
  const studio = own.options.find((option) => option.value === `new-session@${id}`);
  assert.ok(studio, "the person's other computer is a target");
  assert.equal((await reply(review, note, "On the studio, please.", { goesTo: { [holder]: studio.value } })).status, 200);
  const delivery = await deliveryOf(agent, note, "On the studio, please.", holder);
  assert.deepEqual([delivery.state, delivery.reason, delivery.goesTo], ["pending", "Waiting for studio to start a new orchestration session.", { kind: "new-session", machine: "studio" }]);
  await pause(800, "a reply sent to another computer must start nothing here, which no event signals");
  assert.deepEqual([s.starts(), s.runs(), s.wakes()], [[], [], []]);
});

test("clause 16: a reply resumes only the session that wrote the note, never another session of the same harness in the checkout", { skip: posixOnly }, async (context) => {
  const { s, review, note, version } = await replyProject(context, { plans: HOLD });
  // Another session of Claude Code ran later in the same checkout and wrote a note of its own.
  const later = await askerServer(context, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: OTHER_SESSION } });
  result(await later.call("update_notes", { path: PLAN, operations: [{ op: "write", version, line: 5, text: "Another session's note." }] }));
  assert.equal((await reply(review, note, "Two days.")).status, 200);
  const started = await settled(() => s.starts(), (list) => list.length === 1);
  assert.ok(started[0].argv.includes(CLAUDE_SESSION), "the session that wrote the note is resumed under its own id");
  assert.ok(!started[0].argv.includes(OTHER_SESSION));
});

test("clause 7: a question on the same document from another session does not change where a reply to this session goes", { skip: posixOnly }, async (context) => {
  const { s, review, note, holder, version } = await replyProject(context);
  const later = await askerServer(context, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: OTHER_SESSION } });
  await askQuestion(later, version);
  const own = await sessionTargets(review, noteTarget(note), holder);
  assert.equal(own.options.some((option) => option.group === "answer"), false, "only a gate that this session asked can hold its replies");
});
