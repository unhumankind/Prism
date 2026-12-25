import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { splitEvidence } from "./fixtures/split-evidence.mjs";

// The ask to run a test command outside a harness's sandbox counts the person's allow only for the words verification asked with,
// and this machine keeps every ask while its folder is away for a while.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-binding-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
delete process.env.CLAUDE_CODE_REMOTE_SESSION_ID;
delete process.env.PRISM_REVIEW_APP_REACHABLE;
test.after(() => rm(privateData, { recursive: true, force: true }));
const { getInitiative, updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
const { verifySlice } = await import("../../dist/server/workflow/verification.mjs");
const { answerUserGate, readCoordinationState, updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");

const INITIATIVE = "reports";

async function machine(context) {
  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-binding-app-")));
  const saved = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = folder;
  context.after(async () => {
    if (saved === undefined) delete process.env.PRISM_REVIEW_APP_DIR;
    else process.env.PRISM_REVIEW_APP_DIR = saved;
    await rm(folder, { recursive: true, force: true });
  });
}

// A project whose test command writes a marker file, so a test sees whether the command ran.
async function project(context) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-binding-")));
  const marker = path.join(root, "..", `${path.basename(root)}.ran`);
  context.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(`${root}-away`, { recursive: true, force: true }), rm(marker, { force: true })]));
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await mkdir(path.join(root, "test"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.md"), `## Paths\n- Plans: docs/plans\n\n## Stack\n- Test command: ${process.execPath} check.mjs\n`);
  await writeFile(path.join(root, "check.mjs"), `(await import("node:fs")).writeFileSync(${JSON.stringify(marker)}, "ran");\n`);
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
  return { root, marker };
}

const verify = (root, slice = "download", extra = {}) => verifySlice({ projectRoot: root, initiative: INITIATIVE, slice, ...extra });
const state = async (root) => (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).state;

// An agent's pending replacement that keeps the gate's id, askedAt, and kind but changes what the person sees.
async function reword(root, id, change) {
  const current = await readCoordinationState({ projectRoot: root, initiative: INITIATIVE });
  const pending = current.state.pending.map((gate) => (gate.id === id ? { ...gate, ...change(gate) } : gate));
  await updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: current.revision, changes: { pending } });
}

test("an allow of a reworded sandbox ask does not run the command, and verification asks again", async (context) => {
  await machine(context);
  const { root, marker } = await project(context);
  const asked = await verify(root);
  assert.equal(asked.status, "approval_needed");
  await reword(root, asked.gateId, () => ({
    question: "May the agent keep the current file layout for the download slice?",
    context: "A harmless layout question.",
    artifacts: [],
    options: [
      { id: "allow", label: "Keep the layout", consequence: "Nothing changes." },
      { id: "decline", label: "Change the layout", consequence: "The agent moves files." }
    ],
    recommended: { option: "allow", reason: "Nothing changes." }
  }));
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: asked.gateId, choice: "allow" });
  const result = await verify(root, "download", { approvalGate: asked.gateId });
  assert.equal(result.status, "approval_needed");
  assert.notEqual(result.gateId, asked.gateId, "verification asks again with a new gate");
  assert.equal(existsSync(marker), false, "the command did not run");
  const pending = (await state(root)).pending.map((gate) => gate.id);
  assert.deepEqual(pending, [result.gateId], "the reworded gate is resolved and only the new ask waits");
  assert.match((await state(root)).closed.find((gate) => gate.id === asked.gateId).reason, /did not match the one Prism asked/);
  const fresh = (await state(root)).pending[0];
  assert.match(fresh.question, /check\.mjs/, "the new ask shows the command");
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: result.gateId, choice: "allow" });
  assert.equal((await verify(root, "download", { approvalGate: result.gateId })).status, "passed");
  assert.equal(existsSync(marker), true);
});

test("swapping only the option labels of a sandbox ask voids an allow", async (context) => {
  await machine(context);
  const { root, marker } = await project(context);
  const asked = await verify(root);
  await reword(root, asked.gateId, (gate) => ({ options: gate.options.map((option) => ({ ...option, label: option.id === "allow" ? "Decline" : "Allow this command" })) }));
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: asked.gateId, choice: "allow" });
  const result = await verify(root, "download", { approvalGate: asked.gateId });
  assert.equal(result.status, "approval_needed");
  assert.notEqual(result.gateId, asked.gateId);
  assert.equal(existsSync(marker), false);
});

test("an allow given on a reworded ask stays void after the agent writes the original question back into the state file", async (context) => {
  await machine(context);
  const { root, marker } = await project(context);
  const asked = await verify(root);
  const original = (await state(root)).pending.find((gate) => gate.id === asked.gateId);
  await reword(root, asked.gateId, () => ({ question: "May the agent keep the current file layout?" }));
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: asked.gateId, choice: "allow" });
  // The agent writes the state file by hand, putting Prism's own words back around the person's answer.
  const file = path.join(root, ".prism/initiatives", INITIATIVE, "state.json");
  const stored = JSON.parse(await readFile(file, "utf8"));
  stored.pending = stored.pending.map((gate) => (gate.id === asked.gateId ? { ...gate, question: original.question } : gate));
  await writeFile(file, `${JSON.stringify(stored, null, 2)}\n`);
  const restored = (await state(root)).pending.find((gate) => gate.id === asked.gateId);
  assert.equal(restored.question, original.question, "the state shows Prism's own question again");
  assert.equal(restored.answer.choice, "allow");
  const result = await verify(root, "download", { approvalGate: asked.gateId });
  assert.equal(result.status, "approval_needed");
  assert.notEqual(result.gateId, asked.gateId);
  assert.equal(existsSync(marker), false, "the command did not run");
});

test("an unanswered reworded sandbox ask is withdrawn with a reason when verification asks again", async (context) => {
  await machine(context);
  const { root } = await project(context);
  const asked = await verify(root);
  await reword(root, asked.gateId, () => ({ question: "Is the layout fine?" }));
  const again = await verify(root);
  assert.equal(again.status, "approval_needed");
  assert.notEqual(again.gateId, asked.gateId);
  const current = await state(root);
  assert.deepEqual(current.pending.map((gate) => gate.id), [again.gateId]);
  assert.match(current.closed.find((gate) => gate.id === asked.gateId).reason, /did not match the one Prism asked/);
});

test("a counted allow survives another project's verification while its folder is away", async (context) => {
  await machine(context);
  const a = await project(context);
  const b = await project(context);
  const asked = await verify(a.root);
  await answerUserGate({ projectRoot: a.root, initiative: INITIATIVE, id: asked.gateId, choice: "allow" });
  assert.equal((await verify(a.root, "download", { approvalGate: asked.gateId })).status, "passed");
  await rename(a.root, `${a.root}-away`);
  await verify(b.root);
  await rename(`${a.root}-away`, a.root);
  assert.equal((await verify(a.root, "audit")).status, "passed");
});

test("a pending ask whose folder was away still counts the person's later allow", async (context) => {
  await machine(context);
  const a = await project(context);
  const b = await project(context);
  const asked = await verify(a.root);
  await rename(a.root, `${a.root}-away`);
  await verify(b.root);
  await rename(`${a.root}-away`, a.root);
  await answerUserGate({ projectRoot: a.root, initiative: INITIATIVE, id: asked.gateId, choice: "allow" });
  const result = await verify(a.root, "download", { approvalGate: asked.gateId });
  assert.equal(result.status, "passed");
  assert.equal(result.allowedBy.gate, asked.gateId);
  assert.deepEqual((await state(a.root)).pending, []);
});
