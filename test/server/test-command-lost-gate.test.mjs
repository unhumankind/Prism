import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, answer, billingDiscovery, coordination, discoveryProject, prismServer } from "./fixtures/test-commands.mjs";

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-test-command-lost-gate-")));
process.env.PLUGIN_DATA = privateData;
test.after(() => rm(privateData, { recursive: true, force: true }));

const revisionOf = async (server) => (await server.tool(IMPLEMENTER, "get_coordination_state", { initiative: INITIATIVE })).revision;

test("the person's confirmation still decides the command after its answered gate left the closed list", async (context) => {
  const root = await discoveryProject(context);
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  const recorded = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  await answer(root, recorded.gate, "confirm");
  // An agent drops the answered gate from pending, which closes it, as update_coordination_state allows.
  const pending = (await coordination(root)).pending.filter((gate) => gate.id !== recorded.gate);
  await server.call(IMPLEMENTER, "update_coordination_state", { initiative: INITIATIVE, expectedRevision: await revisionOf(server), changes: { pending } });
  // Twenty more gates close before any Prism tool reads the component's record.
  for (let index = 0; index < 20; index += 1) {
    const asked = await server.call(IMPLEMENTER, "update_coordination_state", { initiative: INITIATIVE, expectedRevision: await revisionOf(server), changes: { gateOperations: [{ op: "ask", kind: "assistance", question: `Question ${index}?`, context: "A question unrelated to the test command." }] } });
    const id = (asked.openedGates ?? asked.structuredContent?.openedGates ?? []).at(-1)?.id ?? (await coordination(root)).pending.find((gate) => gate.question === `Question ${index}?`).id;
    await server.call(IMPLEMENTER, "update_coordination_state", { initiative: INITIATIVE, expectedRevision: await revisionOf(server), changes: { gateOperations: [{ op: "resolve", id, reason: "No longer needed." }] } });
  }
  const state = await coordination(root);
  assert.ok(!state.pending.some((gate) => gate.id === recorded.gate) && !state.closed.some((gate) => gate.id === recorded.gate), "the answered gate left the state");
  const item = (await server.tool(DESIGNER, "get_test_commands", { components: ["billing"] })).components[0];
  const after = await coordination(root);
  assert.ok(item.state === "confirmed" || (item.state === "pending" && after.pending.some((gate) => gate.id === item.gate)), `the command stays ${item.state} on the gate ${item.gate}, which no longer exists, so the person can never settle it`);
});
