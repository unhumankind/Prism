import assert from "node:assert/strict";
import test from "node:test";
import { readDiscovery, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { launch, openPage, settle, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { POSIX, harnessMachine, pageUrl, readmeInstall, writeSession } from "./fixtures/harness-tools.mjs";
import { updatable } from "./fixtures/release-host.mjs";
import { releasePackage, runsFromHome } from "./fixtures/server-home.mjs";
import { settled } from "./fixtures/wait.mjs";

// Settings has one Updates page under Prism: one version, one Update button, going back, two choices, and a harness only where its plugin
// needs the person. Most tests answer the page's routes in the browser, so each state is exact; the last two run a real update.
// Contract: docs/plans/server-home/slice.md clauses 38 to 40.

const skip = noBrowser || (POSIX ? false : "the stub harnesses and dialogs are POSIX scripts");
const options = { skip, timeout: 180000 };
const [ONE, TWO] = ["1.1.0", "1.2.0"];
const LISTING = { release: ONE, home: { state: "in-use", reason: null }, setting: "tell-me", checkedAt: "2026-12-25T09:00:00.000Z", failure: null, newer: null, activity: null, failed: null, back: null, plugins: { allowed: true, harnesses: [] } };
const NEWER = { release: TWO, offered: true, reason: null, steps: [] };
const plugin = (id, name, release, state, attention = null) => ({ id, name, release, state, attention });

const settingsDialog = (page) => page.getByRole("dialog", { name: "Settings" });
const region = (page) => settingsDialog(page).getByRole("region", { name: "Updates" });
const button = (page, name) => region(page).getByRole("button", { name, exact: true });
const choice = (page, name) => region(page).getByRole("radiogroup", { name, exact: true });
const chosen = (page, name) => choice(page, name).getByRole("radio", { checked: true }).innerText().then((text) => text.trim());
const shows = async (page, text) => { await region(page).getByText(text, { exact: true }).first().waitFor(); };

/** Opens Settings > Updates of the app that `discovery` names, in a tab that can make changes. */
async function openUpdates(context, discovery, prepare = null, viewport = { width: 1440, height: 900 }) {
  const page = await openPage(await launch(context), `${pageUrl(discovery)}#write=${encodeURIComponent(await writeSession(discovery))}`, { viewport, prepare });
  await page.locator("#statusbar #settings-button").click();
  await settingsDialog(page).waitFor();
  await settingsDialog(page).getByRole("treeitem", { name: "Updates", exact: true }).click({ timeout: 10000 });
  await region(page).waitFor();
  await settle(page);
  return page;
}

/** The page over answers given in the browser: `state.listing` is what each read answers, `state.sent` what the page posted. */
async function drawn(context, fields = {}, { answers = {}, viewport } = {}) {
  const machine = await harnessMachine(context);
  const discovery = await startApp(await stateFolder(context), machine.env);
  const state = { listing: { ...LISTING, ...fields }, sent: [] };
  const prepare = (browser) => browser.route("**/api/updates**", async (route) => {
    const request = route.request();
    const name = new URL(request.url()).pathname.split("/api/updates")[1].slice(1);
    let status = 200;
    if (request.method() === "POST") {
      state.sent.push([name, request.postDataJSON()]);
      if (answers[name]) {
        const answer = answers[name](state);
        status = answer.status ?? 200;
        state.listing = answer.listing;
      }
    }
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(state.listing) });
  });
  return { page: await openUpdates(context, discovery, prepare, viewport), state };
}

test("§38 Updates sits in the group Prism before About Prism and shows one version with nothing to do", options, async (context) => {
  const { page } = await drawn(context, { plugins: { allowed: true, harnesses: [plugin("claude-code", "Claude Code", ONE, "same")] } });
  const items = (await settingsDialog(page).getByRole("treeitem").allInnerTexts()).map((text) => text.trim());
  assert.equal(items.indexOf("Updates"), items.indexOf("About Prism") - 1, `${items}`);
  await shows(page, `Prism ${ONE}`);
  await shows(page, "This is the newest release.");
  for (const name of ["Update", "Align", "Retry"]) assert.equal(await button(page, name).count(), 0, name);
  assert.equal(await region(page).getByText("Claude Code").count(), 0, "an aligned plugin is not named");
  assert.equal(await region(page).getByText(/Go back/).count(), 0);
  assert.equal((await region(page).innerText()).split(ONE).length - 1, 1, "the release is named once");
  assert.deepEqual(page.errors, []);
});

test("§38 one press on Update starts the update, and the page follows it to its end", options, async (context) => {
  const { page, state } = await drawn(context, { newer: NEWER }, { answers: { update: ({ listing }) => ({ status: 202, listing: { ...listing, activity: { state: "installing", release: TWO } } }) } });
  await shows(page, `Prism ${TWO} is available.`);
  assert.equal(await region(page).getByRole("button", { name: /update/i }).count(), 1, "one Update button");
  await button(page, "Update").click();
  await shows(page, `Updating to Prism ${TWO}…`);
  assert.deepEqual(state.sent, [["update", { release: TWO }]]);
  state.listing = { ...LISTING, release: TWO, back: { release: ONE, offered: true, reason: null } };
  await shows(page, `Prism ${TWO}`);
  await shows(page, "This is the newest release.");
  assert.equal(await region(page).getByText(`Updating to Prism ${TWO}…`).count(), 0);
  assert.equal(await button(page, `Go back to Prism ${ONE}`).count(), 1);
});

test("§38 an update that fails shows the reason and offers Update again", options, async (context) => {
  const failure = `Prism could not install release ${TWO}: the network is down.`;
  const { page, state } = await drawn(context, { newer: NEWER, activity: { state: "installing", release: TWO } });
  await shows(page, `Updating to Prism ${TWO}…`);
  state.listing = { ...LISTING, newer: NEWER, failure };
  await shows(page, failure);
  assert.equal(await button(page, "Update").count(), 1);
  state.listing = { ...LISTING, newer: NEWER, failed: { release: TWO, reason: "it did not answer within 30 seconds" } };
  await page.reload();
  await page.locator("#statusbar #settings-button").click();
  await settingsDialog(page).getByRole("treeitem", { name: "Updates", exact: true }).click();
  await region(page).getByText(/it did not answer within 30 seconds/).waitFor();
  assert.equal(await button(page, "Update").count(), 1);
});

test("§39 going back is one press, or the reason why there is none", options, async (context) => {
  const { page, state } = await drawn(context, { release: TWO, back: { release: ONE, offered: true, reason: null } }, { answers: { back: ({ listing }) => ({ status: 202, listing: { ...listing, activity: { state: "moving", release: ONE } } }) } });
  await button(page, `Go back to Prism ${ONE}`).click();
  await settled(() => state.sent.length, 1);
  assert.deepEqual(state.sent, [["back", { release: ONE }]]);
  const reason = `Release ${ONE} could only read your record store, which release ${TWO} writes in a newer format, so Prism offers no way back.`;
  const { page: other } = await drawn(context, { release: TWO, back: { release: ONE, offered: false, reason } });
  await shows(other, reason);
  assert.equal(await other.getByRole("button", { name: /Go back/ }).count(), 0);
});

test("§39 the page shows both choices and saves a change of either", options, async (context) => {
  const answers = { setting: ({ listing }) => ({ listing: { ...listing, setting: "automatic" } }), permission: ({ listing }) => ({ listing: { ...listing, plugins: { ...listing.plugins, allowed: true } } }) };
  const { page, state } = await drawn(context, { plugins: { allowed: null, harnesses: [] } }, { answers });
  assert.deepEqual((await choice(page, "Release updates").getByRole("radio").allInnerTexts()).map((text) => text.trim()), ["Automatic", "Tell me", "Off"]);
  assert.equal(await chosen(page, "Release updates"), "Tell me");
  assert.equal(await chosen(page, "Keep plugins at Prism's release"), "Off");
  await choice(page, "Release updates").getByRole("radio", { name: "Automatic" }).click();
  assert.equal(await settled(() => chosen(page, "Release updates"), "Automatic"), "Automatic");
  await choice(page, "Keep plugins at Prism's release").getByRole("radio", { name: "On" }).click();
  assert.equal(await settled(() => state.sent.length, 2), 2);
  assert.deepEqual(state.sent, [["setting", { releaseUpdates: "automatic" }], ["permission", { allowed: true }]]);
});

test("§39 a harness appears only where its plugin differs or needs the person", options, async (context) => {
  const harnesses = [
    plugin("claude-code", "Claude Code", ONE, "same"),
    plugin("codex", "Codex", "1.0.0", "differs", { reason: "Prism could not align Codex: the network is down.", steps: ["Sign in to Codex."], retry: true }),
    plugin("another", "Another harness", "1.0.1", "differs"),
    plugin("missing", "Missing harness", "1.0.2", "differs", { reason: "Missing harness was not found: no missing executable on PATH.", steps: [], retry: false })
  ];
  const { page, state } = await drawn(context, { plugins: { allowed: false, harnesses } });
  const rows = region(page).locator("prism-row");
  const row = (name) => rows.filter({ hasText: name });
  assert.equal(await rows.count(), 3);
  assert.equal(await row("Claude Code").count(), 0);
  const codex = await row("Codex").innerText();
  for (const part of ["1.0.0", ONE, "the network is down", "Sign in to Codex."]) assert.ok(codex.includes(part), `${part}: ${codex}`);
  assert.equal(await row("Missing harness").getByRole("button").count(), 0);
  assert.equal(await row("Codex").getByRole("button", { name: "Retry" }).count(), 1);
  await row("Another harness").getByRole("button", { name: "Align" }).click();
  await settled(() => state.sent.length, 1);
  assert.deepEqual(state.sent, [["align", { harness: "another" }]]);
});

test("§27 §39 a release that needs a newer desktop app shows its steps and no Update", options, async (context) => {
  const reason = `Prism ${TWO} needs a newer version of the Prism desktop app.`;
  const steps = ["Quit Prism.", `Install the desktop app of release ${TWO} as https://github.com/unhumankind/Prism/blob/v${TWO}/docs/user-guide/desktop-app.md describes.`, "Open Prism."];
  const { page } = await drawn(context, { newer: { release: TWO, offered: false, reason, steps } });
  await shows(page, reason);
  assert.deepEqual((await region(page).getByRole("listitem").allInnerTexts()).map((text) => text.trim()).filter((text) => steps.includes(text)), steps);
  assert.equal(await button(page, "Update").count(), 0);
  assert.equal(await page.locator("#statusbar").getByRole("button", { name: "Update Prism" }).count(), 0);
});

test("§38 the page fits a phone's width", options, async (context) => {
  const { page } = await drawn(context, { newer: NEWER, plugins: { allowed: false, harnesses: [plugin("codex", "Codex", "1.0.0", "differs")] } }, { viewport: { width: 390, height: 844 } });
  await shows(page, `Prism ${TWO} is available.`);
  const box = await button(page, "Update").boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
});

test("§40 the Settings button advises an offered release and opens Updates", options, async (context) => {
  const { page } = await drawn(context, { newer: NEWER });
  await page.keyboard.press("Escape");
  await settingsDialog(page).waitFor({ state: "hidden" });
  const advice = page.locator("#statusbar").getByRole("button", { name: "Update Prism", exact: true });
  await advice.click();
  await region(page).waitFor();
  assert.ok(await region(page).isVisible());
});

test("§38 a real update from the page: one press, one question, and the page follows the moved server", { skip, timeout: 240000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(ONE));
  const { host, folder } = await updatable(context, ONE, { machine });
  await host.publish(TWO, await releasePackage(context, TWO));
  const page = await openUpdates(context, await readDiscovery(folder.directory));
  await button(page, "Update").click();
  await region(page).getByText(`Updating to Prism ${TWO}…`).waitFor();
  await runsFromHome(folder, TWO);
  await region(page).getByText("This is the newest release.").waitFor({ timeout: 60000 });
  await shows(page, `Prism ${TWO}`);
  assert.equal(machine.dialogs().length, 1);
  assert.equal(await settled(() => machine.state("claude").plugin.release, TWO, { timeout: 60000 }), TWO);
  assert.equal(await region(page).locator("prism-row").count(), 0, "a plugin that follows is not named");
});

test("§40 Harnesses names no plugin's release that equals the server's", options, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(ONE));
  const { folder } = await updatable(context, ONE, { machine });
  const page = await openUpdates(context, await readDiscovery(folder.directory));
  await settingsDialog(page).getByRole("treeitem", { name: "Harnesses" }).click();
  const row = settingsDialog(page).getByRole("region", { name: "Harnesses" }).locator("prism-row").filter({ hasText: "Claude Code" });
  await row.waitFor();
  assert.ok(!(await row.innerText()).includes(ONE), await row.innerText());
});
