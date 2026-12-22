import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { launch, openPage, settle, shownTooltip, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { POSIX, RELEASE, harnessMachine, pageUrl, readmeInstall, seedSetup, writeSession } from "./fixtures/harness-tools.mjs";
import { settled } from "./fixtures/wait.mjs";

// Settings shows each harness that the personal server lists with the Prism plugin it has and the change it offers, and the Settings
// button in the status bar advises updating or aligning plugins of another release after an update or when it finds one, changing
// nothing until the person confirms. Contract: the harness-setup scope, clauses 12 to 16.

const skip = noBrowser || (POSIX ? false : "the stub harnesses and dialogs are POSIX scripts");
const OLD = "0.0.1";
const WAITING = "Waiting for your confirmation outside the browser…";
const NOT_NOW_TIP = "Hides this advice until Prism runs another release.";

async function opened(context, machine, { setup = null, writable = true, viewport } = {}) {
  const folder = await stateFolder(context);
  if (setup) await seedSetup(folder, setup);
  const discovery = await startApp(folder, machine.env);
  const url = writable ? `${pageUrl(discovery)}#write=${encodeURIComponent(await writeSession(discovery))}` : pageUrl(discovery);
  const browser = await launch(context);
  const page = await openPage(browser, url, viewport ? { viewport } : {});
  await settle(page);
  return { page, discovery, folder };
}

const gear = (page) => page.locator("#statusbar #settings-button");
const settingsDialog = (page) => page.getByRole("dialog", { name: "Settings" });
const harnessesRegion = (page) => settingsDialog(page).getByRole("region", { name: "Harnesses" });
const menuItem = (page, name) => settingsDialog(page).getByRole("treeitem", { name });

// The number of status bar buttons named `name`, read until it is 1, since the page sets or clears its advice after it reads the harnesses.
const gearNamed = (page, name) => settled(() => page.locator("#statusbar").getByRole("button", { name, exact: true }).count(), 1);
// Whether the gear shows `words` as visible text.
const shows = (page, words) => gear(page).getByText(words, { exact: true }).isVisible();
// Waits until the shown tooltip reads `text` and returns what it reads.
const tooltipReads = (page, text) => settled(() => shownTooltip(page), text);

async function harnessesSection(page) {
  await gear(page).click();
  await settingsDialog(page).waitFor();
  await menuItem(page, "Harnesses").click();
  await settle(page);
  const region = harnessesRegion(page);
  await region.waitFor();
  return region;
}

const rowOf = (section, name) => section.locator("prism-row").filter({ hasText: name });

test("§12 Settings lists each harness after Coding agents in the route's order with its folder, its release, and the change it offers", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  await machine.setState("codex", readmeInstall(RELEASE));
  await machine.setState("agy", readmeInstall(RELEASE));
  const { page } = await opened(context, machine);
  await gear(page).click();
  await settingsDialog(page).waitFor();
  const computer = settingsDialog(page).getByRole("tree", { name: "This computer's settings" });
  const items = await computer.getByRole("treeitem").allInnerTexts();
  assert.equal(items.map((item) => item.trim()).indexOf("Harnesses"), items.map((item) => item.trim()).indexOf("Coding agents") + 1, `Harnesses follows Coding agents: ${items}`);
  await menuItem(page, "Harnesses").click();
  const section = harnessesRegion(page);
  await section.waitFor();
  assert.ok((await section.innerText()).includes("Prism installs its plugin into these coding tools after you confirm each change outside the browser."));
  const rows = section.locator("prism-row");
  assert.equal(await rows.count(), 3);
  const claude = rowOf(section, "Claude Code");
  const text = await claude.innerText();
  assert.ok(text.includes(machine.folders["claude-code"]), text);
  assert.ok(text.includes(`Release ${OLD}`), text);
  assert.ok(text.includes(`This harness has the Prism plugin of release ${OLD}, and this app runs release ${RELEASE}.`), text);
  assert.equal(await claude.getByRole("button", { name: `Align to release ${RELEASE}` }).count(), 1);
  const codex = rowOf(section, "Codex");
  assert.ok((await codex.innerText()).includes(`Release ${RELEASE}`));
  assert.equal(await codex.getByRole("button").count(), 0, "an aligned harness offers no change");
  const antigravity = rowOf(section, "Antigravity");
  assert.ok((await antigravity.innerText()).includes(`Release ${RELEASE}`));
  assert.equal(await antigravity.getByRole("button").count(), 0, "an aligned Antigravity harness offers no change");
  assert.equal(await section.getByRole("button", { name: "Set up every harness" }).count(), 0, "one change offers no button for all");
  assert.deepEqual(page.errors, []);
});

test("§12 the section draws whatever harnesses the route lists, and offers one button for several changes", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  const { page } = await opened(context, machine);
  const listed = {
    release: RELEASE, updatedFrom: null, offer: false,
    harnesses: [
      { id: "claude-code", name: "Claude Code", folder: "/home/you/.claude", state: "not-installed", plugin: null, installedByPrism: false, reason: null, change: { to: RELEASE, commands: [["claude", "plugin", "install", "prism@prism"]] } },
      { id: "codex", name: "Codex", folder: "/home/you/.codex", state: "unavailable", plugin: null, installedByPrism: false, reason: "Codex was not found: no codex executable on PATH.", change: null },
      { id: "gemini-cli", name: "Gemini CLI", folder: "/home/you/.gemini", state: "unreadable", plugin: null, installedByPrism: false, reason: "Prism cannot read which Prism plugin Gemini CLI has: its plugin list is not JSON.", change: null },
      { id: "opencode", name: "OpenCode", folder: "/home/you/.opencode", state: "other-release", plugin: { release: OLD, enabled: false }, installedByPrism: true, reason: null, change: { to: RELEASE, commands: [["opencode", "plugin", "update"]] } }
    ]
  };
  await page.route("**/api/harnesses", (route) => route.request().method() === "GET" ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(listed) }) : route.continue());
  const section = await harnessesSection(page);
  assert.deepEqual(await section.locator("prism-row").evaluateAll((rows) => rows.map((row) => row.dataset.harness)), ["claude-code", "codex", "gemini-cli", "opencode"]);
  assert.ok((await rowOf(section, "Claude Code").innerText()).includes("Not installed"));
  assert.equal(await rowOf(section, "Claude Code").getByRole("button", { name: `Install release ${RELEASE}` }).count(), 1);
  const codex = await rowOf(section, "Codex").innerText();
  assert.ok(codex.includes("Not found") && codex.includes("Codex was not found: no codex executable on PATH."), codex);
  assert.ok((await rowOf(section, "Gemini CLI").innerText()).includes("Cannot read"));
  const other = await rowOf(section, "OpenCode").innerText();
  assert.ok(other.includes(`Release ${OLD}`) && other.includes("It is turned off in OpenCode.") && other.includes("Installed by Prism."), other);
  assert.equal(await rowOf(section, "OpenCode").getByRole("button", { name: `Align to release ${RELEASE}` }).count(), 1);
  const all = section.getByRole("button", { name: "Set up every harness" });
  assert.equal(await all.count(), 1);
  const [allBox, listBox] = [await all.boundingBox(), await section.locator("prism-row").last().boundingBox()];
  assert.ok(allBox.y >= listBox.y + listBox.height - 1, "Set up every harness sits below the rows");
  assert.ok(Math.abs(allBox.x + allBox.width - (listBox.x + listBox.width)) <= 2, "Set up every harness sits at the rows' end edge");
});

test("§12 Set up every harness waits for the confirmation outside the browser with every button disabled, then shows each result in its row", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  const hold = path.join(machine.parent, "answer-now");
  await machine.setDialog({ code: 0, hold });
  await machine.setState("claude", readmeInstall(OLD));
  const { page } = await opened(context, machine);
  const section = await harnessesSection(page);
  await section.getByRole("button", { name: "Set up every harness" }).click();
  await rowOf(section, "Claude Code").getByText(WAITING).waitFor();
  await rowOf(section, "Codex").getByText(WAITING).waitFor();
  await rowOf(section, "Antigravity").getByText(WAITING).waitFor();
  const buttons = section.getByRole("button");
  for (let index = 0; index < await buttons.count(); index += 1) assert.ok(await buttons.nth(index).isDisabled(), `button ${index} is disabled while the confirmation waits`);
  await writeFile(hold, "");
  const claudeDone = rowOf(section, "Claude Code").getByRole("status").filter({ hasText: `Claude Code now has the Prism plugin of release ${RELEASE}; start a new Claude Code session to use it.` });
  await claudeDone.waitFor();
  await rowOf(section, "Codex").getByRole("status").filter({ hasText: `Codex now has the Prism plugin of release ${RELEASE}` }).waitFor();
  await rowOf(section, "Antigravity").getByRole("status").filter({ hasText: `Antigravity now has the Prism plugin of release ${RELEASE}` }).waitFor();
  assert.equal(machine.dialogs().length, 1, "one confirmation covers every harness");
  assert.ok((await rowOf(section, "Claude Code").innerText()).includes(`Release ${RELEASE}`));
  assert.ok((await rowOf(section, "Antigravity").innerText()).includes(`Release ${RELEASE}`));
  assert.equal(await section.getByRole("button", { name: "Set up every harness" }).count(), 0, "the rows are drawn again from the answer's listing");
  assert.equal(await rowOf(section, "Claude Code").getByText(WAITING).count(), 0);
});

test("§12 a failed step shows as an alert in its row, and a cancelled confirmation shows above the rows and leaves the harness as it was", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context, { dialog: { code: 1 } });
  await machine.setState("claude", readmeInstall(OLD));
  const { page } = await opened(context, machine);
  const section = await harnessesSection(page);
  await rowOf(section, "Claude Code").getByRole("button", { name: `Align to release ${RELEASE}` }).click();
  const refusal = section.getByRole("alert").filter({ hasText: "You cancelled the change in the confirmation, so no harness changed." });
  await refusal.waitFor();
  const [alertBox, rowBox] = [await refusal.boundingBox(), await section.locator("prism-row").first().boundingBox()];
  assert.ok(alertBox.y + alertBox.height <= rowBox.y + 1, "a refusal shows above the rows");
  assert.equal(machine.state("claude").plugin.release, OLD);
  assert.ok((await rowOf(section, "Claude Code").innerText()).includes(`Release ${OLD}`));
  await machine.setDialog({ code: 0 });
  await machine.setPlans({ claude: { "plugin marketplace update prism --json": { code: 1, stdout: "", stderr: "error: the catalog could not be read" } } });
  await rowOf(section, "Claude Code").getByRole("button", { name: `Align to release ${RELEASE}` }).click();
  await rowOf(section, "Claude Code").getByRole("alert").filter({ hasText: "claude plugin marketplace update prism --json failed: error: the catalog could not be read" }).waitFor();
});

test("§12 §15 a tab that can only read says so, offers no change, and shows no advice", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  const { page } = await opened(context, machine, { writable: false, setup: { release: OLD, updatedFrom: null, dismissed: null, installed: {} } });
  assert.equal(await gearNamed(page, "Settings"), 1, "a tab that can only read shows no advice");
  const section = await harnessesSection(page);
  await section.getByRole("note").filter({ hasText: "This tab can only read." }).waitFor();
  assert.equal(await section.getByRole("button").count(), 0);
  assert.equal(await page.locator("prism-toast[shown]").count(), 0, "a tab that can only read shows no update toast");
});

test("§13 §15 after an update the Settings button advises updating the older plugins, with their releases in its tip and a short form in a narrow window", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  await machine.setState("codex", readmeInstall(RELEASE));
  const { page } = await opened(context, machine, { setup: { release: OLD, updatedFrom: null, dismissed: null, installed: {} } });
  assert.equal(await gearNamed(page, "Settings: Update Prism plugins"), 1);
  assert.ok(await shows(page, "Update Prism plugins"), "the caption shows beside the gear");
  await gear(page).hover();
  assert.equal(await tooltipReads(page, `Claude Code has release ${OLD}.`), `Claude Code has release ${OLD}.`, "the tip lists each advised harness, and not an aligned one");
  const narrow = await opened(context, machine, { setup: { release: OLD, updatedFrom: null, dismissed: null, installed: {} }, viewport: { width: 390, height: 844 } });
  assert.equal(await gearNamed(narrow.page, "Settings: Update Prism plugins"), 1, "the name stays whole in a narrow window");
  assert.ok(await shows(narrow.page, "Update plugins"), "a narrow window shows the short form");
  assert.equal(await shows(narrow.page, "Update Prism plugins"), false, "a narrow window hides the long form");
});

test("§14 §15 the advice opens Settings at Harnesses with its marker and line, and Not now hides it until another release", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  await machine.setState("codex", readmeInstall(OLD));
  const { page } = await opened(context, machine, { setup: { release: OLD, updatedFrom: null, dismissed: null, installed: {} } });
  assert.equal(await gearNamed(page, "Settings: Update Prism plugins"), 1);
  await gear(page).hover();
  const tip = `Claude Code has release ${OLD}. Codex has release ${OLD}.`;
  assert.equal(await tooltipReads(page, tip), tip);
  await gear(page).click();
  const section = harnessesRegion(page);
  await section.waitFor();
  assert.equal(await menuItem(page, "Harnesses").getByRole("img", { name: "Suggested change" }).count(), 1, "the advised menu item carries the marker");
  const line = section.getByText("Prism advises updating the plugins of Claude Code and Codex.");
  await line.waitFor();
  const notNow = section.getByRole("button", { name: "Not now" });
  await notNow.hover();
  assert.equal(await tooltipReads(page, NOT_NOW_TIP), NOT_NOW_TIP);
  await notNow.click();
  await line.waitFor({ state: "hidden" });
  assert.equal(await settingsDialog(page).getByRole("img", { name: "Suggested change" }).count(), 0);
  assert.equal(await gearNamed(page, "Settings"), 1, "the button is the plain gear again");
  assert.equal(await rowOf(section, "Claude Code").getByRole("button", { name: `Align to release ${RELEASE}` }).count(), 1, "Not now changes no harness, whose change the section still offers");
  await page.keyboard.press("Escape");
  await page.reload();
  await settle(page);
  await harnessesSection(page);
  assert.equal(await settingsDialog(page).getByText("Prism advises").count(), 0, "the dismissal holds after a reload");
  assert.equal(await gearNamed(page, "Settings"), 1);
});

test("§15 without an update a harness on another release is advised as aligning, and a change clears the advice", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  const { page } = await opened(context, machine, { viewport: { width: 390, height: 844 } });
  assert.equal(await gearNamed(page, "Settings: Align Prism plugins"), 1);
  assert.ok(await shows(page, "Align plugins"));
  await gear(page).click();
  const section = harnessesRegion(page);
  await section.waitFor();
  assert.ok(await section.isVisible(), "on a phone the advice opens the advised section, not the list of sections");
  await section.getByText("Prism advises aligning the plugin of Claude Code.").waitFor();
  await rowOf(section, "Claude Code").getByRole("button", { name: `Align to release ${RELEASE}` }).click();
  await rowOf(section, "Claude Code").getByRole("status").filter({ hasText: "Claude Code now has the Prism plugin" }).waitFor();
  assert.equal(await gearNamed(page, "Settings"), 1, "the read after the change clears the advice");
  assert.equal(await section.getByText("Prism advises").count(), 0);
});

test("§13 §15 every harness on this release gives the plain gear and no toast", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  const { page } = await opened(context, machine, { setup: { release: OLD, updatedFrom: null, dismissed: null, installed: {} } });
  await harnessesSection(page);
  await page.keyboard.press("Escape");
  assert.equal(await gearNamed(page, "Settings"), 1);
  const box = await gear(page).boundingBox();
  assert.ok(box.width <= box.height + 2, `the gear is icon-only: ${box.width} by ${box.height}`);
  await gear(page).hover();
  assert.equal(await tooltipReads(page, "Settings (Ctrl ,)"), "Settings (Ctrl ,)");
  assert.equal(await gear(page).locator("prism-badge").count(), 0);
  assert.equal(await page.locator("prism-toast[shown]").filter({ hasText: "Prism updated" }).count(), 0);
});

test("§13 §14 two pieces of advice count on the gear, list both in its tip, and open the first advised section in menu order", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  const { page } = await opened(context, machine, { setup: { release: OLD, updatedFrom: null, dismissed: null, installed: {} } });
  assert.equal(await gearNamed(page, "Settings: Update Prism plugins"), 1);
  await page.evaluate(async () => {
    const advice = await import("./views/settings-advice.js");
    advice.setAdvice("prism-runs", { caption: "Check runs", short: "Runs", lines: ["Prism's own runs need a look."], text: "Prism advises checking its own runs.", dismiss: { tip: "Hides this advice.", run: async () => { window.runsDismissed = true; } } });
  });
  assert.equal(await gearNamed(page, "Settings: 2 suggested changes"), 1);
  assert.ok(await shows(page, "2 suggested changes"));
  assert.equal((await gear(page).locator("prism-badge").innerText()).trim(), "2", "the count shows in a badge on the gear");
  await gear(page).hover();
  const tip = `Check runs: Prism's own runs need a look. Update Prism plugins: Claude Code has release ${OLD}.`;
  assert.equal(await tooltipReads(page, tip), tip, "the tip lists each piece in the order of the menu");
  await gear(page).click();
  await settingsDialog(page).getByRole("region", { name: "Prism's own runs" }).waitFor();
  assert.equal(await menuItem(page, "Prism's own runs").getByRole("img", { name: "Suggested change" }).count(), 1);
  assert.equal(await menuItem(page, "Harnesses").getByRole("img", { name: "Suggested change" }).count(), 1);
  const runs = settingsDialog(page).getByRole("region", { name: "Prism's own runs" });
  await runs.getByText("Prism advises checking its own runs.").waitFor();
  await runs.getByRole("button", { name: "Not now" }).click();
  assert.equal(await page.evaluate(() => window.runsDismissed), true, "Not now runs the piece's dismissal");
  assert.equal(await gearNamed(page, "Settings: Update Prism plugins"), 1, "a dismissed piece leaves the other");
  await page.evaluate(async () => {
    const advice = await import("./views/settings-advice.js");
    advice.setAdvice("prism-runs", { caption: "Check runs", short: "Runs", lines: ["One line."], text: "Advice that cannot be dismissed.", dismiss: { tip: "Hides this advice.", run: async () => { throw new Error("The store could not record it."); } } });
  });
  assert.equal(await gearNamed(page, "Settings: 2 suggested changes"), 1);
  await runs.getByRole("button", { name: "Not now" }).click();
  await page.locator("prism-toast[shown]").filter({ hasText: "The store could not record it." }).waitFor();
  assert.equal(await page.locator("prism-toast[shown]").getAttribute("tone"), "danger");
  assert.equal(await runs.getByText("Advice that cannot be dismissed.").count(), 1, "a failed dismissal keeps the advice");
  await page.evaluate(async () => (await import("./views/settings-advice.js")).clearAdvice("prism-runs"));
  assert.equal(await gearNamed(page, "Settings: Update Prism plugins"), 1);
  assert.equal(await menuItem(page, "Prism's own runs").getByRole("img", { name: "Suggested change" }).count(), 0);
});

test("§16 after an update the page shows one toast whose action opens Settings at Harnesses", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  const { page } = await opened(context, machine, { setup: { release: OLD, updatedFrom: null, dismissed: null, installed: {} } });
  const toast = page.locator("prism-toast[shown]").filter({ hasText: `Prism updated to release ${RELEASE}` });
  await toast.waitFor();
  assert.equal(await toast.getAttribute("tone"), "info");
  await toast.getByRole("button", { name: "Update plugins" }).click();
  await harnessesRegion(page).waitFor();
  assert.equal(await page.locator("prism-toast[shown]").count(), 0, "the action hides the toast");
  await page.keyboard.press("Escape");
  await page.reload();
  await settle(page);
  assert.equal(await gearNamed(page, "Settings: Update Prism plugins"), 1, "the advice stays after a reload");
  await harnessesSection(page);
  assert.equal(await page.locator("prism-toast[shown]").filter({ hasText: "Prism updated" }).count(), 0, "this browser saw the toast of this release once");
});

test("§16 where the browser's storage cannot be used the toast still shows, once while the page stays loaded", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  const folder = await stateFolder(context);
  await seedSetup(folder, { release: OLD, updatedFrom: null, dismissed: null, installed: {} });
  const discovery = await startApp(folder, machine.env);
  const browser = await launch(context);
  const blocked = await browser.newContext();
  await blocked.addInitScript(() => {
    const refuse = () => { throw new DOMException("The storage is blocked.", "SecurityError"); };
    for (const name of ["localStorage", "sessionStorage"]) Object.defineProperty(window, name, { configurable: true, get: refuse });
  });
  const page = await blocked.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.goto(`${pageUrl(discovery)}#write=${encodeURIComponent(await writeSession(discovery))}`);
  await settle(page);
  const toast = page.locator("prism-toast[shown]").filter({ hasText: `Prism updated to release ${RELEASE}` });
  await toast.waitFor();
  await toast.getByRole("button", { name: "Update plugins" }).click();
  const section = harnessesRegion(page);
  await section.waitFor();
  await rowOf(section, "Claude Code").getByRole("button", { name: `Align to release ${RELEASE}` }).waitFor();
  await machine.setDialog({ code: 1 });
  await rowOf(section, "Claude Code").getByRole("button", { name: `Align to release ${RELEASE}` }).click();
  await section.getByRole("alert").filter({ hasText: "You cancelled the change" }).waitFor();
  assert.equal(await page.locator("prism-toast[shown]").filter({ hasText: "Prism updated" }).count(), 0, "a read after a change brings no second toast");
  assert.equal(await gearNamed(page, "Settings: Update Prism plugins"), 1, "the page works without its storage");
  assert.deepEqual(page.errors, []);
});

test("§16 without an update no toast shows, and a dismissed advice shows none after a reload", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  const { page } = await opened(context, machine);
  assert.equal(await gearNamed(page, "Settings: Align Prism plugins"), 1);
  assert.equal(await page.locator("prism-toast[shown]").filter({ hasText: "Prism updated" }).count(), 0, "no update, no toast");
  const updated = await harnessMachine(context);
  await updated.setState("claude", readmeInstall(OLD));
  const second = await opened(context, updated, { setup: { release: RELEASE, updatedFrom: OLD, dismissed: RELEASE, installed: {} } });
  await harnessesSection(second.page);
  assert.equal(await gearNamed(second.page, "Settings"), 1);
  assert.equal(await second.page.locator("prism-toast[shown]").filter({ hasText: "Prism updated" }).count(), 0, "a dismissed advice brings no toast");
});
