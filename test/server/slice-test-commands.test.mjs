import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BILLING, DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, ORCHESTRATOR, TWO_BILLING, answer, billingDiscovery, command, commitAll, discoveryProject, failingFor, plannedAndStarted, prismServer, propose, proposal, readJson, setAutonomy, verifyAllowed, write } from "./fixtures/test-commands.mjs";
import { runLog, workflow } from "./fixtures/components.mjs";

// Requirements: docs/requirements/test-discovery.md §1, §3, §5, §6, §7, §8, §13, §15.
// Contract: docs/plans/slice-test-selection/slice.md clauses 9-11 and 18-25.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-slice-test-commands-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

const sliceRecord = (root, slug) => readJson(root, `.prism/initiatives/${INITIATIVE}/slices/${slug}/test-command.json`);
const runRecord = async (root, result) => JSON.parse(await readFile(path.join(root, result.run), "utf8"));

// A project under the given autonomy whose billing command discovery recorded before the plan, and a server with the design claim.
async function discovered(context, { autonomy = "full", confirm = true } = {}) {
  const root = await discoveryProject(context);
  if (autonomy !== "conservative") await setAutonomy(root, autonomy);
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  const recorded = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  if (autonomy === "conservative" && confirm) await answer(root, recorded.gate, "confirm");
  return { root, server, recorded };
}

test("clauses 10, 11: the implementer of a slice cannot record its command, and a started slice's command stays fixed", async (context) => {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  failingFor(context, "billing");
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  await server.tool(DESIGNER, "record_test_command", billingDiscovery());
  await plannedAndStarted(server, root, BILLING);
  const fixed = await server.refused(DISCOVERER, "record_test_command", billingDiscovery({ slice: "billing-totals", command: `${command("billing")} --quick` }), "test_command_fixed");
  assert.equal(fixed.slice, "billing-totals");
  assert.equal((await verifyAllowed(server, root, IMPLEMENTER, "billing-totals")).status, "failed");
  await write(root, { "packages/billing/package.json": `${JSON.stringify({ name: "billing", scripts: { test: "node ../../check.mjs billing --quick" } })}\n` });
  commitAll(root, "change billing's test script");
  const stale = await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" });
  assert.equal(stale.status, "test_command_needed");
  const own = await server.refused(IMPLEMENTER, "record_test_command", billingDiscovery({ slice: "billing-totals", command: `${command("billing")} --quick` }), "test_command_implementer");
  assert.equal(own.slice, "billing-totals");
  const fresh = await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ slice: "billing-totals", command: `${command("billing")} --quick` }));
  assert.equal(fresh.state, "decided");
  await server.refused(ORCHESTRATOR, "record_test_command", billingDiscovery({ slice: "billing-totals" }), "test_command_fixed");
});

test("clause 9: a done slice and a shipped initiative refuse a new command", async (context) => {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  await server.tool(DESIGNER, "record_test_command", billingDiscovery());
  await plannedAndStarted(server, root, BILLING);
  const passed = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.equal(passed.status, "passed", passed.outputTail);
  await server.refused(DISCOVERER, "record_test_command", billingDiscovery({ slice: "billing-totals" }), "slice_done");
});

test("clause 18: a design proposal lists each planned slice whose component still needs a settled command, and refuses nothing for it", async (context) => {
  const root = await discoveryProject(context);
  const server = await prismServer(context, root);
  const proposed = await propose(server, root, BILLING);
  assert.deepEqual(proposed.testCommands, [{ slice: "billing-totals", component: "root/billing", state: "none", gate: null, changedManifests: [], missing: [] }]);
  const recorded = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  const again = await server.update(DESIGNER, [proposal(BILLING)]);
  assert.deepEqual(again.testCommands, [{ slice: "billing-totals", component: "root/billing", state: "pending", gate: recorded.gate, changedManifests: [], missing: [] }]);
  await answer(root, recorded.gate, "confirm");
  const settled = await server.update(DESIGNER, [proposal(BILLING)]);
  assert.deepEqual(settled.testCommands, []);
});

test("clause 19: an accepted slice records its component's command in a record of its own", async (context) => {
  const { root, server, recorded } = await discovered(context, { autonomy: "conservative" });
  await plannedAndStarted(server, root, BILLING, null);
  const record = await sliceRecord(root, "billing-totals");
  assert.equal(record.component, "root/billing");
  assert.equal(record.entry, recorded.entry);
  assert.equal(record.command, command("billing"));
  assert.equal(record.folder, "packages/billing");
  assert.equal(record.chosenBy, "person");
  assert.equal(record.from, null);
  assert.ok(Object.hasOwn(record.manifests, "packages/billing/package.json"));
  assert.ok(Object.hasOwn(record.manifests, "packages/billing/Makefile"), "an absent listed manifest is recorded as absent");
  assert.equal(record.manifests["packages/billing/Makefile"], null);
  assert.match(record.recordedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("clause 20: a slice whose command waits for the person does not start, and starts with the command once confirmed", async (context) => {
  const { root, server, recorded } = await discovered(context, { autonomy: "conservative", confirm: false });
  await plannedAndStarted(server, root, BILLING, null);
  const refused = await server.refused(ORCHESTRATOR, "update_initiative", { initiative: INITIATIVE, expectedRevision: (await server.tool(ORCHESTRATOR, "get_initiative", { initiative: INITIATIVE })).revision, operations: [{ op: "set_status", slug: "billing-totals", status: "in-progress" }] }, "test_command_unsettled");
  assert.equal(refused.slice, "billing-totals");
  assert.equal(refused.gate, recorded.gate);
  await answer(root, recorded.gate, "confirm");
  await server.update(ORCHESTRATOR, [{ op: "set_status", slug: "billing-totals", status: "in-progress" }]);
  assert.equal((await sliceRecord(root, "billing-totals")).chosenBy, "person");
});

test("clause 20: a slice accepted before any discovery takes the component's command settled since, when it starts", async (context) => {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  const server = await prismServer(context, root);
  await plannedAndStarted(server, root, BILLING, null);
  assert.equal((await sliceRecord(root, "billing-totals")).command, null);
  const recorded = await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ slice: "billing-totals" }));
  await server.update(ORCHESTRATOR, [{ op: "set_status", slug: "billing-totals", status: "in-progress" }]);
  const record = await sliceRecord(root, "billing-totals");
  assert.equal(record.entry, recorded.entry);
  assert.equal(record.chosenBy, "autonomy");
});

test("clauses 21, 25: verification runs the slice's recorded command in its component's folder and names how it was chosen", async (context) => {
  const runs = await runLog(context);
  const { root, server, recorded } = await discovered(context);
  await plannedAndStarted(server, root, BILLING);
  await writeFile(path.join(root, ".prism/workflow.md"), workflow({ components: "## Components\n- billing: packages/billing\n  - Test command: echo weaker\n- shared: packages/shared\n- web: apps/web\n- docs: handbook\n", stack: "echo weaker" }));
  const passed = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.equal(passed.status, "passed", passed.outputTail);
  assert.equal(passed.command, command("billing"));
  assert.deepEqual((await runs()).map((entry) => [entry.name, entry.cwd]), [["billing", path.join(root, "packages/billing")]]);
  const provenance = { command: command("billing"), folder: "packages/billing", component: "root/billing", chosenBy: "autonomy", gate: recorded.gate, from: null };
  assert.deepEqual(passed.testCommand, provenance);
  assert.deepEqual((await runRecord(root, passed)).testCommand, provenance);
});

test("clause 25: a later slice of the same component names the slice it reuses the command from", async (context) => {
  const { root, server, recorded } = await discovered(context, { autonomy: "conservative" });
  await plannedAndStarted(server, root, TWO_BILLING);
  assert.equal((await verifyAllowed(server, root, IMPLEMENTER, "billing-totals")).status, "passed");
  await server.update(ORCHESTRATOR, [{ op: "set_status", slug: "billing-refunds", status: "in-progress" }]);
  const reused = await verifyAllowed(server, root, IMPLEMENTER, "billing-refunds");
  assert.equal(reused.status, "passed", reused.outputTail);
  assert.deepEqual(reused.testCommand, { command: command("billing"), folder: "packages/billing", component: "root/billing", chosenBy: "person", gate: recorded.gate, from: { initiative: INITIATIVE, slice: "billing-totals" } });
});

test("clauses 22, 24: a slice that changes its component's manifests needs a new command from another agent before it can pass", async (context) => {
  const runs = await runLog(context);
  const { root, server } = await discovered(context);
  await plannedAndStarted(server, root, BILLING);
  await write(root, { "packages/billing/package.json": `${JSON.stringify({ name: "billing", scripts: { test: "node ../../check.mjs billing --all" } })}\n` });
  commitAll(root, "add a test script flag");
  const stale = await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" });
  assert.equal(stale.status, "test_command_needed");
  assert.equal(stale.slice, "billing-totals");
  assert.equal(stale.component, "root/billing");
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.changedManifests, ["packages/billing/package.json"]);
  assert.deepEqual(await runs(), [], "nothing ran");
  assert.equal((await runRecord(root, stale)).reason, "test_command_needed");
  const replaced = await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ slice: "billing-totals", command: `${command("billing")} --all` }));
  assert.equal(replaced.state, "decided");
  const passed = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.equal(passed.status, "passed", passed.outputTail);
  assert.equal(passed.command, `${command("billing")} --all`);
  assert.equal(passed.testCommand.gate, replaced.gate);
});

test("clause 22: a slice whose component has no command yet needs one before verification runs", async (context) => {
  const root = await discoveryProject(context);
  const server = await prismServer(context, root);
  await plannedAndStarted(server, root, BILLING);
  const needed = await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" });
  assert.equal(needed.status, "test_command_needed");
  assert.equal(needed.state, "none");
  assert.equal(needed.stale, false);
});

test("clause 23: a component without tests never passes, and adding a test runner leads to a new discovery", async (context) => {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  await server.tool(DISCOVERER, "record_test_command", { initiative: INITIATIVE, slice: INITIATIVE, component: "web", noTests: true, sources: ["apps/web/package.json"], reason: "No test script and no test files." });
  const WEB = [{ slug: "web-pages", component: "web", requirement: "r.md#1", changes: ["change `apps/web/index.mjs`: `web` (§3)"], tests: ["apps/web/test/web.test.mjs"] }];
  await plannedAndStarted(server, root, WEB);
  await server.refused(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "web-pages" }, "test_command_none");
  await write(root, { "apps/web/vitest.config.mjs": "export default {};\n" });
  commitAll(root, "add a test runner");
  const needed = await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "web-pages" });
  assert.equal(needed.status, "test_command_needed");
  assert.deepEqual(needed.changedManifests, ["apps/web/vitest.config.mjs"]);
});

test("clauses 19, 22: a configured command is fixed at acceptance, and changing its line needs a new command", async (context) => {
  const config = workflow({ components: "## Components\n- billing: packages/billing\n  - Test command: " + command("billing") + "\n- shared: packages/shared\n- web: apps/web\n- docs: handbook\n", stack: null });
  const root = await discoveryProject(context, { config });
  const server = await prismServer(context, root);
  await plannedAndStarted(server, root, BILLING);
  const record = await sliceRecord(root, "billing-totals");
  assert.deepEqual([record.entry, record.chosenBy, record.command], [null, "configuration", command("billing")]);
  assert.ok(Object.hasOwn(record.manifests, ".prism/workflow.md"));
  await writeFile(path.join(root, ".prism/workflow.md"), config.replace(command("billing"), "echo weaker"));
  const needed = await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" });
  assert.equal(needed.status, "test_command_needed");
  assert.deepEqual(needed.changedManifests, [".prism/workflow.md"]);
});

test("clause 19: a slice accepted before slices recorded their command verifies with the configured command as before", async (context) => {
  const runs = await runLog(context);
  const config = workflow({ components: "## Components\n- billing: packages/billing\n  - Test command: " + command("billing") + "\n- shared: packages/shared\n- web: apps/web\n- docs: handbook\n", stack: null });
  const root = await discoveryProject(context, { config });
  const server = await prismServer(context, root);
  await plannedAndStarted(server, root, BILLING);
  await rm(path.join(root, `.prism/initiatives/${INITIATIVE}/slices/billing-totals/test-command.json`));
  const passed = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.equal(passed.status, "passed", passed.outputTail);
  assert.equal(passed.testCommand, undefined);
  assert.deepEqual((await runs()).map((entry) => entry.name), ["billing"]);
});
