import assert from "node:assert/strict";
import test from "node:test";
import { control, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry, runningLaunch } from "./fixtures/desktop-entry.mjs";
import { launch, openPage, skip } from "./fixtures/kit-browser.mjs";
import { writeText } from "./fixtures/places-browser.mjs";

// The desktop app opens a notification, a line of its menu, and Settings in the window that is open already. A page that can show the place
// itself does so without loading again; `prism_desktop_core::show_script` dispatches the event that these tests dispatch.

const INITIATIVE = "export-retries";
const gate = (id, question) => ({ id, kind: "decision", question, context: "Two scripts read the old layout.", artifacts: [],
  options: [{ id: "keep", label: "Keep", consequence: "Exports write both layouts." }, { id: "drop", label: "Drop", consequence: "Exports write only the new layout." }],
  recommended: { option: "keep", reason: "Both scripts still read it." }, askedAt: new Date().toISOString() });

async function workspace(context, folder, name) {
  const { root } = await project(context);
  await writeText(root, `.prism/initiatives/${INITIATIVE}/initiative.json`, `${JSON.stringify({ schemaVersion: 1, id: INITIATIVE, slices: {
    [INITIATIVE]: { title: "Export retries", outcome: "Exports retry.", status: "not-started", parent: null, requirements: ["docs/requirements/exports.md#1"], dependencies: [] }
  }, history: [] }, null, 2)}\n`);
  await writeText(root, `.prism/initiatives/${INITIATIVE}/state.json`, `${JSON.stringify({ schemaVersion: 1, settings: { autonomy: "conservative", continuation: "stepwise" }, active: [],
    pending: [gate("gate-0000000000d1", "Keep the old export layout?"), gate("gate-0000000000d2", "Drop the nightly export?")], closed: [] }, null, 2)}\n`);
  const leased = await control(await readDiscovery(folder.directory), `/control/projects/${name}`, { method: "PUT", body: { projectRoot: root } });
  assert.equal(leased.status, 200, leased.raw);
  return { root, id: leased.body.workspaceId };
}

const openedAt = async (entry, place) => {
  entry.send({ type: "open", place });
  return (await entry.next("open")).url;
};
// Whether the page leaves the URL to be loaded, as it answers the desktop app.
const loads = (page, url) => page.evaluate((url) => document.dispatchEvent(new CustomEvent("prism-desktop-open", { cancelable: true, detail: { url } })), url);

test("an open page shows a notified question, the Agents page, and Settings without loading again", { skip, timeout: 120000 }, async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const { id } = await workspace(context, folder, "desktop-open-first");
  const page = await openPage(await launch(context), await openedAt(entry, `w/${id}/?artifact=roadmap`));
  await page.waitForFunction(() => document.getElementById("artifact")?.getAttribute("aria-busy") === "false");
  await page.evaluate(() => { window.notLoadedAgain = true; });

  for (const [gate, question] of [["d2", "Drop the nightly export?"], ["d1", "Keep the old export layout?"]]) {
    const url = await openedAt(entry, `w/${id}/?artifact=attention&item=gate%3Agate-0000000000${gate}`);
    // The page takes events once its first page has drawn.
    await page.waitForFunction((url) => !document.dispatchEvent(new CustomEvent("prism-desktop-open", { cancelable: true, detail: { url } })), url);
    await page.waitForFunction((question) => [...document.querySelectorAll("#artifact h2, #artifact h3, #artifact [role=heading]")].some((node) => node.textContent.includes(question) && node.getClientRects().length > 0), question);
  }
  assert.equal(await loads(page, await openedAt(entry, `w/${id}/?artifact=agents`)), false);
  await page.waitForFunction(() => new URLSearchParams(location.search).get("artifact") === "agents");
  assert.equal(await loads(page, await openedAt(entry, `w/${id}/?artifact=agents&desktop=settings`)), false);
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  assert.equal(new URL(page.url()).searchParams.has("desktop"), false);
  assert.equal(new URL(page.url()).hash, "", "the grant never reaches the address");
  assert.equal(await page.evaluate(() => window.notLoadedAgain), true);

  assert.equal(await loads(page, await openedAt(entry, `w/${id}/?artifact=roadmap`)), true, "an open dialog keeps the load");
});

test("a page of another workspace, another address, and a page that can only read are loaded", { skip, timeout: 120000 }, async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const first = await workspace(context, folder, "desktop-open-first");
  const second = await workspace(context, folder, "desktop-open-second");
  const browser = await launch(context);
  const page = await openPage(browser, await openedAt(entry, `w/${first.id}/?artifact=roadmap`));
  const taken = await openedAt(entry, `w/${first.id}/?artifact=agents`);
  await page.waitForFunction((url) => !document.dispatchEvent(new CustomEvent("prism-desktop-open", { cancelable: true, detail: { url } })), taken);
  for (const url of [await openedAt(entry, `w/${second.id}/?artifact=attention`), `${entry.ready.url}w/${first.id}/?artifact=roadmap&lane=now`, `${entry.ready.url}w/${first.id}/`, "http://127.0.0.1:1/?artifact=attention"]) {
    assert.equal(await loads(page, url), true, url);
  }
  const reading = await openPage(browser, `${entry.ready.url}w/${first.id}/?artifact=roadmap`);
  await reading.waitForFunction(() => document.getElementById("artifact")?.getAttribute("aria-busy") === "false");
  assert.equal(await loads(reading, taken), true);
});

test("a window that opens for Settings shows it once", { skip, timeout: 120000 }, async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const { id } = await workspace(context, folder, "desktop-open-first");
  const page = await openPage(await launch(context), await openedAt(entry, `w/${id}/?artifact=roadmap&desktop=settings`));
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  const address = new URL(page.url());
  assert.equal(address.searchParams.get("artifact"), "roadmap");
  assert.equal(address.searchParams.has("desktop"), false, "the place that the app keeps does not name Settings");
});

test("the entry tells how many sessions run and where their agents are, unasked", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder, { PRISM_DESKTOP_RUNNING_MS: "200" });
  const { root, id } = await workspace(context, folder, "desktop-open-first");
  await runningLaunch(folder, { checkout: root });
  assert.deepEqual(await entry.next("running"), { type: "running", count: 1, place: `w/${id}/?artifact=agents` });
});
