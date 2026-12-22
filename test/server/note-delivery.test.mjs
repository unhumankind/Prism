import assert from "node:assert/strict";
import { appendFile, mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { answerGate, browserRequest, checkout, git, isolateGit, ok, requirementFile, reviewBrowser, server, workspace, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { CLAUDE_CLIENT, CLAUDE_SESSION, actionOf, apply, askerFixture, askerServer, get, listing, result } from "./fixtures/gate-askers.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

const posixDialogs = process.platform === "win32" ? "the stub dialogs are POSIX scripts" : false;

// Contract clauses 61 to 68, with clause 54, of the notes on documents design: a reply to an agent's note and a mention reach the sessions they point at, once, and the page shows whether they arrived.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

const PLAN = "docs/plans/billing/slice.md";
const LOCATION = "plans/billing/slice.md";
const DOC = "# Billing\n\nInvoices go out late.\n\n- First item.\n- Second item.\n";
const SESSION_A = "8c1d7e2a-1111-4a8e-9d21-7f0c3b9e4a16";
const SESSION_B = "8c1d7e2a-2222-4a8e-9d21-7f0c3b9e4a16";

async function project(context) {
  const place = await workspace(context);
  const api = await checkout(place, "api", { paths: ["- Requirements: docs/requirements", "- Plans: docs/plans"] });
  git(api, "config", "user.name", "Ada Reviewer");
  const agentA = await server(context, place, api, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: SESSION_A } });
  const agentB = await server(context, place, api, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: SESSION_B } });
  const review = await reviewBrowser(context, api);
  // The billing work item cites an Approved requirement file, so it is ready and a session can claim it.
  await writeArtifact(agentA, "docs/requirements/billing.md", requirementFile("Billing"));
  const asked = ok(await agentA.call("update_artifact", { operations: [{ op: "ask_approval", path: "docs/requirements/billing.md", context: "Billing." }] }));
  assert.equal((await answerGate(review, { id: asked.artifacts[0].gate, choice: "approve" })).status, 200);
  const roadmap = ok(await agentA.call("get_roadmap", {}));
  ok(await agentA.call("update_roadmap", { expectedRevision: roadmap.revision ?? null, operations: [{ op: "add_initiative", id: "billing", title: "Billing", intent: "Send invoices on time.", band: "Next", requirements: ["docs/requirements/billing.md#1"] }] }));
  const written = await writeArtifact(agentA, PLAN, DOC);
  return { place, api, agentA, agentB, review, version: written.version };
}
const noteTarget = (id) => `note:workspace:${LOCATION}#${id}`;
async function personReply(review, id, text, mentions = []) {
  const listed = await browserRequest(review, `/api/actions?target=${encodeURIComponent(noteTarget(id))}`);
  const action = listed.body.actions.find((item) => item.id === "note.reply");
  return browserRequest(review, "/api/actions/apply", { method: "POST", body: { action: "note.reply", target: noteTarget(id), input: { text, mentions: JSON.stringify(mentions) }, revision: action.revision } });
}
async function personNote(review, version, block, text, mentions = []) {
  return browserRequest(review, "/api/actions/apply", { method: "POST", body: { action: "note.write", target: `artifact:workspace:${PLAN}`, input: { block: String(block), text, mentions: JSON.stringify(mentions) }, revision: version } });
}
// Any Prism result of a session carries the notes delivered to it since its last result.
const delivered = async (prism) => ok(await prism.call("get_roadmap", {})).deliveredNotes ?? [];
const noteOf = async (prism, id) => ok(await prism.call("get_artifact", { path: PLAN })).notes.find((note) => note.id === id);
// The holder id that a session's notes name, which the Agents page lists and a person's mention names.
const holderOf = async (prism, version) => {
  const id = ok(await prism.call("update_notes", { path: PLAN, operations: [{ op: "write", version, line: 1, text: "Marker." }] })).results[0].note;
  return (await noteOf(prism, id)).author.session;
};

test("clauses 61 and 62: a person's reply to an agent's note reaches that session in its next Prism result, once", async (context) => {
  const { agentA, agentB, review, version } = await project(context);
  const id = ok(await agentA.call("update_notes", { path: PLAN, operations: [{ op: "write", version, line: 3, text: "Late by how much?" }] })).results[0].note;
  await delivered(agentA);
  assert.equal((await personReply(review, id, "Two days.")).status, 200);
  const first = await delivered(agentA);
  assert.equal(first.length, 1);
  assert.equal(first[0].note, id);
  assert.match(JSON.stringify(first[0]), /Two days\./);
  assert.deepEqual(await delivered(agentA), [], "each delivery reaches its session once");
  assert.deepEqual(await delivered(agentB), [], "another session gets nothing");
  const note = await noteOf(agentA, id);
  assert.equal(note.replies[0].deliveries.length, 1);
  assert.equal(note.replies[0].deliveries[0].state, "delivered");
});

test("clause 62: a running gate wait of the session returns with status noted and the delivered reply", async (context) => {
  const { agentA, review, version } = await project(context);
  // The session waits on a question about another document, since a reply on a document that its waited gate is about goes with that gate's answer instead.
  const other = "docs/plans/billing/export.md";
  const otherVersion = (await writeArtifact(agentA, other, DOC)).version;
  const asked = ok(await agentA.call("update_notes", { path: other, operations: [{ op: "ask", version: otherVersion, line: 5, question: "Which item first?", context: "Order matters for the export.", options: [{ id: "first", label: "First", consequence: "First goes first." }], recommended: { option: "first", reason: "It is first." } }] })).results[0];
  const id = ok(await agentA.call("update_notes", { path: PLAN, operations: [{ op: "write", version, line: 3, text: "Late by how much?" }] })).results[0].note;
  const waiting = agentA.call("wait_for_user_gate", { artifact: other, gateIds: [asked.gate], maxWaitMinutes: 1 });
  await pause(500, "the wait must be running before the reply arrives");
  assert.equal((await personReply(review, id, "Two days.")).status, 200);
  const waited = ok(await waiting);
  assert.equal(waited.status, "noted");
  assert.match(JSON.stringify(waited), /Two days\./);
  assert.deepEqual(await delivered(agentA), [], "a delivery the wait returned is not shown again");
});

test("clause 65: a mention of a work item reaches each running session that claims it, once, and no other session", async (context) => {
  const { agentA, agentB, review, version } = await project(context);
  ok(await agentB.call("update_initiative", { initiative: "billing", expectedRevision: null, operations: [{ op: "create", slug: "billing", title: "Billing", requirements: ["docs/requirements/billing.md#1"] }, { op: "claim", slug: "billing" }] }));
  await delivered(agentA);
  await delivered(agentB);
  assert.equal((await personNote(review, version, 1, "Billing team, look here.", [{ kind: "item", id: "billing" }])).status, 200);
  const toB = await delivered(agentB);
  assert.equal(toB.length, 1);
  assert.match(JSON.stringify(toB[0]), /Billing team, look here\./);
  assert.deepEqual(await delivered(agentB), []);
  assert.deepEqual(await delivered(agentA), [], "a session without a claim on the item gets nothing");
  const reached = await settled(async () => ok(await agentA.call("get_artifact", { path: PLAN })).notes.find((note) => note.text === "Billing team, look here."), (note) => note?.deliveries?.some((entry) => entry.item === "billing" && entry.state === "reached"));
  assert.ok(reached.deliveries.some((entry) => entry.item === "billing" && entry.state === "reached"), "the mention reached the session working on the item");
});

test("clause 65: a mention of a work item that no running session works on is kept for agents that start on it, and starts nothing", async (context) => {
  const { agentA, review, version } = await project(context);
  await delivered(agentA);
  assert.equal((await personNote(review, version, 1, "For whoever picks this up.", [{ kind: "item", id: "billing" }])).status, 200);
  assert.deepEqual(await delivered(agentA), []);
  const note = ok(await agentA.call("get_artifact", { path: PLAN })).notes.find((item) => item.text === "For whoever picks this up.");
  assert.deepEqual(note.deliveries.map((entry) => [entry.item, entry.state]), [["billing", "kept"]]);
  assert.equal(note.deliveries.some((entry) => entry.session), false, "a work item mention creates no delivery to a session");
});

test("clause 66: a free note that answers no agent and mentions nothing creates no delivery", async (context) => {
  const { place, agentA, review, version } = await project(context);
  await delivered(agentA);
  assert.equal((await personNote(review, version, 1, "Just a thought.")).status, 200);
  assert.deepEqual(await delivered(agentA), []);
  const note = ok(await agentA.call("get_artifact", { path: PLAN })).notes.find((item) => item.text === "Just a thought.");
  assert.deepEqual(note.deliveries, []);
  assert.ok(place);
});

test("clauses 61, 62, and 67: a person's mention of a session reaches that session, and its delivery state is shared through the note's files", async (context) => {
  const { place, agentA, agentB, review, version } = await project(context);
  const holderB = await holderOf(agentB, version);
  await delivered(agentB);
  assert.equal((await personNote(review, version, 3, "Over to you.", [{ kind: "session", id: holderB }])).status, 200);
  const toB = await delivered(agentB);
  assert.equal(toB.length, 1);
  const note = ok(await agentA.call("get_artifact", { path: PLAN })).notes.find((item) => item.text === "Over to you.");
  assert.deepEqual(note.deliveries.map((entry) => [entry.session, entry.state]), [[holderB, "delivered"]]);
  const { readdir } = await import("node:fs/promises");
  const files = await readdir(path.join(place.store, "artifact-notes", ...LOCATION.split("/"), note.id));
  assert.ok(files.length >= 2, "the delivery is a file of the note's folder");
});

test("clauses 64 and 54: a mention of a session that no delivery can reach is recorded not-reached with the reason, and the note stays open", async (context) => {
  const { agentA, review, version } = await project(context);
  assert.equal((await personNote(review, version, 3, "Anyone there?", [{ kind: "session", id: "session-0123456789abcdef" }])).status, 200);
  const note = await settled(async () => ok(await agentA.call("get_artifact", { path: PLAN })).notes.find((item) => item.text === "Anyone there?"), (found) => found?.deliveries?.[0]?.state === "not-reached");
  assert.equal(note.deliveries[0].state, "not-reached");
  assert.equal(typeof note.deliveries[0].reason, "string");
  assert.ok(note.deliveries[0].reason.length > 0);
  assert.equal(note.state, "open");
});


test("clause 63: a reply to the note of a session that is not running resumes that session on this machine and never starts a new session", { skip: posixDialogs }, async (context) => {
  const s = await askerFixture(context, { dialog: { code: 0 }, plans: { claude: [{ hold: "forever" }] } });
  const store = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-notes-store-")));
  context.after(() => rm(store, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await appendFile(path.join(s.root, ".prism/workflow.md"), `\n## Workspace\n- Store: ${path.relative(s.root, store).split(path.sep).join("/")}\n- Repository: notes-api\n`);
  const agent = await askerServer(context, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const written = result(await agent.call("update_artifact", { operations: [{ op: "write", path: PLAN, content: DOC, expectedVersion: null }] })).artifacts[0];
  const id = result(await agent.call("update_notes", { path: PLAN, operations: [{ op: "write", version: written.version, line: 3, text: "Late by how much?" }] })).results[0].note;
  const review = await s.page();
  const target = noteTarget(id);
  const reply = actionOf(await listing(review.base, target, review.headers), "note.reply");
  const applied = await apply(review.base, { action: "note.reply", target, input: { text: "Two days.", mentions: "[]" }, revision: reply.revision }, review.headers);
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const starts = await settled(() => s.starts(), (list) => list.length === 1);
  assert.equal(starts.length, 1);
  assert.ok(starts[0].argv.includes(CLAUDE_SESSION), "the resume continues the session under its own id");
  await pause(1000, "no second session may start");
  assert.equal(s.starts().length, 1);
});

test("clause 68: a teammate's reply that a store sync brings starts nothing on this machine", async (context) => {
  const s = await askerFixture(context, { dialog: { code: 0 } });
  const store = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-notes-store-")));
  context.after(() => rm(store, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await appendFile(path.join(s.root, ".prism/workflow.md"), `\n## Workspace\n- Store: ${path.relative(s.root, store).split(path.sep).join("/")}\n- Repository: notes-api\n`);
  const agent = await askerServer(context, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const written = result(await agent.call("update_artifact", { operations: [{ op: "write", path: PLAN, content: DOC, expectedVersion: null }] })).artifacts[0];
  const id = result(await agent.call("update_notes", { path: PLAN, operations: [{ op: "write", version: written.version, line: 3, text: "Late by how much?" }] })).results[0].note;
  const review = await s.page();
  // A teammate's reply to the agent's note arrives as a file in the note's folder, as a store sync brings it, written in the exact form Prism writes for a reply.
  const { writeFile } = await import("node:fs/promises");
  const folder = path.join(store, "artifact-notes", ...LOCATION.split("/"), id);
  const at = new Date().toISOString();
  const replyFile = { kind: "reply", reply: "r-00000000000000aa", text: "From a teammate.", author: { type: "person", name: "Grace Teammate", host: "elsewhere" }, mentions: [], at };
  await writeFile(path.join(folder, `${at.replace(/[:.]/g, "-")}-000000aa.json`), `${JSON.stringify(replyFile)}\n`);
  // This machine's review page reads the reply, so its absence of a start is the page declining to continue a teammate's reply, not a file it never read.
  const page = await get(review.base, `api/artifact?path=${encodeURIComponent(PLAN)}`, review.headers);
  assert.equal(page.status, 200, page.text);
  const read = page.json.artifact.notes.find((item) => item.id === id);
  assert.deepEqual(read.replies.map((reply) => [reply.id, reply.text]), [["r-00000000000000aa", "From a teammate."]], "the synced reply is a stored reply that this machine reads");
  await pause(2000, "a teammate's reply must start nothing");
  assert.deepEqual(s.starts(), []);
  assert.deepEqual(s.wakes(), []);
});
