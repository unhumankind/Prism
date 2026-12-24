import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { control, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry, runningLaunch, writeToken } from "./fixtures/desktop-entry.mjs";
import { launch, openPage, settle, skip } from "./fixtures/kit-browser.mjs";
import { writeText } from "./fixtures/places-browser.mjs";
import { notifyControl } from "../../dist/server/review/public/views/attention-signal.js";
import { quitMessage, runningWords, sessionRow } from "../../dist/server/review/public/views/desktop-app.js";

// The desktop app's page beyond its frozen tests: the initiative's title on a running session, the quit place of an app that lists a
// workspace, a tab that can only read, and the texts of the quit dialog.

const INITIATIVE = "export-retries";

/** A project on the desktop server whose initiative has a title, with one running session. */
async function titledSession(context, folder) {
  const { root } = await project(context);
  await writeText(root, `.prism/initiatives/${INITIATIVE}/initiative.json`, `${JSON.stringify({ schemaVersion: 1, id: INITIATIVE, slices: {
    [INITIATIVE]: { title: "Retry failed exports", outcome: "Exports retry.", status: "not-started", parent: null, requirements: ["docs/requirements/exports.md#1"], dependencies: [] }
  }, history: [] }, null, 2)}\n`);
  const leased = await control(await readDiscovery(folder.directory), "/control/projects/desktop-page-test", { method: "PUT", body: { projectRoot: root } });
  assert.equal(leased.status, 200, leased.raw);
  await runningLaunch(folder, { checkout: root });
  return leased.body.workspaceId;
}

test("a running session is named by its initiative's title, and the shell's own list keeps the id", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  await titledSession(context, folder);
  const { running } = await (await fetch(new URL("api/desktop", entry.ready.url))).json();
  assert.equal(running[0].title, "Retry failed exports");
  entry.send({ type: "sessions" });
  assert.equal((await entry.next("sessions")).running[0].title, INITIATIVE);
});

test("a desktop message without a boolean is answered by an error and changes nothing", async (context) => {
  const entry = await readyEntry(context, await stateFolder(context));
  entry.send({ type: "desktop", openAtLogin: "yes" });
  assert.equal((await entry.next("error")).message, "openAtLogin must be true or false");
  assert.equal((await (await fetch(new URL("api/desktop", entry.ready.url))).json()).openAtLogin, null);
});

test("a change with another field is refused, and one from another origin too", async (context) => {
  const entry = await readyEntry(context, await stateFolder(context));
  entry.send({ type: "open", place: null });
  const token = await writeToken((await entry.next("open")).url);
  const target = new URL("api/desktop", entry.ready.url);
  const put = (body, origin) => fetch(target, { method: "PUT", headers: { "X-Prism-Write": token, "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) });
  assert.equal((await put({ openAtLogin: true, other: 1 }, target.origin)).status, 400);
  assert.equal((await put({ openAtLogin: true }, "http://example.com")).status, 403);
  const quit = await fetch(new URL("api/desktop/quit", entry.ready.url), { method: "POST", headers: { "X-Prism-Write": token, "Content-Type": "application/json", Origin: "http://example.com" }, body: "{}" });
  assert.equal(quit.status, 403);
  assert.equal(entry.messages.some(({ type }) => type === "set" || type === "stopped"), false);
});

test("the quit place asks in the workspace that the app's root opens, and closing the dialog keeps Prism running", { skip, timeout: 120000 }, async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const workspace = await titledSession(context, folder);
  entry.send({ type: "quit" });
  const { url } = await entry.next("confirm");
  const page = await openPage(await launch(context), url);
  const dialog = page.getByRole("dialog", { name: "Quit Prism?" });
  await dialog.waitFor();
  assert.ok(page.url().includes(`/w/${workspace}/`), page.url());
  assert.match(await dialog.innerText(), /Retry failed exports/);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => !new URLSearchParams(location.search).has("desktop"));
  assert.equal(entry.messages.some(({ type }) => type === "stopped"), false);
});

test("a tab that can only read shows start at login and the quit dialog without letting either change anything", { skip, timeout: 120000 }, async (context) => {
  const entry = await readyEntry(context, await stateFolder(context));
  entry.send({ type: "desktop", openAtLogin: true });
  const page = await openPage(await launch(context), entry.ready.url);
  await settle(page);
  await page.locator("#settings-button").click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("treeitem", { name: "Desktop app" }).click();
  const login = settings.getByRole("radiogroup", { name: "Start at login" });
  assert.equal(await login.getByRole("radio", { name: "On" }).getAttribute("aria-checked"), "true");
  assert.equal(await login.getByRole("radio", { name: "Off" }).isDisabled(), true);
  await settings.getByRole("button", { name: "Quit Prism…" }).click();
  const dialog = page.getByRole("dialog", { name: "Quit Prism?" });
  await dialog.waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Quit Prism" }).isDisabled(), true);
  assert.match(await dialog.innerText(), /This tab can only read/);
});

test("arrow keys pass over a hidden item of a tree", { skip, timeout: 120000 }, async (context) => {
  const entry = await readyEntry(context, await stateFolder(context));
  const page = await openPage(await launch(context), entry.ready.url);
  await settle(page);
  const focused = await page.evaluate(async () => {
    const tree = document.createElement("prism-tree");
    tree.innerHTML = '<prism-tree-item value="a" label="A"></prism-tree-item><prism-tree-item value="b" label="B" hidden></prism-tree-item><prism-tree-item value="c" label="C"></prism-tree-item>';
    document.body.append(tree);
    await new Promise(requestAnimationFrame);
    tree.querySelector("[value=a]").focus();
    tree.querySelector("[value=a]").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    return document.activeElement.getAttribute("value");
  });
  assert.equal(focused, "c");
});

test("the quit dialog's texts say how many sessions run and for how long", () => {
  assert.match(quitMessage(0), /^No session runs\. /);
  assert.match(quitMessage(1), /^1 launched session runs\. .* this session uses for its gates/);
  assert.match(quitMessage(2), /^2 launched sessions run\. .* these sessions use for their gates/);
  const now = Date.parse("2026-01-01T12:00:00Z");
  assert.equal(runningWords("2026-01-01T11:48:00Z", now), "running 12 min");
  assert.equal(runningWords("2026-01-01T09:55:00Z", now), "running 2 h 5 min");
  assert.equal(runningWords("2026-01-01T10:00:00Z", now), "running 2 h");
  assert.equal(runningWords("2026-01-01T11:59:30Z", now), "running less than a minute");
  assert.equal(runningWords(null, now), "running");
  assert.doesNotMatch(sessionRow({ title: "<img>", host: "<b>", project: path.join("/", "<i>") }), /<img>|<b>|<i>/);
  assert.doesNotMatch(notifyControl("default", true), /button/);
});

/** The page of a desktop server, with a write session, whose requests `prepare` can route. */
async function quitPage(context, { place = null, prepare = null, sessions = false } = {}) {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  if (sessions) await titledSession(context, folder);
  entry.send({ type: "open", place });
  const { url } = await entry.next("open");
  const page = await openPage(await launch(context), url, { prepare });
  return { folder, page, dialog: page.getByRole("dialog", { name: "Quit Prism?" }) };
}

test("a quit dialog whose read of the sessions fails says so instead of repeating an earlier list, and lists them once Try again reads them", { skip, timeout: 120000 }, async (context) => {
  const { folder, page, dialog } = await quitPage(context);
  await page.locator("#settings-button").click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("treeitem", { name: "Desktop app" }).click();
  // The page has read that no session runs, and one starts since.
  await titledSession(context, folder);
  await page.route("**/api/desktop", (route) => route.abort());
  await settings.getByRole("button", { name: "Quit Prism…" }).click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /Prism could not read the running sessions just now\./);
  assert.match(await dialog.innerText(), /Sessions may be running\./);
  assert.doesNotMatch(await dialog.innerText(), /No session runs/);
  assert.equal(await dialog.getByRole("button", { name: "Quit Prism" }).isEnabled(), true, "the person can still quit");
  await page.unroute("**/api/desktop");
  await dialog.getByRole("button", { name: "Try again" }).click();
  await dialog.getByText("Retry failed exports").waitFor();
  assert.match(await dialog.innerText(), /1 launched session runs\./);
  assert.doesNotMatch(await dialog.innerText(), /could not read|may be running/);
  assert.equal(await page.evaluate(() => document.activeElement.id), "quit-dialog-keep");
  // A list that was read is not kept either when the next read fails.
  await dialog.getByRole("button", { name: "Keep running" }).click();
  await page.route("**/api/desktop", (route) => route.fulfill({ status: 500, json: {} }));
  await settings.getByRole("button", { name: "Quit Prism…" }).click();
  await dialog.waitFor();
  assert.doesNotMatch(await dialog.innerText(), /Retry failed exports|1 launched session/);
  assert.match(await dialog.innerText(), /Sessions may be running\./);
});

for (const [name, answer] of [["an unanswered", (route) => route.abort()], ["a refused", (route) => route.fulfill({ status: 500, json: { message: "no" } })]]) {
  test(`the quit place asks after ${name} first read of who started the server`, { skip, timeout: 120000 }, async (context) => {
    let failed = 0;
    const prepare = (browser) => browser.route("**/api/releases", (route) => failed++ === 0 ? answer(route) : route.continue());
    const { dialog } = await quitPage(context, { place: "?desktop=quit", prepare, sessions: true });
    await dialog.getByText("Retry failed exports").waitFor();
    assert.ok(failed > 1);
  });
}

test("the quit place asks when its first read of the desktop app fails, and says that the sessions could not be read", { skip, timeout: 120000 }, async (context) => {
  const prepare = (browser) => browser.route("**/api/desktop", (route) => route.fulfill({ status: 500, json: {} }));
  const { dialog } = await quitPage(context, { place: "?desktop=quit", prepare });
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /Prism could not read the running sessions just now\./);
});

test("the quit place says that it cannot ask while the server does not say who started it, and Try again asks", { skip, timeout: 120000 }, async (context) => {
  let answers = false;
  const prepare = (browser) => browser.route("**/api/releases", (route) => answers ? route.continue() : route.abort());
  const { page, dialog } = await quitPage(context, { place: "?desktop=quit", prepare });
  const toast = page.locator("prism-toast", { hasText: "Prism could not ask whether to quit" });
  await toast.waitFor();
  assert.equal(await dialog.isVisible(), false);
  answers = true;
  await toast.getByRole("button", { name: "Try again" }).click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /No session runs\./);
});
