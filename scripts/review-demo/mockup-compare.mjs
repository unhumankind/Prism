// A real Claude Code or Codex stays off PATH, since Prism launches a session by itself for each format migration run of a demo project.
import "../hostless-path.mjs";
// Compare the demo review app with the approved UI kit mockup, scene by scene, as side-by-side screenshots.
// Each mockup scene is put into the same state in the app: the same kind of page, the same menu, popover, palette query, or side panel, at the same window size, theme, and density.
// Usage: node scripts/review-demo/mockup-compare.mjs --out <directory> [--scenes attention,roadmap,topbar,slice,palette,drawer,agents,archived,settings-harnesses,...] [--widths 1440,820,390] [--themes light,dark] [--densities compact,comfortable] [--mockup <file>]
// The roadmap scene compares the agents menu and the archived scene the Agents page's Archived choice with the approved pictures of their mockups, which exist at 1440 pixels in both themes
// and at 390 pixels in the light theme; the agents scene compares the Agents page with its pictures at 1440 and 390 pixels in both themes; the topbar scene compares the closed phone top bar at 390 and 320 pixels (pass --widths 390,320).
// The harness setup scenes, from settings-harnesses to update-toast, compare the Harnesses section, the advising Settings button, and the update toast with the approved
// pictures in scripts/review-demo/mockups/harness-setup/, at 1440 pixels in both themes and at 390 pixels in the light theme, answering the harness routes in the browser.
// The desktop app scenes, desktop-settings, desktop-notify, and desktop-quit, compare the Desktop app section, the Notifications row, and the quit dialog of a server that the
// desktop app started with the approved pictures in scripts/review-demo/mockups/desktop-app/, at the same widths and themes, answering that server's routes in the browser.
// A run of any scene in AGENT_SCENES seeds the demo with agents at work, which the other scenes then show too.
// The output folder holds one `<scene>-<width>-<theme>-<density>.png` per combination, the mockup on the left and the app on the right, and an index.html that shows them in pairs.
// Playwright is not a dependency of this repository; the comparison uses an installed copy, local or global.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ROOT } from "./project.mjs";
import { CHROMIUM_OPTIONS, loadPlaywright, THEMES, waitSettled } from "./layout-audit.mjs";

const HEIGHT = 900;
const SLICE = "slice:retry-hardening/timeout-retries";
const DIAGRAM = "docs/plans/retry-hardening/timeout-retries/timeout-retries.puml";

// An approved picture of the agent activity mockups, or of the later archive mockups, or null at a width or theme it has no picture of.
function agentPicture(name, folder = "agent-activity") {
  const file = path.join(ROOT, "scripts/review-demo/mockups", folder, name);
  return existsSync(file) ? file : null;
}
const archivePicture = (name) => agentPicture(name, "agent-session-archive");
const harnessPicture = (name) => agentPicture(name, "harness-setup");

// The harness setup scenes answer the page's harness routes in the browser with the approved pictures' harnesses, so no harness program
// runs and no change reaches this computer; the tab holds a stand-in write session, which only these answered routes read.
const HARNESS_RELEASE = "0.33.0";
const harness = (id, name, state, release, { installedByPrism = false } = {}) => ({
  id, name, folder: `/Users/you/.${id === "claude-code" ? "claude" : id}`, state, installedByPrism, reason: null,
  plugin: release ? { release, enabled: true } : null,
  change: state === "aligned" ? null : { to: HARNESS_RELEASE, commands: [] }
});
const ANOTHER = harness("another", "Another harness", "aligned", HARNESS_RELEASE, { installedByPrism: true });
const HARNESSES = { release: HARNESS_RELEASE, updatedFrom: null, offer: false, harnesses: [harness("claude-code", "Claude Code", "other-release", "0.32.0"), harness("codex", "Codex", "not-installed", null), ANOTHER] };
const UPDATED = { release: HARNESS_RELEASE, updatedFrom: "0.32.0", offer: true, harnesses: [harness("claude-code", "Claude Code", "other-release", "0.32.0"), harness("codex", "Codex", "other-release", "0.31.1"), ANOTHER] };
const AFTER_CHANGE = {
  results: [
    { id: "claude-code", outcome: "aligned", release: HARNESS_RELEASE, message: `Claude Code now has the Prism plugin of release ${HARNESS_RELEASE}; start a new Claude Code session to use it.` },
    { id: "codex", outcome: "failed", release: null, message: "codex plugin add prism@prism --json failed: error: failed to clone https://github.com/RumyantsevMichael/Prism.git: could not resolve host github.com" }
  ],
  listing: { ...HARNESSES, harnesses: [harness("claude-code", "Claude Code", "aligned", HARNESS_RELEASE, { installedByPrism: true }), harness("codex", "Codex", "not-installed", null), ANOTHER] }
};
const CANCELLED = { status: 409, body: { code: "confirmation_declined", message: "You cancelled the change in the confirmation, so no harness changed." } };

// Answers the harness routes: the listing, a change answered with `align` or held while `align` is null, and a dismissal.
async function harnessRoutes(page, { listing, align = CANCELLED, writable = true }) {
  if (writable) await page.addInitScript(() => sessionStorage.setItem("prism-write-session", "mockup-compare"));
  const json = (route, status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/harnesses", (route) => json(route, 200, listing));
  await page.route("**/api/harnesses/dismiss", (route) => json(route, 200, { offer: false }));
  await page.route("**/api/harnesses/align", (route) => align ? json(route, align.status, align.body) : undefined);
}

// Opens Settings at Harnesses, from the advice or from the list of sections.
async function openHarnesses(page) {
  await page.click("#settings-button");
  const section = page.getByRole("dialog", { name: "Settings" }).getByRole("region", { name: "Harnesses" });
  if (!await section.isVisible()) await page.getByRole("dialog", { name: "Settings" }).getByRole("treeitem", { name: "Harnesses" }).click();
  await section.locator("prism-row").first().or(section.getByRole("note")).waitFor({ timeout: 5000 });
  return section;
}

const harnessScene = (name, caption, { listing = HARNESSES, align, writable, open }) => ({
  caption,
  ref: "roadmap",
  picture: (width, theme) => harnessPicture(`${name}-${width}-${theme}.png`),
  prepare: (page) => harnessRoutes(page, { listing, align, writable }),
  open
});

// The desktop app scenes answer, in the browser, what a server that the desktop app started answers, with the approved pictures' release and
// sessions, so no desktop app runs and nothing quits; the tab holds a stand-in write session, as the desktop app's window holds a real one.
const DESKTOP_RELEASE = "0.43.0";
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
async function desktopRoutes(page) {
  // The demo's server refuses the stand-in session and the page then drops it, so its removal is held back for the shot.
  await page.addInitScript(() => {
    sessionStorage.setItem("prism-write-session", "mockup-compare");
    Storage.prototype.removeItem = () => {};
  });
  const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/releases", (route) => json(route, { release: DESKTOP_RELEASE, startedBy: "desktop", sessions: [] }));
  await page.route("**/api/desktop", (route) => json(route, { openAtLogin: false, version: DESKTOP_RELEASE, running: [
    { id: "launch-00000000000000a1", title: "Harden request retries", project: "/Users/michael/SoftwareProjects/demo", host: "Claude Code", startedAt: minutesAgo(12) },
    { id: "launch-00000000000000a2", title: "Export activity reports", project: "/Users/michael/SoftwareProjects/exports", host: "Codex", startedAt: minutesAgo(3) }
  ] }));
}

// Opens Settings at one section, chosen from the list as a person does, so a phone shows the section too.
async function openSection(page, name) {
  await page.click("#settings-button");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("treeitem", { name }).click();
  await dialog.getByRole("region", { name }).waitFor({ timeout: 5000 });
  return dialog;
}

const desktopScene = (name, caption, { search, open }) => ({
  caption,
  ref: "roadmap",
  search,
  picture: (width, theme) => agentPicture(`${name}-${width}-${theme}.png`, "desktop-app"),
  prepare: desktopRoutes,
  open
});

// Each scene names its frame in the mockup, the page the app opens, and how the app reaches the mockup's state from there.
const SCENES = {
  attention: {
    caption: "Attention with an open design gate, Settings open",
    ref: "attention",
    async open(page) {
      // On a phone the app opens on the list, so the design gate is picked, as a person does, to show its card as the mockup does.
      await page.evaluate(() => {
        if (document.querySelector(".attention-inbox")?.dataset.pane !== "list") return;
        const sheet = document.querySelector("[data-detail] .gate-visual-review")?.closest("[data-detail]");
        [...document.querySelectorAll("prism-inbox-item")].find((item) => item.getAttribute("value") === sheet?.dataset.detail)?.click();
      });
      // The mockup shows the design gate; the app lists every gate in one column, so the design gate is scrolled into view.
      await page.locator("#artifact .gate-visual-review").first().evaluate((element) => element.scrollIntoView({ block: "start" })).catch(() => {});
      await page.click("#settings-button");
    }
  },
  roadmap: {
    caption: "Roadmap with the agents menu open",
    ref: "roadmap",
    // The approved agents menu is a set of pictures, at 1440 pixels in both themes and at 390 pixels in the light theme.
    picture: (width, theme) => archivePicture(`archive-menu-${width}-${theme}.png`),
    async open(page) {
      await page.click("#agents-button");
      await page.getByRole("dialog", { name: "Agents" }).waitFor({ timeout: 5000 });
    }
  },
  topbar: {
    caption: "The phone top bar with the agents button closed",
    ref: "roadmap",
    picture: (width, theme) => agentPicture(`header-closed-${width}-${theme}.png`),
    open: (page) => page.locator("#agents-button").waitFor({ timeout: 5000 })
  },
  slice: {
    caption: "A slice: stepper, claim, sub-tabs, and the diagram beside",
    ref: SLICE,
    // The diagram's link sits on the Files tab, so the panel opens from there, and the page then returns to the Design tab the mockup shows.
    async open(page) {
      const tab = (name) => page.locator("#artifact prism-tab").filter({ hasText: new RegExp(`^\\s*${name}`) }).first();
      await tab("Files").click();
      await page.locator(`#artifact prism-chip[data-artifact="${DIAGRAM}"]`).first().hover();
      await page.locator(".link-preview").getByRole("button", { name: "Show in side panel" }).click({ timeout: 4000 });
      await page.waitForTimeout(300);
      // Below tablet width the panel is a modal sheet over the page, so the tab is chosen without a pointer.
      await tab("Design").evaluate((element) => element.click());
      await page.mouse.move(0, 0);
    }
  },
  palette: {
    caption: "Command palette with its preview, over the roadmap",
    ref: "roadmap",
    async open(page) {
      await page.keyboard.press("Control+k");
      await page.keyboard.type("retry");
    }
  },
  drawer: {
    caption: "Tablet width: the same sidebar opens as a drawer",
    ref: SLICE,
    async open(page) {
      const navigation = page.locator("#nav-button");
      if (await navigation.isVisible()) await navigation.click();
    }
  },
  agents: {
    caption: "The Agents page with every group",
    ref: "agents",
    // The approved mockup of this page is a set of pictures, taken at twice the pixel density, rather than a frame of the kit mockup:
    // the agent-facts pictures, which name each agent by its own name and link its work item, at 1440 and 390 pixels in both themes.
    picture: (width, theme) => agentPicture(`agents-proposed-${width}-${theme}.png`, "agent-facts"),
    open: (page) => page.locator("#artifact [data-agent]").first().waitFor({ timeout: 10000 })
  },
  "settings-harnesses": harnessScene("settings-harnesses", "Settings at Harnesses: a change to align, one to install, and one harness aligned", { open: openHarnesses }),
  "settings-harnesses-waiting": harnessScene("settings-harnesses-waiting", "Harnesses while Set up every harness waits for the confirmation", {
    align: null,
    async open(page) {
      const section = await openHarnesses(page);
      await section.getByRole("button", { name: "Set up every harness" }).click();
      await section.getByText("Waiting for your confirmation outside the browser…").first().waitFor({ timeout: 5000 });
    }
  }),
  "settings-harnesses-after-change": harnessScene("settings-harnesses-after-change", "Harnesses after a change: one aligned, one failed", {
    align: { status: 200, body: AFTER_CHANGE },
    async open(page) {
      const section = await openHarnesses(page);
      await section.getByRole("button", { name: "Set up every harness" }).click();
      await section.getByRole("status").first().waitFor({ timeout: 5000 });
    }
  }),
  "settings-harnesses-cancelled": harnessScene("settings-harnesses-cancelled", "Harnesses after the confirmation was cancelled", {
    async open(page) {
      const section = await openHarnesses(page);
      await section.getByRole("button", { name: `Align to release ${HARNESS_RELEASE}` }).click();
      await section.getByRole("alert").first().waitFor({ timeout: 5000 });
    }
  }),
  "settings-harnesses-read-only": harnessScene("settings-harnesses-read-only", "Harnesses in a tab that can only read", { writable: false, open: openHarnesses }),
  "gear-advice": harnessScene("gear-advice", "The Settings button advising an update of the plugins", {
    listing: UPDATED,
    open: (page) => page.locator('#settings-button[caption="Update Prism plugins"]').waitFor({ timeout: 5000 })
  }),
  "gear-advice-hover": harnessScene("gear-advice-hover", "The advising Settings button's tip", {
    listing: UPDATED,
    async open(page) {
      await page.locator('#settings-button[caption="Update Prism plugins"]').waitFor({ timeout: 5000 });
      await page.hover("#settings-button");
      await page.locator("prism-tooltip").filter({ hasText: "Claude Code has release" }).waitFor({ timeout: 5000 });
    }
  }),
  "gear-advice-settings": harnessScene("gear-advice-settings", "Settings opened by the advice at Harnesses", {
    listing: UPDATED,
    async open(page) {
      await page.locator('#settings-button[caption="Update Prism plugins"]').waitFor({ timeout: 5000 });
      await openHarnesses(page);
    }
  }),
  "gear-advice-two": harnessScene("gear-advice-two", "The Settings button with two pieces of advice", {
    listing: UPDATED,
    async open(page) {
      await page.locator('#settings-button[caption="Update Prism plugins"]').waitFor({ timeout: 5000 });
      // A second piece stands in for advice that another Settings section may give, as the approved picture's placeholder does.
      await page.evaluate(async () => (await import(new URL("views/settings-advice.js", document.querySelector('script[src$="review.js"]').src).href)).setAdvice("store", { caption: "Placeholder", short: "Placeholder", lines: ["Record store, sync this workspace's records automatically."], text: "Prism advises syncing this workspace's records automatically.", dismiss: { tip: "Hides this advice.", run: () => {} } }));
      await page.locator('#settings-button[caption="2 suggested changes"]').waitFor({ timeout: 5000 });
    }
  }),
  "update-toast": harnessScene("update-toast", "The toast after an update, with its action", {
    listing: UPDATED,
    open: (page) => page.locator("prism-toast[shown]").filter({ hasText: `Prism updated to release ${HARNESS_RELEASE}` }).waitFor({ timeout: 5000 })
  }),
  "desktop-settings": desktopScene("desktop-settings", "Settings at Desktop app: start at login, the release, and Quit Prism", { open: (page) => openSection(page, "Desktop app") }),
  "desktop-notify": desktopScene("desktop-notify", "Settings at Appearance on a desktop server: the desktop app notifies", {
    async open(page) {
      const dialog = await openSection(page, "Appearance");
      await dialog.getByText("The Prism desktop app notifies you").waitFor({ timeout: 5000 });
    }
  }),
  "desktop-quit": desktopScene("desktop-quit", "The quit dialog with two running sessions", {
    search: { desktop: "quit" },
    open: (page) => page.getByRole("dialog", { name: "Quit Prism?" }).waitFor({ timeout: 5000 })
  }),
  archived: {
    caption: "The Agents page showing Archived, one session's details open",
    ref: "agents",
    picture: (width, theme) => archivePicture(`archive-archived-${width}-${theme}.png`),
    async open(page) {
      await page.locator("#artifact [data-agent]").first().waitFor({ timeout: 10000 });
      await page.getByRole("radiogroup", { name: "Show", exact: true }).getByRole("radio", { name: /^Archived/ }).click();
      const row = page.locator('#artifact [data-agent]:not([hidden])').first();
      await row.waitFor({ timeout: 10000 });
      await row.getByRole("button", { name: "Open", exact: true }).click();
      await row.locator("[data-agent-details]").waitFor({ state: "visible", timeout: 5000 });
    }
  }
};
const DENSITIES = ["compact", "comfortable"];
// The scenes whose pictures show agents at work, so the run seeds the demo with them.
const AGENT_SCENES = ["roadmap", "topbar", "agents", "archived"];

// The mockup page frames each scene in a captioned window of fixed height.
// frameWindow opens the mockup in the page's theme and density, shows only the scene's frame, and makes its window fill the browser window, so the mockup's own container queries answer to the window width.
export async function frameWindow(page, { file, scene, theme, density, height }) {
  const url = pathToFileURL(file);
  url.searchParams.set("theme", theme);
  url.searchParams.set("density", density);
  await page.goto(url.href);
  await page.addStyleTag({ content: `
    .mock-bar, .mock-caption, .shot-caption { display: none !important; }
    .mock-frames { display: block !important; padding: 0 !important; gap: 0 !important; }
    .mock-frame:not(#${scene}) { display: none !important; }
    .mock-frame, .mock-frame.is-tablet, .mock-frame.is-phone { max-width: none !important; width: 100% !important; margin: 0 !important; padding: 0 !important; }
    .mock-frame > .app { height: ${height}px !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; }
    *, *::before, *::after { animation: none !important; transition: none !important; }
    .caret { visibility: hidden !important; }
  ` });
  await page.evaluate(() => document.fonts.ready);
  await waitSettled(page);
  return page.locator(`#${scene} > .app`);
}

async function shootMockup(browser, mockupFile, { scene, width, theme, density }) {
  if (SCENES[scene].picture) return readFile(SCENES[scene].picture(width, theme));
  const context = await browser.newContext({ viewport: { width, height: HEIGHT }, deviceScaleFactor: 1, colorScheme: theme });
  const page = await context.newPage();
  const frame = await frameWindow(page, { file: mockupFile, scene, theme, density, height: HEIGHT });
  const buffer = await frame.screenshot({ animations: "disabled" });
  await context.close();
  return buffer;
}

async function shootApp(browser, project, { scene, width, theme }) {
  const context = await browser.newContext({ viewport: { width, height: HEIGHT }, deviceScaleFactor: 1, colorScheme: theme, reducedMotion: "reduce", isMobile: width < 720, hasTouch: width < 720 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await SCENES[scene].prepare?.(page);
  const visit = async () => {
    const url = new URL("review", project.url);
    url.searchParams.set("artifact", SCENES[scene].ref);
    for (const [key, value] of Object.entries(SCENES[scene].search ?? {})) url.searchParams.set(key, value);
    await page.goto(url.href);
    await page.waitForSelector('#artifact[aria-busy="false"]', { timeout: 15000 });
    // The demo tab can only read, and the mockups show the page without notices, so the read-only banner is dismissed before the shot.
    const readOnly = page.locator("#read-only:not([hidden])").getByRole("button", { name: "Dismiss" });
    // A scene whose address opens a dialog covers the banner, so the button is clicked without a pointer.
    if (await readOnly.count()) await readOnly.evaluate((element) => element.click());
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
  };
  await visit();
  // A page still settling can miss the first attempt, so a state that does not open gets one more visit before it counts as missing.
  let note = "";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await SCENES[scene].open(page);
      await page.waitForTimeout(900);
      note = "";
      break;
    } catch (error) {
      note = `could not open the scene's state: ${error.message.split("\n")[0]}`;
      if (attempt === 1) await visit();
    }
  }
  const buffer = await page.screenshot({ animations: "disabled" });
  await context.close();
  return { buffer, note: [note, ...errors.map((message) => `page error: ${message}`)].filter(Boolean).join("; ") };
}

// The two shots sit side by side with a label above each, drawn by the browser itself so the comparison needs no image library.
async function compose(browser, { mockup, app, width, title }) {
  const gap = 24;
  const label = 32;
  const context = await browser.newContext({ viewport: { width: width * 2 + gap, height: HEIGHT + label }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const image = (buffer) => `data:image/png;base64,${buffer.toString("base64")}`;
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#8a8f98;font:600 14px system-ui,sans-serif;color:#fff">
    <div style="display:grid;grid-template-columns:${width}px ${width}px;gap:${gap}px">
      <div><div style="height:${label}px;display:flex;align-items:center;padding:0 8px;white-space:nowrap;overflow:hidden">Mockup · ${title}</div><img style="display:block;width:${width}px" src="${image(mockup)}"></div>
      <div><div style="height:${label}px;display:flex;align-items:center;padding:0 8px;white-space:nowrap;overflow:hidden">App · ${title}</div><img style="display:block" src="${image(app)}"></div>
    </div></body></html>`);
  await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode())));
  const buffer = await page.screenshot({ fullPage: true });
  await context.close();
  return buffer;
}

function indexHtml(scenes, entries) {
  const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const sections = scenes.map((scene) => {
    const rows = entries.filter((entry) => entry.scene === scene).map((entry) => `
      <figure id="${escape(entry.file.replace(/\.png$/, ""))}">
        <figcaption>${escape(`${entry.width}px · ${entry.theme} · ${entry.density}`)}${entry.note ? ` <span class="note">${escape(entry.note)}</span>` : ""}</figcaption>
        <a href="${escape(entry.file)}"><img loading="lazy" src="${escape(entry.file)}" alt="${escape(`Mockup and app, ${SCENES[scene].caption}, ${entry.width}px, ${entry.theme}, ${entry.density}`)}"></a>
      </figure>`).join("");
    return `<section id="${scene}"><h2>${escape(SCENES[scene].caption)}</h2>${rows}</section>`;
  }).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Mockup comparison</title>
<style>body{margin:0;padding:16px;font:14px system-ui,sans-serif;background:#f4f4f6;color:#1a1a1f}h1{font-size:20px}h2{font-size:16px;margin:32px 0 8px}figure{margin:0 0 24px}figcaption{margin:0 0 6px;font-weight:600}.note{color:#b42318;font-weight:400}img{display:block;max-width:100%;height:auto;border:1px solid #c8c8d0}nav a{margin-right:12px}</style></head>
<body><h1>Mockup (left) and app (right)</h1><nav>${scenes.map((scene) => `<a href="#${scene}">${escape(SCENES[scene].caption)}</a>`).join("")}</nav>
${sections}
</body></html>`;
}

async function main() {

  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      scenes: { type: "string", default: Object.keys(SCENES).join(",") },
      widths: { type: "string", default: "1440,820,390" },
      themes: { type: "string", default: THEMES.join(",") },
      densities: { type: "string", default: DENSITIES.join(",") },
      mockup: { type: "string", default: path.join(ROOT, "scripts/review-demo/mockups/review-app-ui-kit/mockup.html") }
    }
  });
  if (!values.out) {
    process.stderr.write("mockup-compare: pass --out <directory>.\n");
    process.exit(2);
  }
  const scenes = values.scenes.split(",");
  const widths = values.widths.split(",").map(Number);
  const themes = values.themes.split(",");
  const densities = values.densities.split(",");
  for (const name of scenes) if (!SCENES[name]) throw new Error(`Unknown scene ${name}; use ${Object.keys(SCENES).join(", ")}.`);
  for (const name of themes) if (!THEMES.includes(name)) throw new Error(`Unknown theme ${name}; use ${THEMES.join(", ")}.`);
  for (const name of densities) if (!DENSITIES.includes(name)) throw new Error(`Unknown density ${name}; use ${DENSITIES.join(", ")}.`);
  for (const width of widths) if (!Number.isInteger(width) || width < 320) throw new Error(`Unknown width ${width}; use whole pixels of 320 or more.`);

  const playwright = loadPlaywright();
  if (!playwright) {
    process.stderr.write("mockup-compare: Playwright is not installed. Install it with `npm install -g playwright` and `npx playwright install chromium`.\n");
    process.exit(2);
  }
  const out = path.resolve(values.out);
  await mkdir(out, { recursive: true });


  const parent = await mkdtemp(path.join(os.tmpdir(), "prism-mockup-compare-"));
  const appDirectory = path.join(parent, "app");
  await mkdir(appDirectory, { mode: 0o700 });
  const browser = await playwright.chromium.launch(CHROMIUM_OPTIONS);
  let held = null;
  const entries = [];
  try {
    const projectRoot = path.join(parent, "demo");
    execFileSync(process.execPath, [path.join(ROOT, "scripts/review-demo/seed.mjs"), projectRoot, ...(scenes.some((scene) => AGENT_SCENES.includes(scene)) ? ["--agents", appDirectory] : [])], { stdio: "ignore" });
    const { startStandaloneReview } = await import(pathToFileURL(path.join(ROOT, "dist/server/review/review-server-pool.mjs")).href);
    const env = { ...process.env, PRISM_REVIEW_APP_DIR: appDirectory, PLUGIN_DATA: path.join(parent, "demo-data") };
    delete env.PRISM_REVIEW_APP;
    const review = await startStandaloneReview({ projectRoot, env, openBrowser: async () => false, app: { startTimeoutMs: 30000 } });
    held = review.held;
    const project = { url: new URL(review.url) };
    project.url.search = "";

    // The review app stores one theme and density for every page it serves, and shares its open page between browsers, so the combinations run one after another.
    // A scene compared with pictures runs only at the widths and themes it has a picture of.
    const jobs = densities.flatMap((density) => scenes.flatMap((scene) => widths.flatMap((width) => themes.map((theme) => ({ scene, width, theme, density })))))
      .filter((job) => !SCENES[job.scene].picture || SCENES[job.scene].picture(job.width, job.theme));
    for (const job of jobs) {
      const stored = await fetch(new URL("api/preferences", project.url), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ theme: job.theme, density: job.density }) });
      if (!stored.ok) throw new Error(`The review app did not store the ${job.theme} theme and ${job.density} density (${stored.status}).`);
      const [mockup, app] = await Promise.all([shootMockup(browser, values.mockup, job), shootApp(browser, project, job)]);
      const file = `${job.scene}-${job.width}-${job.theme}-${job.density}.png`;
      const title = `${SCENES[job.scene].caption} · ${job.width}px · ${job.theme} · ${job.density}`;
      await writeFile(path.join(out, file), await compose(browser, { mockup, app: app.buffer, width: job.width, title }));
      entries.push({ ...job, file, note: app.note });
      process.stdout.write(`${file}${app.note ? `  (${app.note})` : ""}\n`);
    }
    const order = (entry) => [scenes.indexOf(entry.scene), widths.indexOf(entry.width), themes.indexOf(entry.theme), densities.indexOf(entry.density)];
    entries.sort((a, b) => {
      const [x, y] = [order(a), order(b)];
      const at = x.findIndex((value, index) => value !== y[index]);
      return at === -1 ? 0 : x[at] - y[at];
    });
    await writeFile(path.join(out, "index.html"), indexHtml(scenes, entries));
    process.stdout.write(`${entries.length} pairs in ${out}; open index.html to see them.\n`);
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
}

// The places comparison imports frameWindow, so the comparison runs only when this file is the command.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
