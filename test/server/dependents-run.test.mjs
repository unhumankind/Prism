import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INITIATIVE, THREE, command, commitAll, componentProject, failing, node, planAndAccept, read, refusal, runLog, update, workflow, write } from "./fixtures/components.mjs";
import { splitEvidence } from "./fixtures/split-evidence.mjs";

// Requirements: docs/requirements/components.md §17, §18, §19.
// Contract: docs/plans/components/component-slices/slice.md clauses 24-31, 35, and 39.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-dependents-run-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
const { verifySlice } = await import("../../dist/server/workflow/verification.mjs");
const { answerUserGate } = await import("../../dist/server/workflow/state.mjs");
const { updateRoadmap, getRoadmap } = await import("../../dist/server/workflow/roadmap.mjs");
const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");
const initiativeView = await import("../../dist/server/review/public/views/initiative.js");
test.after(() => rm(privateData, { recursive: true, force: true }));

// shared is used by billing and admin, and web uses billing, each through its package.json at the tested commit; web and admin have no test command of their own, and docs depends on nothing.
const DEPENDENTS = [
  "## Components",
  "- shared: packages/shared",
  `  - Test command: ${command("shared")}`,
  "- billing: packages/billing",
  `  - Test command: ${command("billing")}`,
  "- web: apps/web",
  "- admin: apps/admin",
  "- docs: handbook",
  `  - Test command: ${command("docs", 1)}`,
  "- Shared paths: package-lock.json",
  ""
].join("\n");
const manifest = (name, dependencies = []) => `${JSON.stringify({ name, version: "1.0.0", dependencies: Object.fromEntries(dependencies.map((item) => [item, "*"])) }, null, 2)}\n`;
const MANIFESTS = {
  "packages/shared/package.json": manifest("@shop/shared"),
  "packages/billing/package.json": manifest("@shop/billing", ["@shop/shared"]),
  "apps/web/package.json": manifest("@shop/web", ["@shop/billing"]),
  "apps/admin/package.json": manifest("@shop/admin", ["@shop/shared"])
};
const FILES = { ...MANIFESTS, "apps/admin/index.mjs": "export const admin = 1;\n", "apps/admin/test/admin.test.mjs": "// frozen admin test\n", "handbook/test/guide.test.mjs": "// frozen guide test\n" };

const verify = (root, slice, extra = {}) => verifySlice({ projectRoot: root, initiative: INITIATIVE, slice, ...extra });
// A dependents' run prepares the components' code graphs before it picks the dependents, so a call that answers running is made again.
const dependents = async (root, scope, extra = {}) => {
  let answer = await verify(root, scope, { dependents: true, ...extra });
  while (answer?.status === "running") answer = await verify(root, scope, { dependents: true, ...extra });
  return answer;
};
const allow = (root, id, choice = "allow", note = null) => answerUserGate({ projectRoot: root, initiative: INITIATIVE, id, ...(choice === null ? {} : { choice }), note });

// Start a slice and verify it, allowing its command when Prism asks, so a slice marked review none is done.
async function finish(root, slug) {
  await update(root, [{ op: "set_status", slug, status: "in-progress" }]);
  let result = await verify(root, slug);
  if (result.status === "approval_needed") {
    await allow(root, result.gateId);
    result = await verify(root, slug, { approvalGate: result.gateId });
  }
  assert.equal(result.status, "passed", result.outputTail);
  return result;
}

// Run a scope's dependents, allowing every listed pair when Prism asks.
async function runDependents(root, scope) {
  const first = await dependents(root, scope);
  if (first.status !== "approval_needed") return first;
  await allow(root, first.gateId);
  return dependents(root, scope, { approvalGate: first.gateId });
}

// A one-slice scope: the initiative's root slice takes its own design for one component.
async function oneSlice(context, { component = "shared", changes = ["change `packages/shared/index.mjs`: `shared` (§2)"], tests = ["packages/shared/test/shared.test.mjs"], config = workflow({ components: DEPENDENTS }), files = {} } = {}) {
  const root = await componentProject(context, { config, files: { ...FILES, ...files }, requirements: ["r.md#2"] });
  await writeFile(path.join(root, `docs/plans/${INITIATIVE}/slice.md`), `# Work\n\n## Contract\n1. Billing totals.\n2. Shared values.\n\n## Changes\n${changes.map((line) => `- ${line}`).join("\n")}\n`);
  await update(root, [{ op: "propose_design", slug: INITIATIVE, operations: [{ op: "accept_design", slug: INITIATIVE, frozenTests: tests, review: "none", ...(component ? { component } : {}) }] }]);
  await update(root, [{ op: "accept_proposal", slug: INITIATIVE, reviewRequired: [] }]);
  return root;
}

// A root split into two parts with evidence, each a one-slice scope: tools in the root component and values in shared.
async function twoParts(context) {
  const root = await componentProject(context, { config: workflow({ components: DEPENDENTS }), files: FILES, requirements: ["r.md#1", "r.md#2"] });
  const evidence = await splitEvidence(root, `docs/plans/${INITIATIVE}`, "values");
  await update(root, [{ op: "split", parent: INITIATIVE, children: [{ slug: "tools", title: "Tools", requirements: ["r.md#1"] }, { slug: "values", title: "Values", requirements: ["r.md#2"] }], evidence }]);
  for (const [slug, component, change, test] of [["tools", "root", "change `README.md`: overview (§1)", "test/root.test.mjs"], ["values", "shared", "change `packages/shared/index.mjs`: `shared` (§2)", "packages/shared/test/shared.test.mjs"]]) {
    await write(root, { [`docs/plans/${INITIATIVE}/${slug}/slice.md`]: `# ${slug}\n\n## Contract\n1. Billing totals.\n2. Shared values.\n\n## Changes\n- ${change}\n` });
    await update(root, [{ op: "propose_design", slug, operations: [{ op: "accept_design", slug, frozenTests: [test], review: "none", component }] }]);
    await update(root, [{ op: "accept_proposal", slug, reviewRequired: [] }]);
  }
  return root;
}

const roadmap = async (root) => {
  const current = await getRoadmap({ projectRoot: root });
  if (!current.record?.initiatives?.some((item) => item.id === INITIATIVE)) await updateRoadmap({ projectRoot: root, expectedRevision: current.revision ?? null, operations: [{ op: "add_initiative", id: INITIATIVE, title: "Work", intent: "Ship the work.", band: "Now" }] });
};
async function ship(root) {
  await roadmap(root);
  const current = await getRoadmap({ projectRoot: root });
  return updateRoadmap({ projectRoot: root, expectedRevision: current.revision, operations: [{ op: "ship", id: INITIATIVE }] });
}

test("clauses 24 and 25: only a fit scope whose leaves are all done runs its dependents", async (context) => {
  const root = await componentProject(context, { config: workflow({ components: DEPENDENTS }), files: FILES });
  await planAndAccept(root, THREE);
  await finish(root, "billing-totals");
  const waiting = await refusal(dependents(root, INITIATIVE), "scope_unfinished");
  assert.deepEqual(waiting.waiting, ["shared-values", "web-pages"]);
  await refusal(dependents(root, "billing-totals"), "validation_failed");
  await refusal(dependents(root, INITIATIVE, { contractDefects: [{ clause: "§1", reason: "both" }] }), "validation_failed");

  const parts = await twoParts(context);
  await finish(parts, "tools");
  await finish(parts, "values");
  await refusal(dependents(parts, INITIATIVE), "validation_failed");
  const tools = await dependents(parts, "tools");
  assert.equal(tools.status, "no_dependents", "nothing depends on the root component here");
  assert.equal((await runDependents(parts, "values")).status, "passed", "a part of a split is a fit scope of its own");
});

test("clause 26: dependents are every transitive dependent, also for a scope inside one component, and a scope without any is recorded as passed", async (context) => {
  const root = await oneSlice(context);
  await finish(root, INITIATIVE);
  const result = await runDependents(root, INITIATIVE);
  assert.equal(result.status, "passed");
  assert.equal(result.scope, INITIATIVE);
  assert.deepEqual(result.components.map((item) => item.name), ["root/billing", "root/web", "root/admin"]);

  const docs = await oneSlice(context, { component: "docs", changes: ["change `handbook/guide.md`: guide (§2)"], tests: ["handbook/test/guide.test.mjs"] });
  await finish(docs, INITIATIVE);
  const none = await dependents(docs, INITIATIVE);
  assert.equal(none.status, "no_dependents");
  assert.equal(none.scope, INITIATIVE);
  assert.deepEqual(none.components, []);
  assert.equal((await read(docs)).dependents[INITIATIVE].status, "passed", "a run without dependents is recorded as passed");

  const legacy = await oneSlice(context);
  const current = await read(legacy);
  const file = path.join(legacy, current.recordPath);
  const raw = JSON.parse(await readFile(file, "utf8"));
  delete raw.slices[INITIATIVE].component;
  await writeFile(file, `${JSON.stringify(raw, null, 2)}\n`);
  await finish(legacy, INITIATIVE);
  assert.equal((await dependents(legacy, INITIATIVE)).status, "no_dependents", "a leaf without a component adds no dependents");
});

test("clause 27: each distinct command and folder runs once, in dependency order, and a dependent without a command or folder is refused", async (context) => {
  const runs = await runLog(context);
  const root = await oneSlice(context);
  await finish(root, INITIATIVE);
  const result = await runDependents(root, INITIATIVE);
  assert.deepEqual(result.components.map(({ name, folder, command: text, status }) => ({ name, folder, command: text, status })), [
    { name: "root/billing", folder: "packages/billing", command: command("billing"), status: "passed" },
    { name: "root/web", folder: "", command: command("root", 0), status: "passed" },
    { name: "root/admin", folder: "", command: command("root", 0), status: "passed" }
  ]);
  assert.deepEqual((await runs()).map((entry) => [entry.name, entry.cwd]), [["shared", path.join(root, "packages/shared")], ["billing", path.join(root, "packages/billing")], ["root", root]], "the shared slice, then billing, then one run for web and admin");

  const commandless = await oneSlice(context, { config: workflow({ components: DEPENDENTS, stack: null }) });
  await finish(commandless, INITIATIVE);
  const needed = await dependents(commandless, INITIATIVE);
  assert.equal(needed.status, "test_command_needed", "a dependent without a command needs one and nothing runs");
  assert.deepEqual(needed.components.map(({ component }) => component), ["root/web", "root/admin"], "it lists every dependent that needs a command");
  const folderless = await oneSlice(context);
  await finish(folderless, INITIATIVE);
  await rm(path.join(folderless, "packages/billing"), { recursive: true, force: true });
  const missing = await refusal(dependents(folderless, INITIATIVE), "component_folder_missing");
  assert.equal(missing.component, "root/billing");
  assert.equal(missing.folder, "packages/billing");
});

test("clause 28: one gate lists every pair not yet allowed, a decline blocks its components while allowed pairs run, and a note alone is unclear", async (context) => {
  const runs = await runLog(context);
  const root = await twoParts(context);
  await finish(root, "tools");
  await finish(root, "values");
  const asked = await dependents(root, "values");
  assert.equal(asked.status, "approval_needed");
  assert.equal(asked.scope, "values");
  assert.deepEqual(asked.commands.map(({ command, folder, components }) => ({ command, folder, components })), [{ command: command("billing"), folder: "packages/billing", components: ["root/billing"] }], "the repository's command in the project root was allowed for the tools slice");
  assert.equal((await dependents(root, "values")).gateId, asked.gateId, "an unanswered gate is reused");
  await allow(root, asked.gateId, "decline", "Not billing.");
  const declined = await dependents(root, "values", { approvalGate: asked.gateId });
  assert.equal(declined.status, "failed");
  assert.deepEqual(declined.components.map((item) => [item.name, item.status]), [["root/billing", "declined"], ["root/web", "passed"], ["root/admin", "passed"]]);
  assert.deepEqual(declined.blocked, ["root/billing"]);
  assert.deepEqual((await runs()).filter((entry) => entry.name !== "shared").map((entry) => entry.name), ["root", "root"], "the tools slice, then one run of the allowed pair; billing never ran");

  const unclear = await dependents(root, "values");
  assert.equal(unclear.status, "approval_needed", "a declined pair is asked again by the next run");
  await allow(root, unclear.gateId, null, "Which billing tests?");
  assert.equal((await dependents(root, "values", { approvalGate: unclear.gateId })).status, "approval_unclear");
});

test("clause 29: the run is recorded on the scope with each dependent's result, and changed project files block every dependent", async (context) => {
  failing(context, "billing");
  const root = await oneSlice(context);
  await finish(root, INITIATIVE);
  const failed = await runDependents(root, INITIATIVE);
  assert.equal(failed.status, "failed");
  assert.deepEqual(failed.components.map((item) => [item.name, item.status]), [["root/billing", "failed"], ["root/web", "passed"], ["root/admin", "passed"]]);
  assert.deepEqual(failed.blocked, ["root/billing"]);
  const run = JSON.parse(await readFile(path.join(root, failed.run), "utf8"));
  assert.equal(run.kind, "dependents");
  assert.equal(run.passed, false);
  assert.deepEqual(run.components.map((item) => [item.name, item.folder, item.command, item.status]), failed.components.map((item) => [item.name, item.folder, item.command, item.status]));
  assert.ok(failed.run.includes(INITIATIVE));

  const touching = DEPENDENTS.replace("- admin: apps/admin\n", `- admin: apps/admin\n  - Test command: ${node} -e "require('fs').writeFileSync('touched.txt', 'x')"\n`);
  const changed = await oneSlice(context, { config: workflow({ components: touching }) });
  delete process.env.FAIL_billing;
  await finish(changed, INITIATIVE);
  const result = await runDependents(changed, INITIATIVE);
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "tracked_files_changed");
  assert.deepEqual(result.blocked, ["root/billing", "root/web", "root/admin"]);
});

test("clause 30: get_initiative reports each scope's latest dependents' run without reading components", async (context) => {
  failing(context, "billing");
  const root = await oneSlice(context);
  await finish(root, INITIATIVE);
  const failed = await runDependents(root, INITIATIVE);
  await writeFile(path.join(root, ".prism/workflow.md"), workflow({ components: "## Components\n- billing: packages\n- shared: packages/\n" }));
  const blocked = (await read(root)).dependents[INITIATIVE];
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.run, failed.run);
  assert.deepEqual(blocked.blocked, ["root/billing"]);
  assert.ok(Number.isFinite(Date.parse(blocked.finishedAt)));
  await writeFile(path.join(root, ".prism/workflow.md"), workflow({ components: DEPENDENTS }));
  delete process.env.FAIL_billing;
  const passed = await runDependents(root, INITIATIVE);
  assert.equal(passed.status, "passed");
  const latest = (await read(root)).dependents[INITIATIVE];
  assert.deepEqual({ ...latest, finishedAt: null }, { status: "passed", run: passed.run, finishedAt: null, blocked: [] });
});

test("clause 31: shipping waits for a passing dependents' run of every finished scope, and a repository without components ships as before", async (context) => {
  const root = await oneSlice(context);
  await finish(root, INITIATIVE);
  const notRun = await refusal(ship(root), "dependents_blocked");
  assert.deepEqual(notRun.scopes, [{ scope: INITIATIVE, blocked: [], reason: "not_run" }], "ship reads only the recorded runs, so a scope without one names no dependents");
  failing(context, "billing");
  await runDependents(root, INITIATIVE);
  const red = await refusal(ship(root), "dependents_blocked");
  assert.deepEqual(red.scopes, [{ scope: INITIATIVE, blocked: ["root/billing"], reason: "failed" }]);
  delete process.env.FAIL_billing;
  assert.equal((await runDependents(root, INITIATIVE)).status, "passed");
  await write(root, { "handbook/package.json": manifest("handbook", ["@shop/shared"]) });
  commitAll(root, "a new user of shared");
  const shipped = await ship(root);
  assert.equal(shipped.record.initiatives.find((item) => item.id === INITIATIVE).decision.kind, "shipped");

  const plain = await oneSlice(context, { component: null, config: workflow({ components: null }), changes: ["change `packages/shared/index.mjs`: `shared` (§2)"] });
  await finish(plain, INITIATIVE);
  assert.equal((await ship(plain)).record.initiatives.find((item) => item.id === INITIATIVE).decision.kind, "shipped");
});

// A stand-in for the browser container: views write HTML strings, and queried children collect their own HTML.
function container() {
  const element = () => ({
    innerHTML: "",
    children: [],
    dataset: {},
    style: {},
    classList: { toggle() {} },
    addEventListener() {},
    appendChild(child) { this.children.push(child); },
    querySelectorAll() { return []; },
    querySelector(selector) {
      if (selector === "[data-index-notice]") return null;
      const child = element();
      this.children.push(child);
      return child;
    }
  });
  const root = element();
  root.html = () => [root.innerHTML, ...root.children.map((child) => child.innerHTML)].join("\n");
  return root;
}
const viewContext = () => ({ state: {}, hasArtifact: () => false, fetchArtifact: async () => ({ content: "" }), renderMarkdown: () => "", rerender() {}, openArtifact() {}, openEvidence() {} });

// The roadmap's derived item for the initiative, and whether the review browser's initiative page shows the ready to ship label.
async function readiness(root) {
  const item = (await getRoadmap({ projectRoot: root })).derived.find((entry) => entry.id === INITIATIVE);
  const review = await startReviewServer({ projectRoot: root });
  try {
    const response = await fetch(`${review.baseUrl}/api/entity?ref=${encodeURIComponent(`initiative:${INITIATIVE}`)}`);
    assert.equal(response.status, 200);
    const entity = await response.json();
    const view = container();
    await initiativeView.render(view, entity, viewContext());
    return { item, browserReady: entity.data.roadmapItem?.readyToShip, label: view.html().includes("ready to ship") };
  } finally {
    await review.close();
  }
}

test("clause 35: the roadmap and the review browser show an initiative ready to ship only once its dependents pass", async (context) => {
  const root = await oneSlice(context);
  await roadmap(root);
  const unfinished = await readiness(root);
  assert.equal(unfinished.item.readyToShip, false);
  assert.equal((await refusal(ship(root), "gate_blocked")).code, "gate_blocked", "a leaf that is not done still refuses first");

  await finish(root, INITIATIVE);
  const notRun = await readiness(root);
  assert.equal(notRun.item.readyToShip, false);
  const blocked = notRun.item.diagnostics.find((entry) => entry.code === "dependents_blocked");
  assert.ok(blocked, JSON.stringify(notRun.item.diagnostics));
  assert.equal(typeof blocked.message, "string");
  assert.deepEqual(blocked.scopes, (await refusal(ship(root), "dependents_blocked")).scopes);
  assert.equal(notRun.browserReady, false);
  assert.equal(notRun.label, false, "the browser shows no ready to ship label");

  await writeFile(path.join(root, ".prism/workflow.md"), workflow({ components: "## Components\n- billing: packages\n- shared: packages/\n" }));
  const invalid = await readiness(root);
  assert.equal(invalid.item.readyToShip, false, "the read is not refused");
  assert.ok(invalid.item.diagnostics.some((entry) => entry.code === "component_overlap" && typeof entry.message === "string"), JSON.stringify(invalid.item.diagnostics));
  assert.equal(invalid.label, false);

  await writeFile(path.join(root, ".prism/workflow.md"), workflow({ components: DEPENDENTS }));
  assert.equal((await runDependents(root, INITIATIVE)).status, "passed");
  const ready = await readiness(root);
  assert.equal(ready.item.readyToShip, true);
  assert.equal(ready.item.diagnostics.some((entry) => entry.code === "dependents_blocked"), false);
  assert.equal(ready.browserReady, true);
  assert.equal(ready.label, true, "the browser shows the ready to ship label");
  assert.equal((await ship(root)).record.initiatives.find((item) => item.id === INITIATIVE).decision.kind, "shipped");
});

test("clause 39: the dependents' run covers only its own repository, and a dependency on another repository's component neither runs nor is reported", async (context) => {
  const crossing = DEPENDENTS.replace("- admin: apps/admin\n", "- admin: apps/admin\n- console: apps/console\n");
  const root = await oneSlice(context, { config: workflow({ components: crossing }), files: { "apps/admin/package.json": manifest("@shop/admin", ["@shop/shared", "@portal/site"]), "apps/console/package.json": manifest("@shop/console", ["@portal/site"]) } });
  await finish(root, INITIATIVE);
  const result = await runDependents(root, INITIATIVE);
  assert.equal(result.status, "passed", result.outputTail);
  assert.deepEqual(result.components.map((item) => item.name), ["root/billing", "root/web", "root/admin"], "console depends only on another repository and does not run");
  assert.equal(Object.hasOwn(result, "otherRepositories"), false);
  assert.equal(Object.hasOwn(JSON.parse(await readFile(path.join(root, result.run), "utf8")), "otherRepositories"), false);
  assert.equal((await ship(root)).record.initiatives.find((item) => item.id === INITIATIVE).decision.kind, "shipped");
});
