import assert from "node:assert/strict";
import { mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BILLING, DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, ORCHESTRATOR, billingDiscovery, discoveryProject, plannedAndStarted, prismServer, readJson, setAutonomy, verifyAllowed } from "./fixtures/test-commands.mjs";
import { writePlanFile } from "./fixtures/plan-files.mjs";

// What a slice's own test command record guards: the implementer mark that every verification leaves, and the slice a reused command names across initiatives.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-slice-command-guards-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

async function startedWithDecidedCommand(context, options = {}) {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  const server = await prismServer(context, root, options);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  await plannedAndStarted(server, root, BILLING);
  return { root, server };
}

test("a verification whose implementer mark cannot be written runs nothing and is refused", async (context) => {
  const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-slice-command-guards-data-")));
  context.after(() => rm(data, { recursive: true, force: true }));
  // A file where the folder of implementer marks belongs makes every mark fail to write.
  await writeFile(path.join(data, "test-command-implementers"), "not a folder\n");
  const { root, server } = await startedWithDecidedCommand(context, { env: { PLUGIN_DATA: data } });
  const refusal = await server.refused(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" }, "implementer_mark_failed");
  assert.equal(refusal.slice, "billing-totals");
  const runs = await readdir(path.join(root, `.prism/initiatives/${INITIATIVE}/slices/billing-totals/runs`)).catch(() => []);
  assert.deepEqual(runs, [], "no run entry was recorded");
});

test("a slice of another initiative that reuses an entry names the earliest slice of any initiative that recorded it", async (context) => {
  const { root, server } = await startedWithDecidedCommand(context);
  const first = await verifyAllowed(server, root, IMPLEMENTER, "billing-totals");
  assert.equal(first.status, "passed", first.outputTail);
  assert.equal(first.testCommand.from, null);

  const LATER = "later";
  const later = async (operations) => {
    const { revision } = await server.tool(ORCHESTRATOR, "get_initiative", { initiative: LATER }).catch(() => ({ revision: null }));
    return server.tool(ORCHESTRATOR, "update_initiative", { initiative: LATER, expectedRevision: revision ?? null, operations });
  };
  await writePlanFile(root, `docs/plans/${LATER}/slice.md`, "# Later\n\n## Contract\n1. Billing refunds.\n\n## Changes\n- change `packages/billing/index.mjs`: `refund` (§1)\n");
  await later([{ op: "create", slug: LATER, title: "Later", requirements: ["r.md#1"] }]);
  await later([{ op: "claim", slug: LATER }]);
  await later([{ op: "accept_design", slug: LATER, component: "billing", frozenTests: ["packages/billing/test/refunds.test.mjs"], review: "none" }]);
  const held = await readJson(root, `.prism/initiatives/${LATER}/slices/${LATER}/test-command.json`);
  assert.deepEqual(held.from, { initiative: INITIATIVE, slice: "billing-totals" });
  await later([{ op: "set_status", slug: LATER, status: "in-progress" }]);
  let reused = await server.tool(IMPLEMENTER, "verify_slice", { initiative: LATER, slice: LATER });
  if (reused.status === "approval_needed") {
    const { answerUserGate } = await import("../../dist/server/workflow/state.mjs");
    await answerUserGate({ projectRoot: root, initiative: LATER, id: reused.gateId, choice: "allow", note: null });
    reused = await server.tool(IMPLEMENTER, "verify_slice", { initiative: LATER, slice: LATER, approvalGate: reused.gateId });
  }
  assert.equal(reused.status, "passed", reused.outputTail);
  assert.deepEqual(reused.testCommand.from, { initiative: INITIATIVE, slice: "billing-totals" });
});
