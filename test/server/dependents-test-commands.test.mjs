import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BILLING, DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, ORCHESTRATOR, billingDiscovery, command, discoveryProject, plannedAndStarted, prismServer, setAutonomy, verifyAllowed } from "./fixtures/test-commands.mjs";
import { runLog } from "./fixtures/components.mjs";

// Requirements: docs/requirements/test-discovery.md §14, §15.
// Contract: docs/plans/slice-test-selection/slice.md clauses 32-33.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-dependents-test-commands-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

const webDiscovery = (extra = {}) => ({ initiative: INITIATIVE, slice: INITIATIVE, component: "web", command: command("web"), sources: ["apps/web/package.json"], reason: "The package's test script runs check.mjs for web.", ...extra });

// A project under full autonomy whose billing slice, the only leaf of the root scope, is done; web depends on billing.
async function finished(context, { env = { PRISM_HARNESS_SANDBOX: "none" } } = {}) {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  const server = await prismServer(context, root, { env });
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  await plannedAndStarted(server, root, BILLING);
  const passed = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.equal(passed.status, "passed", passed.outputTail ?? passed.message);
  return { root, server };
}

const dependents = (server) => server.tool(ORCHESTRATOR, "verify_slice", { initiative: INITIATIVE, slice: INITIATIVE, dependents: true });

test("clause 32: a dependent without a recorded command needs one, and nothing runs until it has one", async (context) => {
  const runs = await runLog(context);
  const { server } = await finished(context);
  const needed = await dependents(server);
  assert.equal(needed.status, "test_command_needed");
  assert.equal(needed.scope, INITIATIVE);
  assert.deepEqual(needed.components, [{ component: "root/web", state: "none", gate: null, changedManifests: [], missing: [] }]);
  assert.deepEqual((await runs()).map((entry) => entry.name), ["billing"], "only the slice's own run ran");
});

test("clauses 32, 33: the dependents' run runs each dependent's discovered command in its folder and names how it was chosen", async (context) => {
  const runs = await runLog(context);
  const { root, server } = await finished(context);
  const recorded = await server.tool(DISCOVERER, "record_test_command", webDiscovery());
  assert.equal(recorded.state, "decided");
  const ran = await dependents(server);
  assert.equal(ran.status, "passed", ran.message);
  assert.deepEqual((await runs()).map((entry) => [entry.name, entry.cwd]), [["billing", path.join(root, "packages/billing")], ["web", path.join(root, "apps/web")]]);
  const [web] = ran.commands;
  assert.equal(web.command, command("web"));
  assert.equal(web.folder, "apps/web");
  assert.deepEqual(web.testCommand, { command: command("web"), folder: "apps/web", component: "root/web", chosenBy: "autonomy", gate: recorded.gate, from: null });
  assert.deepEqual(web.sandbox, { state: "none", harness: "codex-mcp-client", source: "environment", kept: "none" });
  const record = JSON.parse(await readFile(path.join(root, ran.run), "utf8"));
  assert.deepEqual(record.commands[0].testCommand, web.testCommand);
});

test("clause 32: a dependent whose command waits for the person names its gate, and one without tests blocks nothing", async (context) => {
  const root = await discoveryProject(context);
  const server = await prismServer(context, root, { env: { PRISM_HARNESS_SANDBOX: "none" } });
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  const billing = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  const { answer } = await import("./fixtures/test-commands.mjs");
  await answer(root, billing.gate, "confirm");
  await plannedAndStarted(server, root, BILLING);
  assert.equal((await verifyAllowed(server, root, IMPLEMENTER, "billing-totals")).status, "passed");
  const pending = await server.tool(DISCOVERER, "record_test_command", webDiscovery());
  const waiting = await dependents(server);
  assert.equal(waiting.status, "test_command_needed");
  assert.deepEqual(waiting.components, [{ component: "root/web", state: "pending", gate: pending.gate, changedManifests: [], missing: [] }]);
  await server.tool(DISCOVERER, "record_test_command", webDiscovery({ command: undefined, noTests: true, reason: "No tests in web." }));
  const empty = await dependents(server);
  assert.equal(empty.status, "passed", empty.message);
  assert.deepEqual(empty.components.map((item) => [item.name, item.status]), [["root/web", "no_tests"]]);
  assert.deepEqual(empty.blocked, []);
});

test("clause 33: where Prism cannot keep the sandbox, one gate asks about each dependent's command and folder, with the reason", async (context) => {
  const { root, server } = await finished(context, { env: {} });
  await server.tool(DISCOVERER, "record_test_command", webDiscovery());
  const asked = await dependents(server);
  assert.equal(asked.status, "approval_needed");
  assert.deepEqual(asked.commands.map((item) => [item.command, item.folder]), [[command("web"), "apps/web"]]);
  assert.equal(asked.commands[0].sandbox.reason, "unknown");
  const { answer } = await import("./fixtures/test-commands.mjs");
  await answer(root, asked.gateId, "allow");
  const ran = await server.tool(ORCHESTRATOR, "verify_slice", { initiative: INITIATIVE, slice: INITIATIVE, dependents: true, approvalGate: asked.gateId });
  assert.equal(ran.status, "passed", ran.message);
  assert.equal(ran.commands[0].sandbox.kept, "approved");
});
