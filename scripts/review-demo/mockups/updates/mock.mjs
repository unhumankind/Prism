// A real Claude Code or Codex stays off PATH, since Prism launches a session by itself for each format migration run of a demo project.
import "../../../hostless-path.mjs";
// Mockups for the section Updates of Settings: the demo review app with the proposed section drawn before About Prism.
// Each state in STATES is what GET api/updates would answer, with null where it has nothing, and page() draws it. Each is
// drawn at 1440 pixels in light and dark and at 390 pixels in light, as updates-<state>-<width>-<theme>.png in the output folder.
// The page's harness route is answered in the browser, so no harness program runs and no harness changes.
// The proposed markup composes kit elements and the review app's existing classes only, and adds no stylesheet.
// Usage: node scripts/review-demo/mockups/updates/mock.mjs <output folder> [--scale 1|2] [--states a,b]
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ROOT } from "../../project.mjs";
import { CHROMIUM_OPTIONS, loadPlaywright } from "../../layout-audit.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { scale: { type: "string", default: "2" }, states: { type: "string" } } });
if (!positionals[0]) {
  process.stderr.write("Usage: node scripts/review-demo/mockups/updates/mock.mjs <output folder> [--scale 1|2] [--states a,b]\n");
  process.exit(2);
}
const out = path.resolve(positionals[0]);

const OLDER = "0.51.0";
const RUNS = "0.52.0";
const NEXT = "0.53.0";
const GUIDE = `https://github.com/unhumankind/Prism/blob/v${NEXT}/docs/user-guide/desktop-app.md`;

const listing = (fields) => ({ release: RUNS, setting: "tell-me", failure: null, newer: null, activity: null, back: null, allowed: true, harnesses: [], ...fields });
const offer = { release: NEXT, offered: true, reason: null, steps: [] };
const back = (release) => ({ release, offered: true, reason: null });

const STATES = {
  "up-to-date": listing({}),
  available: listing({ newer: offer, back: back(OLDER) }),
  updating: listing({ newer: offer, back: back(OLDER), activity: { state: "installing", release: NEXT } }),
  "update-failed": listing({ newer: offer, back: back(OLDER), failure: `Prism could not install release ${NEXT}: the download stopped before it was complete.` }),
  "after-update": listing({ release: NEXT, back: back(RUNS) }),
  "plugin-attention": listing({
    release: NEXT,
    back: back(RUNS),
    harnesses: [
      { id: "codex", name: "Codex", release: RUNS, attention: { reason: "Prism tried three times to update it, and Codex did not finish.", steps: [], retry: true } },
      { id: "antigravity", name: "Antigravity", release: OLDER, attention: { reason: "Prism cannot start Antigravity on this computer to update it.", steps: [`Install release ${NEXT} of the Prism plugin in Antigravity.`, "Start a new Antigravity session."], retry: false } }
    ]
  }),
  // The person pressed Update and has not answered the native question yet, and Codex still has the plugin of an earlier release.
  "ask-to-align": listing({ newer: offer, back: back(OLDER), allowed: null, activity: { state: "asking", release: NEXT }, harnesses: [{ id: "codex", name: "Codex", release: OLDER, attention: null }] }),
  "desktop-too-old": listing({
    back: back(OLDER),
    newer: {
      release: NEXT,
      offered: false,
      reason: `Prism ${NEXT} needs a newer version of the Prism desktop app.`,
      steps: ["Quit Prism.", `Install the desktop app of release ${NEXT} as ${GUIDE} describes.`, "Open Prism."]
    }
  })
};

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const linked = (text) => esc(text).replace(/https:\/\/\S+/g, (url) => `<a href="${url}">${url}</a>`);
const stepList = (steps) => steps.length ? `<div class="workspace-add-steps"><ol>${steps.map((step) => `<li>${linked(step)}</li>`).join("")}</ol></div>` : "";

// The one version, what is new, and the one Update button beside it.
function version({ release, newer, activity, failure }) {
  const status = activity ? `<p class="harness-result"><span class="harness-result-glyph"><prism-spinner label="Updating"></prism-spinner></span><span>Updating to Prism ${esc(activity.release)}…</span></p>`
    : !newer ? "<p>This is the newest release.</p>"
      : `<p>${esc(newer.offered ? `Prism ${newer.release} is available.` : newer.reason)}</p>${stepList(newer.steps)}`;
  const update = newer?.offered && !activity ? '<prism-button slot="tools" variant="primary" text="Update"></prism-button>' : "";
  const problem = failure ? `<prism-banner tone="danger" heading="The update did not finish">${esc(failure)} You still have Prism ${esc(release)}. Press Update to try again.</prism-banner>` : "";
  const question = activity?.state === "asking" ? `<prism-banner tone="info" heading="Answer the question outside the browser">Prism opened a window that asks whether it may keep its plugins in your coding tools at its own release. The update goes on whatever you answer, and you can change the answer below.</prism-banner>` : "";
  return `<div class="settings-notes"><prism-panel variant="card" level="4" region heading="Prism ${esc(release)}">${status}${update}</prism-panel>${problem}${question}</div>`;
}

const settingsRow = (name, hint, control) => `<div class="settings-row"><div><strong>${esc(name)}</strong><span class="settings-hint">${esc(hint)}</span></div>${control}</div>`;
const segmented = (label, value, choices, disabled) => `<prism-segmented label="${esc(label)}" value="${value}"${disabled ? " disabled" : ""}>${choices.map(([key, text]) => `<span value="${key}">${text}</span>`).join("")}</prism-segmented>`;

function harnessRow({ id, name, release, attention }, server, busy) {
  const button = attention ? (attention.retry ? "Retry" : null) : "Align";
  const detail = [
    `<span class="harness-note">Its Prism plugin has release ${esc(release)}, and Prism has ${esc(server)}. It keeps working.</span>`,
    attention ? `<span class="harness-error">${esc(attention.reason)}</span>${stepList(attention.steps)}` : ""
  ].join("");
  return `<prism-row icon="agent" tone="${button ? "accent" : "neutral"}" wrap stack data-harness="${esc(id)}">${esc(name)}
    <span slot="detail">${detail}</span>
    ${button ? `<prism-button slot="action" size="sm" text="${button}"${busy ? " disabled" : ""}></prism-button>` : ""}
  </prism-row>`;
}

function page(state) {
  const { release, setting, back: earlier, allowed, harnesses, activity } = state;
  const goBack = earlier ? settingsRow("Earlier release", `Your records stay as they are. Prism then stays on ${earlier.release} until you press Update or a release newer than ${release} is installed.`, `<prism-button size="sm" text="Go back to Prism ${esc(earlier.release)}"${activity ? " disabled" : ""}></prism-button>`) : "";
  const updates = settingsRow("Release updates", "Automatic installs each new release for you. Tell me shows it here first. Off does not look for new releases.", segmented("Release updates", setting, [["automatic", "Automatic"], ["tell-me", "Tell me"], ["off", "Off"]]));
  const plugins = settingsRow("Keep plugins at Prism's release", "Prism has a plugin in each of your coding tools. When this is on, Prism updates them with itself and does not ask each time.", segmented("Keep plugins at Prism's release", allowed ? "on" : "off", [["on", "On"], ["off", "Off"]]));
  const rows = harnesses.length ? `<div class="prism-rows harnesses-list" role="list">${harnesses.map((harness) => harnessRow(harness, release, Boolean(activity))).join("")}</div>` : "";
  return `<h3 id="settings-updates">Updates</h3>${version(state)}${goBack}${updates}${plugins}${rows}`;
}

// The section and its menu item, placed before About Prism; choosing the item shows the section as the page shows any other.
async function draw(shown, state) {
  await shown.evaluate(async ({ html, advised }) => {
    document.querySelector('#settings-sections prism-tree-item[value="about"]').insertAdjacentHTML("beforebegin", '<prism-tree-item value="updates" label="Updates"><prism-icon slot="start" name="sync" size="sm"></prism-icon></prism-tree-item>');
    document.querySelector('.settings-section[data-section="about"]').insertAdjacentHTML("beforebegin", `<section class="settings-section" data-section="updates" aria-labelledby="settings-updates" hidden>${html}</section>`);
    if (!advised) return;
    const advice = await import(new URL("views/settings-advice.js", document.querySelector('script[src$="review.js"]').src).href);
    advice.setAdvice("updates", { caption: "Update Prism", short: "Update Prism", lines: [advised], text: advised, dismiss: { tip: "", run: () => {} } });
    // The section itself says that the release is available, so it draws no advice line.
    document.querySelector('[data-section="updates"] [data-settings-advice]').remove();
  }, { html: page(state), advised: state.newer?.offered && !state.activity ? `Prism ${state.newer.release} is available.` : null });
  await shown.click("#settings-button");
  const dialog = shown.getByRole("dialog", { name: "Settings" });
  await dialog.waitFor();
  // Without advice, a phone window opens on the list of sections; with it, the button opened this section already.
  const item = dialog.getByRole("treeitem", { name: "Updates" });
  const section = dialog.getByRole("region", { name: "Updates", exact: true });
  if (!await section.isVisible()) await item.click();
  await section.waitFor();
}

/** Waits for the page's fonts, its finite animations, and two drawn frames. */
const settle = (shown) => shown.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity).map((animation) => animation.finished.catch(() => {})));
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

const states = values.states ? values.states.split(",") : Object.keys(STATES);
const unknown = states.filter((state) => !Object.hasOwn(STATES, state));
if (unknown.length) {
  process.stderr.write(`mock: unknown state ${unknown.join(", ")}\n`);
  process.exit(2);
}
const playwright = loadPlaywright();
if (!playwright) {
  process.stderr.write("mock: Playwright is not installed.\n");
  process.exit(2);
}
await mkdir(out, { recursive: true });
const parent = await mkdtemp(path.join(os.tmpdir(), "prism-updates-mock-"));
const appDirectory = path.join(parent, "app");
await mkdir(appDirectory, { mode: 0o700 });
// The person's shell profile would put the real harnesses back on PATH, so SHELL names a shell that reads no profile.
const shell = path.join(parent, "sh");
await writeFile(shell, '#!/bin/sh\nwhile [ "$1" = -l ] || [ "$1" = -i ]; do shift; done\nexec /bin/sh "$@"\n');
await chmod(shell, 0o755);
const browser = await playwright.chromium.launch(CHROMIUM_OPTIONS);
let held = null;
try {
  const projectRoot = path.join(parent, "demo");
  const env = { ...process.env, PRISM_REVIEW_APP_DIR: appDirectory, PLUGIN_DATA: path.join(parent, "demo-data"), ...(process.platform === "win32" ? {} : { SHELL: shell }) };
  execFileSync(process.execPath, [path.join(ROOT, "scripts/review-demo/seed.mjs"), projectRoot], { stdio: "ignore", env });
  const { startStandaloneReview } = await import(pathToFileURL(path.join(ROOT, "dist/server/review/review-server-pool.mjs")).href);
  delete env.PRISM_REVIEW_APP;
  const review = await startStandaloneReview({ projectRoot, env, openBrowser: async () => false, app: { startTimeoutMs: 30000 } });
  held = review.held;
  const base = new URL(review.url);
  base.search = "";
  for (const [width, theme] of [[1440, "light"], [1440, "dark"], [390, "light"]]) {
    const stored = await fetch(new URL("api/preferences", base), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ theme, density: "compact" }) });
    if (!stored.ok) throw new Error(`The review app did not store the ${theme} theme (${stored.status}).`);
    for (const state of states) {
      const phone = width < 720;
      const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: Number(values.scale), colorScheme: theme, reducedMotion: "reduce", isMobile: phone, hasTouch: phone });
      const shown = await context.newPage();
      const problems = [];
      shown.on("pageerror", (error) => problems.push(error.message));
      await shown.addInitScript(() => sessionStorage.setItem("prism-write-session", "updates-mock"));
      await shown.route("**/api/harnesses", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ release: RUNS, updatedFrom: null, offer: false, harnesses: [] }) }));
      const url = new URL("review", base);
      url.searchParams.set("artifact", "roadmap");
      await shown.goto(url.href);
      await shown.waitForSelector('#artifact[aria-busy="false"]', { timeout: 30000 });
      const readOnly = shown.locator("#read-only:not([hidden])").getByRole("button", { name: "Dismiss" });
      if (await readOnly.count()) await readOnly.click();
      await draw(shown, STATES[state]);
      await settle(shown);
      const cut = await shown.evaluate(() => {
        const body = document.querySelector(".settings-body");
        return { below: Math.max(0, body.scrollHeight - body.clientHeight), beside: Math.max(0, body.scrollWidth - body.clientWidth, document.documentElement.scrollWidth - innerWidth) };
      });
      if (cut.below) problems.push(`${cut.below} pixels are below the fold`);
      if (cut.beside) problems.push(`${cut.beside} pixels too wide`);
      const file = `updates-${state}-${width}-${theme}.png`;
      await shown.screenshot({ path: path.join(out, file), animations: "disabled" });
      process.stdout.write(`${file}${problems.length ? `  (${problems.join("; ")})` : ""}\n`);
      await context.close();
    }
  }
} finally {
  await browser.close();
  await held?.close?.();
  try {
    const discovery = JSON.parse(await readFile(path.join(appDirectory, "review-app.json"), "utf8"));
    process.kill(discovery.pid);
    // The app logs its stop into the app folder as it exits, so the folder is removed only once the app has gone.
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try { process.kill(discovery.pid, 0); } catch { break; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } catch {
  }
  await rm(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
