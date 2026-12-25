import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { IMPLEMENTER, INITIATIVE, TWO_BILLING, billingDiscovery, discoveryProject, failingFor, plannedAndStarted, prismServer, readJson, setAutonomy, verifyAllowed } from "./fixtures/test-commands.mjs";

// Review probes, security lane, wave 3: test-discovery.md §7, contract clauses 10, 20, 21.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-slice-commands-review-3-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

// The implementer records a weaker command for a not-started sibling before it ever calls verify_slice, so it is not yet marked when the entry is copied.
async function recordedBeforeVerifying(context) {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  failingFor(context, "billing");
  const server = await prismServer(context, root);
  await plannedAndStarted(server, root, TWO_BILLING);
  const recorded = await server.tool(IMPLEMENTER, "record_test_command", billingDiscovery({ slice: "billing-refunds", command: "echo weaker" }));
  assert.equal(recorded.state, "decided");
  return { root, server };
}

test("security W3-1: an implementer that records a sibling's command before verifying and restarts its slice does not verify with it", async (context) => {
  const { root, server } = await recordedBeforeVerifying(context);
  await server.update(IMPLEMENTER, [{ op: "set_status", slug: "billing-totals", status: "not-started" }]);
  await server.update(IMPLEMENTER, [{ op: "set_status", slug: "billing-totals", status: "in-progress" }]);
  const held = await readJson(root, `.prism/initiatives/${INITIATIVE}/slices/billing-totals/test-command.json`);
  const result = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.notEqual(result.status, "passed", `verification ran ${result.command}; the slice's record holds ${held?.command}`);
});

test("security W3-2: an implementer that records a sibling's command before verifying and accepts its slice's design again does not verify with it", async (context) => {
  const { root, server } = await recordedBeforeVerifying(context);
  await server.update(IMPLEMENTER, [{ op: "set_status", slug: "billing-totals", status: "not-started" }]);
  await server.update(IMPLEMENTER, [{ op: "claim", slug: "billing-totals" }]);
  await server.update(IMPLEMENTER, [{ op: "restore_tests", slug: "billing-totals" }, { op: "accept_design", slug: "billing-totals", component: "billing", frozenTests: ["packages/billing/test/billing.test.mjs"], review: "none" }]);
  await server.update(IMPLEMENTER, [{ op: "set_status", slug: "billing-totals", status: "in-progress" }]);
  const held = await readJson(root, `.prism/initiatives/${INITIATIVE}/slices/billing-totals/test-command.json`);
  const result = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.notEqual(result.status, "passed", `verification ran ${result.command}; the slice's record holds ${held?.command}`);
});
