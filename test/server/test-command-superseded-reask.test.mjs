import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, billingDiscovery, coordination, discoveryProject, prismServer } from "./fixtures/test-commands.mjs";

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-test-command-superseded-reask-")));
process.env.PLUGIN_DATA = privateData;
test.after(() => rm(privateData, { recursive: true, force: true }));

test("a new discovery after the earlier pending gate was withdrawn asks no question for the superseded command", async (context) => {
  const root = await discoveryProject(context);
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  const first = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  const { revision } = await server.tool(IMPLEMENTER, "get_coordination_state", { initiative: INITIATIVE });
  await server.call(IMPLEMENTER, "update_coordination_state", { initiative: INITIATIVE, expectedRevision: revision, changes: { gateOperations: [{ op: "resolve", id: first.gate, reason: "The command is being discovered again." }] } });
  const before = await coordination(root);
  const question = before.closed.find((gate) => gate.id === first.gate).question;
  await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ command: "node ../../check.mjs billing --all", reason: "Runs every billing test." }));
  const after = await coordination(root);
  const added = after.closed.filter((gate) => !before.closed.some((earlier) => earlier.id === gate.id));
  assert.deepEqual(added.filter((gate) => gate.question === question).map((gate) => gate.id), [], "Prism asked the superseded command's question again only to close it at once");
});
