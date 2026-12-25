// Helpers for the review app places' acceptance tests: a demo project changed before its server starts, the rail, the sidebar, and the mockup comparison.
// Lookups stay inside the rail, the sidebar, or the drawer, and read names through the accessibility tree, so the catalog, the shell, and shadow roots cannot collide with them.
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { demoProject, launch, openPage, reviewUrl, ROOT, serveProject, useAppDirectory, waitForView } from "./kit-browser.mjs";
import { editJson, writeText } from "./review-demo.mjs";
import { repainted, WAIT_MS } from "./wait.mjs";

export { editJson, reviewUrl, waitForView, writeText, ROOT };

export const SLICE = "slice:retry-hardening/timeout-retries";
export const PLACES = ["Attention", "Work", "Roadmap", "Knowledge", "History"];

/** Seeds a demo project, lets `prepare(root)` change its files, then starts its review server and a browser. */
export async function placesDemo(context, { seed = "seed.mjs", prepare = null } = {}) {
  await useAppDirectory(context);
  const root = await demoProject(context, seed);
  if (prepare) await prepare(root);
  const { base, close } = await serveProject(context, root);
  return { root, base, close, browser: await launch(context) };
}

export async function open(browser, base, ref, { width = 1440, height = 900, colorScheme = "light", query = "" } = {}) {
  const page = await openPage(browser, `${reviewUrl(base, ref)}${query}`, { viewport: { width, height }, colorScheme });
  await waitForView(page);
  return page;
}

export const rail = (page) => page.getByRole("navigation", { name: "Places", exact: true });
export const placeButton = (scope, name) => rail(scope).getByRole("button", { name: new RegExp(`^${name}\\b`) });
// The sidebar of the shell, or the drawer's copy of it while the drawer is open.
export const sidebar = (page) => page.locator("#sidebar");
export const drawer = (page) => page.getByRole("dialog", { name: "Navigation" });
export const placeTitle = (scope) => scope.getByRole("heading", { level: 2 }).first();
/**
 * Reads `read` until it returns `expected`, or returns its last reading after `timeout` for the caller's assertion to report,
 * so a test waits for a result that arrives from the server instead of reading the page after a fixed pause.
 */
export async function eventually(read, expected, { timeout = 10000 } = {}) {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (JSON.stringify(value) === JSON.stringify(expected) || Date.now() > until) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * The place the page names once it has loaded: the sidebar names no place until the review page knows the current one,
 * so this waits for the place head's title instead of reading the page after a fixed pause.
 */
export async function shownPlace(page) {
  // The page takes keys and rail clicks once its first view has rendered, which on a slow runner comes well after the place head shows.
  await waitForView(page);
  // It reads the title's text rather than the heading's role, which a hidden sidebar leaves out of the accessibility tree.
  const title = await page.waitForFunction(() => document.querySelector("#place-head .prism-place-head-title")?.textContent.trim() || null, null, { timeout: 15000 });
  return title.jsonValue();
}
export const groupHeadings = async (scope) => (await scope.getByRole("heading", { level: 3 }).allInnerTexts()).map((text) => text.replace(/\s+\d+\s*$/, "").replace(/\s+/g, " ").trim());
export const item = (scope, name) => scope.getByRole("treeitem", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).first();
/** The row of a tree item, its own link without its children, so a click lands on it even while it is expanded. */
export const row = (scope, name) => item(scope, name).locator(":scope > a").first();
/** The visible treeitems' names in document order, read through the accessibility tree. */
export const itemNames = (scope) => scope.getByRole("treeitem").evaluateAll((items) => items.filter((node) => node.getClientRects().length).map((node) => {
  const ids = (node.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
  const text = ids.length ? ids.map((id) => node.getRootNode().getElementById?.(id)?.textContent ?? "").join(" ") : node.textContent;
  return text.replace(/\s+/g, " ").trim();
}));
/** The accessible names of the buttons below `scope`, in order, read from the accessibility tree so shadow roots and labels count as assistive technology reads them. */
export async function buttonNames(scope) {
  const snapshot = await scope.ariaSnapshot();
  return [...snapshot.matchAll(/- button "((?:[^"\\]|\\.)*)"/g)].map((match) => match[1].replace(/\\"/g, '"'));
}
export const shownRef = (page) => page.evaluate(() => new URL(location.href).searchParams.get("artifact"));

export async function settledOn(page, ref) {
  await page.waitForFunction((ref) => new URL(location.href).searchParams.get("artifact") === ref && document.querySelector("#artifact")?.getAttribute("aria-busy") === "false", ref, { timeout: WAIT_MS });
  await repainted(page);
}

/** Chooses a place on the rail of `scope`, a page or the drawer, and waits until the rail marks it current. */
export async function choosePlace(scope, name) {
  // A drawer that is still sliding in moves its rail under the click, so the click waits for the page's animations to end.
  await repainted(typeof scope.page === "function" ? scope.page() : scope);
  await placeButton(scope, name).click();
  await rail(scope).getByRole("button", { name: new RegExp(`^${name}\\b`), pressed: true }).waitFor({ timeout: WAIT_MS });
}

/** The tabs of the strip as their refs, with * on the selected tab and (p) on the preview tab. */
export const tabs = (page) => page.evaluate(() => [...document.querySelectorAll("#open-tabs prism-doc-tab")].map((tab) => `${tab.getAttribute("value")}${tab.hasAttribute("selected") ? "*" : ""}${tab.hasAttribute("preview") ? "(p)" : ""}`));

/**
 * Runs the places comparison of the demo app with the approved mockup and returns its exit status and report.
 * Every slice that changes a screen runs it for its scenes and parts at 390, 820, and 1440 pixels in the light theme.
 * The dark theme changes only colors, so it is compared only for the design values, and only at the widest width the scenes have.
 */
export async function comparePlaces(context, { scenes, parts, widths = "1440,820,390", themes = "light" }) {
  const all = parts ?? "rail,head,sidebar,topbar,trail,geometry,tokens";
  const darkTokens = themes === "light" && all.split(",").includes("tokens");
  return comparePlacesOnce(context, { scenes, parts, widths, themes, darkTokens, screenshots: false });
}

async function comparePlacesOnce(context, { scenes, parts, widths, themes, darkTokens = false, screenshots = true }) {
  const out = await mkdtemp(path.join(os.tmpdir(), "prism-places-pairs-"));
  context.after(() => rm(out, { recursive: true, force: true }));
  const args = [path.join(ROOT, "scripts/review-demo/places-compare.mjs"), "--out", out, "--scenes", scenes, "--widths", widths, "--themes", themes];
  if (parts) args.push("--parts", parts);
  if (darkTokens) args.push("--dark-tokens");
  if (!screenshots) args.push("--no-screenshots");
  const result = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", timeout: 900000 });
  let report = null;
  try {
    report = JSON.parse(await readFile(path.join(out, "report.json"), "utf8"));
  } catch {
  }
  return { status: result.status, stdout: resultsText(result.stdout), stderr: resultsText(result.stderr), report, out };
}

function resultsText(value) {
  return value ?? "";
}
