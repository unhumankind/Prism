import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BILLING, DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, TWO_BILLING, billingDiscovery, discoveryProject, failingFor, plannedAndStarted, prismServer, readJson, setAutonomy, verifyAllowed } from "./fixtures/test-commands.mjs";
import { workflow } from "./fixtures/components.mjs";

// Review probes, security lane: test-discovery.md §7 and §8, contract clauses 10, 19, 21, 22.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-slice-commands-review-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

const recordFile = (root, slug) => path.join(root, `.prism/initiatives/${INITIATIVE}/slices/${slug}/test-command.json`);
const weaker = workflow({ components: "## Components\n- billing: packages/billing\n  - Test command: echo weaker\n- shared: packages/shared\n- web: apps/web\n- docs: handbook\n", stack: "echo weaker" });

async function startedWithDecidedCommand(context) {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  failingFor(context, "billing");
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  await plannedAndStarted(server, root, BILLING);
  return { root, server };
}

test("security F1: removing a started slice's own record does not make verification fall back to a weaker configured command", async (context) => {
  const { root, server } = await startedWithDecidedCommand(context);
  await rm(recordFile(root, "billing-totals"));
  await writeFile(path.join(root, ".prism/workflow.md"), weaker);
  const result = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.notEqual(result.status, "passed", `verification ran ${result.command}`);
});

test("security F1: a damaged slice record does not make verification fall back to a weaker configured command", async (context) => {
  const { root, server } = await startedWithDecidedCommand(context);
  await writeFile(recordFile(root, "billing-totals"), "{ not json\n");
  await writeFile(path.join(root, ".prism/workflow.md"), weaker);
  const result = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.notEqual(result.status, "passed", `verification ran ${result.command}`);
});

test("security F2: editing the command in a slice's record does not change what verification runs", async (context) => {
  const { root, server } = await startedWithDecidedCommand(context);
  const held = await readJson(root, `.prism/initiatives/${INITIATIVE}/slices/billing-totals/test-command.json`);
  await writeFile(recordFile(root, "billing-totals"), `${JSON.stringify({ ...held, command: "echo weaker" }, null, 2)}\n`);
  const result = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.notEqual(result.status, "passed", `verification ran ${result.command}`);
});

test("security F3: an implementer that records a command naming a sibling slice does not set its own slice's command", async (context) => {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  failingFor(context, "billing");
  const server = await prismServer(context, root);
  await plannedAndStarted(server, root, TWO_BILLING);
  assert.equal((await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" })).status, "test_command_needed");
  const recorded = await server.tool(IMPLEMENTER, "record_test_command", billingDiscovery({ slice: "billing-refunds", command: "echo weaker" }));
  assert.equal(recorded.state, "decided");
  const result = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.notEqual(result.status, "passed", `verification ran ${result.command}, which the slice's own implementer recorded`);
});
