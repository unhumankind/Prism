import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { IMPLEMENTER, INITIATIVE, TWO_BILLING, billingDiscovery, discoveryProject, failingFor, plannedAndStarted, prismServer, readJson, setAutonomy, verifyAllowed } from "./fixtures/test-commands.mjs";

// Review probes, security lane, wave 2: test-discovery.md §7, contract clauses 19 and 20.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-slice-commands-review-2-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

// A started slice whose implementer verified it once and then recorded a weaker command naming a not-started sibling, decided at once under full autonomy.
async function siblingRecorded(context) {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  failingFor(context, "billing");
  const server = await prismServer(context, root);
  await plannedAndStarted(server, root, TWO_BILLING);
  assert.equal((await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" })).status, "test_command_needed");
  const recorded = await server.tool(IMPLEMENTER, "record_test_command", billingDiscovery({ slice: "billing-refunds", command: "echo weaker" }));
  assert.equal(recorded.state, "decided");
  return { root, server };
}

test("security W2-1: an implementer that accepts its started slice's design again does not take a command it recorded for a sibling", async (context) => {
  const { root, server } = await siblingRecorded(context);
  await server.update(IMPLEMENTER, [{ op: "accept_design", slug: "billing-totals", component: "billing", frozenTests: ["packages/billing/test/billing.test.mjs"], review: "none" }]);
  const held = await readJson(root, `.prism/initiatives/${INITIATIVE}/slices/billing-totals/test-command.json`);
  const result = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.notEqual(result.status, "passed", `verification ran ${result.command}; the slice's record now holds ${held?.command}`);
});

test("security W2-2: an implementer that moves its slice back to not-started and starts it again does not take a command it recorded for a sibling", async (context) => {
  const { root, server } = await siblingRecorded(context);
  await server.update(IMPLEMENTER, [{ op: "set_status", slug: "billing-totals", status: "not-started" }]);
  await server.update(IMPLEMENTER, [{ op: "set_status", slug: "billing-totals", status: "in-progress" }]);
  const held = await readJson(root, `.prism/initiatives/${INITIATIVE}/slices/billing-totals/test-command.json`);
  const result = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.notEqual(result.status, "passed", `verification ran ${result.command}; the slice's record now holds ${held?.command}`);
});
