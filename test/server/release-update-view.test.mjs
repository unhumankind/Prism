import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { launch, openPage, settle, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { POSIX, RELEASE, harnessMachine, pageUrl, readmeInstall, writeSession } from "./fixtures/harness-tools.mjs";
import { nextRelease, published, readUpdate, releaseSource, writeUpdate } from "./fixtures/release-source.mjs";
import { settled } from "./fixtures/wait.mjs";

// Settings > Harnesses shows the release this app runs and a newer one, offers Update every harness where the person's own server can
// update, shows each harness's result with the steps left to the person and Retry for a failed one, also after the server moved, says
// why it offers no Update elsewhere, with the steps that update the desktop app on its server, and the Settings button advises the
// update; Settings > Personal holds the release updates setting.
// Contract: the keep-sessions-current scope, clauses 26 to 29.

const skip = noBrowser || (POSIX ? false : "the stub harnesses and dialogs are POSIX scripts");
const NEXT = nextRelease(RELEASE);
const WAITING = "Waiting for your confirmation outside the browser…";
const DESKTOP = `The Prism desktop app started your personal Prism server, so update the desktop app to release ${NEXT} with these steps; it then offers to align your plugins.`;
const FAILURE = "Error: the marketplace cannot be added";

// The build and install steps of the desktop app guide for the platform of the server, as clause 14 fixes them.
function desktopSteps(release) {
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const mac = process.platform === "darwin";
  const windows = process.platform === "win32";
  return [
    `In your checkout of Prism, run git fetch --tags and git checkout prism--v${release}.`,
    "Build the desktop app there with npm ci --prefix scripts/native-build --ignore-scripts, npm ci --prefix src/native-runtime --ignore-scripts, npm ci --prefix desktop --ignore-scripts, npm run build:native, and npm run build:desktop.",
    `Let your launched sessions end, then choose Quit Prism in the ${mac ? "menu bar item" : "tray item"}.`,
    mac ? `Open dist/desktop/Prism-${release}-darwin-${arch}.dmg and drag Prism to Applications over the old app.`
      : windows ? `Run dist\\desktop\\Prism-${release}-win32-x64.exe.`
      : `Install the new build with sudo apt-get install --reinstall ./dist/desktop/Prism-${release}-linux-${arch}.deb.`,
    mac ? "Open Prism from Applications." : windows ? "Open Prism from the Start menu." : "Open Prism from your applications menu, or run prism-desktop."
  ];
}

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

test("28 after the server moved to the newer release, a harness the update left failed shows its failure and Retry", { skip, timeout: 180000 }, async (context) => {
  const machine = await harnessMachine(context);
  const previous = "0.0.1";
  await machine.setState("claude", readmeInstall(previous));
  await machine.setState("codex", readmeInstall(RELEASE));
  const source = await releaseSource(context, published(RELEASE));
  const folder = await stateFolder(context);
  await writeUpdate(folder.directory, { schemaVersion: 1, from: previous, to: RELEASE, fromStoreFormat: 1, harnesses: ["codex"], failed: { "claude-code": FAILURE }, at: "2026-12-08T10:00:00.000Z", declined: null });
  const discovery = await startApp(folder, { ...machine.env, ...source.env });
  const browser = await launch(context);
  const page = await openPage(browser, `${pageUrl(discovery)}#write=${encodeURIComponent(await writeSession(discovery))}`);
  await settle(page);
  const region = await harnessesSection(page);
  assert.equal(await region.getByRole("button", { name: "Update every harness" }).count(), 0, "no newer release, only the retry");
  const section = settingsDialog(page).getByRole("region", { name: "Harnesses" });
  const claudeRow = section.locator("prism-row").filter({ hasText: "Claude Code" });
  assert.ok(await settled(async () => (await claudeRow.innerText()).includes("Update failed")), await claudeRow.innerText());
  assert.ok((await claudeRow.innerText()).includes(FAILURE), await claudeRow.innerText());
  await claudeRow.getByRole("button", { name: "Retry" }).click();
  assert.ok(await settled(async () => (await claudeRow.innerText()).includes("Start a new Claude Code session to load the newer skills.")), await claudeRow.innerText());
  assert.equal(machine.state("claude").plugin.release, RELEASE);
  assert.equal(machine.dialogs().length, 1);
  assert.deepEqual((await readUpdate(folder.directory)).harnesses, ["codex", "claude-code"]);
  assert.deepEqual(page.errors, []);
});

test("29 a server the desktop app started shows why it offers no Update with the steps that update the desktop app, and Personal holds the release updates setting", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  const { page } = await opened(context, machine, { env: { PRISM_STARTED_BY: "desktop" } });
  const region = await harnessesSection(page);
  const text = await region.innerText();
  for (const line of [DESKTOP, ...desktopSteps(NEXT)]) assert.ok(text.includes(line), `${line} in ${text}`);
  assert.equal(await region.getByRole("button", { name: "Update every harness" }).count(), 0);
  await settingsDialog(page).getByRole("treeitem", { name: "Personal" }).click();
  const setting = settingsDialog(page).locator('prism-segmented[label="Release updates"]');
  await setting.waitFor();
  assert.deepEqual((await setting.locator("span[value]").allInnerTexts()).map((text) => text.trim()), ["Automatic", "Tell me", "Off"]);
});
