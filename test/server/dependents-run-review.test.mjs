import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INITIATIVE, THREE, command, commitAll, componentProject, failing, node, planAndAccept, runLog, update, workflow, write } from "./fixtures/components.mjs";
import { splitEvidence } from "./fixtures/split-evidence.mjs";

// Regressions found by reviewing the dependents' run: a chat answer allows only what the chat question named,
// a leaf whose component was removed adds no dependents to the run nor to ship, a call after a decline joins the run it started,
// and only a run with declined pairs is returned again for its gate, until a call without that gate asks again.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-dependents-review-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
delete process.env.CLAUDE_CODE_REMOTE_SESSION_ID;
delete process.env.PRISM_REVIEW_APP_REACHABLE;
const { verifySlice } = await import("../../dist/server/workflow/verification.mjs");
const { answerUserGate, readCoordinationState } = await import("../../dist/server/workflow/state.mjs");
const { getRoadmap, updateRoadmap } = await import("../../dist/server/workflow/roadmap.mjs");
test.after(() => rm(privateData, { recursive: true, force: true }));

// slow.mjs logs when it starts and ends, outside the project, and takes the given milliseconds.
const SLOW = [
  'import { appendFileSync } from "node:fs";',
  "const [name, ms = \"400\"] = process.argv.slice(2);",
  "const log = (at) => { if (process.env.COMPONENT_LOG) appendFileSync(process.env.COMPONENT_LOG, `${JSON.stringify({ name, at })}\\n`); };",
  "log(\"start\");",
  "setTimeout(() => log(\"end\"), Number(ms));",
  ""
].join("\n");
const slow = (name, ms, depth = 2) => `${node} ${"../".repeat(depth)}slow.mjs ${name} ${ms}`;
const FILES = { "slow.mjs": SLOW, "apps/admin/index.mjs": "export const admin = 1;\n" };
// A package.json whose dependencies name other components' packages, which the dependents' run reads at the tested commit.
const manifest = (name, dependencies = []) => `${JSON.stringify({ name, dependencies: Object.fromEntries(dependencies.map((item) => [item, "*"])) })}\n`;
const SHARED = "packages/shared/package.json";
const BILLING_USES_SHARED = { [SHARED]: manifest("shared"), "packages/billing/package.json": manifest("billing", ["shared"]) };

const verify = (root, slice, extra = {}) => verifySlice({ projectRoot: root, initiative: INITIATIVE, slice, ...extra });
const allow = (root, id, choice = "allow") => answerUserGate({ projectRoot: root, initiative: INITIATIVE, id, choice, note: null });
const pendingGates = async (root) => (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).state.pending.map((item) => item.id);

async function finish(root, slug) {
  await update(root, [{ op: "set_status", slug, status: "in-progress" }]);
  let result = await verify(root, slug);
  if (result.status === "approval_needed") {
    await allow(root, result.gateId);
    result = await verify(root, slug, { approvalGate: result.gateId });
  }
  assert.equal(result.status, "passed", result.outputTail);
}

// A one-slice scope in shared whose slice passed.
async function sharedScope(context, components, files = BILLING_USES_SHARED) {
  const root = await componentProject(context, { config: workflow({ components }), files: { ...FILES, ...files }, requirements: ["r.md#2"] });
  await writeFile(path.join(root, `docs/plans/${INITIATIVE}/slice.md`), "# Work\n\n## Contract\n1. Shared values.\n\n## Changes\n- change `packages/shared/index.mjs`: `shared` (§1)\n");
  await update(root, [{ op: "propose_design", slug: INITIATIVE, operations: [{ op: "accept_design", slug: INITIATIVE, frozenTests: ["packages/shared/test/shared.test.mjs"], review: "none", component: "shared" }] }]);
  await update(root, [{ op: "accept_proposal", slug: INITIATIVE, reviewRequired: [] }]);
  await finish(root, INITIATIVE);
  return root;
}

async function ship(root) {
  let current = await getRoadmap({ projectRoot: root });
  if (!current.record?.initiatives?.some((item) => item.id === INITIATIVE)) await updateRoadmap({ projectRoot: root, expectedRevision: current.revision ?? null, operations: [{ op: "add_initiative", id: INITIATIVE, title: "Work", intent: "Ship the work.", band: "Now" }] });
  current = await getRoadmap({ projectRoot: root });
  return updateRoadmap({ projectRoot: root, expectedRevision: current.revision, operations: [{ op: "ship", id: INITIATIVE }] });
}

const BILLING_WEB = ["## Components", "- shared: packages/shared", `  - Test command: ${command("shared")}`, "- billing: packages/billing", `  - Test command: ${command("billing")}`, "- web: apps/web", ""].join("\n");
const WEB_USES_BILLING = { "apps/web/package.json": manifest("web", ["billing"]) };

test("a review app allow allows only the pairs that its question named, and a chat answer only for the ask this machine made", async (context) => {
  const root = await sharedScope(context, BILLING_WEB, { ...BILLING_USES_SHARED, ...WEB_USES_BILLING });
  process.env.CLAUDE_CODE_REMOTE = "true";
  try {
    const first = await verify(root, INITIATIVE, { dependents: true });
    assert.deepEqual(first.commands.map((item) => item.folder), ["packages/billing", ""]);
    // web no longer depends on billing, so only billing's pair is needed, and the gate that also asks about web's is not reused.
    await write(root, { "apps/web/package.json": manifest("web") });
    commitAll(root, "web stops using billing");
    const second = await verify(root, INITIATIVE, { dependents: true });
    assert.equal(second.status, "approval_needed");
    assert.notEqual(second.gateId, first.gateId);
    assert.deepEqual(second.commands.map((item) => item.folder), ["packages/billing"]);
    assert.ok(!second.message.includes(`${command("root", 0)} in the project root`), "the question names only billing");
    assert.equal(second.chatApproval, true, "a cloud session's ask offers the chat path");
    await assert.rejects(verify(root, INITIATIVE, { dependents: true, approvalGate: first.gateId, chatApproval: { quote: "Yes, run them." } }), (error) => error.code === "approval_mismatch", "the gate that also asks about web's pair does not cover the pairs this run needs");
    const quoted = await verify(root, INITIATIVE, { dependents: true, approvalGate: second.gateId, chatApproval: { quote: `Yes, run ${command("billing")} in packages/billing.` } });
    assert.equal(quoted.status, "passed");
    assert.deepEqual(quoted.commands.map((item) => item.allowedBy?.resolver), ["quoted-answer"]);
    // web depends on billing again, and its root command in the project root was never named in an answered question.
    await write(root, WEB_USES_BILLING);
    commitAll(root, "web uses billing again");
    const third = await verify(root, INITIATIVE, { dependents: true });
    assert.equal(third.status, "approval_needed");
    assert.deepEqual(third.commands.map(({ command, folder, components }) => ({ command, folder, components })), [{ command: command("root", 0), folder: "", components: ["root/web"] }]);
    assert.ok(third.message.includes(`${command("root", 0)} in the project root`), third.message);
  } finally { delete process.env.CLAUDE_CODE_REMOTE; }
});

test("a leaf whose component was removed adds no dependents to the dependents' run or to ship", async (context) => {
  const declaration = (withWeb) => ["## Components", "- shared: packages/shared", `  - Test command: ${command("shared")}`, "- billing: packages/billing", `  - Test command: ${command("billing")}`, ...(withWeb ? ["- web: apps/web"] : []), "- admin: apps/admin", `  - Test command: ${command("admin")}`, ""].join("\n");
  const root = await componentProject(context, { config: workflow({ components: declaration(true) }), files: { ...FILES, ...BILLING_USES_SHARED, "apps/admin/package.json": manifest("admin", ["shared"]) } });
  await planAndAccept(root, THREE);
  for (const slug of ["billing-totals", "shared-values", "web-pages"]) await finish(root, slug);
  // web, which nothing depends on, is removed while web-pages still records it.
  await writeFile(path.join(root, ".prism/workflow.md"), workflow({ components: declaration(false) }));
  commitAll(root, "remove web");
  const refused = await ship(root).then(() => null, (error) => error);
  assert.equal(refused?.code, "dependents_blocked");
  assert.deepEqual(refused.scopes, [{ scope: INITIATIVE, blocked: [], reason: "not_run" }]);
  const asked = await verify(root, INITIATIVE, { dependents: true });
  assert.equal(asked.status, "approval_needed");
  await allow(root, asked.gateId);
  const ran = await verify(root, INITIATIVE, { dependents: true, approvalGate: asked.gateId });
  assert.equal(ran.status, "passed");
  assert.deepEqual(ran.components.map((item) => item.name), ["root/billing", "root/admin"]);
  assert.equal((await ship(root)).record.initiatives.find((item) => item.id === INITIATIVE).decision.kind, "shipped");
});

test("after a decline, calling again with the same arguments joins the running dependents' run and opens no new gate", async (context) => {
  const declaration = (again) => ["## Components", "- shared: packages/shared", `  - Test command: ${command("shared")}`, "- billing: packages/billing", `  - Test command: ${command("billing")}${again}`, "- admin: apps/admin", `  - Test command: ${slow("admin", 1500)}`, ""].join("\n");
  const runs = await runLog(context);
  const root = await sharedScope(context, declaration(""), { ...BILLING_USES_SHARED, "apps/admin/package.json": manifest("admin", ["shared"]) });
  const first = await verify(root, INITIATIVE, { dependents: true });
  await allow(root, first.gateId);
  assert.equal((await verify(root, INITIATIVE, { dependents: true, approvalGate: first.gateId })).status, "passed");
  // billing's changed command is a new pair, which the user declines while admin's allowed pair still runs.
  await writeFile(path.join(root, ".prism/workflow.md"), workflow({ components: declaration(" again") }));
  const asked = await verify(root, INITIATIVE, { dependents: true });
  assert.equal(asked.status, "approval_needed");
  await allow(root, asked.gateId, "decline");
  const arguments_ = { dependents: true, approvalGate: asked.gateId, maxWaitMs: 200 };
  assert.equal((await verify(root, INITIATIVE, arguments_)).status, "running");
  const gates = await pendingGates(root);
  const again = await verify(root, INITIATIVE, arguments_);
  assert.equal(again.status, "running", "the same arguments join the running run");
  // The run first prepares the components' code graphs, so a call that still answers running is made again.
  let finished = await verify(root, INITIATIVE, { ...arguments_, maxWaitMs: 10000 });
  while (finished.status === "running") finished = await verify(root, INITIATIVE, { ...arguments_, maxWaitMs: 10000 });
  assert.equal(finished.status, "failed");
  assert.deepEqual(finished.components.map(({ name, status }) => ({ name, status })), [{ name: "root/billing", status: "declined" }, { name: "root/admin", status: "passed" }]);
  // Once the run finished, the same arguments still return that run.
  const later = await verify(root, INITIATIVE, arguments_);
  assert.equal(later.run, finished.run);
  // The declined gate may close meanwhile, once the run reads its answer, so only a gate that was not pending before counts as new.
  assert.deepEqual((await pendingGates(root)).filter((id) => !gates.includes(id)), [], "no new gate opened");
  assert.equal((await runs()).filter((item) => item.name === "admin" && item.at === "start").length, 2, "admin ran once for each started run");
});

test("the dependents' runs of two scopes in one work tree run one after the other", async (context) => {
  const declaration = ["## Components", "- shared: packages/shared", `  - Test command: ${command("shared")}`, "- billing: packages/billing", `  - Test command: ${slow("billing", 600)}`, "- docs: handbook", `  - Test command: ${slow("docs", 600, 1)}`, ""].join("\n");
  const runs = await runLog(context);
  // billing uses shared, and docs uses the root component's own package.
  const files = { ...FILES, ...BILLING_USES_SHARED, "package.json": manifest("tools"), "handbook/package.json": manifest("handbook", ["tools"]) };
  const root = await componentProject(context, { config: workflow({ components: declaration }), files, requirements: ["r.md#1", "r.md#2"] });
  const evidence = await splitEvidence(root, `docs/plans/${INITIATIVE}`, "values");
  await update(root, [{ op: "split", parent: INITIATIVE, children: [{ slug: "tools", title: "Tools", requirements: ["r.md#1"] }, { slug: "values", title: "Values", requirements: ["r.md#2"] }], evidence }]);
  for (const [slug, component, change, frozen] of [["tools", "root", "change `README.md`: overview (§1)", "test/root.test.mjs"], ["values", "shared", "change `packages/shared/index.mjs`: `shared` (§2)", "packages/shared/test/shared.test.mjs"]]) {
    await write(root, { [`docs/plans/${INITIATIVE}/${slug}/slice.md`]: `# ${slug}\n\n## Contract\n1. Billing totals.\n2. Shared values.\n\n## Changes\n- ${change}\n` });
    await update(root, [{ op: "propose_design", slug, operations: [{ op: "accept_design", slug, frozenTests: [frozen], review: "none", component }] }]);
    await update(root, [{ op: "accept_proposal", slug, reviewRequired: [] }]);
    await finish(root, slug);
  }
  // Each scope's dependents are allowed and pass once, so the runs below write no gate while the other runs.
  for (const scope of ["tools", "values"]) {
    const asked = await verify(root, scope, { dependents: true });
    assert.equal(asked.status, "approval_needed");
    await allow(root, asked.gateId);
    assert.equal((await verify(root, scope, { dependents: true, approvalGate: asked.gateId })).status, "passed");
  }
  const before = (await runs()).length;
  const results = await Promise.all(["tools", "values"].map((scope) => verify(root, scope, { dependents: true })));
  assert.deepEqual(results.map((item) => item.status), ["passed", "passed"]);
  assert.deepEqual((await runs()).slice(before).map((item) => item.at), ["start", "end", "start", "end"], "one run ends before the other starts");
});

const BILLING = ["## Components", "- shared: packages/shared", `  - Test command: ${command("shared")}`, "- billing: packages/billing", `  - Test command: ${command("billing")}`, ""].join("\n");

test("after a failed dependents' run is fixed, calling again with its allowed gate runs the dependents again", async (context) => {
  const root = await sharedScope(context, BILLING);
  failing(context, "billing");
  const asked = await verify(root, INITIATIVE, { dependents: true });
  assert.equal(asked.status, "approval_needed");
  await allow(root, asked.gateId);
  const failed = await verify(root, INITIATIVE, { dependents: true, approvalGate: asked.gateId });
  assert.equal(failed.status, "failed");
  assert.ok(!failed.message.includes("without approvalGate"), failed.message);
  // billing is fixed, and the dependents' run is called again with the same arguments.
  delete process.env.FAIL_billing;
  const again = await verify(root, INITIATIVE, { dependents: true, approvalGate: asked.gateId });
  assert.equal(again.status, "passed");
  assert.notEqual(again.run, failed.run, "a new run started");
});

test("a run without the gate leaves no older run to return for that gate", async (context) => {
  const runs = await runLog(context);
  const root = await sharedScope(context, BILLING);
  const asked = await verify(root, INITIATIVE, { dependents: true });
  await allow(root, asked.gateId);
  const passed = await verify(root, INITIATIVE, { dependents: true, approvalGate: asked.gateId });
  assert.equal(passed.status, "passed");
  failing(context, "billing");
  const fresh = await verify(root, INITIATIVE, { dependents: true });
  assert.equal(fresh.status, "failed");
  const stale = await verify(root, INITIATIVE, { dependents: true, approvalGate: asked.gateId });
  assert.equal(stale.status, "failed");
  assert.ok(![passed.run, fresh.run].includes(stale.run), "the old gate starts a new run");
  // A dependent declared since then needs a new approval, which the old gate does not give.
  await writeFile(path.join(root, ".prism/workflow.md"), workflow({ components: `${BILLING}- web: apps/web\n  - Test command: echo web\n` }));
  await write(root, WEB_USES_BILLING);
  commitAll(root, "web uses billing");
  const declared = await verify(root, INITIATIVE, { dependents: true, approvalGate: asked.gateId });
  assert.equal(declared.status, "approval_needed");
  assert.deepEqual(declared.commands.map((item) => item.components), [["root/web"]]);
  assert.equal((await runs()).filter((item) => item.name === "billing").length, 3, "billing ran once for each started run");
});

test("a declined run is returned for its gate and says to call without the gate, which asks again", async (context) => {
  const root = await sharedScope(context, BILLING);
  const asked = await verify(root, INITIATIVE, { dependents: true });
  await allow(root, asked.gateId, "decline");
  const declined = await verify(root, INITIATIVE, { dependents: true, approvalGate: asked.gateId });
  assert.equal(declined.status, "failed");
  assert.ok(declined.message.includes("without approvalGate"), declined.message);
  const repeated = await verify(root, INITIATIVE, { dependents: true, approvalGate: asked.gateId });
  assert.equal(repeated.run, declined.run);
  assert.ok(repeated.message.includes("without approvalGate"), repeated.message);
  const again = await verify(root, INITIATIVE, { dependents: true });
  assert.equal(again.status, "approval_needed");
  assert.notEqual(again.gateId, asked.gateId);
  // Once asked again, the declined gate no longer returns its run.
  const old = await verify(root, INITIATIVE, { dependents: true, approvalGate: asked.gateId });
  assert.equal(old.status, "approval_needed");
  assert.equal(old.gateId, again.gateId);
});
