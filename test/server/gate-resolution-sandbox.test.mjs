import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { splitEvidence } from "./fixtures/split-evidence.mjs";

// Requirements: docs/requirements/gate-resolution.md §9, §11, §21, §24, §27.
// Contract: docs/plans/shared-gate-resolution/slice.md clauses 7, 25 to 30, and 34.
// The ask to run a test command outside a harness's sandbox is answered in a review app, or, only where no review app is reachable, by the person's
// chat answer that the agent quotes for this machine's own ask while it still reads as the question Prism asked; an allow counts only on the machine
// whose verification asked, every approval of the earlier approval file still counts without that file being written, and no approval store of its own is kept.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-ask-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
delete process.env.CLAUDE_CODE_REMOTE_SESSION_ID;
delete process.env.PRISM_REVIEW_APP_REACHABLE;
test.after(() => rm(privateData, { recursive: true, force: true }));
const { getInitiative, updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
const { verifySlice } = await import("../../dist/server/workflow/verification.mjs");
const { answerUserGate, readCoordinationState, updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");
const { applyAction, listActions } = await import("../../dist/server/workflow/actions.mjs");

const INITIATIVE = "reports";
const MACHINE = os.hostname().split(".")[0] || "an unnamed host";
const COMMAND = `${process.execPath} check.mjs`;
const APPROVALS = path.join(privateData, "verification-approvals.json");
const ONLY_REVIEW_APP = "The ask to run a test command outside a harness's sandbox accepts only the person's answer in a review app, on this or any machine that shares the records; call verify_slice without chatApproval and wait for the answer with wait_for_user_gate.";
const skill = (name) => readFileSync(fileURLToPath(new URL(`../../skills/${name}/SKILL.md`, import.meta.url)), "utf8");

// Each test runs as one machine, whose review app folder is its own, and can switch to another machine's folder.
async function machine(context) {
  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-ask-app-")));
  const saved = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = folder;
  context.after(async () => {
    if (saved === undefined) delete process.env.PRISM_REVIEW_APP_DIR;
    else process.env.PRISM_REVIEW_APP_DIR = saved;
    await rm(folder, { recursive: true, force: true });
  });
  return folder;
}

async function project(context) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-ask-")));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await mkdir(path.join(root, "test"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.md"), `## Paths\n- Plans: docs/plans\n\n## Stack\n- Test command: ${COMMAND}\n`);
  await writeFile(path.join(root, "check.mjs"), "process.exit(0);\n");
  for (const slug of ["download", "audit"]) await writeFile(path.join(root, "test", `${slug}.test.mjs`), "// frozen acceptance test\n");
  execFileSync("git", ["init", "-q"], { cwd: root });
  await updateInitiative({ projectRoot: root, initiative: INITIATIVE, expectedRevision: null, operations: [
    { op: "create", slug: INITIATIVE, title: "Signed reports", requirements: ["req.md#R1", "req.md#R2"] },
    { op: "split", parent: INITIATIVE, children: [{ slug: "download", title: "Download reports", requirements: ["req.md#R1"] }, { slug: "audit", title: "Audit downloads", requirements: ["req.md#R2"] }], evidence: await splitEvidence(root, `docs/plans/${INITIATIVE}`, "download") }
  ] });
  for (const slug of ["download", "audit"]) {
    const current = await getInitiative({ projectRoot: root, initiative: INITIATIVE });
    await updateInitiative({ projectRoot: root, initiative: INITIATIVE, expectedRevision: current.revision, operations: [{ op: "set_status", slug, status: "in-progress" }, { op: "accept_design", slug, frozenTests: [`test/${slug}.test.mjs`], review: "none" }] });
  }
  return root;
}

const verify = (root, slice = "download", extra = {}) => verifySlice({ projectRoot: root, initiative: INITIATIVE, slice, ...extra });
const readJson = (file) => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
// The record of the gate's asking: its id's folder, and the file named by the SHA-256 of the askedAt that its coordination state holds.
function resolutionFile(root, gate) {
  const state = readJson(path.join(root, ".prism/initiatives", INITIATIVE, "state.json"));
  const askedAt = [...(state?.pending ?? []), ...(state?.closed ?? [])].find((item) => item?.id === gate)?.askedAt;
  assert.equal(typeof askedAt, "string", `the coordination state holds the gate ${gate}`);
  return path.join(root, ".prism/initiatives", INITIATIVE, "resolutions", gate, `asking-${createHash("sha256").update(askedAt, "utf8").digest("hex").slice(0, 16)}.json`);
}
const key = (cwd, command) => createHash("sha256").update(`${cwd}\n${command}`).digest("hex");
async function latestRun(root, slice = "download") {
  const folder = path.join(root, ".prism/initiatives", INITIATIVE, "slices", slice, "runs");
  const names = (await readdir(folder)).filter((name) => name.endsWith(".json")).sort();
  return JSON.parse(await readFile(path.join(folder, names.at(-1)), "utf8"));
}

test("clause 25: the ask records its sandbox-exit kind beside the gate and this machine's ask in its review app folder", async (context) => {
  const app = await machine(context);
  const root = await project(context);
  const asked = await verify(root);
  assert.equal(asked.status, "approval_needed");
  const gate = (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).state.pending.find((item) => item.id === asked.gateId);
  assert.deepEqual(gate.options.map((option) => option.id), ["allow", "decline"]);
  const record = readJson(resolutionFile(root, asked.gateId));
  assert.deepEqual([record.schemaVersion, record.gate, record.askedAt, record.kind, record.allows], [1, asked.gateId, gate.askedAt, "sandbox-exit", [{ command: COMMAND, folder: "" }]]);
  assert.equal(record.resolver, undefined, "the ask has no resolution yet");
  const asks = path.join(app, "sandbox-asks.json");
  const kept = JSON.parse(readFileSync(asks, "utf8"));
  assert.ok(kept.asks.some((ask) => ask.gate === asked.gateId && ask.root === root && ask.commands.some((item) => item.command === COMMAND)), JSON.stringify(kept));
  if (process.platform !== "win32") assert.equal(statSync(asks).mode & 0o077, 0, "only its owner reads the machine's asks");
  assert.equal(existsSync(APPROVALS), false, "no approval file is written");
});

test("clauses 27, 30: the person's review app allow runs the command, and every later run of it on this machine names that resolution", async (context) => {
  await machine(context);
  const root = await project(context);
  const asked = await verify(root);
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: asked.gateId, choice: "allow" });
  const passed = await verify(root, "download", { approvalGate: asked.gateId });
  assert.equal(passed.status, "passed");
  assert.deepEqual([passed.allowedBy.gate, passed.allowedBy.resolver, passed.allowedBy.choice, passed.allowedBy.kind], [asked.gateId, "review-app", "allow", "sandbox-exit"]);
  assert.equal((await latestRun(root)).allowedBy.gate, asked.gateId, "the run entry names the resolution");
  const other = await verify(root, "audit");
  assert.equal(other.status, "passed", "the same command in the same folder runs without asking again");
  assert.equal(other.allowedBy.gate, asked.gateId);
  assert.equal(existsSync(APPROVALS), false, "no approval file is written");
});

// The session reads a review app as reachable, unreachable, or unknown through clause 15's sources, set here for one test.
function reach(context, value) {
  delete process.env.CLAUDE_CODE_REMOTE;
  delete process.env.PRISM_REVIEW_APP_REACHABLE;
  if (value === "unreachable") process.env.CLAUDE_CODE_REMOTE = "true";
  if (value === "reachable") process.env.PRISM_REVIEW_APP_REACHABLE = "yes";
  context.after(() => { delete process.env.CLAUDE_CODE_REMOTE; delete process.env.PRISM_REVIEW_APP_REACHABLE; });
}
const coordination = async (root) => (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).state;
// An agent's pending replacement that keeps the gate's id, askedAt, and kind but changes what the person sees.
async function reword(root, id, question) {
  const current = await readCoordinationState({ projectRoot: root, initiative: INITIATIVE });
  const pending = current.state.pending.map((gate) => (gate.id === id ? { ...gate, question } : gate));
  await updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: current.revision, changes: { pending } });
}
const QUOTE = "ok, go ahead and run that one";
const CHAT_ELSEWHERE = "chatApproval answers only an ask that this machine's verification made and keeps; call verify_slice without approvalGate and chatApproval to ask again.";

test("clause 26: where a review app is reachable, or Prism cannot tell, chatApproval is refused and the ask offers no chat path", async (context) => {
  await machine(context);
  for (const value of ["reachable", "unknown"]) {
    reach(context, value);
    const root = await project(context);
    const asked = await verify(root);
    assert.equal(asked.status, "approval_needed");
    assert.equal(asked.chatApproval, undefined, `a ${value} review app offers no chat path`);
    await assert.rejects(verify(root, "download", { approvalGate: asked.gateId, chatApproval: { quote: "Yes, run it." } }), (error) => error.code === "resolution_not_accepted" && error.message === ONLY_REVIEW_APP && error.kind === "sandbox-exit" && error.resolver === "quoted-answer");
    assert.ok((await coordination(root)).pending.some((item) => item.id === asked.gateId), "the ask stays open");
    assert.equal(readJson(resolutionFile(root, asked.gateId)).resolver, undefined, "no resolution is recorded");
  }
});

test("clauses 26, 27, 30: where no review app is reachable, the person's quoted chat answer to this machine's ask allows the command here as a quoted answer", async (context) => {
  await machine(context);
  reach(context, "unreachable");
  const root = await project(context);
  const asked = await verify(root);
  assert.equal(asked.status, "approval_needed");
  assert.equal(asked.chatApproval, true, "a session that reaches no review app is offered the chat path");
  assert.ok(asked.message.includes(COMMAND), "the message names the exact command to ask the person about");
  const passed = await verify(root, "download", { approvalGate: asked.gateId, chatApproval: { quote: QUOTE } });
  assert.equal(passed.status, "passed", "any wording of the person's answer counts");
  assert.deepEqual([passed.allowedBy.gate, passed.allowedBy.kind, passed.allowedBy.resolver, passed.allowedBy.outcome, passed.allowedBy.choice, passed.allowedBy.strength], [asked.gateId, "sandbox-exit", "quoted-answer", "answered", "allow", "recorder-word"]);
  assert.deepEqual(passed.allowedBy.evidence, { quote: QUOTE }, "the quote is kept exactly as passed");
  assert.equal(passed.allowedBy.recordedBy.machine, MACHINE);
  const record = readJson(resolutionFile(root, asked.gateId));
  assert.deepEqual([record.kind, record.resolver, record.choice, record.evidence], ["sandbox-exit", "quoted-answer", "allow", { quote: QUOTE }]);
  const closed = (await coordination(root)).closed.find((item) => item.id === asked.gateId);
  assert.deepEqual([closed?.choice, closed?.reason], ["allow", `The person answered in the conversation, as the agent quoted: "${QUOTE}"`]);
  assert.equal((await latestRun(root)).allowedBy.resolver, "quoted-answer", "the run entry names the quoted answer");
  const other = await verify(root, "audit");
  assert.equal(other.status, "passed", "the same command in the same folder runs on this machine without asking again");
  assert.deepEqual([other.allowedBy.gate, other.allowedBy.resolver], [asked.gateId, "quoted-answer"]);
  assert.equal(existsSync(APPROVALS), false, "no approval file is written");
});

test("clause 26: a quote counts for nothing once the gate no longer reads as the question Prism asked", async (context) => {
  await machine(context);
  reach(context, "unreachable");
  const root = await project(context);
  const asked = await verify(root);
  await reword(root, asked.gateId, "May the agent keep the current file layout for the download slice?");
  const after = await verify(root, "download", { approvalGate: asked.gateId, chatApproval: { quote: "Yes, keep it." } });
  assert.equal(after.status, "approval_needed", "the command does not run");
  assert.notEqual(after.gateId, asked.gateId, "verification asks again with a new gate");
  const state = await coordination(root);
  assert.equal(state.pending.some((item) => item.id === asked.gateId), false, "the reworded gate is closed");
  assert.notEqual(readJson(resolutionFile(root, asked.gateId)).resolver, "quoted-answer", "no quoted answer is recorded for the reworded gate");
  assert.equal((await verify(root)).status, "approval_needed", "nothing was allowed");
});

test("clauses 7, 9, 26: an agent cannot quote the person's allow into the ask through a gate operation, even where no review app is reachable", async (context) => {
  await machine(context);
  const root = await project(context);
  const asked = await verify(root);
  reach(context, "unreachable");
  const current = await readCoordinationState({ projectRoot: root, initiative: INITIATIVE });
  await assert.rejects(updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: current.revision, changes: { gateOperations: [{ op: "resolve", id: asked.gateId, quote: "Yes, run npm test.", choice: "allow" }] } }), (error) => error.code === "resolution_not_accepted" && error.kind === "sandbox-exit" && JSON.stringify(error.accepts) === JSON.stringify(["review-app", "quoted-answer", "agent"]));
  reach(context, "unknown");
  assert.equal((await verify(root)).status, "approval_needed", "the command still waits for the person");
});

test("clauses 26, 28: a quoted answer counts only for the asking machine's own ask, never on another machine", async (context) => {
  await machine(context);
  reach(context, "unreachable");
  const root = await project(context);
  const open = await verify(root);
  // A teammate's machine, which shares the records but never asked, cannot answer the first machine's open ask from its chat.
  await machine(context);
  await assert.rejects(verify(root, "audit", { approvalGate: open.gateId, chatApproval: { quote: "Yes, run it." } }), (error) => error.code === "validation_failed" && error.message === CHAT_ELSEWHERE);
  assert.ok((await coordination(root)).pending.some((item) => item.id === open.gateId), "the first machine's ask stays open");
  assert.equal(readJson(resolutionFile(root, open.gateId)).resolver, undefined, "no resolution is recorded");
  await assert.rejects(verify(root, "audit", { chatApproval: { quote: "Yes, run it." } }), (error) => error.code === "validation_failed", "a quote without the gate it answers is refused");
  // An ask that this machine made and the person allowed in chat allows nothing on the next machine.
  const asked = await verify(root);
  assert.equal(asked.status, "approval_needed");
  assert.equal((await verify(root, "download", { approvalGate: asked.gateId, chatApproval: { quote: QUOTE } })).status, "passed");
  await machine(context);
  const there = await verify(root, "audit");
  assert.equal(there.status, "approval_needed", "the quoted allow reaches the teammate's machine through the records and allows nothing there");
  assert.notEqual(there.gateId, asked.gateId);
  const reused = await verify(root, "audit", { approvalGate: asked.gateId, chatApproval: { quote: QUOTE } }).catch((error) => ({ status: error.code }));
  assert.notEqual(reused.status, "passed", "naming the other machine's quoted gate does not run the command here");
});

test("clause 28: an allow that reaches another machine through the shared records allows nothing there", async (context) => {
  await machine(context);
  const root = await project(context);
  const asked = await verify(root);
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: asked.gateId, choice: "allow" });
  assert.equal((await verify(root, "download", { approvalGate: asked.gateId })).status, "passed");
  // The same records, read on a teammate's machine, whose review app folder never asked.
  await machine(context);
  const there = await verify(root, "audit");
  assert.equal(there.status, "approval_needed");
  assert.notEqual(there.gateId, asked.gateId);
  const reused = await verify(root, "audit", { approvalGate: asked.gateId }).catch((error) => ({ status: error.code }));
  assert.notEqual(reused.status, "passed", "naming the other machine's allowed gate does not run the command here");
});

test("clauses 27, 29: approvals of the earlier approval file still count, read as resolutions, and the file is never written", async (context) => {
  await machine(context);
  for (const [entry, resolver, evidence] of [
    [{ approvedAt: "2026-10-01T10:00:00.000Z", gate: "gate-0000000000aa" }, "review-app", { entry: null, by: null }],
    [{ approvedAt: "2026-10-01T10:00:00.000Z", gate: "gate-0000000000bb", via: "chat", quote: "Yes, run it." }, "quoted-answer", { quote: "Yes, run it." }]
  ]) {
    const root = await project(context);
    const bytes = `${JSON.stringify({ schemaVersion: 1, approved: { [key(root, COMMAND)]: { root, folder: "", command: COMMAND, ...entry } }, requests: {} }, null, 2)}\n`;
    await writeFile(APPROVALS, bytes);
    const passed = await verify(root);
    assert.equal(passed.status, "passed", "an earlier approval keeps the command from asking again");
    assert.deepEqual([passed.allowedBy.resolver, passed.allowedBy.evidence, passed.allowedBy.recorded, passed.allowedBy.recordedBy.machine], [resolver, evidence, false, MACHINE]);
    assert.equal(await readFile(APPROVALS, "utf8"), bytes, "the earlier file stays exactly as it was");
    assert.equal(existsSync(path.join(root, ".prism/initiatives", INITIATIVE, "resolutions")), false, "an earlier approval writes no record");
  }
  await rm(APPROVALS, { force: true });
});

// The question of an ask that the earlier release left open, which that release asked before Prism kept its own copy of its questions.
async function earlierRequest(root) {
  const opened = await updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).revision, changes: { gateOperations: [{ op: "ask", kind: "decision", slice: "download", question: `Allow Prism to run this test command to verify slices in this project?\n\n${COMMAND}`, context: "A slice is done only when Prism itself runs the project's tests and they pass.", artifacts: [".prism/workflow.md"], options: [{ id: "allow", label: "Allow this command", consequence: "Prism runs it." }, { id: "decline", label: "Decline", consequence: "Prism does not run it." }], recommended: { option: "allow", reason: "It is the configured command." } }] } });
  const gateId = opened.openedGates[0].id;
  const bytes = `${JSON.stringify({ schemaVersion: 1, approved: {}, requests: { [gateId]: { key: key(root, COMMAND), initiative: INITIATIVE, askedAt: "2026-10-01T10:00:00.000Z" } } }, null, 2)}\n`;
  await writeFile(APPROVALS, bytes);
  return { gateId, bytes };
}

/** Answer as the person does on the review page: pick the option the page shows with the given label. */
async function pickOnPage(root, id, label) {
  const target = `gate:${INITIATIVE}/${id}`;
  const action = (await listActions({ projectRoot: root, target })).actions.find((item) => item.id === "gate.answer");
  assert.ok(action?.available, "the page offers an answer");
  const options = action.fields.find((field) => field.name === "choice" || field.id === "choice").options;
  const picked = options.find((item) => item.label === label);
  assert.ok(picked, `the page shows the option ${label}`);
  const applied = await applyAction({ projectRoot: root, target, action: "gate.answer", input: { choice: picked.value ?? picked.id }, revision: action.revision, via: "review-app" });
  assert.ok(applied.applied, JSON.stringify(applied));
}

const EARLIER_ASK = /asked this question before it kept its own copy of the questions it asks/;

test("clause 27: an allow of an ask that the earlier release left open without Prism's copy of its question closes it with a reason that says so and asks again", async (context) => {
  await machine(context);
  const root = await project(context);
  const { gateId, bytes } = await earlierRequest(root);
  context.after(() => rm(APPROVALS, { force: true }));
  // The page shows the person Decline on the allow option, as an agent may have swapped the labels, and Prism holds no copy of the question to tell.
  const file = path.join(root, ".prism/initiatives", INITIATIVE, "state.json");
  const stored = JSON.parse(await readFile(file, "utf8"));
  const gate = stored.pending.find((item) => item.id === gateId);
  [gate.options[0].label, gate.options[1].label] = [gate.options[1].label, gate.options[0].label];
  await writeFile(file, `${JSON.stringify(stored, null, 2)}\n`);
  await pickOnPage(root, gateId, "Decline");
  const again = await verify(root, "download", { approvalGate: gateId });
  assert.equal(again.status, "approval_needed", "the allow did not run the command");
  assert.notEqual(again.gateId, gateId);
  const current = (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).state;
  const reason = current.closed.find((item) => item.id === gateId)?.reason ?? "";
  assert.match(reason, EARLIER_ASK);
  assert.doesNotMatch(reason, /did not match/, "the reason does not suggest the question was changed");
  assert.deepEqual(current.pending.map((item) => item.id), [again.gateId], "only the new ask waits");
  await pickOnPage(root, again.gateId, "Allow this command");
  const passed = await verify(root, "download", { approvalGate: again.gateId });
  assert.equal(passed.status, "passed");
  assert.deepEqual([passed.allowedBy.gate, passed.allowedBy.resolver], [again.gateId, "review-app"]);
  assert.equal(await readFile(APPROVALS, "utf8"), bytes, "the earlier file stays exactly as it was");
});

test("clause 27: an unanswered ask that the earlier release left open without Prism's copy of its question is closed at the next verification, so the person answers only the new ask", async (context) => {
  await machine(context);
  const root = await project(context);
  const { gateId } = await earlierRequest(root);
  context.after(() => rm(APPROVALS, { force: true }));
  const asked = await verify(root);
  assert.equal(asked.status, "approval_needed");
  assert.notEqual(asked.gateId, gateId);
  const current = (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).state;
  assert.match(current.closed.find((item) => item.id === gateId)?.reason ?? "", EARLIER_ASK);
  assert.deepEqual(current.pending.map((item) => item.id), [asked.gateId]);
});

test("clause 27: a decline of an ask that the earlier release left open without Prism's copy of its question still declines", async (context) => {
  await machine(context);
  const root = await project(context);
  const { gateId } = await earlierRequest(root);
  context.after(() => rm(APPROVALS, { force: true }));
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: gateId, choice: "decline" });
  const declined = await verify(root, "download", { approvalGate: gateId });
  assert.equal(declined.status, "declined");
});

test("clause 34: implementation and orchestration pass a chat approval only where the ask offers the chat path, with the person's words", () => {
  for (const name of ["implement", "orchestrate"]) {
    const text = skill(name);
    for (const line of text.split("\n").filter((item) => /chatApproval/.test(item))) {
      assert.match(line, /`chatApproval: true`/, `${name} ties chatApproval to an ask that offers the chat path: ${line}`);
      assert.match(line, /word for word|verbatim/, `${name} passes the person's message word for word: ${line}`);
    }
    assert.match(text, /`chatApproval: true`/, `${name} says when it may pass chatApproval`);
  }
  const workflowTerms = `${skill("workflow")}\n${readFileSync(fileURLToPath(new URL("../../skills/workflow/references/common-terms.md", import.meta.url)), "utf8")}`;
  assert.match(workflowTerms, /`sandbox-exit`/);
});
