import assert from "node:assert/strict";
import test from "node:test";
import { control, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry, writeToken } from "./fixtures/desktop-entry.mjs";
import { launch, openPage, skip } from "./fixtures/kit-browser.mjs";

// A link of the desktop app's scheme reaches the entry as the place that the shell read from it. Any page or program on the machine can open
// one, so a link only chooses the page, and the app's window shows that page with the permission to make changes, as every page of the app.
// Clauses are those of the app-links contract.

const answered = async (entry, message) => {
  entry.send(message);
  return (await entry.next("open")).url;
};

async function workspace(context, folder, name) {
  const { root } = await project(context);
  const leased = await control(await readDiscovery(folder.directory), `/control/projects/${name}`, { method: "PUT", body: { projectRoot: root } });
  assert.equal(leased.status, 200, leased.raw);
  return leased.body.workspaceId;
}

const canWrite = (page) => page.evaluate(() => sessionStorage.getItem("prism-write-session") !== null);
const drawn = (page) => page.waitForFunction(() => document.getElementById("artifact")?.getAttribute("aria-busy") === "false");
// Hands the open window the URL as the shell does: the page takes the event, or loads the URL when it leaves it.
const show = (page, url) => page.evaluate((url) => {
  if (document.dispatchEvent(new CustomEvent("prism-desktop-open", { cancelable: true, detail: { url } }))) location.href = url;
}, url);

test("§10 the entry answers a link's place with its URL and a write grant, as it answers an open", async (context) => {
  const entry = await readyEntry(context, await stateFolder(context));
  const root = entry.ready.url;
  const url = await answered(entry, { type: "link", place: "w/0123456789abcdef/?artifact=roadmap" });
  assert.equal(url.split("#")[0], `${root}w/0123456789abcdef/?artifact=roadmap`);
  assert.ok(await writeToken(url), "the app's window can make changes");
  for (const place of [null, undefined, "", 7, "https://example.com/", "//example.com/", "../../control/shutdown"]) {
    assert.equal((await answered(entry, { type: "link", place })).split("#")[0], root, `the start page for ${JSON.stringify(place)}`);
  }
  const fragment = new URL(await answered(entry, { type: "link", place: "w/0123456789abcdef/#write=grant" }));
  assert.equal(fragment.href.split("#")[0], `${root}w/0123456789abcdef/`);
  assert.notEqual(fragment.hash, "#write=grant", "a fragment of the place is left out");
});

test("§10 a link of a workspace that this machine does not have opens the start page", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const id = await workspace(context, folder, "desktop-link-first");
  const url = await answered(entry, { type: "link", place: "w/0123456789abcdef/?artifact=roadmap" });
  const response = await fetch(url.split("#")[0], { redirect: "manual", headers: { Accept: "text/html" } });
  assert.equal(response.status, 302);
  assert.ok(new URL(response.headers.get("location"), url).pathname.endsWith(`/w/${id}/`), response.headers.get("location"));
});

test("§11 a window that a link opens can make changes and shows no read-only banner", { skip, timeout: 120000 }, async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const id = await workspace(context, folder, "desktop-link-first");
  const page = await openPage(await launch(context), await answered(entry, { type: "link", place: `w/${id}/?artifact=roadmap` }));
  await drawn(page);
  assert.equal(await canWrite(page), true);
  assert.equal(await page.locator("#read-only").isVisible(), false);
});

test("§11 a window that can make changes shows a link's page and keeps its permission", { skip, timeout: 120000 }, async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const [first, second] = [await workspace(context, folder, "desktop-link-first"), await workspace(context, folder, "desktop-link-second")];
  const page = await openPage(await launch(context), await answered(entry, { type: "open", place: `w/${first}/?artifact=roadmap` }));
  await drawn(page);
  assert.equal(await canWrite(page), true);
  for (const place of [`w/${first}/?artifact=agents`, `w/${second}/?artifact=roadmap`]) {
    await show(page, await answered(entry, { type: "link", place }));
    await page.waitForURL((url) => url.href.startsWith(entry.ready.url + place.split("?")[0]) && url.searchParams.get("artifact") === new URLSearchParams(place.split("?")[1]).get("artifact"));
    await drawn(page);
    assert.equal(await canWrite(page), true, place);
    assert.equal(await page.locator("#read-only").isVisible(), false);
  }
});

test("§14 a session that starts tells the shell so, with the window it asks for", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const { root } = await project(context);
  const answer = await control(await readDiscovery(folder.directory), "/control/present", { method: "POST", body: { projectRoot: root, open: true, start: true, acceptsGrant: true } });
  assert.equal(answer.status, 200, answer.raw);
  assert.equal(answer.body.shown, true);
  assert.equal((await entry.next("show")).sessionStart, true);
});

test("§14 a page that a session presents names no session start", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const { root } = await project(context);
  const answer = await control(await readDiscovery(folder.directory), "/control/present", { method: "POST", body: { projectRoot: root, open: true, acceptsGrant: true, tabs: [] } });
  assert.equal(answer.status, 200, answer.raw);
  assert.equal(Object.hasOwn(await entry.next("show"), "sessionStart"), false);
});
