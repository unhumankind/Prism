import assert from "node:assert/strict";
import test from "node:test";
import { control, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry } from "./fixtures/desktop-entry.mjs";
import { launch, openPage, settle, skip } from "./fixtures/kit-browser.mjs";
import { writeText } from "./fixtures/places-browser.mjs";

// The desktop entry tells the shell which gates and questions wait on the person, so the shell can notify while no window is in front,
// and each item's place opens it. Clauses are those of the local-alpha contract.

const INITIATIVE = "export-retries";
const QUESTION = "Keep the old export layout?";

/** A registered project whose initiative holds one pending decision gate, as the server lists projects that a session or a lease names. */
async function waitingProject(context, folder) {
  const { root } = await project(context);
  await writeText(root, `.prism/initiatives/${INITIATIVE}/initiative.json`, `${JSON.stringify({ schemaVersion: 1, id: INITIATIVE, slices: {
    [INITIATIVE]: { title: "Export retries", outcome: "Exports retry.", status: "not-started", parent: null, requirements: ["docs/requirements/exports.md#1"], dependencies: [] }
  }, history: [] }, null, 2)}\n`);
  const discovery = await readDiscovery(folder.directory);
  const leased = await control(discovery, "/control/projects/desktop-attention-test", { method: "PUT", body: { projectRoot: root } });
  assert.equal(leased.status, 200, leased.raw);
  return { root, workspaceId: leased.body.workspaceId };
}

const writeState = (root, pending) => writeText(root, `.prism/initiatives/${INITIATIVE}/state.json`, `${JSON.stringify({ schemaVersion: 1, settings: { autonomy: "conservative", continuation: "stepwise" }, active: [], pending, closed: [] }, null, 2)}\n`);

async function askGate(root, id = "gate-0000000000a1") {
  await writeState(root, [{ id, kind: "decision", question: QUESTION, context: "Two scripts read the old layout.", artifacts: [],
    options: [{ id: "keep", label: "Keep", consequence: "Exports write both layouts." }, { id: "drop", label: "Drop", consequence: "Exports write only the new layout." }],
    recommended: { option: "keep", reason: "Both scripts still read it." }, askedAt: new Date().toISOString() }]);
  return id;
}

test("§17 attention answers every gate that waits on the person in a listed workspace, with its title, project, and place", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.send({ type: "attention" });
  assert.deepEqual(await entry.next("attention"), { type: "attention", waiting: [] });
  const { root, workspaceId } = await waitingProject(context, folder);
  const gate = await askGate(root);
  entry.send({ type: "attention" });
  const answer = await entry.next("attention", (message) => message.waiting.length > 0);
  assert.equal(answer.waiting.length, 1, JSON.stringify(answer));
  const [item] = answer.waiting;
  assert.equal(typeof item.id, "string");
  assert.ok(item.id.includes(gate), "the id names the gate");
  assert.equal(item.title, QUESTION);
  assert.equal(typeof item.project, "string");
  assert.ok(item.project.length > 0);
  assert.ok(item.place.startsWith(`w/${workspaceId}/?artifact=attention&item=`), item.place);
});

test("§17 the entry sends attention unasked when the waiting list changes", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder, { PRISM_DESKTOP_ATTENTION_MS: "200" });
  const { root } = await waitingProject(context, folder);
  await askGate(root);
  const pushed = await entry.next("attention", (message) => message.waiting.length === 1);
  assert.equal(pushed.waiting[0].title, QUESTION);
  await writeState(root, []);
  assert.deepEqual((await entry.next("attention", (message) => message.waiting.length === 0)).waiting, []);
});

test("§18 a waiting item's place opens Attention with that item selected", { skip, timeout: 120000 }, async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const { root } = await waitingProject(context, folder);
  await askGate(root);
  entry.send({ type: "attention" });
  const { waiting } = await entry.next("attention", (message) => message.waiting.length > 0);
  entry.send({ type: "open", place: waiting[0].place });
  const { url } = await entry.next("open");
  const browser = await launch(context);
  const page = await openPage(browser, url);
  await settle(page);
  const selected = page.locator("prism-inbox-item[selected]");
  await selected.first().waitFor();
  assert.match(await selected.first().innerText(), /Keep the old export layout\?/);
});
