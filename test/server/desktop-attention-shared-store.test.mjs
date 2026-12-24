import assert from "node:assert/strict";
import test from "node:test";
import { control, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry } from "./fixtures/desktop-entry.mjs";
import { writeText } from "./fixtures/places-browser.mjs";

// Checkouts that name one record store by two addresses, as before and after the store moved, are two workspaces that hold the same records.
// The desktop app notifies each item id once, so a question both hold must be one item, whichever workspace gets it first.

const INITIATIVE = "export-retries";
const gate = (id, question) => ({ id, kind: "decision", question, context: "Two scripts read the old layout.", artifacts: [],
  options: [{ id: "keep", label: "Keep", consequence: "Exports write both layouts." }, { id: "drop", label: "Drop", consequence: "Exports write only the new layout." }],
  recommended: { option: "keep", reason: "Both scripts still read it." }, askedAt: "2026-12-24T15:20:31.000Z" });
const SHARED = gate("gate-0000000000c1", "Keep the old export layout?");

const writeState = (root, pending) => writeText(root, `.prism/initiatives/${INITIATIVE}/state.json`, `${JSON.stringify({ schemaVersion: 1, settings: { autonomy: "conservative", continuation: "stepwise" }, active: [], pending, closed: [] }, null, 2)}\n`);

async function workspaceWith(context, folder, name, pending) {
  const { root } = await project(context);
  await writeText(root, `.prism/initiatives/${INITIATIVE}/initiative.json`, `${JSON.stringify({ schemaVersion: 1, id: INITIATIVE, slices: {
    [INITIATIVE]: { title: "Export retries", outcome: "Exports retry.", status: "not-started", parent: null, requirements: ["docs/requirements/exports.md#1"], dependencies: [] }
  }, history: [] }, null, 2)}\n`);
  await writeState(root, pending);
  const leased = await control(await readDiscovery(folder.directory), `/control/projects/${name}`, { method: "PUT", body: { projectRoot: root } });
  assert.equal(leased.status, 200, leased.raw);
  return { root, workspaceId: leased.body.workspaceId };
}

test("a question that two workspaces hold is one waiting item, and keeps its id when the other workspace gets it", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder, { PRISM_DESKTOP_ATTENTION_MS: "200" });
  const first = await workspaceWith(context, folder, "shared-store-first", [SHARED]);
  const alone = await entry.next("attention", (message) => message.waiting.length > 0);
  const second = await workspaceWith(context, folder, "shared-store-second", [SHARED, gate("gate-0000000000c2", "Only in the second?")]);
  assert.notEqual(first.workspaceId, second.workspaceId);

  const both = await entry.next("attention", (message) => message.waiting.some((item) => item.title === "Only in the second?"));
  assert.deepEqual(both.waiting.map((item) => item.title).sort(), ["Keep the old export layout?", "Only in the second?"]);
  const shared = both.waiting.find((item) => item.title === SHARED.question);
  assert.equal(shared.id, alone.waiting[0].id, "the same item, so it does not notify again");

  await writeState(first.root, []);
  await writeState(second.root, [SHARED]);
  const left = await entry.next("attention", (message) => message.waiting.length === 1);
  assert.equal(left.waiting[0].id, shared.id);
  assert.ok(left.waiting[0].place.startsWith(`w/${second.workspaceId}/`), left.waiting[0].place);
});
