// A real Claude Code or Codex stays off PATH, since Prism launches a session by itself for each format migration run of a demo project.
import "../../../hostless-path.mjs";
// Mockups for "Show the newer release and update from Settings": the demo review app with the proposed Prism release region drawn into Settings.
// Scenes: release-advice, the status bar's Settings button advising Update Prism; release-offer, the region offering Update every harness, opened by that advice; release-result, the rows after
// an update that left one harness failed with Retry; release-desktop, the reason and the numbered steps that update the desktop app; and
// release-setting, the Release updates row of Personal.
// Each scene is drawn at 1440 pixels in light and dark and at 390 pixels in light, as <scene>-<width>-<theme>.png in the output folder.
// The page's harness routes are answered in the browser, so no harness program runs and no harness changes.
// The proposed markup composes kit elements and the review app's existing classes only, and adds no stylesheet.
// Usage: node scripts/review-demo/mockups/release-updates/mock.mjs <output folder> [--scale 1|2]
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ROOT } from "../../project.mjs";
import { CHROMIUM_OPTIONS, loadPlaywright } from "../../layout-audit.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { scale: { type: "string", default: "2" } } });
const out = path.resolve(positionals[0] ?? "");
if (!positionals[0]) {
  process.stderr.write("Usage: node scripts/review-demo/mockups/release-updates/mock.mjs <output folder> [--scale 1|2]\n");
  process.exit(2);
}

const RUNS = "0.43.0";
const NEXT = "0.44.0";
const PREVIEW = "0.44.0-pr.12.1";
const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

// The harness list as the page reads it today; the third harness stands for any harness beyond Claude Code and Codex.
const harness = (id, name, state, release) => ({
  id, name, folder: `/Users/you/.${id === "claude-code" ? "claude" : id}`, state, installedByPrism: false, reason: null,
  plugin: release ? { release, enabled: true } : null, change: null
});
const OFFER_LISTING = { release: RUNS, updatedFrom: null, offer: false, harnesses: [harness("claude-code", "Claude Code", "aligned", RUNS), harness("codex", "Codex", "aligned", RUNS), harness("another", "Another harness", "aligned", RUNS)] };

// The Prism release region: a region panel above the harness rows, its lines, and Update every harness or the reason with its numbered steps.
function releaseRegion({ runs, newer = null, button = null, reason = null, steps = [] }) {
  const lines = [`This app runs release ${runs}.`, newer ? `Release ${newer} is available.` : null, reason].filter(Boolean).map((line) => `<p>${esc(line)}</p>`).join("");
  const list = steps.length ? `<div class="workspace-add-steps"><ol>${steps.map((step) => `<li>${esc(step)}</li>`).join("")}</ol></div>` : "";
  const footer = button ? `<prism-button slot="footer" ${button.primary ? 'variant="primary" ' : ""}size="sm" text="${esc(button.text)}"></prism-button>` : "";
  return `<div class="settings-notes"><prism-panel class="view-section" variant="card" level="4" region heading="Prism release">${lines}${list}${footer}</prism-panel></div>`;
}

// A harness row in the markup that views/harnesses.ts draws, with a mark, notes, and an action.
function row({ id, name, folder, mark, tone, notes = [], error = null, result = null, action = null }) {
  const detail = [
    result ? `<span class="harness-result" role="status"><span class="harness-result-glyph"><prism-icon name="check-circle" size="sm" tone="ok" aria-hidden="true"></prism-icon></span><span>${esc(result)}</span></span>` : "",
    error ? `<span class="harness-error" role="alert">${esc(error)}</span>` : "",
    ...notes.map((note) => `<span class="harness-note">${esc(note)}</span>`)
  ].join("");
  return `<prism-row icon="agent" tone="${action ? "accent" : "neutral"}" wrap stack data-harness="${esc(id)}">${esc(name)}
    <span slot="description"><code>${esc(folder)}</code></span>
    ${detail ? `<span slot="detail">${detail}</span>` : ""}
    <prism-badge slot="kind" variant="status" tone="${tone}">${esc(mark)}</prism-badge>${action ? `<prism-button slot="action" size="sm" text="${esc(action)}"></prism-button>` : ""}
  </prism-row>`;
}
const rows = (list) => `<div class="prism-rows harnesses-list" role="list">${list.map(row).join("")}</div>`;

const OFFER = releaseRegion({ runs: RUNS, newer: NEXT, button: { text: "Update every harness", primary: true } });

const RESULT = releaseRegion({ runs: NEXT, button: { text: `Go back to release ${RUNS}` } }) + rows([
  { id: "claude-code", name: "Claude Code", folder: "/Users/you/.claude", mark: "Update failed", tone: "danger", error: "Error: the marketplace cannot be added", action: "Retry" },
  { id: "codex", name: "Codex", folder: "/Users/you/.codex", mark: `Release ${NEXT}`, tone: "success", result: `Codex now has the Prism plugin of release ${NEXT}.`, notes: ["Trust Prism's hooks again through /hooks in Codex.", "Start a new Codex session to load the newer skills."] },
  { id: "another", name: "Another harness", folder: "/Users/you/.another", mark: `Release ${PREVIEW}`, tone: "warning", notes: [`Another harness has the Prism preview ${PREVIEW}, which Prism leaves unchanged.`] }
]);

// The desktop app guide's steps for a Linux x64 server, as the contract gives them.
const DESKTOP = releaseRegion({
  runs: RUNS,
  newer: NEXT,
  reason: `The Prism desktop app started your personal Prism server, so update the desktop app to release ${NEXT} with these steps; it then offers to align your plugins.`,
  steps: [
    `In your checkout of Prism, run git fetch --tags and git checkout v${NEXT}.`,
    "Build the desktop app there with npm ci --prefix scripts/native-build --ignore-scripts, npm ci --prefix src/native-runtime --ignore-scripts, npm ci --prefix desktop --ignore-scripts, npm run build:native, and npm run build:desktop.",
    "Let your launched sessions end, then choose Quit Prism in the tray item.",
    `Install the new build with sudo apt-get install --reinstall ./dist/desktop/Prism-${NEXT}-linux-x64.deb.`,
    "Open Prism from your applications menu, or run prism-desktop."
  ]
});

// The Release updates row of Personal, in the markup of the other personal settings, at the default a computer gets.
const SETTING_ROW = `<div class="settings-row">
  <div><strong>Release updates</strong><span class="settings-hint">Whether Prism installs newer releases on its own, only tells you, or does neither.</span><span class="settings-source" data-source="releaseUpdates"><prism-badge variant="status" tone="neutral">Default</prism-badge></span></div>
  <prism-segmented label="Release updates" data-setting="releaseUpdates" value="tell-me">
    <span value="automatic">Automatic</span>
    <span value="tell-me">Tell me</span>
    <span value="off">Off</span>
  </prism-segmented>
</div>`;

async function openSection(page, name) {
  await page.click("#settings-button");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.waitFor();
  const item = dialog.getByRole("treeitem", { name });
  // A phone window shows one section at a time, so All settings leads back to the list first.
  if (!await item.isVisible()) await page.click("#settings-back");
  await item.click();
  return dialog;
}

// The Settings button advises the update as settings-advice.js draws any advice; the section's own advice line is left out, since the region says it.
async function advise(page) {
  await page.evaluate(async ({ next }) => {
    const advice = await import(new URL("views/settings-advice.js", document.querySelector('script[src$="review.js"]').src).href);
    advice.setAdvice("harnesses", { caption: "Update Prism", short: "Update Prism", lines: [`Release ${next} is available.`], text: `Prism advises updating to release ${next}.`, dismiss: { tip: "", run: () => {} } });
  }, { next: NEXT });
  await page.locator('#settings-button[caption="Update Prism"]').waitFor({ timeout: 5000 });
}

async function harnesses(page, { region, replaceRows = false, advised = false }) {
  if (advised) await advise(page);
  const dialog = await openSection(page, "Harnesses");
  const section = dialog.getByRole("region", { name: "Harnesses" });
  await section.locator("prism-row").first().waitFor({ timeout: 10000 });
  await page.evaluate(({ region, replaceRows }) => {
    const list = document.getElementById("settings-harnesses-list");
    if (replaceRows) list.innerHTML = region;
    else list.insertAdjacentHTML("afterbegin", region);
    for (const line of document.querySelectorAll('[data-section="harnesses"] [data-settings-advice]')) line.remove();
  }, { region, replaceRows });
}

const SCENES = {
  "release-advice": advise,
  "release-offer": (page) => harnesses(page, { region: OFFER, advised: true }),
  "release-result": (page) => harnesses(page, { region: RESULT, replaceRows: true }),
  "release-desktop": (page) => harnesses(page, { region: DESKTOP }),
  "release-setting": async (page) => {
    const dialog = await openSection(page, "Personal");
    await dialog.getByRole("region", { name: "Personal settings" }).locator("prism-segmented").first().waitFor();
    await page.evaluate((html) => document.querySelector('[data-section="personal"]').insertAdjacentHTML("beforeend", html), SETTING_ROW);
  }
};

const playwright = loadPlaywright();
if (!playwright) {
  process.stderr.write("mock: Playwright is not installed.\n");
  process.exit(2);
}
await mkdir(out, { recursive: true });
const parent = await mkdtemp(path.join(os.tmpdir(), "prism-release-mock-"));
const appDirectory = path.join(parent, "app");
await mkdir(appDirectory, { mode: 0o700 });
const browser = await playwright.chromium.launch(CHROMIUM_OPTIONS);
let held = null;
try {
  const projectRoot = path.join(parent, "demo");
  execFileSync(process.execPath, [path.join(ROOT, "scripts/review-demo/seed.mjs"), projectRoot], { stdio: "ignore" });
  const { startStandaloneReview } = await import(pathToFileURL(path.join(ROOT, "dist/server/review/review-server-pool.mjs")).href);
  const env = { ...process.env, PRISM_REVIEW_APP_DIR: appDirectory, PLUGIN_DATA: path.join(parent, "demo-data") };
  delete env.PRISM_REVIEW_APP;
  const review = await startStandaloneReview({ projectRoot, env, openBrowser: async () => false });
  held = review.held;
  const base = new URL(review.url);
  base.search = "";
  for (const [width, theme] of [[1440, "light"], [1440, "dark"], [390, "light"]]) {
    const stored = await fetch(new URL("api/preferences", base), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ theme, density: "compact" }) });
    if (!stored.ok) throw new Error(`The review app did not store the ${theme} theme (${stored.status}).`);
    for (const [scene, draw] of Object.entries(SCENES)) {
      const phone = width < 720;
      const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: Number(values.scale), colorScheme: theme, reducedMotion: "reduce", isMobile: phone, hasTouch: phone });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(() => sessionStorage.setItem("prism-write-session", "release-mock"));
      const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      await page.route("**/api/harnesses", (route) => json(route, OFFER_LISTING));
      const url = new URL("review", base);
      url.searchParams.set("artifact", "roadmap");
      await page.goto(url.href);
      await page.waitForSelector('#artifact[aria-busy="false"]', { timeout: 15000 });
      const readOnly = page.locator("#read-only:not([hidden])").getByRole("button", { name: "Dismiss" });
      if (await readOnly.count()) await readOnly.click();
      await draw(page);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(900);
      const file = `${scene}-${width}-${theme}.png`;
      await page.screenshot({ path: path.join(out, file), animations: "disabled" });
      process.stdout.write(`${file}${errors.length ? `  (page errors: ${errors.join("; ")})` : ""}\n`);
      await context.close();
    }
  }
} finally {
  await browser.close();
  await held?.close?.();
  try {
    const discovery = JSON.parse(await readFile(path.join(appDirectory, "review-app.json"), "utf8"));
    process.kill(discovery.pid);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try { process.kill(discovery.pid, 0); } catch { break; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } catch {
  }
  await rm(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
