import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BILLING, DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, answer, billingDiscovery, command, commitAll, discoveryProject, plannedAndStarted, prismServer, verifyAllowed, write } from "./fixtures/test-commands.mjs";

// Review probe, correctness lane: contract clause 24 under conservative autonomy.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-slice-commands-correctness-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

test("correctness C1: a command the person confirms for a slice that asked for one runs, even after a verification while it waited", async (context) => {
  const root = await discoveryProject(context);
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  const first = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  await answer(root, first.gate, "confirm");
  await plannedAndStarted(server, root, BILLING);
  await write(root, { "packages/billing/package.json": `${JSON.stringify({ name: "billing", scripts: { test: "node ../../check.mjs billing --all" } })}\n` });
  commitAll(root, "add a test script flag");
  assert.equal((await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" })).status, "test_command_needed");
  const replaced = await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ slice: "billing-totals", command: `${command("billing")} --all` }));
  assert.equal(replaced.state, "pending");
  // The implementer verifies again before the person answers, which asks again while the new command waits.
  assert.equal((await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" })).status, "test_command_needed");
  await answer(root, replaced.gate, "confirm");
  const passed = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.equal(passed.status, "passed", `the confirmed entry recorded for the slice was not taken: ${passed.status} ${passed.message ?? ""}`);
  assert.equal(passed.command, `${command("billing")} --all`);
});
