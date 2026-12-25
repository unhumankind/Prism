import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, answer, billingDiscovery, coordination, discoveryProject, prismServer } from "./fixtures/test-commands.mjs";

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-test-command-answers-")));
process.env.PLUGIN_DATA = privateData;
test.after(() => rm(privateData, { recursive: true, force: true }));

const billing = async (server) => (await server.tool(DESIGNER, "get_test_commands", { components: ["billing"] })).components[0];

test("a confirmation's note is not the item's note, while a rejection's note is", async (context) => {
  const root = await discoveryProject(context);
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  const confirmed = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  await answer(root, confirmed.gate, "confirm", "Looks right.");
  const afterConfirm = await billing(server);
  assert.equal(afterConfirm.state, "confirmed");
  assert.equal(afterConfirm.note, null);
  const rejected = await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ reason: "Another reading of the package's test script." }));
  await answer(root, rejected.gate, "reject", "It leaves out the integration tests.");
  const afterReject = await billing(server);
  assert.equal(afterReject.state, "rejected");
  assert.equal(afterReject.note, "It leaves out the integration tests.");
});

test("a rewritten decision gate is closed and the recorded command's question is asked again", async (context) => {
  const root = await discoveryProject(context);
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  const recorded = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  const asked = (await coordination(root)).pending.find((gate) => gate.id === recorded.gate);
  const { revision } = await server.tool(IMPLEMENTER, "get_coordination_state", { initiative: INITIATIVE });
  const pending = (await coordination(root)).pending.map((gate) => gate.id === recorded.gate ? { ...gate, options: gate.options.map((option) => ({ ...option, label: "Confirm" })) } : gate);
  await server.call(IMPLEMENTER, "update_coordination_state", { initiative: INITIATIVE, expectedRevision: revision, changes: { pending } });
  const item = await billing(server);
  assert.equal(item.state, "pending");
  assert.notEqual(item.gate, recorded.gate);
  const state = await coordination(root);
  assert.ok(!state.pending.some((gate) => gate.id === recorded.gate), "the rewritten gate stays open");
  const again = state.pending.find((gate) => gate.id === item.gate);
  for (const key of ["kind", "slice", "question", "context", "artifacts", "options", "recommended"]) assert.deepEqual(again[key], asked[key], key);
  await answer(root, item.gate, "confirm");
  assert.equal((await billing(server)).state, "confirmed");
});

test("a decision gate an agent resolved without the person's choice is asked again, and only the person's answer confirms the command", async (context) => {
  const root = await discoveryProject(context);
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  const recorded = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  const asked = (await coordination(root)).pending.find((gate) => gate.id === recorded.gate);
  const { revision } = await server.tool(IMPLEMENTER, "get_coordination_state", { initiative: INITIATIVE });
  await server.call(IMPLEMENTER, "update_coordination_state", { initiative: INITIATIVE, expectedRevision: revision, changes: { gateOperations: [{ op: "resolve", id: recorded.gate, reason: "Handled elsewhere." }] } });
  const item = await billing(server);
  assert.equal(item.state, "pending");
  assert.notEqual(item.gate, recorded.gate);
  const again = (await coordination(root)).pending.find((gate) => gate.id === item.gate);
  for (const key of ["kind", "slice", "question", "context", "artifacts", "options", "recommended"]) assert.deepEqual(again[key], asked[key], key);
  assert.equal((await billing(server)).gate, item.gate, "a second read asks nothing new");
  await answer(root, item.gate, "confirm");
  assert.equal((await billing(server)).state, "confirmed");
});
