import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { launch, openPage, settle, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { POSIX, RELEASE, harnessMachine, pageUrl, readmeInstall, writeSession } from "./fixtures/harness-tools.mjs";
import { nextRelease, published, releaseSource } from "./fixtures/release-source.mjs";
import { settled } from "./fixtures/wait.mjs";

// Settings > Harnesses shows the release this app runs and a newer one, offers Update every harness where the person's own server can
// update, shows each harness's result with the steps left to the person and Retry for a failed one, says why it offers no Update
// elsewhere, and the Settings button advises the update; Settings > Personal holds the release updates setting.
// Contract: the keep-sessions-current scope, clauses 26 to 29.

const skip = noBrowser || (POSIX ? false : "the stub harnesses and dialogs are POSIX scripts");
const NEXT = nextRelease(RELEASE);
const WAITING = "Waiting for your confirmation outside the browser…";
const DESKTOP = `The Prism desktop app started your personal Prism server, so update the desktop app to release ${NEXT}; it then offers to align your plugins.`;

async function opened(context, machine, { env = {}, answer = published(NEXT) } = {}) {
  const source = await releaseSource(context, answer);
  const folder = await stateFolder(context);
  const discovery = await startApp(folder, { ...machine.env, ...source.env, ...env });
  const url = `${pageUrl(discovery)}#write=${encodeURIComponent(await writeSession(discovery))}`;
  const browser = await launch(context);
  const page = await openPage(browser, url);
  await settle(page);
  return { page, discovery, folder, source };
}

const gear = (page) => page.locator("#statusbar #settings-button");
const settingsDialog = (page) => page.getByRole("dialog", { name: "Settings" });
const releaseRegion = (page) => settingsDialog(page).getByRole("region", { name: "Prism release" });

async function harnessesSection(page) {
  await gear(page).click();
  await settingsDialog(page).waitFor();
  await settingsDialog(page).getByRole("treeitem", { name: "Harnesses" }).click();
  await settle(page);
  const region = releaseRegion(page);
  await region.waitFor();
  return region;
}

test("26 Harnesses shows the release this app runs and the newer one, with Update every harness", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  const { page } = await opened(context, machine);
  const region = await harnessesSection(page);
  const text = await region.innerText();
  assert.ok(text.includes(`This app runs release ${RELEASE}.`), text);
  assert.ok(text.includes(`Release ${NEXT} is available.`), text);
  assert.equal(await region.getByRole("button", { name: "Update every harness" }).count(), 1);
  assert.deepEqual(page.errors, []);
});

test("27 the Settings button advises the update and opens Harnesses", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  const { page } = await opened(context, machine);
  const advice = page.locator("#statusbar").getByRole("button", { name: "Update Prism", exact: true });
  assert.equal(await settled(() => advice.count(), 1), 1);
  await advice.click();
  await releaseRegion(page).waitFor();
  assert.ok(await releaseRegion(page).isVisible());
});

test("28 Update waits for the confirmation, then shows each harness's result, the steps left, and Retry for a failure", { skip, timeout: 180000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  await machine.setState("codex", readmeInstall(RELEASE));
  const hold = path.join(machine.parent, "answer-dialog");
  await machine.setDialog({ code: 0, hold });
  const { folder, page } = await opened(context, machine);
  await machine.setPlans({ claude: { [`plugin marketplace add ${path.join(folder.directory, "harness-catalog", "claude-code")} --json`]: { code: 1, stderr: "Error: the marketplace cannot be added" } } });
  const region = await harnessesSection(page);
  await region.getByRole("button", { name: "Update every harness" }).click();
  assert.ok(await settled(async () => (await region.innerText()).includes(WAITING)), "it says it waits for the confirmation");
  await writeFile(hold, "answer");
  const section = settingsDialog(page).getByRole("region", { name: "Harnesses" });
  const codexRow = section.locator("prism-row").filter({ hasText: "Codex" });
  assert.ok(await settled(async () => (await codexRow.innerText()).includes("Start a new Codex session to load the newer skills.")), await codexRow.innerText());
  assert.ok((await codexRow.innerText()).includes("Trust Prism's hooks again through /hooks in Codex."));
  const claudeRow = section.locator("prism-row").filter({ hasText: "Claude Code" });
  const claudeText = await claudeRow.innerText();
  assert.ok(claudeText.includes("Update failed"), claudeText);
  assert.ok(claudeText.includes("the marketplace cannot be added"), claudeText);
  assert.equal(await claudeRow.getByRole("button", { name: "Retry" }).count(), 1);
  await machine.setPlans({});
  await machine.setDialog({ code: 0 });
  await claudeRow.getByRole("button", { name: "Retry" }).click();
  assert.ok(await settled(async () => (await claudeRow.innerText()).includes("Start a new Claude Code session to load the newer skills.")), await claudeRow.innerText());
  assert.equal(machine.state("claude").plugin.release, NEXT);
  assert.deepEqual(page.errors, []);
});

test("29 a server the desktop app started shows why it offers no Update, and Personal holds the release updates setting", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  const { page } = await opened(context, machine, { env: { PRISM_STARTED_BY: "desktop" } });
  const region = await harnessesSection(page);
  assert.ok((await region.innerText()).includes(DESKTOP), await region.innerText());
  assert.equal(await region.getByRole("button", { name: "Update every harness" }).count(), 0);
  await settingsDialog(page).getByRole("treeitem", { name: "Personal" }).click();
  const setting = settingsDialog(page).locator('prism-segmented[label="Release updates"]');
  await setting.waitFor();
  assert.deepEqual((await setting.locator("span[value]").allInnerTexts()).map((text) => text.trim()), ["Automatic", "Tell me", "Off"]);
});
