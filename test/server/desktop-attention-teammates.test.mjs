import assert from "node:assert/strict";
import test from "node:test";
import { recordGateAskers } from "../../dist/server/workflow/gate-askers.mjs";
import { control, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry } from "./fixtures/desktop-entry.mjs";
import { writeText } from "./fixtures/places-browser.mjs";

// The desktop app notifies only what waits on the person at this computer, so a question addressed to a teammate is left out, as the
// app's own counts leave it out.

const INITIATIVE = "export-retries";
const gate = (id, question) => ({ id, kind: "decision", question, context: "Two scripts read the old layout.", artifacts: [],
  options: [{ id: "keep", label: "Keep", consequence: "Exports write both layouts." }, { id: "drop", label: "Drop", consequence: "Exports write only the new layout." }],
  recommended: { option: "keep", reason: "Both scripts still read it." }, askedAt: new Date().toISOString() });

test("attention leaves out a question addressed to a teammate and keeps one addressed to anyone", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const { root } = await project(context);
  await writeText(root, `.prism/initiatives/${INITIATIVE}/initiative.json`, `${JSON.stringify({ schemaVersion: 1, id: INITIATIVE, slices: {
    [INITIATIVE]: { title: "Export retries", outcome: "Exports retry.", status: "not-started", parent: null, requirements: ["docs/requirements/exports.md#1"], dependencies: [] }
  }, history: [] }, null, 2)}\n`);
  await writeText(root, `.prism/initiatives/${INITIATIVE}/state.json`, `${JSON.stringify({ schemaVersion: 1, settings: { autonomy: "conservative", continuation: "stepwise" }, active: [],
    pending: [gate("gate-0000000000b1", "For a teammate?"), gate("gate-0000000000b2", "For anyone?")], closed: [] }, null, 2)}\n`);
  await recordGateAskers(root, [
    { initiative: INITIATIVE, gate: "gate-0000000000b1", addressedTo: { kind: "person", name: "Alex Rivera", email: "alex@example.com" } },
    { initiative: INITIATIVE, gate: "gate-0000000000b2", addressedTo: { kind: "anyone" } }
  ]);
  const leased = await control(await readDiscovery(folder.directory), "/control/projects/desktop-attention-test", { method: "PUT", body: { projectRoot: root } });
  assert.equal(leased.status, 200, leased.raw);
  entry.send({ type: "attention" });
  const { waiting } = await entry.next("attention", (message) => message.waiting.length > 0);
  assert.deepEqual(waiting.map((item) => item.title), ["For anyone?"]);
});
