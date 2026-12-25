import assert from "node:assert/strict";
import { mkdtemp, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { demoProject, launch, openPage, skip, useAppDirectory, waitForView } from "./fixtures/kit-browser.mjs";
import { eventually, open, placesDemo } from "./fixtures/places-browser.mjs";

// Requirements: docs/requirements/review-app-places.md §46, and docs/requirements/review-app-actions.md §1 and §5.
// The demo's Harden request retries is first in Now, in progress with four slices: one blocked, one not started, and two in progress.
// Its settings start at Broad autonomy, Commit on, Push off, and Stepwise continuation.

const INITIATIVE = "initiative:retry-hardening";
const preferences = async (base) => (await fetch(`${base}/api/preferences`)).json();

/** Opens the initiative page in a tab the server opened, which holds the write grant that applying a setting needs. */
async function writablePage(context) {
  await useAppDirectory(context);
  if (!process.env.PLUGIN_DATA) process.env.PLUGIN_DATA = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-kit-data-")));
  delete process.env.CLAUDE_PLUGIN_DATA;
  const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");
  const opened = [];
  const review = await startReviewServer({ projectRoot: await demoProject(context), openBrowser: async (url) => { opened.push(url); return true; } });
  context.after(() => review.close());
  await review.open([INITIATIVE]);
  const browser = await launch(context);
  const page = await openPage(browser, opened.at(-1));
  await waitForView(page);
  return page;
}

const settingsDialog = (page) => page.getByRole("dialog", { name: "Settings of Harden request retries" });
const pressed = (dialog, group) => dialog.getByRole("group", { name: group }).locator("prism-button[pressed=true]").innerText().then((text) => text.trim());
const pick = (dialog, group, value) => dialog.getByRole("group", { name: group }).getByRole("button", { name: value, exact: true }).click();

test("the initiative page heads with its lane and rank, its state and intent, its run totals, Launch, and Settings, and shows its slices as one bar", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context);
  const page = await open(browser, base, INITIATIVE);
  const artifact = page.locator("#artifact");
  assert.equal(await artifact.locator("[data-page-eyebrow]").innerText(), "INITIATIVE · NOW · #1", "the eyebrow names the lane and the rank in it");
  assert.equal(await artifact.getByRole("heading", { level: 1 }).innerText(), "Harden request retries");
  assert.deepEqual(await artifact.locator(".artifact-header").evaluate((header) => [header.querySelector("[data-page-eyebrow-row] prism-status")?.textContent.trim(), header.querySelector("[data-page-sub]").textContent.trim()]), ["In progress", "Make retries predictable so callers never wait past a total deadline."], "the state ends the eyebrow's row, and the intent stands alone under the title");
  const end = artifact.locator("[data-page-end]");
  assert.deepEqual((await end.locator(":scope > prism-button").allInnerTexts()).map((text) => text.trim()), ["3 h 55 min active · ≈ 19.9M tokens", "Launch", "Settings"]);
  const bar = artifact.locator("prism-slice-bar.initiative-progress");
  assert.equal(await bar.getAttribute("aria-label"), "0 of 4 done · 2 in progress · 1 blocked");
  assert.deepEqual(await bar.evaluate((element) => [...element.shadowRoot.querySelectorAll("prism-status")].map((segment) => segment.getAttribute("value"))), ["in-progress", "in-progress", "blocked", "not-started"], "the bar reads as progress, from the work under way to what has not started");
  const facts = artifact.locator("prism-disclosure.initiative-facts");
  assert.equal(await facts.getAttribute("open"), "", "the facts show by default");
  const factsText = await facts.innerText();
  assert.match(factsText, /Unblocks\s+Export activity reports/, "a dependency is named by its title");
  assert.match(factsText, /Requirements\s+Retry requirements\s+§1\s+§2\s+§3/, "the requirements of one file are its chip followed by one chip per requirement");
  assert.equal(await artifact.locator(".initiative-frontier").innerText(), "1 slice can start once its prerequisites finish: Chart retries on the service dashboard");
  const view = artifact.locator(".initiative-toolbar").getByRole("radiogroup", { name: "View" });
  assert.deepEqual((await view.getByRole("radio").allInnerTexts()).map((text) => text.trim()), ["Board", "List", "Graph"]);
  await view.getByRole("radio", { name: "List" }).click();
  assert.equal((await eventually(async () => (await preferences(base))["initiative.view"], "list")), "list", "the view is kept as a preference");
  for (const width of [390, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `the page does not scroll sideways at ${width} pixels`);
  }
  assert.deepEqual(page.errors, []);
});

test("the initiative page tabs its slices, its root slice's design and views, and its runs", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context);
  const page = await open(browser, base, INITIATIVE);
  const artifact = page.locator("#artifact");
  const tabs = artifact.getByRole("tablist", { name: "Initiative" });
  assert.deepEqual((await eventually(async () => (await tabs.getByRole("tab").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim()), ["Inbox 2", "Slices 4", "Design", "Views 1", "Runs"])), ["Inbox 2", "Slices 4", "Design", "Views 1", "Runs"], "the Inbox and Views tabs count their items once read");
  assert.equal(await artifact.getByRole("tabpanel", { name: "Slices" }).locator(".initiative-toolbar").count(), 1, "the board, list, and graph choice stays on the Slices tab");
  await tabs.getByRole("tab", { name: /Design/ }).click();
  const design = artifact.getByRole("tabpanel", { name: "Design" });
  await design.locator("[data-narrative] h2").first().waitFor();
  assert.equal(await artifact.getByRole("tabpanel", { name: "Slices" }).isHidden(), true, "one tab's pane shows at a time");
  await tabs.getByRole("tab", { name: /Views/ }).click();
  await artifact.getByRole("tabpanel", { name: "Views" }).locator(".view-region").first().waitFor();
  await tabs.getByRole("tab", { name: /Runs/ }).click();
  const runs = artifact.getByRole("tabpanel", { name: "Runs" });
  assert.equal(await runs.locator("[data-run-totals]").count(), 1, "the Runs tab shows the initiative's run totals");
  assert.match(await runs.innerText(), /Open in Agents/);
});

test("the run totals open a popover, and Launch opens the run configuration of the initiative's host in place of a launch menu", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context);
  const page = await open(browser, base, INITIATIVE);
  const end = page.locator("#artifact [data-page-end]");
  await end.getByRole("button", { name: /active/ }).click();
  const totals = page.getByRole("dialog", { name: "Run totals" });
  await totals.waitFor();
  assert.match(await totals.innerText(), /This initiative/, "the popover holds the run totals table");
  await page.keyboard.press("Escape");
  await end.getByRole("button", { name: "Launch", exact: true }).click();
  const launcher = page.getByRole("dialog", { name: "Launch Harden request retries" });
  await launcher.waitFor();
  assert.equal(await page.getByRole("dialog", { name: "Launch an orchestration" }).count(), 0, "no launch menu remains");
  assert.match(await launcher.innerText(), /These are this initiative's settings; change any of them before the run starts\./);
  assert.equal(await launcher.locator("prism-button[data-launch-confirm]").count(), 1, "the dialog has one launch, of the shown host");
  await page.keyboard.press("Escape");
  await launcher.waitFor({ state: "hidden" });
  assert.deepEqual(page.errors, []);
});

test("a long reason that holds the launch wraps inside the run configuration and never widens it", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context);
  const page = await open(browser, base, INITIATIVE);
  for (const width of [390, 1400]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator("#artifact [data-page-end]").getByRole("button", { name: "Launch", exact: true }).click();
    const launcher = page.getByRole("dialog", { name: "Launch Harden request retries" });
    await launcher.waitFor();
    // Reasons come from the machine, such as a refused confirmation or a session already running, and can be any length.
    const long = "This computer cannot show a confirmation outside the browser: no graphical display (DISPLAY or WAYLAND_DISPLAY) is set for the review app, and /an/unbroken/path/that/names/no/word/breaks/anywhere/in/it.";
    const sizes = await launcher.evaluate((root, text) => {
      const banner = root.querySelector("[data-launch-error]");
      banner.querySelector("[data-launch-lines]").textContent = text;
      banner.hidden = false;
      const surface = root.closest("dialog") ?? root;
      return { banner: banner.getBoundingClientRect().right, surface: surface.getBoundingClientRect().right, window: innerWidth };
    }, long);
    assert.ok(sizes.banner <= sizes.surface + 1 && sizes.surface <= sizes.window, `the reason stays inside the dialog at ${width} pixels: ${JSON.stringify(sizes)}`);
    await page.keyboard.press("Escape");
    await launcher.waitFor({ state: "hidden" });
  }
  assert.deepEqual(page.errors, []);
});

test("review-app-actions §1, §5: Settings gathers the initiative's settings in one dialog that applies every change at once, and Cancel or Escape discards them", { skip, timeout: 90000 }, async (context) => {
  const page = await writablePage(context);
  const open = () => page.locator("#artifact [data-page-end]").getByRole("button", { name: "Settings", exact: true }).click();
  await open();
  const dialog = settingsDialog(page);
  await dialog.waitFor();
  const apply = dialog.locator("[data-settings-apply]");
  assert.equal(await apply.innerText(), "Apply");
  assert.equal(await apply.getAttribute("disabled"), "", "nothing to apply before a change");
  assert.deepEqual([await pressed(dialog, "Autonomy"), await pressed(dialog, "Continuation")], ["Broad", "Stepwise"]);
  await pick(dialog, "Autonomy", "Conservative");
  await pick(dialog, "Continuation", "Automatic");
  assert.equal(await eventually(() => apply.innerText(), "Apply 2 changes"), "Apply 2 changes", "the button counts the changes");
  assert.equal(await pressed(dialog, "Autonomy"), "Conservative", "a pick waits for Apply instead of applying at once");
  await page.keyboard.press("Escape");
  await open();
  assert.deepEqual([await pressed(dialog, "Autonomy"), await pressed(dialog, "Continuation"), await apply.innerText()], ["Broad", "Stepwise", "Apply"], "Escape discards the changes");
  await pick(dialog, "Review", "All slices");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await open();
  assert.notEqual(await pressed(dialog, "Review"), "All slices", "Cancel discards the change");
  await pick(dialog, "Autonomy", "Conservative");
  await pick(dialog, "Push", "On");
  await eventually(() => apply.innerText(), "Apply 2 changes");
  await apply.click();
  const confirmation = page.locator("#action-dialog");
  await confirmation.getByRole("button", { name: "Confirm" }).click();
  assert.equal(await eventually(() => dialog.isVisible(), false), false, "the dialog closes once every change applied");
  await page.reload();
  await waitForView(page);
  await open();
  assert.deepEqual([await pressed(dialog, "Autonomy"), await pressed(dialog, "Push")], ["Conservative", "On"], "both changes were applied, the risky one after its confirmation");
  assert.deepEqual(page.errors, []);
});
