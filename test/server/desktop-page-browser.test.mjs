import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry, runningLaunch } from "./fixtures/desktop-entry.mjs";
import { launch, openPage, settle, skip } from "./fixtures/kit-browser.mjs";

// The review page on a server that the desktop app started: Settings shows the Desktop app section and says that the desktop app sends
// the notifications, and the quit place asks before Prism stops while sessions run. A server that a plugin started shows neither.
// Clauses are those of the local-alpha contract.

async function openSettings(page) {
  await page.locator("#statusbar").getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.waitFor();
  return dialog;
}

async function desktopPage(context, place = null) {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.send({ type: "desktop", openAtLogin: false });
  return { folder, entry, open: async (browser) => {
    entry.send({ type: "open", place });
    const { url } = await entry.next("open");
    const page = await openPage(browser, url);
    await settle(page);
    return page;
  } };
}

test("§22 Settings on a desktop server shows the Desktop app section with start at login and Quit Prism", { skip, timeout: 120000 }, async (context) => {
  const { entry, open } = await desktopPage(context);
  const page = await open(await launch(context));
  const dialog = await openSettings(page);
  await dialog.getByRole("treeitem", { name: "Desktop app" }).click();
  await settle(page);
  const section = dialog.getByRole("region", { name: "Desktop app" });
  const choice = section.getByRole("radiogroup", { name: "Start at login" });
  assert.equal(await choice.getByRole("radio", { name: "Off" }).getAttribute("aria-checked"), "true");
  await choice.getByRole("radio", { name: "On" }).click();
  assert.deepEqual(await entry.next("set"), { type: "set", openAtLogin: true });
  assert.equal(await section.getByRole("button", { name: "Quit Prism…" }).count(), 1);
});

test("§22 the notifications row on a desktop server says the desktop app notifies and offers no browser permission", { skip, timeout: 120000 }, async (context) => {
  const { open } = await desktopPage(context);
  const page = await open(await launch(context));
  const dialog = await openSettings(page);
  const row = dialog.locator("#settings-notify-row");
  assert.equal(await row.isVisible(), true);
  assert.match(await row.innerText(), /The Prism desktop app notifies you when a question waits while no Prism window is in front\./);
  assert.equal(await row.getByRole("button").count(), 0);
});

test("§22 a server that a plugin started shows no Desktop app section", { skip, timeout: 120000 }, async (context) => {
  const discovery = await startApp(await stateFolder(context));
  const page = await openPage(await launch(context), `http://127.0.0.1:${discovery.port}/session/${discovery.viewerToken}/`);
  await settle(page);
  const dialog = await openSettings(page);
  assert.equal(await dialog.getByRole("treeitem", { name: "Desktop app" }).count(), 0);
});

test("§23 the quit place lists each running session and quits only when the person confirms", { skip, timeout: 120000 }, async (context) => {
  const { folder, entry, open } = await desktopPage(context, "?desktop=quit");
  const checkout = path.join(folder.parent, "checkout");
  await runningLaunch(folder, { checkout });
  const browser = await launch(context);
  const page = await open(browser);
  const dialog = page.getByRole("dialog", { name: "Quit Prism?" });
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /export-retries/);
  assert.match(await dialog.innerText(), new RegExp(checkout.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  await dialog.getByRole("button", { name: "Keep running" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(new URL(page.url()).searchParams.has("desktop"), false, "keeping Prism running removes the quit place");
  assert.equal(entry.messages.some((message) => message.type === "stopped"), false);
  const again = await open(browser);
  const confirm = again.getByRole("dialog", { name: "Quit Prism?" });
  await confirm.waitFor();
  await confirm.getByRole("button", { name: "Quit Prism" }).click();
  assert.deepEqual(await entry.next("stopped"), { type: "stopped", reason: "quit" });
});

test("§23 with no running session the quit dialog says so and still asks", { skip, timeout: 120000 }, async (context) => {
  const { open } = await desktopPage(context, "?desktop=quit");
  const page = await open(await launch(context));
  const dialog = page.getByRole("dialog", { name: "Quit Prism?" });
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /No session runs\./);
});
